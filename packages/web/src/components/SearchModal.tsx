import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, Code2, Lightbulb, Search, X } from 'lucide-react';
import { api } from '../api/client';
import { useWorkspaceStore } from '../stores/workspace';

interface SearchModalProps {
  projectSlug: string;
}

export const SearchModal: React.FC<SearchModalProps> = ({ projectSlug }) => {
  const open = useWorkspaceStore((s) => s.searchModalOpen);
  const setOpen = useWorkspaceStore((s) => s.setSearchModalOpen);
  const jumpToCodeNode = useWorkspaceStore((s) => s.jumpToCodeNode);
  const jumpToWikiPage = useWorkspaceStore((s) => s.jumpToWikiPage);
  const jumpToKnowledge = useWorkspaceStore((s) => s.jumpToKnowledge);

  const jumpToWorkSession=useWorkspaceStore(s=>s.jumpToWorkSession);

  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  const { data, isFetching } = useQuery({
    queryKey: ['unified-search', projectSlug, query],
    queryFn: () => api.search(projectSlug, query),
    enabled: open && query.trim().length > 0,
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-16 backdrop-blur-sm"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-3 py-2.5">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="코드 심볼, LLM 위키, 개발 지식 통합 검색..."
            className="flex-1 bg-transparent text-sm outline-none"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {!query.trim() && (
            <p className="p-4 text-center text-xs text-[var(--text-muted)]">
              파일명, 함수명, 위키 제목, 기술적 의사결정 키워드를 입력하세요.
            </p>
          )}
          {isFetching && (
            <p className="p-4 text-center text-xs text-[var(--text-muted)]">검색 중...</p>
          )}
          {query.trim() && !isFetching && (data?.results.length ?? 0) === 0 && (
            <p className="p-4 text-center text-xs text-[var(--text-muted)]">검색 결과가 없습니다.</p>
          )}
          <div className="space-y-1">
            {(data?.results ?? []).map((r) => (
              <button
                key={`${r.entityType}:${r.entityId}`}
                type="button"
                onClick={() => {
                  if(r.entityType==='work_session'){jumpToWorkSession(r.entityId);return;}
                  if (r.entityType === 'code_node') jumpToCodeNode(r.entityId);
                  else if (r.entityType === 'wiki_page') jumpToWikiPage(r.entityId);
                  else jumpToKnowledge(r.entityId);
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                {r.entityType === 'code_node' && <Code2 className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />}
                {r.entityType === 'wiki_page' && <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-purple-400" />}
                {r.entityType === 'knowledge' && <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {r.title}
                    <span className="ml-2 text-[10px] text-[var(--text-muted)]">{r.projectName} · {r.sessionName??'프로젝트 자료'} · {r.knowledgeType??r.entityType}</span>
                  </div>
                  <div className="truncate text-[11px] text-[var(--text-secondary)]">{r.snippet}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
