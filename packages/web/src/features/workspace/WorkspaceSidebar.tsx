import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Check,
  ChevronRight,
  Folder,
  Pencil,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatRelativeTime,
  type WorkspaceProjectGroup,
  type WorkspaceSessionItem,
  type WorkspaceVisualStatus,
} from './workspace-session-model';

interface WorkspaceSidebarProps {
  groups: WorkspaceProjectGroup[];
  selectedProjectId: string | null;
  activeSessionKey: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectSession: (session: WorkspaceSessionItem) => void;
  onNewSession: (projectId?: string) => void;
  onRenameSession: (session: WorkspaceSessionItem, nextTitle: string) => Promise<void>;
  onDeleteSession: (session: WorkspaceSessionItem) => Promise<void>;
  onOpenRoleSettings: () => void;
  onOpenAppSettings: () => void;
  onBackToMap: () => void;
  onBackToHeadquarters: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const COLLAPSED_STORAGE_KEY = 'devatlas.ws.collapsedProjects.v1';

function loadCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function dotClassForStatus(status: WorkspaceVisualStatus): string {
  switch (status) {
    case 'running':
      return 'bg-[var(--info)] ws-dot-pulse';
    case 'awaiting':
      return 'bg-[var(--warn)]';
    case 'completed':
      return 'bg-[var(--ok)]';
    case 'failed':
      return 'bg-[var(--err)]';
    case 'cancelled':
      return 'bg-[var(--fg-3)]';
    default:
      return 'bg-[var(--line-2)]';
  }
}

export const WorkspaceSidebar: React.FC<WorkspaceSidebarProps> = ({
  groups,
  selectedProjectId,
  activeSessionKey,
  searchQuery,
  onSearchChange,
  onSelectSession,
  onNewSession,
  onRenameSession,
  onDeleteSession,
  onOpenRoleSettings,
  onOpenAppSettings,
  onBackToMap,
  onBackToHeadquarters,
  mobileOpen,
  onCloseMobile,
}) => {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => loadCollapsed());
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

  const toggleProject = (projectId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      try {
        localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  };

  const startRename = (session: WorkspaceSessionItem) => {
    setEditingKey(session.key);
    setEditingTitle(session.title);
  };

  const commitRename = async (session: WorkspaceSessionItem) => {
    const trimmed = editingTitle.trim();
    setEditingKey(null);
    if (!trimmed || trimmed === session.title) return;
    setBusyKey(session.key);
    try {
      await onRenameSession(session, trimmed);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelete = async (session: WorkspaceSessionItem) => {
    if (session.isExecuting) return;
    const confirmed = window.confirm(`"${session.title}" 세션을 삭제할까요?`);
    if (!confirmed) return;
    setBusyKey(session.key);
    try {
      await onDeleteSession(session);
    } finally {
      setBusyKey(null);
    }
  };

  const sidebarContent = (
    <aside
      aria-label="작업공간 세션 목록"
      className="flex h-full w-[268px] shrink-0 flex-col border-r border-[var(--line)] bg-[var(--ws-sidebar-bg)] text-[var(--fg)] select-none"
    >
      {/* 상단 복귀 헤더 */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-1 px-2.5 pt-[env(safe-area-inset-top)]">
        <button
          type="button"
          onClick={onBackToMap}
          className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg)]"
          title="DevAtlas 세계지도로 돌아가기"
        >
          <ArrowLeft size={14} />
          <span>DevAtlas</span>
        </button>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onBackToHeadquarters}
            className="flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] text-[var(--fg-3)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg)]"
            title="3D 중앙본부 오피스 보기"
          >
            <Building2 size={13} />
            <span>본부</span>
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="사이드바 닫기"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg)] md:hidden"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* 새 작업 + 검색 */}
      <div className="space-y-2 px-2.5 pb-2.5">
        <button
          type="button"
          onClick={() => {
            onNewSession(selectedProjectId ?? undefined);
            onCloseMobile();
          }}
          className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-[var(--line-2)] bg-[var(--bg-1)] px-3 text-[13px] font-medium text-[var(--fg)] transition-colors hover:bg-[var(--bg-2)]"
        >
          <Plus size={15} className="text-[var(--fg-2)]" />
          <span>새 작업</span>
        </button>

        <div className="flex h-8 items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-[var(--fg-3)] focus-within:border-[var(--line-2)]">
          <Search size={13} className="shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="세션 또는 프로젝트 검색"
            className="w-full min-w-0 border-0 bg-transparent text-[12px] text-[var(--fg)] placeholder:text-[var(--fg-3)] focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="검색 지우기"
              className="cursor-pointer text-[var(--fg-3)] hover:text-[var(--fg)]"
            >
              <X size={12} />
            </button>
          ) : null}
        </div>
      </div>

      {/* 프로젝트별 세션 트리 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {groups.length === 0 ? (
          <div className="px-3 py-8 text-center text-[12px] text-[var(--fg-3)]">
            {searchQuery ? '검색 결과가 없습니다.' : '등록된 프로젝트가 없습니다.'}
          </div>
        ) : (
          <div className="space-y-1">
            {groups.map(({ project, sessions, activeCount }) => {
              const isSearching = Boolean(searchQuery.trim());
              const isCollapsed = !isSearching && collapsed.has(project.id);
              const isSelectedProject = selectedProjectId === project.id;

              return (
                <div key={project.id}>
                  <div className="group flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-[var(--bg-2)]/70">
                    <button
                      type="button"
                      onClick={() => toggleProject(project.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                    >
                      <ChevronRight
                        size={13}
                        className={`shrink-0 text-[var(--fg-3)] transition-transform duration-150 ${isCollapsed ? '' : 'rotate-90'}`}
                      />
                      <Folder
                        size={13}
                        className={`shrink-0 ${isSelectedProject ? 'text-[var(--accent)]' : 'text-[var(--fg-3)]'}`}
                      />
                      <span className="truncate text-[12px] font-semibold text-[var(--fg-2)] group-hover:text-[var(--fg)]">
                        {project.name}
                      </span>
                      {activeCount > 0 ? (
                        <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--info-bg)] px-1 text-[10px] font-semibold text-[var(--info)]">
                          {activeCount}
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onNewSession(project.id);
                        onCloseMobile();
                      }}
                      title={`${project.name}에 새 작업`}
                      aria-label={`${project.name}에 새 작업`}
                      className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--fg-3)] opacity-0 transition-opacity hover:bg-[var(--bg-3)] hover:text-[var(--fg)] group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Plus size={12} />
                    </button>
                  </div>

                  {!isCollapsed ? (
                    <div className="mt-0.5 space-y-0.5 pl-3">
                      {sessions.length === 0 ? (
                        <div className="px-3 py-1 text-[11.5px] text-[var(--fg-3)]/80">세션 없음</div>
                      ) : (
                        sessions.map((session) => {
                          const isActive = activeSessionKey === session.key;
                          const isEditing = editingKey === session.key;
                          const isBusy = busyKey === session.key;

                          return (
                            <div
                              key={session.key}
                              className={`ws-session-row group relative flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors ${
                                isActive
                                  ? 'bg-[var(--bg-3)] text-[var(--fg)]'
                                  : 'text-[var(--fg-2)] hover:bg-[var(--bg-2)] hover:text-[var(--fg)]'
                              } ${isBusy ? 'opacity-60' : ''}`}
                            >
                              <span
                                className={`h-[7px] w-[7px] shrink-0 rounded-full ${dotClassForStatus(session.status)}`}
                                title={session.statusLabel}
                              />
                              {isEditing ? (
                                <form
                                  className="flex min-w-0 flex-1 items-center gap-1"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void commitRename(session);
                                  }}
                                >
                                  <input
                                    ref={renameInputRef}
                                    type="text"
                                    value={editingTitle}
                                    onChange={(e) => setEditingTitle(e.target.value)}
                                    onBlur={() => void commitRename(session)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') {
                                        e.stopPropagation();
                                        setEditingKey(null);
                                      }
                                    }}
                                    className="h-6 min-w-0 flex-1 rounded border border-[var(--accent)] bg-[var(--bg)] px-1.5 text-[12px] text-[var(--fg)] focus:outline-none"
                                  />
                                  <button
                                    type="submit"
                                    aria-label="이름 저장"
                                    className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--ok)] hover:bg-[var(--bg-2)]"
                                  >
                                    <Check size={12} />
                                  </button>
                                </form>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onSelectSession(session);
                                      onCloseMobile();
                                    }}
                                    className="flex min-w-0 flex-1 cursor-pointer flex-col text-left"
                                  >
                                    <span className="truncate text-[12.5px] font-medium leading-snug">
                                      {session.title}
                                    </span>
                                    <span className="flex items-center gap-1.5 text-[11px] text-[var(--fg-3)]">
                                      <span className="truncate">{session.toolLabel}</span>
                                      <span>·</span>
                                      <span className="shrink-0">{formatRelativeTime(session.updatedAt)}</span>
                                    </span>
                                  </button>
                                  <div className="ws-row-actions flex shrink-0 items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        startRename(session);
                                      }}
                                      title="이름 변경"
                                      aria-label="세션 이름 변경"
                                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--fg-3)] hover:bg-[var(--bg-1)] hover:text-[var(--fg)]"
                                    >
                                      <Pencil size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={session.isExecuting}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleDelete(session);
                                      }}
                                      title={session.isExecuting ? '실행 중인 세션은 중단 후 삭제할 수 있습니다' : '세션 삭제'}
                                      aria-label="세션 삭제"
                                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--fg-3)] hover:bg-[var(--bg-1)] hover:text-[var(--err)] disabled:cursor-not-allowed disabled:opacity-35"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 하단 설정 트리거 */}
      <div className="shrink-0 border-t border-[var(--line)] p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onOpenRoleSettings();
              onCloseMobile();
            }}
            className="flex h-8 flex-1 cursor-pointer items-center gap-2 rounded-md px-2.5 text-[12px] font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg)]"
          >
            <SlidersHorizontal size={13} />
            <span className="truncate">역할 · 모델 설정</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenAppSettings();
              onCloseMobile();
            }}
            title="DevAtlas 설정"
            aria-label="DevAtlas 설정"
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg)]"
          >
            <Settings size={14} />
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* 데스크톱 고정 사이드바 */}
      <div className="hidden h-full md:block">{sidebarContent}</div>

      {/* 모바일 슬라이드오버 드로어 */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <button
            type="button"
            aria-label="사이드바 닫기"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
          />
          <div className="relative z-10 h-full shadow-2xl">{sidebarContent}</div>
        </div>
      ) : null}
    </>
  );
};
