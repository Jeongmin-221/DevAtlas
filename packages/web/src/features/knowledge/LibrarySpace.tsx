import React, { useEffect, useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { ArrowLeft, Box, ChevronDown, Layers, List, Plus, Search } from 'lucide-react';
import type { KnowledgeItem, KnowledgeType } from '@devatlas/shared';
import { api } from '../../api/client';
import { relativeTime, useIsMobile } from '../../components/space/primitives';
import { isEditableEventTarget, isPlainEscapeEvent } from '../../components/space/escape-navigation';
import { useProjectMetas, type ProjectMeta } from '../../components/space/project-meta';
import { useWorkspaceStore } from '../../stores/workspace';
import { KnowledgeDocSheet, type DocSheetState } from './KnowledgeDocSheet';
import { KnowledgeLibrary3D } from './KnowledgeLibrary3D';
import { LIBRARY_FLOOR_CONFIG, populateKnowledgeLibrary } from './knowledge-library-model';
import { KNOWLEDGE_STATUSES, KNOWLEDGE_TYPES, locateInLibrary, typeMeta } from './knowledge-meta';

/**
 * 도서관 공간 (전역) — 모든 프로젝트의 지식.
 * 지식 API는 프로젝트 범위이므로 프로젝트별 요청을 클라이언트에서 합친다(서버 변경 없음).
 * 3D 단면 5층 도서관이 기본 보기, 목록 보기는 토글.
 */
export const LibrarySpace: React.FC = () => {
  const metas = useProjectMetas();
  const mobile = useIsMobile();
  const projectFilter = useWorkspaceStore((s) => s.libraryProjectSlug);
  const setProjectFilter = useWorkspaceStore((s) => s.setLibraryProject);
  const selectedKnowledgeId = useWorkspaceStore((s) => s.selectedKnowledgeId);
  const selectKnowledge = useWorkspaceStore((s) => s.selectKnowledge);
  const pendingNewKnowledgeRef = useWorkspaceStore((s) => s.pendingNewKnowledgeRef);
  const clearPendingRefs = useWorkspaceStore((s) => s.clearPendingRefs);
  const selectedProjectSlug = useWorkspaceStore((s) => s.selectedProjectSlug);
  const returnFromLibrary = useWorkspaceStore((s) => s.returnFromLibrary);

  const [mode, setMode] = useState<'3d' | 'list'>('3d');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState<{ project: ProjectMeta | null; linkedCodeKey?: string } | null>(null);
  const [floorFilter, setFloorFilter] = useState<number | null>(null);
  const [wingFilter, setWingFilter] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<KnowledgeType | null>(null);
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectQuery, setProjectQuery] = useState('');

  const results = useQueries({
    queries: metas.list.map((m) => ({
      queryKey: ['knowledge', m.slug, 'all'],
      queryFn: () => api.knowledge.list(m.slug, { limit: 500 }),
    })),
  });
  const loading = metas.isLoading || results.some((r) => r.isLoading);

  const all = useMemo(() => {
    const out: Array<{ item: KnowledgeItem; project: ProjectMeta }> = [];
    results.forEach((r, i) => {
      const m = metas.list[i];
      if (!m || !r.data) return;
      for (const item of r.data.items) out.push({ item, project: m });
    });
    return out.sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt));
  }, [results, metas.list]);

  const projectById = useMemo(() => new Map(all.map((x) => [x.item.id, x.project])), [all]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of all) m.set(x.project.slug, (m.get(x.project.slug) ?? 0) + 1);
    return m;
  }, [all]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      all.filter(({ item, project }) => {
        if (projectFilter && project.slug !== projectFilter) return false;
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q)) ||
          item.contentMd.toLowerCase().includes(q)
        );
      }),
    [all, projectFilter, q],
  );

  const listRows = useMemo(
    () =>
      filtered.filter(({ item }) => {
        if (typeFilter && item.type !== typeFilter) return false;
        if (statusFilter && item.status !== statusFilter) return false;
        if (floorFilter || wingFilter) {
          const location = locateInLibrary(item);
          if (floorFilter && location?.floor !== floorFilter) return false;
          if (wingFilter && location?.wingId !== wingFilter) return false;
        }
        return true;
      }),
    [filtered, typeFilter, statusFilter, floorFilter, wingFilter],
  );
  const listFloors = useMemo(() => populateKnowledgeLibrary(listRows.map(({ item }) => item)), [listRows]);
  const filteredFloor = LIBRARY_FLOOR_CONFIG.find((floor) => floor.floorNumber === floorFilter);
  const selectFloor = (floor: number | null) => {
    setFloorFilter(floor);
    setWingFilter(null);
  };

  // 코드 건물의 "+ 지식 기록" → 노드 참조를 채운 새 지식
  useEffect(() => {
    if (!pendingNewKnowledgeRef) return;
    const proj = metas.bySlug.get(projectFilter ?? selectedProjectSlug ?? '') ?? null;
    setCreating({ project: proj, linkedCodeKey: pendingNewKnowledgeRef });
    clearPendingRefs();
  }, [pendingNewKnowledgeRef, clearPendingRefs, metas.bySlug, projectFilter, selectedProjectSlug]);

  const openEntry = selectedKnowledgeId ? all.find((x) => x.item.id === selectedKnowledgeId) ?? null : null;
  const sheet: DocSheetState | null = creating
    ? { mode: 'create', project: creating.project, linkedCodeKey: creating.linkedCodeKey }
    : openEntry
      ? { mode: 'view', item: openEntry.item, project: openEntry.project }
      : null;

  const startNew = () => setCreating({ project: metas.bySlug.get(projectFilter ?? '') ?? null });

  // Esc = 프로젝트 드롭다운 닫기 → (목록 모드: 이전 공간으로 복귀; 3D 모드는 KnowledgeLibrary3D에서 층 닫기 → 이전 공간)
  useEffect(() => {
    if (sheet) return;
    const onEscape = (event: KeyboardEvent) => {
      if (!isPlainEscapeEvent(event)) return;
      if (projectMenuOpen) {
        event.preventDefault();
        setProjectMenuOpen(false);
        setProjectQuery('');
        return;
      }
      if (mode !== 'list') return;
      if (isEditableEventTarget(event.target)) return;
      event.preventDefault();
      returnFromLibrary();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [mode, projectMenuOpen, returnFromLibrary, sheet]);

  const projectRows = [
    { slug: null as string | null, name: '모든 프로젝트', color: 'transparent', n: all.length },
    ...metas.list
      .map((m) => ({ slug: m.slug as string | null, name: m.name, color: m.color, n: counts.get(m.slug) ?? 0 }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)),
  ];
  const currentProject = projectRows.find((r) => r.slug === projectFilter) ?? projectRows[0]!;
  const pq = projectQuery.trim().toLowerCase();
  const visibleProjectRows = projectRows.filter((r) => !pq || r.slug === null || r.name.toLowerCase().includes(pq));

  // 프로젝트 필터: 프로젝트가 많아도 한 줄을 넘지 않는 드롭다운 + 검색
  const chips = (
    <div
      className="absolute z-30"
      style={mobile ? { left: 12, top: 'calc(62px + env(safe-area-inset-top))' } : { left: 14, top: 56 }}
    >
      <button
        type="button"
        className="lib-proj-btn"
        aria-haspopup="listbox"
        aria-expanded={projectMenuOpen}
        onClick={() => setProjectMenuOpen((v) => !v)}
        style={mobile ? { height: 40, fontSize: 14 } : undefined}
      >
        {currentProject.slug ? <span className="dot" style={{ background: currentProject.color }} /> : <Layers className="h-4 w-4 opacity-70" />}
        <span className="max-w-[220px] truncate">{currentProject.name}</span>
        <span className="dim tabular-nums">{currentProject.n}</span>
        <ChevronDown className="h-4 w-4 opacity-60" />
      </button>
      {projectMenuOpen && (
        <div className="panel anim-card absolute left-0 top-[calc(100%+6px)] flex flex-col overflow-hidden" style={{ width: mobile ? 'calc(100vw - 24px)' : 300, maxHeight: mobile ? '60vh' : 420, boxShadow: 'var(--shadow)' }}>
          {projectRows.length > 8 && (
            <label className="input" style={{ margin: 8, height: mobile ? 40 : 32 }}>
              <Search className="h-4 w-4" />
              <input
                autoFocus={!mobile}
                placeholder={`프로젝트 ${metas.list.length}개 중 찾기`}
                aria-label="프로젝트 찾기"
                value={projectQuery}
                onChange={(e) => setProjectQuery(e.target.value)}
                style={{ fontSize: mobile ? 15 : 13.5 }}
              />
            </label>
          )}
          <div role="listbox" aria-label="프로젝트 필터" className="min-h-0 flex-1 overflow-y-auto pb-1">
            {visibleProjectRows.map((c) => (
              <button
                key={c.slug ?? 'all'}
                type="button"
                role="option"
                aria-selected={projectFilter === c.slug}
                className={`ni ${projectFilter === c.slug ? 'on' : ''}`}
                style={{ height: mobile ? 44 : 34, width: '100%', paddingInline: 12, fontSize: 13.5 }}
                onClick={() => {
                  setProjectFilter(c.slug);
                  setProjectMenuOpen(false);
                  setProjectQuery('');
                }}
              >
                {c.slug ? <span className="dot" style={{ background: c.color }} /> : <Layers className="h-3.5 w-3.5 opacity-70" />}
                <span className="min-w-0 flex-1 truncate text-left">{c.name}</span>
                <span className="dim tabular-nums text-[12.5px]">{c.n}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const searchDock = (
    <div
      className="float absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 p-1"
      style={{ bottom: mobile ? 'calc(24px + env(safe-area-inset-bottom))' : 16, borderRadius: mobile ? 23 : 12, width: mobile ? 'calc(100% - 24px)' : undefined }}
    >
      <label className="input" style={{ width: mobile ? undefined : 420, flex: mobile ? 1 : undefined, height: mobile ? 44 : 38, border: 0, background: 'transparent' }}>
        <Search className="h-4 w-4" />
        <input
          placeholder={mobile ? '지식 검색' : '지식 검색 — 제목 · 태그 · 내용'}
          aria-label="도서관 검색"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ fontSize: mobile ? 15 : 14 }}
        />
      </label>
      {q && <span className="dim shrink-0 pr-1 text-[12.5px] tabular-nums">{(mode === 'list' ? listRows : filtered).length}건</span>}
      <span className="h-5 w-px bg-[var(--line)]" />
      <div className="seg" style={{ border: 0 }}>
        <button type="button" className={mode === '3d' ? 'on' : ''} aria-label="3D 도서관" onClick={() => setMode('3d')} style={mobile ? { height: 36, width: 40, justifyContent: 'center' } : undefined}>
          <Box className="h-4 w-4" /> {!mobile && '3D'}
        </button>
        <button type="button" className={mode === 'list' ? 'on' : ''} aria-label="목록 보기" onClick={() => setMode('list')} style={mobile ? { height: 36, width: 40, justifyContent: 'center' } : undefined}>
          <List className="h-4 w-4" /> {!mobile && '목록'}
        </button>
      </div>
    </div>
  );

  const filterGroup = (label: string, items: Array<{ key: string; label: string; on: boolean; onClick: () => void; color?: string; n?: number }>) => (
    <div className="flex flex-col gap-px">
      <div className="sec px-2 pb-1 pt-3">{label}</div>
      {items.map((it) => (
        <button key={it.key} type="button" className={`ni ${it.on ? 'on' : ''}`} style={{ height: 28 }} onClick={it.onClick} aria-pressed={it.on}>
          {it.color && <span className="dot" style={{ background: it.color }} />}
          <span className="min-w-0 flex-1 truncate">{it.label}</span>
          {it.n !== undefined && <span className="dim text-[11.5px]">{it.n}</span>}
        </button>
      ))}
    </div>
  );

  const listView = (
    <div className="absolute inset-0 overflow-hidden bg-[var(--bg)]" style={{ paddingTop: mobile ? 104 : 92, paddingBottom: mobile ? 90 : 70 }}>
      <div className="mx-auto flex h-full max-w-[1180px] gap-4 px-3.5">
        {!mobile && (
          <aside className="w-[230px] shrink-0 overflow-y-auto" aria-label="필터">
            {filterGroup(
              '층 · 분류',
              [{ key: 'all', label: '모든 층', on: floorFilter === null, onClick: () => selectFloor(null) }].concat(
                [...LIBRARY_FLOOR_CONFIG].reverse().map((f) => ({
                  key: f.code,
                  label: `${f.code} ${f.title}`,
                  on: floorFilter === f.floorNumber,
                  onClick: () => selectFloor(f.floorNumber),
                  color: f.accentColor,
                })),
              ),
            )}
            {filteredFloor && filterGroup('구획', [
              { key: 'all', label: '모든 구획', on: wingFilter === null, onClick: () => setWingFilter(null) },
              ...filteredFloor.wings.map((w) => ({
                key: w.id, label: w.label, color: w.color,
                on: wingFilter === w.id, onClick: () => setWingFilter(w.id),
              })),
            ])}
            {filterGroup(
              '유형',
              [{ key: 'all', label: '모든 유형', on: typeFilter === null, onClick: () => setTypeFilter(null) }].concat(
                KNOWLEDGE_TYPES.map((t) => ({ key: t.value, label: t.label, on: typeFilter === t.value, onClick: () => setTypeFilter(t.value), color: t.color })),
              ),
            )}
            {filterGroup(
              '상태',
              [{ key: 'all', label: '모든 상태', on: statusFilter === null, onClick: () => setStatusFilter(null) }].concat(
                KNOWLEDGE_STATUSES.map((st) => ({ key: st, label: st, on: statusFilter === st, onClick: () => setStatusFilter(st) })),
              ),
            )}
          </aside>
        )}
        <div className="panel flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] px-3.5 py-2">
            {mobile ? (
              <select className="field" style={{ width: 'auto' }} aria-label="층 필터" value={floorFilter ?? ''} onChange={(e) => selectFloor(e.target.value ? Number(e.target.value) : null)}>
                <option value="">모든 층</option>
                {[...LIBRARY_FLOOR_CONFIG].reverse().map((f) => (
                  <option key={f.code} value={f.floorNumber}>
                    {f.code} {f.title}
                  </option>
                ))}
              </select>
            ) : (
              <span className="sec flex-1">지식 {listRows.length}건</span>
            )}
            {mobile && filteredFloor && (
              <select className="field" style={{ width: 'auto', maxWidth: '100%' }} aria-label="구획 필터" value={wingFilter ?? ''} onChange={(e) => setWingFilter(e.target.value || null)}>
                <option value="">모든 구획</option>
                {filteredFloor.wings.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
              </select>
            )}
            {mobile && (
              <select className="field" style={{ width: 'auto' }} aria-label="자료 유형 필터" value={typeFilter ?? ''} onChange={(e) => setTypeFilter((e.target.value || null) as KnowledgeType | null)}>
                <option value="">모든 유형</option>
                {KNOWLEDGE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            )}
            <div className="flex-1" />
            <button type="button" className="btn pri" onClick={startNew} disabled={metas.list.length === 0}>
              <Plus className="h-3.5 w-3.5" /> 새 지식
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading && <p className="dim m-0 p-4 text-xs">불러오는 중…</p>}
            {!loading && listRows.length === 0 && <p className="dim m-0 p-4 text-xs">조건에 맞는 지식이 없습니다.</p>}
            {listFloors.filter((floor) => floor.totalCount > 0).map((floor) => (
              <section key={floor.floorNumber} className="border-b border-[var(--line)] px-3.5 py-3">
                <h2 className="m-0 flex items-center gap-2 text-sm font-semibold">
                  <span style={{ color: floor.accentColor }}>{floor.code}</span> {floor.title}
                  <span className="dim text-xs font-normal">{floor.totalCount}건</span>
                </h2>
                {floor.wings.filter((wing) => wing.items.length > 0).map((wing) => (
                  <div key={wing.id} className="mt-2">
                    <h3 className="dim mx-1 my-1 text-xs font-semibold">{wing.label} · {wing.items.length}건</h3>
                    {wing.items.map((item) => {
                      const project = projectById.get(item.id);
                      const type = typeMeta(item.type);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => selectKnowledge(item.id)}
                          className="block w-full cursor-pointer rounded border-0 bg-transparent px-2 py-2 text-left text-[var(--fg)] hover:bg-[var(--bg-2)]"
                        >
                          <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                            <span className="dot" style={{ background: type.color }} />
                            <span className="truncate">{item.title}</span>
                          </span>
                          {item.summary && <span className="muted mt-0.5 block line-clamp-2 text-xs">{item.summary}</span>}
                          <span className="dim mt-0.5 block text-[11.5px]">
                            {project?.name} · {type.label} · {relativeTime(item.updatedAt)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative h-full overflow-hidden" style={{ background: 'linear-gradient(#b4dbe9, #66a8c2 62%, #327e9c)' }}>
      {mode === '3d' ? (
        <KnowledgeLibrary3D
          items={filtered.map((x) => x.item)}
          selectedKnowledgeId={selectedKnowledgeId}
          onSelectKnowledge={(id) => selectKnowledge(id)}
          projectOf={(item) => projectById.get(item.id)}
          compact={mobile}
          onBack={returnFromLibrary}
          escapeDisabled={Boolean(sheet) || projectMenuOpen}
          footer={
            <>
              <button type="button" className={`btn flex-1 justify-center ${mobile ? 'tl' : ''}`} onClick={() => setMode('list')}>
                <List className="h-3.5 w-3.5" /> 목록으로 보기
              </button>
              <button type="button" className={`btn pri flex-1 justify-center ${mobile ? 'tl' : ''}`} onClick={startNew} disabled={metas.list.length === 0}>
                <Plus className="h-3.5 w-3.5" /> 새 지식
              </button>
            </>
          }
        />
      ) : (
        <>
          {listView}
          <button type="button" className="btn absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-30" onClick={returnFromLibrary}>
            <ArrowLeft size={16} /> 도서관 나가기
          </button>
        </>
      )}

      {chips}
      {searchDock}

      {!loading && all.length === 0 && mode === '3d' && (
        <div
          className="lib-empty-note absolute left-1/2 z-10 -translate-x-1/2"
          style={{ bottom: mobile ? 'calc(84px + env(safe-area-inset-bottom))' : 64 }}
        >
          아직 꽂힌 지식이 없습니다 · 분석이 개발 문서를 자동 수집하거나 새 지식으로 기록할 수 있어요
        </div>
      )}

      {sheet && (
        <KnowledgeDocSheet
          state={sheet}
          projects={metas.list}
          onClose={() => {
            setCreating(null);
            selectKnowledge(null);
          }}
          onCreated={(item) => {
            setCreating(null);
            selectKnowledge(item.id);
          }}
        />
      )}
    </div>
  );
};
