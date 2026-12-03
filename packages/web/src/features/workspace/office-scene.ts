import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  buildResidentLlmAvatar,
  buildWorkRobot,
  DISPATCH_STATUS_COLOR,
  RESIDENT_LLM_PROFILES,
  resolveLlmProfile,
  resolveResidentRunForTool,
  type LlmResidentProfile,
  type ResidentAvatarRig,
  type WorkRobotRig,
} from './dispatch-robot';
import { isActiveRunStatus, type StationRun } from './station-store';

/**
 * 작업 본부 실내 = 밝은 바닷가 사무실 (위가 열린 인형의 집처럼 비스듬히 내려다본다).
 * - 책상 9개(3줄): 실행 중인 작업 1건 = 책상에 앉은 작은 로봇 작업자 1명.
 *   모니터에 코드가 흐르고, 머리 위 표시등 색이 상태(대기 · 실행 · 완료 · 실패)를 나타낸다.
 * - 뒷벽 통유리창, 왼쪽 회의 공간 · 화이트보드 · 라운지, 오른쪽 커피 코너 · 책장.
 * 가구: Kenney Furniture Kit(CC0, 도서관에서 쓰는 GLB). 방 · 창 · 화이트보드 · 로봇 · 모니터 화면은 절차적 모델.
 * 단위: 1 = 1m (Kenney 가구는 약 절반 크기라 K배)
 */

const K = 2;
export const OFFICE = { halfX: 7, halfZ: 5, wallH: 3.2 };
/** 1층 높이 (2층 바닥 = 이 높이) */
export const FLOOR1_H = 3.4;

type OfficeFurniture =
  | 'desk'
  | 'chairDesk'
  | 'computerScreen'
  | 'laptop'
  | 'tableCross'
  | 'chair'
  | 'loungeSofa'
  | 'loungeChair'
  | 'tableCoffee'
  | 'bookcaseOpen'
  | 'bookcaseClosedWide'
  | 'pottedPlant'
  | 'plantSmall2'
  | 'sideTable'
  | 'lampRoundFloor'
  | 'books'
  | 'radio';

const FILES: OfficeFurniture[] = [
  'desk',
  'chairDesk',
  'computerScreen',
  'laptop',
  'tableCross',
  'chair',
  'loungeSofa',
  'loungeChair',
  'tableCoffee',
  'bookcaseOpen',
  'bookcaseClosedWide',
  'pottedPlant',
  'plantSmall2',
  'sideTable',
  'lampRoundFloor',
  'books',
  'radio',
];

let furniturePromise: Promise<Map<OfficeFurniture, THREE.Object3D>> | null = null;
function loadFurniture(): Promise<Map<OfficeFurniture, THREE.Object3D>> {
  if (furniturePromise) return furniturePromise;
  furniturePromise = (async () => {
    const loader = new GLTFLoader();
    const out = new Map<OfficeFurniture, THREE.Object3D>();
    await Promise.all(
      FILES.map(async (name) => {
        try {
          const g = await loader.loadAsync(`/models/kenney/furniture/${name}.glb`);
          g.scene.traverse((o) => {
            const m = o as THREE.Mesh;
            if (!m.isMesh) return;
            m.castShadow = true;
            m.receiveShadow = true;
          });
          out.set(name, g.scene);
        } catch {
          // 생략
        }
      }),
    );
    return out;
  })();
  furniturePromise.catch(() => {
    furniturePromise = null;
  });
  return furniturePromise;
}

/** 사무실 팔레트: 키트 기본 분홍 천 → 차분한 청회색, 원목은 밝은 오크 */
const PALETTE: Record<string, string> = {
  carpet: '#7d93a8',
  carpetDarker: '#5c7186',
  carpetWhite: '#eef1f4',
  wood: '#c79a6a',
  woodDark: '#9c7149',
};
const recolored = new Map<THREE.Material, THREE.Material>();
function recolor(mat: THREE.Material): THREE.Material {
  const hex = PALETTE[mat.name];
  if (!hex) return mat;
  let m = recolored.get(mat);
  if (!m) {
    m = mat.clone();
    (m as THREE.MeshStandardMaterial).color?.set(hex);
    recolored.set(mat, m);
  }
  return m;
}

/** 바닥 중심 정렬 + K배 (Kenney 가구 → 실제 크기) */
function fit(src: THREE.Object3D, scale = K): THREE.Group {
  const c = src.clone(true);
  c.traverse((o) => {
    o.userData.sharedAsset = true;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map(recolor) : recolor(mesh.material);
  });
  const box = new THREE.Box3().setFromObject(c);
  const center = box.getCenter(new THREE.Vector3());
  c.position.set(-center.x, -box.min.y, -center.z);
  const holder = new THREE.Group();
  holder.add(c);
  holder.scale.setScalar(scale);
  return holder;
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** 밝은 오크 마루 */
function floorTexture(): THREE.CanvasTexture {
  const rnd = seeded(17);
  const t = canvasTex(1024, 1024, (g) => {
    const rows = 10;
    const rowH = 1024 / rows;
    for (let r = 0; r < rows; r += 1) {
      let x = -rnd() * 400;
      while (x < 1024) {
        const len = 300 + rnd() * 380;
        const tone = 0.9 + rnd() * 0.16;
        g.fillStyle = `rgb(${Math.round(222 * tone)},${Math.round(188 * tone)},${Math.round(146 * tone)})`;
        g.fillRect(x, r * rowH, len, rowH);
        for (let i = 0; i < 5; i += 1) {
          g.strokeStyle = `rgba(150,110,70,${0.06 + rnd() * 0.08})`;
          g.lineWidth = 1 + rnd() * 2;
          const y = r * rowH + rnd() * rowH;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + len, y + (rnd() - 0.5) * 5);
          g.stroke();
        }
        g.fillStyle = 'rgba(140,100,60,0.35)';
        g.fillRect(x, r * rowH, 2, rowH);
        x += len;
      }
      g.fillStyle = 'rgba(140,100,60,0.3)';
      g.fillRect(0, r * rowH, 1024, 2);
    }
  });
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** 화이트보드: 손글씨 선 + 포스트잇 */
function whiteboardTexture(): THREE.CanvasTexture {
  const rnd = seeded(23);
  return canvasTex(768, 448, (g) => {
    g.fillStyle = '#fbfcfd';
    g.fillRect(0, 0, 768, 448);
    g.strokeStyle = '#2f5bd3';
    g.lineWidth = 4;
    g.font = 'bold 40px system-ui, sans-serif';
    g.fillStyle = '#2f5bd3';
    g.fillText('Sprint', 40, 70);
    for (let i = 0; i < 5; i += 1) {
      g.beginPath();
      g.moveTo(40, 120 + i * 50);
      g.lineTo(40 + 180 + rnd() * 160, 120 + i * 50 + (rnd() - 0.5) * 6);
      g.stroke();
    }
    g.strokeStyle = '#e0533d';
    g.beginPath();
    g.arc(560, 150, 70, 0, Math.PI * 2);
    g.stroke();
    const notes = ['#ffe17a', '#ffb3c7', '#a7e3b5', '#9fd3ff'];
    for (let i = 0; i < 8; i += 1) {
      g.fillStyle = notes[i % notes.length]!;
      const x = 430 + (i % 4) * 80 + rnd() * 10;
      const y = 260 + Math.floor(i / 4) * 85 + rnd() * 10;
      g.fillRect(x, y, 64, 64);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(x + 10, y + 20, 40, 3);
      g.fillRect(x + 10, y + 32, 30, 3);
    }
  });
}

/** 모니터 화면: 어두운 편집기에 색 코드 줄 (위로 흐른다) */
function codeTexture(seed: number): THREE.CanvasTexture {
  const rnd = seeded(seed);
  const t = canvasTex(256, 512, (g) => {
    g.fillStyle = '#0f1724';
    g.fillRect(0, 0, 256, 512);
    const colors = ['#7dd3fc', '#c4b5fd', '#86efac', '#fda4af', '#fcd34d', '#e5e7eb'];
    for (let y = 8; y < 512; y += 14) {
      let x = 10 + Math.floor(rnd() * 4) * 14;
      const parts = 1 + Math.floor(rnd() * 4);
      for (let p = 0; p < parts; p += 1) {
        const w = 14 + rnd() * 60;
        g.fillStyle = colors[Math.floor(rnd() * colors.length)]!;
        g.fillRect(x, y, w, 6);
        x += w + 8;
        if (x > 236) break;
      }
    }
  });
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 0.5);
  return t;
}

function signTexture(): THREE.CanvasTexture {
  return canvasTex(1024, 192, (g) => {
    g.fillStyle = '#1f2a44';
    g.font = 'bold 120px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillStyle = '#7c8cff';
    g.beginPath();
    g.arc(90, 96, 58, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f4f6fb';
    g.beginPath();
    g.arc(90, 96, 26, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1f2a44';
    g.fillText('DevAtlas HQ', 180, 104);
  });
}

export interface DeskSlot {
  index: number;
  /** 의자(작업자) 위치 */
  seat: THREE.Vector3;
  /** 라벨 기준 (작업자 머리 위) */
  labelPos: THREE.Vector3;
  hit: THREE.Mesh;
  screen: THREE.Mesh;
  screenTex: THREE.CanvasTexture;
  run: StationRun | null;
  /** 빈 책상의 사무 의자 (상주 LLM 책상은 스툴을 쓴다 — 등받이가 캐릭터를 가리지 않게) */
  chair: THREE.Object3D | null;
}

export interface ResidentSlot {
  profile: LlmResidentProfile;
  deskIndex: number;
  avatar: ResidentAvatarRig;
  labelPos: THREE.Vector3;
  run: StationRun | null;
}

export type OfficeDispatchPhase = 'boarding' | 'departing' | 'dispatched' | 'returning';

export interface OfficeDispatchUnit {
  sessionId: string;
  run: StationRun;
  root: THREE.Group;
  boat: THREE.Group;
  robot: WorkRobotRig;
  hit: THREE.Mesh;
  labelPos: THREE.Vector3;
  phase: OfficeDispatchPhase;
  t: number;
  laneOffset: number;
  finished: boolean;
}

export interface OfficeScene {
  root: THREE.Group;
  desks: DeskSlot[];
  residents: ResidentSlot[];
  dispatches: OfficeDispatchUnit[];
  pickables: () => THREE.Object3D[];
  syncRuns: (runs: Record<string, StationRun>) => void;
  update: (elapsed: number, dt: number) => void;
  /** 밤 정도(0 = 낮, 1 = 한밤): 실내 조명 · 펜던트 등 · 1층 창문 불빛 */
  setNight: (k: number) => void;
}

/** 1층 외관: 흰 외벽 + 가로 띠창, 앞면 유리 로비 + 출입문 + 간판, 층 사이 바닥판 */
function buildGroundFloor(root: THREE.Group): THREE.MeshStandardMaterial[] {
  const { halfX, halfZ } = OFFICE;
  const H = FLOOR1_H;
  const t = 0.18;
  const W = halfX * 2 + t * 2;
  const D = halfZ * 2 + t * 2;
  const facade = new THREE.MeshStandardMaterial({ color: '#f4f2ee', roughness: 0.85 });
  const band = new THREE.MeshStandardMaterial({ color: '#2f4a63', roughness: 0.15, metalness: 0.4, emissive: '#ffcf7a', emissiveIntensity: 0 });
  const frameMat = new THREE.MeshStandardMaterial({ color: '#3b4252', roughness: 0.4, metalness: 0.5 });
  const g = new THREE.Group();
  root.add(g);

  // 외벽 (뒤 · 좌 · 우 · 앞 양옆 기둥벽)
  const back = new THREE.Mesh(new THREE.BoxGeometry(W, H, t), facade);
  back.position.set(0, H / 2, -halfZ - t / 2);
  g.add(back);
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(t, H, D), facade);
    side.position.set(sx * (halfX + t / 2), H / 2, 0);
    side.castShadow = true;
    g.add(side);
  }
  const lobbyW = 6.4;
  const pierW = (W - lobbyW) / 2;
  for (const sx of [-1, 1]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(pierW, H, t), facade);
    pier.position.set(sx * (lobbyW / 2 + pierW / 2), H / 2, halfZ + t / 2);
    pier.castShadow = true;
    g.add(pier);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(pierW - 0.8, 1.2), band);
    win.position.set(sx * (lobbyW / 2 + pierW / 2), 1.9, halfZ + t + 0.005);
    g.add(win);
  }
  // 옆면 · 뒷면 띠창
  for (const sx of [-1, 1]) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(D - 1.2, 1.2), band);
    win.rotation.y = (sx * Math.PI) / 2;
    win.position.set(sx * (halfX + t + 0.005), 1.9, 0);
    g.add(win);
  }
  const backWin = new THREE.Mesh(new THREE.PlaneGeometry(W - 1.2, 1.2), band);
  backWin.rotation.y = Math.PI;
  backWin.position.set(0, 1.9, -halfZ - t - 0.005);
  g.add(backWin);

  // 유리 로비 (안쪽 어두운 실내 + 안내 데스크)
  const lobbyMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.7, emissive: '#ffd9a0', emissiveIntensity: 0 });
  const lobbyBack = new THREE.Mesh(new THREE.PlaneGeometry(lobbyW, H - 0.4), lobbyMat);
  lobbyBack.position.set(0, (H - 0.4) / 2, halfZ - 1.2);
  g.add(lobbyBack);
  const reception = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1, 0.6), new THREE.MeshStandardMaterial({ color: '#c79a6a', roughness: 0.6 }));
  reception.position.set(-1.2, 0.5, halfZ - 0.6);
  g.add(reception);
  const lobbyFloor = new THREE.Mesh(new THREE.PlaneGeometry(lobbyW, 1.4), new THREE.MeshStandardMaterial({ color: '#e5e1d8', roughness: 0.5 }));
  lobbyFloor.rotation.x = -Math.PI / 2;
  lobbyFloor.position.set(0, 0.11, halfZ - 0.5);
  g.add(lobbyFloor);
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(lobbyW, H - 0.4),
    new THREE.MeshStandardMaterial({ color: '#bfe3f2', transparent: true, opacity: 0.3, roughness: 0.05, metalness: 0.2, depthWrite: false }),
  );
  glass.position.set(0, (H - 0.4) / 2, halfZ + t / 2);
  g.add(glass);
  for (let i = 0; i <= 4; i += 1) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.07, H - 0.4, 0.1), frameMat);
    m.position.set(-lobbyW / 2 + (i * lobbyW) / 4, (H - 0.4) / 2, halfZ + t / 2);
    g.add(m);
  }
  const transom = new THREE.Mesh(new THREE.BoxGeometry(lobbyW, 0.4, t), facade);
  transom.position.set(0, H - 0.2, halfZ + t / 2);
  g.add(transom);
  // 출입문 두 짝 + 손잡이 + 차양
  for (const sx of [-1, 1]) {
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 2.3, 0.05),
      new THREE.MeshStandardMaterial({ color: '#9fd4ea', transparent: true, opacity: 0.55, roughness: 0.1 }),
    );
    door.position.set(sx * 0.45, 1.15, halfZ + t + 0.03);
    g.add(door);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.5, 0.06), frameMat);
    handle.position.set(sx * 0.1, 1.15, halfZ + t + 0.08);
    g.add(handle);
  }
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 1.3), frameMat);
  canopy.position.set(0, 2.75, halfZ + t + 0.65);
  canopy.castShadow = true;
  g.add(canopy);
  // 정문 간판 (로비 위 외벽)
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.64), new THREE.MeshBasicMaterial({ map: signTexture(), transparent: true }));
  sign.position.set(0, H - 0.2, halfZ + t + 0.02);
  g.add(sign);

  // 층 사이 바닥판 (외벽보다 살짝 튀어나온 처마)
  const slab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.3, D + 0.5), new THREE.MeshStandardMaterial({ color: '#d6d0c6', roughness: 0.7 }));
  // 윗면을 2층 마루보다 3cm 아래에 둬 같은 높이 면끼리 깜빡이지 않게 (z-fighting 방지)
  slab.position.y = H - 0.18;
  slab.castShadow = true;
  slab.receiveShadow = true;
  g.add(slab);
  // 기단 + 입구 계단
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.3, 0.16, D + 0.3), new THREE.MeshStandardMaterial({ color: '#b9b2a6', roughness: 0.8 }));
  g.add(plinth);
  const step = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.1, 0.9), new THREE.MeshStandardMaterial({ color: '#cfc9be', roughness: 0.8 }));
  step.position.set(0, 0.03, halfZ + t + 0.6);
  g.add(step);
  return [band, lobbyMat];
}

/** 책상 배치: 3열 × 3줄, 작업자는 +z(카메라 쪽)에 앉아 -z를 본다 */
const DESK_COLS = [-2.3, 0.2, 2.7];
const DESK_ROWS = [-2.6, -0.4, 1.8];

export function buildOfficeScene(): OfficeScene {
  const root = new THREE.Group();
  root.name = 'workspace-office';
  // 2층 = 작업 층 (지붕을 걷어 위에서 들여다본다). 1층은 바깥 외관 · 로비
  const floor2 = new THREE.Group();
  floor2.position.y = FLOOR1_H;
  root.add(floor2);
  // 밤에 불이 켜지는 1층 창 · 로비 재질
  const groundGlow = buildGroundFloor(root);
  const { halfX, halfZ, wallH } = OFFICE;

  // 바닥
  const floorTex = floorTexture();
  floorTex.repeat.set(halfX / 2.2, halfZ / 2.2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(halfX * 2, halfZ * 2), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.55 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor2.add(floor);

  // 벽: 뒷벽(통유리창) · 왼쪽 · 오른쪽. 앞은 열려 있다
  const wallMat = new THREE.MeshStandardMaterial({ color: '#f6f4f0', roughness: 0.9 });
  const accentMat = new THREE.MeshStandardMaterial({ color: '#cfe0e8', roughness: 0.85 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#d9d3c9', roughness: 0.7 });
  const t = 0.18;
  const left = new THREE.Mesh(new THREE.BoxGeometry(t, wallH, halfZ * 2), accentMat);
  left.position.set(-halfX - t / 2, wallH / 2, 0);
  left.receiveShadow = true;
  floor2.add(left);
  const right = new THREE.Mesh(new THREE.BoxGeometry(t, wallH, halfZ * 2), wallMat);
  right.position.set(halfX + t / 2, wallH / 2, 0);
  right.receiveShadow = true;
  floor2.add(right);
  // 뒷벽: 아래 띠 + 위 띠 + 창틀 기둥, 사이는 바다 풍경
  const backZ = -halfZ - t / 2;
  const sill = 0.55;
  const head = wallH - 0.45;
  const lower = new THREE.Mesh(new THREE.BoxGeometry(halfX * 2 + t * 2, sill, t), wallMat);
  lower.position.set(0, sill / 2, backZ);
  floor2.add(lower);
  const upper = new THREE.Mesh(new THREE.BoxGeometry(halfX * 2 + t * 2, wallH - head, t), wallMat);
  upper.position.set(0, head + (wallH - head) / 2, backZ);
  floor2.add(upper);
  // 통유리: 밖(실제 마당 · 바다)이 비쳐 보이는 옅은 하늘색 유리
  const view = new THREE.Mesh(
    new THREE.PlaneGeometry(halfX * 2, head - sill),
    new THREE.MeshStandardMaterial({ color: '#bfe3f2', transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.1, depthWrite: false }),
  );
  view.position.set(0, (sill + head) / 2, backZ - t * 0.4);
  floor2.add(view);
  const mullionMat = new THREE.MeshStandardMaterial({ color: '#3b4252', roughness: 0.4, metalness: 0.5 });
  for (let i = 0; i <= 6; i += 1) {
    const x = -halfX + (i * halfX * 2) / 6;
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.07, head - sill, 0.1), mullionMat);
    m.position.set(x, (sill + head) / 2, backZ + 0.02);
    floor2.add(m);
  }
  for (const y of [sill, head]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(halfX * 2, 0.08, 0.14), mullionMat);
    m.position.set(0, y, backZ + 0.03);
    floor2.add(m);
  }
  // 걸레받이
  for (const [x, z, w, d] of [
    [-halfX + 0.02, 0, 0.04, halfZ * 2],
    [halfX - 0.02, 0, 0.04, halfZ * 2],
  ] as Array<[number, number, number, number]>) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), trimMat);
    b.position.set(x, 0.05, z);
    floor2.add(b);
  }

  // 앞면: 통유리 커튼월 (밖에서도 안이 보이게) + 낮은 창턱
  const frontZ = halfZ + t / 2;
  const frontSill = new THREE.Mesh(new THREE.BoxGeometry(halfX * 2 + t * 2, 0.18, t), wallMat);
  frontSill.position.set(0, 0.09, frontZ);
  floor2.add(frontSill);
  const frontGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(halfX * 2, wallH - 0.18),
    new THREE.MeshStandardMaterial({ color: '#cfeaf6', transparent: true, opacity: 0.16, roughness: 0.05, depthWrite: false, side: THREE.DoubleSide }),
  );
  frontGlass.position.set(0, 0.18 + (wallH - 0.18) / 2, frontZ);
  floor2.add(frontGlass);
  for (let i = 0; i <= 7; i += 1) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, wallH - 0.18, 0.08), mullionMat);
    m.position.set(-halfX + (i * halfX * 2) / 7, 0.18 + (wallH - 0.18) / 2, frontZ);
    floor2.add(m);
  }
  // 벽 윗면 마감 (지붕을 걷어낸 단면)
  const capMat = new THREE.MeshStandardMaterial({ color: '#4b5563', roughness: 0.6 });
  for (const [x, z, w, d] of [
    [0, -halfZ - t / 2, halfX * 2 + t * 2, t + 0.04],
    [0, frontZ, halfX * 2 + t * 2, t + 0.04],
    [-halfX - t / 2, 0, t + 0.04, halfZ * 2],
    [halfX + t / 2, 0, t + 0.04, halfZ * 2],
  ] as Array<[number, number, number, number]>) {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d), capMat);
    cap.position.set(x, wallH + 0.04, z);
    floor2.add(cap);
  }

  // 왼쪽 벽 간판 + 화이트보드
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.6), new THREE.MeshBasicMaterial({ map: signTexture(), transparent: true }));
  sign.rotation.y = Math.PI / 2;
  sign.position.set(-halfX + 0.02, 2.55, -1.6);
  floor2.add(sign);
  const board = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.4, 0.05), new THREE.MeshStandardMaterial({ color: '#b8bec8', metalness: 0.4, roughness: 0.4 }));
  board.add(frame);
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.3), new THREE.MeshStandardMaterial({ map: whiteboardTexture(), roughness: 0.3 }));
  surface.position.z = 0.03;
  board.add(surface);
  board.rotation.y = Math.PI / 2;
  board.position.set(-halfX + 0.05, 1.45, 1.6);
  floor2.add(board);

  // 러그 (회의 공간 · 라운지)
  const rugMat = new THREE.MeshStandardMaterial({ color: '#9bb7c9', roughness: 0.95 });
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(3, 3.6), rugMat);
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(-5.2, 0.02, 1.6);
  rug.receiveShadow = true;
  floor2.add(rug);

  // 책상 슬롯 (가구는 도착하면 채운다)
  const desks: DeskSlot[] = [];
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  let idx = 0;
  for (const z of DESK_ROWS) {
    for (const x of DESK_COLS) {
      const seat = new THREE.Vector3(x, 0, z + 0.85);
      const hit = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.6, 2), hitMat);
      hit.position.set(x, 0.8, z + 0.4);
      hit.userData = { pickType: 'desk', deskIndex: idx };
      floor2.add(hit);
      // 모니터 화면 (책상 뒤쪽, 작업자를 향해 +z)
      const screenTex = codeTexture(31 + idx * 7);
      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(0.66, 0.36),
        new THREE.MeshBasicMaterial({ map: screenTex, color: '#3a4458', toneMapped: false }),
      );
      screen.position.set(x, 1.1, z - 0.085);
      floor2.add(screen);
      desks.push({ index: idx, seat, labelPos: new THREE.Vector3(x, FLOOR1_H + 1.85, z + 0.85), hit, screen, screenTex, run: null, chair: null });
      idx += 1;
    }
  }

  void loadFurniture().then((f) => {
    const put = (name: OfficeFurniture, x: number, z: number, rotY = 0, scale = K, y = 0) => {
      const src = f.get(name);
      if (!src) return null;
      const o = fit(src, scale);
      o.position.set(x, y, z);
      o.rotation.y = rotY;
      floor2.add(o);
      return o;
    };
    for (const d of desks) {
      const x = d.seat.x;
      const z = d.seat.z - 0.85;
      put('desk', x, z, Math.PI);
      put('computerScreen', x, z - 0.2, Math.PI, K, 0.76);
      d.chair = put('chairDesk', x, z + 0.8, Math.PI);
      if (d.index % 3 === 1) put('plantSmall2', x + 0.55, z - 0.15, 0, K, 0.76);
      if (d.index % 4 === 0) put('books', x - 0.5, z - 0.1, 0.3, K, 0.76);
    }
    // 회의 공간: 큰 테이블 + 의자 4개
    put('tableCross', -5.2, 0.9, Math.PI / 2);
    for (const [cx, cz, r] of [
      [-5.85, 0.4, Math.PI / 2],
      [-5.85, 1.4, Math.PI / 2],
      [-4.55, 0.4, -Math.PI / 2],
      [-4.55, 1.4, -Math.PI / 2],
    ] as Array<[number, number, number]>) {
      put('chair', cx, cz, r);
    }
    put('laptop', -5.15, 0.75, 0.4, K, 0.7);
    // 라운지 (앞쪽 왼편)
    put('loungeSofa', -5.2, 3.9, Math.PI);
    put('tableCoffee', -5.2, 2.85, 0);
    put('lampRoundFloor', -6.5, 3.8, 0);
    put('pottedPlant', -6.5, -4.4, 0, K * 1.6);
    put('pottedPlant', 6.4, -4.4, 0.8, K * 1.6);
    // 커피 코너 · 책장 (오른쪽 벽)
    put('bookcaseClosedWide', 6.75, -2.2, -Math.PI / 2);
    put('bookcaseOpen', 6.75, -0.4, -Math.PI / 2);
    put('sideTable', 6.6, 1.6, -Math.PI / 2);
    put('radio', 6.6, 1.6, -Math.PI / 2, K * 0.8, 0.76);
    put('loungeChair', 5.6, 3.6, Math.PI + 0.5);
    put('pottedPlant', 6.5, 4.3, 0, K * 1.3);
  });

  // 책상 위 펜던트 등 + 밤에 켜지는 실내 조명 (천장이 없어 갓만 매단다)
  const ceilingLights: THREE.PointLight[] = [];
  const pendantMats: THREE.MeshStandardMaterial[] = [];
  const cordMat = new THREE.MeshStandardMaterial({ color: '#2b2f38', roughness: 0.5 });
  for (const z of DESK_ROWS) {
    for (const x of DESK_COLS) {
      const shadeMat = new THREE.MeshStandardMaterial({ color: '#f3efe6', roughness: 0.4, emissive: '#ffe2a8', emissiveIntensity: 0.15 });
      pendantMats.push(shadeMat);
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.2, 18, 1, true), shadeMat);
      shade.material.side = THREE.DoubleSide;
      shade.position.set(x, 2.35, z + 0.1);
      floor2.add(shade);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, OFFICE.wallH - 2.45, 4), cordMat);
      cord.position.set(x, 2.45 + (OFFICE.wallH - 2.45) / 2, z + 0.1);
      floor2.add(cord);
    }
  }
  // 조명은 6개만 (책상 2열 사이마다) — 점광원이 많으면 무거워진다
  for (const z of [-1.5, 0.7]) {
    for (const x of [-1.05, 1.45]) {
      const l = new THREE.PointLight('#ffe6bf', 0, 7.5, 1.6);
      l.position.set(x, 2.5, z);
      floor2.add(l);
      ceilingLights.push(l);
    }
  }
  for (const [x, z] of [
    [-5.2, 1.2],
    [5.6, 2.4],
  ] as Array<[number, number]>) {
    const l = new THREE.PointLight('#ffd8a8', 0, 6.5, 1.6);
    l.position.set(x, 2.4, z);
    floor2.add(l);
    ceilingLights.push(l);
  }

  // 커피 머신 (절차적)
  const coffee = new THREE.Group();
  const machine = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.35), new THREE.MeshStandardMaterial({ color: '#2b2f38', roughness: 0.4, metalness: 0.4 }));
  machine.position.y = 0.25;
  coffee.add(machine);
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ color: '#4ade80', toneMapped: false }));
  light.position.set(0, 0.38, 0.18);
  coffee.add(light);
  const counter = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 1.6), new THREE.MeshStandardMaterial({ color: '#e9e4dc', roughness: 0.7 }));
  counter.position.set(6.6, 0.45, 2.9);
  counter.castShadow = true;
  counter.receiveShadow = true;
  floor2.add(counter);
  coffee.position.set(6.6, 0.9, 2.6);
  floor2.add(coffee);

  // 상주 LLM 직원 3명(Neon · Sol · Opus)을 2층 앞줄 책상(0, 1, 2)에 영구 배치한다.
  // 작업을 파견해도 LLM 캐릭터는 작업실에서 사라지지 않고 원격 조종 상태를 표시한다.
  const residents: ResidentSlot[] = RESIDENT_LLM_PROFILES.map((profile) => {
    const desk = desks[profile.deskIndex]!;
    const avatar = buildResidentLlmAvatar(profile);
    avatar.root.position.copy(desk.seat).add(new THREE.Vector3(0, 0.52, -0.14));
    avatar.root.userData = { pickType: 'desk', deskIndex: desk.index };
    floor2.add(avatar.root);
    return {
      profile,
      deskIndex: desk.index,
      avatar,
      labelPos: new THREE.Vector3(desk.seat.x, FLOOR1_H + 1.92, desk.seat.z + 0.85),
      run: null,
    };
  });

  // 1층 부두 앞 작업 로봇 파견 레이어 (LLM 캐릭터가 조종해 선박에 탑승·출항시키는 개체)
  const dispatchLayer = new THREE.Group();
  dispatchLayer.name = 'office-dispatch-layer';
  root.add(dispatchLayer);
  const dispatches: OfficeDispatchUnit[] = [];
  const dispatchMap = new Map<string, OfficeDispatchUnit>();

  const buildMiniDispatchBoat = (accentColor: string): THREE.Group => {
    const boat = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: '#3b4a62', roughness: 0.55, metalness: 0.15 });
    const deckMat = new THREE.MeshStandardMaterial({ color: '#d7c3a3', roughness: 0.75 });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.18,
      roughness: 0.4,
    });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.34, 2.0), hullMat);
    hull.position.y = 0.14;
    hull.castShadow = true;
    boat.add(hull);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.72, 4), hullMat);
    bow.rotation.x = Math.PI / 2;
    bow.rotation.y = Math.PI / 4;
    bow.position.set(0, 0.16, 1.28);
    bow.scale.set(1.15, 1, 0.52);
    bow.castShadow = true;
    boat.add(bow);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 1.7), deckMat);
    deck.position.y = 0.33;
    boat.add(deck);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 1.85), stripeMat);
    trim.position.y = 0.28;
    boat.add(trim);
    return boat;
  };

  const removeDispatchUnit = (unit: OfficeDispatchUnit) => {
    dispatchLayer.remove(unit.root);
    unit.root.traverse((o) => {
      if (o.userData.sharedAsset) return;
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) mat.dispose();
    });
    dispatchMap.delete(unit.sessionId);
    const pos = dispatches.indexOf(unit);
    if (pos >= 0) dispatches.splice(pos, 1);
  };

  const spawnDispatchUnit = (run: StationRun, laneIndex: number): OfficeDispatchUnit => {
    const profile = resolveLlmProfile(run.tool);
    const unitRoot = new THREE.Group();
    const boat = buildMiniDispatchBoat(profile.accent);
    const robot = buildWorkRobot(run.tool);
    robot.root.scale.setScalar(1.35);
    const laneOffset = ((laneIndex % 3) - 1) * 3.1;
    boat.position.set(1.4 + laneOffset, -0.58, halfZ + 10.6);
    unitRoot.add(boat);
    robot.root.position.set(1.2 + laneOffset * 0.9, -0.05, halfZ + 1.8);
    unitRoot.add(robot.root);

    const hit = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.8, 2.2), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData = { pickType: 'dispatch', sessionId: run.sessionId, projectId: run.projectId };
    hit.position.copy(robot.root.position).add(new THREE.Vector3(0, 0.8, 0));
    unitRoot.add(hit);

    dispatchLayer.add(unitRoot);
    const unit: OfficeDispatchUnit = {
      sessionId: run.sessionId,
      run,
      root: unitRoot,
      boat,
      robot,
      hit,
      labelPos: robot.root.position.clone().add(new THREE.Vector3(0, 1.35, 0)),
      phase: 'boarding',
      t: 0,
      laneOffset,
      finished: !isActiveRunStatus(run.status),
    };
    dispatchMap.set(run.sessionId, unit);
    dispatches.push(unit);
    return unit;
  };

  const syncRuns = (runs: Record<string, StationRun>) => {
    const list = Object.values(runs).sort((a, b) => a.seenAt - b.seenAt);
    const activeIds = new Set(list.map((r) => r.sessionId));

    // 1. 상주 LLM 3명의 실제 담당 작업 상태를 갱신 (LLM은 항상 자리에 상주)
    for (const res of residents) {
      const matched = resolveResidentRunForTool(res.profile.tool, runs);
      res.run = matched;
      const desk = desks[res.deskIndex];
      if (desk) desk.run = matched;
    }

    // 2. 작업 로봇 파견 개체 동기화 (동시 다중 작업 지원, 실패/중단 상태는 실제 상태 반영 후 귀환)
    for (const unit of [...dispatches]) {
      const updated = runs[unit.sessionId];
      if (!updated) {
        unit.finished = true;
        if (unit.phase !== 'returning') {
          unit.phase = 'returning';
          unit.t = 0;
        }
        continue;
      }
      unit.run = updated;
      if (!isActiveRunStatus(updated.status)) {
        unit.finished = true;
        if (unit.phase !== 'returning') {
          unit.phase = 'returning';
          unit.t = 0;
        }
      }
    }

    let laneCounter = dispatches.length;
    for (const run of list) {
      if (!activeIds.has(run.sessionId)) continue;
      if (!dispatchMap.has(run.sessionId) && isActiveRunStatus(run.status)) {
        spawnDispatchUnit(run, laneCounter);
        laneCounter += 1;
      }
    }
  };

  return {
    root,
    desks,
    residents,
    dispatches,
    pickables: () => [...desks.map((d) => d.hit), ...dispatches.map((u) => u.hit)],
    setNight: (k) => {
      const on = THREE.MathUtils.clamp(k, 0, 1);
      for (const l of ceilingLights) l.intensity = on * 5.5;
      for (const m of pendantMats) m.emissiveIntensity = 0.15 + on * 2.2;
      groundGlow[0]!.emissiveIntensity = on * 0.9;
      groundGlow[1]!.emissiveIntensity = on * 0.7;
    },
    syncRuns,
    update: (elapsed, dt) => {
      const residentDeskSet = new Set(residents.map((r) => r.deskIndex));

      // 빈 보조 책상 의자 표시 유지 (상주 LLM 3명 책상은 스툴 사용)
      for (const d of desks) {
        if (d.chair) d.chair.visible = !residentDeskSet.has(d.index) && !d.run;
        if (!residentDeskSet.has(d.index)) {
          (d.screen.material as THREE.MeshBasicMaterial).color.set('#3a4458');
        }
      }

      // 1. 상주 LLM 캐릭터 애니메이션 (사라지지 않고 원격 조종/대기 상태 표현)
      for (const res of residents) {
        const desk = desks[res.deskIndex]!;
        const mat = desk.screen.material as THREE.MeshBasicMaterial;
        const run = res.run;
        const active = Boolean(run && isActiveRunStatus(run.status));
        const running = run?.status === 'running';
        const av = res.avatar;
        const bm = av.bulb.material as THREE.MeshBasicMaterial;
        const hm = av.halo.material as THREE.MeshBasicMaterial;

        mat.color.set(active ? '#ffffff' : run ? '#9aa4b5' : '#4a576e');
        if (running) desk.screenTex.offset.y = (desk.screenTex.offset.y + dt * 0.07) % 1;

        if (run) {
          bm.color.set(DISPATCH_STATUS_COLOR[run.status]);
          const blink = running ? 5.5 : run.status === 'queued' ? 2.2 : 0;
          av.bulb.scale.setScalar(blink ? 0.85 + Math.max(0, Math.sin(elapsed * blink + res.deskIndex)) * 0.45 : 1.05);
          hm.color.set(DISPATCH_STATUS_COLOR[run.status]);
          hm.opacity = active ? 0.35 + 0.35 * Math.abs(Math.sin(elapsed * 2.6 + res.deskIndex)) : 0.2;
        } else {
          bm.color.set(res.profile.accent);
          av.bulb.scale.setScalar(0.75 + Math.sin(elapsed * 1.4 + res.deskIndex) * 0.08);
          hm.opacity = 0;
        }
        av.bulb.rotation.y = elapsed * (running ? 2.8 : 0.7);

        if (running) {
          av.torso.rotation.x = -0.1;
          av.head.rotation.x = Math.sin(elapsed * 5.2 + res.deskIndex) * 0.05 - 0.06;
          av.head.rotation.y = Math.sin(elapsed * 1.8 + res.deskIndex) * 0.08;
          av.leftArm.rotation.x = Math.sin(elapsed * 14 + res.deskIndex) * 0.09;
          av.rightArm.rotation.x = Math.cos(elapsed * 14 + res.deskIndex) * 0.09;
        } else if (run?.status === 'queued') {
          av.torso.rotation.x = -0.04;
          av.head.rotation.x = 0;
          av.head.rotation.y = Math.sin(elapsed * 1.1 + res.deskIndex) * 0.28;
          av.leftArm.rotation.x = 0;
          av.rightArm.rotation.x = 0;
        } else {
          // 대기 중: 차분한 호흡 및 가끔 주변 둘러보기
          av.torso.rotation.x = Math.sin(elapsed * 1.2 + res.deskIndex * 1.7) * 0.025;
          av.head.rotation.x = Math.sin(elapsed * 0.9 + res.deskIndex) * 0.03;
          av.head.rotation.y = Math.sin(elapsed * 0.55 + res.deskIndex * 2.1) * 0.22;
          av.leftArm.rotation.x = 0;
          av.rightArm.rotation.x = 0;
        }
      }

      // 2. 부두 앞 작업 로봇 탑승 · 출항 · 귀환 연출 (비차단 시각화)
      const dockZ = halfZ + 10.6;
      const offshoreZ = halfZ + 15.2;
      for (const unit of [...dispatches]) {
        const boatX = 1.4 + unit.laneOffset;
        const botMat = unit.robot.beacon.material as THREE.MeshBasicMaterial;
        botMat.color.set(DISPATCH_STATUS_COLOR[unit.run.status]);
        const pulse = isActiveRunStatus(unit.run.status)
          ? 0.85 + 0.4 * Math.abs(Math.sin(elapsed * (unit.run.status === 'running' ? 6 : 2.5)))
          : 1.1;
        unit.robot.beacon.scale.setScalar(pulse);
        unit.robot.leftArm.rotation.x = Math.sin(elapsed * 7 + unit.laneOffset) * 0.25;
        unit.robot.rightArm.rotation.x = -Math.sin(elapsed * 7 + unit.laneOffset) * 0.25;

        if (unit.phase === 'boarding') {
          unit.t = Math.min(1, unit.t + dt / 2.2);
          const k = unit.t * unit.t * (3 - 2 * unit.t);
          const startZ = halfZ + 1.8;
          const rz = THREE.MathUtils.lerp(startZ, dockZ - 0.1, k);
          const rx = THREE.MathUtils.lerp(1.2 + unit.laneOffset * 0.9, boatX, k);
          const ry = k < 0.8 ? THREE.MathUtils.lerp(-0.04, -0.35, k / 0.8) : THREE.MathUtils.lerp(-0.35, -0.22, (k - 0.8) / 0.2) + Math.sin(((k - 0.8) / 0.2) * Math.PI) * 0.35;
          unit.boat.position.set(boatX, -0.58 + Math.sin(elapsed * 2.2 + unit.laneOffset) * 0.03, dockZ);
          unit.robot.root.position.set(rx, ry, rz);
          unit.robot.root.rotation.y = 0;
          if (unit.t >= 1) {
            unit.phase = 'departing';
            unit.t = 0;
          }
        } else if (unit.phase === 'departing') {
          unit.t = Math.min(1, unit.t + dt / 2.4);
          const k = unit.t * unit.t * (3 - 2 * unit.t);
          const bz = THREE.MathUtils.lerp(dockZ, offshoreZ, k);
          const by = -0.58 + Math.sin(elapsed * 2.4 + unit.laneOffset) * 0.035;
          unit.boat.position.set(boatX, by, bz);
          unit.boat.rotation.z = Math.sin(elapsed * 2.1 + unit.laneOffset) * 0.04;
          unit.robot.root.position.set(boatX, by + 0.37, bz - 0.05);
          if (unit.t >= 1) {
            unit.phase = 'dispatched';
            unit.t = 0;
          }
        } else if (unit.phase === 'dispatched') {
          const by = -0.58 + Math.sin(elapsed * 2.2 + unit.laneOffset) * 0.04;
          const swayX = boatX + Math.sin(elapsed * 0.7 + unit.laneOffset) * 0.25;
          unit.boat.position.set(swayX, by, offshoreZ);
          unit.boat.rotation.z = Math.sin(elapsed * 1.9 + unit.laneOffset) * 0.05;
          unit.robot.root.position.set(swayX, by + 0.37, offshoreZ - 0.05);
          unit.robot.head.rotation.y = Math.sin(elapsed * 1.6 + unit.laneOffset) * 0.35;
        } else if (unit.phase === 'returning') {
          unit.t = Math.min(1, unit.t + dt / 2.2);
          const k = unit.t * unit.t * (3 - 2 * unit.t);
          const bz = THREE.MathUtils.lerp(unit.boat.position.z, dockZ, Math.min(1, dt * 2.2 + k * 0.08));
          const by = -0.58 + Math.sin(elapsed * 2.0 + unit.laneOffset) * 0.03;
          unit.boat.position.set(boatX, by, bz);
          unit.boat.rotation.y = Math.PI;
          unit.robot.root.position.set(boatX, by + 0.37, bz + 0.05);
          if (unit.t >= 1) {
            removeDispatchUnit(unit);
            continue;
          }
        }

        unit.hit.position.copy(unit.robot.root.position).add(new THREE.Vector3(0, 0.55, 0));
        const labelLift = unit.laneOffset >= 0 ? 1.95 : 1.25;
        unit.labelPos.copy(unit.robot.root.position).add(new THREE.Vector3(0, labelLift, 0));
      }
    },
  };
}
