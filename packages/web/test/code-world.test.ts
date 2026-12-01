import { describe, expect, it } from 'vitest';
import type { CodeGraph, KnowledgeItem, SolarPlanetSummary, WikiPage } from '@devatlas/shared';
import { buildCodeWorldModel, defaultShowAuxiliary, routeRoadPathBFS } from '../src/features/code-world/world-model.js';
import { buildProjectGroupWorld } from '../src/features/code-world/project-group-world.js';
import { populateKnowledgeLibrary } from '../src/features/knowledge/knowledge-library-model.js';

const sampleGraph: CodeGraph = {
  snapshot: {
    id: 'snp_cw',
    projectId: 'prj_cw',
    status: 'completed',
    gitCommit: 'abc123',
    gitBranch: 'main',
    fileCount: 4,
    nodeCount: 7,
    edgeCount: 3,
    stats: {},
    errorMessage: null,
    startedAt: '2026-11-25T00:00:00Z',
    completedAt: '2026-11-25T00:00:01Z',
  },
  nodes: [
    {
      id: 'c1',
      projectId: 'prj_cw',
      snapshotId: 'snp_cw',
      canonicalKey: 'category:src/game',
      kind: 'category',
      name: 'src/game',
      filePath: null,
      parentKey: null,
      categoryKey: 'category:src/game',
      language: null,
      startLine: null,
      endLine: null,
      signature: null,
      exported: false,
      contentHash: null,
      metadata: {},
    },
    {
      id: 'c2',
      projectId: 'prj_cw',
      snapshotId: 'snp_cw',
      canonicalKey: 'category:src/scene',
      kind: 'category',
      name: 'src/scene',
      filePath: null,
      parentKey: null,
      categoryKey: 'category:src/scene',
      language: null,
      startLine: null,
      endLine: null,
      signature: null,
      exported: false,
      contentHash: null,
      metadata: {},
    },
    {
      id: 'f1',
      projectId: 'prj_cw',
      snapshotId: 'snp_cw',
      canonicalKey: 'file:src/game/towers/art/mesh.ts',
      kind: 'file',
      name: 'mesh.ts',
      filePath: 'src/game/towers/art/mesh.ts',
      parentKey: 'category:src/game',
      categoryKey: 'category:src/game',
      language: 'typescript',
      startLine: 1,
      endLine: 120,
      signature: null,
      exported: true,
      contentHash: 'h1',
      metadata: { fileClass: 'executable_code' },
    },
    {
      id: 'f2',
      projectId: 'prj_cw',
      snapshotId: 'snp_cw',
      canonicalKey: 'file:src/game/towers/tower.ts',
      kind: 'file',
      name: 'tower.ts',
      filePath: 'src/game/towers/tower.ts',
      parentKey: 'category:src/game',
      categoryKey: 'category:src/game',
      language: 'typescript',
      startLine: 1,
      endLine: 80,
      signature: null,
      exported: true,
      contentHash: 'h2',
      metadata: { fileClass: 'executable_code' },
    },
    {
      id: 'f3',
      projectId: 'prj_cw',
      snapshotId: 'snp_cw',
      canonicalKey: 'file:src/game/waves/spawner.ts',
      kind: 'file',
      name: 'spawner.ts',
      filePath: 'src/game/waves/spawner.ts',
      parentKey: 'category:src/game',
      categoryKey: 'category:src/game',
      language: 'typescript',
      startLine: 1,
      endLine: 60,
      signature: null,
      exported: true,
      contentHash: 'h3',
      metadata: { fileClass: 'executable_code' },
    },
    {
      id: 'f4',
      projectId: 'prj_cw',
      snapshotId: 'snp_cw',
      canonicalKey: 'file:src/scene/renderer.ts',
      kind: 'file',
      name: 'renderer.ts',
      filePath: 'src/scene/renderer.ts',
      parentKey: 'category:src/scene',
      categoryKey: 'category:src/scene',
      language: 'typescript',
      startLine: 1,
      endLine: 150,
      signature: null,
      exported: true,
      contentHash: 'h4',
      metadata: { fileClass: 'executable_code' },
    },
  ],
  edges: [
    // 같은 도시 내 파일 간 관계 -> 버스
    {
      id: 'e1',
      projectId: 'prj_cw',
      snapshotId: 'snp_cw',
      sourceKey: 'file:src/game/towers/tower.ts',
      targetKey: 'file:src/game/towers/art/mesh.ts',
      kind: 'imports',
      resolution: 'resolved_import',
      weight: 1,
      metadata: {},
    },
    // 같은 국가 내 도시 간 관계 -> 기차
    {
      id: 'e2',
      projectId: 'prj_cw',
      snapshotId: 'snp_cw',
      sourceKey: 'file:src/game/waves/spawner.ts',
      targetKey: 'file:src/game/towers/tower.ts',
      kind: 'calls',
      resolution: 'exact',
      weight: 2,
      metadata: {},
    },
    // 국가 간 관계 -> 비행기
    {
      id: 'e3',
      projectId: 'prj_cw',
      snapshotId: 'snp_cw',
      sourceKey: 'file:src/scene/renderer.ts',
      targetKey: 'file:src/game/towers/art/mesh.ts',
      kind: 'imports',
      resolution: 'resolved_import',
      weight: 1,
      metadata: {},
    },
  ],
  aggregatedEdges: [
    {
      sourceCategory: 'category:src/scene',
      targetCategory: 'category:src/game',
      kind: 'imports',
      weight: 1,
    },
  ],
};

const sampleWiki: WikiPage[] = [
  {
    id: 'wk_1',
    projectId: 'prj_cw',
    slug: 'towers-module',
    category: 'module',
    title: '타워 시스템 모듈',
    status: 'published',
    lastSyncedSnapshotId: 'snp_cw',
    createdAt: '2026-11-25T00:00:00Z',
    updatedAt: '2026-11-25T00:00:00Z',
    blocks: [
      {
        id: 'wb_1',
        pageId: 'wk_1',
        sortOrder: 0,
        blockType: 'fact',
        heading: '요약',
        contentMd: '타워 모듈 설명',
        provenance: 'static_analysis',
        confidence: 'high',
        sourceKeys: ['file:src/game/towers/tower.ts'],
        sourceHashes: {},
        isStale: false,
        updatedAt: '2026-11-25T00:00:00Z',
      },
    ],
  },
];

describe('Phase 1.2 Code World & Knowledge Library models', () => {
  it('shows auxiliary files by default only when they are the entire project', () => {
    expect(defaultShowAuxiliary(sampleGraph)).toBe(false);
    const auxiliaryOnly = { ...sampleGraph, nodes: sampleGraph.nodes.map((node) => ({
      ...node, metadata: { ...node.metadata, fileClass: 'auxiliary_code' },
    })) };
    expect(defaultShowAuxiliary(auxiliaryOnly)).toBe(true);
    const world = buildCodeWorldModel(auxiliaryOnly, [], {
      allowedEdgeKinds: new Set(), showAuxiliary: defaultShowAuxiliary(auxiliaryOnly),
    });
    expect(world.cityById.size).toBeGreaterThan(0);
  });

  it('uses actual representative cities in the group without changing the original worlds', () => {
    const source = buildCodeWorldModel(sampleGraph, sampleWiki, { allowedEdgeKinds: new Set(['imports', 'calls']) });
    const members = ['arena', 'mc-server', 'mineflayer'].map((slug, index) => ({
      project: { slug, name: slug }, biomeIndex: index, planetSeed: index, fileCount: 4, symbolCount: 1,
    }) as SolarPlanetSummary);
    const group = { name: 'Minecraft Shorts', anchor: members[0]!, members };
    const overview = buildProjectGroupWorld(group, [source, source, null]);
    const sourceCity = [...source.cityById.values()].find((city) => city.name === 'towers')!;
    expect(overview.countries.map((country) => country.key)).toEqual(['arena', 'mc-server', 'mineflayer']);
    expect(overview.cityById.size).toBe(2);
    for (const country of overview.countries.slice(0, 2)) {
      const city = country.cities[0]!;
      expect(city).toMatchObject({ name: sourceCity.name, streetGrid: sourceCity.streetGrid, countryKey: country.key });
      expect(city.buildings.map((building) => building.canonicalKey)).toEqual(sourceCity.buildings.map((building) => building.canonicalKey));
      expect(city.buildings[0]?.worldX).toBe(city.worldX + sourceCity.buildings[0]!.x);
    }
    expect(overview.buildingByKey.size).toBe(4);
    expect(overview.countries[2]?.cities).toEqual([]);
    expect(overview.flightRoutes).toEqual([]);
    expect(source.cityById.get(sourceCity.id)).toBe(sourceCity);
    expect(sourceCity.busRoutes).toHaveLength(1);
  });

  it('maps countries, cities (with deep folders), buildings, wiki libraries, and airplane/train/bus routes accurately', () => {
    const world = buildCodeWorldModel(sampleGraph, sampleWiki, {
      allowedEdgeKinds: new Set(['imports', 'calls']),
      showAuxiliary: false,
    });

    expect(world.countries).toHaveLength(2);
    const gameCountry = world.countryByKey.get('category:src/game')!;
    expect(gameCountry.cities.map((c) => c.name)).toEqual(['towers', 'waves']);

    // 국가 간 비행 항로 (src/scene -> src/game)
    expect(world.flightRoutes).toHaveLength(1);
    expect(world.flightRoutes[0]?.mode).toBe('airplane');
    expect(world.flightRoutes[0]?.sourceId).toBe('category:src/scene');
    expect(world.flightRoutes[0]?.targetId).toBe('category:src/game');

    // 국가 내 도시 간 철도 (waves -> towers)
    expect(gameCountry.railRoutes).toHaveLength(1);
    expect(gameCountry.railRoutes[0]?.mode).toBe('train');
    expect(gameCountry.railRoutes[0]?.sourceLabel).toBe('waves');
    expect(gameCountry.railRoutes[0]?.targetLabel).toBe('towers');

    // 도시 내 파일 간 버스 (tower.ts -> mesh.ts) + 위키 도서관 매칭
    const towersCity = gameCountry.cities.find((c) => c.name === 'towers')!;
    expect(towersCity.buildings).toHaveLength(2);
    expect(towersCity.busRoutes).toHaveLength(1);
    expect(towersCity.busRoutes[0]?.mode).toBe('bus');
    expect(towersCity.busRoutes[0]?.sourceLabel).toBe('tower.ts');
    expect(towersCity.busRoutes[0]?.targetLabel).toBe('mesh.ts');
    expect(towersCity.library.hasWiki).toBe(true);
    expect(towersCity.library.wikiPages[0]?.slug).toBe('towers-module');

    // 위키 없는 도시는 빈 상태로 명확히 표시
    const wavesCity = gameCountry.cities.find((c) => c.name === 'waves')!;
    expect(wavesCity.library.hasWiki).toBe(false);
    expect(wavesCity.library.wikiPages).toHaveLength(0);
  });

  it('populates all 5 Knowledge Library floors without dropping any auto-collected or manual items', () => {
    const base: Omit<KnowledgeItem, 'id' | 'type' | 'title' | 'docCategory' | 'isAutoCollected'> = {
      projectId: 'prj_cw',
      summary: '',
      contentMd: '',
      userNotesMd: '',
      status: 'active',
      tags: [],
      sourceTool: 'auto_collector',
      sourcePath: null,
      docCategoryLocked: false,
      contentHash: null,
      sourceModifiedAt: null,
      firstCollectedAt: null,
      lastSyncedAt: null,
      sourceExists: true,
      artifacts: [],
      createdAt: '2026-11-25T00:00:00Z',
      updatedAt: '2026-11-25T00:00:00Z',
    };

    const items: KnowledgeItem[] = [
      { ...base, id: '1', type: 'document', title: 'README', docCategory: 'project_overview', isAutoCollected: true },
      { ...base, id: '2', type: 'document', title: 'PRD', docCategory: 'planning_requirements', isAutoCollected: true },
      { ...base, id: '3', type: 'document', title: 'Arch', docCategory: 'technical_design', isAutoCollected: true },
      { ...base, id: '4', type: 'document', title: 'Rules', docCategory: 'dev_rules', isAutoCollected: true },
      { ...base, id: '5', type: 'decision', title: 'ADR', docCategory: null, isAutoCollected: false },
      { ...base, id: '6', type: 'document', title: 'Report', docCategory: 'work_report', isAutoCollected: true },
      { ...base, id: '7', type: 'session', title: 'Session', docCategory: null, isAutoCollected: false },
      { ...base, id: '8', type: 'document', title: 'QA', docCategory: 'qa_test_record', isAutoCollected: true },
      { ...base, id: '9', type: 'experiment', title: 'Exp', docCategory: null, isAutoCollected: false },
      { ...base, id: '10', type: 'document', title: 'Other', docCategory: 'other_doc', isAutoCollected: true },
    ];

    const floors = populateKnowledgeLibrary(items);
    expect(floors).toHaveLength(5);
    expect(floors[0]!.totalCount).toBe(2); // 1F 기획
    expect(floors[1]!.totalCount).toBe(3); // 2F 기술
    expect(floors[2]!.totalCount).toBe(2); // 3F 개발 기록
    expect(floors[3]!.totalCount).toBe(1); // 4F 검증
    expect(floors[4]!.totalCount).toBe(2); // 5F 연구 및 기타
    const totalMapped = floors.reduce((sum, f) => sum + f.totalCount, 0);
    expect(totalMapped).toBe(items.length);
  });

  it('routes buses strictly along connected MiniPoly road tiles using BFS', () => {
    const roads = {
      '0,0': { x: 0, z: 0, role: 'arterial' as const },
      '1,0': { x: 1, z: 0, role: 'arterial' as const },
      '2,0': { x: 2, z: 0, role: 'arterial' as const },
      '2,1': { x: 2, z: 1, role: 'collector' as const },
      '2,2': { x: 2, z: 2, role: 'local' as const },
    };
    const path = routeRoadPathBFS(roads, { x: 0, z: 0 }, { x: 2, z: 2 });
    expect(path).toEqual([
      { x: 0, z: 0 },
      { x: 1, z: 0 },
      { x: 2, z: 0 },
      { x: 2, z: 1 },
      { x: 2, z: 2 },
    ]);
  });
});
