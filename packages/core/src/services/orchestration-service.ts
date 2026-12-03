import {
  CreateOrchestrationRunInputSchema,
  DEFAULT_ORCHESTRATION_SETTINGS,
  OrchestrationPlanSchema,
  OrchestrationSettingsSchema,
  PERSONAL_LIBRARY_PROJECT_ID,
  SUPPORTED_ORCHESTRATION_MODELS,
  type CreateOrchestrationRunInput,
  type KnowledgeItem,
  type OrchestrationEvent,
  type OrchestrationEventLevel,
  type OrchestrationPlan,
  type OrchestrationReviewVerdict,
  type OrchestrationRun,
  type OrchestrationRunStatus,
  type OrchestrationSettings,
  type OrchestrationTask,
  type OrchestrationTaskStatus,
  type OrchestrationTool,
} from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';
import type { KnowledgeService } from './knowledge-service.js';
import type { ProjectService } from './project-service.js';

interface RunRow {
  id: string;
  project_id: string;
  title: string | null;
  goal: string;
  orchestrator_tool: OrchestrationTool;
  worker_tools_json: string;
  status: OrchestrationRunStatus;
  branch_name: string | null;
  base_commit: string | null;
  commit_sha: string | null;
  verify_command: string | null;
  verify_output: string | null;
  review_verdict: OrchestrationReviewVerdict | null;
  review_summary: string | null;
  rework_count: number;
  max_reworks: number;
  role_config_json: string | null;
  summary: string | null;
  error_message: string | null;
  context_summary: string | null;
  knowledge_ids_json: string;
  require_plan_approval: number;
  max_concurrency: number;
  plan_json: string | null;
  patch_text: string | null;
  patch_truncated: number;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

interface TaskRow {
  id: string;
  run_id: string;
  task_key: string;
  title: string;
  role: OrchestrationTask['role'];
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

interface EventRow {
  id: string;
  run_id: string;
  task_id: string | null;
  level: OrchestrationEventLevel;
  phase: string;
  message: string;
  created_at: string;
}

export interface OrchestrationRunDetail {
  run: OrchestrationRun;
  tasks: OrchestrationTask[];
  events: OrchestrationEvent[];
}

export interface OrchestrationContextBundle {
  promptBlock: string;
  contextSummary: string;
}

const ACTIVE_STATUSES: ReadonlyArray<OrchestrationRunStatus> = [
  'queued',
  'planning',
  'awaiting_approval',
  'running',
  'integrating',
  'verifying',
  'reviewing',
  'awaiting_final_approval',
];

const EXECUTING_STATUSES: ReadonlyArray<OrchestrationRunStatus> = [
  'queued',
  'planning',
  'running',
  'integrating',
  'verifying',
  'reviewing',
];

export interface RecentFinishedOrchestrationSummary {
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

export function deriveOrchestrationTitle(goal: string): string {
  const firstLine = goal
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? goal.trim();
  const compact = firstLine.replace(/\s+/g, ' ').trim();
  return compact.length > 54 ? `${compact.slice(0, 53)}…` : compact || '새 작업';
}

function extractKeywords(text: string): string[] {
  return [...new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9가-힣._/-]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2),
  )].slice(0, 24);
}

export class OrchestrationService {
  constructor(
    private readonly database: DevAtlasDatabase,
    private readonly projects: ProjectService,
    private readonly knowledge: KnowledgeService,
  ) {}

  public getSettings(): OrchestrationSettings {
    const row = this.database.db
      .prepare('SELECT config_json FROM orchestration_settings WHERE scope = ?')
      .get('global') as { config_json: string } | undefined;
    if (!row) return structuredClone(DEFAULT_ORCHESTRATION_SETTINGS);
    try {
      return OrchestrationSettingsSchema.parse(JSON.parse(row.config_json));
    } catch {
      return structuredClone(DEFAULT_ORCHESTRATION_SETTINGS);
    }
  }

  public updateSettings(raw: OrchestrationSettings): OrchestrationSettings {
    const parsed = OrchestrationSettingsSchema.parse(raw);
    for (const [roleKey, cfg] of Object.entries(parsed.roles)) {
      const supported = SUPPORTED_ORCHESTRATION_MODELS[cfg.tool] ?? [];
      if (!supported.some((m) => m.id === cfg.model)) {
        throw new Error(`역할(${roleKey})에 지정한 모델 '${cfg.model}'은 ${cfg.tool} CLI에서 지원되지 않습니다.`);
      }
    }
    const now = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO orchestration_settings (scope, config_json, updated_at)
         VALUES ('global', ?, ?)
         ON CONFLICT(scope) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(parsed), now);
    return parsed;
  }

  public recoverInterruptedRuns(): void {
    const now = nowIso();
    const active = this.database.db
      .prepare(
        `SELECT id FROM orchestration_runs
         WHERE status IN ('queued', 'planning', 'running', 'integrating', 'verifying', 'reviewing')`,
      )
      .all() as Array<{ id: string }>;
    if (!active.length) return;
    this.database.transaction(() => {
      for (const { id } of active) {
        this.database.db
          .prepare(
            `UPDATE orchestration_runs
             SET status = 'failed', error_message = COALESCE(error_message, '서버 재시작으로 오케스트레이션이 중단되었습니다.'),
                 updated_at = ?, finished_at = ?
             WHERE id = ?`,
          )
          .run(now, now, id);
        this.database.db
          .prepare(
            `UPDATE orchestration_tasks
             SET status = 'cancelled', error_message = COALESCE(error_message, '서버 재시작으로 중단됨'),
                 updated_at = ?, finished_at = COALESCE(finished_at, ?)
             WHERE run_id = ? AND status IN ('queued', 'running')`,
          )
          .run(now, now, id);
        this.appendEvent(id, {
          level: 'warn',
          phase: 'recovery',
          message: '서버 재시작으로 진행 중이던 오케스트레이션이 중단 처리되었습니다.',
        });
      }
    });
  }

  public createRun(
    projectId: string,
    rawInput: CreateOrchestrationRunInput,
    roleConfigOverride?: OrchestrationSettings,
  ): OrchestrationRun {
    const input = CreateOrchestrationRunInputSchema.parse(rawInput);
    const settings = roleConfigOverride ?? this.getSettings();
    const id = newId('orch');
    const now = nowIso();
    const orchestratorTool = input.orchestratorTool ?? settings.roles.planner.tool;
    const defaultWorkerTools = [...new Set(
      Object.values(settings.roles)
        .filter((r) => r.enabled)
        .map((r) => r.tool),
    )];
    const workerTools = input.workerTools?.length
      ? input.workerTools
      : defaultWorkerTools.length
        ? defaultWorkerTools
        : [orchestratorTool];
    const shortId = id.slice(-8).toLowerCase();
    const branchName = `devatlas/orch-${shortId}`;
    const maxReworks = Math.min(2, Math.max(0, input.maxReworks ?? settings.maxReworks ?? 1));
    const title = input.title?.trim() || deriveOrchestrationTitle(input.goal);

    this.database.db
      .prepare(
        `INSERT INTO orchestration_runs (
          id, project_id, title, goal, orchestrator_tool, worker_tools_json, status,
          branch_name, verify_command, knowledge_ids_json, require_plan_approval,
          max_concurrency, max_reworks, role_config_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        projectId,
        title,
        input.goal,
        orchestratorTool,
        JSON.stringify(workerTools),
        branchName,
        input.verifyCommand?.trim() || null,
        JSON.stringify(input.knowledgeIds),
        Math.min(3, Math.max(1, input.maxConcurrency)),
        maxReworks,
        JSON.stringify(settings),
        now,
        now,
      );

    this.appendEvent(id, {
      level: 'info',
      phase: 'queued',
      message: `오케스트레이션 요청이 접수되었습니다. (Planner: ${settings.roles.planner.tool}/${settings.roles.planner.model}, Main Worker: ${settings.roles.mainWorker.tool}/${settings.roles.mainWorker.model}, 예정 브랜치: ${branchName})`,
    });

    return this.getRunById(id)!;
  }

  public listRuns(projectId: string, limit = 30): OrchestrationRun[] {
    const rows = this.database.db
      .prepare(
        `SELECT * FROM orchestration_runs
         WHERE project_id = ?
         ORDER BY updated_at DESC, created_at DESC LIMIT ?`,
      )
      .all(projectId, limit) as unknown as RunRow[];
    return rows.map((row) => this.mapRun(row));
  }

  public listAllRuns(limit = 120): OrchestrationRun[] {
    const rows = this.database.db
      .prepare(
        `SELECT * FROM orchestration_runs
         ORDER BY updated_at DESC, created_at DESC LIMIT ?`,
      )
      .all(limit) as unknown as RunRow[];
    return rows.map((row) => this.mapRun(row));
  }

  public listActiveRuns(): Array<{ run: OrchestrationRun; tasks: OrchestrationTask[] }> {
    const placeholders = ACTIVE_STATUSES.map(() => '?').join(', ');
    const rows = this.database.db
      .prepare(
        `SELECT * FROM orchestration_runs
         WHERE status IN (${placeholders})
         ORDER BY created_at DESC LIMIT 30`,
      )
      .all(...ACTIVE_STATUSES) as unknown as RunRow[];
    return rows.map((row) => ({
      run: this.mapRun(row),
      tasks: this.listTasks(row.id),
    }));
  }

  public listRecentlyFinishedRuns(withinSeconds = 180): RecentFinishedOrchestrationSummary[] {
    const cutoff = new Date(Date.now() - Math.max(10, withinSeconds) * 1000).toISOString();
    const rows = this.database.db
      .prepare(
        `SELECT * FROM orchestration_runs
         WHERE status IN ('completed', 'failed', 'cancelled')
           AND finished_at IS NOT NULL
           AND finished_at >= ?
         ORDER BY finished_at DESC LIMIT 30`,
      )
      .all(cutoff) as unknown as RunRow[];
    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      title: row.title ?? null,
      goal: row.goal,
      orchestratorTool: row.orchestrator_tool,
      status: row.status as 'completed' | 'failed' | 'cancelled',
      finishedAt: row.finished_at,
      tasks: this.listTasks(row.id).map((task) => ({
        id: task.id,
        taskKey: task.taskKey,
        title: task.title,
        tool: task.tool,
        status: task.status,
      })),
    }));
  }

  public renameRun(projectId: string, runId: string, title: string): OrchestrationRun | null {
    const trimmed = title.trim().slice(0, 200);
    if (!trimmed) return null;
    const now = nowIso();
    const res = this.database.db
      .prepare('UPDATE orchestration_runs SET title = ?, updated_at = ? WHERE project_id = ? AND id = ?')
      .run(trimmed, now, projectId, runId);
    if (res.changes === 0) return null;
    return this.getRunById(runId);
  }

  public deleteRun(projectId: string, runId: string): { deleted: boolean; reason?: 'not_found' | 'active' } {
    const row = this.database.db
      .prepare('SELECT id, status FROM orchestration_runs WHERE project_id = ? AND id = ?')
      .get(projectId, runId) as { id: string; status: OrchestrationRunStatus } | undefined;
    if (!row) return { deleted: false, reason: 'not_found' };
    if (EXECUTING_STATUSES.includes(row.status)) {
      return { deleted: false, reason: 'active' };
    }
    this.database.db.prepare('DELETE FROM orchestration_runs WHERE project_id = ? AND id = ?').run(projectId, runId);
    return { deleted: true };
  }

  public hasExecutingRunForProject(projectId: string): boolean {
    const placeholders = EXECUTING_STATUSES.map(() => '?').join(', ');
    const row = this.database.db
      .prepare(`SELECT 1 FROM orchestration_runs WHERE project_id = ? AND status IN (${placeholders}) LIMIT 1`)
      .get(projectId, ...EXECUTING_STATUSES);
    return Boolean(row);
  }

  public getRunById(runId: string): OrchestrationRun | null {
    const row = this.database.db
      .prepare('SELECT * FROM orchestration_runs WHERE id = ?')
      .get(runId) as unknown as RunRow | undefined;
    return row ? this.mapRun(row) : null;
  }

  public getRunDetail(projectId: string, runId: string): OrchestrationRunDetail | null {
    const row = this.database.db
      .prepare('SELECT * FROM orchestration_runs WHERE project_id = ? AND id = ?')
      .get(projectId, runId) as unknown as RunRow | undefined;
    if (!row) return null;
    return {
      run: this.mapRun(row),
      tasks: this.listTasks(runId),
      events: this.listEvents(runId),
    };
  }

  public getRunPatch(
    projectId: string,
    runId: string,
  ): { patch: string; baseCommit: string | null; branchName: string | null; commitSha: string | null; patchTruncated: boolean } | null {
    const row = this.database.db
      .prepare(
        `SELECT patch_text, base_commit, branch_name, commit_sha, patch_truncated
         FROM orchestration_runs WHERE project_id = ? AND id = ?`,
      )
      .get(projectId, runId) as
      | { patch_text: string | null; base_commit: string | null; branch_name: string | null; commit_sha: string | null; patch_truncated: number }
      | undefined;
    if (!row) return null;
    return {
      patch: row.patch_text ?? '',
      baseCommit: row.base_commit,
      branchName: row.branch_name,
      commitSha: row.commit_sha,
      patchTruncated: Boolean(row.patch_truncated),
    };
  }

  public getTaskPatch(projectId: string, runId: string, taskId: string): { patch: string; changedFiles: string[] } | null {
    const row = this.database.db
      .prepare(
        `SELECT t.patch_text, t.changed_files_json
         FROM orchestration_tasks t
         JOIN orchestration_runs r ON r.id = t.run_id
         WHERE r.project_id = ? AND t.run_id = ? AND t.id = ?`,
      )
      .get(projectId, runId, taskId) as { patch_text: string | null; changed_files_json: string } | undefined;
    if (!row) return null;
    return {
      patch: row.patch_text ?? '',
      changedFiles: JSON.parse(row.changed_files_json || '[]') as string[],
    };
  }

  public listTasks(runId: string): OrchestrationTask[] {
    const rows = this.database.db
      .prepare('SELECT * FROM orchestration_tasks WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as unknown as TaskRow[];
    return rows.map((row) => this.mapTask(row));
  }

  public listTasksWithPatch(runId: string): Array<OrchestrationTask & { patchText: string }> {
    const rows = this.database.db
      .prepare('SELECT * FROM orchestration_tasks WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as unknown as TaskRow[];
    return rows.map((row) => ({ ...this.mapTask(row), patchText: row.patch_text ?? '' }));
  }

  public listEvents(runId: string): OrchestrationEvent[] {
    const rows = this.database.db
      .prepare('SELECT * FROM orchestration_events WHERE run_id = ? ORDER BY rowid ASC LIMIT 200')
      .all(runId) as unknown as EventRow[];
    return rows.map((row) => ({
      id: row.id,
      runId: row.run_id,
      taskId: row.task_id,
      level: row.level,
      phase: row.phase,
      message: row.message,
      createdAt: row.created_at,
    }));
  }

  public updateRun(
    runId: string,
    patch: Partial<{
      title: string | null;
      status: OrchestrationRunStatus;
      branchName: string | null;
      baseCommit: string | null;
      commitSha: string | null;
      verifyCommand: string | null;
      verifyOutput: string | null;
      reviewVerdict: OrchestrationReviewVerdict | null;
      reviewSummary: string | null;
      reworkCount: number;
      summary: string | null;
      errorMessage: string | null;
      contextSummary: string | null;
      plan: OrchestrationPlan | null;
      patchText: string | null;
      patchTruncated: boolean;
      finishedAt: string | null;
    }>,
  ): OrchestrationRun | null {
    const sets: string[] = ['updated_at = ?'];
    const values: Array<string | number | null> = [nowIso()];

    if (patch.title !== undefined) { sets.push('title = ?'); values.push(patch.title); }
    if (patch.status !== undefined) { sets.push('status = ?'); values.push(patch.status); }
    if (patch.branchName !== undefined) { sets.push('branch_name = ?'); values.push(patch.branchName); }
    if (patch.baseCommit !== undefined) { sets.push('base_commit = ?'); values.push(patch.baseCommit); }
    if (patch.commitSha !== undefined) { sets.push('commit_sha = ?'); values.push(patch.commitSha); }
    if (patch.verifyCommand !== undefined) { sets.push('verify_command = ?'); values.push(patch.verifyCommand); }
    if (patch.verifyOutput !== undefined) { sets.push('verify_output = ?'); values.push(patch.verifyOutput); }
    if (patch.reviewVerdict !== undefined) { sets.push('review_verdict = ?'); values.push(patch.reviewVerdict); }
    if (patch.reviewSummary !== undefined) { sets.push('review_summary = ?'); values.push(patch.reviewSummary); }
    if (patch.reworkCount !== undefined) { sets.push('rework_count = ?'); values.push(patch.reworkCount); }
    if (patch.summary !== undefined) { sets.push('summary = ?'); values.push(patch.summary); }
    if (patch.errorMessage !== undefined) { sets.push('error_message = ?'); values.push(patch.errorMessage); }
    if (patch.contextSummary !== undefined) { sets.push('context_summary = ?'); values.push(patch.contextSummary); }
    if (patch.plan !== undefined) { sets.push('plan_json = ?'); values.push(patch.plan ? JSON.stringify(patch.plan) : null); }
    if (patch.patchText !== undefined) { sets.push('patch_text = ?'); values.push(patch.patchText); }
    if (patch.patchTruncated !== undefined) { sets.push('patch_truncated = ?'); values.push(patch.patchTruncated ? 1 : 0); }
    if (patch.finishedAt !== undefined) { sets.push('finished_at = ?'); values.push(patch.finishedAt); }

    values.push(runId);
    this.database.db.prepare(`UPDATE orchestration_runs SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getRunById(runId);
  }

  public replacePlanTasks(runId: string, plan: OrchestrationPlan): OrchestrationTask[] {
    const parsed = OrchestrationPlanSchema.parse(plan);
    const now = nowIso();
    return this.database.transaction(() => {
      this.database.db
        .prepare('UPDATE orchestration_runs SET plan_json = ?, verify_command = COALESCE(verify_command, ?), updated_at = ? WHERE id = ?')
        .run(JSON.stringify(parsed), parsed.verifyCommand ?? null, now, runId);
      this.database.db.prepare('DELETE FROM orchestration_tasks WHERE run_id = ?').run(runId);

      for (const task of parsed.tasks) {
        const taskId = newId('otask');
        this.database.db
          .prepare(
            `INSERT INTO orchestration_tasks (
              id, run_id, task_key, title, role, tool, model, prompt,
              owned_paths_json, depends_on_json, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
          )
          .run(
            taskId,
            runId,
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
      return this.listTasks(runId);
    });
  }

  public updateTask(
    taskId: string,
    patch: Partial<{
      status: OrchestrationTaskStatus;
      summary: string | null;
      errorMessage: string | null;
      changedFiles: string[];
      patchText: string | null;
      startedAt: string | null;
      finishedAt: string | null;
    }>,
  ): void {
    const sets: string[] = ['updated_at = ?'];
    const values: Array<string | number | null> = [nowIso()];
    if (patch.status !== undefined) { sets.push('status = ?'); values.push(patch.status); }
    if (patch.summary !== undefined) { sets.push('summary = ?'); values.push(patch.summary); }
    if (patch.errorMessage !== undefined) { sets.push('error_message = ?'); values.push(patch.errorMessage); }
    if (patch.changedFiles !== undefined) { sets.push('changed_files_json = ?'); values.push(JSON.stringify(patch.changedFiles)); }
    if (patch.patchText !== undefined) { sets.push('patch_text = ?'); values.push(patch.patchText); }
    if (patch.startedAt !== undefined) { sets.push('started_at = ?'); values.push(patch.startedAt); }
    if (patch.finishedAt !== undefined) { sets.push('finished_at = ?'); values.push(patch.finishedAt); }
    values.push(taskId);
    this.database.db.prepare(`UPDATE orchestration_tasks SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  }

  public appendEvent(
    runId: string,
    input: { taskId?: string | null; level?: OrchestrationEventLevel; phase: string; message: string },
  ): OrchestrationEvent {
    const id = newId('oevt');
    const createdAt = nowIso();
    const level = input.level ?? 'info';
    this.database.db
      .prepare(
        `INSERT INTO orchestration_events (id, run_id, task_id, level, phase, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, runId, input.taskId ?? null, level, input.phase, input.message.slice(0, 2000), createdAt);
    return {
      id,
      runId,
      taskId: input.taskId ?? null,
      level,
      phase: input.phase,
      message: input.message.slice(0, 2000),
      createdAt,
    };
  }

  /**
   * DevAtlas에 축적된 프로젝트 설명 · 코드 파일 설명 · 도서관 지식을
   * 토큰 예산(~6,000자) 내에서 선별·압축해 오케스트레이터/워커 컨텍스트로 조립한다.
   */
  public buildProjectContext(projectId: string, goal: string, knowledgeIds: string[] = []): OrchestrationContextBundle {
    const project = this.projects.getById(projectId);
    if (!project) return { promptBlock: '', contextSummary: '프로젝트 컨텍스트 없음' };

    const keywords = extractKeywords(goal);
    const sections: string[] = [];
    sections.push(`# Project: ${project.name} (${project.slug})`);
    if (project.description.trim()) {
      sections.push(`Overview: ${project.description.trim()}`);
    }

    // 1. 코드 파일 설명 (목표 키워드 관련도 우선, 상위 14개)
    const descRows = this.database.db
      .prepare(
        `SELECT canonical_key, summary
         FROM code_node_descriptions
         WHERE project_id = ?
         ORDER BY updated_at DESC LIMIT 250`,
      )
      .all(projectId) as Array<{ canonical_key: string; summary: string }>;

    const scoredFiles = descRows
      .map((row) => {
        const hay = `${row.canonical_key} ${row.summary}`.toLowerCase();
        const score = keywords.reduce((acc, kw) => acc + (hay.includes(kw) ? 1 : 0), 0);
        return { ...row, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 14);

    if (scoredFiles.length > 0) {
      sections.push(
        '## Key Code Files (from DevAtlas Index)\n' +
          scoredFiles
            .map((f) => `- ${f.canonical_key.replace(/^file:/, '')}: ${f.summary.slice(0, 180)}`)
            .join('\n'),
      );
    }

    // 2. 도서관 참고 지식 (명시 지정 문서 + 프로젝트 개발 규칙/기술 설계 최대 4편)
    const docs: KnowledgeItem[] = [];
    const seenDocIds = new Set<string>();
    for (const kid of knowledgeIds) {
      const fromProject = this.knowledge.getById(projectId, kid);
      const fromPersonal = !fromProject ? this.knowledge.getById(PERSONAL_LIBRARY_PROJECT_ID, kid) : null;
      const doc = fromProject ?? fromPersonal;
      if (doc && !seenDocIds.has(doc.id)) {
        seenDocIds.add(doc.id);
        docs.push(doc);
      }
    }
    const projectRules = this.knowledge.list(projectId, { limit: 6 }).filter(
      (k) => k.docCategory === 'dev_rules' || k.docCategory === 'technical_design',
    );
    for (const doc of projectRules) {
      if (docs.length >= 4) break;
      if (!seenDocIds.has(doc.id)) {
        seenDocIds.add(doc.id);
        docs.push(doc);
      }
    }

    if (docs.length > 0) {
      sections.push(
        '## Reference Knowledge (from DevAtlas Library)\n' +
          docs
            .map((d) => {
              const snippet = (d.summary || d.contentMd).replace(/\s+/g, ' ').slice(0, 600);
              return `### ${d.title}\n${snippet}`;
            })
            .join('\n\n'),
      );
    }

    const promptBlock = sections.join('\n\n').slice(0, 6500);
    const contextSummary = `코드 설명 ${scoredFiles.length}건 · 도서관 문서 ${docs.length}편 주입됨`;
    return { promptBlock, contextSummary };
  }

  public saveRunReportToLibrary(projectId: string, runId: string): KnowledgeItem | null {
    const detail = this.getRunDetail(projectId, runId);
    if (!detail) return null;
    const { run, tasks } = detail;
    const lines: string[] = [
      `# 오케스트레이션 결과 보고서`,
      '',
      `- **목표**: ${run.goal}`,
      `- **상태**: ${run.status}`,
      `- **오케스트레이터**: ${run.orchestratorTool}`,
      `- **결과 브랜치**: ${run.branchName ? `\`${run.branchName}\`` : '없음'}`,
      `- **기준 커밋**: ${run.baseCommit ? `\`${run.baseCommit.slice(0, 12)}\`` : '없음'}`,
      `- **결과 커밋**: ${run.commitSha ? `\`${run.commitSha.slice(0, 12)}\`` : '없음'}`,
      '',
      '## 종합 요약',
      run.summary ?? run.errorMessage ?? '(요약 없음)',
      '',
      '## 워커별 실행 결과',
      ...tasks.map(
        (t) =>
          `### [${t.taskKey}] ${t.title} (${t.role} · ${t.tool} · ${t.status})\n` +
          (t.changedFiles.length ? `- 변경 파일: ${t.changedFiles.map((f) => `\`${f}\``).join(', ')}\n` : '') +
          `${t.summary ?? t.errorMessage ?? '(출력 없음)'}\n`,
      ),
    ];
    if (run.verifyCommand) {
      lines.push('## 검증 결과', `\`${run.verifyCommand}\``, '', '```', (run.verifyOutput ?? '').slice(0, 4000), '```');
    }
    if (run.reviewSummary) {
      lines.push('', '## Reviewer 검토 결과', `- 판정: ${run.reviewVerdict ?? '없음'}`, '', run.reviewSummary);
    }

    return this.knowledge.create(projectId, {
      type: 'ai_result',
      docCategory: 'work_report',
      title: `[오케스트레이션] ${run.goal.slice(0, 60)}`,
      summary: (run.summary ?? run.goal).slice(0, 180),
      contentMd: lines.join('\n'),
      status: 'active',
      tags: ['orchestration', run.orchestratorTool.toLowerCase().replace(/\s+/g, '-')],
      sourceTool: 'devatlas-orchestrator',
    });
  }

  private mapRun(row: RunRow): OrchestrationRun {
    let plan: OrchestrationPlan | null = null;
    if (row.plan_json) {
      try {
        plan = OrchestrationPlanSchema.parse(JSON.parse(row.plan_json));
      } catch {
        plan = null;
      }
    }
    let roleConfig: OrchestrationSettings | null = null;
    if (row.role_config_json) {
      try {
        roleConfig = OrchestrationSettingsSchema.parse(JSON.parse(row.role_config_json));
      } catch {
        roleConfig = null;
      }
    }
    return {
      id: row.id,
      projectId: row.project_id,
      title: row.title ?? null,
      goal: row.goal,
      orchestratorTool: row.orchestrator_tool,
      workerTools: JSON.parse(row.worker_tools_json || '["Codex"]') as OrchestrationTool[],
      status: row.status,
      branchName: row.branch_name,
      baseCommit: row.base_commit,
      commitSha: row.commit_sha,
      verifyCommand: row.verify_command,
      verifyOutput: row.verify_output,
      reviewVerdict: row.review_verdict ?? null,
      reviewSummary: row.review_summary ?? null,
      reworkCount: row.rework_count ?? 0,
      maxReworks: row.max_reworks ?? 1,
      roleConfig,
      summary: row.summary,
      errorMessage: row.error_message,
      contextSummary: row.context_summary,
      knowledgeIds: JSON.parse(row.knowledge_ids_json || '[]') as string[],
      requirePlanApproval: Boolean(row.require_plan_approval),
      maxConcurrency: Math.min(3, Math.max(1, row.max_concurrency)),
      hasPatch: Boolean(row.patch_text && row.patch_text.length > 0),
      patchTruncated: Boolean(row.patch_truncated),
      plan,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      finishedAt: row.finished_at,
    };
  }

  private mapTask(row: TaskRow): OrchestrationTask {
    return {
      id: row.id,
      runId: row.run_id,
      taskKey: row.task_key,
      title: row.title,
      role: row.role,
      tool: row.tool,
      model: row.model ?? null,
      prompt: row.prompt,
      ownedPaths: JSON.parse(row.owned_paths_json || '[]') as string[],
      dependsOn: JSON.parse(row.depends_on_json || '[]') as string[],
      status: row.status,
      summary: row.summary,
      errorMessage: row.error_message,
      changedFiles: JSON.parse(row.changed_files_json || '[]') as string[],
      hasPatch: Boolean(row.patch_text && row.patch_text.length > 0),
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
