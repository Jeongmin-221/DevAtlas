import React, { useEffect, useRef, useState } from 'react';
import type {
  OrchestrationEvent,
  OrchestrationRun,
  OrchestrationTask,
  OrchestrationTaskStatus,
  WorkspaceChat,
  WorkspaceChatTurn,
} from '@devatlas/shared';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  History,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
} from 'lucide-react';
import { api, type AiSessionDetailResponse, type WorkspaceProjectSummary } from '../../api/client';
import { ActivityDisclosure, DiffViewer } from './ActivityDisclosure';
import { AiSessionThread } from './AiSessionThread';
import { isOrchestrationExecuting } from './workspace-session-model';

interface ConversationThreadProps {
  projects: WorkspaceProjectSummary[];
  selectedProject: WorkspaceProjectSummary | null;
  onSelectProject: (projectId: string) => void;
  activeKind: 'new' | 'session' | 'orchestration' | 'chat';
  sessionDetail: AiSessionDetailResponse | null;
  sessionLoading: boolean;
  orchDetail: {
    run: OrchestrationRun;
    tasks: OrchestrationTask[];
    events: OrchestrationEvent[];
  } | null;
  orchLoading: boolean;
  chatDetail: {
    chat: WorkspaceChat;
    turns: WorkspaceChatTurn[];
  } | null;
  chatLoading: boolean;
  actionBusy: string | null;
  actionError: string | null;
  reportSavedTitle: string | null;
  onPickStarter: (prompt: string) => void;
  onResolveApproval: (approvalId: string, decision: 'approve' | 'reject', note?: string) => Promise<void>;
  onRequestCommit: () => Promise<void>;
  onApprovePlan: (run: OrchestrationRun) => Promise<void>;
  onCommitRun: (run: OrchestrationRun) => Promise<void>;
  onReworkRun: (run: OrchestrationRun, feedback?: string) => Promise<void>;
  onCancelRun: (run: OrchestrationRun) => Promise<void>;
  onSaveReport: (run: OrchestrationRun) => Promise<void>;
}

const STARTERS = [
  '현재 프로젝트의 핵심 구조와 최근 변경점을 요약해 줘',
  '테스트 실패 원인을 분석하고 최소한의 수정 계획을 세워 줘',
  '중복 코드나 에러 처리 누락 구간을 찾아 개선안을 제안해 줘',
];

function taskStatusLabel(status: OrchestrationTaskStatus): string {
  switch (status) {
    case 'queued':
      return '대기';
    case 'running':
      return '실행 중';
    case 'completed':
      return '완료';
    case 'failed':
      return '실패';
    case 'skipped':
      return '건너뜀';
    case 'cancelled':
      return '중단됨';
  }
}

function taskStatusDot(status: OrchestrationTaskStatus): string {
  switch (status) {
    case 'running':
      return 'bg-[var(--info)] ws-dot-pulse';
    case 'completed':
      return 'bg-[var(--ok)]';
    case 'failed':
      return 'bg-[var(--err)]';
    case 'skipped':
      return 'bg-[var(--warn)]';
    default:
      return 'bg-[var(--fg-3)]';
  }
}

const LazyOrchestrationDiff: React.FC<{
  projectId: string;
  runId: string;
  truncated?: boolean;
  title?: string;
}> = ({ projectId, runId, truncated, title = '통합 변경 Diff 보기' }) => {
  const [loaded, setLoaded] = useState<{ patch: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const handleToggle = async (open: boolean) => {
    if (!open || loaded || loading) return;
    setLoading(true);
    try {
      const res = await api.orchestration.getPatch(projectId, runId);
      setLoaded({ patch: res.patch });
    } catch {
      setLoaded({ patch: '' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <ActivityDisclosure
      icon={<FileCode2 size={13} />}
      title={title}
      onToggleOpen={(open) => void handleToggle(open)}
    >
      <DiffViewer patch={loaded?.patch ?? ''} truncated={truncated} loading={loading} />
    </ActivityDisclosure>
  );
};

const LazyTaskDiff: React.FC<{
  projectId: string;
  runId: string;
  task: OrchestrationTask;
}> = ({ projectId, runId, task }) => {
  const [loaded, setLoaded] = useState<{ patch: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const handleToggle = async (open: boolean) => {
    if (!open || loaded || loading) return;
    setLoading(true);
    try {
      const res = await api.orchestration.getTaskPatch(projectId, runId, task.id);
      setLoaded({ patch: res.patch });
    } catch {
      setLoaded({ patch: '' });
    } finally {
      setLoading(false);
    }
  };

  const countText = task.changedFiles.length ? `파일 ${task.changedFiles.length}개 변경` : '변경 패치 보기';

  return (
    <ActivityDisclosure
      icon={<FileCode2 size={13} />}
      title={countText}
      meta={task.changedFiles.slice(0, 2).join(', ') + (task.changedFiles.length > 2 ? '…' : '')}
      onToggleOpen={(open) => void handleToggle(open)}
    >
      {task.changedFiles.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {task.changedFiles.map((file) => (
            <span
              key={file}
              className="rounded bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--fg-2)]"
            >
              {file}
            </span>
          ))}
        </div>
      ) : null}
      <DiffViewer patch={loaded?.patch ?? ''} loading={loading} />
    </ActivityDisclosure>
  );
};

const LazyChatTurnDiff: React.FC<{
  projectId: string;
  chatId: string;
  turn: WorkspaceChatTurn;
}> = ({ projectId, chatId, turn }) => {
  const [loaded, setLoaded] = useState<{ patch: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const handleToggle = async (open: boolean) => {
    if (!open || loaded || loading) return;
    setLoading(true);
    try {
      const res = await api.workspaceChats.getTurnPatch(projectId, chatId, turn.id);
      setLoaded({ patch: res.patch });
    } catch {
      setLoaded({ patch: '' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <ActivityDisclosure
      icon={<FileCode2 size={13} />}
      title="변경 패치 보기"
      onToggleOpen={(open) => void handleToggle(open)}
    >
      <DiffViewer patch={loaded?.patch ?? ''} truncated={turn.patchTruncated} loading={loading} />
    </ActivityDisclosure>
  );
};

export const ConversationThread: React.FC<ConversationThreadProps> = ({
  projects,
  selectedProject,
  onSelectProject,
  activeKind,
  sessionDetail,
  sessionLoading,
  orchDetail,
  orchLoading,
  chatDetail,
  chatLoading,
  actionBusy,
  actionError,
  reportSavedTitle,
  onPickStarter,
  onResolveApproval,
  onRequestCommit,
  onApprovePlan,
  onCommitRun,
  onReworkRun,
  onCancelRun,
  onSaveReport,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [reworkOpen, setReworkOpen] = useState(false);
  const [reworkFeedback, setReworkFeedback] = useState('');

  const scrollKey =
    activeKind === 'session'
      ? `${sessionDetail?.session.id}:${sessionDetail?.messages.length}:${sessionDetail?.messages[sessionDetail.messages.length - 1]?.content.length ?? 0}:${sessionDetail?.approvals.length}`
      : activeKind === 'orchestration'
        ? `${orchDetail?.run.id}:${orchDetail?.run.status}:${orchDetail?.tasks.length}:${orchDetail?.events.length}`
        : activeKind === 'chat'
          ? `${chatDetail?.chat.id}:${chatDetail?.turns.length}:${chatDetail?.turns[chatDetail.turns.length - 1]?.answer?.length ?? 0}`
          : 'new';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [scrollKey]);

  useEffect(() => {
    setReworkOpen(false);
    setReworkFeedback('');
  }, [orchDetail?.run.id, orchDetail?.run.status]);

  // 1. 새 작업 빈 화면
  if (activeKind === 'new') {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
        <div className="mx-auto flex min-h-full max-w-[760px] flex-col items-center justify-center py-12">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--bg-2)] text-[var(--accent)]">
            <Sparkles size={19} />
          </div>
          <h2 className="m-0 text-center text-[22px] font-semibold tracking-[-0.02em] text-[var(--fg)]">
            무엇을 만들어 볼까요?
          </h2>

          {/* 프로젝트 선택 칩 */}
          <div className="mt-4 flex items-center gap-2 text-[12.5px] text-[var(--fg-3)]">
            <span>대상 프로젝트</span>
            <select
              aria-label="대상 프로젝트 선택"
              value={selectedProject?.id ?? ''}
              onChange={(e) => onSelectProject(e.target.value)}
              className="h-8 rounded-lg border border-[var(--line-2)] bg-[var(--bg-1)] px-2.5 text-[12.5px] font-medium text-[var(--fg)] focus:border-[var(--accent)] focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.canRun ? '' : ' (실행 비허용)'}
                </option>
              ))}
            </select>
          </div>

          {selectedProject && !selectedProject.canRun ? (
            <div className="mt-3 rounded-lg bg-[var(--warn-bg)] px-3 py-1.5 text-[12px] text-[var(--warn)]">
              이 프로젝트는 홈서버 실행 허용 경로(DEVATLAS_WORKSPACE_PROJECTS)에 등록되지 않았습니다.
            </div>
          ) : null}

          <div className="mt-8 grid w-full max-w-[600px] gap-2">
            {STARTERS.map((text) => (
              <button
                key={text}
                type="button"
                onClick={() => onPickStarter(text)}
                className="cursor-pointer rounded-xl border border-[var(--line)] bg-transparent px-4 py-2.5 text-left text-[13px] text-[var(--fg-2)] transition-colors hover:border-[var(--line-2)] hover:bg-[var(--bg-1)] hover:text-[var(--fg)]"
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // 1.5 통합 대화 세션 (Session / Message / Run / Task / Approval)
  if (activeKind === 'session') {
    if (sessionLoading && !sessionDetail) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center text-[13px] text-[var(--fg-3)]">
          <Loader2 size={16} className="mr-2 animate-spin" /> 대화 세션을 불러오는 중…
        </div>
      );
    }
    if (!sessionDetail) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center text-[13px] text-[var(--fg-3)]">
          대화 세션을 찾을 수 없습니다.
        </div>
      );
    }
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
        <AiSessionThread
          detail={sessionDetail}
          actionBusy={actionBusy}
          actionError={actionError}
          onResolveApproval={onResolveApproval}
          onRequestCommit={onRequestCommit}
        />
        <div ref={bottomRef} className="h-4" />
      </div>
    );
  }

  // 2. 단일 AI 대화 스레드 (Antigravity / Codex · 레거시 호환)
  if (activeKind === 'chat') {
    if (chatLoading && !chatDetail) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center text-[13px] text-[var(--fg-3)]">
          <Loader2 size={16} className="mr-2 animate-spin" /> 대화를 불러오는 중…
        </div>
      );
    }
    if (!chatDetail) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center text-[13px] text-[var(--fg-3)]">
          선택한 대화를 찾을 수 없습니다.
        </div>
      );
    }

    const { chat, turns } = chatDetail;
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
        <div className="mx-auto max-w-[760px] space-y-7 py-7">
          {/* 세션 이어하기 방식 안내 (사실 그대로 표시) */}
          <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--fg-3)]">
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-2)] px-2.5 py-0.5 text-[var(--fg-2)]">
              {chat.resumeMode === 'cli_native'
                ? '공식 agy CLI 세션 재개 (--resume)'
                : '대화 기록 + 직전 Git 패치 이어받기'}
            </span>
            {chat.cliSessionId ? (
              <span className="font-mono text-[11px] text-[var(--fg-3)]">
                session:{chat.cliSessionId.slice(0, 8)}
              </span>
            ) : null}
          </div>

          {turns.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[var(--fg-3)]">
              아래 입력창에서 첫 메시지를 보내 {chat.tool} 세션을 시작하세요.
            </div>
          ) : (
            turns.map((turn) => {
              const running = turn.status === 'queued' || turn.status === 'running';
              return (
                <div key={turn.id} className="space-y-4">
                  {/* 사용자 메시지 */}
                  <div className="flex justify-end">
                    <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-[var(--ws-user-bubble)] px-4 py-2.5 text-[14px] leading-[1.6] text-[var(--fg)]">
                      {turn.message}
                    </div>
                  </div>

                  {/* AI 응답 */}
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="font-semibold text-[var(--fg)]">{chat.tool}</span>
                      {turn.model || chat.model ? (
                        <span className="font-mono text-[11px] text-[var(--fg-3)]">
                          {turn.model || chat.model}
                        </span>
                      ) : null}
                      {running ? (
                        <span className="inline-flex items-center gap-1 text-[var(--info)]">
                          <Loader2 size={12} className="animate-spin" />
                          {turn.status === 'queued' ? '대기 중…' : '작업 중…'}
                        </span>
                      ) : null}
                    </div>

                    {turn.answer ? (
                      <div className="whitespace-pre-wrap text-[14px] leading-[1.68] text-[var(--fg)]">
                        {turn.answer}
                      </div>
                    ) : running ? (
                      <div className="text-[13px] text-[var(--fg-3)]">응답을 기다리고 있습니다…</div>
                    ) : null}

                    {turn.error ? (
                      <div className="flex items-start gap-2 rounded-xl bg-[var(--err-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--err)]">
                        <AlertCircle size={15} className="mt-0.5 shrink-0" />
                        <span className="whitespace-pre-wrap">{turn.error}</span>
                      </div>
                    ) : null}

                    {turn.hasPatch ? (
                      <LazyChatTurnDiff projectId={chat.projectId} chatId={chat.id} turn={turn} />
                    ) : null}
                  </div>
                </div>
              );
            })
          )}

          {actionError ? (
            <div className="rounded-xl bg-[var(--err-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--err)]">
              {actionError}
            </div>
          ) : null}
          <div ref={bottomRef} />
        </div>
      </div>
    );
  }

  // 3. 멀티 에이전트 오케스트레이션 스레드
  if (orchLoading && !orchDetail) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-[13px] text-[var(--fg-3)]">
        <Loader2 size={16} className="mr-2 animate-spin" /> 작업 기록을 불러오는 중…
      </div>
    );
  }
  if (!orchDetail) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-[13px] text-[var(--fg-3)]">
        선택한 작업 세션을 찾을 수 없습니다.
      </div>
    );
  }

  const { run, tasks, events } = orchDetail;
  const plannerCfg = run.roleConfig?.roles.planner;
  const reviewerCfg = run.roleConfig?.roles.reviewer;
  const executing = isOrchestrationExecuting(run.status);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 sm:px-6">
      <div className="mx-auto max-w-[760px] space-y-7 py-7">
        {/* 사용자 목표 프롬프트 */}
        <div className="flex justify-end">
          <div className="max-w-[88%] space-y-2 rounded-2xl bg-[var(--ws-user-bubble)] px-4 py-3 text-[14px] leading-[1.6] text-[var(--fg)]">
            <div className="whitespace-pre-wrap">{run.goal}</div>
            {run.verifyCommand || run.contextSummary ? (
              <div className="flex flex-wrap gap-2 pt-1 text-[11px] text-[var(--fg-3)]">
                {run.verifyCommand ? (
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Terminal size={11} /> {run.verifyCommand}
                  </span>
                ) : null}
                {run.contextSummary ? <span>{run.contextSummary}</span> : null}
              </div>
            ) : null}
          </div>
        </div>

        {/* 1~2단계: Planner 계획 수립 */}
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[12px]">
            <span className="font-semibold text-[var(--fg)]">Planner</span>
            <span className="font-mono text-[11px] text-[var(--fg-3)]">
              {plannerCfg ? `${plannerCfg.tool} · ${plannerCfg.model}` : run.orchestratorTool}
            </span>
            {run.status === 'queued' || run.status === 'planning' ? (
              <span className="inline-flex items-center gap-1 text-[var(--info)]">
                <Loader2 size={12} className="animate-spin" />
                읽기 전용 분석 및 계획 수립 중…
              </span>
            ) : null}
          </div>

          {run.plan ? (
            <div className="space-y-3">
              <p className="m-0 whitespace-pre-wrap text-[14px] leading-[1.68] text-[var(--fg)]">
                {run.plan.summary}
              </p>

              {/* 작업 목록 (불필요한 카드 없이 깔끔한 리스트) */}
              <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--ws-disclosure-bg)]/60">
                {tasks.map((task) => (
                  <div key={task.id} className="flex items-start gap-2.5 px-3.5 py-2.5 text-[13px]">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${taskStatusDot(task.status)}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11.5px] text-[var(--fg-3)]">{task.taskKey}</span>
                        <span className="font-medium text-[var(--fg)]">{task.title}</span>
                        <span className="text-[11.5px] text-[var(--fg-3)]">
                          {task.tool}
                          {task.model ? `/${task.model}` : ''} · {taskStatusLabel(task.status)}
                        </span>
                      </div>
                      {task.ownedPaths.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1 font-mono text-[11px] text-[var(--fg-3)]">
                          {task.ownedPaths.map((p) => (
                            <span key={p} className="rounded bg-[var(--bg-2)] px-1.5 py-0.5">
                              {p}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              {run.plan.verifyCommand ? (
                <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--fg-3)]">
                  <Terminal size={12} className="shrink-0" />
                  <span className="shrink-0 whitespace-nowrap">검증 명령:</span>
                  <code className="break-all rounded bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11.5px] text-[var(--fg-2)]">
                    {run.plan.verifyCommand}
                  </code>
                </div>
              ) : null}

              {/* 인라인 계획 승인 액션 바 */}
              {run.status === 'awaiting_approval' ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void onApprovePlan(run)}
                    className="btn pri lg"
                  >
                    <Play size={14} />
                    {actionBusy === 'approve' ? '실행 시작 중…' : '계획 승인 후 실행'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void onCancelRun(run)}
                    className="btn lg"
                  >
                    <Square size={13} />
                    중단
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* 3~4단계: 워커 실행 결과 */}
        {tasks.some((t) => t.status !== 'queued') ? (
          <div className="space-y-5">
            {tasks
              .filter((t) => t.status !== 'queued')
              .map((task) => (
                <div key={task.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <span className={`h-2 w-2 rounded-full ${taskStatusDot(task.status)}`} />
                    <span className="font-semibold text-[var(--fg)]">
                      [{task.taskKey}] {task.title}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--fg-3)]">
                      {task.tool}
                      {task.model ? ` · ${task.model}` : ''}
                    </span>
                    <span className="text-[11.5px] text-[var(--fg-3)]">{taskStatusLabel(task.status)}</span>
                  </div>

                  {task.summary ? (
                    <div className="whitespace-pre-wrap pl-4 text-[13.5px] leading-[1.65] text-[var(--fg)]">
                      {task.summary}
                    </div>
                  ) : null}

                  {task.errorMessage ? (
                    <div className="ml-4 rounded-lg bg-[var(--err-bg)] px-3 py-2 text-[12px] text-[var(--err)]">
                      {task.errorMessage}
                    </div>
                  ) : null}

                  {task.hasPatch || task.changedFiles.length > 0 ? (
                    <div className="pl-2">
                      <LazyTaskDiff projectId={run.projectId} runId={run.id} task={task} />
                    </div>
                  ) : null}
                </div>
              ))}
          </div>
        ) : null}

        {/* 5~6단계: 테스트 검증 & Reviewer 검토 */}
        {run.verifyOutput || run.reviewSummary || run.status === 'verifying' || run.status === 'reviewing' ? (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-[12px]">
              <ShieldCheck size={14} className="text-[var(--accent)]" />
              <span className="font-semibold text-[var(--fg)]">Reviewer</span>
              {reviewerCfg ? (
                <span className="font-mono text-[11px] text-[var(--fg-3)]">
                  {reviewerCfg.tool} · {reviewerCfg.model}
                </span>
              ) : null}
              {run.reviewVerdict ? (
                <span
                  className={`badge ${run.reviewVerdict === 'approved' ? 's-ok' : 's-warn'}`}
                >
                  {run.reviewVerdict === 'approved' ? '검토 통과' : '수정 권장'}
                </span>
              ) : run.status === 'verifying' || run.status === 'reviewing' ? (
                <span className="inline-flex items-center gap-1 text-[var(--info)]">
                  <Loader2 size={12} className="animate-spin" />
                  {run.status === 'verifying' ? '테스트·검증 실행 중…' : '결과 검토 중…'}
                </span>
              ) : null}
            </div>

            {run.reviewSummary ? (
              <div className="whitespace-pre-wrap text-[14px] leading-[1.68] text-[var(--fg)]">
                {run.reviewSummary}
              </div>
            ) : null}

            {run.verifyOutput ? (
              <ActivityDisclosure
                icon={<Terminal size={13} />}
                title="테스트 · 검증 출력"
                meta={run.verifyCommand ?? undefined}
              >
                <pre className="max-h-[260px] overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--line)] bg-[var(--ws-disclosure-bg)] p-3 font-mono text-[11.5px] leading-[1.5] text-[var(--fg-2)]">
                  {run.verifyOutput}
                </pre>
              </ActivityDisclosure>
            ) : null}

            {run.hasPatch ? (
              <LazyOrchestrationDiff
                projectId={run.projectId}
                runId={run.id}
                truncated={run.patchTruncated}
              />
            ) : null}
          </div>
        ) : null}

        {/* 7단계: 인라인 최종 커밋 승인 / 재작업 액션 바 */}
        {run.status === 'awaiting_final_approval' ? (
          <div className="space-y-3 border-t border-[var(--line)] pt-4">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--fg-2)]">
              <GitBranch size={14} className="text-[var(--accent)]" />
              <span>
                승인 시 로컬 브랜치 <code className="font-mono text-[var(--fg)]">{run.branchName ?? 'devatlas/orch-*'}</code>에
                커밋됩니다. 원격 Push는 자동 실행되지 않습니다.
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={Boolean(actionBusy)}
                onClick={() => void onCommitRun(run)}
                className="btn pri lg"
              >
                <GitCommitHorizontal size={15} />
                {actionBusy === 'commit' ? '로컬 브랜치 커밋 중…' : '로컬 브랜치 커밋 승인'}
              </button>

              {run.reworkCount < run.maxReworks ? (
                <button
                  type="button"
                  disabled={Boolean(actionBusy)}
                  onClick={() => setReworkOpen((v) => !v)}
                  className="btn lg"
                >
                  <RotateCcw size={14} />
                  재작업 요청 ({run.reworkCount}/{run.maxReworks})
                </button>
              ) : null}

              <button
                type="button"
                disabled={Boolean(actionBusy)}
                onClick={() => void onCancelRun(run)}
                className="btn ghost lg"
              >
                중단
              </button>
            </div>

            {reworkOpen ? (
              <div className="space-y-2 rounded-xl border border-[var(--line-2)] bg-[var(--ws-composer-bg)] p-3">
                <textarea
                  rows={2}
                  value={reworkFeedback}
                  onChange={(e) => setReworkFeedback(e.target.value)}
                  placeholder="선택: Planner에게 전달할 수정 지시사항을 입력하세요"
                  className="w-full resize-none border-0 bg-transparent text-[13px] text-[var(--fg)] placeholder:text-[var(--fg-3)] focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setReworkOpen(false)} className="btn ghost">
                    취소
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void onReworkRun(run, reworkFeedback.trim() || undefined)}
                    className="btn pri"
                  >
                    {actionBusy === 'rework' ? '재작업 요청 중…' : '재작업 시작'}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 최종 완료 요약 */}
        {run.status === 'completed' ? (
          <div className="space-y-3 border-t border-[var(--line)] pt-4">
            <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-[var(--ok)]">
              <CheckCircle2 size={16} />
              <span>작업이 완료되었습니다</span>
              {run.branchName ? (
                <span className="rounded bg-[var(--bg-2)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--fg-2)]">
                  {run.branchName}
                  {run.commitSha ? ` · ${run.commitSha.slice(0, 8)}` : ''}
                </span>
              ) : null}
            </div>
            {run.summary ? (
              <div className="whitespace-pre-wrap text-[13.5px] leading-[1.65] text-[var(--fg-2)]">
                {run.summary}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={Boolean(actionBusy)}
                onClick={() => void onSaveReport(run)}
                className="btn"
              >
                <BookOpen size={13} />
                {actionBusy === 'save-report' ? '저장 중…' : '3F 도서관 보고서 저장'}
              </button>
              {reportSavedTitle ? (
                <span className="inline-flex items-center gap-1 text-[12px] text-[var(--ok)]">
                  <Check size={13} /> 저장됨: {reportSavedTitle}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* 오류 또는 중단 상태 */}
        {run.status === 'failed' || run.status === 'cancelled' ? (
          <div
            className={`flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[12.5px] ${
              run.status === 'failed'
                ? 'bg-[var(--err-bg)] text-[var(--err)]'
                : 'bg-[var(--bg-2)] text-[var(--fg-2)]'
            }`}
          >
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span className="whitespace-pre-wrap">
              {run.errorMessage || (run.status === 'cancelled' ? '사용자가 작업을 중단했습니다.' : '작업 실행 중 오류가 발생했습니다.')}
            </span>
          </div>
        ) : null}

        {/* 실행 중 라이브 상태 */}
        {executing && run.status !== 'planning' && run.status !== 'queued' ? (
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--info)]">
            <Loader2 size={14} className="animate-spin" />
            <span>진행 중…</span>
          </div>
        ) : null}

        {/* 접이식 이벤트 로그 */}
        {events.length > 0 ? (
          <div className="pt-1">
            <ActivityDisclosure
              icon={<History size={13} />}
              title={`실행 이벤트 로그 (${events.length}건)`}
            >
              <div className="max-h-[240px] space-y-1.5 overflow-y-auto py-1 font-mono text-[11.5px]">
                {events.map((ev) => (
                  <div key={ev.id} className="flex items-start gap-2 text-[var(--fg-2)]">
                    <span className="shrink-0 text-[var(--fg-3)]">
                      {new Date(ev.createdAt).toLocaleTimeString('ko-KR', { hour12: false })}
                    </span>
                    <span
                      className={`shrink-0 ${
                        ev.level === 'error'
                          ? 'text-[var(--err)]'
                          : ev.level === 'warn'
                            ? 'text-[var(--warn)]'
                            : ev.level === 'success'
                              ? 'text-[var(--ok)]'
                              : 'text-[var(--fg-3)]'
                      }`}
                    >
                      [{ev.phase}]
                    </span>
                    <span className="min-w-0 break-words">{ev.message}</span>
                  </div>
                ))}
              </div>
            </ActivityDisclosure>
          </div>
        ) : null}

        {actionError ? (
          <div className="rounded-xl bg-[var(--err-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--err)]">
            {actionError}
          </div>
        ) : null}
        <div ref={bottomRef} />
      </div>
    </div>
  );
};
