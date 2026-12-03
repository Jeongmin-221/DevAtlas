import React, { useEffect, useState } from 'react';
import type { AiApproval, AiMessage, AiRun, AiRunEvent, AiTask } from '@devatlas/shared';
import { api, type AiSessionDetailResponse } from '../../api/client';
import { EntityMarkdown } from '../../components/EntityMarkdown';
import { isAiRunExecuting, parseDiffSummary, type ParsedDiffFile } from './workspace-session-model';

interface AiSessionThreadProps {
  detail: AiSessionDetailResponse;
  actionBusy: string | null;
  actionError: string | null;
  onResolveApproval: (
    approvalId: string,
    decision: 'approve' | 'reject',
    note?: string,
    commitMessage?: string,
  ) => Promise<void>;
  onRequestCommit: () => Promise<void>;
}

function formatDuration(startIso?: string | null, endIso?: string | null): string {
  if (!startIso) return '';
  const start = Date.parse(startIso);
  const end = endIso ? Date.parse(endIso) : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return '';
  const sec = Math.max(1, Math.round((end - start) / 1000));
  if (sec < 60) return `${sec}초`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min}분 ${rem}초` : `${min}분`;
}

function eventCategoryLabel(phase: string): string {
  if (phase.includes('verif') || phase.includes('test')) return '실행';
  if (phase.includes('edit') || phase.includes('worker')) return '편집';
  if (phase.includes('analy') || phase.includes('plan') || phase.includes('rout')) return '읽기';
  if (phase.includes('review')) return '검토';
  if (phase.includes('commit')) return '커밋';
  return '단계';
}

function buildAgentSteps(run: AiRun, tasks: AiTask[]) {
  const steps: Array<{ role: string; summary: string; detail: string[] }> = [];
  if (run.plan) {
    steps.push({
      role: 'Planner',
      summary: run.plan.summary,
      detail: run.plan.tasks.map((t, i) => `${i + 1}. ${t.title}${t.ownedPaths.length ? ` (${t.ownedPaths.join(', ')})` : ''}`),
    });
  }
  if (tasks.length > 0) {
    const tools = [...new Set(tasks.map((t) => t.tool))];
    steps.push({
      role: 'Supervisor',
      summary: `${tools.join(' · ')}에 작업 ${tasks.length}개 배정`,
      detail: tasks.map((t) => `${t.taskKey} → ${t.tool}${t.model ? `/${t.model}` : ''} (${t.role})`),
    });
    const completedCount = tasks.filter((t) => t.status === 'completed').length;
    const totalFiles = new Set(tasks.flatMap((t) => t.changedFiles)).size;
    steps.push({
      role: 'Worker',
      summary: `작업 ${completedCount}/${tasks.length} 완료${totalFiles > 0 ? ` · 파일 ${totalFiles}개 수정` : ''}`,
      detail: tasks.map((t) =>
        `${t.taskKey}: ${t.errorMessage ? `실패 — ${t.errorMessage}` : (t.summary?.split('\n')[0]?.slice(0, 140) ?? t.status)}`,
      ),
    });
  }
  if (run.reviewSummary) {
    steps.push({
      role: 'Reviewer',
      summary: `${run.reviewVerdict === 'approved' ? '요청 충족 확인 후 승인' : '보완 필요 지적'}`,
      detail: run.reviewSummary.split('\n').filter(Boolean).slice(0, 4),
    });
  }
  return steps;
}

const ChangesBlock: React.FC<{
  projectId: string;
  sessionId: string;
  runId?: string;
  changedFiles: string[];
  truncated?: boolean;
  isOpen: boolean;
  onToggleOpen: () => void;
  isFileOpen: (filePath: string) => boolean;
  onToggleFile: (filePath: string) => void;
}> = ({ projectId, sessionId, runId, changedFiles, truncated, isOpen, onToggleOpen, isFileOpen, onToggleFile }) => {
  const [patchText, setPatchText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen || patchText !== null || loading) return;
    setLoading(true);
    const loader = runId
      ? api.aiSessions.getRunPatch(projectId, sessionId, runId).then((r) => r.patch)
      : api.aiSessions.getWorkingPatch(projectId, sessionId).then((r) => r.patch);
    void loader
      .then((p) => setPatchText(p ?? ''))
      .catch(() => setPatchText(''))
      .finally(() => setLoading(false));
  }, [isOpen, patchText, loading, projectId, sessionId, runId]);

  const parsed = patchText ? parseDiffSummary(patchText) : null;
  const files: ParsedDiffFile[] = parsed?.files.length
    ? parsed.files
    : changedFiles.map((path) => ({ path, added: 0, removed: 0, lines: [] }));

  return (
    <div className="ws-chg">
      <button type="button" className="ws-chg-h" aria-expanded={isOpen} onClick={onToggleOpen}>
        <svg
          className={isOpen ? 'ws-chev open' : 'ws-chev'}
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m9 6 6 6-6 6" />
        </svg>
        <span className="lbl">파일 {files.length}개 변경</span>
        {parsed && parsed.totalAdded > 0 ? <span className="ws-n-add">+{parsed.totalAdded}</span> : null}
        {parsed && parsed.totalRemoved > 0 ? <span className="ws-n-del">−{parsed.totalRemoved}</span> : null}
      </button>

      {isOpen ? (
        <div>
          {loading ? (
            <div className="ws-f" style={{ color: 'var(--muted)' }}>
              변경 내용을 불러오는 중…
            </div>
          ) : (
            files.map((file) => {
              const fileOpen = isFileOpen(file.path);
              const isNew = file.lines.some((l) => l.startsWith('new file mode'));
              const diffLines = file.lines.filter(
                (l) => !l.startsWith('diff --git ') && !l.startsWith('index ') && !l.startsWith('--- ') && !l.startsWith('+++ ') && !l.startsWith('new file mode'),
              );
              return (
                <div key={file.path}>
                  <button
                    type="button"
                    className="ws-f"
                    aria-expanded={fileOpen}
                    onClick={() => onToggleFile(file.path)}
                  >
                    <span className="path">{file.path}</span>
                    {isNew ? <span className="new">새 파일</span> : null}
                    {file.added > 0 ? <span className="ws-n-add">+{file.added}</span> : null}
                    {file.removed > 0 ? <span className="ws-n-del">−{file.removed}</span> : null}
                  </button>
                  {fileOpen && diffLines.length > 0 ? (
                    <div className="ws-diff">
                      {diffLines.map((line, idx) => {
                        const isAdd = line.startsWith('+');
                        const isDel = line.startsWith('-');
                        const isHunk = line.startsWith('@@');
                        const cls = isAdd ? 'ws-dl a' : isDel ? 'ws-dl d' : 'ws-dl';
                        const sign = isAdd ? '+' : isDel ? '−' : '';
                        const text = isAdd || isDel || line.startsWith(' ') ? line.slice(1) : line;
                        return (
                          <div key={idx} className={cls} style={isHunk ? { color: 'var(--faint)' } : undefined}>
                            <span className="sg">{sign}</span>
                            <span>{text}</span>
                          </div>
                        );
                      })}
                      {truncated ? (
                        <div className="ws-dl" style={{ color: 'var(--muted)' }}>
                          <span className="sg" />
                          <span>… (긴 Diff 일부 생략)</span>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
};

const RunningIndicator: React.FC<{ run: AiRun; tasks: AiTask[] }> = ({ run, tasks }) => {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const startMs = run.startedAt ? Date.parse(run.startedAt) : Date.parse(run.createdAt);
    const update = () => {
      if (!Number.isNaN(startMs)) {
        setElapsed(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
      }
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [run.id, run.startedAt, run.createdAt]);

  const isMulti = run.executionMode === 'multi_agent' || tasks.length > 0;
  if (isMulti) {
    const stageIdx =
      run.status === 'reviewing'
        ? 3
        : run.status === 'verifying' || tasks.some((t) => t.status === 'running' || t.status === 'completed')
          ? 2
          : run.plan
            ? 1
            : 0;
    const stages = ['Planner', 'Supervisor', 'Worker', 'Reviewer'];
    return (
      <div className="ws-run" role="status">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {stages.map((label, i) => {
            const isDone = i < stageIdx;
            const isNow = i === stageIdx;
            const cls = isDone ? 'ws-stg done' : isNow ? 'ws-stg now' : 'ws-stg wait';
            return (
              <div key={label} className={cls}>
                {isDone ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m5 12 5 5 9-10" />
                  </svg>
                ) : isNow ? (
                  <span className="ws-spin" />
                ) : null}
                <span>{label}</span>
              </div>
            );
          })}
        </div>
        <span className="el">{elapsed}초</span>
      </div>
    );
  }

  const label =
    run.status === 'queued'
      ? '이전 작업 완료 후 자동 실행 대기 중'
      : run.status === 'routing'
        ? '생각하는 중'
        : run.status === 'verifying'
          ? '검증 명령 실행 중'
          : run.status === 'reviewing'
            ? '결과 검토 중'
            : run.isWriteOperation
              ? `${run.tool ?? 'AI'} 작업 중`
              : run.streamingText
                ? '답변 작성 중'
                : '관련 파일 읽는 중';

  return (
    <div className="ws-run" role="status">
      <div className="ws-stg now">
        <span className="ws-spin" />
        <span>{label}</span>
      </div>
      <span className="el">{elapsed}초</span>
    </div>
  );
};

const PendingApprovalCard: React.FC<{
  approval: AiApproval;
  workingChangedFiles: string[];
  actionBusy: string | null;
  onResolveApproval: (
    approvalId: string,
    decision: 'approve' | 'reject',
    note?: string,
    commitMessage?: string,
  ) => Promise<void>;
}> = ({ approval, workingChangedFiles, actionBusy, onResolveApproval }) => {
  const defaultCommitMsg =
    typeof approval.payload.commitMessage === 'string' && approval.payload.commitMessage.trim()
      ? approval.payload.commitMessage
      : approval.title;
  const [commitMsg, setCommitMsg] = useState(defaultCommitMsg);

  useEffect(() => {
    setCommitMsg(defaultCommitMsg);
  }, [approval.id, defaultCommitMsg]);

  const busy = actionBusy === `approval:${approval.id}`;

  if (approval.kind === 'git_commit') {
    const branchName = typeof approval.payload.branchName === 'string' ? approval.payload.branchName : 'devatlas/sess';
    const files = Array.isArray(approval.payload.changedFiles)
      ? approval.payload.changedFiles.filter((f): f is string => typeof f === 'string')
      : workingChangedFiles;

    return (
      <section className="ws-ask" aria-label="커밋 승인">
        <div className="ws-ask-h">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3.5" />
            <path d="M3 12h5.5" />
            <path d="M15.5 12H21" />
          </svg>
          <span>이 내용으로 커밋할까요?</span>
        </div>

        <div>
          <label className="ws-cm-l" htmlFor={`commit-msg-${approval.id}`}>
            커밋 메시지
          </label>
          <textarea
            id={`commit-msg-${approval.id}`}
            className="ws-cm"
            rows={4}
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
          />
        </div>

        <div className="ws-ask-row">
          <span className="ws-ask-meta">
            <span className="br">{branchName}</span> · 파일 {files.length}개 · 원격 푸시 안 함
          </span>
          <button
            type="button"
            className="ws-btn ghost"
            disabled={Boolean(actionBusy)}
            onClick={() => void onResolveApproval(approval.id, 'reject')}
          >
            취소
          </button>
          <button
            type="button"
            className="ws-btn pri"
            disabled={Boolean(actionBusy) || !commitMsg.trim()}
            onClick={() => void onResolveApproval(approval.id, 'approve', undefined, commitMsg.trim())}
          >
            {busy ? '커밋 중…' : '로컬 브랜치 커밋 승인'}
          </button>
        </div>
      </section>
    );
  }

  // plan_execution 승인
  const taskCount = typeof approval.payload.taskCount === 'number' ? approval.payload.taskCount : null;
  const verifyCmd = typeof approval.payload.verifyCommand === 'string' ? approval.payload.verifyCommand : null;

  return (
    <section className="ws-ask" aria-label="실행 계획 승인">
      <div className="ws-ask-h">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m5 8 4 4-4 4" />
          <path d="M12 16h7" />
        </svg>
        <span>이 계획으로 실행할까요?</span>
      </div>
      <div className="ws-cmd">
        {approval.summary}
        {verifyCmd ? `\n검증 명령: ${verifyCmd}` : ''}
      </div>
      <div className="ws-ask-row">
        <span className="ws-ask-meta">
          {taskCount ? `작업 ${taskCount}개 · 격리된 작업 공간에서 실행됩니다` : '격리된 작업 공간에서 실행됩니다'}
        </span>
        <button
          type="button"
          className="ws-btn ghost"
          disabled={Boolean(actionBusy)}
          onClick={() => void onResolveApproval(approval.id, 'reject')}
        >
          거부
        </button>
        <button
          type="button"
          className="ws-btn pri"
          disabled={Boolean(actionBusy)}
          onClick={() => void onResolveApproval(approval.id, 'approve')}
        >
          {busy ? '시작 중…' : '실행'}
        </button>
      </div>
    </section>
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

  // 모든 펼침 요소는 기본 접힘 · 메시지 단위로 상태 기억 (스크롤 유발 없음)
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const toggleKey = (key: string) => setOpenMap((prev) => ({ ...prev, [key]: !prev[key] }));

  const runById = new Map<string, AiRun>(runs.map((r) => [r.id, r]));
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

  const activeRunningRun = [...runs].reverse().find((r) => isAiRunExecuting(r.status)) ?? null;
  const pendingApproval = [...approvals].reverse().find((a) => a.status === 'pending') ?? null;

  return (
    <>
      {actionError ? (
        <div className="ws-turn first">
          <div className="ws-note" style={{ color: 'var(--del)' }}>
            {actionError}
          </div>
        </div>
      ) : null}

      {messages.map((msg: AiMessage, idx: number) => {
        const turnCls = idx === 0 ? 'ws-turn first' : 'ws-turn';

        if (msg.role === 'user') {
          return (
            <div key={msg.id} className={turnCls}>
              <div className="ws-u">
                <div className="ws-bub">{msg.content}</div>
              </div>
            </div>
          );
        }

        if (msg.role === 'system') {
          return (
            <div key={msg.id} className={turnCls}>
              <div className="ws-note">{msg.content}</div>
            </div>
          );
        }

        const run = msg.runId ? runById.get(msg.runId) ?? null : null;
        const runTasks = run ? tasksByRunId.get(run.id) ?? [] : [];
        const runEvents = run ? eventsByRunId.get(run.id) ?? [] : [];
        const isStreamingThis = Boolean(run && isAiRunExecuting(run.status) && run.assistantMessageId === msg.id);

        // 스트리밍 시작 직후 본문이 아직 비어 있으면 하단 RunningIndicator가 대신 표시
        if (isStreamingThis && !msg.content.trim()) {
          return null;
        }

        // 취소/중단 메모는 note 스타일
        if (run?.status === 'cancelled' && !run.hasPatch) {
          return (
            <div key={msg.id} className={turnCls}>
              <div className="ws-note">{msg.content || '작업을 중단했습니다.'}</div>
            </div>
          );
        }

        const agentSteps = run ? buildAgentSteps(run, runTasks) : [];
        const hasAgents = agentSteps.length > 0;
        const agentsOpen = Boolean(openMap[`${msg.id}:a`]);
        const dur = run ? formatDuration(run.startedAt ?? run.createdAt, run.finishedAt) : '';
        const agentsSummary = `멀티 에이전트 · ${agentSteps.length}단계 완료${dur ? ` · ${dur}` : ''}`;

        const traceItems: Array<{ k: string; v: string; o?: string }> = runEvents.map((ev) => ({
          k: eventCategoryLabel(ev.phase),
          v: ev.message,
        }));
        if (run?.verifyCommand && run.verifyOutput) {
          traceItems.push({
            k: '실행',
            v: run.verifyCommand,
            o: run.verifyOutput.slice(0, 800),
          });
        }
        const hasTrace = traceItems.length > 0 && !isStreamingThis;
        const traceOpen = Boolean(openMap[`${msg.id}:t`]);
        const traceSummary = run?.tool
          ? `${run.tool}${run.model ? ` (${run.model})` : ''} · 로그 ${traceItems.length}건`
          : `실행 내역 ${traceItems.length}건`;

        const hasChanges = Boolean(run && run.hasPatch && run.changedFiles.length > 0);
        const changesOpen = Boolean(openMap[`${msg.id}:c`]);

        return (
          <div key={msg.id} className={turnCls}>
            <div className="ws-ai">
              {/* 1. 에이전트 과정 (멀티 에이전트일 때만) */}
              {hasAgents ? (
                <div>
                  <button
                    type="button"
                    className="ws-fold"
                    aria-expanded={agentsOpen}
                    onClick={() => toggleKey(`${msg.id}:a`)}
                  >
                    <svg
                      className={agentsOpen ? 'ws-chev open' : 'ws-chev'}
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="m9 6 6 6-6 6" />
                    </svg>
                    <span>{agentsSummary}</span>
                  </button>
                  {agentsOpen ? (
                    <div className="ws-agents">
                      {agentSteps.map((st, sIdx) => {
                        const stepKey = `${msg.id}:a:${sIdx}`;
                        const stepOpen = Boolean(openMap[stepKey]);
                        return (
                          <div key={stepKey}>
                            <button
                              type="button"
                              className="ws-ag"
                              aria-expanded={stepOpen}
                              onClick={() => toggleKey(stepKey)}
                            >
                              <span className="r">{st.role}</span>
                              <span className="sm">{st.summary}</span>
                              <svg
                                className={stepOpen ? 'ws-chev open' : 'ws-chev'}
                                width="12"
                                height="12"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="m9 6 6 6-6 6" />
                              </svg>
                            </button>
                            {stepOpen ? (
                              <div className="ws-agd">
                                {st.detail.map((line, dIdx) => (
                                  <span key={dIdx}>{line}</span>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* 2. 실행 내역 */}
              {hasTrace ? (
                <div>
                  <button
                    type="button"
                    className="ws-fold"
                    aria-expanded={traceOpen}
                    onClick={() => toggleKey(`${msg.id}:t`)}
                  >
                    <svg
                      className={traceOpen ? 'ws-chev open' : 'ws-chev'}
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="m9 6 6 6-6 6" />
                    </svg>
                    <span>{traceSummary}</span>
                  </button>
                  {traceOpen ? (
                    <div className="ws-trace">
                      {traceItems.map((ti, tIdx) => (
                        <div key={tIdx} className="ws-tr">
                          <span className="k">{ti.k}</span>
                          <span className="v">{ti.v}</span>
                          {ti.o ? <span className="o">{ti.o}</span> : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* 3. AI 응답 본문 */}
              {msg.content.trim() ? (
                <div className="ws-md">
                  <EntityMarkdown content={msg.content} />
                </div>
              ) : null}

              {/* 4. 변경 사항 블록 */}
              {hasChanges && run ? (
                <ChangesBlock
                  projectId={session.projectId}
                  sessionId={session.id}
                  runId={run.id}
                  changedFiles={run.changedFiles}
                  truncated={run.patchTruncated}
                  isOpen={changesOpen}
                  onToggleOpen={() => toggleKey(`${msg.id}:c`)}
                  isFileOpen={(fp) => Boolean(openMap[`${msg.id}:f:${fp}`])}
                  onToggleFile={(fp) => toggleKey(`${msg.id}:f:${fp}`)}
                />
              ) : null}
            </div>
          </div>
        );
      })}

      {/* 실행 중 상태 (단일 AI 또는 멀티 에이전트 4단계 + 경과 초) */}
      {activeRunningRun ? (
        <RunningIndicator run={activeRunningRun} tasks={tasksByRunId.get(activeRunningRun.id) ?? []} />
      ) : null}

      {/* 미커밋 누적 변경사항이 있고 승인 카드가 없을 때 간결한 커밋 준비 행 */}
      {!activeRunningRun && !pendingApproval && session.hasWorkingPatch && session.workingChangedFiles.length > 0 ? (
        <div className="ws-turn" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <span className="ws-note">
            커밋되지 않은 변경 파일 {session.workingChangedFiles.length}개 ({session.workingBranchName ?? '로컬 브랜치'})
          </span>
          <button
            type="button"
            className="ws-btn ghost"
            disabled={Boolean(actionBusy)}
            onClick={() => void onRequestCommit()}
          >
            커밋 준비
          </button>
        </div>
      ) : null}

      {/* 승인 카드 — 대기 중일 때만 대화 맨 끝에 표시 */}
      {!activeRunningRun && pendingApproval ? (
        <PendingApprovalCard
          approval={pendingApproval}
          workingChangedFiles={session.workingChangedFiles}
          actionBusy={actionBusy}
          onResolveApproval={onResolveApproval}
        />
      ) : null}
    </>
  );
};
