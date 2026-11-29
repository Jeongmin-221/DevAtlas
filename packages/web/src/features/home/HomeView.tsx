import React, { useMemo, useState } from 'react';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BookOpen, Check, ChevronDown, CircleCheck } from 'lucide-react';
import type { WorkSession } from '@devatlas/shared';
import { api } from '../../api/client';
import { relativeTime, useIsMobile } from '../../components/space/primitives';
import { useProjectMetas, type ProjectMeta } from '../../components/space/project-meta';
import { useWorkspaceStore } from '../../stores/workspace';
import {
  buildOrderInput,
  ORDER_AGENTS,
  ORDER_STATE_META,
  orderState,
  parseOrder,
  summarizeActivity,
  syncBadge,
  type OrderAgent,
} from './home-model';

const RANGES = [
  { days: 7, label: '7일' },
  { days: 30, label: '30일' },
] as const;

/**
 * 홈 — 대시보드 + 작업 지시.
 * 작업 지시는 작업 세션으로 저장된다(서버 스키마 변경 없음, home-model.ts 참고).
 * push 활동은 서버가 각 프로젝트 Git 저장소를 읽기 전용으로 요약한 값이다.
 */
export const HomeView: React.FC = () => {
  const mobile = useIsMobile();
  const metas = useProjectMetas();
  const queryClient = useQueryClient();
  const enterProjectCodeWorld = useWorkspaceStore((s) => s.enterProjectCodeWorld);
  const jumpToWorkSession = useWorkspaceStore((s) => s.jumpToWorkSession);
  const selectedProjectSlug = useWorkspaceStore((s) => s.selectedProjectSlug);

  const [projectSlug, setProjectSlug] = useState<string | null>(null);
  const [agent, setAgent] = useState<OrderAgent>('Claude Code');
  const [draft, setDraft] = useState('');
  const [days, setDays] = useState<7 | 30>(7);
  const [openOrder, setOpenOrder] = useState<string | null>(null);

  const targetSlug = projectSlug ?? selectedProjectSlug ?? metas.list[0]?.slug ?? null;
  const target = targetSlug ? metas.bySlug.get(targetSlug) ?? null : null;

  // 작업 세션(지시) — 프로젝트별 요청을 합친다
  const sessionResults = useQueries({
    queries: metas.list.map((m) => ({ queryKey: ['sessions', m.slug], queryFn: () => api.sessions.list(m.slug) })),
  });
  const sessions = useMemo(() => {
    const out: Array<{ s: WorkSession; project: ProjectMeta }> = [];
    sessionResults.forEach((r, i) => {
      const m = metas.list[i];
      if (m && r.data) for (const s of r.data.sessions) out.push({ s, project: m });
    });
    return out.sort((a, b) => b.s.updatedAt.localeCompare(a.s.updatedAt));
  }, [sessionResults, metas.list]);
  const orders = sessions.filter((x) => parseOrder(x.s.description).isOrder || x.s.status === 'active').slice(0, 6);
  const running = orders.filter((o) => orderState(o.s) === 'running').length;
  const waiting = orders.filter((o) => orderState(o.s) === 'waiting').length;

  // Git 활동 — 이전 기간 비교를 위해 2배 기간을 받아 나눈다
  const gitResults = useQueries({
    queries: metas.list.map((m) => ({
      queryKey: ['git-activity', m.slug, days * 2],
      queryFn: () => api.projects.gitActivity(m.slug, days * 2),
      staleTime: 60_000,
    })),
  });
  const gitBySlug = new Map(metas.list.map((m, i) => [m.slug, gitResults[i]?.data?.activity]));
  const summary = useMemo(
    () => summarizeActivity(metas.list.map((m, i) => ({ projectId: m.slug, activity: gitResults[i]?.data?.activity })), days),
    [gitResults, metas.list, days],
  );
  const gitLoading = gitResults.some((r) => r.isLoading);

  const sendOrder = useMutation({
    mutationFn: () => {
      if (!targetSlug) throw new Error('프로젝트가 없습니다');
      return api.sessions.create(targetSlug, buildOrderInput(draft, agent));
    },
    onSuccess: () => {
      setDraft('');
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
    },
  });

  const closeOrder = useMutation({
    mutationFn: (x: { slug: string; s: WorkSession }) =>
      api.sessions.update(x.slug, x.s.id, { status: 'closed', expectedRevision: x.s.revision }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['sessions'] }),
  });

  const today = new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
  const max = Math.max(1, ...summary.daily.map((d) => d.count));
  const delta = summary.total - summary.prevTotal;
  const byMax = Math.max(1, ...summary.byProject.map((p) => p.count));
  const lastPush = summary.lastPushAt ? relativeTime(summary.lastPushAt) : null;
  const ticks =
    days === 7
      ? summary.daily.map((d, i) => (i === summary.daily.length - 1 ? '오늘' : new Date(`${d.date}T00:00:00`).toLocaleDateString('ko-KR', { weekday: 'short' })))
      : [];

  return (
    <div
      className="absolute inset-0 overflow-y-auto"
      style={{ paddingTop: mobile ? 'calc(68px + env(safe-area-inset-top))' : 64, paddingBottom: mobile ? 24 : 40 }}
    >
      <div className="mx-auto flex w-full max-w-[980px] flex-col gap-4 px-4">
        <div className="flex items-center gap-2">
          <p className="dim m-0 flex-1 text-[13px]">{today}</p>
          <span className="badge s-ok">
            <span className="dot" />
            홈서버 연결됨
          </span>
        </div>

        <div className="grid gap-4" style={{ gridTemplateColumns: mobile ? 'minmax(0,1fr)' : 'minmax(0,1.1fr) minmax(0,1fr)' }}>
          <div className="flex min-w-0 flex-col gap-4">
            {/* 작업 지시 */}
            <section aria-labelledby="h-order" className="panel flex flex-col gap-2.5 p-3.5" style={{ borderRadius: 14 }}>
              <div className="flex items-center gap-2">
                <h2 id="h-order" className="m-0 flex-1 text-[16px] font-semibold">
                  작업 지시
                </h2>
                <label className="chip" style={{ height: 36, borderRadius: 18, paddingRight: 8, position: 'relative' }}>
                  <span className="dot" style={{ background: target?.color ?? 'var(--fg-3)' }} />
                  <span className="max-w-[150px] truncate">{target?.name ?? '프로젝트 없음'}</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                  <select
                    aria-label="대상 프로젝트"
                    value={targetSlug ?? ''}
                    onChange={(e) => setProjectSlug(e.target.value)}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  >
                    {metas.list.map((m) => (
                      <option key={m.slug} value={m.slug}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label htmlFor="order-text" className="dim text-[12.5px]">
                무엇을 시킬까요?
              </label>
              <textarea
                id="order-text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="예) 교통 시뮬레이션 병목을 찾아서 고쳐줘"
                rows={3}
                maxLength={4800}
                className="resize-none rounded-[10px] border border-[var(--line-2)] bg-[var(--bg)] px-3 py-2.5 text-[15px] leading-normal text-[var(--fg)] outline-none focus:border-[var(--accent)]"
                style={{ minHeight: 88, font: 'inherit', fontSize: 15 }}
              />
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="실행 도구">
                <span className="dim mr-0.5 text-[12.5px]">실행 도구</span>
                {ORDER_AGENTS.map((a) => (
                  <button key={a} type="button" className={`chip ${agent === a ? 'on' : ''}`} style={{ height: 34 }} aria-pressed={agent === a} onClick={() => setAgent(a)}>
                    {a}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn pri tl justify-center"
                disabled={!draft.trim() || !targetSlug || sendOrder.isPending}
                onClick={() => sendOrder.mutate()}
              >
                <ArrowRight className="h-4 w-4" />
                {sendOrder.isPending ? '보내는 중…' : '지시 보내기'}
              </button>
              {sendOrder.isError && <p className="m-0 text-[12.5px] text-[var(--err)]">보내지 못했습니다: {String((sendOrder.error as Error).message)}</p>}
              <p className="dim m-0 text-[12px] leading-relaxed">
                작업 세션으로 저장되고, MCP로 연결된 AI 도구가 <span className="mono">list_work_sessions</span>로 가져가 실행합니다. 결과는 그 세션에 기록되어 도서관 3F에 꽂힙니다.
              </p>
            </section>

            {/* 지시 현황 */}
            <section aria-labelledby="h-queue" className="flex flex-col gap-2">
              <div className="flex items-center">
                <h2 id="h-queue" className="m-0 flex-1 text-[15px] font-semibold">
                  지시 현황
                </h2>
                <span className="dim text-[12.5px]">
                  진행 중 {running} · 대기 {waiting}
                </span>
              </div>
              <div className="panel overflow-hidden" style={{ borderRadius: 14 }}>
                {orders.length === 0 && <p className="dim m-0 px-3.5 py-4 text-[13px]">아직 지시가 없습니다. 위에서 첫 지시를 보내 보세요.</p>}
                {orders.map(({ s, project }) => {
                  const st = ORDER_STATE_META[orderState(s)];
                  const parsed = parseOrder(s.description);
                  const open = openOrder === s.id;
                  return (
                    <div key={s.id} className="border-b border-[var(--line)] last:border-b-0">
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenOrder(open ? null : s.id)}
                        className="flex w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-3.5 text-left text-[var(--fg)] hover:bg-[var(--bg-2)]"
                        style={{ minHeight: 62 }}
                      >
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-[14.5px]">{s.name}</span>
                          <span className="dim flex items-center gap-1.5 text-[12px]">
                            <span className="dot" style={{ background: project.color }} />
                            {project.name}
                            {parsed.agent ? ` · ${parsed.agent}` : ''} · {relativeTime(s.updatedAt)}
                          </span>
                        </span>
                        <span className={`badge ${st.cls}`}>
                          {st.label}
                          {s.itemCount > 0 ? ` · ${s.itemCount}` : ''}
                        </span>
                      </button>
                      {open && (
                        <div className="flex flex-col gap-2.5 px-3.5 pb-3.5">
                          {parsed.body && <p className="muted m-0 whitespace-pre-wrap text-[13.5px] leading-relaxed">{parsed.body}</p>}
                          <div className="flex flex-wrap gap-1.5">
                            <button type="button" className={`btn ${mobile ? 'tl' : ''}`} onClick={() => jumpToWorkSession(s.id)}>
                              <BookOpen className="h-4 w-4" /> 결과 {s.itemCount}건 보기
                            </button>
                            {s.status === 'active' && (
                              <button
                                type="button"
                                className={`btn ${mobile ? 'tl' : ''}`}
                                disabled={closeOrder.isPending}
                                onClick={() => closeOrder.mutate({ slug: project.slug, s })}
                              >
                                <Check className="h-4 w-4" /> 완료로 표시
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            {/* push 활동 */}
            <section aria-labelledby="h-push" className="panel flex flex-col gap-3 p-3.5" style={{ borderRadius: 14 }}>
              <div className="flex items-center gap-2">
                <h2 id="h-push" className="m-0 flex-1 text-[15px] font-semibold">
                  push 활동
                </h2>
                <div className="seg" role="group" aria-label="기간">
                  {RANGES.map((r) => (
                    <button key={r.days} type="button" className={days === r.days ? 'on' : ''} aria-pressed={days === r.days} onClick={() => setDays(r.days)} style={{ height: 30, padding: '0 12px' }}>
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-[32px] font-bold tracking-tight">{gitLoading && summary.daily.length === 0 ? '…' : summary.total}</span>
                <span className="muted text-[14px]">회</span>
                {!gitLoading && (
                  <span className="text-[13px]" style={{ color: delta >= 0 ? 'var(--ok)' : 'var(--fg-3)' }}>
                    {delta >= 0 ? '+' : ''}
                    {delta} · 이전 {days}일 대비
                  </span>
                )}
              </div>
              <div
                role="img"
                aria-label={`최근 ${days}일 일별 push: ${summary.daily.map((d) => d.count).join(', ')}회`}
                className="flex items-end"
                style={{ height: 72, gap: days === 7 ? 8 : 2 }}
              >
                {summary.daily.map((d, i) => (
                  <span
                    key={d.date}
                    title={`${d.date} · ${d.count}회`}
                    style={{
                      flex: 1,
                      height: Math.round((d.count / max) * 64) + 4,
                      borderRadius: 3,
                      background: i === summary.daily.length - 1 ? 'var(--accent)' : 'color-mix(in srgb, var(--accent) 42%, var(--bg-3))',
                    }}
                  />
                ))}
              </div>
              {ticks.length > 0 && (
                <div aria-hidden="true" className="dim flex">
                  {ticks.map((t, i) => (
                    <span key={i} className="flex-1 text-center text-[11.5px]">
                      {t}
                    </span>
                  ))}
                </div>
              )}
              {summary.byProject.length > 0 && (
                <div className="flex flex-col gap-2 border-t border-[var(--line)] pt-3">
                  {summary.byProject.slice(0, 5).map((p) => {
                    const m = metas.bySlug.get(p.projectId);
                    return (
                      <div key={p.projectId} className="grid items-center gap-2.5 text-[13px]" style={{ gridTemplateColumns: '130px minmax(0,1fr) 30px' }}>
                        <span className="flex items-center gap-1.5 truncate">
                          <span className="dot" style={{ background: m?.color }} />
                          <span className="truncate">{m?.name ?? p.projectId}</span>
                        </span>
                        <span className="h-1.5 overflow-hidden rounded bg-[var(--bg-3)]">
                          <span className="block h-1.5 rounded" style={{ width: `${Math.round((p.count / byMax) * 100)}%`, background: m?.color }} />
                        </span>
                        <span className="muted text-right">{p.count}</span>
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="dim m-0 text-[12.5px]">
                {lastPush ? `마지막 push ${lastPush}` : gitLoading ? 'Git 기록을 읽는 중…' : '원격에 올라간 커밋이 없습니다'}
                {summary.unavailable > 0 ? ` · Git 저장소가 아닌 프로젝트 ${summary.unavailable}개 제외` : ''}
              </p>
            </section>

            {/* 프로젝트 */}
            <section aria-labelledby="h-proj" className="flex flex-col gap-2">
              <h2 id="h-proj" className="m-0 text-[15px] font-semibold">
                프로젝트 <span className="dim text-[13px] font-normal">{metas.list.length}</span>
              </h2>
              <div className="panel overflow-hidden" style={{ borderRadius: 14 }}>
                {metas.list.length === 0 && <p className="dim m-0 px-3.5 py-4 text-[13px]">등록된 프로젝트가 없습니다.</p>}
                {metas.list.map((m) => {
                  const a = gitBySlug.get(m.slug);
                  const badge = syncBadge(a);
                  return (
                    <button
                      key={m.slug}
                      type="button"
                      onClick={() => enterProjectCodeWorld(m.slug)}
                      className="flex w-full cursor-pointer items-center gap-2.5 border-0 border-b border-[var(--line)] bg-transparent px-3.5 text-left text-[var(--fg)] last:border-b-0 hover:bg-[var(--bg-2)]"
                      style={{ minHeight: 56 }}
                    >
                      <span
                        aria-hidden="true"
                        className="h-[26px] w-[26px] shrink-0 rounded-full"
                        style={{ background: `radial-gradient(circle at 34% 30%, color-mix(in srgb, ${m.color} 70%, #fff), ${m.color} 50%, ${m.biome.ocean} 95%)` }}
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[14.5px]">{m.name}</span>
                        <span className="dim text-[12px]">
                          {m.hasWorld ? `파일 ${m.fileCount}` : '분석 전'}
                          {a?.branch ? ` · ${a.branch}` : ''}
                          {a?.lastPushAt ? ` · push ${relativeTime(a.lastPushAt)}` : ''}
                        </span>
                      </span>
                      {badge && <span className={`badge ${badge.cls}`}>{badge.label}</span>}
                    </button>
                  );
                })}
              </div>
              <p className="dim m-0 flex items-center gap-1.5 text-[12px]">
                <CircleCheck className="h-3.5 w-3.5" /> 상태는 서버의 마지막 fetch 기준입니다.
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
