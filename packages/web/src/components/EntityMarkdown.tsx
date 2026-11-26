import { normalizePosixPath } from '@devatlas/shared';
import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BookOpen, Code2, Lightbulb } from 'lucide-react';
import { useWorkspaceStore } from '../stores/workspace';

interface EntityMarkdownProps {
  content: string;
  categoryLookup?: Map<string, string>;
  unavailableCodeKeys?: ReadonlySet<string>;
}

/**
 * 마크다운 본문 내 `[[file:...]]`, `[[symbol:...]]`, `[[category:...]]`, `[[knowledge:...]]`, `[[wiki:...]]`
 * 참조를 인터랙티브 버튼 링크로 변환해 3D 그래프·위키·지식 간 즉시 이동을 지원한다.
 */
export const EntityMarkdown: React.FC<EntityMarkdownProps> = ({ content, categoryLookup, unavailableCodeKeys }) => {
  const jumpToCodeNode = useWorkspaceStore((s) => s.jumpToCodeNode);
  const jumpToWikiPage = useWorkspaceStore((s) => s.jumpToWikiPage);
  const jumpToKnowledge = useWorkspaceStore((s) => s.jumpToKnowledge);

  const jumpToWorkSession=useWorkspaceStore(s=>s.jumpToWorkSession);

  // `[[kind:target|label]]`를 커스텀 스킴 마크다운 링크로 전처리
  const transformed = content.replace(
    /\[\[(category|dir|file|symbol|knowledge|wiki|session):([^\]|]+)(?:\|([^\]]+))?\]\]/g,
    (_m, kind: string, target: string, label?: string) => {
      const cleanTarget = target.trim();
      const display = (label?.trim() || cleanTarget).replace(/\[|\]/g, '');
      return `[${display}](devatlas-ref://${kind}/${encodeURIComponent(cleanTarget)})`;
    },
  );

  return (
    <div className="prose prose-invert max-w-none text-sm leading-relaxed text-[var(--text-primary)] [&_code]:rounded [&_code]:bg-[var(--bg-elevated)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-xs [&_h1]:text-lg [&_h1]:font-bold [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:text-sm [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--border-strong)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--text-secondary)]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => url}
        components={{
          a: ({ href, children }) => {
            if (href?.startsWith('devatlas-ref://')) {
              const rest = href.slice('devatlas-ref://'.length);
              const slashIdx = rest.indexOf('/');
              const kind = rest.slice(0, slashIdx);
              const target = decodeURIComponent(rest.slice(slashIdx + 1));

              if(kind==='session')return <button type="button" className="underline text-emerald-200" onClick={()=>jumpToWorkSession(target)}>{children}</button>;
              if (kind === 'knowledge') {
                return (
                  <button
                    type="button"
                    onClick={() => jumpToKnowledge(target)}
                    className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                  >
                    <Lightbulb className="h-3 w-3" />
                    {children}
                  </button>
                );
              }
              if (kind === 'wiki') {
                return (
                  <button
                    type="button"
                    onClick={() => jumpToWikiPage(target)}
                    className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-purple-500/40 bg-purple-500/15 px-1.5 py-0.5 text-xs font-medium text-purple-200 hover:bg-purple-500/25 cursor-pointer"
                  >
                    <BookOpen className="h-3 w-3" />
                    {children}
                  </button>
                );
              }

              const separator = kind === 'symbol' ? target.indexOf('#') : -1;
              const canonicalKey = separator > 0
                ? `${kind}:${normalizePosixPath(target.slice(0, separator))}${target.slice(separator)}`
                : `${kind}:${normalizePosixPath(target)}`;
              if (unavailableCodeKeys?.has(canonicalKey)) {
                return <span className="text-amber-300" title="최신 분석에 없는 코드 근거">{children} (코드 삭제)</span>;
              }
              const catKey = categoryLookup?.get(canonicalKey);
              return (
                <button
                  type="button"
                  onClick={() => jumpToCodeNode(canonicalKey, catKey)}
                  className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-xs font-mono text-sky-200 hover:bg-sky-500/25 cursor-pointer"
                >
                  <Code2 className="h-3 w-3" />
                  {children}
                </button>
              );
            }

            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="text-[var(--accent)] underline hover:opacity-80"
              >
                {children}
              </a>
            );
          },
        }}
      >
        {transformed}
      </ReactMarkdown>
    </div>
  );
};
