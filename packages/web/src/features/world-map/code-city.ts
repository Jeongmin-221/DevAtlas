import * as THREE from 'three';
import type { CodeEdge, CodeEdgeKind, PersistedBuilding, PersistedCodeWorld } from '@devatlas/shared';
import { LAND_TILE_HEIGHT, type ContinentModel, type PlacedTile } from './map-layout';
import { WORKSHOP_MODELS, type MapAssetPack, type PropName } from './map-assets';
import { CODE_ROLES, CODE_ROLE_META, classifyCodeRole, dominantCodeRole, type CodeRole } from '../code-world/code-role';

/**
 * 분석 모드: 세계지도 대륙의 도시를 그대로 키워 코드베이스 도시로 쓴다.
 * - 도시 사이 빈 평지에는 짧은 연결 도로만 놓는다.
 * - 최상위 폴더는 구역으로, 파일과 파일 묶음은 건물로 보여 준다.
 * - 구역마다 도서관 한 채 (누르면 그 프로젝트 도서관).
 * - 파일 역할(엔트리·UI·서비스·데이터·테스트·설정)이 건물 모양을, 구역의 대표 역할이 바닥 색을 정한다.
 */

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];
const key = (q: number, r: number) => `${q},${r}`;

/** 역할 지구별 건물 모델: UI(상업 지구)는 기존 상가·주택을 그대로 쓴다 */
const ROLE_MODELS: Record<Exclude<CodeRole, 'ui'>, readonly PropName[]> = {
  entry: ['composite/hall'],
  service: ['industrial/building-c', 'industrial/building-e', 'industrial/building-f'],
  data: ['industrial/building-g', 'industrial/building-i', 'industrial/building-l'],
  test: ['space/hangar_roundGlass', 'space/hangar_smallA'],
  config: ['industrial/water-tower', 'industrial/windmill', 'space/machine_generatorLarge', 'space/machine_wireless', 'space/satelliteDish_large'],
};

/** 높은 지형 (건물이 파묻히는 칸) */
const TALL = new Set(['stone-mountain', 'stone-hill', 'grass-hill', 'stone-rocks', 'grass-forest', 'sand-rocks', 'dirt-lumber', 'sand-desert', 'building-port', 'building-dock']);

/** 건물 세 채를 각 구역의 타일 안에 배치한다. */
const SLOTS: ReadonlyArray<readonly [number, number]> = [
  [-0.24, 0.08],
  [0.24, 0.08],
  [0, -0.27],
];

export const LIBRARY_MODEL: PropName = 'commercial/building-m';

type StreetEnd = { x: number; z: number; elevation: number };

export interface CodeDistrict {
  key: string;
  name: string;
  /** 구역 파일의 대표 역할 (바닥 색 · 이름표 색) */
  role: CodeRole;
  color: string;
  files: PersistedBuilding[];
  cells: Array<{ x: number; z: number; top: number; color: string }>;
  labelPos: THREE.Vector3 | null;
}

type BuildingContents =
  | { kind: 'file'; building: PersistedBuilding }
  | { kind: 'group'; name: string; files: PersistedBuilding[] };

export type CodeBuildingSpot = BuildingContents & {
  districtKey: string;
  /** 파일(묶음은 대표) 역할 → 건물 모양 */
  role: CodeRole;
  tileKey: string;
  model: PropName;
  x: number;
  z: number;
  base: number;
  rotY: number;
  /** 바닥 폭 (월드) */
  width: number;
  /** 모델 원래 높이 대비 추가 배율 (줄 수가 많을수록 높게) */
  heightMul: number;
};

export interface CityRoadNode {
  key: string;
  x: number;
  z: number;
  y: number;
  neighbors: Array<{ key: string; cost: number }>;
}

/**
 * 연결 종류 (색): 참조(import · export · 상속) / 함수 호출 / 데이터 접근(데이터 지구 파일 사용) / API 요청(경로 대조 추론)
 * 방향은 화살표로: out = 고른 쪽이 상대를 참조 · 호출, in = 상대가 고른 쪽을 참조 · 호출
 */
export type ConnectionRelation = 'import' | 'call' | 'data' | 'api';

export const CONNECTION_RELATION_META: Record<ConnectionRelation, { label: string; color: string }> = {
  import: { label: '참조 (import)', color: '#facc15' },
  call: { label: '함수 호출', color: '#fb7185' },
  data: { label: '데이터 접근', color: '#a78bfa' },
  api: { label: 'API 요청 (추론)', color: '#22d3ee' },
};

export interface BuildingConnectionFile {
  canonicalKey: string;
  filePath: string;
  name: string;
  direction: 'out' | 'in' | 'both';
  kinds: CodeEdgeKind[];
  relation: ConnectionRelation;
  /** 모든 근거가 추론(heuristic)이면 true */
  inferred: boolean;
}

export interface BuildingConnection {
  target: CodeBuildingSpot;
  direction: 'out' | 'in' | 'both';
  kinds: CodeEdgeKind[];
  relation: ConnectionRelation;
  inferred: boolean;
  files: BuildingConnectionFile[];
}

const RELATION_RANK: Record<ConnectionRelation, number> = { api: 3, data: 2, call: 1, import: 0 };
const strongerRelation = (a: ConnectionRelation, b: ConnectionRelation) => (RELATION_RANK[b] > RELATION_RANK[a] ? b : a);

/** 엣지 하나의 연결 종류: API 추론 > 데이터 지구 파일과의 관계 > 함수 호출 > 참조 */
export function edgeRelation(edge: CodeEdge, otherRole: CodeRole | null | undefined, selfRole: CodeRole | null | undefined): ConnectionRelation {
  if (edge.kind === 'depends_on' && edge.metadata?.flow === 'api') return 'api';
  if (otherRole === 'data' || selfRole === 'data') return 'data';
  if (edge.kind === 'calls') return 'call';
  return 'import';
}

export interface CodeLibrarySpot {
  kind: 'library';
  districtKey: string;
  districtName: string;
  x: number;
  z: number;
  base: number;
  rotY: number;
}

export type CodePick = CodeBuildingSpot | CodeLibrarySpot;

export interface CodeCityLayout {
  districts: CodeDistrict[];
  buildings: CodeBuildingSpot[];
  libraries: CodeLibrarySpot[];
  /** 분리된 도시 사이의 연결 도로 */
  streets: Array<{ from: StreetEnd; to: StreetEnd }>;
  /** 건물 간 도로 경로 탐색용 타일 그래프 */
  roadGraph: ReadonlyMap<string, CityRoadNode>;
  /** 카메라 맞춤용 도시 범위 */
  center: { x: number; z: number; top: number };
  radius: number;
}

type Street = CodeCityLayout['streets'][number];

function groundPoint(tile: PlacedTile): StreetEnd {
  return { x: tile.x, z: tile.z, elevation: tile.elevation ?? 0 };
}

function roadEnd(tile: PlacedTile, neighbor: PlacedTile): StreetEnd {
  return {
    x: (tile.x + neighbor.x) / 2,
    z: (tile.z + neighbor.z) / 2,
    elevation: ((tile.elevation ?? 0) + (neighbor.elevation ?? 0)) / 2,
  };
}

function connectNearbyDistricts(
  regions: PlacedTile[][],
  tiles: ReadonlyMap<string, PlacedTile>,
  occupied: ReadonlyMap<string, number>,
  avoidTiles: ReadonlySet<string>,
): { streets: Street[]; streetTileEdges: Set<string> } {
  const routes: Array<{ from: number; to: number; path: PlacedTile[] }> = [];
  const maxVacantTiles = 7;

  regions.forEach((region, from) => {
    const startTiles = region.filter((t) => !avoidTiles.has(key(t.q, t.r)));
    const seeds = startTiles.length ? startTiles : region;
    const queue = seeds.map((tile) => ({ tile, path: [tile] }));
    const visited = new Set(region.map((tile) => key(tile.q, tile.r)));
    const reached = new Set<number>();
    for (const { tile, path } of queue) {
      for (const [dq, dr] of DIRS) {
        const nextKey = key(tile.q + dq, tile.r + dr);
        const next = tiles.get(nextKey);
        if (!next || visited.has(nextKey) || TALL.has(next.asset)) continue;
        if (Math.abs((next.elevation ?? 0) - (tile.elevation ?? 0)) > 0.48 + 1e-6) continue;
        const to = occupied.get(nextKey);
        if (to !== undefined) {
          if (to > from && !reached.has(to)) {
            reached.add(to);
            routes.push({ from, to, path: [...path, next] });
          }
        } else if (path.length <= maxVacantTiles) {
          visited.add(nextKey);
          queue.push({ tile: next, path: [...path, next] });
        }
      }
    }
  });

  // Prefer the shortest connections and skip redundant links or distant detours.
  const components = regions.map((_, i) => i);
  const componentOf = (i: number) => {
    while (components[i] !== i) i = components[i]!;
    return i;
  };
  const streets = new Map<string, Street>();
  const streetTileEdges = new Set<string>();
  for (const { from, to, path } of routes.sort((a, b) => a.path.length - b.path.length)) {
    const source = componentOf(from);
    const target = componentOf(to);
    if (source === target) continue;
    components[target] = source;
    for (let i = 1; i < path.length; i += 1) {
      const a = path[i - 1]!, b = path[i]!;
      const edge = [key(a.q, a.r), key(b.q, b.r)].sort().join(':');
      streetTileEdges.add(edge);
      streets.set(edge, {
        from: i === 1 ? roadEnd(a, b) : groundPoint(a),
        to: i === path.length - 1 ? roadEnd(b, a) : groundPoint(b),
      });
    }
  }
  return { streets: [...streets.values()], streetTileEdges };
}

function buildCityRoadGraph(
  tiles: ReadonlyMap<string, PlacedTile>,
  occupied: ReadonlyMap<string, number>,
  streetTileEdges: ReadonlySet<string>,
  libraryTileKeys: ReadonlySet<string>,
): Map<string, CityRoadNode> {
  const graph = new Map<string, CityRoadNode>();
  for (const [k, tile] of tiles) {
    if (TALL.has(tile.asset) && !occupied.has(k)) continue;
    graph.set(k, {
      key: k,
      x: tile.x,
      z: tile.z,
      y: (tile.elevation ?? 0) + LAND_TILE_HEIGHT,
      neighbors: [],
    });
  }
  for (const [k, node] of graph) {
    const tile = tiles.get(k)!;
    const ownerA = occupied.get(k);
    for (const [dq, dr] of DIRS) {
      const nk = key(tile.q + dq, tile.r + dr);
      const next = tiles.get(nk);
      if (!next || !graph.has(nk)) continue;
      const edgeId = [k, nk].sort().join(':');
      const isStreet = streetTileEdges.has(edgeId);
      const rise = Math.abs((next.elevation ?? 0) - (tile.elevation ?? 0));
      if (!isStreet && rise > 0.55 + 1e-6) continue;
      const ownerB = occupied.get(nk);
      const baseCost = isStreet
        ? 1.0
        : ownerA !== undefined && ownerA === ownerB
          ? 1.2
          : ownerA !== undefined || ownerB !== undefined
            ? 3.5
            : 5.0;
      const libraryPenalty = libraryTileKeys.has(k) || libraryTileKeys.has(nk) ? 40 : 0;
      node.neighbors.push({ key: nk, cost: baseCost + libraryPenalty });
    }
  }
  return graph;
}

export function toFileCanonicalKey(canonicalKey: string): string | null {
  if (canonicalKey.startsWith('file:')) return canonicalKey;
  if (canonicalKey.startsWith('symbol:')) {
    const rest = canonicalKey.slice('symbol:'.length);
    const hashIdx = rest.indexOf('#');
    return hashIdx > 0 ? `file:${rest.slice(0, hashIdx)}` : null;
  }
  return null;
}

function mergeDirection(a: 'out' | 'in' | 'both', b: 'out' | 'in'): 'out' | 'in' | 'both' {
  return a === b ? a : 'both';
}

export function resolveCodeCityConnections(
  layout: CodeCityLayout,
  edges: ReadonlyArray<CodeEdge>,
  pick: CodePick | null,
  activeFile?: PersistedBuilding | null,
  options: {
    /** 함수 · 클래스 하나를 고르면 그 심볼의 호출 · 데이터 흐름 엣지만 따라간다 */
    symbolKey?: string | null;
    roleOfFile?: (fileKey: string) => CodeRole | null | undefined;
  } = {},
): BuildingConnection[] {
  if (!edges.length) return [];

  const buildingByFileKey = new Map<string, CodeBuildingSpot>();
  const fileByKey = new Map<string, PersistedBuilding>();
  for (const spot of layout.buildings) {
    if (spot.kind === 'file') {
      buildingByFileKey.set(spot.building.canonicalKey, spot);
      fileByKey.set(spot.building.canonicalKey, spot.building);
    } else {
      for (const f of spot.files) {
        buildingByFileKey.set(f.canonicalKey, spot);
        fileByKey.set(f.canonicalKey, f);
      }
    }
  }

  let sourceSpot: CodeBuildingSpot | null = null;
  const sourceFileKeys = new Set<string>();
  if (activeFile) {
    sourceFileKeys.add(activeFile.canonicalKey);
    sourceSpot = buildingByFileKey.get(activeFile.canonicalKey) ?? (pick && pick.kind !== 'library' ? pick : null);
  } else if (pick?.kind === 'file') {
    sourceFileKeys.add(pick.building.canonicalKey);
    sourceSpot = pick;
  } else if (pick?.kind === 'group') {
    for (const f of pick.files) sourceFileKeys.add(f.canonicalKey);
    sourceSpot = pick;
  }
  if (!sourceFileKeys.size) return [];

  type FileEntry = { file: PersistedBuilding; direction: 'out' | 'in' | 'both'; kinds: Set<CodeEdgeKind>; relation: ConnectionRelation; inferred: boolean };
  const byTarget = new Map<
    CodeBuildingSpot,
    { direction: 'out' | 'in' | 'both'; kinds: Set<CodeEdgeKind>; relation: ConnectionRelation; inferred: boolean; files: Map<string, FileEntry> }
  >();

  const record = (otherKey: string, selfKey: string, dir: 'out' | 'in', edge: CodeEdge) => {
    if (!options.symbolKey && sourceFileKeys.has(otherKey)) return;
    const targetSpot = buildingByFileKey.get(otherKey);
    const targetFile = fileByKey.get(otherKey);
    if (!targetSpot || !targetFile || targetSpot === sourceSpot) return;
    const relation = edgeRelation(edge, options.roleOfFile?.(otherKey), options.roleOfFile?.(selfKey));
    const inferred = edge.resolution === 'heuristic';
    let entry = byTarget.get(targetSpot);
    if (!entry) {
      entry = { direction: dir, kinds: new Set([edge.kind]), relation, inferred, files: new Map() };
      byTarget.set(targetSpot, entry);
    } else {
      entry.direction = mergeDirection(entry.direction, dir);
      entry.kinds.add(edge.kind);
      entry.relation = strongerRelation(entry.relation, relation);
      entry.inferred &&= inferred;
    }
    const existingFile = entry.files.get(otherKey);
    if (!existingFile) {
      entry.files.set(otherKey, { file: targetFile, direction: dir, kinds: new Set([edge.kind]), relation, inferred });
    } else {
      existingFile.direction = mergeDirection(existingFile.direction, dir);
      existingFile.kinds.add(edge.kind);
      existingFile.relation = strongerRelation(existingFile.relation, relation);
      existingFile.inferred &&= inferred;
    }
  };

  for (const edge of edges) {
    if (edge.kind === 'contains') continue;
    const src = toFileCanonicalKey(edge.sourceKey);
    const dst = toFileCanonicalKey(edge.targetKey);
    if (!src || !dst) continue;
    if (options.symbolKey) {
      // 함수 단위: 같은 파일 안 호출은 도시에 길을 그리지 않는다 (패널 목록에서 내부 호출로 보여 준다)
      if (src === dst) continue;
      if (edge.sourceKey === options.symbolKey) record(dst, src, 'out', edge);
      else if (edge.targetKey === options.symbolKey) record(src, dst, 'in', edge);
      continue;
    }
    if (src === dst) continue;
    if (sourceFileKeys.has(src)) record(dst, src, 'out', edge);
    else if (sourceFileKeys.has(dst)) record(src, dst, 'in', edge);
  }

  return [...byTarget.entries()]
    .map(([target, entry]): BuildingConnection => ({
      target,
      direction: entry.direction,
      kinds: [...entry.kinds],
      relation: entry.relation,
      inferred: entry.inferred,
      files: [...entry.files.values()].map(({ file, direction, kinds, relation, inferred }) => ({
        canonicalKey: file.canonicalKey,
        filePath: file.filePath,
        name: file.name,
        direction,
        kinds: [...kinds],
        relation,
        inferred,
      })),
    }))
    .sort((a, b) => {
      const rank = (d: 'out' | 'in' | 'both') => (d === 'both' ? 0 : d === 'out' ? 1 : 2);
      return rank(a.direction) - rank(b.direction) || b.files.length - a.files.length;
    });
}

export function findCityRoadPath(
  layout: CodeCityLayout,
  from: CodeBuildingSpot,
  to: CodeBuildingSpot,
): Array<{ x: number; y: number; z: number }> {
  const startPt = { x: from.x, y: from.base, z: from.z };
  const endPt = { x: to.x, y: to.base, z: to.z };
  if (from.tileKey === to.tileKey) {
    return [startPt, endPt];
  }

  const graph = layout.roadGraph;
  if (!graph.has(from.tileKey) || !graph.has(to.tileKey)) {
    return [startPt, endPt];
  }

  const dist = new Map<string, number>([[from.tileKey, 0]]);
  const prev = new Map<string, string>();
  const visited = new Set<string>();
  const queue: Array<{ key: string; cost: number }> = [{ key: from.tileKey, cost: 0 }];

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i += 1) {
      if (queue[i]!.cost < queue[bestIdx]!.cost) bestIdx = i;
    }
    const current = queue.splice(bestIdx, 1)[0]!;
    if (visited.has(current.key)) continue;
    visited.add(current.key);
    if (current.key === to.tileKey) break;

    const node = graph.get(current.key);
    if (!node) continue;
    for (const edge of node.neighbors) {
      if (visited.has(edge.key)) continue;
      const nextCost = current.cost + edge.cost;
      if (nextCost < (dist.get(edge.key) ?? Infinity)) {
        dist.set(edge.key, nextCost);
        prev.set(edge.key, current.key);
        queue.push({ key: edge.key, cost: nextCost });
      }
    }
  }

  if (!prev.has(to.tileKey)) {
    return [startPt, endPt];
  }

  const tileKeys: string[] = [];
  let cursor: string | undefined = to.tileKey;
  while (cursor) {
    tileKeys.push(cursor);
    cursor = prev.get(cursor);
  }
  tileKeys.reverse();

  const points: Array<{ x: number; y: number; z: number }> = [startPt];
  for (const tk of tileKeys) {
    const n = graph.get(tk);
    if (!n) continue;
    const last = points[points.length - 1]!;
    if (Math.hypot(n.x - last.x, n.z - last.z) > 0.04) {
      points.push({ x: n.x, y: n.y, z: n.z });
    }
  }
  const last = points[points.length - 1]!;
  if (Math.hypot(endPt.x - last.x, endPt.z - last.z) > 0.04) {
    points.push(endPt);
  } else {
    points[points.length - 1] = endPt;
  }
  return points;
}

function roleModel(role: Exclude<CodeRole, 'ui'>, i: number): PropName {
  const models = ROLE_MODELS[role];
  return models[i % models.length]!;
}

/**
 * 파일 역할. 보조 파일(테스트·스크립트 등)은 역할이 분명할 때만 그 지구로 보내고,
 * 일반 코드·화면으로 판정되면 null(기존 작업장 건물)로 둔다.
 */
/** 분석기 판정 (undefined = 그 파일의 분석 근거 없음 → 경로 규칙으로 대신) */
export type CodeRoleResolver = (file: PersistedBuilding) => CodeRole | null | undefined;

export function spotRole(file: PersistedBuilding, resolve?: CodeRoleResolver): CodeRole | null {
  // 문서·라이선스는 코드 역할이 없다
  if (/\.(md|mdx|rst|txt|adoc)$/i.test(file.filePath) || /(^|\/)(license|licence|notice)[^/]*$/i.test(file.filePath)) return null;
  const analyzed = resolve?.(file);
  if (analyzed !== undefined) return analyzed;
  const role = classifyCodeRole(file.filePath);
  return file.isAuxiliary && (role === 'service' || role === 'ui') ? null : role;
}

/** "packages · web · 기타" → "web 기타", "src · components" → "components": 이름표엔 경로 끝만 */
export function shortDistrictName(name: string): string {
  const parts = name.split(' · ').flatMap((p) => p.split('/')).map((p) => p.trim()).filter(Boolean);
  const last = parts[parts.length - 1] ?? name;
  return last === '기타' && parts.length > 1 ? `${parts[parts.length - 2]} 기타` : last;
}

function rolesOf(files: PersistedBuilding[], resolve?: CodeRoleResolver): CodeRole[] {
  return files.flatMap((f) => spotRole(f, resolve) ?? []);
}

function modelFor(file: PersistedBuilding, i: number, resolve?: CodeRoleResolver): PropName {
  const role = spotRole(file, resolve);
  if (!role) return WORKSHOP_MODELS[i % WORKSHOP_MODELS.length]!;
  if (role !== 'ui') return roleModel(role, i);
  if (file.level === 3) return 'commercial/building-skyscraper-a';
  if (file.level === 2) return i % 2 === 0 ? 'commercial/building-c' : 'commercial/building-k';
  return i % 2 === 0 ? 'suburban/building-type-a' : 'suburban/building-type-f';
}

// 한 구역이 이 수보다 건물이 많으면 하위 폴더 · 기능별 구역으로 나눈다.
const SPLIT_DISTRICT_AT = 8;
// 나눈 뒤에도 남는 파일은 이 수까지 한 채씩 세우고, 넘치는 것만 기능별 건물로 묶는다
// (구역이 커지면 주변 타일을 더 가져다 쓴다).
const MAX_BUILDINGS_PER_DISTRICT = 24;
const MAX_EXTRA_DISTRICTS = 12;
const filePathOrder = new Intl.Collator(undefined, { numeric: true });

function groupNumberedFiles(files: PersistedBuilding[]): BuildingContents[] {
  const series = new Map<string, PersistedBuilding[]>();
  const patternOf = (filePath: string) => {
    const match = filePath.match(/^(.+[-_])\d+(\.[^/]+)$/);
    return match ? `${match[1]}*${match[2]}` : null;
  };
  for (const file of files) {
    const pattern = patternOf(file.filePath);
    if (!pattern) continue;
    const matching = series.get(pattern) ?? [];
    matching.push(file);
    series.set(pattern, matching);
  }
  const units: BuildingContents[] = [];
  const grouped = new Set<string>();
  for (const file of files) {
    const pattern = patternOf(file.filePath);
    const matching = pattern && series.get(pattern);
    if (pattern && matching && matching.length >= 3) {
      if (!grouped.has(pattern)) {
        grouped.add(pattern);
        units.push({ kind: 'group', name: pattern, files: [...matching].sort((a, b) => filePathOrder.compare(a.filePath, b.filePath)) });
      }
    } else {
      units.push({ kind: 'file', building: file });
    }
  }
  return units;
}

function fileCategory(file: PersistedBuilding): string {
  const path = file.filePath.toLowerCase();
  const name = file.name.toLowerCase();
  if (/(^|\/)(tests?|spec|__tests__)(\/|$)|[._-](test|spec)\./.test(path)) return '테스트';
  if (/(^|\/)(configs?|settings)(\/|$)/.test(path) || /(^|[._-])(config|settings|rc)(\.|$)|^(package|tsconfig|\.env)/.test(name)) return '설정';
  if (/^(arm|block|chunk|digging|entity|physics|move|pathfinding|vehicle|world)/.test(name)) return '이동·월드';
  if (/^(attack|chat|combat|command|craft|inventory|item|place|recipe|trade|villager|window)/.test(name)) return '상호작용';
  if (/(^|\/)(scripts?|tools?|workflows?|deploy)(\/|$)/.test(path)) return '개발·운영 도구';
  if (/\.(json|jsonl|csv|sql|ya?ml)$/.test(path)) return '데이터';
  if (/\.(css|scss|html|jsx|tsx|vue|svelte)$/.test(path)) return '화면·스타일';
  if (/\.(md|mdx|rst|txt)$/.test(path)) return '문서';
  return file.isAuxiliary ? '보조 파일' : '소스 코드';
}

function collectBy<T>(items: T[], label: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const name = label(item);
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }
  return groups;
}

function groupBuildings(files: PersistedBuilding[]): BuildingContents[] {
  const units = groupNumberedFiles(files);
  if (units.length <= MAX_BUILDINGS_PER_DISTRICT) return units;
  const series = units.filter((unit) => unit.kind === 'group');
  const singles = units.flatMap((unit) => unit.kind === 'file' ? [unit.building] : []);
  const byFunction = collectBy(singles, fileCategory);
  const groups: BuildingContents[] = [...series, ...Array.from(byFunction, ([name, members]): BuildingContents =>
    members.length === 1 ? { kind: 'file', building: members[0]! } : { kind: 'group', name, files: members },
  )];
  if (groups.length <= MAX_BUILDINGS_PER_DISTRICT) return groups;
  const visible = groups.slice(0, MAX_BUILDINGS_PER_DISTRICT - 1);
  const rest = groups.slice(visible.length).flatMap((unit) => unit.kind === 'group' ? unit.files : [unit.building]);
  return [...visible, { kind: 'group', name: '기타 파일', files: rest }];
}

type DistrictContent = { key: string; name: string; files: PersistedBuilding[] };

function splitDistrict(district: DistrictContent, limit: number): DistrictContent[] {
  if (limit < 2 || groupNumberedFiles(district.files).length <= SPLIT_DISTRICT_AT) return [district];

  // Find the nearest fork below the folder common to every file in this category.
  const directories = district.files.map(({ filePath }) => filePath.split('/').slice(0, -1));
  const first = directories[0]!;
  let shared = 0;
  while (shared < first.length && directories.every((parts) => parts[shared] === first[shared])) shared += 1;
  const folderFor = new Map(district.files.map((file, i) => [file, directories[i]?.[shared]]));
  const children = collectBy(district.files, (file) => {
    const folder = folderFor.get(file);
    return folder ? `/${folder}` : fileCategory(file);
  });
  const meaningful = [...children].filter(([, files]) => files.length >= 2).sort((a, b) => b[1].length - a[1].length);
  if (!meaningful.length || children.size < 2) return [district];
  const kept = meaningful.slice(0, children.size === meaningful.length && meaningful.length <= limit ? limit : limit - 1);
  const remaining = new Set(district.files);
  const result = kept.map(([label, files]): DistrictContent => {
    files.forEach((file) => remaining.delete(file));
    return { key: `${district.key}:district:${label}`, name: `${district.name} · ${label.replace(/^\//, '')}`, files };
  });
  if (remaining.size) result.push({ key: `${district.key}:district:other`, name: `${district.name} · 기타`, files: [...remaining] });
  return result.length > 1 ? result : [district];
}

/** 항상 항구 옆에 서는 중앙정부 구역 키 (프로젝트 최상단 · 진입점) */
export const CENTRAL_DISTRICT_KEY = 'central';

export function buildCodeCityLayout(
  continent: ContinentModel,
  world: PersistedCodeWorld,
  resolveRole?: CodeRoleResolver,
): CodeCityLayout | null {
  const tiles = new Map(continent.land.map((t) => [key(t.q, t.r), t]));
  const top = (t: PlacedTile) => (t.elevation ?? 0) + LAND_TILE_HEIGHT;

  const bySize = (a: PersistedBuilding, b: PersistedBuilding) => Number(a.isAuxiliary) - Number(b.isAuxiliary) || b.lineCount - a.lineCount;
  // 중앙정부 = 프로젝트 폴더 최상단: 루트에 바로 있는 파일 + 진입점(엔트리) 파일. 파일이 없어도 구역은 항상 세운다.
  const isCentral = (file: PersistedBuilding) => !file.filePath.includes('/') || spotRole(file, resolveRole) === 'entry';
  const centralFiles: PersistedBuilding[] = [];
  // 국가(최상위 폴더)별 파일 (보조 파일은 뒤로, 큰 파일부터)
  const sourceDistricts = Object.values(world.countries)
    .map((country) => {
      const all = Object.values(country.cities).flatMap((city) => Object.values(city.buildings));
      const files = all.filter((f) => {
        if (!isCentral(f)) return true;
        centralFiles.push(f);
        return false;
      });
      files.sort(bySize);
      return { key: country.key, name: country.name, files };
    })
    .filter((c) => c.files.length > 0)
    .sort((a, b) => b.files.length - a.files.length);
  if (sourceDistricts.length === 0 && centralFiles.length === 0) return null;
  centralFiles.sort(bySize);
  let remainingDistricts = MAX_EXTRA_DISTRICTS;
  const countries = [
    { key: CENTRAL_DISTRICT_KEY, name: '중앙정부', files: centralFiles, units: groupBuildings(centralFiles) },
    ...sourceDistricts.flatMap((district) => {
      const children = splitDistrict(district, Math.min(4, remainingDistricts + 1));
      remainingDistricts -= children.length - 1;
      return children.map((child) => ({ ...child, units: groupBuildings(child.files) }));
    }),
  ];
  const districtRoles = countries.map((country, i) => (i === 0 ? 'entry' : dominantCodeRole(rolesOf(country.files, resolveRole))));
  // 항구 입구는 중앙정부 구역이 차지한다. 프로젝트 도서관 한 채도 그 자리에.
  const portIdx = 0;
  const requiredLots = countries.map(({ units }, i) => (i === portIdx ? 1 : 0) + Math.ceil(units.length / SLOTS.length));

  // Grow compact neighborhoods from separate seeds. A tile adjacent to a
  // different neighborhood is kept open as a visible green belt or hillside.
  const candidates = continent.land.filter((tile) => !TALL.has(tile.asset));
  const occupied = new Map<string, number>();
  const regions: PlacedTile[][] = countries.map(() => []);
  const facing = new Map<string, number>();
  const lots: PlacedTile[] = [];
  const canBuild = (tile: PlacedTile, i: number) => !occupied.has(key(tile.q, tile.r)) &&
    DIRS.every(([dq, dr]) => {
      const owner = occupied.get(key(tile.q + dq, tile.r + dr));
      return owner === undefined || owner === i;
    });
  // 땅이 모자라면 구역 사이 녹지 띠를 포기하고서라도 빈 평지를 더 가져다 쓴다
  const canClaim = (tile: PlacedTile) => !occupied.has(key(tile.q, tile.r)) && !TALL.has(tile.asset);
  const placeLot = (tile: PlacedTile, i: number) => {
    regions[i]!.push(tile);
    lots.push(tile);
    occupied.set(key(tile.q, tile.r), i);
  };
  const portCity = tiles.get(key(continent.port.city.q, continent.port.city.r));
  const seeds: Array<{ tile: PlacedTile; i: number }> = [];
  // 같은 역할 구역이 이웃하도록 역할 순서대로 자리를 잡는다 (항구 구역이 맨 먼저)
  const seedOrder = countries.map((_, i) => i).sort((a, b) =>
    Number(b === portIdx) - Number(a === portIdx)
    || CODE_ROLES.indexOf(districtRoles[a]!) - CODE_ROLES.indexOf(districtRoles[b]!)
    || a - b);
  for (const i of seedOrder) {
    let seed = i === portIdx ? portCity : undefined;
    if (!seed) {
      let bestScore = -Infinity;
      for (const tile of candidates) {
        if (!canBuild(tile, i)) continue;
        const spread = seeds.length ? Math.min(...seeds.map(({ tile: other, i: j }) => {
          const distance = Math.hypot(other.x - tile.x, other.z - tile.z);
          return distance / (2 + Math.sqrt(requiredLots[j]!) * 0.45);
        })) : 0;
        const neighbors = DIRS.filter(([dq, dr]) => {
          const next = tiles.get(key(tile.q + dq, tile.r + dr));
          return next && !TALL.has(next.asset) && canBuild(next, i);
        }).length;
        const distanceFromPort = portCity ? Math.hypot(tile.x - portCity.x, tile.z - portCity.z) : 0;
        const sameRole = seeds.filter(({ i: j }) => districtRoles[j] === districtRoles[i]);
        const kinship = sameRole.length
          ? Math.min(...sameRole.map(({ tile: other }) => Math.hypot(other.x - tile.x, other.z - tile.z))) * 0.22
          : 0;
        const score = Math.min(3.4, spread) + neighbors * 0.23
          - distanceFromPort * 0.1 - (tile.elevation ?? 0) * 0.25 - kinship;
        if (score > bestScore) { seed = tile; bestScore = score; }
      }
    }
    if (!seed) {
      // 떨어진 자리가 없으면 항구에서 가장 가까운 빈 평지
      let bestDistance = Infinity;
      for (const tile of candidates) {
        if (!canClaim(tile)) continue;
        const distance = portCity ? Math.hypot(tile.x - portCity.x, tile.z - portCity.z) : 0;
        if (distance < bestDistance) { seed = tile; bestDistance = distance; }
      }
    }
    if (!seed) continue;
    placeLot(seed, i);
    seeds.push({ tile: seed, i });
  }
  const growing = new Set(seeds.map(({ i }) => i));
  while (growing.size) {
    let i = -1;
    for (const j of growing) {
      if (i < 0 || regions[j]!.length / requiredLots[j]! < regions[i]!.length / requiredLots[i]!) i = j;
    }
    const region = regions[i]!;
    if (region.length >= requiredLots[i]!) { growing.delete(i); continue; }
    const seed = region[0]!;
    let best = null as { tile: PlacedTile; from: PlacedTile } | null;
    let bestScore = Infinity;
    for (const relaxed of [false, true]) {
      for (const from of region) {
        for (const [dq, dr] of DIRS) {
          const tile = tiles.get(key(from.q + dq, from.r + dr));
          if (!tile || TALL.has(tile.asset) || !(relaxed ? canClaim(tile) : canBuild(tile, i))) continue;
          const rise = Math.abs((tile.elevation ?? 0) - (from.elevation ?? 0));
          const score = Math.hypot(tile.x - seed.x, tile.z - seed.z) + rise * 4;
          if (score < bestScore) { best = { tile, from }; bestScore = score; }
        }
      }
      if (best) break;
    }
    if (!best) {
      // 붙은 빈 땅도 없으면 가장 가까운 빈 평지를 떨어진 별관 칸으로 쓴다
      for (const tile of candidates) {
        if (!canClaim(tile)) continue;
        const from = region.reduce((a, b) => Math.hypot(a.x - tile.x, a.z - tile.z) <= Math.hypot(b.x - tile.x, b.z - tile.z) ? a : b);
        const score = Math.hypot(tile.x - seed.x, tile.z - seed.z) + 6;
        if (score < bestScore) { best = { tile, from }; bestScore = score; }
      }
    }
    if (!best) { growing.delete(i); continue; }
    const { tile, from } = best;
    placeLot(tile, i);
    facing.set(key(tile.q, tile.r), Math.atan2(from.x - tile.x, from.z - tile.z));
  }
  if (!lots.length) return null;

  // 항구 구역 입구에만 프로젝트 도서관 한 채를 두고, 나머지 구역은 코드 건물로 채운다.
  const districts: CodeDistrict[] = [];
  const buildings: CodeBuildingSpot[] = [];
  const libraries: CodeLibrarySpot[] = [];
  const libraryTileKeys = new Set<string>();
  countries.forEach((country, i) => {
    const region = regions[i] ?? [];
    const role = districtRoles[i]!;
    const color = CODE_ROLE_META[role].color;
    if (!region.length) {
      districts.push({ key: country.key, name: country.name, role, color, files: country.files, cells: [], labelPos: null });
      return;
    }
    const cx = region.reduce((s, c) => s + c.x, 0) / region.length;
    const cz = region.reduce((s, c) => s + c.z, 0) / region.length;
    const ordered = [...region].sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
    const place = (tile: PlacedTile, slot: readonly [number, number]) => {
      const rot = facing.get(key(tile.q, tile.r)) ?? 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      // 구역 타일의 상대 좌표 → 월드
      return { x: tile.x + slot[0] * cos + slot[1] * sin, z: tile.z - slot[0] * sin + slot[1] * cos, base: top(tile), rotY: rot };
    };
    const libTile = i === portIdx ? region[0]! : null;
    if (libTile) {
      libraryTileKeys.add(key(libTile.q, libTile.r));
      libraries.push({ kind: 'library', districtKey: country.key, districtName: country.name, ...place(libTile, [0, 0]) });
    }
    const spots = ordered.filter((tile) => tile !== libTile).flatMap((tile) => SLOTS.map((slot) => ({ tile, slot })));
    country.units.slice(0, spots.length).forEach((unit, k) => {
      const { tile, slot } = spots[k]!;
      const file = unit.kind === 'file' ? unit.building : null;
      const members = unit.kind === 'file' ? [unit.building] : unit.files;
      const memberRoles = rolesOf(members, resolveRole);
      const unitRole = dominantCodeRole(memberRoles);
      const allAuxiliary = memberRoles.length === 0;
      const model: PropName = file ? modelFor(file, k, resolveRole)
        : allAuxiliary ? WORKSHOP_MODELS[(i + k) % WORKSHOP_MODELS.length]!
          : unitRole !== 'ui' ? roleModel(unitRole, k)
            : k % 2 === 0 ? 'commercial/building-k' : 'commercial/building-c';
      const lineHeight = file ? THREE.MathUtils.clamp(0.75 + Math.log2(file.lineCount + 1) * 0.06, 0.8, 1.5) : 1.15;
      buildings.push({
        ...unit,
        districtKey: country.key,
        role: unitRole,
        tileKey: key(tile.q, tile.r),
        model,
        ...place(tile, slot),
        width: file?.level === 3 ? 0.3 : 0.34,
        // 역할 지구 건물은 실루엣이 곧 의미라 세로로 크게 늘이지 않는다
        heightMul: unitRole === 'ui' || allAuxiliary ? lineHeight : Math.min(1.1, lineHeight),
      });
    });
    const labelTop = Math.max(...region.map(top));
    districts.push({
      key: country.key,
      name: country.name,
      role,
      color,
      files: country.files,
      // 칸 바닥은 그 칸 건물들의 대표 역할 색 (빈 칸 · 도서관 칸은 구역 색)
      cells: region.map((c) => {
        const tileKey = key(c.q, c.r);
        const here = buildings.filter((b) => b.districtKey === country.key && b.tileKey === tileKey).map((b) => b.role);
        return { x: c.x, z: c.z, top: top(c), color: here.length ? CODE_ROLE_META[dominantCodeRole(here)].color : color };
      }),
      labelPos: new THREE.Vector3(cx, labelTop + 1.7, cz),
    });
  });

  const ccx = lots.reduce((s, t) => s + t.x, 0) / lots.length;
  const ccz = lots.reduce((s, t) => s + t.z, 0) / lots.length;
  const radius = Math.max(2, ...lots.map((t) => Math.hypot(t.x - ccx, t.z - ccz))) + 0.8;
  const { streets, streetTileEdges } = connectNearbyDistricts(regions, tiles, occupied, libraryTileKeys);
  const roadGraph = buildCityRoadGraph(tiles, occupied, streetTileEdges, libraryTileKeys);
  return {
    districts,
    buildings,
    libraries,
    streets,
    roadGraph,
    center: { x: ccx, z: ccz, top: Math.max(...lots.map(top)) },
    radius,
  };
}

/** 도시에 그릴 관계 한 줄: from(고른 쪽) → to(상대), 화살표는 direction 쪽으로 */
export interface CityLink {
  from: CodeBuildingSpot;
  to: CodeBuildingSpot;
  direction: 'out' | 'in' | 'both';
  relation: ConnectionRelation;
  inferred: boolean;
}

export interface CityHighlight {
  pick: CodePick | null;
  districtKey: string | null;
  focusRole?: CodeRole | null;
  /** 기능 선택 등: 이 파일들을 가진 건물만 밝게 */
  focusFileKeys?: ReadonlySet<string> | null;
  links?: ReadonlyArray<CityLink>;
}

export interface CodeCityScene {
  root: THREE.Group;
  pick: (hit: THREE.Intersection) => CodePick | null;
  pickables: THREE.Object3D[];
  /** 선택 · 구역 · 연결 도로 강조 (고른 건물은 노란 테두리, 연결 길은 노란 하이라이트) */
  highlight: (state: CityHighlight) => void;
}

type PathPoint = { x: number; y: number; z: number };

/** 꺾인 직선을 일정 길이 점선 조각들로 자른다 (추론 관계 표시) */
export function dashPath(path: ReadonlyArray<PathPoint>, dash: number, gap: number): PathPoint[][] {
  const out: PathPoint[][] = [];
  let current: PathPoint[] = [path[0]!];
  let on = true;
  let left = dash;
  for (let i = 1; i < path.length; i += 1) {
    let a = path[i - 1]!;
    const b = path[i]!;
    let seg = Math.hypot(b.x - a.x, b.z - a.z);
    while (seg > 1e-6) {
      const step = Math.min(left, seg);
      const k = step / seg;
      const p = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
      if (on) current.push(p);
      seg -= step;
      left -= step;
      a = p;
      if (left <= 1e-6) {
        if (on && current.length > 1) out.push(current);
        on = !on;
        left = on ? dash : gap;
        current = [p];
      }
    }
  }
  if (on && current.length > 1) out.push(current);
  return out;
}

/** 길 위 방향 화살표 (평평한 삼각형). out: 경로 방향, in: 반대, both: 번갈아 양쪽 */
function buildArrowMesh(paths: ReadonlyArray<{ path: ReadonlyArray<PathPoint>; direction: 'out' | 'in' | 'both' }>): THREE.Mesh | null {
  const vertices: number[] = [];
  for (const { path, direction } of paths) {
    const lengths = [0];
    for (let i = 1; i < path.length; i += 1) {
      lengths.push(lengths[i - 1]! + Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.z - path[i - 1]!.z));
    }
    const total = lengths[lengths.length - 1]!;
    let n = 0;
    for (let d = Math.min(0.38, total / 2); d < total - 0.18; d += 0.55, n += 1) {
      let i = 1;
      while (i < lengths.length - 1 && lengths[i]! < d) i += 1;
      const a = path[i - 1]!;
      const b = path[i]!;
      const segLen = Math.max(1e-6, lengths[i]! - lengths[i - 1]!);
      const k = (d - lengths[i - 1]!) / segLen;
      const x = a.x + (b.x - a.x) * k;
      const z = a.z + (b.z - a.z) * k;
      const y = a.y + (b.y - a.y) * k + 0.05;
      let dx = (b.x - a.x) / segLen;
      let dz = (b.z - a.z) / segLen;
      if (direction === 'in' || (direction === 'both' && n % 2 === 1)) { dx = -dx; dz = -dz; }
      const px = -dz;
      const pz = dx;
      vertices.push(
        x + dx * 0.09, y, z + dz * 0.09,
        x - dx * 0.06 + px * 0.065, y, z - dz * 0.06 + pz * 0.065,
        x - dx * 0.06 - px * 0.065, y, z - dz * 0.06 - pz * 0.065,
      );
    }
  }
  if (!vertices.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, depthWrite: false, transparent: true, opacity: 0.98 }));
  mesh.renderOrder = 8;
  return mesh;
}

/** 육각 칸 윗면 (구역 색 바닥) */
function hexTopGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const r = 0.55;
  for (let i = 0; i < 6; i += 1) {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  return g;
}

interface Placement {
  matrix: THREE.Matrix4;
  pick: CodePick;
  districtKey: string;
  /** 선택 테두리용 크기 · 위치 */
  size: THREE.Vector3;
  pos: THREE.Vector3;
}

export function buildCodeCityScene(
  layout: CodeCityLayout,
  pack: MapAssetPack,
  buildStreets: (segments: CodeCityLayout['streets']) => THREE.Mesh | null,
): CodeCityScene {
  const root = new THREE.Group();
  root.name = 'code-city';
  const tmp = new THREE.Object3D();
  const color = new THREE.Color();

  // 구역 바닥: 옅은 색 육각판
  const floorCells = layout.districts.flatMap((d) => d.cells);
  if (floorCells.length) {
    const floors = new THREE.InstancedMesh(hexTopGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.62, depthWrite: false }), floorCells.length);
    floorCells.forEach((c, i) => {
      tmp.position.set(c.x, c.top + 0.012, c.z);
      tmp.updateMatrix();
      floors.setMatrixAt(i, tmp.matrix);
      floors.setColorAt(i, color.set(c.color));
    });
    floors.renderOrder = 2;
    root.add(floors);
  }
  const streets = buildStreets(layout.streets);
  if (streets) root.add(streets);

  // 모델별 배치 모으기
  const byModel = new Map<PropName, Placement[]>();
  const boxCache = new Map<PropName, THREE.Box3>();
  const addPlacement = (model: PropName, pick: CodePick, x: number, z: number, base: number, rotY: number, width: number, heightMul: number) => {
    const asset = pack.props.get(model);
    if (!asset) return;
    let box = boxCache.get(model);
    if (!box) {
      box = new THREE.Box3().setFromObject(asset);
      boxCache.set(model, box);
    }
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = width / Math.max(size.x, size.z, 0.001);
    const scale = new THREE.Vector3(s, s * heightMul, s);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    const offset = new THREE.Vector3(center.x * s, 0, center.z * s).applyQuaternion(q);
    const pos = new THREE.Vector3(x - offset.x, base - box.min.y * scale.y, z - offset.z);
    const list = byModel.get(model) ?? [];
    list.push({
      matrix: new THREE.Matrix4().compose(pos, q, scale),
      pick,
      districtKey: pick.districtKey,
      size: new THREE.Vector3(size.x * s, size.y * scale.y, size.z * s),
      pos: new THREE.Vector3(x, base, z),
    });
    byModel.set(model, list);
  };
  for (const b of layout.buildings) addPlacement(b.model, b, b.x, b.z, b.base, b.rotY, b.width, b.heightMul);
  for (const l of layout.libraries) addPlacement(LIBRARY_MODEL, l, l.x, l.z, l.base, l.rotY, 0.52, 0.7);

  // 모델 부품마다 InstancedMesh (인스턴스 번호 → 배치)
  const meshes: Array<{ mesh: THREE.InstancedMesh; placements: Placement[] }> = [];
  const tmpM = new THREE.Matrix4();
  for (const [model, placements] of byModel) {
    const asset = pack.props.get(model)!;
    asset.updateMatrixWorld(true);
    asset.traverse((child) => {
      const part = child as THREE.Mesh;
      if (!part.isMesh) return;
      const inst = new THREE.InstancedMesh(part.geometry, part.material, placements.length);
      placements.forEach((p, i) => {
        tmpM.multiplyMatrices(p.matrix, part.matrixWorld);
        inst.setMatrixAt(i, tmpM);
        inst.setColorAt(i, color.set('#ffffff'));
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = true;
      inst.receiveShadow = true;
      inst.userData.sharedAsset = true;
      inst.computeBoundingSphere();
      inst.computeBoundingBox();
      root.add(inst);
      meshes.push({ mesh: inst, placements });
    });
  }

  // 선택 테두리 + 노란색 연결 도로/도착 건물 강조 레이어
  const marker = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: '#fde047', wireframe: true }));
  marker.visible = false;
  root.add(marker);

  const connectionGroup = new THREE.Group();
  connectionGroup.name = 'code-city-connections';
  root.add(connectionGroup);

  const clearConnections = () => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    while (connectionGroup.children.length > 0) {
      const child = connectionGroup.children.pop()!;
      child.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) geometries.add(mesh.geometry);
        const mat = mesh.material;
        if (Array.isArray(mat)) mat.forEach((m) => materials.add(m));
        else if (mat) materials.add(mat);
      });
    }
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  };

  const buildRibbonMesh = (
    paths: ReadonlyArray<ReadonlyArray<{ x: number; y: number; z: number }>>,
    halfWidth: number,
    yOffset: number,
    hexColor: string,
    opacity: number,
    renderOrder: number,
  ): THREE.Mesh | null => {
    const vertices: number[] = [];
    for (const pts of paths) {
      for (let i = 1; i < pts.length; i += 1) {
        const aPt = pts[i - 1]!;
        const bPt = pts[i]!;
        const dxRaw = bPt.x - aPt.x;
        const dzRaw = bPt.z - aPt.z;
        const length = Math.hypot(dxRaw, dzRaw);
        if (length < 1e-4) continue;
        const dx = dxRaw / length;
        const dz = dzRaw / length;
        const px = dz * halfWidth;
        const pz = -dx * halfWidth;
        const y0 = aPt.y + yOffset;
        const y1 = bPt.y + yOffset;
        const a = [aPt.x + px - dx * halfWidth, y0, aPt.z + pz - dz * halfWidth];
        const b = [aPt.x - px - dx * halfWidth, y0, aPt.z - pz - dz * halfWidth];
        const d = [bPt.x + px + dx * halfWidth, y1, bPt.z + pz + dz * halfWidth];
        const e = [bPt.x - px + dx * halfWidth, y1, bPt.z - pz + dz * halfWidth];
        vertices.push(...a, ...b, ...d, ...b, ...e, ...d);
      }
    }
    if (!vertices.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    const material = new THREE.MeshBasicMaterial({
      color: hexColor,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = renderOrder;
    return mesh;
  };

  const meshIndex = new Map(meshes.map((m) => [m.mesh, m.placements]));
  return {
    root,
    pickables: meshes.map((m) => m.mesh),
    pick: (hit) => {
      const placements = meshIndex.get(hit.object as THREE.InstancedMesh);
      return placements && hit.instanceId !== undefined ? placements[hit.instanceId]?.pick ?? null : null;
    },
    highlight: ({ pick, districtKey, focusRole = null, focusFileKeys = null, links = [] }) => {
      clearConnections();
      const linked = new Set<CodePick>();
      for (const l of links) {
        linked.add(l.to);
        linked.add(l.from);
      }
      const spotFiles = (p: CodePick) => (p.kind === 'file' ? [p.building.canonicalKey] : p.kind === 'group' ? p.files.map((f) => f.canonicalKey) : []);
      let target: Placement | null = null;
      for (const { mesh, placements } of meshes) {
        placements.forEach((p, i) => {
          const isPicked = Boolean(pick && p.pick === pick);
          const isLinked = linked.has(p.pick) && !isPicked;
          const dimmed = (districtKey && p.districtKey !== districtKey)
            || (focusRole && (p.pick.kind === 'library' || p.pick.role !== focusRole))
            || (focusFileKeys && !spotFiles(p.pick).some((k) => focusFileKeys.has(k)));
          const tint = isPicked ? '#ffffff' : isLinked ? '#fff7c2' : dimmed ? '#6b7280' : '#ffffff';
          mesh.setColorAt(i, color.set(tint));
          if (isPicked) target = p;
        });
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      const t = target as Placement | null;
      marker.visible = Boolean(t);
      if (t) {
        marker.position.copy(t.pos).setY(t.pos.y - 0.01);
        const w = Math.max(t.size.x, t.size.z) + 0.08;
        marker.scale.set(w, t.size.y + 0.08, w);
      }
      if (!links.length) return;

      // 관계 종류별(색) · 확정/추론(실선/점선)으로 길을 모아 그린다. 길은 육각 타일 중심을 잇는 꺾인 직선.
      type Path = Array<{ x: number; y: number; z: number }>;
      const groups = new Map<string, { relation: ConnectionRelation; inferred: boolean; paths: Path[] }>();
      const arrowPaths: Array<{ path: Path; direction: CityLink['direction'] }> = [];
      for (const link of links) {
        const path = findCityRoadPath(layout, link.from, link.to);
        if (path.length < 2) continue;
        const gk = `${link.relation}:${link.inferred}`;
        const g = groups.get(gk) ?? { relation: link.relation, inferred: link.inferred, paths: [] };
        if (link.inferred) g.paths.push(...dashPath(path, 0.16, 0.12));
        else g.paths.push(path);
        groups.set(gk, g);
        arrowPaths.push({ path, direction: link.direction });
      }
      // 점선은 조각마다 따로 그린다
      for (const g of groups.values()) {
        const segments = g.paths;
        const hex = CONNECTION_RELATION_META[g.relation].color;
        const halo = buildRibbonMesh(segments, 0.12, 0.024, '#0f172a', 0.35, 5);
        const road = buildRibbonMesh(segments, 0.07, 0.034, hex, 0.97, 6);
        if (halo) connectionGroup.add(halo);
        if (road) connectionGroup.add(road);
      }
      const arrows = buildArrowMesh(arrowPaths);
      if (arrows) connectionGroup.add(arrows);

      // 상대 건물 바닥 링 (관계 색)
      const ringGeo = new THREE.RingGeometry(0.19, 0.26, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const seen = new Set<CodeBuildingSpot>();
      for (const link of links) {
        if (seen.has(link.to)) continue;
        seen.add(link.to);
        const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
          color: CONNECTION_RELATION_META[link.relation].color, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide,
        }));
        ring.position.set(link.to.x, link.to.base + 0.036, link.to.z);
        ring.renderOrder = 7;
        connectionGroup.add(ring);
      }
      if (!seen.size) ringGeo.dispose();
    },
  };
}
