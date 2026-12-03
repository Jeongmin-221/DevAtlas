import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_ORCHESTRATION_SETTINGS,
  parseWorkspaceOrder,
  SUPPORTED_ORCHESTRATION_MODELS,
  WORKSPACE_ORDER_PREFIX,
  type OrchestrationRoleId,
  type OrchestrationRun,
  type OrchestrationRunStatus,
  type OrchestrationSettings,
  type OrchestrationTaskRole,
  type OrchestrationTaskStatus,
  type OrchestrationTool,
  type WorkSession,
} from '@devatlas/shared';
import {
  BookOpen,
  Check,
  Copy,
  GitBranch,
  Layers,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Terminal,
} from 'lucide-react';
import { api, type WorkspaceRun } from '../../api/client';
import { useIsMobile } from '../../components/space/primitives';
import { useWorkspaceStore } from '../../stores/workspace';
import { useStationStore } from './station-store';

const ALL_ORCH_TOOLS: readonly OrchestrationTool[] = ['Codex', 'Claude Code', 'Antigravity'];
const field = 'w-full rounded-lg border border-[var(--bg-3)] bg-[var(--bg-1)] px-3 py-2 text-sm';
const panel = 'min-w-0 rounded-xl border border-[var(--bg-3)] p-3.5';

const statusLabels: Record<WorkspaceRun['status'], string> = {
  queued: '대기 중', running: '실행 중', completed: '완료', failed: '실패', interrupted: '중단됨',
};

const orchStatusLabels: Record<OrchestrationRunStatus, string> = {
  queued: '대기 중',
  planning: '계획 수립 중',
  awaiting_approval: '계획 승인 대기',
  running: '워커 실행 중',
  integrating: '브랜치 커밋 중',
  verifying: '테스트 검증 중',
  reviewing: '결과 검토 중',
  awaiting_final_approval: '최종 승인 대기',
  completed: '완료',
  failed: '실패',
  cancelled: '중단됨',
};

const orchStatusTone: Record<OrchestrationRunStatus, string> = {
  queued: 'bg-[var(--bg-2)] text-[var(--fg-2)]',
  planning: 'bg-sky-500/15 text-sky-400',
  awaiting_approval: 'bg-amber-500/15 text-amber-400',
  running: 'bg-indigo-500/15 text-indigo-400',
  integrating: 'bg-purple-500/15 text-purple-400',
  verifying: 'bg-cyan-500/15 text-cyan-400',
  reviewing: 'bg-violet-500/15 text-violet-400',
  awaiting_final_approval: 'bg-amber-500/20 text-amber-300',
  completed: 'bg-emerald-500/15 text-emerald-400',
  failed: 'bg-rose-500/15 text-rose-400',
  cancelled: 'bg-[var(--bg-2)] text-[var(--fg-2)]',
};

const ROLE_LABELS: Record<OrchestrationRoleId, string> = {
  supervisor: 'Supervisor',
  planner: 'Planner',
  reviewer: 'Reviewer',
  mainWorker: 'Main Worker',
  advancedWorker: 'Advanced Worker',
};

const TASK_TYPE_LABELS: Record<OrchestrationTaskRole, string> = {
  research: '조사·분석 (research)',
  implement: '코드 구현 (implement)',
  test: '테스트 작성 (test)',
  review: '검토 (review)',
};

const taskStatusLabels: Record<OrchestrationTaskStatus, string> = {
  queued: '대기',
  running: '실행 중',
  completed: '완료',
  failed: '실패',
  skipped: '건너뜀',
  cancelled: '중단',
};

const taskStatusTone: Record<OrchestrationTaskStatus, string> = {
  queued: 'bg-[var(--bg-2)] text-[var(--fg-2)]',
  running: 'bg-indigo-500/15 text-indigo-400',
  completed: 'bg-emerald-500/15 text-emerald-400',
  failed: 'bg-rose-500/15 text-rose-400',
  skipped: 'bg-amber-500/15 text-amber-400',
  cancelled: 'bg-[var(--bg-2)] text-[var(--fg-2)]',
};

const isOrchActive = (status?: OrchestrationRunStatus | null) =>
  status === 'queued' ||
  status === 'planning' ||
  status === 'awaiting_approval' ||
  status === 'running' ||
  status === 'integrating' ||
  status === 'verifying' ||
  status === 'reviewing' ||
  status === 'awaiting_final_approval';

const active = (run: WorkspaceRun | null) => run?.status === 'queued' || run?.status === 'running';

export function WorkspaceHome() {
  const previousProject = useWorkspaceStore((state) => state.selectedProjectSlug);
  const projectChoice = useStationStore((state) => state.pickedProjectId) ?? '';
  const pickedSession = useStationStore((state) => state.pickedSessionId);
  const pick = useStationStore((state) => state.pick);
  const mobile = useIsMobile();
  const [tab, setTab] = useState<'orchestration' | 'single'>(() =>
    pickedSession && !pickedSession.startsWith('orch:') ? 'single' : 'orchestration',
  );

  useEffect(() => {
    if (!pickedSession) return;
    setTab(pickedSession.startsWith('orch:') ? 'orchestration' : 'single');
  }, [pickedSession]);

  const projects = useQuery({ queryKey: ['workspace-projects'], queryFn: api.projects.list });
  const capabilities = useQuery({ queryKey: ['workspace-capabilities'], queryFn: api.workspace.capabilities });
  const choices = projects.data?.projects.filter((item) => item.config?.hideFromSolarSystem !== true) ?? [];
  const project =
    choices.find((p) => p.id === projectChoice) ??
    choices.find((p) => p.slug === previousProject) ??
    choices[0];

  return (
    <aside
      aria-label="작업공간"
      className="anim-sheet absolute z-30 overflow-y-auto border border-[var(--line)] bg-[var(--bg-1)]"
      style={
        mobile
          ? { left: 0, right: 0, bottom: 0, height: '62%', borderRadius: '16px 16px 0 0', paddingBottom: 'env(safe-area-inset-bottom)' }
          : { right: 16, top: 56, bottom: 16, width: 'min(540px, calc(100% - 32px))', borderRadius: 14, boxShadow: 'var(--shadow)' }
      }
    >
      <div className="grid gap-3.5 p-4">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-lg font-semibold">작업공간</h1>
            <div className="flex flex-wrap gap-1">
              <a className="btn ghost text-xs" href="/mobile/">모바일 대화</a>
              <a className="btn ghost text-xs" href="https://claude.ai/code" target="_blank" rel="noreferrer">Claude 열기</a>
            </div>
          </div>
          <p className="mt-0.5 text-[12.5px] text-[var(--fg-2)]">
            오케스트레이터가 작업을 분해하고 병렬 워커가 격리된 저장소에서 실행한 뒤 결과를 전용 Git 브랜치(<code className="text-[11.5px]">devatlas/orch-*</code>)로 커밋합니다.
          </p>
        </div>

        <label className="grid gap-1 text-sm">
          대상 프로젝트
          <select className={field} value={project?.id ?? ''} onChange={(event) => pick(event.target.value)}>
            {!project && <option value="">{projects.isLoading ? '불러오는 중…' : '프로젝트 없음'}</option>}
            {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--bg-3)] bg-[var(--bg-2)] p-1">
          <button
            type="button"
            className={`btn text-xs ${tab === 'orchestration' ? 'primary' : 'ghost'}`}
            onClick={() => setTab('orchestration')}
          >
            <Layers size={14} /> 멀티 에이전트 오케스트레이션
          </button>
          <button
            type="button"
            className={`btn text-xs ${tab === 'single' ? 'primary' : 'ghost'}`}
            onClick={() => setTab('single')}
          >
            <Terminal size={14} /> 단일 작업 지시
          </button>
        </div>

        {projects.error && <p role="alert" className="text-sm text-rose-400">{projects.error.message}</p>}
        {capabilities.error && <p role="alert" className="text-sm text-rose-400">{capabilities.error.message}</p>}

        {project && tab === 'orchestration' && (
          <OrchestrationConsole key={project.id} projectId={project.id} projectName={project.name} />
        )}
        {project && tab === 'single' && (
          <ProjectOrders
            key={project.id}
            projectId={project.id}
            enabled={capabilities.data?.tools.includes('Codex') ?? false}
          />
        )}
      </div>
    </aside>
  );
}

function OrchestrationConsole({ projectId, projectName }: { projectId: string; projectName: string }) {
  const queryClient = useQueryClient();
  const pickedSession = useStationStore((state) => state.pickedSessionId);
  const [goal, setGoal] = useState('');
  const [maxConcurrency, setMaxConcurrency] = useState(2);
  const [verifyCommand, setVerifyCommand] = useState('');
  const [selectedKnowledgeIds, setSelectedKnowledgeIds] = useState<string[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>(() => {
    if (pickedSession?.startsWith('orch:')) {
      return pickedSession.split(':')[1] ?? '';
    }
    return '';
  });

  useEffect(() => {
    if (pickedSession?.startsWith('orch:')) {
      const id = pickedSession.split(':')[1];
      if (id) setSelectedRunId(id);
    }
  }, [pickedSession]);

  const listQuery = useQuery({
    queryKey: ['orchestrations', projectId],
    queryFn: () => api.orchestration.list(projectId),
    refetchInterval: 5000,
  });

  const settingsQuery = useQuery({
    queryKey: ['orchestration-settings'],
    queryFn: () => api.orchestration.getSettings(),
  });

  const knowledgeQuery = useQuery({
    queryKey: ['orchestration-knowledge', projectId],
    queryFn: () => api.knowledge.list(projectId, { limit: 20 }),
  });

  const availableTools = listQuery.data?.tools ?? [];
  const canRun = listQuery.data?.canRun ?? false;
  const runs = listQuery.data?.runs ?? [];
  const currentSettings = settingsQuery.data?.settings ?? listQuery.data?.settings ?? DEFAULT_ORCHESTRATION_SETTINGS;

  // 선택된 run이 없으면 가장 최근 실행을 자동 표시
  useEffect(() => {
    const firstRun = runs[0];
    if (!selectedRunId && firstRun) {
      setSelectedRunId(firstRun.id);
    }
  }, [runs, selectedRunId]);

  const startMutation = useMutation({
    mutationFn: () =>
      api.orchestration.create(projectId, {
        goal: goal.trim(),
        orchestratorTool: currentSettings.roles.planner.tool,
        maxConcurrency,
        requirePlanApproval: true,
        maxReworks: currentSettings.maxReworks,
        verifyCommand: verifyCommand.trim() || undefined,
        knowledgeIds: selectedKnowledgeIds,
      }),
    onSuccess: ({ run }) => {
      setGoal('');
      setSelectedRunId(run.id);
      void queryClient.invalidateQueries({ queryKey: ['orchestrations', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['orchestrations-active'] });
    },
  });

  const toggleKnowledge = (id: string) => {
    setSelectedKnowledgeIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : prev.length < 6 ? [...prev, id] : prev,
    );
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!goal.trim() || !canRun) return;
    startMutation.mutate();
  };

  return (
    <div className="grid gap-3.5">
      {/* 실행 준비 상태 배지 */}
      <div className={`${panel} grid gap-2`}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[var(--fg)]">홈서버 에이전트 상태</span>
          <div className="flex flex-wrap gap-1">
            {availableTools.length > 0 ? (
              availableTools.map((t) => (
                <span key={t} className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                  {t} 연결됨
                </span>
              ))
            ) : (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-400">
                실행 환경 미설정
              </span>
            )}
          </div>
        </div>

        {!canRun && (
          <p className="text-xs leading-relaxed text-[var(--fg-2)]">
            {availableTools.length === 0
              ? '홈서버 서비스(devatlas.service)에 허용 프로젝트 경로와 공식 CLI 구독 인증 경로(Codex / Antigravity)를 연결하면 바로 실행할 수 있습니다.'
              : `${projectName} 프로젝트 경로가 DEVATLAS_WORKSPACE_PROJECTS 허용 목록에 포함되어 있지 않습니다.`}
          </p>
        )}

        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--fg-2)]">
          <strong className="text-emerald-400">기기 자동 인증 · 구독 보호 모드:</strong> 등록된 기기 세션으로 별도 키 없이 실행됩니다. 공식 CLI 바이너리만 직접 실행하며 프로바이더당 <strong className="text-[var(--fg-1)]">동시 1세션</strong>, <strong className="text-[var(--fg-1)]">계획 승인 + 최종 커밋 승인 필수</strong>, 원격 Push는 자동 실행하지 않습니다.
        </div>
      </div>

      {/* 역할 · 모델 배정 설정 */}
      <RoleModelSettingsPanel
        settings={currentSettings}
        availableTools={availableTools}
      />

      {/* 새 오케스트레이션 시작 폼 */}
      <form className={`${panel} grid gap-3`} onSubmit={onSubmit}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">새 오케스트레이션</h2>
          <span className="text-[11px] text-[var(--fg-2)]">
            Planner {currentSettings.roles.planner.model} · Worker {currentSettings.roles.mainWorker.model}
          </span>
        </div>

        <label className="grid gap-1 text-xs">
          목표 (무엇을 설계·구현·검증할지 자연어로 작성)
          <textarea
            className={field}
            rows={3}
            required
            placeholder="예: 로그인 에러 메시지를 한국어로 통일하고 관련 단위 테스트를 추가해줘"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-xs">
            최대 병렬 워커 수 (프로바이더당 1)
            <select
              className={field}
              value={maxConcurrency}
              onChange={(e) => setMaxConcurrency(Number(e.target.value))}
            >
              <option value={1}>1 (순차)</option>
              <option value={2}>2 (서로 다른 2개 구독 병렬)</option>
              <option value={3}>3 (서로 다른 3개 구독 병렬)</option>
            </select>
          </label>

          <label className="grid gap-1 text-xs">
            테스트 검증 명령어 (선택)
            <input
              className={field}
              placeholder="예: npm test"
              value={verifyCommand}
              onChange={(e) => setVerifyCommand(e.target.value)}
            />
          </label>
        </div>

        {(knowledgeQuery.data?.items?.length ?? 0) > 0 && (
          <details className="rounded-lg border border-[var(--bg-3)] bg-[var(--bg-2)]/50 px-2.5 py-1.5">
            <summary className="cursor-pointer text-xs text-[var(--fg-2)]">
              도서관 참고 문서 추가 선택 ({selectedKnowledgeIds.length}개 선택됨)
            </summary>
            <div className="mt-2 flex max-h-32 flex-wrap gap-1 overflow-y-auto">
              {knowledgeQuery.data?.items.map((doc) => {
                const picked = selectedKnowledgeIds.includes(doc.id);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => toggleKnowledge(doc.id)}
                    className={`rounded-md border px-2 py-0.5 text-[11px] ${
                      picked
                        ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                        : 'border-[var(--bg-3)] bg-[var(--bg-1)] text-[var(--fg-2)]'
                    }`}
                  >
                    {picked ? '✓ ' : ''}{doc.title.slice(0, 32)}
                  </button>
                );
              })}
            </div>
          </details>
        )}

        <p className="text-[11px] text-[var(--fg-2)]">
          실행 흐름: Planner 계획 → <strong>사용자 계획 승인</strong> → Worker 구현 → 테스트 → Reviewer 검토 → <strong>사용자 최종 커밋 승인</strong>
        </p>

        {startMutation.error && (
          <p role="alert" className="text-xs text-rose-400">{startMutation.error.message}</p>
        )}

        <button
          type="submit"
          className="btn primary justify-self-start text-sm"
          disabled={!canRun || !goal.trim() || startMutation.isPending}
        >
          <Play size={14} /> {startMutation.isPending ? '계획 요청 중…' : '계획 수립 시작'}
        </button>
      </form>

      {/* 최근 실행 기록 */}
      <section className={panel}>
        <h2 className="mb-2 text-sm font-semibold">최근 오케스트레이션 ({runs.length})</h2>
        {listQuery.error ? (
          <p role="alert" className="text-xs text-rose-400">{listQuery.error.message}</p>
        ) : runs.length === 0 ? (
          <p className="text-xs text-[var(--fg-2)]">
            {listQuery.isLoading ? '불러오는 중…' : '아직 실행한 오케스트레이션이 없습니다.'}
          </p>
        ) : (
          <ul className="grid max-h-40 gap-1 overflow-y-auto">
            {runs.map((run) => (
              <li key={run.id}>
                <button
                  type="button"
                  onClick={() => setSelectedRunId(run.id)}
                  className={`btn w-full justify-between text-left text-xs ${
                    selectedRunId === run.id ? 'primary' : 'ghost'
                  }`}
                >
                  <span className="truncate">{run.goal}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] ${orchStatusTone[run.status]}`}>
                    {orchStatusLabels[run.status]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 선택된 오케스트레이션 상세 */}
      {selectedRunId && (
        <OrchestrationRunDetailView
          key={selectedRunId}
          projectId={projectId}
          runId={selectedRunId}
        />
      )}
    </div>
  );
}

function RoleModelSettingsPanel({
  settings,
  availableTools,
}: {
  settings: OrchestrationSettings;
  availableTools: OrchestrationTool[];
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<OrchestrationSettings>(settings);
  const [savedMsg, setSavedMsg] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const saveMutation = useMutation({
    mutationFn: () => api.orchestration.updateSettings(draft),
    onSuccess: () => {
      setSavedMsg(true);
      setTimeout(() => setSavedMsg(false), 2000);
      void queryClient.invalidateQueries({ queryKey: ['orchestration-settings'] });
    },
  });

  const updateRole = (roleId: OrchestrationRoleId, patch: Partial<OrchestrationSettings['roles'][OrchestrationRoleId]>) => {
    setDraft((prev) => {
      const current = prev.roles[roleId];
      const nextTool = patch.tool ?? current.tool;
      const modelsForTool = SUPPORTED_ORCHESTRATION_MODELS[nextTool] ?? [];
      const nextModel =
        patch.model ??
        (modelsForTool.some((m) => m.id === current.model) ? current.model : modelsForTool[0]?.id ?? current.model);
      return {
        ...prev,
        roles: {
          ...prev.roles,
          [roleId]: {
            ...current,
            ...patch,
            tool: nextTool,
            model: nextModel,
          },
        },
      };
    });
  };

  const updateRouting = (taskType: OrchestrationTaskRole, roleId: OrchestrationRoleId) => {
    setDraft((prev) => ({
      ...prev,
      taskRouting: { ...prev.taskRouting, [taskType]: roleId },
    }));
  };

  const roleIds: OrchestrationRoleId[] = ['supervisor', 'planner', 'reviewer', 'mainWorker', 'advancedWorker'];
  const taskTypes: OrchestrationTaskRole[] = ['research', 'implement', 'test', 'review'];

  return (
    <details className={`${panel}`}>
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold">
        <span className="flex items-center gap-1.5">
          <SlidersHorizontal size={13} /> 역할 · 모델 배정 설정
        </span>
        <span className="font-normal text-[11px] text-[var(--fg-2)]">
          Orchestrator: DevAtlas 자체 엔진
        </span>
      </summary>

      <div className="mt-3 grid gap-3 text-xs">
        <div className="rounded-lg bg-[var(--bg-2)]/60 px-2.5 py-1.5 text-[11px] text-[var(--fg-2)]">
          지정한 모델이 CLI에서 지원되지 않거나 미연결 상태이면 임의 모델로 대체하지 않고 오류를 표시합니다.
        </div>

        <div className="grid gap-2">
          <div className="font-semibold text-[var(--fg-2)]">역할별 도구 · 모델</div>
          {roleIds.map((roleId) => {
            const role = draft.roles[roleId];
            const modelOptions = SUPPORTED_ORCHESTRATION_MODELS[role.tool] ?? [];
            const connected = availableTools.includes(role.tool);
            return (
              <div key={roleId} className="grid gap-1.5 rounded-lg border border-[var(--bg-3)] p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {ROLE_LABELS[roleId]}
                    {!connected && <span className="ml-1.5 font-normal text-[10.5px] text-amber-400">(미연결)</span>}
                  </span>
                  <label className="flex cursor-pointer items-center gap-1 text-[11px] text-[var(--fg-2)]">
                    <input
                      type="checkbox"
                      checked={role.enabled}
                      onChange={(e) => updateRole(roleId, { enabled: e.target.checked })}
                    />
                    활성화
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    className={field}
                    value={role.tool}
                    onChange={(e) => updateRole(roleId, { tool: e.target.value as OrchestrationTool })}
                  >
                    {ALL_ORCH_TOOLS.map((tool) => (
                      <option key={tool} value={tool}>{tool}</option>
                    ))}
                  </select>
                  <select
                    className={field}
                    value={role.model}
                    onChange={(e) => updateRole(roleId, { model: e.target.value })}
                  >
                    {modelOptions.map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid gap-1.5">
          <div className="font-semibold text-[var(--fg-2)]">작업 유형별 역할 배정</div>
          <div className="grid grid-cols-2 gap-1.5">
            {taskTypes.map((taskType) => (
              <label key={taskType} className="grid gap-1 text-[11px]">
                {TASK_TYPE_LABELS[taskType]}
                <select
                  className={field}
                  value={draft.taskRouting[taskType]}
                  onChange={(e) => updateRouting(taskType, e.target.value as OrchestrationRoleId)}
                >
                  {roleIds.map((roleId) => (
                    <option key={roleId} value={roleId}>{ROLE_LABELS[roleId]}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>

        <label className="grid gap-1 text-[11px]">
          최대 재작업 횟수 제한 (무한 반복 방지)
          <select
            className={field}
            value={draft.maxReworks}
            onChange={(e) => setDraft((prev) => ({ ...prev, maxReworks: Number(e.target.value) }))}
          >
            <option value={0}>0회 (재작업 금지)</option>
            <option value={1}>1회 (권장)</option>
            <option value={2}>2회 (최대)</option>
          </select>
        </label>

        {saveMutation.error && (
          <p role="alert" className="text-xs text-rose-400">{saveMutation.error.message}</p>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn primary text-xs"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? '저장 중…' : '역할 · 모델 설정 저장'}
          </button>
          {savedMsg && <span className="text-xs text-emerald-400">✓ 저장됨</span>}
        </div>
      </div>
    </details>
  );
}

function OrchestrationRunDetailView({
  projectId,
  runId,
}: {
  projectId: string;
  runId: string;
}) {
  const queryClient = useQueryClient();
  const [showPatch, setShowPatch] = useState(false);
  const [copiedBranch, setCopiedBranch] = useState(false);
  const [savedReportTitle, setSavedReportTitle] = useState<string | null>(null);
  const [reworkNote, setReworkNote] = useState('');

  const detailQuery = useQuery({
    queryKey: ['orchestration-detail', projectId, runId],
    queryFn: () => api.orchestration.get(projectId, runId),
    refetchInterval: (query) => {
      const st = query.state.data?.run.status;
      return isOrchActive(st) ? 2500 : false;
    },
  });

  const run: OrchestrationRun | undefined = detailQuery.data?.run;
  const tasks = detailQuery.data?.tasks ?? [];
  const events = detailQuery.data?.events ?? [];

  const patchQuery = useQuery({
    queryKey: ['orchestration-patch', projectId, runId],
    queryFn: () => api.orchestration.getPatch(projectId, runId),
    enabled: showPatch && Boolean(run?.hasPatch),
  });

  const refreshRun = () => {
    void queryClient.invalidateQueries({ queryKey: ['orchestration-detail', projectId, runId] });
    void queryClient.invalidateQueries({ queryKey: ['orchestrations', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['orchestrations-active'] });
  };

  const approveMutation = useMutation({
    mutationFn: () => api.orchestration.approve(projectId, runId),
    onSuccess: refreshRun,
  });

  const commitMutation = useMutation({
    mutationFn: () => api.orchestration.commit(projectId, runId),
    onSuccess: refreshRun,
  });

  const reworkMutation = useMutation({
    mutationFn: () => api.orchestration.rework(projectId, runId, reworkNote.trim() || undefined),
    onSuccess: () => {
      setReworkNote('');
      refreshRun();
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.orchestration.cancel(projectId, runId),
    onSuccess: refreshRun,
  });

  const saveReportMutation = useMutation({
    mutationFn: () => api.orchestration.saveReport(projectId, runId),
    onSuccess: ({ item }) => {
      setSavedReportTitle(item.title);
    },
  });

  if (detailQuery.isLoading) {
    return <div className={`${panel} text-xs text-[var(--fg-2)]`}>상세 정보를 불러오는 중…</div>;
  }
  if (detailQuery.error || !run) {
    return (
      <div className={`${panel} text-xs text-rose-400`}>
        {detailQuery.error?.message ?? '실행 정보를 찾을 수 없습니다.'}
      </div>
    );
  }

  const copyCheckoutCmd = () => {
    if (!run.branchName) return;
    void navigator.clipboard?.writeText(`git checkout ${run.branchName}`);
    setCopiedBranch(true);
    setTimeout(() => setCopiedBranch(false), 1800);
  };

  const remainingReworks = Math.max(0, run.maxReworks - run.reworkCount);

  return (
    <section className={`${panel} grid gap-3`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words text-sm font-semibold">{run.goal}</h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-2)]">
            <span>Planner: {run.roleConfig?.roles.planner.model ?? run.orchestratorTool}</span>
            {run.contextSummary && <span>· {run.contextSummary}</span>}
            {run.maxReworks > 0 && <span>· 재작업 {run.reworkCount}/{run.maxReworks}</span>}
          </div>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${orchStatusTone[run.status]}`}>
          {orchStatusLabels[run.status]}
        </span>
      </div>

      {/* 결과 Git 브랜치 배지 (커밋 승인 후 commitSha 생성) */}
      {run.branchName && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-1.5">
            <GitBranch size={14} className="shrink-0 text-emerald-400" />
            <code className="truncate font-semibold text-emerald-300">{run.branchName}</code>
            {run.commitSha ? (
              <span className="rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10.5px] text-emerald-200">
                {run.commitSha.slice(0, 8)}
              </span>
            ) : (
              <span className="text-[10.5px] text-amber-300">(미커밋 · 승인 대기)</span>
            )}
          </div>
          {run.commitSha && (
            <button type="button" className="btn ghost px-2 py-1 text-[11px]" onClick={copyCheckoutCmd}>
              {copiedBranch ? <><Check size={12} /> 복사됨</> : <><Copy size={12} /> checkout 복사</>}
            </button>
          )}
        </div>
      )}

      {/* Reviewer 검토 결과 카드 */}
      {run.reviewSummary && (
        <div
          className={`rounded-lg border p-2.5 text-xs ${
            run.reviewVerdict === 'approved'
              ? 'border-emerald-500/30 bg-emerald-500/10'
              : 'border-amber-500/30 bg-amber-500/10'
          }`}
        >
          <div className="mb-1 flex items-center justify-between gap-2 font-semibold">
            <span>Reviewer ({run.roleConfig?.roles.reviewer.model ?? 'Reviewer'}) 검토 결과</span>
            <span className={run.reviewVerdict === 'approved' ? 'text-emerald-300' : 'text-amber-300'}>
              {run.reviewVerdict === 'approved' ? '승인 권고' : '수정 권고'}
            </span>
          </div>
          <p className="whitespace-pre-wrap break-words text-[var(--fg-1)]">{run.reviewSummary}</p>
        </div>
      )}

      {/* 액션 버튼 */}
      <div className="grid gap-2">
        <div className="flex flex-wrap gap-1.5">
          {run.status === 'awaiting_approval' && (
            <button
              type="button"
              className="btn primary text-xs"
              disabled={approveMutation.isPending}
              onClick={() => approveMutation.mutate()}
            >
              <Play size={13} /> 계획 승인 및 워커 실행
            </button>
          )}
          {run.status === 'awaiting_final_approval' && (
            <button
              type="button"
              className="btn primary text-xs"
              disabled={commitMutation.isPending}
              onClick={() => commitMutation.mutate()}
            >
              <GitBranch size={13} /> {commitMutation.isPending ? '커밋 중…' : '로컬 브랜치에 커밋 승인'}
            </button>
          )}
          {isOrchActive(run.status) && (
            <button
              type="button"
              className="btn ghost text-xs text-rose-400"
              disabled={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate()}
            >
              <Square size={13} /> 실행 중단
            </button>
          )}
          {!isOrchActive(run.status) && (
            <button
              type="button"
              className="btn ghost text-xs"
              disabled={saveReportMutation.isPending}
              onClick={() => saveReportMutation.mutate()}
            >
              <BookOpen size={13} /> {saveReportMutation.isPending ? '저장 중…' : '3F 도서관에 보고서 저장'}
            </button>
          )}
        </div>

        {run.status === 'awaiting_final_approval' && (
          <div className="grid gap-1.5 rounded-lg border border-[var(--bg-3)] bg-[var(--bg-2)]/50 p-2 text-[11px] text-[var(--fg-2)]">
            <span>커밋 승인 시 대상 프로젝트의 작업 트리는 건드리지 않고 새 로컬 브랜치에만 커밋합니다. 원격 Push는 자동 실행되지 않습니다.</span>
            {remainingReworks > 0 && (
              <div className="flex gap-1.5">
                <input
                  className={field}
                  placeholder="재작업 요청 피드백 (선택)"
                  value={reworkNote}
                  onChange={(e) => setReworkNote(e.target.value)}
                />
                <button
                  type="button"
                  className="btn ghost shrink-0 text-xs"
                  disabled={reworkMutation.isPending}
                  onClick={() => reworkMutation.mutate()}
                >
                  <RotateCcw size={12} /> 재작업 ({remainingReworks}회 남음)
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {(approveMutation.error || commitMutation.error || reworkMutation.error || cancelMutation.error || saveReportMutation.error) && (
        <p role="alert" className="text-xs text-rose-400">
          {(approveMutation.error || commitMutation.error || reworkMutation.error || cancelMutation.error || saveReportMutation.error)?.message}
        </p>
      )}
      {savedReportTitle && (
        <p className="text-xs text-emerald-400">✓ 도서관에 보고서가 저장되었습니다: {savedReportTitle}</p>
      )}

      {run.errorMessage && (
        <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
          {run.errorMessage}
        </div>
      )}

      {run.plan?.summary && (
        <div className="rounded-lg bg-[var(--bg-2)] p-2.5 text-xs text-[var(--fg-1)]">
          <div className="mb-1 text-[11px] font-semibold text-[var(--fg-2)]">실행 전략</div>
          {run.plan.summary}
        </div>
      )}

      {/* 워커 카드 */}
      {tasks.length > 0 && (
        <div className="grid gap-2">
          <div className="text-xs font-semibold text-[var(--fg-2)]">워커 작업 ({tasks.length})</div>
          {tasks.map((task) => (
            <div key={task.id} className="grid gap-1.5 rounded-lg border border-[var(--bg-3)] bg-[var(--bg-2)]/60 p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="font-semibold">
                  <span className="mr-1 font-mono text-[11px] text-[var(--fg-2)]">[{task.taskKey}]</span>
                  {task.title}
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[10.5px] ${taskStatusTone[task.status]}`}>
                  {taskStatusLabels[task.status]}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] text-[var(--fg-2)]">
                <span>{task.tool}{task.model ? ` (${task.model})` : ''}</span>
                <span>· {task.role}</span>
                {task.dependsOn.length > 0 && <span>· 선행: {task.dependsOn.join(', ')}</span>}
              </div>
              {task.ownedPaths.length > 0 && (
                <div className="text-[11px] text-[var(--fg-2)]">
                  소유 경로: <code className="text-[10.5px]">{task.ownedPaths.join(', ')}</code>
                </div>
              )}
              {task.changedFiles.length > 0 && (
                <div className="text-[11px] text-emerald-400">
                  변경 파일 ({task.changedFiles.length}): {task.changedFiles.join(', ')}
                </div>
              )}
              {task.summary && (
                <p className="whitespace-pre-wrap break-words text-[11.5px] text-[var(--fg-1)]">
                  {task.summary.slice(0, 500)}
                </p>
              )}
              {task.errorMessage && (
                <p className="text-[11.5px] text-rose-400">{task.errorMessage}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 통합 요약 */}
      {run.summary && (
        <div className="rounded-lg border border-[var(--bg-3)] p-2.5 text-xs">
          <div className="mb-1 font-semibold text-[var(--fg-2)]">종합 요약</div>
          <p className="whitespace-pre-wrap break-words">{run.summary}</p>
        </div>
      )}

      {/* 검증 출력 */}
      {run.verifyOutput && (
        <details className="rounded-lg border border-[var(--bg-3)] p-2.5 text-xs">
          <summary className="cursor-pointer font-semibold">검증 로그 ({run.verifyCommand})</summary>
          <pre className="mt-2 max-h-56 overflow-auto rounded bg-[var(--bg-2)] p-2 text-[11px]">{run.verifyOutput}</pre>
        </details>
      )}

      {/* 통합 Diff 보기 */}
      {run.hasPatch && (
        <div className="grid gap-1.5">
          <button
            type="button"
            className="btn ghost justify-self-start text-xs"
            onClick={() => setShowPatch((prev) => !prev)}
          >
            {showPatch ? '통합 Diff 접기' : '통합 변경 내용(Diff) 보기'}
          </button>
          {showPatch && (
            <pre className="max-h-72 overflow-auto rounded-lg border border-[var(--bg-3)] bg-[var(--bg-2)] p-2.5 text-[11px]">
              {patchQuery.isLoading ? 'Diff 불러오는 중…' : patchQuery.data?.patch || '(변경 없음)'}
            </pre>
          )}
        </div>
      )}

      {/* 타임라인 */}
      {events.length > 0 && (
        <details className="rounded-lg border border-[var(--bg-3)] p-2.5 text-xs" open={isOrchActive(run.status)}>
          <summary className="cursor-pointer font-semibold">실행 타임라인 ({events.length})</summary>
          <ul className="mt-2 grid max-h-48 gap-1 overflow-y-auto text-[11px]">
            {events.map((evt) => (
              <li key={evt.id} className="flex gap-2">
                <span className="shrink-0 font-mono text-[var(--fg-2)]">
                  {evt.createdAt.slice(11, 19)}
                </span>
                <span
                  className={
                    evt.level === 'error'
                      ? 'text-rose-400'
                      : evt.level === 'warn'
                        ? 'text-amber-400'
                        : 'text-[var(--fg-1)]'
                  }
                >
                  {evt.message}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function ProjectOrders({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const pickedSession = useStationStore((state) => state.pickedSessionId);
  const [selected, setSelected] = useState(pickedSession && !pickedSession.startsWith('orch:') ? pickedSession : '');
  useEffect(() => {
    if (pickedSession && !pickedSession.startsWith('orch:')) setSelected(pickedSession);
  }, [pickedSession]);
  const queryClient = useQueryClient();
  const queryKey = ['work-sessions', projectId];
  const sessions = useQuery({ queryKey, queryFn: () => api.sessions.list(projectId) });
  const orders = (sessions.data?.sessions ?? []).filter((session) => parseWorkspaceOrder(session.description));
  const session = orders.find((item) => item.id === selected);
  const prefix = `${WORKSPACE_ORDER_PREFIX}Codex\n\n`;
  const save = useMutation({
    mutationFn: () => api.sessions.create(projectId, { name: name.trim(), description: prefix + instructions.trim() }),
    onSuccess: ({ session: created }) => {
      setName('');
      setInstructions('');
      setSelected(created.id);
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim() && instructions.trim()) save.mutate();
  }

  return (
    <div className="grid items-start gap-4">
      <div className="grid gap-4">
        <form className={`${panel} grid gap-3`} onSubmit={submit}>
          <h2 className="font-semibold">새 작업 지시</h2>
          <label className="grid gap-1 text-sm">제목
            <input className={field} required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">실행 도구
            <select className={field} defaultValue="Codex"><option>Codex</option></select>
          </label>
          <label className="grid gap-1 text-sm">작업할 내용
            <textarea className={field} rows={5} required maxLength={5000 - prefix.length} value={instructions} onChange={(event) => setInstructions(event.target.value)} />
          </label>
          {save.error && <div role="alert" className="text-sm">{save.error.message}</div>}
          <button className="btn primary justify-self-start" type="submit" disabled={save.isPending || !name.trim() || !instructions.trim()}>지시 저장</button>
        </form>
        <section className={panel}>
          <h2 className="mb-2 font-semibold">저장된 작업 지시</h2>
          {sessions.error ? <p role="alert">{sessions.error.message}</p>
            : !orders.length && <p className="text-sm text-[var(--fg-2)]">{sessions.isLoading ? '불러오는 중…' : '저장된 작업 지시가 없습니다.'}</p>}
          <ul className="grid gap-1">
            {orders.map((order) => (
              <li key={order.id}>
                <button type="button" className={`btn w-full justify-start text-left ${selected === order.id ? 'primary' : 'ghost'}`}
                  aria-pressed={selected === order.id} onClick={() => setSelected(order.id)}>
                  <span className="truncate">{order.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {session && <OrderDetail key={session.id} projectId={projectId} session={session} enabled={enabled} />}
    </div>
  );
}

function OrderDetail({ projectId, session, enabled }: { projectId: string; session: WorkSession; enabled: boolean }) {
  const order = parseWorkspaceOrder(session.description);
  const [watch, setWatch] = useState(false);
  const [run, setRun] = useState<WorkspaceRun | null>(null);
  const [runError, setRunError] = useState('');
  const start = useMutation({
    mutationFn: () => api.workspace.run(projectId, session.id, session.revision),
    onSuccess: ({ run: started }) => {
      setRun(started);
      setRunError('');
      setWatch(true);
    },
  });
  const polling = active(run);
  const upsertRun = useStationStore((state) => state.upsertRun);

  useEffect(() => {
    if (!run || !order) return;
    upsertRun({ sessionId: session.id, projectId, title: session.name, tool: order.tool, status: run.status });
  }, [run, order?.tool, session.id, session.name, projectId, upsertRun]);

  useEffect(() => {
    if (!watch) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      try {
        const response = await api.workspace.get(projectId, session.id, abort.signal);
        if (abort.signal.aborted) return;
        setRun(response.run);
        setRunError('');
        if (active(response.run)) timer = setTimeout(() => void read(), 2000);
      } catch (error) {
        if (abort.signal.aborted) return;
        setRunError(error instanceof Error ? error.message : '실행 결과를 불러오지 못했습니다.');
        setWatch(false);
      }
    }
    void read();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [watch, projectId, session.id]);

  if (!order) return null;
  const executable = enabled && order.tool === 'Codex';
  return (
    <section className={`${panel} grid gap-4`}>
      <div>
        <h2 className="break-words text-lg font-semibold">{session.name}</h2>
        <div className="text-sm text-[var(--fg-2)]">{order.tool} · {session.status === 'closed' ? '종료된 세션' : '열린 세션'}</div>
      </div>
      <p className="whitespace-pre-wrap break-words text-sm">{order.prompt}</p>
      {executable ? (
        <div className="grid gap-2">
          <p className="text-sm text-[var(--fg-2)]">등록된 기기 세션으로 실행합니다. 프로젝트의 커밋된 코드를 복사해 작업하며 결과에서 변경 내용을 확인할 수 있습니다.</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn primary" type="button" disabled={!order.prompt || session.status !== 'active' || start.isPending || polling}
              onClick={() => start.mutate()}>홈서버에서 실행</button>
            <button className="btn ghost" type="button" disabled={start.isPending || polling}
              onClick={() => setWatch(true)}>최근 실행 확인</button>
          </div>
        </div>
      ) : <p className="text-sm text-[var(--fg-2)]">{order.tool === 'Codex' ? '홈서버에서 Codex 실행이 활성화되면 여기서 실행할 수 있습니다.' : '이 도구의 홈서버 실행은 지원하지 않습니다.'}</p>}
      {(start.error || runError) && <p role="alert" className="text-sm">{start.error?.message || runError}</p>}
      {run && (
        <div className="grid gap-2 border-t border-[var(--bg-3)] pt-3">
          <h3 className="font-semibold" aria-live="polite">실행 {statusLabels[run.status]}</h3>
          {run.error && <p className="text-sm" role="alert">{run.error}</p>}
          {run.result && (
            <>
              <p className="whitespace-pre-wrap break-words text-sm">{run.result.summary}</p>
              <p className="break-all text-xs text-[var(--fg-2)]">기준 커밋 {run.result.baseCommit}</p>
              {run.result.patchTruncated && <p className="text-sm">변경량 또는 Git 오류로 패치를 표시할 수 없습니다.</p>}
              {run.result.patch && <details><summary className="cursor-pointer text-sm">변경 내용</summary>
                <pre className="mt-2 max-h-96 overflow-auto rounded-lg bg-[var(--bg-1)] p-3 text-xs">{run.result.patch}</pre>
              </details>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
