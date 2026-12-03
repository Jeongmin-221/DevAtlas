import React from 'react';
import type { WorkspaceSessionItem } from './workspace-session-model';

interface WorkspaceTopBarProps {
  projectName: string;
  session: WorkspaceSessionItem | null;
  onToggleSidebar: () => void;
  onClose?: () => void;
}

export const WorkspaceTopBar: React.FC<WorkspaceTopBarProps> = ({
  projectName,
  session,
  onToggleSidebar,
  onClose,
}) => {
  return (
    <header className="ws-head">
      <div className="ws-head-left">
        <button
          type="button"
          className="ws-ib"
          aria-label="사이드바 열기·닫기"
          title="사이드바"
          onClick={onToggleSidebar}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="M9 4v16" />
          </svg>
        </button>

        <div className="ws-crumb">
          <span className="p">{projectName || 'DevAtlas'}</span>
          <span className="sep" aria-hidden="true">
            /
          </span>
          <h1 className="s">{session ? session.title : '새 대화'}</h1>
        </div>
      </div>

      {onClose ? (
        <button
          type="button"
          className="ws-ib"
          onClick={onClose}
          aria-label="작업 지시 팝업 닫기"
          title="닫기 (Esc)"
        >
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
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      ) : null}
    </header>
  );
};
