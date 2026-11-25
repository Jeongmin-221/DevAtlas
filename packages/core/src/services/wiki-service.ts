import {
  slugify,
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
  id: string;
  project_id: string;
  slug: string;
  category: WikiCategory;
  title: string;
  status: WikiStatus;
  last_synced_snapshot_id: string | null;
  created_at: string;
  updated_at: string;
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

  public listPages(projectId: string, category?: WikiCategory): WikiPage[] {
    const rows = category
      ? (this.database.db
          .prepare(
            `SELECT * FROM wiki_pages
             WHERE project_id = ? AND category = ?
             ORDER BY updated_at DESC`,
          )
          .all(projectId, category) as unknown as WikiPageRow[])
      : (this.database.db
          .prepare(
            `SELECT * FROM wiki_pages
             WHERE project_id = ?
             ORDER BY category ASC, updated_at DESC`,
          )
          .all(projectId) as unknown as WikiPageRow[]);

    return rows.map((r) => this.hydratePage(r));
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
    const slug = input.slug ? slugify(input.slug) : slugify(input.title);
    const existing = this.getPage(projectId, slug);
    const actor = options?.actor ?? 'web';
    const now = nowIso();
    const latestSnapshot = this.codeGraph.getLatestCompletedSnapshot(projectId);

    const pageId = existing?.id ?? newId('wk');

    // 보호 모드일 경우 기존 static_analysis 블록을 보존하고 AI 입력 블록은 ai_inferred 또는 development_doc로 태깅
    const normalizedInputBlocks: WikiBlockInput[] = input.blocks
      .filter((b) => !(options?.protectFactBlocks && b.provenance === 'static_analysis'))
      .map((b) => {
        const resolvedProvenance: WikiProvenance =
          options?.forceProvenance === 'ai_inferred'
            ? b.provenance === 'development_doc'
              ? 'development_doc'
              : 'ai_inferred'
            : (options?.forceProvenance ?? b.provenance ?? 'human_verified');
        return {
          ...b,
          blockType:
            options?.forceProvenance === 'ai_inferred' && b.blockType === 'fact'
              ? 'inference'
              : b.blockType,
          provenance: resolvedProvenance,
          confidence:
            resolvedProvenance === 'ai_inferred'
              ? (b.confidence ?? 'medium')
              : (b.confidence ?? null),
        };
      });

    const preservedFactBlocks = options?.protectFactBlocks && existing
      ? existing.blocks.filter((b) => b.provenance === 'static_analysis')
      : [];

    const allSourceKeys = Array.from(
      new Set(normalizedInputBlocks.flatMap((b) => b.sourceKeys ?? [])),
    );
    const currentHashes = this.codeGraph.getNodeHashesByKeys(
      projectId,
      allSourceKeys,
      latestSnapshot?.id,
    );

    this.database.transaction(() => {
      if (existing) {
        this.database.db
          .prepare(
            `UPDATE wiki_pages
             SET category = ?, title = ?, status = ?, last_synced_snapshot_id = COALESCE(?, last_synced_snapshot_id), updated_at = ?
             WHERE id = ?`,
          )
          .run(
            input.category,
            input.title.trim(),
            input.status ?? existing.status,
            latestSnapshot?.id ?? null,
            now,
            pageId,
          );
        this.database.db.prepare('DELETE FROM wiki_blocks WHERE page_id = ?').run(pageId);
      } else {
        this.database.db
          .prepare(
            `INSERT INTO wiki_pages (
              id, project_id, slug, category, title, status,
              last_synced_snapshot_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            pageId,
            projectId,
            slug,
            input.category,
            input.title.trim(),
            input.status ?? 'draft',
            latestSnapshot?.id ?? null,
            now,
            now,
          );
      }

      const insertBlock = this.database.db.prepare(
        `INSERT INTO wiki_blocks (
          id, page_id, sort_order, block_type, heading, content_md,
          provenance, confidence, source_keys_json, source_hashes_json,
          is_stale, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      let sortOrder = 0;

      for (const factBlock of preservedFactBlocks) {
        insertBlock.run(
          factBlock.id,
          pageId,
          sortOrder++,
          factBlock.blockType,
          factBlock.heading,
          factBlock.contentMd,
          factBlock.provenance,
          factBlock.confidence,
          JSON.stringify(factBlock.sourceKeys),
          JSON.stringify(factBlock.sourceHashes),
          factBlock.isStale ? 1 : 0,
          factBlock.updatedAt,
        );
      }

      for (const block of normalizedInputBlocks) {
        const blockSourceKeys = Array.from(new Set(block.sourceKeys ?? []));
        const blockHashes: Record<string, string> = {};
        for (const key of blockSourceKeys) {
          if (currentHashes[key]) blockHashes[key] = currentHashes[key]!;
        }

        insertBlock.run(
          block.id || newId('wb'),
          pageId,
          sortOrder++,
          block.blockType,
          block.heading.trim(),
          block.contentMd,
          block.provenance ?? 'human_verified',
          block.confidence ?? null,
          JSON.stringify(blockSourceKeys),
          JSON.stringify(blockHashes),
          0,
          now,
        );
      }
    });

    const saved = this.getPage(projectId, pageId)!;
    this.reindexPage(saved);

    if (input.linkedRefs) {
      for (const ref of input.linkedRefs) {
        this.links.createLink(projectId, {
          sourceType: 'wiki_page',
          sourceId: saved.id,
          targetType: ref.targetType,
          targetId: ref.targetId,
          relation: ref.relation ?? (ref.targetType === 'code_node' ? 'documents' : 'references'),
          createdBy: actor,
        });
      }
    }

    for (const block of saved.blocks) {
      for (const key of block.sourceKeys) {
        this.links.createLink(projectId, {
          sourceType: 'wiki_page',
          sourceId: saved.id,
          targetType: 'code_node',
          targetId: key,
          relation: 'documents',
          createdBy: actor,
        });
      }
      this.links.syncInlineLinks(projectId, 'wiki_page', saved.id, block.contentMd, actor);
    }

    return saved;
  }

  public deletePage(projectId: string, idOrSlug: string): boolean {
    const existing = this.getPage(projectId, idOrSlug);
    if (!existing) return false;

    const res = this.database.db
      .prepare('DELETE FROM wiki_pages WHERE project_id = ? AND id = ?')
      .run(projectId, existing.id);
    this.search.removeEntry(projectId, 'wiki_page', existing.id);
    this.links.removeAllLinksForEntity(projectId, 'wiki_page', existing.id);
    return Number(res.changes ?? 0) > 0;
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
    const project = this.projects.getById(projectId);
    const graph = this.codeGraph.getGraph(projectId, snapshotId);
    if (!project || !graph) {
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
            if (!nextHash || (prevHash && prevHash !== nextHash)) {
              changed = true;
              break;
            }
          }

          if (changed) {
            pageHasStale = true;
            staleBlocksCount += 1;
            this.database.db
              .prepare('UPDATE wiki_blocks SET is_stale = 1, updated_at = ? WHERE id = ?')
              .run(now, block.id);
          }
        }

        if (pageHasStale && page.status !== 'needs_review') {
          this.database.db
            .prepare(`UPDATE wiki_pages SET status = 'needs_review', updated_at = ? WHERE id = ?`)
            .run(now, page.id);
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
        .prepare('UPDATE wiki_pages SET last_synced_snapshot_id = ?, updated_at = ? WHERE id = ?')
        .run(params.snapshotId, now, existing.id);
    });

    const refreshed = this.getPage(projectId, existing.id);
    if (refreshed) {
      this.reindexPage(refreshed);
      this.links.syncInlineLinks(projectId, 'wiki_page', refreshed.id, params.contentMd, 'static_analyzer');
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
      updatedAt: b.updated_at,
    }));

    return {
      id: row.id,
      projectId: row.project_id,
      slug: row.slug,
      category: row.category,
      title: row.title,
      status: row.status,
      lastSyncedSnapshotId: row.last_synced_snapshot_id,
      blocks,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
