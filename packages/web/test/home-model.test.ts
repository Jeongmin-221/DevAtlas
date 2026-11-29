import { describe, expect, it } from 'vitest';
import type { GitActivity } from '@devatlas/shared';
import { buildOrderInput, orderState, parseOrder, summarizeActivity, syncBadge } from '../src/features/home/home-model.js';

const act = (daily: number[], extra: Partial<GitActivity> = {}): GitActivity => ({
  available: true,
  reason: null,
  branch: 'main',
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  dirtyFiles: 0,
  lastPushAt: null,
  total: daily.reduce((a, b) => a + b, 0),
  daily: daily.map((count, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, count })),
  ...extra,
});

describe('홈: 작업 지시', () => {
  it('지시를 작업 세션 이름·설명으로 만들고 다시 읽는다', () => {
    const input = buildOrderInput('  교통 병목을 찾아 고쳐줘\n로그도 남겨줘  ', 'Codex');
    expect(input.name).toBe('교통 병목을 찾아 고쳐줘');
    const parsed = parseOrder(input.description);
    expect(parsed).toEqual({ isOrder: true, agent: 'Codex', body: '교통 병목을 찾아 고쳐줘\n로그도 남겨줘' });
    expect(parseOrder('일반 세션 설명').isOrder).toBe(false);
    expect(buildOrderInput('가'.repeat(120), 'Claude Code').name.length).toBe(80);
  });

  it('세션 상태와 결과 수로 대기 · 진행 중 · 완료를 정한다', () => {
    expect(orderState({ status: 'active', itemCount: 0 })).toBe('waiting');
    expect(orderState({ status: 'active', itemCount: 2 })).toBe('running');
    expect(orderState({ status: 'closed', itemCount: 0 })).toBe('done');
  });
});

describe('홈: push 활동', () => {
  it('2배 기간을 현재/이전으로 나눠 합치고 Git 없는 프로젝트를 센다', () => {
    const s = summarizeActivity(
      [
        { projectId: 'a', activity: act([1, 1, 1, 0, 2, 3], { lastPushAt: '2026-11-06T10:00:00Z' }) },
        { projectId: 'b', activity: act([0, 0, 0, 1, 0, 0], { lastPushAt: '2026-11-04T10:00:00Z' }) },
        { projectId: 'c', activity: { ...act([0, 0, 0, 0, 0, 0]), available: false, reason: 'not_a_git_repo' } },
        { projectId: 'd', activity: undefined },
      ],
      3,
    );
    expect(s.daily.map((d) => d.count)).toEqual([1, 2, 3]);
    expect(s.total).toBe(6);
    expect(s.prevTotal).toBe(3);
    expect(s.byProject).toEqual([
      { projectId: 'a', count: 5 },
      { projectId: 'b', count: 1 },
    ]);
    expect(s.lastPushAt).toBe('2026-11-06T10:00:00Z');
    expect(s.unavailable).toBe(1);
  });

  it('동기화 배지는 갈라짐 > 미커밋 > 뒤처짐 > push 대기 > 원격 없음 순', () => {
    expect(syncBadge(act([], { ahead: 1, behind: 2 }))?.label).toMatch(/갈라짐/);
    expect(syncBadge(act([], { dirtyFiles: 3, behind: 2 }))?.label).toBe('미커밋 3');
    expect(syncBadge(act([], { behind: 2 }))?.label).toBe('뒤처짐 2');
    expect(syncBadge(act([], { ahead: 4 }))?.label).toBe('push 대기 4');
    expect(syncBadge(act([], { upstream: null }))?.label).toBe('원격 없음');
    expect(syncBadge(act([]))?.label).toBe('동기화됨');
    expect(syncBadge({ ...act([]), available: false })?.label).toBe('Git 없음');
    expect(syncBadge(undefined)).toBeNull();
  });
});
