import type {
  AiApproval,
  AiMessage,
  AiRun,
  AiRunEvent,
  AiSession,
  AiSessionMode,
  AiTask,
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
  LibraryLayoutLabels,
  CreateOrchestrationRunInput,
  CreateDeviceEnrollCodeInput,
  DeviceEnrollmentCodeSummary,
  DeviceRole,
  EnrollDeviceInput,
  OrchestrationEvent,
  OrchestrationModelOption,
  OrchestrationRun,
  OrchestrationSettings,
  OrchestrationTask,
  OrchestrationTaskStatus,
  OrchestrationTool,
  PersistedCodeWorld,
  Project,
  RegisteredDevice,
  SearchResult,
  SolarSystemOverview,
  TokenScope,
  UpdateExternalServiceInput,
  UpdateKnowledgeInput,
  UpdateLibraryLayoutLabelsInput,
  UpsertWikiPageInput,
  WikiPage,
  WikiEvidenceReview,
  WorkspaceChat,
  WorkspaceChatTurn,
  WorldGrowthEvent,
} from '@devatlas/shared';

export interface ActiveSessionRobotRun {
  run: AiRun;
  sessionTitle: string;
  tasks: AiTask[];
}

export interface RecentFinishedSessionRobotRun {
  id: string;
  sessionId: string;
  projectId: string;
  title: string;
  tool: OrchestrationTool;
  status: 'completed' | 'failed' | 'cancelled';
  finishedAt: string | null;
  tasks: Array<{
    id: string;
    taskKey: string;
    title: string;
    tool: OrchestrationTool;
    status: OrchestrationTaskStatus;
  }>;
}

export interface AiSessionDetailResponse {
  session: AiSession;
  messages: AiMessage[];
  runs: AiRun[];
  tasks: AiTask[];
  approvals: AiApproval[];
  events: AiRunEvent[];
}

export interface RecentFinishedOrchestration {
  id: string;
  projectId: string;
  title: string | null;
  goal: string;
  orchestratorTool: OrchestrationTool;
  status: 'completed' | 'failed' | 'cancelled';
  finishedAt: string | null;
  tasks: Array<{
    id: string;
    taskKey: string;
    title: string;
    tool: OrchestrationTool;
    status: OrchestrationTaskStatus;
  }>;
}

export interface WorkspaceProjectSummary {
  id: string;
  slug: string;
  name: string;
  canRun: boolean;
}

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
  deviceAuthEnabled?: boolean;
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
    let code: string | undefined;
    try {
      const data = (await res.json()) as { error?: unknown; code?: unknown };
      if (typeof data.error === 'string') msg = data.error;
      else if (data.error) msg = JSON.stringify(data.error);
      if (typeof data.code === 'string') code = data.code;
    } catch {
      // ignore parse failure
    }
    if (res.status === 401 && code === 'DEVICE_AUTH_REQUIRED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('devatlas:device-revoked'));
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
    getLayout: () => request<{ labels: LibraryLayoutLabels }>('/api/v1/library/layout'),
    updateLayout: (input: UpdateLibraryLayoutLabelsInput) =>
      request<{ labels: LibraryLayoutLabels }>('/api/v1/library/layout', {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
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
    capabilities: () => request<{ tools: OrchestrationTool[] }>('/api/v1/workspace/capabilities'),
    sessions: () =>
      request<{
        projects: WorkspaceProjectSummary[];
        sessions?: AiSession[];
        runs: OrchestrationRun[];
        chats: WorkspaceChat[];
        tools: OrchestrationTool[];
        supportedModels: Record<OrchestrationTool, readonly OrchestrationModelOption[]>;
        settings: OrchestrationSettings;
      }>('/api/v1/workspace/sessions'),
    get: (projectId: string, sessionId: string, signal: AbortSignal) =>
      request<{ run: WorkspaceRun | null }>(workspaceUrl(projectId, sessionId), { signal }),
    run: (projectId: string, sessionId: string, revision: number) =>
      request<{ run: WorkspaceRun }>(workspaceUrl(projectId, sessionId), {
        method: 'POST',
        body: JSON.stringify({ expectedRevision: revision }),
      }),
  },
  workspaceChats: {
    list: (projectRef: string) =>
      request<{
        chats: WorkspaceChat[];
        tools: OrchestrationTool[];
        supportedModels: Record<OrchestrationTool, readonly OrchestrationModelOption[]>;
        canRun: boolean;
      }>(`/api/v1/projects/${encodeURIComponent(projectRef)}/workspace-chats`),
    create: (projectRef: string, input: { name: string; tool: OrchestrationTool; model?: string }) =>
      request<{ chat: WorkspaceChat }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/workspace-chats`,
        { method: 'POST', body: JSON.stringify(input) },
      ),
    rename: (projectRef: string, chatId: string, name: string) =>
      request<{ chat: WorkspaceChat }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/workspace-chats/${encodeURIComponent(chatId)}`,
        { method: 'PATCH', body: JSON.stringify({ name }) },
      ),
    delete: (projectRef: string, chatId: string) =>
      request<{ deleted: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/workspace-chats/${encodeURIComponent(chatId)}`,
        { method: 'DELETE' },
      ),
    cancel: (projectRef: string, chatId: string) =>
      request<{ cancelled: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/workspace-chats/${encodeURIComponent(chatId)}/cancel`,
        { method: 'POST', body: '{}' },
      ),
    listTurns: (projectRef: string, chatId: string) =>
      request<{ chat: WorkspaceChat; turns: WorkspaceChatTurn[] }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/workspace-chats/${encodeURIComponent(chatId)}/turns`,
      ),
    sendTurn: (projectRef: string, chatId: string, input: { message: string; requestId: string; model?: string }) =>
      request<{ id: string }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/workspace-chats/${encodeURIComponent(chatId)}/turns`,
        { method: 'POST', body: JSON.stringify(input) },
      ),
    getTurnPatch: (projectRef: string, chatId: string, jobId: string) =>
      request<{ patch: string; baseCommit: string | null }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/workspace-chats/${encodeURIComponent(chatId)}/turns/${encodeURIComponent(jobId)}/patch`,
      ),
  },
  aiSessions: {
    list: (projectRef: string) =>
      request<{
        sessions: AiSession[];
        tools: OrchestrationTool[];
        supportedModels: Record<OrchestrationTool, readonly OrchestrationModelOption[]>;
        settings: OrchestrationSettings;
        canRun: boolean;
      }>(`/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions`),
    create: (
      projectRef: string,
      input: { title?: string; mode?: AiSessionMode; preferredTool?: OrchestrationTool | null; preferredModel?: string | null },
    ) =>
      request<{ session: AiSession }>(`/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    get: (projectRef: string, sessionId: string) =>
      request<AiSessionDetailResponse>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}`,
      ),
    rename: (projectRef: string, sessionId: string, title: string) =>
      request<{ session: AiSession }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}`,
        { method: 'PATCH', body: JSON.stringify({ title }) },
      ),
    delete: (projectRef: string, sessionId: string) =>
      request<{ deleted: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' },
      ),
    sendMessage: (
      projectRef: string,
      sessionId: string,
      input: {
        content: string;
        requestId?: string;
        mode?: AiSessionMode;
        tool?: OrchestrationTool;
        model?: string;
        verifyCommand?: string;
      },
    ) =>
      request<{ userMessage: AiMessage; run: AiRun; queued: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}/messages`,
        { method: 'POST', body: JSON.stringify(input) },
      ),
    cancel: (projectRef: string, sessionId: string) =>
      request<{ cancelled: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}/cancel`,
        { method: 'POST', body: '{}' },
      ),
    requestCommit: (projectRef: string, sessionId: string) =>
      request<{ approval: AiApproval; run: AiRun }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}/request-commit`,
        { method: 'POST', body: '{}' },
      ),
    resolveApproval: (
      projectRef: string,
      sessionId: string,
      approvalId: string,
      input: { decision: 'approve' | 'reject'; note?: string; commitMessage?: string },
    ) =>
      request<{ approval: AiApproval; run: AiRun | null }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(approvalId)}`,
        { method: 'POST', body: JSON.stringify(input) },
      ),
    getWorkingPatch: (projectRef: string, sessionId: string) =>
      request<{ baseCommit: string | null; patch: string; patchTruncated: boolean; changedFiles: string[]; branchName: string | null }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}/working-patch`,
      ),
    getRunPatch: (projectRef: string, sessionId: string, runId: string) =>
      request<{ patch: string; patchTruncated: boolean; baseCommit: string | null }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}/runs/${encodeURIComponent(runId)}/patch`,
      ),
    getTaskPatch: (projectRef: string, sessionId: string, runId: string, taskId: string) =>
      request<{ patch: string; changedFiles: string[] }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/ai-sessions/${encodeURIComponent(sessionId)}/runs/${encodeURIComponent(runId)}/tasks/${encodeURIComponent(taskId)}/patch`,
      ),
  },
  devices: {
    status: () =>
      request<{
        enabled: boolean;
        registered: boolean;
        isAdminDevice: boolean;
        hasAdminDevice: boolean;
        device: RegisteredDevice | null;
        pending: { state: 'pending' | 'approved_ready' | 'revoked'; device: RegisteredDevice } | null;
      }>('/api/v1/devices/status'),
    enroll: (input: EnrollDeviceInput) =>
      request<{ device: RegisteredDevice; expiresAt: string }>('/api/v1/devices/enroll', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    requestApproval: (name: string) =>
      request<{ device: RegisteredDevice; expiresAt: string }>('/api/v1/devices/request', {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),
    claim: () =>
      request<{ device: RegisteredDevice; expiresAt: string }>('/api/v1/devices/claim', {
        method: 'POST',
        body: '{}',
      }),
    logout: () =>
      request<{ ok: boolean }>('/api/v1/devices/logout', {
        method: 'POST',
        body: '{}',
      }),
    list: () =>
      request<{
        currentDeviceId: string;
        isAdminDevice: boolean;
        devices: RegisteredDevice[];
        activeCodes: DeviceEnrollmentCodeSummary[];
      }>('/api/v1/devices'),
    createEnrollCode: (input: Partial<CreateDeviceEnrollCodeInput>) =>
      request<{ code: string; summary: DeviceEnrollmentCodeSummary }>('/api/v1/devices/enroll-codes', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    deleteEnrollCode: (codeId: string) =>
      request<{ deleted: boolean }>(`/api/v1/devices/enroll-codes/${encodeURIComponent(codeId)}`, {
        method: 'DELETE',
      }),
    approve: (deviceId: string, role: DeviceRole = 'member') =>
      request<{ device: RegisteredDevice }>(`/api/v1/devices/${encodeURIComponent(deviceId)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ role }),
      }),
    rename: (deviceId: string, name: string) =>
      request<{ device: RegisteredDevice }>(`/api/v1/devices/${encodeURIComponent(deviceId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }),
    revoke: (deviceId: string) =>
      request<{ revoked: boolean; device: RegisteredDevice | null }>(
        `/api/v1/devices/${encodeURIComponent(deviceId)}/revoke`,
        { method: 'POST', body: '{}' },
      ),
  },
  orchestration: {
    getSettings: () =>
      request<{
        settings: OrchestrationSettings;
        supportedModels: Record<OrchestrationTool, readonly OrchestrationModelOption[]>;
        tools: OrchestrationTool[];
      }>('/api/v1/orchestration/settings'),
    updateSettings: (settings: OrchestrationSettings) =>
      request<{
        settings: OrchestrationSettings;
        supportedModels: Record<OrchestrationTool, readonly OrchestrationModelOption[]>;
        tools: OrchestrationTool[];
      }>('/api/v1/orchestration/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      }),
    listActive: () =>
      request<{
        runs: Array<{ run: OrchestrationRun; tasks: OrchestrationTask[] }>;
        recentFinished?: RecentFinishedOrchestration[];
        sessionRuns?: ActiveSessionRobotRun[];
        recentFinishedSessionRuns?: RecentFinishedSessionRobotRun[];
      }>('/api/v1/orchestrations/active'),
    list: (projectRef: string) =>
      request<{ runs: OrchestrationRun[]; tools: OrchestrationTool[]; canRun: boolean; settings: OrchestrationSettings }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations`,
      ),
    get: (projectRef: string, runId: string) =>
      request<{ run: OrchestrationRun; tasks: OrchestrationTask[]; events: OrchestrationEvent[] }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}`,
      ),
    getPatch: (projectRef: string, runId: string) =>
      request<{ patch: string; baseCommit: string | null; branchName: string | null; commitSha: string | null; patchTruncated: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}/patch`,
      ),
    getTaskPatch: (projectRef: string, runId: string, taskId: string) =>
      request<{ patch: string; changedFiles: string[] }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}/tasks/${encodeURIComponent(taskId)}/patch`,
      ),
    create: (projectRef: string, input: CreateOrchestrationRunInput) =>
      request<{ run: OrchestrationRun }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      ),
    approve: (projectRef: string, runId: string) =>
      request<{ run: OrchestrationRun }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}/approve`,
        {
          method: 'POST',
          body: '{}',
        },
      ),
    commit: (projectRef: string, runId: string) =>
      request<{ run: OrchestrationRun }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}/commit`,
        {
          method: 'POST',
          body: '{}',
        },
      ),
    rework: (projectRef: string, runId: string, feedback?: string) =>
      request<{ run: OrchestrationRun }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}/rework`,
        {
          method: 'POST',
          body: JSON.stringify({ feedback }),
        },
      ),
    cancel: (projectRef: string, runId: string) =>
      request<{ run: OrchestrationRun }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}/cancel`,
        {
          method: 'POST',
          body: '{}',
        },
      ),
    rename: (projectRef: string, runId: string, title: string) =>
      request<{ run: OrchestrationRun }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}`,
        { method: 'PATCH', body: JSON.stringify({ title }) },
      ),
    delete: (projectRef: string, runId: string) =>
      request<{ deleted: boolean }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}`,
        { method: 'DELETE' },
      ),
    saveReport: (projectRef: string, runId: string) =>
      request<{ item: KnowledgeItem }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/orchestrations/${encodeURIComponent(runId)}/save-report`,
        { method: 'POST', body: '{}' },
      ),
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
    deleteArtifact: (projectRef: string, id: string, relativePath: string) =>
      request<{ item: KnowledgeItem }>(
        `/api/v1/projects/${encodeURIComponent(projectRef)}/knowledge/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(relativePath)}`,
        { method: 'DELETE' },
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
