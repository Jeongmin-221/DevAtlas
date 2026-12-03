import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Pencil, Trash2, X } from 'lucide-react';
import type { ThemeMode } from '../../stores/workspace';
import type { WorkspaceProjectGroup, WorkspaceSessionItem } from './workspace-session-model';

interface WorkspaceSidebarProps {
  groups: WorkspaceProjectGroup[];
  selectedProjectId: string | null;
  activeSessionKey: string | null;
  open: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSelectSession: (session: WorkspaceSessionItem) => void;
  onNewSession: (projectId?: string) => void;
  onRenameSession: (session: WorkspaceSessionItem, nextTitle: string) => Promise<void>;
  onDeleteSession: (session: WorkspaceSessionItem) => Promise<void>;
  onOpenAppSettings: () => void;
  onBackToMap: () => void;
  onCloseMobile: () => void;
}

interface FlatSessionEntry {
  session: WorkspaceSessionItem;
  projectId: string;
  projectName: string;
}

export const WorkspaceSidebar: React.FC<WorkspaceSidebarProps> = ({
  groups,
  selectedProjectId,
  activeSessionKey,
  open,
  theme,
  onToggleTheme,
  onSelectSession,
  onNewSession,
  onRenameSession,
  onDeleteSession,
  onOpenAppSettings,
  onBackToMap,
  onCloseMobile,
}) => {
  const [filterProjectId, setFilterProjectId] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editingKey) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [editingKey]);

  // 작업한(대화 세션이 1개 이상 존재하는) 프로젝트만 카테고리 필터로 노출
  const workedProjects = useMemo(
    () =>
      groups
        .filter((g) => g.sessions.length > 0)
        .map((g) => ({
          id: g.project.id,
          name: g.project.name,
          count: g.sessions.length,
        })),
    [groups],
  );

  // 선택된 필터 프로젝트에 더 이상 세션이 없으면 전체로 복귀
  const effectiveFilterId =
    filterProjectId && workedProjects.some((p) => p.id === filterProjectId) ? filterProjectId : null;

  // 전체 실제 대화 세션을 최신순으로 평탄화해 표시 (프로젝트 전체 트리는 노출하지 않음)
  const allEntries = useMemo<FlatSessionEntry[]>(() => {
    const list: FlatSessionEntry[] = [];
    for (const g of groups) {
      for (const session of g.sessions) {
        list.push({
          session,
          projectId: g.project.id,
          projectName: g.project.name,
        });
      }
    }
    return list.sort((a, b) => b.session.updatedAt.localeCompare(a.session.updatedAt));
  }, [groups]);

  const visibleEntries = useMemo(
    () => (effectiveFilterId ? allEntries.filter((e) => e.projectId === effectiveFilterId) : allEntries),
    [allEntries, effectiveFilterId],
  );

  if (!open) return null;

  const startRename = (session: WorkspaceSessionItem) => {
    setEditingKey(session.key);
    setEditingTitle(session.title);
  };

  const commitRename = async (session: WorkspaceSessionItem) => {
    const trimmed = editingTitle.trim();
    if (!trimmed || trimmed === session.title) {
      setEditingKey(null);
      return;
    }
    setBusyKey(session.key);
    try {
      await onRenameSession(session, trimmed);
      setEditingKey(null);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelete = async (session: WorkspaceSessionItem) => {
    if (session.isExecuting) return;
    if (!window.confirm(`"${session.title}" 대화를 삭제할까요?`)) return;
    setBusyKey(session.key);
    try {
      await onDeleteSession(session);
    } finally {
      setBusyKey(null);
    }
  };

  const isDark = theme === 'dark';

  return (
    <>
      <button
        type="button"
        className="ws-side-backdrop"
        aria-label="사이드바 닫기"
        onClick={onCloseMobile}
      />

      <aside className="ws-side" aria-label="작업공간 세션 목록">
        <div className="ws-side-top">
          <button
            type="button"
            className="ws-brand"
            onClick={onBackToMap}
            title="DevAtlas 세계지도로 이동"
          >
            DevAtlas
          </button>
          <button
            type="button"
            className="ws-ib"
            aria-label="새 대화"
            title="새 대화"
            onClick={() => {
              onNewSession(effectiveFilterId ?? selectedProjectId ?? undefined);
              if (window.innerWidth <= 760) onCloseMobile();
            }}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
        </div>

        {/* 작업한 프로젝트 카테고리 필터 */}
        {workedProjects.length > 0 ? (
          <div className="ws-side-filters" role="tablist" aria-label="작업한 프로젝트 필터">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveFilterId === null}
              className={effectiveFilterId === null ? 'ws-cat on' : 'ws-cat'}
              onClick={() => setFilterProjectId(null)}
            >
              <span className="lb">전체</span>
              <span className="ct">{allEntries.length}</span>
            </button>
            {workedProjects.map((proj) => {
              const active = effectiveFilterId === proj.id;
              return (
                <button
                  key={proj.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={active ? 'ws-cat on' : 'ws-cat'}
                  onClick={() => setFilterProjectId((cur) => (cur === proj.id ? null : proj.id))}
                >
                  <span className="lb">{proj.name}</span>
                  <span className="ct">{proj.count}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* 대화 세션 목록 */}
        <div className="ws-side-scroll">
          {visibleEntries.length === 0 ? (
            <div className="ws-side-empty">아직 대화 세션이 없습니다</div>
          ) : (
            visibleEntries.map(({ session, projectName }) => {
              const isActive = session.key === activeSessionKey;
              const isEditing = editingKey === session.key;
              const isBusy = busyKey === session.key;

              if (isEditing) {
                return (
                  <div
                    key={session.key}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      height: 36,
                      padding: '0 8px 0 12px',
                    }}
                  >
                    <input
                      ref={renameInputRef}
                      type="text"
                      value={editingTitle}
                      disabled={isBusy}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitRename(session);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setEditingKey(null);
                        }
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        height: 26,
                        borderRadius: 6,
                        border: '1px solid var(--line2)',
                        background: 'var(--surface)',
                        color: 'var(--text)',
                        padding: '0 8px',
                        fontSize: 13,
                      }}
                    />
                    <button
                      type="button"
                      className="ws-sess-act"
                      aria-label="이름 저장"
                      disabled={isBusy}
                      onClick={() => void commitRename(session)}
                    >
                      <Check size={13} />
                    </button>
                    <button
                      type="button"
                      className="ws-sess-act"
                      aria-label="이름 변경 취소"
                      onClick={() => setEditingKey(null)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                );
              }

              return (
                <div key={session.key} className={isActive ? 'ws-sess-row on' : 'ws-sess-row'}>
                  <button
                    type="button"
                    className="ws-sess"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => {
                      onSelectSession(session);
                      if (window.innerWidth <= 760) onCloseMobile();
                    }}
                  >
                    <span className="ws-sess-main">
                      <span className="t">{session.title}</span>
                      {effectiveFilterId === null ? <span className="p">{projectName}</span> : null}
                    </span>
                    {session.isExecuting ? (
                      <span className="ws-spin ws-sess-badge" aria-label="실행 중" />
                    ) : session.isAwaiting ? (
                      <span className="ws-dot ws-sess-badge" aria-label="승인 대기" />
                    ) : null}
                  </button>

                  <div className="ws-sess-actions">
                    <button
                      type="button"
                      className="ws-sess-act"
                      aria-label="세션 이름 변경"
                      title="이름 변경"
                      onClick={(e) => {
                        e.stopPropagation();
                        startRename(session);
                      }}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="ws-sess-act del"
                      aria-label="세션 삭제"
                      title={session.isExecuting ? '실행 중에는 삭제할 수 없습니다' : '세션 삭제'}
                      disabled={session.isExecuting || isBusy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(session);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="ws-side-foot">
          <button
            type="button"
            className="ws-foot-btn"
            onClick={() => {
              onOpenAppSettings();
              if (window.innerWidth <= 760) onCloseMobile();
            }}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
            <span>설정</span>
          </button>

          <button
            type="button"
            className="ws-ib"
            aria-label={isDark ? '라이트 모드로 전환' : '다크 모드로 전환'}
            title={isDark ? '라이트 모드로 전환' : '다크 모드로 전환'}
            aria-pressed={isDark}
            onClick={onToggleTheme}
          >
            {isDark ? (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2.5v2" />
                <path d="M12 19.5v2" />
                <path d="M2.5 12h2" />
                <path d="M19.5 12h2" />
                <path d="m5.3 5.3 1.4 1.4" />
                <path d="m17.3 17.3 1.4 1.4" />
                <path d="m5.3 18.7 1.4-1.4" />
                <path d="m17.3 6.7 1.4-1.4" />
              </svg>
            ) : (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
              </svg>
            )}
          </button>
        </div>
      </aside>
    </>
  );
};
