import type {
  BuildingZone,
  CityDecorationKind,
  CityStage,
  CodeNode,
  PersistedBuilding,
  PersistedCity,
  PersistedCodeWorld,
  PersistedCountry,
  RoadRole,
  RoadTile,
  TileCoord,
  WorldGrowthEvent,
} from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';
import type { CodeGraphService } from './code-graph-service.js';

interface CodeWorldRow {
  project_id: string;
  world_seed: number;
  last_snapshot_id: string | null;
  state_json: string;
  created_at: string;
  updated_at: string;
}

interface SnapshotFileSpec {
  canonicalKey: string;
  filePath: string;
  name: string;
  language: string;
  categoryKey: string;
  categoryName: string;
  cityName: string;
  contentHash: string | null;
  isAuxiliary: boolean;
  symbolCount: number;
  lineCount: number;
}

const TILE_SCALE = 3.6; // 1 도시 타일당 3D 월드 단위

// --- MiniPoly generationSeed.ts 이식 (결정적 FNV-1a 시드 스트림) ---
function seedHash(seed: number, identity: string): number {
  let value = seed >>> 0;
  for (let i = 0; i < identity.length; i += 1) {
    value = Math.imul(value ^ identity.charCodeAt(i), 16777619);
    value ^= value >>> 13;
  }
  return value >>> 0;
}

function seedUnit(seed: number, identity: string): number {
  return seedHash(seed, identity) / 4294967296;
}

function seedStreams(seed: number) {
  return {
    road: seedHash(seed, 'road'),
    district: seedHash(seed, 'district'),
    facility: seedHash(seed, 'facility'),
    landscape: seedHash(seed, 'landscape'),
    growth: seedHash(seed, 'growth'),
  };
}

const tileKey = (t: TileCoord): string => `${t.x},${t.z}`;
const adjacentTiles = (t: TileCoord): TileCoord[] => [
  { x: t.x + 1, z: t.z },
  { x: t.x, z: t.z + 1 },
  { x: t.x - 1, z: t.z },
  { x: t.x, z: t.z - 1 },
];

/** MiniPoly roadLine (L자형 직교 경로 연결) */
function roadLine(from: TileCoord, to: TileCoord, horizontalFirst = true): TileCoord[] {
  const path: TileCoord[] = [{ ...from }];
  let cx = from.x;
  let cz = from.z;
  const stepX = () => {
    const dir = to.x > cx ? 1 : -1;
    while (cx !== to.x) {
      cx += dir;
      path.push({ x: cx, z: cz });
    }
  };
  const stepZ = () => {
    const dir = to.z > cz ? 1 : -1;
    while (cz !== to.z) {
      cz += dir;
      path.push({ x: cx, z: cz });
    }
  };
  if (horizontalFirst) {
    stepX();
    stepZ();
  } else {
    stepZ();
    stepX();
  }
  return path;
}

function layRoadPath(roads: Record<string, RoadTile>, path: TileCoord[], role: RoadRole): number {
  let added = 0;
  for (const t of path) {
    const k = tileKey(t);
    const old = roads[k];
    if (!old) {
      roads[k] = { x: t.x, z: t.z, role };
      added += 1;
    } else if (
      (role === 'arterial' && old.role !== 'arterial') ||
      (role === 'collector' && old.role === 'local')
    ) {
      roads[k] = { x: t.x, z: t.z, role };
    }
  }
  return added;
}

function resolveCityName(filePath: string, categoryName: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const prefix = categoryName === 'root' ? '' : `${categoryName}/`;
  const remainder = prefix && normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
  const parts = remainder.split('/').filter(Boolean);
  if (parts.length <= 1) return 'core';
  if (parts[0] === 'src' && parts.length >= 3) return parts[1]!;
  return parts[0]!;
}

function computeCityStage(fileCount: number): CityStage {
  if (fileCount <= 5) return 'village';
  if (fileCount <= 16) return 'town';
  if (fileCount <= 40) return 'city';
  return 'metropolis';
}

/** 실제 코드 규모(심볼 수 + 라인 수)를 기반으로 건물 발전 단계(1 -> 2 -> 3) 결정 */
function computeBuildingLevel(symbolCount: number, lineCount: number): 1 | 2 | 3 {
  if (symbolCount >= 11 || lineCount >= 260) return 3;
  if (symbolCount >= 4 || lineCount >= 85) return 2;
  return 1;
}

/** MiniPoly districts.ts의 coreStrength 개념을 도시 로컬 좌표에 적용 */
function cityCoreStrength(t: TileCoord, radius: number): number {
  const rx = Math.max(2.5, radius * 0.55);
  const rz = Math.max(2.2, radius * 0.45);
  return Math.max(0, 1 - Math.hypot(t.x / rx, t.z / rz));
}

function chooseZone(t: TileCoord, radius: number, isAuxiliary: boolean, seed: number): BuildingZone {
  if (isAuxiliary) return 'industrial';
  const core = cityCoreStrength(t, radius);
  const n = seedUnit(seed, `zone:${t.x},${t.z}`);
  if (core > 0.35) return 'downtown';
  if (core > 0.08) return n < 0.7 ? 'commercial' : 'residential';
  return n < 0.65 ? 'residential' : 'commercial';
}

function buildingVariant(t: TileCoord, zone: BuildingZone): number {
  const offset = zone === 'commercial' || zone === 'downtown' ? 2 : zone === 'industrial' ? 4 : 0;
  return Math.abs(t.x * 17 + t.z * 31 + offset) % 6;
}

/**
 * MiniPoly cityGenerator.ts의 앵커 기반 도로망 생성 알고리즘(arterial + collector 루프 + local 분기)을
 * 코드 모듈 규모에 맞춰 자연스럽게 생성한다. (단순 균일 격자 지양)
 */
function generateMiniPolyCityRoads(
  seed: number,
  initialFileCount: number,
): { roads: Record<string, RoadTile>; gridRadius: number; libraryTile: TileCoord } {
  const streams = seedStreams(seed);
  const roads: Record<string, RoadTile> = {};
  const stage = computeCityStage(initialFileCount);
  const gridRadius =
    stage === 'village'
      ? 4
      : stage === 'town'
        ? Math.max(5, Math.ceil(Math.sqrt(initialFileCount) * 1.45))
        : stage === 'city'
          ? Math.max(7, Math.ceil(Math.sqrt(initialFileCount) * 1.35))
          : Math.max(10, Math.ceil(Math.sqrt(initialFileCount) * 1.25));

  // 1. 중심 간선도로 (Arterial spine: 약간의 시드 오프셋으로 자연스러운 축 형성)
  const spineZ = Math.floor(seedUnit(streams.road, 'spine-z') * 3) - 1;
  const spineX = Math.floor(seedUnit(streams.road, 'spine-x') * 3) - 1;
  layRoadPath(roads, roadLine({ x: -gridRadius, z: spineZ }, { x: gridRadius, z: spineZ }, true), 'arterial');
  layRoadPath(roads, roadLine({ x: spineX, z: -gridRadius }, { x: spineX, z: gridRadius }, false), 'arterial');

  // 2. 구역 앵커 기반 집산도로(Collector) 루프 형성 (town 이상)
  if (gridRadius >= 5) {
    const loopRx = Math.max(3, Math.floor(gridRadius * (0.55 + seedUnit(streams.road, 'loop-rx') * 0.2)));
    const loopRz = Math.max(3, Math.floor(gridRadius * (0.5 + seedUnit(streams.road, 'loop-rz') * 0.22)));
    const shiftX = Math.floor(seedUnit(streams.road, 'loop-sx') * 3) - 1;
    const shiftZ = Math.floor(seedUnit(streams.road, 'loop-sz') * 3) - 1;
    const c0 = { x: Math.max(-gridRadius + 1, shiftX - loopRx), z: Math.max(-gridRadius + 1, shiftZ - loopRz) };
    const c1 = { x: Math.min(gridRadius - 1, shiftX + loopRx), z: c0.z };
    const c2 = { x: c1.x, z: Math.min(gridRadius - 1, shiftZ + loopRz) };
    const c3 = { x: c0.x, z: c2.z };
    layRoadPath(roads, roadLine(c0, c1, true), 'collector');
    layRoadPath(roads, roadLine(c1, c2, false), 'collector');
    layRoadPath(roads, roadLine(c2, c3, true), 'collector');
    layRoadPath(roads, roadLine(c3, c0, false), 'collector');
  }

  // 3. 국지도로(Local) 비대칭 가지 및 주거 골목 분기 (MiniPoly의 4지교차 반복 방지 규칙 반영)
  const branchCount = Math.min(10, Math.max(2, Math.floor(initialFileCount / 5) + 1));
  for (let i = 0; i < branchCount; i += 1) {
    const roadList = Object.values(roads).filter((r) => r.role !== 'local');
    if (roadList.length === 0) break;
    const start = roadList[Math.floor(seedUnit(streams.road, `br-s:${i}`) * roadList.length)]!;
    const horiz = seedUnit(streams.road, `br-dir:${i}`) > 0.5;
    const sign = seedUnit(streams.road, `br-sgn:${i}`) > 0.5 ? 1 : -1;
    const len = 2 + Math.floor(seedUnit(streams.road, `br-len:${i}`) * Math.min(4, gridRadius - 1));
    const end: TileCoord = horiz
      ? { x: Math.max(-gridRadius, Math.min(gridRadius, start.x + sign * len)), z: start.z }
      : { x: start.x, z: Math.max(-gridRadius, Math.min(gridRadius, start.z + sign * len)) };
    layRoadPath(roads, roadLine(start, end, horiz), 'local');
  }

  // 4. LLM 위키 도서관(Civic Center): 간선도로에 인접한 도심 명당 타일 선정
  let libraryTile: TileCoord = { x: spineX + 1, z: spineZ + 1 };
  const candidates: TileCoord[] = [];
  for (let dx = -3; dx <= 3; dx += 1) {
    for (let dz = -3; dz <= 3; dz += 1) {
      const t = { x: spineX + dx, z: spineZ + dz };
      if (roads[tileKey(t)]) continue;
      if (adjacentTiles(t).some((n) => roads[tileKey(n)]?.role === 'arterial')) {
        candidates.push(t);
      }
    }
  }
  candidates.sort(
    (a, b) =>
      Math.hypot(a.x - spineX, a.z - spineZ) - Math.hypot(b.x - spineX, b.z - spineZ) ||
      tileKey(a).localeCompare(tileKey(b)),
  );
  if (candidates[0]) {
    libraryTile = candidates[0];
  }

  return { roads, gridRadius, libraryTile };
}

/**
 * MiniPoly extractUrbanBlocks 개념: 도로에 직접 인접한(frontage) 건축 가능 부지를 추출한다.
 */
function findAvailableFrontageLot(
  city: PersistedCity,
  preferCore: boolean,
  identity: string,
): { tile: TileCoord; entranceRoad: TileCoord } | null {
  const occupied = new Set<string>([
    tileKey(city.libraryTile),
    ...Object.values(city.buildings).map((b) => tileKey(b.tile)),
  ]);

  const frontage: Array<{ tile: TileCoord; entranceRoad: TileCoord; score: number }> = [];
  const seen = new Set<string>();

  for (const r of Object.values(city.roads)) {
    for (const n of adjacentTiles(r)) {
      if (Math.abs(n.x) > city.gridRadius + 1 || Math.abs(n.z) > city.gridRadius + 1) continue;
      const k = tileKey(n);
      if (seen.has(k) || city.roads[k] || occupied.has(k)) continue;
      seen.add(k);

      const dist = Math.hypot(n.x, n.z);
      const jitter = seedUnit(city.seed, `${identity}:${k}`) * 1.8;
      const arterialBonus = r.role === 'arterial' ? -0.9 : r.role === 'collector' ? -0.4 : 0;
      const score = (preferCore ? dist : Math.abs(dist - city.gridRadius * 0.72)) + jitter + arterialBonus;
      frontage.push({ tile: n, entranceRoad: { x: r.x, z: r.z }, score });
    }
  }

  if (frontage.length === 0) return null;
  frontage.sort((a, b) => a.score - b.score || tileKey(a.tile).localeCompare(tileKey(b.tile)));
  return { tile: frontage[0]!.tile, entranceRoad: frontage[0]!.entranceRoad };
}

/**
 * 기존 도시 공간(도로 인접 부지)이 부족할 때 기존 도로를 유지한 채 바깥으로 자연스럽게 도로망을 확장한다.
 */
function expandCityRoadNetwork(city: PersistedCity, expansionIndex: number): number {
  const streams = seedStreams(city.seed);
  city.gridRadius += 2;

  // 가장 바깥쪽 기존 도로 타일에서 새 Collector/Local 가지를 바깥 방향으로 연장
  const roadTiles = Object.values(city.roads).sort(
    (a, b) => Math.hypot(b.x, b.z) - Math.hypot(a.x, a.z),
  );
  const anchor = roadTiles[expansionIndex % Math.max(1, Math.min(roadTiles.length, 6))] ?? {
    x: 0,
    z: 0,
    role: 'arterial' as const,
  };

  const dirX = anchor.x >= 0 ? 1 : -1;
  const dirZ = anchor.z >= 0 ? 1 : -1;
  const horiz = (expansionIndex + Math.floor(seedUnit(streams.road, `exp:${expansionIndex}`) * 2)) % 2 === 0;

  const mid: TileCoord = horiz
    ? { x: anchor.x + dirX * 3, z: anchor.z }
    : { x: anchor.x, z: anchor.z + dirZ * 3 };
  const tip: TileCoord = horiz
    ? { x: mid.x, z: mid.z + dirZ * 3 }
    : { x: mid.x + dirX * 3, z: mid.z };

  let added = 0;
  added += layRoadPath(city.roads, roadLine(anchor, mid, horiz), 'collector');
  added += layRoadPath(city.roads, roadLine(mid, tip, !horiz), 'local');

  // 확장된 도로 위 기존 장식 충돌 제거
  for (const rk of Object.keys(city.roads)) {
    if (city.decorations[rk]) delete city.decorations[rk];
  }
  return added;
}

/**
 * MiniPoly zoneAndLandscape 개념: 코드 건물·도로·도서관이 아닌 도시 블록 주변 타일에
 * 공원, 광장, 숲, 정원, 소형 주거 주택을 자연스럽게 배치한다. (기존 코드 건물은 절대 덮어쓰지 않음)
 */
function refreshCityDecorations(city: PersistedCity): void {
  const streams = seedStreams(city.seed);
  const occupied = new Set<string>([
    tileKey(city.libraryTile),
    ...Object.keys(city.roads),
    ...Object.values(city.buildings).map((b) => tileKey(b.tile)),
  ]);

  // 충돌하는 장식만 정리
  for (const dk of Object.keys(city.decorations)) {
    if (occupied.has(dk)) delete city.decorations[dk];
  }

  // 도로로부터 맨해튼 거리 1~2 이내의 빈 타일에 공원·정원·소형 주택 보강
  const roadTiles = Object.values(city.roads);
  const candidateMap = new Map<string, { tile: TileCoord; distToRoad: number }>();
  for (const r of roadTiles) {
    for (const n1 of adjacentTiles(r)) {
      const k1 = tileKey(n1);
      if (!occupied.has(k1) && !candidateMap.has(k1)) {
        candidateMap.set(k1, { tile: n1, distToRoad: 1 });
      }
      for (const n2 of adjacentTiles(n1)) {
        const k2 = tileKey(n2);
        if (!occupied.has(k2) && !candidateMap.has(k2)) {
          candidateMap.set(k2, { tile: n2, distToRoad: 2 });
        }
      }
    }
  }

  let parkCount = Object.values(city.decorations).filter((d) => d.kind === 'park').length;
  for (const [k, { tile, distToRoad }] of candidateMap.entries()) {
    if (city.decorations[k]) continue;
    if (Math.abs(tile.x) > city.gridRadius + 1 || Math.abs(tile.z) > city.gridRadius + 1) continue;

    const v = seedUnit(streams.landscape, k);
    const core = cityCoreStrength(tile, city.gridRadius);
    let kind: CityDecorationKind | null = null;

    if (parkCount < Math.max(2, Math.floor(city.gridRadius / 2)) && v < 0.08) {
      kind = 'park';
      parkCount += 1;
    } else if (distToRoad === 1 && core > 0.25 && v < 0.24) {
      kind = 'plaza';
    } else if (distToRoad === 1 && core <= 0.15 && v >= 0.24 && v < 0.46) {
      kind = 'cottage';
    } else if (v >= 0.46 && v < 0.68) {
      kind = 'trees';
    } else if (v >= 0.68 && v < 0.84) {
      kind = 'garden';
    }

    if (kind) {
      city.decorations[k] = { x: tile.x, z: tile.z, kind };
    }
  }
}

function computeCityWorldRadius(city: PersistedCity): number {
  return (city.gridRadius + 2.2) * TILE_SCALE;
}

function findNonOverlappingPosition(
  existing: Array<{ x: number; z: number; radius: number }>,
  newRadius: number,
  gap: number,
  seed: number,
  identity: string,
): { x: number; z: number } {
  if (existing.length === 0) return { x: 0, z: 0 };

  const baseAngle = seedUnit(seed, `ang:${identity}`) * Math.PI * 2;
  for (let ring = 1; ring <= 40; ring += 1) {
    const dist = ring * (newRadius * 0.7 + gap * 0.65);
    for (let step = 0; step < 16; step += 1) {
      const a = baseAngle + (step / 16) * Math.PI * 2;
      const cx = Math.cos(a) * dist;
      const cz = Math.sin(a) * dist;
      const overlaps = existing.some(
        (e) => Math.hypot(e.x - cx, e.z - cz) < e.radius + newRadius + gap,
      );
      if (!overlaps) {
        return { x: Math.round(cx * 10) / 10, z: Math.round(cz * 10) / 10 };
      }
    }
  }
  return { x: existing.length * (newRadius + gap), z: 0 };
}

export class CodeWorldService {
  constructor(
    private readonly database: DevAtlasDatabase,
    private readonly codeGraph: CodeGraphService,
  ) {}

  public getWorld(projectId: string): PersistedCodeWorld | null {
    const row = this.database.db
      .prepare('SELECT * FROM code_world_states WHERE project_id = ?')
      .get(projectId) as CodeWorldRow | undefined;
    if (row) {
      return JSON.parse(row.state_json) as PersistedCodeWorld;
    }

    // 아직 생성된 세계가 없지만 완료된 스냅샷이 있으면 최초 1회 자동 생성
    const latest = this.codeGraph.getLatestCompletedSnapshot(projectId);
    if (!latest) return null;
    return this.syncFromSnapshot(projectId, latest.id).world;
  }

  /**
   * 별도의 명시적 전체 세계 재생성 기능 (새 시드로 도시 전체를 새로 생성).
   */
  public regenerateWorld(projectId: string): { world: PersistedCodeWorld; growth: WorldGrowthEvent } | null {
    const latest = this.codeGraph.getLatestCompletedSnapshot(projectId);
    if (!latest) return null;

    const existing = this.database.db
      .prepare('SELECT world_seed, state_json FROM code_world_states WHERE project_id = ?')
      .get(projectId) as { world_seed: number; state_json: string } | undefined;

    const prevGen = existing ? (JSON.parse(existing.state_json) as PersistedCodeWorld).generationCount : 0;
    const nextSeed = existing ? (existing.world_seed + 7919) >>> 0 : seedHash(27183, projectId);

    this.database.db.prepare('DELETE FROM code_world_states WHERE project_id = ?').run(projectId);
    return this.syncFromSnapshot(projectId, latest.id, {
      forcedSeed: nextSeed,
      generationCount: prevGen + 1,
    });
  }

  /**
   * 최신 분석 스냅샷과 기존 영속 Code World 상태를 비교하여:
   * - 최초 분석 시: MiniPoly 도시 생성 알고리즘으로 세계·국가·도시·건물·도서관 생성
   * - 재분석 시: 기존 도로·건물 위치를 보존하면서 신규 파일 건설, 규모 증가 파일 레벨 발전,
   *   명확한 이름변경 연속성 유지, 삭제 파일 제거, 부지 부족 시 도로망 확장 수행
   */
  public syncFromSnapshot(
    projectId: string,
    snapshotId: string,
    options?: { forcedSeed?: number; generationCount?: number },
  ): { world: PersistedCodeWorld; growth: WorldGrowthEvent } {
    const graph = this.codeGraph.getGraph(projectId, snapshotId);
    if (!graph) {
      throw new Error(`Snapshot not found for Code World sync: ${snapshotId}`);
    }

    const now = nowIso();
    const existingRow = this.database.db
      .prepare('SELECT * FROM code_world_states WHERE project_id = ?')
      .get(projectId) as CodeWorldRow | undefined;

    const world: PersistedCodeWorld = existingRow
      ? (JSON.parse(existingRow.state_json) as PersistedCodeWorld)
      : {
          version: 1,
          projectId,
          worldSeed: options?.forcedSeed ?? seedHash(27183, projectId),
          lastSnapshotId: null,
          generationCount: options?.generationCount ?? 1,
          countries: {},
          growthLog: [],
          createdAt: now,
          updatedAt: now,
        };

    // 1. 스냅샷에서 파일 목록 및 심볼 수 집계
    const categoryNameMap = new Map<string, string>();
    const symbolCountByFile = new Map<string, number>();
    const fileNodes: CodeNode[] = [];

    for (const n of graph.nodes) {
      if (n.kind === 'category') {
        categoryNameMap.set(n.canonicalKey, n.name);
      } else if (n.kind === 'file') {
        fileNodes.push(n);
      } else if (['class', 'interface', 'function', 'method'].includes(n.kind) && n.filePath) {
        const fk = `file:${n.filePath}`;
        symbolCountByFile.set(fk, (symbolCountByFile.get(fk) ?? 0) + 1);
      }
    }

    const specs: SnapshotFileSpec[] = fileNodes.map((f) => {
      const catName = categoryNameMap.get(f.categoryKey) ?? f.categoryKey.replace(/^category:/, '');
      const filePath = f.filePath ?? f.name;
      const meta = f.metadata ?? {};
      const isAuxiliary = meta.fileClass === 'auxiliary_code' || meta.isAuxiliary === true;
      return {
        canonicalKey: f.canonicalKey,
        filePath,
        name: f.name,
        language: f.language ?? 'other',
        categoryKey: f.categoryKey,
        categoryName: catName,
        cityName: resolveCityName(filePath, catName),
        contentHash: f.contentHash,
        isAuxiliary,
        symbolCount: symbolCountByFile.get(f.canonicalKey) ?? 0,
        lineCount: Math.max(1, (f.endLine ?? 30) - (f.startLine ?? 1) + 1),
      };
    });

    // 카테고리 -> 도시 -> 파일 그룹화
    const specsByCountry = new Map<string, Map<string, SnapshotFileSpec[]>>();
    for (const s of specs) {
      const cityMap = specsByCountry.get(s.categoryKey) ?? new Map<string, SnapshotFileSpec[]>();
      specsByCountry.set(s.categoryKey, cityMap);
      const list = cityMap.get(s.cityName) ?? [];
      list.push(s);
      cityMap.set(s.cityName, list);
    }

    const growth: WorldGrowthEvent = {
      snapshotId,
      timestamp: now,
      addedCountries: 0,
      addedCities: 0,
      addedBuildings: 0,
      evolvedBuildings: 0,
      renamedBuildings: 0,
      removedBuildings: 0,
      expandedRoads: 0,
    };

    const currentFileKeys = new Set(specs.map((s) => s.canonicalKey));

    // 2. 명확한 파일 이름 변경/이동 연속성 판별 (동일 contentHash가 제거 집합과 신규 집합에 각각 정확히 1개씩만 존재할 때)
    const removedByHash = new Map<string, Array<{ countryKey: string; cityId: string; building: PersistedBuilding }>>();
    for (const country of Object.values(world.countries)) {
      for (const city of Object.values(country.cities)) {
        for (const b of Object.values(city.buildings)) {
          if (!currentFileKeys.has(b.canonicalKey) && b.contentHash) {
            const list = removedByHash.get(b.contentHash) ?? [];
            list.push({ countryKey: country.key, cityId: city.id, building: b });
            removedByHash.set(b.contentHash, list);
          }
        }
      }
    }

    const existingKeysAll = new Set<string>();
    for (const country of Object.values(world.countries)) {
      for (const city of Object.values(country.cities)) {
        for (const k of Object.keys(city.buildings)) existingKeysAll.add(k);
      }
    }

    const addedByHash = new Map<string, SnapshotFileSpec[]>();
    for (const s of specs) {
      if (!existingKeysAll.has(s.canonicalKey) && s.contentHash) {
        const list = addedByHash.get(s.contentHash) ?? [];
        list.push(s);
        addedByHash.set(s.contentHash, list);
      }
    }

    const handledRenames = new Set<string>();
    for (const [hash, removedList] of removedByHash.entries()) {
      const addedList = addedByHash.get(hash);
      if (removedList.length !== 1 || !addedList || addedList.length !== 1) continue;
      const oldRef = removedList[0]!;
      const newSpec = addedList[0]!;
      // 같은 국가·같은 도시 내 이름 변경이면 기존 건물 위치·ID·도로 그대로 계승!
      const targetCityId = `city:${newSpec.categoryKey}::${newSpec.cityName}`;
      if (oldRef.countryKey === newSpec.categoryKey && oldRef.cityId === targetCityId) {
        const city = world.countries[oldRef.countryKey]?.cities[oldRef.cityId];
        if (city) {
          delete city.buildings[oldRef.building.canonicalKey];
          const nextLevel = computeBuildingLevel(newSpec.symbolCount, newSpec.lineCount);
          city.buildings[newSpec.canonicalKey] = {
            ...oldRef.building,
            canonicalKey: newSpec.canonicalKey,
            filePath: newSpec.filePath,
            name: newSpec.name,
            language: newSpec.language,
            symbolCount: newSpec.symbolCount,
            lineCount: newSpec.lineCount,
            level: nextLevel,
            updatedSnapshotId: snapshotId,
          };
          handledRenames.add(newSpec.canonicalKey);
          growth.renamedBuildings += 1;
        }
      }
    }

    // 3. 삭제된 파일 건물 제거 (도로망은 그대로 보존)
    for (const country of Object.values(world.countries)) {
      for (const city of Object.values(country.cities)) {
        for (const [bKey, b] of Object.entries(city.buildings)) {
          if (!currentFileKeys.has(bKey)) {
            delete city.buildings[bKey];
            growth.removedBuildings += 1;
            city.decorations[tileKey(b.tile)] = { x: b.tile.x, z: b.tile.z, kind: 'garden' };
          }
        }
      }
    }

    // 4. 국가 / 도시 / 건물 생성 및 증분 성장
    const sortedCountries = Array.from(specsByCountry.keys()).sort();
    for (const countryKey of sortedCountries) {
      const cityMap = specsByCountry.get(countryKey)!;
      const catName = categoryNameMap.get(countryKey) ?? countryKey.replace(/^category:/, '');

      let country = world.countries[countryKey];
      if (!country) {
        const countrySeed = seedHash(world.worldSeed, countryKey);
        const existingCountries = Object.values(world.countries).map((c) => ({
          x: c.center.x,
          z: c.center.z,
          radius: c.radius,
        }));
        const approxCities = cityMap.size;
        const initialRadius = Math.max(24, Math.sqrt(approxCities) * 26);
        const center = findNonOverlappingPosition(
          existingCountries,
          initialRadius,
          26,
          countrySeed,
          countryKey,
        );
        country = {
          key: countryKey,
          name: catName,
          seed: countrySeed,
          center,
          radius: initialRadius,
          biomeIndex: Object.keys(world.countries).length % 6,
          cities: {},
        };
        world.countries[countryKey] = country;
        growth.addedCountries += 1;
      }

      const sortedCityNames = Array.from(cityMap.keys()).sort();
      for (const cityName of sortedCityNames) {
        const citySpecs = cityMap.get(cityName)!.sort((a, b) => a.filePath.localeCompare(b.filePath));
        const cityId = `city:${countryKey}::${cityName}`;
        let city = country.cities[cityId];

        if (!city) {
          const citySeed = seedHash(country.seed, cityId);
          const { roads, gridRadius, libraryTile } = generateMiniPolyCityRoads(citySeed, citySpecs.length);
          const newCityRadius = (gridRadius + 2.2) * TILE_SCALE;
          const existingCities = Object.values(country.cities).map((c) => ({
            x: c.center.x,
            z: c.center.z,
            radius: computeCityWorldRadius(c),
          }));
          const cityCenter = findNonOverlappingPosition(existingCities, newCityRadius, 12, citySeed, cityId);

          city = {
            id: cityId,
            name: cityName,
            countryKey,
            seed: citySeed,
            stage: computeCityStage(citySpecs.length),
            center: cityCenter,
            gridRadius,
            libraryTile,
            roads,
            decorations: {},
            buildings: {},
          };
          country.cities[cityId] = city;
          growth.addedCities += 1;
        }

        let expansionCount = 0;
        for (const spec of citySpecs) {
          if (handledRenames.has(spec.canonicalKey)) continue;

          const existingBuilding = city.buildings[spec.canonicalKey];
          const targetLevel = computeBuildingLevel(spec.symbolCount, spec.lineCount);

          if (existingBuilding) {
            // 기존 건물 보존 + 코드 규모 변화에 따른 발전(레벨 업)
            const prevLevel = existingBuilding.level;
            const grew =
              targetLevel > prevLevel ||
              spec.symbolCount > existingBuilding.symbolCount + 2 ||
              spec.lineCount > existingBuilding.lineCount + 60;

            existingBuilding.symbolCount = spec.symbolCount;
            existingBuilding.lineCount = spec.lineCount;
            existingBuilding.contentHash = spec.contentHash;
            existingBuilding.isAuxiliary = spec.isAuxiliary;
            existingBuilding.level = targetLevel;
            existingBuilding.updatedSnapshotId = snapshotId;

            if (targetLevel !== prevLevel && grew) {
              growth.evolvedBuildings += 1;
            }
          } else {
            // 신규 파일 -> 기존 도로 인접 부지에 건설 (부지 부족 시 도로망 자동 확장!)
            let lot = findAvailableFrontageLot(city, !spec.isAuxiliary, spec.canonicalKey);
            let guard = 0;
            while (!lot && guard < 12) {
              growth.expandedRoads += expandCityRoadNetwork(city, expansionCount++);
              lot = findAvailableFrontageLot(city, !spec.isAuxiliary, spec.canonicalKey);
              guard += 1;
            }
            if (!lot) continue;

            // 신규 건물 부지의 기존 장식 제거
            delete city.decorations[tileKey(lot.tile)];

            const zone = chooseZone(lot.tile, city.gridRadius, spec.isAuxiliary, city.seed);
            city.buildings[spec.canonicalKey] = {
              id: newId('bld'),
              canonicalKey: spec.canonicalKey,
              filePath: spec.filePath,
              name: spec.name,
              language: spec.language,
              contentHash: spec.contentHash,
              isAuxiliary: spec.isAuxiliary,
              tile: lot.tile,
              entranceRoad: lot.entranceRoad,
              zone,
              level: targetLevel,
              variant: buildingVariant(lot.tile, zone),
              symbolCount: spec.symbolCount,
              lineCount: spec.lineCount,
              createdSnapshotId: snapshotId,
              updatedSnapshotId: snapshotId,
            };
            growth.addedBuildings += 1;
          }
        }

        city.stage = computeCityStage(Object.keys(city.buildings).length);
        refreshCityDecorations(city);
      }

      // 국가 섬 반경이 모든 도시를 여유 있게 감싸도록 확장 (축소하지 않고 안정성 유지)
      let requiredCountryRadius = country.radius;
      for (const c of Object.values(country.cities)) {
        requiredCountryRadius = Math.max(
          requiredCountryRadius,
          Math.hypot(c.center.x, c.center.z) + computeCityWorldRadius(c) + 8,
        );
      }
      country.radius = Math.round(requiredCountryRadius * 10) / 10;
    }

    world.lastSnapshotId = snapshotId;
    world.updatedAt = now;
    world.growthLog = [...world.growthLog.slice(-19), growth];

    this.saveWorld(world);
    return { world, growth };
  }

  private saveWorld(world: PersistedCodeWorld): void {
    this.database.db
      .prepare(
        `INSERT INTO code_world_states (
          project_id, world_seed, last_snapshot_id, state_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET
          world_seed = excluded.world_seed,
          last_snapshot_id = excluded.last_snapshot_id,
          state_json = excluded.state_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        world.projectId,
        world.worldSeed,
        world.lastSnapshotId,
        JSON.stringify(world),
        world.createdAt,
        world.updatedAt,
      );
  }
}
