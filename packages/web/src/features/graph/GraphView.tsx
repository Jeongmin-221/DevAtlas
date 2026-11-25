import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box,
  ChevronDown,
  ChevronRight,
  Crosshair,
  FolderTree,
  Layers,
  ListTree,
  Minimize2,
  Maximize2,
  RefreshCw,
} from 'lucide-react';
import type { CodeEdgeKind } from '@devatlas/shared';
import { api } from '../../api/client';
import { useWorkspaceStore } from '../../stores/workspace';
import {
  computeVisible3DGraph,
  isAuxiliaryNode,
  type GraphDesignVariant,
  type PositionedNode,
} from './layout';
import { ThreeGraphCanvas } from './ThreeGraphCanvas';
import { CodeWorldCanvas } from '../code-world/CodeWorldCanvas';
import { buildCodeWorldModel, hydratePersistedCodeWorld } from '../code-world/world-model';

interface GraphViewProps {
  projectSlug: string;
}

type VisualizationStyle = GraphDesignVariant | 'code_world';

const DESIGN_VARIANTS: Array<{ id: VisualizationStyle; label: string; desc: string }> = [
  { id: 'legacy', label: '기존 디자인', desc: '기본 다면체 + 참조 격자' },
  { id: 'cosmic', label: 'A안 · 우주형', desc: '단순 구체 + 별자리형 카테고리' },
  { id: 'architecture', label: 'B안 · 아키텍처형', desc: '직육면체 + 독립 공간 구획' },
  { id: 'cluster', label: 'C안 · 클러스터형', desc: '반투명 3D 영역 + 내/외부 관계 구분' },
  { id: 'code_world', label: 'Code World', desc: 'MiniPoly 로우폴리 세계·국가·도시·건물 + 도서관' },
];

const EDGE_KIND_OPTIONS: Array<{ kind: CodeEdgeKind; label: string; colorClass: string }> = [
  { kind: 'imports', label: 'Imports', colorClass: 'text-sky-300 border-sky-500/40 bg-sky-500/10' },
  { kind: 'calls', label: 'Calls', colorClass: 'text-amber-300 border-amber-500/40 bg-amber-500/10' },
  { kind: 'extends', label: 'Extends', colorClass: 'text-purple-300 border-purple-500/40 bg-purple-500/10' },
  { kind: 'exports', label: 'Exports', colorClass: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
];

export const GraphView: React.FC<GraphViewProps> = ({ projectSlug }) => {
  const queryClient = useQueryClient();
  const selectedNodeKey = useWorkspaceStore((s) => s.selectedNodeKey);
  const focusedNodeKey = useWorkspaceStore((s) => s.focusedNodeKey);
  const expandedCategories = useWorkspaceStore((s) => s.expandedCategories);
  const expandedFiles = useWorkspaceStore((s) => s.expandedFiles);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const setFocusedNode = useWorkspaceStore((s) => s.setFocusedNode);
  const toggleCategory = useWorkspaceStore((s) => s.toggleCategory);
  const setExpandedCategories = useWorkspaceStore((s) => s.setExpandedCategories);
  const toggleFile = useWorkspaceStore((s) => s.toggleFile);
  const setExpandedFiles = useWorkspaceStore((s) => s.setExpandedFiles);
  const jumpToWikiPage = useWorkspaceStore((s) => s.jumpToWikiPage);
  const startWikiForNode = useWorkspaceStore((s) => s.startWikiForNode);

  const [displayMode, setDisplayMode] = useState<'3d' | 'tree'>('3d');
  const [designVariant, setDesignVariant] = useState<VisualizationStyle>('legacy');
  const [showAuxiliary, setShowAuxiliary] = useState<boolean>(false);
  const [focusHops, setFocusHops] = useState<number>(1);
  const [allowedKinds, setAllowedKinds] = useState<CodeEdgeKind[]>([
    'imports',
    'calls',
    'extends',
    'implements',
    'exports',
  ]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['graph', projectSlug],
    queryFn: () => api.analysis.getGraph(projectSlug),
  });

  const { data: wikiData } = useQuery({
    queryKey: ['wiki', projectSlug],
    queryFn: () => api.wiki.list(projectSlug),
  });

  const { data: persistedWorldData } = useQuery({
    queryKey: ['code-world', projectSlug],
    queryFn: () => api.analysis.getCodeWorld(projectSlug),
    enabled: designVariant === 'code_world',
  });

  const regenerateWorldMutation = useMutation({
    mutationFn: () => api.analysis.regenerateCodeWorld(projectSlug),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['code-world', projectSlug] });
    },
  });

  const analyzeMutation = useMutation({
    mutationFn: () => api.analysis.triggerSync(projectSlug),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['graph', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['code-world', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['wiki', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['knowledge', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const graph = data?.graph ?? null;

  const graph3d = useMemo(() => {
    if (!graph) return null;
    return computeVisible3DGraph(graph, {
      expandedCategories: new Set(expandedCategories),
      expandedFiles: new Set(expandedFiles),
      allowedEdgeKinds: new Set(allowedKinds),
      designVariant: designVariant === 'code_world' ? 'legacy' : designVariant,
      showAuxiliary,
    });
  }, [graph, expandedCategories, expandedFiles, allowedKinds, designVariant, showAuxiliary]);

  const codeWorld = useMemo(() => {
    if (!graph || designVariant !== 'code_world') return null;
    if (persistedWorldData?.world) {
      return hydratePersistedCodeWorld(persistedWorldData.world, graph, wikiData?.pages ?? [], {
        allowedEdgeKinds: new Set(allowedKinds),
        showAuxiliary,
      });
    }
    return buildCodeWorldModel(graph, wikiData?.pages ?? [], {
      allowedEdgeKinds: new Set(allowedKinds),
      showAuxiliary,
    });
  }, [graph, persistedWorldData, wikiData, allowedKinds, showAuxiliary, designVariant]);

  const categories = useMemo(() => {
    if (!graph) return [];
    const visibleCatKeys = new Set(
      graph.nodes
        .filter((n) => n.kind === 'file' && (showAuxiliary || !isAuxiliaryNode(n)))
        .map((n) => n.categoryKey),
    );
    return graph.nodes.filter((n) => n.kind === 'category' && visibleCatKeys.has(n.canonicalKey));
  }, [graph, showAuxiliary]);

  const toggleEdgeKind = (kind: CodeEdgeKind) => {
    setAllowedKinds((prev) =>
      prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind],
    );
  };

  const handleToggleExpandNode = (node: PositionedNode) => {
    if (node.kind === 'category') {
      toggleCategory(node.key);
    } else if (node.kind === 'file') {
      toggleFile(node.key);
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
        코드베이스 그래프를 불러오는 중...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-rose-300">
        그래프 조회 오류: {error instanceof Error ? error.message : String(error)}
      </div>
    );
  }

  if (!graph || !graph3d) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <Box className="h-12 w-12 text-sky-400/70" />
        <div>
          <h2 className="text-base font-semibold">아직 정적 코드 분석 스냅샷이 없습니다</h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            정적 분석을 실행하면 3D 인터랙티브 노드 그래프와 LLM 위키의 검증된 사실(Fact) 블록이 자동 생성됩니다.
          </p>
        </div>
        <button
          type="button"
          onClick={() => analyzeMutation.mutate()}
          disabled={analyzeMutation.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${analyzeMutation.isPending ? 'animate-spin' : ''}`} />
          {analyzeMutation.isPending ? '정적 코드 분석 중...' : '정적 코드 분석 시작'}
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* 상단 그래프 컨트롤 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => analyzeMutation.mutate()}
            disabled={analyzeMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${analyzeMutation.isPending ? 'animate-spin' : ''}`} />
            {analyzeMutation.isPending ? '분석 중...' : '재분석'}
          </button>

          <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setDisplayMode('3d')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 cursor-pointer ${
                displayMode === '3d' ? 'bg-[var(--bg-elevated)] text-sky-300' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Box className="h-3.5 w-3.5" /> 3D 그래프
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('tree')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 cursor-pointer ${
                displayMode === 'tree' ? 'bg-[var(--bg-elevated)] text-sky-300' : 'text-[var(--text-secondary)]'
              }`}
            >
              <ListTree className="h-3.5 w-3.5" /> 구조 트리
            </button>
          </div>

          <button
            type="button"
            onClick={() => setExpandedCategories(categories.map((c) => c.canonicalKey))}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" /> 모두 펼치기
          </button>
          <button
            type="button"
            onClick={() => {
              setExpandedCategories([]);
              setExpandedFiles([]);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Minimize2 className="h-3.5 w-3.5" /> 모두 접기
          </button>

          <button
            type="button"
            onClick={() => setShowAuxiliary((prev) => !prev)}
            title="테스트 코드, 개발 스크립트, 빌드 및 설정 파일 표시 여부"
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs cursor-pointer ${
              showAuxiliary
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            보조 코드/설정{graph3d.auxiliaryHiddenCount > 0 && !showAuxiliary ? ` (+${graph3d.auxiliaryHiddenCount})` : ''}
          </button>
        </div>

        {/* 임시 시안 비교 스위처 (기존 디자인 / A안 / B안 / C안) */}
        {displayMode === '3d' && (
          <div className="inline-flex flex-wrap items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5 text-[11px]">
            {DESIGN_VARIANTS.map((v) => (
              <button
                key={v.id}
                type="button"
                title={v.desc}
                onClick={() => setDesignVariant(v.id)}
                className={`rounded px-2 py-1 font-medium cursor-pointer transition ${
                  designVariant === v.id
                    ? 'bg-sky-600/80 text-white'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-white'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {EDGE_KIND_OPTIONS.map((opt) => {
            const active = allowedKinds.includes(opt.kind);
            return (
              <button
                key={opt.kind}
                type="button"
                onClick={() => toggleEdgeKind(opt.kind)}
                className={`rounded border px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                  active ? opt.colorClass : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}

          {focusedNodeKey && (
            <div className="ml-1 inline-flex items-center gap-1 rounded-md border border-sky-500/50 bg-sky-500/15 px-2 py-0.5 text-xs text-sky-200">
              <Crosshair className="h-3 w-3" />
              <span>집중 탐색</span>
              <select
                value={focusHops}
                onChange={(e) => setFocusHops(Number(e.target.value))}
                className="bg-transparent text-xs outline-none"
              >
                <option value={1} className="bg-slate-900">1-hop</option>
                <option value={2} className="bg-slate-900">2-hop</option>
              </select>
              <button
                type="button"
                onClick={() => setFocusedNode(null)}
                className="ml-1 text-sky-300 underline hover:text-white cursor-pointer"
              >
                해제
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 카테고리 빠른 펼치기/접기 바 */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-1.5">
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--text-muted)]">
          <Layers className="h-3.5 w-3.5" /> 카테고리 ({categories.length}):
        </span>
        {categories.map((cat) => {
          const isExp = expandedCategories.includes(cat.canonicalKey);
          return (
            <button
              key={cat.canonicalKey}
              type="button"
              onClick={() => toggleCategory(cat.canonicalKey)}
              className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium cursor-pointer transition ${
                isExp
                  ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {isExp ? '▾ ' : '▸ '}
              {cat.name}
            </button>
          );
        })}
        <span className="ml-auto shrink-0 text-[11px] text-[var(--text-muted)]">
          파일 {graph.snapshot.fileCount} · 노드 {graph.snapshot.nodeCount} · 엣지 {graph.snapshot.edgeCount}
        </span>
      </div>

      {/* 메인 3D 캔버스 또는 모바일/저전력 경량 구조 트리 */}
      <div className="relative flex-1 overflow-hidden">
        {displayMode === '3d' ? (
          designVariant === 'code_world' && codeWorld ? (
            <CodeWorldCanvas
              world={codeWorld}
              selectedNodeKey={selectedNodeKey}
              onSelectNode={selectNode}
              onOpenWikiPage={jumpToWikiPage}
              onStartNewWiki={startWikiForNode}
              onRegenerateWorld={() => regenerateWorldMutation.mutate()}
              isRegenerating={regenerateWorldMutation.isPending}
            />
          ) : (
            <ThreeGraphCanvas
              graph3d={graph3d}
              designVariant={designVariant === 'code_world' ? 'legacy' : designVariant}
              selectedNodeKey={selectedNodeKey}
              focusedNodeKey={focusedNodeKey}
              focusHops={focusHops}
              onSelectNode={selectNode}
              onToggleExpand={handleToggleExpandNode}
            />
          )
        ) : (
          <div className="h-full overflow-y-auto p-4">
            <div className="mx-auto max-w-4xl space-y-3">
              {categories.map((cat) => {
                const isExp = expandedCategories.includes(cat.canonicalKey);
                const catFiles = graph.nodes.filter(
                  (n) =>
                    n.kind === 'file' &&
                    n.categoryKey === cat.canonicalKey &&
                    (showAuxiliary || !isAuxiliaryNode(n)),
                );
                return (
                  <div
                    key={cat.canonicalKey}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                  >
                    <button
                      type="button"
                      onClick={() => toggleCategory(cat.canonicalKey)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        {isExp ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        <FolderTree className="h-4 w-4 text-sky-400" />
                        {cat.name}
                      </span>
                      <span className="text-xs text-[var(--text-muted)]">{catFiles.length}개 파일</span>
                    </button>

                    {isExp && (
                      <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                        {catFiles.map((file) => {
                          const symbols = graph.nodes.filter(
                            (n) =>
                              ['class', 'interface', 'function', 'method'].includes(n.kind) &&
                              n.filePath === file.filePath,
                          );
                          return (
                            <div key={file.canonicalKey} className="px-4 py-2">
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => selectNode(file.canonicalKey)}
                                  className={`text-left font-mono text-xs hover:text-sky-300 cursor-pointer ${
                                    selectedNodeKey === file.canonicalKey
                                      ? 'font-semibold text-sky-300'
                                      : 'text-[var(--text-primary)]'
                                  }`}
                                >
                                  {file.filePath}
                                </button>
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  {file.language} · 심볼 {symbols.length}
                                </span>
                              </div>
                              {symbols.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {symbols.slice(0, 14).map((sym) => (
                                    <button
                                      key={sym.canonicalKey}
                                      type="button"
                                      onClick={() => selectNode(sym.canonicalKey)}
                                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)] hover:border-sky-500/50 hover:text-sky-200 cursor-pointer"
                                    >
                                      {sym.kind}: {sym.name}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
