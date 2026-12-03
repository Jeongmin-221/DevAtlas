import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderPlus, LogOut, X } from 'lucide-react';
import { api, type AuthMeResponse } from '../../api/client';
import { DevicesSettingsSection } from '../../features/devices/DevicesSettingsSection';
import { TokensView } from '../../features/tokens/TokensView';
import { useWorkspaceStore, type SettingsSection } from '../../stores/workspace';
import { useIsMobile } from './primitives';
import { useProjectMetas } from './project-meta';

const QUALITY_KEY = 'devatlas.graphicsQuality';

function readQuality(): 'auto' | 'high' | 'low' {
  try {
    const v = window.localStorage.getItem(QUALITY_KEY);
    return v === 'high' || v === 'low' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

interface SettingsDrawerProps {
  auth: AuthMeResponse;
  isAdmin: boolean;
}

/** 공간 위 우측 드로어 (데스크톱 820px · 모바일 전체 화면) */
export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({ auth, isAdmin }) => {
  const open = useWorkspaceStore((s) => s.settingsOpen);
  const section = useWorkspaceStore((s) => s.settingsSection);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const close = useWorkspaceStore((s) => s.closeSettings);
  const mobile = useIsMobile();
  const deviceStatus = useQuery({
    queryKey: ['device-status'],
    queryFn: () => api.devices.status(),
    enabled: open,
  });
  const deviceAuthEnabled = auth.deviceAuthEnabled ?? deviceStatus.data?.enabled ?? true;

  if (!open) return null;

  const sections: Array<{ id: SettingsSection; label: string }> = [
    { id: 'general', label: '일반' },
    ...(deviceAuthEnabled ? [{ id: 'devices' as const, label: '기기 관리' }] : []),
    { id: 'display', label: '화면 · 그래픽' },
    ...(isAdmin ? [{ id: 'tokens' as const, label: '토큰 · MCP' }] : []),
    { id: 'server', label: '서버 · Tailnet' },
  ];
  const current = sections.some((s) => s.id === section) ? section : 'general';

  return (
    <>
      <div className="anim-fade absolute inset-0 z-[55]" style={{ background: 'rgba(4,6,12,.45)' }} onClick={close} />
      <div
        role="dialog"
        aria-label="설정"
        className="anim-sheet absolute z-[56] flex overflow-hidden border border-[var(--line)] bg-[var(--bg-1)]"
        style={
          mobile
            ? { inset: 0, flexDirection: 'column' }
            : { right: 16, top: 56, bottom: 16, width: 'min(820px, calc(100% - 32px))', borderRadius: 14, boxShadow: 'var(--shadow)' }
        }
      >
        {mobile ? (
          <div
            className="flex items-center gap-2 border-b border-[var(--line)] px-3"
            style={{ paddingTop: 'env(safe-area-inset-top)', minHeight: 56 }}
          >
            <span className="flex-1 text-[17px] font-semibold">설정</span>
            <button type="button" className="btn ghost ic" style={{ width: 44, height: 44 }} onClick={close} aria-label="닫기">
              <X className="h-5 w-5" />
            </button>
          </div>
        ) : null}

        <nav
          aria-label="설정 섹션"
          className={mobile ? 'flex gap-1.5 overflow-x-auto border-b border-[var(--line)] px-3 py-2' : 'flex w-[200px] shrink-0 flex-col gap-0.5 border-r border-[var(--line)] px-2.5 py-3.5'}
        >
          {!mobile && <div className="px-2 pb-2.5 pt-1 font-semibold">설정</div>}
          {sections.map((s) =>
            mobile ? (
              <button
                key={s.id}
                type="button"
                className={`chip ${current === s.id ? 'on' : ''}`}
                style={{ height: 34, borderRadius: 17, padding: '0 14px', fontSize: 13 }}
                onClick={() => openSettings(s.id)}
              >
                {s.label}
              </button>
            ) : (
              <button key={s.id} type="button" className={`ni ${current === s.id ? 'on' : ''}`} onClick={() => openSettings(s.id)}>
                {s.label}
              </button>
            ),
          )}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto">
          {current === 'tokens' ? (
            <div className="relative">
              {!mobile && (
                <button type="button" className="btn ghost ic absolute right-4 top-4 z-10" onClick={close} aria-label="닫기">
                  <X className="h-4 w-4" />
                </button>
              )}
              <TokensView />
            </div>
          ) : (
            <div className="flex max-w-[760px] flex-col gap-5 px-6 py-5">
              <div className="flex items-center gap-2">
                <h1 className="h1 flex-1">{sections.find((s) => s.id === current)?.label}</h1>
                {!mobile && (
                  <button type="button" className="btn ghost ic" onClick={close} aria-label="닫기 (Esc)">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              {current === 'general' && <GeneralSection auth={auth} isAdmin={isAdmin} />}
              {current === 'devices' && <DevicesSettingsSection />}
              {current === 'display' && <DisplaySection />}
              {current === 'server' && <ServerSection auth={auth} />}
            </div>
          )}
        </main>
      </div>
    </>
  );
};

const GeneralSection: React.FC<{ auth: AuthMeResponse; isAdmin: boolean }> = ({ auth, isAdmin }) => {
  const queryClient = useQueryClient();
  const setNewProjectOpen = useWorkspaceStore((s) => s.setNewProjectOpen);
  const enterProjectCodeWorld = useWorkspaceStore((s) => s.enterProjectCodeWorld);
  const close = useWorkspaceStore((s) => s.closeSettings);
  const metas = useProjectMetas();
  const logoutMutation = useMutation({
    mutationFn: () => api.auth.logout(),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['auth-me'] }),
  });

  return (
    <>
      <div className="panel row" style={{ padding: '12px 14px' }}>
        <span className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full bg-[var(--bg-3)] font-semibold">
          {(auth.principal?.name ?? '?').slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{auth.principal?.name ?? '인증 비활성 모드'}</div>
          <div className="dim text-xs">
            {auth.authMode === 'token' ? `권한: ${auth.principal?.scopes.join(' · ')}` : '로컬 개발 모드 (인증 꺼짐)'}
          </div>
        </div>
        {auth.authMode === 'token' && (
          <button type="button" className="btn" onClick={() => logoutMutation.mutate()}>
            <LogOut className="h-3.5 w-3.5" /> 로그아웃
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <div className="sec flex-1">프로젝트 (대륙 {metas.list.length})</div>
          {isAdmin && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                close();
                setNewProjectOpen(true);
              }}
            >
              <FolderPlus className="h-3.5 w-3.5" /> 프로젝트 등록
            </button>
          )}
        </div>
        <div className="panel">
          {metas.list.length === 0 && <div className="row dim">등록된 프로젝트가 없습니다.</div>}
          {metas.list.map((m) => (
            <button
              key={m.id}
              type="button"
              className="row w-full cursor-pointer border-x-0 border-t-0 bg-transparent text-left text-[var(--fg)] hover:bg-[var(--bg-2)]"
              onClick={() => {
                close();
                enterProjectCodeWorld(m.slug);
              }}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: m.color }} />
              <span className="flex-1 truncate font-medium">{m.name}</span>
              <span className="dim text-xs">
                {m.hasWorld ? `국가 ${m.countryCount} · 도시 ${m.cityCount} · 파일 ${m.fileCount}` : '분석 전'}
              </span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
};

const DisplaySection: React.FC = () => {
  const theme = useWorkspaceStore((s) => s.theme);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const [quality, setQuality] = useState<'auto' | 'high' | 'low'>(readQuality);

  const applyQuality = (q: 'auto' | 'high' | 'low') => {
    try {
      if (q === 'auto') window.localStorage.removeItem(QUALITY_KEY);
      else window.localStorage.setItem(QUALITY_KEY, q);
    } catch {
      // 무시
    }
    setQuality(q);
  };

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="sec">테마</div>
        <div className="seg self-start">
          <button type="button" className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')}>
            다크
          </button>
          <button type="button" className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')}>
            라이트
          </button>
        </div>
        <p className="dim m-0 text-xs">화면 크롬(바 · 카드 · 문서)에만 적용됩니다. 3D 공간은 테마와 독립입니다.</p>
      </div>
      <div className="flex flex-col gap-2">
        <div className="sec">3D 그래픽 품질</div>
        <div className="seg self-start">
          {(
            [
              ['auto', '자동'],
              ['high', '높음'],
              ['low', '저사양'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} type="button" className={quality === v ? 'on' : ''} onClick={() => applyQuality(v)}>
              {l}
            </button>
          ))}
        </div>
        <p className="dim m-0 text-xs">
          자동은 기기 성능으로 판단합니다(터치 + 소형 화면 또는 메모리 4GB 이하 → 저사양). 다음 공간 진입부터 적용됩니다.
        </p>
      </div>
    </>
  );
};

const ServerSection: React.FC<{ auth: AuthMeResponse }> = ({ auth }) => {
  const { data } = useQuery({ queryKey: ['projects'], queryFn: () => api.projects.list() });
  const origin = window.location.origin;
  return (
    <div className="panel">
      <div className="row" style={{ display: 'grid', gridTemplateColumns: '140px minmax(0,1fr)' }}>
        <span className="dim">접속 주소</span>
        <span className="mono truncate">{origin}</span>
      </div>
      <div className="row" style={{ display: 'grid', gridTemplateColumns: '140px minmax(0,1fr)' }}>
        <span className="dim">원격 MCP</span>
        <span className="mono truncate">{origin}/mcp</span>
      </div>
      <div className="row" style={{ display: 'grid', gridTemplateColumns: '140px minmax(0,1fr)' }}>
        <span className="dim">인증 방식</span>
        <span>{auth.authMode === 'token' ? '액세스 토큰' : '비활성 (로컬 개발)'}</span>
      </div>
      <div className="row" style={{ display: 'grid', gridTemplateColumns: '140px minmax(0,1fr)' }}>
        <span className="dim">등록 프로젝트</span>
        <span>{data?.projects.length ?? '…'}개</span>
      </div>
    </div>
  );
};
