import type {
  WorkSession,
  CreateWorkSessionInput,
  UpdateWorkSessionInput,
  AnalysisSnapshot,
  ApiTokenSummary,
  CodeEdge,
  CodeGraph,
  CodeNode,
  CodeNodeDescription,
  UpsertCodeNodeDescriptionInput,
  CreateEntityLinkInput,
  CreateExternalServiceInput,
  CreateKnowledgeInput,
  CreateProjectInput,
  EntityLink,
  EntityType,
  ExternalService,
  Job,
  KnowledgeItem,
  KnowledgeGraph,
  PersistedCodeWorld,
  Project,
  SearchResult,
  SolarSystemOverview,
  TokenScope,
  UpdateExternalServiceInput,
  UpdateKnowledgeInput,
  UpsertWikiPageInput,
  WikiPage,
  WikiEvidenceReview,
  WorldGrowthEvent,
} from '@devatlas/shared';

export interface WorkspaceRun {
  id: string;
  status: Job['status'];
  error: string | null;
  result: { summary: string; patch: string; baseCommit: string; patchTruncated: boolean } | null;
}

function workspaceUrl(projectId: string, sessionId: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/sessions/${encodeURIComponent(sessionId)}/workspace-run`;
}

export interface AuthMeResponse {
  authMode: 'token' | 'disabled';
  authenticated: boolean;
  principal: {
    tokenId: string;
    name: string;
    scopes: TokenScope[];
    authType: 'token' | 'session' | 'disabled';
  } | null;
}

export interface ProjectWithSnapshot extends Project {
  latestSnapshot: AnalysisSnapshot | null;
}

export interface RelatedEntitiesSummary {
  sessions:Array<{id:string;name:string;status:string}>;
  links: EntityLink[];
  codeNodeKeys: string[];
  knowledgeItems: Array<{ id: string; title: string; type: string; status: string; updatedAt: string }>;
  wikiPages: Array<{ id: string; slug: string; title: string; category: string; status: string }>;
}

export interface NodeInspectionResponse {
  node: CodeNode;
  incomingEdges: CodeEdge[];
  outgoingEdges: CodeEdge[];
  related: RelatedEntitiesSummary;
  description?: CodeNodeDescription | null;
}

export interface FilePreviewResponse {
  filePath: string;
  content: string;
  truncated: boolean;
  totalLines: number;
  sizeBytes: number;
}

class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.body && !(init.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: unknown };
      if (typeof data.error === 'string') msg = data.error;
      else if (data.error) msg = JSON.stringify(data.error);
    } catch {
      // ignore parse failure
    }
    throw new ApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

// 모든 요청은 상대 경로 사용 (로컬 / Tailnet IP / MagicDNS / HTTPS 자동 호환)
export const api = {
  auth: {
    me: () => request<AuthMeResponse>('/api/v1/auth/me'),
    login: (token: string) =>
      request<{ authenticated: boolean }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ token }),
      }),
    logout: () => request<{ ok: boolean }>('/api/v1/auth/logout', { method: 'POST' }),
    listTokens: () => request<{ tokens: ApiTokenSummary[] }>('/api/v1/auth/tokens'),
    createToken: (name: string, scopes: TokenScope[]) =>
      request<{ token: string; summary: ApiTokenSummary }>('/api/v1/auth/tokens', {
        method: 'POST',
        body: JSON.stringify({ name, scopes }),
      }),
    revokeToken: (tokenId: string) =>
      request<{ revoked: boolean }>(`/api/v1/auth/tokens/${encodeURIComponent(tokenId)}`, {
        method: 'DELETE',
      }),
  },

  solarSystem: {
    get: () => request<SolarSystemOverview>('/api/v1/solar-system?view=projects'),
    listServices: (projectRef: string) =>
      request<{ services: ExternalService[] }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/services`,
      ),
    createService: (projectRef: string, input: CreateExternalServiceInput) =>
      request<{ service: ExternalService }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/services`,
        { method: 'POST', body: JSON.stringify(input) },
      ),
    updateService: (projectRef: string, serviceId: string, input: UpdateExternalServiceInput) =>
      request<{ service: ExternalService }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/services/${encodeURIComponent(serviceId)}`,
        { method: 'PATCH', body: JSON.stringify(input) },
      ),
    deleteService: (projectRef: string, serviceId: string) =>
      request<{ deleted: boolean; id: string }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/services/${encodeURIComponent(serviceId)}`,
        { method: 'DELETE' },
      ),
  },

  library: {
    getPersonal: () => request<{ project: Project | null }>('/api/v1/library/personal'),
    ensurePersonal: () => request<{ project: Project }>('/api/v1/library/personal', { method: 'PUT' }),
  },

  projects: {
    list: () => request<{ projects: ProjectWithSnapshot[] }>('/api/v1/projects'),
    create: (input: CreateProjectInput) =>
      request<{ project: Project }>('/api/v1/projects', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    delete: (projectRef: string) =>
      request<{ deleted: boolean }>(`/api/v1/projects/${encodeURIComponent(projectRef)}`, {
        method: 'DELETE',
      }),
    previewFile: (projectRef: string, filePath: string) =>
      request<FilePreviewResponse>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/files/preview?path=${encodeURIComponent(filePath)}`,
      ),
  },

  analysis: {
    triggerSync: (projectRef: string) =>
      request<{ snapshot: AnalysisSnapshot; wikiSync: { updatedPages: number; staleBlocksCount: number } }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/analyze?sync=true`,
        { method: 'POST' },
      ),
    triggerAsync: (projectRef: string) =>
      request<{ job: Job }>(`/api/v1/projects/${encodeURIComponent(projectRef)}/analyze`, {
        method: 'POST',
      }),
    getGraph: (projectRef: string) =>
      request<{ graph: CodeGraph | null }>(`/api/v1/projects/${encodeURIComponent(projectRef)}/graph`),
    getCodeWorld: (projectRef: string) =>
      request<{ world: PersistedCodeWorld | null }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/code-world`,
      ),
    regenerateCodeWorld: (projectRef: string) =>
      request<{ world: PersistedCodeWorld; growth: WorldGrowthEvent }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/code-world/regenerate`,
        { method: 'POST', body: '{}' },
      ),
    inspectNode: (projectRef: string, canonicalKey: string) =>
      request<NodeInspectionResponse>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/nodes/inspect?key=${encodeURIComponent(canonicalKey)}`,
      ),
    listNodeDescriptions: (projectRef: string) =>
      request<{ descriptions: CodeNodeDescription[] }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/nodes/descriptions`,
      ),
    upsertNodeDescription: (projectRef: string, input: UpsertCodeNodeDescriptionInput) =>
      request<{ description: CodeNodeDescription }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/nodes/description`,
        { method: 'PUT', body: JSON.stringify(input) },
      ),
    traceNode: (projectRef: string, canonicalKey: string, depth = 2, direction: 'both' | 'upstream' | 'downstream' = 'both') =>
      request<{ rootKey: string; nodes: CodeNode[]; edges: CodeEdge[] }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/nodes/trace?key=${encodeURIComponent(canonicalKey)}&depth=${depth}&direction=${direction}`,
      ),
  },

  workspace: {
    capabilities: () => request<{ tools: string[] }>('/api/v1/workspace/capabilities'),
    get: (projectId: string, sessionId: string, token: string, signal: AbortSignal) =>
      request<{ run: WorkspaceRun | null }>(workspaceUrl(projectId, sessionId), {
        headers: { 'x-devatlas-execution-token': token }, signal,
      }),
    run: (projectId: string, sessionId: string, revision: number, token: string) =>
      request<{ run: WorkspaceRun }>(workspaceUrl(projectId, sessionId), {
        method: 'POST', body: JSON.stringify({ expectedRevision: revision }),
        headers: { 'x-devatlas-execution-token': token },
      }),
  },
  sessions:{
    list:(p:string)=>request<{sessions:WorkSession[]}>(`/api/v1/projects/${encodeURIComponent(p)}/sessions`),
    get:(p:string,id:string)=>request<{session:WorkSession;items:KnowledgeItem[];related:RelatedEntitiesSummary}>(`/api/v1/projects/${encodeURIComponent(p)}/sessions/${encodeURIComponent(id)}`),
    create:(p:string,input:CreateWorkSessionInput)=>request<{session:WorkSession}>(`/api/v1/projects/${encodeURIComponent(p)}/sessions`,{method:'POST',body:JSON.stringify(input)}),
    update:(p:string,id:string,input:UpdateWorkSessionInput)=>request<{session:WorkSession}>(`/api/v1/projects/${encodeURIComponent(p)}/sessions/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(input)}),
    delete:(p:string,id:string,revision:number)=>request<{deleted:boolean}>(`/api/v1/projects/${encodeURIComponent(p)}/sessions/${encodeURIComponent(id)}?expectedRevision=${revision}`,{method:'DELETE'}),
  },
  knowledge: {
    graph:(p:string,type:EntityType,id:string,depth:number)=>request<{graph:KnowledgeGraph}>(
      `/api/v1/projects/${encodeURIComponent(p)}/knowledge-graph?${new URLSearchParams({type,id,depth:String(depth)})}`,
    ),
    list: (
      projectRef: string,
      params?: {
        sessionId?:string;tags?:string;from?:string;to?:string;dateField?:string;sortBy?:string;sortOrder?:string;offset?:number;
        type?: string;
        docCategory?: string;
        autoCollected?: boolean;
        sourceExists?: boolean;
        q?: string;
        tag?: string;
        limit?: number;
      },
    ) => {
      const qs = new URLSearchParams();
      for(const key of ['sessionId','tags','from','to','dateField','sortBy','sortOrder','offset'] as const)if(params?.[key]!==undefined && params[key]!=='')qs.set(key,String(params[key]));
      if (params?.type) qs.set('type', params.type);
      if (params?.docCategory) qs.set('docCategory', params.docCategory);
      if (params?.autoCollected !== undefined) qs.set('autoCollected', String(params.autoCollected));
      if (params?.sourceExists !== undefined) qs.set('sourceExists', String(params.sourceExists));
      if (params?.q) qs.set('q', params.q);
      if (params?.tag) qs.set('tag', params.tag);
      if (params?.limit) qs.set('limit', String(params.limit));
      const qStr = qs.toString() ? `?${qs.toString()}` : '';
      return request<{ items: KnowledgeItem[] }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/knowledge${qStr}`,
      );
    },
    get: (projectRef: string, id: string) =>
      request<{ item: KnowledgeItem; related: RelatedEntitiesSummary }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/knowledge/${encodeURIComponent(id)}`,
      ),
    create: (projectRef: string, input: CreateKnowledgeInput) =>
      request<{ item: KnowledgeItem }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/knowledge`,
        { method: 'POST', body: JSON.stringify(input) },
      ),
    update: (projectRef: string, id: string, input: UpdateKnowledgeInput) =>
      request<{ item: KnowledgeItem }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/knowledge/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify(input) },
      ),
    delete: (projectRef: string, id: string) =>
      request<{ deleted: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/knowledge/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      ),
    attachArtifact: (projectRef: string, id: string, fileName: string, contentBase64: string, mimeType: string) =>
      request<{ item: KnowledgeItem }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/knowledge/${encodeURIComponent(id)}/artifacts`,
        { method: 'POST', body: JSON.stringify({ fileName, contentBase64, mimeType }) },
      ),
  },

  wiki: {
    list: (projectRef: string, query = '') =>
      request<{ pages: WikiPage[] }>(`/api/v1/projects/${encodeURIComponent(projectRef)}/wiki${query ? '?q='+encodeURIComponent(query) : ''}`),
    get: (projectRef: string, pageRef: string) =>
      request<{ page: WikiPage; related: RelatedEntitiesSummary; evidence: WikiEvidenceReview }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/wiki/${encodeURIComponent(pageRef)}`,
      ),
    upsert: (projectRef: string, input: UpsertWikiPageInput) =>
      request<{ page: WikiPage }>(`/api/v1/projects/${encodeURIComponent(projectRef)}/wiki`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    delete: (projectRef: string, pageRef: string) =>
      request<{ deleted: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/wiki/${encodeURIComponent(pageRef)}`,
        { method: 'DELETE' },
      ),
    syncFacts: (projectRef: string) =>
      request<{ updatedPages: number; staleBlocksCount: number }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/wiki/sync-facts`,
        { method: 'POST' },
      ),
  },

  links: {
    create: (projectRef: string, input: CreateEntityLinkInput) =>
      request<{ link: EntityLink }>(`/api/v1/projects/${encodeURIComponent(projectRef)}/links`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    delete: (projectRef: string, linkId: string) =>
      request<{ deleted: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/links/${encodeURIComponent(linkId)}`,
        { method: 'DELETE' },
      ),
  },

  search: (projectRef: string, q: string, types?: EntityType[]) => {
    const qs = new URLSearchParams({ q });
    if (types?.length) qs.set('types', types.join(','));
    return request<{ query: string; results: SearchResult[] }>(
      `/api/v1/projects/${encodeURIComponent(projectRef)}/search?${qs.toString()}`,
    );
  },
};
