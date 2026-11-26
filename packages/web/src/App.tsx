import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  Box,
  Compass,
  FolderPlus,
  Lightbulb,
  LogOut,
  Orbit,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { api } from './api/client';
import { InspectorDrawer } from './components/InspectorDrawer';
import { LoginView } from './components/LoginView';
import { SearchModal } from './components/SearchModal';
import { GraphView } from './features/graph/GraphView';
import { KnowledgeView } from './features/knowledge/KnowledgeView';
import { SolarSystemView } from './features/solar-system/SolarSystemView';
import { TokensView } from './features/tokens/TokensView';
import { WikiView } from './features/wiki/WikiView';
import { useWorkspaceStore, type WorkspaceView } from './stores/workspace';

export const App: React.FC = () => {
  const queryClient = useQueryClient();
  const selectedProjectSlug = useWorkspaceStore((s) => s.selectedProjectSlug);
  const setProjectSlug = useWorkspaceStore((s) => s.setProjectSlug);
  const activeView = useWorkspaceStore((s) => s.activeView);
  const setActiveView = useWorkspaceStore((s) => s.setActiveView);
  const setSearchModalOpen = useWorkspaceStore((s) => s.setSearchModalOpen);
  const enterProjectCodeWorld = useWorkspaceStore((s) => s.enterProjectCodeWorld);
  const jumpToProjectCodeNode = useWorkspaceStore((s) => s.jumpToProjectCodeNode);

  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjPath, setNewProjPath] = useState('');
  const [newProjDesc, setNewProjDesc] = useState('');
  const [newProjError, setNewProjError] = useState<string | null>(null);

  const { data: authData, isLoading: authLoading } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => api.auth.me(),
  });

  const authenticated = Boolean(authData?.authenticated);

  const { data: projectsData } = useQuery({
    queryKey: ['projects'],
    queryFn: () => api.projects.list(),
    enabled: authenticated,
  });

  const projects = projectsData?.projects ?? [];

  useEffect(() => {
    if (!selectedProjectSlug && projects.length > 0) {
      setProjectSlug(projects[0]!.slug);
    }
  }, [selectedProjectSlug, projects, setProjectSlug]);

  const createProjectMutation = useMutation({
    mutationFn: () =>
      api.projects.create({
        name: newProjName.trim(),
        rootPath: newProjPath.trim(),
        description: newProjDesc.trim(),
        sourceType: 'local',
      }),
    onSuccess: (res) => {
      setNewProjError(null);
      setShowNewProject(false);
      setNewProjName('');
      setNewProjPath('');
      setNewProjDesc('');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
      setProjectSlug(res.project.slug);
    },
    onError: (err) => {
      setNewProjError(err instanceof Error ? err.message : String(err));
    },
  });

  const logoutMutation = useMutation({
    mutationFn: () => api.auth.logout(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auth-me'] });
    },
  });

  if (authLoading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
        DevAtlas 연결 확인 중...
      </div>
    );
  }

  if (!authenticated) {
    return <LoginView />;
  }

  const isAdmin = Boolean(authData?.principal?.scopes.includes('admin'));

  const navItems: Array<{ id: WorkspaceView; label: string; icon: React.ReactNode }> = [
    { id: 'solar', label: '태양계', icon: <Orbit className="h-4 w-4" /> },
    { id: 'graph', label: 'Code World', icon: <Box className="h-4 w-4" /> },
    { id: 'wiki', label: 'LLM 위키', icon: <BookOpen className="h-4 w-4" /> },
    { id: 'knowledge', label: '개발 지식', icon: <Lightbulb className="h-4 w-4" /> },
    ...(isAdmin ? [{ id: 'tokens' as const, label: '토큰·MCP', icon: <Shield className="h-4 w-4" /> }] : []),
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* 상단 통합 헤더 */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex items-center gap-1.5 font-bold tracking-tight">
            <Compass className="h-5 w-5 text-sky-400" />
            <span className="hidden sm:inline">DevAtlas</span>
          </div>

          <select
            value={selectedProjectSlug ?? ''}
            onChange={(e) => setProjectSlug(e.target.value || null)}
            className="max-w-[160px] truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 text-xs font-medium outline-none focus:border-sky-400 sm:max-w-[240px]"
          >
            {projects.length === 0 && <option value="">등록된 프로젝트 없음</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.slug}>
                {p.name}
              </option>
            ))}
          </select>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowNewProject(true)}
              title="프로젝트 등록"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span className="hidden md:inline">프로젝트 추가</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {selectedProjectSlug && (
            <button
              type="button"
              onClick={() => setSearchModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">통합 검색</span>
              <kbd className="hidden rounded bg-[var(--bg-elevated)] px-1 text-[10px] sm:inline">
                Ctrl+K
              </kbd>
            </button>
          )}

          {authData?.authMode === 'token' && (
            <button
              type="button"
              onClick={() => logoutMutation.mutate()}
              title="로그아웃"
              className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      {/* 본문 영역 (데스크톱: 좌측 네비 + 메인 + 인스펙터 / 모바일: 메인 + 하단 탭) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <nav className="hidden w-48 shrink-0 flex-col gap-1 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 md:flex">
          {navItems.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/40'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </nav>

        <main className="min-w-0 flex-1 overflow-hidden pb-14 md:pb-0">
          {activeView === 'tokens' ? (
            <TokensView />
          ) : activeView === 'solar' ? (
            <SolarSystemView
              isAdmin={isAdmin}
              onOpenNewProject={() => setShowNewProject(true)}
              onEnterCodeWorld={enterProjectCodeWorld}
              onJumpToProjectNode={jumpToProjectCodeNode}
            />
          ) : !selectedProjectSlug ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
              <Compass className="h-12 w-12 text-sky-400/70" />
              <div>
                <h2 className="text-base font-semibold">시작할 프로젝트를 등록하세요</h2>
                <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
                  홈서버(또는 로컬)의 프로젝트 디렉터리를 등록하면 정적 코드 시각화, 개발 지식 저장소, LLM 위키 및 MCP 연동이 하나의 워크스페이스로 통합됩니다.
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowNewProject(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 cursor-pointer"
                >
                  <FolderPlus className="h-4 w-4" /> 첫 프로젝트 등록
                </button>
              )}
            </div>
          ) : activeView === 'graph' ? (
            <GraphView projectSlug={selectedProjectSlug} />
          ) : activeView === 'wiki' ? (
            <WikiView key={selectedProjectSlug} projectSlug={selectedProjectSlug} />
          ) : (
            <KnowledgeView projectSlug={selectedProjectSlug} />
          )}
        </main>

        {/* 코드 노드 선택 시 우측 통합 인스펙터 (그래프 뷰에서 코드/연결/위키/지식 즉시 탐색) */}
        {selectedProjectSlug && activeView === 'graph' && (
          <InspectorDrawer projectSlug={selectedProjectSlug} />
        )}
      </div>

      {/* 모바일 하단 네비게이션 바 (스마트폰 Tailnet 접속 최적화) */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex h-14 items-center justify-around border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] md:hidden">
        {navItems.map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 text-[11px] cursor-pointer ${
                active ? 'text-sky-300 font-semibold' : 'text-[var(--text-secondary)]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* 통합 검색 모달 */}
      {selectedProjectSlug && <SearchModal projectSlug={selectedProjectSlug} />}

      {/* 프로젝트 등록 모달 */}
      {showNewProject && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => setShowNewProject(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createProjectMutation.mutate();
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">새 프로젝트 등록</h3>
              <button
                type="button"
                onClick={() => setShowNewProject(false)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--text-secondary)]">프로젝트 이름</label>
              <input
                value={newProjName}
                onChange={(e) => setNewProjName(e.target.value)}
                required
                placeholder="예: DevAtlas"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-sm outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                서버 내 프로젝트 절대 경로
              </label>
              <input
                value={newProjPath}
                onChange={(e) => setNewProjPath(e.target.value)}
                required
                placeholder="예: /srv/projects/devatlas 또는 C:\Projects\DevAtlas"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 font-mono text-xs outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-[var(--text-secondary)]">설명 (선택)</label>
              <input
                value={newProjDesc}
                onChange={(e) => setNewProjDesc(e.target.value)}
                placeholder="프로젝트 간단 소개"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-sm outline-none focus:border-sky-400"
              />
            </div>

            {newProjError && <p className="text-xs text-rose-300">{newProjError}</p>}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewProject(false)}
                className="rounded-md border border-[var(--border-subtle)] px-3 py-1.5 text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={createProjectMutation.isPending}
                className="rounded-md bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
              >
                {createProjectMutation.isPending ? '등록 중...' : '등록'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
