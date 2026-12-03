import type { SettingsSection, WorkspaceView } from '../stores/workspace';

export type WorkspaceSessionRouteRef = {
  kind: 'session' | 'orchestration' | 'chat';
  id: string;
};

export type LibraryViewMode = '3d' | 'list';

export interface RouteStateSnapshot {
  activeView: WorkspaceView;
  selectedProjectSlug: string | null;
  selectedWikiRef: string | null;
  selectedKnowledgeId: string | null;
  libraryProjectSlug: string | null;
  libraryFloor: number | null;
  libraryViewMode: LibraryViewMode;
  workspaceOpen: boolean;
  workspaceProjectSlug: string | null;
  workspaceSession: WorkspaceSessionRouteRef | null;
  codeNodeUrlKey: string | null;
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  routeNotFoundPath: string | null;
}

export interface ParsedRoute {
  matched: boolean;
  canonicalize?: boolean;
  activeView: WorkspaceView;
  selectedProjectSlug: string | null;
  selectedWikiRef: string | null;
  selectedKnowledgeId: string | null;
  libraryProjectSlug: string | null;
  libraryFloor: number | null;
  libraryViewMode: LibraryViewMode;
  workspaceOpen: boolean;
  workspaceProjectSlug: string | null;
  workspaceSession: WorkspaceSessionRouteRef | null;
  codeNodeUrlKey: string | null;
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  routeNotFoundPath: string | null;
}

const VALID_SETTINGS_SECTIONS = new Set<SettingsSection>([
  'general',
  'devices',
  'display',
  'tokens',
  'server',
]);

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function encodeSeg(value: string): string {
  return encodeURIComponent(value);
}

function baseRoute(overrides: Partial<ParsedRoute> = {}): ParsedRoute {
  return {
    matched: true,
    activeView: 'solar',
    selectedProjectSlug: null,
    selectedWikiRef: 'overview',
    selectedKnowledgeId: null,
    libraryProjectSlug: null,
    libraryFloor: null,
    libraryViewMode: '3d',
    workspaceOpen: false,
    workspaceProjectSlug: null,
    workspaceSession: null,
    codeNodeUrlKey: null,
    settingsOpen: false,
    settingsSection: 'general',
    routeNotFoundPath: null,
    ...overrides,
  };
}

function parseLibraryViewMode(params: URLSearchParams): LibraryViewMode {
  return params.get('view') === 'list' ? 'list' : '3d';
}

/**
 * 브라우저 URL(pathname + search)을 DevAtlas 내부 라우트 상태로 파싱한다.
 * 알 수 없는 경로는 임의로 리다이렉트하지 않고 matched: false + routeNotFoundPath로 반환한다.
 */
export function parseAppUrl(pathname: string, search = ''): ParsedRoute {
  const normalizedPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const segments = normalizedPath === '/' ? [] : normalizedPath.slice(1).split('/').map(safeDecode);
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);

  // /
  if (segments.length === 0) {
    return baseRoute({ activeView: 'solar' });
  }

  const [s0, s1, s2, s3] = segments;

  // /headquarters
  if (s0 === 'headquarters' && segments.length === 1) {
    return baseRoute({ activeView: 'headquarters' });
  }

  // /workspace
  // /workspace/:projectSlug
  // /workspace/:projectSlug/sessions/:sessionId
  // /workspace/:projectSlug/orchestrations/:runId
  // /workspace/:projectSlug/chats/:chatId
  if (s0 === 'workspace') {
    if (segments.length === 1) {
      return baseRoute({ workspaceOpen: true });
    }
    if (segments.length === 2 && s1) {
      return baseRoute({
        workspaceOpen: true,
        workspaceProjectSlug: s1,
      });
    }
    if (segments.length === 4 && s1 && s3 && (s2 === 'sessions' || s2 === 'orchestrations' || s2 === 'chats')) {
      return baseRoute({
        workspaceOpen: true,
        workspaceProjectSlug: s1,
        workspaceSession: {
          kind: s2 === 'sessions' ? 'session' : s2 === 'orchestrations' ? 'orchestration' : 'chat',
          id: s3,
        },
      });
    }
    return baseRoute({ matched: false, routeNotFoundPath: normalizedPath });
  }

  // /groups/:groupSlug
  if (s0 === 'groups' && segments.length === 2 && s1) {
    return baseRoute({
      activeView: 'group',
      selectedProjectSlug: s1,
    });
  }

  // /projects/:projectSlug
  // /projects/:projectSlug/codebase[?node=...]
  // /projects/:projectSlug/wiki
  // /projects/:projectSlug/wiki/:pageRef
  // /projects/:projectSlug/knowledge[?view=list]
  // /projects/:projectSlug/knowledge/items/:itemId
  if (s0 === 'projects') {
    if (segments.length === 2 && s1) {
      return baseRoute({
        canonicalize: true,
        activeView: 'graph',
        selectedProjectSlug: s1,
        codeNodeUrlKey: params.get('node')?.trim() || null,
      });
    }
    if (segments.length === 3 && s1 && s2 === 'codebase') {
      return baseRoute({
        activeView: 'graph',
        selectedProjectSlug: s1,
        codeNodeUrlKey: params.get('node')?.trim() || null,
      });
    }
    if (segments.length === 3 && s1 && s2 === 'wiki') {
      return baseRoute({
        activeView: 'wiki',
        selectedProjectSlug: s1,
        selectedWikiRef: 'overview',
      });
    }
    if (segments.length === 4 && s1 && s2 === 'wiki' && s3) {
      return baseRoute({
        activeView: 'wiki',
        selectedProjectSlug: s1,
        selectedWikiRef: s3,
      });
    }
    if (segments.length === 3 && s1 && s2 === 'knowledge') {
      return baseRoute({
        activeView: 'knowledge',
        selectedProjectSlug: s1,
        libraryProjectSlug: s1,
        libraryViewMode: parseLibraryViewMode(params),
      });
    }
    if (segments.length === 5 && s1 && s2 === 'knowledge' && s3 === 'items' && segments[4]) {
      return baseRoute({
        activeView: 'knowledge',
        selectedProjectSlug: s1,
        libraryProjectSlug: s1,
        selectedKnowledgeId: segments[4],
        libraryViewMode: parseLibraryViewMode(params),
      });
    }
    return baseRoute({ matched: false, routeNotFoundPath: normalizedPath });
  }

  // /knowledge[?view=list]
  // /knowledge/floors/:floor[?view=list]
  // /knowledge/items/:itemId
  if (s0 === 'knowledge') {
    if (segments.length === 1) {
      return baseRoute({
        activeView: 'knowledge',
        libraryProjectSlug: null,
        libraryFloor: null,
        libraryViewMode: parseLibraryViewMode(params),
      });
    }
    if (segments.length === 3 && s1 === 'floors' && s2) {
      const floorNum = Number(s2);
      if (Number.isInteger(floorNum) && floorNum >= 1 && floorNum <= 3) {
        return baseRoute({
          activeView: 'knowledge',
          libraryProjectSlug: null,
          libraryFloor: floorNum,
          libraryViewMode: parseLibraryViewMode(params),
        });
      }
      return baseRoute({ matched: false, routeNotFoundPath: normalizedPath });
    }
    if (segments.length === 3 && s1 === 'items' && s2) {
      return baseRoute({
        activeView: 'knowledge',
        libraryProjectSlug: null,
        selectedKnowledgeId: s2,
        libraryViewMode: parseLibraryViewMode(params),
      });
    }
    return baseRoute({ matched: false, routeNotFoundPath: normalizedPath });
  }

  // /settings
  // /settings/:section
  if (s0 === 'settings') {
    if (segments.length === 1) {
      return baseRoute({
        settingsOpen: true,
        settingsSection: 'general',
      });
    }
    if (segments.length === 2 && s1 && VALID_SETTINGS_SECTIONS.has(s1 as SettingsSection)) {
      return baseRoute({
        settingsOpen: true,
        settingsSection: s1 as SettingsSection,
      });
    }
    return baseRoute({ matched: false, routeNotFoundPath: normalizedPath });
  }

  return baseRoute({ matched: false, routeNotFoundPath: normalizedPath });
}

/**
 * 현재 DevAtlas 스토어 상태를 정규 URL(pathname + search)로 직렬화한다.
 */
export function formatAppRoute(state: RouteStateSnapshot): string {
  if (state.routeNotFoundPath) {
    return state.routeNotFoundPath;
  }

  if (state.settingsOpen) {
    return state.settingsSection === 'general'
      ? '/settings'
      : `/settings/${encodeSeg(state.settingsSection)}`;
  }

  if (state.workspaceOpen || state.activeView === 'work') {
    if (!state.workspaceProjectSlug) return '/workspace';
    const base = `/workspace/${encodeSeg(state.workspaceProjectSlug)}`;
    if (state.workspaceSession) {
      const seg =
        state.workspaceSession.kind === 'session'
          ? 'sessions'
          : state.workspaceSession.kind === 'orchestration'
            ? 'orchestrations'
            : 'chats';
      return `${base}/${seg}/${encodeSeg(state.workspaceSession.id)}`;
    }
    return base;
  }

  switch (state.activeView) {
    case 'solar':
      return '/';
    case 'headquarters':
      return '/headquarters';
    case 'group':
      return state.selectedProjectSlug ? `/groups/${encodeSeg(state.selectedProjectSlug)}` : '/';
    case 'graph': {
      if (!state.selectedProjectSlug) return '/';
      const base = `/projects/${encodeSeg(state.selectedProjectSlug)}/codebase`;
      return state.codeNodeUrlKey ? `${base}?node=${encodeURIComponent(state.codeNodeUrlKey)}` : base;
    }
    case 'wiki': {
      if (!state.selectedProjectSlug) return '/';
      const base = `/projects/${encodeSeg(state.selectedProjectSlug)}/wiki`;
      return state.selectedWikiRef && state.selectedWikiRef !== 'overview'
        ? `${base}/${encodeSeg(state.selectedWikiRef)}`
        : base;
    }
    case 'knowledge': {
      const viewQuery = state.libraryViewMode === 'list' ? '?view=list' : '';
      if (state.libraryProjectSlug) {
        const base = `/projects/${encodeSeg(state.libraryProjectSlug)}/knowledge`;
        if (state.selectedKnowledgeId) {
          return `${base}/items/${encodeSeg(state.selectedKnowledgeId)}${viewQuery}`;
        }
        return `${base}${viewQuery}`;
      }
      if (state.selectedKnowledgeId) {
        return `/knowledge/items/${encodeSeg(state.selectedKnowledgeId)}${viewQuery}`;
      }
      if (state.libraryFloor && state.libraryFloor >= 1 && state.libraryFloor <= 3) {
        return `/knowledge/floors/${state.libraryFloor}${viewQuery}`;
      }
      return `/knowledge${viewQuery}`;
    }
  }
}

const SETTINGS_TITLE: Record<SettingsSection, string> = {
  general: '설정',
  devices: '기기 관리 · 설정',
  display: '화면 및 그래픽 · 설정',
  tokens: '토큰 및 MCP · 설정',
  server: '서버 및 Tailnet · 설정',
};

export function titleForRoute(state: RouteStateSnapshot, projectName?: string): string {
  if (state.routeNotFoundPath) return '페이지를 찾을 수 없음 — DevAtlas';
  if (state.settingsOpen) return `${SETTINGS_TITLE[state.settingsSection]} — DevAtlas`;
  if (state.workspaceOpen || state.activeView === 'work') {
    return state.workspaceProjectSlug
      ? `작업공간 · ${projectName || state.workspaceProjectSlug} — DevAtlas`
      : '작업공간 — DevAtlas';
  }
  const pLabel = projectName || state.selectedProjectSlug || '';
  switch (state.activeView) {
    case 'solar':
      return 'DevAtlas — 통합 개발 지식 & 코드 워크스페이스';
    case 'headquarters':
      return '중앙본부 — DevAtlas';
    case 'group':
      return pLabel ? `${pLabel} · 통합 대륙 — DevAtlas` : '통합 대륙 — DevAtlas';
    case 'graph':
      return pLabel ? `${pLabel} · 코드베이스 — DevAtlas` : '코드베이스 — DevAtlas';
    case 'wiki':
      return pLabel ? `${pLabel} · 위키 — DevAtlas` : '위키 — DevAtlas';
    case 'knowledge':
      return state.libraryProjectSlug
        ? `${projectName || state.libraryProjectSlug} · 지식저장소 — DevAtlas`
        : '메인 도서관 — DevAtlas';
  }
}
