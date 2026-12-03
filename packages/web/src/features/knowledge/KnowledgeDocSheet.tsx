import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Box, Download, Edit3, FileText, Paperclip, Plus, Tag, Trash2, Upload, X } from 'lucide-react';
import type { DocumentCategory, KnowledgeItem, KnowledgeType, UpdateKnowledgeInput } from '@devatlas/shared';
import { api } from '../../api/client';
import { EntityMarkdown } from '../../components/EntityMarkdown';
import { GovBadge, relativeTime, useIsMobile } from '../../components/space/primitives';
import { isEditableEventTarget, isPlainEscapeEvent } from '../../components/space/escape-navigation';
import type { ProjectMeta } from '../../components/space/project-meta';
import { useWorkspaceStore } from '../../stores/workspace';
import { KNOWLEDGE_TYPES, locateInLibrary, typeMeta } from './knowledge-meta';
import {
  buildWingPlacementDefaults,
  LIBRARY_FLOOR_CONFIG,
  SHELF_TAG_PREFIX,
  shelfTagFor,
  type LibraryFloorDefinition,
} from './knowledge-library-model';

const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024;

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(chunks.join(''));
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function fileExtLabel(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return 'FILE';
  return name.slice(dot + 1).toUpperCase().slice(0, 6);
}

function titleFromFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name).trim();
}

export type DocSheetState =
  | { mode: 'view'; item: KnowledgeItem; project: ProjectMeta }
  | { mode: 'create'; project: ProjectMeta | null; linkedCodeKey?: string; initialFloor?: number; initialWingId?: string };

interface KnowledgeDocSheetProps {
  state: DocSheetState;
  projects: ProjectMeta[];
  fixedProject?: boolean;
  floorConfig?: LibraryFloorDefinition[];
  onClose: () => void;
  onCreated: (item: KnowledgeItem) => void;
}

/** 도서관 지식 문서 시트 — 읽기 좋은 문서 모드. Code World · 중앙정부 위키로 연결된다. */
export const KnowledgeDocSheet: React.FC<KnowledgeDocSheetProps> = ({
  state,
  projects,
  fixedProject = false,
  floorConfig = LIBRARY_FLOOR_CONFIG,
  onClose,
  onCreated,
}) => {
  const queryClient = useQueryClient();
  const mobile = useIsMobile();
  const jumpToProjectCodeNode = useWorkspaceStore((s) => s.jumpToProjectCodeNode);
  const jumpToProjectWiki = useWorkspaceStore((s) => s.jumpToProjectWiki);
  const jumpToKnowledge = useWorkspaceStore((s) => s.jumpToKnowledge);

  const [editing, setEditing] = useState(state.mode === 'create');
  const [projectSlug, setProjectSlug] = useState<string>(
    state.mode === 'view' ? state.project.slug : (state.project?.slug ?? projects[0]?.slug ?? ''),
  );
  const [title, setTitle] = useState('');
  const [type, setType] = useState<KnowledgeType>('decision');
  const [selectedFloorNum, setSelectedFloorNum] = useState<number>(floorConfig[0]?.floorNumber ?? 1);
  const [selectedWingId, setSelectedWingId] = useState<string>(floorConfig[0]?.wings[0]?.id ?? '');
  const [editRevision, setEditRevision] = useState<number | null>(null);
  const [summary, setSummary] = useState('');
  const [contentMd, setContentMd] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [linkedCodeKey, setLinkedCodeKey] = useState('');
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [notesRevision, setNotesRevision] = useState<number | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);

  const stripInternalTags = (tags: string[]) =>
    tags.filter((t) => !t.trim().toLowerCase().startsWith(SHELF_TAG_PREFIX));

  useEffect(() => {
    if (state.mode === 'create') {
      setEditing(true);
      setTitle('');
      setType(state.project?.isPersonal ? 'document' : 'decision');
      const targetFloor =
        (state.initialWingId
          ? floorConfig.find((f) => f.wings.some((w) => w.id === state.initialWingId))
          : undefined) ??
        (state.initialFloor !== undefined
          ? floorConfig.find((f) => f.floorNumber === state.initialFloor)
          : undefined) ??
        floorConfig[0];
      const targetWingId =
        (state.initialWingId && targetFloor?.wings.some((w) => w.id === state.initialWingId)
          ? state.initialWingId
          : targetFloor?.wings[0]?.id) ?? '';
      setSelectedFloorNum(targetFloor?.floorNumber ?? 1);
      setSelectedWingId(targetWingId);
      setSummary('');
      setTagsInput('');
      setLinkedCodeKey(state.linkedCodeKey ?? '');
      setContentMd(state.linkedCodeKey ? `관련 코드 노드: [[${state.linkedCodeKey}]]\n\n### 배경 및 결정 사항\n- ` : '');
      if (state.project) setProjectSlug(state.project.slug);
    } else {
      setEditing(false);
      setProjectSlug(state.project.slug);
    }
    setPendingFiles([]);
    setFileError(null);
    setDraggingFiles(false);
    setEditingNotes(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    state.mode === 'view'
      ? state.item.id
      : `new:${state.linkedCodeKey ?? ''}:${state.initialFloor ?? ''}:${state.initialWingId ?? ''}`,
  ]);

  const viewItem = state.mode === 'view' ? state.item : null;
  const { data: detail } = useQuery({
    queryKey: ['knowledge-detail', projectSlug, viewItem?.id],
    queryFn: () => api.knowledge.get(projectSlug, viewItem!.id),
    enabled: Boolean(viewItem),
  });
  const { data: graphData } = useQuery({
    queryKey: ['graph', projectSlug],
    queryFn: () => api.analysis.getGraph(projectSlug),
    enabled: Boolean(projectSlug) && !projects.find((p) => p.slug === projectSlug)?.isPersonal,
  });
  const categoryLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of graphData?.graph?.nodes ?? []) map.set(n.canonicalKey, n.categoryKey);
    return map;
  }, [graphData]);

  const item = detail?.item ?? viewItem;
  const related = detail?.related;
  const project = projects.find((p) => p.slug === projectSlug) ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPlainEscapeEvent(e) || isEditableEventTarget(e.target)) return;
      if (useWorkspaceStore.getState().searchModalOpen || useWorkspaceStore.getState().settingsOpen) return;
      e.preventDefault();
      if (editingNotes) setEditingNotes(false);
      else if (editing && state.mode === 'view') setEditing(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, editingNotes, onClose, state.mode]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['knowledge', projectSlug] });
    void queryClient.invalidateQueries({ queryKey: ['knowledge-detail', projectSlug] });
  };
  const refreshItem = (updated: KnowledgeItem) => {
    queryClient.setQueryData<typeof detail>(['knowledge-detail', projectSlug, updated.id], (cached) =>
      cached && { ...cached, item: updated });
    invalidate();
  };

  const parseTags = () =>
    tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0 && !t.toLowerCase().startsWith(SHELF_TAG_PREFIX));

  const resolvePlacementForWing = (wingId: string, baseTags: string[]) => {
    const cleanTags = stripInternalTags(baseTags);
    const defaults = buildWingPlacementDefaults(wingId, floorConfig);
    if (defaults.docCategory) {
      return { docCategory: defaults.docCategory, tags: cleanTags };
    }
    const nextTags = [...cleanTags];
    const hasTag = (candidate: string) => nextTags.some((t) => t.trim().toLowerCase() === candidate.trim().toLowerCase());
    const explicit = shelfTagFor(wingId);
    if (wingId && !hasTag(explicit)) nextTags.push(explicit);
    for (const extra of defaults.tags) {
      if (!extra.toLowerCase().startsWith(SHELF_TAG_PREFIX) && !hasTag(extra)) {
        nextTags.push(extra);
      }
    }
    return { docCategory: null as DocumentCategory | null, tags: nextTags };
  };

  const uploadFilesForItem = async (targetProjectSlug: string, itemId: string, files: File[]): Promise<KnowledgeItem | null> => {
    let latest: KnowledgeItem | null = null;
    for (const file of files) {
      if (file.size > MAX_ARTIFACT_BYTES) {
        throw new Error(`"${file.name}" 파일이 25MB 제한을 초과합니다.`);
      }
      const b64 = await fileToBase64(file);
      const res = await api.knowledge.attachArtifact(
        targetProjectSlug,
        itemId,
        file.name,
        b64,
        file.type || 'application/octet-stream',
      );
      latest = res.item;
    }
    return latest;
  };

  const queuePendingFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (!incoming.length) return;
    const valid: File[] = [];
    const oversized: string[] = [];
    for (const f of incoming) {
      if (f.size > MAX_ARTIFACT_BYTES) oversized.push(f.name);
      else valid.push(f);
    }
    setFileError(
      oversized.length > 0
        ? `파일당 최대 25MB까지 저장할 수 있습니다: ${oversized.join(', ')}`
        : null,
    );
    if (valid.length > 0) {
      setPendingFiles((prev) => [...prev, ...valid]);
      setTitle((prev) => (prev.trim() ? prev : titleFromFileName(valid[0]!.name)));
    }
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const placement = resolvePlacementForWing(selectedWingId, parseTags());
      const created = await api.knowledge.create(projectSlug, {
        type,
        docCategory: placement.docCategory,
        title: title.trim(),
        summary: summary.trim(),
        contentMd,
        status: 'active',
        tags: placement.tags,
        sourceTool: 'web',
        linkedRefs: linkedCodeKey.trim() ? [{ targetType: 'code_node' as const, targetId: linkedCodeKey.trim() }] : undefined,
      });
      if (pendingFiles.length > 0) {
        const updated = await uploadFilesForItem(projectSlug, created.item.id, pendingFiles);
        if (updated) return { item: updated };
      }
      return created;
    },
    onSuccess: (res) => {
      setPendingFiles([]);
      setFileError(null);
      invalidate();
      onCreated(res.item);
    },
  });
  const updateMutation = useMutation({
    mutationFn: async ({ id, revision }: { id: string; revision: number }) => {
      const placement = resolvePlacementForWing(selectedWingId, parseTags());
      const updated = await api.knowledge.update(projectSlug, id, {
        expectedRevision: revision,
        type,
        docCategory: placement.docCategory,
        title: title.trim(),
        summary: summary.trim(),
        contentMd,
        tags: placement.tags,
      });
      if (pendingFiles.length > 0) {
        const withFiles = await uploadFilesForItem(projectSlug, id, pendingFiles);
        if (withFiles) return { item: withFiles };
      }
      return updated;
    },
    onSuccess: ({ item: updated }) => {
      setPendingFiles([]);
      setFileError(null);
      refreshItem(updated);
      setEditing(false);
    },
  });
  const patchMutation = useMutation({
    mutationFn: ({ id, ...input }: Pick<UpdateKnowledgeInput, 'docCategory' | 'userNotesMd' | 'status' | 'tags'> & { id: string; expectedRevision: number }) =>
      api.knowledge.update(projectSlug, id, input),
    onSuccess: ({ item: updated }, input) => {
      refreshItem(updated);
      if (input.userNotesMd !== undefined) setEditingNotes(false);
    },
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.knowledge.delete(projectSlug, id),
    onSuccess: () => {
      invalidate();
      onClose();
    },
  });
  const attachMutation = useMutation({
    mutationFn: async (p: { id: string; files: File[] }) => {
      setFileError(null);
      return uploadFilesForItem(projectSlug, p.id, p.files);
    },
    onSuccess: (updated) => {
      if (updated) refreshItem(updated);
      else invalidate();
    },
    onError: (err) => {
      setFileError(err instanceof Error ? err.message : String(err));
    },
  });
  const deleteArtifactMutation = useMutation({
    mutationFn: (p: { id: string; relativePath: string }) =>
      api.knowledge.deleteArtifact(projectSlug, p.id, p.relativePath),
    onSuccess: ({ item: updated }) => refreshItem(updated),
    onError: (err) => {
      setFileError(err instanceof Error ? err.message : String(err));
    },
  });

  const startEdit = (it: KnowledgeItem) => {
    setEditing(true);
    setTitle(it.title);
    setType(it.type);
    const currentLoc = locateInLibrary(it, floorConfig);
    const fallbackFloor = floorConfig[0];
    setSelectedFloorNum(currentLoc?.floor ?? fallbackFloor?.floorNumber ?? 1);
    setSelectedWingId(currentLoc?.wingId ?? fallbackFloor?.wings[0]?.id ?? '');
    setEditRevision(it.revision);
    setSummary(it.summary);
    setContentMd(it.contentMd);
    setTagsInput(stripInternalTags(it.tags).join(', '));
    setPendingFiles([]);
    setFileError(null);
  };

  const selectedFloorDef = floorConfig.find((f) => f.floorNumber === selectedFloorNum) ?? floorConfig[0];
  const loc = item ? locateInLibrary(item, floorConfig) : null;
  const crumb = loc ? `${loc.code} · ${loc.wing}` : state.mode === 'create' ? '새 지식' : '도서관';
  const firstCode = related?.codeNodeKeys[0] ?? null;

  const form = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim() || !projectSlug) return;
        if (state.mode === 'view') {
          if (item && editRevision !== null) updateMutation.mutate({ id: item.id, revision: editRevision });
        } else createMutation.mutate();
      }}
      className="flex flex-col gap-4"
      aria-label={state.mode === 'create' ? '새 지식 기록' : '지식 수정'}
    >
      <h1 className="m-0 text-[22px] font-bold tracking-[-0.02em]">{state.mode === 'create' ? '새 지식 기록' : '지식 수정'}</h1>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1.5 sm:col-span-3">
          <span className="dim text-xs">제목</span>
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="예: 랜덤포레스트 과제 자료" />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">층</span>
          <select
            className="field"
            aria-label="배치할 층"
            value={selectedFloorDef?.floorNumber ?? 1}
            onChange={(e) => {
              const nextNum = Number(e.target.value);
              const nextFloor = floorConfig.find((f) => f.floorNumber === nextNum);
              setSelectedFloorNum(nextNum);
              if (nextFloor?.wings[0]) setSelectedWingId(nextFloor.wings[0].id);
            }}
          >
            {floorConfig.map((f) => (
              <option key={f.floorNumber} value={f.floorNumber}>
                {f.code} · {f.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">서재</span>
          <select
            className="field"
            aria-label="배치할 서재"
            value={selectedWingId}
            onChange={(e) => setSelectedWingId(e.target.value)}
          >
            {(selectedFloorDef?.wings ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">유형</span>
          <select className="field" value={type} onChange={(e) => setType(e.target.value as KnowledgeType)}>
            {KNOWLEDGE_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        {state.mode === 'create' && (
          <label className="flex flex-col gap-1.5">
            <span className="dim text-xs">저장 위치</span>
            <select className="field" value={projectSlug} onChange={(e) => { setProjectSlug(e.target.value); setLinkedCodeKey(''); }} disabled={fixedProject} required>
              {projects.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={`flex flex-col gap-1.5 ${state.mode === 'create' ? 'sm:col-span-2' : 'sm:col-span-3'}`}>
          <span className="dim text-xs">한 줄 요약</span>
          <input className="field" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="핵심 결론이나 자료 설명 요약" />
        </label>
        <label className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="dim text-xs">태그 (쉼표 구분)</span>
          <input className="field" value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} placeholder="architecture, sqlite" />
        </label>
        {state.mode === 'create' && !project?.isPersonal && (
          <label className="flex flex-col gap-1.5">
            <span className="dim text-xs">연결 코드 키 (선택)</span>
            <input className="field mono" value={linkedCodeKey} onChange={(e) => setLinkedCodeKey(e.target.value)} placeholder="file:src/…" />
          </label>
        )}
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="dim text-xs">
          내용 Markdown (선택 · <code>[[file:경로]]</code> · <code>[[wiki:slug]]</code> 링크 자동 연결)
        </span>
        <textarea className="field mono" rows={9} value={contentMd} onChange={(e) => setContentMd(e.target.value)} placeholder="본문 없이 파일만 첨부해 저장할 수도 있습니다." />
      </label>
      <div className="flex flex-col gap-2">
        <span className="dim text-xs">파일 첨부 (PDF · PPTX · DOCX · XLSX · CSV · IPYNB · 이미지 · ZIP 등 모든 형식, 파일당 최대 25MB)</span>
        <label
          className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-4 text-center transition-colors ${
            draggingFiles ? 'border-[var(--acc)] bg-[var(--acc)]/10' : 'border-[var(--line)] bg-[var(--bg-2)]/60 hover:border-[var(--fg-3)]'
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingFiles(true);
          }}
          onDragLeave={() => setDraggingFiles(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDraggingFiles(false);
            if (e.dataTransfer.files?.length) queuePendingFiles(e.dataTransfer.files);
          }}
        >
          <Upload className="h-4 w-4 text-[var(--fg-2)]" />
          <span className="text-[12.5px] font-medium text-[var(--fg)]">클릭해서 파일 선택 또는 여기로 드래그 앤 드롭</span>
          <span className="dim text-[11px]">제목이 비어 있으면 첫 번째 파일 이름으로 자동 입력됩니다</span>
          <input
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) queuePendingFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
        {pendingFiles.length > 0 && (
          <div className="panel divide-y divide-[var(--line)]">
            {pendingFiles.map((f, idx) => (
              <div key={`${f.name}-${f.size}-${idx}`} className="flex items-center gap-2 px-3 py-2 text-[12px]">
                <span className="badge mono shrink-0" style={{ height: 20, fontSize: 10 }}>{fileExtLabel(f.name)}</span>
                <span className="mono min-w-0 flex-1 truncate">{f.name}</span>
                <span className="dim shrink-0 text-[11px]">{formatFileSize(f.size)}</span>
                <button
                  type="button"
                  className="btn ghost ic"
                  style={{ width: 24, height: 24 }}
                  aria-label={`${f.name} 제거`}
                  onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {fileError && <p role="alert" className="m-0 text-xs text-[var(--err)]">{fileError}</p>}
      </div>
      <p className="dim m-0 text-xs">지식과 첨부 파일은 대상 Git 저장소 밖(DevAtlas 데이터 디렉터리)에 안전하게 보관됩니다.</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={() => (state.mode === 'create' ? onClose() : setEditing(false))}>
          취소
        </button>
        <button type="submit" className="btn pri lg" disabled={createMutation.isPending || updateMutation.isPending || !projectSlug}>
          {createMutation.isPending || updateMutation.isPending ? '저장 중…' : '저장'}
        </button>
      </div>
      {(createMutation.error || updateMutation.error) && (
        <p className="m-0 text-xs text-[var(--err)]">{String((createMutation.error ?? updateMutation.error) as Error)}</p>
      )}
    </form>
  );

  const body =
    editing || !item ? (
      form
    ) : (
      <div className="flex flex-col gap-[18px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="badge" style={{ color: typeMeta(item.type).color }}>
            {typeMeta(item.type).label}
          </span>
          <select
            aria-label="상태"
            className="badge cursor-pointer border-0"
            value={item.status}
            disabled={patchMutation.isPending}
            onChange={(e) => patchMutation.mutate({ id: item.id, expectedRevision: item.revision, status: e.target.value as KnowledgeItem['status'] })}
            style={{ color: item.status === 'active' ? 'var(--ok)' : 'var(--fg-2)', background: item.status === 'active' ? 'var(--ok-bg)' : 'var(--bg-2)' }}
          >
            <option value="active">active</option>
            <option value="superseded">superseded</option>
            <option value="archived">archived</option>
          </select>
          {project && (
            <span className="badge">
              <span className="h-2 w-2 rounded-full" style={{ background: project.color }} />
              {project.name}
            </span>
          )}
          {item.isAutoCollected && <span className="badge s-info">자동 수집</span>}
          {item.isAutoCollected && !item.sourceExists && <span className="badge s-err">원본 파일 없음</span>}
        </div>
        {patchMutation.error && <p role="alert" className="m-0 text-xs text-[var(--err)]">{patchMutation.error.message}</p>}
        <h1 className="m-0 font-bold tracking-[-0.02em]" style={{ fontSize: mobile ? 22 : 26, lineHeight: 1.35 }}>
          {item.title}
        </h1>
        <p className="muted -mt-2 mb-0 text-[14px]">
          {item.summary ? `${item.summary} · ` : ''}
          {relativeTime(item.updatedAt)} · {item.sourceTool}
          {item.sourcePath ? <span className="mono"> · {item.sourcePath}</span> : null}
        </p>
        {stripInternalTags(item.tags).length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {stripInternalTags(item.tags).map((t) => (
              <span key={t} className="badge">
                <Tag className="h-3 w-3" /> {t}
              </span>
            ))}
          </div>
        )}

        <div className={mobile ? 'flex flex-col gap-5' : 'grid gap-8'} style={mobile ? undefined : { gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)' }}>
          <div className="flex flex-col gap-4" style={{ fontSize: mobile ? 15 : 14, lineHeight: 1.75 }}>
            <EntityMarkdown content={item.contentMd || '_내용 없음_'} categoryLookup={categoryLookup} />

            {item.isAutoCollected && (
              <div className="flex flex-col gap-2 border-t border-[var(--line)] pt-3">
                <div className="flex items-center">
                  <span className="sec flex-1">사용자 메모 (원본과 분리 보관 · 재분석 시 유지)</span>
                  {!editingNotes && (
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => {
                        setNotesDraft(item.userNotesMd ?? '');
                        setNotesRevision(item.revision);
                        setEditingNotes(true);
                      }}
                    >
                      메모 편집
                    </button>
                  )}
                </div>
                {editingNotes ? (
                  <>
                    <textarea className="field mono" rows={4} value={notesDraft} onChange={(e) => setNotesDraft(e.target.value)} />
                    <div className="flex justify-end gap-1.5">
                      <button type="button" className="btn" onClick={() => setEditingNotes(false)}>
                        취소
                      </button>
                      <button type="button" className="btn pri" disabled={patchMutation.isPending || notesRevision === null} onClick={() => {
                        if (notesRevision !== null) patchMutation.mutate({ id: item.id, expectedRevision: notesRevision, userNotesMd: notesDraft });
                      }}>
                        메모 저장
                      </button>
                    </div>
                  </>
                ) : item.userNotesMd ? (
                  <EntityMarkdown content={item.userNotesMd} categoryLookup={categoryLookup} />
                ) : (
                  <span className="dim text-xs">추가된 메모가 없습니다.</span>
                )}
              </div>
            )}
            <label className="dim flex flex-wrap items-center gap-2 text-xs">
              도서관 서재 위치
              <select
                className="field"
                aria-label="도서관 서재 위치"
                style={{ width: 'auto', padding: '3px 8px', fontSize: 12 }}
                value={loc?.wingId ?? ''}
                disabled={patchMutation.isPending}
                onChange={(e) => {
                  const nextWingId = e.target.value;
                  if (!nextWingId) return;
                  const placement = resolvePlacementForWing(nextWingId, item.tags);
                  patchMutation.mutate({
                    id: item.id,
                    expectedRevision: item.revision,
                    docCategory: placement.docCategory,
                    tags: placement.tags,
                  });
                }}
              >
                {floorConfig.map((f) => (
                  <optgroup key={f.floorNumber} label={`${f.code} · ${f.title}`}>
                    {f.wings.map((w) => (
                      <option key={w.id} value={w.id}>
                        {f.code} · {w.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-col gap-3.5">
            {firstCode && project && (
              <button
                type="button"
                className="panel flex cursor-pointer flex-col gap-1.5 p-3 text-left text-[var(--fg)] hover:bg-[var(--bg-2)]"
                onClick={() => jumpToProjectCodeNode(project.slug, firstCode)}
              >
                <span className="flex items-center gap-2 font-semibold">
                  <Box className="h-4 w-4" /> {project.name} Code World에서 보기
                </span>
                <span className="mono dim truncate text-[11.5px]">→ {firstCode.replace(/^(file|symbol|category|dir):/, '')}</span>
              </button>
            )}
            {(related?.codeNodeKeys.length ?? 0) > 1 && project && (
              <div className="flex flex-wrap gap-1">
                {related!.codeNodeKeys.slice(1, 10).map((k) => (
                  <button key={k} type="button" className="code-link" onClick={() => jumpToProjectCodeNode(project.slug, k)}>
                    {k.replace(/^(file|symbol|category|dir):/, '')}
                  </button>
                ))}
              </div>
            )}
            {project &&
              related?.wikiPages.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  className="panel flex cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-[13px] text-[var(--fg)] hover:bg-[var(--bg-2)]"
                  onClick={() => jumpToProjectWiki(project.slug, w.slug)}
                >
                  <GovBadge size={22} radius={6} />
                  <span className="min-w-0 flex-1 truncate">중앙정부 위키 › {w.title}</span>
                </button>
              ))}
            {(related?.knowledgeItems.length ?? 0) > 0 && (
              <div>
                <div className="sec mb-1.5">연결된 지식</div>
                <div className="panel">
                  {related!.knowledgeItems
                    .filter((k) => k.id !== item.id)
                    .map((k) => (
                      <button
                        key={k.id}
                        type="button"
                        className="row w-full cursor-pointer border-x-0 border-t-0 bg-transparent text-left text-[var(--fg)] hover:bg-[var(--bg-2)]"
                        style={{ minHeight: 40, padding: '0 10px', gap: 10 }}
                        onClick={() => jumpToKnowledge(k.id)}
                      >
                        <span className="dot" style={{ background: typeMeta(k.type as KnowledgeType).color }} />
                        <span className="min-w-0 flex-1 truncate">{k.title}</span>
                      </button>
                    ))}
                </div>
              </div>
            )}
            <div
              className={`rounded-lg transition-colors ${draggingFiles ? 'ring-1 ring-[var(--acc)] bg-[var(--acc)]/5 p-1.5 -m-1.5' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingFiles(true);
              }}
              onDragLeave={() => setDraggingFiles(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDraggingFiles(false);
                const files = Array.from(e.dataTransfer.files ?? []);
                if (files.length > 0) attachMutation.mutate({ id: item.id, files });
              }}
            >
              <div className="mb-1.5 flex items-center">
                <span className="sec flex-1">
                  <Paperclip className="mr-1 inline h-3 w-3" />
                  첨부 파일 {item.artifacts.length}
                </span>
                <label className="btn ghost cursor-pointer">
                  <Plus className="h-3.5 w-3.5" /> {attachMutation.isPending ? '업로드 중…' : '파일 추가'}
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    disabled={attachMutation.isPending}
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      if (files.length > 0) attachMutation.mutate({ id: item.id, files });
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              {fileError && <p role="alert" className="mb-1.5 mt-0 text-xs text-[var(--err)]">{fileError}</p>}
              {item.artifacts.length === 0 ? (
                <p className="dim m-0 rounded-md border border-dashed border-[var(--line)] px-3 py-2.5 text-center text-xs">
                  PDF · 문서 · 이미지 · CSV · ZIP 등 파일을 여기로 끌어다 놓거나 위 버튼으로 추가할 수 있습니다.
                </p>
              ) : (
                <div className="panel divide-y divide-[var(--line)]">
                  {item.artifacts.map((art) => (
                    <div
                      key={art.relativePath}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] hover:bg-[var(--bg-2)]"
                      style={{ minHeight: 38 }}
                    >
                      <span className="badge mono shrink-0" style={{ height: 20, fontSize: 10 }}>
                        <FileText className="h-2.5 w-2.5" /> {fileExtLabel(art.name)}
                      </span>
                      <a
                        href={`/api/v1/projects/${encodeURIComponent(projectSlug)}/knowledge/${encodeURIComponent(item.id)}/artifacts/${encodeURIComponent(art.relativePath)}`}
                        download={art.name}
                        className="mono min-w-0 flex-1 truncate text-[var(--fg)] no-underline hover:underline"
                        title={`${art.name} 다운로드`}
                      >
                        {art.name}
                      </a>
                      <span className="dim shrink-0 text-[11px]">{formatFileSize(art.sizeBytes)}</span>
                      <a
                        href={`/api/v1/projects/${encodeURIComponent(projectSlug)}/knowledge/${encodeURIComponent(item.id)}/artifacts/${encodeURIComponent(art.relativePath)}`}
                        download={art.name}
                        className="btn ghost ic shrink-0"
                        style={{ width: 24, height: 24 }}
                        aria-label={`${art.name} 다운로드`}
                        title="다운로드"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                      <button
                        type="button"
                        className="btn ghost ic shrink-0"
                        style={{ width: 24, height: 24 }}
                        aria-label={`${art.name} 삭제`}
                        title="첨부 삭제"
                        disabled={deleteArtifactMutation.isPending}
                        onClick={() => {
                          if (window.confirm(`"${art.name}" 첨부 파일을 삭제할까요?`)) {
                            deleteArtifactMutation.mutate({ id: item.id, relativePath: art.relativePath });
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--err)]" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );

  const headerActions =
    item && !editing ? (
      <>
        <button type="button" className={`btn ghost ic ${mobile ? 'tl' : ''}`} aria-label="편집" title="편집" onClick={() => startEdit(item)}>
          <Edit3 className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={`btn ghost ic ${mobile ? 'tl' : ''}`}
          aria-label="삭제"
          title="삭제"
          onClick={() => {
            if (window.confirm('이 지식을 삭제할까요?')) deleteMutation.mutate(item.id);
          }}
        >
          <Trash2 className="h-4 w-4 text-[var(--err)]" />
        </button>
      </>
    ) : null;

  if (mobile) {
    return (
      <div role="dialog" aria-label="지식 문서" className="anim-sheet absolute inset-0 z-[52] flex flex-col bg-[var(--bg)]">
        <header className="flex items-center gap-1.5 pl-1.5 pr-2" style={{ paddingTop: 'calc(12px + env(safe-area-inset-top))', paddingBottom: 6 }}>
          <button type="button" className="btn ghost tl ic" aria-label="도서관으로" onClick={onClose}>
            <ArrowLeft className="h-5 w-5" />
          </button>
          <span className="dim min-w-0 flex-1 truncate text-[13px]">{crumb}</span>
          {headerActions}
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-1" style={{ paddingBottom: firstCode ? 120 : 40 }}>
          {body}
        </div>
        {!editing && firstCode && project && (
          <div className="absolute inset-x-0 bottom-0 border-t border-[var(--line)] bg-[var(--bg-1)] px-4 pt-2.5" style={{ paddingBottom: 'calc(14px + env(safe-area-inset-bottom))' }}>
            <button type="button" className="btn pri tl w-full justify-center" onClick={() => jumpToProjectCodeNode(project.slug, firstCode)}>
              <Box className="h-4 w-4" /> {project.name} Code World에서 보기
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <div aria-hidden="true" className="anim-fade absolute inset-0 z-[35]" style={{ background: 'rgba(8,10,16,.3)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }} onClick={onClose} />
      <div
        role="dialog"
        aria-label="지식 문서"
        className="anim-sheet absolute bottom-4 left-1/2 top-14 z-[36] flex -translate-x-1/2 flex-col overflow-hidden border border-[var(--line)] bg-[var(--bg-1)]"
        style={{ width: 'min(860px, calc(100% - 48px))', borderRadius: 14, boxShadow: 'var(--shadow)' }}
      >
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--line)] pl-4 pr-3">
          <button type="button" className="btn ghost" onClick={onClose}>
            <ArrowLeft className="h-3.5 w-3.5" /> {crumb}
          </button>
          <div className="flex-1" />
          {headerActions}
          <button type="button" className="btn ghost ic" aria-label="닫기 (Esc)" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-12 py-[30px]">{body}</div>
      </div>
    </>
  );
};
