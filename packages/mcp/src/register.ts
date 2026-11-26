import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  CreateKnowledgeInputSchema,
  UpdateKnowledgeInputSchema,
  KnowledgeQuerySchema,
  CreateWorkSessionInputSchema,
  UpdateWorkSessionInputSchema,
  WorkSessionStatusSchema,
  CodeEdgeKindSchema,
  EntityTypeSchema,
  LinkRelationSchema,
  WikiBlockInputSchema,
  WikiCategorySchema,
  WikiStatusSchema,
  type TokenScope,
} from '@devatlas/shared';
import type { AuthPrincipal, CoreContext } from '@devatlas/core';

export interface McpServerOptions {
  actor?: string;
  principal?: AuthPrincipal | null;
}

function asText(payload: unknown): { content: Array<{ type: 'text'; text: string }> } {
  return {
    content: [
      {
        type: 'text',
        text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function createDevAtlasMcpServer(core: CoreContext, options?: McpServerOptions): McpServer {
  const actor = options?.actor ?? (options?.principal ? `mcp:${options.principal.name}` : 'mcp');
  const principal = options?.principal ?? null;

  const assertScope = (required: TokenScope): void => {
    if (!principal) return; // local stdio direct mode
    if (!core.auth.hasScope(principal.scopes, required)) {
      throw new Error(`Forbidden: MCP token "${principal.name}" lacks required scope "${required}".`);
    }
  };

  const resolveProjectOrThrow = (projectIdOrSlug: string) => {
    const project = core.projects.resolveProject(projectIdOrSlug);
    if (!project) {
      throw new Error(`Project not found: ${projectIdOrSlug}`);
    }
    return project;
  };

  const server = new McpServer({
    name: 'devatlas',
    version: '0.1.0',
  });

  // --- Project & Workspace Tools ---
  server.tool('list_projects', '등록된 DevAtlas 프로젝트 목록과 최근 정적 분석 스냅샷 요약을 조회합니다.', {}, async () => {
    assertScope('read');
    const projects = core.projects.list().map((p) => {
      const latest = core.codeGraph.getLatestCompletedSnapshot(p.id);
      return {
        id: p.id,
        slug: p.slug,
        name: p.name,
        description: p.description,
        sourceType: p.sourceType,
        latestSnapshot: latest
          ? {
              id: latest.id,
              completedAt: latest.completedAt,
              fileCount: latest.fileCount,
              nodeCount: latest.nodeCount,
              edgeCount: latest.edgeCount,
              gitBranch: latest.gitBranch,
              gitCommit: latest.gitCommit,
            }
          : null,
      };
    });
    return asText({ projects });
  });

  server.tool(
    'get_project_overview',
    '특정 프로젝트의 구조 요약, 위키 목록, 최근 개발 지식을 통합 조회합니다.',
    { project: z.string().describe('프로젝트 ID 또는 slug') },
    async ({ project: projectRef }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const graph = core.codeGraph.getGraph(project.id);
      const wikiPages = core.wiki.listPages(project.id).map((w) => ({
        id: w.id,
        slug: w.slug,
        title: w.title,
        category: w.category,
        status: w.status,
        hasStaleBlocks: w.blocks.some((b) => b.isStale),
      }));
      const recentKnowledge = core.knowledge.list(project.id, { limit: 15 }).map((k) => ({
        id: k.id,
        type: k.type,
        docCategory: k.docCategory,
        isAutoCollected: k.isAutoCollected,
        sourcePath: k.sourcePath,
        sourceExists: k.sourceExists,
        title: k.title,
        summary: k.summary,
        tags: k.tags,
        updatedAt: k.updatedAt,
      }));
      const collectedDocs = core.knowledge.list(project.id, { isAutoCollected: true, limit: 200 });
      const categories = graph
        ? graph.nodes
            .filter((n) => n.kind === 'category')
            .map((c) => ({
              key: c.canonicalKey,
              name: c.name,
              fileCount: graph.nodes.filter((n) => n.kind === 'file' && n.categoryKey === c.canonicalKey).length,
            }))
        : [];

      return asText({
        project: {
          id: project.id,
          slug: project.slug,
          name: project.name,
          description: project.description,
        },
        snapshot: graph?.snapshot ?? null,
        categories,
        topDependencies: graph?.aggregatedEdges.slice(0, 15) ?? [],
        wikiPages,
        recentKnowledge,
        collectedDocsCount: collectedDocs.length,
        missingSourceDocsCount: collectedDocs.filter((d) => !d.sourceExists).length,
      });
    },
  );

  server.tool(
    'search_workspace',
    '프로젝트의 코드 심볼, 개발 지식, LLM 위키를 통합 FTS5 전문 검색합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      query: z.string().min(1).describe('검색어'),
      entityTypes: z.array(EntityTypeSchema).optional().describe('검색 대상 필터 (code_node, knowledge, wiki_page)'),
      limit: z.number().int().min(1).max(50).optional().default(20),
    },
    async ({ project: projectRef, query, entityTypes, limit }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const results = core.search.search(project.id, query, { entityTypes, limit });
      return asText({ query, count: results.length, results });
    },
  );

  // --- Codebase Structure & Static Dependency Tools ---
  server.tool(
    'get_code_structure',
    '프로젝트의 카테고리·디렉터리·파일 구조와 카테고리 간 정적 의존성을 조회합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      categoryKey: z.string().optional().describe('특정 카테고리만 필터링 (예: category:packages/core)'),
    },
    async ({ project: projectRef, categoryKey }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const graph = core.codeGraph.getGraph(project.id);
      if (!graph) {
        return asText({ message: '완료된 정적 분석 스냅샷이 없습니다. analyze_project를 먼저 실행하세요.' });
      }
      const filteredNodes = categoryKey
        ? graph.nodes.filter((n) => n.categoryKey === categoryKey)
        : graph.nodes.filter((n) => n.kind === 'category' || n.kind === 'file');

      return asText({
        snapshotId: graph.snapshot.id,
        stats: graph.snapshot.stats,
        nodes: filteredNodes.map((n) => ({
          canonicalKey: n.canonicalKey,
          kind: n.kind,
          name: n.name,
          filePath: n.filePath,
          categoryKey: n.categoryKey,
          language: n.language,
          signature: n.signature,
          exported: n.exported,
        })),
        aggregatedEdges: graph.aggregatedEdges,
      });
    },
  );

  server.tool(
    'inspect_code_node',
    '특정 코드 노드(카테고리/파일/심볼)의 정적 의존성, 호출 관계, 연결된 위키와 개발 지식을 조회합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      canonicalKey: z.string().describe('정규 코드 키 (예: file:src/index.ts 또는 symbol:src/a.ts#Foo)'),
    },
    async ({ project: projectRef, canonicalKey }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const inspected = core.codeGraph.inspectNode(project.id, canonicalKey);
      if (!inspected) {
        throw new Error(`Code node not found: ${canonicalKey}`);
      }
      return asText(inspected);
    },
  );

  server.tool(
    'trace_dependencies',
    '특정 코드 노드의 N-hop 상위(upstream) 및 하위(downstream) 정적 의존성/호출 관계를 탐색합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      canonicalKey: z.string().describe('시작 노드 canonicalKey'),
      depth: z.number().int().min(1).max(4).optional().default(2),
      direction: z.enum(['both', 'upstream', 'downstream']).optional().default('both'),
      edgeKinds: z.array(CodeEdgeKindSchema).optional(),
    },
    async ({ project: projectRef, canonicalKey, depth, direction, edgeKinds }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const trace = core.codeGraph.traceDependencies(project.id, canonicalKey, {
        depth,
        direction,
        edgeKinds,
      });
      if (!trace) {
        throw new Error(`Code node not found or no analysis snapshot: ${canonicalKey}`);
      }
      return asText(trace);
    },
  );

  server.tool(
    'analyze_project',
    '프로젝트의 정적 코드 분석을 실행하고 스냅샷 및 위키 Fact 블록을 동기화합니다.',
    { project: z.string().describe('프로젝트 ID 또는 slug') },
    async ({ project: projectRef }) => {
      assertScope('write');
      const project = resolveProjectOrThrow(projectRef);
      const result = await core.analysis.runAnalysisSync(project.id, actor);
      return asText(result);
    },
  );

  // --- Knowledge Store Tools ---
  server.tool(
    'list_knowledge',
    '프로젝트의 개발 지식(자동 수집된 개발 문서, 세션, AI 결과, 의사결정, 실험, 메모) 목록을 조회합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      ...KnowledgeQuerySchema.shape,
      limit: z.number().int().min(1).max(500).optional().default(30),
    },
    async ({ project: projectRef, ...filters }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const items = core.knowledge.list(project.id, KnowledgeQuerySchema.parse(filters));
      return asText({ count: items.length, items });
    },
  );

  server.tool(
    'get_knowledge',
    '특정 개발 지식 항목의 전문과 연결된 코드·위키 링크를 조회합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      id: z.string().describe('지식 ID (kn_...)'),
    },
    async ({ project: projectRef, id }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const item = core.knowledge.getById(project.id, id);
      if (!item) throw new Error(`Knowledge item not found: ${id}`);
      const related = core.links.getRelatedSummary(project.id, 'knowledge', item.id);
      return asText({ item, related });
    },
  );

  server.tool(
    'save_knowledge',
    '작업 세션, AI 결과, 기술적 의사결정, 실험 기록 등을 Git 외부 지식 저장소에 저장하고 코드/위키와 연결합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      ...CreateKnowledgeInputSchema.omit({sourceTool:true}).shape,
    },
    async ({ project: projectRef, ...input }) => {
      assertScope('write');
      const project = resolveProjectOrThrow(projectRef);
      const item = core.knowledge.create(project.id, { ...input, sourceTool: actor });
      return asText({ item });
    },
  );

  server.tool(
    'update_knowledge',
    '기존 개발 지식 항목을 수정합니다. 자동 수집 문서의 분류(docCategory) 변경 및 사용자 메모(userNotesMd) 기록도 지원합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      id: z.string(),
      ...UpdateKnowledgeInputSchema.shape,
    },
    async ({ project: projectRef, id, ...patch }) => {
      assertScope('write');
      const project = resolveProjectOrThrow(projectRef);
      const updated = core.knowledge.update(project.id, id, patch);
      if (!updated) throw new Error(`Knowledge item not found: ${id}`);
      return asText({ item: updated });
    },
  );

  server.tool(
    'delete_knowledge',
    '개발 지식 항목을 삭제합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      id: z.string(),
    },
    async ({ project: projectRef, id }) => {
      assertScope('write');
      const project = resolveProjectOrThrow(projectRef);
      const deleted = core.knowledge.delete(project.id, id);
      return asText({ deleted, id });
    },
  );

  server.tool('list_work_sessions', '프로젝트의 작업 세션을 최근 수정 순으로 조회합니다.', {
    project: z.string(), status: WorkSessionStatusSchema.optional(),
  }, async ({project,status}) => {
    assertScope('read');
    return asText({sessions:core.sessions.list(resolveProjectOrThrow(project).id,status)});
  });

  const getSessionDetails = (projectId:string,id:string) => {
    const session=core.sessions.get(projectId,id);
    if (!session) throw new Error('Work session not found in this project');
    return {session, related:core.links.getRelatedSummary(projectId,'work_session',id)};
  };

  server.tool('get_work_session', '세션과 관련 링크를 조회합니다. 자료는 list_knowledge에 sessionId를 지정해 검색합니다.', {
    project:z.string(), id:z.string(),
  }, async ({project,id}) => {
    assertScope('read');
    return asText(getSessionDetails(resolveProjectOrThrow(project).id,id));
  });

  const sessionChange=z.discriminatedUnion('operation',[
    CreateWorkSessionInputSchema.extend({operation:z.literal('create')}),
    UpdateWorkSessionInputSchema.extend({operation:z.literal('update'),id:z.string()}),
    z.object({operation:z.literal('delete'),id:z.string(),expectedRevision:z.number().int().positive()}),
  ]);
  server.tool('manage_work_session', '세션 생성·수정·종료·재개·삭제. 수정/삭제에 revision이 필요하며 삭제 시 자료를 보존합니다.', {
    project:z.string(), change:sessionChange,
  }, async ({project,change}) => {
    assertScope('write');
    const {id:projectId}=resolveProjectOrThrow(project);
    if(change.operation==='create')return asText({session:core.sessions.create(projectId,change)});
    if(change.operation==='delete'){
      if(!core.sessions.delete(projectId,change.id,change.expectedRevision))throw new Error('Work session not found in this project');
      return asText({deleted:true,id:change.id});
    }
    const session=core.sessions.update(projectId,change.id,change);
    if(!session)throw new Error('Work session not found in this project');
    return asText({session});
  });

  server.resource('project-work-session',new ResourceTemplate('devatlas://project/{slug}/sessions/{id}',{list:undefined}),
    async (uri,{slug,id})=>{
      assertScope('read');
      const details=getSessionDetails(resolveProjectOrThrow(String(slug)).id,String(id));
      return {contents:[{uri:uri.href,mimeType:'application/json',text:JSON.stringify(details)}]};
    });

  // --- LLM Wiki Tools ---
  server.tool(
    'list_wiki_pages',
    '프로젝트의 LLM 위키 문서 목록과 Stale(코드 변경 드리프트) 여부를 조회합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      category: WikiCategorySchema.optional(),
    },
    async ({ project: projectRef, category }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const pages = core.wiki.listPages(project.id, category).map((p) => ({
        id: p.id,
        slug: p.slug,
        category: p.category,
        title: p.title,
        status: p.status,
        blockCount: p.blocks.length,
        staleBlockCount: p.blocks.filter((b) => b.isStale).length,
        updatedAt: p.updatedAt,
      }));
      return asText({ count: pages.length, pages });
    },
  );

  server.tool(
    'get_wiki_page',
    '특정 LLM 위키 문서의 Fact(정적 분석 검증 사실) / AI 추론 / 사용자 메모 블록과 연결 엔티티를 조회합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      page: z.string().describe('위키 페이지 ID 또는 slug'),
    },
    async ({ project: projectRef, page: pageRef }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const page = core.wiki.getPage(project.id, pageRef);
      if (!page) throw new Error(`Wiki page not found: ${pageRef}`);
      const related = core.links.getRelatedSummary(project.id, 'wiki_page', page.id);
      return asText({ page, related });
    },
  );

  server.tool(
    'upsert_wiki_page',
    'AI가 LLM 위키 문서를 생성하거나 추론/기획문서 블록을 갱신합니다. 정적 분석 Fact 블록(static_analysis)은 자동 보호되며, 기획·설계 문서 기반 내용은 development_doc, AI 추론은 ai_inferred로 구분 저장됩니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      slug: z.string().optional(),
      category: WikiCategorySchema,
      title: z.string().min(1),
      status: WikiStatusSchema.optional().default('draft'),
      blocks: z.array(WikiBlockInputSchema).optional().default([]),
      expectedRevision: z.number().int().positive().optional(),
      operation: z.enum(['merge', 'delete_blocks', 'replace']).optional(),
      deleteBlockIds: z.array(z.string()).optional(),
      linkedRefs: z
        .array(
          z.object({
            targetType: EntityTypeSchema,
            targetId: z.string(),
            relation: LinkRelationSchema.optional(),
          }),
        )
        .optional(),
    },
    async ({ project: projectRef, slug, category, title, status, blocks, linkedRefs, expectedRevision, operation, deleteBlockIds }) => {
      assertScope('write');
      const project = resolveProjectOrThrow(projectRef);
      const page = core.wiki.upsertPage(
        project.id,
        { slug, category, title, status, blocks, linkedRefs, expectedRevision, operation, deleteBlockIds },
        {
          actor,
          protectFactBlocks: true,
          forceProvenance: 'ai_inferred',
        },
      );
      return asText({ page });
    },
  );

  // --- Unified Cross-Entity Links ---
  server.tool(
    'link_entities',
    '코드 노드, 개발 지식, LLM 위키 문서 간 양방향 참조 링크를 생성합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      sourceType: EntityTypeSchema,
      sourceId: z.string(),
      targetType: EntityTypeSchema,
      targetId: z.string(),
      relation: LinkRelationSchema.optional().default('references'),
    },
    async ({ project: projectRef, sourceType, sourceId, targetType, targetId, relation }) => {
      assertScope('write');
      const project = resolveProjectOrThrow(projectRef);
      const link = core.links.createLink(project.id, {
        sourceType,
        sourceId,
        targetType,
        targetId,
        relation,
        createdBy: actor,
      });
      return asText({ link });
    },
  );

  server.tool(
    'get_related_entities',
    '특정 코드 노드·지식·위키에 연결된 모든 관련 엔티티를 조회합니다.',
    {
      project: z.string().describe('프로젝트 ID 또는 slug'),
      entityType: EntityTypeSchema,
      entityId: z.string(),
    },
    async ({ project: projectRef, entityType, entityId }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(projectRef);
      const related = core.links.getRelatedSummary(project.id, entityType, entityId);
      return asText({ entityType, entityId, related });
    },
  );

  // --- MCP Resources ---
  server.resource('projects-list', 'devatlas://projects', async (uri) => {
    assertScope('read');
    const projects = core.projects.list();
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(projects, null, 2),
        },
      ],
    };
  });

  server.resource(
    'project-overview',
    new ResourceTemplate('devatlas://project/{slug}/overview', { list: undefined }),
    async (uri, { slug }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(String(slug));
      const overviewPage = core.wiki.getPage(project.id, 'overview');
      const archPage = core.wiki.getPage(project.id, 'architecture');
      const recentKnowledge = core.knowledge.list(project.id, { limit: 10 });

      const sections = [
        `# ${project.name} (${project.slug})`,
        project.description || '',
        '',
        '## Wiki: Overview',
        overviewPage
          ? overviewPage.blocks
              .map((b) => `### [${b.provenance}${b.isStale ? ' | STALE' : ''}] ${b.heading}\n${b.contentMd}`)
              .join('\n\n')
          : '_아직 overview 위키가 없습니다._',
        '',
        '## Wiki: Architecture',
        archPage
          ? archPage.blocks
              .map((b) => `### [${b.provenance}${b.isStale ? ' | STALE' : ''}] ${b.heading}\n${b.contentMd}`)
              .join('\n\n')
          : '_아직 architecture 위키가 없습니다._',
        '',
        '## Recent Knowledge',
        ...recentKnowledge.map((k) => `- [${k.type}] **${k.title}** (\`${k.id}\`): ${k.summary}`),
      ];

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: sections.join('\n'),
          },
        ],
      };
    },
  );

  server.resource(
    'project-wiki-page',
    new ResourceTemplate('devatlas://project/{slug}/wiki/{pageSlug}', { list: undefined }),
    async (uri, { slug, pageSlug }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(String(slug));
      const page = core.wiki.getPage(project.id, String(pageSlug));
      if (!page) throw new Error(`Wiki page not found: ${pageSlug}`);

      const md = [
        `# ${page.title}`,
        `> category: ${page.category} | status: ${page.status}`,
        '',
        ...page.blocks.map(
          (b) =>
            `## ${b.heading}\n` +
            `<!-- provenance: ${b.provenance}, confidence: ${b.confidence ?? 'n/a'}, stale: ${b.isStale} -->\n\n` +
            `${b.contentMd}`,
        ),
      ].join('\n\n');

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: md,
          },
        ],
      };
    },
  );

  server.resource(
    'project-knowledge-item',
    new ResourceTemplate('devatlas://project/{slug}/knowledge/{id}', { list: undefined }),
    async (uri, { slug, id }) => {
      assertScope('read');
      const project = resolveProjectOrThrow(String(slug));
      const item = core.knowledge.getById(project.id, String(id));
      if (!item) throw new Error(`Knowledge item not found: ${id}`);

      const md = [
        `# ${item.title}`,
        `> id: ${item.id} | type: ${item.type} | status: ${item.status} | autoCollected: ${item.isAutoCollected} | docCategory: ${item.docCategory ?? 'n/a'} | sourcePath: ${item.sourcePath ?? 'n/a'} | sourceExists: ${item.sourceExists} | tags: ${item.tags.join(', ')}`,
        '',
        item.summary ? `**요약**: ${item.summary}\n` : '',
        item.contentMd,
        item.userNotesMd ? `\n---\n## 사용자 메모\n\n${item.userNotesMd}` : '',
      ].join('\n');

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: md,
          },
        ],
      };
    },
  );

  return server;
}
