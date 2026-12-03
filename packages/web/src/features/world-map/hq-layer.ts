import * as THREE from 'three';
import {
  buildWorkRobot,
  DISPATCH_STATUS_COLOR,
  resolveLlmProfile,
  type WorkRobotRig,
} from '../workspace/dispatch-robot';
import { isActiveRunStatus, type StationRun } from '../workspace/station-store';
import type { StationLabelAnchor, StationLayer, StationLayerContext } from '../workspace/station-layer';
import { cloneProp, loadMapAssets, type MapAssetPack, type PropName } from './map-assets';
import { LAND_TILE_HEIGHT, SEA_LEVEL } from './map-layout';

/**
 * 지도 중앙 섬의 작업 본부 + 작업 배 레이어 (우주 정거장·셔틀의 지도판).
 * - 본부: 바닷가 사무실 단지 (Kenney City Kit 오피스 타워 · 별관 · 카페 테라스). 섬 남쪽에 Pirate Kit 부두.
 * - 배: 작업을 맡으면 본부 부두 → 프로젝트 대륙 해안으로 항해하고, 대륙 둘레를 돌며 작업,
 *   끝나면 신호 고리를 띄운 뒤 귀환한다. StationLayer 인터페이스를 그대로 따른다.
 *   (planetPosition = 대륙 중심, planetRadius = 대륙 반경)
 */

export const HQ_POSITION = new THREE.Vector3(0, LAND_TILE_HEIGHT, 0);
const HQ_RADIUS = 1.6;
const SHIP_LENGTH = 0.95;
const TRAIL_POINTS = 36;
const WATER_Y = SEA_LEVEL + 0.03;

const SHIP_MODELS: PropName[] = [
  'watercraft/ship-cargo-a',
  'watercraft/ship-cargo-b',
  'watercraft/boat-tug-a',
  'watercraft/boat-sail-a',
  'pirate/ship-medium',
  'pirate/ship-small',
];

const STATUS_COLOR: Record<StationRun['status'], string> = {
  queued: '#fbbf24',
  running: '#38bdf8',
  completed: '#4ade80',
  failed: '#f87171',
  interrupted: '#f87171',
};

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
  glowTexture.userData.shared = true;
  return glowTexture;
}

/** 모델 바닥을 y=0, 가장 긴 변을 target 길이로 맞추고 뱃머리를 +z로 */
function fitModel(obj: THREE.Object3D, target: number): THREE.Group {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const s = target / Math.max(size.x, size.z, 0.001);
  obj.position.set(-center.x * s, -box.min.y * s, -center.z * s);
  obj.scale.setScalar(s);
  const wrap = new THREE.Group();
  wrap.add(obj);
  // 길쭉한 축이 x면 z로 돌린다
  if (size.x > size.z) wrap.rotation.y = Math.PI / 2;
  const outer = new THREE.Group();
  outer.add(wrap);
  return outer;
}

/** 바닥 중심 정렬 + 가로 폭(긴 변) 기준 배율, 회전은 하지 않는다 (건물 정면 유지) */
function fitWidth(obj: THREE.Object3D, width: number): THREE.Group {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const s = width / Math.max(size.x, size.z, 0.001);
  obj.position.set(-center.x * s, -box.min.y * s, -center.z * s);
  obj.scale.setScalar(s);
  const holder = new THREE.Group();
  holder.add(obj);
  return holder;
}

/** 'DevAtlas HQ' 간판 텍스처 */
function signTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#1f2a44';
  g.beginPath();
  g.roundRect(4, 4, 504, 120, 24);
  g.fill();
  g.fillStyle = '#8fa2ff';
  g.beginPath();
  g.arc(70, 64, 30, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#1f2a44';
  g.beginPath();
  g.arc(70, 64, 14, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#ffffff';
  g.font = 'bold 58px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText('DevAtlas HQ', 120, 68);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 작업 본부 = 바닷가 사무실 단지.
 * 유리 오피스 타워(본관) + 낮은 별관 + 옥상 태양광 + 정문 앞 카페 테라스 · 가로수 · 화단 + 회사 깃발.
 * 모델: Kenney City Kit Commercial · Suburban · Industrial (CC0, 도시 장면에서 이미 쓰는 GLB)
 */
function buildHq(pack: MapAssetPack): { group: THREE.Group; flag: THREE.Object3D | null } {
  const group = new THREE.Group();
  const place = (name: PropName, width: number, x: number, z: number, rotY = 0, y = 0) => {
    const o = cloneProp(pack, name);
    if (!o) return null;
    const f = fitWidth(o, width);
    f.position.set(x, y, z);
    f.rotation.y = rotY;
    group.add(f);
    return f;
  };

  // 본관 타워 (정면이 +z, 부두 쪽)
  const tower = place('commercial/building-skyscraper-a', 0.92, -0.2, -0.15);
  const towerTop = tower ? new THREE.Box3().setFromObject(tower).max.y : 1.8;
  // 별관 (북동쪽 칸) + 옥상 태양광
  const annex = place('commercial/building-k', 1.05, 0.62, -0.78, -Math.PI / 6);
  if (annex) {
    const roof = new THREE.Box3().setFromObject(annex).max.y;
    place('industrial/solar-panel-landscape-group', 0.62, 0.62, -0.78, -Math.PI / 6, roof - 0.01);
  }
  // 정문 간판 (타워 정면 위쪽)
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(0.62, 0.155),
    new THREE.MeshBasicMaterial({ map: signTexture(), transparent: true, toneMapped: false }),
  );
  sign.position.set(-0.2, towerTop * 0.78, -0.15 + 0.47);
  group.add(sign);

  // 카페 테라스 · 화단 · 가로수
  place('commercial/detail-parasol-a', 0.3, -0.82, 0.5, 0.3);
  place('commercial/detail-parasol-b', 0.3, -0.5, 0.78, -0.4);
  place('suburban/planter', 0.32, 0.22, 0.52, 0);
  place('suburban/planter', 0.32, -0.2, 0.6, 0);
  place('suburban/tree-large', 0.26, -1.0, -0.35);
  place('suburban/tree-large', 0.26, 1.05, 0.15);
  place('suburban/tree-small', 0.22, -0.62, -0.95);
  place('suburban/tree-small', 0.22, -1.15, 0.2);

  // 회사 깃발 (게양대 + 흔들리는 깃발)
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 1.15, 8), new THREE.MeshStandardMaterial({ color: '#e6e9ef', metalness: 0.4, roughness: 0.4 }));
  pole.position.set(0.55, 0.575, 0.5);
  pole.castShadow = true;
  group.add(pole);
  const flagGeom = new THREE.PlaneGeometry(0.42, 0.26, 6, 1);
  flagGeom.translate(0.21, 0, 0);
  const flag = new THREE.Mesh(flagGeom, new THREE.MeshStandardMaterial({ color: '#7c8cff', side: THREE.DoubleSide, roughness: 0.6 }));
  flag.position.set(0.55, 1.0, 0.5);
  flag.castShadow = true;
  group.add(flag);

  return { group, flag };
}

interface Ship {
  run: StationRun;
  root: THREE.Group;
  robot: WorkRobotRig;
  beacon: THREE.Sprite;
  pulse: THREE.Mesh;
  trail: THREE.Line;
  trailPts: THREE.Vector3[];
  phase: 'boarding' | 'transit' | 'work' | 'signal' | 'return';
  t: number;
  duration: number;
  from: THREE.Vector3;
  dockOffset: number;
  orbitAngle: number;
  finished: boolean;
  displayScale: number;
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

interface Route {
  pts: THREE.Vector3[];
  cum: number[];
  length: number;
}

function makeRoute(pts: THREE.Vector3[]): Route {
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) cum.push(cum[i - 1]! + pts[i]!.distanceTo(pts[i - 1]!));
  return { pts, cum, length: cum[cum.length - 1]! };
}

/** 항로 위 거리 s 지점 (꺾이는 곳은 앞뒤 구간을 섞어 부드럽게) */
function pointOnRoute(route: Route, s: number, out: THREE.Vector3): THREE.Vector3 {
  const d = THREE.MathUtils.clamp(s, 0, route.length);
  let i = 1;
  while (i < route.cum.length - 1 && route.cum[i]! < d) i += 1;
  const a = route.pts[i - 1]!;
  const b = route.pts[i]!;
  const seg = Math.max(1e-6, route.cum[i]! - route.cum[i - 1]!);
  out.copy(a).lerp(b, (d - route.cum[i - 1]!) / seg);
  return out;
}

export interface HqLayer extends StationLayer {
  /** 대륙(프로젝트)별 본부 → 정박지 물길 항로 */
  setRoutes: (routes: Map<string, Array<{ x: number; z: number }>>) => void;
}

export function createHqLayer(hqDock: { x: number; z: number }): HqLayer {
  const root = new THREE.Group();
  root.name = 'world-map-hq-layer';
  const hqHolder = new THREE.Group();
  hqHolder.position.copy(HQ_POSITION);
  hqHolder.userData = { pickType: 'station' };
  root.add(hqHolder);
  // 탑을 누르기 쉽게 보이지 않는 원기둥 히트박스
  const hit = new THREE.Mesh(new THREE.CylinderGeometry(HQ_RADIUS, HQ_RADIUS, 3.2, 12), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = 1.6;
  hqHolder.add(hit);

  const dockPoint = new THREE.Vector3(hqDock.x, WATER_Y, hqDock.z + 0.6);
  let pack: MapAssetPack | null = null;
  let hq: ReturnType<typeof buildHq> | null = null;
  let disposed = false;
  const ships = new Map<string, Ship>();
  let pendingRuns: Record<string, StationRun> = {};
  const launchQueue: StationRun[] = [];

  // 대륙별 작업 배 항로 (지도 배치가 정해지면 setRoutes로 받는다)
  const routes = new Map<string, Route>();
  const setRoutes = (next: Map<string, Array<{ x: number; z: number }>>) => {
    routes.clear();
    for (const [projectId, pts] of next) {
      if (pts.length < 2) continue;
      routes.set(projectId, makeRoute([dockPoint.clone(), ...pts.map((p) => new THREE.Vector3(p.x, WATER_Y, p.z))]));
    }
  };

  void loadMapAssets().then((p) => {
    if (disposed) return;
    pack = p;
    hq = buildHq(p);
    hqHolder.add(hq.group);
    const dock = cloneProp(p, 'pirate/structure-platform-dock');
    if (dock) {
      const d = fitModel(dock, 0.7);
      d.position.set(hqDock.x, SEA_LEVEL - 0.04, hqDock.z + 0.05);
      root.add(d);
    }
    for (const [name, x, z, s] of [
      // 부두 옆 물류 (작업 배가 싣고 나가는 짐)
      ['pirate/crate', 0.8, 0.85, 0.18],
      ['pirate/barrel', 0.62, 0.95, 0.14],
      ['watercraft/cargo-container-a', 1.12, 0.62, 0.36],
    ] as Array<[PropName, number, number, number]>) {
      const o = cloneProp(p, name);
      if (!o) continue;
      const f = fitModel(o, s);
      f.position.set(x, LAND_TILE_HEIGHT, z);
      f.rotation.y = x * 3;
      root.add(f);
    }
    syncRuns(pendingRuns);
  });

  const hashIndex = (s: string, n: number) => {
    let h = 0;
    for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % n;
  };

  const launch = (run: StationRun, projectColor: string) => {
    if (!pack) return;
    const available = SHIP_MODELS.filter((n) => pack!.props.has(n));
    if (available.length === 0) return;
    const model = cloneProp(pack, available[hashIndex(run.sessionId, available.length)]!)!;
    const shipRoot = new THREE.Group();
    shipRoot.userData = { pickType: 'ship', sessionId: run.sessionId, projectId: run.projectId };
    shipRoot.add(fitModel(model, SHIP_LENGTH));

    // 담당 LLM 소속 색상·식별 코어를 갖춘 로우폴리 작업 로봇 (선박 갑판에 탑승)
    const robot = buildWorkRobot(run.tool);
    robot.root.scale.setScalar(0.58);
    robot.root.position.set(0, 0.34, -0.55);
    shipRoot.add(robot.root);

    // 프로젝트 색 깃발(작은 삼각기) + 상태 표지등
    const pennant = new THREE.Mesh(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.12, 0), new THREE.Vector3(0, -0.06, -0.22)]),
      new THREE.MeshBasicMaterial({ color: projectColor, side: THREE.DoubleSide }),
    );
    pennant.position.set(0, 0.95, 0);
    shipRoot.add(pennant);
    const beacon = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: getGlowTexture(), color: STATUS_COLOR[run.status], transparent: true, depthWrite: false }),
    );
    beacon.scale.setScalar(0.35);
    beacon.position.set(0, 1.05, 0);
    shipRoot.add(beacon);

    const pulse = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1, 64),
      new THREE.MeshBasicMaterial({ color: STATUS_COLOR[run.status], transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
    );
    pulse.rotation.x = -Math.PI / 2;
    pulse.visible = false;
    root.add(pulse);

    // 물 위 항적 (흰 물보라)
    const dockOffset = ((ships.size % 3) - 1) * 0.42;
    const start = dockPoint.clone().add(new THREE.Vector3(dockOffset, 0, 0));
    const trailPts = Array.from({ length: TRAIL_POINTS }, () => start.clone());
    const trailGeom = new THREE.BufferGeometry().setFromPoints(trailPts);
    const trailCol = new Float32Array(TRAIL_POINTS * 4);
    for (let i = 0; i < TRAIL_POINTS; i += 1) trailCol.set([1, 1, 1, Math.pow(i / (TRAIL_POINTS - 1), 1.4) * 0.8], i * 4);
    trailGeom.setAttribute('color', new THREE.BufferAttribute(trailCol, 4));
    const trail = new THREE.Line(trailGeom, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    trail.frustumCulled = false;
    root.add(trail);

    shipRoot.position.copy(start);
    root.add(shipRoot);
    ships.set(run.sessionId, {
      run,
      root: shipRoot,
      robot,
      beacon,
      pulse,
      trail,
      trailPts,
      phase: 'boarding',
      t: 0,
      duration: 1.2,
      from: start.clone(),
      dockOffset,
      orbitAngle: 0,
      finished: !isActiveRunStatus(run.status),
      displayScale: 1,
    });
  };

  const removeShip = (ship: Ship) => {
    for (const obj of [ship.root, ship.pulse, ship.trail]) {
      root.remove(obj);
      obj.traverse((child) => {
        if (child.userData.sharedAsset) return;
        const m = child as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mat of mats) mat.dispose();
      });
    }
    ships.delete(ship.run.sessionId);
  };

  function syncRuns(runs: Record<string, StationRun>) {
    pendingRuns = runs;
    for (const run of Object.values(runs)) {
      const ship = ships.get(run.sessionId);
      if (ship) {
        ship.run = run;
        if (!isActiveRunStatus(run.status)) ship.finished = true;
        (ship.beacon.material as THREE.SpriteMaterial).color.set(STATUS_COLOR[run.status]);
      } else if (isActiveRunStatus(run.status) && !launchQueue.some((r) => r.sessionId === run.sessionId)) {
        launchQueue.push(run);
      }
    }
    for (const ship of ships.values()) if (!runs[ship.run.sessionId]) ship.finished = true;
  }

  const tmp = new THREE.Vector3();
  const prevPos = new THREE.Vector3();

  const update = (dt: number, elapsed: number, ctx: StationLayerContext) => {
    if (hq?.flag) hq.flag.rotation.y = Math.sin(elapsed * 0.8) * 0.25;

    if (pack) {
      while (launchQueue.length > 0) {
        const run = launchQueue.shift()!;
        if (!ships.has(run.sessionId)) launch(run, ctx.projectColor(run.projectId));
      }
    }

    for (const ship of [...ships.values()]) {
      const land = ctx.planetPosition(ship.run.projectId);
      const lr = ctx.planetRadius(ship.run.projectId);
      prevPos.copy(ship.root.position);

      // 멀리서도 배가 보이게 최소 화면 크기
      const sd = Math.max(0.001, ctx.camera.position.distanceTo(ship.root.position));
      const shipPx = ((SHIP_LENGTH / 2) * ctx.focalPx) / sd;
      const sGoal = Math.min(4, Math.max(1, (ctx.smallScreen ? 10 : 12) / Math.max(0.01, shipPx)));
      ship.displayScale += (sGoal - ship.displayScale) * 0.2;
      ship.root.scale.setScalar(ship.displayScale);

      let route = routes.get(ship.run.projectId);
      if (!route && land) {
        const dirToLand = tmp.set(land.x - dockPoint.x, 0, land.z - dockPoint.z);
        const dist = dirToLand.length();
        const coastDist = Math.max(0.5, dist - lr - 0.45);
        const coast = dist > 0.01
          ? new THREE.Vector3(dockPoint.x + (dirToLand.x / dist) * coastDist, WATER_Y, dockPoint.z + (dirToLand.z / dist) * coastDist)
          : new THREE.Vector3(land.x, WATER_Y, land.z);
        route = makeRoute([dockPoint.clone(), coast]);
      }
      // 지도 대륙/항로가 아직 준비되지 않은 초기 프레임에서는 활성 선박을 제거하지 않고 대기한다.
      if (!land || !route) {
        ship.root.visible = false;
        ship.trail.visible = false;
        ship.pulse.visible = false;
        if (ship.finished && !isActiveRunStatus(ship.run.status)) removeShip(ship);
        continue;
      }
      ship.root.visible = true;
      ship.trail.visible = true;
      const anchorAt = (out: THREE.Vector3) => pointOnRoute(route, route.length, out);

      if (ship.phase === 'boarding' && route) {
        ship.t = Math.min(1, ship.t + dt / Math.max(0.4, ship.duration));
        const k = ease(ship.t);
        ship.root.position.set(dockPoint.x + ship.dockOffset, WATER_Y, dockPoint.z);
        // 작업 로봇이 본부 부두에서 선박 갑판으로 탑승하는 연출
        ship.robot.root.position.set(
          0,
          0.34 + Math.sin(k * Math.PI) * 0.18,
          THREE.MathUtils.lerp(-0.55, 0.04, k),
        );
        if (ship.t >= 1) {
          ship.phase = ship.finished ? 'return' : 'transit';
          ship.t = 0;
          ship.duration = THREE.MathUtils.clamp(route.length / 3.2, 2.5, 14);
        }
      } else if (ship.phase === 'transit' && route) {
        if (ship.t === 0) ship.duration = THREE.MathUtils.clamp(route.length / 3.2, 2.5, 14);
        ship.t = Math.min(1, ship.t + dt / ship.duration);
        pointOnRoute(route, ease(ship.t) * route.length, ship.root.position);
        ship.root.position.y = WATER_Y;
        ship.robot.root.position.set(0, 0.34, 0.04);
        if (ship.t >= 1) {
          ship.phase = 'work';
          ship.t = 0;
        }
      } else if (ship.phase === 'work' && route) {
        ship.orbitAngle += dt * (ship.run.status === 'queued' ? 0.4 : 0.9);
        anchorAt(ship.root.position);
        ship.root.position.y = WATER_Y;
        ship.robot.root.position.set(0, 0.34, 0.04);
        if (ship.finished) {
          ship.t = 0;
          if (isActiveRunStatus(ship.run.status)) {
            ship.phase = 'return';
            ship.duration = THREE.MathUtils.clamp(route.length / 3.6, 2.5, 12);
          } else {
            ship.phase = 'signal';
          }
        }
      } else if (ship.phase === 'signal' && route && land) {
        ship.t += dt;
        ship.orbitAngle += dt * 0.3;
        anchorAt(ship.root.position);
        ship.root.position.y = WATER_Y;
        // 완료/실패 신호: 대륙 둘레로 퍼지는 물결 고리 2회
        const k = (ship.t % 1.2) / 1.2;
        ship.pulse.visible = true;
        ship.pulse.position.set(land.x, WATER_Y + 0.02, land.z);
        ship.pulse.scale.setScalar(lr * (1 + k * 0.8));
        const pm = ship.pulse.material as THREE.MeshBasicMaterial;
        pm.color.set(STATUS_COLOR[ship.run.status]);
        pm.opacity = (1 - k) * 0.9;
        if (ship.t >= 2.4) {
          ship.pulse.visible = false;
          ship.phase = 'return';
          ship.t = 0;
          ship.duration = THREE.MathUtils.clamp(route.length / 3.6, 2.5, 12);
        }
      } else if (ship.phase === 'return') {
        ship.t = Math.min(1, ship.t + dt / ship.duration);
        pointOnRoute(route, (1 - ease(ship.t)) * route.length, ship.root.position);
        ship.root.position.y = WATER_Y;
        if (ship.t >= 1) {
          removeShip(ship);
          continue;
        }
      }

      // 진행 방향으로 뱃머리 + 가벼운 출렁임
      const vx = ship.root.position.x - prevPos.x;
      const vz = ship.root.position.z - prevPos.z;
      if (vx * vx + vz * vz > 1e-8) ship.root.rotation.y = Math.atan2(vx, vz);
      ship.root.rotation.z = Math.sin(elapsed * 1.7 + ship.orbitAngle * 3) * 0.05;
      ship.root.position.y = WATER_Y + Math.sin(elapsed * 2.1 + ship.orbitAngle) * 0.015;

      const bm = ship.beacon.material as THREE.SpriteMaterial;
      const blinkSpeed = ship.run.status === 'running' ? 5 : 2;
      bm.opacity = isActiveRunStatus(ship.run.status) ? 0.45 + 0.55 * Math.max(0, Math.sin(elapsed * blinkSpeed)) : 1;

      // 갑판 위 작업 로봇 애니메이션 및 실제 상태 비컨 동기화
      const rbm = ship.robot.beacon.material as THREE.MeshBasicMaterial;
      rbm.color.set(DISPATCH_STATUS_COLOR[ship.run.status]);
      ship.robot.beacon.scale.setScalar(
        isActiveRunStatus(ship.run.status) ? 0.85 + 0.4 * Math.abs(Math.sin(elapsed * blinkSpeed)) : 1.1,
      );
      const working = ship.phase === 'work' && ship.run.status === 'running';
      ship.robot.leftArm.rotation.x = working ? Math.sin(elapsed * 9) * 0.45 : Math.sin(elapsed * 3) * 0.12;
      ship.robot.rightArm.rotation.x = working ? -Math.sin(elapsed * 9) * 0.45 : -Math.sin(elapsed * 3) * 0.12;
      ship.robot.head.rotation.y = working ? Math.sin(elapsed * 2.2) * 0.4 : 0;

      ship.trailPts.shift();
      ship.trailPts.push(tmp.set(ship.root.position.x, WATER_Y, ship.root.position.z).clone());
      const pos = ship.trail.geometry.getAttribute('position') as THREE.BufferAttribute;
      ship.trailPts.forEach((p, i) => pos.setXYZ(i, p.x, p.y, p.z));
      pos.needsUpdate = true;
    }
  };

  const phaseLabel = (ship: Ship) => {
    if (ship.phase === 'boarding') return '로봇 탑승 중';
    if (ship.phase === 'transit') return '로봇 파견 항해 중';
    if (ship.phase === 'return') return '로봇 귀항 중';
    const s = ship.run.status;
    return s === 'queued' ? '대기 중' : s === 'running' ? '현장 작업 중' : s === 'completed' ? '완료' : s === 'failed' ? '실패' : '중단됨';
  };

  return {
    root,
    stationPosition: HQ_POSITION,
    setRoutes,
    pickables: () => [hqHolder, ...[...ships.values()].filter((ship) => ship.root.visible).map((ship) => ship.root)],
    syncRuns,
    update,
    labelAnchors: () => {
      const activeCount = [...ships.values()].filter((ship) => ship.root.visible && ship.phase !== 'return').length;
      const anchors: StationLabelAnchor[] = [
        {
          id: 'station',
          kind: 'station',
          text: '중앙본부',
          sub: activeCount > 0 ? `배 ${activeCount}척 출항 중` : '도서관 · 작업공간',
          status: null,
          position: hqHolder.position.clone(),
          worldRadius: HQ_RADIUS,
        },
      ];
      for (const ship of ships.values()) {
        if (!ship.root.visible) continue;
        const profile = resolveLlmProfile(ship.run.tool);
        anchors.push({
          id: ship.run.sessionId,
          kind: 'ship',
          text: ship.run.title,
          sub: `${profile.name} 로봇 · ${phaseLabel(ship)}`,
          status: ship.run.status,
          position: ship.root.position.clone().setY(ship.root.position.y + 0.95 * ship.displayScale),
          worldRadius: (SHIP_LENGTH / 2) * ship.displayScale,
        });
      }
      return anchors;
    },
    dispose: () => {
      disposed = true;
      for (const ship of [...ships.values()]) removeShip(ship);
      root.traverse((child) => {
        if (child.userData.sharedAsset) return;
        const m = child as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mat of mats) mat.dispose();
      });
    },
  };
}
