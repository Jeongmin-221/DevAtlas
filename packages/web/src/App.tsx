import React, { useCallback, useEffect, useMemo } from 'react';
import { ArrowLeft, ClipboardList, Search, Settings } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api/client';
import { LoginView } from './components/LoginView';
import { CommandPalette } from './components/space/CommandPalette';
import { NewProjectDialog } from './components/space/NewProjectDialog';
import { SettingsDrawer } from './components/space/SettingsDrawer';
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
  const inOffice = activeView === 'headquarters' || activeView === 'work';
  const officeBack = activeView === 'work' ? 'headquarters' : 'solar';
  const inWorld = (activeView === 'graph' || activeView === 'wiki') && selectedProjectSlug;
  const inGroup = activeView === 'group' && projectGroup;

  return (
    <div className="relative h-full overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
      <div
        key={inWorld ? `world:${selectedProjectSlug}` : inGroup ? `group:${inGroup.anchor.project.slug}` : activeView === 'knowledge' ? 'library' : space === 'headquarters' ? 'office' : 'map'}
        className="anim-fade absolute inset-0"
      >
        {activeView === 'knowledge' ? (
          <LibrarySpace key={libraryProjectSlug ? `project:${libraryProjectSlug}` : 'main'} />
        ) : inGroup ? (
          <ProjectGroupView group={inGroup} solarOverview={solarData} onOpenProject={enterProjectCodeWorld} onBack={() => setActiveView('solar')} />
        ) : space === 'headquarters' ? (
          <>
            <OfficeView onOpenWork={openWork} showWorkStatus={activeView === 'work'} />
            <button type="button" className="btn absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-40" onClick={() => goSpace(officeBack)}>
              <ArrowLeft size={16} /> {activeView === 'work' ? '중앙본부' : '세계지도'}
            </button>
            {activeView === 'work' ? <WorkspaceHome /> : (
              <nav
                aria-label="중앙본부 시설"
                className="absolute inset-x-3 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-30 mx-auto grid max-w-md grid-cols-2 gap-2"
              >
                <button type="button" className="panel flex min-h-14 cursor-pointer items-center justify-center gap-2.5 px-3 text-sm font-semibold hover:bg-[var(--bg-2)]" onClick={openMainLibrary}>
                  <LibraryIcon size={19} /> 메인 도서관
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

      {(activeView === 'solar' || inOffice) && (
        <div className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-40 flex gap-1.5">
          <button type="button" className="btn ic" aria-label="통합 검색" title="통합 검색 (Ctrl K)" onClick={() => useWorkspaceStore.getState().setSearchModalOpen(true)}>
            <Search size={17} />
          </button>
          <button type="button" className="btn ic" aria-label="설정" title="설정" onClick={() => useWorkspaceStore.getState().openSettings()}>
            <Settings size={17} />
          </button>
        </div>
      )}
      <CommandPalette />
      <SettingsDrawer auth={authData} isAdmin={isAdmin} />
      <NewProjectDialog />
    </div>
  );
};
