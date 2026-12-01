import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Box, ChevronDown, ChevronRight, Clock4, FolderTree, ListTree, Moon, MoreHorizontal, RefreshCw, Route, Search, Sun, Sunset } from 'lucide-react';
import type { CodeEdgeKind } from '@devatlas/shared';
import { api } from '../../api/client';
import { SelectionCard } from '../../components/space/SelectionCard';
import {
  isEditableEventTarget,
  isPlainEscapeEvent,
  resolveGraphViewEscapeAction,
} from '../../components/space/escape-navigation';
import { LibraryIcon, RELATION_COLORS, useIsMobile } from '../../components/space/primitives';
import { useWorkspaceStore } from '../../stores/workspace';
import { CodeWorldCanvas, setCardPosition, type GovernmentInfo } from '../code-world/CodeWorldCanvas';
import { readStoredTimeOfDayMode, TIME_OF_DAY_STORAGE_KEY, type TimeOfDayMode } from '../code-world/world-environment';
import { PLANET_BIOMES } from '../solar-system/solar-model';
import { buildCodeWorldModel, defaultShowAuxiliary, hydratePersistedCodeWorld, isAuxiliaryNode } from '../code-world/world-model';

interface GraphViewProps {
  projectSlug: string;
  groupAnchor?: string;
}

const EDGE_KIND_OPTIONS: Array<{ kind: CodeEdgeKind; label: string }> = [
  { kind: 'imports', label: 'imports' },
  { kind: 'calls', label: 'calls' },
  { kind: 'extends', label: 'extends' },
  { kind: 'implements', label: 'implements' },
  { kind: 'exports', label: 'exports' },
];

const WIKI_ORDER = ['overview', 'architecture', 'feature', 'module', 'decision', 'convention', 'history'];
const NODE_CARD_WIDTH = 300;

/**
 * Code World — 프로젝트 내부 공간.
 * 상시 크롬: 브레드크럼(캔버스) · 하단 도크(보기 전환·관계 필터·공간 내 검색·재분석) · 줌.
 * 선택했을 때만 SelectionCard가 요소 옆에 나타난다.
 */
export const GraphView: React.FC<GraphViewProps> = ({ projectSlug, groupAnchor }) => {
  const queryClient = useQueryClient();
  const selectedNodeKey = useWorkspaceStore((s) => s.selectedNodeKey);
  const expandedCategories = useWorkspaceStore((s) => s.expandedCategories);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const toggleCategory = useWorkspaceStore((s) => s.toggleCategory);
  const setExpandedCategories = useWorkspaceStore((s) => s.setExpandedCategories);
  const jumpToWikiPage = useWorkspaceStore((s) => s.jumpToWikiPage);
  const startWikiForNode = useWorkspaceStore((s) => s.startWikiForNode);
  const setActiveView = useWorkspaceStore((s) => s.setActiveView);
  const setSearchOpen = useWorkspaceStore((s) => s.setSearchModalOpen);
  const activeView = useWorkspaceStore((s) => s.activeView);
  const openProjectLibrary = useWorkspaceStore((s) => s.openProjectLibrary);
  const openProjectGroup = useWorkspaceStore((s) => s.openProjectGroup);
  const mobile = useIsMobile();
  const goBack = useCallback(
    () => (groupAnchor ? openProjectGroup(groupAnchor) : setActiveView('solar')),
    [groupAnchor, openProjectGroup, setActiveView],
  );

  const [displayMode, setDisplayMode] = useState<'world' | 'tree'>('world');
  const [auxiliaryPreference, setAuxiliaryPreference] = useState<boolean | null>(null);
  const [animateTraffic, setAnimateTraffic] = useState<boolean>(true);
  const [popover, setPopover] = useState<'relations' | 'more' | 'time' | null>(null);
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDayMode>(readStoredTimeOfDayMode);
  const changeTimeOfDay = (mode: TimeOfDayMode) => {
    setTimeOfDay(mode);
    try {
      window.localStorage.setItem(TIME_OF_DAY_STORAGE_KEY, mode);
    } catch {
      /* 저장 실패는 무시 */
    }
  };
  const selectionCard = useRef<HTMLDivElement | null>(null);
  const [allowedKinds, setAllowedKinds] = useState<CodeEdgeKind[]>(['imports', 'calls', 'extends', 'implements', 'exports']);

  const { data, isLoading, error } = useQuery({
    queryKey: ['graph', projectSlug],
    queryFn: () => api.analysis.getGraph(projectSlug),
  });
  const { data: wikiData, isLoading: wikiLoading } = useQuery({ queryKey: ['wiki', projectSlug], queryFn: () => api.wiki.list(projectSlug) });
  const { data: persistedWorldData, isLoading: layoutLoading } = useQuery({
    queryKey: ['code-world', projectSlug],
    queryFn: () => api.analysis.getCodeWorld(projectSlug),
  });
  const { data: solarData } = useQuery({ queryKey: ['solar-system'], queryFn: () => api.solarSystem.get() });

  const planet = solarData?.planets.find((p) => p.project.slug === projectSlug) ?? null;
  const groupPlanet = groupAnchor ? solarData?.planets.find((p) => p.project.slug === groupAnchor) : undefined;
  const planetBiome = useMemo(
    () => PLANET_BIOMES[((groupPlanet ?? planet)?.biomeIndex ?? 0) % PLANET_BIOMES.length]!,
    [groupPlanet, planet],
  );

  const regenerateWorldMutation = useMutation({
    mutationFn: () => api.analysis.regenerateCodeWorld(projectSlug),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['code-world', projectSlug] }),
  });

  const analyzeMutation = useMutation({
    mutationFn: () => api.analysis.triggerSync(projectSlug),
    onSuccess: () => {
      for (const key of ['graph', 'code-world', 'wiki', 'knowledge', 'node-inspect', 'file-preview']) {
        void queryClient.invalidateQueries({ queryKey: [key, projectSlug] });
      }
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
    },
  });

  const graph = data?.graph ?? null;
  const worldLoading = layoutLoading || wikiLoading;
  const showAuxiliary = auxiliaryPreference ?? Boolean(graph && defaultShowAuxiliary(graph));

  const codeWorld = useMemo(() => {
    if (!graph || worldLoading) return null;
    const opts = { allowedEdgeKinds: new Set(allowedKinds), showAuxiliary };
    if (persistedWorldData?.world) {
      return hydratePersistedCodeWorld(persistedWorldData.world, graph, wikiData?.pages ?? [], opts);
    }
    return buildCodeWorldModel(graph, wikiData?.pages ?? [], opts);
  }, [graph, worldLoading, persistedWorldData, wikiData, allowedKinds, showAuxiliary]);

  const government: GovernmentInfo = useMemo(() => {
    const pages = [...(wikiData?.pages ?? [])].sort(
      (a, b) => WIKI_ORDER.indexOf(a.category) - WIKI_ORDER.indexOf(b.category) || a.title.localeCompare(b.title),
    );
    return {
      pageCount: pages.length,
      staleCount: pages.filter((p) => p.blocks.some((b) => b.isStale)).length,
      snapshotCommit: graph?.snapshot.gitCommit ?? null,
      pages: pages.map((p) => ({ slug: p.slug, title: p.title, category: p.category, stale: p.blocks.some((b) => b.isStale) })),
    };
  }, [wikiData, graph]);

  const categories = useMemo(() => {
    if (!graph) return [];
    const visibleCatKeys = new Set(
      graph.nodes.filter((n) => n.kind === 'file' && (showAuxiliary || !isAuxiliaryNode(n))).map((n) => n.categoryKey),
    );
    return graph.nodes.filter((n) => n.kind === 'category' && visibleCatKeys.has(n.canonicalKey));
  }, [graph, showAuxiliary]);

  const toggleEdgeKind = (kind: CodeEdgeKind) =>
    setAllowedKinds((prev) => (prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind]));

  const sceneBg = 'linear-gradient(#b7c2c8, #aebbc4)';
  const canvasMounted = !isLoading && !error && Boolean(graph && codeWorld) && displayMode === 'world';

  // Esc = 팝오버 닫기 → (캔버스 미표시 상태: 선택 해제 → 이전 공간으로 복귀)
  useEffect(() => {
    if (activeView !== 'graph') return;
    const onEscape = (event: KeyboardEvent) => {
      if (!isPlainEscapeEvent(event) || isEditableEventTarget(event.target)) return;
      const action = resolveGraphViewEscapeAction({
        hasPopover: popover !== null,
        canvasHandlesEscape: canvasMounted,
        hasSelectedNode: Boolean(selectedNodeKey),
      });
      if (action === 'none') return;
      event.preventDefault();
      if (action === 'close-popover') setPopover(null);
      else if (action === 'clear-node') selectNode(null);
      else goBack();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [activeView, canvasMounted, goBack, popover, selectNode, selectedNodeKey]);

  if (isLoading || (graph && worldLoading)) {
    return (
      <div className="flex h-full items-center justify-center text-[#3d4350]" style={{ background: sceneBg }}>
        코드 세계를 불러오는 중…
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-[var(--err)]" style={{ background: 'var(--bg)' }}>
        코드 시각화 조회 오류: {error instanceof Error ? error.message : String(error)}
      </div>
    );
  }
  if (!graph || !codeWorld) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center" style={{ background: sceneBg }}>
        <div className="panel flex max-w-md flex-col items-center gap-3 p-6" style={{ boxShadow: 'var(--shadow)' }}>
          <h2 className="m-0 text-[15px] font-semibold">아직 세계가 없습니다</h2>
          <p className="muted m-0 text-[12.5px]">
            정적 분석을 실행하면 국가(카테고리) · 도시(모듈) · 건물(파일)로 된 Code World와 중앙정부 위키 Fact 블록이 생깁니다.
          </p>
          <button type="button" className="btn pri lg" onClick={() => analyzeMutation.mutate()} disabled={analyzeMutation.isPending}>
            <RefreshCw className={`h-4 w-4 ${analyzeMutation.isPending ? 'animate-spin' : ''}`} />
            {analyzeMutation.isPending ? '정적 코드 분석 중…' : '정적 코드 분석 시작'}
          </button>
          <button type="button" className="btn" onClick={() => openProjectLibrary(projectSlug)}>
            <LibraryIcon size={16} /> 프로젝트 도서관
          </button>
          <button type="button" className="btn ghost" onClick={goBack}>
            {groupAnchor ? '통합 대륙으로 돌아가기' : '세계지도로 돌아가기'}
          </button>
        </div>
      </div>
    );
  }

  const projectName = planet?.project.name ?? projectSlug;
  const showCard = Boolean(selectedNodeKey) && activeView === 'graph';
  const positionSelectionCard = (point: { x: number; y: number } | null, width: number, height: number) => {
    const card = selectionCard.current;
    if (!card) return;
    const left = point
      ? (point.x + 20 + NODE_CARD_WIDTH < width - 60 ? point.x + 20 : Math.max(14, point.x - 20 - NODE_CARD_WIDTH))
      : Math.max(14, width - NODE_CARD_WIDTH - 64);
    const top = point ? Math.max(100, Math.min(point.y - 60, height - 360)) : 100;
    setCardPosition(card, left, top);
  };

  const dock = (
    <div
      className="float absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 p-1"
      role="toolbar"
      aria-label="Code World 도구"
      onClick={(e) => e.stopPropagation()}
    >
      <button type="button" className="btn ghost ic" aria-label="프로젝트 도서관" title="프로젝트 도서관" onClick={() => openProjectLibrary(projectSlug)}>
        <LibraryIcon size={16} />
      </button>
      <div className="seg" style={{ border: 0 }}>
        <button type="button" className={displayMode === 'world' ? 'on' : ''} onClick={() => setDisplayMode('world')}>
          <Box className="h-3.5 w-3.5" /> 3D
        </button>
        <button type="button" className={displayMode === 'tree' ? 'on' : ''} onClick={() => setDisplayMode('tree')}>
          <ListTree className="h-3.5 w-3.5" /> 구조 트리
        </button>
      </div>
      <span className="h-[18px] w-px bg-[var(--line)]" />
      <div className="relative">
        <button
          type="button"
          className="btn ghost"
          style={{ height: 26 }}
          aria-expanded={popover === 'relations'}
          onClick={() => setPopover((p) => (p === 'relations' ? null : 'relations'))}
        >
          <Route className="h-3.5 w-3.5" /> 관계 {allowedKinds.length}종
        </button>
        {popover === 'relations' && (
          <div className="panel anim-card absolute bottom-10 left-1/2 flex w-56 -translate-x-1/2 flex-col gap-1 p-2.5" style={{ boxShadow: 'var(--shadow)' }}>
            <div className="sec pb-1">관계 종류 (정적 분석)</div>
            {EDGE_KIND_OPTIONS.map((opt) => {
              const on = allowedKinds.includes(opt.kind);
              return (
                <button key={opt.kind} type="button" className={`ni ${on ? '' : 'opacity-55'}`} style={{ height: 28 }} onClick={() => toggleEdgeKind(opt.kind)} aria-pressed={on}>
                  <span style={{ width: 16, borderTop: `2.5px solid ${RELATION_COLORS[opt.kind]}` }} />
                  <span className="mono flex-1 text-[var(--fg)]">{opt.label}</span>
                  <span className={`switch ${on ? 'on' : ''}`} aria-hidden="true">
                    <i />
                  </span>
                </button>
              );
            })}
            <div className="mt-1 border-t border-[var(--line)] pt-1.5">
              <button type="button" className="ni" style={{ height: 28 }} onClick={() => setAuxiliaryPreference(!showAuxiliary)} aria-pressed={showAuxiliary}>
                <span className="flex-1 text-[var(--fg)]">
                  보조 코드 · 설정 파일
                  {codeWorld.auxiliaryHiddenCount > 0 && !showAuxiliary ? <span className="dim"> (+{codeWorld.auxiliaryHiddenCount})</span> : null}
                </span>
                <span className={`switch ${showAuxiliary ? 'on' : ''}`} aria-hidden="true">
                  <i />
                </span>
              </button>
              <button type="button" className="ni" style={{ height: 28 }} onClick={() => setAnimateTraffic((v) => !v)} aria-pressed={animateTraffic}>
                <span className="flex-1 text-[var(--fg)]">교통 애니메이션</span>
                <span className={`switch ${animateTraffic ? 'on' : ''}`} aria-hidden="true">
                  <i />
                </span>
              </button>
            </div>
            <div className="dim pt-1 text-[11px]">
              국가 {codeWorld.countries.length} · 파일 {graph.snapshot.fileCount} · 관계 {graph.snapshot.edgeCount}
            </div>
          </div>
        )}
      </div>
      <div className="relative">
        <button
          type="button"
          className="btn ghost"
          style={{ height: 26 }}
          aria-label={`시간대: ${TIME_OPTIONS.find((o) => o.mode === timeOfDay)?.label}`}
          aria-expanded={popover === 'time'}
          title="낮과 밤"
          onClick={() => setPopover((p) => (p === 'time' ? null : 'time'))}
        >
          {React.createElement(TIME_OPTIONS.find((o) => o.mode === timeOfDay)?.icon ?? Clock4, { className: 'h-3.5 w-3.5' })}
          {!mobile && TIME_OPTIONS.find((o) => o.mode === timeOfDay)?.label}
        </button>
        {popover === 'time' && (
          <div className="panel anim-card absolute bottom-10 left-1/2 flex w-48 -translate-x-1/2 flex-col gap-0.5 p-1.5" style={{ boxShadow: 'var(--shadow)' }} role="radiogroup" aria-label="시간대">
            {TIME_OPTIONS.map((o) => (
              <button
                key={o.mode}
                type="button"
                role="radio"
                aria-label={o.label}
                aria-checked={timeOfDay === o.mode}
                className={`ni ${timeOfDay === o.mode ? 'on' : ''}`}
                style={{ height: mobile ? 40 : 30 }}
                onClick={() => {
                  changeTimeOfDay(o.mode);
                  setPopover(null);
                }}
              >
                {React.createElement(o.icon, { className: 'h-3.5 w-3.5' })}
                <span className="flex-1 text-[var(--fg)]">{o.label}</span>
                {o.hint && <span className="dim text-[11.5px]">{o.hint}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
      <button type="button" className="btn ghost" style={{ height: 26 }} onClick={() => setSearchOpen(true)} aria-label="코드 검색 (Ctrl K)" title="코드 검색">
        <Search className="h-3.5 w-3.5" />
        <span className="kbd">/</span>
      </button>
      <button
        type="button"
        className="btn ghost ic"
        style={{ height: 26 }}
        aria-label="재분석"
        title={graph.snapshot.gitCommit ? `재분석 — 현재 스냅샷 ${graph.snapshot.gitCommit.slice(0, 7)}` : '재분석'}
        onClick={() => analyzeMutation.mutate()}
        disabled={analyzeMutation.isPending}
      >
        <RefreshCw className={`h-3.5 w-3.5 ${analyzeMutation.isPending ? 'animate-spin' : ''}`} />
      </button>
      <div className="relative">
        <button
          type="button"
          className="btn ghost ic"
          style={{ height: 26 }}
          aria-label="더 보기"
          aria-expanded={popover === 'more'}
          onClick={() => setPopover((p) => (p === 'more' ? null : 'more'))}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
        {popover === 'more' && (
          <div className="panel anim-card absolute bottom-10 right-0 flex w-64 flex-col gap-1.5 p-2.5" style={{ boxShadow: 'var(--shadow)' }}>
            <button
              type="button"
              className="ni"
              disabled={regenerateWorldMutation.isPending}
              onClick={() => {
                setPopover(null);
                if (window.confirm('보존된 도시 배치를 새 시드로 완전히 재생성할까요? (일반 재분석에서는 기존 도시가 유지·성장합니다)')) {
                  regenerateWorldMutation.mutate();
                }
              }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${regenerateWorldMutation.isPending ? 'animate-spin' : ''}`} />
              <span className="flex-1 text-[var(--fg)]">세계 재생성</span>
            </button>
            <p className="dim m-0 px-2 text-[11px]">명시적 전체 재생성만 도시 형태를 바꿉니다.</p>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="relative h-full overflow-hidden" style={{ background: sceneBg }} onClick={() => popover && setPopover(null)}>
      {displayMode === 'world' ? (
        <CodeWorldCanvas
          world={codeWorld}
          solarOverview={solarData}
          continentSlug={groupAnchor ?? projectSlug}
          planetBiome={planetBiome}
          projectName={projectName}
          projectColor={planetBiome.land}
          government={government}
          selectedNodeKey={selectedNodeKey}
          onSelectNode={selectNode}
          onOpenWikiPage={jumpToWikiPage}
          onStartNewWiki={startWikiForNode}
          onBackToSolarSystem={goBack}
          backLabel={groupAnchor ? '통합 대륙' : undefined}
          animateTraffic={animateTraffic}
          timeOfDay={timeOfDay}
          onSelectionAnchor={mobile ? undefined : positionSelectionCard}
          hideChrome={activeView === 'wiki'}
          escapeDisabled={activeView !== 'graph' || popover !== null}
        />
      ) : (
        <div className="h-full overflow-y-auto bg-[var(--bg)] px-4 pb-28" style={{ paddingTop: mobile ? 110 : 100 }}>
          <div className="mx-auto flex max-w-4xl flex-col gap-2">
            <div className="flex items-center gap-2">
              {groupAnchor && <button type="button" className="btn ghost" onClick={goBack}>통합 대륙</button>}
              <span className="sec flex-1">
                {projectName} · 구조 트리 — 국가 {categories.length}
              </span>
              <button type="button" className="btn ghost" onClick={() => setExpandedCategories(categories.map((c) => c.canonicalKey))}>
                모두 펼치기
              </button>
              <button type="button" className="btn ghost" onClick={() => setExpandedCategories([])}>
                모두 접기
              </button>
            </div>
            {categories.map((cat) => {
              const isExp = expandedCategories.includes(cat.canonicalKey);
              const catFiles = graph.nodes.filter(
                (n) => n.kind === 'file' && n.categoryKey === cat.canonicalKey && (showAuxiliary || !isAuxiliaryNode(n)),
              );
              return (
                <div key={cat.canonicalKey} className="panel">
                  <button
                    type="button"
                    onClick={() => toggleCategory(cat.canonicalKey)}
                    className="row w-full cursor-pointer border-x-0 border-t-0 bg-transparent text-left text-[var(--fg)] hover:bg-[var(--bg-2)]"
                    style={{ borderBottom: isExp ? undefined : 0 }}
                    aria-expanded={isExp}
                  >
                    {isExp ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    <FolderTree className="h-4 w-4 text-[var(--fg-3)]" />
                    <span className="mono flex-1 font-semibold">{cat.name}</span>
                    <span className="dim text-xs">파일 {catFiles.length}</span>
                  </button>
                  {isExp &&
                    catFiles.map((file) => {
                      const symbols = graph.nodes.filter(
                        (n) => ['class', 'interface', 'function', 'method'].includes(n.kind) && n.filePath === file.filePath,
                      );
                      const sel = selectedNodeKey === file.canonicalKey;
                      return (
                        <div key={file.canonicalKey} className="flex flex-col gap-1.5 border-b border-[var(--line)] px-3.5 py-2 last:border-b-0">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => selectNode(file.canonicalKey)}
                              className="mono min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-[12px]"
                              style={{ color: sel ? 'var(--accent)' : 'var(--fg)', fontWeight: sel ? 600 : 400 }}
                            >
                              {file.filePath}
                            </button>
                            <span className="dim text-[11px]">
                              {file.language} · 심볼 {symbols.length}
                            </span>
                          </div>
                          {symbols.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {symbols.slice(0, 14).map((sym) => (
                                <button key={sym.canonicalKey} type="button" className="code-link" onClick={() => selectNode(sym.canonicalKey)}>
                                  {sym.kind}: {sym.name}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeView === 'graph' &&
        (mobile ? (
          <div className="seg absolute right-3 z-20" style={{ top: 'calc(62px + env(safe-area-inset-top))' }}>
            <button type="button" className={displayMode === 'world' ? 'on' : ''} style={{ height: 30 }} onClick={() => setDisplayMode('world')}>
              3D
            </button>
            <button type="button" className={displayMode === 'tree' ? 'on' : ''} style={{ height: 30 }} onClick={() => setDisplayMode('tree')}>
              트리
            </button>
          </div>
        ) : (
          dock
        ))}

      {showCard && selectedNodeKey && !mobile && (
        <div
          key={`${displayMode}:${selectedNodeKey}`}
          ref={selectionCard}
          className="panel anim-card absolute z-30 overflow-y-auto p-3.5"
          style={{ left: `max(14px, calc(100% - ${NODE_CARD_WIDTH + 64}px))`, top: 100, width: NODE_CARD_WIDTH, maxHeight: '60vh', boxShadow: 'var(--shadow)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <SelectionCard projectSlug={projectSlug} nodeKey={selectedNodeKey} world={codeWorld} onClose={() => selectNode(null)} />
        </div>
      )}
      {showCard && selectedNodeKey && mobile && (
        <section
          aria-label="선택 상세"
          className="anim-sheet absolute inset-x-0 bottom-0 z-40 overflow-y-auto border-t border-[var(--line)] bg-[var(--bg-1)] px-[18px] pt-2.5"
          style={{ maxHeight: '62%', borderRadius: '16px 16px 0 0', boxShadow: '0 -8px 30px rgba(0,0,0,.35)', paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}
        >
          <div className="sheet-grab" style={{ marginTop: 0, marginBottom: 10 }} />
          <SelectionCard projectSlug={projectSlug} nodeKey={selectedNodeKey} world={codeWorld} large onClose={() => selectNode(null)} />
        </section>
      )}
    </div>
  );
};

const TIME_OPTIONS: Array<{ mode: TimeOfDayMode; label: string; hint?: string; icon: typeof Sun }> = [
  { mode: 'auto', label: '자동', hint: '5분 주기', icon: Clock4 },
  { mode: 'day', label: '낮', icon: Sun },
  { mode: 'sunset', label: '노을', icon: Sunset },
  { mode: 'night', label: '밤', icon: Moon },
];
