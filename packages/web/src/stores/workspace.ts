import { create } from 'zustand';

/**
 * v3 공간형 정보 구조.
 * 최상위 공간: 태양계(solar) · 홈(home: 대시보드 · 작업 지시) · 도서관(knowledge).
 * graph(Code World)와 wiki(중앙정부 문서 시트)는 태양계 공간의 하위 상태다.
 */
export type WorkspaceView = 'solar' | 'graph' | 'wiki' | 'knowledge' | 'home';
export type SpaceId = 'solar' | 'home' | 'library';
export type SettingsSection = 'general' | 'display' | 'tokens' | 'server';
export type ThemeMode = 'dark' | 'light';

const THEME_KEY = 'devatlas.theme';

function readTheme(): ThemeMode {
  try {
    return window.localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
}

export function spaceOf(view: WorkspaceView): SpaceId {
  return view === 'knowledge' ? 'library' : view === 'home' ? 'home' : 'solar';
}

interface WorkspaceState {
  selectedProjectSlug: string | null;
  activeView: WorkspaceView;
  selectedNodeKey: string | null;
  focusedNodeKey: string | null;
  expandedCategories: string[];
  expandedFiles: string[];
  selectedWikiRef: string | null;
  selectedKnowledgeId: string | null;
  selectedSessionId:string|null;
  jumpToWorkSession:(id:string|null)=>void;
  pendingNewKnowledgeRef: string | null;
  pendingNewWikiRef: string | null;
  searchModalOpen: boolean;
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  newProjectOpen: boolean;
  /** 모바일 왼쪽 메뉴 */
  drawerOpen: boolean;
  theme: ThemeMode;
  /** 도서관 프로젝트 필터 (null = 모든 프로젝트) */
  libraryProjectSlug: string | null;

  setProjectSlug: (slug: string | null) => void;
  setActiveView: (view: WorkspaceView) => void;
  goSpace: (space: SpaceId) => void;
  selectNode: (key: string | null) => void;
  setFocusedNode: (key: string | null) => void;
  toggleCategory: (categoryKey: string) => void;
  setExpandedCategories: (keys: string[]) => void;
  toggleFile: (fileKey: string) => void;
  setExpandedFiles: (keys: string[]) => void;
  selectWiki: (pageRef: string | null) => void;
  selectKnowledge: (id: string | null) => void;
  setSearchModalOpen: (open: boolean) => void;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  setNewProjectOpen: (open: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
  setLibraryProject: (slug: string | null) => void;

  // 공간 간 양방향 이동 액션
  enterProjectCodeWorld: (slug: string) => void;
  jumpToProjectCodeNode: (slug: string, canonicalKey: string) => void;
  jumpToCodeNode: (canonicalKey: string, categoryKey?: string) => void;
  jumpToWikiPage: (pageRef: string) => void;
  jumpToProjectWiki: (slug: string, pageRef: string) => void;
  closeWiki: () => void;
  jumpToKnowledge: (id: string) => void;
  openProjectLibrary: (slug: string) => void;
  startKnowledgeForNode: (canonicalKey: string) => void;
  startWikiForNode: (canonicalKey: string) => void;
  clearPendingRefs: () => void;
}

const freshProjectState = {
  selectedNodeKey: null,
  focusedNodeKey: null,
  expandedCategories: [] as string[],
  expandedFiles: [] as string[],
  selectedWikiRef: 'overview',
  selectedSessionId: null as string | null,
};

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  selectedProjectSlug: null,
  activeView: 'solar',
  selectedNodeKey: null,
  focusedNodeKey: null,
  expandedCategories: [],
  expandedFiles: [],
  selectedWikiRef: 'overview',
  selectedKnowledgeId: null,
  selectedSessionId:null,
  pendingNewKnowledgeRef: null,
  pendingNewWikiRef: null,
  searchModalOpen: false,
  settingsOpen: false,
  settingsSection: 'general',
  newProjectOpen: false,
  drawerOpen: false,
  theme: readTheme(),
  libraryProjectSlug: null,

  setProjectSlug: (slug) =>
    set((state) =>
      state.selectedProjectSlug === slug ? {} : { selectedProjectSlug: slug, ...freshProjectState },
    ),

  setActiveView: (view) => set({ activeView: view }),

  goSpace: (space) => set({ activeView: space === 'library' ? 'knowledge' : space === 'home' ? 'home' : 'solar', drawerOpen: false }),

  selectNode: (key) => set({ selectedNodeKey: key }),
  setFocusedNode: (key) => set({ focusedNodeKey: key }),

  toggleCategory: (categoryKey) =>
    set((state) => {
      const exists = state.expandedCategories.includes(categoryKey);
      return {
        expandedCategories: exists
          ? state.expandedCategories.filter((k) => k !== categoryKey)
          : [...state.expandedCategories, categoryKey],
      };
    }),
  setExpandedCategories: (keys) => set({ expandedCategories: keys }),

  toggleFile: (fileKey) =>
    set((state) => {
      const exists = state.expandedFiles.includes(fileKey);
      return {
        expandedFiles: exists ? state.expandedFiles.filter((k) => k !== fileKey) : [...state.expandedFiles, fileKey],
      };
    }),
  setExpandedFiles: (keys) => set({ expandedFiles: keys }),

  selectWiki: (pageRef) => set({ selectedWikiRef: pageRef }),
  selectKnowledge: (id) => set({ selectedKnowledgeId: id }),
  setSearchModalOpen: (open) => set({ searchModalOpen: open }),
  openSettings: (section) =>
    set((state) => ({ settingsOpen: true, settingsSection: section ?? state.settingsSection, searchModalOpen: false })),
  closeSettings: () => set({ settingsOpen: false }),
  setDrawerOpen: (open) => set({ drawerOpen: open }),
  setNewProjectOpen: (open) => set({ newProjectOpen: open }),
  setTheme: (theme) => {
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // 저장 실패는 무시 (시크릿 모드 등)
    }
    applyTheme(theme);
    set({ theme });
  },
  setLibraryProject: (slug) => set({ libraryProjectSlug: slug }),

  enterProjectCodeWorld: (slug) =>
    set((state) => ({
      selectedProjectSlug: slug,
      activeView: 'graph',
      ...(state.selectedProjectSlug === slug ? {} : freshProjectState),
      searchModalOpen: false,
    })),

  jumpToProjectCodeNode: (slug, canonicalKey) =>
    set({
      selectedProjectSlug: slug,
      activeView: 'graph',
      selectedNodeKey: canonicalKey,
      focusedNodeKey: canonicalKey,
      searchModalOpen: false,
    }),

  jumpToCodeNode: (canonicalKey, categoryKey) =>
    set((state) => {
      const nextCategories =
        categoryKey && !state.expandedCategories.includes(categoryKey)
          ? [...state.expandedCategories, categoryKey]
          : state.expandedCategories;

      let nextFiles = state.expandedFiles;
      if (canonicalKey.startsWith('symbol:')) {
        const hashIdx = canonicalKey.indexOf('#');
        if (hashIdx > 0) {
          const fileKey = `file:${canonicalKey.slice('symbol:'.length, hashIdx)}`;
          if (!nextFiles.includes(fileKey)) nextFiles = [...nextFiles, fileKey];
        }
      }

      return {
        activeView: 'graph',
        selectedNodeKey: canonicalKey,
        focusedNodeKey: canonicalKey,
        expandedCategories: nextCategories,
        expandedFiles: nextFiles,
        searchModalOpen: false,
      };
    }),

  jumpToWikiPage: (pageRef) => set({ activeView: 'wiki', selectedWikiRef: pageRef, searchModalOpen: false }),

  jumpToProjectWiki: (slug, pageRef) =>
    set((state) => ({
      selectedProjectSlug: slug,
      ...(state.selectedProjectSlug === slug ? {} : freshProjectState),
      activeView: 'wiki',
      selectedWikiRef: pageRef,
      searchModalOpen: false,
    })),

  closeWiki: () => set({ activeView: 'graph' }),

  jumpToWorkSession: (id) => set({ activeView: 'knowledge', selectedSessionId: id, selectedKnowledgeId: null, searchModalOpen: false }),

  jumpToKnowledge: (id) => set({ activeView: 'knowledge', selectedKnowledgeId: id, selectedSessionId: null, searchModalOpen: false }),

  openProjectLibrary: (slug) =>
    set({ activeView: 'knowledge', libraryProjectSlug: slug, selectedKnowledgeId: null, searchModalOpen: false }),

  startKnowledgeForNode: (canonicalKey) =>
    set((state) => ({
      activeView: 'knowledge',
      pendingNewKnowledgeRef: canonicalKey,
      libraryProjectSlug: state.selectedProjectSlug,
    })),

  startWikiForNode: (canonicalKey) => set({ activeView: 'wiki', pendingNewWikiRef: canonicalKey }),

  clearPendingRefs: () => set({ pendingNewKnowledgeRef: null, pendingNewWikiRef: null }),
}));
