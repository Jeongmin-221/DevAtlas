import type { CelestialArchetype, SolarPlanetRenderModel } from '../solar-system/solar-model';
import type { HexAssetName, HexBuildingName, HexTileName } from './map-assets';

/**
 * 3D 테이블 세계지도 배치 모델 (순수 계산 — Three.js 없음).
 * 모든 대륙은 하나의 전역 육각 격자(뾰족한 위쪽, 가로 1) 위에 놓인다.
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
  capital: { x: number; z: number };
  harbors: HarborModel[];
  /** 본부 배가 들어오는 기본 정박 지점 (본부 쪽 해안 바깥) */
  dock: { x: number; z: number };
}

export interface WorldMapLayout {
  continents: ContinentModel[];
  /** 본부 섬 타일 */
  hqLand: PlacedTile[];
  hqShallows: PlacedTile[];
  /** 본부 부두 (배 출발·귀환 지점) */
  hqDock: { x: number; z: number };
  /** 열린 바다 장식 타일 (작은 섬·암초) */
  seaDecor: PlacedTile[];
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

/** 파일 수 → 대륙 칸 수 (로그 증가, 빈 프로젝트도 작은 섬) */
export function continentCellCount(fileCount: number): number {
  const n = Math.round(10 + 8 * Math.log2(Math.max(0, fileCount) + 1));
  return Math.max(10, Math.min(110, n));
}

/** 시드 기반 유기적 대륙 모양: 중심에 가까울수록 잘 붙고 약간의 잡음으로 해안선이 들쭉날쭉 */
function growShape(count: number, rand: () => number): Array<{ q: number; r: number }> {
  const cells = new Map<string, { q: number; r: number }>();
  cells.set(key(0, 0), { q: 0, r: 0 });
  // 방향별 길쭉함 (대륙마다 다른 실루엣)
  const stretchAngle = rand() * Math.PI * 2;
  const stretch = 0.25 + rand() * 0.45;
  const noise = new Map<string, number>();
  const noiseOf = (q: number, r: number) => {
    const k = key(q, r);
    let v = noise.get(k);
    if (v === undefined) {
      v = rand();
      noise.set(k, v);
    }
    return v;
  };
  while (cells.size < count) {
    let best: { q: number; r: number } | null = null;
    let bestScore = Infinity;
    for (const c of cells.values()) {
      for (const [dq, dr] of DIRS) {
        const q = c.q + dq;
        const r = c.r + dr;
        if (cells.has(key(q, r))) continue;
        const { x, z } = hexToWorld(q, r);
        const along = x * Math.cos(stretchAngle) + z * Math.sin(stretchAngle);
        const across = -x * Math.sin(stretchAngle) + z * Math.cos(stretchAngle);
        const d = Math.hypot(along * (1 - stretch * 0.5), across * (1 + stretch));
        let neighbors = 0;
        for (const [eq, er] of DIRS) if (cells.has(key(q + eq, r + er))) neighbors += 1;
        // 이웃이 많은 칸(만입부)을 먼저 메워 구멍 없는 덩어리를 만들고, 잡음으로 반도를 만든다
        const score = d - neighbors * 0.55 + noiseOf(q, r) * 1.6;
        if (score < bestScore) {
          bestScore = score;
          best = { q, r };
        }
      }
    }
    if (!best) break;
    cells.set(key(best.q, best.r), best);
  }
  return [...cells.values()];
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

const TOWN_BUILDINGS: Array<[HexBuildingName, number]> = [
  ['building-village', 5],
  ['building-house', 4],
  ['building-market', 2],
  ['building-farm', 3],
  ['building-mill', 2],
  ['building-sheep', 2],
  ['building-cabin', 2],
  ['building-tower', 1],
  ['building-archery', 1],
  ['building-wizard-tower', 1],
];

/** 프로젝트 하나 = 대륙 하나 (원점 기준 로컬 배치; 이후 전역 격자로 옮긴다) */
function buildContinentLocal(model: SolarPlanetRenderModel) {
  const seed = (model.summary.planetSeed ^ hashString(model.summary.projectId)) >>> 0;
  const rand = mulberry32(seed);
  const count = continentCellCount(model.summary.fileCount);
  const cells = growShape(count, rand);
  const depth = depthMap(cells);
  const tiles = BIOME_TILES[model.biome.archetype];

  // 도시 수: 문명 단계 + 도시(코드 폴더) 수, 대륙 크기에 비례해 상한
  const tier = model.civilizationTier;
  const towns = Math.min(
    Math.floor(count * 0.32),
    tier === 0 ? 1 : 1 + tier * 2 + Math.round(Math.log2(model.summary.cityCount + 1) * 1.4),
  );

  const land = new Map<string, { q: number; r: number; asset: HexAssetName; rot: number }>();
  for (const c of cells) {
    const d = depth.get(key(c.q, c.r)) ?? 0;
    const band = d === 0 ? 0 : d === 1 || count < 20 ? 1 : 2;
    land.set(key(c.q, c.r), { q: c.q, r: c.r, asset: pickWeighted(tiles[band], rand), rot: Math.floor(rand() * 6) });
  }

  // 수도: 가장 깊은 칸 중 중심에 가까운 곳
  const capitalCell = [...cells].sort((a, b) => {
    const da = depth.get(key(a.q, a.r)) ?? 0;
    const db = depth.get(key(b.q, b.r)) ?? 0;
    if (db !== da) return db - da;
    const wa = hexToWorld(a.q, a.r);
    const wb = hexToWorld(b.q, b.r);
    return Math.hypot(wa.x, wa.z) - Math.hypot(wb.x, wb.z);
  })[0]!;
  land.get(key(capitalCell.q, capitalCell.r))!.asset = tier >= 2 ? 'building-castle' : 'building-village';

  // 도시: 수도 주변부터 산이 아닌 내륙 칸에 흩어 배치 (서로 붙지 않게)
  const townCells: string[] = [key(capitalCell.q, capitalCell.r)];
  const candidates = cells
    .filter((c) => (depth.get(key(c.q, c.r)) ?? 0) >= 1 || count < 16)
    .filter((c) => !land.get(key(c.q, c.r))!.asset.startsWith('stone-mountain'))
    .map((c) => ({ c, s: rand() }))
    .sort((a, b) => a.s - b.s)
    .map((x) => x.c);
  for (const c of candidates) {
    if (townCells.length >= towns) break;
    const k = key(c.q, c.r);
    if (townCells.includes(k)) continue;
    const touching = DIRS.some(([dq, dr]) => townCells.includes(key(c.q + dq, c.r + dr)));
    if (touching && rand() < 0.7) continue;
    const near = cells.some(
      (o) => land.get(key(o.q, o.r))!.asset === 'stone-mountain' && Math.abs(o.q - c.q) + Math.abs(o.r - c.r) <= 2,
    );
    land.get(k)!.asset = near && rand() < 0.5 ? (rand() < 0.5 ? 'building-mine' : 'building-smelter') : pickWeighted(TOWN_BUILDINGS, rand);
    townCells.push(k);
  }

  // 얕은 바다: 대륙을 한 겹 두르는 물 타일
  const landSet = new Set(cells.map((c) => key(c.q, c.r)));
  const shallow = new Map<string, { q: number; r: number }>();
  for (const c of cells) {
    for (const [dq, dr] of DIRS) {
      const k = key(c.q + dq, c.r + dr);
      if (!landSet.has(k)) shallow.set(k, { q: c.q + dq, r: c.r + dr });
    }
  }

  // 항구(외부 서비스): 해안 칸 중 서로 멀리 떨어진 방향으로
  const coast = cells.filter((c) => depth.get(key(c.q, c.r)) === 0 && !townCells.includes(key(c.q, c.r)));
  const harbors: Array<{ satId: string; q: number; r: number; facing: number; seaQ: number; seaR: number }> = [];
  const sats = model.satellites;
  sats.forEach((sat, i) => {
    const want = (i / Math.max(1, sats.length)) * Math.PI * 2 + rand() * 0.6;
    let best: (typeof coast)[number] | null = null;
    let bestScore = Infinity;
    for (const c of coast) {
      if (harbors.some((h) => h.q === c.q && h.r === c.r)) continue;
      const w = hexToWorld(c.q, c.r);
      const a = Math.atan2(w.z, w.x);
      let diff = Math.abs(a - want) % (Math.PI * 2);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      const crowd = harbors.reduce((s, h) => s + (Math.abs(h.q - c.q) + Math.abs(h.r - c.r) < 3 ? 2 : 0), 0);
      const score = diff + crowd;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (!best) return;
    // 바다 쪽 이웃 중 중심에서 가장 먼 방향
    const bw = hexToWorld(best.q, best.r);
    let sea = { q: best.q, r: best.r };
    let seaD = -1;
    for (const [dq, dr] of DIRS) {
      if (landSet.has(key(best.q + dq, best.r + dr))) continue;
      const w = hexToWorld(best.q + dq, best.r + dr);
      const d = Math.hypot(w.x, w.z);
      if (d > seaD) {
        seaD = d;
        sea = { q: best.q + dq, r: best.r + dr };
      }
    }
    const sw = hexToWorld(sea.q, sea.r);
    harbors.push({ satId: sat.id, q: best.q, r: best.r, facing: Math.atan2(sw.z - bw.z, sw.x - bw.x), seaQ: sea.q, seaR: sea.r });
    land.get(key(best.q, best.r))!.asset = 'building-port';
  });

  let maxR = 0;
  for (const c of cells) {
    const w = hexToWorld(c.q, c.r);
    maxR = Math.max(maxR, Math.hypot(w.x, w.z));
  }

  return { land: [...land.values()], shallow: [...shallow.values()], capitalCell, harbors, radius: maxR + 0.6, landSet };
}

/**
 * 전체 지도 배치: 본부 섬을 중앙에 두고, 궤도 순서대로 황금각 나선을 따라
 * 대륙끼리 바다 너비(gap)만큼 띄워 놓는다.
 */
export function buildWorldMapLayout(planets: SolarPlanetRenderModel[]): WorldMapLayout {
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
  const hqShallowMap = new Map<string, { q: number; r: number }>();
  for (const c of hqCells) {
    for (const [dq, dr] of DIRS) {
      const k = key(c.q + dq, c.r + dr);
      if (!hqSet.has(k)) hqShallowMap.set(k, { q: c.q + dq, r: c.r + dr });
    }
  }
  const hqRadius = 2.2;

  const placed: Array<{ x: number; z: number; r: number }> = [{ x: 0, z: 0, r: hqRadius }];
  const occupied = new Set<string>([...hqSet, ...hqShallowMap.keys()]);
  const continents: ContinentModel[] = [];
  const GAP = 1.6;
  const golden = Math.PI * (3 - Math.sqrt(5));

  ranked.forEach((model, i) => {
    const local = buildContinentLocal(model);
    const baseAngle = i * golden + 0.4;
    let chosen: { q: number; r: number } | null = null;
    // 바깥으로 조금씩 밀어내며 겹치지 않는 첫 자리
    for (let dist = hqRadius + local.radius + GAP; dist < 400 && !chosen; dist += 0.8) {
      for (let k = 0; k < 6 && !chosen; k += 1) {
        const a = baseAngle + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * 0.35;
        const cx = Math.cos(a) * dist;
        const cz = Math.sin(a) * dist;
        const h = worldToHex(cx, cz);
        const w = hexToWorld(h.q, h.r);
        if (placed.some((p) => Math.hypot(p.x - w.x, p.z - w.z) < p.r + local.radius + GAP)) continue;
        // 격자 단위로도 얕은 바다까지 겹치지 않는지 확인
        const clash = [...local.land, ...local.shallow].some((c) => occupied.has(key(c.q + h.q, c.r + h.r)));
        if (clash) continue;
        chosen = h;
      }
    }
    const off = chosen ?? { q: 0, r: 0 };
    const center = hexToWorld(off.q, off.r);
    placed.push({ x: center.x, z: center.z, r: local.radius });

    const toWorld = (q: number, r: number) => ({ q: q + off.q, r: r + off.r, ...hexToWorld(q + off.q, r + off.r) });
    const land: PlacedTile[] = local.land.map((t) => ({ ...toWorld(t.q, t.r), asset: t.asset, rot: t.rot }));
    const shallows: PlacedTile[] = local.shallow.map((t) => ({ ...toWorld(t.q, t.r), asset: 'water', rot: 0 }));
    for (const t of [...land, ...shallows]) occupied.add(key(t.q, t.r));

    const cap = toWorld(local.capitalCell.q, local.capitalCell.r);
    const harbors: HarborModel[] = local.harbors.map((h) => {
      const p = toWorld(h.q, h.r);
      const s = toWorld(h.seaQ, h.seaR);
      return { satId: h.satId, x: p.x, z: p.z, seaX: s.x, seaZ: s.z, facing: h.facing };
    });

    // 본부 방향 해안 바깥 정박 지점
    const toHq = Math.atan2(-center.z, -center.x);
    const dock = {
      x: center.x + Math.cos(toHq) * (local.radius + 0.4),
      z: center.z + Math.sin(toHq) * (local.radius + 0.4),
    };

    continents.push({
      projectId: model.summary.projectId,
      model,
      centerX: center.x,
      centerZ: center.z,
      radius: local.radius,
      land,
      shallows,
      capital: { x: cap.x, z: cap.z },
      harbors,
      dock,
    });
  });

  let extent = hqRadius + 2;
  for (const p of placed) extent = Math.max(extent, Math.hypot(p.x, p.z) + p.r);

  // 열린 바다 장식: 빈 칸에 드문드문 작은 섬·암초
  const rand = mulberry32(0x5eed + planets.length);
  const seaDecor: PlacedTile[] = [];
  const span = Math.ceil(extent + 3);
  for (let i = 0; i < Math.round(extent * 0.9); i += 1) {
    const x = (rand() * 2 - 1) * span;
    const z = (rand() * 2 - 1) * span;
    if (Math.hypot(x, z) > extent + 1.5) continue;
    const h = worldToHex(x, z);
    let clear = true;
    for (const [dq, dr] of [[0, 0] as const, ...DIRS]) if (occupied.has(key(h.q + dq, h.r + dr))) clear = false;
    if (!clear) continue;
    occupied.add(key(h.q, h.r));
    seaDecor.push({ q: h.q, r: h.r, ...hexToWorld(h.q, h.r), asset: rand() < 0.45 ? 'water-island' : 'water-rocks', rot: Math.floor(rand() * 6) });
  }

  const bounds = { minX: -3, maxX: 3, minZ: -3, maxZ: 3 };
  for (const c of continents) {
    bounds.minX = Math.min(bounds.minX, c.centerX - c.radius - 1);
    bounds.maxX = Math.max(bounds.maxX, c.centerX + c.radius + 1);
    bounds.minZ = Math.min(bounds.minZ, c.centerZ - c.radius - 1);
    bounds.maxZ = Math.max(bounds.maxZ, c.centerZ + c.radius + 1);
  }
  for (const t of seaDecor) {
    bounds.minX = Math.min(bounds.minX, t.x - 1);
    bounds.maxX = Math.max(bounds.maxX, t.x + 1);
    bounds.minZ = Math.min(bounds.minZ, t.z - 1);
    bounds.maxZ = Math.max(bounds.maxZ, t.z + 1);
  }

  const hqDockCell = hexToWorld(0, 2);
  return {
    bounds,
    continents,
    hqLand,
    hqShallows: [...hqShallowMap.values()].map((c) => ({ ...c, ...hexToWorld(c.q, c.r), asset: 'water', rot: 0 })),
    hqDock: { x: hqDockCell.x, z: hqDockCell.z + 0.3 },
    seaDecor,
    extent,
  };
}
