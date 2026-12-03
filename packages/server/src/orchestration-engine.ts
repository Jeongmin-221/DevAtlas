import type { CoreContext } from '@devatlas/core';
import {
  DEFAULT_ORCHESTRATION_SETTINGS,
  OrchestrationPlanSchema,
  SUPPORTED_ORCHESTRATION_MODELS,
  type OrchestrationPlan,
  type OrchestrationReviewVerdict,
  type OrchestrationRoleAssignment,
  type OrchestrationRun,
  type OrchestrationSettings,
  type OrchestrationTask,
  type OrchestrationTaskRole,
  type OrchestrationTool,
} from '@devatlas/shared';
import {
  assertSupportedModel,
  commitIntegratedPatchToBranch,
  QuotaExceededError,
  RunCancelledError,
  sanitizeSensitiveOutput,
  verifyPatchesInIsolation,
  type WorkspaceRunner,
} from './workspace-runner.js';

function extractChangedFilesFromPatch(patch: string): string[] {
  if (!patch) return [];
  const files = new Set<string>();
  const regex = /^diff --git a\/(.+?) b\/(.+?)$/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(patch)) !== null) {
    const target = match[2] === '/dev/null' ? match[1] : match[2];
    if (target) files.add(target.replace(/^"|"$/g, ''));
  }
  return [...files];
}

function matchesOwnedPaths(filePath: string, ownedPaths: string[]): boolean {
  if (ownedPaths.length === 0) return true;
  const normalized = filePath.replace(/^\.\/+/, '');
  return ownedPaths.some((raw) => {
    const pattern = raw.trim().replace(/^\.\/+/, '').replace(/\/+$/, '');
    if (!pattern || pattern === '.' || pattern === '*' || pattern === '**') return true;
    const prefix = pattern.replace(/\/\*\*$/, '').replace(/\/\*$/, '');
    return normalized === prefix || normalized.startsWith(`${prefix}/`);
  });
}

function tryExtractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // fall through
    }
  }

  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // fall through
    }
  }

  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1));
    } catch {
      return null;
    }
  }
  return null;
}

function resolveRoleForTaskType(
  taskRole: OrchestrationTaskRole,
  settings: OrchestrationSettings,
): OrchestrationRoleAssignment {
  const roleId = settings.taskRouting[taskRole] ?? 'mainWorker';
  return settings.roles[roleId];
}

function validatePlanWithRoleSettings(
  raw: unknown,
  run: OrchestrationRun,
  settings: OrchestrationSettings,
  availableTools: readonly OrchestrationTool[],
): OrchestrationPlan {
  const mainWorker = settings.roles.mainWorker;

  const ensureValidAssignment = (tool: OrchestrationTool, model: string | undefined, label: string): { tool: OrchestrationTool; model: string } => {
    if (!availableTools.includes(tool)) {
      throw new Error(`${label}에 배정된 도구(${tool})가 홈서버에 연결되어 있지 않습니다. 임의 도구로 대체하지 않습니다.`);
    }
    const supported = SUPPORTED_ORCHESTRATION_MODELS[tool] ?? [];
    const targetModel = model?.trim();
    if (!targetModel) {
      throw new Error(`${label}에 지정된 모델 식별자가 없습니다.`);
    }
    if (!supported.some((m) => m.id === targetModel)) {
      throw new Error(`${label}에 지정된 모델 '${targetModel}'은 ${tool} CLI에서 지원되지 않습니다. 임의 모델로 대체하지 않습니다.`);
    }
    return { tool, model: targetModel };
  };

  if (!raw || typeof raw !== 'object') {
    const checked = ensureValidAssignment(mainWorker.tool, mainWorker.model, 'Main Worker');
    return {
      summary: `${run.goal} 작업을 ${checked.tool}(${checked.model}) 단일 워커로 수행합니다.`,
      verifyCommand: run.verifyCommand ?? undefined,
      tasks: [
        {
          key: 't1',
          title: run.goal.slice(0, 80),
          role: 'implement',
          tool: checked.tool,
          model: checked.model,
          prompt: run.goal,
          ownedPaths: [],
          dependsOn: [],
        },
      ],
    };
  }

  const obj = raw as Record<string, unknown>;
  const rawTasks = Array.isArray(obj.tasks) ? obj.tasks : [];
  if (!rawTasks.length) {
    throw new Error('Planner가 실행 가능한 하위 작업 목록을 생성하지 못했습니다.');
  }

  const validRoles = new Set<OrchestrationTaskRole>(['research', 'implement', 'test', 'review']);
  const seenKeys = new Set<string>();
  const cleanedTasks = rawTasks.slice(0, 6).map((item, idx) => {
    const t = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    let key = typeof t.key === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(t.key.trim())
      ? t.key.trim()
      : `t${idx + 1}`;
    while (seenKeys.has(key)) key = `${key}_${idx + 1}`;
    seenKeys.add(key);

    const rawRole = typeof t.role === 'string' ? t.role : '';
    const role: OrchestrationTaskRole = validRoles.has(rawRole as OrchestrationTaskRole)
      ? (rawRole as OrchestrationTaskRole)
      : rawRole === 'tester'
        ? 'test'
        : rawRole === 'reviewer'
          ? 'review'
          : rawRole === 'architect' || rawRole === 'docs'
            ? 'research'
            : 'implement';

    const configuredRole = resolveRoleForTaskType(role, settings);
    if (!configuredRole.enabled) {
      throw new Error(`작업 유형(${role})에 배정된 역할(${configuredRole.tool}/${configuredRole.model})이 비활성화 상태입니다. 설정을 확인해 주세요.`);
    }

    // 작업 유형별 설정된 도구·모델을 엄격하게 적용 (지정 외 모델/계정 임의 대체 금지)
    const assigned = ensureValidAssignment(configuredRole.tool, configuredRole.model, `작업 [${key}]`);

    const ownedPaths = Array.isArray(t.ownedPaths)
      ? t.ownedPaths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).map((p) => p.trim()).slice(0, 20)
      : [];

    const dependsOn = Array.isArray(t.dependsOn)
      ? t.dependsOn.filter((d): d is string => typeof d === 'string' && d.trim().length > 0).map((d) => d.trim())
      : [];

    return {
      key,
      title: typeof t.title === 'string' && t.title.trim() ? t.title.trim().slice(0, 120) : `작업 ${idx + 1}`,
      role,
      tool: assigned.tool,
      model: assigned.model,
      prompt: typeof t.prompt === 'string' && t.prompt.trim() ? t.prompt.trim().slice(0, 8000) : run.goal,
      ownedPaths,
      dependsOn,
    };
  });

  const allowedKeys = new Set(cleanedTasks.map((t) => t.key));
  const visitedOrder = new Set<string>();
  for (const task of cleanedTasks) {
    task.dependsOn = task.dependsOn.filter((dep) => dep !== task.key && allowedKeys.has(dep) && visitedOrder.has(dep));
    visitedOrder.add(task.key);
  }

  const rawSummary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim()
      : typeof obj.overview === 'string' && obj.overview.trim()
        ? obj.overview.trim()
        : `${run.goal} 실행 계획`;

  return OrchestrationPlanSchema.parse({
    summary: rawSummary.slice(0, 1200),
    verifyCommand: typeof obj.verifyCommand === 'string' && obj.verifyCommand.trim()
      ? obj.verifyCommand.trim().slice(0, 300)
      : run.verifyCommand ?? undefined,
    tasks: cleanedTasks,
  });
}

function parseReviewOutput(
  text: string,
  opts: { verifyOk?: boolean; hasChanges?: boolean; expectCodeChanges?: boolean; failedTaskCount?: number } = {},
): { verdict: OrchestrationReviewVerdict; summary: string } {
  const parsed = tryExtractJsonObject(text);
  let verdict: OrchestrationReviewVerdict = 'changes_requested';
  let summary = text.trim().slice(0, 4000) || '(리뷰 요약 없음)';

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const rawVerdict = typeof obj.verdict === 'string' ? obj.verdict.toLowerCase().trim() : '';
    const fulfilled = obj.requestFulfilled !== false;
    verdict =
      fulfilled && (rawVerdict === 'approved' || rawVerdict === 'approve' || rawVerdict === 'pass')
        ? 'approved'
        : 'changes_requested';
    if (typeof obj.summary === 'string' && obj.summary.trim()) {
      summary = obj.summary.trim().slice(0, 4000);
    }
    if (Array.isArray(obj.missingItems) && obj.missingItems.length > 0) {
      const missing = obj.missingItems.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 5);
      if (missing.length > 0 && verdict === 'changes_requested') {
        summary = `${summary}\n미충족 항목: ${missing.join(' / ')}`.slice(0, 4000);
      }
    }
  } else {
    const lowered = text.toLowerCase();
    const clearlyApproved = /\bapproved\b|승인\s*권고|요청.*충족/.test(lowered);
    const clearlyRejected = /\b(changes_requested|reject|fail|unfulfilled|미충족|문제|수정\s*필요|실패|해결하지\s*못)\b/.test(lowered);
    verdict = clearlyApproved && !clearlyRejected ? 'approved' : 'changes_requested';
  }

  if (opts.verifyOk === false) {
    verdict = 'changes_requested';
  }
  if ((opts.failedTaskCount ?? 0) > 0) {
    verdict = 'changes_requested';
  }
  if (opts.expectCodeChanges && opts.hasChanges === false) {
    verdict = 'changes_requested';
    if (!summary.includes('변경')) {
      summary = `요청된 코드 변경사항이 생성되지 않았습니다. ${summary}`.slice(0, 4000);
    }
  }

  return { verdict, summary };
}

export class OrchestrationEngine {
  private readonly cancelledRuns = new Set<string>();
  private readonly runningRuns = new Set<string>();
  // 프로세스 전역 프로바이더 동시 실행 1개 제한 (구독 보호)
  private readonly globalActiveTools = new Set<OrchestrationTool>();
  // 동일 프로젝트 동시 실행/수정 방지 락
  private readonly activeProjects = new Map<string, string>();
  // 실행 중인 하위 CLI 프로세스 즉시 종료용 AbortController
  private readonly abortControllers = new Map<string, AbortController>();

  constructor(
    private readonly core: CoreContext,
    private readonly runner: WorkspaceRunner,
  ) {}

  public isRunning(runId: string): boolean {
    return this.runningRuns.has(runId);
  }

  public isProjectLocked(projectId: string): boolean {
    return this.activeProjects.has(projectId);
  }

  private getOrCreateController(runId: string): AbortController {
    let ctrl = this.abortControllers.get(runId);
    if (!ctrl || ctrl.signal.aborted) {
      ctrl = new AbortController();
      this.abortControllers.set(runId, ctrl);
    }
    return ctrl;
  }

  private async acquireToolSlot(tool: OrchestrationTool, signal: AbortSignal): Promise<void> {
    while (this.globalActiveTools.has(tool)) {
      if (signal.aborted) throw new RunCancelledError();
      await new Promise((r) => setTimeout(r, 100));
    }
    if (signal.aborted) throw new RunCancelledError();
    this.globalActiveTools.add(tool);
  }

  private releaseToolSlot(tool: OrchestrationTool): void {
    this.globalActiveTools.delete(tool);
  }

  public assertRoleReady(role: OrchestrationRoleAssignment, roleName: string): void {
    if (!role.enabled) {
      throw new Error(`${roleName} 역할(${role.tool}/${role.model})이 비활성화 상태입니다. 설정에서 활성화하거나 다른 역할을 지정해 주세요.`);
    }
    const availableTools = (this.runner.tools ?? []) as readonly OrchestrationTool[];
    if (!availableTools.includes(role.tool)) {
      throw new Error(`${roleName} 역할의 도구(${role.tool})가 홈서버에 연결되어 있지 않습니다. 임의 도구로 대체하지 않습니다.`);
    }
    assertSupportedModel(role.tool, role.model);
  }

  public cancelRun(runId: string): boolean {
    const run = this.core.orchestration.getRunById(runId);
    if (!run) return false;
    if (['completed', 'failed', 'cancelled'].includes(run.status)) return false;

    this.cancelledRuns.add(runId);
    const ctrl = this.abortControllers.get(runId);
    if (ctrl && !ctrl.signal.aborted) {
      ctrl.abort();
    }
    this.abortControllers.delete(runId);
    if (this.activeProjects.get(run.projectId) === runId) {
      this.activeProjects.delete(run.projectId);
    }

    const now = new Date().toISOString();
    this.core.orchestration.updateRun(runId, {
      status: 'cancelled',
      errorMessage: '사용자가 오케스트레이션을 중단했습니다.',
      finishedAt: now,
    });
    const tasks = this.core.orchestration.listTasks(runId);
    for (const task of tasks) {
      if (task.status === 'queued' || task.status === 'running') {
        this.core.orchestration.updateTask(task.id, {
          status: 'cancelled',
          errorMessage: '사용자 중단',
          finishedAt: now,
        });
      }
    }
    this.core.orchestration.appendEvent(runId, {
      level: 'warn',
      phase: 'cancelled',
      message: '사용자가 오케스트레이션 실행을 중단하여 진행 중 프로세스를 종료했습니다.',
    });
    return true;
  }

  public startPlanning(runId: string, rootPath: string, reworkFeedback?: string): void {
    if (this.runningRuns.has(runId)) return;
    const run = this.core.orchestration.getRunById(runId);
    if (!run) return;
    this.runningRuns.add(runId);
    this.activeProjects.set(run.projectId, runId);
    void this.runPlanningPipeline(runId, rootPath, reworkFeedback).finally(() => {
      this.runningRuns.delete(runId);
      if (this.activeProjects.get(run.projectId) === runId) {
        this.activeProjects.delete(run.projectId);
      }
    });
  }

  public approveAndExecute(runId: string, rootPath: string): void {
    if (this.runningRuns.has(runId)) return;
    const run = this.core.orchestration.getRunById(runId);
    if (!run) return;
    this.runningRuns.add(runId);
    this.activeProjects.set(run.projectId, runId);
    this.core.orchestration.appendEvent(runId, {
      level: 'info',
      phase: 'approved',
      message: '사용자가 실행 계획을 승인했습니다. 워커 실행 → 테스트 검증 → Reviewer 검토를 시작합니다.',
    });
    void this.runExecutionVerifyAndReview(runId, rootPath).finally(() => {
      this.runningRuns.delete(runId);
      if (this.activeProjects.get(run.projectId) === runId) {
        this.activeProjects.delete(run.projectId);
      }
    });
  }

  public requestRework(runId: string, rootPath: string, feedback?: string): OrchestrationRun {
    const run = this.core.orchestration.getRunById(runId);
    if (!run) throw new Error('오케스트레이션 실행을 찾을 수 없습니다.');
    if (run.status !== 'awaiting_final_approval') {
      throw new Error('최종 승인 대기 상태에서만 재작업을 요청할 수 있습니다.');
    }
    if (run.reworkCount >= run.maxReworks) {
      throw new Error(`최대 재작업 횟수(${run.maxReworks}회)에 도달했습니다. 무한 반복 방지를 위해 더 이상 재작업할 수 없습니다.`);
    }
    const nextCount = run.reworkCount + 1;
    this.core.orchestration.updateRun(runId, {
      reworkCount: nextCount,
      reviewVerdict: null,
      reviewSummary: null,
      errorMessage: null,
      status: 'queued',
    });
    this.core.orchestration.appendEvent(runId, {
      level: 'info',
      phase: 'rework',
      message: `재작업 요청 (${nextCount}/${run.maxReworks}회): Planner가 피드백을 반영해 계획을 재수립합니다.`,
    });
    this.startPlanning(runId, rootPath, feedback?.trim() || run.reviewSummary || undefined);
    return this.core.orchestration.getRunById(runId)!;
  }

  public async commitApprovedRun(runId: string, rootPath: string): Promise<OrchestrationRun> {
    const run = this.core.orchestration.getRunById(runId);
    if (!run) throw new Error('오케스트레이션 실행을 찾을 수 없습니다.');
    if (run.status !== 'awaiting_final_approval') {
      throw new Error('최종 승인 대기 상태인 실행만 커밋 승인할 수 있습니다.');
    }
    if (this.runningRuns.has(runId)) {
      throw new Error('이미 처리 중인 실행입니다.');
    }

    const patchData = this.core.orchestration.getRunPatch(run.projectId, runId);
    const branchName = run.branchName || `devatlas/orch-${runId.slice(-8).toLowerCase()}`;

    this.runningRuns.add(runId);
    this.activeProjects.set(run.projectId, runId);
    try {
      this.core.orchestration.updateRun(runId, { status: 'integrating' });
      this.core.orchestration.appendEvent(runId, {
        level: 'info',
        phase: 'commit_approved',
        message: `사용자 최종 커밋 승인 완료 — 로컬 브랜치(${branchName})에 커밋합니다. (원격 Push는 자동 실행되지 않습니다)`,
      });

      if (!patchData?.patch.trim()) {
        const now = new Date().toISOString();
        this.core.orchestration.updateRun(runId, {
          status: 'completed',
          branchName: null,
          commitSha: null,
          finishedAt: now,
        });
        this.core.orchestration.appendEvent(runId, {
          level: 'success',
          phase: 'completed',
          message: '코드 변경 없이 최종 승인 완료 처리되었습니다.',
        });
        return this.core.orchestration.getRunById(runId)!;
      }

      const tasks = this.core.orchestration.listTasks(runId);
      const commitTitle = `devatlas(orch): ${run.goal.replace(/\s+/g, ' ').trim().slice(0, 72)}`;
      const commitBody = tasks
        .filter((t) => t.status === 'completed')
        .map((t) => `- [${t.taskKey}] ${t.title} (${t.tool}${t.model ? `/${t.model}` : ''})`)
        .join('\n');

      const commitFn = this.runner.commitPatch ?? commitIntegratedPatchToBranch;
      const committed = await commitFn({
        root: rootPath,
        baseCommit: run.baseCommit,
        branchName,
        commitMessage: `${commitTitle}\n\n${commitBody}`,
        patch: patchData.patch,
      });

      const now = new Date().toISOString();
      this.core.orchestration.updateRun(runId, {
        status: 'completed',
        baseCommit: committed.baseCommit,
        branchName: committed.branchName,
        commitSha: committed.commitSha,
        finishedAt: now,
      });
      this.core.orchestration.appendEvent(runId, {
        level: 'success',
        phase: 'completed',
        message: `로컬 브랜치 ${committed.branchName} (${committed.commitSha.slice(0, 8)}) 커밋 완료. 원격 Push는 필요 시 직접 승인 후 실행하세요.`,
      });
      return this.core.orchestration.getRunById(runId)!;
    } catch (error) {
      const message = sanitizeSensitiveOutput(
        error instanceof Error ? error.message : '로컬 브랜치 커밋 중 오류가 발생했습니다.',
      );
      this.core.orchestration.updateRun(runId, {
        status: 'awaiting_final_approval',
        errorMessage: message,
      });
      this.core.orchestration.appendEvent(runId, {
        level: 'error',
        phase: 'commit_failed',
        message,
      });
      throw new Error(message);
    } finally {
      this.runningRuns.delete(runId);
      if (this.activeProjects.get(run.projectId) === runId) {
        this.activeProjects.delete(run.projectId);
      }
    }
  }

  private getEffectiveSettings(run: OrchestrationRun): OrchestrationSettings {
    return run.roleConfig ?? this.core.orchestration.getSettings() ?? DEFAULT_ORCHESTRATION_SETTINGS;
  }

  private async runPlanningPipeline(runId: string, rootPath: string, reworkFeedback?: string): Promise<void> {
    const run = this.core.orchestration.getRunById(runId);
    if (!run || this.cancelledRuns.has(runId)) return;

    const settings = this.getEffectiveSettings(run);
    const planner = settings.roles.planner;
    const ctrl = this.getOrCreateController(runId);

    try {
      this.assertRoleReady(planner, 'Planner');
      const availableTools = (this.runner.tools ?? []) as readonly OrchestrationTool[];

      const ctxBundle = this.core.orchestration.buildProjectContext(run.projectId, run.goal, run.knowledgeIds);
      this.core.orchestration.updateRun(runId, {
        status: 'planning',
        contextSummary: ctxBundle.contextSummary,
      });
      this.core.orchestration.appendEvent(runId, {
        level: 'info',
        phase: 'planning',
        message: `Planner(${planner.tool}/${planner.model})가 읽기 전용으로 작업을 분석·계획합니다. (${ctxBundle.contextSummary} · 프로바이더당 동시 1세션)`,
      });

      const mainWorker = settings.roles.mainWorker;
      const planningPrompt = [
        'You are the DevAtlas Planner Agent. STRICT READ-ONLY: DO NOT modify any files in this planning turn.',
        'Analyze the repository and the goal below, then decompose the goal into 1 to 6 clear sub-tasks with non-overlapping `ownedPaths`.',
        '',
        'Return ONLY a valid JSON object matching this exact schema (no extra prose outside JSON):',
        '{',
        '  "summary": "concise Korean summary of the execution plan",',
        '  "verifyCommand": "shell test/verification command (e.g. npm test or node test.js)",',
        '  "tasks": [',
        '    {',
        '      "key": "t1",',
        '      "title": "short Korean task title",',
        '      "role": "implement" | "test" | "research" | "review",',
        `      "tool": ${JSON.stringify(mainWorker.tool)},`,
        '      "ownedPaths": ["relative/dir/or/file"],',
        '      "dependsOn": [],',
        '      "prompt": "specific, self-contained instructions for the worker"',
        '    }',
        '  ]',
        '}',
        '',
        'Rules:',
        '- Prefer disjoint `ownedPaths` so patches merge cleanly without conflicts.',
        '- Put sequential dependencies in `dependsOn` using earlier task `key` values.',
        '- Keep tasks focused and minimal; include a concrete `verifyCommand` whenever tests exist.',
        '- Never edit files during this planning step.',
        reworkFeedback ? `\nPrevious Review / Rework Feedback to address:\n${reworkFeedback}` : '',
        ctxBundle.promptBlock ? `\n--- DevAtlas Project Context ---\n${ctxBundle.promptBlock}\n--- End Context ---\n` : '',
        `Goal:\n${run.goal}`,
      ]
        .filter(Boolean)
        .join('\n');

      await this.acquireToolSlot(planner.tool, ctrl.signal);
      let planResult;
      try {
        planResult = await this.runner.run(rootPath, planningPrompt, {
          tool: planner.tool,
          model: planner.model,
          readOnly: true,
          signal: ctrl.signal,
        });
      } finally {
        this.releaseToolSlot(planner.tool);
      }

      if (this.cancelledRuns.has(runId)) return;

      const extracted = tryExtractJsonObject(planResult.summary);
      const plan = validatePlanWithRoleSettings(extracted, run, settings, availableTools);
      const tasks = this.core.orchestration.replacePlanTasks(runId, plan);
      this.core.orchestration.updateRun(runId, {
        baseCommit: planResult.baseCommit || null,
        status: 'awaiting_approval',
      });

      this.core.orchestration.appendEvent(runId, {
        level: 'info',
        phase: 'awaiting_approval',
        message: `계획 수립 완료 (${tasks.length}개 작업): ${plan.summary.slice(0, 120)} — 사용자 계획 승인 대기 중`,
      });
    } catch (error) {
      if (this.cancelledRuns.has(runId) || error instanceof RunCancelledError) return;
      const isQuota = error instanceof QuotaExceededError;
      const message = sanitizeSensitiveOutput(
        error instanceof Error ? error.message : '계획 수립 중 오류가 발생했습니다.',
      );
      this.core.orchestration.updateRun(runId, {
        status: 'failed',
        errorMessage: message,
        finishedAt: new Date().toISOString(),
      });
      this.core.orchestration.appendEvent(runId, {
        level: 'error',
        phase: isQuota ? 'quota_exceeded' : 'planning',
        message,
      });
    }
  }

  private async runExecutionVerifyAndReview(runId: string, rootPath: string): Promise<void> {
    const run = this.core.orchestration.getRunById(runId);
    if (!run || this.cancelledRuns.has(runId)) return;

    const settings = this.getEffectiveSettings(run);
    const ctrl = this.getOrCreateController(runId);
    const contextBlock = this.core.orchestration.buildProjectContext(run.projectId, run.goal, run.knowledgeIds).promptBlock;

    try {
      this.core.orchestration.updateRun(runId, { status: 'running', errorMessage: null });
      const tasks = this.core.orchestration.listTasks(runId);
      if (!tasks.length) {
        throw new Error('실행할 워커 작업이 없습니다.');
      }

      // 모든 작업의 도구·모델이 실제로 준비되었는지 사전 검증 (임의 대체 금지)
      for (const task of tasks) {
        const availableTools = (this.runner.tools ?? []) as readonly OrchestrationTool[];
        if (!availableTools.includes(task.tool)) {
          throw new Error(`작업 [${task.taskKey}]의 도구(${task.tool})가 홈서버에 연결되어 있지 않습니다. 임의 도구로 대체하지 않습니다.`);
        }
        assertSupportedModel(task.tool, task.model ?? undefined);
      }

      const taskMap = new Map<string, OrchestrationTask>(tasks.map((t) => [t.taskKey, t]));
      const states = new Map<string, OrchestrationTask['status']>(tasks.map((t) => [t.taskKey, t.status]));
      const summaries = new Map<string, { summary: string; changedFiles: string[] }>();
      let observedBaseCommit = run.baseCommit;
      let quotaTripped: QuotaExceededError | null = null;
      const inFlight = new Set<Promise<void>>();

      const launchTask = (task: OrchestrationTask) => {
        states.set(task.taskKey, 'running');
        this.globalActiveTools.add(task.tool);
        const startedAt = new Date().toISOString();
        this.core.orchestration.updateTask(task.id, { status: 'running', startedAt });
        this.core.orchestration.appendEvent(runId, {
          taskId: task.id,
          level: 'info',
          phase: 'worker_start',
          message: `[${task.taskKey}] ${task.title} 시작 (${task.tool}${task.model ? `/${task.model}` : ''} · ${task.role})`,
        });

        const depLines = task.dependsOn
          .map((depKey) => {
            const depTask = taskMap.get(depKey);
            const depOut = summaries.get(depKey);
            if (!depTask || !depOut) return null;
            return `- [${depKey}] ${depTask.title}: ${depOut.summary.slice(0, 500)}${
              depOut.changedFiles.length ? ` (changed: ${depOut.changedFiles.join(', ')})` : ''
            }`;
          })
          .filter(Boolean);

        const workerPrompt = [
          `You are a DevAtlas Worker Agent assigned to sub-task [${task.taskKey}] (${task.role}).`,
          `Overall Goal: ${run.goal}`,
          `Sub-task Title: ${task.title}`,
          task.ownedPaths.length
            ? `Owned Paths (STRICT: only modify files inside these paths): ${task.ownedPaths.join(', ')}`
            : 'Owned Paths: repository-wide (keep changes focused and minimal).',
          depLines.length ? `\nCompleted Dependency Results:\n${depLines.join('\n')}` : '',
          contextBlock ? `\n--- DevAtlas Project Context ---\n${contextBlock}\n--- End Context ---` : '',
          `\nInstructions:\n${task.prompt}`,
          '\nWhen done, provide a concise Korean summary of what you changed and verified.',
        ]
          .filter(Boolean)
          .join('\n');

        const tracked: Promise<void> = this.runner
          .run(rootPath, workerPrompt, {
            tool: task.tool,
            model: task.model ?? undefined,
            readOnly: false,
            signal: ctrl.signal,
          })
          .then((result) => {
            if (this.cancelledRuns.has(runId) || quotaTripped) return;
            if (!observedBaseCommit && result.baseCommit) {
              observedBaseCommit = result.baseCommit;
              this.core.orchestration.updateRun(runId, { baseCommit: observedBaseCommit });
            }
            const changedFiles = extractChangedFilesFromPatch(result.patch);
            const outOfScope = task.ownedPaths.length
              ? changedFiles.filter((f) => !matchesOwnedPaths(f, task.ownedPaths))
              : [];

            if (outOfScope.length > 0) {
              this.core.orchestration.appendEvent(runId, {
                taskId: task.id,
                level: 'warn',
                phase: 'ownership_guard',
                message: `[${task.taskKey}] 소유 경로(${task.ownedPaths.join(', ')}) 외 파일 수정 감지: ${outOfScope.join(', ')}`,
              });
            }

            states.set(task.taskKey, 'completed');
            summaries.set(task.taskKey, { summary: result.summary, changedFiles });
            this.core.orchestration.updateTask(task.id, {
              status: 'completed',
              summary: sanitizeSensitiveOutput(result.summary).slice(0, 8000),
              changedFiles,
              patchText: result.patch,
              finishedAt: new Date().toISOString(),
            });
            this.core.orchestration.appendEvent(runId, {
              taskId: task.id,
              level: 'info',
              phase: 'worker_done',
              message: `[${task.taskKey}] 완료 (변경 파일 ${changedFiles.length}개)`,
            });
          })
          .catch((error) => {
            if (this.cancelledRuns.has(runId) || error instanceof RunCancelledError) return;
            if (error instanceof QuotaExceededError) {
              quotaTripped = error;
              ctrl.abort();
            }
            const message = sanitizeSensitiveOutput(
              error instanceof Error ? error.message : '워커 실행 중 오류가 발생했습니다.',
            );
            states.set(task.taskKey, 'failed');
            this.core.orchestration.updateTask(task.id, {
              status: 'failed',
              errorMessage: message,
              finishedAt: new Date().toISOString(),
            });
            this.core.orchestration.appendEvent(runId, {
              taskId: task.id,
              level: 'error',
              phase: error instanceof QuotaExceededError ? 'quota_exceeded' : 'worker_failed',
              message: `[${task.taskKey}] 실패: ${message}`,
            });
          })
          .finally(() => {
            this.globalActiveTools.delete(task.tool);
            inFlight.delete(tracked);
          });

        inFlight.add(tracked);
      };

      // DAG 실행 루프 (전역 프로바이더당 동시 1세션 + 사용량 한도 도달 시 즉시 중단)
      while (!this.cancelledRuns.has(runId) && !quotaTripped) {
        for (const task of tasks) {
          if (states.get(task.taskKey) !== 'queued') continue;
          const brokenDep = task.dependsOn.find((dep) => {
            const st = states.get(dep);
            return st === 'failed' || st === 'skipped' || st === 'cancelled';
          });
          if (brokenDep) {
            states.set(task.taskKey, 'skipped');
            this.core.orchestration.updateTask(task.id, {
              status: 'skipped',
              errorMessage: `선행 작업 [${brokenDep}] 실패로 건너뜀`,
              finishedAt: new Date().toISOString(),
            });
            this.core.orchestration.appendEvent(runId, {
              taskId: task.id,
              level: 'warn',
              phase: 'worker_skipped',
              message: `[${task.taskKey}] 선행 작업 [${brokenDep}] 실패로 건너뛰었습니다.`,
            });
          }
        }

        const ready = tasks.filter(
          (t) =>
            states.get(t.taskKey) === 'queued' &&
            t.dependsOn.every((dep) => states.get(dep) === 'completed'),
        );
        for (const next of ready) {
          if (inFlight.size >= run.maxConcurrency) break;
          if (this.globalActiveTools.has(next.tool)) continue;
          launchTask(next);
        }

        if (inFlight.size === 0) {
          // 다른 실행이 같은 프로바이더를 쓰고 있어 대기 중인지 확인
          const stillWaitingForTool = ready.length > 0 && ready.every((t) => this.globalActiveTools.has(t.tool));
          if (stillWaitingForTool) {
            await new Promise((r) => setTimeout(r, 150));
            continue;
          }
          break;
        }
        await Promise.race(inFlight);
      }

      if (quotaTripped) {
        const now = new Date().toISOString();
        for (const task of tasks) {
          if (states.get(task.taskKey) === 'queued') {
            this.core.orchestration.updateTask(task.id, {
              status: 'cancelled',
              errorMessage: '사용량 한도 도달로 즉시 중단됨',
              finishedAt: now,
            });
          }
        }
        this.core.orchestration.updateRun(runId, {
          status: 'failed',
          errorMessage: (quotaTripped as QuotaExceededError).message,
          finishedAt: now,
        });
        this.core.orchestration.appendEvent(runId, {
          level: 'error',
          phase: 'quota_exceeded',
          message: '구독 사용량 한도 도달로 남은 작업을 모두 중단했습니다. 다른 계정/API로 자동 전환하지 않습니다.',
        });
        return;
      }

      if (this.cancelledRuns.has(runId)) return;

      const latestTasks = this.core.orchestration.listTasksWithPatch(runId);
      const completedTasks = latestTasks.filter((t) => t.status === 'completed');
      const failedTasks = latestTasks.filter((t) => t.status === 'failed');

      if (completedTasks.length === 0) {
        const msg = failedTasks[0]?.errorMessage || '모든 워커 작업이 실패했습니다.';
        this.core.orchestration.updateRun(runId, {
          status: 'failed',
          errorMessage: msg,
          finishedAt: new Date().toISOString(),
        });
        return;
      }

      // 5단계: 격리 클론에서 패치 통합 및 프로그램 테스트 실행 (아직 저장소에 커밋하지 않음!)
      const latestRun = this.core.orchestration.getRunById(runId) ?? run;
      const patches = completedTasks
        .filter((t) => t.patchText.trim().length > 0)
        .map((t) => ({ taskKey: t.taskKey, title: t.title, patch: t.patchText }));

      this.core.orchestration.updateRun(runId, { status: 'verifying' });
      this.core.orchestration.appendEvent(runId, {
        level: 'info',
        phase: 'verifying',
        message: latestRun.verifyCommand
          ? `워커 패치 ${patches.length}건을 격리 환경에서 통합하고 테스트(${latestRun.verifyCommand})를 실행합니다.`
          : `워커 패치 ${patches.length}건을 격리 환경에서 통합합니다.`,
      });

      const verifyFn = this.runner.verifyPatches ?? verifyPatchesInIsolation;
      const verified = await verifyFn({
        root: rootPath,
        baseCommit: observedBaseCommit,
        patches,
        verifyCommand: latestRun.verifyCommand,
      });

      if (this.cancelledRuns.has(runId)) return;

      if (latestRun.verifyCommand) {
        this.core.orchestration.appendEvent(runId, {
          level: verified.verifyOk ? 'success' : 'warn',
          phase: 'verified',
          message: verified.verifyOk
            ? `테스트 통과: ${latestRun.verifyCommand}`
            : `테스트 실패: ${latestRun.verifyCommand}`,
        });
      }

      // 6단계: Reviewer(기본 Gemini 4 Neon)가 결과 Diff + 테스트 출력을 읽기 전용으로 검토
      const reviewer = settings.roles.reviewer;
      this.assertRoleReady(reviewer, 'Reviewer');
      this.core.orchestration.updateRun(runId, {
        status: 'reviewing',
        baseCommit: verified.baseCommit,
        patchText: verified.integratedPatch,
        patchTruncated: verified.patchTruncated,
        verifyOutput: verified.verifyOutput || null,
      });
      this.core.orchestration.appendEvent(runId, {
        level: 'info',
        phase: 'reviewing',
        message: `Reviewer(${reviewer.tool}/${reviewer.model})가 변경 패치와 테스트 결과를 검토합니다.`,
      });

      const reviewPrompt = [
        'You are the DevAtlas Reviewer Agent. STRICT READ-ONLY: DO NOT modify any files.',
        'Critically evaluate whether the worker outputs and git diff ACTUALLY FULFILL the user goal (do NOT approve merely because commands exited 0).',
        'If the user requested code edits but no code diff was produced, or if key requirements remain unresolved or tests failed, you MUST set "requestFulfilled": false and "verdict": "changes_requested".',
        'Return ONLY a JSON object with this exact schema:',
        '{',
        '  "verdict": "approved" | "changes_requested",',
        '  "requestFulfilled": true | false,',
        '  "summary": "concise Korean review summary evaluating actual user request fulfillment, correctness, and test status",',
        '  "missingItems": ["optional list of unresolved user requirements"]',
        '}',
        '',
        `Goal: ${run.goal}`,
        `Test Command: ${latestRun.verifyCommand ?? '(none)'}`,
        `Test Passed: ${verified.verifyOk ? 'YES' : 'NO'}`,
        `Code Changes Produced: ${verified.hasChanges ? 'YES' : 'NO'}`,
        verified.verifyOutput ? `\n--- Test Output ---\n${verified.verifyOutput.slice(0, 4000)}\n--- End Test Output ---` : '',
        '\n--- Worker Summaries ---',
        ...completedTasks.map((t) => `- [${t.taskKey}] ${t.title} (${t.tool}/${t.model ?? 'default'}): ${(t.summary ?? '').slice(0, 400)}`),
        '\n--- Integrated Diff ---',
        verified.integratedPatch.slice(0, 12000) || '(no code diff)',
      ].join('\n');

      await this.acquireToolSlot(reviewer.tool, ctrl.signal);
      let reviewRes;
      try {
        reviewRes = await this.runner.run(rootPath, reviewPrompt, {
          tool: reviewer.tool,
          model: reviewer.model,
          readOnly: true,
          signal: ctrl.signal,
        });
      } finally {
        this.releaseToolSlot(reviewer.tool);
      }

      if (this.cancelledRuns.has(runId)) return;

      const expectCodeChanges = latestTasks.some((t) => t.role === 'implement' || t.role === 'test');
      const review = parseReviewOutput(reviewRes.summary, {
        verifyOk: verified.verifyOk,
        hasChanges: verified.hasChanges,
        expectCodeChanges,
        failedTaskCount: failedTasks.length,
      });
      this.core.orchestration.appendEvent(runId, {
        level: review.verdict === 'approved' ? 'success' : 'warn',
        phase: 'reviewed',
        message: `Reviewer 검토 완료 (${review.verdict === 'approved' ? '승인 권고' : '수정 권고'}): ${review.summary.slice(0, 140)}`,
      });

      // 7단계: 사용자 최종 승인 대기 (Commit/Push는 승인 전까지 절대 실행하지 않음!)
      const summaryParts = [
        `완료 워커 ${completedTasks.length}/${latestTasks.length}건`,
        verified.hasChanges ? '통합 패치 준비 완료 (커밋 승인 대기 중)' : '코드 변경 없음',
        latestRun.verifyCommand ? (verified.verifyOk ? '테스트 통과' : '테스트 실패') : null,
        `Reviewer: ${review.verdict === 'approved' ? '승인 권고' : '수정 권고'}`,
      ].filter(Boolean);

      const finalSummary = [
        summaryParts.join(' · '),
        '',
        ...completedTasks.map((t) => `• [${t.taskKey}] ${t.title}: ${((t.summary ?? '').split('\n')[0] ?? '').slice(0, 180)}`),
      ].join('\n');

      const warningMessage = !verified.verifyOk
        ? `테스트 명령(${latestRun.verifyCommand})이 실패했습니다. 검토 후 재작업하거나 중단해 주세요.`
        : failedTasks.length > 0
          ? `${failedTasks.length}개 워커가 실패했습니다. 변경 내용을 확인한 뒤 승인 또는 재작업을 선택해 주세요.`
          : null;

      // 변경된 파일이 없고 검증·리뷰도 통과했다면 불필요한 커밋 승인을 요구하지 않고 바로 완료 처리한다.
      if (!verified.hasChanges && verified.verifyOk && failedTasks.length === 0 && review.verdict === 'approved') {
        const now = new Date().toISOString();
        this.core.orchestration.updateRun(runId, {
          status: 'completed',
          baseCommit: verified.baseCommit,
          branchName: null,
          commitSha: null,
          patchText: '',
          patchTruncated: false,
          verifyOutput: verified.verifyOutput || null,
          reviewVerdict: review.verdict,
          reviewSummary: review.summary,
          summary: finalSummary,
          errorMessage: null,
          finishedAt: now,
        });
        this.core.orchestration.appendEvent(runId, {
          level: 'success',
          phase: 'completed',
          message: '변경된 파일이 없어 커밋 승인 없이 작업을 완료했습니다.',
        });
        return;
      }

      this.core.orchestration.updateRun(runId, {
        status: 'awaiting_final_approval',
        baseCommit: verified.baseCommit,
        patchText: verified.integratedPatch,
        patchTruncated: verified.patchTruncated,
        verifyOutput: verified.verifyOutput || null,
        reviewVerdict: review.verdict,
        reviewSummary: review.summary,
        summary: finalSummary,
        errorMessage: warningMessage,
      });

      this.core.orchestration.appendEvent(runId, {
        level: 'info',
        phase: 'awaiting_final_approval',
        message: verified.hasChanges
          ? '사용자 최종 승인 대기 중입니다. Diff와 검토 결과를 확인한 뒤 [로컬 브랜치에 커밋 승인]을 눌러야 저장소에 반영됩니다.'
          : '변경된 파일이 없으나 검토 의견 또는 경고가 있어 확인이 필요합니다.',
      });
    } catch (error) {
      if (this.cancelledRuns.has(runId) || error instanceof RunCancelledError) return;
      const isQuota = error instanceof QuotaExceededError;
      const message = sanitizeSensitiveOutput(
        error instanceof Error ? error.message : '오케스트레이션 실행 중 오류가 발생했습니다.',
      );
      this.core.orchestration.updateRun(runId, {
        status: 'failed',
        errorMessage: message,
        finishedAt: new Date().toISOString(),
      });
      this.core.orchestration.appendEvent(runId, {
        level: 'error',
        phase: isQuota ? 'quota_exceeded' : 'running',
        message,
      });
    }
  }
}
