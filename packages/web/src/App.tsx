import React, { useCallback, useEffect, useMemo } from 'react';
import { ClipboardList } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api/client';
import { LoginView } from './components/LoginView';
import { CommandPalette } from './components/space/CommandPalette';
import { NewProjectDialog } from './components/space/NewProjectDialog';
import { SettingsDrawer } from './components/space/SettingsDrawer';
import { SpaceNav } from './components/space/SpaceNav';
import { LibraryIcon, Logo } from './components/space/primitives';
import { isEditableEventTarget, isPlainEscapeEvent } from './components/space/escape-navigation';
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
  const openProjectLibrary = useWorkspaceStore((s) => s.openProjectLibrary);
  const theme = useWorkspaceStore((s) => s.theme);
  const goSpace = useWorkspaceStore((s) => s.goSpace);
  const openWork = useCallback(() => setActiveView('work'), [setActiveView]);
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
      if (!workspace.newProjectOpen && !workspace.searchModalOpen && !workspace.settingsOpen) {
        if (isPlainEscapeEvent(event) && !isEditableEventTarget(event.target)) {
          if (workspace.activeView === 'work') {
            event.preventDefault();
            workspace.goSpace('headquarters');
          } else if (workspace.activeView === 'headquarters') {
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
      <div
        key={inWorld ? `world:${selectedProjectSlug}` : inGroup ? `group:${inGroup.anchor.project.slug}` : activeView === 'knowledge' ? 'library' : space === 'headquarters' ? 'office' : 'map'}
        className="anim-fade absolute inset-0"
      >
        {activeView === 'knowledge' ? (
          <LibrarySpace />
        ) : inGroup ? (
          <ProjectGroupView group={inGroup} solarOverview={solarData} onOpenProject={enterProjectCodeWorld} onBack={() => setActiveView('solar')} />
        ) : space === 'headquarters' ? (
          <>
            <OfficeView onOpenWork={openWork} showWorkStatus={activeView === 'work'} />
            {activeView === 'work' ? <WorkspaceHome /> : (
              <nav
                aria-label="중앙본부 시설"
                className="absolute inset-x-3 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-30 mx-auto grid max-w-md grid-cols-2 gap-2"
              >
                <button type="button" className="panel flex min-h-14 cursor-pointer items-center justify-center gap-2.5 px-3 text-sm font-semibold hover:bg-[var(--bg-2)]" onClick={() => setActiveView('knowledge')}>
                  <LibraryIcon size={19} /> 도서관
                </button>
                <button type="button" className="panel flex min-h-14 cursor-pointer items-center justify-center gap-2.5 px-3 text-sm font-semibold hover:bg-[var(--bg-2)]" onClick={openWork}>
                  <ClipboardList size={19} /> 작업공간
                </button>
              </nav>
            )}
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
              onOpenStation={() => goSpace('headquarters')}
              onPickProject={(projectId) => pickStation(projectId)}
              onPickRun={(sessionId, projectId) => {
                pickStation(projectId, sessionId);
                openWork();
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
