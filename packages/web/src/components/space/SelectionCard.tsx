import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, ChevronDown, ChevronUp, Crosshair, Edit3, Lightbulb, Plus, X } from 'lucide-react';
import { CodeOverviewSchema, type CodeEdge, type CodeOverview } from '@devatlas/shared';
import { api } from '../../api/client';
import type { CodeWorldModel } from '../../features/code-world/world-model';
import { useWorkspaceStore } from '../../stores/workspace';
import { describeCodeNode, sourceDescription } from './code-summary';
import { RELATION_COLORS } from './primitives';

interface SelectionCardProps {
  projectSlug: string;
  nodeKey: string;
  world: CodeWorldModel | null;
  large?: boolean;
  onClose: () => void;
}

const KIND_LABEL: Record<string, string> = {
  file: '건물 · 파일',
  category: '국가',
  dir: '디렉터리',
  class: '심볼 · class',
  interface: '심볼 · interface',
  function: '심볼 · function',
  method: '심볼 · method',
};

const FACT_LABEL: Record<CodeOverview['facts'][number]['kind'], string> = {
  route: '라우트 등록 형태', branch: '조건', await: '완료 대기', return: '반환', throw: '예외', write: '속성 변경', call: '호출',
};

function shortKey(key: string): string {
  return key.replace(/^(file|symbol|category|dir):/, '');
}

const RelRow: React.FC<{ edge: CodeEdge; dir: 'out' | 'in'; onGo: (key: string) => void }> = ({ edge, dir, onGo }) => {
  const other = dir === 'out' ? edge.targetKey : edge.sourceKey;
  return (
    <button
      type="button"
      onClick={() => onGo(other)}
      className="flex w-full cursor-pointer items-center gap-2 rounded border-0 bg-transparent px-0 py-0.5 text-left text-[12px] text-[var(--fg)] hover:text-[var(--accent)]"
    >
      <span className="shrink-0" style={{ width: 16, borderTop: `2.5px solid ${RELATION_COLORS[edge.kind] ?? '#8E96A3'}` }} />
      <span className="mono min-w-0 flex-1 truncate text-[11.5px]">
        {dir === 'out' ? '→' : '←'} {shortKey(other).split('/').slice(-2).join('/')}
      </span>
      <span className="dim shrink-0">{edge.kind}</span>
    </button>
  );
};

/**
 * 선택했을 때만 나타나는 카드 — 기존 InspectorDrawer 내용을 카드로 재구성.
 * "자세히"는 같은 카드를 아래로 확장(최대 60vh)하며 고정 사이드 패널을 쓰지 않는다.
 */
export const SelectionCard: React.FC<SelectionCardProps> = ({ projectSlug, nodeKey, world, large = false, onClose }) => {
  const queryClient = useQueryClient();
  const focusedNodeKey = useWorkspaceStore((s) => s.focusedNodeKey);
  const setFocusedNode = useWorkspaceStore((s) => s.setFocusedNode);
  const jumpToCodeNode = useWorkspaceStore((s) => s.jumpToCodeNode);
  const jumpToWikiPage = useWorkspaceStore((s) => s.jumpToWikiPage);
  const jumpToKnowledge = useWorkspaceStore((s) => s.jumpToKnowledge);
  const startKnowledgeForNode = useWorkspaceStore((s) => s.startKnowledgeForNode);
  const startWikiForNode = useWorkspaceStore((s) => s.startWikiForNode);
  const [more, setMore] = useState(false);
  const [editingDesc, setEditingDesc] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [keyPointsDraft, setKeyPointsDraft] = useState('');

  const country = world?.countryByKey.get(nodeKey) ?? null;

  const { data: inspected, isLoading } = useQuery({
    queryKey: ['node-inspect', projectSlug, nodeKey],
    queryFn: () => api.analysis.inspectNode(projectSlug, nodeKey),
  });
  const node = inspected?.node;
  const description = inspected?.description ?? null;
  const filePath = node?.filePath ?? null;

  useEffect(() => {
    setEditingDesc(false);
  }, [projectSlug, nodeKey]);

  const saveDescriptionMutation = useMutation({
    mutationFn: () =>
      api.analysis.upsertNodeDescription(projectSlug, {
        canonicalKey: nodeKey,
        summary: summaryDraft.trim(),
        detailsMd: description?.detailsMd ?? '',
        keyPoints: keyPointsDraft
          .split(/\r?\n/)
          .map((line) => line.replace(/^[-•*]\s*/, '').trim())
          .filter(Boolean)
          .slice(0, 8),
        source: 'manual',
      }),
    onSuccess: () => {
      setEditingDesc(false);
      void queryClient.invalidateQueries({ queryKey: ['node-inspect', projectSlug, nodeKey] });
    },
  });

  const startEditDescription = () => {
    setSummaryDraft(description?.summary ?? '');
    setKeyPointsDraft((description?.keyPoints ?? []).join('\n'));
    setEditingDesc(true);
  };
  const overview = CodeOverviewSchema.safeParse(node?.metadata.codeOverview).data;
  const overviewFacts = overview?.facts ?? [];
  const visibleFacts = more ? overviewFacts : Object.keys(FACT_LABEL).flatMap((kind) =>
    overviewFacts.filter((entry) => entry.kind === kind).slice(0, kind === 'route' || kind === 'return' ? 2 : 1),
  ).slice(0, 6);
  const { data: preview, isLoading: previewLoading } = useQuery({
    queryKey: ['file-preview', projectSlug, filePath],
    queryFn: () => api.projects.previewFile(projectSlug, filePath!),
    enabled: Boolean(filePath) && more && !country,
  });

  const outEdges = useMemo(() => (inspected?.outgoingEdges ?? []).filter((e) => e.kind !== 'contains'), [inspected]);
  const inEdges = useMemo(() => (inspected?.incomingEdges ?? []).filter((e) => e.kind !== 'contains'), [inspected]);

  const countryFlights = useMemo(() => {
    if (!country || !world) return [];
    return world.flightRoutes
      .filter((r) => r.sourceId === country.key || r.targetId === country.key)
      .sort((a, b) => b.weight - a.weight);
  }, [country, world]);

  const building = world?.buildingByKey.get(nodeKey) ?? null;
  const city = building ? world?.cityById.get(building.cityId) ?? null : null;
  const isFocused = focusedNodeKey === nodeKey;
  const btnCls = large ? 'btn tl' : 'btn';
  const documented = !overview?.documentation && node && preview && more ? sourceDescription(node, preview.content) : null;

  const renderCode = () => {
    if (!filePath) return <p className="dim m-0 text-xs">국가·디렉터리에는 단일 소스 파일이 없습니다.</p>;
    if (previewLoading) return <p className="dim m-0 text-xs">소스 코드를 불러오는 중…</p>;
    if (!preview) return <p className="m-0 text-xs text-[var(--err)]">파일을 불러올 수 없습니다.</p>;
    const lines = preview.content.split(/\r?\n/);
    const start = node?.startLine ?? 1;
    const end = node?.endLine ?? lines.length;
    const s0 = Math.max(0, start - 4);
    const s1 = Math.min(lines.length, Math.max(end + 4, s0 + 40));
    return (
      <pre className="mono m-0 max-h-56 overflow-auto rounded-md bg-[var(--bg-2)] p-2 text-[11px] leading-[1.5] text-[var(--fg-2)]">
        {lines.slice(s0, s1).map((line, i) => {
          const no = s0 + i + 1;
          const inRange = node?.kind !== 'file' && no >= start && no <= end;
          return (
            <div key={no} className="flex gap-2" style={inRange ? { background: 'var(--accent-soft)', color: 'var(--fg)' } : undefined}>
              <span className="w-7 shrink-0 select-none text-right text-[var(--fg-3)]">{no}</span>
              <span className="whitespace-pre">{line}</span>
            </div>
          );
        })}
      </pre>
    );
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <span className="badge s-acc" style={{ height: 18, fontSize: 10.5 }}>
            {country ? '국가' : KIND_LABEL[node?.kind ?? ''] ?? node?.kind ?? '노드'}
          </span>
          <div className="mono mt-1 truncate font-semibold" style={{ fontSize: large ? 16 : 14 }}>
            {country?.name ?? node?.name ?? shortKey(nodeKey)}
          </div>
          <div className="dim mono truncate text-[11px]">
            {country
              ? `도시 ${country.cities.length} · 건물(파일) ${country.fileCount}`
              : `${filePath ?? shortKey(nodeKey)}${city ? ` · ${city.name} 도시` : ''}${node?.startLine && node.endLine ? ` · L${node.startLine}–L${node.endLine}` : ''}`}
          </div>
        </div>
        <button type="button" className="btn ghost ic" onClick={onClose} aria-label="닫기">
          <X className="h-4 w-4" />
        </button>
      </div>

      {inspected && !country && (
        <section aria-label="코드 한눈에" className="rounded-md bg-[var(--bg-2)] px-2.5 py-2">
          <div className="mb-1 flex items-center gap-1.5">
            <h2 className="sec m-0 flex-1">코드 한눈에</h2>
            {description?.isStale && (
              <span className="badge" style={{ height: 18, fontSize: 10, color: 'var(--warn)' }} title="코드가 변경되어 설명 갱신이 필요할 수 있습니다">
                코드 변경됨
              </span>
            )}
            {!editingDesc && (
              <button
                type="button"
                className="btn ghost ic"
                style={{ width: 22, height: 22 }}
                title={description ? '설명 편집' : '설명 추가'}
                aria-label={description ? '설명 편집' : '설명 추가'}
                onClick={startEditDescription}
              >
                <Edit3 className="h-3 w-3" />
              </button>
            )}
          </div>

          {editingDesc ? (
            <form
              className="flex flex-col gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (summaryDraft.trim()) saveDescriptionMutation.mutate();
              }}
            >
              <textarea
                className="field text-xs"
                rows={3}
                placeholder="이 파일/심볼의 핵심 역할과 동작을 설명하세요"
                value={summaryDraft}
                onChange={(e) => setSummaryDraft(e.target.value)}
                required
              />
              <textarea
                className="field text-xs"
                rows={3}
                placeholder="핵심 동작 포인트 (줄바꿈으로 구분, 선택)"
                value={keyPointsDraft}
                onChange={(e) => setKeyPointsDraft(e.target.value)}
              />
              <div className="flex justify-end gap-1">
                <button type="button" className="btn ghost" style={{ height: 26, fontSize: 11.5 }} onClick={() => setEditingDesc(false)}>
                  취소
                </button>
                <button
                  type="submit"
                  className="btn pri"
                  style={{ height: 26, fontSize: 11.5 }}
                  disabled={!summaryDraft.trim() || saveDescriptionMutation.isPending}
                >
                  {saveDescriptionMutation.isPending ? '저장 중…' : '저장'}
                </button>
              </div>
            </form>
          ) : (
            <>
              {description && (
                <div className="mb-1.5 flex flex-col gap-1">
                  <p className="m-0 break-words text-[12.5px] leading-relaxed text-[var(--fg)]">
                    {description.summary}
                  </p>
                  {description.keyPoints.length > 0 && (
                    <ul aria-label="핵심 동작" className="m-0 flex list-disc flex-col gap-0.5 pl-4 text-[11.5px] leading-relaxed text-[var(--fg-2)]">
                      {(more ? description.keyPoints : description.keyPoints.slice(0, 3)).map((point, idx) => (
                        <li key={idx} className="break-words">{point}</li>
                      ))}
                    </ul>
                  )}
                  {more && description.detailsMd && (
                    <p className="muted m-0 mt-1 whitespace-pre-wrap break-words text-[11.5px] leading-relaxed">
                      {description.detailsMd}
                    </p>
                  )}
                </div>
              )}
              {!description && overview?.documentation && (
                <p className="muted m-0 break-words text-xs leading-relaxed">
                  <span className="dim mr-1">소스 설명 · L{overview.documentation.line}</span>
                  {overview.documentation.text}
                </p>
              )}
              {node?.signature && <p className="mono m-0 mt-1 break-words text-[11px] text-[var(--fg-2)]">{node.signature}</p>}
              {(!description || more) && visibleFacts.length > 0 && (
                <ul aria-label="정적 분석 근거" className="m-0 my-1 flex list-none flex-col gap-0.5 p-0 text-xs">
                  {visibleFacts.map((fact) => (
                    <li key={`${fact.kind}:${fact.text}`} className="flex gap-2">
                      <span className="dim shrink-0">{FACT_LABEL[fact.kind]} · L{fact.line}</span>
                      <code className="min-w-0 break-words text-[var(--fg-2)]">{fact.text}</code>
                    </li>
                  ))}
                </ul>
              )}
              {!description && (!overview || outEdges.length > 0 || inEdges.length > 0 || inspected.outgoingEdges.some((edge) => edge.kind === 'contains')) && (
                <p className="muted m-0 break-words text-xs leading-relaxed">{describeCodeNode(inspected)}</p>
              )}
              {!description && !overview && filePath && ['typescript', 'javascript', 'python'].includes(node?.language ?? '') && (
                <p className="dim m-0 mt-1 text-[11px]">동작 근거는 저장된 분석에서 확인되지 않았습니다.</p>
              )}
            </>
          )}
        </section>
      )}

      {country ? (
        <div className="flex flex-col gap-1">
          {countryFlights.length === 0 && <span className="dim text-xs">다른 국가와의 정적 관계가 없습니다.</span>}
          {countryFlights.slice(0, more ? 12 : 4).map((f) => {
            const out = f.sourceId === country.key;
            return (
              <div key={f.id} className="flex items-center gap-2 text-[12px]">
                <span className="shrink-0" style={{ width: 16, borderTop: `2.5px solid ${RELATION_COLORS[f.kind] ?? '#8E96A3'}` }} />
                <span className="mono min-w-0 flex-1 truncate text-[11.5px]">
                  {out ? '→' : '←'} {out ? f.targetLabel : f.sourceLabel}
                </span>
                <span className="dim">
                  {f.kind} {f.weight}
                </span>
              </div>
            );
          })}
        </div>
      ) : isLoading ? (
        <span className="dim text-xs">관계를 불러오는 중…</span>
      ) : (
        <div className="flex flex-col">
          {outEdges.length + inEdges.length === 0 && <span className="dim text-xs">정적 관계가 없습니다.</span>}
          {outEdges.slice(0, more ? 30 : 3).map((e) => (
            <RelRow key={e.id} edge={e} dir="out" onGo={(k) => jumpToCodeNode(k)} />
          ))}
          {inEdges.slice(0, more ? 30 : Math.max(1, 3 - Math.min(3, outEdges.length))).map((e) => (
            <RelRow key={e.id} edge={e} dir="in" onGo={(k) => jumpToCodeNode(k)} />
          ))}
          {!more && outEdges.length + inEdges.length > 4 && (
            <span className="dim text-[11px]">관계 {outEdges.length + inEdges.length}개</span>
          )}
        </div>
      )}

      {more && (
        <div className="flex flex-col gap-2 border-t border-[var(--line)] pt-2.5">
          {!country && (
            <>
              {documented && (
                <div>
                  <div className="sec">소스에 적힌 설명</div>
                  <p className="muted m-0 break-words text-xs leading-relaxed">{documented}</p>
                </div>
              )}
              <div className="sec">코드</div>
              {renderCode()}
            </>
          )}
          <div className="sec">위키 · 지식</div>
          {(inspected?.related.wikiPages ?? []).map((w) => (
            <button key={w.id} type="button" className="ni" style={{ height: 26 }} onClick={() => jumpToWikiPage(w.slug)}>
              <BookOpen className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-[var(--fg)]">중앙정부 › {w.title}</span>
            </button>
          ))}
          {(inspected?.related.knowledgeItems ?? []).map((k) => (
            <button key={k.id} type="button" className="ni" style={{ height: 26 }} onClick={() => jumpToKnowledge(k.id)}>
              <Lightbulb className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-[var(--fg)]">도서관 › {k.title}</span>
            </button>
          ))}
          {(inspected?.related.wikiPages.length ?? 0) + (inspected?.related.knowledgeItems.length ?? 0) === 0 && (
            <span className="dim text-xs">연결된 위키·지식이 없습니다.</span>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={btnCls} onClick={() => setMore((v) => !v)} aria-expanded={more}>
          {more ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />} 자세히
        </button>
        <button
          type="button"
          className={btnCls}
          onClick={() => setFocusedNode(isFocused ? null : nodeKey)}
          style={isFocused ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
        >
          <Crosshair className="h-3.5 w-3.5" /> {isFocused ? '집중 해제' : '집중'}
        </button>
        <button type="button" className={btnCls} onClick={() => startKnowledgeForNode(nodeKey)}>
          <Plus className="h-3.5 w-3.5" /> 지식 기록
        </button>
        <button type="button" className={btnCls} onClick={() => startWikiForNode(nodeKey)}>
          <Plus className="h-3.5 w-3.5" /> 위키 문서
        </button>
      </div>
    </div>
  );
};
