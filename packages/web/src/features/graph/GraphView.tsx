import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  FolderTree,
  Globe,
  ListTree,
  Maximize2,
  Minimize2,
  RefreshCw,
} from 'lucide-react';
import type { CodeEdgeKind } from '@devatlas/shared';
import { api } from '../../api/client';
import { useWorkspaceStore } from '../../stores/workspace';
import { CodeWorldCanvas } from '../code-world/CodeWorldCanvas';
import { PLANET_BIOMES } from '../solar-system/solar-model';
import {
  buildCodeWorldModel,
  hydratePersistedCodeWorld,
  isAuxiliaryNode,
} from '../code-world/world-model';

interface GraphViewProps {
  projectSlug: string;
}

const EDGE_KIND_OPTIONS: Array<{ kind: CodeEdgeKind; label: string; colorClass: string }> = [
  { kind: 'imports', label: 'Imports', colorClass: 'text-sky-300 border-sky-500/40 bg-sky-500/10' },
  { kind: 'calls', label: 'Calls', colorClass: 'text-amber-300 border-amber-500/40 bg-amber-500/10' },
  { kind: 'extends', label: 'Extends', colorClass: 'text-purple-300 border-purple-500/40 bg-purple-500/10' },
  { kind: 'exports', label: 'Exports', colorClass: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
];

export const GraphView: React.FC<GraphViewProps> = ({ projectSlug }) => {
  const queryClient = useQueryClient();
  const selectedNodeKey = useWorkspaceStore((s) => s.selectedNodeKey);
  const expandedCategories = useWorkspaceStore((s) => s.expandedCategories);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const toggleCategory = useWorkspaceStore((s) => s.toggleCategory);
  const setExpandedCategories = useWorkspaceStore((s) => s.setExpandedCategories);
  const jumpToWikiPage = useWorkspaceStore((s) => s.jumpToWikiPage);
  const startWikiForNode = useWorkspaceStore((s) => s.startWikiForNode);
  const setActiveView = useWorkspaceStore((s) => s.setActiveView);

  const [displayMode, setDisplayMode] = useState<'world' | 'tree'>('world');
  const [showAuxiliary, setShowAuxiliary] = useState<boolean>(false);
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
  });

  const { data: solarData } = useQuery({
    queryKey: ['solar-system'],
    queryFn: () => api.solarSystem.get(),
  });

  const planetBiome = useMemo(() => {
    const planet = solarData?.planets.find((p) => p.project.slug === projectSlug);
    if (!planet) return PLANET_BIOMES[0]!;
    return PLANET_BIOMES[planet.biomeIndex % PLANET_BIOMES.length]!;
  }, [solarData, projectSlug]);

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
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
    },
  });

  const graph = data?.graph ?? null;

  const codeWorld = useMemo(() => {
    if (!graph) return null;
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
  }, [graph, persistedWorldData, wikiData, allowedKinds, showAuxiliary]);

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

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
        코드베이스 세계를 불러오는 중...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-rose-300">
        코드 시각화 조회 오류: {error instanceof Error ? error.message : String(error)}
      </div>
    );
  }

  if (!graph || !codeWorld) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <Globe className="h-12 w-12 text-sky-400/70" />
        <div>
          <h2 className="text-base font-semibold">아직 정적 코드 분석 스냅샷이 없습니다</h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            정적 분석을 실행하면 로우폴리 Code World와 개발 지식 자동 수집, LLM 위키 Fact 블록이 생성됩니다.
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
      {/* 상단 Code World / 구조 트리 컨트롤 바 */}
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
              onClick={() => setDisplayMode('world')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 cursor-pointer ${
                displayMode === 'world' ? 'bg-[var(--bg-elevated)] text-sky-300 font-medium' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Globe className="h-3.5 w-3.5" /> Code World
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('tree')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 cursor-pointer ${
                displayMode === 'tree' ? 'bg-[var(--bg-elevated)] text-sky-300 font-medium' : 'text-[var(--text-secondary)]'
              }`}
            >
              <ListTree className="h-3.5 w-3.5" /> 구조 트리
            </button>
          </div>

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
            보조 코드/설정{codeWorld.auxiliaryHiddenCount > 0 && !showAuxiliary ? ` (+${codeWorld.auxiliaryHiddenCount})` : ''}
          </button>

          {displayMode === 'tree' && (
            <>
              <button
                type="button"
                onClick={() => setExpandedCategories(categories.map((c) => c.canonicalKey))}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" /> 모두 펼치기
              </button>
              <button
                type="button"
                onClick={() => setExpandedCategories([])}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Minimize2 className="h-3.5 w-3.5" /> 모두 접기
              </button>
            </>
          )}
        </div>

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
          <span className="ml-1 hidden text-[11px] text-[var(--text-muted)] lg:inline">
            국가 {codeWorld.countries.length} · 파일 {graph.snapshot.fileCount} · 관계 {graph.snapshot.edgeCount}
          </span>
        </div>
      </div>

      {/* 메인 Code World 3D 뷰 또는 모바일/저전력 경량 구조 트리 */}
      <div className="relative flex-1 overflow-hidden">
        {displayMode === 'world' ? (
          <CodeWorldCanvas
            world={codeWorld}
            planetBiome={planetBiome}
            selectedNodeKey={selectedNodeKey}
            onSelectNode={selectNode}
            onOpenWikiPage={jumpToWikiPage}
            onStartNewWiki={startWikiForNode}
            onBackToSolarSystem={() => setActiveView('solar')}
            onRegenerateWorld={() => regenerateWorldMutation.mutate()}
            isRegenerating={regenerateWorldMutation.isPending}
          />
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
