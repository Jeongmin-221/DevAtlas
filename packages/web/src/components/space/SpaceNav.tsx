import React from 'react';
import { ClipboardList, Map as MapIcon, Search, Settings } from 'lucide-react';
import { spaceOf, useWorkspaceStore, type SpaceId } from '../../stores/workspace';
import { LibraryIcon, Logo, useIsMobile } from './primitives';

interface SpaceNavProps {
  accountName: string | null;
}

/**
 * 상단 바 — 좌: 로고 · 중: 공간 탭 · 우: 검색 · 설정 · 계정.
 * 데스크톱 44px 반투명, 모바일 56px(로고 · 탭 · 검색 · 설정).
 */
export const SpaceNav: React.FC<SpaceNavProps> = ({ accountName }) => {
  const activeView = useWorkspaceStore((s) => s.activeView);
  const goSpace = useWorkspaceStore((s) => s.goSpace);
  const setSearchOpen = useWorkspaceStore((s) => s.setSearchModalOpen);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const mobile = useIsMobile();
  const space = spaceOf(activeView);

  const tabs: Array<{ id: SpaceId; label: string; icon: React.ReactNode }> = [
    { id: 'solar', label: '세계지도', icon: <MapIcon size={mobile ? 15 : 14} /> },
    { id: 'library', label: '도서관', icon: <LibraryIcon size={mobile ? 15 : 14} /> },
    { id: 'workspace', label: '작업공간', icon: <ClipboardList size={mobile ? 15 : 14} /> },
  ];

  if (mobile) {
    return (
      <header
        className="absolute inset-x-0 top-0 z-50 flex items-center gap-1.5 pl-3 pr-2"
        style={{
          height: 'calc(56px + env(safe-area-inset-top))',
          paddingTop: 'calc(8px + env(safe-area-inset-top))',
          background: 'linear-gradient(color-mix(in srgb, var(--bg) 70%, transparent), transparent)',
        }}
      >
        <button type="button" onClick={() => goSpace('solar')} aria-label="DevAtlas 세계지도로" className="flex cursor-pointer border-0 bg-transparent p-0">
          <Logo />
        </button>
        <div className="flex flex-1 justify-center">
          <nav
            aria-label="공간"
            className="seg"
            style={{ borderRadius: 10, background: 'color-mix(in srgb, var(--bg-1) 88%, transparent)' }}
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className={space === t.id ? 'on' : ''}
                aria-current={space === t.id ? 'page' : undefined}
                onClick={() => goSpace(t.id)}
                style={{ height: 32, padding: '0 6px', fontSize: 12, borderRadius: 8 }}
              >
                <span className="hidden min-[380px]:inline-flex">{t.icon}</span>
                {t.label}
              </button>
            ))}
          </nav>
        </div>
        <button type="button" className="btn ghost ic" aria-label="검색" onClick={() => setSearchOpen(true)} style={{ width: 40, height: 40, borderRadius: 10, color: 'var(--fg)', background: 'color-mix(in srgb, var(--bg-1) 72%, transparent)' }}>
          <Search className="h-[19px] w-[19px]" strokeWidth={1.6} />
        </button>
        <button type="button" className="btn ghost ic" aria-label="설정" onClick={() => openSettings()} style={{ width: 40, height: 40, borderRadius: 10, color: 'var(--fg)', background: 'color-mix(in srgb, var(--bg-1) 72%, transparent)' }}>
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
        aria-label="DevAtlas 세계지도로"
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
