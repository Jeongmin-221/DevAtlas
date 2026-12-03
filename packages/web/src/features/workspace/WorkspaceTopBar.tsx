import React from 'react';
import { Menu, X } from 'lucide-react';
import type { WorkspaceSessionItem, WorkspaceVisualStatus } from './workspace-session-model';

interface WorkspaceTopBarProps {
  projectName: string;
  session: WorkspaceSessionItem | null;
  onOpenMobileSidebar: () => void;
  onClose?: () => void;
}

function statusPillClasses(status: WorkspaceVisualStatus): string {
  switch (status) {
    case 'running':
      return 'bg-[var(--info-bg)] text-[var(--info)]';
    case 'awaiting':
      return 'bg-[var(--warn-bg)] text-[var(--warn)]';
    case 'completed':
      return 'bg-[var(--ok-bg)] text-[var(--ok)]';
    case 'failed':
      return 'bg-[var(--err-bg)] text-[var(--err)]';
    default:
      return 'bg-[var(--bg-2)] text-[var(--fg-2)]';
  }
}

export const WorkspaceTopBar: React.FC<WorkspaceTopBarProps> = ({
  projectName,
  session,
  onOpenMobileSidebar,
  onClose,
}) => {
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--ws-main-bg)] px-3 sm:px-5 pt-[env(safe-area-inset-top)]">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label="세션 목록 열기"
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--fg-2)] hover:bg-[var(--bg-2)] hover:text-[var(--fg)] md:hidden"
        >
          <Menu size={17} />
        </button>

        <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
          <span className="shrink-0 font-medium text-[var(--fg-3)]">{projectName || '프로젝트'}</span>
          <span className="text-[var(--fg-3)]/60">/</span>
          <h1 className="m-0 truncate text-[13.5px] font-semibold text-[var(--fg)]">
            {session ? session.title : '새 작업'}
          </h1>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {session?.modelLabel ? (
          <span className="hidden max-w-[240px] truncate font-mono text-[11.5px] text-[var(--fg-3)] lg:inline">
            {session.modelLabel}
          </span>
        ) : null}
        {session ? (
          <span
            className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium ${statusPillClasses(session.status)}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full bg-current ${session.status === 'running' ? 'ws-dot-pulse' : ''}`}
            />
            {session.statusLabel}
          </span>
        ) : null}
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="작업 지시 팝업 닫기"
            title="닫기 (Esc)"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg)]"
          >
            <X size={16} />
          </button>
        ) : null}
      </div>
    </header>
  );
};
