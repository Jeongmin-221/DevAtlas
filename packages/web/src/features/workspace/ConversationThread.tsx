import React, { useEffect, useRef, useState } from 'react';
import type {
  OrchestrationEvent,
  OrchestrationRun,
  OrchestrationTask,
  WorkspaceChat,
  WorkspaceChatTurn,
} from '@devatlas/shared';
import { api, type AiSessionDetailResponse, type WorkspaceProjectSummary } from '../../api/client';
import { EntityMarkdown } from '../../components/EntityMarkdown';
import { AiSessionThread } from './AiSessionThread';
import { isOrchestrationExecuting, parseDiffSummary } from './workspace-session-model';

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
  onResolveApproval: (
    approvalId: string,
    decision: 'approve' | 'reject',
    note?: string,
    commitMessage?: string,
  ) => Promise<void>;
  onRequestCommit: () => Promise<void>;
  onApprovePlan: (run: OrchestrationRun) => Promise<void>;
  onCommitRun: (run: OrchestrationRun) => Promise<void>;
  onReworkRun: (run: OrchestrationRun, feedback?: string) => Promise<void>;
  onCancelRun: (run: OrchestrationRun) => Promise<void>;
  onSaveReport: (run: OrchestrationRun) => Promise<void>;
}

const LegacyDiffCard: React.FC<{
  loader: () => Promise<string>;
  label?: string;
}> = ({ loader, label = '변경 사항 보기' }) => {
  const [open, setOpen] = useState(false);
  const [patch, setPatch] = useState<string | null>(null);
  const [openFiles, setOpenFiles] = useState<Record<string, boolean>>({});

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && patch === null) {
      void loader()
        .then((p) => setPatch(p ?? ''))
        .catch(() => setPatch(''));
    }
  };

  const parsed = patch ? parseDiffSummary(patch) : null;

  return (
    <div className="ws-chg">
      <button type="button" className="ws-chg-h" aria-expanded={open} onClick={toggle}>
        <svg className={open ? 'ws-chev open' : 'ws-chev'} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
        <span className="lbl">{parsed ? `파일 ${parsed.files.length}개 변경` : label}</span>
        {parsed && parsed.totalAdded > 0 ? <span className="ws-n-add">+{parsed.totalAdded}</span> : null}
        {parsed && parsed.totalRemoved > 0 ? <span className="ws-n-del">−{parsed.totalRemoved}</span> : null}
      </button>
      {open && parsed ? (
        <div>
          {parsed.files.map((f) => {
            const fOpen = Boolean(openFiles[f.path]);
            return (
              <div key={f.path}>
                <button
                  type="button"
                  className="ws-f"
                  aria-expanded={fOpen}
                  onClick={() => setOpenFiles((prev) => ({ ...prev, [f.path]: !prev[f.path] }))}
                >
                  <span className="path">{f.path}</span>
                  {f.added > 0 ? <span className="ws-n-add">+{f.added}</span> : null}
                  {f.removed > 0 ? <span className="ws-n-del">−{f.removed}</span> : null}
                </button>
                {fOpen ? (
                  <div className="ws-diff">
                    {f.lines
                      .filter((l) => !l.startsWith('diff --git ') && !l.startsWith('index ') && !l.startsWith('--- ') && !l.startsWith('+++ '))
                      .map((line, i) => {
                        const isAdd = line.startsWith('+');
                        const isDel = line.startsWith('-');
                        return (
                          <div key={i} className={isAdd ? 'ws-dl a' : isDel ? 'ws-dl d' : 'ws-dl'}>
                            <span className="sg">{isAdd ? '+' : isDel ? '−' : ''}</span>
                            <span>{isAdd || isDel || line.startsWith(' ') ? line.slice(1) : line}</span>
                          </div>
                        );
                      })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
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
  onResolveApproval,
  onRequestCommit,
  onApprovePlan,
  onCommitRun,
  onCancelRun,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastKeyRef = useRef<string>('');
  const [orchLogsOpen, setOrchLogsOpen] = useState(false);

  // 사양: 새 메시지·단계 변화·승인 표시 때만 맨 아래로 스크롤 (펼치고 접을 때는 스크롤하지 않음)
  const scrollKey =
    activeKind === 'session'
      ? [
          sessionDetail?.session.id ?? '',
          sessionDetail?.messages.length ?? 0,
          sessionDetail?.session.activeRunCount ?? 0,
          sessionDetail?.runs[sessionDetail.runs.length - 1]?.status ?? '',
          sessionDetail?.approvals.filter((a) => a.status === 'pending').length ?? 0,
        ].join(':')
      : activeKind === 'orchestration'
        ? [orchDetail?.run.id ?? '', orchDetail?.run.status ?? '', orchDetail?.tasks.length ?? 0].join(':')
        : activeKind === 'chat'
          ? [chatDetail?.chat.id ?? '', chatDetail?.turns.length ?? 0, chatDetail?.turns[chatDetail.turns.length - 1]?.status ?? ''].join(':')
          : 'new';

  useEffect(() => {
    if (scrollKey !== lastKeyRef.current) {
      lastKeyRef.current = scrollKey;
      const el = scrollRef.current;
      if (el) {
        setTimeout(() => {
          el.scrollTop = el.scrollHeight;
        }, 0);
      }
    }
  }, [scrollKey]);

  return (
    <div className="ws-thread" ref={scrollRef}>
      <div className="ws-col">
        {/* 1. 새 대화 빈 화면 */}
        {activeKind === 'new' || (activeKind === 'session' && sessionDetail && sessionDetail.messages.length === 0 && sessionDetail.session.activeRunCount === 0) ? (
          <div className="ws-empty">
            {projects.length > 1 && activeKind === 'new' ? (
              <select
                aria-label="대상 프로젝트"
                className="ws-empty-select"
                value={selectedProject?.id ?? ''}
                onChange={(e) => onSelectProject(e.target.value)}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.canRun ? '' : ' (실행 불가)'}
                  </option>
                ))}
              </select>
            ) : (
              <div className="ws-empty-p">{selectedProject?.name ?? 'DevAtlas'}</div>
            )}
            <h2 className="ws-empty-t">무엇을 도와드릴까요?</h2>
          </div>
        ) : null}

        {/* 2. 통합 멀티턴 대화 세션 */}
        {activeKind === 'session' ? (
          sessionLoading && !sessionDetail ? (
            <div className="ws-run">
              <span className="ws-spin" />
              <span>대화 세션을 불러오는 중…</span>
            </div>
          ) : sessionDetail && (sessionDetail.messages.length > 0 || sessionDetail.session.activeRunCount > 0) ? (
            <AiSessionThread
              detail={sessionDetail}
              actionBusy={actionBusy}
              actionError={actionError}
              onResolveApproval={onResolveApproval}
              onRequestCommit={onRequestCommit}
            />
          ) : null
        ) : null}

        {/* 3. 레거시 단일 AI 대화 스레드 호환 */}
        {activeKind === 'chat' ? (
          chatLoading && !chatDetail ? (
            <div className="ws-run">
              <span className="ws-spin" />
              <span>대화를 불러오는 중…</span>
            </div>
          ) : chatDetail ? (
            <>
              {chatDetail.turns.map((turn, idx) => (
                <React.Fragment key={turn.id}>
                  <div className={idx === 0 ? 'ws-turn first' : 'ws-turn'}>
                    <div className="ws-u">
                      <div className="ws-bub">{turn.message}</div>
                    </div>
                  </div>
                  <div className="ws-turn">
                    {turn.status === 'queued' || turn.status === 'running' ? (
                      <div className="ws-run" role="status">
                        <span className="ws-spin" />
                        <span>{turn.answer ? '답변 작성 중' : '생각하는 중'}</span>
                      </div>
                    ) : null}
                    {turn.answer ? (
                      <div className="ws-ai">
                        <div className="ws-md">
                          <EntityMarkdown content={turn.answer} />
                        </div>
                        {turn.hasPatch ? (
                          <LegacyDiffCard
                            loader={() =>
                              api.workspaceChats
                                .getTurnPatch(chatDetail.chat.projectId, chatDetail.chat.id, turn.id)
                                .then((r) => r.patch)
                            }
                          />
                        ) : null}
                      </div>
                    ) : turn.error ? (
                      <div className="ws-note" style={{ color: 'var(--del)' }}>
                        {turn.error}
                      </div>
                    ) : null}
                  </div>
                </React.Fragment>
              ))}
            </>
          ) : null
        ) : null}

        {/* 4. 레거시 오케스트레이션 스레드 호환 */}
        {activeKind === 'orchestration' ? (
          orchLoading && !orchDetail ? (
            <div className="ws-run">
              <span className="ws-spin" />
              <span>작업 기록을 불러오는 중…</span>
            </div>
          ) : orchDetail ? (
            <>
              <div className="ws-turn first">
                <div className="ws-u">
                  <div className="ws-bub">{orchDetail.run.goal}</div>
                </div>
              </div>

              <div className="ws-turn">
                <div className="ws-ai">
                  {orchDetail.events.length > 0 ? (
                    <div>
                      <button
                        type="button"
                        className="ws-fold"
                        aria-expanded={orchLogsOpen}
                        onClick={() => setOrchLogsOpen((v) => !v)}
                      >
                        <svg className={orchLogsOpen ? 'ws-chev open' : 'ws-chev'} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m9 6 6 6-6 6" />
                        </svg>
                        <span>실행 이벤트 {orchDetail.events.length}건</span>
                      </button>
                      {orchLogsOpen ? (
                        <div className="ws-trace">
                          {orchDetail.events.map((ev) => (
                            <div key={ev.id} className="ws-tr">
                              <span className="k">{ev.phase}</span>
                              <span className="v">{ev.message}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {orchDetail.run.summary ? (
                    <div className="ws-md">
                      <EntityMarkdown content={orchDetail.run.summary} />
                    </div>
                  ) : orchDetail.run.plan ? (
                    <div className="ws-md">
                      <EntityMarkdown content={orchDetail.run.plan.summary} />
                    </div>
                  ) : null}

                  {orchDetail.run.errorMessage ? (
                    <div className="ws-note" style={{ color: 'var(--del)' }}>
                      {orchDetail.run.errorMessage}
                    </div>
                  ) : null}

                  {orchDetail.run.hasPatch ? (
                    <LegacyDiffCard
                      loader={() =>
                        api.orchestration
                          .getPatch(orchDetail.run.projectId, orchDetail.run.id)
                          .then((r) => r.patch)
                      }
                    />
                  ) : null}
                </div>
              </div>

              {isOrchestrationExecuting(orchDetail.run.status) ? (
                <div className="ws-run" role="status">
                  <span className="ws-spin" />
                  <span>{orchDetail.run.status}</span>
                </div>
              ) : null}

              {orchDetail.run.status === 'awaiting_approval' ? (
                <section className="ws-ask" aria-label="실행 계획 승인">
                  <div className="ws-ask-h">이 계획으로 실행할까요?</div>
                  <div className="ws-cmd">{orchDetail.run.plan?.summary ?? orchDetail.run.goal}</div>
                  <div className="ws-ask-row">
                    <span className="ws-ask-meta">작업 {orchDetail.tasks.length}개</span>
                    <button type="button" className="ws-btn ghost" disabled={Boolean(actionBusy)} onClick={() => void onCancelRun(orchDetail.run)}>
                      중단
                    </button>
                    <button type="button" className="ws-btn pri" disabled={Boolean(actionBusy)} onClick={() => void onApprovePlan(orchDetail.run)}>
                      실행
                    </button>
                  </div>
                </section>
              ) : null}

              {orchDetail.run.status === 'awaiting_final_approval' ? (
                <section className="ws-ask" aria-label="커밋 승인">
                  <div className="ws-ask-h">이 내용으로 커밋할까요?</div>
                  <div className="ws-ask-row">
                    <span className="ws-ask-meta">
                      <span className="br">{orchDetail.run.branchName}</span>
                    </span>
                    <button type="button" className="ws-btn ghost" disabled={Boolean(actionBusy)} onClick={() => void onCancelRun(orchDetail.run)}>
                      취소
                    </button>
                    <button type="button" className="ws-btn pri" disabled={Boolean(actionBusy)} onClick={() => void onCommitRun(orchDetail.run)}>
                      커밋
                    </button>
                  </div>
                </section>
              ) : null}
            </>
          ) : null
        ) : null}
      </div>
    </div>
  );
};
