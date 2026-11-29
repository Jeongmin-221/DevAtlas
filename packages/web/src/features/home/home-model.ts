import type { GitActivity, WorkSession } from '@devatlas/shared';

/**
 * 홈 대시보드의 순수 로직 (UI와 분리해 테스트한다).
 *
 * 작업 지시 = 작업 세션. 서버 스키마를 바꾸지 않고 설명(description) 첫 줄 표식으로 구분한다.
 *   [작업 지시] 실행 도구: Claude Code
 *   <빈 줄>
 *   <지시 본문>
 * MCP로 연결된 AI 도구는 list_work_sessions(status=active)로 지시를 가져가고,
 * 결과를 그 세션에 지식으로 기록하면(itemCount > 0) '진행 중', 세션을 닫으면 '완료'가 된다.
 */

export const ORDER_MARK = '[작업 지시]';
export const ORDER_AGENTS = ['Claude Code', 'Codex', '아무 도구나'] as const;
export type OrderAgent = (typeof ORDER_AGENTS)[number];

export function buildOrderInput(text: string, agent: OrderAgent): { name: string; description: string } {
  const body = text.trim();
  const firstLine = body.split(/\r?\n/)[0]!.trim();
  const name = firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine;
  return { name, description: `${ORDER_MARK} 실행 도구: ${agent}\n\n${body}` };
}

export interface ParsedOrder {
  isOrder: boolean;
  agent: string | null;
  body: string;
}

export function parseOrder(description: string): ParsedOrder {
  if (!description.startsWith(ORDER_MARK)) return { isOrder: false, agent: null, body: description };
  const [head, ...rest] = description.split(/\r?\n/);
  const agent = head!.replace(ORDER_MARK, '').replace(/^\s*실행 도구:\s*/, '').trim() || null;
  return { isOrder: true, agent, body: rest.join('\n').trim() };
}

export type OrderState = 'waiting' | 'running' | 'done';

export function orderState(s: Pick<WorkSession, 'status' | 'itemCount'>): OrderState {
  if (s.status === 'closed') return 'done';
  return s.itemCount > 0 ? 'running' : 'waiting';
}

export const ORDER_STATE_META: Record<OrderState, { label: string; cls: string }> = {
  waiting: { label: '대기', cls: 's-off' },
  running: { label: '진행 중', cls: 's-acc' },
  done: { label: '완료', cls: 's-ok' },
};

export interface ProjectActivity {
  projectId: string;
  activity: GitActivity | undefined;
}

export interface ActivitySummary {
  /** 현재 기간 일별 합계 (오래된 날 → 오늘) */
  daily: Array<{ date: string; count: number }>;
  total: number;
  prevTotal: number;
  byProject: Array<{ projectId: string; count: number }>;
  lastPushAt: string | null;
  /** Git 저장소가 아니거나 읽을 수 없는 프로젝트 수 */
  unavailable: number;
}

/**
 * 프로젝트별 (2 × days)일 활동을 받아 현재 기간 / 이전 기간으로 나눠 합친다.
 * daily 배열은 서버가 오늘을 마지막으로 채워 보낸다.
 */
export function summarizeActivity(items: ProjectActivity[], days: number): ActivitySummary {
  const dates: string[] = [];
  const sums = new Map<string, number>();
  let prevTotal = 0;
  let lastPushAt: string | null = null;
  let unavailable = 0;
  const byProject: Array<{ projectId: string; count: number }> = [];

  for (const { projectId, activity } of items) {
    if (!activity) continue;
    if (!activity.available) {
      unavailable += 1;
      continue;
    }
    const cur = activity.daily.slice(-days);
    const prev = activity.daily.slice(0, Math.max(0, activity.daily.length - days));
    if (dates.length === 0) for (const d of cur) dates.push(d.date);
    let count = 0;
    for (const d of cur) {
      sums.set(d.date, (sums.get(d.date) ?? 0) + d.count);
      count += d.count;
    }
    prevTotal += prev.reduce((a, d) => a + d.count, 0);
    byProject.push({ projectId, count });
    if (activity.lastPushAt && (!lastPushAt || activity.lastPushAt > lastPushAt)) lastPushAt = activity.lastPushAt;
  }

  const daily = dates.map((date) => ({ date, count: sums.get(date) ?? 0 }));
  return {
    daily,
    total: daily.reduce((a, d) => a + d.count, 0),
    prevTotal,
    byProject: byProject.filter((p) => p.count > 0).sort((a, b) => b.count - a.count),
    lastPushAt,
    unavailable,
  };
}

export interface SyncBadge {
  label: string;
  cls: string;
}

/** 프로젝트 Git 상태 배지 (마지막 fetch 기준) */
export function syncBadge(a: GitActivity | undefined): SyncBadge | null {
  if (!a) return null;
  if (!a.available) return { label: 'Git 없음', cls: 's-off' };
  if (a.ahead > 0 && a.behind > 0) return { label: `갈라짐 ↑${a.ahead} ↓${a.behind}`, cls: 's-err' };
  if (a.dirtyFiles > 0) return { label: `미커밋 ${a.dirtyFiles}`, cls: 's-warn' };
  if (a.behind > 0) return { label: `뒤처짐 ${a.behind}`, cls: 's-warn' };
  if (a.ahead > 0) return { label: `push 대기 ${a.ahead}`, cls: 's-info' };
  if (!a.upstream) return { label: '원격 없음', cls: 's-off' };
  return { label: '동기화됨', cls: 's-ok' };
}
