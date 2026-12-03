import React from 'react';
import type { CodeRoleAssessment } from '@devatlas/shared';
import { CODE_ROLE_META, UNCLASSIFIED_META } from '../code-world/code-role';
import { CONNECTION_RELATION_META, type ConnectionRelation } from './code-city';
import { fileDataFlow, symbolRelations, type CodeInsight, type SymbolInfo, type SymbolRelation } from './code-insight';

/**
 * 분석 패널의 탐색 단계: 기능 → 파일 → 함수.
 * 패널은 최소한만 쓰고, 관계는 도시 위 길(색 · 화살표 · 점선)로 보여 준다.
 */

const KIND_LABEL: Record<string, string> = { function: 'fn', method: 'm', class: 'C', interface: 'I', file: '파일' };

export function FeatureFilter({ insight, focusFeature, onFocusFeature }: {
  insight: CodeInsight;
  focusFeature: string | null;
  onFocusFeature: (key: string | null) => void;
}) {
  if (!insight.features.length) return null;
  return (
    <section aria-label="기능" className="flex flex-col gap-1">
      <span className="sec">기능 · 여러 지구에 걸친 파일 묶음</span>
      <div className="flex flex-wrap gap-1">
        {insight.features.slice(0, 14).map((f) => {
          const on = focusFeature === f.key;
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={on}
              className={`ni h-6 gap-1 px-2 text-[11.5px] ${on ? 'on' : ''}`}
              style={{ width: 'auto', opacity: focusFeature && !on ? 0.6 : 1 }}
              title={Object.entries(f.roles).map(([r, n]) => `${CODE_ROLE_META[r as keyof typeof CODE_ROLE_META]?.district ?? r} ${n}`).join(' · ')}
              onClick={() => onFocusFeature(on ? null : f.key)}
            >
              <span className="truncate">{f.label}</span>
              <span className="dim tabular-nums">{f.fileCount}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function RelationLegend({ relations }: { relations: ReadonlyArray<ConnectionRelation> }) {
  const shown = (['import', 'call', 'data', 'api'] as ConnectionRelation[]).filter((r) => relations.includes(r));
  return (
    <div className="dim flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px]">
      {shown.map((r) => (
        <span key={r} className="inline-flex items-center gap-1">
          <span
            className="inline-block h-[3px] w-3 rounded"
            style={{ background: CONNECTION_RELATION_META[r].color, ...(r === 'api' ? { backgroundImage: 'linear-gradient(90deg, transparent 50%, var(--bg-1, #111) 50%)', backgroundSize: '4px 3px' } : {}) }}
          />
          {CONNECTION_RELATION_META[r].label}
        </span>
      ))}
      <span>→ 이 파일이 참조 · ← 이 파일을 참조 · ↔ 양방향</span>
    </div>
  );
}

export function RoleEvidence({ assessment, fallbackPathRole }: { assessment: CodeRoleAssessment | undefined; fallbackPathRole: string | null }) {
  if (!assessment) {
    return fallbackPathRole ? <div className="dim text-[11px]">역할: {fallbackPathRole} (경로 규칙 · 분석 근거 없음 — 다시 분석하면 근거가 붙어요)</div> : null;
  }
  const meta = assessment.role ? CODE_ROLE_META[assessment.role] : UNCLASSIFIED_META;
  const pct = Math.round(assessment.confidence * 100);
  return (
    <div className="flex flex-col gap-0.5 text-[11px]">
      <div className="flex items-center gap-1.5">
        <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: meta.color }} />
        <span className="font-semibold">{meta.district}</span>
        <span className="dim">{assessment.role ? `신뢰도 ${pct}%` : '근거가 부족해 지구를 정하지 않음'}</span>
      </div>
      {assessment.evidence.slice(0, 3).map((e, i) => (
        <div key={i} className={`flex gap-1 leading-snug ${e.role === assessment.role ? 'muted' : 'dim'}`}>
          <span className="shrink-0">{e.role === assessment.role ? '＋' : '·'}</span>
          <span className="min-w-0 break-words">
            {e.text}
            {e.role !== assessment.role && <span className="dim"> ({CODE_ROLE_META[e.role].district} 쪽 근거)</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

export function FileDataFlow({ insight, fileKey }: { insight: CodeInsight; fileKey: string }) {
  const flow = fileDataFlow(insight, fileKey);
  if (!flow.requests.length && !flow.routes.length && !flow.db) return null;
  return (
    <div className="rounded-md border border-[var(--line)]/80 px-2.5 py-2 text-[11px]">
      <div className="sec mb-1">데이터 흐름 (정적 근거)</div>
      {flow.routes.slice(0, 6).map((r) => (
        <div key={r.route} className="flex flex-col leading-snug">
          <span><span className="mono">⇠ {r.route}</span> <span className="dim">엔드포인트 등록 · 확정</span></span>
          {r.callers.length > 0 && <span className="dim pl-3">요청하는 곳 (추론): {r.callers.slice(0, 3).map((c) => c.split('/').pop()).join(', ')}</span>}
        </div>
      ))}
      {flow.requests.slice(0, 6).map((r) => (
        <div key={r.request} className="leading-snug">
          <span className="mono">⇢ {r.request}</span>{' '}
          {r.targetFile ? <span className="dim">→ {r.targetFile.split('/').pop()} (경로 대조 · 추론)</span> : <span className="dim">처리하는 엔드포인트를 찾지 못함</span>}
        </div>
      ))}
      {flow.db && (
        <div className="leading-snug">
          <span className="mono">⛁</span> DB 직접 접근 {flow.db.statements > 0 ? `${flow.db.statements}곳` : ''}
          {flow.db.libraries.length > 0 && <span className="dim"> ({flow.db.libraries.join(', ')})</span>} <span className="dim">확정</span>
        </div>
      )}
      <div className="dim mt-1 text-[10px]">정적 관계라 실행 순서를 뜻하지 않아요.</div>
    </div>
  );
}

function RelationRow({ rel, onOpen }: { rel: SymbolRelation; onOpen: (s: SymbolInfo) => void }) {
  const color = rel.kind === 'api' ? CONNECTION_RELATION_META.api.color : CONNECTION_RELATION_META.call.color;
  return (
    <button
      type="button"
      className="ni h-auto min-h-7 w-full flex-col items-start gap-0 px-1.5 py-1 text-left"
      onClick={() => onOpen(rel.symbol)}
      title={`${rel.symbol.filePath}${rel.symbol.startLine ? `:${rel.symbol.startLine}` : ''}`}
    >
      <span className="flex w-full items-center gap-1.5">
        <span className="mono shrink-0 text-[11px]" style={{ color }}>{rel.direction === 'out' ? '→' : '←'}</span>
        <span className="mono min-w-0 flex-1 truncate text-[11.5px]">{rel.symbol.name}</span>
        <span className="dim shrink-0 text-[10px]">
          {rel.kind === 'api' ? 'API' : rel.internal ? '파일 내부' : rel.symbol.filePath.split('/').pop()}
          {rel.inferred ? ' · 추론' : ''}
        </span>
      </span>
      {(rel.args.length > 0 || rel.detail) && (
        <span className="dim mono w-full truncate pl-4 text-[10.5px]">
          {rel.detail ?? `(${rel.args.join(', ')})`}{rel.line ? `  ·  ${rel.line}줄` : ''}
        </span>
      )}
    </button>
  );
}

export function SymbolExplorer({ insight, fileKey, focusSymbol, trail, onFocusSymbol, onOpenSymbol, onBack, onShowSource }: {
  insight: CodeInsight;
  fileKey: string;
  focusSymbol: string | null;
  trail: ReadonlyArray<string>;
  onFocusSymbol: (key: string | null) => void;
  onOpenSymbol: (symbol: SymbolInfo) => void;
  onBack: () => void;
  onShowSource: (line: number | null) => void;
}) {
  const symbols = (insight.symbolsByFile.get(fileKey) ?? []).filter((s) => s.kind !== 'interface');
  const focused = focusSymbol ? insight.symbolByKey.get(focusSymbol) ?? null : null;
  if (!symbols.length && !focused) return null;
  if (!focused) {
    return (
      <div className="rounded-md border border-[var(--line)]/80 px-2.5 py-2">
        <div className="sec mb-1">함수 · 클래스 {symbols.length}개 <span className="dim font-normal">— 눌러서 호출 관계 보기</span></div>
        <div className="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
          {symbols.map((s) => {
            const rel = symbolRelations(insight, s.key);
            return (
              <button key={s.key} type="button" className="ni h-7 gap-1.5 px-1.5 text-left" onClick={() => onFocusSymbol(s.key)}>
                <span className="mono dim w-6 shrink-0 text-[10px]">{KIND_LABEL[s.kind] ?? s.kind}</span>
                <span className="mono min-w-0 flex-1 truncate text-[11.5px]">{s.name}</span>
                <span className="dim shrink-0 text-[10px] tabular-nums">
                  {rel.callers.length ? `←${rel.callers.length} ` : ''}{rel.callees.length ? `→${rel.callees.length}` : ''}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  const { callees, callers } = symbolRelations(insight, focused.key);
  const flow = focused.dataFlow;
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-[var(--line)]/80 px-2.5 py-2">
      <div className="flex items-center gap-1">
        <button type="button" className="btn ghost" style={{ height: 22, padding: '0 6px', fontSize: 11 }} onClick={onBack}>
          ← {trail.length ? '이전 함수' : '목록'}
        </button>
        <span className="dim min-w-0 flex-1 truncate text-right text-[10.5px]">{trail.length ? `${trail.length}단계 따라옴` : ''}</span>
      </div>
      <div className="mono break-all text-[12px] font-semibold">{focused.signature ?? focused.name}</div>
      <button
        type="button"
        className="code-link self-start text-[11px]"
        onClick={() => onShowSource(focused.startLine)}
      >
        {focused.filePath}{focused.startLine ? `:${focused.startLine}` : ''} — 소스 보기
      </button>
      {(focused.returns.length > 0 || flow) && (
        <div className="text-[11px] leading-snug">
          {focused.returns.slice(0, 2).map((r, i) => <div key={i}><span className="dim">반환</span> <span className="mono">{r}</span></div>)}
          {flow?.routes?.slice(0, 4).map((r) => <div key={r}><span className="dim">엔드포인트</span> <span className="mono">{r}</span></div>)}
          {(flow?.routes?.length ?? 0) > 4 && <div className="dim">엔드포인트 외 {(flow?.routes?.length ?? 0) - 4}개</div>}
          {flow?.requests?.slice(0, 4).map((r) => <div key={r}><span className="dim">API 요청</span> <span className="mono">{r}</span></div>)}
          {(flow?.requests?.length ?? 0) > 4 && <div className="dim">API 요청 외 {(flow?.requests?.length ?? 0) - 4}개</div>}
          {flow?.dbAccess ? <div><span className="dim">DB 접근</span> {flow.dbAccess}곳</div> : null}
        </div>
      )}
      <div>
        <div className="sec mb-0.5">이 함수를 호출 {callers.length}</div>
        {callers.length === 0 ? <div className="dim text-[11px]">정적으로 찾은 호출자가 없어요 (동적 호출 · 콜백 등은 잡히지 않음).</div>
          : callers.slice(0, 12).map((r, i) => <RelationRow key={`${r.symbol.key}:${i}`} rel={r} onOpen={onOpenSymbol} />)}
      </div>
      <div>
        <div className="sec mb-0.5">이 함수가 호출 {callees.length}</div>
        {callees.length === 0 ? <div className="dim text-[11px]">프로젝트 안에서 해석된 호출이 없어요.</div>
          : callees.slice(0, 12).map((r, i) => <RelationRow key={`${r.symbol.key}:${i}`} rel={r} onOpen={onOpenSymbol} />)}
      </div>
    </div>
  );
}
