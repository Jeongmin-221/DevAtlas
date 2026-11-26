import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Code2,
  Edit3,
  Lightbulb,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { UpsertWikiPageInput, WikiBlock, WikiBlockInput, WikiCategory, WikiPage, WikiProvenance, WikiStatus } from '@devatlas/shared';
import { api } from '../../api/client';
import { EntityMarkdown } from '../../components/EntityMarkdown';
import { useWorkspaceStore } from '../../stores/workspace';

interface WikiViewProps {
  projectSlug: string;
}

const WIKI_CATEGORIES: Array<{ value: WikiCategory; label: string }> = [
  { value: 'overview', label: '프로젝트 개요' },
  { value: 'architecture', label: '아키텍처' },
  { value: 'feature', label: '기능별 설명' },
  { value: 'module', label: '모듈 및 파일 역할' },
  { value: 'convention', label: '개발 규칙' },
  { value: 'decision', label: '기술적 의사결정' },
  { value: 'history', label: '문제 및 작업 이력' },
];

const PROVENANCE_BADGE: Record<WikiProvenance, { label: string; className: string; icon: React.ReactNode }> = {
  static_analysis: {
    label: '코드 분석 검증 사실 (Fact)',
    className: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200',
    icon: <CheckCircle2 className="h-3.5 w-3.5" />,
  },
  development_doc: {
    label: '개발 문서 (기획·요구사항)',
    className: 'border-amber-500/45 bg-amber-500/15 text-amber-200',
    icon: <BookOpen className="h-3.5 w-3.5" />,
  },
  ai_inferred: {
    label: 'AI 추론 내용',
    className: 'border-purple-500/45 bg-purple-500/15 text-purple-200',
    icon: <Sparkles className="h-3.5 w-3.5" />,
  },
  human_verified: {
    label: '개발자 작성·검증',
    className: 'border-sky-500/45 bg-sky-500/15 text-sky-200',
    icon: <Edit3 className="h-3.5 w-3.5" />,
  },
};

function flattenHierarchy(pages: WikiPage[]) {
  const byParent = new Map<string | null, WikiPage[]>();
  const ids = new Set(pages.map((page) => page.id));
  for (const page of pages) {
    const parent = page.parentId && ids.has(page.parentId) ? page.parentId : null;
    const siblings = byParent.get(parent) ?? [];
    siblings.push(page);
    byParent.set(parent, siblings);
  }
  const result: { page: WikiPage; depth: number }[] = [];
  const visited = new Set<string>();
  function visit(page: WikiPage, depth: number) {
    if (visited.has(page.id)) return;
    visited.add(page.id);
    result.push({ page, depth });
    for (const child of byParent.get(page.id) ?? []) visit(child, depth + 1);
  }
  for (const page of byParent.get(null) ?? []) visit(page, 0);
  for (const page of pages) visit(page, 0);
  return result;
}

const EVIDENCE_LABELS = {
  current: '현재 근거', changed: '코드 변경', removed: '코드 삭제', unverified: '확인 필요',
};

export const WikiView: React.FC<WikiViewProps> = ({ projectSlug }) => {
  const queryClient = useQueryClient();
  const selectedWikiRef = useWorkspaceStore((s) => s.selectedWikiRef);
  const selectWiki = useWorkspaceStore((s) => s.selectWiki);
  const jumpToCodeNode = useWorkspaceStore((s) => s.jumpToCodeNode);
  const jumpToKnowledge = useWorkspaceStore((s) => s.jumpToKnowledge);
  const jumpToWikiPage = useWorkspaceStore((s) => s.jumpToWikiPage);
  const jumpToWorkSession = useWorkspaceStore((s) => s.jumpToWorkSession);
  const [query, setQuery] = useState('');
  const [reviewOnly, setReviewOnly] = useState(false);
  const [formParent, setFormParent] = useState('');
  const [formStatus, setFormStatus] = useState<WikiStatus>('published');
  const [confirmEvidence, setConfirmEvidence] = useState(false);
  const [editingSnapshot, setEditingSnapshot] = useState<string>();
  const pendingNewWikiRef = useWorkspaceStore((s) => s.pendingNewWikiRef);
  const clearPendingRefs = useWorkspaceStore((s) => s.clearPendingRefs);

  const [editingMode, setEditingMode] = useState<'none' | 'new' | 'edit'>('none');
  const [editingRevision, setEditingRevision] = useState<number | undefined>();
  const [editingBlock, setEditingBlock] = useState<WikiBlockInput | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formSlug, setFormSlug] = useState('');
  const [formCategory, setFormCategory] = useState<WikiCategory>('feature');
  const [formHeading, setFormHeading] = useState('핵심 설명');
  const [formContent, setFormContent] = useState('');
  const [formProvenance, setFormProvenance] = useState<'human_verified' | 'ai_inferred' | 'development_doc'>('human_verified');
  const [formSourceKeys, setFormSourceKeys] = useState('');

  const { data: listData, isLoading } = useQuery({
    queryKey: ['wiki', projectSlug],
    queryFn: () => api.wiki.list(projectSlug),
  });

  const search = useQuery({
    queryKey: ['wiki', projectSlug, 'search', query.trim()],
    queryFn: () => api.wiki.list(projectSlug, query.trim()),
    enabled: Boolean(query.trim()),
  });
  const { data: graphData } = useQuery({
    queryKey: ['graph', projectSlug],
    queryFn: () => api.analysis.getGraph(projectSlug),
  });

  const categoryLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of graphData?.graph?.nodes ?? []) {
      map.set(n.canonicalKey, n.categoryKey);
    }
    return map;
  }, [graphData]);

  const pages = listData?.pages ?? [];
  const visiblePages = (query.trim() ? search.data?.pages ?? [] : pages)
    .filter((page) => !reviewOnly || page.status === 'needs_review');
  const navigation = flattenHierarchy(visiblePages);
  const activeSlug =
    selectedWikiRef && pages.some((p) => p.slug === selectedWikiRef || p.id === selectedWikiRef)
      ? selectedWikiRef
      : (pages[0]?.slug ?? null);

  const { data: pageDetail } = useQuery({
    queryKey: ['wiki-detail', projectSlug, activeSlug],
    queryFn: () => api.wiki.get(projectSlug, activeSlug!),
    enabled: Boolean(activeSlug),
  });

  const blockCodeKeys = new Set(pageDetail?.page.blocks.flatMap((block) => block.sourceKeys));
  const additionalCodeKeys = pageDetail?.related.codeNodeKeys.filter((key) => !blockCodeKeys.has(key)) ?? [];
  const deletedCodeKeys = new Set((pageDetail?.related.links ?? []).flatMap((link) => {
    if (link.status !== 'missing') return [];
    if (link.sourceType === 'code_node') return [link.sourceId];
    if (link.targetType === 'code_node') return [link.targetId];
    return [];
  }));

  // 그래프 인스펙터에서 "위키 문서 추가" 클릭 시 프리필
  useEffect(() => {
    if (pendingNewWikiRef) {
      setEditingMode('new');
      setFormTitle(`${pendingNewWikiRef.replace(/^(file|symbol|category|dir):/, '')} 문서`);
      setFormSlug('');
      setFormParent('');
      setFormStatus('published');
      setConfirmEvidence(false);
      setEditingSnapshot(undefined);
      setFormCategory('module');
      setFormHeading('모듈 역할 및 설계 의도');
      setFormContent(`관련 코드: [[${pendingNewWikiRef}]]\n\n이 모듈의 핵심 책임과 동작 방식을 정리합니다.`);
      setFormProvenance('human_verified');
      setFormSourceKeys(pendingNewWikiRef);
      clearPendingRefs();
    }
  }, [pendingNewWikiRef, clearPendingRefs]);

  const syncFactsMutation = useMutation({
    mutationFn: () => api.wiki.syncFacts(projectSlug),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['wiki', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['wiki-detail', projectSlug] });
    },
  });

  const upsertMutation = useMutation({
    mutationFn: (payload: UpsertWikiPageInput) => api.wiki.upsert(projectSlug, payload),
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

  const openEditPage = (page: WikiPage, block?: WikiBlock | null) => {
    const editableBlock = block === undefined ? page.blocks.find((b) => b.provenance !== 'static_analysis') : block;
    setEditingMode('edit');
    setEditingRevision(page.revision);
    setEditingSnapshot(pageDetail?.evidence.snapshotId ?? undefined);
    setEditingBlock(editableBlock ?? null);
    setFormParent(page.parentId ?? '');
    setFormStatus(page.status);
    setConfirmEvidence(false);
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

    const newBlock: WikiBlockInput = {
      id: editingMode === 'edit' ? editingBlock?.id : undefined,
      blockType: editingMode === 'edit' && editingBlock ? editingBlock.blockType : formProvenance === 'ai_inferred' ? 'inference' : 'human_note',
      heading: formHeading.trim() || '설명',
      contentMd: formContent,
      provenance: formProvenance,
      confidence: formProvenance === 'ai_inferred' ? editingBlock?.confidence ?? 'medium' : null,
      confirmEvidence: confirmEvidence || undefined,
      sourceKeys,
    };

    upsertMutation.mutate({
      slug: formSlug.trim() || undefined,
      category: formCategory,
      title: formTitle.trim(),
      blocks: editingMode === 'edit' && !editingBlock && !formContent.trim() ? [] : [newBlock],
      parentId: formParent || null,
      status: formStatus,
      expectedSnapshotId: confirmEvidence ? editingSnapshot : undefined,
      expectedRevision: editingMode === 'edit' ? editingRevision : undefined,
    });
  };

  return (
    <div className="flex h-full flex-col md:flex-row">
      {/* 좌측 위키 목록 */}
      <div className="flex w-full shrink-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] md:w-72 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] p-3">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <BookOpen className="h-4 w-4 text-purple-400" /> LLM 위키
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => syncFactsMutation.mutate()}
              disabled={syncFactsMutation.isPending}
              title="최신 코드 분석 스냅샷으로 Fact 블록 동기화"
              className="rounded border border-[var(--border-subtle)] p-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncFactsMutation.isPending ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingMode('new');
                setFormTitle('');
                setFormSlug('');
      setFormParent('');
      setFormStatus('published');
      setConfirmEvidence(false);
      setEditingSnapshot(undefined);
                setFormCategory('feature');
                setFormHeading('핵심 설명');
                setFormContent('');
                setFormProvenance('human_verified');
                setFormSourceKeys('');
              }}
              className="inline-flex items-center gap-1 rounded bg-purple-600 px-2 py-1 text-xs font-medium text-white hover:bg-purple-500 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> 새 문서
            </button>
          </div>
        </div>

        <div className="space-y-2 px-3 py-2 text-xs">
          <input aria-label="위키 검색" placeholder="문서 제목과 본문 검색" type="search" maxLength={500}
            value={query} onChange={(event) => setQuery(event.target.value)} className="w-full rounded border p-1" />
          <label className="flex gap-2"><input type="checkbox" checked={reviewOnly}
            onChange={(event) => setReviewOnly(event.target.checked)} /> 검토 필요만 보기</label>
          {search.isError && <p role="alert">{search.error.message}</p>}
        </div>
        <div className="max-h-48 overflow-y-auto p-2 md:max-h-none md:flex-1">
          {isLoading && <p className="p-2 text-xs text-[var(--text-muted)]">위키 목록 불러오는 중...</p>}
          {!isLoading && pages.length === 0 && (
            <p className="p-2 text-xs text-[var(--text-muted)]">
              위키 문서가 없습니다. 정적 분석을 실행하거나 새 문서를 작성하세요.
            </p>
          )}
          <div className="space-y-1">
            {!isLoading && !search.isFetching && visiblePages.length === 0 && pages.length > 0 && (
              <p className="p-2 text-xs">조건에 맞는 문서가 없습니다.</p>
            )}
            {navigation.map(({ page: p, depth }) => {
              const hasStale = p.blocks.some((b) => b.isStale);
              const isSelected = activeSlug === p.slug || activeSlug === p.id;
              return (
                <button
                  key={p.id}
                  style={{ paddingInlineStart: 10 + Math.min(depth, 6) * 12 }}
                  type="button"
                  onClick={() => {
                    setEditingMode('none');
                    selectWiki(p.slug);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] ring-1 ring-purple-500/40'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{p.title}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">{p.category}</div>
                  </div>
                  {hasStale && (
                    <span
                      title="연결된 코드가 변경되어 검토가 필요합니다"
                      className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300"
                    >
                      Stale
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 우측 본문 또는 작성/편집 폼 */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        {editingMode !== 'none' ? (
          <form onSubmit={handleSave} className="mx-auto max-w-3xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {editingMode === 'new' ? '새 위키 문서 작성' : '위키 문서 편집'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingMode('none')}
                className="text-xs text-[var(--text-secondary)] hover:text-white cursor-pointer"
              >
                취소
              </button>
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              <label>상위 문서 <select value={formParent} onChange={(event) => setFormParent(event.target.value)}>
                <option value="">최상위</option>
                {pages.filter((page) => editingMode !== 'edit' || page.slug !== formSlug)
                  .map((page) => <option key={page.id} value={page.id}>{page.title}</option>)}
              </select></label>
              <label>문서 상태 <select value={formStatus} onChange={(event) => setFormStatus(event.target.value as WikiStatus)}>
                <option value="draft">초안</option><option value="published">게시</option>
                <option value="needs_review">검토 필요</option>
              </select></label>
              {editingBlock?.id && editingSnapshot && formSourceKeys.trim() && <label>
                <input type="checkbox" checked={confirmEvidence} onChange={(event) => setConfirmEvidence(event.target.checked)} />
                현재 스냅샷의 코드 근거를 확인했습니다
              </label>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">문서 제목</label>
                <input
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  required
                  placeholder="예: 인증 및 Tailnet 접근 제어"
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm outline-none focus:border-purple-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">카테고리</label>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value as WikiCategory)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm outline-none focus:border-purple-400"
                >
                  {WIKI_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">섹션 제목</label>
                <input
                  value={formHeading}
                  onChange={(e) => setFormHeading(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm outline-none focus:border-purple-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">출처 구분</label>
                <select
                  value={formProvenance}
                  onChange={(e) =>
                    setFormProvenance(e.target.value as 'human_verified' | 'ai_inferred' | 'development_doc')
                  }
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm outline-none focus:border-purple-400"
                >
                  <option value="human_verified">개발자 작성·검증 (human_verified)</option>
                  <option value="development_doc">개발 문서 · 기획/요구사항 (development_doc)</option>
                  <option value="ai_inferred">AI 추론 내용 (ai_inferred)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                연결 코드 키 (쉼표 구분, 변경 시 Stale 자동 감지용)
              </label>
              <input
                value={formSourceKeys}
                onChange={(e) => setFormSourceKeys(e.target.value)}
                placeholder="예: file:packages/core/src/config.ts, symbol:packages/core/src/config.ts#loadAppConfig"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs outline-none focus:border-purple-400"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                본문 Markdown (<code>[[file:경로]]</code>, <code>[[symbol:경로#심볼]]</code>, <code>[[knowledge:ID]]</code> 지원)
              </label>
              <textarea
                value={formContent}
                onChange={(e) => setFormContent(e.target.value)}
                rows={12}
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs outline-none focus:border-purple-400"
              />
            </div>

            {upsertMutation.error && <p role="alert" className="text-sm text-rose-300">{upsertMutation.error.message}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="submit"
                disabled={upsertMutation.isPending}
                className="rounded-md bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500 disabled:opacity-50 cursor-pointer"
              >
                {upsertMutation.isPending ? '저장 중...' : '위키 저장'}
              </button>
            </div>
          </form>
        ) : pageDetail?.page ? (
          <div className="mx-auto max-w-4xl space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-purple-500/20 px-2 py-0.5 text-[11px] font-medium text-purple-200">
                    {pageDetail.page.category}
                  </span>
                  <span className="font-mono text-xs text-[var(--text-muted)]">
                    slug: {pageDetail.page.slug}
                  </span>
                  {pageDetail.page.status === 'needs_review' && (
                    <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                      <AlertTriangle className="h-3 w-3" /> 코드 변경 검토 필요
                    </span>
                  )}
                </div>
                <h1 className="mt-1.5 text-xl font-bold">{pageDetail.page.title}</h1>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openEditPage(pageDetail.page)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Edit3 className="h-3.5 w-3.5" /> 편집
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('이 위키 문서를 삭제할까요?')) {
                      deleteMutation.mutate(pageDetail.page.id);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" /> 삭제
                </button>
              </div>
            </div>

            <nav aria-label="문서 목차" className="flex flex-wrap gap-3 text-xs">
              {pages.find((page) => page.id === pageDetail.page.parentId) && (
                <button type="button" onClick={() => jumpToWikiPage(pageDetail.page.parentId!)}>상위 문서 열기</button>
              )}
              {pages.filter((page) => page.parentId === pageDetail.page.id).map((page) => (
                <button type="button" key={page.id} onClick={() => jumpToWikiPage(page.id)}>하위 문서: {page.title}</button>
              ))}
              {pageDetail.page.blocks.map((block) => (
                <a key={block.id} href={`#wiki-${block.id}`} className="underline">{block.heading}</a>
              ))}
            </nav>
            {/* 블록 단위 렌더링 (정적 분석 Fact vs AI 추론 vs 개발자 검증 명확히 구분) */}
            <div className="space-y-4">
              {pageDetail.page.blocks.map((block) => {
                const badge = PROVENANCE_BADGE[block.provenance];
                return (
                  <section
                    key={block.id}
                    id={`wiki-${block.id}`}
                    className={`rounded-xl border p-4 ${
                      block.provenance === 'static_analysis'
                        ? 'border-emerald-500/30 bg-emerald-950/15'
                        : block.provenance === 'ai_inferred'
                          ? 'border-purple-500/30 bg-purple-950/15'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-base font-semibold">{block.heading}</h2>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                        >
                          {badge.icon} {badge.label}
                        </span>
                        {block.confidence && block.provenance === 'ai_inferred' && (
                          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                            신뢰도: {block.confidence}
                          </span>
                        )}
                        {block.provenance !== 'static_analysis' && (
                          <button type="button" aria-label={`블록 수정: ${block.heading}`}
                            onClick={() => openEditPage(pageDetail.page, block)} className="underline text-xs">블록 수정</button>
                        )}
                        {block.isStale && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                            <AlertTriangle className="h-3 w-3" /> 근거 재검토 필요
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="mb-2 text-xs text-[var(--text-muted)]">
                      작성 {block.createdBy ?? 'legacy'} · 수정 {block.updatedBy ?? 'legacy'}
                    </p>
                    <EntityMarkdown content={block.contentMd} categoryLookup={categoryLookup} unavailableCodeKeys={deletedCodeKeys} />

                    {block.sourceKeys.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2.5">
                        <span className="text-[11px] text-[var(--text-muted)]">근거 코드:</span>
                        {block.sourceKeys.map((k) => (
                          <button
                            key={k}
                            type="button"
                            disabled={pageDetail.evidence.byBlock[block.id]?.[k] === 'removed'}
                            onClick={() => jumpToCodeNode(k, categoryLookup.get(k))}
                            className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[11px] text-sky-200 hover:bg-sky-500/20 cursor-pointer"
                          >
                            <Code2 className="h-3 w-3" /> {k}
                            {EVIDENCE_LABELS[pageDetail.evidence.byBlock[block.id]?.[k] ?? 'unverified']}
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>

            {(pageDetail.related.wikiPages.length > 0 || pageDetail.related.sessions.length > 0) && (
              <nav aria-label="관련 문서와 작업 세션" className="flex flex-wrap gap-3 text-xs">
                {pageDetail.related.wikiPages.map((page) => (
                  <button type="button" key={page.id} className="underline" onClick={() => jumpToWikiPage(page.id)}>위키: {page.title}</button>
                ))}
                {pageDetail.related.sessions.map((session) => (
                  <button type="button" key={session.id} className="underline" onClick={() => jumpToWorkSession(session.id)}>작업 세션: {session.name}</button>
                ))}
              </nav>
            )}
            {additionalCodeKeys.length > 0 && (
              <nav aria-label="페이지에 연결된 코드" className="flex flex-wrap gap-3 text-xs">
                {additionalCodeKeys.map((key) => (
                  <button type="button" key={key} className="underline disabled:opacity-50"
                    disabled={deletedCodeKeys.has(key)} onClick={() => jumpToCodeNode(key, categoryLookup.get(key))}>
                    {key}{deletedCodeKeys.has(key) ? ' (코드 삭제)' : ''}
                  </button>
                ))}
              </nav>
            )}

            {/* 연결된 지식 항목 */}
            {pageDetail.related.knowledgeItems.length > 0 && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-amber-300">
                  <Lightbulb className="h-4 w-4" /> 연결된 개발 지식
                </h3>
                <div className="flex flex-wrap gap-2">
                  {pageDetail.related.knowledgeItems.map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      onClick={() => jumpToKnowledge(k.id)}
                      className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-100 hover:bg-amber-500/20 cursor-pointer"
                    >
                      [{k.type}] {k.title}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-[var(--text-muted)]">
            좌측에서 위키 문서를 선택하거나 새 문서를 작성하세요.
          </div>
        )}
      </div>
    </div>
  );
};
