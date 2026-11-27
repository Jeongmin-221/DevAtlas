import React, { useEffect, useState } from 'react';

/** md(768px) 미만 = 모바일 레이아웃 (반응형 정책) */
export function useIsMobile(): boolean {
  const query = '(max-width: 767px)';
  const [mobile, setMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return mobile;
}

/** DevAtlas 로고 — 둥근 사각형 안 궤도 + 행성 */
export const Logo: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <rect x="1" y="1" width="22" height="22" rx="6" fill="var(--fg)" />
    <circle cx="12" cy="12" r="6.2" fill="none" stroke="var(--bg)" strokeWidth="1.6" />
    <ellipse cx="12" cy="12" rx="2.6" ry="6.2" fill="none" stroke="var(--bg)" strokeWidth="1.4" />
    <circle cx="17.2" cy="8.4" r="1.9" fill="var(--accent)" />
  </svg>
);

/** 중앙정부 아이콘 — 열주 + 돔 + 깃발 */
export const GovIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3 21h18M4 18h16M6 18v-6M10 18v-6M14 18v-6M18 18v-6M4 12h16" />
    <path d="M6 12a6 5 0 0 1 12 0" />
    <path d="M12 7V3l3 1-3 1" />
  </svg>
);

/** 금색 중앙정부 배지 (아이콘 칩) */
export const GovBadge: React.FC<{ size?: number; radius?: number }> = ({ size = 24, radius = 6 }) => (
  <span
    className="inline-flex shrink-0 items-center justify-center"
    style={{ width: size, height: size, borderRadius: radius, background: 'var(--gov)', color: 'var(--gov-ink)' }}
  >
    <GovIcon size={Math.round(size * 0.58)} />
  </span>
);

/** 도서관 아이콘 (공간 탭) */
export const LibraryIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M4 21V9l8-5 8 5v12" />
    <path d="M4 21h16M8 21v-7h3v7M13 21v-7h3v7" />
  </svg>
);

/** 태양계 아이콘 (공간 탭) */
export const SolarIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="2.5" />
    <ellipse cx="12" cy="12" rx="10" ry="4.5" />
  </svg>
);

/** 관계 종류별 고정 색 (Code World 화살표 · 범례) */
export const RELATION_COLORS: Record<string, string> = {
  imports: '#5DB0FF',
  calls: '#E3A25B',
  extends: '#9A8CFF',
  implements: '#E07FB3',
  exports: '#45C9A5',
  depends_on: '#B5BD5A',
};

/** 모바일 하단 시트 — 선택했을 때만 올라온다 */
export const BottomSheet: React.FC<{
  open: boolean;
  height: number;
  label: string;
  children: React.ReactNode;
}> = ({ open, height, label, children }) => (
  <section
    aria-label={label}
    aria-hidden={!open}
    className={`absolute inset-x-0 bottom-0 z-40 overflow-hidden bg-[var(--bg-1)] ${open ? 'border-t border-[var(--line)]' : ''}`}
    style={{
      height: open ? `calc(${height}px + env(safe-area-inset-bottom))` : 0,
      borderRadius: '16px 16px 0 0',
      boxShadow: open ? '0 -8px 30px rgba(0,0,0,.35)' : 'none',
      transition: 'height .28s cubic-bezier(.2,.8,.2,1)',
    }}
  >
    <div className="sheet-grab" />
    <div className="h-full overflow-y-auto px-[18px] pb-[calc(16px+env(safe-area-inset-bottom))] pt-2.5">{children}</div>
  </section>
);

/** 상대 시간 (한국어) */
export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const diff = Date.now() - t;
  const min = Math.round(diff / 60000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}시간 전`;
  const day = Math.round(hr / 24);
  if (day === 1) return '어제';
  if (day < 7) return `${day}일 전`;
  const d = new Date(t);
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}
