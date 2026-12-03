import type { TimeOfDayState } from '../code-world/world-environment';
import * as THREE from 'three';
import { buildOceanScene } from './ocean-scene';
import { cloneProp, HexInstancer, WORKSHOP_MODELS, type MapAssetPack, type PropName } from './map-assets';
import { LAND_TILE_HEIGHT, SEA_LEVEL, TERRAIN_DECORATIONS, type ContinentModel, type PlacedTile, type WorldMapLayout } from './map-layout';

/**
 * 테이블 위 세계지도 장면 조립.
 *   나무 테이블 → 깊은 바다 판 → 대륙별 육각 타일(InstancedMesh) → 항구·깃발·바다 장식
 * 대륙 그룹은 pickType 'planet', 항구는 pickType 'satellite'로 기존 선택 흐름을 그대로 쓴다.
 */

export interface ContinentHandle {
  projectId: string;
  group: THREE.Group;
  center: THREE.Vector3;
  radius: number;
  /** 호버·선택 표시용 물 위 고리 */
  ring: THREE.Mesh;
  flag: THREE.Mesh;
  /** 장식용 도시(건물 · 도로) — 분석 모드에서는 숨기고 코드 도시를 대신 세운다 */
  city: THREE.Group;
  /** 해안 항구 건물 — 분석 모드에서도 클릭해 외부 서비스 정보를 볼 수 있게 노출 */
  port: THREE.Object3D | null;
}

export interface HarborHandle {
  satId: string;
  projectId: string;
  object: THREE.Object3D;
  /** 라벨 기준점 */
  labelPos: THREE.Vector3;
  marker: THREE.Mesh;
}

export interface WorldMapScene {
  root: THREE.Group;
  continents: ContinentHandle[];
  harbors: HarborHandle[];
  pickables: THREE.Object3D[];
  /** 바다 물결 · 깃발 흔들림 (하늘은 카메라를 따라간다) */
  update: (elapsed: number, camera: THREE.Camera, light: TimeOfDayState) => void;
}

const ROT_STEP = Math.PI / 3;
/**
 * 키트 타일 두께 보정: 대부분 0.2인데 dirt만 0.1이라, 그대로 두면 그 위 건물 · 도로가 0.1 떠 보인다.
 * 세로로만 늘려 윗면을 다른 땅과 같은 높이(LAND_TILE_HEIGHT)에 맞춘다.
 */
const TILE_HEIGHT_SCALE: Partial<Record<string, number>> = { dirt: 2 };

function tileMatrix(t: PlacedTile, y = t.elevation ?? 0, heightScale = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(t.x, y, t.z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rot * ROT_STEP),
    new THREE.Vector3(1, heightScale, 1),
  );
}

const terrainPropBounds = new WeakMap<THREE.Object3D, THREE.Box3>();

function placeLandTile(pack: MapAssetPack, inst: HexInstancer, tile: PlacedTile): void {
  const elevation = tile.elevation ?? 0;
  const decoration = TERRAIN_DECORATIONS[tile.asset];
  const ground = decoration?.ground ?? tile.asset;
  if (elevation > 0) inst.add(pack.hex.get('stone'), tileMatrix(tile, 0, elevation / LAND_TILE_HEIGHT));
  inst.add(pack.hex.get(ground) ?? pack.hex.get('grass'), tileMatrix(tile, elevation, TILE_HEIGHT_SCALE[ground] ?? 1));

  if (!decoration) return;
  const model = pack.props.get(decoration.model);
  if (!model) return;
  let bounds = terrainPropBounds.get(model);
  if (!bounds) {
    bounds = new THREE.Box3().setFromObject(model);
    terrainPropBounds.set(model, bounds);
  }
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const scale = Math.min(decoration.width / Math.max(size.x, size.z, 0.001), decoration.maxHeight / Math.max(size.y, 0.001));
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), tile.rot * ROT_STEP);
  const position = new THREE.Vector3(tile.x, LAND_TILE_HEIGHT + elevation, tile.z);
  position.sub(new THREE.Vector3(center.x, bounds.min.y, center.z).multiplyScalar(scale).applyQuaternion(rotation));
  inst.add(model, new THREE.Matrix4().compose(position, rotation, new THREE.Vector3().setScalar(scale)));
}

/** 수도 위 프로젝트 색 깃발 */
function makeFlag(color: string): THREE.Mesh {
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.025, 1.1, 6),
    new THREE.MeshStandardMaterial({ color: '#efe6d2', roughness: 0.7 }),
  );
  pole.position.y = 0.55;
  const geom = new THREE.PlaneGeometry(0.55, 0.32, 6, 1);
  geom.translate(0.275, 0, 0);
  const banner = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color, roughness: 0.6, side: THREE.DoubleSide }));
  banner.position.y = 0.92;
  banner.castShadow = true;
  pole.add(banner);
  pole.userData.banner = banner;
  pole.castShadow = true;
  return pole;
}

function makeRing(): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.965, 1, 96),
    new THREE.MeshBasicMaterial({ color: '#fff6d8', transparent: true, opacity: 0, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = SEA_LEVEL + 0.08;
  ring.renderOrder = 3;
  return ring;
}

type StreetEnd = { x: number; z: number; elevation: number };

/** 도로 띠 메시 (도시 도로 · 항구 연결 도로 · 분석 모드 확장 도로가 같은 모양) */
export function buildStreetMesh(segments: ReadonlyArray<{ from: StreetEnd; to: StreetEnd }>): THREE.Mesh | null {
  if (!segments.length) return null;
  const vertices: number[] = [];
  for (const { from, to } of segments) {
    // 끝점마다 그 타일 윗면 높이 (계단식 지형을 오르내리는 경사로)
    const y0 = from.elevation + LAND_TILE_HEIGHT + 0.008;
    const y1 = to.elevation + LAND_TILE_HEIGHT + 0.008;
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    if (length === 0) continue;
    const dx = (to.x - from.x) / length;
    const dz = (to.z - from.z) / length;
    const halfWidth = 0.06;
    const x = dz * halfWidth;
    const z = -dx * halfWidth;
    const a = [from.x + x - dx * halfWidth, y0, from.z + z - dz * halfWidth];
    const b = [from.x - x - dx * halfWidth, y0, from.z - z - dz * halfWidth];
    const d = [to.x + x + dx * halfWidth, y1, to.z + z + dz * halfWidth];
    const e = [to.x - x + dx * halfWidth, y1, to.z - z + dz * halfWidth];
    vertices.push(...a, ...b, ...d, ...b, ...e, ...d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  const roads = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#8b8f96', roughness: 0.9, side: THREE.DoubleSide }));
  roads.receiveShadow = true;
  return roads;
}

interface CityBuildingPlacement {
  model: PropName;
  tile: PlacedTile;
  side: number;
  yaw: number;
  offsetX: number;
  offsetZ: number;
  width: number;
  maxHeight: number;
}

export function planCityBuildings(c: ContinentModel): CityBuildingPlacement[] {
  const key = ({ q, r }: { q: number; r: number }) => `${q},${r}`;
  const incoming = new Map(c.streets.map(({ from, to }) => [key(to), from]));
  const roadJunctions = new Set(c.streets.map(({ from }) => key(from)));
  const buildings: CityBuildingPlacement[] = [];
  const optional: CityBuildingPlacement[] = [];
  let workshopIndex = 0;
  for (const tile of c.land) {
    if (!tile.district || tile.district === 'plaza') continue;
    const from = incoming.get(key(tile));
    if (!from) continue;

    const style = buildings.length % 3;
    const workshopStyle = tile.district === 'industrial' ? workshopIndex++ : 0;
    const model: PropName = tile.district === 'industrial'
      ? WORKSHOP_MODELS[workshopStyle % WORKSHOP_MODELS.length]!
      : tile.district === 'commercial'
        ? style === 0 && c.model.civilizationTier >= 2 ? 'commercial/building-skyscraper-a' : style === 1 ? 'commercial/building-k' : 'commercial/building-c'
        : style === 1 ? 'suburban/building-type-f' : 'suburban/building-type-a';
    const dx = tile.x - from.x;
    const dz = tile.z - from.z;
    const yaw = Math.atan2(dx, dz);
    buildings.push({ model, tile, side: 0.28, yaw, offsetX: -dz, offsetZ: dx, width: 0.52, maxHeight: 1.55 });

    // Put smaller buildings on the open side of a street end, clear of the port and junctions.
    if (roadJunctions.has(key(tile)) || key(tile) === key(c.port.city)) continue;
    const secondary: PropName = tile.district === 'industrial'
      ? WORKSHOP_MODELS[(workshopStyle + 1) % WORKSHOP_MODELS.length]!
      : tile.district === 'commercial'
        ? model === 'commercial/building-c' ? 'commercial/building-k' : 'commercial/building-c'
        : model === 'suburban/building-type-a' ? 'suburban/building-type-f' : 'suburban/building-type-a';
    optional.push({ model: secondary, tile, side: -0.25, yaw: yaw + Math.PI, offsetX: -dz, offsetZ: dx, width: 0.34, maxHeight: 0.82 });
  }
  const count = Math.min(Math.floor(buildings.length / 3), optional.length);
  for (let i = 0; i < count; i += 1) {
    buildings.push(optional[Math.floor((i + 0.5) * optional.length / count)]!);
  }
  return buildings;
}

function placeCityBuildings(pack: MapAssetPack, c: ContinentModel, inst: HexInstancer): void {
  const bounds = new Map<PropName, THREE.Box3>();
  for (const { model, tile, side, yaw, offsetX, offsetZ, width, maxHeight } of planCityBuildings(c)) {
    const asset = pack.props.get(model);
    if (!asset) continue;
    let box = bounds.get(model);
    if (!box) {
      box = new THREE.Box3().setFromObject(asset);
      bounds.set(model, box);
    }
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const scale = Math.min(width / Math.max(size.x, size.z), maxHeight / size.y);
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const position = new THREE.Vector3(
      tile.x + offsetX * side,
      LAND_TILE_HEIGHT + (tile.elevation ?? 0) - box.min.y * scale,
      tile.z + offsetZ * side,
    );
    position.sub(new THREE.Vector3(center.x, 0, center.z).multiplyScalar(scale).applyQuaternion(rotation));
    inst.add(asset, new THREE.Matrix4().compose(position, rotation, new THREE.Vector3().setScalar(scale)));
  }
}

function buildContinent(pack: MapAssetPack, c: ContinentModel): { handle: ContinentHandle; harbors: HarborHandle[] } {
  const group = new THREE.Group();
  group.userData = { pickType: 'planet', projectId: c.projectId };
  const inst = new HexInstancer();
  for (const t of c.land) {
    if (t.asset === 'building-port') continue;
    placeLandTile(pack, inst, t);
  }
  for (const t of c.shallows) inst.add(pack.hex.get('water'), tileMatrix(t));
  const land = inst.build();
  // 분석 모드에서 지형을 어둡게 눌러 코드 도시를 띄울 때 찾는 이름
  land.name = 'continent-land';
  group.add(land);
  const city = new THREE.Group();
  city.name = 'decor-city';
  const cityInst = new HexInstancer();
  placeCityBuildings(pack, c, cityInst);
  city.add(cityInst.build());
  const streets = buildStreetMesh(c.streets);
  if (streets) city.add(streets);
  group.add(city);
  const portRoad = buildStreetMesh(c.harborRoads);
  if (portRoad) group.add(portRoad);

  const flag = makeFlag(c.model.biome.land);
  flag.position.set(c.capital.x + 0.18, LAND_TILE_HEIGHT + c.capital.elevation + 0.35, c.capital.z - 0.12);
  group.add(flag);

  const ring = makeRing();
  ring.position.x = c.centerX;
  ring.position.z = c.centerZ;
  ring.scale.setScalar(c.radius + 0.75);

  // The port is a single permanent tile; service markers share its docks.
  let port: THREE.Object3D | null = null;
  const portAsset = pack.hex.get('building-port') ?? pack.hex.get('building-dock');
  if (portAsset) {
    const tile = portAsset.clone(true);
    tile.traverse((node) => (node.userData.sharedAsset = true));
    tile.userData.analysisPort = true;
    tile.position.set(c.port.x, 0, c.port.z);
    tile.rotation.y = Math.round((-c.port.facing - Math.PI / 2) / ROT_STEP) * ROT_STEP;
    group.add(tile);
    port = tile;
  }
  const harbors: HarborHandle[] = [];
  for (const [index, h] of c.harbors.entries()) {
    const sat = c.model.satellites.find((s) => s.id === h.satId);
    const holder = new THREE.Group();
    holder.userData = { pickType: 'satellite', projectId: c.projectId, satId: h.satId };
    const offset = (index - (c.harbors.length - 1) / 2) * 0.28;
    const x = h.x - Math.sin(h.facing) * offset;
    const z = h.z + Math.cos(h.facing) * offset;
    // 서비스 분류 색 표식 (항구 위 작은 원반)
    const marker = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.05, 20),
      new THREE.MeshStandardMaterial({ color: sat?.color ?? '#94a3b8', emissive: sat?.color ?? '#94a3b8', emissiveIntensity: 0.35, roughness: 0.4 }),
    );
    marker.position.set(x, LAND_TILE_HEIGHT + 0.85, z);
    holder.add(marker);
    group.add(holder);
    harbors.push({
      satId: h.satId,
      projectId: c.projectId,
      object: holder,
      labelPos: new THREE.Vector3(x, LAND_TILE_HEIGHT + 1.05, z),
      marker,
    });
  }

  return {
    handle: {
      projectId: c.projectId,
      group,
      center: new THREE.Vector3(c.centerX, LAND_TILE_HEIGHT + c.maxElevation, c.centerZ),
      radius: c.radius,
      ring,
      flag,
      city,
      port,
    },
    harbors,
  };
}

/** 서비스 분류별 배 모양 (데이터 · 결제는 화물선, AI는 돛단배 …) */
const BOAT_BY_CATEGORY: Record<string, PropName> = {
  ai: 'watercraft/boat-sail-a',
  data: 'watercraft/ship-cargo-a',
  auth: 'watercraft/boat-tug-a',
  payment: 'watercraft/ship-cargo-b',
  ads: 'watercraft/boat-fishing-small',
  infra: 'watercraft/ship-cargo-c',
  other: 'pirate/ship-small',
};

interface ServiceBoat {
  obj: THREE.Group;
  pts: THREE.Vector3[];
  /** 누적 거리 */
  cum: number[];
  length: number;
  phase: number;
}

const BOAT_SPEED = 1.3; // 월드 단위/초
const DOCK_TIME = 2.2; // 항구에 머무는 시간
const AWAY_TIME = 3; // 먼바다에 나가 있는 시간

/** 뱃길 위의 위치 (s = 항구에서부터의 거리) */
function pointAt(b: ServiceBoat, s: number, out: THREE.Vector3): THREE.Vector3 {
  const d = THREE.MathUtils.clamp(s, 0, b.length);
  let i = 1;
  while (i < b.cum.length - 1 && b.cum[i]! < d) i += 1;
  const a = b.pts[i - 1]!;
  const c = b.pts[i]!;
  const seg = Math.max(1e-6, b.cum[i]! - b.cum[i - 1]!);
  return out.copy(a).lerp(c, (d - b.cum[i - 1]!) / seg);
}

function buildServiceBoats(pack: MapAssetPack, layout: WorldMapLayout, continents: ContinentHandle[]) {
  const boats: ServiceBoat[] = [];
  layout.continents.forEach((c, ci) => {
    const group = continents[ci]?.group;
    if (!group) return;
    for (const [serviceIndex, h] of c.harbors.entries()) {
      if (h.route.length < 3) continue;
      const sat = c.model.satellites.find((s) => s.id === h.satId);
      const color = sat?.color ?? '#94a3b8';
      const name = BOAT_BY_CATEGORY[sat?.category ?? 'other'] ?? 'pirate/ship-small';
      const pts = h.route.map((p) => new THREE.Vector3(p.x, SEA_LEVEL + 0.02, p.z));
      const cum = [0];
      for (let i = 1; i < pts.length; i += 1) cum.push(cum[i - 1]! + pts[i]!.distanceTo(pts[i - 1]!));
      const length = cum[cum.length - 1]!;
      for (let k = 0; k < 2; k += 1) {
        const model = cloneProp(pack, name);
        if (!model) continue;
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const inner = new THREE.Group();
        const sc = 0.85 / Math.max(size.x, size.z, 0.001);
        model.scale.setScalar(sc);
        model.position.y = -box.min.y * sc;
        if (size.x > size.z) model.rotation.y = Math.PI / 2;
        inner.add(model);
        // 서비스 분류 색 깃발
        const pennant = new THREE.Mesh(
          new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.1, 0), new THREE.Vector3(0, -0.05, -0.18)]),
          new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
        );
        pennant.position.y = 0.7;
        inner.add(pennant);
        const obj = new THREE.Group();
        obj.add(inner);
        obj.userData = { pickType: 'satellite', projectId: c.projectId, satId: h.satId };
        group.add(obj);
        boats.push({ obj, pts, cum, length, phase: (k + serviceIndex * 2) / (c.harbors.length * 2) + (h.x * 0.13) % 0.25 });
      }
    }
  });

  const pos = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  return {
    update: (elapsed: number) => {
      for (const b of boats) {
        const travel = b.length / BOAT_SPEED;
        const cycle = travel * 2 + DOCK_TIME + AWAY_TIME;
        const t = (((elapsed / cycle + b.phase) % 1) + 1) % 1 * cycle;
        let s: number;
        let dir: 1 | -1;
        if (t < travel) {
          // 먼바다 → 항구 (들어오는 요청)
          s = b.length - t * BOAT_SPEED;
          dir = -1;
        } else if (t < travel + DOCK_TIME) {
          s = 0;
          dir = 1;
        } else if (t < travel * 2 + DOCK_TIME) {
          // 항구 → 먼바다 (나가는 응답)
          s = (t - travel - DOCK_TIME) * BOAT_SPEED;
          dir = 1;
        } else {
          b.obj.visible = false;
          continue;
        }
        b.obj.visible = true;
        pointAt(b, s, pos);
        pointAt(b, s + dir * 0.3, ahead);
        b.obj.position.copy(pos);
        b.obj.position.y += Math.sin(elapsed * 2.2 + b.phase * 9) * 0.012;
        if (ahead.distanceToSquared(pos) > 1e-6) b.obj.rotation.y = Math.atan2(ahead.x - pos.x, ahead.z - pos.z);
        // 먼바다 끝에서는 수평선 너머로 사라지듯 작아진다
        const fade = THREE.MathUtils.clamp((b.length - s) / 2.5, 0, 1);
        b.obj.scale.setScalar(0.25 + fade * 0.75);
      }
    },
  };
}

export function buildWorldMapScene(
  pack: MapAssetPack,
  layout: WorldMapLayout,
  quality: 'high' | 'mobile' = 'high',
): WorldMapScene {
  const root = new THREE.Group();
  root.name = 'world-map';
  // 수평선까지 이어지는 열린 바다 + 하늘
  const ocean = buildOceanScene(layout.extent, quality);
  root.add(ocean.root);

  // 본부 섬 + 열린 바다 장식
  const shared = new HexInstancer();
  for (const t of layout.hqLand) shared.add(pack.hex.get(t.asset), tileMatrix(t));
  for (const t of layout.hqShallows) shared.add(pack.hex.get('water'), tileMatrix(t));
  for (const t of layout.sharedShallows) shared.add(pack.hex.get('water'), tileMatrix(t));
  for (const t of layout.seaDecor) shared.add(pack.hex.get(t.asset), tileMatrix(t));
  // 지도 바깥 먼 해안선
  for (const t of layout.borderLand) placeLandTile(pack, shared, t);
  for (const t of layout.borderShallows) shared.add(pack.hex.get('water'), tileMatrix(t));
  root.add(shared.build());

  const continents: ContinentHandle[] = [];
  const harbors: HarborHandle[] = [];
  const pickables: THREE.Object3D[] = [];
  for (const c of layout.continents) {
    const built = buildContinent(pack, c);
    root.add(built.handle.group);
    root.add(built.handle.ring);
    continents.push(built.handle);
    harbors.push(...built.harbors);
    pickables.push(built.handle.group);
  }

  // 외부 서비스 = 항구를 드나드는 배: 항구마다 두 척이 먼바다 ↔ 항구를 번갈아 오간다
  const serviceBoats = buildServiceBoats(pack, layout, continents);

  const update = (elapsed: number, camera: THREE.Camera, light: TimeOfDayState) => {
    serviceBoats.update(elapsed);
    ocean.update(elapsed, camera, light);
    for (const c of continents) {
      const banner = c.flag.userData.banner as THREE.Mesh | undefined;
      if (banner) banner.rotation.y = Math.sin(elapsed * 1.6 + c.center.x) * 0.3;
    }

  };

  return { root, continents, harbors, pickables: [...pickables], update };
}
