import React, { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api/client';
import { LoginView } from './components/LoginView';
import { CommandPalette } from './components/space/CommandPalette';
import { NewProjectDialog } from './components/space/NewProjectDialog';
import { SettingsDrawer } from './components/space/SettingsDrawer';
import { SpaceNav } from './components/space/SpaceNav';
import { Logo } from './components/space/primitives';
import { GraphView } from './features/graph/GraphView';
import { ProjectGroupView } from './features/code-world/ProjectGroupView';
import { LibrarySpace } from './features/knowledge/LibrarySpace';
import { getSolarProjectGroups } from './features/solar-system/solar-model';
import { WorldMapView } from './features/world-map/WorldMapView';
import { OfficeView } from './features/workspace/OfficeView';
import { WorkspaceHome } from './features/workspace/WorkspaceHome';
import { useStationStore } from './features/workspace/station-store';
import { WikiSheet } from './features/wiki/WikiView';
import { applyTheme, spaceOf, useWorkspaceStore } from './stores/workspace';

/**
 * v3 공간형 앱 셸.
 * 상시 UI는 상단 바(SpaceNav)뿐이고, 그 아래는 항상 전체 화면 공간이다.
 * 세계지도(대륙 → Code World → 중앙정부 위키 시트) · 도서관 · 작업공간으로 이동한다.
 */
export const App: React.FC = () => {
  const selectedProjectSlug = useWorkspaceStore((s) => s.selectedProjectSlug);
  const activeView = useWorkspaceStore((s) => s.activeView);
  const setActiveView = useWorkspaceStore((s) => s.setActiveView);
  const setNewProjectOpen = useWorkspaceStore((s) => s.setNewProjectOpen);
  const enterProjectCodeWorld = useWorkspaceStore((s) => s.enterProjectCodeWorld);
  const openProjectGroup = useWorkspaceStore((s) => s.openProjectGroup);
  const jumpToProjectCodeNode = useWorkspaceStore((s) => s.jumpToProjectCodeNode);
  const openProjectLibrary = useWorkspaceStore((s) => s.openProjectLibrary);
  const theme = useWorkspaceStore((s) => s.theme);
  const goSpace = useWorkspaceStore((s) => s.goSpace);
  const pickStation = useStationStore((s) => s.pick);

  useEffect(() => applyTheme(theme), [theme]);

  const { data: authData, isLoading: authLoading } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => api.auth.me(),
  });
  const authenticated = Boolean(authData?.authenticated);
  const { data: solarData } = useQuery({
    queryKey: ['solar-system'], queryFn: () => api.solarSystem.get(), enabled: authenticated,
  });
  const groups = useMemo(() => getSolarProjectGroups(solarData?.planets ?? []), [solarData]);
  const projectGroup = selectedProjectSlug ? [...groups.values()].find(({ members }) =>
    members.some((member) => member.project.slug === selectedProjectSlug),
  ) : undefined;

  useEffect(() => {
    if (!authenticated) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      const workspace = useWorkspaceStore.getState();
      if (!workspace.newProjectOpen && !workspace.searchModalOpen && !workspace.settingsOpen) return;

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

  if (authLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2.5 text-[var(--fg-2)]">
        <Logo /> DevAtlas 연결 확인 중…
      </div>
    );
  }

  if (!authenticated || !authData) return <LoginView />;

  const isAdmin = Boolean(authData.principal?.scopes.includes('admin'));
  const space = spaceOf(activeView);
  const inWorld = (activeView === 'graph' || activeView === 'wiki') && selectedProjectSlug;
  const inGroup = activeView === 'group' && projectGroup;

  return (
    <div className="relative h-full overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
      {/* 세계지도 · 작업 본부(사무실 내부) · 도서관 · Code World */}
      <div
        key={inWorld ? `world:${selectedProjectSlug}` : inGroup ? `group:${inGroup.anchor.project.slug}` : space === 'library' ? 'library' : space === 'workspace' ? 'office' : 'map'}
        className="anim-fade absolute inset-0"
      >
        {space === 'library' ? (
          <LibrarySpace />
        ) : inGroup ? (
          <ProjectGroupView group={inGroup} solarOverview={solarData} onOpenProject={enterProjectCodeWorld} onBack={() => setActiveView('solar')} />
        ) : space === 'workspace' ? (
          <>
            <OfficeView />
            <WorkspaceHome />
          </>
        ) : inWorld ? (
          <>
            <GraphView projectSlug={selectedProjectSlug} groupAnchor={projectGroup?.anchor.project.slug} />
            {activeView === 'wiki' && <WikiSheet projectSlug={selectedProjectSlug} />}
          </>
        ) : (
          <>
            <WorldMapView
              isAdmin={isAdmin}
              onOpenNewProject={() => setNewProjectOpen(true)}
              onEnterCodeWorld={(slug) => groups.has(slug) ? openProjectGroup(slug) : enterProjectCodeWorld(slug)}
              onJumpToProjectNode={jumpToProjectCodeNode}
              onOpenProjectLibrary={openProjectLibrary}
              onOpenStation={() => goSpace('workspace')}
              onPickProject={(projectId) => pickStation(projectId)}
              onPickRun={(sessionId, projectId) => {
                pickStation(projectId, sessionId);
                goSpace('workspace');
              }}
            />
          </>
        )}
      </div>

      <SpaceNav accountName={authData.principal?.name ?? null} />
      <CommandPalette />
      <SettingsDrawer auth={authData} isAdmin={isAdmin} />
      <NewProjectDialog />
    </div>
  );
};
