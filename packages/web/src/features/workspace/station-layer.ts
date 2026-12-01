import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { isActiveRunStatus, type StationRun } from './station-store';

/**
 * 태양계 위 작업 정거장 + 작업 셔틀 레이어.
 * - 정거장: Kenney Space Kit(CC0) 모듈을 조립하고, 아래쪽 선체·궤도 링·표지등만 절차적으로 덧붙인다.
 * - 셔틀: Quaternius Spaceships Pack(CC0) 기체를 프로젝트 색으로 칠해, 작업을 맡으면
 *   정거장 → 프로젝트 행성으로 날아가 행성 주위를 돌며 작업하고, 끝나면 신호를 띄운 뒤 귀환한다.
 * SolarSystemView의 렌더 루프가 update()를 매 프레임 호출한다.
 */

export interface StationLayerContext {
  camera: THREE.PerspectiveCamera;
  /** 화면 픽셀 / 월드 단위 환산 초점거리 */
  focalPx: number;
  smallScreen: boolean;
  /** 프로젝트 행성의 현재 월드 위치 (없으면 null) */
  planetPosition: (projectId: string) => THREE.Vector3 | null;
  /** 프로젝트 행성의 현재 표시 반경 (최소 크기 보정 포함) */
  planetRadius: (projectId: string) => number;
  /** 프로젝트 식별 색 (행성 대지색) */
  projectColor: (projectId: string) => string;
}

export interface StationLabelAnchor {
  id: string;
  kind: 'station' | 'ship';
  text: string;
  sub: string;
  status: StationRun['status'] | null;
  position: THREE.Vector3;
  /** 화면상 대략적 반경(px) 계산용 월드 반경 */
  worldRadius: number;
}

export interface StationLayer {
  root: THREE.Group;
  /** 레이캐스트 대상 (정거장 + 셔틀) */
  pickables: () => THREE.Object3D[];
  stationPosition: THREE.Vector3;
  syncRuns: (runs: Record<string, StationRun>) => void;
  update: (dt: number, elapsed: number, ctx: StationLayerContext) => void;
  labelAnchors: () => StationLabelAnchor[];
  dispose: () => void;
}

/** 정거장 기준 위치: 태양 위, 화면상 태양과 겹치지 않도록 약간 뒤쪽 */
export const STATION_POSITION = new THREE.Vector3(0, 21, -9);

const SPACE_BASE = '/models/kenney/space';
const SHIP_BASE = '/models/quaternius/spaceships';
const SPACE_PARTS = [
  'platform_large',
  'hangar_roundGlass',
  'hangar_smallA',
  'satelliteDish_large',
  'machine_generatorLarge',
  'machine_wireless',
  'corridor_window',
  'corridor_end',
  'structure_detailed',
] as const;
const SHIP_FILES = ['Spaceship', 'Spaceship2', 'Spaceship3', 'Spaceship4', 'Spaceship5'] as const;

/** 정거장 조립 단위 → 월드 배율 */
const STATION_SCALE = 0.78;
/** 정거장 외곽 반경(월드) — 최소 화면 크기 보정 기준 */
const STATION_RADIUS = 4.9 * STATION_SCALE;
/** 셔틀 길이(월드) */
const SHIP_LENGTH = 1.15;

const STATUS_COLOR: Record<StationRun['status'], string> = {
  queued: '#fbbf24',
  running: '#38bdf8',
  completed: '#4ade80',
  failed: '#f87171',
  interrupted: '#f87171',
};

interface AssetPack {
  space: Map<string, THREE.Object3D>;
  ships: THREE.Object3D[];
}

let assetPromise: Promise<AssetPack> | null = null;

function loadAssets(): Promise<AssetPack> {
  if (assetPromise) return assetPromise;
  assetPromise = (async () => {
    const gltf = new GLTFLoader();
    const obj = new OBJLoader();
    const space = new Map<string, THREE.Object3D>();
    await Promise.all(
      SPACE_PARTS.map(async (name) => {
        try {
          const g = await gltf.loadAsync(`${SPACE_BASE}/${name}.glb`);
          // Kenney 내보내기는 모델 노드를 (2, 0, 1.5)만큼 옮겨 두므로 원점(바닥 중심)으로 되돌린다
          const node = g.scene.getObjectByName(name);
          if (node) node.position.set(0, node.position.y, 0);
          space.set(name, g.scene);
        } catch {
          // 개별 부품이 없으면 그 부품만 생략
        }
      }),
    );
    const ships: THREE.Object3D[] = [];
    for (const file of SHIP_FILES) {
      try {
        const text = await fetch(`${SHIP_BASE}/${file}.obj`).then((r) => (r.ok ? r.text() : Promise.reject()));
        ships.push(normalizeShip(obj.parse(text)));
      } catch {
        // 생략
      }
    }
    return { space, ships };
  })();
  assetPromise.catch(() => {
    assetPromise = null;
  });
  return assetPromise;
}

/** OBJ 기체를 중심 정렬 + 길이 SHIP_LENGTH + 기수(+Z)로 맞춘다 */
function normalizeShip(src: THREE.Object3D): THREE.Object3D {
  const box = new THREE.Box3().setFromObject(src);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const inner = new THREE.Group();
  src.position.sub(center);
  inner.add(src);
  // 원본은 기수가 -Z 방향(Blender -Y forward) → 180° 돌려 +Z가 진행 방향이 되게
  inner.rotation.y = Math.PI;
  const len = Math.max(size.x, size.z, 0.001);
  inner.scale.setScalar(SHIP_LENGTH / len);
  const wrap = new THREE.Group();
  wrap.add(inner);
  return wrap;
}

function cloneShipModel(template: THREE.Object3D, hull: THREE.Color): THREE.Object3D {
  const clone = template.clone(true);
  clone.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = mats.map((m) => {
      const name = (m as THREE.Material).name?.toLowerCase() ?? '';
      if (name.includes('white')) {
        return new THREE.MeshStandardMaterial({ color: hull, roughness: 0.55, metalness: 0.15, flatShading: true });
      }
      if (name.includes('orange')) {
        return new THREE.MeshStandardMaterial({ color: '#ffb347', emissive: '#ff8a1f', emissiveIntensity: 0.35, roughness: 0.5, flatShading: true });
      }
      return new THREE.MeshStandardMaterial({ color: '#1b2233', roughness: 0.35, metalness: 0.4, flatShading: true });
    });
    mesh.material = Array.isArray(mesh.material) ? next : next[0]!;
  });
  return clone;
}

/**
 * Kenney Space Kit 재질은 금속(metalness 1)이라 환경맵이 없는 우주에서 검게 보인다.
 * 재질 이름 기준으로 밝은 비금속 팔레트로 교체한다 (흰 선체 · 회색 · 주황 포인트 · 하늘색 유리).
 */
const STATION_PALETTE: Record<string, THREE.MeshStandardMaterialParameters> = {
  metal: { color: '#e4e8ef', roughness: 0.62, metalness: 0.05 },
  metaldark: { color: '#8c95a8', roughness: 0.7, metalness: 0.05 },
  metalred: { color: '#ff9b3d', roughness: 0.55, metalness: 0.05, emissive: '#7a3a00', emissiveIntensity: 0.25 },
  dark: { color: '#2b3245', roughness: 0.6, metalness: 0.1 },
  _defaultmat: { color: '#7dd3fc', roughness: 0.2, metalness: 0.1, emissive: '#38bdf8', emissiveIntensity: 0.55 },
};
const stationMaterialCache = new Map<string, THREE.Material>();
function stationMaterial(name: string): THREE.Material {
  const key = STATION_PALETTE[name.toLowerCase()] ? name.toLowerCase() : 'metal';
  let m = stationMaterialCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ ...STATION_PALETTE[key], flatShading: true });
    stationMaterialCache.set(key, m);
  }
  return m;
}

function placePart(
  pack: AssetPack,
  parent: THREE.Object3D,
  name: (typeof SPACE_PARTS)[number],
  x: number,
  y: number,
  z: number,
  rotY = 0,
  scale = 1,
): void {
  const src = pack.space.get(name);
  if (!src) return;
  const part = src.clone(true);
  part.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map((m) => stationMaterial(m.name))
      : stationMaterial(mesh.material.name);
  });
  part.position.set(x, y, z);
  part.rotation.y = rotY;
  part.scale.setScalar(scale);
  parent.add(part);
}

/** 정거장 본체 조립 (조립 단위 기준, 원점 = 갑판 중심) */
function buildStation(pack: AssetPack): { group: THREE.Group; beacons: THREE.Mesh[]; ring: THREE.Mesh; dockLocal: THREE.Vector3 } {
  const group = new THREE.Group();

  // 갑판 3×3 (platform_large 2×2 단위)
  for (const x of [-2, 0, 2]) {
    for (const z of [-2, 0, 2]) placePart(pack, group, 'platform_large', x, 0, z);
  }
  const deckTop = 0.1;
  // 중앙 관제 돔
  placePart(pack, group, 'hangar_roundGlass', 0, deckTop, 0, 0, 1);
  // 네 모서리: 통신 안테나 · 발전기 · 무선 중계기 · 셔틀 격납고
  placePart(pack, group, 'satelliteDish_large', 2.1, deckTop, -2.1, Math.PI * 0.75, 1.7);
  placePart(pack, group, 'machine_generatorLarge', -2.2, deckTop, -2.1, Math.PI / 2, 1.1);
  placePart(pack, group, 'machine_wireless', 2.2, deckTop, 2.2, -Math.PI / 4, 1.3);
  placePart(pack, group, 'hangar_smallA', -2.2, deckTop, 2.2, Math.PI / 2, 0.95);
  // 돔에서 격납고·발전기로 이어지는 통로
  placePart(pack, group, 'corridor_window', -2.2, deckTop, 0.55, 0, 0.9);
  placePart(pack, group, 'corridor_end', -2.2, deckTop, -0.9, Math.PI, 0.9);
  // 아래쪽 트러스 기둥 4개
  for (const [x, z] of [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]] as const) {
    placePart(pack, group, 'structure_detailed', x, -1.05, z, 0, 1);
  }

  // 절차적 선체: 갑판 아래 팔각 원뿔 + 발광 코어
  const hullMat = new THREE.MeshStandardMaterial({ color: '#c9d0dc', roughness: 0.65, metalness: 0.05, flatShading: true });
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(3.05, 1.15, 1.7, 8), hullMat);
  hull.position.y = -0.86;
  hull.rotation.y = Math.PI / 8;
  group.add(hull);
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.62, 16, 12),
    new THREE.MeshBasicMaterial({ color: '#7dd3fc' }),
  );
  core.position.y = -1.85;
  group.add(core);

  // 궤도 링 (정거장임을 멀리서도 읽히게)
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(4.6, 0.09, 8, 96),
    new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.85 }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = -0.2;
  group.add(ring);
  const spokeMat = new THREE.MeshStandardMaterial({ color: '#9aa4b8', roughness: 0.6, flatShading: true });
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, 0.16), spokeMat);
    spoke.position.set(Math.cos(a) * 3.8, -0.2, Math.sin(a) * 3.8);
    spoke.rotation.y = -a;
    group.add(spoke);
  }

  // 표지등 (깜빡임)
  const beacons: THREE.Mesh[] = [];
  const beaconGeo = new THREE.SphereGeometry(0.13, 8, 6);
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    const b = new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color: i % 2 ? '#f87171' : '#fde68a', transparent: true }));
    b.position.set(Math.cos(a) * 4.6, -0.2, Math.sin(a) * 4.6);
    group.add(b);
    beacons.push(b);
  }

  // 갑판 조명 (태양이 아래에 있어 윗면이 어두워지지 않게)
  const deckLight = new THREE.PointLight('#e6f0ff', 6, 18, 1.2);
  deckLight.position.set(1.5, 5, 3);
  group.add(deckLight);

  return { group, beacons, ring, dockLocal: new THREE.Vector3(-2.2, 0.6, 3.4) };
}

type ShipPhase = 'transit' | 'work' | 'signal' | 'return';

interface Ship {
  run: StationRun;
  root: THREE.Group;
  model: THREE.Object3D;
  glow: THREE.Sprite;
  beacon: THREE.Sprite;
  pulse: THREE.Mesh;
  trail: THREE.Line;
  trailPts: THREE.Vector3[];
  phase: ShipPhase;
  t: number;
  duration: number;
  from: THREE.Vector3;
  orbitAngle: number;
  orbitTilt: number;
  /** 외부(스토어)에서 사라졌거나 끝나서 귀환해야 함 */
  finished: boolean;
  displayScale: number;
}

const TRAIL_POINTS = 28;

let glowTexture: THREE.Texture | null = null;
function getGlowTexture(): THREE.Texture {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

function bezier(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, t: number, out: THREE.Vector3) {
  const u = 1 - t;
  out
    .copy(p0)
    .multiplyScalar(u * u * u)
    .addScaledVector(p1, 3 * u * u * t)
    .addScaledVector(p2, 3 * u * t * t)
    .addScaledVector(p3, t * t * t);
  return out;
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function createStationLayer(): StationLayer {
  const root = new THREE.Group();
  root.name = 'workspace-station-layer';
  const stationHolder = new THREE.Group();
  stationHolder.position.copy(STATION_POSITION);
  stationHolder.userData = { pickType: 'station' };
  root.add(stationHolder);

  let station: ReturnType<typeof buildStation> | null = null;
  let pack: AssetPack | null = null;
  let disposed = false;
  let stationDisplayScale = 1;
  const ships = new Map<string, Ship>();
  let pendingRuns: Record<string, StationRun> = {};

  void loadAssets().then((p) => {
    if (disposed) return;
    pack = p;
    station = buildStation(p);
    station.group.scale.setScalar(STATION_SCALE);
    stationHolder.add(station.group);
    syncRuns(pendingRuns);
  });

  const dockWorld = () => {
    const local = station ? station.dockLocal.clone() : new THREE.Vector3();
    return local.multiplyScalar(STATION_SCALE * stationDisplayScale).add(stationHolder.position);
  };

  const hashIndex = (s: string, n: number) => {
    let h = 0;
    for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % n;
  };

  const launch = (run: StationRun, projectColor: string) => {
    if (!pack || pack.ships.length === 0) return;
    const template = pack.ships[hashIndex(run.sessionId, pack.ships.length)]!;
    const hull = new THREE.Color(projectColor).lerp(new THREE.Color('#ffffff'), 0.35);
    const model = cloneShipModel(template, hull);
    const shipRoot = new THREE.Group();
    shipRoot.userData = { pickType: 'ship', sessionId: run.sessionId, projectId: run.projectId };
    shipRoot.add(model);

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: getGlowTexture(), color: '#9be7ff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    glow.scale.setScalar(0.9);
    glow.position.set(0, 0, -SHIP_LENGTH * 0.55);
    shipRoot.add(glow);

    const beacon = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: getGlowTexture(), color: STATUS_COLOR[run.status], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    beacon.scale.setScalar(0.75);
    beacon.position.set(0, 0.55, 0);
    shipRoot.add(beacon);

    const pulse = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1, 48),
      new THREE.MeshBasicMaterial({ color: STATUS_COLOR[run.status], transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
    );
    pulse.visible = false;
    root.add(pulse);

    const start = dockWorld();
    const trailPts = Array.from({ length: TRAIL_POINTS }, () => start.clone());
    const trailGeom = new THREE.BufferGeometry().setFromPoints(trailPts);
    const trailCol = new Float32Array(TRAIL_POINTS * 4);
    const c = new THREE.Color(projectColor).lerp(new THREE.Color('#ffffff'), 0.5);
    for (let i = 0; i < TRAIL_POINTS; i += 1) {
      const a = i / (TRAIL_POINTS - 1);
      trailCol.set([c.r, c.g, c.b, Math.pow(a, 1.6) * 0.75], i * 4);
    }
    trailGeom.setAttribute('color', new THREE.BufferAttribute(trailCol, 4));
    const trail = new THREE.Line(trailGeom, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    trail.frustumCulled = false;
    root.add(trail);

    shipRoot.position.copy(start);
    root.add(shipRoot);
    ships.set(run.sessionId, {
      run,
      root: shipRoot,
      model,
      glow,
      beacon,
      pulse,
      trail,
      trailPts,
      phase: 'transit',
      t: 0,
      duration: 6,
      from: start.clone(),
      orbitAngle: Math.random() * Math.PI * 2,
      orbitTilt: 0.25 + Math.random() * 0.3,
      finished: !isActiveRunStatus(run.status),
      displayScale: 1,
    });
  };

  const removeShip = (ship: Ship) => {
    for (const obj of [ship.root, ship.pulse, ship.trail]) {
      root.remove(obj);
      obj.traverse((child) => {
        const m = child as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mat of mats) mat.dispose();
      });
    }
    ships.delete(ship.run.sessionId);
  };

  // 색은 update에서 받은 컨텍스트로 칠해야 하므로, 새로 발진할 실행은 다음 프레임에 띄운다
  const launchQueue: StationRun[] = [];

  function syncRuns(runs: Record<string, StationRun>) {
    pendingRuns = runs;
    for (const run of Object.values(runs)) {
      const ship = ships.get(run.sessionId);
      if (ship) {
        ship.run = run;
        if (!isActiveRunStatus(run.status)) ship.finished = true;
        (ship.beacon.material as THREE.SpriteMaterial).color.set(STATUS_COLOR[run.status]);
      } else if (isActiveRunStatus(run.status) && !launchQueue.some((r) => r.sessionId === run.sessionId)) {
        // 처음 관측했을 때 이미 끝난 실행은 띄우지 않는다 (지난 결과 조회)
        launchQueue.push(run);
      }
    }
    for (const ship of ships.values()) {
      if (!runs[ship.run.sessionId]) ship.finished = true;
    }
  }

  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const c1 = new THREE.Vector3();
  const c2 = new THREE.Vector3();
  const end = new THREE.Vector3();
  const prevPos = new THREE.Vector3();
  const dir = new THREE.Vector3();

  const update = (dt: number, elapsed: number, ctx: StationLayerContext) => {
    if (!station) return;

    // 정거장: 최소 화면 크기 보정 + 느린 자전 + 표지등
    const dist = Math.max(0.001, ctx.camera.position.distanceTo(stationHolder.position));
    const screenR = (STATION_RADIUS * ctx.focalPx) / dist;
    const minPx = ctx.smallScreen ? 26 : 38;
    const goal = Math.min(3.2, Math.max(1, minPx / Math.max(0.01, screenR)));
    stationDisplayScale += (goal - stationDisplayScale) * 0.15;
    stationHolder.scale.setScalar(stationDisplayScale);
    station.group.rotation.y += dt * 0.06;
    stationHolder.position.y = STATION_POSITION.y + Math.sin(elapsed * 0.6) * 0.25;
    station.beacons.forEach((b, i) => {
      (b.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.65 * Math.max(0, Math.sin(elapsed * 2.4 + i * 1.1));
    });

    while (launchQueue.length > 0) {
      const run = launchQueue.shift()!;
      if (!ships.has(run.sessionId)) launch(run, ctx.projectColor(run.projectId));
    }

    for (const ship of [...ships.values()]) {
      const planet = ctx.planetPosition(ship.run.projectId);
      const pr = ctx.planetRadius(ship.run.projectId);
      const orbitR = pr * 1.7 + 1.4;
      prevPos.copy(ship.root.position);

      // 셔틀 최소 화면 크기 (작게라도 보이게)
      const sd = Math.max(0.001, ctx.camera.position.distanceTo(ship.root.position));
      const shipPx = ((SHIP_LENGTH / 2) * ctx.focalPx) / sd;
      const sGoal = Math.min(6, Math.max(1, (ctx.smallScreen ? 12 : 15) / Math.max(0.01, shipPx)));
      ship.displayScale += (sGoal - ship.displayScale) * 0.2;
      ship.root.scale.setScalar(ship.displayScale);

      if (!planet) {
        ship.finished = true;
        if (ship.phase !== 'return') {
          ship.phase = 'return';
          ship.t = 0;
          ship.from.copy(ship.root.position);
          ship.duration = 4;
        }
      }

      if (ship.phase === 'transit' && planet) {
        if (ship.t === 0) {
          ship.from.copy(dockWorld());
          ship.duration = THREE.MathUtils.clamp(ship.from.distanceTo(planet) / 18, 3.2, 8);
        }
        ship.t = Math.min(1, ship.t + dt / ship.duration);
        // 행성 궤도 진입점: 행성 바깥쪽(정거장 반대편)
        end.set(Math.cos(ship.orbitAngle) * orbitR, 0, Math.sin(ship.orbitAngle) * orbitR).add(planet);
        c1.copy(ship.from).add(tmp.set(0, 7, 0)).addScaledVector(dir.copy(end).sub(ship.from).setY(0).normalize(), 6);
        c2.copy(end).add(tmp.set(0, 5, 0));
        bezier(ship.from, c1, c2, end, ease(ship.t), ship.root.position);
        if (ship.t >= 1) {
          ship.phase = 'work';
          ship.t = 0;
        }
      } else if (ship.phase === 'work' && planet) {
        ship.orbitAngle += dt * (ship.run.status === 'queued' ? 0.35 : 0.8);
        ship.root.position.set(
          planet.x + Math.cos(ship.orbitAngle) * orbitR,
          planet.y + Math.sin(ship.orbitAngle * 2) * orbitR * Math.sin(ship.orbitTilt) * 0.35,
          planet.z + Math.sin(ship.orbitAngle) * orbitR,
        );
        if (ship.finished) {
          // 끝난 실행은 신호를 띄우고 귀환, 목록에서 빠진(지켜보기 중단) 실행은 바로 귀환
          ship.t = 0;
          if (isActiveRunStatus(ship.run.status)) {
            ship.phase = 'return';
            ship.from.copy(ship.root.position);
            ship.duration = THREE.MathUtils.clamp(ship.from.distanceTo(dockWorld()) / 20, 3, 7);
          } else {
            ship.phase = 'signal';
          }
        }
      } else if (ship.phase === 'signal' && planet) {
        ship.t += dt;
        ship.orbitAngle += dt * 0.25;
        ship.root.position.set(planet.x + Math.cos(ship.orbitAngle) * orbitR, planet.y, planet.z + Math.sin(ship.orbitAngle) * orbitR);
        // 완료/실패 신호: 행성 주위로 퍼지는 고리 2회
        const k = (ship.t % 1.2) / 1.2;
        ship.pulse.visible = true;
        ship.pulse.position.copy(planet);
        ship.pulse.quaternion.copy(ctx.camera.quaternion);
        ship.pulse.scale.setScalar(pr * (1.3 + k * 2.2));
        const pm = ship.pulse.material as THREE.MeshBasicMaterial;
        pm.color.set(STATUS_COLOR[ship.run.status]);
        pm.opacity = (1 - k) * 0.9;
        if (ship.t >= 2.4) {
          ship.pulse.visible = false;
          ship.phase = 'return';
          ship.t = 0;
          ship.from.copy(ship.root.position);
          ship.duration = THREE.MathUtils.clamp(ship.from.distanceTo(dockWorld()) / 20, 3, 7);
        }
      } else if (ship.phase === 'return') {
        ship.t = Math.min(1, ship.t + dt / ship.duration);
        const dock = dockWorld();
        c1.copy(ship.from).add(tmp.set(0, 5, 0));
        c2.copy(dock).add(tmp.set(0, 6, 0));
        bezier(ship.from, c1, c2, dock, ease(ship.t), ship.root.position);
        if (ship.t >= 1) {
          removeShip(ship);
          continue;
        }
      }

      // 진행 방향으로 기수 정렬
      const vel = tmp.copy(ship.root.position).sub(prevPos);
      if (vel.lengthSq() > 1e-6) {
        const look = tmp2.copy(ship.root.position).add(vel);
        ship.root.lookAt(look);
      }
      // 엔진 불꽃 깜빡임, 상태 표지등
      ship.glow.scale.setScalar(0.75 + Math.sin(elapsed * 22 + ship.orbitAngle) * 0.12);
      const bm = ship.beacon.material as THREE.SpriteMaterial;
      const blinkSpeed = ship.run.status === 'running' ? 5 : 2;
      bm.opacity = isActiveRunStatus(ship.run.status) ? 0.45 + 0.55 * Math.max(0, Math.sin(elapsed * blinkSpeed)) : 1;

      // 비행 궤적
      ship.trailPts.shift();
      ship.trailPts.push(ship.root.position.clone());
      const pos = ship.trail.geometry.getAttribute('position') as THREE.BufferAttribute;
      ship.trailPts.forEach((p, i) => pos.setXYZ(i, p.x, p.y, p.z));
      pos.needsUpdate = true;
    }
  };

  const phaseLabel = (ship: Ship) => {
    if (ship.phase === 'transit') return '출발 · 이동 중';
    if (ship.phase === 'return') return '귀환 중';
    const s = ship.run.status;
    return s === 'queued' ? '대기 중' : s === 'running' ? '작업 중' : s === 'completed' ? '완료' : s === 'failed' ? '실패' : '중단됨';
  };

  return {
    root,
    stationPosition: STATION_POSITION,
    pickables: () => [stationHolder, ...[...ships.values()].map((s) => s.root)],
    syncRuns,
    update,
    labelAnchors: () => {
      const activeCount = [...ships.values()].filter((s) => s.phase !== 'return').length;
      const anchors: StationLabelAnchor[] = [
        {
          id: 'station',
          kind: 'station',
          text: '작업 정거장',
          sub: activeCount > 0 ? `셔틀 ${activeCount}대 출동 중` : '대기 중',
          status: null,
          position: stationHolder.position.clone(),
          worldRadius: STATION_RADIUS * stationDisplayScale,
        },
      ];
      for (const ship of ships.values()) {
        anchors.push({
          id: ship.run.sessionId,
          kind: 'ship',
          text: ship.run.title,
          sub: `${ship.run.tool} · ${phaseLabel(ship)}`,
          status: ship.run.status,
          position: ship.root.position.clone(),
          worldRadius: (SHIP_LENGTH / 2) * ship.displayScale,
        });
      }
      return anchors;
    },
    dispose: () => {
      disposed = true;
      for (const ship of [...ships.values()]) removeShip(ship);
      root.traverse((child) => {
        const m = child as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        // 공유 재질·지오메트리는 GPU 자원만 해제된다(다음 장면에서 쓰면 자동 재업로드)
        for (const mat of mats) mat.dispose();
      });
    },
  };
}
