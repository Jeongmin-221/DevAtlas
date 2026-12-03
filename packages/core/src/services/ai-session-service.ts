import {
  CreateAiSessionInputSchema,
  OrchestrationPlanSchema,
  type AiApproval,
  type AiApprovalKind,
  type AiApprovalStatus,
  type AiExecutionMode,
  type AiMessage,
  type AiMessageRole,
  type AiProviderResumeMode,
  type AiProviderSessionState,
  type AiRun,
  type AiRunEvent,
  type AiRunIntent,
  type AiRunStatus,
  type AiSession,
  type AiSessionMode,
  type AiTask,
  type CreateAiSessionInput,
  type OrchestrationEventLevel,
  type OrchestrationPlan,
  type OrchestrationReviewVerdict,
  type OrchestrationTaskStatus,
  type OrchestrationTool,
} from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';

interface SessionRow {
  id: string;
  project_id: string;
  title: string;
  mode: AiSessionMode;
  preferred_tool: OrchestrationTool | null;
  preferred_model: string | null;
  provider_sessions_json: string;
  context_summary: string | null;
  working_base_commit: string | null;
  working_patch_text: string | null;
  working_patch_truncated: number;
  working_changed_files_json: string;
  working_branch_name: string | null;
  last_commit_sha: string | null;
  created_at: string;
  updated_at: string;
  latest_run_status?: AiRunStatus | null;
  active_run_count?: number;
  queued_run_count?: number;
  pending_approval_count?: number;
  message_count?: number;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: AiMessageRole;
  content: string;
  run_id: string | null;
  metadata_json: string;
  created_at: string;
}

interface RunRow {
  id: string;
  session_id: string;
  project_id: string;
  user_message_id: string;
  assistant_message_id: string | null;
  request_id: string | null;
  intent: AiRunIntent;
  execution_mode: AiExecutionMode;
  status: AiRunStatus;
  tool: OrchestrationTool | null;
  model: string | null;
  is_write_operation: number;
  dispatches_robot: number;
  plan_json: string | null;
  summary: string | null;
  streaming_text: string | null;
  changed_files_json: string;
  patch_text: string | null;
  patch_truncated: number;
  base_commit: string | null;
  verify_command: string | null;
  verify_output: string | null;
  review_verdict: OrchestrationReviewVerdict | null;
  review_summary: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

interface TaskRow {
  id: string;
  run_id: string;
  session_id: string;
  task_key: string;
  title: string;
  role: AiTask['role'];
  tool: OrchestrationTool;
  model: string | null;
  prompt: string;
  owned_paths_json: string;
  depends_on_json: string;
  status: OrchestrationTaskStatus;
  summary: string | null;
  error_message: string | null;
  changed_files_json: string;
  patch_text: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ApprovalRow {
  id: string;
  session_id: string;
  run_id: string;
  kind: AiApprovalKind;
  status: AiApprovalStatus;
  title: string;
  summary: string;
  payload_json: string;
  decision_note: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

interface EventRow {
  id: string;
  run_id: string;
  session_id: string;
  task_id: string | null;
  level: OrchestrationEventLevel;
  phase: string;
  message: string;
  created_at: string;
}

export interface AiSessionDetail {
  session: AiSession;
  messages: AiMessage[];
  runs: AiRun[];
  tasks: AiTask[];
  approvals: AiApproval[];
  events: AiRunEvent[];
}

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

const EXECUTING_RUN_STATUSES: ReadonlyArray<AiRunStatus> = ['routing', 'running', 'verifying', 'reviewing'];

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function deriveSessionTitle(text: string): string {
  const firstLine =
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? text.trim();
  const compact = firstLine.replace(/\s+/g, ' ').trim();
  if (!compact) return '새 대화';
  return compact.length > 52 ? `${compact.slice(0, 51)}…` : compact;
}

export class AiSessionService {
  constructor(private readonly database: DevAtlasDatabase) {}

  private readonly sessionSelectSql = `
    SELECT s.*,
      (SELECT r.status FROM ai_runs r WHERE r.session_id = s.id ORDER BY r.rowid DESC LIMIT 1) AS latest_run_status,
      (SELECT COUNT(*) FROM ai_runs r WHERE r.session_id = s.id AND r.status IN ('routing', 'running', 'verifying', 'reviewing')) AS active_run_count,
      (SELECT COUNT(*) FROM ai_runs r WHERE r.session_id = s.id AND r.status = 'queued') AS queued_run_count,
      (SELECT COUNT(*) FROM ai_approvals a WHERE a.session_id = s.id AND a.status = 'pending') AS pending_approval_count,
      (SELECT COUNT(*) FROM ai_messages m WHERE m.session_id = s.id) AS message_count
    FROM ai_sessions s
  `;

  private mapSession(row: SessionRow): AiSession {
    return {
      id: row.id,
      projectId: row.project_id,
      title: row.title,
      mode: row.mode,
      preferredTool: row.preferred_tool ?? null,
      preferredModel: row.preferred_model ?? null,
      providerSessions: parseJsonSafe<Record<string, AiProviderSessionState>>(row.provider_sessions_json, {}),
      contextSummary: row.context_summary ?? null,
      workingBaseCommit: row.working_base_commit ?? null,
      hasWorkingPatch: Boolean(row.working_patch_text && row.working_patch_text.trim().length > 0),
      workingPatchTruncated: Boolean(row.working_patch_truncated),
      workingChangedFiles: parseJsonSafe<string[]>(row.working_changed_files_json, []),
      workingBranchName: row.working_branch_name ?? null,
      lastCommitSha: row.last_commit_sha ?? null,
      latestRunStatus: row.latest_run_status ?? null,
      activeRunCount: Number(row.active_run_count ?? 0),
      queuedRunCount: Number(row.queued_run_count ?? 0),
      pendingApprovalCount: Number(row.pending_approval_count ?? 0),
      messageCount: Number(row.message_count ?? 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapMessage(row: MessageRow): AiMessage {
    return {
      id: row.id,
      sessionId: row.session_id,
      role: row.role,
      content: row.content,
      runId: row.run_id ?? null,
      metadata: parseJsonSafe<Record<string, unknown>>(row.metadata_json, {}),
      createdAt: row.created_at,
    };
  }

  private mapRun(row: RunRow): AiRun {
    let plan: OrchestrationPlan | null = null;
    if (row.plan_json) {
      const parsed = OrchestrationPlanSchema.safeParse(parseJsonSafe<unknown>(row.plan_json, null));
      if (parsed.success) plan = parsed.data;
    }
    return {
      id: row.id,
      sessionId: row.session_id,
      projectId: row.project_id,
      userMessageId: row.user_message_id,
      assistantMessageId: row.assistant_message_id ?? null,
      requestId: row.request_id ?? null,
      intent: row.intent,
      executionMode: row.execution_mode,
      status: row.status,
      tool: row.tool ?? null,
      model: row.model ?? null,
      isWriteOperation: Boolean(row.is_write_operation),
      dispatchesRobot: Boolean(row.dispatches_robot),
      plan,
      summary: row.summary ?? null,
      streamingText: row.streaming_text ?? null,
      changedFiles: parseJsonSafe<string[]>(row.changed_files_json, []),
      hasPatch: Boolean(row.patch_text && row.patch_text.trim().length > 0),
      patchTruncated: Boolean(row.patch_truncated),
      baseCommit: row.base_commit ?? null,
      verifyCommand: row.verify_command ?? null,
      verifyOutput: row.verify_output ?? null,
      reviewVerdict: row.review_verdict ?? null,
      reviewSummary: row.review_summary ?? null,
      errorMessage: row.error_message ?? null,
      startedAt: row.started_at ?? null,
      finishedAt: row.finished_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapTask(row: TaskRow): AiTask {
    return {
      id: row.id,
      runId: row.run_id,
      sessionId: row.session_id,
      taskKey: row.task_key,
      title: row.title,
      role: row.role,
      tool: row.tool,
      model: row.model ?? null,
      prompt: row.prompt,
      ownedPaths: parseJsonSafe<string[]>(row.owned_paths_json, []),
      dependsOn: parseJsonSafe<string[]>(row.depends_on_json, []),
      status: row.status,
      summary: row.summary ?? null,
      errorMessage: row.error_message ?? null,
      changedFiles: parseJsonSafe<string[]>(row.changed_files_json, []),
      hasPatch: Boolean(row.patch_text && row.patch_text.trim().length > 0),
      startedAt: row.started_at ?? null,
      finishedAt: row.finished_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapApproval(row: ApprovalRow): AiApproval {
    return {
      id: row.id,
      sessionId: row.session_id,
      runId: row.run_id,
      kind: row.kind,
      status: row.status,
      title: row.title,
      summary: row.summary,
      payload: parseJsonSafe<Record<string, unknown>>(row.payload_json, {}),
      decisionNote: row.decision_note ?? null,
      resolvedAt: row.resolved_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapEvent(row: EventRow): AiRunEvent {
    return {
      id: row.id,
      runId: row.run_id,
      sessionId: row.session_id,
      taskId: row.task_id ?? null,
      level: row.level,
      phase: row.phase,
      message: row.message,
      createdAt: row.created_at,
    };
  }

  public recoverInterruptedRuns(): void {
    const now = nowIso();
    const active = this.database.db
      .prepare(
        `SELECT id, session_id, assistant_message_id FROM ai_runs
         WHERE status IN ('queued', 'routing', 'running', 'verifying', 'reviewing')`,
      )
      .all() as Array<{ id: string; session_id: string; assistant_message_id: string | null }>;
    if (!active.length) return;
    this.database.transaction(() => {
      for (const row of active) {
        this.database.db
          .prepare(
            `UPDATE ai_runs
             SET status = 'cancelled',
                 error_message = COALESCE(error_message, '서버 재시작으로 진행 중이던 실행이 중단되었습니다.'),
                 updated_at = ?,
                 finished_at = COALESCE(finished_at, ?)
             WHERE id = ?`,
          )
          .run(now, now, row.id);
        this.database.db
          .prepare(
            `UPDATE ai_tasks
             SET status = 'cancelled',
                 error_message = COALESCE(error_message, '서버 재시작으로 중단됨'),
                 updated_at = ?,
                 finished_at = COALESCE(finished_at, ?)
             WHERE run_id = ? AND status IN ('queued', 'running')`,
          )
          .run(now, now, row.id);
        if (row.assistant_message_id) {
          this.database.db
            .prepare(
              `UPDATE ai_messages
               SET content = CASE WHEN trim(content) = '' THEN '서버 재시작으로 작업이 중단되었습니다. 이어서 다시 요청하실 수 있습니다.' ELSE content END
               WHERE id = ?`,
            )
            .run(row.assistant_message_id);
        }
        this.appendEvent(row.id, row.session_id, {
          level: 'warn',
          phase: 'recovery',
          message: '서버 재시작으로 진행 중이던 실행이 중단 처리되었습니다.',
        });
      }
    });
  }

  public createSession(projectId: string, rawInput?: Partial<CreateAiSessionInput>): AiSession {
    const input = CreateAiSessionInputSchema.parse(rawInput ?? {});
    const id = newId('sess');
    const now = nowIso();
    const title = input.title?.trim() || '새 대화';
    const shortId = id.slice(-8).toLowerCase();
    const workingBranchName = `devatlas/sess-${shortId}`;

    this.database.db
      .prepare(
        `INSERT INTO ai_sessions (
          id, project_id, title, mode, preferred_tool, preferred_model,
          provider_sessions_json, working_branch_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`,
      )
      .run(
        id,
        projectId,
        title,
        input.mode,
        input.preferredTool ?? null,
        input.preferredModel ?? null,
        workingBranchName,
        now,
        now,
      );
    return this.getSessionById(id)!;
  }

  public getSessionById(sessionId: string): AiSession | null {
    const row = this.database.db
      .prepare(`${this.sessionSelectSql} WHERE s.id = ?`)
      .get(sessionId) as SessionRow | undefined;
    return row ? this.mapSession(row) : null;
  }

  public getSession(projectId: string, sessionId: string): AiSession | null {
    const row = this.database.db
      .prepare(`${this.sessionSelectSql} WHERE s.id = ? AND s.project_id = ?`)
      .get(sessionId, projectId) as SessionRow | undefined;
    return row ? this.mapSession(row) : null;
  }

  public listSessions(projectId?: string, limit = 160): AiSession[] {
    const rows = (
      projectId
        ? this.database.db
            .prepare(`${this.sessionSelectSql} WHERE s.project_id = ? ORDER BY s.updated_at DESC, s.id ASC LIMIT ?`)
            .all(projectId, limit)
        : this.database.db
            .prepare(`${this.sessionSelectSql} ORDER BY s.updated_at DESC, s.id ASC LIMIT ?`)
            .all(limit)
    ) as unknown as SessionRow[];
    return rows.map((r) => this.mapSession(r));
  }

  public renameSession(projectId: string, sessionId: string, title: string): AiSession | null {
    const existing = this.getSession(projectId, sessionId);
    if (!existing) return null;
    const now = nowIso();
    this.database.db
      .prepare('UPDATE ai_sessions SET title = ?, updated_at = ? WHERE id = ? AND project_id = ?')
      .run(title.trim(), now, sessionId, projectId);
    return this.getSession(projectId, sessionId);
  }

  public deleteSession(projectId: string, sessionId: string): { deleted: boolean; reason?: 'not_found' | 'active' } {
    const existing = this.getSession(projectId, sessionId);
    if (!existing) return { deleted: false, reason: 'not_found' };
    if (existing.activeRunCount > 0 || existing.queuedRunCount > 0) {
      return { deleted: false, reason: 'active' };
    }
    this.database.db.prepare('DELETE FROM ai_sessions WHERE id = ? AND project_id = ?').run(sessionId, projectId);
    return { deleted: true };
  }

  public updateSession(
    sessionId: string,
    patch: {
      title?: string;
      mode?: AiSessionMode;
      preferredTool?: OrchestrationTool | null;
      preferredModel?: string | null;
      providerSessions?: Record<string, AiProviderSessionState>;
      contextSummary?: string | null;
      workingBaseCommit?: string | null;
      workingPatchText?: string | null;
      workingPatchTruncated?: boolean;
      workingChangedFiles?: string[];
      workingBranchName?: string | null;
      lastCommitSha?: string | null;
    },
  ): AiSession | null {
    const sets: string[] = ['updated_at = ?'];
    const params: unknown[] = [nowIso()];
    if (patch.title !== undefined) {
      sets.push('title = ?');
      params.push(patch.title);
    }
    if (patch.mode !== undefined) {
      sets.push('mode = ?');
      params.push(patch.mode);
    }
    if (patch.preferredTool !== undefined) {
      sets.push('preferred_tool = ?');
      params.push(patch.preferredTool);
    }
    if (patch.preferredModel !== undefined) {
      sets.push('preferred_model = ?');
      params.push(patch.preferredModel);
    }
    if (patch.providerSessions !== undefined) {
      sets.push('provider_sessions_json = ?');
      params.push(JSON.stringify(patch.providerSessions));
    }
    if (patch.contextSummary !== undefined) {
      sets.push('context_summary = ?');
      params.push(patch.contextSummary);
    }
    if (patch.workingBaseCommit !== undefined) {
      sets.push('working_base_commit = ?');
      params.push(patch.workingBaseCommit);
    }
    if (patch.workingPatchText !== undefined) {
      sets.push('working_patch_text = ?');
      params.push(patch.workingPatchText);
    }
    if (patch.workingPatchTruncated !== undefined) {
      sets.push('working_patch_truncated = ?');
      params.push(patch.workingPatchTruncated ? 1 : 0);
    }
    if (patch.workingChangedFiles !== undefined) {
      sets.push('working_changed_files_json = ?');
      params.push(JSON.stringify(patch.workingChangedFiles));
    }
    if (patch.workingBranchName !== undefined) {
      sets.push('working_branch_name = ?');
      params.push(patch.workingBranchName);
    }
    if (patch.lastCommitSha !== undefined) {
      sets.push('last_commit_sha = ?');
      params.push(patch.lastCommitSha);
    }
    params.push(sessionId);
    this.database.db.prepare(`UPDATE ai_sessions SET ${sets.join(', ')} WHERE id = ?`).run(...(params as string[]));
    return this.getSessionById(sessionId);
  }

  public setProviderSession(
    sessionId: string,
    tool: OrchestrationTool,
    cliSessionId: string | null,
    resumeMode: AiProviderResumeMode,
  ): void {
    const session = this.getSessionById(sessionId);
    if (!session) return;
    const next: Record<string, AiProviderSessionState> = {
      ...session.providerSessions,
      [tool]: {
        cliSessionId,
        resumeMode,
        updatedAt: nowIso(),
      },
    };
    this.updateSession(sessionId, { providerSessions: next });
  }

  public getSessionWorkingState(
    projectId: string,
    sessionId: string,
  ): { baseCommit: string | null; patch: string; patchTruncated: boolean; changedFiles: string[]; branchName: string | null } | null {
    const row = this.database.db
      .prepare(
        `SELECT working_base_commit, working_patch_text, working_patch_truncated, working_changed_files_json, working_branch_name
         FROM ai_sessions WHERE id = ? AND project_id = ?`,
      )
      .get(sessionId, projectId) as
      | {
          working_base_commit: string | null;
          working_patch_text: string | null;
          working_patch_truncated: number;
          working_changed_files_json: string;
          working_branch_name: string | null;
        }
      | undefined;
    if (!row) return null;
    return {
      baseCommit: row.working_base_commit ?? null,
      patch: row.working_patch_text ?? '',
      patchTruncated: Boolean(row.working_patch_truncated),
      changedFiles: parseJsonSafe<string[]>(row.working_changed_files_json, []),
      branchName: row.working_branch_name ?? null,
    };
  }

  public getRunPatch(projectId: string, sessionId: string, runId: string): { patch: string; patchTruncated: boolean; baseCommit: string | null } | null {
    const row = this.database.db
      .prepare('SELECT patch_text, patch_truncated, base_commit FROM ai_runs WHERE id = ? AND session_id = ? AND project_id = ?')
      .get(runId, sessionId, projectId) as
      | { patch_text: string | null; patch_truncated: number; base_commit: string | null }
      | undefined;
    if (!row) return null;
    return {
      patch: row.patch_text ?? '',
      patchTruncated: Boolean(row.patch_truncated),
      baseCommit: row.base_commit ?? null,
    };
  }

  public getTaskPatch(projectId: string, sessionId: string, runId: string, taskId: string): { patch: string; changedFiles: string[] } | null {
    const run = this.database.db
      .prepare('SELECT id FROM ai_runs WHERE id = ? AND session_id = ? AND project_id = ?')
      .get(runId, sessionId, projectId) as { id: string } | undefined;
    if (!run) return null;
    const row = this.database.db
      .prepare('SELECT patch_text, changed_files_json FROM ai_tasks WHERE id = ? AND run_id = ?')
      .get(taskId, runId) as { patch_text: string | null; changed_files_json: string } | undefined;
    if (!row) return null;
    return {
      patch: row.patch_text ?? '',
      changedFiles: parseJsonSafe<string[]>(row.changed_files_json, []),
    };
  }

  public appendMessage(
    sessionId: string,
    input: { role: AiMessageRole; content: string; runId?: string | null; metadata?: Record<string, unknown> },
  ): AiMessage {
    const id = newId('msg');
    const now = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO ai_messages (id, session_id, role, content, run_id, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, sessionId, input.role, input.content, input.runId ?? null, JSON.stringify(input.metadata ?? {}), now);
    this.database.db.prepare('UPDATE ai_sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);
    const row = this.database.db.prepare('SELECT * FROM ai_messages WHERE id = ?').get(id) as unknown as MessageRow;
    return this.mapMessage(row);
  }

  public updateMessage(messageId: string, content: string, metadata?: Record<string, unknown>, runId?: string | null): void {
    const sets = ['content = ?'];
    const params: unknown[] = [content];
    if (metadata !== undefined) {
      sets.push('metadata_json = ?');
      params.push(JSON.stringify(metadata));
    }
    if (runId !== undefined) {
      sets.push('run_id = ?');
      params.push(runId);
    }
    params.push(messageId);
    this.database.db.prepare(`UPDATE ai_messages SET ${sets.join(', ')} WHERE id = ?`).run(...(params as string[]));
  }

  public listMessages(sessionId: string, limit = 120): AiMessage[] {
    const rows = this.database.db
      .prepare('SELECT * FROM ai_messages WHERE session_id = ? ORDER BY rowid DESC LIMIT ?')
      .all(sessionId, limit) as unknown as MessageRow[];
    return rows.reverse().map((r) => this.mapMessage(r));
  }

  public findRunByRequestId(sessionId: string, requestId: string): AiRun | null {
    const row = this.database.db
      .prepare('SELECT * FROM ai_runs WHERE session_id = ? AND request_id = ? LIMIT 1')
      .get(sessionId, requestId) as RunRow | undefined;
    return row ? this.mapRun(row) : null;
  }

  public createRun(input: {
    sessionId: string;
    projectId: string;
    userMessageId: string;
    assistantMessageId?: string | null;
    requestId?: string | null;
    intent: AiRunIntent;
    executionMode: AiExecutionMode;
    status?: AiRunStatus;
    tool?: OrchestrationTool | null;
    model?: string | null;
    isWriteOperation?: boolean;
    dispatchesRobot?: boolean;
    verifyCommand?: string | null;
  }): AiRun {
    const id = newId('run');
    const now = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO ai_runs (
          id, session_id, project_id, user_message_id, assistant_message_id, request_id,
          intent, execution_mode, status, tool, model,
          is_write_operation, dispatches_robot, verify_command, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.sessionId,
        input.projectId,
        input.userMessageId,
        input.assistantMessageId ?? null,
        input.requestId ?? null,
        input.intent,
        input.executionMode,
        input.status ?? 'queued',
        input.tool ?? null,
        input.model ?? null,
        input.isWriteOperation ? 1 : 0,
        input.dispatchesRobot ? 1 : 0,
        input.verifyCommand ?? null,
        now,
        now,
      );
    this.database.db.prepare('UPDATE ai_sessions SET updated_at = ? WHERE id = ?').run(now, input.sessionId);
    return this.getRunById(id)!;
  }

  public getRunById(runId: string): AiRun | null {
    const row = this.database.db.prepare('SELECT * FROM ai_runs WHERE id = ?').get(runId) as RunRow | undefined;
    return row ? this.mapRun(row) : null;
  }

  public listRuns(sessionId: string, limit = 80): AiRun[] {
    const rows = this.database.db
      .prepare('SELECT * FROM ai_runs WHERE session_id = ? ORDER BY rowid ASC LIMIT ?')
      .all(sessionId, limit) as unknown as RunRow[];
    return rows.map((r) => this.mapRun(r));
  }

  public getNextQueuedRun(sessionId: string): AiRun | null {
    const row = this.database.db
      .prepare("SELECT * FROM ai_runs WHERE session_id = ? AND status = 'queued' ORDER BY rowid ASC LIMIT 1")
      .get(sessionId) as RunRow | undefined;
    return row ? this.mapRun(row) : null;
  }

  public hasExecutingRunForSession(sessionId: string): boolean {
    const row = this.database.db
      .prepare("SELECT 1 FROM ai_runs WHERE session_id = ? AND status IN ('routing', 'running', 'verifying', 'reviewing') LIMIT 1")
      .get(sessionId);
    return Boolean(row);
  }

  public hasExecutingWriteRunForProject(projectId: string): boolean {
    const row = this.database.db
      .prepare(
        "SELECT 1 FROM ai_runs WHERE project_id = ? AND is_write_operation = 1 AND status IN ('running', 'verifying', 'reviewing') LIMIT 1",
      )
      .get(projectId);
    return Boolean(row);
  }

  public updateRun(
    runId: string,
    patch: {
      assistantMessageId?: string | null;
      intent?: AiRunIntent;
      executionMode?: AiExecutionMode;
      status?: AiRunStatus;
      tool?: OrchestrationTool | null;
      model?: string | null;
      isWriteOperation?: boolean;
      dispatchesRobot?: boolean;
      plan?: OrchestrationPlan | null;
      summary?: string | null;
      streamingText?: string | null;
      changedFiles?: string[];
      patchText?: string | null;
      patchTruncated?: boolean;
      baseCommit?: string | null;
      verifyCommand?: string | null;
      verifyOutput?: string | null;
      reviewVerdict?: OrchestrationReviewVerdict | null;
      reviewSummary?: string | null;
      errorMessage?: string | null;
      startedAt?: string | null;
      finishedAt?: string | null;
    },
  ): AiRun | null {
    const now = nowIso();
    const sets: string[] = ['updated_at = ?'];
    const params: unknown[] = [now];
    const push = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (patch.assistantMessageId !== undefined) push('assistant_message_id', patch.assistantMessageId);
    if (patch.intent !== undefined) push('intent', patch.intent);
    if (patch.executionMode !== undefined) push('execution_mode', patch.executionMode);
    if (patch.status !== undefined) push('status', patch.status);
    if (patch.tool !== undefined) push('tool', patch.tool);
    if (patch.model !== undefined) push('model', patch.model);
    if (patch.isWriteOperation !== undefined) push('is_write_operation', patch.isWriteOperation ? 1 : 0);
    if (patch.dispatchesRobot !== undefined) push('dispatches_robot', patch.dispatchesRobot ? 1 : 0);
    if (patch.plan !== undefined) push('plan_json', patch.plan ? JSON.stringify(patch.plan) : null);
    if (patch.summary !== undefined) push('summary', patch.summary);
    if (patch.streamingText !== undefined) push('streaming_text', patch.streamingText);
    if (patch.changedFiles !== undefined) push('changed_files_json', JSON.stringify(patch.changedFiles));
    if (patch.patchText !== undefined) push('patch_text', patch.patchText);
    if (patch.patchTruncated !== undefined) push('patch_truncated', patch.patchTruncated ? 1 : 0);
    if (patch.baseCommit !== undefined) push('base_commit', patch.baseCommit);
    if (patch.verifyCommand !== undefined) push('verify_command', patch.verifyCommand);
    if (patch.verifyOutput !== undefined) push('verify_output', patch.verifyOutput);
    if (patch.reviewVerdict !== undefined) push('review_verdict', patch.reviewVerdict);
    if (patch.reviewSummary !== undefined) push('review_summary', patch.reviewSummary);
    if (patch.errorMessage !== undefined) push('error_message', patch.errorMessage);
    if (patch.startedAt !== undefined) push('started_at', patch.startedAt);
    if (patch.finishedAt !== undefined) push('finished_at', patch.finishedAt);

    params.push(runId);
    this.database.db.prepare(`UPDATE ai_runs SET ${sets.join(', ')} WHERE id = ?`).run(...(params as string[]));
    const updated = this.getRunById(runId);
    if (updated) {
      this.database.db.prepare('UPDATE ai_sessions SET updated_at = ? WHERE id = ?').run(now, updated.sessionId);
    }
    return updated;
  }

  public replaceRunTasks(runId: string, sessionId: string, plan: OrchestrationPlan): AiTask[] {
    const now = nowIso();
    return this.database.transaction(() => {
      this.database.db
        .prepare('UPDATE ai_runs SET plan_json = ?, verify_command = COALESCE(verify_command, ?), updated_at = ? WHERE id = ?')
        .run(JSON.stringify(plan), plan.verifyCommand ?? null, now, runId);
      this.database.db.prepare('DELETE FROM ai_tasks WHERE run_id = ?').run(runId);
      const insert = this.database.db.prepare(
        `INSERT INTO ai_tasks (
          id, run_id, session_id, task_key, title, role, tool, model, prompt,
          owned_paths_json, depends_on_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
      );
      for (const task of plan.tasks) {
        insert.run(
          newId('task'),
          runId,
          sessionId,
          task.key,
          task.title,
          task.role,
          task.tool,
          task.model ?? null,
          task.prompt,
          JSON.stringify(task.ownedPaths),
          JSON.stringify(task.dependsOn),
          now,
          now,
        );
      }
      return this.listRunTasks(runId);
    });
  }

  public listRunTasks(runId: string): AiTask[] {
    const rows = this.database.db
      .prepare('SELECT * FROM ai_tasks WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as unknown as TaskRow[];
    return rows.map((r) => this.mapTask(r));
  }

  public listRunTasksWithPatch(runId: string): Array<AiTask & { patchText: string }> {
    const rows = this.database.db
      .prepare('SELECT * FROM ai_tasks WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as unknown as TaskRow[];
    return rows.map((r) => ({ ...this.mapTask(r), patchText: r.patch_text ?? '' }));
  }

  public listSessionTasks(sessionId: string): AiTask[] {
    const rows = this.database.db
      .prepare('SELECT * FROM ai_tasks WHERE session_id = ? ORDER BY rowid ASC')
      .all(sessionId) as unknown as TaskRow[];
    return rows.map((r) => this.mapTask(r));
  }

  public updateTask(
    taskId: string,
    patch: {
      status?: OrchestrationTaskStatus;
      summary?: string | null;
      errorMessage?: string | null;
      changedFiles?: string[];
      patchText?: string | null;
      startedAt?: string | null;
      finishedAt?: string | null;
    },
  ): void {
    const sets: string[] = ['updated_at = ?'];
    const params: unknown[] = [nowIso()];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.summary !== undefined) {
      sets.push('summary = ?');
      params.push(patch.summary);
    }
    if (patch.errorMessage !== undefined) {
      sets.push('error_message = ?');
      params.push(patch.errorMessage);
    }
    if (patch.changedFiles !== undefined) {
      sets.push('changed_files_json = ?');
      params.push(JSON.stringify(patch.changedFiles));
    }
    if (patch.patchText !== undefined) {
      sets.push('patch_text = ?');
      params.push(patch.patchText);
    }
    if (patch.startedAt !== undefined) {
      sets.push('started_at = ?');
      params.push(patch.startedAt);
    }
    if (patch.finishedAt !== undefined) {
      sets.push('finished_at = ?');
      params.push(patch.finishedAt);
    }
    params.push(taskId);
    this.database.db.prepare(`UPDATE ai_tasks SET ${sets.join(', ')} WHERE id = ?`).run(...(params as string[]));
  }

  public createApproval(input: {
    sessionId: string;
    runId: string;
    kind: AiApprovalKind;
    title: string;
    summary: string;
    payload?: Record<string, unknown>;
  }): AiApproval {
    const id = newId('appr');
    const now = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO ai_approvals (
          id, session_id, run_id, kind, status, title, summary, payload_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
      )
      .run(id, input.sessionId, input.runId, input.kind, input.title, input.summary, JSON.stringify(input.payload ?? {}), now, now);
    this.database.db.prepare('UPDATE ai_sessions SET updated_at = ? WHERE id = ?').run(now, input.sessionId);
    return this.getApprovalById(id)!;
  }

  public getApprovalById(approvalId: string): AiApproval | null {
    const row = this.database.db.prepare('SELECT * FROM ai_approvals WHERE id = ?').get(approvalId) as ApprovalRow | undefined;
    return row ? this.mapApproval(row) : null;
  }

  public listApprovals(sessionId: string): AiApproval[] {
    const rows = this.database.db
      .prepare('SELECT * FROM ai_approvals WHERE session_id = ? ORDER BY rowid ASC')
      .all(sessionId) as unknown as ApprovalRow[];
    return rows.map((r) => this.mapApproval(r));
  }

  public updateApproval(
    approvalId: string,
    patch: { status?: AiApprovalStatus; decisionNote?: string | null; resolvedAt?: string | null },
  ): AiApproval | null {
    const now = nowIso();
    const sets: string[] = ['updated_at = ?'];
    const params: unknown[] = [now];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.decisionNote !== undefined) {
      sets.push('decision_note = ?');
      params.push(patch.decisionNote);
    }
    if (patch.resolvedAt !== undefined) {
      sets.push('resolved_at = ?');
      params.push(patch.resolvedAt);
    }
    params.push(approvalId);
    this.database.db.prepare(`UPDATE ai_approvals SET ${sets.join(', ')} WHERE id = ?`).run(...(params as string[]));
    const updated = this.getApprovalById(approvalId);
    if (updated) {
      this.database.db.prepare('UPDATE ai_sessions SET updated_at = ? WHERE id = ?').run(now, updated.sessionId);
    }
    return updated;
  }

  public supersedePendingApprovals(sessionId: string, kind?: AiApprovalKind, note?: string): void {
    const now = nowIso();
    if (kind) {
      this.database.db
        .prepare(
          `UPDATE ai_approvals
           SET status = 'superseded', decision_note = COALESCE(decision_note, ?), resolved_at = ?, updated_at = ?
           WHERE session_id = ? AND kind = ? AND status = 'pending'`,
        )
        .run(note ?? '후속 지시로 대체됨', now, now, sessionId, kind);
    } else {
      this.database.db
        .prepare(
          `UPDATE ai_approvals
           SET status = 'superseded', decision_note = COALESCE(decision_note, ?), resolved_at = ?, updated_at = ?
           WHERE session_id = ? AND status = 'pending'`,
        )
        .run(note ?? '후속 지시로 대체됨', now, now, sessionId);
    }
  }

  public appendEvent(
    runId: string,
    sessionId: string,
    input: { taskId?: string | null; level?: OrchestrationEventLevel; phase: string; message: string },
  ): AiRunEvent {
    const id = newId('revt');
    const now = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO ai_run_events (id, run_id, session_id, task_id, level, phase, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, runId, sessionId, input.taskId ?? null, input.level ?? 'info', input.phase, input.message, now);
    const row = this.database.db.prepare('SELECT * FROM ai_run_events WHERE id = ?').get(id) as unknown as EventRow;
    return this.mapEvent(row);
  }

  public listSessionEvents(sessionId: string, limit = 240): AiRunEvent[] {
    const rows = this.database.db
      .prepare('SELECT * FROM ai_run_events WHERE session_id = ? ORDER BY rowid DESC LIMIT ?')
      .all(sessionId, limit) as unknown as EventRow[];
    return rows.reverse().map((r) => this.mapEvent(r));
  }

  public getSessionDetail(projectId: string, sessionId: string): AiSessionDetail | null {
    const session = this.getSession(projectId, sessionId);
    if (!session) return null;
    return {
      session,
      messages: this.listMessages(sessionId),
      runs: this.listRuns(sessionId),
      tasks: this.listSessionTasks(sessionId),
      approvals: this.listApprovals(sessionId),
      events: this.listSessionEvents(sessionId),
    };
  }

  /**
   * 3D 중앙본부 및 세계지도 선박 동기화용: 실제 개발 작업(dispatches_robot = 1)만 노출한다.
   * 단순 질문·일반 대화는 로봇 파견 연출을 생성하지 않는다.
   */
  public listActiveRobotRuns(): ActiveSessionRobotRun[] {
    const placeholders = EXECUTING_RUN_STATUSES.map(() => '?').join(', ');
    const rows = this.database.db
      .prepare(
        `SELECT r.*, s.title AS session_title
         FROM ai_runs r
         JOIN ai_sessions s ON s.id = r.session_id
         WHERE r.dispatches_robot = 1 AND r.status IN (${placeholders})
         ORDER BY r.updated_at DESC
         LIMIT 24`,
      )
      .all(...EXECUTING_RUN_STATUSES) as unknown as Array<RunRow & { session_title: string }>;
    return rows.map((row) => ({
      run: this.mapRun(row),
      sessionTitle: row.session_title,
      tasks: this.listRunTasks(row.id),
    }));
  }

  public listRecentlyFinishedRobotRuns(windowSec = 180): RecentFinishedSessionRobotRun[] {
    const cutoff = new Date(Date.now() - Math.max(10, windowSec) * 1000).toISOString();
    const rows = this.database.db
      .prepare(
        `SELECT r.*, s.title AS session_title
         FROM ai_runs r
         JOIN ai_sessions s ON s.id = r.session_id
         WHERE r.dispatches_robot = 1
           AND r.status IN ('completed', 'failed', 'cancelled')
           AND COALESCE(r.finished_at, r.updated_at) >= ?
         ORDER BY COALESCE(r.finished_at, r.updated_at) DESC
         LIMIT 24`,
      )
      .all(cutoff) as unknown as Array<RunRow & { session_title: string }>;
    return rows.map((row) => {
      const tasks = this.listRunTasks(row.id);
      return {
        id: row.id,
        sessionId: row.session_id,
        projectId: row.project_id,
        title: row.session_title,
        tool: (row.tool ?? 'Antigravity') as OrchestrationTool,
        status: row.status as 'completed' | 'failed' | 'cancelled',
        finishedAt: row.finished_at ?? row.updated_at,
        tasks: tasks.map((t) => ({
          id: t.id,
          taskKey: t.taskKey,
          title: t.title,
          tool: t.tool,
          status: t.status,
        })),
      };
    });
  }

  /**
   * 후속 턴에 주입할 구조화 대화 문맥 패킷을 구성한다.
   * 네이티브 CLI 세션 재개 여부와 무관하게 교차 프로바이더(Antigravity ↔ Codex) 및 재작업 문맥을 유지한다.
   */
  public buildConversationContext(sessionId: string, excludeMessageId?: string): string {
    const session = this.getSessionById(sessionId);
    if (!session) return '';

    const messages = this.listMessages(sessionId, 30)
      .filter((m) => m.id !== excludeMessageId && m.content.trim().length > 0)
      .slice(-12);
    const runs = this.listRuns(sessionId, 20).slice(-6);
    const approvals = this.listApprovals(sessionId).slice(-4);

    const blocks: string[] = [];

    if (session.contextSummary?.trim()) {
      blocks.push(`Session Context Summary:\n${session.contextSummary.trim().slice(0, 2400)}`);
    }

    if (session.workingChangedFiles.length > 0) {
      blocks.push(
        `Current Uncommitted Working Changes in This Session (${session.workingChangedFiles.length} files, base ${session.workingBaseCommit?.slice(0, 8) ?? 'HEAD'}):\n${session.workingChangedFiles
          .map((f) => `- ${f}`)
          .join('\n')}`,
      );
    }

    if (messages.length > 0) {
      const lines = messages.map((m) => {
        const speaker = m.role === 'user' ? 'User' : m.role === 'assistant' ? 'Assistant' : 'System';
        return `[${speaker}] ${m.content.trim().slice(0, 1800)}`;
      });
      blocks.push(`Recent Conversation History (chronological):\n${lines.join('\n\n')}`);
    }

    const notableRuns = runs.filter((r) => r.errorMessage || r.reviewSummary || r.changedFiles.length > 0 || r.plan);
    if (notableRuns.length > 0) {
      const runLines = notableRuns.slice(-4).map((r) => {
        const parts = [`Run ${r.id} (${r.intent}/${r.status}${r.tool ? ` via ${r.tool}` : ''})`];
        if (r.changedFiles.length) parts.push(`changed: ${r.changedFiles.join(', ')}`);
        if (r.reviewVerdict) parts.push(`review: ${r.reviewVerdict}${r.reviewSummary ? ` (${r.reviewSummary.slice(0, 220)})` : ''}`);
        if (r.errorMessage) parts.push(`error: ${r.errorMessage.slice(0, 260)}`);
        return `- ${parts.join(' | ')}`;
      });
      blocks.push(`Recent Execution Outcomes:\n${runLines.join('\n')}`);
    }

    if (approvals.length > 0) {
      const apprLines = approvals.map(
        (a) => `- [${a.kind}] ${a.status}: ${a.title}${a.decisionNote ? ` (note: ${a.decisionNote.slice(0, 160)})` : ''}`,
      );
      blocks.push(`Approval History:\n${apprLines.join('\n')}`);
    }

    return blocks.join('\n\n');
  }
}
