import { createTerrainClusterLimiter, SQUARE_NEIGHBORS } from '../terrain-clusters';
import * as THREE from 'three';
import type { CodeWorldModel, WorldCountry } from './world-model';
import type { TerrainPalette, WorldBiomeTheme } from './world-environment';
import type { LowPolyBatch } from './lowpoly-models';

/**
 * Code World 지형 생성기.
 *
 * 설계 원칙 (환경 아트 관점):
 *  1. 지형은 "도시 배치에서 파생"된다. 국가 = 원판이 아니라, 영속 저장된 도시 위치를 감싸는
 *     랜드마스(도시 블롭 + 도시 간 회랑 + 내륙 코어)에 노이즈 해안선을 입힌 하이트필드이다.
 *  2. 인프라가 먼저, 자연이 나중이다. 철도 회랑·도시 평탄지·공항 부지를 먼저 확보하고,
 *     산맥·호수·숲은 남는 "야생 지대"에만 생성한다 → 철도가 산을 뚫거나 도시가 산비탈에 걸리지 않는다.
 *  3. 지형 형태는 영속 세계(국가·도시 좌표)에만 의존한다. 엣지 필터나 재분석으로 코드 관계가
 *     바뀌어도 해안선·산맥은 흔들리지 않으며, 실제 관계가 있는 철도 구간만 그 위에 표시된다.
 */

export const SEA_LEVEL = -0.45;
export const CITY_GROUND_Y = 0.3;

export type GraphicsQuality = 'high' | 'low';

const QUALITY_STORAGE_KEY = 'devatlas.graphicsQuality';

/** 기기 성능 추정 (localStorage `devatlas.graphicsQuality` = high|low 로 수동 지정 가능) */
export function detectGraphicsQuality(): GraphicsQuality {
  try {
    const forced = window.localStorage?.getItem(QUALITY_STORAGE_KEY);
    if (forced === 'high' || forced === 'low') return forced;
  } catch {
    // localStorage 접근 불가 환경 무시
  }
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const smallScreen = Math.min(window.screen?.width ?? 1920, window.screen?.height ?? 1080) < 820;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if ((coarse && smallScreen) || (memory !== undefined && memory <= 4)) return 'low';
  return 'high';
}

// ─────────────────────────────────────────────────────────────── noise

function hash2(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function valueNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/** 0..1 범위 fBm (평균 0.5) */
function fbm(x: number, z: number, seed: number, octaves = 3): number {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * valueNoise(x * freq + o * 17.31, z * freq - o * 9.17, seed + o * 101);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ─────────────────────────────────────────────────────────────── geometry

interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  hw: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function makeSeg(ax: number, az: number, bx: number, bz: number, hw: number, pad: number): Seg {
  return {
    ax,
    az,
    bx,
    bz,
    hw,
    minX: Math.min(ax, bx) - pad,
    maxX: Math.max(ax, bx) + pad,
    minZ: Math.min(az, bz) - pad,
    maxZ: Math.max(az, bz) + pad,
  };
}

function segDist(s: Seg, x: number, z: number): number {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 1e-6 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t));
}

/** AABB 조기 배제를 거친 최소 거리 (cap 이상은 cap 반환) */
function minSegDist(segs: Seg[], x: number, z: number, cap: number): number {
  let best = cap;
  for (const s of segs) {
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    const d = segDist(s, x, z);
    if (d < best) best = d;
  }
  return best;
}

function polylineSegs(pts: Array<[number, number]>, hw: number, pad: number): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    out.push(makeSeg(a[0], a[1], b[0], b[1], hw, pad));
  }
  return out;
}

function chaikin(pts: Array<[number, number]>, rounds: number): Array<[number, number]> {
  let cur = pts;
  for (let r = 0; r < rounds; r += 1) {
    if (cur.length < 3) return cur;
    const next: Array<[number, number]> = [cur[0]!];
    for (let i = 0; i < cur.length - 1; i += 1) {
      const a = cur[i]!;
      const b = cur[i + 1]!;
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(cur[cur.length - 1]!);
    cur = next;
  }
  return cur;
}

function resample(pts: Array<[number, number]>, spacing: number): Array<[number, number]> {
  if (pts.length < 2) return pts;
  const out: Array<[number, number]> = [pts[0]!];
  let carry = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let d = spacing - carry;
    while (d <= len) {
      const t = d / len;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      d += spacing;
    }
    carry = len - (d - spacing);
  }
  const last = pts[pts.length - 1]!;
  const tail = out[out.length - 1]!;
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > spacing * 0.35) out.push(last);
  else out[out.length - 1] = last;
  return out;
}

// ─────────────────────────────────────────────────────────────── plan types

export interface CountryVariant {
  id: 'meadow' | 'highland' | 'golden' | 'autumn' | 'lakeland';
  hill: number;
  peak: number;
  forest: number;
  farmland: number;
  lakes: number;
  rivers: number;
  trees: 'mixed' | 'conifer' | 'broadleaf' | 'autumn';
  tint: string | null;
}

/** 국가마다 다른 환경 성격 (같은 행성 팔레트 안에서 변주) */
const COUNTRY_VARIANTS: CountryVariant[] = [
  { id: 'meadow', hill: 1.0, peak: 13, forest: 0.5, farmland: 1.0, lakes: 1.0, rivers: 1, trees: 'mixed', tint: null },
  { id: 'highland', hill: 1.35, peak: 19, forest: 0.62, farmland: 0.45, lakes: 0.7, rivers: 2, trees: 'conifer', tint: '#7fb184' },
  { id: 'golden', hill: 0.75, peak: 10, forest: 0.36, farmland: 1.3, lakes: 0.5, rivers: 1, trees: 'broadleaf', tint: '#c7c76c' },
  { id: 'autumn', hill: 1.1, peak: 15, forest: 0.66, farmland: 0.75, lakes: 0.85, rivers: 1, trees: 'autumn', tint: '#b6c164' },
  { id: 'lakeland', hill: 0.9, peak: 12, forest: 0.56, farmland: 0.65, lakes: 1.6, rivers: 2, trees: 'mixed', tint: '#74ba6d' },
];

export interface TerrainCityZone {
  id: string;
  x: number;
  z: number;
  r: number;
}

export interface RailLink {
  id: string;
  a: string;
  b: string;
  /** 정거장 A → 정거장 B 2D 중심선 (균일 간격) */
  pts: Array<[number, number]>;
  length: number;
}

export interface Landmark {
  x: number;
  z: number;
  yaw: number;
}

interface HeightGrid {
  minX: number;
  minZ: number;
  cell: number;
  nx: number;
  nz: number;
  h: Float32Array;
  e: Float32Array;
  /** 가장 가까운 도시 경계까지 거리 */
  de: Float32Array;
  /** 철도 회랑까지 거리 */
  dt: Float32Array;
  /** 산악 계수 0..1 */
  mt: Float32Array;
}

export interface CountryTerrain {
  key: string;
  index: number;
  seed: number;
  variant: CountryVariant;
  palette: TerrainPalette;
  cx: number;
  cz: number;
  radius: number;
  cities: TerrainCityZone[];
  stations: Map<string, Landmark>;
  links: RailLink[];
  airport: Landmark | null;
  harbor: Landmark | null;
  rivers: Array<Array<[number, number]>>;
  snowLine: number;
  grid: HeightGrid;
}

export interface WorldTerrainPlan {
  quality: GraphicsQuality;
  countries: CountryTerrain[];
  byKey: Map<string, CountryTerrain>;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  heightAt: (x: number, z: number) => number;
}

/** 지형 형태에 영향을 주는 영속 세계 요소만으로 만든 서명 (useMemo 키) */
export function terrainSignature(world: CodeWorldModel): string {
  return world.countries
    .map(
      (c) =>
        `${c.key}@${c.x.toFixed(1)},${c.z.toFixed(1)},${c.radius.toFixed(1)}#${c.seed ?? ''}[` +
        c.cities.map((ci) => `${ci.id}@${ci.worldX.toFixed(1)},${ci.worldZ.toFixed(1)},${ci.radius.toFixed(1)}`).join(';') +
        ']',
    )
    .join('|');
}

function tintPalette(base: TerrainPalette, tint: string | null, archetype: string): TerrainPalette {
  if (!tint || archetype !== 'terrestrial') return base;
  const t = new THREE.Color(tint);
  const mix = (hex: string, k: number) => `#${new THREE.Color(hex).lerp(t, k).getHexString()}`;
  return {
    ...base,
    grassLight: mix(base.grassLight, 0.22),
    grassMid: mix(base.grassMid, 0.22),
    grassDark: mix(base.grassDark, 0.18),
    meadow: mix(base.meadow, 0.18),
    cityLawn: mix(base.cityLawn, 0.15),
  };
}

// ─────────────────────────────────────────────────────────────── rail network

/**
 * 안정적인 잠재 철도망: 상대 근접 그래프(RNG) + 연결 보장 MST.
 * 도시 좌표에만 의존하므로 지형과 함께 영속적으로 안정적이다.
 * 실제로 렌더링되는 선로는 이 망 위에서 "실제 코드 관계가 있는 도시 쌍"의 최단 경로에 쓰인 구간뿐이다.
 */
function buildRailLinks(cities: TerrainCityZone[], seed: number): { links: RailLink[]; stations: Map<string, Landmark> } {
  const n = cities.length;
  const stations = new Map<string, Landmark>();
  if (n < 2) return { links: [], stations };

  const dist = (i: number, j: number) => Math.hypot(cities[i]!.x - cities[j]!.x, cities[i]!.z - cities[j]!.z);
  const blocked = (i: number, j: number) => {
    const a = cities[i]!;
    const b = cities[j]!;
    const seg = makeSeg(a.x, a.z, b.x, b.z, 0, 0);
    for (let k = 0; k < n; k += 1) {
      if (k === i || k === j) continue;
      const c = cities[k]!;
      if (segDist(seg, c.x, c.z) < c.r + 2) return true;
    }
    return false;
  };

  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const dij = dist(i, j);
      let rng = true;
      for (let k = 0; k < n && rng; k += 1) {
        if (k === i || k === j) continue;
        if (Math.max(dist(i, k), dist(j, k)) < dij) rng = false;
      }
      if (rng && !blocked(i, j)) pairs.push([i, j]);
    }
  }

  // 연결성 보장: 모든 쌍 거리 기준 크루스칼 MST 간선 추가
  const parent = cities.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  for (const [i, j] of pairs) parent[find(i)] = find(j);
  const all: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) all.push([dist(i, j), i, j]);
  all.sort((a, b) => a[0] - b[0]);
  for (const [, i, j] of all) {
    if (find(i) !== find(j)) {
      parent[find(i)] = find(j);
      pairs.push([i, j]);
    }
  }

  // 도시당 정거장 1개: 이웃 도시 평균 방향의 도시 외곽(도로망 바로 바깥)
  const neighbors = new Map<number, number[]>();
  for (const [i, j] of pairs) {
    neighbors.set(i, [...(neighbors.get(i) ?? []), j]);
    neighbors.set(j, [...(neighbors.get(j) ?? []), i]);
  }
  const stationPos = new Map<number, { x: number; z: number; ux: number; uz: number }>();
  for (const [i, nbs] of neighbors) {
    const c = cities[i]!;
    let ux = 0;
    let uz = 0;
    for (const j of nbs) {
      const d = dist(i, j) || 1;
      ux += (cities[j]!.x - c.x) / d;
      uz += (cities[j]!.z - c.z) / d;
    }
    let len = Math.hypot(ux, uz);
    if (len < 0.2) {
      const a = (hashStr(`${seed}:${c.id}`) % 360) * (Math.PI / 180);
      ux = Math.cos(a);
      uz = Math.sin(a);
      len = 1;
    }
    ux /= len;
    uz /= len;
    const sd = c.r - 4.2;
    const st = { x: c.x + ux * sd, z: c.z + uz * sd, ux, uz };
    stationPos.set(i, st);
    stations.set(c.id, { x: st.x, z: st.z, yaw: Math.atan2(ux, uz) });
  }

  const links: RailLink[] = [];
  for (const [i, j] of pairs) {
    const sa = stationPos.get(i)!;
    const sb = stationPos.get(j)!;
    const dx = sb.x - sa.x;
    const dz = sb.z - sa.z;
    const d = Math.hypot(dx, dz) || 1;
    const tax = sa.ux + (dx / d) * 0.9;
    const taz = sa.uz + (dz / d) * 0.9;
    const tbx = sb.ux - (dx / d) * 0.9;
    const tbz = sb.uz - (dz / d) * 0.9;
    const ta = Math.hypot(tax, taz) || 1;
    const tb = Math.hypot(tbx, tbz) || 1;
    const L = d * 0.34;
    const p1: [number, number] = [sa.x + (tax / ta) * L, sa.z + (taz / ta) * L];
    const p2: [number, number] = [sb.x + (tbx / tb) * L, sb.z + (tbz / tb) * L];

    let pts: Array<[number, number]> = [];
    const steps = Math.max(12, Math.round(d / 3));
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      const u = 1 - t;
      pts.push([
        u * u * u * sa.x + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * sb.x,
        u * u * u * sa.z + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * sb.z,
      ]);
    }
    // 장애물(다른 도시) 회피: 반경 밖으로 밀어낸 뒤 부드럽게
    for (let iter = 0; iter < 3; iter += 1) {
      for (let s = 1; s < pts.length - 1; s += 1) {
        const t = s / (pts.length - 1);
        const p = pts[s]!;
        for (let k = 0; k < n; k += 1) {
          if ((k === i && t < 0.2) || (k === j && t > 0.8)) continue;
          const c = cities[k]!;
          const cd = Math.hypot(p[0] - c.x, p[1] - c.z);
          const minD = c.r + 3;
          if (cd < minD && cd > 0.01) {
            p[0] = c.x + ((p[0] - c.x) / cd) * minD;
            p[1] = c.z + ((p[1] - c.z) / cd) * minD;
          }
        }
      }
      pts = chaikin(pts, 1);
    }
    pts = resample(pts, 1.6);
    let length = 0;
    for (let s = 0; s < pts.length - 1; s += 1) {
      length += Math.hypot(pts[s + 1]![0] - pts[s]![0], pts[s + 1]![1] - pts[s]![1]);
    }
    const a = cities[i]!.id;
    const b = cities[j]!.id;
    links.push({ id: `${a}<->${b}`, a, b, pts, length });
  }
  return { links, stations };
}

// ─────────────────────────────────────────────────────────────── country terrain

function buildCountryTerrain(
  country: WorldCountry,
  index: number,
  theme: WorldBiomeTheme,
  quality: GraphicsQuality,
  mapResolution: boolean,
): CountryTerrain {
  const seed = (country.seed ?? hashStr(country.key)) >>> 0;
  const variant = COUNTRY_VARIANTS[(index + (seed % 3)) % COUNTRY_VARIANTS.length]!;
  const palette = tintPalette(theme.terrain, variant.tint, theme.archetype);
  const cities: TerrainCityZone[] = country.cities.map((c) => ({ id: c.id, x: c.worldX, z: c.worldZ, r: c.radius }));
  const R = country.radius;
  const nSeed = seed % 100000;

  const { links, stations } = buildRailLinks(cities, nSeed);

  const landSegs: Seg[] = [];
  for (const l of links) landSegs.push(...polylineSegs(l.pts, 13, 14));
  const trackSegs: Seg[] = [];
  for (const l of links) trackSegs.push(...polylineSegs(l.pts, 0, 20));
  const coreR = cities.length === 0 ? R * 0.6 : cities.length >= 3 ? R * 0.42 : 0;
  // 소국(도시 1~2개)은 원형 섬이 되지 않도록 시드 방향의 곶(headland) 로브를 덧붙여 실루엣과 언덕 공간 확보
  const lobes: Array<{ x: number; z: number; r: number }> = [];
  if (cities.length <= 2 && cities.length > 0) {
    const main = cities[0]!;
    const a = (hashStr(`${nSeed}:lobe`) % 360) * (Math.PI / 180);
    lobes.push({ x: main.x + Math.cos(a) * (main.r + 9), z: main.z + Math.sin(a) * (main.r + 9), r: 15 });
    const a2 = a + 2.1 + (nSeed % 7) * 0.12;
    lobes.push({ x: main.x + Math.cos(a2) * (main.r + 2), z: main.z + Math.sin(a2) * (main.r + 2), r: 10 });
  }

  /** 해안 거리 근사 e(x,z): 양수 = 육지 내부 깊이 */
  const landE = (x: number, z: number, cityEdge: number, cityMargin: number): number => {
    let m = cityMargin;
    if (coreR > 0) m = Math.max(m, coreR - Math.hypot(x - country.x, z - country.z));
    for (const lb of lobes) m = Math.max(m, lb.r - Math.hypot(x - lb.x, z - lb.z));
    for (const s of landSegs) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      const v = s.hw - segDist(s, x, z);
      if (v > m) m = v;
    }
    const n = (fbm(x * 0.017, z * 0.017, nSeed + 11, 3) - 0.5) * 32 + (valueNoise(x * 0.07, z * 0.07, nSeed + 9) - 0.5) * 6;
    return Math.max(m + n, 8 - cityEdge);
  };

  const cityInfo = (x: number, z: number) => {
    let edge = 1e9;
    let margin = -1e9;
    for (const c of cities) {
      const d = Math.hypot(x - c.x, z - c.z);
      const ed = d - c.r;
      if (ed < edge) edge = ed;
      const mg = c.r + 14 - d;
      if (mg > margin) margin = mg;
    }
    return { edge, margin };
  };

  // 공항 부지: 도시·철도에서 떨어진 넓은 내륙 평지 (국가 간 비행 관계가 있을 때만 활주로 표시)
  let airport: Landmark | null = null;
  if (R >= 45) {
    const startA = (nSeed % 360) * (Math.PI / 180);
    outer: for (const rf of [0.5, 0.32, 0.66, 0.78]) {
      for (let s = 0; s < 24; s += 1) {
        const a = startA + (s / 24) * Math.PI * 2;
        const x = country.x + Math.cos(a) * R * rf;
        const z = country.z + Math.sin(a) * R * rf;
        const ci = cityInfo(x, z);
        if (ci.edge < 14) continue;
        if (minSegDist(trackSegs, x, z, 30) < 14) continue;
        if (landE(x, z, ci.edge, ci.margin) < 18) continue;
        airport = { x, z, yaw: a + Math.PI / 2 };
        break outer;
      }
    }
  }

  const wildMountain = (x: number, z: number) => {
    const regionN = fbm(x * 0.0105, z * 0.0105, nSeed + 77, 2);
    return smoothstep(0.47, 0.6, regionN);
  };

  const evalHeight = (
    x: number,
    z: number,
    out: { h: number; e: number; de: number; dt: number; mt: number },
  ) => {
    const ci = cityInfo(x, z);
    const e = landE(x, z, ci.edge, ci.margin);
    const dt = minSegDist(trackSegs, x, z, 40);
    out.e = e;
    out.de = ci.edge;
    out.dt = dt;
    out.mt = 0;
    if (e <= 0) {
      out.h = Math.max(SEA_LEVEL - 5, SEA_LEVEL - 0.18 + e * 0.16);
      return;
    }
    let h = SEA_LEVEL + 0.04 + smoothstep(0, 7, e) * 0.78;
    const inland = smoothstep(5, 34, e);
    const wild = smoothstep(5, 26, ci.edge);
    const trackClear = smoothstep(4, 18, dt);
    const hillN = fbm(x * 0.026, z * 0.026, nSeed + 21, 3);
    const hills = Math.max(0, hillN - 0.38) * 10 * variant.hill;
    h += inland * hills * (0.35 + 0.65 * wild) * (0.45 + 0.55 * trackClear);

    const region = wildMountain(x, z);
    let lakeBlock = 0;
    if (region > 0) {
      const ridgeN = fbm(x * 0.042, z * 0.042, nSeed + 5, 3);
      const ridge = 1 - Math.abs(ridgeN - 0.5) * 2.2;
      const mount = region * Math.max(0, ridge) ** 1.4 * wild * trackClear * smoothstep(8, 24, e);
      h += mount * variant.peak * 1.15;
      out.mt = mount;
      lakeBlock = region;
    }

    const lakeN = fbm(x * 0.021, z * 0.021, nSeed + 303, 2);
    const lakeT = 0.64 - (variant.lakes - 1) * 0.04;
    const lake =
      smoothstep(lakeT, lakeT + 0.045, lakeN) *
      smoothstep(12, 26, e) *
      smoothstep(10, 24, ci.edge) *
      smoothstep(9, 16, dt) *
      (1 - lakeBlock);
    if (lake > 0) h = lerp(h, SEA_LEVEL - 0.9, lake);

    if (airport) {
      const da = Math.hypot(x - airport.x, z - airport.z);
      const wa = 1 - smoothstep(7, 14, da);
      if (wa > 0) h = lerp(h, CITY_GROUND_Y, wa);
    }

    const cityW = 1 - smoothstep(1, 12, ci.edge);
    if (cityW > 0) h = lerp(h, CITY_GROUND_Y, cityW);
    out.h = h;
  };

  // 하이트필드 그리드
  const cell = mapResolution ? (quality === 'high' ? 3.9 : 5) : (quality === 'high' ? 2.6 : 3.4);
  const pad = 36;
  const minX = country.x - R - pad;
  const minZ = country.z - R - pad;
  const nx = Math.ceil((2 * (R + pad)) / cell) + 1;
  const nz = nx;
  const total = nx * nz;
  const grid: HeightGrid = {
    minX,
    minZ,
    cell,
    nx,
    nz,
    h: new Float32Array(total),
    e: new Float32Array(total),
    de: new Float32Array(total),
    dt: new Float32Array(total),
    mt: new Float32Array(total),
  };
  const tmp = { h: 0, e: 0, de: 0, dt: 0, mt: 0 };
  for (let j = 0; j < nz; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      evalHeight(minX + i * cell, minZ + j * cell, tmp);
      const k = j * nx + i;
      grid.h[k] = tmp.h;
      grid.e[k] = tmp.e;
      grid.de[k] = tmp.de;
      grid.dt[k] = tmp.dt;
      grid.mt[k] = tmp.mt;
    }
  }

  // 산괴(massif) 배치: 도시·철도·해안에서 가장 먼 "야생 지대"를 찾아 산맥을 세운다.
  // 무작위 노이즈에만 맡기면 도시가 촘촘한 국가에서 산이 사라지므로, 지도 블록아웃처럼 명시적으로 배치.
  const massifCount = R >= 120 ? 3 : R >= 70 ? 2 : 1;
  const massifScale = R >= 42 ? 1 : 0.6;
  if (massifCount > 0) {
    const candidates: Array<{ x: number; z: number; score: number }> = [];
    for (let j = 1; j < nz - 1; j += 2) {
      for (let i = 1; i < nx - 1; i += 2) {
        const k = j * nx + i;
        const score = Math.min(grid.de[k]!, grid.dt[k]! * 1.3, grid.e[k]! * 1.1);
        if (score > (R >= 42 ? 13 : 6) && grid.h[k]! > SEA_LEVEL + 0.3) {
          candidates.push({ x: minX + i * cell, z: minZ + j * cell, score });
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.x - b.x || a.z - b.z);
    const massifs: Array<{ x: number; z: number; r: number }> = [];
    for (const c of candidates) {
      if (massifs.length >= massifCount) break;
      const r = Math.min(44, Math.max(R >= 42 ? 14 : 10, c.score * 1.15));
      if (massifs.some((m) => Math.hypot(m.x - c.x, m.z - c.z) < (m.r + r) * 0.85)) continue;
      if (airport && Math.hypot(airport.x - c.x, airport.z - c.z) < r + 12) continue;
      massifs.push({ x: c.x, z: c.z, r });
    }
    for (const m of massifs) {
      const peak = variant.peak * massifScale * (0.85 + hash2(Math.round(m.x), Math.round(m.z), nSeed) * 0.4);
      // 산맥 주향(strike): 길게 늘어진 타원형 능선
      const strike = hash2(Math.round(m.z), Math.round(m.x), nSeed + 17) * Math.PI;
      const sc = Math.cos(strike);
      const ss = Math.sin(strike);
      const i0 = Math.max(0, Math.floor((m.x - m.r - minX) / cell));
      const i1 = Math.min(nx - 1, Math.ceil((m.x + m.r - minX) / cell));
      const j0 = Math.max(0, Math.floor((m.z - m.r - minZ) / cell));
      const j1 = Math.min(nz - 1, Math.ceil((m.z + m.r - minZ) / cell));
      for (let j = j0; j <= j1; j += 1) {
        for (let i = i0; i <= i1; i += 1) {
          const x = minX + i * cell;
          const z = minZ + j * cell;
          // 도메인 왜곡으로 원뿔형이 아닌 불규칙한 산괴 윤곽
          const wx = x + (fbm(x * 0.03, z * 0.03, nSeed + 41, 2) - 0.5) * m.r * 0.7;
          const wz = z + (fbm(x * 0.03, z * 0.03, nSeed + 43, 2) - 0.5) * m.r * 0.7;
          const lx = (wx - m.x) * sc + (wz - m.z) * ss;
          const lz = -(wx - m.x) * ss + (wz - m.z) * sc;
          const t = 1 - Math.hypot(lx * 0.8, lz * 1.45) / m.r;
          if (t <= 0) continue;
          const k = j * nx + i;
          if (grid.h[k]! < SEA_LEVEL + 0.1) continue;
          const ridgeN = fbm(x * 0.055, z * 0.055, nSeed + 5, 3);
          const ridge = 1 - Math.abs(ridgeN - 0.5) * 2;
          const shape = smoothstep(0, 1, t) ** 0.9;
          const gate = smoothstep(3, 12, grid.de[k]!) * smoothstep(3, 10, grid.dt[k]!) * smoothstep(4, 12, grid.e[k]!);
          const mount = shape * (0.5 + 0.5 * ridge) * gate;
          grid.h[k] = grid.h[k]! + mount * peak;
          grid.mt[k] = Math.max(grid.mt[k]!, mount);
        }
      }
    }
  }

  // 하천: 산기슭에서 해안 방향 + 내리막을 따라 흐르는 물길 (도시를 만나면 포기)
  const rivers: Array<Array<[number, number]>> = [];
  if (R >= 70 && variant.rivers > 0) {
    const sources: Array<{ x: number; z: number; h: number }> = [];
    for (let j = 2; j < nz - 2; j += 3) {
      for (let i = 2; i < nx - 2; i += 3) {
        const k = j * nx + i;
        const hv = grid.h[k]!;
        if (hv > 2.6 && hv < 7.5 && grid.mt[k]! > 0.1 && grid.de[k]! > 26 && grid.dt[k]! > 10) {
          sources.push({ x: minX + i * cell, z: minZ + j * cell, h: hv });
        }
      }
    }
    sources.sort((a, b) => b.h - a.h || a.x - b.x);
    const picked: typeof sources = [];
    for (const s of sources) {
      if (picked.length >= variant.rivers) break;
      if (picked.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < 60)) continue;
      picked.push(s);
    }
    for (const src of picked) {
      const path: Array<[number, number]> = [[src.x, src.z]];
      let px = src.x;
      let pz = src.z;
      let dx = 0;
      let dz = 0;
      let ok = false;
      for (let step = 0; step < 320; step += 1) {
        const g = 2;
        const ex = sampleGrid(grid, grid.e, px + g, pz) - sampleGrid(grid, grid.e, px - g, pz);
        const ez = sampleGrid(grid, grid.e, px, pz + g) - sampleGrid(grid, grid.e, px, pz - g);
        const hx = sampleGrid(grid, grid.h, px + g, pz) - sampleGrid(grid, grid.h, px - g, pz);
        const hz = sampleGrid(grid, grid.h, px, pz + g) - sampleGrid(grid, grid.h, px, pz - g);
        const el = Math.hypot(ex, ez) || 1;
        const hl = Math.hypot(hx, hz) || 1;
        let nx2 = (-ex / el) * 0.45 + (-hx / hl) * 0.3 + dx * 0.55;
        let nz2 = (-ez / el) * 0.45 + (-hz / hl) * 0.3 + dz * 0.55;
        const meander = (valueNoise(px * 0.06, pz * 0.06, nSeed + 919) - 0.5) * 0.9;
        nx2 += -nz2 * meander;
        nz2 += nx2 * meander;
        const nl = Math.hypot(nx2, nz2) || 1;
        dx = nx2 / nl;
        dz = nz2 / nl;
        px += dx * 1.8;
        pz += dz * 1.8;
        const ci = cityInfo(px, pz);
        if (ci.edge < 8) break;
        if (airport && Math.hypot(px - airport.x, pz - airport.z) < 16) break;
        path.push([px, pz]);
        if (sampleGrid(grid, grid.h, px, pz) < SEA_LEVEL - 0.05) {
          ok = true;
          break;
        }
      }
      if (ok && path.length > 14) rivers.push(chaikin(path, 2));
    }
    // 물길 새기기 (하구로 갈수록 넓어짐)
    for (const river of rivers) {
      const segs = polylineSegs(river, 0, 6);
      const total = segs.length;
      segs.forEach((s, si) => {
        s.hw = 0.9 + (si / Math.max(1, total)) * 1.3;
      });
      for (let j = 0; j < nz; j += 1) {
        for (let i = 0; i < nx; i += 1) {
          const x = minX + i * cell;
          const z = minZ + j * cell;
          let best = 0;
          for (const s of segs) {
            if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
            const d = segDist(s, x, z);
            const w = 1 - smoothstep(s.hw, s.hw + 2.6, d);
            if (w > best) best = w;
          }
          if (best <= 0) continue;
          const k = j * nx + i;
          if (grid.de[k]! < 3) continue;
          const target = SEA_LEVEL - 0.55;
          if (grid.h[k]! > target) grid.h[k] = lerp(grid.h[k]!, target, best);
          grid.mt[k] = grid.mt[k]! * (1 - best);
        }
      }
    }
  }

  // 항구: 도시에서 가장 가까운 해안 (철도 회랑과 겹치지 않는 방향)
  let harbor: Landmark | null = null;
  {
    let bestD = 1e9;
    for (const c of cities) {
      const startA = (hashStr(`${nSeed}:harbor:${c.id}`) % 360) * (Math.PI / 180);
      for (let s = 0; s < 16; s += 1) {
        const a = startA + (s / 16) * Math.PI * 2;
        const ux = Math.cos(a);
        const uz = Math.sin(a);
        for (let d = c.r + 2; d < c.r + 44; d += 1.5) {
          const x = c.x + ux * d;
          const z = c.z + uz * d;
          if (sampleGrid(grid, grid.e, x, z) < 0.5) {
            const ci = cityInfo(x, z);
            const nearOther = ci.edge < 4;
            if (!nearOther && minSegDist(trackSegs, x, z, 20) > 10 && d < bestD) {
              bestD = d;
              harbor = { x: x - ux * 1.2, z: z - uz * 1.2, yaw: Math.atan2(ux, uz) };
            }
            break;
          }
        }
      }
    }
  }

  return {
    key: country.key,
    index,
    seed: nSeed,
    variant,
    palette,
    cx: country.x,
    cz: country.z,
    radius: R,
    cities,
    stations,
    links,
    airport,
    harbor,
    rivers,
    snowLine: variant.peak * 0.62 + 2.2,
    grid,
  };
}

function sampleGrid(grid: HeightGrid, arr: Float32Array, x: number, z: number): number {
  const fx = (x - grid.minX) / grid.cell;
  const fz = (z - grid.minZ) / grid.cell;
  if (fx < 0 || fz < 0 || fx >= grid.nx - 1 || fz >= grid.nz - 1) return arr === grid.h ? SEA_LEVEL - 4 : -40;
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const k = j * grid.nx + i;
  const a = arr[k]!;
  const b = arr[k + 1]!;
  const c = arr[k + grid.nx]!;
  const d = arr[k + grid.nx + 1]!;
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
}

export function buildWorldTerrainPlan(
  world: CodeWorldModel,
  theme: WorldBiomeTheme,
  quality: GraphicsQuality,
  options?: { mapResolution?: boolean },
): WorldTerrainPlan {
  const countries = world.countries.map((c, idx) => buildCountryTerrain(c, idx, theme, quality, options?.mapResolution ?? false));
  const byKey = new Map(countries.map((c) => [c.key, c]));
  const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const c of countries) {
    bounds.minX = Math.min(bounds.minX, c.grid.minX);
    bounds.minZ = Math.min(bounds.minZ, c.grid.minZ);
    bounds.maxX = Math.max(bounds.maxX, c.grid.minX + (c.grid.nx - 1) * c.grid.cell);
    bounds.maxZ = Math.max(bounds.maxZ, c.grid.minZ + (c.grid.nz - 1) * c.grid.cell);
  }
  if (!Number.isFinite(bounds.minX)) {
    bounds.minX = -50;
    bounds.minZ = -50;
    bounds.maxX = 50;
    bounds.maxZ = 50;
  }
  const heightAt = (x: number, z: number) => {
    let best = SEA_LEVEL - 4;
    for (const c of countries) {
      const g = c.grid;
      if (x < g.minX || z < g.minZ || x > g.minX + (g.nx - 1) * g.cell || z > g.minZ + (g.nz - 1) * g.cell) continue;
      const v = sampleGrid(g, g.h, x, z);
      if (v > best) best = v;
    }
    return best;
  };
  return { quality, countries, byKey, bounds, heightAt };
}

// ─────────────────────────────────────────────────────────────── meshes

const tmpColor = new THREE.Color();
const tmpColorB = new THREE.Color();

function fieldIndexAt(ct: CountryTerrain, ci: number, cj: number, x: number, z: number): number {
  const fi = Math.floor(ci / 4);
  const fj = Math.floor(cj / 2);
  const cluster = fbm(x * 0.03, z * 0.03, ct.seed + 808, 2);
  if (cluster < 0.5 - (ct.variant.farmland - 1) * 0.06) return -1;
  const r = hash2(fi, fj, ct.seed + 4242);
  if (r > 0.86) return -1;
  return Math.floor(r * 1000) % ct.palette.fields.length;
}

function forestMask(ct: CountryTerrain, x: number, z: number, h: number, e: number, de: number, dt: number): number {
  const fN = fbm(x * 0.028, z * 0.028, ct.seed + 606, 3);
  const thr = 0.49 - (ct.variant.forest - 0.5) * 0.25;
  let f = smoothstep(thr, thr + 0.06, fN);
  if (f <= 0) return 0;
  f *= smoothstep(3, 10, de) * smoothstep(3, 6.5, dt) * smoothstep(5, 9, e);
  if (h > ct.snowLine * 0.82) f = 0;
  if (h < SEA_LEVEL + 0.35) f = 0;
  return f;
}

function isFieldCell(ct: CountryTerrain, x: number, z: number, h: number, e: number, de: number, dt: number, mt: number): boolean {
  const ringMax = 26 * ct.variant.farmland;
  return de > 2 && de < ringMax && e > 7 && mt < 0.05 && h < 2.6 && h > SEA_LEVEL + 0.4 && dt > 2.6;
}

/**
 * 국가별 지형 메시: 삼각형 단위 색상(플랫 셰이딩)으로 Dorfromantik식 패치워크 표현.
 * 수면 아래 깊은 삼각형은 생략해 정점 수를 줄인다.
 */
export function createCountryTerrainMesh(ct: CountryTerrain, material: THREE.Material): THREE.Mesh {
  const g = ct.grid;
  const p = ct.palette;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];

  const vx = (i: number) => g.minX + i * g.cell;
  const vz = (j: number) => g.minZ + j * g.cell;
  const idx = (i: number, j: number) => j * g.nx + i;
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  const pushTri = (ia: [number, number], ib: [number, number], ic: [number, number], ci: number, cj: number) => {
    const ka = idx(ia[0], ia[1]);
    const kb = idx(ib[0], ib[1]);
    const kc = idx(ic[0], ic[1]);
    const ha = g.h[ka]!;
    const hb = g.h[kb]!;
    const hc = g.h[kc]!;
    if (ha < SEA_LEVEL - 0.9 && hb < SEA_LEVEL - 0.9 && hc < SEA_LEVEL - 0.9) return;
    v0.set(vx(ia[0]), ha, vz(ia[1]));
    v1.set(vx(ib[0]), hb, vz(ib[1]));
    v2.set(vx(ic[0]), hc, vz(ic[1]));
    ab.subVectors(v1, v0);
    ac.subVectors(v2, v0);
    nrm.crossVectors(ac, ab).normalize();
    if (nrm.y < 0) nrm.negate();

    const h = (ha + hb + hc) / 3;
    const e = (g.e[ka]! + g.e[kb]! + g.e[kc]!) / 3;
    const de = (g.de[ka]! + g.de[kb]! + g.de[kc]!) / 3;
    const dt = (g.dt[ka]! + g.dt[kb]! + g.dt[kc]!) / 3;
    const mt = (g.mt[ka]! + g.mt[kb]! + g.mt[kc]!) / 3;
    const cx = (v0.x + v1.x + v2.x) / 3;
    const cz = (v0.z + v1.z + v2.z) / 3;
    const slopeY = nrm.y;

    if (h < SEA_LEVEL + 0.05) {
      tmpColor.set(p.sand).multiplyScalar(0.82);
    } else if (e < 4.5 && h < SEA_LEVEL + 0.85 && de > 1) {
      tmpColor.set(p.sand);
    } else if (h > ct.snowLine && slopeY > 0.55) {
      tmpColor.set(p.snow);
    } else if (slopeY < 0.62 || (mt > 0.35 && slopeY < 0.8)) {
      const exposedRock = fbm(cx * 0.13, cz * 0.13, ct.seed + 94, 2);
      tmpColor.set(p.grassDark).lerp(tmpColorB.set(slopeY < 0.5 ? p.rockDark : p.rock), smoothstep(0.23, 0.66, exposedRock));
    } else if (de < 0.5) {
      tmpColor.set(p.cityLawn);
    } else if (isFieldCell(ct, cx, cz, h, e, de, dt, mt) && fieldIndexAt(ct, ci, cj, cx, cz) >= 0) {
      tmpColor.set(p.fields[fieldIndexAt(ct, ci, cj, cx, cz)]!);
    } else {
      const fm = forestMask(ct, cx, cz, h, e, de, dt);
      if (fm > 0.6) {
        tmpColor.set(p.grassMid).lerp(tmpColorB.set(p.forestFloor), 0.45);
      } else {
        const gN = fbm(cx * 0.045, cz * 0.045, ct.seed + 31, 2);
        tmpColor.set(p.grassMid);
        if (gN > 0.5) tmpColorB.set(p.grassLight);
        else tmpColorB.set(p.grassDark);
        tmpColor.lerp(tmpColorB, Math.min(1, Math.abs(gN - 0.5) * 5));
        const mN = fbm(cx * 0.02, cz * 0.02, ct.seed + 71, 2);
        if (mN > 0.58) tmpColor.lerp(tmpColorB.set(p.meadow), smoothstep(0.58, 0.66, mN) * 0.7);
        if (mt > 0.08) tmpColor.lerp(tmpColorB.set(p.grassDark), Math.min(0.6, mt * 1.4));
      }
    }
    // 삼각형별 미세 명도 지터 → 로우폴리 면이 반짝이며 살아있는 느낌
    const jitter = 0.965 + hash2(ci * 2 + (ia[0] === ib[0] ? 0 : 1), cj, ct.seed) * 0.07;
    tmpColor.multiplyScalar(jitter);

    for (const v of [v0, v1, v2]) {
      positions.push(v.x, v.y, v.z);
      normals.push(nrm.x, nrm.y, nrm.z);
      colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
  };

  for (let j = 0; j < g.nz - 1; j += 1) {
    for (let i = 0; i < g.nx - 1; i += 1) {
      if ((i + j) % 2 === 0) {
        pushTri([i, j], [i, j + 1], [i + 1, j], i, j);
        pushTri([i + 1, j], [i, j + 1], [i + 1, j + 1], i, j);
      } else {
        pushTri([i, j], [i, j + 1], [i + 1, j + 1], i, j);
        pushTri([i, j], [i + 1, j + 1], [i + 1, j], i, j);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}

/** 바다 셰이더용 수심 텍스처 (R = 0..1 → 0..4.5 단위 깊이) */
export function createOceanDepthMap(plan: WorldTerrainPlan, resolution = plan.quality === 'high' ? 512 : 256): {
  texture: THREE.DataTexture;
  minX: number;
  minZ: number;
  sizeX: number;
  sizeZ: number;
} {
  const margin = 40;
  const minX = plan.bounds.minX - margin;
  const minZ = plan.bounds.minZ - margin;
  const sizeX = plan.bounds.maxX - plan.bounds.minX + margin * 2;
  const sizeZ = plan.bounds.maxZ - plan.bounds.minZ + margin * 2;
  const res = resolution;
  const data = new Uint8Array(res * res * 4);
  for (let j = 0; j < res; j += 1) {
    for (let i = 0; i < res; i += 1) {
      const x = minX + ((i + 0.5) / res) * sizeX;
      const z = minZ + ((j + 0.5) / res) * sizeZ;
      const h = plan.heightAt(x, z);
      const depth = Math.max(0, Math.min(1, (SEA_LEVEL - h) / 4.5));
      const k = (j * res + i) * 4;
      const v = Math.round(depth * 255);
      data[k] = v;
      data[k + 1] = v;
      data[k + 2] = v;
      data[k + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, res, res);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return { texture, minX, minZ, sizeX, sizeZ };
}

// ─────────────────────────────────────────────────────────────── nature scatter

export function addConifer(batch: LowPolyBatch, x: number, y: number, z: number, s: number, color: string, trunk: string, yaw: number) {
  batch.addCylinder(x, y + 0.28 * s, z, 0.16 * s, 0.56 * s, 0.16 * s, trunk);
  batch.addCone(x, y + 1.05 * s, z, 1.25 * s, 1.5 * s, 1.25 * s, color, { yaw });
  batch.addCone(x, y + 1.75 * s, z, 0.85 * s, 1.1 * s, 0.85 * s, color, { yaw: yaw + 0.5 });
}

export function addBroadleaf(batch: LowPolyBatch, x: number, y: number, z: number, s: number, color: string, trunk: string) {
  batch.addCylinder(x, y + 0.35 * s, z, 0.17 * s, 0.7 * s, 0.17 * s, trunk);
  batch.addLeaf(x, y + 1.15 * s, z, 1.2 * s, 1.05 * s, 1.2 * s, color);
}

/**
 * 숲·초원 단독목·산악 암석·결정체를 노이즈 마스크로 군락 배치 (무작위 균일 살포 금지).
 * 모두 LowPolyBatch(InstancedMesh)로 합쳐져 드로우콜은 파트 종류 수만큼만 증가.
 */
export function scatterCountryNature(ct: CountryTerrain, batch: LowPolyBatch, theme: WorldBiomeTheme, quality: GraphicsQuality): void {
  const g = ct.grid;
  const p = ct.palette;
  const spacing = quality === 'high' ? 2.35 : 3.4;
  const extent = (g.nx - 1) * g.cell;
  const steps = Math.floor(extent / spacing);
  const reserveFeature = createTerrainClusterLimiter(SQUARE_NEIGHBORS);
  const pickColor = (arr: string[], r: number) => arr[Math.floor(r * arr.length) % arr.length]!;

  for (let sj = 0; sj < steps; sj += 1) {
    for (let si = 0; si < steps; si += 1) {
      const r0 = hash2(si, sj, ct.seed + 1);
      const r1 = hash2(si, sj, ct.seed + 2);
      const r2 = hash2(si, sj, ct.seed + 3);
      const x = g.minX + (si + 0.15 + r0 * 0.7) * spacing;
      const z = g.minZ + (sj + 0.15 + r1 * 0.7) * spacing;
      const h = sampleGrid(g, g.h, x, z);
      if (h < SEA_LEVEL + 0.32) continue;
      const e = sampleGrid(g, g.e, x, z);
      const de = sampleGrid(g, g.de, x, z);
      const dt = sampleGrid(g, g.dt, x, z);
      const mt = sampleGrid(g, g.mt, x, z);
      if (de < 2.5 || dt < 2.8) continue;
      if (ct.airport && Math.hypot(x - ct.airport.x, z - ct.airport.z) < 15) continue;
      if (ct.harbor && Math.hypot(x - ct.harbor.x, z - ct.harbor.z) < 6) continue;

      const ci = Math.floor((x - g.minX) / g.cell);
      const cj = Math.floor((z - g.minZ) / g.cell);
      const inField = isFieldCell(ct, x, z, h, e, de, dt, mt) && fieldIndexAt(ct, ci, cj, x, z) >= 0;
      const fm = inField ? 0 : forestMask(ct, x, z, h, e, de, dt);
      const yaw = r2 * Math.PI * 2;

      if (fm > 0 && r2 < fm * 0.5 && reserveFeature(si, sj, 'trees')) {
        const highAlt = h > 3.2 || mt > 0.2;
        const s = (highAlt ? 0.72 : 0.85) + hash2(si, sj, ct.seed + 4) * 0.5;
        const r3 = hash2(si, sj, ct.seed + 5);
        let kind: 'conifer' | 'broadleaf' | 'autumn' = 'broadleaf';
        if (highAlt || ct.variant.trees === 'conifer') kind = r3 < 0.85 ? 'conifer' : 'broadleaf';
        else if (ct.variant.trees === 'autumn') kind = r3 < 0.55 ? 'autumn' : r3 < 0.8 ? 'conifer' : 'broadleaf';
        else if (ct.variant.trees === 'broadleaf') kind = r3 < 0.85 ? 'broadleaf' : 'conifer';
        else kind = r3 < 0.5 ? 'conifer' : 'broadleaf';
        if (kind === 'conifer') addConifer(batch, x, h - 0.05, z, s, pickColor(p.conifer, r3), p.trunk, yaw);
        else addBroadleaf(batch, x, h - 0.05, z, s, pickColor(kind === 'autumn' ? p.autumn : p.broadleaf, r3), p.trunk);
        continue;
      }

      // 산악 바위 / 결정체
      if (mt > 0.25 && r2 > 0.955 && reserveFeature(si, sj, 'rocks')) {
        const s = 0.6 + r0 * 0.9;
        if (theme.hasCrystals && r1 > 0.5) {
          batch.addCone(x, h + 0.7 * s, z, 0.45 * s, 1.8 * s, 0.45 * s, theme.crystalColor, { yaw, roll: (r0 - 0.5) * 0.4 });
        } else {
          batch.addLeaf(x, h + 0.15 * s, z, 1.1 * s, 0.6 * s, 0.9 * s, r1 > 0.5 ? p.rock : p.rockDark);
        }
        continue;
      }

      // 초원 단독목 · 밭두렁 수목 (아주 드물게)
      if (!inField && e > 6 && h < ct.snowLine * 0.7 && r2 > 0.982 && reserveFeature(si, sj, 'trees')) {
        const s = 0.8 + r0 * 0.4;
        addBroadleaf(batch, x, h - 0.05, z, s, pickColor(ct.variant.trees === 'autumn' ? p.autumn : p.broadleaf, r1), p.trunk);
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────── rail rendering

/** 2D 중심선 → 지형 추종 + 평활화된 선로 높이 (수면 위는 교량 높이 유지) */
export function railDeckPath(pts: Array<[number, number]>, heightAt: (x: number, z: number) => number): Array<[number, number, number]> {
  const raw = pts.map(([x, z]) => Math.max(heightAt(x, z), SEA_LEVEL + 0.55));
  const smooth = raw.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let k = -4; k <= 4; k += 1) {
      const v = raw[i + k];
      if (v !== undefined) {
        sum += v;
        n += 1;
      }
    }
    return sum / n;
  });
  const last = pts.length - 1;
  return pts.map(([x, z], i) => {
    let y = Math.max(smooth[i]!, raw[i]! - 0.15) + 0.14;
    // 정거장(도시 평탄지) 쪽 끝은 도시 지면 높이에 정확히 맞춤
    const endBlend = Math.min(i, last - i);
    if (endBlend < 4) y = lerp(CITY_GROUND_Y + 0.14, y, endBlend / 4);
    return [x, y, z];
  });
}

export function addRailTrackGeometry(
  batch: LowPolyBatch,
  path: Array<[number, number, number]>,
  heightAt: (x: number, z: number) => number,
): void {
  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const yaw = Math.atan2(dx, dz);
    const mx = (a[0] + b[0]) / 2;
    const mz = (a[2] + b[2]) / 2;
    const my = (a[1] + b[1]) / 2;
    const ground = heightAt(mx, mz);
    const px = Math.cos(yaw);
    const pz = -Math.sin(yaw);
    const bridge = my - ground > 0.55;

    if (bridge) {
      batch.addBox(mx, my - 0.12, mz, 1.5, 0.22, len + 0.05, '#b9aa95', { yaw });
      if (i % 3 === 0) {
        const pierH = my - 0.2 - Math.max(ground, SEA_LEVEL - 1.2);
        batch.addBox(mx, my - 0.22 - pierH / 2, mz, 1.1, pierH, 0.5, '#cbbfae', { yaw });
      }
      batch.addBox(mx + px * 0.74, my + 0.12, mz + pz * 0.74, 0.06, 0.22, len + 0.05, '#8a7e70', { yaw });
      batch.addBox(mx - px * 0.74, my + 0.12, mz - pz * 0.74, 0.06, 0.22, len + 0.05, '#8a7e70', { yaw });
    } else {
      // 자갈 노반 (지면까지 내려오는 두께로 지형 굴곡을 덮음)
      const depth = Math.max(0.24, my - ground + 0.2);
      batch.addBox(mx, my - depth / 2 + 0.02, mz, 1.35, depth, len + 0.08, '#a69a89', { yaw });
    }
    // 침목
    const ties = Math.max(1, Math.round(len / 0.8));
    for (let t = 0; t < ties; t += 1) {
      const f = (t + 0.5) / ties;
      batch.addBox(a[0] + dx * f, my + 0.06, a[2] + dz * f, 1.02, 0.06, 0.2, '#6b5545', { yaw });
    }
    // 레일 2줄
    batch.addBox(mx + px * 0.3, my + 0.12, mz + pz * 0.3, 0.07, 0.07, len + 0.04, '#8e969e', { yaw });
    batch.addBox(mx - px * 0.3, my + 0.12, mz - pz * 0.3, 0.07, 0.07, len + 0.04, '#8e969e', { yaw });
  }
}

export interface RailGraphRoute {
  links: RailLink[];
  path: Array<[number, number, number]>;
}

/** 안정 철도망 위의 도시 A → 도시 B 최단 경로 (Dijkstra) */
export function routeOnRailNetwork(
  ct: CountryTerrain,
  fromCity: string,
  toCity: string,
  deckPaths: Map<string, Array<[number, number, number]>>,
): RailGraphRoute | null {
  if (fromCity === toCity) return null;
  const adj = new Map<string, Array<{ to: string; link: RailLink }>>();
  for (const l of ct.links) {
    adj.set(l.a, [...(adj.get(l.a) ?? []), { to: l.b, link: l }]);
    adj.set(l.b, [...(adj.get(l.b) ?? []), { to: l.a, link: l }]);
  }
  const dist = new Map<string, number>([[fromCity, 0]]);
  const prev = new Map<string, { from: string; link: RailLink }>();
  const done = new Set<string>();
  while (true) {
    let cur: string | null = null;
    let best = Infinity;
    for (const [k, v] of dist) {
      if (!done.has(k) && v < best) {
        best = v;
        cur = k;
      }
    }
    if (cur === null || cur === toCity) break;
    done.add(cur);
    for (const { to, link } of adj.get(cur) ?? []) {
      const nd = best + link.length;
      if (nd < (dist.get(to) ?? Infinity)) {
        dist.set(to, nd);
        prev.set(to, { from: cur, link });
      }
    }
  }
  if (!prev.has(toCity)) return null;
  const chain: Array<{ from: string; link: RailLink }> = [];
  let c = toCity;
  while (c !== fromCity) {
    const p = prev.get(c)!;
    chain.push(p);
    c = p.from;
  }
  chain.reverse();
  const path: Array<[number, number, number]> = [];
  for (const { from, link } of chain) {
    const deck = deckPaths.get(link.id) ?? [];
    const seq = link.a === from ? deck : [...deck].reverse();
    for (const pt of seq) {
      const tail = path[path.length - 1];
      if (!tail || Math.hypot(pt[0] - tail[0], pt[2] - tail[2]) > 0.05) path.push(pt);
    }
  }
  return { links: chain.map((cc) => cc.link), path };
}
