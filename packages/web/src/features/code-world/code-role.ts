/**
 * 코드 파일의 역할 → 도시 지구 (순수 계산 — Three.js 없음).
 * 건물 외형과 부지 색으로 "이 파일이 무슨 일을 하는가"를 쿼터뷰에서 바로 읽히게 한다.
 * 근거: docs/art-direction/CITY_ASSET_RESEARCH.md (조합 A · Kenney)
 */

import type { CodeRole } from '@devatlas/shared';

export { CODE_ROLES, classifyCodeRole, type CodeRole } from '@devatlas/shared';
import { CODE_ROLES } from '@devatlas/shared';

export const CODE_ROLE_META: Record<CodeRole, { district: string; meaning: string; color: string; lot: string }> = {
  entry: { district: '중앙정부', meaning: '엔트리포인트 · 실행 제어', color: '#e11d48', lot: '#fbd5dc' },
  ui: { district: '상업 지구', meaning: '사용자 인터페이스', color: '#2563eb', lot: '#d3e0fb' },
  service: { district: '산업 지구', meaning: '서비스 · 핵심 로직', color: '#f59e0b', lot: '#fde9c4' },
  data: { district: '물류 지구', meaning: '데이터 · 저장소', color: '#7c3aed', lot: '#e4d8fb' },
  test: { district: '연구 지구', meaning: '테스트 · 검증', color: '#16a34a', lot: '#cdeed8' },
  config: { district: '기반 시설', meaning: '설정 · 공통 유틸리티', color: '#64748b', lot: '#dde2e9' },
};

/** 근거가 모자라 역할을 정하지 않은 파일 (작업장 건물 · 중립색) */
export const UNCLASSIFIED_META = { district: '미분류', meaning: '정적 근거 부족', color: '#a8a29e' } as const;

/** 건물 무리의 대표 역할 (동률이면 CODE_ROLES 순서) */
export function dominantCodeRole(roles: readonly CodeRole[]): CodeRole {
  const counts = new Map<CodeRole, number>();
  for (const r of roles) counts.set(r, (counts.get(r) ?? 0) + 1);
  let best: CodeRole = 'service';
  let bestN = 0;
  for (const r of CODE_ROLES) {
    const n = counts.get(r) ?? 0;
    if (n > bestN) {
      best = r;
      bestN = n;
    }
  }
  return best;
}
