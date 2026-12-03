import React, { useState } from 'react';
import type {
  AiApproval,
  AiMessage,
  AiRun,
  AiRunEvent,
  AiRunIntent,
  AiTask,
  OrchestrationTaskStatus,
} from '@devatlas/shared';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock3,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  History,
  Loader2,
  Play,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { api, type AiSessionDetailResponse } from '../../api/client';
import { EntityMarkdown } from '../../components/EntityMarkdown';
import { ActivityDisclosure, DiffViewer } from './ActivityDisclosure';
import { isAiRunExecuting } from './workspace-session-model';

interface AiSessionThreadProps {
  detail: AiSessionDetailResponse;
  actionBusy: string | null;
  actionError: string | null;
  onResolveApproval: (approvalId: string, decision: 'approve' | 'reject', note?: string) => Promise<void>;
  onRequestCommit: () => Promise<void>;
}

const INTENT_LABELS: Record<AiRunIntent, string> = {
  chat: '대화',
  project_explain: '프로젝트 설명',
  code_analysis: '코드 분석',
  small_edit: '코드 수정',
  dev_task: '개발 작업',
  complex_dev: '복합 개발',
  commit_request: '커밋 요청',
  rework: '재작업',
};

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

const LazySessionRunDiff: React.FC<{
  projectId: string;
  sessionId: string;
  runId: string;
  changedFiles: string[];
  truncated?: boolean;
}> = ({ projectId, sessionId, runId, changedFiles, truncated }) => {
  const [loaded, setLoaded] = useState<{ patch: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const handleToggle = async (open: boolean) => {
    if (!open || loaded || loading) return;
    setLoading(true);
    try {
      const res = await api.aiSessions.getRunPatch(projectId, sessionId, runId);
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
      title={changedFiles.length ? `변경 파일 ${changedFiles.length}개` : '변경 Diff 보기'}
      meta={changedFiles.slice(0, 2).join(', ') + (changedFiles.length > 2 ? '…' : '')}
      onToggleOpen={(open) => void handleToggle(open)}
    >
      {changedFiles.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {changedFiles.map((file) => (
            <span key={file} className="rounded bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--fg-2)]">
              {file}
            </span>
          ))}
        </div>
      ) : null}
      <DiffViewer patch={loaded?.patch ?? ''} truncated={truncated} loading={loading} />
    </ActivityDisclosure>
  );
};

const LazyWorkingDiff: React.FC<{
  projectId: string;
  sessionId: string;
  changedFiles: string[];
  truncated?: boolean;
}> = ({ projectId, sessionId, changedFiles, truncated }) => {
  const [loaded, setLoaded] = useState<{ patch: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const handleToggle = async (open: boolean) => {
    if (!open || loaded || loading) return;
    setLoading(true);
    try {
      const res = await api.aiSessions.getWorkingPatch(projectId, sessionId);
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
      title={`세션 누적 변경 Diff (${changedFiles.length}개 파일)`}
      meta={changedFiles.slice(0, 2).join(', ') + (changedFiles.length > 2 ? '…' : '')}
      onToggleOpen={(open) => void handleToggle(open)}
    >
      <DiffViewer patch={loaded?.patch ?? ''} truncated={truncated} loading={loading} />
    </ActivityDisclosure>
  );
};

const RunActivityBlock: React.FC<{
  projectId: string;
  sessionId: string;
  run: AiRun;
  tasks: AiTask[];
  events: AiRunEvent[];
}> = ({ projectId, sessionId, run, tasks, events }) => {
  const hasDetails =
    tasks.length > 0 ||
    events.length > 0 ||
    Boolean(run.verifyOutput) ||
    Boolean(run.reviewSummary) ||
    run.hasPatch;

  if (!hasDetails && !isAiRunExecuting(run.status)) return null;

  const isRunning = isAiRunExecuting(run.status);
  const label =
    run.status === 'queued'
      ? '대기 중 · 이전 실행 완료 후 자동 시작'
      : run.status === 'routing'
        ? '요청 유형 판단 중…'
        : run.status === 'running'
          ? `${run.tool ?? 'AI'} 작업 중…`
          : run.status === 'verifying'
            ? '테스트 검증 중…'
            : run.status === 'reviewing'
              ? 'Reviewer 검토 중…'
              : `${INTENT_LABELS[run.intent]} · ${run.tool ?? 'AI'}${run.model ? ` (${run.model})` : ''}`;

  return (
    <div className="space-y-1.5">
      <ActivityDisclosure
        icon={
          isRunning ? (
            <Loader2 size={13} className="animate-spin text-[var(--info)]" />
          ) : run.status === 'failed' ? (
            <AlertCircle size={13} className="text-[var(--err)]" />
          ) : (
            <History size={13} />
          )
        }
        title={label}
        meta={
          tasks.length > 0
            ? `작업 ${tasks.length}개 · 로그 ${events.length}건`
            : events.length > 0
              ? `로그 ${events.length}건`
              : undefined
        }
      >
        <div className="space-y-2.5">
          {tasks.length > 0 ? (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-3)]">
                하위 작업 ({tasks.length})
              </div>
              {tasks.map((t) => (
                <div
                  key={t.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className={`inline-block h-1.5 w-1.5 rounded-full ${taskStatusDot(t.status)}`} />
                      <span className="font-mono text-[11px] text-[var(--fg-3)]">{t.taskKey}</span>
                      <span className="truncate font-medium text-[var(--fg)]">{t.title}</span>
                    </div>
                    {t.errorMessage ? (
                      <div className="mt-1 text-[11.5px] text-[var(--err)]">{t.errorMessage}</div>
                    ) : null}
                  </div>
                  <span className="shrink-0 font-mono text-[10.5px] text-[var(--fg-3)]">
                    {t.tool}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          {run.verifyOutput ? (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--fg-3)]">
                <Terminal size={12} /> 검증 출력 ({run.verifyCommand ?? 'verify'})
              </div>
              <pre className="max-h-44 overflow-auto rounded-lg bg-[var(--bg)] p-2 font-mono text-[11px] text-[var(--fg-2)]">
                {run.verifyOutput}
              </pre>
            </div>
          ) : null}

          {run.reviewSummary ? (
            <div className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-2 text-[12px]">
              <div className="mb-1 flex items-center gap-1.5 font-medium text-[var(--fg)]">
                <ShieldCheck size={13} className={run.reviewVerdict === 'approved' ? 'text-[var(--ok)]' : 'text-[var(--warn)]'} />
                <span>Reviewer ({run.reviewVerdict === 'approved' ? '요청 충족' : '보완 필요'})</span>
              </div>
              <p className="m-0 text-[var(--fg-2)]">{run.reviewSummary}</p>
            </div>
          ) : null}

          {events.length > 0 ? (
            <div className="space-y-1">
              {events.map((ev) => (
                <div key={ev.id} className="flex items-start gap-2 text-[11.5px] leading-snug">
                  <span className="shrink-0 font-mono text-[10.5px] text-[var(--fg-3)]">
                    {new Date(ev.createdAt).toLocaleTimeString('ko-KR', { hour12: false })}
                  </span>
                  <span className="shrink-0 font-mono text-[10.5px] text-[var(--fg-3)]">[{ev.phase}]</span>
                  <span
                    className={
                      ev.level === 'error'
                        ? 'text-[var(--err)]'
                        : ev.level === 'warn'
                          ? 'text-[var(--warn)]'
                          : ev.level === 'success'
                            ? 'text-[var(--ok)]'
                            : 'text-[var(--fg-2)]'
                    }
                  >
                    {ev.message}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </ActivityDisclosure>

      {run.hasPatch ? (
        <LazySessionRunDiff
          projectId={projectId}
          sessionId={sessionId}
          runId={run.id}
          changedFiles={run.changedFiles}
          truncated={run.patchTruncated}
        />
      ) : null}
    </div>
  );
};

const ApprovalCard: React.FC<{
  projectId: string;
  sessionId: string;
  approval: AiApproval;
  workingChangedFiles: string[];
  workingPatchTruncated: boolean;
  actionBusy: string | null;
  onResolveApproval: (approvalId: string, decision: 'approve' | 'reject', note?: string) => Promise<void>;
}> = ({ projectId, sessionId, approval, workingChangedFiles, workingPatchTruncated, actionBusy, onResolveApproval }) => {
  if (approval.status !== 'pending') {
    const statusText =
      approval.status === 'approved'
        ? '승인 완료'
        : approval.status === 'rejected'
          ? '거절됨'
          : approval.status === 'superseded'
            ? '후속 지시로 대체됨'
            : '만료됨';
    return (
      <div className="flex items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg-1)] px-3 py-1.5 text-[12px] text-[var(--fg-3)]">
        {approval.status === 'approved' ? (
          <CheckCircle2 size={13} className="shrink-0 text-[var(--ok)]" />
        ) : (
          <Clock3 size={13} className="shrink-0" />
        )}
        <span className="font-medium text-[var(--fg-2)]">{approval.title}</span>
        <span>· {statusText}</span>
        {approval.decisionNote ? <span className="truncate">— {approval.decisionNote}</span> : null}
      </div>
    );
  }

  const busy = actionBusy === `approval:${approval.id}`;
  const isCommit = approval.kind === 'git_commit';
  const branchName = typeof approval.payload.branchName === 'string' ? approval.payload.branchName : null;
  const files = Array.isArray(approval.payload.changedFiles)
    ? approval.payload.changedFiles.filter((f): f is string => typeof f === 'string')
    : workingChangedFiles;

  return (
    <div className="rounded-xl border border-[var(--warn)]/45 bg-[var(--bg-1)] p-3.5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--fg)]">
          {isCommit ? (
            <GitCommitHorizontal size={15} className="text-[var(--warn)]" />
          ) : (
            <Play size={14} className="text-[var(--warn)]" />
          )}
          <span>{approval.title}</span>
        </div>
        {branchName ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-2)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-2)]">
            <GitBranch size={11} />
            {branchName}
          </span>
        ) : null}
      </div>

      <p className="mt-1.5 mb-2.5 text-[12.5px] leading-relaxed text-[var(--fg-2)]">{approval.summary}</p>

      {isCommit && files.length > 0 ? (
        <div className="mb-3">
          <LazyWorkingDiff
            projectId={projectId}
            sessionId={sessionId}
            changedFiles={files}
            truncated={workingPatchTruncated}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={Boolean(actionBusy)}
          onClick={() => void onResolveApproval(approval.id, 'approve')}
          className="btn pri h-8 px-3 text-[12.5px]"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
          <span>{isCommit ? '로컬 브랜치 커밋 승인' : '계획 승인 및 실행'}</span>
        </button>
        <button
          type="button"
          disabled={Boolean(actionBusy)}
          onClick={() => void onResolveApproval(approval.id, 'reject')}
          className="btn h-8 px-3 text-[12.5px]"
        >
          <X size={13} />
          <span>거절</span>
        </button>
        <span className="text-[11.5px] text-[var(--fg-3)]">
          승인 대기 중에도 아래 입력창에서 바로 대화를 이어갈 수 있습니다.
        </span>
      </div>
    </div>
  );
};

export const AiSessionThread: React.FC<AiSessionThreadProps> = ({
  detail,
  actionBusy,
  actionError,
  onResolveApproval,
  onRequestCommit,
}) => {
  const { session, messages, runs, tasks, approvals, events } = detail;

  const runById = new Map<string, AiRun>(runs.map((r) => [r.id, r]));
  const runByUserMsgId = new Map<string, AiRun>(runs.map((r) => [r.userMessageId, r]));
  const tasksByRunId = new Map<string, AiTask[]>();
  for (const t of tasks) {
    const arr = tasksByRunId.get(t.runId) ?? [];
    arr.push(t);
    tasksByRunId.set(t.runId, arr);
  }
  const eventsByRunId = new Map<string, AiRunEvent[]>();
  for (const ev of events) {
    const arr = eventsByRunId.get(ev.runId) ?? [];
    arr.push(ev);
    eventsByRunId.set(ev.runId, arr);
  }
  const approvalsByRunId = new Map<string, AiApproval[]>();
  for (const a of approvals) {
    const arr = approvalsByRunId.get(a.runId) ?? [];
    arr.push(a);
    approvalsByRunId.set(a.runId, arr);
  }

  const hasPendingCommitApproval = approvals.some((a) => a.kind === 'git_commit' && a.status === 'pending');
  const renderedRunActivityIds = new Set<string>();

  return (
    <div className="mx-auto w-full max-w-[760px] space-y-5 py-6">
      {actionError ? (
        <div className="flex items-start gap-2 rounded-xl border border-[var(--err)]/40 bg-[var(--err-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--err)]">
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <span>{actionError}</span>
        </div>
      ) : null}

      {messages.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center text-[var(--fg-3)]">
          <Sparkles size={20} className="mb-2 text-[var(--accent)]" />
          <p className="m-0 text-[13.5px]">대화를 시작해 보세요. 질문, 코드 분석, 수정, 재작업, 커밋을 한 세션에서 이어갈 수 있습니다.</p>
        </div>
      ) : null}

      {messages.map((msg: AiMessage) => {
        if (msg.role === 'user') {
          const triggeredRun = runByUserMsgId.get(msg.id) ?? null;
          const isQueued = triggeredRun?.status === 'queued';
          const isRunningWithoutReply =
            triggeredRun && !triggeredRun.assistantMessageId && isAiRunExecuting(triggeredRun.status);

          return (
            <div key={msg.id} className="space-y-2">
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl border border-[var(--line)] bg-[var(--ws-user-bubble)] px-4 py-2.5 text-[14px] leading-relaxed text-[var(--fg)] whitespace-pre-wrap">
                  {msg.content}
                </div>
              </div>

              {isQueued ? (
                <div className="flex items-center gap-2 pl-1 text-[12px] text-[var(--fg-3)]">
                  <Clock3 size={13} className="text-[var(--info)]" />
                  <span>대기 중 — 앞선 작업이 완료되면 자동으로 이어서 실행됩니다.</span>
                </div>
              ) : isRunningWithoutReply && triggeredRun ? (
                (() => {
                  renderedRunActivityIds.add(triggeredRun.id);
                  return (
                    <RunActivityBlock
                      projectId={session.projectId}
                      sessionId={session.id}
                      run={triggeredRun}
                      tasks={tasksByRunId.get(triggeredRun.id) ?? []}
                      events={eventsByRunId.get(triggeredRun.id) ?? []}
                    />
                  );
                })()
              ) : null}
            </div>
          );
        }

        const run = msg.runId ? runById.get(msg.runId) ?? null : null;
        const showRunActivity = Boolean(run && !renderedRunActivityIds.has(run.id));
        if (run && showRunActivity) renderedRunActivityIds.add(run.id);
        const runApprovals = run ? approvalsByRunId.get(run.id) ?? [] : [];
        const isStreaming = Boolean(run && isAiRunExecuting(run.status) && run.assistantMessageId === msg.id);

        return (
          <div key={msg.id} className="space-y-2.5">
            {run && showRunActivity ? (
              <RunActivityBlock
                projectId={session.projectId}
                sessionId={session.id}
                run={run}
                tasks={tasksByRunId.get(run.id) ?? []}
                events={eventsByRunId.get(run.id) ?? []}
              />
            ) : null}

            <div className="space-y-2 pl-0.5 text-[14px] leading-[1.65] text-[var(--fg)]">
              {msg.content.trim() ? (
                <EntityMarkdown content={msg.content} />
              ) : isStreaming ? (
                <div className="flex items-center gap-2 text-[13px] text-[var(--fg-3)]">
                  <Loader2 size={14} className="animate-spin text-[var(--info)]" />
                  <span>{run?.tool ?? 'AI'}가 응답을 작성하고 있습니다…</span>
                </div>
              ) : null}
              {isStreaming && msg.content.trim() ? (
                <div className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--info)]">
                  <Loader2 size={11} className="animate-spin" />
                  <span>응답 생성 중</span>
                </div>
              ) : null}
            </div>

            {runApprovals.length > 0 ? (
              <div className="space-y-2 pt-1">
                {runApprovals.map((appr) => (
                  <ApprovalCard
                    key={appr.id}
                    projectId={session.projectId}
                    sessionId={session.id}
                    approval={appr}
                    workingChangedFiles={session.workingChangedFiles}
                    workingPatchTruncated={session.workingPatchTruncated}
                    actionBusy={actionBusy}
                    onResolveApproval={onResolveApproval}
                  />
                ))}
              </div>
            ) : null}
          </div>
        );
      })}

      {/* 세션 내 미커밋 변경사항 요약 바 (커밋 승인이 아직 열리지 않았을 때만 표시 — 대화 차단 없음) */}
      {session.hasWorkingPatch && session.workingChangedFiles.length > 0 && !hasPendingCommitApproval ? (
        <div className="rounded-xl border border-[var(--line-2)] bg-[var(--bg-1)] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-[var(--fg-2)]">
              <GitBranch size={14} className="shrink-0 text-[var(--accent)]" />
              <span className="truncate">
                미커밋 변경 <strong className="text-[var(--fg)]">{session.workingChangedFiles.length}개 파일</strong>
                {session.workingBranchName ? (
                  <span className="ml-1.5 font-mono text-[11px] text-[var(--fg-3)]">({session.workingBranchName})</span>
                ) : null}
              </span>
            </div>
            <button
              type="button"
              disabled={Boolean(actionBusy)}
              onClick={() => void onRequestCommit()}
              className="btn h-7 px-2.5 text-[12px]"
            >
              <GitCommitHorizontal size={13} />
              <span>커밋 승인 준비</span>
            </button>
          </div>
          <div className="mt-2">
            <LazyWorkingDiff
              projectId={session.projectId}
              sessionId={session.id}
              changedFiles={session.workingChangedFiles}
              truncated={session.workingPatchTruncated}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
};
