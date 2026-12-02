import * as THREE from 'three';
import type { PersistedBuilding, PersistedCodeWorld } from '@devatlas/shared';
import { LAND_TILE_HEIGHT, type ContinentModel, type PlacedTile } from './map-layout';
import { WORKSHOP_MODELS, type MapAssetPack, type PropName } from './map-assets';

/**
 * 분석 모드: 세계지도 대륙의 도시를 그대로 키워 코드베이스 도시로 쓴다.
 * - 도시 사이 빈 평지에는 짧은 연결 도로만 놓는다.
 * - 최상위 폴더는 구역으로, 파일과 파일 묶음은 건물로 보여 준다.
 * - 구역마다 도서관 한 채 (누르면 그 프로젝트 도서관).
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

/** 구역 색 (바닥 색판 · 이름표) */
const DISTRICT_COLORS = ['#6c8cff', '#f59e0b', '#10b981', '#ef6f9a', '#8b5cf6', '#06b6d4', '#f97316', '#84cc16', '#e879f9', '#14b8a6'];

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
  color: string;
  files: PersistedBuilding[];
  cells: Array<{ x: number; z: number; top: number }>;
  labelPos: THREE.Vector3 | null;
}

type BuildingContents =
  | { kind: 'file'; building: PersistedBuilding }
  | { kind: 'group'; name: string; files: PersistedBuilding[] };

export type CodeBuildingSpot = BuildingContents & {
  districtKey: string;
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
): Street[] {
  const routes: Array<{ from: number; to: number; path: PlacedTile[] }> = [];
  const maxVacantTiles = 7;

  regions.forEach((region, from) => {
    const queue = region.map((tile) => ({ tile, path: [tile] }));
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
  for (const { from, to, path } of routes.sort((a, b) => a.path.length - b.path.length)) {
    const source = componentOf(from);
    const target = componentOf(to);
    if (source === target) continue;
    components[target] = source;
    for (let i = 1; i < path.length; i += 1) {
      const a = path[i - 1]!, b = path[i]!;
      const edge = [key(a.q, a.r), key(b.q, b.r)].sort().join(':');
      streets.set(edge, {
        from: i === 1 ? roadEnd(a, b) : groundPoint(a),
        to: i === path.length - 1 ? roadEnd(b, a) : groundPoint(b),
      });
    }
  }
  return [...streets.values()];
}

function modelFor(file: PersistedBuilding, i: number): PropName {
  if (file.isAuxiliary) return WORKSHOP_MODELS[i % WORKSHOP_MODELS.length]!;
  if (file.level === 3) return 'commercial/building-skyscraper-a';
  if (file.level === 2) return i % 2 === 0 ? 'commercial/building-c' : 'commercial/building-k';
  return i % 2 === 0 ? 'suburban/building-type-a' : 'suburban/building-type-f';
}

// Keep a small district readable even when generated files share the same numbered name.
const MAX_BUILDINGS_PER_DISTRICT = 8;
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
  if (limit < 2 || groupNumberedFiles(district.files).length <= MAX_BUILDINGS_PER_DISTRICT) return [district];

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

export function buildCodeCityLayout(continent: ContinentModel, world: PersistedCodeWorld): CodeCityLayout | null {
  const tiles = new Map(continent.land.map((t) => [key(t.q, t.r), t]));
  const top = (t: PlacedTile) => (t.elevation ?? 0) + LAND_TILE_HEIGHT;

  // 국가(최상위 폴더)별 파일 (보조 파일은 뒤로, 큰 파일부터)
  const sourceDistricts = Object.values(world.countries)
    .map((country) => {
      const files = Object.values(country.cities).flatMap((city) => Object.values(city.buildings));
      files.sort((a, b) => Number(a.isAuxiliary) - Number(b.isAuxiliary) || b.lineCount - a.lineCount);
      return { key: country.key, name: country.name, files };
    })
    .filter((c) => c.files.length > 0)
    .sort((a, b) => b.files.length - a.files.length);
  if (sourceDistricts.length === 0) return null;
  let remainingDistricts = MAX_EXTRA_DISTRICTS;
  const countries = sourceDistricts.flatMap((district) => {
    const children = splitDistrict(district, Math.min(4, remainingDistricts + 1));
    remainingDistricts -= children.length - 1;
    return children.map((child) => ({ ...child, units: groupBuildings(child.files) }));
  });
  // Each category has a library occupying a full lot, in addition to its file lots.
  const requiredLots = countries.map(({ units }) => 1 + Math.ceil(units.length / SLOTS.length));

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
  const placeLot = (tile: PlacedTile, i: number) => {
    regions[i]!.push(tile);
    lots.push(tile);
    occupied.set(key(tile.q, tile.r), i);
  };
  const portCity = tiles.get(key(continent.port.city.q, continent.port.city.r));
  const seeds: Array<{ tile: PlacedTile; i: number }> = [];
  for (let i = 0; i < countries.length; i += 1) {
    let seed = i === 0 ? portCity : undefined;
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
        const score = Math.min(3.4, spread) + neighbors * 0.23
          - distanceFromPort * 0.1 - (tile.elevation ?? 0) * 0.25;
        if (score > bestScore) { seed = tile; bestScore = score; }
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
    let best: { tile: PlacedTile; from: PlacedTile } | null = null;
    let bestScore = Infinity;
    for (const from of region) {
      for (const [dq, dr] of DIRS) {
        const tile = tiles.get(key(from.q + dq, from.r + dr));
        if (!tile || TALL.has(tile.asset) || !canBuild(tile, i)) continue;
        const rise = Math.abs((tile.elevation ?? 0) - (from.elevation ?? 0));
        const score = Math.hypot(tile.x - seed.x, tile.z - seed.z) + rise * 4;
        if (score < bestScore) { best = { tile, from }; bestScore = score; }
      }
    }
    if (!best) { growing.delete(i); continue; }
    const { tile, from } = best;
    placeLot(tile, i);
    facing.set(key(tile.q, tile.r), Math.atan2(from.x - tile.x, from.z - tile.z));
  }
  if (!lots.length) return null;

  // 첫 구역은 항구에 붙은 도서관으로 시작한다. 다른 구역은 중앙에 도서관을 둔다.
  const districts: CodeDistrict[] = [];
  const buildings: CodeBuildingSpot[] = [];
  const libraries: CodeLibrarySpot[] = [];
  countries.forEach((country, i) => {
    const region = regions[i] ?? [];
    const color = DISTRICT_COLORS[i % DISTRICT_COLORS.length]!;
    if (!region.length) {
      districts.push({ key: country.key, name: country.name, color, files: country.files, cells: [], labelPos: null });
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
    const libTile = i === 0 ? region[0]! : ordered[0]!;
    libraries.push({ kind: 'library', districtKey: country.key, districtName: country.name, ...place(libTile, [0, 0]) });
    const spots = ordered.filter((tile) => tile !== libTile).flatMap((tile) => SLOTS.map((slot) => ({ tile, slot })));
    country.units.slice(0, spots.length).forEach((unit, k) => {
      const { tile, slot } = spots[k]!;
      const file = unit.kind === 'file' ? unit.building : null;
      buildings.push({
        ...unit,
        districtKey: country.key,
        model: file ? modelFor(file, k)
          : unit.kind === 'group' && unit.files.every((member) => member.isAuxiliary) ? WORKSHOP_MODELS[(i + k) % WORKSHOP_MODELS.length]!
            : k % 2 === 0 ? 'commercial/building-k' : 'commercial/building-c',
        ...place(tile, slot),
        width: file?.level === 3 ? 0.3 : 0.34,
        heightMul: file ? THREE.MathUtils.clamp(0.75 + Math.log2(file.lineCount + 1) * 0.06, 0.8, 1.5) : 1.15,
      });
    });
    const labelTop = Math.max(...region.map(top));
    districts.push({
      key: country.key,
      name: country.name,
      color,
      files: country.files,
      cells: region.map((c) => ({ x: c.x, z: c.z, top: top(c) })),
      labelPos: new THREE.Vector3(cx, labelTop + 1.7, cz),
    });
  });

  const ccx = lots.reduce((s, t) => s + t.x, 0) / lots.length;
  const ccz = lots.reduce((s, t) => s + t.z, 0) / lots.length;
  const radius = Math.max(2, ...lots.map((t) => Math.hypot(t.x - ccx, t.z - ccz))) + 0.8;
  return {
    districts,
    buildings,
    libraries,
    streets: connectNearbyDistricts(regions, tiles, occupied),
    center: { x: ccx, z: ccz, top: Math.max(...lots.map(top)) },
    radius,
  };
}

export interface CodeCityScene {
  root: THREE.Group;
  pick: (hit: THREE.Intersection) => CodePick | null;
  pickables: THREE.Object3D[];
  /** 선택 · 구역 강조 (고른 건물은 노란 테두리, 다른 구역은 흐리게) */
  highlight: (pick: CodePick | null, districtKey: string | null) => void;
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
  const floorCells = layout.districts.flatMap((d) => d.cells.map((c) => ({ ...c, color: d.color })));
  if (floorCells.length) {
    const floors = new THREE.InstancedMesh(hexTopGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3, depthWrite: false }), floorCells.length);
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

  // 선택 테두리
  const marker = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: '#fde047', wireframe: true }));
  marker.visible = false;
  root.add(marker);

  const meshIndex = new Map(meshes.map((m) => [m.mesh, m.placements]));
  return {
    root,
    pickables: meshes.map((m) => m.mesh),
    pick: (hit) => {
      const placements = meshIndex.get(hit.object as THREE.InstancedMesh);
      return placements && hit.instanceId !== undefined ? placements[hit.instanceId]?.pick ?? null : null;
    },
    highlight: (pick, districtKey) => {
      let target: Placement | null = null;
      for (const { mesh, placements } of meshes) {
        placements.forEach((p, i) => {
          mesh.setColorAt(i, color.set(districtKey && p.districtKey !== districtKey ? '#9aa3af' : '#ffffff'));
          if (pick && p.pick === pick) target = p;
        });
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      const t = target as Placement | null;
      if (!t) {
        marker.visible = false;
        return;
      }
      marker.visible = true;
      marker.position.copy(t.pos).setY(t.pos.y - 0.01);
      const w = Math.max(t.size.x, t.size.z) + 0.08;
      marker.scale.set(w, t.size.y + 0.08, w);
    },
  };
}
