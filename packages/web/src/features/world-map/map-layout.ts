import { createTerrainClusterLimiter } from '../terrain-clusters';
import type { CelestialArchetype, SolarPlanetRenderModel } from '../solar-system/solar-model';
import type { HexAssetName, HexTileName, PropName } from './map-assets';

/**
 * 3D 테이블 세계지도 배치 모델 (순수 계산 — Three.js 없음).
 * 모든 대륙은 하나의 전역 육각 격자(뾰족한 위쪽, 가로 1) 위에서 동시에 자라 화면 비율의 사각형을 꽉 채운다.
 *   프로젝트 = 대륙, 파일 수 = 땅 넓이, 문명 단계 = 도시 수, 외부 서비스 = 해안 항구.
 * 지도 중앙의 작은 섬은 작업 본부(작업공간)다.
 */

const SQRT3_2 = Math.sqrt(3) / 2;
/** 축 좌표 6방향 이웃 */
const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

export const LAND_TILE_HEIGHT = 0.2;
/** 깊은 바다 평면 높이 (얕은 바다 타일 윗면 0.1보다 아래) */
export const SEA_LEVEL = 0.04;

export interface HexCell {
  q: number;
  r: number;
  x: number;
  z: number;
}

export interface PlacedTile extends HexCell {
  asset: HexAssetName;
  elevation?: number;
  district?: 'plaza' | 'commercial' | 'residential' | 'industrial';
  /** 60° 단위 회전 (0~5) */
  rot: number;
}

export interface HarborModel {
  satId: string;
  /** 항구 타일 중심 */
  x: number;
  z: number;
  /** 배가 대는 바다 쪽 지점 */
  seaX: number;
  seaZ: number;
  /** 항구가 바라보는 바다 방향(라디안, x→z) */
  facing: number;
  /** 항구 앞바다 → 지도 밖 먼바다까지 육지를 피해 가는 뱃길 (외부 API 교신 = 배 드나듦) */
  route: Array<{ x: number; z: number }>;
}

export interface ContinentModel {
  projectId: string;
  model: SolarPlanetRenderModel;
  centerX: number;
  centerZ: number;
  /** 화면 맞춤·라벨·셔틀 궤도용 대략 반경 */
  radius: number;
  land: PlacedTile[];
  shallows: PlacedTile[];
  capital: { x: number; z: number; elevation: number };
  maxElevation: number;
  /** 도시 도로: 수도에서 뻗어 나가는 나무 모양 (끝점마다 타일 높이) */
  streets: Array<{ from: HexCell & { elevation: number }; to: HexCell & { elevation: number } }>;
  /** 짧은 막다른 갈래. 건물 배치에는 사용하지 않는다. */
  sideStreets: ContinentModel['streets'];
  /** 항구 ↔ 도시 연결 도로 (도시 쪽에서 항구 쪽으로) */
  harborRoads: Array<{ from: HexCell & { elevation: number }; to: HexCell & { elevation: number } }>;
  harbors: HarborModel[];
  port: Omit<HarborModel, 'satId' | 'route'> & { city: HexCell };
  /** 본부 부두 → 이 대륙 정박 지점까지 육지를 피해 가는 뱃길 (작업 배 항로) */
  hqRoute: Array<{ x: number; z: number }>;
}

export interface WorldMapLayout {
  continents: ContinentModel[];
  /** 대륙 둘레 얕은 바다 (해협에서 서로 이어진다) */
  sharedShallows: PlacedTile[];
  /** 본부 섬 타일 */
  hqLand: PlacedTile[];
  hqShallows: PlacedTile[];
  /** 본부 부두 (배 출발·귀환 지점) */
  hqDock: { x: number; z: number };
  /** 열린 바다 장식 타일 (작은 섬·암초) */
  seaDecor: PlacedTile[];
  /** 지도 바깥 테두리 땅 (먼 해안선 — 군데군데 바다 물길이 뚫려 있다, 클릭 불가) */
  borderLand: PlacedTile[];
  /** 테두리 땅 둘레 얕은 바다 */
  borderShallows: PlacedTile[];
  /** 모든 육지를 감싸는 반경 (카메라 맞춤) */
  extent: number;
  /** 모든 타일을 감싸는 사각 범위 (테이블 크기) */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export function hexToWorld(q: number, r: number): { x: number; z: number } {
  return { x: q + r / 2, z: r * SQRT3_2 };
}

/** 월드 좌표 → 가장 가까운 축 좌표 (큐브 반올림) */
export function worldToHex(x: number, z: number): { q: number; r: number } {
  const rf = z / SQRT3_2;
  const qf = x - rf / 2;
  const sf = -qf - rf;
  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);
  const dq = Math.abs(q - qf);
  const dr = Math.abs(r - rf);
  const ds = Math.abs(s - sf);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return { q, r };
}

const key = (q: number, r: number) => `${q},${r}`;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 해안에서의 거리 (해안 칸 = 0) */
function depthMap(cells: Array<{ q: number; r: number }>): Map<string, number> {
  const set = new Set(cells.map((c) => key(c.q, c.r)));
  const depth = new Map<string, number>();
  const queue: Array<{ q: number; r: number }> = [];
  for (const c of cells) {
    if (DIRS.some(([dq, dr]) => !set.has(key(c.q + dq, c.r + dr)))) {
      depth.set(key(c.q, c.r), 0);
      queue.push(c);
    }
  }
  while (queue.length > 0) {
    const c = queue.shift()!;
    const d = depth.get(key(c.q, c.r))!;
    for (const [dq, dr] of DIRS) {
      const k = key(c.q + dq, c.r + dr);
      if (set.has(k) && !depth.has(k)) {
        depth.set(k, d + 1);
        queue.push({ q: c.q + dq, r: c.r + dr });
      }
    }
  }
  return depth;
}

/** 바이옴별 지형 타일 가중치: [해안, 내륙, 깊은 내륙] */
const BIOME_TILES: Record<CelestialArchetype, [Array<[HexTileName, number]>, Array<[HexTileName, number]>, Array<[HexTileName, number]>]> = {
  terrestrial: [
    [['sand', 5], ['grass', 4]],
    [['grass', 6], ['grass-forest', 4], ['grass-hill', 1]],
    [['grass-forest', 4], ['grass-hill', 3], ['stone-mountain', 2], ['stone-hill', 1]],
  ],
  ringed_giant: [
    [['sand', 4], ['dirt', 3]],
    [['dirt', 4], ['grass', 3], ['dirt-lumber', 2]],
    [['dirt-lumber', 3], ['grass-hill', 3], ['stone-hill', 2], ['stone-mountain', 1]],
  ],
  gas_giant: [
    [['sand', 5], ['grass', 3]],
    [['grass-forest', 6], ['grass', 3]],
    [['grass-forest', 5], ['grass-hill', 2], ['stone-mountain', 1]],
  ],
  ice_giant: [
    [['stone', 4], ['sand', 2]],
    [['stone', 4], ['stone-rocks', 2], ['grass', 2]],
    [['stone-hill', 3], ['stone-mountain', 4], ['stone-rocks', 1]],
  ],
  desert: [
    [['sand', 6], ['sand-rocks', 1]],
    [['sand-desert', 4], ['sand', 3], ['sand-rocks', 2]],
    [['sand-desert', 3], ['stone-hill', 2], ['stone-mountain', 2], ['sand-rocks', 1]],
  ],
  silicate: [
    [['sand', 3], ['stone', 3]],
    [['stone-rocks', 3], ['grass', 3], ['stone', 2]],
    [['stone-mountain', 4], ['stone-hill', 3], ['grass-hill', 1]],
  ],
};

function pickWeighted<T>(items: Array<[T, number]>, rand: () => number): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let x = rand() * total;
  for (const [item, w] of items) {
    x -= w;
    if (x <= 0) return item;
  }
  return items[items.length - 1]![0];
}

function createTerrainField(seed: number, count: number) {
  const rand = mulberry32(seed ^ 0xa45b7c31);
  const pattern = Math.floor(rand() * 4);
  const angle = rand() * Math.PI * 2;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const phase = rand() * Math.PI * 2;
  const scale = Math.max(1.8, Math.sqrt(count) * 0.24);
  return (q: number, r: number) => {
    const { x, z } = hexToWorld(q, r);
    const along = (x * cos + z * sin) / scale;
    const across = (-x * sin + z * cos) / scale;
    const folds = Math.sin(along * 1.8 + phase);
    const belt = Math.sin(across * 2.3 + 0.7 * folds + phase);
    const patch = 0.5 + 0.5 * Math.sin(along * 2.6 - across * 1.3 + phase) * Math.cos(across * 1.9);
    const relief = [
      0.5 + 0.32 * belt + 0.16 * folds,
      0.16 + 0.79 * Math.pow(1 - Math.abs(belt), 2),
      0.18 + 0.75 * (1 - Math.exp(-0.8 * (along * along + across * across))),
      0.18 + 0.75 * patch,
    ][pattern]!;
    return { relief, patch };
  };
}

interface TerrainDecoration {
  group: 'vegetation' | 'rocks';
  ground: 'grass' | 'dirt' | 'sand' | 'stone';
  model: PropName;
  width: number;
  maxHeight: number;
}

export const TERRAIN_DECORATIONS: Partial<Record<HexAssetName, TerrainDecoration>> = {
  'grass-forest': { group: 'vegetation', ground: 'grass', model: 'nature/tree_pineDefaultA', width: 0.45, maxHeight: 0.6 },
  'dirt-lumber': { group: 'vegetation', ground: 'dirt', model: 'suburban/tree-small', width: 0.44, maxHeight: 0.48 },
  'sand-desert': { group: 'vegetation', ground: 'sand', model: 'nature/cactus_tall', width: 0.4, maxHeight: 0.48 },
  'sand-rocks': { group: 'rocks', ground: 'sand', model: 'nature/rock_largeB', width: 0.4, maxHeight: 0.38 },
  'stone-rocks': { group: 'rocks', ground: 'stone', model: 'nature/rock_largeB', width: 0.48, maxHeight: 0.44 },
  'stone-hill': { group: 'rocks', ground: 'stone', model: 'nature/rock_largeA', width: 0.57, maxHeight: 0.55 },
  'stone-mountain': { group: 'rocks', ground: 'stone', model: 'nature/rock_largeA', width: 0.72, maxHeight: 0.84 },
};

function limitTerrainDecorations(tiles: ReadonlyArray<Pick<PlacedTile, 'q' | 'r' | 'asset'>>): void {
  const reserve = createTerrainClusterLimiter(DIRS);
  for (const tile of tiles) {
    const decoration = TERRAIN_DECORATIONS[tile.asset];
    if (decoration && !reserve(tile.q, tile.r, decoration.group)) tile.asset = decoration.ground;
  }
}

type LocalTile = Omit<PlacedTile, 'x' | 'z' | 'elevation'> & { elevation: number };

type LocalStreet = { from: LocalTile; to: LocalTile };
const OPEN_STREET_GROUND: ReadonlySet<HexAssetName> = new Set(['grass', 'dirt', 'sand', 'stone']);

function buildSideStreet(
  land: ReadonlyMap<string, LocalTile>,
  depth: ReadonlyMap<string, number>,
  streets: LocalStreet[],
  dock: LocalTile,
): LocalStreet[] {
  if (streets.length < 9) return [];

  // Prefer a junction on a developed stretch and fall back to a turn at its edge.
  const parents = new Map<LocalTile, LocalTile>();
  const steps = new Map<LocalTile, number>();
  const junctions = new Set<LocalTile>();
  for (const { from, to } of streets) {
    parents.set(to, from);
    steps.set(to, (steps.get(from) ?? 0) + 1);
    junctions.add(from);
  }
  let best: LocalStreet[] = [];
  let bestScore = -Infinity;

  const vacantNeighbor = (tile: LocalTile, dq: number, dr: number) => {
    const cell = key(tile.q + dq, tile.r + dr);
    const next = land.get(cell);
    return next && !next.district && OPEN_STREET_GROUND.has(next.asset)
      && (depth.get(cell) ?? 0) > 0 && hexDist(dock.q, dock.r, next.q, next.r) > 1
      && Math.abs(next.elevation - tile.elevation) <= 0.33 ? next : null;
  };
  for (const from of steps.keys()) {
    const previous = parents.get(from);
    for (const [dq, dr] of DIRS) {
      if (previous && from.q - previous.q === dq && from.r - previous.r === dr) continue;
      const first = vacantNeighbor(from, dq, dr);
      if (!first) continue;
      const second = vacantNeighbor(first, dq, dr);
      const score = (junctions.has(from) ? 6 : 0) + (second ? 3 : 0)
        + (steps.get(from) ?? 0) * 0.25 - Math.abs(first.elevation - from.elevation);
      if (score > bestScore) {
        best = [{ from, to: first }];
        if (second) best.push({ from: first, to: second });
        bestScore = score;
      }
    }
  }
  return best;
}

function buildCity(land: Map<string, LocalTile>, depth: Map<string, number>, lotCount: number) {
  const siteScore = (tile: LocalTile) => {
    const { x, z } = hexToWorld(tile.q, tile.r);
    return Math.min(3, depth.get(key(tile.q, tile.r))!) * 1.7 - tile.elevation * 2 - Math.hypot(x, z) * 0.33;
  };
  const adjacentLand = (tile: LocalTile) => DIRS.flatMap(([dq, dr]) => land.get(key(tile.q + dq, tile.r + dr)) ?? []);
  const qs = [...land.values()].map(({ q }) => q);
  const rs = [...land.values()].map(({ r }) => r);
  const minQ = Math.min(...qs) - 1, maxQ = Math.max(...qs) + 1;
  const minR = Math.min(...rs) - 1, maxR = Math.max(...rs) + 1;
  const sea = [{ q: minQ, r: minR }];
  const openWater = new Set([key(minQ, minR)]);
  for (const tile of sea) {
    for (const [dq, dr] of DIRS) {
      const q = tile.q + dq, r = tile.r + dr;
      if (q < minQ || q > maxQ || r < minR || r > maxR) continue;
      const k = key(q, r);
      if (land.has(k) || openWater.has(k)) continue;
      openWater.add(k);
      sea.push({ q, r });
    }
  }
  // Start the city at the dock so a fringe road cannot leave the harbor outside the city.
  let site: { dock: LocalTile; portCity: LocalTile; capital: LocalTile; score: number } | undefined;
  for (const dock of land.values()) {
    if (!DIRS.some(([dq, dr]) => openWater.has(key(dock.q + dq, dock.r + dr)))) continue;
    for (const portCity of adjacentLand(dock)) {
      for (const capital of adjacentLand(portCity)) {
        if (capital === dock) continue;
        const score = siteScore(capital) + 0.3 * siteScore(portCity);
        if (!site || score > site.score) site = { dock, portCity, capital, score };
      }
    }
  }
  // Continents grow from adjacent hexes starting with at least three tiles.
  if (!site) throw new Error('No coastal city site on continent');
  const { dock, portCity, capital } = site;
  dock.asset = 'building-port';
  dock.elevation = 0;
  capital.district = 'plaza';
  portCity.district = 'commercial';
  portCity.asset = 'stone';
  const lots = [capital, portCity];
  const streets = [{ from: capital, to: portCity }];
  const reserveDistrict = createTerrainClusterLimiter(DIRS);
  const level = Math.min(capital.elevation, 0.48);
  capital.asset = 'stone';
  capital.elevation = level;
  portCity.elevation = level;
  reserveDistrict(portCity.q, portCity.r, portCity.district);
  while (lots.length < lotCount) {
    let next: { from: LocalTile; to: LocalTile; score: number } | undefined;
    for (const from of lots) {
      for (const [dq, dr] of DIRS) {
        const k = key(from.q + dq, from.r + dr);
        const to = land.get(k);
        if (!to || to === dock || to.district || depth.get(k) === 0) continue;
        // 산 · 언덕 · 높은 칸은 도시로 깎지 않고 비켜 간다 (도시 한가운데 바위산 방지)
        if (to.asset === 'stone-mountain' || to.asset === 'stone-hill' || to.elevation > level + 0.33) continue;
        const distance = hexDist(capital.q, capital.r, to.q, to.r);
        const score = distance * 0.75 + Math.abs(to.elevation - level) * 2.5;
        if (!next || score < next.score) next = { from, to, score };
      }
    }
    if (!next) break;
    const { from, to } = next;
    const distance = hexDist(capital.q, capital.r, to.q, to.r);
    const preferred = distance <= 1 || lots.length % 5 === 0 ? 'commercial' : lots.length % 7 === 0 ? 'industrial' : 'residential';
    const alternatives = [preferred, 'residential', 'commercial', 'industrial'] as const;
    to.district = alternatives.find((district) => reserveDistrict(to.q, to.r, district)) ?? 'plaza';
    to.asset = to.district === 'residential' ? 'dirt' : 'stone';
    to.elevation = level;
    lots.push(to);
    streets.push({ from, to });
  }
  // 도시 구역에 둘러싸인 빈 칸(산 · 숲 등)은 같은 높이의 공원 잔디로 메운다
  for (const tile of land.values()) {
    if (tile === dock || tile.district) continue;
    let around = 0;
    for (const [dq, dr] of DIRS) if (land.get(key(tile.q + dq, tile.r + dr))?.district) around += 1;
    if (around >= 3) {
      tile.asset = 'grass';
      tile.elevation = level;
    }
  }
  return { capital, streets, sideStreets: buildSideStreet(land, depth, streets, dock), harborRoads: [{ from: portCity, to: dock }], port: { q: dock.q, r: dock.r, city: portCity } };
}

/** 프로젝트 하나 = 대륙 하나: 이미 정해진 칸(씨앗 기준 로컬 좌표)에 지형 · 도시 · 항구를 입힌다 */
function buildContinentLocal(model: SolarPlanetRenderModel, cells: Array<{ q: number; r: number }>) {
  const seed = (model.summary.planetSeed ^ hashString(model.summary.projectId)) >>> 0;
  const rand = mulberry32(seed);
  const count = cells.length;
  const depth = depthMap(cells);
  const tiles = BIOME_TILES[model.biome.archetype];
  const field = createTerrainField(seed, count);

  const lotCount = Math.min(Math.ceil(count * 0.23), 6 + model.civilizationTier * 10 + Math.round(Math.log2(model.summary.cityCount + 1) * 2));
  const land = new Map<string, LocalTile>();
  for (const c of cells) {
    const d = depth.get(key(c.q, c.r)) ?? 0;
    const { relief, patch } = field(c.q, c.r);
    const heightLimit = Math.min(d * 0.4, 1.6);
    const elevation = Math.round(heightLimit * relief / 0.16) * 0.16;
    const band = d === 0 ? 0 : elevation >= 0.64 || (d >= 2 && patch > 0.6) ? 2 : 1;
    // A shared terrain field makes forest, rock and sand appear in patches.
    let asset = pickWeighted(tiles[band], () => 0.82 * patch + 0.18 * rand());
    if (asset === 'grass-forest' && patch < 0.64) asset = patch > 0.48 ? 'grass' : 'dirt';
    if (asset === 'grass' && d > 0 && patch > 0.79) asset = 'grass-forest';
    if (asset === 'dirt-lumber' && patch < 0.69) asset = 'dirt';
    if (asset === 'sand-desert' && patch < 0.62) asset = 'sand';
    land.set(key(c.q, c.r), { ...c, asset, elevation, rot: Math.floor(rand() * 6) });
  }

  const { capital, streets, sideStreets, harborRoads, port } = buildCity(land, depth, lotCount);

  // 얕은 바다: 대륙을 한 겹 두르는 물 타일
  const landSet = new Set(cells.map((c) => key(c.q, c.r)));
  const shallow = new Map<string, { q: number; r: number }>();
  for (const c of cells) {
    for (const [dq, dr] of DIRS) {
      const k = key(c.q + dq, c.r + dr);
      if (!landSet.has(k)) shallow.set(k, { q: c.q + dq, r: c.r + dr });
    }
  }

  let maxR = 0;
  for (const c of cells) {
    const w = hexToWorld(c.q, c.r);
    maxR = Math.max(maxR, Math.hypot(w.x, w.z));
  }

  const finalLand = [...land.values()];
  limitTerrainDecorations(finalLand);
  return { land: finalLand, shallow: [...shallow.values()], capital, streets, sideStreets, harborRoads, port, radius: maxR + 0.6, landSet };
}

/**
 * 프로젝트 크기 → 땅 칸 수. 작은 프로젝트는 섬, 큰 프로젝트는 대륙이 되도록
 * 파일 수에 거의 비례해 커지다가(80개까지) 그 뒤로는 제곱근으로 완만하게.
 */
export function continentTargetCells(fileCount: number, categoryCount = 0): number {
  const f = Math.max(0, fileCount);
  const n = 18 + Math.min(f, 80) * 2.6 + Math.sqrt(Math.max(0, f - 80)) * 9;
  const gapAllowance = f < 7 * categoryCount ? 4.5 : 3;
  const urbanReserve = categoryCount > 1 ? Math.ceil((Math.ceil(f / 3) + gapAllowance * categoryCount) / 0.48) : 0;
  return Math.round(Math.min(1500, Math.max(n, urbanReserve)));
}

/**
 * 화면 비율 → 지도 비율 단계. 세계지도와 Code World(이웃 대륙 실루엣)가 같은 값을 써야
 * 대륙 배치가 두 화면에서 똑같다. 단계로 끊어 창 크기를 조금 바꿀 때마다 지도가 다시 생기지 않게 한다.
 */
export function mapAspectBucket(width: number, height: number): number {
  const a = width / Math.max(1, height);
  return a < 0.9 ? 0.6 : a < 1.3 ? 1.1 : 1.8;
}

/** 기본 지도 가로:세로 (넓은 화면) — 실제로는 화면 비율에 맞춰 받는다 */
const DEFAULT_MAP_ASPECT = 1.75;
/** 지도 사각형 안에서 땅이 차지하는 비율 (나머지는 해협 · 바다) */
const LAND_FRACTION = 0.48;
/** 서로 다른 대륙 사이에 비워 둘 칸 수 */
const STRAIT = 4;
/** 본부 섬 주변 비워 둘 반경 (칸) */
const HQ_CLEAR = 7;

const hexDist = (aq: number, ar: number, bq: number, br: number) => {
  const dq = aq - bq;
  const dr = ar - br;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
};

const STRAIT_OFFSETS = Array.from({ length: STRAIT * 2 + 1 }, (_, i) => i - STRAIT)
  .flatMap((dq, _, values) => values.filter((dr) => hexDist(dq, dr, 0, 0) <= STRAIT).map((dr) => [dq, dr] as const));

/**
 * 전체 지도 배치: 화면 비율의 사각형 바다 위에 모든 대륙을 동시에 키워 꽉 채운다.
 * - 씨앗: 큰 대륙부터, 이미 놓인 씨앗과 (크기 고려) 가장 멀리 떨어진 자리
 * - 성장: 목표 대비 가장 덜 자란 대륙이 한 칸씩 (씨앗 쪽으로 뭉치되 잡음으로 해안선이 들쭉날쭉)
 * - 다른 대륙 칸과 STRAIT 칸 이상 떨어져야 하므로 사이에 좁은 해협이 생긴다
 * 본부 섬은 가운데 작은 섬으로 고정.
 */
export function buildWorldMapLayout(planets: SolarPlanetRenderModel[], screenAspect = DEFAULT_MAP_ASPECT): WorldMapLayout {
  // 비스듬히 내려다보면 세로가 줄어 보이므로 화면보다 살짝 세로로 긴 지도를 만든다
  const MAP_ASPECT = Math.min(2.1, Math.max(0.5, screenAspect * 0.92));
  const ranked = [...planets].sort(
    (a, b) => a.summary.orbitIndex - b.summary.orbitIndex || a.summary.projectId.localeCompare(b.summary.projectId),
  );

  // 본부 섬 (작은 육각 섬 7칸)
  const hqCells = [{ q: 0, r: 0 }, ...DIRS.map(([q, r]) => ({ q, r }))];
  const hqSet = new Set(hqCells.map((c) => key(c.q, c.r)));
  const hqLand: PlacedTile[] = hqCells.map((c, i) => ({
    ...c,
    ...hexToWorld(c.q, c.r),
    // 사무실 단지 잔디밭, 부두 쪽(남쪽) 한 칸만 모래사장
    asset: i === 6 ? 'sand' : 'grass',
    rot: i % 6,
  }));

  // 지도 사각형 (월드 좌표, 원점 중심)
  const targets = ranked.map((m) => continentTargetCells(m.summary.fileCount, m.summary.countryCount));
  const totalLand = targets.reduce((s, n) => s + n, 0) + hqCells.length;
  const cellArea = SQRT3_2; // 육각 한 칸 넓이 (가로 1 × 행 간격 0.866)
  const area = (totalLand / LAND_FRACTION) * cellArea;
  let halfW = Math.max(8, Math.sqrt(area * MAP_ASPECT) / 2);
  let halfH = Math.max(5, halfW / MAP_ASPECT);
  const inRect = (q: number, r: number, pad = 0) => {
    const w = hexToWorld(q, r);
    return Math.abs(w.x) <= halfW - pad && Math.abs(w.z) <= halfH - pad;
  };

  // 씨앗 배치 (결정적 난수: 프로젝트 구성으로 시드)
  const layoutRand = mulberry32(hashString(ranked.map((m) => m.summary.projectId).join('|')) ^ 0x9e3779b9);
  const order = ranked.map((_, i) => i).sort((a, b) => targets[b]! - targets[a]!);
  const seeds: Array<{ q: number; r: number }> = new Array(ranked.length);
  const placedSeeds: Array<{ x: number; z: number; rad: number }> = [{ x: 0, z: 0, rad: HQ_CLEAR + 1 }];
  for (const i of order) {
    const rad = Math.sqrt((targets[i]! * cellArea) / Math.PI);
    let best = { x: 0, z: 0 };
    let bestScore = -Infinity;
    for (let k = 0; k < 80; k += 1) {
      const pad = Math.min(rad * 0.7, Math.min(halfW, halfH) * 0.6);
      const x = (layoutRand() * 2 - 1) * (halfW - pad);
      const z = (layoutRand() * 2 - 1) * (halfH - pad);
      // 다른 씨앗과의 여유 (반경 합 대비 거리) 중 가장 빠듯한 값을 최대화
      let score = Infinity;
      for (const p of placedSeeds) score = Math.min(score, Math.hypot(p.x - x, p.z - z) / (p.rad + rad));
      if (score > bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
    placedSeeds.push({ x: best.x, z: best.z, rad });
    seeds[i] = worldToHex(best.x, best.z);
  }

  // 동시 성장
  const owner = new Map<string, number>(); // 칸 → 대륙 인덱스
  const cellsOf: Array<Array<{ q: number; r: number }>> = ranked.map(() => []);
  const noise = new Map<string, number>();
  const noiseOf = (q: number, r: number) => {
    const k = key(q, r);
    let v = noise.get(k);
    if (v === undefined) {
      v = layoutRand();
      noise.set(k, v);
    }
    return v;
  };
  const blocked = (q: number, r: number, self: number) => {
    // 사각형 경계는 바깥 2칸까지 허용 (곧은 해안선 방지), 대신 점수에서 감점
    if (!inRect(q, r, -2)) return true;
    if (hexDist(q, r, 0, 0) <= HQ_CLEAR) return true;
    const o = owner.get(key(q, r));
    if (o !== undefined) return true;
    // 다른 대륙과 해협 유지
    for (const [dq, dr] of STRAIT_OFFSETS) {
      const n = owner.get(key(q + dq, r + dr));
      if (n !== undefined && n !== self) return true;
    }
    return false;
  };
  const stretch = ranked.map(() => ({ angle: layoutRand() * Math.PI, k: 0.15 + layoutRand() * 0.45 }));
  const cityFootprint = (q: number, r: number, i: number) => {
    if (blocked(q, r, i)) return [];
    const neighbors = DIRS.map(([dq, dr]) => ({ q: q + dq, r: r + dr }))
      .filter((cell) => !blocked(cell.q, cell.r, i));
    if (neighbors.length < 2) return [];
    return [{ q, r }, ...neighbors.slice(0, 2)];
  };
  seeds.forEach((s, i) => {
    // Reserve a connected three-tile site for the port, quay and plaza before islands grow.
    let footprint = cityFootprint(s.q, s.r, i);
    for (let ring = 1; !footprint.length; ring += 1) {
      if (ring > halfW + halfH) {
        halfW += STRAIT + 1;
        halfH += STRAIT + 1;
      }
      for (let q = -ring; q <= ring && !footprint.length; q += 1) {
        for (let r = -ring; r <= ring && !footprint.length; r += 1) {
          if (hexDist(q, r, 0, 0) === ring) footprint = cityFootprint(s.q + q, s.r + r, i);
        }
      }
    }
    seeds[i] = footprint[0]!;
    for (const cell of footprint) owner.set(key(cell.q, cell.r), i);
    cellsOf[i]!.push(...footprint);
  });
  const done = ranked.map(() => false);
  for (let guard = 0; guard < totalLand * 4; guard += 1) {
    let pick = -1;
    let pickRatio = Infinity;
    for (let i = 0; i < ranked.length; i += 1) {
      if (done[i]) continue;
      const ratio = cellsOf[i]!.length / targets[i]!;
      if (ratio >= 1) {
        done[i] = true;
        continue;
      }
      if (ratio < pickRatio) {
        pickRatio = ratio;
        pick = i;
      }
    }
    if (pick < 0) break;
    const seed = hexToWorld(seeds[pick]!.q, seeds[pick]!.r);
    const st = stretch[pick]!;
    let best: { q: number; r: number } | null = null;
    let bestScore = Infinity;
    const visited = new Set<string>();
    for (const c of cellsOf[pick]!) {
      for (const [dq, dr] of DIRS) {
        const q = c.q + dq;
        const r = c.r + dr;
        const k = key(q, r);
        if (visited.has(k)) continue;
        visited.add(k);
        if (blocked(q, r, pick)) continue;
        const w = hexToWorld(q, r);
        const dx = w.x - seed.x;
        const dz = w.z - seed.z;
        const along = dx * Math.cos(st.angle) + dz * Math.sin(st.angle);
        const across = -dx * Math.sin(st.angle) + dz * Math.cos(st.angle);
        const d = Math.hypot(along * (1 - st.k * 0.5), across * (1 + st.k));
        let neighbors = 0;
        for (const [eq, er] of DIRS) if (owner.get(key(q + eq, r + er)) === pick) neighbors += 1;
        // 사각형 밖으로 나간 만큼 감점 → 지도 가장자리는 부드럽게 둥글어진다
        const outX = Math.max(0, Math.abs(w.x) - (halfW - 1.5));
        const outZ = Math.max(0, Math.abs(w.z) - (halfH - 1.5));
        const score = d - neighbors * 0.6 + noiseOf(q, r) * 3.4 + (outX + outZ) * 2.2;
        if (score < bestScore) {
          bestScore = score;
          best = { q, r };
        }
      }
    }
    if (!best) {
      done[pick] = true;
      continue;
    }
    owner.set(key(best.q, best.r), pick);
    cellsOf[pick]!.push(best);
  }

  // 대륙 꾸미기 (지형 · 도시 · 항구) — 씨앗 기준 로컬 좌표로 넘겼다가 되돌린다
  const continents: ContinentModel[] = [];
  const allLand = new Set<string>([...hqSet, ...owner.keys()]);
  const shallowAll = new Map<string, { q: number; r: number }>();
  ranked.forEach((model, i) => {
    const seed = seeds[i]!;
    const local = buildContinentLocal(
      model,
      cellsOf[i]!.map((c) => ({ q: c.q - seed.q, r: c.r - seed.r })),
    );
    const toWorld = (q: number, r: number) => ({ q: q + seed.q, r: r + seed.r, ...hexToWorld(q + seed.q, r + seed.r) });
    const toWorldStreet = ({ from, to }: LocalStreet) => ({
      from: { ...toWorld(from.q, from.r), elevation: from.elevation },
      to: { ...toWorld(to.q, to.r), elevation: to.elevation },
    });
    const land: PlacedTile[] = local.land.map((t) => ({ ...t, ...toWorld(t.q, t.r) }));
    for (const tile of land) allLand.add(key(tile.q, tile.r));
    for (const t of local.shallow) {
      const w = toWorld(t.q, t.r);
      if (!allLand.has(key(w.q, w.r))) shallowAll.set(key(w.q, w.r), { q: w.q, r: w.r });
    }
    // 대륙 중심 = 칸 무게중심, 반경 = 가장 먼 칸
    let cx = 0;
    let cz = 0;
    for (const t of land) {
      cx += t.x;
      cz += t.z;
    }
    cx /= Math.max(1, land.length);
    cz /= Math.max(1, land.length);
    let radius = 0;
    let maxElevation = 0;
    for (const t of local.land) maxElevation = Math.max(maxElevation, t.elevation);
    for (const t of land) radius = Math.max(radius, Math.hypot(t.x - cx, t.z - cz));
    radius += 0.6;
    const cap = toWorld(local.capital.q, local.capital.r);
    const dock = toWorld(local.port.q, local.port.r);
    const port = { x: dock.x, z: dock.z, seaX: dock.x, seaZ: dock.z, facing: 0, city: toWorld(local.port.city.q, local.port.city.r) };
    continents.push({
      projectId: model.summary.projectId,
      model,
      centerX: cx,
      centerZ: cz,
      radius,
      land,
      shallows: [],
      capital: { x: cap.x, z: cap.z, elevation: local.capital.elevation },
      maxElevation,
      streets: local.streets.map(toWorldStreet),
      sideStreets: local.sideStreets.map(toWorldStreet),
      harborRoads: local.harborRoads.map(toWorldStreet),
      harbors: [],
      port,
      hqRoute: [],
    });
  });
  // 지도 바깥 테두리: 먼 해안선 띠. 군데군데(약 10곳) 바다 물길을 남겨 배가 드나든다
  const BORDER = 10;
  /** 지도(프로젝트 대륙들)와 테두리 땅 사이 바다 폭 */
  const BORDER_GAP = 5;
  const borderRand = mulberry32(hashString(ranked.map((m) => m.summary.projectId).join('|')) ^ 0x51ed2701);
  const ph = [borderRand() * 6.28, borderRand() * 6.28, borderRand() * 6.28];
  const borderLand: PlacedTile[] = [];
  const borderSet = new Set<string>();
  const channelCount = 10;
  const channelPhase = borderRand() * ((Math.PI * 2) / channelCount);
  {
    const reach = Math.ceil(Math.max(halfW, halfH) + BORDER_GAP + BORDER + 3);
    const rows = Math.ceil((halfH + BORDER_GAP + BORDER + 2) / SQRT3_2);
    for (let r = -rows; r <= rows; r += 1) {
      for (let q = -reach - Math.abs(r); q <= reach + Math.abs(r); q += 1) {
        const w = hexToWorld(q, r);
        const ox = Math.abs(w.x) - halfW;
        const oz = Math.abs(w.z) - halfH;
        const out = Math.max(ox, oz);
        if (out < BORDER_GAP || ox > BORDER_GAP + BORDER || oz > BORDER_GAP + BORDER) continue;
        // 물길: 지도 가운데에서 본 각도로 일정 간격마다 틈
        const ang = Math.atan2(w.z / halfH, w.x / halfW) + Math.PI;
        const slot = ((ang - channelPhase + Math.PI * 4) % ((Math.PI * 2) / channelCount)) / ((Math.PI * 2) / channelCount);
        if (slot < 0.2) continue;
        // 해안선 잡음: 안쪽 가장자리는 들쭉날쭉, 바깥으로 갈수록 땅
        const n = 0.5 + 0.25 * Math.sin(w.x * 0.45 + ph[0]!) * Math.cos(w.z * 0.5 + ph[1]!) + 0.25 * Math.sin((w.x + w.z) * 0.8 + ph[2]!);
        if (n + (out - BORDER_GAP) * 0.22 < 0.62) continue;
        // 대륙 · 본부 근처 2칸은 비워 둔다
        let near = false;
        for (let dq = -2; dq <= 2 && !near; dq += 1) {
          for (let dr = -2; dr <= 2 && !near; dr += 1) {
            if (Math.abs(dq + dr) > 2) continue;
            if (allLand.has(key(q + dq, r + dr))) near = true;
          }
        }
        if (near) continue;
        const depthIn = out - BORDER_GAP;
        const asset: HexTileName = depthIn < 0.9 ? 'sand' : n > 0.74 && depthIn > 3 ? 'stone-mountain' : n > 0.58 ? 'grass-forest' : 'grass';
        const elevation = asset === 'sand' ? 0 : asset === 'stone-mountain' ? 0.32 + Math.min(0.32, (depthIn - 3) * 0.06) : depthIn > 2.5 ? 0.16 : 0;
        borderLand.push({ q, r, x: w.x, z: w.z, asset, rot: Math.floor(borderRand() * 6), elevation });
        borderSet.add(key(q, r));
      }
    }
  }
  limitTerrainDecorations(borderLand);
  for (const k of borderSet) allLand.add(k);
  const borderShallowMap = new Map<string, { q: number; r: number }>();
  for (const t of borderLand) {
    for (const [dq, dr] of DIRS) {
      const k = key(t.q + dq, t.r + dr);
      if (!allLand.has(k)) borderShallowMap.set(k, { q: t.q + dq, r: t.r + dr });
    }
  }

  // 작업 배 항로: 본부 부두 앞바다에서 한 번의 너비 우선 탐색으로 모든 대륙 해안까지
  {
    const start = { q: 0, r: 2 };
    const dist = new Map<string, number>([[key(start.q, start.r), 0]]);
    const prev = new Map<string, string | null>([[key(start.q, start.r), null]]);
    const queue: Array<{ q: number; r: number }> = [start];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const d = dist.get(key(cur.q, cur.r))!;
      for (const [dq, dr] of DIRS) {
        const q = cur.q + dq;
        const r = cur.r + dr;
        const k = key(q, r);
        if (dist.has(k) || allLand.has(k)) continue;
        const w = hexToWorld(q, r);
        if (Math.abs(w.x) > halfW + 3 || Math.abs(w.z) > halfH + 3) continue;
        dist.set(k, d + 1);
        prev.set(k, key(cur.q, cur.r));
        queue.push({ q, r });
      }
    }
    for (const c of continents) {
      const portHex = worldToHex(c.port.x, c.port.z);
      let berth: { q: number; r: number; score: number } | undefined;
      for (const [dq, dr] of DIRS) {
        const q = portHex.q + dq;
        const r = portHex.r + dr;
        const score = dist.get(key(q, r));
        if (score === undefined || (berth && berth.score <= score)) continue;
        berth = { q, r, score };
      }
      if (!berth) continue;
      const { x, z } = hexToWorld(berth.q, berth.r);
      c.port.seaX = x;
      c.port.seaZ = z;
      c.port.facing = Math.atan2(z - c.port.z, x - c.port.x);
      c.harbors = c.model.satellites.map((sat) => ({ ...c.port, satId: sat.id, route: [] }));
      const path: Array<{ x: number; z: number }> = [];
      for (let k: string | null = key(berth.q, berth.r); k; k = prev.get(k) ?? null) {
        const [q, r] = k.split(',').map(Number) as [number, number];
        path.push(hexToWorld(q, r));
      }
      c.hqRoute = path.reverse();
    }

  }

  // 항구 뱃길: 항구 앞바다 칸에서 육지를 피해 지도 밖까지 너비 우선 탐색
  // 목표: 테두리 땅 너머 먼바다 (물길을 지나야 닿는다)
  const outside = (q: number, r: number) => {
    const w = hexToWorld(q, r);
    return Math.abs(w.x) > halfW + BORDER_GAP + BORDER + 0.6 || Math.abs(w.z) > halfH + BORDER_GAP + BORDER + 0.6;
  };
  const tooFar = (q: number, r: number) => {
    const w = hexToWorld(q, r);
    return Math.abs(w.x) > halfW + BORDER_GAP + BORDER + 2.5 || Math.abs(w.z) > halfH + BORDER_GAP + BORDER + 2.5;
  };
  for (const c of continents) {
    const h = c.harbors[0];
    if (!h) continue;
    const start = worldToHex(h.seaX, h.seaZ);
    const prev = new Map<string, string | null>([[key(start.q, start.r), null]]);
    const queue: Array<{ q: number; r: number }> = [start];
    let goal: { q: number; r: number } | null = null;
    // 항구가 바라보는 쪽 이웃을 먼저 살펴 뱃길이 바다 쪽으로 곧게 나가게
    const dirs = [...DIRS].sort((a, b) => {
      const wa = hexToWorld(a[0], a[1]);
      const wb = hexToWorld(b[0], b[1]);
      const fa = Math.cos(h.facing) * wa.x + Math.sin(h.facing) * wa.z;
      const fb = Math.cos(h.facing) * wb.x + Math.sin(h.facing) * wb.z;
      return fb - fa;
    });
    while (queue.length > 0 && !goal) {
      const cur = queue.shift()!;
      for (const [dq, dr] of dirs) {
        const q = cur.q + dq;
        const r = cur.r + dr;
        const k = key(q, r);
        if (prev.has(k) || allLand.has(k) || tooFar(q, r)) continue;
        prev.set(k, key(cur.q, cur.r));
        if (outside(q, r)) {
          goal = { q, r };
          break;
        }
        queue.push({ q, r });
      }
    }
    if (!goal) continue;
    const path: Array<{ x: number; z: number }> = [];
    let k: string | null = key(goal.q, goal.r);
    while (k) {
      const [q, r] = k.split(',').map(Number) as [number, number];
      path.push(hexToWorld(q, r));
      k = prev.get(k) ?? null;
    }
    path.reverse();
    for (const harbor of c.harbors) harbor.route = path;
  }

  // 얕은 바다는 대륙끼리 공유 (해협이 얕은 물길로 이어진다) — 첫 대륙에 몰아 담는다
  const sharedShallows: PlacedTile[] = [...shallowAll.values()].map((c) => ({ ...c, ...hexToWorld(c.q, c.r), asset: 'water', rot: 0 }));
  const hqShallowMap = new Map<string, { q: number; r: number }>();
  for (const c of hqCells) {
    for (const [dq, dr] of DIRS) {
      const k = key(c.q + dq, c.r + dr);
      if (!hqSet.has(k)) hqShallowMap.set(k, { q: c.q + dq, r: c.r + dr });
    }
  }

  // 남은 바다에 드문드문 작은 섬 · 암초
  const occupied = new Set<string>([...allLand, ...shallowAll.keys(), ...hqShallowMap.keys(), ...borderShallowMap.keys()]);
  for (const continent of continents) {
    for (const route of [continent.hqRoute, ...continent.harbors.map((harbor) => harbor.route)]) {
      for (const point of route) {
        const { q, r } = worldToHex(point.x, point.z);
        occupied.add(key(q, r));
      }
    }
  }
  const seaDecor: PlacedTile[] = [];
  for (let i = 0; i < Math.round(Math.sqrt(totalLand) * 1.2); i += 1) {
    const x = (layoutRand() * 2 - 1) * (halfW - 1);
    const z = (layoutRand() * 2 - 1) * (halfH - 1);
    const h = worldToHex(x, z);
    let clear = true;
    for (const [dq, dr] of [[0, 0] as const, ...DIRS]) if (occupied.has(key(h.q + dq, h.r + dr))) clear = false;
    if (!clear) continue;
    occupied.add(key(h.q, h.r));
    seaDecor.push({ q: h.q, r: h.r, ...hexToWorld(h.q, h.r), asset: layoutRand() < 0.45 ? 'water-island' : 'water-rocks', rot: Math.floor(layoutRand() * 6) });
  }

  const bounds = { minX: -halfW - 0.6, maxX: halfW + 0.6, minZ: -halfH - 0.6, maxZ: halfH + 0.6 };
  const extent = Math.hypot(halfW, halfH);
  const hqDockCell = hexToWorld(0, 2);
  return {
    continents,
    sharedShallows,
    hqLand,
    hqShallows: [...hqShallowMap.values()].map((c) => ({ ...c, ...hexToWorld(c.q, c.r), asset: 'water', rot: 0 })),
    hqDock: { x: hqDockCell.x, z: hqDockCell.z + 0.3 },
    seaDecor,
    borderLand,
    borderShallows: [...borderShallowMap.entries()]
      .filter(([k]) => !shallowAll.has(k) && !hqShallowMap.has(k))
      .map(([, c]) => ({ ...c, ...hexToWorld(c.q, c.r), asset: 'water' as const, rot: 0 })),
    extent,
    bounds,
  };
}
