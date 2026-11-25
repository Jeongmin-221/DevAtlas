import type {
  CreateKnowledgeInput,
  KnowledgeArtifact,
  KnowledgeItem,
  KnowledgeStatus,
  KnowledgeType,
  UpdateKnowledgeInput,
} from '@devatlas/shared';
import type { ArtifactStore } from '../storage/artifacts.js';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';
import type { LinkService } from './link-service.js';
import type { SearchService } from './search-service.js';

interface KnowledgeRow {
  id: string;
  project_id: string;
  type: KnowledgeType;
  title: string;
  summary: string;
  content_md: string;
  status: KnowledgeStatus;
  tags_json: string;
  source_tool: string;
  artifacts_json: string;
  created_at: string;
  updated_at: string;
}

export interface ListKnowledgeFilter {
  type?: KnowledgeType;
  status?: KnowledgeStatus;
  tag?: string;
  query?: string;
  limit?: number;
}

export class KnowledgeService {
  constructor(
    private readonly database: DevAtlasDatabase,
    private readonly artifacts: ArtifactStore,
    private readonly links: LinkService,
    private readonly search: SearchService,
  ) {}

  public create(projectId: string, input: CreateKnowledgeInput): KnowledgeItem {
    const id = newId('kn');
    const now = nowIso();
    const tags = Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean)));
    const sourceTool = input.sourceTool ?? 'web';
    const summary = input.summary ?? '';
    const contentMd = input.contentMd ?? '';

    this.database.db
      .prepare(
        `INSERT INTO knowledge_items (
          id, project_id, type, title, summary, content_md, status,
          tags_json, source_tool, artifacts_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
      )
      .run(
        id,
        projectId,
        input.type,
        input.title.trim(),
        summary,
        contentMd,
        input.status ?? 'active',
        JSON.stringify(tags),
        sourceTool,
        now,
        now,
      );

    this.search.indexEntry(
      projectId,
      'knowledge',
      id,
      input.title.trim(),
      `${summary}\n${contentMd}`,
      `${input.type} ${tags.join(' ')}`,
    );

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

    this.links.syncInlineLinks(projectId, 'knowledge', id, contentMd, sourceTool);

    return this.getById(projectId, id)!;
  }

  public list(projectId: string, filter?: ListKnowledgeFilter): KnowledgeItem[] {
    const clauses = ['project_id = ?'];
    const params: Array<string | number> = [projectId];

    if (filter?.type) {
      clauses.push('type = ?');
      params.push(filter.type);
    }
    if (filter?.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter?.tag) {
      clauses.push('tags_json LIKE ?');
      params.push(`%"${filter.tag}"%`);
    }
    if (filter?.query?.trim()) {
      const pat = `%${filter.query.trim()}%`;
      clauses.push('(title LIKE ? OR summary LIKE ? OR content_md LIKE ? OR tags_json LIKE ?)');
      params.push(pat, pat, pat, pat);
    }

    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), 500);
    params.push(limit);

    const rows = this.database.db
      .prepare(
        `SELECT * FROM knowledge_items
         WHERE ${clauses.join(' AND ')}
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(...params) as unknown as KnowledgeRow[];

    return rows.map((r) => this.mapRow(r));
  }

  public getById(projectId: string, id: string): KnowledgeItem | null {
    const row = this.database.db
      .prepare('SELECT * FROM knowledge_items WHERE project_id = ? AND id = ?')
      .get(projectId, id) as KnowledgeRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  public update(projectId: string, id: string, input: UpdateKnowledgeInput): KnowledgeItem | null {
    const existing = this.getById(projectId, id);
    if (!existing) return null;

    const nextType = input.type ?? existing.type;
    const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
    const nextSummary = input.summary !== undefined ? input.summary : existing.summary;
    const nextContent = input.contentMd !== undefined ? input.contentMd : existing.contentMd;
    const nextStatus = input.status ?? existing.status;
    const nextTags =
      input.tags !== undefined
        ? Array.from(new Set(input.tags.map((t) => t.trim()).filter(Boolean)))
        : existing.tags;
    const updatedAt = nowIso();

    this.database.db
      .prepare(
        `UPDATE knowledge_items
         SET type = ?, title = ?, summary = ?, content_md = ?,
             status = ?, tags_json = ?, updated_at = ?
         WHERE project_id = ? AND id = ?`,
      )
      .run(
        nextType,
        nextTitle,
        nextSummary,
        nextContent,
        nextStatus,
        JSON.stringify(nextTags),
        updatedAt,
        projectId,
        id,
      );

    this.search.indexEntry(
      projectId,
      'knowledge',
      id,
      nextTitle,
      `${nextSummary}\n${nextContent}`,
      `${nextType} ${nextTags.join(' ')}`,
    );
    this.links.syncInlineLinks(projectId, 'knowledge', id, nextContent, existing.sourceTool);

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
    const existing = this.getById(projectId, id);
    if (!existing) return null;

    const artifact = this.artifacts.saveArtifact(projectId, fileName, data, mimeType);
    const nextArtifacts: KnowledgeArtifact[] = [...existing.artifacts, artifact];

    this.database.db
      .prepare('UPDATE knowledge_items SET artifacts_json = ?, updated_at = ? WHERE project_id = ? AND id = ?')
      .run(JSON.stringify(nextArtifacts), nowIso(), projectId, id);

    return this.getById(projectId, id);
  }

  public readArtifact(projectId: string, id: string, relativePath: string): { artifact: KnowledgeArtifact; data: Buffer } | null {
    const existing = this.getById(projectId, id);
    if (!existing) return null;
    const found = existing.artifacts.find((a) => a.relativePath === relativePath);
    if (!found) return null;
    const data = this.artifacts.readArtifact(projectId, found.relativePath);
    return { artifact: found, data };
  }

  private mapRow(row: KnowledgeRow): KnowledgeItem {
    return {
      id: row.id,
      projectId: row.project_id,
      type: row.type,
      title: row.title,
      summary: row.summary,
      contentMd: row.content_md,
      status: row.status,
      tags: JSON.parse(row.tags_json) as string[],
      sourceTool: row.source_tool,
      artifacts: JSON.parse(row.artifacts_json) as KnowledgeArtifact[],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
