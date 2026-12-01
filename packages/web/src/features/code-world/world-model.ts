import type {
  BuildingZone,
  CityDecorationTile,
  CityStage,
  CodeEdgeKind,
  CodeGraph,
  CodeNode,
  PersistedCodeWorld,
  RoadTile,
  TileCoord,
  WikiPage,
  WorldGrowthEvent,
} from '@devatlas/shared';

export type CodeWorldLevel = 'world' | 'country' | 'city';

export const WORLD_TILE_SCALE = 3.6;

export function isAuxiliaryNode(node: CodeNode): boolean {
  const meta = node.metadata ?? {};
  return meta.fileClass === 'auxiliary_code' || meta.isAuxiliary === true;
}

export function defaultShowAuxiliary(graph: CodeGraph): boolean {
  let hasFiles = false;
  for (const node of graph.nodes) {
    if (node.kind !== 'file') continue;
    if (!isAuxiliaryNode(node)) return false;
    hasFiles = true;
  }
  return hasFiles;
}

export interface WorldBuilding {
  id: string;
  canonicalKey: string;
  name: string;
  filePath: string;
  language: string;
  categoryKey: string;
  cityId: string;
  symbolCount: number;
  lineCount: number;
  isAuxiliary: boolean;
  /** 도시 로컬 좌표 */
  x: number;
  z: number;
  /** 연속 세계 절대 좌표 */
  worldX: number;
  worldZ: number;
  width: number;
  depth: number;
  height: number;
  styleVariant: number;
  level: 1 | 2 | 3;
  zone: BuildingZone;
  entranceRoad?: TileCoord;
  wallColor: string;
  roofColor: string;
}

export interface CityLibrary {
  id: string;
  cityId: string;
  cityName: string;
  countryKey: string;
  x: number;
  z: number;
  worldX: number;
  worldZ: number;
  wikiPages: Array<{ id: string; slug: string; title: string; category: string; hasStale: boolean }>;
  hasWiki: boolean;
}

export interface CityStreetGrid {
  /** 도시 로컬 X축 도로 중심선들 */
  roadXs: number[];
  /** 도시 로컬 Z축 도로 중심선들 */
  roadZs: number[];
  halfW: number;
  halfD: number;
  blockStep: number;
}

export interface TransportRoute {
  id: string;
  mode: 'airplane' | 'train' | 'bus';
  sourceId: string;
  targetId: string;
  sourceLabel: string;
  targetLabel: string;
  kind: CodeEdgeKind;
  weight: number;
  start: [number, number, number];
  end: [number, number, number];
  /** 연속 세계 좌표 기반 주행 경로 (버스는 직교 도로 교차로 경유) */
  waypoints: Array<[number, number, number]>;
}

export interface WorldCity {
  id: string;
  name: string;
  countryKey: string;
  stage?: CityStage;
  /** 국가 로컬 좌표 */
  x: number;
  z: number;
  /** 연속 세계 절대 좌표 */
  worldX: number;
  worldZ: number;
  radius: number;
  streetGrid: CityStreetGrid;
  /** MiniPoly 영속 도로 타일 맵 (존재 시 직교 격자 대신 실제 유기적 도로망 렌더링) */
  roadTiles?: RoadTile[];
  decorations?: CityDecorationTile[];
  buildings: WorldBuilding[];
  library: CityLibrary;
  busRoutes: TransportRoute[];
  externalConnections: number;
}

export interface WorldCountry {
  key: string;
  name: string;
  seed?: number;
  /** 세계 지도 절대 좌표 */
  x: number;
  z: number;
  radius: number;
  groundColor: string;
  accentColor: string;
  cities: WorldCity[];
  railRoutes: TransportRoute[];
  fileCount: number;
  symbolCount: number;
}

export interface CodeWorldModel {
  worldSeed?: number;
  generationCount?: number;
  latestGrowth?: WorldGrowthEvent | null;
  countries: WorldCountry[];
  countryByKey: Map<string, WorldCountry>;
  cityById: Map<string, WorldCity>;
  buildingByKey: Map<string, WorldBuilding>;
  flightRoutes: TransportRoute[];
  auxiliaryHiddenCount: number;
}

const COUNTRY_BIOMES = [
  { ground: '#9ac78d', accent: '#4f8da6' },
  { ground: '#a9c69a', accent: '#c87d65' },
  { ground: '#b4c59b', accent: '#6d9b8f' },
  { ground: '#99b28c', accent: '#9d7fb2' },
  { ground: '#b8c996', accent: '#d19a56' },
  { ground: '#a3bfa2', accent: '#5f87b8' },
];

const WALL_PALETTE = ['#e8b49c', '#dfc092', '#e3c4a6', '#efc9ae', '#d9e4ea', '#ece3cf'];
const ROOF_PALETTE = ['#b47562', '#977968', '#c89375', '#6e8ea4', '#7d9b85', '#a47766'];

const BLOCK_STEP = 6.8; // 건물 사이 넉넉한 도시 블록 간격 (도로·보도·정원 포함)

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function resolveCitySegment(filePath: string, countryName: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const prefix = countryName === 'root' ? '' : `${countryName}/`;
  const remainder = prefix && normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
  const parts = remainder.split('/').filter(Boolean);
  if (parts.length <= 1) return 'core';
  if (parts[0] === 'src' && parts.length >= 3) return parts[1]!;
  return parts[0]!;
}

function layoutCirclesWithoutOverlap(
  items: Array<{ id: string; radius: number }>,
  gap: number,
): Map<string, { x: number; z: number }> {
  const pos = new Map<string, { x: number; z: number }>();
  if (items.length === 0) return pos;
  if (items.length === 1) {
    pos.set(items[0]!.id, { x: 0, z: 0 });
    return pos;
  }

  const avgR = items.reduce((s, i) => s + i.radius, 0) / items.length;
  const ringR = Math.max(avgR * 2.4, Math.sqrt(items.length) * (avgR + gap * 0.85));
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  items.forEach((item, idx) => {
    const r = idx === 0 ? 0 : Math.sqrt(idx / items.length) * ringR;
    const theta = goldenAngle * idx;
    pos.set(item.id, { x: Math.cos(theta) * r, z: Math.sin(theta) * r });
  });

  for (let iter = 0; iter < 32; iter += 1) {
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = pos.get(items[i]!.id)!;
        const b = pos.get(items[j]!.id)!;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz) || 0.01;
        const minDist = items[i]!.radius + items[j]!.radius + gap;
        if (dist < minDist) {
          const push = ((minDist - dist) / dist) * 0.5;
          a.x -= dx * push;
          a.z -= dz * push;
          b.x += dx * push;
          b.z += dz * push;
        }
      }
    }
  }

  let cx = 0;
  let cz = 0;
  for (const p of pos.values()) {
    cx += p.x;
    cz += p.z;
  }
  cx /= items.length;
  cz /= items.length;
  for (const p of pos.values()) {
    p.x -= cx;
    p.z -= cz;
  }

  return pos;
}

function nearestValue(arr: number[], target: number): number {
  let best = arr[0] ?? target;
  let bestDist = Math.abs(best - target);
  for (const v of arr) {
    const d = Math.abs(v - target);
    if (d < bestDist) {
      best = v;
      bestDist = d;
    }
  }
  return best;
}

/**
 * 건물 A에서 건물 B까지 도시의 실제 직교 아스팔트 도로(교차로)를 따라 주행하는 웨이포인트 생성
 */
function buildOrthogonalBusWaypoints(
  city: WorldCity,
  src: WorldBuilding,
  dst: WorldBuilding,
  y = 0.42,
): Array<[number, number, number]> {
  const { roadXs, roadZs } = city.streetGrid;
  const sRoadZ = city.worldZ + nearestValue(roadZs, src.z + BLOCK_STEP * 0.48);
  const dRoadZ = city.worldZ + nearestValue(roadZs, dst.z + BLOCK_STEP * 0.48);
  const midRoadX = city.worldX + nearestValue(roadXs, (src.x + dst.x) / 2);

  const raw: Array<[number, number, number]> = [
    [src.worldX, y, sRoadZ],
    [midRoadX, y, sRoadZ],
    [midRoadX, y, dRoadZ],
    [dst.worldX, y, dRoadZ],
  ];

  // 중복 인접 포인트 제거
  const clean: Array<[number, number, number]> = [];
  for (const pt of raw) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[2] - prev[2]) > 0.15) {
      clean.push(pt);
    }
  }
  return clean.length >= 2 ? clean : [[src.worldX, y, sRoadZ], [dst.worldX, y, dRoadZ]];
}

export function buildCodeWorldModel(
  graph: CodeGraph,
  wikiPages: WikiPage[],
  options: {
    allowedEdgeKinds: Set<CodeEdgeKind>;
    showAuxiliary?: boolean;
  },
): CodeWorldModel {
  const showAuxiliary = options.showAuxiliary ?? false;

  const filesByCategory = new Map<string, CodeNode[]>();
  const symbolCountByFile = new Map<string, number>();
  let auxiliaryHiddenCount = 0;

  for (const n of graph.nodes) {
    if (n.kind === 'file') {
      if (isAuxiliaryNode(n) && !showAuxiliary) {
        auxiliaryHiddenCount += 1;
        continue;
      }
      const list = filesByCategory.get(n.categoryKey) ?? [];
      list.push(n);
      filesByCategory.set(n.categoryKey, list);
    } else if (['class', 'interface', 'function', 'method'].includes(n.kind) && n.filePath) {
      if (isAuxiliaryNode(n) && !showAuxiliary) continue;
      const fileKey = `file:${n.filePath}`;
      symbolCountByFile.set(fileKey, (symbolCountByFile.get(fileKey) ?? 0) + 1);
    }
  }

  const categoryNodes = graph.nodes
    .filter((n) => n.kind === 'category' && (filesByCategory.get(n.canonicalKey)?.length ?? 0) > 0)
    .sort((a, b) => a.canonicalKey.localeCompare(b.canonicalKey));

  const buildingByKey = new Map<string, WorldBuilding>();
  const cityById = new Map<string, WorldCity>();
  const fileKeyToCityId = new Map<string, string>();
  const fileKeyToCountryKey = new Map<string, string>();

  const nodeKeyToFileKey = new Map<string, string>();
  for (const n of graph.nodes) {
    if (n.kind === 'file') nodeKeyToFileKey.set(n.canonicalKey, n.canonicalKey);
    else if (n.filePath) nodeKeyToFileKey.set(n.canonicalKey, `file:${n.filePath}`);
  }

  const preliminaryCountries: Array<{
    cat: CodeNode;
    cities: WorldCity[];
    radius: number;
    fileCount: number;
    symbolCount: number;
  }> = [];

  for (const cat of categoryNodes) {
    const catFiles = (filesByCategory.get(cat.canonicalKey) ?? []).sort((a, b) =>
      (a.filePath ?? a.canonicalKey).localeCompare(b.filePath ?? b.canonicalKey),
    );

    const cityGroups = new Map<string, CodeNode[]>();
    for (const file of catFiles) {
      const seg = resolveCitySegment(file.filePath ?? file.name, cat.name);
      const list = cityGroups.get(seg) ?? [];
      list.push(file);
      cityGroups.set(seg, list);
    }

    const sortedCityNames = Array.from(cityGroups.keys()).sort();
    const cityPlans: Array<{
      id: string;
      name: string;
      files: CodeNode[];
      cols: number;
      rows: number;
      halfW: number;
      halfD: number;
      radius: number;
    }> = [];

    for (const cityName of sortedCityNames) {
      const files = cityGroups.get(cityName)!;
      const cityId = `${cat.canonicalKey}::${cityName}`;
      const cols = Math.max(2, Math.ceil(Math.sqrt(files.length + 1)));
      const rows = Math.max(2, Math.ceil((files.length + 1) / cols));
      const halfW = (cols * BLOCK_STEP) / 2 + 1.4;
      const halfD = (rows * BLOCK_STEP) / 2 + 1.4;
      const radius = Math.hypot(halfW, halfD) + 2.2;
      cityPlans.push({ id: cityId, name: cityName, files, cols, rows, halfW, halfD, radius });
    }

    // 도시 간 넉넉한 초원·철도 공간 확보
    const cityCenters = layoutCirclesWithoutOverlap(
      cityPlans.map((c) => ({ id: c.id, radius: c.radius })),
      14,
    );

    const cities: WorldCity[] = [];
    let countrySymbolCount = 0;

    for (const plan of cityPlans) {
      const center = cityCenters.get(plan.id) ?? { x: 0, z: 0 };
      const buildings: WorldBuilding[] = [];

      // 직교 도로선 좌표 계산 (블록 경계마다 아스팔트 도로 배치)
      const roadXs: number[] = [];
      for (let c = 0; c <= plan.cols; c += 1) {
        roadXs.push((c - plan.cols / 2) * BLOCK_STEP);
      }
      const roadZs: number[] = [];
      for (let r = 0; r <= plan.rows; r += 1) {
        roadZs.push((r - plan.rows / 2) * BLOCK_STEP);
      }

      // 각 블록 중심 슬롯 계산
      const slots: Array<[number, number]> = [];
      for (let r = 0; r < plan.rows; r += 1) {
        for (let c = 0; c < plan.cols; c += 1) {
          const sx = (c - (plan.cols - 1) / 2) * BLOCK_STEP;
          const sz = (r - (plan.rows - 1) / 2) * BLOCK_STEP;
          slots.push([sx, sz]);
        }
      }
      slots.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
      const libSlot = slots.shift() ?? [0, 0];

      const cityFileKeys = new Set<string>();

      plan.files.forEach((file, idx) => {
        const slot = slots[idx] ?? [(idx % plan.cols) * BLOCK_STEP, Math.floor(idx / plan.cols) * BLOCK_STEP];
        const symCount = symbolCountByFile.get(file.canonicalKey) ?? 0;
        const lineCount = Math.max(1, (file.endLine ?? 30) - (file.startLine ?? 1) + 1);
        countrySymbolCount += symCount;

        const height = Math.min(
          6.0,
          Math.max(1.2, 1.1 + Math.log2(symCount + 2) * 0.72 + Math.log2(lineCount + 10) * 0.18),
        );
        const seed = hashStr(file.canonicalKey);
        const aux = isAuxiliaryNode(file);

        const building: WorldBuilding = {
          id: file.canonicalKey,
          canonicalKey: file.canonicalKey,
          name: file.name,
          filePath: file.filePath ?? file.name,
          language: file.language ?? 'other',
          categoryKey: cat.canonicalKey,
          cityId: plan.id,
          symbolCount: symCount,
          lineCount,
          isAuxiliary: aux,
          x: slot[0],
          z: slot[1],
          worldX: 0, // 국가 좌표 확정 후 채움
          worldZ: 0,
          width: aux ? 1.65 : 2.1 + (seed % 3) * 0.2,
          depth: aux ? 1.65 : 2.0 + ((seed >> 2) % 3) * 0.2,
          height,
          styleVariant: seed % 6,
          level: symCount >= 11 || lineCount >= 260 ? 3 : symCount >= 4 || lineCount >= 85 ? 2 : 1,
          zone: aux ? 'industrial' : 'commercial',
          wallColor: aux ? '#c8d0d6' : WALL_PALETTE[seed % WALL_PALETTE.length]!,
          roofColor: aux ? '#7a8a96' : ROOF_PALETTE[(seed >> 3) % ROOF_PALETTE.length]!,
        };

        buildings.push(building);
        buildingByKey.set(building.canonicalKey, building);
        fileKeyToCityId.set(building.canonicalKey, plan.id);
        fileKeyToCountryKey.set(building.canonicalKey, cat.canonicalKey);
        cityFileKeys.add(building.canonicalKey);
      });

      const matchedWiki = wikiPages
        .filter((page) => {
          const slugLower = page.slug.toLowerCase();
          const titleLower = page.title.toLowerCase();
          const cityLower = plan.name.toLowerCase();
          const countryLower = cat.name.toLowerCase();

          const referencesCityNode = page.blocks.some((b) =>
            b.sourceKeys.some((k) => {
              if (cityFileKeys.has(k)) return true;
              if (k === cat.canonicalKey && plan.name === 'core') return true;
              if (k.startsWith('symbol:')) {
                const fileKey = nodeKeyToFileKey.get(k);
                return Boolean(fileKey && cityFileKeys.has(fileKey));
              }
              return false;
            }),
          );
          if (referencesCityNode) return true;
          if (cityLower !== 'core' && (slugLower.includes(cityLower) || titleLower.includes(cityLower))) {
            return true;
          }
          if (plan.name === 'core' && (slugLower === countryLower || slugLower === 'architecture')) {
            return true;
          }
          return false;
        })
        .map((p) => ({
          id: p.id,
          slug: p.slug,
          title: p.title,
          category: p.category,
          hasStale: p.blocks.some((b) => b.isStale),
        }));

      const library: CityLibrary = {
        id: `library:${plan.id}`,
        cityId: plan.id,
        cityName: plan.name,
        countryKey: cat.canonicalKey,
        x: libSlot[0],
        z: libSlot[1],
        worldX: 0,
        worldZ: 0,
        wikiPages: matchedWiki,
        hasWiki: matchedWiki.length > 0,
      };

      const city: WorldCity = {
        id: plan.id,
        name: plan.name,
        countryKey: cat.canonicalKey,
        x: center.x,
        z: center.z,
        worldX: 0,
        worldZ: 0,
        radius: plan.radius,
        streetGrid: {
          roadXs,
          roadZs,
          halfW: plan.halfW,
          halfD: plan.halfD,
          blockStep: BLOCK_STEP,
        },
        buildings,
        library,
        busRoutes: [],
        externalConnections: 0,
      };

      cities.push(city);
      cityById.set(city.id, city);
    }

    let maxExtent = 18;
    for (const c of cities) {
      maxExtent = Math.max(maxExtent, Math.hypot(c.x, c.z) + c.radius + 7);
    }
    preliminaryCountries.push({
      cat,
      cities,
      radius: maxExtent,
      fileCount: catFiles.length,
      symbolCount: countrySymbolCount,
    });
  }

  // 국가 섬 간 넉넉한 바다 간격
  const countryCenters = layoutCirclesWithoutOverlap(
    preliminaryCountries.map((c) => ({ id: c.cat.canonicalKey, radius: c.radius })),
    28,
  );

  const countries: WorldCountry[] = [];
  const countryByKey = new Map<string, WorldCountry>();

  preliminaryCountries.forEach((pc, idx) => {
    const center = countryCenters.get(pc.cat.canonicalKey) ?? { x: 0, z: 0 };
    const biome = COUNTRY_BIOMES[idx % COUNTRY_BIOMES.length]!;

    // 모든 도시·도서관·건물에 연속 세계 절대 좌표 부여
    for (const city of pc.cities) {
      city.worldX = center.x + city.x;
      city.worldZ = center.z + city.z;
      city.library.worldX = city.worldX + city.library.x;
      city.library.worldZ = city.worldZ + city.library.z;
      for (const b of city.buildings) {
        b.worldX = city.worldX + b.x;
        b.worldZ = city.worldZ + b.z;
      }
    }

    const country: WorldCountry = {
      key: pc.cat.canonicalKey,
      name: pc.cat.name,
      x: center.x,
      z: center.z,
      radius: pc.radius,
      groundColor: biome.ground,
      accentColor: biome.accent,
      cities: pc.cities,
      railRoutes: [],
      fileCount: pc.fileCount,
      symbolCount: pc.symbolCount,
    };
    countries.push(country);
    countryByKey.set(country.key, country);
  });

  // 실제 정적 분석 엣지를 연속 세계 절대 좌표 기반 항공(비행기) / 철도(기차) / 직교 도로(버스) 경로로 집계
  const flightAcc = new Map<string, TransportRoute>();
  const railAccByCountry = new Map<string, Map<string, TransportRoute>>();
  const busAccByCity = new Map<string, Map<string, TransportRoute>>();

  for (const edge of graph.edges) {
    if (edge.kind === 'contains') continue;
    if (!options.allowedEdgeKinds.has(edge.kind)) continue;

    const srcFileKey = nodeKeyToFileKey.get(edge.sourceKey);
    const dstFileKey = nodeKeyToFileKey.get(edge.targetKey);
    if (!srcFileKey || !dstFileKey || srcFileKey === dstFileKey) continue;

    const srcBuilding = buildingByKey.get(srcFileKey);
    const dstBuilding = buildingByKey.get(dstFileKey);
    if (!srcBuilding || !dstBuilding) continue;

    const srcCountryKey = fileKeyToCountryKey.get(srcFileKey)!;
    const dstCountryKey = fileKeyToCountryKey.get(dstFileKey)!;
    const srcCityId = fileKeyToCityId.get(srcFileKey)!;
    const dstCityId = fileKeyToCityId.get(dstFileKey)!;

    if (srcCountryKey !== dstCountryKey) {
      const srcCountry = countryByKey.get(srcCountryKey)!;
      const dstCountry = countryByKey.get(dstCountryKey)!;
      const fKey = `${srcCountryKey}=>${dstCountryKey}::${edge.kind}`;
      const existing = flightAcc.get(fKey);
      if (existing) {
        existing.weight += edge.weight;
      } else {
        const start: [number, number, number] = [srcCountry.x, 8, srcCountry.z];
        const end: [number, number, number] = [dstCountry.x, 8, dstCountry.z];
        flightAcc.set(fKey, {
          id: `flight:${fKey}`,
          mode: 'airplane',
          sourceId: srcCountryKey,
          targetId: dstCountryKey,
          sourceLabel: srcCountry.name,
          targetLabel: dstCountry.name,
          kind: edge.kind,
          weight: edge.weight,
          start,
          end,
          waypoints: [start, end],
        });
      }
      cityById.get(srcCityId)!.externalConnections += 1;
      cityById.get(dstCityId)!.externalConnections += 1;
    } else if (srcCityId !== dstCityId) {
      const srcCity = cityById.get(srcCityId)!;
      const dstCity = cityById.get(dstCityId)!;
      const countryRailMap = railAccByCountry.get(srcCountryKey) ?? new Map<string, TransportRoute>();
      railAccByCountry.set(srcCountryKey, countryRailMap);
      const rKey = `${srcCityId}=>${dstCityId}::${edge.kind}`;
      const existing = countryRailMap.get(rKey);
      if (existing) {
        existing.weight += edge.weight;
      } else {
        const start: [number, number, number] = [srcCity.worldX, 0.55, srcCity.worldZ];
        const end: [number, number, number] = [dstCity.worldX, 0.55, dstCity.worldZ];
        countryRailMap.set(rKey, {
          id: `rail:${rKey}`,
          mode: 'train',
          sourceId: srcCityId,
          targetId: dstCityId,
          sourceLabel: srcCity.name,
          targetLabel: dstCity.name,
          kind: edge.kind,
          weight: edge.weight,
          start,
          end,
          waypoints: [start, end],
        });
      }
    } else {
      const city = cityById.get(srcCityId)!;
      const cityBusMap = busAccByCity.get(srcCityId) ?? new Map<string, TransportRoute>();
      busAccByCity.set(srcCityId, cityBusMap);
      const bKey = `${srcFileKey}=>${dstFileKey}::${edge.kind}`;
      const existing = cityBusMap.get(bKey);
      if (existing) {
        existing.weight += edge.weight;
      } else {
        const waypoints = buildOrthogonalBusWaypoints(city, srcBuilding, dstBuilding, 0.45);
        cityBusMap.set(bKey, {
          id: `bus:${bKey}`,
          mode: 'bus',
          sourceId: srcFileKey,
          targetId: dstFileKey,
          sourceLabel: srcBuilding.name,
          targetLabel: dstBuilding.name,
          kind: edge.kind,
          weight: edge.weight,
          start: waypoints[0]!,
          end: waypoints[waypoints.length - 1]!,
          waypoints,
        });
      }
    }
  }

  for (const country of countries) {
    const railMap = railAccByCountry.get(country.key);
    country.railRoutes = railMap
      ? Array.from(railMap.values()).sort((a, b) => b.weight - a.weight)
      : [];
    for (const city of country.cities) {
      const busMap = busAccByCity.get(city.id);
      city.busRoutes = busMap
        ? Array.from(busMap.values()).sort((a, b) => b.weight - a.weight)
        : [];
    }
  }

  const flightRoutes = Array.from(flightAcc.values()).sort((a, b) => b.weight - a.weight);

  return {
    countries,
    countryByKey,
    cityById,
    buildingByKey,
    flightRoutes,
    auxiliaryHiddenCount,
  };
}

/**
 * MiniPoly navigation/network.ts의 도로 그래프 BFS 최단경로 탐색 이식.
 * 건물 A의 진입 도로 타일에서 건물 B의 진입 도로 타일까지 실제 생성된 도로망 타일 위만 따라 주행한다.
 */
export function routeRoadPathBFS(
  roads: Record<string, RoadTile>,
  fromTile: TileCoord,
  toTile: TileCoord,
): TileCoord[] {
  const startKey = `${fromTile.x},${fromTile.z}`;
  const endKey = `${toTile.x},${toTile.z}`;
  if (!roads[startKey] || !roads[endKey]) {
    return [fromTile, toTile];
  }
  if (startKey === endKey) return [fromTile];

  const queue: string[] = [startKey];
  const prev = new Map<string, string | null>([[startKey, null]]);

  for (let i = 0; i < queue.length; i += 1) {
    const curKey = queue[i]!;
    if (curKey === endKey) break;
    const cur = roads[curKey]!;
    const neighbors: TileCoord[] = [
      { x: cur.x + 1, z: cur.z },
      { x: cur.x - 1, z: cur.z },
      { x: cur.x, z: cur.z + 1 },
      { x: cur.x, z: cur.z - 1 },
    ];
    for (const n of neighbors) {
      const nk = `${n.x},${n.z}`;
      if (roads[nk] && !prev.has(nk)) {
        prev.set(nk, curKey);
        queue.push(nk);
      }
    }
  }

  if (!prev.has(endKey)) {
    return [fromTile, toTile];
  }

  const out: TileCoord[] = [];
  let cur: string | null = endKey;
  while (cur) {
    const rt = roads[cur]!;
    out.push({ x: rt.x, z: rt.z });
    cur = prev.get(cur) ?? null;
  }
  out.reverse();
  return out;
}

/**
 * 서버 SQLite에 영속 저장된 PersistedCodeWorld 상태와 최신 CodeGraph 엣지·WikiPage를 결합하여
 * 3D 렌더러용 CodeWorldModel을 복원한다. (도로·건물 좌표·레벨·시드 100% 보존 + 도로망 BFS 버스 경로)
 */
export function hydratePersistedCodeWorld(
  persisted: PersistedCodeWorld,
  graph: CodeGraph,
  wikiPages: WikiPage[],
  options: {
    allowedEdgeKinds: Set<CodeEdgeKind>;
    showAuxiliary?: boolean;
  },
): CodeWorldModel {
  const showAuxiliary = options.showAuxiliary ?? false;
  const countries: WorldCountry[] = [];
  const countryByKey = new Map<string, WorldCountry>();
  const cityById = new Map<string, WorldCity>();
  const buildingByKey = new Map<string, WorldBuilding>();
  const fileKeyToCityId = new Map<string, string>();
  const fileKeyToCountryKey = new Map<string, string>();
  const cityRoadLookup = new Map<string, Record<string, RoadTile>>();

  const nodeKeyToFileKey = new Map<string, string>();
  for (const n of graph.nodes) {
    if (n.kind === 'file') nodeKeyToFileKey.set(n.canonicalKey, n.canonicalKey);
    else if (n.filePath) nodeKeyToFileKey.set(n.canonicalKey, `file:${n.filePath}`);
  }

  let auxiliaryHiddenCount = 0;

  for (const pCountry of Object.values(persisted.countries).sort((a, b) => a.key.localeCompare(b.key))) {
    const biome = COUNTRY_BIOMES[pCountry.biomeIndex % COUNTRY_BIOMES.length]!;
    const cities: WorldCity[] = [];
    let countryFileCount = 0;
    let countrySymbolCount = 0;

    for (const pCity of Object.values(pCountry.cities).sort((a, b) => a.id.localeCompare(b.id))) {
      const worldX = pCountry.center.x + pCity.center.x;
      const worldZ = pCountry.center.z + pCity.center.z;
      const buildings: WorldBuilding[] = [];
      const cityFileKeys = new Set<string>();

      for (const pb of Object.values(pCity.buildings)) {
        if (pb.isAuxiliary && !showAuxiliary) {
          auxiliaryHiddenCount += 1;
          continue;
        }
        const bx = pb.tile.x * WORLD_TILE_SCALE;
        const bz = pb.tile.z * WORLD_TILE_SCALE;
        const height =
          pb.level === 3
            ? Math.min(6.4, 4.1 + Math.log2(pb.symbolCount + 2) * 0.45)
            : pb.level === 2
              ? Math.min(3.8, 2.35 + Math.log2(pb.symbolCount + 2) * 0.32)
              : Math.min(2.1, 1.15 + Math.log2(pb.lineCount + 8) * 0.14);

        const wallColor = pb.isAuxiliary
          ? '#c8d0d6'
          : pb.zone === 'downtown'
            ? '#d9e4ea'
            : WALL_PALETTE[pb.variant % WALL_PALETTE.length]!;
        const roofColor = pb.isAuxiliary
          ? '#7a8a96'
          : pb.zone === 'downtown'
            ? '#5e7e94'
            : ROOF_PALETTE[pb.variant % ROOF_PALETTE.length]!;

        const b: WorldBuilding = {
          id: pb.id,
          canonicalKey: pb.canonicalKey,
          name: pb.name,
          filePath: pb.filePath,
          language: pb.language,
          categoryKey: pCountry.key,
          cityId: pCity.id,
          symbolCount: pb.symbolCount,
          lineCount: pb.lineCount,
          isAuxiliary: pb.isAuxiliary,
          x: bx,
          z: bz,
          worldX: worldX + bx,
          worldZ: worldZ + bz,
          width: pb.level === 3 ? 2.45 : pb.level === 2 ? 2.15 : 1.8,
          depth: pb.level === 3 ? 2.35 : pb.level === 2 ? 2.05 : 1.7,
          height,
          styleVariant: pb.variant,
          level: pb.level,
          zone: pb.zone,
          entranceRoad: pb.entranceRoad,
          wallColor,
          roofColor,
        };
        buildings.push(b);
        buildingByKey.set(b.canonicalKey, b);
        fileKeyToCityId.set(b.canonicalKey, pCity.id);
        fileKeyToCountryKey.set(b.canonicalKey, pCountry.key);
        cityFileKeys.add(b.canonicalKey);
        countryFileCount += 1;
        countrySymbolCount += pb.symbolCount;
      }

      if (buildings.length === 0) continue;

      const matchedWiki = wikiPages
        .filter((page) => {
          const slugLower = page.slug.toLowerCase();
          const titleLower = page.title.toLowerCase();
          const cityLower = pCity.name.toLowerCase();
          const countryLower = pCountry.name.toLowerCase();
          const refsCity = page.blocks.some((bl) =>
            bl.sourceKeys.some((k) => {
              if (cityFileKeys.has(k)) return true;
              if (k === pCountry.key && pCity.name === 'core') return true;
              if (k.startsWith('symbol:')) {
                const fk = nodeKeyToFileKey.get(k);
                return Boolean(fk && cityFileKeys.has(fk));
              }
              return false;
            }),
          );
          if (refsCity) return true;
          if (cityLower !== 'core' && (slugLower.includes(cityLower) || titleLower.includes(cityLower))) {
            return true;
          }
          if (pCity.name === 'core' && (slugLower === countryLower || slugLower === 'architecture')) {
            return true;
          }
          return false;
        })
        .map((p) => ({
          id: p.id,
          slug: p.slug,
          title: p.title,
          category: p.category,
          hasStale: p.blocks.some((b) => b.isStale),
        }));

      const libX = pCity.libraryTile.x * WORLD_TILE_SCALE;
      const libZ = pCity.libraryTile.z * WORLD_TILE_SCALE;
      const cityRadius = (pCity.gridRadius + 2.2) * WORLD_TILE_SCALE;

      const city: WorldCity = {
        id: pCity.id,
        name: pCity.name,
        countryKey: pCountry.key,
        stage: pCity.stage,
        x: pCity.center.x,
        z: pCity.center.z,
        worldX,
        worldZ,
        radius: cityRadius,
        streetGrid: { roadXs: [], roadZs: [], halfW: cityRadius, halfD: cityRadius, blockStep: WORLD_TILE_SCALE },
        roadTiles: Object.values(pCity.roads),
        decorations: Object.values(pCity.decorations),
        buildings,
        library: {
          id: `library:${pCity.id}`,
          cityId: pCity.id,
          cityName: pCity.name,
          countryKey: pCountry.key,
          x: libX,
          z: libZ,
          worldX: worldX + libX,
          worldZ: worldZ + libZ,
          wikiPages: matchedWiki,
          hasWiki: matchedWiki.length > 0,
        },
        busRoutes: [],
        externalConnections: 0,
      };
      cities.push(city);
      cityById.set(city.id, city);
      cityRoadLookup.set(city.id, pCity.roads);
    }

    if (cities.length === 0) continue;

    const country: WorldCountry = {
      key: pCountry.key,
      name: pCountry.name,
      seed: pCountry.seed,
      x: pCountry.center.x,
      z: pCountry.center.z,
      radius: pCountry.radius,
      groundColor: biome.ground,
      accentColor: biome.accent,
      cities,
      railRoutes: [],
      fileCount: countryFileCount,
      symbolCount: countrySymbolCount,
    };
    countries.push(country);
    countryByKey.set(country.key, country);
  }

  // 실제 정적 분석 엣지 -> 비행기(국가 간) / 기차(도시 간) / BFS 도로망 버스(파일 간)
  const flightAcc = new Map<string, TransportRoute>();
  const railAccByCountry = new Map<string, Map<string, TransportRoute>>();
  const busAccByCity = new Map<string, Map<string, TransportRoute>>();

  for (const edge of graph.edges) {
    if (edge.kind === 'contains') continue;
    if (!options.allowedEdgeKinds.has(edge.kind)) continue;

    const srcFileKey = nodeKeyToFileKey.get(edge.sourceKey);
    const dstFileKey = nodeKeyToFileKey.get(edge.targetKey);
    if (!srcFileKey || !dstFileKey || srcFileKey === dstFileKey) continue;

    const srcBuilding = buildingByKey.get(srcFileKey);
    const dstBuilding = buildingByKey.get(dstFileKey);
    if (!srcBuilding || !dstBuilding) continue;

    const srcCountryKey = fileKeyToCountryKey.get(srcFileKey)!;
    const dstCountryKey = fileKeyToCountryKey.get(dstFileKey)!;
    const srcCityId = fileKeyToCityId.get(srcFileKey)!;
    const dstCityId = fileKeyToCityId.get(dstFileKey)!;

    if (srcCountryKey !== dstCountryKey) {
      const srcCountry = countryByKey.get(srcCountryKey)!;
      const dstCountry = countryByKey.get(dstCountryKey)!;
      const fKey = `${srcCountryKey}=>${dstCountryKey}::${edge.kind}`;
      const existing = flightAcc.get(fKey);
      if (existing) existing.weight += edge.weight;
      else {
        const start: [number, number, number] = [srcCountry.x, 9, srcCountry.z];
        const end: [number, number, number] = [dstCountry.x, 9, dstCountry.z];
        flightAcc.set(fKey, {
          id: `flight:${fKey}`,
          mode: 'airplane',
          sourceId: srcCountryKey,
          targetId: dstCountryKey,
          sourceLabel: srcCountry.name,
          targetLabel: dstCountry.name,
          kind: edge.kind,
          weight: edge.weight,
          start,
          end,
          waypoints: [start, end],
        });
      }
      cityById.get(srcCityId)!.externalConnections += 1;
      cityById.get(dstCityId)!.externalConnections += 1;
    } else if (srcCityId !== dstCityId) {
      const srcCity = cityById.get(srcCityId)!;
      const dstCity = cityById.get(dstCityId)!;
      const countryRailMap = railAccByCountry.get(srcCountryKey) ?? new Map<string, TransportRoute>();
      railAccByCountry.set(srcCountryKey, countryRailMap);
      const rKey = `${srcCityId}=>${dstCityId}::${edge.kind}`;
      const existing = countryRailMap.get(rKey);
      if (existing) existing.weight += edge.weight;
      else {
        const start: [number, number, number] = [srcCity.worldX, 0.55, srcCity.worldZ];
        const end: [number, number, number] = [dstCity.worldX, 0.55, dstCity.worldZ];
        countryRailMap.set(rKey, {
          id: `rail:${rKey}`,
          mode: 'train',
          sourceId: srcCityId,
          targetId: dstCityId,
          sourceLabel: srcCity.name,
          targetLabel: dstCity.name,
          kind: edge.kind,
          weight: edge.weight,
          start,
          end,
          waypoints: [start, end],
        });
      }
    } else {
      const city = cityById.get(srcCityId)!;
      const cityBusMap = busAccByCity.get(srcCityId) ?? new Map<string, TransportRoute>();
      busAccByCity.set(srcCityId, cityBusMap);
      const bKey = `${srcFileKey}=>${dstFileKey}::${edge.kind}`;
      const existing = cityBusMap.get(bKey);
      if (existing) existing.weight += edge.weight;
      else {
        const roads = cityRoadLookup.get(srcCityId) ?? {};
        const fromRoad = srcBuilding.entranceRoad ?? { x: 0, z: 0 };
        const toRoad = dstBuilding.entranceRoad ?? { x: 0, z: 0 };
        const tilePath = routeRoadPathBFS(roads, fromRoad, toRoad);
        const waypoints: Array<[number, number, number]> = tilePath.map((t) => [
          city.worldX + t.x * WORLD_TILE_SCALE,
          0.48,
          city.worldZ + t.z * WORLD_TILE_SCALE,
        ]);
        if (waypoints.length < 2) {
          waypoints.push([dstBuilding.worldX, 0.48, dstBuilding.worldZ]);
        }
        cityBusMap.set(bKey, {
          id: `bus:${bKey}`,
          mode: 'bus',
          sourceId: srcFileKey,
          targetId: dstFileKey,
          sourceLabel: srcBuilding.name,
          targetLabel: dstBuilding.name,
          kind: edge.kind,
          weight: edge.weight,
          start: waypoints[0]!,
          end: waypoints[waypoints.length - 1]!,
          waypoints,
        });
      }
    }
  }

  for (const country of countries) {
    const railMap = railAccByCountry.get(country.key);
    country.railRoutes = railMap ? Array.from(railMap.values()).sort((a, b) => b.weight - a.weight) : [];
    for (const city of country.cities) {
      const busMap = busAccByCity.get(city.id);
      city.busRoutes = busMap ? Array.from(busMap.values()).sort((a, b) => b.weight - a.weight) : [];
    }
  }

  const latestGrowth =
    persisted.growthLog.length > 0 ? persisted.growthLog[persisted.growthLog.length - 1]! : null;

  return {
    worldSeed: persisted.worldSeed,
    generationCount: persisted.generationCount,
    latestGrowth,
    countries,
    countryByKey,
    cityById,
    buildingByKey,
    flightRoutes: Array.from(flightAcc.values()).sort((a, b) => b.weight - a.weight),
    auxiliaryHiddenCount,
  };
}
