import { create } from 'zustand';

/**
 * v3 공간형 정보 구조.
 * 세계지도에는 Code World와 위키가, 중앙본부에는 도서관과 작업공간이 속한다.
 */
export type WorkspaceView = 'solar' | 'group' | 'graph' | 'wiki' | 'headquarters' | 'knowledge' | 'work';
export type SpaceId = 'solar' | 'headquarters';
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
  return view === 'headquarters' || view === 'knowledge' || view === 'work' ? 'headquarters' : 'solar';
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
  theme: ThemeMode;
  /** 고정된 프로젝트 도서관. null은 중앙본부의 메인 도서관. */
  libraryProjectSlug: string | null;
  /** 도서관 진입 직전 뷰 (Esc 뒤로가기용) */
  libraryReturnView: Exclude<WorkspaceView, 'knowledge'>;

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
  setTheme: (theme: ThemeMode) => void;

  // 공간 간 양방향 이동 액션
  openProjectGroup: (anchorSlug: string) => void;
  enterProjectCodeWorld: (slug: string) => void;
  jumpToProjectCodeNode: (slug: string, canonicalKey: string) => void;
  jumpToCodeNode: (canonicalKey: string, categoryKey?: string) => void;
  jumpToWikiPage: (pageRef: string) => void;
  jumpToProjectWiki: (slug: string, pageRef: string) => void;
  closeWiki: () => void;
  jumpToKnowledge: (id: string, librarySlug?: string | null) => void;
  openMainLibrary: () => void;
  openProjectLibrary: (slug: string) => void;
  returnFromLibrary: () => void;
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
  theme: readTheme(),
  libraryProjectSlug: null,
  libraryReturnView: 'solar',

  setProjectSlug: (slug) =>
    set((state) =>
      state.selectedProjectSlug === slug ? {} : { selectedProjectSlug: slug, ...freshProjectState },
    ),

  setActiveView: (view) =>
    set((state) => ({
      activeView: view,
      ...(view === 'knowledge' && state.activeView !== 'knowledge' ? { libraryReturnView: state.activeView } : {}),
    })),

  goSpace: (space) => set({ activeView: space }),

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
  openProjectGroup: (anchorSlug) =>
    set({ selectedProjectSlug: anchorSlug, activeView: 'group', ...freshProjectState, searchModalOpen: false }),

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

  jumpToWorkSession: (id) =>
    set((state) => ({
      activeView: 'knowledge',
      ...(state.activeView !== 'knowledge' ? { libraryReturnView: state.activeView } : {}),
      selectedSessionId: id,
      selectedKnowledgeId: null,
      searchModalOpen: false,
    })),

  jumpToKnowledge: (id, librarySlug) =>
    set((state) => ({
      activeView: 'knowledge',
      ...(state.activeView !== 'knowledge' ? { libraryReturnView: state.activeView } : {}),
      libraryProjectSlug: librarySlug !== undefined ? librarySlug
        : state.activeView === 'knowledge' ? state.libraryProjectSlug
          : state.activeView === 'wiki' || state.activeView === 'graph' ? state.selectedProjectSlug : null,
      selectedKnowledgeId: id,
      selectedSessionId: null,
      searchModalOpen: false,
    })),

  openMainLibrary: () =>
    set((state) => ({
      activeView: 'knowledge',
      ...(state.activeView !== 'knowledge' ? { libraryReturnView: state.activeView } : {}),
      libraryProjectSlug: null,
      selectedKnowledgeId: null,
      searchModalOpen: false,
    })),

  openProjectLibrary: (slug) =>
    set((state) => ({
      activeView: 'knowledge',
      ...(state.activeView !== 'knowledge' ? { libraryReturnView: state.activeView } : {}),
      libraryProjectSlug: slug,
      selectedKnowledgeId: null,
      searchModalOpen: false,
    })),

  returnFromLibrary: () =>
    set((state) => {
      const target = state.libraryReturnView;
      const canReturn =
        target === 'solar' || target === 'headquarters' || target === 'work' ||
        ((target === 'group' || target === 'graph' || target === 'wiki') && Boolean(state.selectedProjectSlug));
      return {
        activeView: canReturn ? target : 'solar',
        libraryReturnView: 'solar',
      };
    }),

  startKnowledgeForNode: (canonicalKey) =>
    set((state) => ({
      activeView: 'knowledge',
      ...(state.activeView !== 'knowledge' ? { libraryReturnView: state.activeView } : {}),
      pendingNewKnowledgeRef: canonicalKey,
      libraryProjectSlug: state.selectedProjectSlug,
    })),

  startWikiForNode: (canonicalKey) => set({ activeView: 'wiki', pendingNewWikiRef: canonicalKey }),

  clearPendingRefs: () => set({ pendingNewKnowledgeRef: null, pendingNewWikiRef: null }),
}));
