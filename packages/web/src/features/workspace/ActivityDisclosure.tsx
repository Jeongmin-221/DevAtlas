import React, { useState } from 'react';
import { Check, ChevronRight, Copy } from 'lucide-react';
import { parseDiffSummary } from './workspace-session-model';

interface ActivityDisclosureProps {
  icon?: React.ReactNode;
  title: string;
  meta?: React.ReactNode;
  defaultOpen?: boolean;
  onToggleOpen?: (open: boolean) => void;
  children: React.ReactNode;
}

/**
 * Codex 스타일의 경량 접이식 실행 로그/파일/Diff 토글 행.
 * 기본 닫힘 상태에서 1줄 텍스트로만 표시해 대화 가독성을 해치지 않는다.
 */
export const ActivityDisclosure: React.FC<ActivityDisclosureProps> = ({
  icon,
  title,
  meta,
  defaultOpen = false,
  onToggleOpen,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    onToggleOpen?.(next);
  };

  return (
    <div className="my-1.5">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="group flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12.5px] text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg)]"
      >
        <ChevronRight
          size={14}
          className={`shrink-0 text-[var(--fg-3)] transition-transform duration-150 ${open ? 'rotate-90' : ''}`}
        />
        {icon ? <span className="shrink-0 text-[var(--fg-3)] group-hover:text-[var(--fg-2)]">{icon}</span> : null}
        <span className="shrink-0 font-medium">{title}</span>
        {meta ? (
          <span className="ml-auto min-w-0 truncate pl-2 text-right text-[11.5px] text-[var(--fg-3)]">
            {meta}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="ml-3.5 mt-1 border-l border-[var(--line)] pl-3.5 text-[12.5px]">
          {children}
        </div>
      ) : null}
    </div>
  );
};

interface DiffViewerProps {
  patch: string;
  truncated?: boolean;
  loading?: boolean;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({ patch, truncated, loading }) => {
  const [copied, setCopied] = useState(false);

  if (loading) {
    return <div className="py-2 text-[12px] text-[var(--fg-3)]">변경 패치를 불러오는 중…</div>;
  }
  if (!patch.trim()) {
    return <div className="py-2 text-[12px] text-[var(--fg-3)]">표시할 코드 변경 내용이 없습니다.</div>;
  }

  const summary = parseDiffSummary(patch);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(patch);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in non-secure contexts
    }
  };

  return (
    <div className="space-y-2 py-1">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--fg-3)]">
        <div className="flex items-center gap-2">
          <span>{summary.files.length}개 파일 변경</span>
          <span className="font-mono text-[var(--ok)]">+{summary.totalAdded}</span>
          <span className="font-mono text-[var(--err)]">-{summary.totalRemoved}</span>
          {truncated ? <span className="text-[var(--warn)]">(일부 패치 생략됨)</span> : null}
        </div>
        <button type="button" onClick={handleCopy} className="btn ghost h-6 px-2 text-[11.5px]">
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? '복사됨' : '패치 복사'}
        </button>
      </div>
      <div className="max-h-[380px] overflow-auto rounded-lg border border-[var(--line)] bg-[var(--ws-disclosure-bg)] font-mono text-[11.5px] leading-[1.55]">
        {patch.split('\n').map((line, idx) => {
          let cls = 'px-3 whitespace-pre text-[var(--fg-2)]';
          if (line.startsWith('+') && !line.startsWith('+++')) {
            cls = 'px-3 whitespace-pre bg-[var(--ws-diff-add-bg)] text-[var(--ws-diff-add-fg)]';
          } else if (line.startsWith('-') && !line.startsWith('---')) {
            cls = 'px-3 whitespace-pre bg-[var(--ws-diff-del-bg)] text-[var(--ws-diff-del-fg)]';
          } else if (line.startsWith('@@')) {
            cls = 'px-3 py-0.5 whitespace-pre text-[var(--info)] bg-[var(--bg-2)]/60';
          } else if (line.startsWith('diff --git ')) {
            cls = 'px-3 py-1 whitespace-pre font-semibold text-[var(--fg)] border-t border-[var(--line)] first:border-t-0 bg-[var(--bg-2)]/40';
          }
          return (
            <div key={idx} className={cls}>
              {line || ' '}
            </div>
          );
        })}
      </div>
    </div>
  );
};
