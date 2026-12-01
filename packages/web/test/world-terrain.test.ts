import { describe, expect, it } from 'vitest';
import type { CodeWorldModel, WorldCity, WorldCountry } from '../src/features/code-world/world-model.js';
import { resolveWorldBiomeTheme } from '../src/features/code-world/world-environment.js';
import {
  buildWorldTerrainPlan,
  CITY_GROUND_Y,
  railDeckPath,
  routeOnRailNetwork,
  SEA_LEVEL,
  terrainSignature,
} from '../src/features/code-world/world-terrain.js';

function city(id: string, countryKey: string, cx: number, cz: number, x: number, z: number, radius = 22.3): WorldCity {
  return {
    id,
    name: id.split('::')[1] ?? id,
    countryKey,
    x,
    z,
    worldX: cx + x,
    worldZ: cz + z,
    radius,
    streetGrid: { roadXs: [], roadZs: [], halfW: radius, halfD: radius, blockStep: 3.6 },
    buildings: [],
    library: {
      id: `library:${id}`,
      cityId: id,
      cityName: id,
      countryKey,
      x: 0,
      z: 0,
      worldX: cx + x,
      worldZ: cz + z,
      wikiPages: [],
      hasWiki: false,
    },
    busRoutes: [],
    externalConnections: 0,
  };
}

function country(key: string, x: number, z: number, radius: number, cities: Array<[string, number, number]>): WorldCountry {
  return {
    key,
    name: key,
    seed: 1234,
    x,
    z,
    radius,
    groundColor: '#9ac78d',
    accentColor: '#4f8da6',
    cities: cities.map(([name, cx, cz]) => city(`${key}::${name}`, key, x, z, cx, cz)),
    railRoutes: [],
    fileCount: cities.length,
    symbolCount: 0,
  };
}

function makeWorld(): CodeWorldModel {
  const big = country('category:src/game', 0, 0, 170, [
    ['core', 0, 0],
    ['camera', -62, -33],
    ['world', -11, -77],
    ['input', 58, -39],
    ['events', 64, 30],
    ['traffic', 1, 70],
    ['zoning', -65, 27],
    ['roads', -85, 81],
    ['time', 40, -110],
  ]);
  const island = country('category:root', 260, 0, 30.3, [['core', 0, 0]]);
  const countries = [big, island];
  return {
    countries,
    countryByKey: new Map(countries.map((c) => [c.key, c])),
    cityById: new Map(countries.flatMap((c) => c.cities.map((ci) => [ci.id, ci] as const))),
    buildingByKey: new Map(),
    flightRoutes: [],
    auxiliaryHiddenCount: 0,
  };
}

describe('Code World terrain generator', () => {
  const theme = resolveWorldBiomeTheme(null);
  const world = makeWorld();
  const plan = buildWorldTerrainPlan(world, theme, 'low');

  it('samples fewer terrain cells for the overview while retaining city plateaus and stations', () => {
    const overview = buildWorldTerrainPlan(world, theme, 'low', { mapResolution: true });
    expect(overview.countries.length).toBe(plan.countries.length);
    for (const country of world.countries) {
      const before = plan.byKey.get(country.key)!;
      const after = overview.byKey.get(country.key)!;
      expect(after.grid.h.length).toBeLessThan(before.grid.h.length * 0.6);
      expect(after.links.map((link) => link.id)).toEqual(before.links.map((link) => link.id));
      for (const city of country.cities) {
        expect(overview.heightAt(city.worldX, city.worldZ)).toBeCloseTo(CITY_GROUND_Y, 1);
      }
    }
  });

  it('keeps every city on a flat plateau at the shared city ground height', () => {
    for (const c of world.countries) {
      for (const ci of c.cities) {
        for (const [ox, oz] of [
          [0, 0],
          [ci.radius * 0.7, 0],
          [0, -ci.radius * 0.7],
          [-ci.radius * 0.5, ci.radius * 0.5],
        ] as const) {
          expect(plan.heightAt(ci.worldX + ox, ci.worldZ + oz)).toBeCloseTo(CITY_GROUND_Y, 1);
        }
      }
    }
  });

  it('produces natural relief: coastline, sea, hills and mountains away from cities', () => {
    const ct = plan.byKey.get('category:src/game')!;
    const g = ct.grid;
    let land = 0;
    let sea = 0;
    let high = 0;
    let maxH = -Infinity;
    for (let k = 0; k < g.h.length; k += 1) {
      const h = g.h[k]!;
      if (h > SEA_LEVEL) land += 1;
      else sea += 1;
      if (h > 4) high += 1;
      maxH = Math.max(maxH, h);
    }
    expect(land).toBeGreaterThan(0);
    expect(sea).toBeGreaterThan(0);
    expect(maxH).toBeGreaterThan(6);
    expect(high / land).toBeGreaterThan(0.01);
    expect(high / land).toBeLessThan(0.35);
  });

  it('builds a connected rail network with one station per city and routes along it', () => {
    const ct = plan.byKey.get('category:src/game')!;
    expect(ct.stations.size).toBe(ct.cities.length);
    const deckPaths = new Map(ct.links.map((l) => [l.id, railDeckPath(l.pts, plan.heightAt)] as const));
    for (const a of ct.cities) {
      for (const b of ct.cities) {
        if (a.id === b.id) continue;
        const r = routeOnRailNetwork(ct, a.id, b.id, deckPaths);
        expect(r).not.toBeNull();
        expect(r!.path.length).toBeGreaterThan(2);
        // 선로는 수면 위(교량 포함)를 지난다
        for (const p of r!.path) expect(p[1]).toBeGreaterThan(SEA_LEVEL);
      }
    }
    // 단일 도시 섬은 철도가 없다
    expect(plan.byKey.get('category:root')!.links.length).toBe(0);
  });

  it('is deterministic and independent of code relations (edge filters do not move coastlines)', () => {
    const again = buildWorldTerrainPlan(makeWorld(), theme, 'low');
    const a = plan.byKey.get('category:src/game')!.grid.h;
    const b = again.byKey.get('category:src/game')!.grid.h;
    expect(b.length).toBe(a.length);
    for (let k = 0; k < a.length; k += 97) expect(b[k]).toBe(a[k]);

    const withRoutes = makeWorld();
    withRoutes.countries[0]!.railRoutes = [
      {
        id: 'rail:x',
        mode: 'train',
        sourceId: 'category:src/game::core',
        targetId: 'category:src/game::roads',
        sourceLabel: 'core',
        targetLabel: 'roads',
        kind: 'imports',
        weight: 3,
        start: [0, 0, 0],
        end: [0, 0, 0],
        waypoints: [],
      },
    ];
    expect(terrainSignature(withRoutes)).toBe(terrainSignature(world));
  });
});
