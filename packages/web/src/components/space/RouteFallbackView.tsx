import React from 'react';
import { ArrowLeft, Compass, FolderX } from 'lucide-react';

interface RouteFallbackViewProps {
  kind: 'not_found' | 'project_not_found';
  path?: string | null;
  projectRef?: string | null;
  onGoHome: () => void;
}

/**
 * 잘못된 URL 또는 삭제·미존재 프로젝트 URL 직접 접근 시 표시하는 안전한 복구 화면.
 * 기존 DevAtlas 다크/라이트 토큰을 그대로 사용하며, 브라우저 뒤로가기를 방해하지 않는다.
 */
export const RouteFallbackView: React.FC<RouteFallbackViewProps> = ({
  kind,
  path,
  projectRef,
  onGoHome,
}) => {
  const isProject = kind === 'project_not_found';

  return (
    <div className="flex h-full w-full items-center justify-center bg-[var(--bg)] p-6 text-[var(--fg)]">
      <div className="panel flex w-full max-w-[440px] flex-col items-center gap-4 px-6 py-8 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--bg-2)] text-[var(--fg-2)]">
          {isProject ? <FolderX size={22} /> : <Compass size={22} />}
        </div>

        <div className="space-y-1.5">
          <h1 className="m-0 text-[18px] font-semibold tracking-[-0.01em] text-[var(--fg)]">
            {isProject ? '프로젝트를 찾을 수 없습니다' : '페이지를 찾을 수 없습니다'}
          </h1>
          <p className="m-0 text-[13px] leading-relaxed text-[var(--fg-2)]">
            {isProject
              ? '요청한 프로젝트가 삭제되었거나 올바르지 않은 식별자입니다.'
              : '요청한 URL 경로가 DevAtlas에 존재하지 않습니다.'}
          </p>
        </div>

        {(projectRef || path) ? (
          <code className="max-w-full truncate rounded-md border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 font-mono text-[12px] text-[var(--fg-3)]">
            {isProject ? projectRef : path}
          </code>
        ) : null}

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            className="btn lg"
            onClick={() => {
              if (window.history.length > 1) window.history.back();
              else onGoHome();
            }}
          >
            <ArrowLeft size={14} />
            이전 화면
          </button>
          <button type="button" className="btn pri lg" onClick={onGoHome}>
            세계지도로 이동
          </button>
        </div>
      </div>
    </div>
  );
};
