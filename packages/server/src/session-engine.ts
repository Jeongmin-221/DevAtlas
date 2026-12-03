import type { CoreContext } from '@devatlas/core';
import {
  DEFAULT_ORCHESTRATION_SETTINGS,
  OrchestrationPlanSchema,
  SUPPORTED_ORCHESTRATION_MODELS,
  type AiApproval,
  type AiExecutionMode,
  type AiRun,
  type AiRunIntent,
  type AiSession,
  type AiSessionMode,
  type AiTask,
  type OrchestrationPlan,
  type OrchestrationReviewVerdict,
  type OrchestrationRoleAssignment,
  type OrchestrationSettings,
  type OrchestrationTaskRole,
  type OrchestrationTool,
  type SendAiMessageInput,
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

export interface ClassifiedRequest {
  intent: AiRunIntent;
  executionMode: AiExecutionMode;
  isWriteOperation: boolean;
  dispatchesRobot: boolean;
  reason: string;
}

export interface ClassifyRequestContext {
  message: string;
  mode: AiSessionMode;
  hasHistory: boolean;
  hasWorkingChanges: boolean;
  lastRunIntent?: AiRunIntent | null;
  lastRunStatus?: AiRun['status'] | null;
  lastRunWasWrite?: boolean;
  hasPendingPlanApproval?: boolean;
}

const COMMIT_PATTERNS = [
  /(?:이제|지금|바로|변경(?:사항)?|수정(?:사항)?|이거|이것)?\s*커밋\s*(?:해|하자|진행|부탁|해줘|해\s*줘|해줄래|할게|승인)/i,
  /\b(?:git\s+)?commit\b(?:\s+(?:it|now|this|these|changes))?/i,
  /브랜치에\s*(?:반영|커밋)/i,
];

const REWORK_PATTERNS = [
  /^(?:아니|아니야|아뇨|잠깐|그게\s*아니라|그\s*방향\s*말고|그\s*방식\s*말고)/i,
  /(?:그\s*방향\s*말고|다른\s*방향으로|방향\s*(?:수정|바꿔|변경)|이렇게\s*(?:해\s*줘|바꿔|고쳐|수정)|다시\s*시도|재시도|다시\s*해\s*봐|다시\s*해\s*줘|재작업|방금\s*(?:수정|작업|변경|구현).*?(?:고쳐|수정|바꿔|말고|에러|오류))/i,
  /\b(?:try again|retry|rework|not that way|instead do|change direction|undo that)\b/i,
];

const PROJECT_EXPLAIN_PATTERNS = [
  /(?:이거|이\s*프로젝트|여기|저장소|레포|repo).{0,24}(?:뭐\s*하는|무엇을\s*하는|어떤\s*프로젝트|설명|소개|개요|요약|알려|분석)/i,
  /(?:주요\s*기능|핵심\s*기능|전체\s*구조|아키텍처|기술\s*스택|폴더\s*구조|구성).{0,20}(?:뭐|무엇|어떻게|알려|설명|요약|정리)/i,
  /\b(?:what (?:is|does) this project|explain (?:this )?(?:project|repo|codebase)|main features|overview|architecture)\b/i,
];

const CODE_ANALYSIS_PATTERNS = [
  /(?:분석|조사|파악|설명|확인|찾아|추적|요약|어떻게\s*(?:동작|작동|구현|연결|처리)|어디(?:서|에)\s*(?:있|처리|정의|호출)|원인.{0,12}(?:뭐|알려|찾아|분석)|리뷰해|검토해)/i,
  /\b(?:analyze|explain|inspect|investigate|trace|find where|how does|why does|summarize|review)\b/i,
];

const EDIT_ACTION_PATTERNS = [
  /(?:개선해|수정해|고쳐|추가해|구현해|변경해|바꿔|만들어|작성해|리팩토링|적용해|제거해|삭제해|정리해|고도화|업데이트해|패치해|교체해|분리해|통합해|넣어\s*줘|빼\s*줘|붙여\s*줘)/i,
  /\b(?:fix|implement|refactor|edit|modify|update|add|remove|delete|create|build|change|improve|rewrite|replace|patch)\b/i,
];

const COMPLEX_DEV_PATTERNS = [
  /(?:계획.{0,12}(?:세우|수립|먼저)|설계.{0,14}(?:구현|개발)|마이그레이션.{0,20}(?:프론트|UI|API|서버)|전면\s*(?:리디자인|개편|재설계)|아키텍처.{0,16}(?:재설계|전환|구현)|다중\s*워커|오케스트레이션으로)/i,
  /\b(?:design and implement|architect and build|migration and frontend|full redesign|multi-step plan)\b/i,
];

const SIMPLE_CHAT_PATTERNS = [
  /^(?:안녕|안녕하세요|하이|헬로|고마워|감사|좋아|오케이|ok|okay|thanks|thank you|hello|hi|ㅎㅇ|ㅇㅋ)[\s!?.~]*$/i,
];

/**
 * 사용자의 요청과 현재 세션 상태를 기반으로 실행 방식(Intent + ExecutionMode)을 결정한다.
 * 단순 질문이나 읽기 전용 분석을 불필요한 Planner → Worker → Reviewer 파이프라인에 넣지 않는다.
 */
export function classifyUserRequest(ctx: ClassifyRequestContext): ClassifiedRequest {
  const msg = ctx.message.trim();
  const hasCommitIntent = COMMIT_PATTERNS.some((re) => re.test(msg));
  const hasEditIntent = EDIT_ACTION_PATTERNS.some((re) => re.test(msg));
  const hasReworkIntent = REWORK_PATTERNS.some((re) => re.test(msg));
  const hasProjectExplain = PROJECT_EXPLAIN_PATTERNS.some((re) => re.test(msg));
  const hasCodeAnalysis = CODE_ANALYSIS_PATTERNS.some((re) => re.test(msg));
  const hasComplexDev = COMPLEX_DEV_PATTERNS.some((re) => re.test(msg));
  const isSimpleGreeting = SIMPLE_CHAT_PATTERNS.some((re) => re.test(msg));

  // 1. 명시적 커밋 요청 (edit 의도가 함께 있지 않을 때)
  if (hasCommitIntent && !hasEditIntent) {
    return {
      intent: 'commit_request',
      executionMode: 'commit_flow',
      isWriteOperation: false,
      dispatchesRobot: false,
      reason: '사용자가 현재 세션 변경사항 커밋을 요청했습니다.',
    };
  }

  // 2. 단순 인사/짧은 대화
  if (isSimpleGreeting) {
    return {
      intent: 'chat',
      executionMode: 'direct_answer',
      isWriteOperation: false,
      dispatchesRobot: false,
      reason: '일반 대화 요청이므로 직접 응답합니다.',
    };
  }

  // 3. 피드백·재작업·재시도 요청 (이전 대화/작업이 있을 때)
  if (ctx.hasHistory && hasReworkIntent) {
    const retryingReadOnly =
      !ctx.hasWorkingChanges &&
      !ctx.lastRunWasWrite &&
      !hasEditIntent &&
      (ctx.lastRunIntent === 'chat' || ctx.lastRunIntent === 'project_explain' || ctx.lastRunIntent === 'code_analysis');

    if (retryingReadOnly) {
      return {
        intent: 'rework',
        executionMode: ctx.lastRunIntent === 'chat' ? 'direct_answer' : 'readonly_research',
        isWriteOperation: false,
        dispatchesRobot: false,
        reason: '이전 읽기 전용 요청을 피드백/문맥을 반영해 다시 수행합니다.',
      };
    }

    if (ctx.hasPendingPlanApproval && !ctx.hasWorkingChanges && ctx.mode === 'auto') {
      return {
        intent: 'rework',
        executionMode: 'multi_agent',
        isWriteOperation: true,
        dispatchesRobot: true,
        reason: '대기 중인 실행 계획에 대한 수정 요청을 반영해 계획을 갱신합니다.',
      };
    }

    return {
      intent: 'rework',
      executionMode: 'single_worker',
      isWriteOperation: true,
      dispatchesRobot: true,
      reason: '이전 변경사항과 대화 문맥을 유지하며 방향 수정·재작업을 수행합니다.',
    };
  }

  // 4. 명시적 코드 수정·구현 요청
  if (hasEditIntent) {
    if (ctx.mode === 'single') {
      return {
        intent: msg.length > 240 ? 'dev_task' : 'small_edit',
        executionMode: 'single_worker',
        isWriteOperation: true,
        dispatchesRobot: true,
        reason: '단일 AI 모드에서 코드 수정 작업을 실행합니다.',
      };
    }
    const bulletLines = msg.split(/\r?\n/).filter((l) => /^\s*(?:[-*]|\d+\.)\s+/.test(l)).length;
    const isComplex = hasComplexDev || bulletLines >= 4 || msg.length >= 650;
    if (isComplex) {
      return {
        intent: 'complex_dev',
        executionMode: 'multi_agent',
        isWriteOperation: true,
        dispatchesRobot: true,
        reason: '복합 개발 요구사항으로 판단되어 Planner · Worker · Reviewer 파이프라인을 사용합니다.',
      };
    }
    return {
      intent: msg.length > 180 ? 'dev_task' : 'small_edit',
      executionMode: 'single_worker',
      isWriteOperation: true,
      dispatchesRobot: true,
      reason: '집중된 코드 수정 요청이므로 불필요한 다단계 계획 없이 적합한 워커 모델로 직접 수정합니다.',
    };
  }

  // 5. 프로젝트 설명 / 코드 분석 (읽기 전용)
  if (hasProjectExplain) {
    return {
      intent: 'project_explain',
      executionMode: 'readonly_research',
      isWriteOperation: false,
      dispatchesRobot: false,
      reason: '프로젝트 설명 요청이므로 읽기 전용으로 코드베이스와 문서를 조사해 답변합니다.',
    };
  }

  if (hasCodeAnalysis) {
    return {
      intent: 'code_analysis',
      executionMode: 'readonly_research',
      isWriteOperation: false,
      dispatchesRobot: false,
      reason: '코드 이해·분석 요청이므로 읽기 전용 조사로 답변합니다.',
    };
  }

  // 6. 기존 대화의 후속 질문이거나 일반 질문
  const looksLikeRepoQuestion =
    /[?？]$/.test(msg) &&
    /(?:기능|파일|코드|함수|컴포넌트|DB|API|서버|프론트|라우팅|설정|테스트|구조|어떻게|어디|뭐|무엇|왜)/i.test(msg);

  if (looksLikeRepoQuestion) {
    return {
      intent: 'code_analysis',
      executionMode: 'readonly_research',
      isWriteOperation: false,
      dispatchesRobot: false,
      reason: '저장소 관련 질문이므로 읽기 전용으로 확인 후 답변합니다.',
    };
  }

  return {
    intent: 'chat',
    executionMode: 'direct_answer',
    isWriteOperation: false,
    dispatchesRobot: false,
    reason: '일반 대화·후속 질문으로 판단되어 직접 답변합니다.',
  };
}

function extractChangedFilesFromPatch(patch: string): string[] {
  if (!patch) return [];
  const files = new Set<string>();
  for (const line of patch.split('\n')) {
    if (!line.startsWith('diff --git ')) continue;
    const match = line.match(/^diff --git a\/(.+?) b\/(.+?)$/);
    const candidate = match?.[2] === '/dev/null' ? match[1] : match?.[2];
    if (candidate) files.add(candidate.replace(/^"|"$/g, ''));
  }
  return [...files];
}

function tryExtractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1]?.trim(), trimmed].filter((v): v is string => Boolean(v));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      const start = candidate.indexOf('{');
      const end = candidate.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(candidate.slice(start, end + 1));
        } catch {
          // continue
        }
      }
    }
  }
  return null;
}

export function evaluateStrictReview(
  text: string,
  opts: { verifyOk: boolean; hasChanges: boolean; expectCodeChanges: boolean; failedTaskCount: number },
): { verdict: OrchestrationReviewVerdict; requestFulfilled: boolean; summary: string } {
  const parsed = tryExtractJsonObject(text);
  let verdict: OrchestrationReviewVerdict = 'changes_requested';
  let requestFulfilled = false;
  let summary = text.trim().slice(0, 4000) || '(리뷰 요약 없음)';

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const rawVerdict = typeof obj.verdict === 'string' ? obj.verdict.toLowerCase().trim() : '';
    requestFulfilled = obj.requestFulfilled !== false && (rawVerdict === 'approved' || rawVerdict === 'approve' || rawVerdict === 'pass');
    verdict = requestFulfilled ? 'approved' : 'changes_requested';
    if (typeof obj.summary === 'string' && obj.summary.trim()) {
      summary = obj.summary.trim().slice(0, 4000);
    }
    if (Array.isArray(obj.missingItems) && obj.missingItems.length > 0) {
      const missing = obj.missingItems.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 5);
      if (missing.length > 0 && !requestFulfilled) {
        summary = `${summary}\n미충족 항목: ${missing.join(' / ')}`.slice(0, 4000);
      }
    }
  } else {
    const lowered = text.toLowerCase();
    const positive = /\bapproved\b|승인\s*권고|요청.*충족/.test(lowered);
    const negative = /\b(changes_requested|reject|fail|unfulfilled|미충족|문제|수정\s*필요|실패|해결하지\s*못)\b/.test(lowered);
    requestFulfilled = positive && !negative;
    verdict = requestFulfilled ? 'approved' : 'changes_requested';
  }

  if (!opts.verifyOk || opts.failedTaskCount > 0) {
    requestFulfilled = false;
    verdict = 'changes_requested';
  }
  if (opts.expectCodeChanges && !opts.hasChanges) {
    requestFulfilled = false;
    verdict = 'changes_requested';
    if (!summary.includes('변경')) {
      summary = `요청된 코드 변경사항이 실제로 생성되지 않았습니다. ${summary}`.slice(0, 4000);
    }
  }
  return { verdict, requestFulfilled, summary };
}

function resolveRoleForTaskType(role: OrchestrationTaskRole, settings: OrchestrationSettings): OrchestrationRoleAssignment {
  return settings.roles[settings.taskRouting[role]];
}

function validatePlanForSession(
  raw: unknown,
  goal: string,
  verifyCommand: string | null,
  settings: OrchestrationSettings,
  availableTools: readonly OrchestrationTool[],
): OrchestrationPlan {
  const ensureToolReady = (tool: OrchestrationTool, model: string, label: string) => {
    if (!availableTools.includes(tool)) {
      throw new Error(`${label}에 배정된 도구(${tool})가 홈서버에 연결되어 있지 않습니다.`);
    }
    assertSupportedModel(tool, model);
    return { tool, model };
  };

  if (!raw || typeof raw !== 'object') {
    const main = settings.roles.mainWorker;
    const assigned = ensureToolReady(main.tool, main.model, 'Main Worker');
    return {
      summary: `${goal} 작업을 ${assigned.tool}(${assigned.model}) 중심으로 실행합니다.`,
      verifyCommand: verifyCommand ?? undefined,
      tasks: [
        {
          key: 't1',
          title: goal.slice(0, 80),
          role: 'implement',
          tool: assigned.tool,
          model: assigned.model,
          prompt: goal,
          ownedPaths: [],
          dependsOn: [],
        },
      ],
    };
  }

  const obj = raw as Record<string, unknown>;
  const rawTasks = Array.isArray(obj.tasks) ? obj.tasks : [];
  if (!rawTasks.length) {
    throw new Error('Planner가 실행 가능한 작업 목록을 생성하지 못했습니다.');
  }

  const validRoles = new Set<OrchestrationTaskRole>(['research', 'implement', 'test', 'review']);
  const seenKeys = new Set<string>();
  const cleanedTasks = rawTasks.slice(0, 6).map((item, idx) => {
    const t = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    let key = typeof t.key === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(t.key.trim()) ? t.key.trim() : `t${idx + 1}`;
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

    const cfg = resolveRoleForTaskType(role, settings);
    if (!cfg.enabled) {
      throw new Error(`작업 유형(${role})에 배정된 역할(${cfg.tool}/${cfg.model})이 비활성화 상태입니다.`);
    }
    const assigned = ensureToolReady(cfg.tool, cfg.model, `작업 [${key}]`);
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
      prompt: typeof t.prompt === 'string' && t.prompt.trim() ? t.prompt.trim().slice(0, 8000) : goal,
      ownedPaths,
      dependsOn,
    };
  });

  const allowedKeys = new Set(cleanedTasks.map((t) => t.key));
  const visited = new Set<string>();
  for (const task of cleanedTasks) {
    task.dependsOn = task.dependsOn.filter((dep) => dep !== task.key && allowedKeys.has(dep) && visited.has(dep));
    visited.add(task.key);
  }

  return OrchestrationPlanSchema.parse({
    summary:
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim().slice(0, 1200)
        : `${goal} 실행 계획`,
    verifyCommand:
      typeof obj.verifyCommand === 'string' && obj.verifyCommand.trim()
        ? obj.verifyCommand.trim().slice(0, 300)
        : verifyCommand ?? undefined,
    tasks: cleanedTasks,
  });
}

export class SessionEngine {
  private readonly activeSessionRuns = new Map<string, string>(); // sessionId -> runId
  private readonly abortControllers = new Map<string, AbortController>(); // runId -> AbortController
  private readonly cancelledRuns = new Set<string>();
  private readonly liveDrafts = new Map<string, string>(); // runId -> streaming text
  private readonly globalActiveTools = new Set<OrchestrationTool>();
  private readonly projectWriteLocks = new Map<string, string>(); // projectId -> runId
  private readonly sessionRoots = new Map<string, string>(); // sessionId -> rootPath

  constructor(
    private readonly core: CoreContext,
    private readonly runner: WorkspaceRunner,
  ) {}

  public getLiveDraft(runId: string): string | null {
    return this.liveDrafts.get(runId) ?? null;
  }

  public isSessionExecuting(sessionId: string): boolean {
    return this.activeSessionRuns.has(sessionId);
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

  private async acquireProjectWriteLock(projectId: string, runId: string, signal: AbortSignal): Promise<void> {
    while (this.projectWriteLocks.has(projectId) && this.projectWriteLocks.get(projectId) !== runId) {
      if (signal.aborted) throw new RunCancelledError();
      await new Promise((r) => setTimeout(r, 120));
    }
    if (signal.aborted) throw new RunCancelledError();
    this.projectWriteLocks.set(projectId, runId);
  }

  private releaseProjectWriteLock(projectId: string, runId: string): void {
    if (this.projectWriteLocks.get(projectId) === runId) {
      this.projectWriteLocks.delete(projectId);
    }
  }

  private resolvePrimaryToolAndModel(
    session: AiSession,
    classification: ClassifiedRequest,
    settings: OrchestrationSettings,
    overrideTool?: OrchestrationTool,
    overrideModel?: string,
  ): { tool: OrchestrationTool; model: string } {
    const availableTools = (this.runner.tools ?? []) as readonly OrchestrationTool[];
    const chooseFromRole = (role: OrchestrationRoleAssignment, fallbackName: string) => {
      if (!role.enabled || !availableTools.includes(role.tool)) {
        // Fallback only to supervisor if enabled & available, never arbitrary unsupported model
        const sup = settings.roles.supervisor;
        if (sup.enabled && availableTools.includes(sup.tool)) {
          assertSupportedModel(sup.tool, sup.model);
          return { tool: sup.tool, model: sup.model };
        }
        throw new Error(`${fallbackName} 역할(${role.tool}/${role.model})을 홈서버에서 사용할 수 없습니다.`);
      }
      assertSupportedModel(role.tool, role.model);
      return { tool: role.tool, model: role.model };
    };

    if (session.mode === 'single' || overrideTool) {
      const tool = overrideTool ?? session.preferredTool ?? settings.roles.supervisor.tool;
      if (!availableTools.includes(tool)) {
        throw new Error(`선택한 도구(${tool})가 홈서버에 연결되어 있지 않습니다.`);
      }
      const defaultModel = SUPPORTED_ORCHESTRATION_MODELS[tool]?.[0]?.id ?? '';
      const model = overrideModel ?? session.preferredModel ?? defaultModel;
      assertSupportedModel(tool, model);
      return { tool, model };
    }

    switch (classification.executionMode) {
      case 'direct_answer':
        return chooseFromRole(settings.roles.supervisor, 'Supervisor');
      case 'readonly_research': {
        const researchRole = resolveRoleForTaskType('research', settings);
        return chooseFromRole(researchRole, 'Research');
      }
      case 'single_worker':
        return chooseFromRole(settings.roles.mainWorker, 'Main Worker');
      case 'multi_agent':
        return chooseFromRole(settings.roles.planner, 'Planner');
      case 'commit_flow':
        return chooseFromRole(settings.roles.supervisor, 'Supervisor');
    }
  }

  /**
   * 사용자 메시지를 세션에 기록하고 실행(Run)을 시작하거나 대기열에 적재한다.
   * 승인 대기 중이거나 이전 작업이 실행 중이어도 후속 메시지를 차단하지 않는다.
   */
  public enqueueMessage(
    projectId: string,
    sessionId: string,
    rootPath: string,
    input: SendAiMessageInput,
  ): { userMessage: ReturnType<CoreContext['aiSessions']['appendMessage']>; run: AiRun; queued: boolean } {
    const session = this.core.aiSessions.getSession(projectId, sessionId);
    if (!session) throw new Error('대화 세션을 찾을 수 없습니다.');

    if (input.requestId) {
      const existing = this.core.aiSessions.findRunByRequestId(sessionId, input.requestId);
      if (existing) {
        const msgs = this.core.aiSessions.listMessages(sessionId);
        const userMessage = msgs.find((m) => m.id === existing.userMessageId) ?? msgs[msgs.length - 1]!;
        return { userMessage, run: existing, queued: existing.status === 'queued' };
      }
    }

    this.sessionRoots.set(sessionId, rootPath);

    // 세션 모드·선호 모델 업데이트 (사용자가 대화 중 모드를 조정한 경우 반영)
    const effectiveMode: AiSessionMode = input.mode ?? session.mode;
    const effectiveTool = effectiveMode === 'single' ? (input.tool ?? session.preferredTool) : session.preferredTool;
    const effectiveModel = input.model ?? session.preferredModel;
    const sessionPatch: Parameters<CoreContext['aiSessions']['updateSession']>[1] = {};
    if (input.mode && input.mode !== session.mode) sessionPatch.mode = input.mode;
    if (input.tool && input.tool !== session.preferredTool) sessionPatch.preferredTool = input.tool;
    if (input.model && input.model !== session.preferredModel) sessionPatch.preferredModel = input.model;
    if (session.messageCount === 0 && (session.title === '새 대화' || session.title === '새 작업')) {
      const firstLine = input.content.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? input.content.trim();
      const compact = firstLine.replace(/\s+/g, ' ');
      sessionPatch.title = compact.length > 52 ? `${compact.slice(0, 51)}…` : compact;
    }
    if (Object.keys(sessionPatch).length > 0) {
      this.core.aiSessions.updateSession(sessionId, sessionPatch);
    }

    const updatedSession = this.core.aiSessions.getSession(projectId, sessionId)!;
    const existingRuns = this.core.aiSessions.listRuns(sessionId);
    const lastRun = existingRuns[existingRuns.length - 1] ?? null;
    const pendingApprovals = this.core.aiSessions.listApprovals(sessionId).filter((a) => a.status === 'pending');

    const classification = classifyUserRequest({
      message: input.content,
      mode: effectiveMode,
      hasHistory: updatedSession.messageCount > 0 || existingRuns.length > 0,
      hasWorkingChanges: updatedSession.hasWorkingPatch && updatedSession.workingChangedFiles.length > 0,
      lastRunIntent: lastRun?.intent ?? null,
      lastRunStatus: lastRun?.status ?? null,
      lastRunWasWrite: lastRun?.isWriteOperation ?? false,
      hasPendingPlanApproval: pendingApprovals.some((a) => a.kind === 'plan_execution'),
    });

    const settings = this.core.orchestration.getSettings();
    const { tool, model } = this.resolvePrimaryToolAndModel(
      updatedSession,
      classification,
      settings,
      effectiveMode === 'single' ? (effectiveTool ?? undefined) : undefined,
      effectiveMode === 'single' ? (effectiveModel ?? undefined) : undefined,
    );

    const userMessage = this.core.aiSessions.appendMessage(sessionId, {
      role: 'user',
      content: input.content,
      metadata: {
        intent: classification.intent,
        executionMode: classification.executionMode,
      },
    });

    const isCurrentlyRunning = this.activeSessionRuns.has(sessionId);
    const run = this.core.aiSessions.createRun({
      sessionId,
      projectId,
      userMessageId: userMessage.id,
      requestId: input.requestId ?? null,
      intent: classification.intent,
      executionMode: classification.executionMode,
      status: 'queued',
      tool,
      model,
      isWriteOperation: classification.isWriteOperation,
      dispatchesRobot: classification.dispatchesRobot,
      verifyCommand: input.verifyCommand?.trim() || null,
    });

    this.core.aiSessions.appendEvent(run.id, sessionId, {
      level: 'info',
      phase: isCurrentlyRunning ? 'queued' : 'routing',
      message: isCurrentlyRunning
        ? `현재 실행이 끝난 뒤 자동으로 시작되도록 대기열에 등록되었습니다. (${classification.reason})`
        : `${classification.reason} (${tool}/${model})`,
    });

    if (!isCurrentlyRunning) {
      this.startRun(run.id, rootPath);
    }

    return { userMessage, run: this.core.aiSessions.getRunById(run.id)!, queued: isCurrentlyRunning };
  }

  /**
   * 세션에 남아있는 미커밋 변경사항에 대해 사용자가 직접 커밋 승인 카드를 요청할 때 호출한다.
   */
  public requestCommitApproval(projectId: string, sessionId: string): { approval: AiApproval; run: AiRun } {
    const session = this.core.aiSessions.getSession(projectId, sessionId);
    if (!session) throw new Error('대화 세션을 찾을 수 없습니다.');
    if (!session.hasWorkingPatch || session.workingChangedFiles.length === 0) {
      throw new Error('현재 세션에 커밋할 파일 변경사항이 없습니다.');
    }

    const existingPending = this.core.aiSessions
      .listApprovals(sessionId)
      .find((a) => a.kind === 'git_commit' && a.status === 'pending');
    if (existingPending) {
      const existingRun = this.core.aiSessions.getRunById(existingPending.runId)!;
      return { approval: existingPending, run: existingRun };
    }

    const userMessage = this.core.aiSessions.appendMessage(sessionId, {
      role: 'user',
      content: '현재 변경사항을 커밋해 줘.',
      metadata: { intent: 'commit_request', executionMode: 'commit_flow' },
    });
    const run = this.core.aiSessions.createRun({
      sessionId,
      projectId,
      userMessageId: userMessage.id,
      intent: 'commit_request',
      executionMode: 'commit_flow',
      status: 'awaiting_approval',
      isWriteOperation: false,
      dispatchesRobot: false,
    });
    const approval = this.createCommitApprovalForSession(session, run);
    return { approval, run: this.core.aiSessions.getRunById(run.id)! };
  }

  public cancelSession(sessionId: string): { cancelled: boolean } {
    const activeRunId = this.activeSessionRuns.get(sessionId);
    const runs = this.core.aiSessions.listRuns(sessionId);
    const queuedOrActive = runs.filter((r) => ['queued', 'routing', 'running', 'verifying', 'reviewing'].includes(r.status));
    if (!activeRunId && queuedOrActive.length === 0) {
      return { cancelled: false };
    }

    const now = new Date().toISOString();
    for (const r of queuedOrActive) {
      this.cancelledRuns.add(r.id);
      const ctrl = this.abortControllers.get(r.id);
      if (ctrl && !ctrl.signal.aborted) {
        ctrl.abort();
      }
      this.abortControllers.delete(r.id);
      this.liveDrafts.delete(r.id);
      this.core.aiSessions.updateRun(r.id, {
        status: 'cancelled',
        errorMessage: '사용자가 작업을 중단했습니다.',
        finishedAt: now,
      });
      for (const task of this.core.aiSessions.listRunTasks(r.id)) {
        if (task.status === 'queued' || task.status === 'running') {
          this.core.aiSessions.updateTask(task.id, {
            status: 'cancelled',
            errorMessage: '사용자 중단',
            finishedAt: now,
          });
        }
      }
      if (r.assistantMessageId) {
        const msgs = this.core.aiSessions.listMessages(sessionId);
        const target = msgs.find((m) => m.id === r.assistantMessageId);
        if (target && !target.content.trim()) {
          this.core.aiSessions.updateMessage(target.id, '요청하신 작업을 중단했습니다. 이어서 새 메시지를 보낼 수 있습니다.');
        }
      }
      this.core.aiSessions.appendEvent(r.id, sessionId, {
        level: 'warn',
        phase: 'cancelled',
        message: '사용자가 실행을 중단했습니다.',
      });
    }
    this.activeSessionRuns.delete(sessionId);
    return { cancelled: true };
  }

  public async resolveApproval(
    projectId: string,
    sessionId: string,
    approvalId: string,
    rootPath: string,
    decision: 'approve' | 'reject',
    note?: string,
    commitMessage?: string,
  ): Promise<{ approval: AiApproval; run: AiRun | null }> {
    const session = this.core.aiSessions.getSession(projectId, sessionId);
    if (!session) throw new Error('대화 세션을 찾을 수 없습니다.');
    const approval = this.core.aiSessions.getApprovalById(approvalId);
    if (!approval || approval.sessionId !== sessionId) throw new Error('승인 요청을 찾을 수 없습니다.');
    if (approval.status !== 'pending') throw new Error('이미 처리된 승인 요청입니다.');

    const now = new Date().toISOString();
    if (decision === 'reject') {
      const updated = this.core.aiSessions.updateApproval(approvalId, {
        status: 'rejected',
        decisionNote: note?.trim() || '사용자가 승인을 거절했습니다.',
        resolvedAt: now,
      })!;
      const run = this.core.aiSessions.getRunById(approval.runId);
      if (run && run.status === 'awaiting_approval') {
        this.core.aiSessions.updateRun(run.id, { status: 'completed', finishedAt: now });
      }
      this.core.aiSessions.appendMessage(sessionId, {
        role: 'assistant',
        runId: approval.runId,
        content:
          approval.kind === 'git_commit'
            ? '커밋 승인이 취소되었습니다. 변경사항은 세션에 유지되며 원하시는 방향으로 계속 수정하실 수 있습니다.'
            : '실행 계획 승인이 취소되었습니다. 원하시는 방향을 말씀해 주시면 계획을 조정해 드리겠습니다.',
        metadata: { approvalId, decision: 'rejected' },
      });
      this.core.aiSessions.appendEvent(approval.runId, sessionId, {
        level: 'warn',
        phase: 'approval_rejected',
        message: `${approval.title} 거절됨${note?.trim() ? `: ${note.trim()}` : ''}`,
      });
      return { approval: updated, run: this.core.aiSessions.getRunById(approval.runId) };
    }

    // Approve
    if (approval.kind === 'plan_execution') {
      if (this.activeSessionRuns.has(sessionId)) {
        throw new Error('현재 세션에서 다른 작업이 실행 중입니다. 완료 후 계획을 승인해 주세요.');
      }
      const updated = this.core.aiSessions.updateApproval(approvalId, {
        status: 'approved',
        decisionNote: note?.trim() || '계획 승인됨',
        resolvedAt: now,
      })!;
      this.sessionRoots.set(sessionId, rootPath);
      this.core.aiSessions.appendEvent(approval.runId, sessionId, {
        level: 'info',
        phase: 'plan_approved',
        message: '사용자가 실행 계획을 승인했습니다. 워커 실행을 시작합니다.',
      });
      this.startApprovedPlanExecution(approval.runId, rootPath);
      return { approval: updated, run: this.core.aiSessions.getRunById(approval.runId) };
    }

    // git_commit approval
    const working = this.core.aiSessions.getSessionWorkingState(projectId, sessionId);
    if (!working || !working.patch.trim() || working.changedFiles.length === 0) {
      const updated = this.core.aiSessions.updateApproval(approvalId, {
        status: 'expired',
        decisionNote: '커밋할 변경사항이 없습니다.',
        resolvedAt: now,
      })!;
      throw new Error('커밋할 파일 변경사항이 없습니다.');
    }

    const branchName = working.branchName || `devatlas/sess-${sessionId.slice(-8).toLowerCase()}`;
    const defaultCommitMsg =
      commitMessage?.trim() ||
      (typeof approval.payload.commitMessage === 'string' && approval.payload.commitMessage.trim()
        ? approval.payload.commitMessage.trim()
        : `devatlas(session): ${session.title.replace(/\s+/g, ' ').trim().slice(0, 72)}`);

    const commitFn = this.runner.commitPatch ?? commitIntegratedPatchToBranch;
    const committed = await commitFn({
      root: rootPath,
      baseCommit: working.baseCommit,
      branchName,
      commitMessage: defaultCommitMsg,
      patch: working.patch,
    });

    const updatedApproval = this.core.aiSessions.updateApproval(approvalId, {
      status: 'approved',
      decisionNote: `로컬 브랜치 ${committed.branchName} (${committed.commitSha.slice(0, 8)}) 커밋 완료`,
      resolvedAt: new Date().toISOString(),
    })!;

    this.core.aiSessions.updateSession(sessionId, {
      workingBaseCommit: committed.commitSha,
      workingPatchText: '',
      workingPatchTruncated: false,
      workingChangedFiles: [],
      workingBranchName: committed.branchName,
      lastCommitSha: committed.commitSha,
    });
    this.core.aiSessions.updateRun(approval.runId, {
      status: 'completed',
      summary: `로컬 브랜치 ${committed.branchName} (${committed.commitSha.slice(0, 8)})에 커밋했습니다.`,
      finishedAt: new Date().toISOString(),
    });
    this.core.aiSessions.appendMessage(sessionId, {
      role: 'assistant',
      runId: approval.runId,
      content: `로컬 브랜치 \`${committed.branchName}\`에 커밋을 완료했습니다. (\`${committed.commitSha.slice(0, 8)}\`)\n\n- 변경 반영 파일: ${working.changedFiles.map((f) => `\`${f}\``).join(', ')}\n- 안전 정책에 따라 원격 push는 실행하지 않았습니다.`,
      metadata: {
        commitSha: committed.commitSha,
        branchName: committed.branchName,
        changedFiles: working.changedFiles,
      },
    });
    this.core.aiSessions.appendEvent(approval.runId, sessionId, {
      level: 'success',
      phase: 'committed',
      message: `로컬 브랜치 ${committed.branchName} (${committed.commitSha.slice(0, 8)}) 커밋 완료`,
    });

    return { approval: updatedApproval, run: this.core.aiSessions.getRunById(approval.runId) };
  }

  private startRun(runId: string, rootPath: string): void {
    const run = this.core.aiSessions.getRunById(runId);
    if (!run || this.cancelledRuns.has(runId)) return;
    if (this.activeSessionRuns.has(run.sessionId)) return;

    this.activeSessionRuns.set(run.sessionId, runId);
    this.core.aiSessions.updateRun(runId, { status: 'routing', startedAt: new Date().toISOString() });
    void this.executeRun(runId, rootPath)
      .catch(() => {
        // executeRun 내부에서 이미 실패 상태를 저장한다.
      })
      .finally(() => {
        if (this.activeSessionRuns.get(run.sessionId) === runId) {
          this.activeSessionRuns.delete(run.sessionId);
        }
        this.liveDrafts.delete(runId);
        this.abortControllers.delete(runId);
        this.releaseProjectWriteLock(run.projectId, runId);
        this.drainSessionQueue(run.sessionId);
      });
  }

  private startApprovedPlanExecution(runId: string, rootPath: string): void {
    const run = this.core.aiSessions.getRunById(runId);
    if (!run || this.cancelledRuns.has(runId)) return;
    this.activeSessionRuns.set(run.sessionId, runId);
    void this.executeApprovedMultiAgentTasks(runId, rootPath).finally(() => {
      if (this.activeSessionRuns.get(run.sessionId) === runId) {
        this.activeSessionRuns.delete(run.sessionId);
      }
      this.liveDrafts.delete(runId);
      this.abortControllers.delete(runId);
      this.releaseProjectWriteLock(run.projectId, runId);
      this.drainSessionQueue(run.sessionId);
    });
  }

  private drainSessionQueue(sessionId: string): void {
    if (this.activeSessionRuns.has(sessionId)) return;
    const nextRun = this.core.aiSessions.getNextQueuedRun(sessionId);
    if (!nextRun) return;
    const rootPath = this.sessionRoots.get(sessionId);
    if (!rootPath) return;
    this.startRun(nextRun.id, rootPath);
  }

  private createCommitApprovalForSession(session: AiSession, run: AiRun): AiApproval {
    const branchName = session.workingBranchName || `devatlas/sess-${session.id.slice(-8).toLowerCase()}`;
    const commitMessage = `devatlas(session): ${session.title.replace(/\s+/g, ' ').trim().slice(0, 72)}`;
    const approval = this.core.aiSessions.createApproval({
      sessionId: session.id,
      runId: run.id,
      kind: 'git_commit',
      title: `로컬 브랜치(${branchName}) 커밋 승인`,
      summary: `변경 파일 ${session.workingChangedFiles.length}개를 로컬 브랜치에 커밋합니다. 원격 push는 실행되지 않습니다.`,
      payload: {
        branchName,
        baseCommit: session.workingBaseCommit,
        changedFiles: session.workingChangedFiles,
        commitMessage,
      },
    });
    const assistantMessage = this.core.aiSessions.appendMessage(session.id, {
      role: 'assistant',
      runId: run.id,
      content: `변경된 파일 **${session.workingChangedFiles.length}개**를 로컬 브랜치 \`${branchName}\`에 커밋할 준비가 되었습니다.\n\n${session.workingChangedFiles
        .slice(0, 12)
        .map((f) => `- \`${f}\``)
        .join('\n')}\n\n아래 승인 카드에서 변경 Diff를 확인한 뒤 **로컬 브랜치 커밋 승인** 버튼을 눌러 주세요. (원격 push는 실행되지 않습니다.)`,
      metadata: {
        intent: 'commit_request',
        approvalId: approval.id,
        changedFiles: session.workingChangedFiles,
      },
    });
    this.core.aiSessions.updateRun(run.id, {
      assistantMessageId: assistantMessage.id,
      status: 'awaiting_approval',
      changedFiles: session.workingChangedFiles,
      baseCommit: session.workingBaseCommit,
      summary: `커밋 승인 대기 중 (파일 ${session.workingChangedFiles.length}개)`,
    });
    this.core.aiSessions.appendEvent(run.id, session.id, {
      level: 'info',
      phase: 'awaiting_commit_approval',
      message: `변경 파일 ${session.workingChangedFiles.length}개에 대한 로컬 브랜치 커밋 승인을 요청했습니다.`,
    });
    return approval;
  }

  private async executeRun(runId: string, rootPath: string): Promise<void> {
    const run = this.core.aiSessions.getRunById(runId);
    if (!run || this.cancelledRuns.has(runId)) return;
    const session = this.core.aiSessions.getSessionById(run.sessionId);
    if (!session) return;

    const ctrl = this.getOrCreateController(runId);

    try {
      const msgs = this.core.aiSessions.listMessages(session.id);
      const userMsg = msgs.find((m) => m.id === run.userMessageId);
      const userContent = userMsg?.content ?? '';
      // A. 커밋 요청 흐름
      if (run.executionMode === 'commit_flow') {
        const latestSession = this.core.aiSessions.getSessionById(session.id)!;
        if (!latestSession.hasWorkingPatch || latestSession.workingChangedFiles.length === 0) {
          const msg = this.core.aiSessions.appendMessage(session.id, {
            role: 'assistant',
            runId,
            content: '현재 세션에는 아직 커밋할 파일 변경사항이 없습니다. 코드 수정 후 커밋을 요청해 주세요.',
            metadata: { intent: 'commit_request' },
          });
          this.core.aiSessions.updateRun(runId, {
            assistantMessageId: msg.id,
            status: 'completed',
            summary: '커밋할 변경사항 없음',
            finishedAt: new Date().toISOString(),
          });
          this.core.aiSessions.appendEvent(runId, session.id, {
            level: 'info',
            phase: 'completed',
            message: '변경된 파일이 없어 커밋 승인을 생성하지 않고 안내했습니다.',
          });
          return;
        }
        this.core.aiSessions.supersedePendingApprovals(session.id, 'git_commit', '새 커밋 요청으로 갱신됨');
        this.createCommitApprovalForSession(latestSession, run);
        return;
      }

      // B. 복합 개발 작업 -> Planner가 계획 수립 후 plan_execution 승인 요청
      if (run.executionMode === 'multi_agent') {
        await this.executePlanningPhase(run, session, userContent, rootPath, ctrl);
        return;
      }

      // C. 직접 답변 / 읽기 전용 조사 / 단일 워커 수정
      await this.executeSingleTurn(run, session, userContent, rootPath, ctrl);
    } catch (error) {
      if (this.cancelledRuns.has(runId) || error instanceof RunCancelledError) return;
      const isQuota = error instanceof QuotaExceededError;
      const message = sanitizeSensitiveOutput(
        error instanceof Error ? error.message : '요청 처리 중 오류가 발생했습니다.',
      );
      const currentRun = this.core.aiSessions.getRunById(runId);
      if (currentRun?.assistantMessageId) {
        this.core.aiSessions.updateMessage(
          currentRun.assistantMessageId,
          `작업을 완료하지 못했습니다.\n\n> ${message}\n\n원인을 수정하거나 "다시 시도해 봐"라고 입력해 이어서 진행할 수 있습니다.`,
          { error: true },
        );
      } else {
        const errMsg = this.core.aiSessions.appendMessage(session.id, {
          role: 'assistant',
          runId,
          content: `작업을 완료하지 못했습니다.\n\n> ${message}\n\n이어서 질문하거나 "다시 시도해 봐"로 재시도할 수 있습니다.`,
          metadata: { error: true },
        });
        this.core.aiSessions.updateRun(runId, { assistantMessageId: errMsg.id });
      }
      this.core.aiSessions.updateRun(runId, {
        status: 'failed',
        errorMessage: message,
        finishedAt: new Date().toISOString(),
      });
      this.core.aiSessions.appendEvent(runId, session.id, {
        level: 'error',
        phase: isQuota ? 'quota_exceeded' : 'failed',
        message,
      });
    }
  }

  private async executeSingleTurn(
    run: AiRun,
    session: AiSession,
    userContent: string,
    rootPath: string,
    ctrl: AbortController,
  ): Promise<void> {
    const tool = run.tool ?? this.core.orchestration.getSettings().roles.supervisor.tool;
    const model = run.model ?? this.core.orchestration.getSettings().roles.supervisor.model;
    const isReadOnly = !run.isWriteOperation;

    // 쓰기 작업이라면 이전 미결 커밋 승인 카드를 supersede하고 저장소 쓰기 락 획득
    if (run.isWriteOperation) {
      this.core.aiSessions.supersedePendingApprovals(session.id, 'git_commit', '후속 수정 작업으로 대체됨');
      await this.acquireProjectWriteLock(run.projectId, run.id, ctrl.signal);
    }

    const assistantMsg = this.core.aiSessions.appendMessage(session.id, {
      role: 'assistant',
      runId: run.id,
      content: '',
      metadata: { tool, model, intent: run.intent, executionMode: run.executionMode, streaming: true },
    });
    this.core.aiSessions.updateRun(run.id, {
      assistantMessageId: assistantMsg.id,
      status: 'running',
    });

    const projectContext =
      run.intent === 'project_explain' || run.intent === 'code_analysis' || run.isWriteOperation
        ? this.core.orchestration.buildProjectContext(run.projectId, userContent, [])
        : null;
    const convContext = this.core.aiSessions.buildConversationContext(session.id, run.userMessageId);
    const workingState = this.core.aiSessions.getSessionWorkingState(run.projectId, session.id);

    const providerState = session.providerSessions[tool];
    const nativeResumeId = providerState?.cliSessionId ?? null;
    const hasNativeResume = Boolean(nativeResumeId);

    // 교차 프로바이더 전환·재작업·미커밋 변경 존재 시에는 항상 구조화 문맥을 함께 전달한다.
    const promptParts: string[] = [];
    if (run.executionMode === 'direct_answer') {
      promptParts.push(
        'You are the DevAtlas AI assistant in a continuous developer conversation. Answer concisely and accurately in Korean (using Markdown when helpful). Do NOT modify any files.',
      );
    } else if (run.executionMode === 'readonly_research') {
      promptParts.push(
        'You are the DevAtlas AI code analyst in STRICT READ-ONLY mode. Inspect the repository files directly to answer the user accurately in Korean with clear Markdown structure (purpose, key features, architecture, file paths). Do NOT modify any files or create implementation plans unless asked.',
      );
    } else {
      promptParts.push(
        'You are the DevAtlas AI developer working in an isolated git checkout of the repository. Fulfill the user request cleanly with focused, minimal changes. When done, explain clearly in Korean what you changed and why.',
      );
    }

    if (projectContext?.promptBlock) {
      promptParts.push(`--- DevAtlas Project Context ---\n${projectContext.promptBlock}\n--- End Project Context ---`);
    }
    if (convContext && (!hasNativeResume || run.intent === 'rework' || run.isWriteOperation || session.workingChangedFiles.length > 0)) {
      promptParts.push(`--- DevAtlas Session Memory ---\n${convContext}\n--- End Session Memory ---`);
    }
    promptParts.push(`Current User Message:\n${userContent}`);
    const fullPrompt = promptParts.join('\n\n');

    this.core.aiSessions.appendEvent(run.id, session.id, {
      level: 'info',
      phase: isReadOnly ? 'analyzing' : 'editing',
      message: `${tool}/${model} 실행 시작 (${isReadOnly ? '읽기 전용' : '코드 수정'}${hasNativeResume ? ' · 네이티브 세션 재개' : ''})`,
    });

    let lastFlushAt = 0;
    const onUpdate = (text: string) => {
      const cleaned = sanitizeSensitiveOutput(text).slice(0, 32000);
      this.liveDrafts.set(run.id, cleaned);
      const nowMs = Date.now();
      if (nowMs - lastFlushAt >= 400) {
        lastFlushAt = nowMs;
        this.core.aiSessions.updateRun(run.id, { streamingText: cleaned });
        this.core.aiSessions.updateMessage(assistantMsg.id, cleaned, {
          tool,
          model,
          intent: run.intent,
          executionMode: run.executionMode,
          streaming: true,
        });
      }
    };

    const previousPatch =
      workingState && workingState.patch.trim() && workingState.baseCommit && !workingState.patchTruncated
        ? { summary: '', baseCommit: workingState.baseCommit, patch: workingState.patch, patchTruncated: false }
        : undefined;

    await this.acquireToolSlot(tool, ctrl.signal);
    let result;
    try {
      result = await this.runner.run(rootPath, fullPrompt, {
        tool,
        model,
        readOnly: isReadOnly,
        previous: run.isWriteOperation ? previousPatch : undefined,
        resumeSessionId: nativeResumeId,
        signal: ctrl.signal,
        onUpdate,
      });
    } finally {
      this.releaseToolSlot(tool);
    }

    if (this.cancelledRuns.has(run.id)) return;

    // 공급자 세션 ID 기록 (DevAtlas 세션 ID와 분리 관리)
    if (result.cliSessionId) {
      this.core.aiSessions.setProviderSession(session.id, tool, result.cliSessionId, 'cli_native');
    } else if (!session.providerSessions[tool]) {
      this.core.aiSessions.setProviderSession(session.id, tool, null, 'context_replay');
    }

    const answerText =
      sanitizeSensitiveOutput(result.summary || this.liveDrafts.get(run.id) || '').trim() ||
      '(응답 내용이 비어 있습니다.)';
    const changedFiles = isReadOnly ? [] : extractChangedFilesFromPatch(result.patch);
    const hasPatch = !isReadOnly && result.patch.trim().length > 0;

    // 테스트 검증 (사용자가 verifyCommand를 명시했고 코드 변경이 있을 때)
    let verifyOutput: string | null = null;
    let verifyOk = true;
    if (!isReadOnly && hasPatch && run.verifyCommand?.trim()) {
      this.core.aiSessions.updateRun(run.id, { status: 'verifying' });
      this.core.aiSessions.appendEvent(run.id, session.id, {
        level: 'info',
        phase: 'verifying',
        message: `검증 명령 실행 중: ${run.verifyCommand}`,
      });
      const verifyFn = this.runner.verifyPatches ?? verifyPatchesInIsolation;
      const verified = await verifyFn({
        root: rootPath,
        baseCommit: result.baseCommit,
        patches: [{ taskKey: 't1', title: userContent.slice(0, 60), patch: result.patch }],
        verifyCommand: run.verifyCommand,
      });
      verifyOk = verified.verifyOk;
      verifyOutput = verified.verifyOutput || null;
      this.core.aiSessions.appendEvent(run.id, session.id, {
        level: verifyOk ? 'success' : 'warn',
        phase: 'verified',
        message: verifyOk ? `검증 통과: ${run.verifyCommand}` : `검증 실패: ${run.verifyCommand}`,
      });
    }

    // 세션 누적 작업 패치 및 문맥 요약 갱신
    const nextSessionPatch: Parameters<CoreContext['aiSessions']['updateSession']>[1] = {};
    if (!isReadOnly && hasPatch) {
      nextSessionPatch.workingBaseCommit = result.baseCommit || workingState?.baseCommit || null;
      nextSessionPatch.workingPatchText = result.patch;
      nextSessionPatch.workingPatchTruncated = result.patchTruncated;
      nextSessionPatch.workingChangedFiles = changedFiles;
    }
    if (run.intent === 'project_explain' || run.intent === 'code_analysis') {
      const compactSummary = answerText.slice(0, 1400);
      nextSessionPatch.contextSummary = session.contextSummary
        ? `${session.contextSummary.slice(0, 800)}\n\n[최근 분석]\n${compactSummary}`.slice(-2200)
        : compactSummary;
    }
    if (Object.keys(nextSessionPatch).length > 0) {
      this.core.aiSessions.updateSession(session.id, nextSessionPatch);
    }

    this.core.aiSessions.updateMessage(assistantMsg.id, answerText, {
      tool,
      model,
      intent: run.intent,
      executionMode: run.executionMode,
      changedFiles,
      hasPatch,
      verifyOk,
      streaming: false,
    });
    this.core.aiSessions.updateRun(run.id, {
      status: 'completed',
      summary: answerText.split('\n')[0]?.slice(0, 240) ?? '완료',
      streamingText: null,
      changedFiles,
      patchText: isReadOnly ? '' : result.patch,
      patchTruncated: isReadOnly ? false : result.patchTruncated,
      baseCommit: result.baseCommit || null,
      verifyOutput,
      finishedAt: new Date().toISOString(),
    });
    this.core.aiSessions.appendEvent(run.id, session.id, {
      level: 'success',
      phase: 'completed',
      message:
        changedFiles.length > 0
          ? `작업 완료 (변경 파일 ${changedFiles.length}개 · 커밋하려면 "이제 커밋해 줘"라고 입력하세요)`
          : '응답 완료',
    });
  }

  private async executePlanningPhase(
    run: AiRun,
    session: AiSession,
    userContent: string,
    rootPath: string,
    ctrl: AbortController,
  ): Promise<void> {
    const settings = this.core.orchestration.getSettings();
    const planner = settings.roles.planner;
    const availableTools = (this.runner.tools ?? []) as readonly OrchestrationTool[];
    if (!availableTools.includes(planner.tool)) {
      throw new Error(`Planner 역할(${planner.tool})이 홈서버에 연결되어 있지 않습니다.`);
    }
    assertSupportedModel(planner.tool, planner.model);

    this.core.aiSessions.supersedePendingApprovals(session.id, 'plan_execution', '새 계획으로 대체됨');
    this.core.aiSessions.updateRun(run.id, { status: 'running', tool: planner.tool, model: planner.model });

    const ctxBundle = this.core.orchestration.buildProjectContext(run.projectId, userContent, []);
    const convContext = this.core.aiSessions.buildConversationContext(session.id, run.userMessageId);
    const planningPrompt = [
      'You are the DevAtlas Planner Agent. STRICT READ-ONLY: DO NOT modify any files.',
      'Decompose the complex development request below into 1 to 6 focused sub-tasks with disjoint `ownedPaths`.',
      'Return ONLY a valid JSON object matching:',
      '{',
      '  "summary": "concise Korean summary of the execution plan",',
      '  "verifyCommand": "optional shell verification command",',
      '  "tasks": [',
      '    {',
      '      "key": "t1",',
      '      "title": "short Korean task title",',
      '      "role": "implement" | "test" | "research" | "review",',
      `      "tool": ${JSON.stringify(settings.roles.mainWorker.tool)},`,
      '      "ownedPaths": ["relative/path"],',
      '      "dependsOn": [],',
      '      "prompt": "specific instructions"',
      '    }',
      '  ]',
      '}',
      convContext ? `\n--- Session Context ---\n${convContext}\n--- End Session Context ---` : '',
      ctxBundle.promptBlock ? `\n--- Project Context ---\n${ctxBundle.promptBlock}\n--- End Project Context ---` : '',
      `\nUser Request:\n${userContent}`,
    ]
      .filter(Boolean)
      .join('\n');

    this.core.aiSessions.appendEvent(run.id, session.id, {
      level: 'info',
      phase: 'planning',
      message: `Planner(${planner.tool}/${planner.model})가 복합 개발 계획을 수립합니다.`,
    });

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

    if (this.cancelledRuns.has(run.id)) return;

    const extracted = tryExtractJsonObject(planResult.summary);
    const plan = validatePlanForSession(extracted, userContent, run.verifyCommand, settings, availableTools);
    const tasks = this.core.aiSessions.replaceRunTasks(run.id, session.id, plan);

    const approval = this.core.aiSessions.createApproval({
      sessionId: session.id,
      runId: run.id,
      kind: 'plan_execution',
      title: `실행 계획 승인 (${tasks.length}개 작업)`,
      summary: plan.summary,
      payload: {
        taskCount: tasks.length,
        verifyCommand: plan.verifyCommand ?? null,
      },
    });

    const planMarkdown = [
      `### 실행 계획 (${tasks.length}개 작업)`,
      '',
      plan.summary,
      '',
      ...tasks.map((t) => `- **${t.taskKey}** ${t.title} (\`${t.tool}${t.model ? `/${t.model}` : ''}\`)`),
      '',
      '계획을 승인하면 격리된 환경에서 작업을 실행합니다. 수정하고 싶은 부분이 있으면 그대로 메시지로 알려주세요.',
    ].join('\n');

    const assistantMsg = this.core.aiSessions.appendMessage(session.id, {
      role: 'assistant',
      runId: run.id,
      content: planMarkdown,
      metadata: { tool: planner.tool, model: planner.model, approvalId: approval.id, intent: run.intent },
    });

    this.core.aiSessions.updateRun(run.id, {
      assistantMessageId: assistantMsg.id,
      status: 'awaiting_approval',
      baseCommit: planResult.baseCommit || null,
      plan,
      summary: plan.summary,
    });
    this.core.aiSessions.appendEvent(run.id, session.id, {
      level: 'info',
      phase: 'awaiting_plan_approval',
      message: `계획 수립 완료 (${tasks.length}개 작업) — 승인 대기 중 (후속 대화는 계속 가능합니다)`,
    });
  }

  private async executeApprovedMultiAgentTasks(runId: string, rootPath: string): Promise<void> {
    const run = this.core.aiSessions.getRunById(runId);
    if (!run || this.cancelledRuns.has(runId)) return;
    const session = this.core.aiSessions.getSessionById(run.sessionId);
    if (!session) return;

    const settings = this.core.orchestration.getSettings();
    const ctrl = this.getOrCreateController(runId);
    const tasks = this.core.aiSessions.listRunTasks(runId);
    if (!tasks.length) throw new Error('실행할 하위 작업이 없습니다.');

    await this.acquireProjectWriteLock(run.projectId, runId, ctrl.signal);
    this.core.aiSessions.supersedePendingApprovals(session.id, 'git_commit', '새 개발 작업으로 대체됨');
    this.core.aiSessions.updateRun(runId, { status: 'running', errorMessage: null });

    const convContext = this.core.aiSessions.buildConversationContext(session.id, run.userMessageId);
    const workingState = this.core.aiSessions.getSessionWorkingState(run.projectId, session.id);
    const previousPatch =
      workingState && workingState.patch.trim() && workingState.baseCommit && !workingState.patchTruncated
        ? { summary: '', baseCommit: workingState.baseCommit, patch: workingState.patch, patchTruncated: false }
        : undefined;

    try {
      const states = new Map<string, AiTask['status']>(tasks.map((t) => [t.taskKey, t.status]));
      const summaries = new Map<string, { summary: string; changedFiles: string[] }>();
      let observedBaseCommit = workingState?.baseCommit || run.baseCommit;
      const inFlight = new Set<Promise<void>>();

      const launchTask = (task: AiTask) => {
        states.set(task.taskKey, 'running');
        this.globalActiveTools.add(task.tool);
        this.core.aiSessions.updateTask(task.id, { status: 'running', startedAt: new Date().toISOString() });
        this.core.aiSessions.appendEvent(runId, session.id, {
          taskId: task.id,
          level: 'info',
          phase: 'worker_start',
          message: `[${task.taskKey}] ${task.title} 시작 (${task.tool}${task.model ? `/${task.model}` : ''})`,
        });

        const workerPrompt = [
          `You are a DevAtlas Worker Agent assigned to sub-task [${task.taskKey}] (${task.role}).`,
          `Task Title: ${task.title}`,
          task.ownedPaths.length ? `Owned Paths: ${task.ownedPaths.join(', ')}` : '',
          convContext ? `\n--- Session Context ---\n${convContext}\n--- End Session Context ---` : '',
          `\nInstructions:\n${task.prompt}`,
          '\nRespond concisely in Korean with what you changed and verified.',
        ]
          .filter(Boolean)
          .join('\n');

        const tracked: Promise<void> = this.runner
          .run(rootPath, workerPrompt, {
            tool: task.tool,
            model: task.model ?? undefined,
            readOnly: task.role === 'research' || task.role === 'review',
            previous: previousPatch,
            signal: ctrl.signal,
          })
          .then((result) => {
            if (this.cancelledRuns.has(runId)) return;
            if (!observedBaseCommit && result.baseCommit) observedBaseCommit = result.baseCommit;
            const changedFiles = extractChangedFilesFromPatch(result.patch);
            states.set(task.taskKey, 'completed');
            summaries.set(task.taskKey, { summary: result.summary, changedFiles });
            this.core.aiSessions.updateTask(task.id, {
              status: 'completed',
              summary: sanitizeSensitiveOutput(result.summary).slice(0, 8000),
              changedFiles,
              patchText: result.patch,
              finishedAt: new Date().toISOString(),
            });
            this.core.aiSessions.appendEvent(runId, session.id, {
              taskId: task.id,
              level: 'info',
              phase: 'worker_done',
              message: `[${task.taskKey}] 완료 (변경 파일 ${changedFiles.length}개)`,
            });
          })
          .catch((error) => {
            if (this.cancelledRuns.has(runId) || error instanceof RunCancelledError) return;
            const message = sanitizeSensitiveOutput(error instanceof Error ? error.message : '워커 실행 실패');
            states.set(task.taskKey, 'failed');
            this.core.aiSessions.updateTask(task.id, {
              status: 'failed',
              errorMessage: message,
              finishedAt: new Date().toISOString(),
            });
            this.core.aiSessions.appendEvent(runId, session.id, {
              taskId: task.id,
              level: 'error',
              phase: 'worker_failed',
              message: `[${task.taskKey}] 실패: ${message}`,
            });
          })
          .finally(() => {
            this.globalActiveTools.delete(task.tool);
            inFlight.delete(tracked);
          });

        inFlight.add(tracked);
      };

      while (!this.cancelledRuns.has(runId)) {
        for (const task of tasks) {
          if (states.get(task.taskKey) !== 'queued') continue;
          const brokenDep = task.dependsOn.find((d) => ['failed', 'skipped', 'cancelled'].includes(states.get(d) ?? ''));
          if (brokenDep) {
            states.set(task.taskKey, 'skipped');
            this.core.aiSessions.updateTask(task.id, {
              status: 'skipped',
              errorMessage: `선행 작업 [${brokenDep}] 실패로 건너뜀`,
              finishedAt: new Date().toISOString(),
            });
          }
        }
        const ready = tasks.filter(
          (t) => states.get(t.taskKey) === 'queued' && t.dependsOn.every((d) => states.get(d) === 'completed'),
        );
        for (const next of ready) {
          if (inFlight.size >= 2) break;
          if (this.globalActiveTools.has(next.tool)) continue;
          launchTask(next);
        }
        if (inFlight.size === 0) {
          if (ready.length > 0 && ready.every((t) => this.globalActiveTools.has(t.tool))) {
            await new Promise((r) => setTimeout(r, 150));
            continue;
          }
          break;
        }
        await Promise.race(inFlight);
      }

      if (this.cancelledRuns.has(runId)) return;

      const latestTasks = this.core.aiSessions.listRunTasksWithPatch(runId);
      const completedTasks = latestTasks.filter((t) => t.status === 'completed');
      const failedTasks = latestTasks.filter((t) => t.status === 'failed');

      if (completedTasks.length === 0) {
        const msg = failedTasks[0]?.errorMessage || '모든 작업이 실패했습니다.';
        this.core.aiSessions.updateRun(runId, { status: 'failed', errorMessage: msg, finishedAt: new Date().toISOString() });
        this.core.aiSessions.appendMessage(session.id, {
          role: 'assistant',
          runId,
          content: `작업 실행 중 오류가 발생했습니다.\n\n> ${msg}\n\n"다시 시도해 봐" 또는 수정 지시로 이어서 진행할 수 있습니다.`,
          metadata: { error: true },
        });
        return;
      }

      const patches = completedTasks
        .filter((t) => t.patchText.trim().length > 0)
        .map((t) => ({ taskKey: t.taskKey, title: t.title, patch: t.patchText }));

      this.core.aiSessions.updateRun(runId, { status: 'verifying' });
      const verifyFn = this.runner.verifyPatches ?? verifyPatchesInIsolation;
      const verified = await verifyFn({
        root: rootPath,
        baseCommit: observedBaseCommit,
        patches,
        verifyCommand: run.verifyCommand,
      });

      const changedFiles = extractChangedFilesFromPatch(verified.integratedPatch);

      // Strict Reviewer 검토 (실제 사용자 요청 충족 여부 평가)
      const reviewer = settings.roles.reviewer;
      const availableTools = (this.runner.tools ?? []) as readonly OrchestrationTool[];
      let reviewVerdict: OrchestrationReviewVerdict | null = null;
      let reviewSummary: string | null = null;

      if (reviewer.enabled && availableTools.includes(reviewer.tool)) {
        this.core.aiSessions.updateRun(runId, { status: 'reviewing' });
        this.core.aiSessions.appendEvent(runId, session.id, {
          level: 'info',
          phase: 'reviewing',
          message: `Reviewer(${reviewer.tool}/${reviewer.model})가 사용자 요청 충족 여부와 변경사항을 검토합니다.`,
        });
        const msgs = this.core.aiSessions.listMessages(session.id);
        const userGoal = msgs.find((m) => m.id === run.userMessageId)?.content ?? session.title;
        const reviewPrompt = [
          'You are the DevAtlas Reviewer Agent. STRICT READ-ONLY.',
          'Evaluate whether the worker outputs and git diff ACTUALLY FULFILL the user request (do NOT pass if key requirements remain unresolved or if requested edits produced no diff).',
          'Return ONLY JSON:',
          '{"verdict":"approved"|"changes_requested","requestFulfilled":true|false,"summary":"concise Korean summary","missingItems":[]}',
          `\nUser Request: ${userGoal}`,
          `Test Passed: ${verified.verifyOk ? 'YES' : 'NO'}`,
          `Code Changes Produced: ${verified.hasChanges ? 'YES' : 'NO'}`,
          verified.verifyOutput ? `\n--- Test Output ---\n${verified.verifyOutput.slice(0, 3000)}` : '',
          '\n--- Worker Summaries ---',
          ...completedTasks.map((t) => `- [${t.taskKey}] ${t.title}: ${(t.summary ?? '').slice(0, 400)}`),
          '\n--- Diff ---',
          verified.integratedPatch.slice(0, 10000) || '(no code diff)',
        ]
          .filter(Boolean)
          .join('\n');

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

        const expectCodeChanges = latestTasks.some((t) => t.role === 'implement' || t.role === 'test');
        const evaluated = evaluateStrictReview(reviewRes.summary, {
          verifyOk: verified.verifyOk,
          hasChanges: verified.hasChanges,
          expectCodeChanges,
          failedTaskCount: failedTasks.length,
        });
        reviewVerdict = evaluated.verdict;
        reviewSummary = evaluated.summary;
        this.core.aiSessions.appendEvent(runId, session.id, {
          level: reviewVerdict === 'approved' ? 'success' : 'warn',
          phase: 'reviewed',
          message: `Reviewer 결과 (${reviewVerdict === 'approved' ? '요청 충족' : '보완 필요'}): ${reviewSummary.slice(0, 140)}`,
        });
      }

      if (verified.hasChanges) {
        this.core.aiSessions.updateSession(session.id, {
          workingBaseCommit: verified.baseCommit,
          workingPatchText: verified.integratedPatch,
          workingPatchTruncated: verified.patchTruncated,
          workingChangedFiles: changedFiles,
        });
      }

      const replyLines = [
        ...completedTasks.map((t) => `- **${t.taskKey} · ${t.title}**: ${(t.summary ?? '완료').split('\n')[0]?.slice(0, 260)}`),
      ];
      if (changedFiles.length > 0) {
        replyLines.push('', `변경 파일 (${changedFiles.length}개): ${changedFiles.map((f) => `\`${f}\``).join(', ')}`);
      }
      if (reviewSummary) {
        replyLines.push('', `**검토 의견 (${reviewVerdict === 'approved' ? '충족' : '수정 권장'})**: ${reviewSummary}`);
      }
      if (verified.hasChanges) {
        replyLines.push('', '변경사항이 세션에 준비되었습니다. 추가 수정을 이어서 지시하거나, 만족스러우면 **"이제 커밋해 줘"**라고 입력해 커밋 승인을 진행할 수 있습니다.');
      }

      const finalMsg = this.core.aiSessions.appendMessage(session.id, {
        role: 'assistant',
        runId,
        content: replyLines.join('\n'),
        metadata: {
          changedFiles,
          hasPatch: verified.hasChanges,
          reviewVerdict,
          verifyOk: verified.verifyOk,
        },
      });

      this.core.aiSessions.updateRun(runId, {
        assistantMessageId: finalMsg.id,
        status: 'completed',
        baseCommit: verified.baseCommit,
        changedFiles,
        patchText: verified.integratedPatch,
        patchTruncated: verified.patchTruncated,
        verifyOutput: verified.verifyOutput || null,
        reviewVerdict,
        reviewSummary,
        summary: `완료 ${completedTasks.length}/${latestTasks.length}건 · 변경 파일 ${changedFiles.length}개`,
        finishedAt: new Date().toISOString(),
      });
      this.core.aiSessions.appendEvent(runId, session.id, {
        level: 'success',
        phase: 'completed',
        message: `실행 완료 (변경 파일 ${changedFiles.length}개)`,
      });
    } catch (error) {
      if (this.cancelledRuns.has(runId) || error instanceof RunCancelledError) return;
      const message = sanitizeSensitiveOutput(error instanceof Error ? error.message : '작업 실행 중 오류가 발생했습니다.');
      this.core.aiSessions.updateRun(runId, {
        status: 'failed',
        errorMessage: message,
        finishedAt: new Date().toISOString(),
      });
      this.core.aiSessions.appendMessage(session.id, {
        role: 'assistant',
        runId,
        content: `작업 실행 중 오류가 발생했습니다.\n\n> ${message}`,
        metadata: { error: true },
      });
      this.core.aiSessions.appendEvent(runId, session.id, {
        level: 'error',
        phase: 'failed',
        message,
      });
    }
  }
}
