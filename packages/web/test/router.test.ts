import { describe, expect, it } from 'vitest';
import { formatAppRoute, parseAppUrl, titleForRoute, type RouteStateSnapshot } from '../src/router/routes';
import { useWorkspaceStore } from '../src/stores/workspace';

function snapshotFromStore(): RouteStateSnapshot {
  const s = useWorkspaceStore.getState();
  return {
    activeView: s.activeView,
    selectedProjectSlug: s.selectedProjectSlug,
    selectedWikiRef: s.selectedWikiRef,
    selectedKnowledgeId: s.selectedKnowledgeId,
    libraryProjectSlug: s.libraryProjectSlug,
    libraryFloor: s.libraryFloor,
    libraryViewMode: s.libraryViewMode,
    workspaceOpen: s.workspaceOpen,
    workspaceProjectSlug: s.workspaceProjectSlug,
    workspaceSession: s.workspaceSession,
    codeNodeUrlKey: s.codeNodeUrlKey,
    settingsOpen: s.settingsOpen,
    settingsSection: s.settingsSection,
    routeNotFoundPath: s.routeNotFoundPath,
  };
}

describe('URL router parse & format round-trip', () => {
  const cases: Array<[string, Partial<RouteStateSnapshot>, string?]> = [
    ['/', { activeView: 'solar' }],
    ['/headquarters', { activeView: 'headquarters' }],
    ['/workspace', { workspaceOpen: true, workspaceProjectSlug: null, workspaceSession: null }],
    ['/workspace/devatlas', { workspaceOpen: true, workspaceProjectSlug: 'devatlas', workspaceSession: null }],
    [
      '/workspace/devatlas/sessions/sess_789',
      { workspaceOpen: true, workspaceProjectSlug: 'devatlas', workspaceSession: { kind: 'session', id: 'sess_789' } },
    ],
    [
      '/workspace/devatlas/orchestrations/orch_123',
      { workspaceOpen: true, workspaceProjectSlug: 'devatlas', workspaceSession: { kind: 'orchestration', id: 'orch_123' } },
    ],
    [
      '/workspace/devatlas/chats/chat_456',
      { workspaceOpen: true, workspaceProjectSlug: 'devatlas', workspaceSession: { kind: 'chat', id: 'chat_456' } },
    ],
    ['/groups/arena', { activeView: 'group', selectedProjectSlug: 'arena' }],
    ['/projects/devatlas', { activeView: 'graph', selectedProjectSlug: 'devatlas' }, '/projects/devatlas/codebase'],
    ['/projects/devatlas/codebase', { activeView: 'graph', selectedProjectSlug: 'devatlas', codeNodeUrlKey: null }],
    [
      '/projects/devatlas/codebase?node=file%3Asrc%2Findex.ts',
      { activeView: 'graph', selectedProjectSlug: 'devatlas', codeNodeUrlKey: 'file:src/index.ts' },
    ],
    ['/projects/devatlas/wiki', { activeView: 'wiki', selectedProjectSlug: 'devatlas', selectedWikiRef: 'overview' }],
    ['/projects/devatlas/wiki/architecture', { activeView: 'wiki', selectedProjectSlug: 'devatlas', selectedWikiRef: 'architecture' }],
    ['/projects/devatlas/knowledge', { activeView: 'knowledge', libraryProjectSlug: 'devatlas', libraryViewMode: '3d' }],
    [
      '/projects/devatlas/knowledge/items/kn_99?view=list',
      { activeView: 'knowledge', libraryProjectSlug: 'devatlas', selectedKnowledgeId: 'kn_99', libraryViewMode: 'list' },
    ],
    ['/knowledge', { activeView: 'knowledge', libraryProjectSlug: null, libraryFloor: null, libraryViewMode: '3d' }],
    ['/knowledge?view=list', { activeView: 'knowledge', libraryProjectSlug: null, libraryFloor: null, libraryViewMode: 'list' }],
    ['/knowledge/floors/2', { activeView: 'knowledge', libraryProjectSlug: null, libraryFloor: 2, libraryViewMode: '3d' }],
    ['/knowledge/floors/3?view=list', { activeView: 'knowledge', libraryProjectSlug: null, libraryFloor: 3, libraryViewMode: 'list' }],
    ['/knowledge/items/kn_42', { activeView: 'knowledge', libraryProjectSlug: null, selectedKnowledgeId: 'kn_42' }],
    ['/settings', { settingsOpen: true, settingsSection: 'general' }],
    ['/settings/devices', { settingsOpen: true, settingsSection: 'devices' }],
    ['/settings/display', { settingsOpen: true, settingsSection: 'display' }],
    ['/settings/tokens', { settingsOpen: true, settingsSection: 'tokens' }],
    ['/settings/server', { settingsOpen: true, settingsSection: 'server' }],
  ];

  it.each(cases)('parses and formats %s accurately', (inputUrl, expected, expectedCanonical) => {
    const [pathname, query = ''] = inputUrl.split('?');
    const parsed = parseAppUrl(pathname!, query ? `?${query}` : '');
    expect(parsed.matched).toBe(true);
    expect(parsed).toMatchObject(expected);

    useWorkspaceStore.getState().applyParsedRoute(parsed);
    const formatted = formatAppRoute(snapshotFromStore());
    expect(formatted).toBe(expectedCanonical ?? inputUrl);
    expect(titleForRoute(snapshotFromStore())).toContain('DevAtlas');
  });

  it('marks unknown and malformed paths as not_found without rewriting them', () => {
    for (const bad of ['/does-not-exist', '/settings/unknown', '/knowledge/floors/9', '/projects/devatlas/unknown', '/workspace/a/b']) {
      const parsed = parseAppUrl(bad);
      expect(parsed.matched).toBe(false);
      expect(parsed.routeNotFoundPath).toBe(bad);
      useWorkspaceStore.getState().applyParsedRoute(parsed);
      expect(formatAppRoute(snapshotFromStore())).toBe(bad);
    }
  });

  it('does not change URL on transient UI interactions (search modal, 3D node click, category expand)', () => {
    useWorkspaceStore.getState().enterProjectCodeWorld('devatlas');
    const urlBefore = formatAppRoute(snapshotFromStore());
    expect(urlBefore).toBe('/projects/devatlas/codebase');

    useWorkspaceStore.getState().selectNode('file:src/app.ts');
    useWorkspaceStore.getState().setSearchModalOpen(true);
    useWorkspaceStore.getState().setNewProjectOpen(true);
    useWorkspaceStore.getState().toggleCategory('category:packages/web');

    expect(formatAppRoute(snapshotFromStore())).toBe('/projects/devatlas/codebase');
  });
});
