import {
  LibraryLayoutLabelsSchema,
  UpdateLibraryLayoutLabelsInputSchema,
  type CreateKnowledgeInput,
  type KnowledgeQuery,
  type DocumentCategory,
  type KnowledgeArtifact,
  type KnowledgeItem,
  type KnowledgeStatus,
  type KnowledgeType,
  type LibraryLayoutLabels,
  type UpdateKnowledgeInput,
  type UpdateLibraryLayoutLabelsInput,
} from '@devatlas/shared';
import type { CollectedDocument } from '@devatlas/analyzer';
import type { ArtifactStore } from '../storage/artifacts.js';
import type { DevAtlasDatabase } from '../storage/db.js';
import { knowledgeWhere } from './knowledge-query.js';
import { newId, nowIso } from '../utils/id.js';
import type { LinkService } from './link-service.js';
import type { SearchService } from './search-service.js';

interface KnowledgeRow {
  session_id: string|null;
  execution_json: string;
  revision:number;
  id: string;
  project_id: string;
  type: KnowledgeType;
  title: string;
  summary: string;
  content_md: string;
  user_notes_md: string;
  status: KnowledgeStatus;
  tags_json: string;
  source_tool: string;
  source_path: string | null;
  doc_category: DocumentCategory | null;
  doc_category_locked: number;
  content_hash: string | null;
  source_modified_at: string | null;
  first_collected_at: string | null;
  last_synced_at: string | null;
  is_auto_collected: number;
  source_exists: number;
  artifacts_json: string;
  created_at: string;
  updated_at: string;
}

export type ListKnowledgeFilter = KnowledgeQuery;

export interface DocumentSyncSummary {
  totalScanned: number;
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  missingCount: number;
}

export class KnowledgeService {
  constructor(
    private readonly database: DevAtlasDatabase,
    private readonly artifacts: ArtifactStore,
    private readonly links: LinkService,
    private readonly search: SearchService,
  ) {}

  public create(projectId: string, input: CreateKnowledgeInput): KnowledgeItem {
    return this.database.transaction(() => this.createWithinTransaction(projectId, input));
  }

  private createWithinTransaction(projectId: string, input: CreateKnowledgeInput): KnowledgeItem {
    this.assertSession(projectId,input.sessionId);
    const id = newId('kn');
    const now = nowIso();
    const tags = Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean)));
    const sourceTool = input.sourceTool ?? 'web';
    const summary = input.summary ?? '';
    const contentMd = input.contentMd ?? '';
    const userNotesMd = input.userNotesMd ?? '';
    const docCategory = input.docCategory ?? null;

    this.database.db
      .prepare(
        `INSERT INTO knowledge_items (
          id, project_id, type, title, summary, content_md, user_notes_md, status,
          tags_json, source_tool, source_path, doc_category, doc_category_locked,
          content_hash, source_modified_at, first_collected_at, last_synced_at,
          is_auto_collected, source_exists, artifacts_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, NULL, NULL, NULL, 0, 1, '[]', ?, ?)`,
      )
      .run(
        id,
        projectId,
        input.type,
        input.title.trim(),
        summary,
        contentMd,
        userNotesMd,
        input.status ?? 'active',
        JSON.stringify(tags),
        sourceTool,
        docCategory,
        docCategory ? 1 : 0,
        now,
        now,
      );

    this.database.db.prepare('UPDATE knowledge_items SET session_id=?,execution_json=? WHERE id=?')
      .run(input.sessionId??null,JSON.stringify(input.execution??{}),id);
    this.touchSession(input.sessionId);
    this.indexKnowledgeSearch(projectId, id, {
      title: input.title.trim(),
      summary,
      contentMd,
      userNotesMd,
      type: input.type,
      docCategory,
      tags,
      sourcePath: null,
    });

    if (input.linkedRefs) {
      for (const ref of input.linkedRefs) {
        this.links.createLink(projectId, {
          sourceType: 'knowledge',
          sourceId: id,
          targetType: ref.targetType,
          targetId: ref.targetId,
          relation: ref.relation ?? (input.type === 'decision' ? 'decides_for' : 'references'),
          createdBy: sourceTool,
        });
      }
    }

    this.links.syncInlineLinks(projectId, 'knowledge', id, `${contentMd}\n${userNotesMd}`, sourceTool);

    return this.getById(projectId, id)!;
  }

  /**
   * 프로젝트 스캔 결과에서 분류된 개발 문서를 지식 저장소에 안전하게 자동 수집·동기화한다.
   * - 동일 경로 중복 등록 방지 (project_id + source_path 기준)
   * - contentHash 변경 시에만 본문 갱신
   * - 원본 삭제 시 영구 삭제하지 않고 source_exists = 0 으로 표시
   * - 사용자가 직접 작성한 지식(is_auto_collected = 0) 절대 건드리지 않음
   * - 사용자가 수동 지정한 docCategory(doc_category_locked = 1) 및 userNotesMd, 기존 ID·링크 보존
   */
  public syncCollectedDocuments(
    projectId: string,
    documents: CollectedDocument[],
  ): DocumentSyncSummary {
    const now = nowIso();
    const existingRows = this.database.db
      .prepare(
        `SELECT * FROM knowledge_items
         WHERE project_id = ? AND is_auto_collected = 1 AND source_path IS NOT NULL`,
      )
      .all(projectId) as unknown as KnowledgeRow[];

    const existingByPath = new Map<string, KnowledgeItem>();
    for (const row of existingRows) {
      const item = this.mapRow(row);
      if (item.sourcePath) {
        existingByPath.set(item.sourcePath, item);
      }
    }

    const seenPaths = new Set<string>();
    let createdCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let missingCount = 0;

    const toReindex: Array<{
      id: string;
      title: string;
      summary: string;
      contentMd: string;
      userNotesMd: string;
      docCategory: DocumentCategory;
      tags: string[];
      sourcePath: string;
      syncLinks: boolean;
    }> = [];

    this.database.transaction(() => {
      const insertStmt = this.database.db.prepare(
        `INSERT INTO knowledge_items (
          id, project_id, type, title, summary, content_md, user_notes_md, status,
          tags_json, source_tool, source_path, doc_category, doc_category_locked,
          content_hash, source_modified_at, first_collected_at, last_synced_at,
          is_auto_collected, source_exists, artifacts_json, created_at, updated_at
        ) VALUES (?, ?, 'document', ?, ?, ?, '', 'active', ?, 'auto_collector', ?, ?, 0, ?, ?, ?, ?, 1, 1, '[]', ?, ?)`,
      );

      const updateContentStmt = this.database.db.prepare(
        `UPDATE knowledge_items
         SET revision = revision + 1, title = ?, summary = ?, content_md = ?, doc_category = ?,
             content_hash = ?, source_modified_at = ?, last_synced_at = ?,
             source_exists = 1, updated_at = ?
         WHERE project_id = ? AND id = ?`,
      );

      const touchSyncStmt = this.database.db.prepare(
        `UPDATE knowledge_items
         SET revision = revision + 1, doc_category = ?, source_modified_at = ?, last_synced_at = ?, source_exists = 1
         WHERE project_id = ? AND id = ?`,
      );

      const markMissingStmt = this.database.db.prepare(
        `UPDATE knowledge_items
         SET revision = revision + 1, source_exists = 0, last_synced_at = ?, updated_at = ?
         WHERE project_id = ? AND id = ?`,
      );

      for (const doc of documents) {
        if (seenPaths.has(doc.sourcePath)) continue;
        seenPaths.add(doc.sourcePath);

        const existing = existingByPath.get(doc.sourcePath);
        if (!existing) {
          const id = newId('kn');
          const autoTags = Array.from(new Set(['auto-doc', doc.docCategory]));
          insertStmt.run(
            id,
            projectId,
            doc.title,
            doc.summary,
            doc.contentMd,
            JSON.stringify(autoTags),
            doc.sourcePath,
            doc.docCategory,
            doc.contentHash,
            doc.sourceModifiedAt,
            now,
            now,
            now,
            now,
          );
          createdCount += 1;
          toReindex.push({
            id,
            title: doc.title,
            summary: doc.summary,
            contentMd: doc.contentMd,
            userNotesMd: '',
            docCategory: doc.docCategory,
            tags: autoTags,
            sourcePath: doc.sourcePath,
            syncLinks: true,
          });
          continue;
        }

        const effectiveCategory: DocumentCategory = existing.docCategoryLocked
          ? (existing.docCategory ?? doc.docCategory)
          : doc.docCategory;

        const hashChanged = existing.contentHash !== doc.contentHash;
        const restoredFromMissing = !existing.sourceExists;

        if (hashChanged || restoredFromMissing) {
          updateContentStmt.run(
            doc.title,
            doc.summary,
            doc.contentMd,
            effectiveCategory,
            doc.contentHash,
            doc.sourceModifiedAt,
            now,
            now,
            projectId,
            existing.id,
          );
          updatedCount += 1;
          toReindex.push({
            id: existing.id,
            title: doc.title,
            summary: doc.summary,
            contentMd: doc.contentMd,
            userNotesMd: existing.userNotesMd,
            docCategory: effectiveCategory,
            tags: existing.tags,
            sourcePath: doc.sourcePath,
            syncLinks: true,
          });
        } else {
          touchSyncStmt.run(
            effectiveCategory,
            doc.sourceModifiedAt,
            now,
            projectId,
            existing.id,
          );
          unchangedCount += 1;
        }
      }

      // 원본이 삭제된 자동 수집 문서는 영구 삭제하지 않고 source_exists = 0 으로 표시
      for (const [sourcePath, existing] of existingByPath.entries()) {
        if (!seenPaths.has(sourcePath)) {
          if (existing.sourceExists) {
            markMissingStmt.run(now, now, projectId, existing.id);
          }
          missingCount += 1;
        }
      }
    });

    for (const entry of toReindex) {
      this.indexKnowledgeSearch(projectId, entry.id, {
        title: entry.title,
        summary: entry.summary,
        contentMd: entry.contentMd,
        userNotesMd: entry.userNotesMd,
        type: 'document',
        docCategory: entry.docCategory,
        tags: entry.tags,
        sourcePath: entry.sourcePath,
      });
      if (entry.syncLinks) {
        this.links.syncInlineLinks(
          projectId,
          'knowledge',
          entry.id,
          `${entry.contentMd}\n${entry.userNotesMd}`,
          'auto_collector',
        );
      }
    }

    return {
      totalScanned: seenPaths.size,
      createdCount,
      updatedCount,
      unchangedCount,
      missingCount,
    };
  }

  public list(projectId: string, filter?: ListKnowledgeFilter): KnowledgeItem[] {
    const {sql,params}=knowledgeWhere(projectId,filter);
    const sort=filter?.sortBy==='createdAt'?'created_at':'updated_at';
    const direction=filter?.sortOrder==='asc'?'ASC':'DESC';
    const rows=this.database.db.prepare(`SELECT * FROM knowledge_items WHERE ${sql} ORDER BY ${sort} ${direction},id ${direction} LIMIT ? OFFSET ?`)
      .all(...params,Math.min(Math.max(filter?.limit??100,1),500),filter?.offset??0) as unknown as KnowledgeRow[];
    return rows.map(r=>this.mapRow(r));
  }

  public getById(projectId: string, id: string): KnowledgeItem | null {
    const row = this.database.db
      .prepare('SELECT * FROM knowledge_items WHERE project_id = ? AND id = ?')
      .get(projectId, id) as KnowledgeRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  public update(projectId: string, id: string, input: UpdateKnowledgeInput): KnowledgeItem | null {
    return this.database.transaction(() => this.updateWithinTransaction(projectId, id, input));
  }

  private updateWithinTransaction(projectId: string, id: string, input: UpdateKnowledgeInput): KnowledgeItem | null {
    const existing = this.getById(projectId, id);
    if (!existing) return null;
    if (input.expectedRevision === undefined) throw Object.assign(new Error('expectedRevision is required to edit knowledge'),{statusCode:428});
    if (input.expectedRevision !== existing.revision) throw Object.assign(new Error('Knowledge revision conflict'),{statusCode:409});
    this.assertSession(projectId,input.sessionId);

    const nextType = input.type ?? existing.type;
    const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
    const nextSummary = input.summary !== undefined ? input.summary : existing.summary;
    const nextContent = input.contentMd !== undefined ? input.contentMd : existing.contentMd;
    const nextUserNotes = input.userNotesMd !== undefined ? input.userNotesMd : existing.userNotesMd;
    const nextStatus = input.status ?? existing.status;
    const nextDocCategory = input.docCategory !== undefined ? input.docCategory : existing.docCategory;
    const nextDocCategoryLocked =
      input.docCategory !== undefined ? (input.docCategory !== null ? 1 : 0) : existing.docCategoryLocked ? 1 : 0;
    const nextTags =
      input.tags !== undefined
        ? Array.from(new Set(input.tags.map((t) => t.trim()).filter(Boolean)))
        : existing.tags;
    const updatedAt = nowIso();

    this.database.db
      .prepare(
        `UPDATE knowledge_items
         SET revision = revision + 1, type = ?, title = ?, summary = ?, content_md = ?, user_notes_md = ?,
             status = ?, doc_category = ?, doc_category_locked = ?, tags_json = ?, updated_at = ?
         WHERE project_id = ? AND id = ?`,
      )
      .run(
        nextType,
        nextTitle,
        nextSummary,
        nextContent,
        nextUserNotes,
        nextStatus,
        nextDocCategory,
        nextDocCategoryLocked,
        JSON.stringify(nextTags),
        updatedAt,
        projectId,
        id,
      );

    const nextSession = input.sessionId === undefined ? existing.sessionId : input.sessionId;
    this.database.db.prepare('UPDATE knowledge_items SET session_id=?,execution_json=? WHERE project_id=? AND id=?')
      .run(nextSession,JSON.stringify(input.execution??existing.execution),projectId,id);
    this.touchSession(existing.sessionId);this.touchSession(nextSession);
    this.indexKnowledgeSearch(projectId, id, {
      title: nextTitle,
      summary: nextSummary,
      contentMd: nextContent,
      userNotesMd: nextUserNotes,
      type: nextType,
      docCategory: nextDocCategory,
      tags: nextTags,
      sourcePath: existing.sourcePath,
    });
    this.links.syncInlineLinks(
      projectId,
      'knowledge',
      id,
      `${nextContent}\n${nextUserNotes}`,
      existing.sourceTool,
    );

    return this.getById(projectId, id);
  }

  public delete(projectId: string, id: string): boolean {
    const existing = this.getById(projectId, id);
    if (!existing) return false;

    for (const art of existing.artifacts) {
      try {
        this.artifacts.deleteArtifact(projectId, art.relativePath);
      } catch {
        // ignore missing artifact file
      }
    }

    const res = this.database.db
      .prepare('DELETE FROM knowledge_items WHERE project_id = ? AND id = ?')
      .run(projectId, id);
    this.search.removeEntry(projectId, 'knowledge', id);
    this.links.removeAllLinksForEntity(projectId, 'knowledge', id);

    return Number(res.changes ?? 0) > 0;
  }

  public attachArtifact(
    projectId: string,
    id: string,
    fileName: string,
    data: Buffer,
    mimeType = 'application/octet-stream',
  ): KnowledgeItem | null {
    return this.database.transaction(() => this.attachWithinTransaction(projectId,id,fileName,data,mimeType));
  }

  private attachWithinTransaction(projectId:string,id:string,fileName:string,data:Buffer,mimeType:string):KnowledgeItem|null {
    const existing = this.getById(projectId, id);
    if (!existing) return null;

    const artifact = this.artifacts.saveArtifact(projectId, fileName, data, mimeType);
    const nextArtifacts: KnowledgeArtifact[] = [...existing.artifacts, artifact];

    this.database.db
      .prepare('UPDATE knowledge_items SET revision = revision + 1, artifacts_json = ?, updated_at = ? WHERE project_id = ? AND id = ?')
      .run(JSON.stringify(nextArtifacts), nowIso(), projectId, id);

    return this.getById(projectId, id);
  }

  public readArtifact(
    projectId: string,
    id: string,
    relativePath: string,
  ): { artifact: KnowledgeArtifact; data: Buffer } | null {
    const existing = this.getById(projectId, id);
    if (!existing) return null;
    const found = existing.artifacts.find((a) => a.relativePath === relativePath);
    if (!found) return null;
    const data = this.artifacts.readArtifact(projectId, found.relativePath);
    return { artifact: found, data };
  }

  public removeArtifact(
    projectId: string,
    id: string,
    relativePath: string,
  ): KnowledgeItem | null {
    return this.database.transaction(() => {
      const existing = this.getById(projectId, id);
      if (!existing) return null;
      const found = existing.artifacts.find((a) => a.relativePath === relativePath);
      if (!found) return null;

      try {
        this.artifacts.deleteArtifact(projectId, found.relativePath);
      } catch {
        // 이미 삭제된 파일은 무시하고 메타데이터 정리
      }
      const nextArtifacts = existing.artifacts.filter((a) => a.relativePath !== relativePath);
      this.database.db
        .prepare('UPDATE knowledge_items SET revision = revision + 1, artifacts_json = ?, updated_at = ? WHERE project_id = ? AND id = ?')
        .run(JSON.stringify(nextArtifacts), nowIso(), projectId, id);

      return this.getById(projectId, id);
    });
  }

  private indexKnowledgeSearch(
    projectId: string,
    id: string,
    fields: {
      title: string;
      summary: string;
      contentMd: string;
      userNotesMd: string;
      type: KnowledgeType;
      docCategory: DocumentCategory | null;
      tags: string[];
      sourcePath: string | null;
    },
  ): void {
    const body = [fields.sourcePath ?? '', fields.summary, fields.contentMd, fields.userNotesMd]
      .filter(Boolean)
      .join('\n');
    const tagStr = [fields.type, fields.docCategory ?? '', ...fields.tags].filter(Boolean).join(' ');
    this.search.indexEntry(projectId, 'knowledge', id, fields.title, body, tagStr);
  }

  public getMainLibraryLayoutLabels(): LibraryLayoutLabels {
    const row = this.database.db
      .prepare('SELECT config_json, updated_at FROM library_layout_settings WHERE scope = ?')
      .get('main') as { config_json: string; updated_at: string } | undefined;
    if (!row) {
      return { floors: {}, wings: {}, customWings: [], updatedAt: null };
    }
    try {
      const parsed = JSON.parse(row.config_json) as Record<string, unknown>;
      return LibraryLayoutLabelsSchema.parse({
        floors: parsed.floors ?? {},
        wings: parsed.wings ?? {},
        customWings: parsed.customWings ?? [],
        updatedAt: row.updated_at,
      });
    } catch {
      return { floors: {}, wings: {}, customWings: [], updatedAt: row.updated_at };
    }
  }

  public updateMainLibraryLayoutLabels(rawInput: UpdateLibraryLayoutLabelsInput): LibraryLayoutLabels {
    const input = UpdateLibraryLayoutLabelsInputSchema.parse(rawInput);
    const cleanedFloors: LibraryLayoutLabels['floors'] = {};
    for (const [floorKey, entry] of Object.entries(input.floors)) {
      const code = entry.code?.trim();
      const title = entry.title?.trim();
      if (code || title) {
        cleanedFloors[floorKey] = {
          ...(code ? { code } : {}),
          ...(title ? { title } : {}),
        };
      }
    }
    const cleanedWings: LibraryLayoutLabels['wings'] = {};
    for (const [wingId, label] of Object.entries(input.wings)) {
      const trimmed = label.trim();
      if (trimmed) cleanedWings[wingId] = trimmed;
    }
    const seenCustomIds = new Set<string>();
    const cleanedCustomWings: LibraryLayoutLabels['customWings'] = [];
    for (const cw of input.customWings) {
      const label = cw.label.trim();
      if (!label || seenCustomIds.has(cw.id)) continue;
      seenCustomIds.add(cw.id);
      cleanedCustomWings.push({
        id: cw.id,
        floorNumber: cw.floorNumber,
        label,
        ...(cw.color ? { color: cw.color } : {}),
      });
    }

    const updatedAt = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO library_layout_settings (scope, config_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(scope) DO UPDATE SET
           config_json = excluded.config_json,
           updated_at = excluded.updated_at`,
      )
      .run('main', JSON.stringify({ floors: cleanedFloors, wings: cleanedWings, customWings: cleanedCustomWings }), updatedAt);

    return {
      floors: cleanedFloors,
      wings: cleanedWings,
      customWings: cleanedCustomWings,
      updatedAt,
    };
  }

  private assertSession(projectId:string, sessionId:string|null|undefined):void {
    if (sessionId && !this.database.db.prepare('SELECT id FROM work_sessions WHERE project_id=? AND id=?').get(projectId,sessionId))
      throw Object.assign(new Error('Session must belong to the same project'),{statusCode:400});
  }
  private touchSession(id:string|null|undefined):void {
    if(id)this.database.db.prepare('UPDATE work_sessions SET updated_at=? WHERE id=?').run(nowIso(),id);
  }
  private mapRow(row: KnowledgeRow): KnowledgeItem {
    return {
      sessionId:row.session_id??null, revision:row.revision, execution:JSON.parse(row.execution_json??'{}'),
      id: row.id,
      projectId: row.project_id,
      type: row.type,
      title: row.title,
      summary: row.summary,
      contentMd: row.content_md,
      userNotesMd: row.user_notes_md ?? '',
      status: row.status,
      tags: JSON.parse(row.tags_json) as string[],
      sourceTool: row.source_tool,
      sourcePath: row.source_path ?? null,
      docCategory: row.doc_category ?? null,
      docCategoryLocked: row.doc_category_locked === 1,
      contentHash: row.content_hash ?? null,
      sourceModifiedAt: row.source_modified_at ?? null,
      firstCollectedAt: row.first_collected_at ?? null,
      lastSyncedAt: row.last_synced_at ?? null,
      isAutoCollected: row.is_auto_collected === 1,
      sourceExists: row.source_exists !== 0,
      artifacts: JSON.parse(row.artifacts_json) as KnowledgeArtifact[],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
