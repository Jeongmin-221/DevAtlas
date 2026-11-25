import type { CodeEdgeKind, CodeGraph, CodeNode, WikiPage } from '@devatlas/shared';
import { isAuxiliaryNode } from '../graph/layout';

export type CodeWorldLevel = 'world' | 'country' | 'city';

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
  width: number;
  depth: number;
  height: number;
  styleVariant: number;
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
  wikiPages: Array<{ id: string; slug: string; title: string; category: string; hasStale: boolean }>;
  hasWiki: boolean;
}

export interface WorldCity {
  id: string;
  name: string;
  countryKey: string;
  /** 국가 로컬 좌표 */
  x: number;
  z: number;
  radius: number;
  buildings: WorldBuilding[];
  library: CityLibrary;
  busRoutes: TransportRoute[];
  /** 외부 도시/국가와의 연결 요약 */
  externalConnections: number;
}

export interface WorldCountry {
  key: string;
  name: string;
  /** 세계 지도 좌표 */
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
}

export interface CodeWorldModel {
  countries: WorldCountry[];
  countryByKey: Map<string, WorldCountry>;
  cityById: Map<string, WorldCity>;
  buildingByKey: Map<string, WorldBuilding>;
  flightRoutes: TransportRoute[];
  auxiliaryHiddenCount: number;
}

// MiniPoly 영감 파스텔 국가 지형 & 강조 팔레트
const COUNTRY_BIOMES = [
  { ground: '#9ac78d', accent: '#4f8da6' }, // Green Valley
  { ground: '#a9c69a', accent: '#c87d65' }, // River Town
  { ground: '#b4c59b', accent: '#6d9b8f' }, // Blue Coast
  { ground: '#99b28c', accent: '#9d7fb2' }, // Mountain Basin
  { ground: '#b8c996', accent: '#d19a56' }, // Meadow
  { ground: '#a3bfa2', accent: '#5f87b8' }, // Highland
];

const WALL_PALETTE = ['#e8b49c', '#dfc092', '#e3c4a6', '#efc9ae', '#d9e4ea', '#ece3cf'];
const ROOF_PALETTE = ['#b47562', '#977968', '#c89375', '#6e8ea4', '#7d9b85', '#a47766'];

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * 실제 파일 경로에서 국가(카테고리) 아래의 '도시(하위 모듈/디렉터리)' 이름을 추출한다.
 * 프로젝트 폴더 깊이가 1단계이든 5단계이든 자연스럽게 1개 도시로 집계한다.
 */
function resolveCitySegment(filePath: string, countryName: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const prefix = countryName === 'root' ? '' : `${countryName}/`;
  const remainder = prefix && normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
  const parts = remainder.split('/').filter(Boolean);
  if (parts.length <= 1) {
    return 'core';
  }
  // src/ 하위가 바로 나오는 경우 (예: packages/core/src/services/a.ts -> services)
  if (parts[0] === 'src' && parts.length >= 3) {
    return parts[1]!;
  }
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
  const ringR = Math.max(avgR * 2.2, Math.sqrt(items.length) * (avgR + gap * 0.75));
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  items.forEach((item, idx) => {
    const r = idx === 0 ? 0 : Math.sqrt(idx / items.length) * ringR;
    const theta = goldenAngle * idx;
    pos.set(item.id, { x: Math.cos(theta) * r, z: Math.sin(theta) * r });
  });

  // 결정적 반발 완화로 섬/도시 간 겹침 완전 방지
  for (let iter = 0; iter < 28; iter += 1) {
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

  // 중심 정렬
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

/**
 * 실제 정적 분석 CodeGraph와 LLM WikiPage 목록을
 * 세계(프로젝트) -> 국가(카테고리) -> 도시(하위 모듈) -> 건물(파일) + 도서관(위키) + 교통 경로로 매핑한다.
 */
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

  // 심볼 키 -> 파일 키 매핑 (호출/상속 엣지를 파일 단위로 집계하기 위함)
  const nodeKeyToFileKey = new Map<string, string>();
  for (const n of graph.nodes) {
    if (n.kind === 'file') {
      nodeKeyToFileKey.set(n.canonicalKey, n.canonicalKey);
    } else if (n.filePath) {
      nodeKeyToFileKey.set(n.canonicalKey, `file:${n.filePath}`);
    }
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

    // 1. 국가 내부 파일들을 하위 모듈(도시) 단위로 그룹화
    const cityGroups = new Map<string, CodeNode[]>();
    for (const file of catFiles) {
      const seg = resolveCitySegment(file.filePath ?? file.name, cat.name);
      const list = cityGroups.get(seg) ?? [];
      list.push(file);
      cityGroups.set(seg, list);
    }

    const sortedCityNames = Array.from(cityGroups.keys()).sort();
    const cityPlans: Array<{ id: string; name: string; files: CodeNode[]; radius: number }> = [];

    for (const cityName of sortedCityNames) {
      const files = cityGroups.get(cityName)!;
      const cityId = `${cat.canonicalKey}::${cityName}`;
      const cols = Math.max(2, Math.ceil(Math.sqrt(files.length + 1)));
      const cityRadius = Math.max(6.2, cols * 1.95 + 2.6);
      cityPlans.push({ id: cityId, name: cityName, files, radius: cityRadius });
    }

    const cityCenters = layoutCirclesWithoutOverlap(
      cityPlans.map((c) => ({ id: c.id, radius: c.radius })),
      5.5,
    );

    const cities: WorldCity[] = [];
    let countrySymbolCount = 0;

    for (const plan of cityPlans) {
      const center = cityCenters.get(plan.id) ?? { x: 0, z: 0 };
      const buildings: WorldBuilding[] = [];

      // 도시 내부 건물 배치: 중앙 광장에 도서관 배치, 주변 도로 블록에 파일 건물 배치
      const cols = Math.max(2, Math.ceil(Math.sqrt(plan.files.length + 1)));
      const step = 3.1;
      const slots: Array<[number, number]> = [];
      const rows = Math.ceil((plan.files.length + 1) / cols);
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const sx = (c - (cols - 1) / 2) * step;
          const sz = (r - (rows - 1) / 2) * step;
          slots.push([sx, sz]);
        }
      }
      // 도서관 위치 = 중심에 가장 가까운 슬롯
      slots.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
      const libSlot = slots.shift() ?? [0, 0];

      const cityFileKeys = new Set<string>();

      plan.files.forEach((file, idx) => {
        const slot = slots[idx] ?? [(idx % cols) * step, Math.floor(idx / cols) * step];
        const symCount = symbolCountByFile.get(file.canonicalKey) ?? 0;
        const lineCount = Math.max(1, (file.endLine ?? 30) - (file.startLine ?? 1) + 1);
        countrySymbolCount += symCount;

        // 로그 스케일로 건물 높이 균형 유지 (극단적으로 큰 파일이 도시를 망치지 않게 제한)
        const height = Math.min(5.2, Math.max(1.05, 0.95 + Math.log2(symCount + 2) * 0.65 + Math.log2(lineCount + 10) * 0.16));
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
          width: aux ? 1.25 : 1.5 + (seed % 3) * 0.14,
          depth: aux ? 1.25 : 1.45 + ((seed >> 2) % 3) * 0.14,
          height,
          styleVariant: seed % 6,
          wallColor: aux ? '#c8d0d6' : WALL_PALETTE[seed % WALL_PALETTE.length]!,
          roofColor: aux ? '#7a8a96' : ROOF_PALETTE[(seed >> 3) % ROOF_PALETTE.length]!,
        };

        buildings.push(building);
        buildingByKey.set(building.canonicalKey, building);
        fileKeyToCityId.set(building.canonicalKey, plan.id);
        fileKeyToCountryKey.set(building.canonicalKey, cat.canonicalKey);
        cityFileKeys.add(building.canonicalKey);
      });

      // 이 도시(모듈)와 관련된 기존 LLM 위키 페이지 매칭 (없는 경우 빈 상태 유지, 임의 생성 금지)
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
        wikiPages: matchedWiki,
        hasWiki: matchedWiki.length > 0,
      };

      const city: WorldCity = {
        id: plan.id,
        name: plan.name,
        countryKey: cat.canonicalKey,
        x: center.x,
        z: center.z,
        radius: plan.radius,
        buildings,
        library,
        busRoutes: [],
        externalConnections: 0,
      };

      cities.push(city);
      cityById.set(city.id, city);
    }

    // 국가 섬 반경 계산
    let maxExtent = 10;
    for (const c of cities) {
      maxExtent = Math.max(maxExtent, Math.hypot(c.x, c.z) + c.radius + 3.2);
    }
    preliminaryCountries.push({
      cat,
      cities,
      radius: Math.min(34, maxExtent),
      fileCount: catFiles.length,
      symbolCount: countrySymbolCount,
    });
  }

  // 2. 세계 지도 상 국가 섬 배치 (겹침 없음)
  const countryCenters = layoutCirclesWithoutOverlap(
    preliminaryCountries.map((c) => ({ id: c.cat.canonicalKey, radius: c.radius })),
    12,
  );

  const countries: WorldCountry[] = [];
  const countryByKey = new Map<string, WorldCountry>();

  preliminaryCountries.forEach((pc, idx) => {
    const center = countryCenters.get(pc.cat.canonicalKey) ?? { x: 0, z: 0 };
    const biome = COUNTRY_BIOMES[idx % COUNTRY_BIOMES.length]!;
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

  // 3. 실제 정적 분석 엣지를 비행기(국가 간) / 기차(도시 간) / 버스(파일 간) 경로로 집계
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
      // 국가 간 의존성 -> 비행 항로
      const srcCountry = countryByKey.get(srcCountryKey)!;
      const dstCountry = countryByKey.get(dstCountryKey)!;
      const fKey = `${srcCountryKey}=>${dstCountryKey}::${edge.kind}`;
      const existing = flightAcc.get(fKey);
      if (existing) {
        existing.weight += edge.weight;
      } else {
        flightAcc.set(fKey, {
          id: `flight:${fKey}`,
          mode: 'airplane',
          sourceId: srcCountryKey,
          targetId: dstCountryKey,
          sourceLabel: srcCountry.name,
          targetLabel: dstCountry.name,
          kind: edge.kind,
          weight: edge.weight,
          start: [srcCountry.x, 4.2, srcCountry.z],
          end: [dstCountry.x, 4.2, dstCountry.z],
        });
      }
      cityById.get(srcCityId)!.externalConnections += 1;
      cityById.get(dstCityId)!.externalConnections += 1;
    } else if (srcCityId !== dstCityId) {
      // 같은 국가 내 도시 간 의존성 -> 철도(기차)
      const srcCity = cityById.get(srcCityId)!;
      const dstCity = cityById.get(dstCityId)!;
      const countryRailMap = railAccByCountry.get(srcCountryKey) ?? new Map<string, TransportRoute>();
      railAccByCountry.set(srcCountryKey, countryRailMap);
      const rKey = `${srcCityId}=>${dstCityId}::${edge.kind}`;
      const existing = countryRailMap.get(rKey);
      if (existing) {
        existing.weight += edge.weight;
      } else {
        countryRailMap.set(rKey, {
          id: `rail:${rKey}`,
          mode: 'train',
          sourceId: srcCityId,
          targetId: dstCityId,
          sourceLabel: srcCity.name,
          targetLabel: dstCity.name,
          kind: edge.kind,
          weight: edge.weight,
          start: [srcCity.x, 0.45, srcCity.z],
          end: [dstCity.x, 0.45, dstCity.z],
        });
      }
    } else {
      // 같은 도시 내 파일 간 의존성/호출 -> 도로(버스)
      const cityBusMap = busAccByCity.get(srcCityId) ?? new Map<string, TransportRoute>();
      busAccByCity.set(srcCityId, cityBusMap);
      const bKey = `${srcFileKey}=>${dstFileKey}::${edge.kind}`;
      const existing = cityBusMap.get(bKey);
      if (existing) {
        existing.weight += edge.weight;
      } else {
        cityBusMap.set(bKey, {
          id: `bus:${bKey}`,
          mode: 'bus',
          sourceId: srcFileKey,
          targetId: dstFileKey,
          sourceLabel: srcBuilding.name,
          targetLabel: dstBuilding.name,
          kind: edge.kind,
          weight: edge.weight,
          start: [srcBuilding.x, 0.35, srcBuilding.z],
          end: [dstBuilding.x, 0.35, dstBuilding.z],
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
