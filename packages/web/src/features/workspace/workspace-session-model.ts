import type {
  AiRunStatus,
  AiSession,
  OrchestrationRun,
  OrchestrationRunStatus,
  OrchestrationTool,
  WorkspaceChat,
} from '@devatlas/shared';
import type { WorkspaceProjectSummary } from '../../api/client';

export type WorkspaceComposerMode = 'orchestration' | OrchestrationTool;
export type WorkspaceSessionKind = 'session' | 'orchestration' | 'chat';
export type WorkspaceVisualStatus = 'running' | 'awaiting' | 'completed' | 'failed' | 'cancelled' | 'idle';

export interface WorkspaceSessionItem {
  key: string;
  id: string;
  kind: WorkspaceSessionKind;
  projectId: string;
  title: string;
  status: WorkspaceVisualStatus;
  statusLabel: string;
  toolLabel: string;
  modelLabel: string | null;
  updatedAt: string;
  isExecuting: boolean;
  isAwaiting: boolean;
  session?: AiSession;
  run?: OrchestrationRun;
  chat?: WorkspaceChat;
}

export interface WorkspaceProjectGroup {
  project: WorkspaceProjectSummary;
  sessions: WorkspaceSessionItem[];
  activeCount: number;
}

export interface ParsedDiffFile {
  path: string;
  added: number;
  removed: number;
  lines: string[];
}

export interface ParsedDiffSummary {
  files: ParsedDiffFile[];
  totalAdded: number;
  totalRemoved: number;
}

export const ORCH_STATUS_LABELS: Record<OrchestrationRunStatus, string> = {
  queued: '대기 중',
  planning: '계획 수립 중',
  awaiting_approval: '계획 승인 대기',
  running: '작업 실행 중',
  integrating: '로컬 브랜치 커밋 중',
  verifying: '테스트 검증 중',
  reviewing: '결과 검토 중',
  awaiting_final_approval: '최종 승인 대기',
  completed: '완료',
  failed: '실패',
  cancelled: '중단됨',
};

export function isOrchestrationExecuting(status?: OrchestrationRunStatus | null): boolean {
  return (
    status === 'queued' ||
    status === 'planning' ||
    status === 'running' ||
    status === 'integrating' ||
    status === 'verifying' ||
    status === 'reviewing'
  );
}

export function isOrchestrationActive(status?: OrchestrationRunStatus | null): boolean {
  return isOrchestrationExecuting(status) || status === 'awaiting_approval' || status === 'awaiting_final_approval';
}

export function visualStatusForOrch(status: OrchestrationRunStatus): WorkspaceVisualStatus {
  if (isOrchestrationExecuting(status)) return 'running';
  if (status === 'awaiting_approval' || status === 'awaiting_final_approval') return 'awaiting';
  if (status === 'completed') return 'completed';
  if (status === 'failed') return 'failed';
  return 'cancelled';
}

export function visualStatusForChat(status: WorkspaceChat['latestStatus']): WorkspaceVisualStatus {
  if (status === 'queued' || status === 'running') return 'running';
  if (status === 'completed') return 'completed';
  if (status === 'failed') return 'failed';
  if (status === 'interrupted') return 'cancelled';
  return 'idle';
}

export function chatStatusLabel(status: WorkspaceChat['latestStatus']): string {
  if (status === 'queued') return '대기 중';
  if (status === 'running') return '응답 생성 중';
  if (status === 'completed') return '완료';
  if (status === 'failed') return '실패';
  if (status === 'interrupted') return '중단됨';
  return '대화 준비';
}

export function deriveTitleFromPrompt(prompt: string): string {
  const firstLine =
    prompt
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? prompt.trim();
  const compact = firstLine.replace(/\s+/g, ' ').trim();
  if (!compact) return '새 작업';
  return compact.length > 52 ? `${compact.slice(0, 51)}…` : compact;
}

export function runToSessionItem(run: OrchestrationRun): WorkspaceSessionItem {
  const status = visualStatusForOrch(run.status);
  const plannerModel = run.roleConfig?.roles.planner.model ?? null;
  const workerModel = run.roleConfig?.roles.mainWorker.model ?? null;
  return {
    key: `orch:${run.id}`,
    id: run.id,
    kind: 'orchestration',
    projectId: run.projectId,
    title: run.title?.trim() || deriveTitleFromPrompt(run.goal),
    status,
    statusLabel: ORCH_STATUS_LABELS[run.status],
    toolLabel: '오케스트레이션',
    modelLabel: plannerModel && workerModel ? `${plannerModel} · ${workerModel}` : run.orchestratorTool,
    updatedAt: run.updatedAt || run.createdAt,
    isExecuting: isOrchestrationExecuting(run.status),
    isAwaiting: run.status === 'awaiting_approval' || run.status === 'awaiting_final_approval',
    run,
  };
}

export function chatToSessionItem(chat: WorkspaceChat): WorkspaceSessionItem {
  const status = visualStatusForChat(chat.latestStatus);
  return {
    key: `chat:${chat.id}`,
    id: chat.id,
    kind: 'chat',
    projectId: chat.projectId,
    title: chat.name,
    status,
    statusLabel: chatStatusLabel(chat.latestStatus),
    toolLabel: chat.tool,
    modelLabel: chat.model,
    updatedAt: chat.updatedAt || chat.createdAt,
    isExecuting: chat.latestStatus === 'queued' || chat.latestStatus === 'running',
    isAwaiting: false,
    chat,
  };
}

export function isAiRunExecuting(status?: AiRunStatus | null): boolean {
  return status === 'queued' || status === 'routing' || status === 'running' || status === 'verifying' || status === 'reviewing';
}

export function aiSessionToSessionItem(session: AiSession): WorkspaceSessionItem {
  const isExecuting = session.activeRunCount > 0 || session.queuedRunCount > 0;
  const isAwaiting = session.pendingApprovalCount > 0;
  let status: WorkspaceVisualStatus = 'idle';
  let statusLabel = '대화 준비';

  if (isExecuting) {
    status = 'running';
    statusLabel = session.activeRunCount > 0 ? '실행 중' : '대기 중';
  } else if (isAwaiting) {
    status = 'awaiting';
    statusLabel = '승인 대기';
  } else if (session.latestRunStatus === 'failed') {
    status = 'failed';
    statusLabel = '실패';
  } else if (session.latestRunStatus === 'cancelled') {
    status = 'cancelled';
    statusLabel = '중단됨';
  } else if (session.latestRunStatus === 'completed') {
    status = 'completed';
    statusLabel = session.workingChangedFiles.length > 0 ? `변경 ${session.workingChangedFiles.length}개` : '완료';
  }

  return {
    key: `sess:${session.id}`,
    id: session.id,
    kind: 'session',
    projectId: session.projectId,
    title: session.title,
    status,
    statusLabel,
    toolLabel: session.mode === 'single' ? (session.preferredTool ?? '단일 AI') : '자동 대화',
    modelLabel: session.mode === 'single' ? session.preferredModel : null,
    updatedAt: session.updatedAt || session.createdAt,
    isExecuting,
    isAwaiting,
    session,
  };
}

export function buildProjectSessionGroups(
  projects: readonly WorkspaceProjectSummary[],
  runs: readonly OrchestrationRun[],
  chats: readonly WorkspaceChat[],
  searchQuery = '',
  sessions: readonly AiSession[] = [],
): WorkspaceProjectGroup[] {
  const query = searchQuery.trim().toLowerCase();
  const byProject = new Map<string, WorkspaceSessionItem[]>();
  for (const project of projects) {
    byProject.set(project.id, []);
  }
  for (const session of sessions) {
    const list = byProject.get(session.projectId);
    if (list) list.push(aiSessionToSessionItem(session));
  }
  for (const run of runs) {
    const list = byProject.get(run.projectId);
    if (list) list.push(runToSessionItem(run));
  }
  for (const chat of chats) {
    const list = byProject.get(chat.projectId);
    if (list) list.push(chatToSessionItem(chat));
  }

  const groups: WorkspaceProjectGroup[] = [];
  for (const project of projects) {
    const allSessions = (byProject.get(project.id) ?? []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const projectMatch = !query || project.name.toLowerCase().includes(query) || project.slug.toLowerCase().includes(query);
    const filtered = !query
      ? allSessions
      : allSessions.filter(
          (s) =>
            projectMatch ||
            s.title.toLowerCase().includes(query) ||
            s.toolLabel.toLowerCase().includes(query) ||
            (s.run?.goal.toLowerCase().includes(query) ?? false),
        );
    if (query && !projectMatch && filtered.length === 0) continue;
    const activeCount = allSessions.filter((s) => s.isExecuting || s.isAwaiting).length;
    groups.push({ project, sessions: filtered, activeCount });
  }

  return groups.sort((a, b) => {
    if (a.activeCount !== b.activeCount) return b.activeCount - a.activeCount;
    const aLatest = a.sessions[0]?.updatedAt ?? '';
    const bLatest = b.sessions[0]?.updatedAt ?? '';
    if (aLatest !== bLatest) return bLatest.localeCompare(aLatest);
    return a.project.name.localeCompare(b.project.name, 'ko');
  });
}

export function parseStationSessionKey(sessionId: string | null): { kind: WorkspaceSessionKind; id: string } | null {
  if (!sessionId) return null;
  if (sessionId.startsWith('sess:')) {
    const id = sessionId.split(':')[1];
    return id ? { kind: 'session', id } : null;
  }
  if (sessionId.startsWith('orch:')) {
    const runId = sessionId.split(':')[1];
    return runId ? { kind: 'orchestration', id: runId } : null;
  }
  if (sessionId.startsWith('chat:')) {
    const chatId = sessionId.slice(5);
    return chatId ? { kind: 'chat', id: chatId } : null;
  }
  return null;
}

export function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '방금';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}분`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}시간`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}일`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function parseDiffSummary(patch: string): ParsedDiffSummary {
  if (!patch.trim()) return { files: [], totalAdded: 0, totalRemoved: 0 };
  const files: ParsedDiffFile[] = [];
  let current: ParsedDiffFile | null = null;
  let totalAdded = 0;
  let totalRemoved = 0;

  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/(.+?) b\/(.+?)$/);
      const rawPath = m ? (m[2] === '/dev/null' ? m[1] : m[2]) : line.slice(11);
      const filePath = (rawPath ?? line.slice(11)).replace(/^"|"$/g, '');
      current = { path: filePath, added: 0, removed: 0, lines: [line] };
      files.push(current);
      continue;
    }
    if (!current) {
      current = { path: 'patch', added: 0, removed: 0, lines: [] };
      files.push(current);
    }
    current.lines.push(line);
    if (line.startsWith('+') && !line.startsWith('+++')) {
      current.added += 1;
      totalAdded += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      current.removed += 1;
      totalRemoved += 1;
    }
  }
  return { files, totalAdded, totalRemoved };
}
