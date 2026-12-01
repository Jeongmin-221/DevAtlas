import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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

const STATUS_COLOR: Record<StationRun['status'], string> = {
  queued: '#fbbf24',
  running: '#38bdf8',
  completed: '#4ade80',
  failed: '#f87171',
  interrupted: '#f87171',
};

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

/** 도구별 로봇 몸 색 */
function toolColor(tool: string): string {
  const t = tool.toLowerCase();
  if (t.includes('claude')) return '#e08a5f';
  if (t.includes('codex')) return '#4f8ef7';
  return '#8b9bb4';
}

interface Worker {
  root: THREE.Group;
  head: THREE.Group;
  bulb: THREE.Mesh;
  body: THREE.Mesh;
}

function makeWorker(color: string): Worker {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.45 });
  const white = new THREE.MeshStandardMaterial({ color: '#f5f7fa', roughness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: '#1c2333', roughness: 0.2, metalness: 0.3 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.26, 6, 14), bodyMat);
  body.position.y = 0.33;
  body.castShadow = true;
  root.add(body);
  const head = new THREE.Group();
  head.position.y = 0.78;
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.19, 20, 14), white);
  skull.castShadow = true;
  head.add(skull);
  // 얼굴 화면(뒤통수 반대쪽 = -z, 책상을 본다)
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.11, 0.06), dark);
  visor.position.set(0, 0.01, -0.16);
  head.add(visor);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 6), dark);
  antenna.position.y = 0.24;
  head.add(antenna);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), new THREE.MeshBasicMaterial({ color: '#38bdf8', toneMapped: false }));
  bulb.position.y = 0.34;
  head.add(bulb);
  root.add(head);
  // 팔 (키보드 쪽으로)
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.22, 4, 8), bodyMat);
    arm.position.set(sx * 0.2, 0.42, -0.14);
    arm.rotation.x = -1.1;
    root.add(arm);
  }
  // 작업자 스툴 (의자 대신)
  const stoolMat = new THREE.MeshStandardMaterial({ color: '#4b5563', roughness: 0.5, metalness: 0.3 });
  const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.06, 18), stoolMat);
  seat.position.y = -0.02;
  root.add(seat);
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 8), stoolMat);
  leg.position.y = -0.24;
  root.add(leg);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.04, 18), stoolMat);
  base.position.y = -0.42;
  root.add(base);
  root.scale.setScalar(1.2);
  return { root, head, bulb, body };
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
  worker: Worker | null;
  run: StationRun | null;
  /** 빈 책상의 사무 의자 (작업자가 앉으면 숨기고 작업자 스툴을 쓴다 — 등받이가 작업자를 가리지 않게) */
  chair: THREE.Object3D | null;
}

export interface OfficeScene {
  root: THREE.Group;
  desks: DeskSlot[];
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
      desks.push({ index: idx, seat, labelPos: new THREE.Vector3(x, FLOOR1_H + 1.85, z + 0.85), hit, screen, screenTex, worker: null, run: null, chair: null });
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

  const syncRuns = (runs: Record<string, StationRun>) => {
    const list = Object.values(runs).sort((a, b) => a.seenAt - b.seenAt);
    const keep = new Set(list.map((r) => r.sessionId));
    // 끝났거나 목록에서 빠진 작업의 자리를 비운다
    for (const d of desks) {
      if (d.run && !keep.has(d.run.sessionId)) {
        if (d.worker) floor2.remove(d.worker.root);
        d.worker = null;
        d.run = null;
      }
    }
    for (const run of list) {
      const existing = desks.find((d) => d.run?.sessionId === run.sessionId);
      if (existing) {
        existing.run = run;
        continue;
      }
      const free = desks.find((d) => !d.run);
      if (!free) break;
      free.run = run;
      const w = makeWorker(toolColor(run.tool));
      w.root.position.copy(free.seat).add(new THREE.Vector3(0, 0.5, -0.15));
      w.root.userData = { pickType: 'desk', deskIndex: free.index };
      floor2.add(w.root);
      free.worker = w;
    }
  };

  return {
    root,
    desks,
    pickables: () => desks.map((d) => d.hit),
    setNight: (k) => {
      const on = THREE.MathUtils.clamp(k, 0, 1);
      for (const l of ceilingLights) l.intensity = on * 5.5;
      for (const m of pendantMats) m.emissiveIntensity = 0.15 + on * 2.2;
      groundGlow[0]!.emissiveIntensity = on * 0.9;
      groundGlow[1]!.emissiveIntensity = on * 0.7;
    },
    syncRuns,
    update: (elapsed, dt) => {
      for (const d of desks) {
        if (d.chair) d.chair.visible = !d.run;
        const mat = d.screen.material as THREE.MeshBasicMaterial;
        if (!d.run) {
          mat.color.set('#3a4458');
          continue;
        }
        const active = isActiveRunStatus(d.run.status);
        mat.color.set(active ? '#ffffff' : '#9aa4b5');
        if (d.run.status === 'running') d.screenTex.offset.y = (d.screenTex.offset.y + dt * 0.06) % 1;
        const w = d.worker;
        if (!w) continue;
        const bm = w.bulb.material as THREE.MeshBasicMaterial;
        bm.color.set(STATUS_COLOR[d.run.status]);
        const blink = d.run.status === 'running' ? 5 : d.run.status === 'queued' ? 2 : 0;
        w.bulb.scale.setScalar(blink ? 0.8 + Math.max(0, Math.sin(elapsed * blink + d.index)) * 0.5 : 1.1);
        // 실행 중이면 타자 치듯 끄덕끄덕, 끝나면 뒤로 기대 쉰다
        if (d.run.status === 'running') {
          w.head.rotation.x = Math.sin(elapsed * 6 + d.index) * 0.06 - 0.08;
          w.body.rotation.x = 0;
        } else if (d.run.status === 'queued') {
          w.head.rotation.x = 0;
          w.head.rotation.y = Math.sin(elapsed * 0.8 + d.index) * 0.4;
        } else {
          w.head.rotation.x = 0.25;
          w.body.rotation.x = 0.18;
        }
      }
    },
  };
}
