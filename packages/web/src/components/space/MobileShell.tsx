import React, { useEffect, useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { BookOpen, ClipboardList, House, Moon, Plus, Search, Settings, X } from 'lucide-react';
import { api } from '../../api/client';
import { syncBadge } from '../../features/home/home-model';
import { spaceOf, useWorkspaceStore, type SpaceId } from '../../stores/workspace';
import { LibraryIcon, Logo, relativeTime, SolarIcon } from './primitives';
import { useProjectMetas } from './project-meta';

export const TAB_BAR_HEIGHT = 64;

/** 모바일 하단 탭: 태양계 · 홈 · 도서관 */
export const MobileTabBar: React.FC = () => {
  const activeView = useWorkspaceStore((s) => s.activeView);
  const goSpace = useWorkspaceStore((s) => s.goSpace);
  const space = spaceOf(activeView);
  const tabs: Array<{ id: SpaceId; label: string; icon: React.ReactNode }> = [
    { id: 'solar', label: '태양계', icon: <SolarIcon size={21} /> },
    { id: 'home', label: '홈', icon: <House className="h-[21px] w-[21px]" strokeWidth={1.6} /> },
    { id: 'library', label: '도서관', icon: <LibraryIcon size={21} /> },
  ];
  return (
    <nav
      aria-label="주요 화면"
      className="absolute inset-x-0 bottom-0 z-50 flex items-start border-t border-[var(--line)] px-3 pt-1"
      style={{
        height: `calc(${TAB_BAR_HEIGHT}px + env(safe-area-inset-bottom))`,
        background: 'color-mix(in srgb, var(--bg-1) 95%, transparent)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
      }}
    >
      {tabs.map((t) => {
        const on = space === t.id;
        return (
          <button
            key={t.id}
            type="button"
            aria-current={on ? 'page' : undefined}
            onClick={() => goSpace(t.id)}
            className="flex flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 border-0 bg-transparent"
            style={{ font: 'inherit', height: 56, fontSize: 11.5, fontWeight: on ? 600 : 500, color: on ? 'var(--fg)' : 'var(--fg-3)' }}
          >
            <span
              className="inline-flex items-center justify-center"
              style={{ width: 52, height: 30, borderRadius: 15, background: on ? 'var(--accent-soft)' : 'transparent', color: on ? 'var(--accent)' : 'inherit' }}
            >
              {t.icon}
            </span>
            <span style={{ fontSize: 11.5 }}>{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
};

/** 모바일 왼쪽 메뉴: 계정 · 검색 · 프로젝트 목록 · 바로가기 · 설정 */
export const MobileDrawer: React.FC<{ accountName: string | null; isAdmin: boolean }> = ({ accountName, isAdmin }) => {
  const open = useWorkspaceStore((s) => s.drawerOpen);
  const setOpen = useWorkspaceStore((s) => s.setDrawerOpen);
  const goSpace = useWorkspaceStore((s) => s.goSpace);
  const enterProjectCodeWorld = useWorkspaceStore((s) => s.enterProjectCodeWorld);
  const setSearchOpen = useWorkspaceStore((s) => s.setSearchModalOpen);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setNewProjectOpen = useWorkspaceStore((s) => s.setNewProjectOpen);
  const theme = useWorkspaceStore((s) => s.theme);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const metas = useProjectMetas();
  const [sort, setSort] = useState<'recent' | 'name'>('recent');

  // 열려 있을 때만 Git 상태를 읽는다 (홈과 같은 캐시 키를 공유)
  const git = useQueries({
    queries: metas.list.map((m) => ({
      queryKey: ['git-activity', m.slug, 14],
      queryFn: () => api.projects.gitActivity(m.slug, 14),
      staleTime: 60_000,
      enabled: open,
    })),
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  const rows = useMemo(() => {
    const list = metas.list.map((m, i) => ({ m, a: git[i]?.data?.activity }));
    if (sort === 'name') return list.sort((x, y) => x.m.name.localeCompare(y.m.name));
    return list.sort((x, y) => (y.a?.lastPushAt ?? '').localeCompare(x.a?.lastPushAt ?? ''));
  }, [metas.list, git, sort]);

  if (!open) return null;
  const close = () => setOpen(false);
  const item = 'ni';

  return (
    <div className="absolute inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="메뉴">
      <button type="button" aria-label="메뉴 닫기" onClick={close} className="anim-fade absolute inset-0 cursor-default border-0" style={{ background: 'rgba(4,6,10,.62)' }} />
      <nav
        aria-label="메뉴"
        className="anim-drawer absolute bottom-0 left-0 top-0 flex flex-col border-r border-[var(--line)] bg-[var(--bg-1)]"
        style={{ width: 'min(308px, 86vw)', boxShadow: '12px 0 40px rgba(0,0,0,.4)', paddingTop: 'env(safe-area-inset-top)' }}
      >
        <div className="flex items-center gap-2.5 py-3 pl-[18px] pr-2">
          <Logo size={24} />
          <span className="flex-1 text-[16px] font-semibold">DevAtlas</span>
          <button type="button" className="btn ghost ic" aria-label="메뉴 닫기" onClick={close} style={{ width: 44, height: 44 }}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex items-center gap-2.5 px-[18px] pb-3">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-3)] font-semibold">{(accountName ?? '?').slice(0, 1).toUpperCase()}</span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[13.5px]">{accountName ?? '로그인됨'}</span>
            <span className="dim text-[12px]">홈서버 · Tailnet</span>
          </span>
          <span className="badge s-ok">
            <span className="dot" />
            연결됨
          </span>
        </div>
        <button
          type="button"
          className="input mx-3.5 mb-1.5 cursor-pointer text-left"
          style={{ height: 44, borderRadius: 12, fontSize: 14.5 }}
          onClick={() => {
            close();
            setSearchOpen(true);
          }}
        >
          <Search className="h-[18px] w-[18px]" />
          <span>프로젝트 · 코드 · 지식 검색</span>
        </button>

        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-2 pb-3 pt-1.5">
          <div>
            <div className="flex items-center px-2.5 pb-1.5 pt-1">
              <h2 className="sec flex-1">프로젝트 {metas.list.length}</h2>
              {isAdmin && (
                <button
                  type="button"
                  className="btn ghost"
                  style={{ height: 32 }}
                  onClick={() => {
                    close();
                    setNewProjectOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" /> 등록
                </button>
              )}
            </div>
            <div className="seg mx-2.5 mb-1.5" role="group" aria-label="정렬">
              {(
                [
                  ['recent', '최근 활동'],
                  ['name', '이름'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} type="button" className={sort === k ? 'on' : ''} aria-pressed={sort === k} onClick={() => setSort(k)} style={{ height: 30, padding: '0 12px' }}>
                  {l}
                </button>
              ))}
            </div>
            {rows.map(({ m, a }) => {
              const badge = syncBadge(a);
              return (
                <button
                  key={m.slug}
                  type="button"
                  className={item}
                  onClick={() => {
                    close();
                    enterProjectCodeWorld(m.slug);
                  }}
                  style={{ height: 54, width: '100%', gap: 10, padding: '0 10px', border: 0, background: 'transparent', cursor: 'pointer', font: 'inherit' }}
                >
                  <span
                    aria-hidden="true"
                    className="h-[22px] w-[22px] shrink-0 rounded-full"
                    style={{ background: `radial-gradient(circle at 34% 30%, color-mix(in srgb, ${m.color} 70%, #fff), ${m.color} 50%, ${m.biome.ocean} 95%)` }}
                  />
                  <span className="flex min-w-0 flex-1 flex-col text-left leading-tight">
                    <span className="truncate text-[14.5px] text-[var(--fg)]">{m.name}</span>
                    <span className="dim text-[12px]">{a?.lastPushAt ? `push ${relativeTime(a.lastPushAt)}` : m.hasWorld ? `파일 ${m.fileCount}` : '분석 전'}</span>
                  </span>
                  {badge && <span className={`badge ${badge.cls}`}>{badge.label}</span>}
                </button>
              );
            })}
          </div>
          <div>
            <h2 className="sec px-2.5 pb-1.5 pt-1">바로가기</h2>
            <DrawerLink icon={<ClipboardList className="h-[18px] w-[18px]" />} label="작업 지시 · 대시보드" onClick={() => goSpace('home')} />
            <DrawerLink icon={<BookOpen className="h-[18px] w-[18px]" />} label="지식 도서관" onClick={() => goSpace('library')} />
          </div>
        </div>

        <div className="flex flex-col border-t border-[var(--line)] px-2 pt-2" style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' }}>
          <DrawerLink
            icon={<Settings className="h-[18px] w-[18px]" />}
            label="설정"
            onClick={() => {
              close();
              openSettings();
            }}
          />
          <div className="ni" style={{ height: 46, fontSize: 14.5 }}>
            <Moon className="h-[18px] w-[18px]" />
            <span className="flex-1 text-[var(--fg)]">다크 모드</span>
            <button
              type="button"
              role="switch"
              aria-checked={theme === 'dark'}
              aria-label="다크 모드"
              className={`switch ${theme === 'dark' ? 'on' : ''}`}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              <i />
            </button>
          </div>
        </div>
      </nav>
    </div>
  );
};

const DrawerLink: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void }> = ({ icon, label, onClick }) => (
  <button
    type="button"
    className="ni"
    onClick={onClick}
    style={{ font: 'inherit', height: 46, width: '100%', fontSize: 14.5, border: 0, background: 'transparent', cursor: 'pointer' }}
  >
    {icon}
    <span className="flex-1 text-left text-[var(--fg)]">{label}</span>
  </button>
);
