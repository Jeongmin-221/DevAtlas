import React, { useCallback, useEffect, useMemo } from 'react';
import { ArrowLeft, BookOpen, PenSquare, Search, Settings } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api/client';
import { LoginView } from './components/LoginView';
import { CommandPalette } from './components/space/CommandPalette';
import { NewProjectDialog } from './components/space/NewProjectDialog';
import { RouteFallbackView } from './components/space/RouteFallbackView';
import { SettingsDrawer } from './components/space/SettingsDrawer';
import { Logo } from './components/space/primitives';
import { isEditableEventTarget, isPlainEscapeEvent } from './components/space/escape-navigation';
import { DeviceGateView } from './features/devices/DeviceGateView';
import { GraphView } from './features/graph/GraphView';
import { ProjectGroupView } from './features/code-world/ProjectGroupView';
import { LibrarySpace } from './features/knowledge/LibrarySpace';
import { getSolarProjectGroups } from './features/solar-system/solar-model';
import { WorldMapView } from './features/world-map/WorldMapView';
import { OfficeView } from './features/workspace/OfficeView';
import { WorkspaceShell } from './features/workspace/WorkspaceShell';
import { isActiveRunStatus, useStationStore } from './features/workspace/station-store';
import { useOrchestrationStationSync } from './features/workspace/useOrchestrationStationSync';
import { parseStationSessionKey } from './features/workspace/workspace-session-model';
import { WikiSheet } from './features/wiki/WikiView';
import { formatAppRoute } from './router/routes';
import { hydrateRouteFromLocation, replaceCurrentUrlSilently, useAppRouter } from './router/useAppRouter';
import { applyTheme, spaceOf, useWorkspaceStore } from './stores/workspace';

// 최초 렌더 전 현재 URL을 동기적으로 스토어에 반영 (새로고침·직접 접속 시 '/' 깜빡임 방지)
hydrateRouteFromLocation();

/**
 * v3 공간형 앱 셸.
 * 세계지도에서 프로젝트를, 중앙본부에서 도서관과 작업공간을 연다.
 */
export const App: React.FC = () => {
  const selectedProjectSlug = useWorkspaceStore((s) => s.selectedProjectSlug);
  const activeView = useWorkspaceStore((s) => s.activeView);
  const setActiveView = useWorkspaceStore((s) => s.setActiveView);
  const setNewProjectOpen = useWorkspaceStore((s) => s.setNewProjectOpen);
  const enterProjectCodeWorld = useWorkspaceStore((s) => s.enterProjectCodeWorld);
  const openProjectGroup = useWorkspaceStore((s) => s.openProjectGroup);
  const jumpToProjectCodeNode = useWorkspaceStore((s) => s.jumpToProjectCodeNode);
  const openMainLibrary = useWorkspaceStore((s) => s.openMainLibrary);
  const libraryProjectSlug = useWorkspaceStore((s) => s.libraryProjectSlug);
  const openProjectLibrary = useWorkspaceStore((s) => s.openProjectLibrary);
  const openWorkspace = useWorkspaceStore((s) => s.openWorkspace);
  const closeWorkspace = useWorkspaceStore((s) => s.closeWorkspace);
  const workspaceOpen = useWorkspaceStore((s) => s.workspaceOpen);
  const settingsOpen = useWorkspaceStore((s) => s.settingsOpen);
  const workspaceProjectSlug = useWorkspaceStore((s) => s.workspaceProjectSlug);
  const routeNotFoundPath = useWorkspaceStore((s) => s.routeNotFoundPath);
  const theme = useWorkspaceStore((s) => s.theme);
  const goSpace = useWorkspaceStore((s) => s.goSpace);
  const pickStation = useStationStore((s) => s.pick);
  const stationRuns = useStationStore((s) => s.runs);

  const queryClient = useQueryClient();
  useEffect(() => applyTheme(theme), [theme]);

  const { data: deviceStatus, isLoading: deviceLoading } = useQuery({
    queryKey: ['device-status'],
    queryFn: () => api.devices.status(),
    refetchInterval: (query) => {
      if (query.state.data?.enabled === false) return false;
      const pendingState = query.state.data?.pending?.state;
      return pendingState === 'pending' || pendingState === 'approved_ready' ? 2500 : false;
    },
  });
  const deviceAuthEnabled = deviceStatus?.enabled ?? true;
  const deviceRegistered = !deviceAuthEnabled || Boolean(deviceStatus?.registered);

  const { data: authData, isLoading: authLoading } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => api.auth.me(),
    enabled: deviceRegistered || !deviceLoading,
  });
  const authenticated = Boolean(authData?.authenticated) && (deviceRegistered || authData?.authMode === 'token');

  // 기기 인증이 활성화된 경우에만 폐기 감지 SSE 및 401 잠금 리스너 활성화
  useEffect(() => {
    if (!deviceAuthEnabled) return;
    const lockNow = () => {
      queryClient.clear();
      void queryClient.invalidateQueries({ queryKey: ['device-status'] });
      void queryClient.invalidateQueries({ queryKey: ['auth-me'] });
    };
    window.addEventListener('devatlas:device-revoked', lockNow);
    let es: EventSource | null = null;
    if (deviceStatus?.registered && typeof EventSource !== 'undefined') {
      es = new EventSource('/api/v1/devices/events', { withCredentials: true });
      es.addEventListener('revoked', () => {
        es?.close();
        lockNow();
      });
    }
    return () => {
      window.removeEventListener('devatlas:device-revoked', lockNow);
      es?.close();
    };
  }, [deviceAuthEnabled, deviceStatus?.registered, queryClient]);

  useOrchestrationStationSync(authenticated);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => api.projects.list(),
    enabled: authenticated,
  });
  const projectsList = projectsQuery.data?.projects ?? [];

  const { data: solarData, isSuccess: solarLoaded } = useQuery({
    queryKey: ['solar-system'],
    queryFn: () => api.solarSystem.get(),
    enabled: authenticated,
  });

  const projectNameResolver = useCallback(
    (ref: string | null) => {
      if (!ref) return undefined;
      return projectsList.find((p) => p.slug === ref || p.id === ref)?.name;
    },
    [projectsList],
  );

  // URL ↔ Zustand History API 양방향 동기화 (인증 완료 시에만 주소창 동기화)
  useAppRouter(authenticated, projectNameResolver);

  // URL에 프로젝트 ID가 직접 들어온 경우 안정적인 slug로 조용히 정규화 (히스토리 중복 없음)
  useEffect(() => {
    if (!authenticated || !projectsQuery.isSuccess || projectsList.length === 0) return;
    const state = useWorkspaceStore.getState();

    const resolveSlug = (ref: string | null) => {
      if (!ref) return null;
      const found = projectsList.find((p) => p.slug === ref || p.id === ref);
      return found ? found.slug : null;
    };

    const nextPatch: Partial<ReturnType<typeof useWorkspaceStore.getState>> = {};
    if (state.selectedProjectSlug) {
      const canonical = resolveSlug(state.selectedProjectSlug);
      if (canonical && canonical !== state.selectedProjectSlug) {
        nextPatch.selectedProjectSlug = canonical;
      }
    }
    if (state.libraryProjectSlug) {
      const canonical = resolveSlug(state.libraryProjectSlug);
      if (canonical && canonical !== state.libraryProjectSlug) {
        nextPatch.libraryProjectSlug = canonical;
      }
    }
    if (state.workspaceProjectSlug) {
      const canonical = resolveSlug(state.workspaceProjectSlug);
      if (canonical && canonical !== state.workspaceProjectSlug) {
        nextPatch.workspaceProjectSlug = canonical;
      }
    }

    if (Object.keys(nextPatch).length > 0) {
      useWorkspaceStore.setState(nextPatch);
      replaceCurrentUrlSilently(formatAppRoute(useWorkspaceStore.getState()));
    }
  }, [authenticated, projectsQuery.isSuccess, projectsList, selectedProjectSlug, libraryProjectSlug, workspaceProjectSlug]);

  const openWorkFromStation = useCallback(() => {
    const { pickedProjectId, pickedSessionId } = useStationStore.getState();
    const projectSlug = pickedProjectId
      ? projectsList.find((p) => p.id === pickedProjectId || p.slug === pickedProjectId)?.slug ?? null
      : null;
    const parsedSession = parseStationSessionKey(pickedSessionId);
    openWorkspace(projectSlug, parsedSession);
  }, [openWorkspace, projectsList]);

  const openWorkQuickPopup = useCallback(() => {
    const contextSlug =
      activeView === 'graph' || activeView === 'wiki' || activeView === 'group'
        ? selectedProjectSlug
        : activeView === 'knowledge'
          ? libraryProjectSlug
          : null;
    pickStation(null, null);
    openWorkspace(contextSlug ?? null, null);
  }, [activeView, selectedProjectSlug, libraryProjectSlug, pickStation, openWorkspace]);

  const activeRunCount = useMemo(
    () => Object.values(stationRuns).filter((r) => isActiveRunStatus(r.status)).length,
    [stationRuns],
  );

  const groups = useMemo(() => getSolarProjectGroups(solarData?.planets ?? []), [solarData]);
  const projectGroup = selectedProjectSlug
    ? [...groups.values()].find(({ members }) => members.some((member) => member.project.slug === selectedProjectSlug))
    : undefined;

  // 프로젝트 존재 여부 판정 (존재하지 않거나 삭제된 프로젝트 URL 직접 접속 시 안전한 안내 표시)
  const missingProjectRef = useMemo(() => {
    if (!authenticated || !projectsQuery.isSuccess || routeNotFoundPath) return null;
    const exists = (ref: string) => projectsList.some((p) => p.slug === ref || p.id === ref);

    if ((activeView === 'graph' || activeView === 'wiki') && selectedProjectSlug && !exists(selectedProjectSlug)) {
      return selectedProjectSlug;
    }
    if (activeView === 'knowledge' && libraryProjectSlug && !exists(libraryProjectSlug)) {
      return libraryProjectSlug;
    }
    if (workspaceOpen && workspaceProjectSlug && !exists(workspaceProjectSlug)) {
      return workspaceProjectSlug;
    }
    if (activeView === 'group' && selectedProjectSlug) {
      if (!exists(selectedProjectSlug)) return selectedProjectSlug;
      if (solarLoaded && !projectGroup) return selectedProjectSlug;
    }
    return null;
  }, [
    authenticated,
    projectsQuery.isSuccess,
    routeNotFoundPath,
    projectsList,
    activeView,
    workspaceOpen,
    selectedProjectSlug,
    libraryProjectSlug,
    workspaceProjectSlug,
    solarLoaded,
    projectGroup,
  ]);

  useEffect(() => {
    if (!authenticated) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      const workspace = useWorkspaceStore.getState();
      if (!workspace.newProjectOpen && !workspace.searchModalOpen && !workspace.settingsOpen) {
        // workspaceOpen 팝업이 열려 있을 때는 WorkspaceShell 자체 Esc 핸들러에 위임한다.
        if (workspace.workspaceOpen) return;
        if (isPlainEscapeEvent(event) && !isEditableEventTarget(event.target)) {
          if (workspace.activeView === 'headquarters') {
            event.preventDefault();
            workspace.goSpace('solar');
          }
        }
        return;
      }

      // 상단 모달만 닫고 아래 공간의 Esc 핸들러에는 전달하지 않는다.
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;

      if (workspace.newProjectOpen) workspace.setNewProjectOpen(false);
      else if (workspace.searchModalOpen) workspace.setSearchModalOpen(false);
      else workspace.closeSettings();
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [authenticated]);

  // Code World/위키는 프로젝트가 필요한 하위 상태 — 프로젝트가 없으면 세계지도로
  useEffect(() => {
    if ((activeView === 'graph' || activeView === 'wiki') && !selectedProjectSlug) setActiveView('solar');
  }, [activeView, selectedProjectSlug, setActiveView]);

  if (deviceLoading || (deviceRegistered && authLoading)) {
    return (
      <div className="flex h-full items-center justify-center gap-2.5 text-[var(--fg-2)]">
        <Logo /> DevAtlas 기기 인증 확인 중…
      </div>
    );
  }

  if (!deviceRegistered) {
    if (authData?.authMode === 'token' && !authData.authenticated) {
      return <LoginView />;
    }
    return (
      <DeviceGateView
        hasAdminDevice={Boolean(deviceStatus?.hasAdminDevice)}
        pending={deviceStatus?.pending ?? null}
      />
    );
  }

  if (!authenticated || !authData) return <LoginView />;

  const isAdmin = Boolean(authData.principal?.scopes.includes('admin'));
  const space = spaceOf(activeView);
  const inWorld = (activeView === 'graph' || activeView === 'wiki') && selectedProjectSlug;
  const inGroup = activeView === 'group' && projectGroup;

  return (
    <div className="relative h-full overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
      <div
        key={
          routeNotFoundPath
            ? `not-found:${routeNotFoundPath}`
            : missingProjectRef
              ? `missing-project:${missingProjectRef}`
              : inWorld
                ? `world:${selectedProjectSlug}`
                : inGroup
                  ? `group:${inGroup.anchor.project.slug}`
                  : activeView === 'knowledge'
                    ? 'library'
                    : space === 'headquarters'
                      ? 'office'
                      : 'map'
        }
        className="anim-fade absolute inset-0"
      >
        {routeNotFoundPath ? (
          <RouteFallbackView
            kind="not_found"
            path={routeNotFoundPath}
            onGoHome={() => goSpace('solar')}
          />
        ) : missingProjectRef ? (
          <RouteFallbackView
            kind="project_not_found"
            projectRef={missingProjectRef}
            onGoHome={() => goSpace('solar')}
          />
        ) : activeView === 'knowledge' ? (
          <LibrarySpace key={libraryProjectSlug ? `project:${libraryProjectSlug}` : 'main'} />
        ) : inGroup ? (
          <ProjectGroupView
            group={inGroup}
            solarOverview={solarData}
            onOpenProject={enterProjectCodeWorld}
            onBack={() => setActiveView('solar')}
          />
        ) : activeView === 'group' && selectedProjectSlug ? (
          <div className="flex h-full items-center justify-center bg-[var(--bg)] text-[var(--fg-2)]">
            통합 대륙을 불러오는 중…
          </div>
        ) : space === 'headquarters' ? (
          <>
            <OfficeView onOpenWork={openWorkFromStation} showWorkStatus={false} />
            <button type="button" className="btn absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-40" onClick={() => goSpace('solar')}>
              <ArrowLeft size={16} /> 세계지도
            </button>
          </>
        ) : inWorld ? (
          <>
            <GraphView projectSlug={selectedProjectSlug} groupAnchor={projectGroup?.anchor.project.slug} />
            {activeView === 'wiki' && <WikiSheet projectSlug={selectedProjectSlug} />}
          </>
        ) : (
          <WorldMapView
            isAdmin={isAdmin}
            onOpenNewProject={() => setNewProjectOpen(true)}
            onEnterCodeWorld={(slug) => (groups.has(slug) ? openProjectGroup(slug) : enterProjectCodeWorld(slug))}
            onJumpToProjectNode={jumpToProjectCodeNode}
            onOpenProjectLibrary={openProjectLibrary}
            onOpenStation={() => goSpace('headquarters')}
            onPickProject={(projectId) => pickStation(projectId)}
            onPickRun={(sessionId, projectId) => {
              pickStation(projectId, sessionId);
              const projectSlug = projectsList.find((p) => p.id === projectId || p.slug === projectId)?.slug ?? null;
              openWorkspace(projectSlug, parseStationSessionKey(sessionId));
            }}
          />
        )}
      </div>

      {/* 어느 화면에서든 우측 상단에 떠 있는 작업 지시 팝업 버튼 및 공통 컨트롤 */}
      {!routeNotFoundPath && !missingProjectRef && !workspaceOpen && !settingsOpen && (
        <div className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-40 flex items-center gap-1.5">
          {space === 'headquarters' && activeView !== 'knowledge' && (
            <button
              type="button"
              className="btn"
              aria-label="메인 도서관"
              title="메인 도서관"
              onClick={openMainLibrary}
            >
              <BookOpen size={15} />
              <span className="hidden sm:inline">도서관</span>
            </button>
          )}
          <button
            type="button"
            className="btn pri font-medium shadow-lg"
            aria-label="작업 지시"
            title="AI 작업 지시 및 세션 팝업 열기"
            onClick={openWorkQuickPopup}
          >
            <PenSquare size={15} />
            <span>작업 지시</span>
            {activeRunCount > 0 ? (
              <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-white/20 px-1 text-[10.5px] font-semibold text-white">
                {activeRunCount}
              </span>
            ) : null}
          </button>
          {(activeView === 'solar' || (space === 'headquarters' && activeView !== 'knowledge')) && (
            <>
              <button type="button" className="btn ic" aria-label="통합 검색" title="통합 검색 (Ctrl K)" onClick={() => useWorkspaceStore.getState().setSearchModalOpen(true)}>
                <Search size={17} />
              </button>
              <button type="button" className="btn ic" aria-label="설정" title="설정" onClick={() => useWorkspaceStore.getState().openSettings()}>
                <Settings size={17} />
              </button>
            </>
          )}
        </div>
      )}

      {!routeNotFoundPath && !missingProjectRef && workspaceOpen && (
        <WorkspaceShell variant="modal" onClose={closeWorkspace} />
      )}
      <CommandPalette />
      <SettingsDrawer auth={authData} isAdmin={isAdmin} />
      <NewProjectDialog />
    </div>
  );
};
