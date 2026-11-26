import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  Code2,
  Edit3,
  Lightbulb,
  Paperclip,
  Plus,
  Search,
  Tag,
  Trash2,
} from 'lucide-react';
import {KnowledgeExecutionSchema} from '@devatlas/shared';
import {KnowledgeGraphView} from './KnowledgeGraphView';
import {WorkSessionPanel} from './WorkSessionPanel';
import type { DocumentCategory, KnowledgeItem, KnowledgeType } from '@devatlas/shared';
import { api } from '../../api/client';
import { EntityMarkdown } from '../../components/EntityMarkdown';
import { useWorkspaceStore } from '../../stores/workspace';
import { KnowledgeLibrary3D } from './KnowledgeLibrary3D';

interface KnowledgeViewProps {
  projectSlug: string;
}

const KNOWLEDGE_TYPES: Array<{ value: KnowledgeType; label: string; color: string }> = [
  { value: 'document', label: '개발 문서', color: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200' },
  { value: 'decision', label: '기술 의사결정', color: 'border-sky-500/40 bg-sky-500/15 text-sky-200' },
  { value: 'session', label: '작업 세션', color: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200' },
  { value: 'ai_result', label: 'AI 작업 결과', color: 'border-purple-500/40 bg-purple-500/15 text-purple-200' },
  { value: 'experiment', label: '실험·임시 자료', color: 'border-amber-500/40 bg-amber-500/15 text-amber-200' },
  { value: 'note', label: '개발 메모', color: 'border-slate-500/40 bg-slate-500/15 text-slate-200' },
];

const DOC_CATEGORIES: Array<{ value: DocumentCategory; label: string }> = [
  { value: 'project_overview', label: '프로젝트 개요' },
  { value: 'planning_requirements', label: '기획 및 요구사항' },
  { value: 'technical_design', label: '기술 설계' },
  { value: 'dev_rules', label: '개발 규칙' },
  { value: 'technical_decision', label: '기술적 의사결정' },
  { value: 'work_report', label: '작업 결과보고서' },
  { value: 'qa_test_record', label: 'QA 및 테스트 기록' },
  { value: 'other_doc', label: '기타 문서' },
];

function getTypeMeta(type: KnowledgeType) {
  return KNOWLEDGE_TYPES.find((t) => t.value === type) ?? KNOWLEDGE_TYPES[KNOWLEDGE_TYPES.length - 1]!;
}

function getDocCategoryLabel(cat: DocumentCategory | null | undefined): string | null {
  if (!cat) return null;
  return DOC_CATEGORIES.find((c) => c.value === cat)?.label ?? cat;
}

export const KnowledgeView: React.FC<KnowledgeViewProps> = ({ projectSlug }) => {
  const queryClient = useQueryClient();
  const selectedKnowledgeId = useWorkspaceStore((s) => s.selectedKnowledgeId);
  const selectKnowledge = useWorkspaceStore((s) => s.selectKnowledge);
  const jumpToCodeNode = useWorkspaceStore((s) => s.jumpToCodeNode);
  const jumpToWikiPage = useWorkspaceStore((s) => s.jumpToWikiPage);
  const pendingNewKnowledgeRef = useWorkspaceStore((s) => s.pendingNewKnowledgeRef);
  const clearPendingRefs = useWorkspaceStore((s) => s.clearPendingRefs);

  const sessionFilter=useWorkspaceStore(s=>s.selectedSessionId);
  const selectSession=useWorkspaceStore(s=>s.jumpToWorkSession);
  const {data:sessionData}=useQuery({queryKey:['sessions',projectSlug],queryFn:()=>api.sessions.list(projectSlug)});
  const sessions=sessionData?.sessions??[];
  const sessionName=(id:string|null)=>sessions.find(s=>s.id===id)?.name??'프로젝트 자료';
  const [pageOffset,setPageOffset]=useState(0);
  const [dateField,setDateField]=useState<'updatedAt'|'createdAt'>('updatedAt');
  const [tagFilter,setTagFilter]=useState('');
  const [dateFrom,setDateFrom]=useState('');
  const [dateTo,setDateTo]=useState('');
  const [sortBy,setSortBy]=useState<'updatedAt'|'createdAt'>('updatedAt');
  const [sortOrder,setSortOrder]=useState<'asc'|'desc'>('desc');
  const [formSession,setFormSession]=useState('');
  const [executionText,setExecutionText]=useState('');
  const [formDocCategory,setFormDocCategory]=useState<DocumentCategory|null>(null);
  const executionInput=()=>executionText.trim()?KnowledgeExecutionSchema.parse(JSON.parse(executionText)):{};

  const [viewMode, setViewMode] = useState<'list' | 'library3d' | 'graph'>('list');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [docCategoryFilter, setDocCategoryFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [formMode, setFormMode] = useState<'none' | 'create' | 'edit'>('none');
  const [userNotesDraft, setUserNotesDraft] = useState('');
  const [editingId,setEditingId]=useState<string|null>(null);
  const [editRevision,setEditRevision]=useState<number>();
  const [notesRevision,setNotesRevision]=useState<number>();
  const [editingNotes, setEditingNotes] = useState(false);

  const [title, setTitle] = useState('');
  const [type, setType] = useState<KnowledgeType>('decision');
  const [summary, setSummary] = useState('');
  const [contentMd, setContentMd] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [linkedCodeKey, setLinkedCodeKey] = useState('');

  const { data: listData, isLoading,error:listError } = useQuery({
    queryKey: ['knowledge', projectSlug, typeFilter, docCategoryFilter, searchQuery, viewMode,sessionFilter,tagFilter,dateFrom,dateTo,dateField,sortBy,sortOrder,pageOffset],
    queryFn: () =>
      api.knowledge.list(projectSlug, {
        sessionId:sessionFilter??undefined,tags:tagFilter||undefined,from:dateFrom||undefined,to:dateTo||undefined,dateField,sortBy,sortOrder,
        offset:viewMode==='list'?pageOffset:0,
        type: viewMode === 'library3d' ? undefined : typeFilter || undefined,
        docCategory: viewMode === 'library3d' ? undefined : docCategoryFilter || undefined,
        q: searchQuery.trim() || undefined,
        limit: viewMode === 'library3d' ? 500 : 200,
      }),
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

  useEffect(() => setPageOffset(0), [
    projectSlug, sessionFilter, typeFilter, docCategoryFilter, searchQuery,
    tagFilter, dateFrom, dateTo, dateField, sortBy, sortOrder,
  ]);
  const items = listData?.items ?? [];
  const activeId =
    selectedKnowledgeId
      ? selectedKnowledgeId
      : (items[0]?.id ?? null);

  const { data: detailData } = useQuery({
    queryKey: ['knowledge-detail', projectSlug, activeId],
    queryFn: () => api.knowledge.get(projectSlug, activeId!),
    enabled: Boolean(activeId),
  });

  useEffect(()=>{setFormMode('none');setEditingNotes(false);setEditingId(null);},[projectSlug,activeId]);

  useEffect(() => {
    if (pendingNewKnowledgeRef) {
      setFormMode('create');
      setTitle('');
      setType('decision');
      setSummary('');
      setContentMd(`관련 코드 노드: [[${pendingNewKnowledgeRef}]]\n\n### 배경 및 결정 사항\n- `);
      setTagsInput('');
      setLinkedCodeKey(pendingNewKnowledgeRef);
      clearPendingRefs();
    }
  }, [pendingNewKnowledgeRef, clearPendingRefs]);

  const createMutation = useMutation({
    mutationFn: () => {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const linkedRefs = linkedCodeKey.trim()
        ? [{ targetType: 'code_node' as const, targetId: linkedCodeKey.trim() }]
        : undefined;
      return api.knowledge.create(projectSlug, {
        type,
        title: title.trim(),
        summary: summary.trim(),
        contentMd,
        status: 'active',
        tags,
        sourceTool: 'web',
        sessionId:formSession||null,execution:executionInput(),docCategory:formDocCategory,
        linkedRefs,
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({queryKey:['sessions',projectSlug]});
      void queryClient.invalidateQueries({ queryKey: ['knowledge', projectSlug] });
      selectKnowledge(res.item.id);
      setFormMode('none');
    },
  });

  const updateMutation = useMutation({
    mutationFn: (id: string) => {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      return api.knowledge.update(projectSlug, id, {
        expectedRevision:editRevision,sessionId:formSession||null,execution:executionInput(),docCategory:formDocCategory,
        type,
        title: title.trim(),
        summary: summary.trim(),
        contentMd,
        tags,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey:['sessions',projectSlug]});
      void queryClient.invalidateQueries({ queryKey: ['knowledge', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['knowledge-detail', projectSlug] });
      setFormMode('none');
    },
  });

  const quickPatchMutation = useMutation({
    mutationFn: (params: { id: string; docCategory?: DocumentCategory; userNotesMd?: string;sessionId?:string|null }) =>
      api.knowledge.update(projectSlug, params.id, {
        expectedRevision:params.userNotesMd !== undefined ? notesRevision : detailData?.item.revision,
        sessionId:params.sessionId,
        docCategory: params.docCategory,
        userNotesMd: params.userNotesMd,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey:['sessions',projectSlug]});
      void queryClient.invalidateQueries({ queryKey: ['knowledge', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['knowledge-detail', projectSlug] });
      setEditingNotes(false);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.knowledge.delete(projectSlug, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey:['sessions',projectSlug]});
      void queryClient.invalidateQueries({ queryKey: ['knowledge', projectSlug] });
      selectKnowledge(null);
    },
  });

  const attachMutation = useMutation({
    mutationFn: async (params: { id: string; file: File }) => {
      const arrayBuf = await params.file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]!);
      }
      const base64 = btoa(binary);
      return api.knowledge.attachArtifact(
        projectSlug,
        params.id,
        params.file.name,
        base64,
        params.file.type || 'application/octet-stream',
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['knowledge-detail', projectSlug] });
    },
  });

  const startEdit = (item: KnowledgeItem) => {
    setFormMode('edit');
    setEditRevision(item.revision);setEditingId(item.id);
    setFormSession(item.sessionId??'');setExecutionText(Object.keys(item.execution).length?JSON.stringify(item.execution,null,2):'');setFormDocCategory(item.docCategory);
    setTitle(item.title);
    setType(item.type);
    setSummary(item.summary);
    setContentMd(item.contentMd);
    setTagsInput(item.tags.join(', '));
    setLinkedCodeKey('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (formMode === 'edit' && editingId) {
      updateMutation.mutate(editingId);
    } else {
      createMutation.mutate();
    }
  };

  return (
    <div className="flex h-full flex-col">
      {(listError||createMutation.error||updateMutation.error||quickPatchMutation.error||attachMutation.error) && <p role="alert" className="p-2 text-red-300">{String((listError||createMutation.error||updateMutation.error||quickPatchMutation.error||attachMutation.error)?.message)}</p>}
      {/* 상단 지식 저장소 보기 모드 전환 바 (기존 목록 보기 기본 유지 / 3D 도서관 전환) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
        <div className="flex items-center gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <Lightbulb className="h-4 w-4 text-amber-400" /> 개발 지식 저장소
          </h2>
          <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`rounded px-2.5 py-1 font-medium cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-[var(--bg-elevated)] text-amber-200'
                  : 'text-[var(--text-secondary)] hover:text-white'
              }`}
            >
              목록 보기
            </button>
            <button
              type="button"
              onClick={() => setViewMode('library3d')}
              className={`rounded px-2.5 py-1 font-medium cursor-pointer ${
                viewMode === 'library3d'
                  ? 'bg-amber-600/80 text-white'
                  : 'text-[var(--text-secondary)] hover:text-white'
              }`}
            >
              3D 지식 도서관
            </button>
            <button type="button" className="rounded px-2.5 py-1" aria-pressed={viewMode==='graph'} onClick={()=>setViewMode('graph')}>관계 그래프</button>

          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setViewMode('list');
            setFormMode('create');
            setFormSession(sessionFilter&&sessionFilter!=='none'?sessionFilter:'');setExecutionText('');setFormDocCategory(null);
            setTitle('');
            setType('decision');
            setSummary('');
            setContentMd('');
            setTagsInput('');
            setLinkedCodeKey('');
          }}
          className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-500 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" /> 새 지식
        </button>
      </div>

      <WorkSessionPanel projectSlug={projectSlug} sessions={sessions} selected={sessionFilter} onSelect={selectSession}/>

      {viewMode === 'graph' ? (
        <KnowledgeGraphView key={projectSlug+'-'+(selectedKnowledgeId??sessionFilter??activeId)}
          projectSlug={projectSlug}
          root={selectedKnowledgeId ? {type:'knowledge',id:selectedKnowledgeId}
            : sessionFilter && sessionFilter!=='none' ? {type:'work_session',id:sessionFilter}
            : activeId ? {type:'knowledge',id:activeId}:null}
          sessionNames={new Map(sessions.map(session=>[session.id,session.name]))}
          onOpen={node=>{
            if(node.type==='code_node')jumpToCodeNode(node.id,categoryLookup.get(node.id));
            if(node.type==='wiki_page')jumpToWikiPage(node.id);
            if(node.type==='work_session')selectSession(node.id);
            if(node.type==='knowledge')selectKnowledge(node.id);
            setViewMode('list');
          }}/>
      ) : viewMode === 'library3d' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <KnowledgeLibrary3D
            items={items}
            selectedKnowledgeId={activeId}
            onSelectKnowledge={(id) => {
              selectKnowledge(id);
              setFormMode('none');
              setViewMode('list');
            }}
          />
        </div>
      ) : (
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      {/* 좌측 목록 + 필터 */}
      <div className="flex w-full shrink-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] md:w-80 md:border-b-0 md:border-r">
        <div className="space-y-2 border-b border-[var(--border-subtle)] p-3">

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="지식 검색..."
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] py-1.5 pl-8 pr-2.5 text-xs outline-none focus:border-amber-400"
            />
          </div>

          <input aria-label="태그 필터" placeholder="태그 필터 (쉼표로 AND)" className="w-full bg-[var(--bg-app)] p-1 text-xs" value={tagFilter} onChange={e=>setTagFilter(e.target.value)}/>
          <label className="text-xs">날짜 필터 기준 <select aria-label="날짜 필터 기준" value={dateField} onChange={e=>setDateField(e.target.value as typeof dateField)}>
            <option value="updatedAt">수정일</option><option value="createdAt">생성일</option>
          </select></label>
          <div className="flex gap-1 text-xs"><input aria-label="검색 시작일" type="date" value={dateFrom} onChange={e=>setDateFrom(e.target.value)}/><input aria-label="검색 종료일" type="date" value={dateTo} onChange={e=>setDateTo(e.target.value)}/></div>
          <div className="flex gap-1 text-xs"><select aria-label="정렬 기준" value={sortBy} onChange={e=>setSortBy(e.target.value as typeof sortBy)}><option value="updatedAt">수정일</option><option value="createdAt">생성일</option></select><select aria-label="정렬 방향" value={sortOrder} onChange={e=>setSortOrder(e.target.value as typeof sortOrder)}><option value="desc">최신순</option><option value="asc">오래된순</option></select></div>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setTypeFilter('')}
              className={`rounded px-2 py-0.5 text-[11px] cursor-pointer ${
                typeFilter === ''
                  ? 'bg-[var(--bg-elevated)] text-white'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              전체
            </button>
            {KNOWLEDGE_TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => {
                  setTypeFilter(t.value);
                  if (t.value !== 'document') setDocCategoryFilter('');
                }}
                className={`rounded px-2 py-0.5 text-[11px] cursor-pointer ${
                  typeFilter === t.value
                    ? 'bg-[var(--bg-elevated)] text-amber-200'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {typeFilter === 'document' && (
            <select
              value={docCategoryFilter}
              onChange={(e) => setDocCategoryFilter(e.target.value)}
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1 text-xs outline-none focus:border-cyan-400"
            >
              <option value="">모든 문서 분류</option>
              {DOC_CATEGORIES.map((dc) => (
                <option key={dc.value} value={dc.value}>
                  {dc.label}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="max-h-52 overflow-y-auto p-2 md:max-h-none md:flex-1">
          {(pageOffset>0||items.length===200)&&<div className="mb-2 flex justify-between text-xs">
            <button type="button" disabled={pageOffset===0} onClick={()=>setPageOffset(Math.max(0,pageOffset-200))}>이전 자료</button>
            <button type="button" disabled={items.length<200} onClick={()=>setPageOffset(pageOffset+200)}>다음 자료</button>
          </div>}
          {isLoading && <p className="p-2 text-xs text-[var(--text-muted)]">불러오는 중...</p>}
          {!isLoading && items.length === 0 && (
            <p className="p-2 text-xs text-[var(--text-muted)]">저장된 개발 지식이 없습니다.</p>
          )}
          <div className="space-y-1.5">
            {items.map((item) => {
              const meta = getTypeMeta(item.type);
              const isSelected = activeId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setFormMode('none');
                    selectKnowledge(item.id);
                  }}
                  className={`w-full rounded-lg border p-2.5 text-left transition cursor-pointer ${
                    isSelected
                      ? 'border-amber-500/50 bg-[var(--bg-elevated)]'
                      : 'border-transparent bg-[var(--bg-app)]/50 hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] ${meta.color}`}>
                        {meta.label}
                      </span>
                      {item.isAutoCollected && (
                        <span className="rounded bg-cyan-500/15 px-1 py-0.5 text-[9px] text-cyan-300">
                          자동
                        </span>
                      )}
                      {item.isAutoCollected && !item.sourceExists && (
                        <span className="rounded bg-rose-500/20 px-1 py-0.5 text-[9px] text-rose-300">
                          원본 없음
                        </span>
                      )}
                    </div>
                    <span className="truncate text-[10px] text-[var(--text-muted)]">
                      {getDocCategoryLabel(item.docCategory) ?? item.sourceTool}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-[var(--text-primary)]">
                    {item.title}
                    <span className="ml-1 text-[10px] font-normal text-[var(--text-muted)]">{projectSlug} · {sessionName(item.sessionId)}</span>
                  </div>
                  {item.summary && (
                    <div className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                      {item.summary}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 우측 상세 또는 에디터 */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        {formMode !== 'none' ? (
          <form onSubmit={handleSubmit} className="mx-auto max-w-3xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {formMode === 'create' ? '새 개발 지식 저장 (Git 저장소 외부 보관)' : '개발 지식 수정'}
              </h3>
              <button
                type="button"
                onClick={() => setFormMode('none')}
                className="text-xs text-[var(--text-secondary)] hover:text-white cursor-pointer"
              >
                취소
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">제목</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  placeholder="예: 정적 호출 분석 범위 결정"
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">유형</label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as KnowledgeType)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm outline-none focus:border-amber-400"
                >
                  {KNOWLEDGE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 text-xs"><label>작업 세션 <select aria-label="자료 작업 세션" value={formSession} onChange={e=>setFormSession(e.target.value)}><option value="">프로젝트 자료 (세션 없음)</option>{sessions.map(s=><option key={s.id} value={s.id}>{s.name} ({s.status})</option>)}</select></label>
            {type==='document'&&<label>문서 분류 <select value={formDocCategory??''} onChange={e=>setFormDocCategory((e.target.value||null) as DocumentCategory|null)}><option value="">분류 없음</option>{DOC_CATEGORIES.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>}</div>
            <details className="text-xs"><summary>작업 결과 메타데이터 (선택)</summary><textarea aria-label="작업 결과 메타데이터" rows={4} className="w-full bg-[var(--bg-app)] p-2 font-mono" placeholder='{"tool":"Codex","model":"...","tests":[{"name":"unit","status":"PASS"}]}' value={executionText} onChange={e=>setExecutionText(e.target.value)}/></details>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-secondary)]">한 줄 요약</label>
              <input
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="핵심 결론이나 실험 결과 요약"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm outline-none focus:border-amber-400"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">태그 (쉼표 구분)</label>
                <input
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="architecture, sqlite, performance"
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none focus:border-amber-400"
                />
              </div>
              {formMode === 'create' && (
                <div>
                  <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                    연결 코드 키 (선택)
                  </label>
                  <input
                    value={linkedCodeKey}
                    onChange={(e) => setLinkedCodeKey(e.target.value)}
                    placeholder="file:packages/core/src/storage/db.ts"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs outline-none focus:border-amber-400"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                내용 Markdown (<code>[[file:경로]]</code>, <code>[[wiki:slug]]</code> 링크 자동 연결)
              </label>
              <textarea
                value={contentMd}
                onChange={(e) => setContentMd(e.target.value)}
                rows={11}
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs outline-none focus:border-amber-400"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={createMutation.isPending || updateMutation.isPending}
                className="rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-500 disabled:opacity-50 cursor-pointer"
              >
                저장
              </button>
            </div>
          </form>
        ) : detailData?.item ? (
          <div className="mx-auto max-w-4xl space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded border px-2 py-0.5 text-xs ${getTypeMeta(detailData.item.type).color}`}
                  >
                    {getTypeMeta(detailData.item.type).label}
                  </span>
                  <div className="my-2 flex gap-2 text-xs"><span>{projectSlug} · {sessionName(detailData.item.sessionId)} · {detailData.item.type}</span><label>자료 이동 <select aria-label="자료 세션 이동" value={detailData.item.sessionId??''} onChange={e=>quickPatchMutation.mutate({id:detailData.item.id,sessionId:e.target.value||null})}><option value="">세션 연결 해제</option>{sessions.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label></div>
                {Object.keys(detailData.item.execution).length>0&&<details className="mb-2 text-xs"><summary>AI·작업 결과 기록</summary><pre className="whitespace-pre-wrap">{JSON.stringify(detailData.item.execution,null,2)}</pre></details>}
                {detailData.item.isAutoCollected && (
                    <span className="rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-xs text-cyan-200">
                      자동 수집 문서
                    </span>
                  )}
                  {detailData.item.isAutoCollected && !detailData.item.sourceExists && (
                    <span className="rounded border border-rose-500/45 bg-rose-500/15 px-2 py-0.5 text-xs text-rose-200">
                      원본 파일 없음
                    </span>
                  )}
                  <span className="font-mono text-xs text-[var(--text-muted)]">
                    {detailData.item.id}
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">
                    출처: {detailData.item.sourceTool}
                  </span>
                </div>
                {detailData.item.isAutoCollected && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                    {detailData.item.sourcePath && (
                      <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px]">
                        {detailData.item.sourcePath}
                      </span>
                    )}
                    <label className="inline-flex items-center gap-1.5 text-[11px]">
                      <span>문서 분류:</span>
                      <select
                        value={detailData.item.docCategory ?? 'other_doc'}
                        onChange={(e) =>
                          quickPatchMutation.mutate({
                            id: detailData.item.id,
                            docCategory: e.target.value as DocumentCategory,
                          })
                        }
                        className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs outline-none focus:border-cyan-400"
                      >
                        {DOC_CATEGORIES.map((dc) => (
                          <option key={dc.value} value={dc.value}>
                            {dc.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    {detailData.item.lastSyncedAt && (
                      <span className="text-[11px] text-[var(--text-muted)]">
                        동기화: {new Date(detailData.item.lastSyncedAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                )}
                <h1 className="mt-1.5 text-xl font-bold">{detailData.item.title}</h1>
                {detailData.item.summary && (
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">{detailData.item.summary}</p>
                )}
                {detailData.item.tags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {detailData.item.tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                      >
                        <Tag className="h-2.5 w-2.5" /> {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => startEdit(detailData.item)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Edit3 className="h-3.5 w-3.5" /> 수정
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('이 개발 지식을 삭제할까요?')) {
                      deleteMutation.mutate(detailData.item.id);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" /> 삭제
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <EntityMarkdown content={detailData.item.contentMd || '_내용 없음_'} categoryLookup={categoryLookup} />
            </div>

            {/* 자동 수집 문서와 분리 관리되는 사용자 메모 영역 */}
            {detailData.item.isAutoCollected && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-950/10 p-4">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-amber-200">
                    사용자 메모 (원본 문서와 분리 보관 · 재분석 시 유지)
                  </h3>
                  {!editingNotes && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserNotesDraft(detailData.item.userNotesMd ?? '');
                        setNotesRevision(detailData?.item.revision);setEditingNotes(true);
                      }}
                      className="rounded border border-amber-500/40 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/15 cursor-pointer"
                    >
                      메모 편집
                    </button>
                  )}
                </div>
                {editingNotes ? (
                  <div className="space-y-2">
                    <textarea
                      value={userNotesDraft}
                      onChange={(e) => setUserNotesDraft(e.target.value)}
                      rows={4}
                      placeholder="이 문서에 대한 개인 메모나 구현 확인 사항을 기록하세요..."
                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-xs outline-none focus:border-amber-400"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingNotes(false)}
                        className="rounded border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)] cursor-pointer"
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          quickPatchMutation.mutate({
                            id: detailData.item.id,
                            userNotesMd: userNotesDraft,
                          })
                        }
                        disabled={quickPatchMutation.isPending}
                        className="rounded bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-500 cursor-pointer"
                      >
                        메모 저장
                      </button>
                    </div>
                  </div>
                ) : detailData.item.userNotesMd ? (
                  <EntityMarkdown content={detailData.item.userNotesMd} categoryLookup={categoryLookup} />
                ) : (
                  <p className="text-xs text-[var(--text-muted)]">추가된 사용자 메모가 없습니다.</p>
                )}
              </div>
            )}

            {/* 실험·임시 첨부 자료 (Git 외부 저장소 보관) */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                  <Paperclip className="h-3.5 w-3.5" /> 실험·첨부 자료 ({detailData.item.artifacts.length})
                </h3>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[var(--border-subtle)] px-2 py-1 text-xs hover:bg-[var(--bg-hover)]">
                  <Plus className="h-3 w-3" /> 파일 첨부
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        attachMutation.mutate({ id: detailData.item.id, file });
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              {detailData.item.artifacts.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">
                  첨부된 실험 로그나 임시 자료가 없습니다. (첨부 파일은 대상 Git 저장소 외부에 안전하게 보관됩니다)
                </p>
              ) : (
                <div className="space-y-1.5">
                  {detailData.item.artifacts.map((art) => (
                    <a
                      key={art.relativePath}
                      href={`/api/v1/projects/${encodeURIComponent(projectSlug)}/knowledge/${encodeURIComponent(detailData.item.id)}/artifacts/${encodeURIComponent(art.relativePath)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-xs hover:border-sky-500/50"
                    >
                      <span className="truncate font-mono text-sky-200">{art.name}</span>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {(art.sizeBytes / 1024).toFixed(1)} KB
                      </span>
                    </a>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 text-xs" aria-label="관련 자료">
              {detailData.related.knowledgeItems.map(k=><button type="button" key={k.id} onClick={()=>{setViewMode('list');selectKnowledge(k.id);}} className="underline text-amber-200">{k.title}</button>)}
              {detailData.related.sessions?.map(s=><button type="button" key={s.id} onClick={()=>selectSession(s.id)} className="underline text-emerald-200">세션: {s.name}</button>)}
            </div>
            {/* 연결된 코드 노드 및 위키 문서 */}
            {(detailData.related.codeNodeKeys.length > 0 || detailData.related.wikiPages.length > 0) && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                    <Code2 className="h-3.5 w-3.5" /> 연결된 코드 구조
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {detailData.related.codeNodeKeys.map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => jumpToCodeNode(key, categoryLookup.get(key))}
                        className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-1 font-mono text-[11px] text-sky-200 hover:bg-sky-500/20 cursor-pointer"
                      >
                        {key}
                      </button>
                    ))}
                    {detailData.related.codeNodeKeys.length === 0 && (
                      <p className="text-xs text-[var(--text-muted)]">연결된 코드가 없습니다.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-purple-300">
                    <BookOpen className="h-3.5 w-3.5" /> 연결된 LLM 위키
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {detailData.related.wikiPages.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => jumpToWikiPage(w.slug)}
                        className="rounded border border-purple-500/30 bg-purple-500/10 px-2 py-1 text-xs text-purple-200 hover:bg-purple-500/20 cursor-pointer"
                      >
                        {w.title}
                      </button>
                    ))}
                    {detailData.related.wikiPages.length === 0 && (
                      <p className="text-xs text-[var(--text-muted)]">연결된 위키가 없습니다.</p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-[var(--text-muted)]">
            좌측에서 지식 항목을 선택하거나 새 지식을 기록하세요.
          </div>
        )}
      </div>
      </div>
      )}
    </div>
  );
};
