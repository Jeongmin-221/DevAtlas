import {
  slugify,
  extractInlineEntityRefs,
  type WikiListFilter,
  type WikiEvidenceReview,
  type UpsertWikiPageInput,
  type WikiBlock,
  type WikiBlockInput,
  type WikiBlockType,
  type WikiCategory,
  type WikiConfidence,
  type WikiPage,
  type WikiProvenance,
  type WikiStatus,
} from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';
import type { CodeGraphService } from './code-graph-service.js';
import type { LinkService } from './link-service.js';
import type { ProjectService } from './project-service.js';
import type { SearchService } from './search-service.js';

interface WikiPageRow {
  parent_id: string | null;
  id: string;
  project_id: string;
  slug: string;
  category: WikiCategory;
  title: string;
  status: WikiStatus;
  last_synced_snapshot_id: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
}

interface WikiBlockRow {
  id: string;
  page_id: string;
  sort_order: number;
  block_type: WikiBlockType;
  heading: string;
  content_md: string;
  provenance: WikiProvenance;
  confidence: WikiConfidence | null;
  source_keys_json: string;
  source_hashes_json: string;
  is_stale: number;
  created_by: string;
  updated_by: string;
  updated_at: string;
}

export interface UpsertWikiOptions {
  actor?: string;
  /**
   * true일 경우 기존 static_analysis 사실 블록은 유지하고 AI가 임의로 덮어쓰지 못하게 보호한다.
   */
  protectFactBlocks?: boolean;
  /**
   * MCP AI 도구가 작성할 때 provenance를 ai_inferred로 강제 태깅한다.
   */
  forceProvenance?: WikiProvenance;
}

export class WikiService {
  constructor(
    private readonly database: DevAtlasDatabase,
    private readonly projects: ProjectService,
    private readonly codeGraph: CodeGraphService,
    private readonly links: LinkService,
    private readonly search: SearchService,
  ) {}

  public listPages(projectId: string, categoryOrFilter?: WikiCategory | WikiListFilter): WikiPage[] {
    const filter = typeof categoryOrFilter === 'string' ? { category: categoryOrFilter } : categoryOrFilter;
    const clauses = ['project_id = ?'];
    const params = [projectId];
    if (filter?.category) {
      clauses.push('category = ?');
      params.push(filter.category);
    }
    if (filter?.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter?.q) {
      const matches = this.search.search(projectId, filter.q, { entityTypes: ['wiki_page'], limit: 100 });
      if (!matches.length) return [];
      clauses.push(`id IN (${matches.map(() => '?').join(',')})`);
      params.push(...matches.map((match) => match.entityId));
    }
    const rows = this.database.db.prepare(
      `SELECT * FROM wiki_pages WHERE ${clauses.join(' AND ')} ORDER BY category, updated_at DESC, id`,
    ).all(...params) as unknown as WikiPageRow[];
    return rows.map((row) => this.hydratePage(row));
  }

  public evidenceForPage(page: WikiPage): WikiEvidenceReview {
    const snapshotId = this.codeGraph.getLatestCompletedSnapshot(page.projectId)?.id ?? null;
    const hashes = snapshotId
      ? this.codeGraph.getNodeHashesByKeys(page.projectId, page.blocks.flatMap((block) => block.sourceKeys), snapshotId)
      : {};
    const byBlock: WikiEvidenceReview['byBlock'] = {};
    for (const block of page.blocks) {
      byBlock[block.id] = Object.fromEntries(block.sourceKeys.map((key) => {
        const recorded = Object.hasOwn(block.sourceHashes, key) ? block.sourceHashes[key] : undefined;
        const current = Object.hasOwn(hashes, key) ? hashes[key] : undefined;
        const state = !snapshotId ? 'unverified' : !current ? 'removed' :
          !recorded ? 'unverified' : current !== recorded ? 'changed' : 'current';
        return [key, state];
      }));
    }
    return { snapshotId, byBlock };
  }

  public getPage(projectId: string, idOrSlug: string): WikiPage | null {
    const row = this.database.db
      .prepare('SELECT * FROM wiki_pages WHERE project_id = ? AND (id = ? OR slug = ?)')
      .get(projectId, idOrSlug, idOrSlug) as WikiPageRow | undefined;
    return row ? this.hydratePage(row) : null;
  }

  public upsertPage(
    projectId: string,
    input: UpsertWikiPageInput,
    options?: UpsertWikiOptions,
  ): WikiPage {
    return this.database.transaction(() => {
      const slug = input.slug ? slugify(input.slug) : slugify(input.title);
      const existing = this.getPage(projectId, slug);
      const actor = options?.actor ?? 'web';
      const ai = options?.forceProvenance === 'ai_inferred';
      const operation = input.operation ?? 'merge';
      const now = nowIso();
      const pageId = existing?.id ?? newId('wk');
      const current = existing?.blocks ?? [];
      const byId = new Map(current.map(b => [b.id, b]));
      const reject = (message: string, statusCode = 409): never => {
        throw Object.assign(new Error(message), { statusCode });
      };
      if (existing && input.expectedRevision !== undefined && input.expectedRevision !== existing.revision) {
        reject(`Wiki revision conflict: expected ${input.expectedRevision}, current ${existing.revision}`);
      }
      if (!existing && (operation !== 'merge' || input.expectedRevision !== undefined)) {
        reject('Wiki page no longer exists');
      }
      if (existing && operation !== 'merge' && input.expectedRevision === undefined) {
        reject('expectedRevision is required for destructive wiki operations', 428);
      }
      if (operation !== 'delete_blocks' && input.deleteBlockIds?.length) reject('Use operation=delete_blocks', 400);
      if (operation === 'delete_blocks' && input.blocks.length) reject('Block deletion cannot include edits', 400);
      if (ai && operation === 'replace') reject('MCP cannot replace an entire wiki page', 403);

      const snapshotId = this.codeGraph.getLatestCompletedSnapshot(projectId)?.id ?? null;
      if (input.expectedSnapshotId !== undefined && input.expectedSnapshotId !== snapshotId) {
        reject('Wiki evidence snapshot conflict: inspect the latest completed analysis');
      }
      if (existing && input.parentId !== undefined && input.expectedRevision === undefined) {
        reject('expectedRevision is required to move a wiki page', 428);
      }
      const parentId = input.parentId !== undefined ? input.parentId : existing?.parentId ?? null;
      if (input.parentId) this.validateParent(projectId, pageId, input.parentId);

      const assertEditable = (old: WikiBlock): void => {
        if (old.provenance === 'static_analysis' && actor !== 'static_analyzer') reject('Static analysis blocks are protected', 403);
        if (ai && old.provenance !== 'ai_inferred') reject('MCP cannot overwrite user or document blocks', 403);
      };
      let blocks = [...current];
      if (operation === 'delete_blocks') {
        for (const id of input.deleteBlockIds ?? []) {
          const old = byId.get(id);
          if (!old) reject('Wiki block not found', 404);
          assertEditable(old!);
        }
        blocks = blocks.filter(b => !input.deleteBlockIds?.includes(b.id));
      } else {
        const seen = new Set<string>();
        const updates: WikiBlock[] = [];
        for (const raw of input.blocks) {
          if (raw.id && seen.has(raw.id)) reject('Duplicate wiki block ID', 400);
          if (raw.id) seen.add(raw.id);
          const old = raw.id ? byId.get(raw.id) : undefined;
          if (raw.id && !old) reject('Wiki block does not belong to this page', 404);
          // An unchanged round trip preserves every metadata field and needs no write permission.
          if (!raw.confirmEvidence && old && raw.blockType === old.blockType && raw.heading.trim() === old.heading &&
              raw.contentMd === old.contentMd && (raw.provenance ?? 'human_verified') === old.provenance &&
              (raw.confidence ?? null) === old.confidence &&
              JSON.stringify(raw.sourceKeys ?? []) === JSON.stringify(old.sourceKeys)) {
            updates.push(old);
            continue;
          }
          if (old) {
            if (input.expectedRevision === undefined) reject('expectedRevision is required to edit existing wiki blocks', 428);
            assertEditable(old);
          }
          const provenance = ai
            ? raw.provenance === 'development_doc' ? 'development_doc' : 'ai_inferred'
            : options?.forceProvenance ?? raw.provenance ?? 'human_verified';
          if (provenance === 'static_analysis' && actor !== 'static_analyzer') reject('Only the analyzer can author static facts', 403);
          const inlineKeys = extractInlineEntityRefs(raw.contentMd)
            .filter((ref) => ref.entityType === 'code_node').map((ref) => ref.targetId);
          const keys = [...new Set([...(raw.sourceKeys ?? []), ...inlineKeys])];
          const latest = this.codeGraph.getNodeHashesByKeys(projectId, keys, snapshotId ?? undefined);
          const latestHash = (key: string) => Object.hasOwn(latest, key) ? latest[key] : undefined;
          if (raw.confirmEvidence) {
            if (!old || !input.expectedSnapshotId) reject('Evidence confirmation requires an existing block and expectedSnapshotId', 400);
            if (!keys.length || keys.some((key) => !latestHash(key))) {
              reject('Evidence confirmation requires current code references. Replace or remove outdated references first.', 400);
            }
          }
          const hashes = Object.fromEntries(keys.flatMap((key) => {
            const hash = !raw.confirmEvidence && old?.sourceKeys.includes(key)
              ? (Object.hasOwn(old.sourceHashes, key) ? old.sourceHashes[key] : undefined) : latestHash(key);
            return hash ? [[key, hash]] : [];
          }));
          const stale = keys.some((key) => !Object.hasOwn(hashes, key) || hashes[key] !== latestHash(key));
          updates.push({
            id: old?.id ?? newId('wb'), pageId, sortOrder: old?.sortOrder ?? blocks.length + updates.length,
            blockType: ai && raw.blockType === 'fact' ? 'inference' : raw.blockType,
            heading: raw.heading.trim(), contentMd: raw.contentMd, provenance,
            confidence: provenance === 'ai_inferred' ? raw.confidence ?? 'medium' : raw.confidence ?? null,
            sourceKeys: keys, sourceHashes: hashes, isStale: stale,
            createdBy: old?.createdBy ?? actor, updatedBy: actor, updatedAt: now,
          });
        }
        if (operation === 'replace') {
          blocks = [...current.filter(b => b.provenance === 'static_analysis'),
            ...updates.filter(b => b.provenance !== 'static_analysis')];
          blocks = blocks.map((b, i) => ({ ...b, sortOrder: i }));
        } else {
          let nextOrder = Math.max(-1, ...current.map(b => b.sortOrder)) + 1;
          for (const update of updates) {
            const index = blocks.findIndex(b => b.id === update.id);
            if (index >= 0) blocks[index] = update;
            else blocks.push({ ...update, sortOrder: nextOrder++ });
          }
        }
      }

      const requestedStatus = (!existing || input.expectedRevision !== undefined) ? input.status : undefined;
      const status = blocks.some((block) => block.isStale)
        ? 'needs_review' : requestedStatus ?? existing?.status ?? 'draft';
      if (existing) {
        // Legacy clients may append without a revision, but never overwrite page metadata.
        const metadata = input.expectedRevision !== undefined;
        this.database.db.prepare(`UPDATE wiki_pages SET category = ?, title = ?, status = ?, parent_id = ?,
          revision = revision + 1, updated_at = ? WHERE id = ?`).run(
          metadata ? input.category : existing.category,
          metadata ? input.title.trim() : existing.title,
          status, parentId, now, pageId);
      } else {
        this.database.db.prepare(`INSERT INTO wiki_pages
          (id, project_id, slug, category, title, status, parent_id, last_synced_snapshot_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(pageId, projectId, slug, input.category,
            input.title.trim(), status, parentId, snapshotId, now, now);
      }
      // Reinsert unchanged rows verbatim: IDs, ordering, hashes, ownership and timestamps survive.
      this.database.db.prepare('DELETE FROM wiki_blocks WHERE page_id = ?').run(pageId);
      const insert = this.database.db.prepare(`INSERT INTO wiki_blocks
        (id, page_id, sort_order, block_type, heading, content_md, provenance, confidence,
         source_keys_json, source_hashes_json, is_stale, updated_at, created_by, updated_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const b of blocks) insert.run(b.id, pageId, b.sortOrder, b.blockType, b.heading, b.contentMd,
        b.provenance, b.confidence, JSON.stringify(b.sourceKeys), JSON.stringify(b.sourceHashes),
        b.isStale ? 1 : 0, b.updatedAt, b.createdBy ?? 'legacy', b.updatedBy ?? 'legacy');
      const saved = this.getPage(projectId, pageId)!;
      this.reindexPage(saved);
      for (const ref of input.linkedRefs ?? []) this.links.createLink(projectId, {
        sourceType: 'wiki_page', sourceId: pageId, targetType: ref.targetType, targetId: ref.targetId,
        relation: ref.relation ?? (ref.targetType === 'code_node' ? 'documents' : 'references'), createdBy: actor,
      });
      this.links.syncCodeEvidence(projectId, pageId, saved.blocks.flatMap(b => b.sourceKeys), actor);
      this.links.syncInlineLinks(projectId, 'wiki_page', pageId, saved.blocks.map(b => b.contentMd).join('\n'), actor);
      return saved;
    });
  }

  private validateParent(projectId: string, pageId: string, parentId: string): void {
    const visited = new Set([pageId]);
    const lookup = this.database.db.prepare('SELECT parent_id FROM wiki_pages WHERE project_id = ? AND id = ?');
    let current: string | null = parentId;
    while (current) {
      if (visited.has(current)) throw Object.assign(new Error('Wiki hierarchy cannot contain a cycle'), { statusCode: 400 });
      visited.add(current);
      const parent = lookup.get(projectId, current) as { parent_id: string | null } | undefined;
      if (!parent) throw Object.assign(new Error('Wiki parent not found in this project'), { statusCode: 400 });
      current = parent.parent_id;
    }
  }

  public deletePage(projectId: string, idOrSlug: string): boolean {
    return this.database.transaction(() => {
      const existing = this.getPage(projectId, idOrSlug);
      if (!existing) return false;
      this.database.db.prepare(`UPDATE wiki_pages SET parent_id = NULL, revision = revision + 1, updated_at = ?
        WHERE project_id = ? AND parent_id = ?`).run(nowIso(), projectId, existing.id);
      this.database.db.prepare('DELETE FROM wiki_pages WHERE project_id = ? AND id = ?').run(projectId, existing.id);
      this.search.removeEntry(projectId, 'wiki_page', existing.id);
      this.links.removeAllLinksForEntity(projectId, 'wiki_page', existing.id);
      return true;
    });
  }

  /**
   * 최신 정적 분석 스냅샷을 기준으로:
   * 1) `overview` / `architecture` 위키의 `static_analysis` 사실(Fact) 블록을 생성·갱신한다.
   * 2) 기존 모든 위키 페이지의 `ai_inferred` / `human_verified` 블록 중 참조 코드 해시가 바뀐 블록에 `is_stale = 1`을 표시한다.
   */
  public syncFactsFromSnapshot(
    projectId: string,
    snapshotId: string,
  ): { updatedPages: number; staleBlocksCount: number } {
    return this.database.transaction(() => this.syncPublishedFacts(projectId, snapshotId));
  }

  private syncPublishedFacts(projectId: string, snapshotId: string) {
    const project = this.projects.getById(projectId);
    const graph = this.codeGraph.getGraph(projectId, snapshotId);
    if (!project || !graph || graph.snapshot.status !== 'completed' ||
        this.codeGraph.getLatestCompletedSnapshot(projectId)?.id !== snapshotId) {
      return { updatedPages: 0, staleBlocksCount: 0 };
    }

    const categories = graph.nodes.filter((n) => n.kind === 'category');
    const files = graph.nodes.filter((n) => n.kind === 'file');
    const symbols = graph.nodes.filter((n) =>
      ['class', 'interface', 'function', 'method'].includes(n.kind),
    );
    const importEdges = graph.edges.filter((e) => e.kind === 'imports');
    const callEdges = graph.edges.filter((e) => e.kind === 'calls');

    const langCounts = new Map<string, number>();
    for (const f of files) {
      const lang = f.language ?? 'other';
      langCounts.set(lang, (langCounts.get(lang) ?? 0) + 1);
    }
    const langLines = Array.from(langCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([lang, count]) => `- **${lang}**: ${count}개 파일`);

    const overviewFactMd = [
      `> 이 블록은 정적 코드 분석 스냅샷(\`${snapshotId}\`)에서 자동 추출된 **검증된 사실(Fact)**입니다.`,
      '',
      `- **프로젝트명**: ${project.name} (\`${project.slug}\`)`,
      `- **Git 브랜치 / 커밋**: ${graph.snapshot.gitBranch ?? 'N/A'} / ${graph.snapshot.gitCommit?.slice(0, 10) ?? 'N/A'}`,
      `- **분석 파일 수**: ${graph.snapshot.fileCount}개`,
      `- **추출 심볼 수**: ${symbols.length}개 (클래스·인터페이스·함수·메서드)`,
      `- **정적 의존성(Import) 엣지**: ${importEdges.length}개`,
      `- **정적 호출(Call) 엣지**: ${callEdges.length}개`,
      '',
      '### 언어별 파일 분포',
      ...(langLines.length > 0 ? langLines : ['- 분석된 파일 없음']),
    ].join('\n');

    const categoryRows = categories
      .map((cat) => {
        const catFiles = files.filter((f) => f.categoryKey === cat.canonicalKey);
        return `- [[${cat.canonicalKey}|${cat.name}]]: ${catFiles.length}개 파일`;
      })
      .sort();

    const depLines = graph.aggregatedEdges
      .slice(0, 20)
      .map(
        (agg) =>
          `- [[${agg.sourceCategory}]] → [[${agg.targetCategory}]] (\`${agg.kind}\`, ${agg.weight}건)`,
      );

    const archFactMd = [
      `> 이 블록은 정적 코드 분석 스냅샷(\`${snapshotId}\`)의 디렉터리·모듈 의존성에서 자동 생성된 **검증된 사실(Fact)**입니다.`,
      '',
      '### 주요 카테고리(모듈) 구조',
      ...(categoryRows.length > 0 ? categoryRows : ['- 카테고리 없음']),
      '',
      '### 카테고리 간 정적 의존성 요약 (상위 20개)',
      ...(depLines.length > 0 ? depLines : ['- 카테고리 간 정적 의존성 없음']),
    ].join('\n');

    const categoryKeys = categories.map((c) => c.canonicalKey);

    this.upsertStaticFactBlockOnPage(projectId, {
      slug: 'overview',
      category: 'overview',
      title: `${project.name} 프로젝트 개요`,
      heading: '코드베이스 정적 분석 요약 (자동 검증 사실)',
      contentMd: overviewFactMd,
      sourceKeys: categoryKeys,
      snapshotId,
    });

    this.upsertStaticFactBlockOnPage(projectId, {
      slug: 'architecture',
      category: 'architecture',
      title: `${project.name} 아키텍처 구조`,
      heading: '모듈 카테고리 및 정적 의존성 지도 (자동 검증 사실)',
      contentMd: archFactMd,
      sourceKeys: categoryKeys,
      snapshotId,
    });

    // 기존 모든 페이지의 비-Fact 블록에 대해 Staleness(드리프트) 감지
    const currentHashMap = new Map<string, string>();
    for (const node of graph.nodes) {
      currentHashMap.set(node.canonicalKey, node.contentHash ?? node.signature ?? 'present');
    }

    const pages = this.listPages(projectId);
    let staleBlocksCount = 0;
    const now = nowIso();

    this.database.transaction(() => {
      for (const page of pages) {
        let pageHasStale = false;
        for (const block of page.blocks) {
          if (block.provenance === 'static_analysis' || block.sourceKeys.length === 0) {
            continue;
          }

          let changed = false;
          for (const key of block.sourceKeys) {
            const prevHash = block.sourceHashes[key];
            const nextHash = currentHashMap.get(key);
            if (!nextHash || prevHash !== nextHash) {
              changed = true;
              break;
            }
          }

          if (changed && !block.isStale) {
            pageHasStale = true;
            staleBlocksCount += 1;
            this.database.db
              .prepare('UPDATE wiki_blocks SET is_stale = 1, updated_at = ? WHERE id = ?')
              .run(now, block.id);
          }
        }

        if (pageHasStale) {
          this.database.db
            .prepare(`UPDATE wiki_pages SET status = 'needs_review', revision = revision + 1, updated_at = ? WHERE id = ?`)
            .run(now, page.id);
          this.reindexPage({ ...page, status: 'needs_review' });
        }
      }
    });

    return { updatedPages: 2, staleBlocksCount };
  }

  private upsertStaticFactBlockOnPage(
    projectId: string,
    params: {
      slug: string;
      category: WikiCategory;
      title: string;
      heading: string;
      contentMd: string;
      sourceKeys: string[];
      snapshotId: string;
    },
  ): void {
    const existing = this.getPage(projectId, params.slug);
    const now = nowIso();
    const currentHashes = this.codeGraph.getNodeHashesByKeys(
      projectId,
      params.sourceKeys,
      params.snapshotId,
    );

    if (!existing) {
      const factBlock: WikiBlockInput = {
        blockType: 'fact',
        heading: params.heading,
        contentMd: params.contentMd,
        provenance: 'static_analysis',
        confidence: 'high',
        sourceKeys: params.sourceKeys,
      };
      const created = this.upsertPage(
        projectId,
        {
          slug: params.slug,
          category: params.category,
          title: params.title,
          status: 'published',
          blocks: [factBlock],
        },
        { actor: 'static_analyzer' },
      );
      this.database.db
        .prepare('UPDATE wiki_pages SET last_synced_snapshot_id = ? WHERE id = ?')
        .run(params.snapshotId, created.id);
      return;
    }

    // 기존 비-Fact 블록(ai_inferred / human_verified)의 source_hashes_json과 is_stale을 보존하면서
    // 오직 static_analysis Fact 블록만 갱신한다.
    const existingFact = existing.blocks.find((b) => b.provenance === 'static_analysis');
    this.database.transaction(() => {
      if (existingFact) {
        this.database.db
          .prepare(
            `UPDATE wiki_blocks
             SET heading = ?, content_md = ?, source_keys_json = ?,
                 source_hashes_json = ?, is_stale = 0, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            params.heading,
            params.contentMd,
            JSON.stringify(params.sourceKeys),
            JSON.stringify(currentHashes),
            now,
            existingFact.id,
          );
      } else {
        this.database.db
          .prepare('UPDATE wiki_blocks SET sort_order = sort_order + 1 WHERE page_id = ?')
          .run(existing.id);
        this.database.db
          .prepare(
            `INSERT INTO wiki_blocks (
              id, page_id, sort_order, block_type, heading, content_md,
              provenance, confidence, source_keys_json, source_hashes_json,
              is_stale, updated_at
            ) VALUES (?, ?, 0, 'fact', ?, ?, 'static_analysis', 'high', ?, ?, 0, ?)`,
          )
          .run(
            newId('wb'),
            existing.id,
            params.heading,
            params.contentMd,
            JSON.stringify(params.sourceKeys),
            JSON.stringify(currentHashes),
            now,
          );
      }

      this.database.db
        .prepare('UPDATE wiki_pages SET last_synced_snapshot_id = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
        .run(params.snapshotId, now, existing.id);
    });

    const refreshed = this.getPage(projectId, existing.id);
    if (refreshed) {
      this.reindexPage(refreshed);
      this.links.syncInlineLinks(projectId, 'wiki_page', refreshed.id, refreshed.blocks.map(b=>b.contentMd).join('\n'), 'static_analyzer');
      this.links.syncCodeEvidence(projectId, refreshed.id, refreshed.blocks.flatMap(b=>b.sourceKeys), 'static_analyzer');
    }
  }

  private reindexPage(page: WikiPage): void {
    const body = page.blocks.map((b) => `${b.heading}\n${b.contentMd}`).join('\n\n');
    const tags = [page.category, page.status, page.slug].join(' ');
    this.search.indexEntry(page.projectId, 'wiki_page', page.id, page.title, body, tags);
  }

  private hydratePage(row: WikiPageRow): WikiPage {
    const blockRows = this.database.db
      .prepare('SELECT * FROM wiki_blocks WHERE page_id = ? ORDER BY sort_order ASC')
      .all(row.id) as unknown as WikiBlockRow[];

    const blocks: WikiBlock[] = blockRows.map((b) => ({
      id: b.id,
      pageId: b.page_id,
      sortOrder: b.sort_order,
      blockType: b.block_type,
      heading: b.heading,
      contentMd: b.content_md,
      provenance: b.provenance,
      confidence: b.confidence,
      sourceKeys: JSON.parse(b.source_keys_json) as string[],
      sourceHashes: JSON.parse(b.source_hashes_json) as Record<string, string>,
      isStale: b.is_stale === 1,
      createdBy: b.created_by,
      updatedBy: b.updated_by,
      updatedAt: b.updated_at,
    }));

    return {
      id: row.id,
      projectId: row.project_id,
      slug: row.slug,
      parentId: row.parent_id,
      category: row.category,
      title: row.title,
      status: row.status,
      lastSyncedSnapshotId: row.last_synced_snapshot_id,
      blocks,
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
