import { describe, expect, it } from 'vitest';
import type { ExternalService, PersistedBuilding, PersistedCodeWorld, SolarPlanetSummary, SolarSystemOverview } from '@devatlas/shared';
import {
  buildPlanetSatellites,
  buildSolarSystemRenderModels,
  computePlanetRadius,
} from '../src/features/solar-system/solar-model.js';
import { buildWorldMapLayout, TERRAIN_DECORATIONS, worldToHex, type PlacedTile } from '../src/features/world-map/map-layout.js';
import { createTerrainClusterLimiter, SQUARE_NEIGHBORS } from '../src/features/terrain-clusters.js';
import { buildContinentHorizon } from '../src/features/code-world/continent-horizon.js';
import { planCityBuildings } from '../src/features/world-map/map-scene.js';
import { buildCodeCityLayout } from '../src/features/world-map/code-city.js';

function makeService(id: string, name: string, category: ExternalService['category']): ExternalService {
  return {
    id,
    projectId: 'prj_1',
    name,
    category,
    role: `${name} role`,
    docsUrl: null,
    detectionSource: 'manual',
    evidence: [],
    relatedNodeKeys: [],
    createdAt: '2026-11-26T00:00:00Z',
    updatedAt: '2026-11-26T00:00:00Z',
  };
}

function makePlanet(services: ExternalService[]): SolarPlanetSummary {
  return {
    projectId: 'prj_1',
    planetSeed: 123456,
    orbitIndex: 1,
    orbitRadius: 24,
    angleRad: 0.75,
    biomeIndex: 2,
    project: {
      id: 'prj_1',
      slug: 'devatlas',
      name: 'DevAtlas',
      description: 'Test project',
      sourceType: 'local',
      rootPath: '/srv/devatlas',
      remoteUrl: null,
      defaultBranch: 'main',
      repoFingerprint: null,
      syncStatus: 'idle',
      lastSyncedAt: null,
      config: {},
      createdAt: '2026-11-26T00:00:00Z',
      updatedAt: '2026-11-26T00:00:00Z',
    },
    fileCount: 48,
    countryCount: 5,
    cityCount: 12,
    symbolCount: 220,
    lastAnalyzedAt: '2026-11-26T00:00:00Z',
    services,
  };
}

describe('Solar System & External Service Satellites model', () => {
  it('splits a crowded district by function and keeps a numbered series in one searchable building', () => {
    const sizes = [28, 12, 4, 2, 1];
    const timestamp = '2026-12-01T00:00:00Z';
    const center = { x: 0, z: 0 };
    const planet = { ...makePlanet([]), fileCount: sizes.reduce((sum, count) => sum + count, 0), countryCount: sizes.length };
    const world: PersistedCodeWorld = {
      version: 1, projectId: planet.projectId, worldSeed: 1, lastSnapshotId: 'snapshot',
      generationCount: 1, growthLog: [], createdAt: timestamp, updatedAt: timestamp,
      countries: Object.fromEntries(sizes.map((size, i) => {
        const key = `category:${i}`;
        const files = Array.from({ length: size }, (_, n): PersistedBuilding => {
          const name = i === 0 ? `page-${n + 100}.json` : `unit-${String.fromCharCode(97 + n)}.ts`;
          const folder = i === 1 ? ['routes/', 'ui/', 'test/'][Math.floor(n / 4)] : '';
          const filePath = `${i}/${folder}${name}`;
          return {
            id: filePath, canonicalKey: `file:${filePath}`, filePath, name,
            language: 'typescript', contentHash: null, isAuxiliary: i === 2, tile: center,
            entranceRoad: center, zone: 'residential', level: 1, variant: 0,
            symbolCount: 1, lineCount: 2, createdSnapshotId: 'snapshot', updatedSnapshotId: 'snapshot',
          };
        });
        return [key, { key, name: key, seed: i, center, radius: 5, biomeIndex: 0, cities: {
          town: {
            id: 'town', name: 'town', countryKey: key, seed: i, stage: 'town', center,
            gridRadius: 5, libraryTile: center, roads: {}, decorations: {},
            buildings: Object.fromEntries(files.map((file) => [file.id, file])),
          },
        } }];
      })),
    };
    const models = buildSolarSystemRenderModels({ satelliteGroupThreshold: 4, planets: [planet] });
    const [island] = buildWorldMapLayout(models).continents;
    const city = buildCodeCityLayout(island!, world);
    // 중앙정부(프로젝트 최상단 · 진입점)는 파일이 없어도 항상 맨 앞 · 항구 자리에 선다
    expect(city?.districts[0]).toMatchObject({ key: 'central', name: '중앙정부', role: 'entry' });
    expect(city?.districts.map(({ files }) => files.length)).toEqual([0, 28, 4, 4, 4, 4, 2, 1]);
    expect(city?.districts.slice(2, 5).map(({ name }) => name)).toEqual(['category:1 · routes', 'category:1 · ui', 'category:1 · test']);
    expect(city?.libraries).toHaveLength(1);
    expect(city?.buildings).toHaveLength(20);
    const groups = city!.buildings.filter(({ kind }) => kind === 'group');
    expect(groups.map(({ name, files }) => [name, files.length])).toEqual([['0/page-*.json', 28]]);
    expect(groups[0]?.files.at(-1)?.filePath).toBe('0/page-127.json');
    const auxiliary = city!.buildings.filter((spot) => spot.kind === 'file' && spot.building.isAuxiliary);
    expect(auxiliary.map(({ model }) => model)).toEqual([
      'industrial/building-h', 'industrial/building-j', 'industrial/building-k', 'industrial/building-h',
    ]);
    const allRepresented = city!.buildings.flatMap((spot) => spot.kind === 'group' ? spot.files : [spot.building]);
    expect(new Set(allRepresented.map((file) => file.id))).toEqual(new Set(city!.districts.flatMap(({ files }) => files.map(({ id }) => id))));
    const constrained = buildCodeCityLayout({ ...island!, land: island!.land.filter(({ q, r }) =>
      q === island!.port.city.q && r === island!.port.city.r,
    ) }, world);
    expect(constrained?.buildings).toHaveLength(0);
    expect(constrained?.districts.map(({ files }) => files.length)).toEqual([0, 28, 4, 4, 4, 4, 2, 1]);
    const separation = new Map(city!.districts.flatMap((district) => district.cells.map(({ x, z }) => {
      const { q, r } = worldToHex(x, z);
      return [`${q},${r}`, district.key] as const;
    })));
    const neighbors = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    for (const [cell, district] of separation) {
      const [q, r] = cell.split(',').map(Number) as [number, number];
      for (const [dq, dr] of neighbors as Array<[number, number]>) {
        const other = separation.get(`${q + dq},${r + dr}`);
        if (other) expect(other).toBe(district);
      }
    }
    const port = island!.port;
    expect(separation.has(`${port.city.q},${port.city.r}`)).toBe(true);
    expect(city?.libraries[0]).toMatchObject({ x: port.city.x, z: port.city.z });

    const roads = city!.streets;
    expect(roads.length).toBeGreaterThan(0);
    expect(roads.length).toBeLessThanOrEqual((city!.districts.length - 1) * 8);
    const tiles = new Map(island!.land.map((tile) => [`${tile.q},${tile.r}`, tile]));
    for (const { from, to } of roads) {
      const { q, r } = worldToHex((from.x + to.x) / 2, (from.z + to.z) / 2);
      const cell = `${q},${r}`;
      expect(separation.has(cell)).toBe(false);
      expect(TERRAIN_DECORATIONS[tiles.get(cell)!.asset]).toBeUndefined();
      expect(tiles.get(cell)!.asset).not.toBe('building-port');
    }
  });

  it('gives every file its own building and borrows nearby land when a district outgrows its lots', () => {
    const timestamp = '2026-12-01T00:00:00Z';
    const center = { x: 0, z: 0 };
    const files = Array.from({ length: 20 }, (_, n): PersistedBuilding => {
      const filePath = `src/${['alpha', 'bravo', 'charlie', 'delta', 'echo'][n % 5]}${String.fromCharCode(97 + n)}.ts`;
      return {
        id: filePath, canonicalKey: `file:${filePath}`, filePath, name: filePath.split('/').pop()!,
        language: 'typescript', contentHash: null, isAuxiliary: false, tile: center,
        entranceRoad: center, zone: 'residential', level: 1, variant: 0,
        symbolCount: 1, lineCount: 10, createdSnapshotId: 'snapshot', updatedSnapshotId: 'snapshot',
      };
    });
    const planet = { ...makePlanet([]), fileCount: files.length, countryCount: 1 };
    const world: PersistedCodeWorld = {
      version: 1, projectId: planet.projectId, worldSeed: 1, lastSnapshotId: 'snapshot',
      generationCount: 1, growthLog: [], createdAt: timestamp, updatedAt: timestamp,
      countries: { src: { key: 'src', name: 'src', seed: 0, center, radius: 5, biomeIndex: 0, cities: {
        town: {
          id: 'town', name: 'town', countryKey: 'src', seed: 0, stage: 'town', center,
          gridRadius: 5, libraryTile: center, roads: {}, decorations: {},
          buildings: Object.fromEntries(files.map((file) => [file.id, file])),
        },
      } } },
    };
    const models = buildSolarSystemRenderModels({ satelliteGroupThreshold: 4, planets: [planet] });
    const [island] = buildWorldMapLayout(models).continents;
    const city = buildCodeCityLayout(island!, world);
    expect(city?.buildings).toHaveLength(20);
    expect(city?.buildings.every((spot) => spot.kind === 'file')).toBe(true);
    // 땅을 띄엄띄엄 남겨도 빈 평지가 남아 있는 한 건물이 빠지지 않는다
    const patchy = { ...island!, land: island!.land.filter((tile, i) =>
      i % 3 === 0 || (tile.q === island!.port.city.q && tile.r === island!.port.city.r)) };
    const sparse = buildCodeCityLayout(patchy, world);
    expect(sparse?.buildings).toHaveLength(20);
  });

  it('caps scenery clusters without applying the limit to plain biome surfaces', () => {
    const planet = { ...makePlanet([]), fileCount: 910 };
    const layout = buildWorldMapLayout(buildSolarSystemRenderModels({ satelliteGroupThreshold: 4, planets: [planet] }));
    const offsets = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]] as const;
    const keyOf = ({ q, r }: PlacedTile) => `${q},${r}`;
    for (const tiles of [layout.continents[0]!.land, layout.borderLand]) {
      const scenery = tiles.filter((tile) => TERRAIN_DECORATIONS[tile.asset]);
      expect(scenery.length).toBeGreaterThan(3);
      const pending = new Map(scenery.map((tile) => [keyOf(tile), tile]));
      while (pending.size) {
        const start = pending.values().next().value!;
        const group = TERRAIN_DECORATIONS[start.asset]!.group;
        const connected = [start];
        pending.delete(keyOf(start));
        for (const { q, r } of connected) {
          for (const [dq, dr] of offsets) {
            const candidate = pending.get(`${q + dq},${r + dr}`);
            if (!candidate || TERRAIN_DECORATIONS[candidate.asset]?.group !== group) continue;
            connected.push(candidate);
            pending.delete(keyOf(candidate));
          }
        }
        expect(connected.length).toBeLessThanOrEqual(3);
      }
    }
    expect(TERRAIN_DECORATIONS.grass).toBeUndefined();
    expect(TERRAIN_DECORATIONS.stone).toBeUndefined();
    expect(TERRAIN_DECORATIONS['grass-forest']?.ground).toBe('grass');
    expect(TERRAIN_DECORATIONS['stone-mountain']?.ground).toBe('stone');
  });

  it('keeps four sea cells between neighboring project islands on a portrait map', () => {
    const base = makePlanet([]);
    const planets = Array.from({ length: 12 }, (_, index) => {
      const id = `island-${index}`;
      return { ...base, projectId: id, orbitIndex: index + 1, fileCount: 0, project: { ...base.project, id, slug: id } };
    });
    const layout = buildWorldMapLayout(buildSolarSystemRenderModels({ satelliteGroupThreshold: 4, planets }), 0.6);
    const occupied = new Map<string, string>();
    expect(layout.continents).toHaveLength(planets.length);
    for (const continent of layout.continents) {
      for (const tile of continent.land) {
        for (let dq = -4; dq <= 4; dq += 1) {
          for (let dr = -4; dr <= 4; dr += 1) {
            if (Math.abs(dq + dr) > 4) continue;
            const owner = occupied.get(`${tile.q + dq},${tile.r + dr}`);
            if (owner) expect(owner).toBe(continent.projectId);
          }
        }
        occupied.set(`${tile.q},${tile.r}`, continent.projectId);
      }
      expect(continent.hqRoute.length).toBeGreaterThan(2);
    }
  });

  it('rejects a fourth connected feature, including when placement joins two clusters', () => {
    const reserve = createTerrainClusterLimiter(SQUARE_NEIGHBORS);
    expect(reserve(0, 0, 'trees')).toBe(true);
    expect(reserve(0, 1, 'trees')).toBe(true);
    expect(reserve(2, 0, 'trees')).toBe(true);
    expect(reserve(1, 0, 'trees')).toBe(false);
    expect(reserve(1, 0, 'rocks')).toBe(true);
  });

  it('uses other real map continents for distant scenery, excluding the active continent', () => {
    const home = makePlanet([]);
    const island = { ...makePlanet([]), projectId: 'prj_2', orbitIndex: 2, project: { ...home.project, id: 'prj_2', slug: 'other' } };
    const map = buildWorldMapLayout(buildSolarSystemRenderModels({ satelliteGroupThreshold: 4, planets: [home, island] }));
    const bounds = { minX: -90, maxX: 90, minZ: -100, maxZ: 100 };
    const horizon = buildContinentHorizon(map, home.project.slug, bounds, 0);
    expect(horizon?.geometry.getAttribute('position').count).toBe(16 * 3);
    horizon?.geometry.computeBoundingBox();
    const box = horizon!.geometry.boundingBox!;
    expect(Math.hypot(box.getCenter(box.min.clone()).x, box.getCenter(box.min.clone()).z)).toBeGreaterThan(200);
    horizon?.geometry.dispose();
    horizon?.material.dispose();
    expect(buildContinentHorizon(map, 'missing', bounds, 0)).toBeNull();
  });

  it('builds repeatable inland relief while keeping coasts and ship routes at sea level', () => {
    const models = buildSolarSystemRenderModels({
      satelliteGroupThreshold: 4,
      planets: [{ ...makePlanet([makeService('port', 'Test port', 'data')]), fileCount: 700 }],
    });
    const layout = buildWorldMapLayout(models);
    const [continent] = layout.continents;
    expect(buildWorldMapLayout(models)).toEqual(layout);
    expect(continent!.maxElevation).toBeGreaterThanOrEqual(0.8);
    expect(new Set(continent!.land.map((tile) => tile.elevation)).size).toBeGreaterThan(4);
    const byCell = new Map(continent!.land.map((tile) => [`${tile.q},${tile.r}`, tile]));
    const neighboringCells = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]] as const;
    for (const tile of continent!.land) {
      if (neighboringCells.some(([q, r]) => !byCell.has(`${tile.q + q},${tile.r + r}`))) {
        expect(tile.elevation).toBe(0);
      }
    }
    expect(continent!.harbors).toHaveLength(1);
    expect(continent!.hqRoute.length).toBeGreaterThan(2);
    for (const point of continent!.hqRoute) {
      const { q, r } = worldToHex(point.x, point.z);
      expect(byCell.has(`${q},${r}`)).toBe(false);
    }
  });

  it('applies logarithmic radius clamping so huge and tiny projects stay visually balanced', () => {
    const tiny = computePlanetRadius(0);
    const medium = computePlanetRadius(50);
    const huge = computePlanetRadius(50000);

    expect(tiny).toBe(0.97);
    expect(medium).toBeGreaterThan(tiny);
    expect(huge).toBeGreaterThanOrEqual(medium);
    expect(huge).toBe(1.83);
  });

  it('connects every developed city block to the plaza on a common terrace', () => {
    const models = buildSolarSystemRenderModels({
      satelliteGroupThreshold: 4,
      planets: [{ ...makePlanet([makeService('port', 'Test port', 'data'), makeService('auth', 'Test auth', 'auth')]), fileCount: 700 }],
    });
    const [continent] = buildWorldMapLayout(models).continents;
    const lots = continent!.land.filter((tile) => tile.district);
    expect(lots.length).toBeGreaterThan(10);
    expect(new Set(lots.map((tile) => tile.district))).toEqual(new Set(['plaza', 'commercial', 'residential', 'industrial']));
    const location = ({ x, z }: { x: number; z: number }) => `${x},${z}`;
    const roads = [...continent!.streets, ...continent!.harborRoads];
    for (const { from, to } of roads) {
      expect(Math.hypot(from.x - to.x, from.z - to.z)).toBeCloseTo(1);
    }
    const reached = new Set([location(continent!.capital)]);
    for (const node of reached) {
      for (const { from, to } of roads) {
        if (location(from) === node) reached.add(location(to));
        if (location(to) === node) reached.add(location(from));
      }
    }
    expect(lots.every((lot) => reached.has(location(lot)))).toBe(true);
    expect(lots.every((lot) => lot.elevation === continent!.capital.elevation)).toBe(true);
    const { port, hqRoute } = continent!;
    expect(continent!.land.filter((tile) => tile.asset === 'building-port')).toHaveLength(1);
    expect(lots.some((tile) => location(tile) === location(port.city))).toBe(true);
    expect(Math.hypot(port.x - port.city.x, port.z - port.city.z)).toBeCloseTo(1);
    expect(reached.has(location(port))).toBe(true);
    expect(continent!.harborRoads).toHaveLength(1);
    expect(continent!.harborRoads[0]).toMatchObject({ from: { x: port.city.x, z: port.city.z }, to: { x: port.x, z: port.z } });
    const berth = { x: port.seaX, z: port.seaZ };
    expect(hqRoute.at(-1)).toEqual(berth);
    expect(continent!.harbors).toHaveLength(2);
    for (const harbor of continent!.harbors) {
      expect(harbor.route[0]).toEqual(berth);
      expect(harbor.route.every((point) => !continent!.land.some((tile) => location(tile) === location(point)))).toBe(true);
    }
  });

  it('adds smaller contrasting buildings to vacant city lots without extending roads', () => {
    const models = buildSolarSystemRenderModels({
      satelliteGroupThreshold: 4,
      planets: [{ ...makePlanet([]), fileCount: 700 }],
    });
    const city = buildWorldMapLayout(models).continents[0]!;
    const key = ({ q, r }: { q: number; r: number }) => `${q},${r}`;
    const roads = city.streets.length;
    const placements = planCityBuildings(city);
    const primary = new Map(placements.filter(({ side }) => side > 0).map((building) => [key(building.tile), building]));
    const secondary = placements.filter(({ side }) => side < 0);
    expect(secondary.length).toBeGreaterThan(1);
    expect(secondary.length).toBeLessThanOrEqual(Math.floor(primary.size / 3));
    expect(new Set(secondary.map(({ tile }) => key(tile))).size).toBe(secondary.length);
    for (const added of secondary) {
      const lot = key(added.tile);
      const existing = primary.get(lot)!;
      expect(existing.model).not.toBe(added.model);
      expect(added.width).toBeLessThan(existing.width);
      expect(added.maxHeight).toBeLessThan(existing.maxHeight);
      expect(city.streets.some(({ from }) => key(from) === lot)).toBe(false);
      expect(lot).not.toBe(key(city.port.city));
    }
    expect(city.streets).toHaveLength(roads);
    expect(city.harborRoads).toHaveLength(1);
    expect(planCityBuildings(city)).toEqual(placements);
  });

  it('keeps hidden projects out of the solar render model while retaining the project data', () => {
    const visible = makePlanet([]);
    const hidden: SolarPlanetSummary = {
      ...makePlanet([]), projectId: 'prj_hidden', orbitIndex: 2,
      project: { ...visible.project, id: 'prj_hidden', slug: 'hidden', config: { hideFromSolarSystem: true } },
    };
    const overview: SolarSystemOverview = { satelliteGroupThreshold: 4, planets: [visible, hidden] };
    const models = buildSolarSystemRenderModels(overview);
    expect(models.map(({ summary }) => summary.projectId)).toEqual([visible.projectId]);
    expect(overview.planets).toEqual([visible, hidden]);
  });

  it('renders one planet for three project countries without merging their data', () => {
    const anchor = makePlanet([]);
    const members: SolarPlanetSummary[] = [anchor.project.slug, 'server', 'library'].map((slug, order) => ({
      ...anchor,
      projectId: `prj_${order}`,
      orbitIndex: order + 1,
      fileCount: order + 1,
      project: { ...anchor.project, id: `prj_${order}`, slug, config: { solarGroup: anchor.project.slug } },
    }));
    const overview: SolarSystemOverview = { satelliteGroupThreshold: 4, planets: members };
    members[0]!.project.config.solarGroupName = '  minecraft shorts  ';
    const models = buildSolarSystemRenderModels(overview);
    expect(models).toHaveLength(1);
    expect(models[0]?.summary).toMatchObject({ projectId: 'prj_0', countryCount: 3, fileCount: 6 });
    expect(models[0]?.summary.project.name).toBe('minecraft shorts');
    expect(models[0]?.group?.name).toBe('minecraft shorts');
    expect(models[0]?.group?.members[0]?.project.name).toBe(anchor.project.name);
    expect(models[0]?.group?.members).toEqual(members);
    expect(overview.planets.map((planet) => planet.fileCount)).toEqual([1, 2, 3]);

    const missingAnchor = buildSolarSystemRenderModels({ ...overview, planets: members.slice(1) });
    expect(missingAnchor.map((planet) => planet.summary.project.slug)).toEqual(['server', 'library']);
  });

  it('renders individual satellites when count <= threshold and groups by category when count > threshold', () => {
    const fourServices: ExternalService[] = [
      makeService('openai', 'OpenAI API', 'ai'),
      makeService('gemini', 'Google Gemini', 'ai'),
      makeService('firebase', 'Firebase', 'data'),
      makeService('stripe', 'Stripe', 'payment'),
    ];
    const individual = buildPlanetSatellites('prj_1', fourServices, 3.0, 4);
    expect(individual).toHaveLength(4);
    expect(individual.every((s) => !s.isGroup)).toBe(true);

    const fiveServices: ExternalService[] = [
      ...fourServices,
      makeService('supabase', 'Supabase', 'data'),
    ];
    const grouped = buildPlanetSatellites('prj_1', fiveServices, 3.0, 4);
    // ai(2), data(2), payment(1) => 3개의 위성 노드 (ai/data는 그룹 위성, payment는 단일 위성)
    expect(grouped).toHaveLength(3);
    const dataGroup = grouped.find((s) => s.category === 'data')!;
    expect(dataGroup.isGroup).toBe(true);
    expect(dataGroup.services).toHaveLength(2);
    expect(dataGroup.label).toContain('(2)');
  });

  it('builds deterministic planet positions and orbits from persisted placement data', () => {
    const overview: SolarSystemOverview = {
      satelliteGroupThreshold: 4,
      planets: [makePlanet([makeService('openai', 'OpenAI API', 'ai')])],
    };
    const models = buildSolarSystemRenderModels(overview);
    expect(models).toHaveLength(1);
    const m = models[0]!;
    expect(m.x).toBeCloseTo(Math.cos(0.75) * 24, 5);
    expect(m.z).toBeCloseTo(Math.sin(0.75) * 24, 5);
    expect(m.satellites).toHaveLength(1);
    expect(m.civilizationTier).toBeGreaterThanOrEqual(1);
  });
});

describe('v3.1 display orbit compression', () => {
  it('keeps orbit order while compressing outer spacing so 24 planets fit one screen', async () => {
    const { computeDisplayOrbitRadius, DISPLAY_FIRST_ORBIT } = await import('../src/features/solar-system/solar-model.js');
    const radii = Array.from({ length: 24 }, (_, i) => computeDisplayOrbitRadius(i));
    expect(radii[0]).toBe(DISPLAY_FIRST_ORBIT);
    for (let i = 1; i < radii.length; i += 1) {
      const gap = radii[i]! - radii[i - 1]!;
      expect(gap).toBeGreaterThanOrEqual(5.8); // 링 행성끼리도 겹치지 않는 최소 간격
      if (i > 1) expect(gap).toBeLessThanOrEqual(radii[i - 1]! - radii[i - 2]! + 1e-9); // 바깥일수록 좁아짐
    }
    // 서버 영속 반경(16 + 11.5 × 23 = 280.5) 대비 크게 압축
    expect(radii[23]!).toBeLessThan(170);
  });

  it('assigns display radius by persisted orbitIndex rank, not by array order', () => {
    const a = { ...makePlanet([]), projectId: 'a', orbitIndex: 3, orbitRadius: 39 };
    const b = { ...makePlanet([]), projectId: 'b', orbitIndex: 1, orbitRadius: 16 };
    const models = buildSolarSystemRenderModels({ satelliteGroupThreshold: 4, planets: [a, b] });
    const byId = new Map(models.map((m) => [m.summary.projectId, m]));
    expect(byId.get('b')!.displayOrbitRadius).toBeLessThan(byId.get('a')!.displayOrbitRadius);
    // 데이터 모델 좌표(x,z)는 서버 영속 orbitRadius 그대로 유지
    expect(byId.get('a')!.x).toBeCloseTo(Math.cos(a.angleRad) * 39, 5);
  });
});
