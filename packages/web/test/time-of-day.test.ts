import { describe, expect, it } from 'vitest';
import {
  advanceDayPhase,
  computeTimeOfDay,
  getSharedDayPhase,
  resolveWorldBiomeTheme,
  sunDirectionAt,
  TIME_OF_DAY_PRESETS,
} from '../src/features/code-world/world-environment.js';

const theme = resolveWorldBiomeTheme(null);

describe('Code World 낮과 밤', () => {
  it('낮 · 노을 · 밤 프리셋이 각각 다른 하늘 상태를 만든다', () => {
    const day = computeTimeOfDay(TIME_OF_DAY_PRESETS.day, theme);
    const sunset = computeTimeOfDay(TIME_OF_DAY_PRESETS.sunset, theme);
    const night = computeTimeOfDay(TIME_OF_DAY_PRESETS.night, theme);

    expect(day.sunDir.y).toBeGreaterThan(0.4);
    expect(day.night).toBe(0);
    expect(day.windowGlow).toBe(0);

    expect(sunset.sunDir.y).toBeGreaterThan(0);
    expect(sunset.sunDir.y).toBeLessThan(0.15);
    expect(sunset.dusk).toBeGreaterThan(0.5);

    expect(night.sunDir.y).toBeLessThan(-0.3);
    expect(night.night).toBe(1);
    expect(night.windowGlow).toBe(1);
    // 밤에는 달이 주광원이고 항상 지평선 위
    expect(night.keyDir.y).toBeGreaterThan(0);
    expect(night.keyIntensity).toBeLessThan(day.keyIntensity);
  });

  it('위상은 0~1로 순환하고, 밤은 낮보다 빠르게 지나간다', () => {
    expect(computeTimeOfDay(1.25, theme).phase).toBeCloseTo(0.25, 6);
    const dayStep = advanceDayPhase(TIME_OF_DAY_PRESETS.day, 1) - TIME_OF_DAY_PRESETS.day;
    const nightStep = advanceDayPhase(TIME_OF_DAY_PRESETS.night, 1) - TIME_OF_DAY_PRESETS.night;
    expect(nightStep).toBeGreaterThan(dayStep * 2);
  });

  it('공통 시계에서 긴 화면 전환이나 숨겨진 탭을 거쳐도 같은 시간대가 이어진다', () => {
    const start = 48_000;
    const after = start + 180_000;
    expect(getSharedDayPhase(after)).toBeCloseTo(advanceDayPhase(getSharedDayPhase(start), 180), 8);
    expect(getSharedDayPhase(start)).toBeCloseTo(TIME_OF_DAY_PRESETS.day, 8);
    expect(computeTimeOfDay(getSharedDayPhase(147_000), theme).dusk).toBeGreaterThan(0.5);
    expect(computeTimeOfDay(getSharedDayPhase(184_000), theme).night).toBe(1);
    expect(getSharedDayPhase(222_000)).toBeLessThan(0.05);
  });

  it('태양 방향은 단위 벡터이고 정오에 가장 높다', () => {
    const noon = sunDirectionAt(0.25);
    expect(noon.length()).toBeCloseTo(1, 6);
    expect(noon.y).toBeGreaterThan(sunDirectionAt(0.1).y);
    expect(noon.y).toBeGreaterThan(sunDirectionAt(0.4).y);
  });
});
