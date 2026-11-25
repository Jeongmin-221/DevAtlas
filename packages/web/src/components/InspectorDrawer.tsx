import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Code2,
  Crosshair,
  FolderOpen,
  Lightbulb,
  Plus,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useWorkspaceStore } from '../stores/workspace';

interface InspectorDrawerProps {
  projectSlug: string;
}

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({ projectSlug }) => {
  const selectedNodeKey = useWorkspaceStore((s) => s.selectedNodeKey);
  const focusedNodeKey = useWorkspaceStore((s) => s.focusedNodeKey);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const setFocusedNode = useWorkspaceStore((s) => s.setFocusedNode);
  const toggleCategory = useWorkspaceStore((s) => s.toggleCategory);
  const toggleFile = useWorkspaceStore((s) => s.toggleFile);
  const jumpToCodeNode = useWorkspaceStore((s) => s.jumpToCodeNode);
  const jumpToWikiPage = useWorkspaceStore((s) => s.jumpToWikiPage);
  const jumpToKnowledge = useWorkspaceStore((s) => s.jumpToKnowledge);
  const startKnowledgeForNode = useWorkspaceStore((s) => s.startKnowledgeForNode);
  const startWikiForNode = useWorkspaceStore((s) => s.startWikiForNode);

  const [tab, setTab] = useState<'relations' | 'code' | 'linked'>('relations');

  const { data: inspected, isLoading } = useQuery({
    queryKey: ['node-inspect', projectSlug, selectedNodeKey],
    queryFn: () => api.analysis.inspectNode(projectSlug, selectedNodeKey!),
    enabled: Boolean(selectedNodeKey),
  });

  const filePath = inspected?.node.filePath ?? null;
  const { data: preview, isLoading: previewLoading } = useQuery({
    queryKey: ['file-preview', projectSlug, filePath],
    queryFn: () => api.projects.previewFile(projectSlug, filePath!),
    enabled: Boolean(filePath) && tab === 'code',
  });

  if (!selectedNodeKey) return null;

  const node = inspected?.node;
  const isFocused = focusedNodeKey === selectedNodeKey;

  const renderHighlightedCode = () => {
    if (!filePath) {
      return (
        <p className="text-xs text-[var(--text-muted)]">
          카테고리/디렉터리 노드에는 단일 소스 파일이 없습니다. 하위 파일이나 심볼을 선택하세요.
        </p>
      );
    }
    if (previewLoading) {
      return <p className="text-xs text-[var(--text-muted)]">소스 코드를 불러오는 중...</p>;
    }
    if (!preview) {
      return <p className="text-xs text-rose-300">파일을 불러올 수 없습니다.</p>;
    }

    const lines = preview.content.split(/\r?\n/);
    const startLine = node?.startLine ?? 1;
    const endLine = node?.endLine ?? lines.length;
    const sliceStart = Math.max(0, startLine - 6);
    const sliceEnd = Math.min(lines.length, Math.max(endLine + 6, sliceStart + 80));

    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="truncate font-mono">{preview.filePath}</span>
          <span>
            L{startLine}~L{endLine} / {preview.totalLines}줄
          </span>
        </div>
        <pre className="max-h-[55vh] overflow-auto rounded-md border border-[var(--border-subtle)] bg-[#070b16] p-2 font-mono text-[11px] leading-relaxed">
          {lines.slice(sliceStart, sliceEnd).map((line, i) => {
            const lineNo = sliceStart + i + 1;
            const inRange =
              node?.kind !== 'file' && lineNo >= startLine && lineNo <= endLine;
            return (
              <div
                key={lineNo}
                className={`flex gap-2 px-1 ${inRange ? 'bg-sky-500/20 text-sky-100' : 'text-slate-300'}`}
              >
                <span className="w-8 shrink-0 select-none text-right text-slate-600">{lineNo}</span>
                <span className="whitespace-pre">{line}</span>
              </div>
            );
          })}
        </pre>
      </div>
    );
  };

  return (
    <aside className="fixed inset-x-0 bottom-14 z-30 flex max-h-[70vh] flex-col border-t border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl md:static md:inset-auto md:max-h-none md:w-96 md:shrink-0 md:border-l md:border-t-0">
      {/* 헤더 */}
      <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] p-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-sky-300">
              {node?.kind ?? 'node'}
            </span>
            {node?.language && (
              <span className="text-[11px] text-[var(--text-muted)]">{node.language}</span>
            )}
          </div>
          <h3 className="mt-1 truncate text-sm font-semibold text-[var(--text-primary)]">
            {node?.name ?? selectedNodeKey}
          </h3>
          <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">{selectedNodeKey}</p>
        </div>
        <button
          type="button"
          onClick={() => selectNode(null)}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* 빠른 액션 */}
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--border-subtle)] px-3 py-2">
        <button
          type="button"
          onClick={() => setFocusedNode(isFocused ? null : selectedNodeKey)}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs cursor-pointer ${
            isFocused
              ? 'border-sky-400 bg-sky-500/25 text-sky-100'
              : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <Crosshair className="h-3.5 w-3.5" />
          {isFocused ? '집중 해제' : '집중 탐색'}
        </button>

        {node?.kind === 'category' && (
          <button
            type="button"
            onClick={() => toggleCategory(node.canonicalKey)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <FolderOpen className="h-3.5 w-3.5" /> 펼치기/접기
          </button>
        )}

        {node?.kind === 'file' && (
          <button
            type="button"
            onClick={() => toggleFile(node.canonicalKey)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Code2 className="h-3.5 w-3.5" /> 심볼 펼치기/접기
          </button>
        )}

        <button
          type="button"
          onClick={() => startKnowledgeForNode(selectedNodeKey)}
          className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-amber-200 hover:bg-amber-500/20 cursor-pointer"
        >
          <Plus className="h-3 w-3" /> 지식 기록
        </button>

        <button
          type="button"
          onClick={() => startWikiForNode(selectedNodeKey)}
          className="inline-flex items-center gap-1 rounded-md border border-purple-500/40 bg-purple-500/10 px-2 py-1 text-xs text-purple-200 hover:bg-purple-500/20 cursor-pointer"
        >
          <Plus className="h-3 w-3" /> 위키 문서
        </button>
      </div>

      {/* 탭 선택 */}
      <div className="grid grid-cols-3 border-b border-[var(--border-subtle)] text-xs">
        <button
          type="button"
          onClick={() => setTab('relations')}
          className={`py-2 font-medium cursor-pointer ${
            tab === 'relations'
              ? 'border-b-2 border-sky-400 text-sky-300'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          연결 ({(inspected?.incomingEdges.length ?? 0) + (inspected?.outgoingEdges.length ?? 0)})
        </button>
        <button
          type="button"
          onClick={() => setTab('code')}
          className={`py-2 font-medium cursor-pointer ${
            tab === 'code'
              ? 'border-b-2 border-sky-400 text-sky-300'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          코드
        </button>
        <button
          type="button"
          onClick={() => setTab('linked')}
          className={`py-2 font-medium cursor-pointer ${
            tab === 'linked'
              ? 'border-b-2 border-sky-400 text-sky-300'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          위키·지식 (
          {(inspected?.related.wikiPages.length ?? 0) +
            (inspected?.related.knowledgeItems.length ?? 0)}
          )
        </button>
      </div>

      {/* 탭 본문 */}
      <div className="flex-1 overflow-y-auto p-3 text-xs">
        {isLoading && <p className="text-[var(--text-muted)]">상세 정보를 불러오는 중...</p>}

        {!isLoading && tab === 'relations' && inspected && (
          <div className="space-y-4">
            {node?.signature && (
              <div className="rounded bg-[var(--bg-app)] p-2 font-mono text-[11px] text-sky-200">
                {node.signature}
              </div>
            )}

            <div>
              <h4 className="mb-1.5 flex items-center gap-1 font-semibold text-[var(--text-secondary)]">
                <ArrowUpRight className="h-3.5 w-3.5 text-sky-400" />
                나가는 의존/호출 (Downstream · {inspected.outgoingEdges.filter((e) => e.kind !== 'contains').length})
              </h4>
              <div className="space-y-1">
                {inspected.outgoingEdges
                  .filter((e) => e.kind !== 'contains')
                  .map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => jumpToCodeNode(e.targetKey)}
                      className="flex w-full items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5 text-left hover:border-sky-500/50 cursor-pointer"
                    >
                      <span className="truncate font-mono text-[11px]">{e.targetKey}</span>
                      <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-sky-300">
                        {e.kind}
                      </span>
                    </button>
                  ))}
                {inspected.outgoingEdges.filter((e) => e.kind !== 'contains').length === 0 && (
                  <p className="text-[var(--text-muted)]">정적 나가는 연결이 없습니다.</p>
                )}
              </div>
            </div>

            <div>
              <h4 className="mb-1.5 flex items-center gap-1 font-semibold text-[var(--text-secondary)]">
                <ArrowDownLeft className="h-3.5 w-3.5 text-amber-400" />
                들어오는 참조/호출 (Upstream · {inspected.incomingEdges.filter((e) => e.kind !== 'contains').length})
              </h4>
              <div className="space-y-1">
                {inspected.incomingEdges
                  .filter((e) => e.kind !== 'contains')
                  .map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => jumpToCodeNode(e.sourceKey)}
                      className="flex w-full items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5 text-left hover:border-amber-500/50 cursor-pointer"
                    >
                      <span className="truncate font-mono text-[11px]">{e.sourceKey}</span>
                      <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-amber-300">
                        {e.kind}
                      </span>
                    </button>
                  ))}
                {inspected.incomingEdges.filter((e) => e.kind !== 'contains').length === 0 && (
                  <p className="text-[var(--text-muted)]">정적 들어오는 연결이 없습니다.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {!isLoading && tab === 'code' && renderHighlightedCode()}

        {!isLoading && tab === 'linked' && inspected && (
          <div className="space-y-4">
            <div>
              <h4 className="mb-1.5 flex items-center gap-1 font-semibold text-purple-300">
                <BookOpen className="h-3.5 w-3.5" /> 연결된 LLM 위키 ({inspected.related.wikiPages.length})
              </h4>
              <div className="space-y-1.5">
                {inspected.related.wikiPages.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => jumpToWikiPage(w.slug)}
                    className="flex w-full items-center justify-between rounded border border-purple-500/30 bg-purple-500/10 px-2.5 py-2 text-left hover:bg-purple-500/20 cursor-pointer"
                  >
                    <span className="font-medium text-purple-100">{w.title}</span>
                    <span className="text-[10px] uppercase text-purple-300">{w.category}</span>
                  </button>
                ))}
                {inspected.related.wikiPages.length === 0 && (
                  <p className="text-[var(--text-muted)]">연결된 위키 문서가 없습니다.</p>
                )}
              </div>
            </div>

            <div>
              <h4 className="mb-1.5 flex items-center gap-1 font-semibold text-amber-300">
                <Lightbulb className="h-3.5 w-3.5" /> 연결된 개발 지식 ({inspected.related.knowledgeItems.length})
              </h4>
              <div className="space-y-1.5">
                {inspected.related.knowledgeItems.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => jumpToKnowledge(k.id)}
                    className="flex w-full items-center justify-between rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-left hover:bg-amber-500/20 cursor-pointer"
                  >
                    <span className="font-medium text-amber-100">{k.title}</span>
                    <span className="text-[10px] uppercase text-amber-300">{k.type}</span>
                  </button>
                ))}
                {inspected.related.knowledgeItems.length === 0 && (
                  <p className="text-[var(--text-muted)]">연결된 개발 지식이 없습니다.</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
