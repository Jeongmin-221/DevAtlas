import { create } from 'zustand';

export type WorkspaceView = 'solar' | 'graph' | 'wiki' | 'knowledge' | 'tokens';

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

  setProjectSlug: (slug: string | null) => void;
  setActiveView: (view: WorkspaceView) => void;
  selectNode: (key: string | null) => void;
  setFocusedNode: (key: string | null) => void;
  toggleCategory: (categoryKey: string) => void;
  setExpandedCategories: (keys: string[]) => void;
  toggleFile: (fileKey: string) => void;
  setExpandedFiles: (keys: string[]) => void;
  selectWiki: (pageRef: string | null) => void;
  selectKnowledge: (id: string | null) => void;
  setSearchModalOpen: (open: boolean) => void;

  // 세 기능 간 양방향 통합 이동 액션
  enterProjectCodeWorld: (slug: string) => void;
  jumpToProjectCodeNode: (slug: string, canonicalKey: string) => void;
  jumpToCodeNode: (canonicalKey: string, categoryKey?: string) => void;
  jumpToWikiPage: (pageRef: string) => void;
  jumpToKnowledge: (id: string) => void;
  startKnowledgeForNode: (canonicalKey: string) => void;
  startWikiForNode: (canonicalKey: string) => void;
  clearPendingRefs: () => void;
}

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

  setProjectSlug: (slug) =>
    set({
      selectedProjectSlug: slug,
      selectedNodeKey: null,
      focusedNodeKey: null,
      expandedCategories: [],
      expandedFiles: [],
      selectedWikiRef: 'overview',
      selectedKnowledgeId: null,
      selectedSessionId:null,
    }),

  setActiveView: (view) => set({ activeView: view }),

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
        expandedFiles: exists
          ? state.expandedFiles.filter((k) => k !== fileKey)
          : [...state.expandedFiles, fileKey],
      };
    }),

  setExpandedFiles: (keys) => set({ expandedFiles: keys }),

  selectWiki: (pageRef) => set({ selectedWikiRef: pageRef }),
  selectKnowledge: (id) => set({ selectedKnowledgeId: id }),
  setSearchModalOpen: (open) => set({ searchModalOpen: open }),

  enterProjectCodeWorld: (slug) =>
    set({
      selectedProjectSlug: slug,
      activeView: 'graph',
      selectedNodeKey: null,
      focusedNodeKey: null,
      expandedCategories: [],
      expandedFiles: [],
      selectedWikiRef: 'overview',
      selectedKnowledgeId: null,
      searchModalOpen: false,
    }),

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
          if (!nextFiles.includes(fileKey)) {
            nextFiles = [...nextFiles, fileKey];
          }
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

  jumpToWikiPage: (pageRef) =>
    set({
      activeView: 'wiki',
      selectedWikiRef: pageRef,
      searchModalOpen: false,
    }),

  jumpToWorkSession:(id)=>set({activeView:'knowledge',selectedSessionId:id,selectedKnowledgeId:null,searchModalOpen:false}),

  jumpToKnowledge: (id) =>
    set({
      activeView: 'knowledge',
      selectedKnowledgeId: id,
      selectedSessionId:null,
      searchModalOpen: false,
    }),

  startKnowledgeForNode: (canonicalKey) =>
    set({
      activeView: 'knowledge',
      pendingNewKnowledgeRef: canonicalKey,
    }),

  startWikiForNode: (canonicalKey) =>
    set({
      activeView: 'wiki',
      pendingNewWikiRef: canonicalKey,
    }),

  clearPendingRefs: () =>
    set({ pendingNewKnowledgeRef: null, pendingNewWikiRef: null }),
}));
