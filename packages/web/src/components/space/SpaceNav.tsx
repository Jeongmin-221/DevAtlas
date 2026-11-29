import React from 'react';
import { House, Menu, Search, Settings } from 'lucide-react';
import { spaceOf, useWorkspaceStore, type SpaceId } from '../../stores/workspace';
import { LibraryIcon, Logo, SolarIcon, useIsMobile } from './primitives';
import { useProjectMetas } from './project-meta';

interface SpaceNavProps {
  accountName: string | null;
}

/**
 * 상단 바 — 데스크톱: 좌 로고 · 중 공간 탭 3개(태양계 · 홈 · 도서관) · 우 검색 · 설정 · 계정.
 * 모바일: 메뉴 · 화면 이름 · 검색 · 설정 (공간 전환은 하단 탭 MobileTabBar).
 */
export const SpaceNav: React.FC<SpaceNavProps> = ({ accountName }) => {
  const activeView = useWorkspaceStore((s) => s.activeView);
  const goSpace = useWorkspaceStore((s) => s.goSpace);
  const setSearchOpen = useWorkspaceStore((s) => s.setSearchModalOpen);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setDrawerOpen = useWorkspaceStore((s) => s.setDrawerOpen);
  const selectedProjectSlug = useWorkspaceStore((s) => s.selectedProjectSlug);
  const metas = useProjectMetas();
  const mobile = useIsMobile();
  const space = spaceOf(activeView);

  const tabs: Array<{ id: SpaceId; label: string; icon: React.ReactNode }> = [
    { id: 'solar', label: '태양계', icon: <SolarIcon size={14} /> },
    { id: 'home', label: '홈', icon: <House className="h-[14px] w-[14px]" strokeWidth={1.6} /> },
    { id: 'library', label: '도서관', icon: <LibraryIcon size={14} /> },
  ];

  if (mobile) {
    // 모바일: 왼쪽 메뉴 · 화면 이름 · 검색 · 설정 (공간 전환은 하단 탭)
    const inWorld = (activeView === 'graph' || activeView === 'wiki') && selectedProjectSlug;
    const title = inWorld ? metas.bySlug.get(selectedProjectSlug!)?.name ?? 'Code World' : space === 'home' ? '홈' : space === 'library' ? '도서관' : '태양계';
    const pill: React.CSSProperties = {
      background: 'color-mix(in srgb, var(--bg-1) 86%, transparent)',
      borderRadius: 12,
      color: 'var(--fg)',
      backdropFilter: 'blur(8px)',
      WebkitBackdropFilter: 'blur(8px)',
    };
    return (
      <header
        className="pointer-events-none absolute inset-x-0 top-0 z-50 flex items-center gap-1.5 px-2.5"
        style={{
          height: 'calc(60px + env(safe-area-inset-top))',
          paddingTop: 'calc(8px + env(safe-area-inset-top))',
          // 홈(스크롤 목록)은 내용이 비치지 않게 단단한 배경, 3D 공간은 장면이 보이게 옅은 그라데이션
          background:
            space === 'home' && !inWorld
              ? 'linear-gradient(var(--bg) 78%, transparent)'
              : 'linear-gradient(color-mix(in srgb, var(--bg) 55%, transparent), transparent)',
        }}
      >
        <button type="button" className="btn ghost ic pointer-events-auto" aria-label="메뉴 열기" onClick={() => setDrawerOpen(true)} style={{ width: 44, height: 44, ...pill }}>
          <Menu className="h-5 w-5" strokeWidth={1.7} />
        </button>
        <span className="inline-flex h-11 min-w-0 items-center truncate px-3.5 text-[16px] font-semibold" style={{ ...pill, maxWidth: 200 }}>
          <span className="truncate">{title}</span>
        </span>
        <span className="flex-1" />
        <button type="button" className="btn ghost ic pointer-events-auto" aria-label="검색" onClick={() => setSearchOpen(true)} style={{ width: 44, height: 44, ...pill }}>
          <Search className="h-[19px] w-[19px]" strokeWidth={1.6} />
        </button>
        <button type="button" className="btn ghost ic pointer-events-auto" aria-label="설정" onClick={() => openSettings()} style={{ width: 44, height: 44, ...pill }}>
          <Settings className="h-[19px] w-[19px]" strokeWidth={1.6} />
        </button>
      </header>
    );
  }

  return (
    <header
      className="absolute inset-x-0 top-0 z-50 grid h-11 items-center pl-3.5 pr-2.5"
      style={{
        gridTemplateColumns: '1fr auto 1fr',
        background: 'color-mix(in srgb, var(--bg) 74%, transparent)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        borderBottom: '1px solid color-mix(in srgb, var(--fg) 7%, transparent)',
      }}
    >
      <button
        type="button"
        onClick={() => goSpace('solar')}
        aria-label="DevAtlas 태양계로"
        className="flex cursor-pointer items-center gap-2 justify-self-start border-0 bg-transparent p-0 text-[var(--fg)]"
      >
        <Logo />
        <span className="hidden text-[12.5px] font-semibold tracking-[-0.01em] opacity-85 min-[1280px]:inline">DevAtlas</span>
      </button>

      <nav aria-label="공간" className="seg" style={{ borderRadius: 8, background: 'color-mix(in srgb, var(--bg-2) 80%, transparent)' }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={space === t.id ? 'on' : ''}
            aria-current={space === t.id ? 'page' : undefined}
            onClick={() => goSpace(t.id)}
            style={{ height: 28, padding: '0 14px', fontSize: 13, borderRadius: 6 }}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>

      <div className="flex items-center gap-0.5 justify-self-end">
        <button type="button" className="btn ghost" onClick={() => setSearchOpen(true)} aria-label="통합 검색 (Ctrl K)" style={{ gap: 8 }}>
          <Search className="h-[15px] w-[15px]" strokeWidth={1.6} />
          <span className="kbd">Ctrl K</span>
        </button>
        <button type="button" className="btn ghost ic" aria-label="설정" title="설정" onClick={() => openSettings()}>
          <Settings className="h-[15px] w-[15px]" strokeWidth={1.6} />
        </button>
        {accountName && (
          <span
            title={accountName}
            className="ml-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--bg-3)] text-[11px] font-semibold"
          >
            {accountName.slice(0, 1).toUpperCase()}
          </span>
        )}
      </div>
    </header>
  );
};
