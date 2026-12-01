import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Box, Edit3, FileText, Lightbulb, List, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import type { WikiBlockInput, WikiCategory, WikiPage, WikiProvenance } from '@devatlas/shared';
import { api } from '../../api/client';
import { EntityMarkdown } from '../../components/EntityMarkdown';
import { GovBadge, useIsMobile } from '../../components/space/primitives';
import { isEditableEventTarget, isPlainEscapeEvent } from '../../components/space/escape-navigation';
import { useProjectMetas } from '../../components/space/project-meta';
import { useWorkspaceStore } from '../../stores/workspace';

interface WikiSheetProps {
  projectSlug: string;
}

const WIKI_CATEGORIES: Array<{ value: WikiCategory; label: string }> = [
  { value: 'overview', label: '프로젝트 개요' },
  { value: 'architecture', label: '아키텍처' },
  { value: 'feature', label: '기능별 설명' },
  { value: 'module', label: '모듈 및 파일 역할' },
  { value: 'decision', label: '기술적 의사결정' },
  { value: 'convention', label: '개발 규칙' },
  { value: 'history', label: '문제 및 작업 이력' },
];

const PROVENANCE: Record<WikiProvenance, { label: string; color: string }> = {
  static_analysis: { label: '코드 분석 사실', color: 'var(--ok)' },
  development_doc: { label: '개발 문서', color: 'var(--g4)' },
  ai_inferred: { label: 'AI 추론', color: 'var(--g1)' },
  human_verified: { label: '개발자 검증', color: 'var(--info)' },
};
const PROVENANCE_ORDER: WikiProvenance[] = ['static_analysis', 'development_doc', 'ai_inferred', 'human_verified'];

const STATUS_BADGE: Record<string, string> = { published: 's-ok', needs_review: 's-warn', draft: '' };

function categoryLabel(c: string): string {
  return WIKI_CATEGORIES.find((x) => x.value === c)?.label ?? c;
}

/**
 * 중앙정부 → LLM 위키 문서 시트.
 * Code World 위에 열리는 문서 모드(3D 연출 없음). 닫으면 같은 카메라의 Code World로 돌아간다.
 * 데이터 · 편집 · 출처 4종 · Stale 표시는 기존 위키 기능 그대로.
 */
export const WikiSheet: React.FC<WikiSheetProps> = ({ projectSlug }) => {
  const queryClient = useQueryClient();
  const selectedWikiRef = useWorkspaceStore((s) => s.selectedWikiRef);
  const selectWiki = useWorkspaceStore((s) => s.selectWiki);
  const jumpToCodeNode = useWorkspaceStore((s) => s.jumpToCodeNode);
  const jumpToKnowledge = useWorkspaceStore((s) => s.jumpToKnowledge);
  const pendingNewWikiRef = useWorkspaceStore((s) => s.pendingNewWikiRef);
  const clearPendingRefs = useWorkspaceStore((s) => s.clearPendingRefs);
  const closeWiki = useWorkspaceStore((s) => s.closeWiki);
  const mobile = useIsMobile();
  const metas = useProjectMetas();
  const projectName = metas.bySlug.get(projectSlug)?.name ?? projectSlug;

  const [editingMode, setEditingMode] = useState<'none' | 'new' | 'edit'>('none');
  const [navQuery, setNavQuery] = useState('');
  const [hidden, setHidden] = useState<Partial<Record<WikiProvenance, boolean>>>({});
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formSlug, setFormSlug] = useState('');
  const [formCategory, setFormCategory] = useState<WikiCategory>('feature');
  const [formHeading, setFormHeading] = useState('핵심 설명');
  const [formContent, setFormContent] = useState('');
  const [formProvenance, setFormProvenance] = useState<'human_verified' | 'ai_inferred' | 'development_doc'>('human_verified');
  const [formSourceKeys, setFormSourceKeys] = useState('');

  const { data: listData, isLoading } = useQuery({ queryKey: ['wiki', projectSlug], queryFn: () => api.wiki.list(projectSlug) });
  const { data: graphData } = useQuery({ queryKey: ['graph', projectSlug], queryFn: () => api.analysis.getGraph(projectSlug) });

  const categoryLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of graphData?.graph?.nodes ?? []) map.set(n.canonicalKey, n.categoryKey);
    return map;
  }, [graphData]);

  const pages = listData?.pages ?? [];
  const activeSlug =
    selectedWikiRef && pages.some((p) => p.slug === selectedWikiRef || p.id === selectedWikiRef)
      ? selectedWikiRef
      : (pages[0]?.slug ?? null);

  const { data: pageDetail } = useQuery({
    queryKey: ['wiki-detail', projectSlug, activeSlug],
    queryFn: () => api.wiki.get(projectSlug, activeSlug!),
    enabled: Boolean(activeSlug),
  });

  useEffect(() => {
    if (pendingNewWikiRef) {
      setEditingMode('new');
      setFormTitle(`${pendingNewWikiRef.replace(/^(file|symbol|category|dir):/, '')} 문서`);
      setFormSlug('');
      setFormCategory('module');
      setFormHeading('모듈 역할 및 설계 의도');
      setFormContent(`관련 코드: [[${pendingNewWikiRef}]]\n\n이 모듈의 핵심 책임과 동작 방식을 정리합니다.`);
      setFormProvenance('human_verified');
      setFormSourceKeys(pendingNewWikiRef);
      clearPendingRefs();
    }
  }, [pendingNewWikiRef, clearPendingRefs]);

  // Esc = 모바일 목차 닫기 → 편집 종료 → 시트 닫기 (이전 카메라의 Code World로 복귀)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPlainEscapeEvent(e) || isEditableEventTarget(e.target)) return;
      if (useWorkspaceStore.getState().searchModalOpen || useWorkspaceStore.getState().settingsOpen) return;
      e.preventDefault();
      if (mobileNavOpen) setMobileNavOpen(false);
      else if (editingMode !== 'none') setEditingMode('none');
      else closeWiki();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeWiki, editingMode, mobileNavOpen]);

  const syncFactsMutation = useMutation({
    mutationFn: () => api.wiki.syncFacts(projectSlug),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['wiki', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['wiki-detail', projectSlug] });
    },
  });

  const upsertMutation = useMutation({
    mutationFn: (payload: { slug?: string; category: WikiCategory; title: string; blocks: WikiBlockInput[] }) =>
      api.wiki.upsert(projectSlug, {
        slug: payload.slug || undefined,
        category: payload.category,
        title: payload.title,
        status: 'published',
        blocks: payload.blocks,
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['wiki', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['wiki-detail', projectSlug] });
      selectWiki(res.page.slug);
      setEditingMode('none');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (pageRef: string) => api.wiki.delete(projectSlug, pageRef),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['wiki', projectSlug] });
      selectWiki(null);
    },
  });

  const startNew = () => {
    setEditingMode('new');
    setFormTitle('');
    setFormSlug('');
    setFormCategory('feature');
    setFormHeading('핵심 설명');
    setFormContent('');
    setFormProvenance('human_verified');
    setFormSourceKeys('');
    setMobileNavOpen(false);
  };

  const openEditPage = (page: WikiPage) => {
    const editableBlock = page.blocks.find((b) => b.provenance !== 'static_analysis') ?? page.blocks[0];
    setEditingMode('edit');
    setFormTitle(page.title);
    setFormSlug(page.slug);
    setFormCategory(page.category);
    setFormHeading(editableBlock?.heading ?? '설명');
    setFormContent(editableBlock?.contentMd ?? '');
    setFormProvenance(
      editableBlock?.provenance === 'ai_inferred'
        ? 'ai_inferred'
        : editableBlock?.provenance === 'development_doc'
          ? 'development_doc'
          : 'human_verified',
    );
    setFormSourceKeys(editableBlock?.sourceKeys.join(', ') ?? '');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) return;
    const sourceKeys = formSourceKeys
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const existingPage = editingMode === 'edit' ? pageDetail?.page : null;
    const preservedFactBlocks: WikiBlockInput[] = existingPage
      ? existingPage.blocks
          .filter((b) => b.provenance === 'static_analysis')
          .map((b) => ({
            id: b.id,
            blockType: b.blockType,
            heading: b.heading,
            contentMd: b.contentMd,
            provenance: b.provenance,
            confidence: b.confidence,
            sourceKeys: b.sourceKeys,
          }))
      : [];
    const newBlock: WikiBlockInput = {
      blockType: formProvenance === 'ai_inferred' ? 'inference' : 'human_note',
      heading: formHeading.trim() || '설명',
      contentMd: formContent,
      provenance: formProvenance,
      confidence: formProvenance === 'ai_inferred' ? 'medium' : null,
      sourceKeys,
    };
    upsertMutation.mutate({
      slug: formSlug.trim() || undefined,
      category: formCategory,
      title: formTitle.trim(),
      blocks: [...preservedFactBlocks, newBlock],
    });
  };

  const page = pageDetail?.page ?? null;
  const blocks = page?.blocks ?? [];
  const visibleBlocks = blocks.filter((b) => !hidden[b.provenance]);
  const staleBlocks = blocks.filter((b) => b.isStale).length;
  const provCounts = PROVENANCE_ORDER.map((p) => ({ p, n: blocks.filter((b) => b.provenance === p).length }));
  const allSourceKeys = Array.from(new Set(blocks.flatMap((b) => b.sourceKeys)));
  const snapshotCommit =
    page && graphData?.graph && page.lastSyncedSnapshotId === graphData.graph.snapshot.id ? graphData.graph.snapshot.gitCommit : null;

  const q = navQuery.trim().toLowerCase();
  const nav = (
    <nav aria-label="위키 문서" className="flex flex-col gap-px">
      {WIKI_CATEGORIES.map((cat) => {
        const items = pages.filter((p) => p.category === cat.value && (!q || p.title.toLowerCase().includes(q)));
        if (q && items.length === 0) return null;
        return (
          <React.Fragment key={cat.value}>
            <div className="sec px-2 pb-1 pt-3">{cat.label}</div>
            {items.length === 0 ? (
              <span className="dim px-2 pb-1 text-xs">미작성</span>
            ) : (
              items.map((p) => {
                const on = activeSlug === p.slug || activeSlug === p.id;
                const stale = p.blocks.some((b) => b.isStale);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`ni ${on ? 'on' : ''}`}
                    style={{ height: mobile ? 44 : 28 }}
                    aria-current={on ? 'page' : undefined}
                    onClick={() => {
                      setEditingMode('none');
                      selectWiki(p.slug);
                      setMobileNavOpen(false);
                    }}
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--fg-3)]" />
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                    {stale && <span className="dot text-[var(--warn)]" style={{ width: 6, height: 6 }} title="검토 필요" />}
                  </button>
                );
              })
            )}
          </React.Fragment>
        );
      })}
      <button type="button" className="btn ghost mt-2 self-start" onClick={startNew}>
        <Plus className="h-3.5 w-3.5" /> 위키 문서 추가
      </button>
    </nav>
  );

  const editor = (
    <form onSubmit={handleSave} className="flex flex-col gap-4" aria-label={editingMode === 'new' ? '새 위키 문서' : '위키 문서 편집'}>
      <div className="flex items-center justify-between">
        <h1 className="m-0 text-[22px] font-bold tracking-[-0.02em]">{editingMode === 'new' ? '새 위키 문서' : '위키 문서 편집'}</h1>
        <button type="button" className="btn ghost" onClick={() => setEditingMode('none')}>
          취소
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">문서 제목</span>
          <input className="field" value={formTitle} onChange={(e) => setFormTitle(e.target.value)} required placeholder="예: 인증 및 Tailnet 접근 제어" />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">분류</span>
          <select className="field" value={formCategory} onChange={(e) => setFormCategory(e.target.value as WikiCategory)}>
            {WIKI_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">섹션 제목</span>
          <input className="field" value={formHeading} onChange={(e) => setFormHeading(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">출처</span>
          <select
            className="field"
            value={formProvenance}
            onChange={(e) => setFormProvenance(e.target.value as 'human_verified' | 'ai_inferred' | 'development_doc')}
          >
            <option value="human_verified">개발자 검증 (human_verified)</option>
            <option value="development_doc">개발 문서 (development_doc)</option>
            <option value="ai_inferred">AI 추론 (ai_inferred)</option>
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="dim text-xs">근거 코드 키 (쉼표 구분 · 변경 시 Stale 자동 감지)</span>
        <input
          className="field mono"
          value={formSourceKeys}
          onChange={(e) => setFormSourceKeys(e.target.value)}
          placeholder="file:packages/core/src/config.ts, symbol:packages/core/src/config.ts#loadAppConfig"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="dim text-xs">
          본문 Markdown (<code>[[file:경로]]</code> · <code>[[symbol:경로#심볼]]</code> · <code>[[knowledge:ID]]</code>)
        </span>
        <textarea className="field mono" rows={12} value={formContent} onChange={(e) => setFormContent(e.target.value)} />
      </label>
      {editingMode === 'edit' && blocks.some((b) => b.provenance === 'static_analysis') && (
        <p className="dim m-0 text-xs">코드 분석 사실(Fact) 블록은 분석 결과로만 갱신되며 편집 내용과 별도로 보존됩니다.</p>
      )}
      <div className="flex justify-end">
        <button type="submit" className="btn pri lg" disabled={upsertMutation.isPending}>
          {upsertMutation.isPending ? '저장 중…' : '위키 저장'}
        </button>
      </div>
    </form>
  );

  const article = page ? (
    <article className="flex w-full max-w-[700px] flex-col gap-[22px]" style={{ fontSize: mobile ? 15.5 : 14.5, lineHeight: 1.7 }}>
      <div className="flex flex-col gap-2">
        {!mobile && (
          <div className="dim text-xs">
            {categoryLabel(page.category)} / {page.title}
          </div>
        )}
        <div className="flex items-center gap-2.5">
          <h1 className="m-0 flex-1 font-bold tracking-[-0.02em]" style={{ fontSize: mobile ? 22 : 28, lineHeight: 1.25 }}>
            {page.title}
          </h1>
          <button type="button" className="btn" onClick={() => openEditPage(page)}>
            <Edit3 className="h-3.5 w-3.5" /> 편집
          </button>
          <button
            type="button"
            className="btn ghost ic"
            aria-label="문서 삭제"
            title="문서 삭제"
            onClick={() => {
              if (window.confirm('이 위키 문서를 삭제할까요?')) deleteMutation.mutate(page.id);
            }}
          >
            <Trash2 className="h-3.5 w-3.5 text-[var(--err)]" />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`badge ${STATUS_BADGE[page.status] ?? ''}`}>{page.status}</span>
          {snapshotCommit && (
            <span className="badge">
              스냅샷 <span className="mono">&nbsp;{snapshotCommit.slice(0, 7)}</span>
            </span>
          )}
          {staleBlocks > 0 && (
            <span className="badge s-warn">
              <AlertTriangle className="h-3 w-3" /> 검토 필요 {staleBlocks}
            </span>
          )}
          <button
            type="button"
            className="btn ghost"
            style={{ height: 24, fontSize: 12 }}
            onClick={() => syncFactsMutation.mutate()}
            disabled={syncFactsMutation.isPending}
            title="최신 코드 분석 스냅샷으로 Fact 블록 동기화"
          >
            <RefreshCw className={`h-3 w-3 ${syncFactsMutation.isPending ? 'animate-spin' : ''}`} /> Fact 블록 동기화
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="dim text-xs">출처</span>
          {PROVENANCE_ORDER.map((p) => {
            const on = !hidden[p];
            return (
              <button
                key={p}
                type="button"
                className={`chip ${on ? 'on' : ''}`}
                style={{ height: mobile ? 34 : 24 }}
                aria-pressed={on}
                onClick={() => setHidden((h) => ({ ...h, [p]: on }))}
              >
                <span className="dot" style={{ background: PROVENANCE[p].color }} />
                {PROVENANCE[p].label}
              </button>
            );
          })}
        </div>
      </div>

      {visibleBlocks.length === 0 && <p className="dim m-0">선택한 출처의 블록이 없습니다.</p>}
      {visibleBlocks.map((block) => {
        const prov = PROVENANCE[block.provenance];
        return (
          <section key={block.id} id={`blk-${block.id}`} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="m-0 flex-1 font-semibold" style={{ fontSize: mobile ? 18 : 17 }}>
                {block.heading}
              </h2>
              <span className="badge" style={{ color: prov.color, background: `color-mix(in srgb, ${prov.color} 12%, transparent)` }}>
                <span className="dot" style={{ width: 6, height: 6 }} /> {prov.label}
              </span>
            </div>
            {block.isStale && (
              <div className="flex items-center gap-2.5 rounded-lg px-3 py-2.5" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span className="flex-1 text-[13px] text-[var(--fg)]">연결된 코드가 변경되어 검토가 필요합니다</span>
                {block.provenance !== 'static_analysis' ? (
                  <button type="button" className="btn" onClick={() => openEditPage(page)}>
                    편집해서 검토
                  </button>
                ) : (
                  <button type="button" className="btn" onClick={() => syncFactsMutation.mutate()}>
                    Fact 동기화
                  </button>
                )}
              </div>
            )}
            <div className={block.provenance === 'ai_inferred' ? 'muted' : ''}>
              <EntityMarkdown content={block.contentMd} categoryLookup={categoryLookup} />
            </div>
            {(block.sourceKeys.length > 0 || block.confidence) && (
              <div className="dim flex flex-wrap items-center gap-1.5 text-[11.5px]">
                {block.sourceKeys.length > 0 && <span>근거:</span>}
                {block.sourceKeys.map((k) => (
                  <button key={k} type="button" className="code-link" onClick={() => jumpToCodeNode(k, categoryLookup.get(k))}>
                    {k.replace(/^(file|symbol|category|dir):/, '')}
                  </button>
                ))}
                {block.confidence && <span>· 신뢰도 {block.confidence}</span>}
              </div>
            )}
          </section>
        );
      })}

      {(allSourceKeys.length > 0 || (pageDetail?.related.knowledgeItems.length ?? 0) > 0) && (
        <section className="flex flex-col gap-2 border-t border-[var(--line)] pt-4">
          <div className="sec">관련 코드 · 지식</div>
          <div className="flex flex-wrap gap-1.5">
            {allSourceKeys.slice(0, 12).map((k) => (
              <button key={k} type="button" className="code-link" onClick={() => jumpToCodeNode(k, categoryLookup.get(k))}>
                {k.replace(/^(file|symbol|category|dir):/, '')}
              </button>
            ))}
            {(pageDetail?.related.knowledgeItems ?? []).map((k) => (
              <button key={k.id} type="button" className="badge cursor-pointer border-0" style={{ color: 'var(--g1)' }} onClick={() => jumpToKnowledge(k.id)}>
                <Lightbulb className="h-3 w-3" /> 도서관 › {k.title}
              </button>
            ))}
          </div>
        </section>
      )}
    </article>
  ) : (
    <div className="dim flex flex-1 items-center justify-center p-10 text-center">
      {isLoading ? '위키를 불러오는 중…' : pages.length === 0 ? '아직 위키 문서가 없습니다. 정적 분석을 실행하거나 새 문서를 작성하세요.' : '문서를 선택하세요.'}
    </div>
  );

  const rail = page ? (
    <aside className="flex w-[230px] shrink-0 flex-col gap-[22px] border-l border-[var(--line)] px-[18px] py-7" aria-label="문서 정보">
      <div>
        <div className="sec mb-2">이 문서</div>
        <div className="flex flex-col gap-1.5 text-[12.5px]">
          {blocks.map((b) => (
            <a key={b.id} href={`#blk-${b.id}`} className="muted truncate no-underline hover:text-[var(--fg)]">
              {b.heading} {b.isStale && <span className="text-[var(--warn)]">●</span>}
            </a>
          ))}
        </div>
      </div>
      <div>
        <div className="sec mb-2">블록 출처</div>
        <div className="flex h-2 overflow-hidden rounded">
          {provCounts.filter((c) => c.n > 0).map((c) => (
            <span key={c.p} style={{ flex: c.n, background: PROVENANCE[c.p].color }} />
          ))}
        </div>
        <div className="dim mt-1.5 text-[11.5px]">
          사실 {provCounts[0]!.n} · 문서 {provCounts[1]!.n} · 추론 {provCounts[2]!.n} · 검증 {provCounts[3]!.n}
        </div>
      </div>
      {allSourceKeys[0] && (
        <button
          type="button"
          className="panel flex cursor-pointer gap-2 px-3 py-2.5 text-left text-[12.5px] text-[var(--fg)] hover:bg-[var(--bg-2)]"
          onClick={() => jumpToCodeNode(allSourceKeys[0]!, categoryLookup.get(allSourceKeys[0]!))}
        >
          <Box className="h-4 w-4 shrink-0" /> 근거 건물을 Code World에서 강조
        </button>
      )}
    </aside>
  ) : null;

  if (mobile) {
    return (
      <div role="dialog" aria-label={`${projectName} 중앙정부 · LLM 위키`} className="anim-sheet absolute inset-0 z-[52] flex flex-col bg-[var(--bg)]">
        <header className="flex items-center gap-2 border-b border-[var(--line)] pl-3.5 pr-2" style={{ paddingTop: 'calc(12px + env(safe-area-inset-top))', paddingBottom: 10 }}>
          <GovBadge size={28} radius={7} />
          <div className="min-w-0 flex-1">
            <div className="dim truncate text-[11.5px]">
              {projectName} 중앙정부{page ? ` · ${categoryLabel(page.category)}` : ''}
            </div>
            <div className="truncate text-[15px] font-semibold">{editingMode !== 'none' ? '편집' : page?.title ?? 'LLM 위키'}</div>
          </div>
          <button type="button" className="btn ghost tl ic" aria-label="문서 목록" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen((v) => !v)}>
            <List className="h-5 w-5" />
          </button>
          <button type="button" className="btn ghost tl ic" aria-label="닫고 Code World로" onClick={closeWiki}>
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-28 pt-4">
          {mobileNavOpen ? (
            <>
              <label className="input mb-2" style={{ height: 44 }}>
                <Search className="h-4 w-4" />
                <input placeholder="위키 검색" aria-label="위키 검색" value={navQuery} onChange={(e) => setNavQuery(e.target.value)} />
              </label>
              {nav}
            </>
          ) : editingMode !== 'none' ? (
            editor
          ) : (
            article
          )}
        </div>
        {!mobileNavOpen && editingMode === 'none' && page && (
          <nav aria-label="연결" className="absolute inset-x-0 bottom-0 flex gap-2 border-t border-[var(--line)] bg-[var(--bg-1)] px-3 pt-2.5" style={{ paddingBottom: 'calc(14px + env(safe-area-inset-bottom))' }}>
            <button
              type="button"
              className="btn tl flex-1 justify-center"
              disabled={!allSourceKeys[0]}
              onClick={() => allSourceKeys[0] && jumpToCodeNode(allSourceKeys[0], categoryLookup.get(allSourceKeys[0]))}
            >
              <Box className="h-4 w-4" /> 근거 건물
            </button>
            <button
              type="button"
              className="btn tl flex-1 justify-center"
              disabled={(pageDetail?.related.knowledgeItems.length ?? 0) === 0}
              onClick={() => {
                const k = pageDetail?.related.knowledgeItems[0];
                if (k) jumpToKnowledge(k.id);
              }}
            >
              <Lightbulb className="h-4 w-4" /> 관련 지식
            </button>
          </nav>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        aria-hidden="true"
        className="anim-fade absolute inset-0 z-[15]"
        style={{ background: 'rgba(8,10,16,.35)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}
        onClick={closeWiki}
      />
      <div
        role="dialog"
        aria-label={`${projectName} 중앙정부 · LLM 위키`}
        className="anim-sheet absolute bottom-4 left-6 right-6 top-14 z-[16] flex flex-col overflow-hidden border border-[var(--line)] bg-[var(--bg-1)]"
        style={{ borderRadius: 14, boxShadow: 'var(--shadow)' }}
      >
        <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-[var(--line)] pl-4 pr-3">
          <GovBadge size={24} radius={6} />
          <span className="font-semibold">{projectName} 중앙정부</span>
          <span className="dim">· LLM 위키</span>
          <div className="flex-1" />
          <label className="input" style={{ width: 240, height: 30 }}>
            <Search className="h-3.5 w-3.5" />
            <input placeholder="위키 검색" aria-label="위키 검색" value={navQuery} onChange={(e) => setNavQuery(e.target.value)} />
          </label>
          <button type="button" className="btn" onClick={closeWiki}>
            <ArrowLeft className="h-3.5 w-3.5" /> Code World로
          </button>
          <button type="button" className="btn ghost ic" onClick={closeWiki} aria-label="닫기 (Esc)" title="닫기 (Esc)">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="w-[230px] shrink-0 overflow-y-auto border-r border-[var(--line)] p-2.5">{nav}</div>
          <main className="flex min-w-0 flex-1 justify-center overflow-y-auto px-10 py-8">
            {editingMode !== 'none' ? <div className="w-full max-w-[700px]">{editor}</div> : article}
          </main>
          <div className="hidden min-[1280px]:flex">{editingMode === 'none' && rail}</div>
        </div>
      </div>
    </>
  );
};

/** v2 호환 이름 */
export const WikiView = WikiSheet;
