import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { KnowledgeItem } from '@devatlas/shared';
import type { LibraryAssetPack } from './library-assets';
import type { PopulatedLibraryFloor, PopulatedLibraryWing } from './knowledge-library-model';

/**
 * 3D 지식 도서관 장면 구성 (렌더링 전용, 데이터·API 무변경).
 * - 외관(셸): 사암 창문 벽 · 층 코니스 · 기둥 · 테라코타 지붕 · 정원 → 데이터와 무관, 한 번만 생성
 * - 내부: 층별 테마 가구 + 분류(구획)별 책장. 실제 지식 1건 = 책 1권(선반 높이에 맞춰 꽂힘)
 * - 반복 오브젝트는 에셋·재질별 InstancedMesh로 묶어 드로우콜을 최소화
 */

export const FLOOR_H = 3.2;
export const BLDG_W = 16;
export const BLDG_D = 10.6667; // Building Kit 벽 2장(5.333) 깊이
export const BASE_Y = 0.9; // 기단 위 1층 바닥 높이
const WALL_S = FLOOR_H / 2.4; // Building Kit 벽(2.4) → 층고
const FURN_S = 2.6; // Kenney Furniture → 도서관 스케일
const INNER_L = -BLDG_W / 2 + 0.55;
const STAIR_ZONE_L = 5.15; // 이 x부터 오른쪽은 계단·휴게 공간
const WING_R = STAIR_ZONE_L - 0.25;

/** bookcaseClosedWide 선반 높이(모델 단위)와 내부 폭 */
const SHELF_LEVELS = [0.07, 0.31, 0.55];
const SHELF_INNER_HALF = 0.355;
const BOOKCASE_W = 0.8 * FURN_S;
const BOOKCASE_D = 0.25 * FURN_S;

export function floorY(floorIndex: number): number {
  return BASE_Y + floorIndex * FLOOR_H;
}

export type GraphicsQuality = 'high' | 'mobile';

// ─────────────────────────────── 결정적 난수 ───────────────────────────────
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rng(seed: number): () => number {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─────────────────────────────── 책장 배치 (순수 함수, 테스트 대상) ───────────────────────────────
export interface WingShelfLayout {
  /** 벽면 책장 x 위치(구획 중심 기준 상대값) */
  wallCases: number[];
  /** 자료가 많을 때 추가되는 독립 책장 열의 x 위치 */
  freeCases: number[];
  /** 실제 책으로 표현 가능한 최대 권수 */
  capacity: number;
}

/** 책장 1개 선반 3단 기준 실제 자료 책 수용량 (자료 책 두께 0.12 기준) */
export const REAL_BOOKS_PER_CASE = SHELF_LEVELS.length * Math.floor((SHELF_INNER_HALF * 2 * FURN_S) / 0.125);

export function layoutWingShelves(wingSpan: number, itemCount: number): WingShelfLayout {
  const n = Math.max(1, Math.floor((wingSpan - 0.5) / (BOOKCASE_W + 0.06)));
  const wallCases = Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * (BOOKCASE_W + 0.06));
  let capacity = n * REAL_BOOKS_PER_CASE;
  const freeCases: number[] = [];
  if (itemCount > capacity) {
    const extra = Math.min(n, Math.ceil((itemCount - capacity) / REAL_BOOKS_PER_CASE));
    for (let i = 0; i < extra; i += 1) freeCases.push((i - (extra - 1) / 2) * (BOOKCASE_W + 0.06));
    capacity += extra * REAL_BOOKS_PER_CASE;
  }
  return { wallCases, freeCases, capacity };
}

// ─────────────────────────────── 인스턴스 배치기 ───────────────────────────────
interface Placement {
  m: THREE.Matrix4;
  tint?: THREE.Color;
}

const FALLBACK_SIZE: Record<string, [number, number, number, string]> = {
  bookcaseClosedWide: [0.8, 0.79, 0.25, '#8a5c3b'],
  bookcaseOpen: [0.4, 0.88, 0.25, '#8a5c3b'],
  stairs: [1.82, 1.34, 0.79, '#9a6b47'],
  'wall-window-wide-round-detailed': [0.2, 2.4, 4, '#e8d9bd'],
  'wall-window-wide-square-detailed': [0.2, 2.4, 4, '#e8d9bd'],
  tree_oak: [0.64, 1.23, 0.74, '#6fae58'],
  tree_detailed: [0.85, 1.33, 0.76, '#6fae58'],
  tree_pineRoundA: [0.62, 1.37, 0.71, '#4f8f4a'],
};

class Placer {
  readonly placements = new Map<string, Placement[]>();

  constructor(private readonly pack: LibraryAssetPack | null) {}

  size(key: string): THREE.Vector3 {
    const a = this.pack?.get(key);
    if (a) return a.size.clone();
    const f = FALLBACK_SIZE[key] ?? [0.4, 0.4, 0.4, '#b98256'];
    return new THREE.Vector3(f[0], f[1], f[2]);
  }

  place(key: string, x: number, y: number, z: number, rotY = 0, scale: number | THREE.Vector3 = FURN_S, tint?: string): void {
    const s = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : scale;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY),
      s,
    );
    const list = this.placements.get(key) ?? [];
    list.push({ m, tint: tint ? new THREE.Color(tint) : undefined });
    this.placements.set(key, list);
  }

  build(target: THREE.Group, opts: { castShadow: (key: string) => boolean; receiveShadow: boolean }): void {
    const fallbackGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    for (const [key, list] of this.placements) {
      const asset = this.pack?.get(key);
      if (!asset) {
        // 에셋 로드 실패 시 동일 크기의 상자로 대체 (장면 구조 유지)
        const f = FALLBACK_SIZE[key] ?? [0.4, 0.4, 0.4, '#b98256'];
        const mesh = new THREE.InstancedMesh(fallbackGeo, new THREE.MeshStandardMaterial({ color: f[3], roughness: 0.85 }), list.length);
        const sz = new THREE.Matrix4().makeScale(f[0], f[1], f[2]);
        list.forEach((p, i) => mesh.setMatrixAt(i, p.m.clone().multiply(sz)));
        mesh.castShadow = opts.castShadow(key);
        mesh.receiveShadow = opts.receiveShadow;
        mesh.userData.ownsResources = true;
        target.add(mesh);
        continue;
      }
      for (const part of asset.parts) {
        const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
        list.forEach((p, i) => {
          mesh.setMatrixAt(i, p.m);
          if (part.tintable) mesh.setColorAt(i, p.tint ?? new THREE.Color('#b4584c'));
        });
        mesh.castShadow = opts.castShadow(key);
        mesh.receiveShadow = opts.receiveShadow;
        mesh.computeBoundingSphere();
        target.add(mesh);
      }
    }
  }
}

/** 장면 그룹 정리: 팩이 공유하는 지오메트리·재질은 남기고 이 장면이 만든 자원만 해제 */
export function disposeLibraryGroup(group: THREE.Object3D): void {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh && !(obj as THREE.Line).isLine) return;
    if (mesh.userData.sharedAsset) return;
    if ((mesh as unknown as THREE.InstancedMesh).isInstancedMesh && !mesh.userData.ownsResources) {
      (mesh as unknown as THREE.InstancedMesh).dispose();
      return;
    }
    mesh.geometry?.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat?.dispose();
    if ((mesh as unknown as THREE.InstancedMesh).isInstancedMesh) (mesh as unknown as THREE.InstancedMesh).dispose();
  });
}

// ─────────────────────────────── 절차적 보조 재질·텍스처 ───────────────────────────────
function woodPlankTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  const tones = ['#c69567', '#bd8b5d', '#cf9f70', '#b78356', '#c99a6b'];
  const r = rng(7);
  for (let row = 0; row < 8; row += 1) {
    let x = -Math.floor(r() * 120);
    while (x < 256) {
      const len = 90 + Math.floor(r() * 90);
      g.fillStyle = tones[Math.floor(r() * tones.length)]!;
      g.fillRect(x, row * 32, len, 32);
      g.fillStyle = 'rgba(90,55,30,0.35)';
      g.fillRect(x, row * 32, 2, 32);
      x += len;
    }
    g.fillStyle = 'rgba(90,55,30,0.4)';
    g.fillRect(0, row * 32 + 31, 256, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function stdMat(color: string, roughness = 0.85, extra: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, ...extra });
}

function boxAt(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

/**
 * 그룹의 직계 정적 Mesh(코니스·기둥·생울타리 등 절차적 상자)를 재질별로 병합해 드로우콜을 줄인다.
 * 선택용 히트박스(userData.pickType)·다중 재질·인스턴스 메시는 그대로 둔다.
 */
function mergeStaticMeshes(group: THREE.Group): void {
  const byKey = new Map<string, THREE.Mesh[]>();
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material) || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh || mesh.userData.pickType) continue;
    const key = `${(mesh.material as THREE.Material).uuid}|${mesh.castShadow}|${mesh.receiveShadow}`;
    const list = byKey.get(key) ?? [];
    list.push(mesh);
    byKey.set(key, list);
  }
  for (const meshes of byKey.values()) {
    if (meshes.length < 2) continue;
    const geos = meshes.map((m) => {
      m.updateMatrix();
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
      return g;
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    for (const m of meshes) {
      group.remove(m);
      m.geometry.dispose();
    }
    const out = new THREE.Mesh(merged, meshes[0]!.material);
    out.castShadow = meshes[0]!.castShadow;
    out.receiveShadow = meshes[0]!.receiveShadow;
    group.add(out);
  }
}

// ─────────────────────────────── 외관 + 정원 (정적) ───────────────────────────────
export interface LibraryShellBuild {
  group: THREE.Group;
}

export function buildLibraryShell(pack: LibraryAssetPack | null, quality: GraphicsQuality, floorCount: number): LibraryShellBuild {
  const group = new THREE.Group();
  const placer = new Placer(pack);
  const r = rng(42);

  const stone = stdMat('#d8c4a0', 0.9);
  const stoneLight = stdMat('#efe4cc', 0.85);
  const stoneDark = stdMat('#b39b78', 0.9);
  const trim = stdMat('#8f6a48', 0.8);
  const roofMat = stdMat('#b9654b', 0.8, { flatShading: true });
  const roofDark = stdMat('#9a4f3b', 0.8, { flatShading: true });
  const gold = stdMat('#e3b65c', 0.35, { metalness: 0.6 });

  // 지면: 낮은 언덕형 잔디 원판 + 테두리 흙
  const groundGeo = new THREE.CylinderGeometry(46, 48, 1.2, 40, 1);
  const ground = new THREE.Mesh(groundGeo, stdMat('#8fbe74', 0.95, { flatShading: true }));
  ground.position.y = -0.6;
  ground.receiveShadow = true;
  group.add(ground);

  // 기단 + 정면 계단 + 광장 + 진입로
  // 기단 윗면은 1층 마루(BASE_Y)보다 살짝 낮게 — 마루 텍스처와 z-fighting 방지
  const plinth = boxAt(BLDG_W + 1.6, BASE_Y - 0.06, BLDG_D + 1.4, stone, 0, (BASE_Y - 0.06) / 2, 0);
  plinth.receiveShadow = true;
  plinth.castShadow = true;
  group.add(plinth);
  group.add(boxAt(BLDG_W + 1.8, 0.12, BLDG_D + 1.6, stoneDark, 0, BASE_Y - 0.14, 0));
  for (let s = 0; s < 3; s += 1) {
    const st = boxAt(6.4 - s * 0.5, BASE_Y * (1 - s / 3), 0.55, stoneLight, 0, (BASE_Y * (1 - s / 3)) / 2, BLDG_D / 2 + 0.7 + (2 - s) * 0.55);
    st.receiveShadow = true;
    group.add(st);
  }
  const plaza = boxAt(24, 0.1, 10, stdMat('#e7dabf', 0.92), 0, 0.05, BLDG_D / 2 + 6.4);
  plaza.receiveShadow = true;
  group.add(plaza);
  const path = boxAt(4.2, 0.08, 22, stdMat('#dccaa6', 0.92), 0, 0.04, BLDG_D / 2 + 22);
  path.receiveShadow = true;
  group.add(path);
  // 광장 테두리 화단 (회양목 생울타리)
  const hedgeMat = stdMat('#5f9a50', 0.9, { flatShading: true });
  for (const sx of [-1, 1]) {
    const hedge = boxAt(7.6, 0.7, 0.9, hedgeMat, sx * 7.6, 0.35, BLDG_D / 2 + 11.2);
    hedge.castShadow = true;
    group.add(hedge);
    const hedge2 = boxAt(0.9, 0.7, 8, hedgeMat, sx * 12.4, 0.35, BLDG_D / 2 + 6.6);
    hedge2.castShadow = true;
    group.add(hedge2);
  }

  // 외벽: 뒷벽 아치창 3장, 양 측벽 사각창 2장 (층마다), 정면은 단면 개방
  for (let f = 0; f < floorCount; f += 1) {
    const y0 = floorY(f);
    // 층 단위 그룹: 층을 고르면 그 위층과 지붕을 숨겨 인형의 집처럼 내려다본다
    const fg = new THREE.Group();
    fg.userData.cutFloor = f + 1;
    group.add(fg);
    const fp = new Placer(pack);
    for (const wx of [-BLDG_W / 3, 0, BLDG_W / 3]) {
      fp.place('wall-window-wide-round-detailed', wx, y0, -BLDG_D / 2, Math.PI / 2, WALL_S);
    }
    for (const sx of [-1, 1]) {
      for (const wz of [-BLDG_D / 4, BLDG_D / 4]) {
        fp.place('wall-window-wide-square-detailed', sx * (BLDG_W / 2), y0, wz, 0, WALL_S);
      }
    }
    // 층 슬래브 정면 코니스 (석재 띠 + 목재 몰딩)
    const cornice = boxAt(BLDG_W + 0.55, 0.34, 0.5, stoneLight, 0, y0 - 0.12, BLDG_D / 2 + 0.05);
    cornice.castShadow = true;
    fg.add(cornice);
    fg.add(boxAt(BLDG_W + 0.6, 0.07, 0.55, trim, 0, y0 - 0.31, BLDG_D / 2 + 0.06));
    // 정면 모서리 기둥 (필라스터)
    for (const sx of [-1, 1]) {
      const pil = boxAt(0.62, FLOOR_H - 0.3, 0.62, stoneLight, sx * (BLDG_W / 2 + 0.02), y0 + (FLOOR_H - 0.3) / 2 + 0.05, BLDG_D / 2 - 0.05);
      pil.castShadow = true;
      fg.add(pil);
      fg.add(boxAt(0.78, 0.16, 0.78, stone, sx * (BLDG_W / 2 + 0.02), y0 + FLOOR_H - 0.2, BLDG_D / 2 - 0.05));
      // 뒤쪽 모서리 기둥
      const pilB = boxAt(0.62, FLOOR_H, 0.62, stoneLight, sx * (BLDG_W / 2), y0 + FLOOR_H / 2, -BLDG_D / 2);
      pilB.castShadow = true;
      fg.add(pilB);
    }
    fp.build(fg, { castShadow: () => true, receiveShadow: true });
    mergeStaticMeshes(fg);
  }

  // 지붕: 처마 코니스 + 테라코타 모임지붕 + 팔각 큐폴라 + 금빛 첨탑
  const roofY = floorY(floorCount);
  const roof = new THREE.Group();
  roof.userData.cutFloor = floorCount + 1;
  group.add(roof);
  const eave = boxAt(BLDG_W + 1.3, 0.42, BLDG_D + 1.3, stoneLight, 0, roofY + 0.05, 0);
  eave.castShadow = true;
  eave.receiveShadow = true;
  roof.add(eave);
  roof.add(boxAt(BLDG_W + 1.4, 0.08, BLDG_D + 1.4, trim, 0, roofY - 0.18, 0));
  const hip = new THREE.Mesh(new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4), roofMat);
  hip.scale.set(BLDG_W + 1.1, 3.4, BLDG_D + 1.1);
  hip.position.set(0, roofY + 0.26 + 1.7, 0);
  hip.castShadow = true;
  roof.add(hip);
  const cupolaBase = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.15, 1.3, 8), stoneLight);
  cupolaBase.position.set(0, roofY + 3.2, 0);
  cupolaBase.castShadow = true;
  roof.add(cupolaBase);
  const cupolaWin = new THREE.Mesh(
    new THREE.CylinderGeometry(1.08, 1.08, 0.55, 8, 1, true),
    stdMat('#ffe2a8', 0.5, { emissive: new THREE.Color('#ffc46e'), emissiveIntensity: 0.55, side: THREE.DoubleSide }),
  );
  cupolaWin.position.set(0, roofY + 3.25, 0);
  roof.add(cupolaWin);
  const cupolaRoof = new THREE.Mesh(new THREE.ConeGeometry(1.45, 1.5, 8), roofDark);
  cupolaRoof.position.set(0, roofY + 4.6, 0);
  cupolaRoof.castShadow = true;
  roof.add(cupolaRoof);
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), gold);
  finial.position.set(0, roofY + 5.5, 0);
  roof.add(finial);

  // 정원: 나무(Kenney Nature) · 벤치 · 가로등 · 꽃
  const treeKeys = ['tree_oak', 'tree_detailed', 'tree_pineRoundA'];
  const treeCount = quality === 'mobile' ? 14 : 26;
  let placed = 0;
  let guard = 0;
  while (placed < treeCount && guard < 400) {
    guard += 1;
    const a = r() * Math.PI * 2;
    const d = 15 + r() * 24;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (Math.abs(x) < 13.5 && z > -9 && z < BLDG_D / 2 + 12.5) continue; // 건물·광장
    if (Math.abs(x) < 3.4 && z > 0) continue; // 진입로
    const key = treeKeys[Math.floor(r() * treeKeys.length)]!;
    const sz = placer.size(key);
    const targetH = 5.2 + r() * 2.6;
    placer.place(key, x, 0, z, r() * Math.PI * 2, targetH / Math.max(0.1, sz.y));
    placed += 1;
  }
  for (const sx of [-1, 1]) {
    for (const bz of [BLDG_D / 2 + 4.2, BLDG_D / 2 + 8.2]) {
      placer.place('benchCushion', sx * 9.6, 0.1, bz, sx > 0 ? -Math.PI / 2 : Math.PI / 2, FURN_S * 1.1);
    }
    for (const fz of [0, 1, 2, 3, 4, 5]) {
      placer.place(fz % 2 ? 'flower_purpleA' : 'flower_yellowA', sx * (3.6 + r() * 0.6), 0.08, BLDG_D / 2 + 13 + fz * 2.4, r() * 6, 3.2);
    }
  }
  if (quality === 'high') {
    for (let i = 0; i < 5; i += 1) {
      const a = r() * Math.PI * 2;
      const d = 18 + r() * 18;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (Math.abs(x) < 14 && z > -10) continue;
      placer.place('rock_largeA', x, 0, z, r() * 6, 2.2 + r() * 1.5);
    }
  }
  // 가로등 (절차적: 주철 기둥 + 따뜻한 등)
  const poleMat = stdMat('#3d3833', 0.6, { metalness: 0.3 });
  const glowMat = stdMat('#fff1cf', 0.4, { emissive: new THREE.Color('#ffc979'), emissiveIntensity: 1.4 });
  // 층 단면을 바라보는 카메라 시선(정면 중앙)을 가리지 않도록 광장 양끝과 먼 진입로에만
  for (const [lx, lz] of [[11.2, BLDG_D / 2 + 2.4], [11.2, BLDG_D / 2 + 10.2], [2.7, BLDG_D / 2 + 26], [2.7, BLDG_D / 2 + 34]] as const) {
    for (const sx of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 3.4, 6), poleMat);
      pole.position.set(sx * lx, 1.7, lz);
      pole.castShadow = true;
      group.add(pole);
      const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), glowMat);
      lamp.position.set(sx * lx, 3.55, lz);
      group.add(lamp);
    }
  }

  placer.build(group, { castShadow: (k) => !k.startsWith('flower'), receiveShadow: true });
  mergeStaticMeshes(group);
  mergeStaticMeshes(roof);
  return { group };
}

// ─────────────────────────────── 내부 (데이터 의존) ───────────────────────────────
export interface WingAnchor {
  wingId: string;
  floorNumber: number;
  label: string;
  count: number;
  color: string;
  position: THREE.Vector3;
}

export interface BookInstanceRef {
  itemId: string;
  base: THREE.Matrix4;
}

/** 층마다 하나의 실제 자료 책 InstancedMesh (userData.bookRefs[instanceId] → 지식 id) */
export type BookMesh = THREE.InstancedMesh & { userData: { pickType: 'book'; bookRefs: BookInstanceRef[]; ownsResources: true } };

export interface LibraryInteriorBuild {
  group: THREE.Group;
  pickables: THREE.Object3D[];
  bookMeshes: BookMesh[];
  wingAnchors: WingAnchor[];
  floorLights: Array<{ floorNumber: number; light: THREE.PointLight }>;
  /** 실제 책장에 다 담지 못한 자료 수 (목록에서 확인) */
  overflowByWing: Map<string, number>;
}

export interface LibraryInteriorOptions {
  quality: GraphicsQuality;
  selectedFloor: number | null;
  selectedWingId: string | null;
  colorOfItem: (item: KnowledgeItem) => string;
}

/** 층별 공간 테마 (가구 구성) */
type FloorTheme = 'lobby' | 'tech' | 'archive' | 'lab' | 'lounge';
const FLOOR_THEMES: Record<number, FloorTheme> = { 1: 'lobby', 2: 'tech', 3: 'archive', 4: 'lab', 5: 'lounge' };

const FILLER_TONES = ['#8c4b3f', '#4e6b88', '#6c7f4f', '#a77d48', '#5d4d73', '#9a6a4a', '#3f6a68', '#b39463', '#7a3f4d', '#556070'];

export function buildLibraryInterior(
  pack: LibraryAssetPack | null,
  floors: PopulatedLibraryFloor[],
  opts: LibraryInteriorOptions,
): LibraryInteriorBuild {
  const group = new THREE.Group();
  const pickables: THREE.Object3D[] = [];
  const wingAnchors: WingAnchor[] = [];
  const floorLights: LibraryInteriorBuild['floorLights'] = [];
  const overflowByWing = new Map<string, number>();

  const bookMeshes: BookMesh[] = [];
  const bookGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const realBookMat = stdMat('#ffffff', 0.62);
  const fillerBookMat = stdMat('#ffffff', 0.8);

  const plank = woodPlankTexture();
  plank.repeat.set(BLDG_W / 4, BLDG_D / 4);
  const floorMat = stdMat('#ffffff', 0.78, { map: plank });
  const slabSide = stdMat('#e9dcc2', 0.9);
  const ceilingMat = stdMat('#f3ead9', 0.95);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  hitMat.userData.hit = true;

  floors.forEach((floor, fIdx) => {
    const y0 = floorY(fIdx);
    const theme = FLOOR_THEMES[floor.floorNumber] ?? 'lobby';
    const r = rng(hashStr(floor.code));
    const isSel = opts.selectedFloor === floor.floorNumber;
    const fg = new THREE.Group();
    fg.userData.cutFloor = floor.floorNumber;
    group.add(fg);
    const placer = new Placer(pack);
    const realBooks: Array<{ m: THREE.Matrix4; color: THREE.Color; itemId: string }> = [];
    const fillerBooks: Array<{ m: THREE.Matrix4; color: THREE.Color }> = [];

    // 바닥(나무 마루) + 슬래브 측면 + 천장면
    const slab = new THREE.Mesh(new THREE.BoxGeometry(BLDG_W - 0.1, 0.3, BLDG_D - 0.1), [slabSide, slabSide, floorMat, ceilingMat, slabSide, slabSide]);
    slab.position.set(0, y0 - 0.15, 0);
    slab.receiveShadow = true;
    slab.castShadow = fIdx > 0;
    fg.add(slab);

    // 층 표식: 뒷벽 상단의 층 색 띠 (외관에서도 층 구분)
    fg.add(boxAt(BLDG_W - 1.2, 0.12, 0.06, stdMat(floor.accentColor, 0.7), 0, y0 + FLOOR_H - 0.42, -BLDG_D / 2 + 0.16));

    // 계단 (1~4층) 또는 최상층 전망 휴게 공간
    if (fIdx < floors.length - 1) {
      const stairSize = placer.size('stairs');
      placer.place(
        'stairs',
        6.55,
        y0,
        -0.2,
        Math.PI / 2,
        new THREE.Vector3((BLDG_D - 2.6) / stairSize.x, FLOOR_H / stairSize.y, 2.0 / stairSize.z),
      );
      placer.place('pottedPlant', 6.6, y0, BLDG_D / 2 - 0.9, 0, FURN_S * 1.15);
    } else {
      placer.place('loungeChair', 6.4, y0, -2.6, Math.PI, FURN_S);
      placer.place('lampRoundFloor', 7.2, y0, -3.9, 0, FURN_S);
      placer.place('pottedPlant', 7.2, y0, 2.6, 0, FURN_S * 1.2);
      placer.place('sideTable', 6.4, y0, -0.9, Math.PI, FURN_S * 0.9);
    }

    // 왼쪽 측벽 책장 3개 (장식 책) — 방이 서가로 둘러싸인 느낌
    for (const lz of [-2.7, -0.55, 1.6]) {
      const lx = -BLDG_W / 2 + 0.32 + BOOKCASE_D / 2;
      placer.place('bookcaseClosedWide', lx, y0, lz, Math.PI / 2, FURN_S);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(lx, y0, lz),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
        new THREE.Vector3(1, 1, 1),
      );
      fillBookcase(m, SHELF_LEVELS, SHELF_INNER_HALF, r, fillerBooks);
    }

    // 분류 구획
    const wingCount = floor.wings.length;
    const span = (WING_R - INNER_L) / wingCount;
    floor.wings.forEach((wing, wIdx) => {
      const wx = INNER_L + span * (wIdx + 0.5);
      const isWingSel = isSel && opts.selectedWingId === wing.id;
      buildWing(placer, wing, wx, y0, span, theme, r, realBooks, fillerBooks, opts, overflowByWing, isWingSel);

      // 구획 경계: 작은 화분
      if (wIdx > 0) placer.place(theme === 'archive' ? 'plantSmall2' : 'plantSmall3', wx - span / 2, y0, -BLDG_D / 2 + 0.75, 0, FURN_S * 1.4);

      // 구획 클릭 히트박스 (보이지 않음, 드로우콜 없음)
      const hit = new THREE.Mesh(new THREE.BoxGeometry(span - 0.2, FLOOR_H - 0.35, BLDG_D - 0.6), hitMat);
      hit.position.set(wx, y0 + (FLOOR_H - 0.35) / 2, 0.1);
      hit.userData = { pickType: 'wing', floorNumber: floor.floorNumber, wingId: wing.id };
      fg.add(hit);
      pickables.push(hit);

      wingAnchors.push({
        wingId: wing.id,
        floorNumber: floor.floorNumber,
        label: wing.label,
        count: wing.items.length,
        color: wing.color,
        position: new THREE.Vector3(wx, y0 + 2.55, -BLDG_D / 2 + 0.9),
      });
    });

    // 계단 쪽 히트박스 → 층 선택
    const stairHit = new THREE.Mesh(new THREE.BoxGeometry(BLDG_W / 2 - WING_R, FLOOR_H - 0.35, BLDG_D - 0.6), hitMat);
    stairHit.position.set((WING_R + BLDG_W / 2) / 2, y0 + (FLOOR_H - 0.35) / 2, 0.1);
    stairHit.userData = { pickType: 'floor', floorNumber: floor.floorNumber };
    fg.add(stairHit);
    pickables.push(stairHit);

    // 벽등(뒷벽) + 실내 조명
    for (const lx of [-BLDG_W / 3 - 2.66, -2.66 + 0.0, 2.66, BLDG_W / 3 + 2.66].filter((x) => Math.abs(x) < BLDG_W / 2 - 0.6)) {
      placer.place('lampWall', lx, y0 + 2.35, -BLDG_D / 2 + 0.25, 0, FURN_S * 0.9);
    }
    if (opts.quality === 'high') {
      const light = new THREE.PointLight('#ffc98a', isSel ? 26 : 16, 15, 1.6);
      light.position.set(-1.2, y0 + 2.5, 0.8);
      fg.add(light);
      floorLights.push({ floorNumber: floor.floorNumber, light });
    }
  
    placer.build(fg, {
      castShadow: (k) => !k.startsWith('rug') && k !== 'lampWall' && !k.startsWith('plantSmall'),
      receiveShadow: true,
    });
    mergeStaticMeshes(fg);

    // 책 인스턴스 (실제 자료 = 선택 가능 / 장식 책 = 정적)
    if (realBooks.length > 0) {
      const books = new THREE.InstancedMesh(bookGeo, realBookMat, realBooks.length) as unknown as BookMesh;
      const refs: BookInstanceRef[] = [];
      realBooks.forEach((b, i) => {
        books.setMatrixAt(i, b.m);
        books.setColorAt(i, b.color);
        refs.push({ itemId: b.itemId, base: b.m.clone() });
      });
      books.receiveShadow = true;
      books.userData = { pickType: 'book', bookRefs: refs, ownsResources: true };
      books.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      books.computeBoundingSphere();
      fg.add(books);
      pickables.push(books);
      bookMeshes.push(books);
    }
    if (fillerBooks.length > 0) {
      const filler = new THREE.InstancedMesh(bookGeo, fillerBookMat, fillerBooks.length);
      fillerBooks.forEach((b, i) => {
        filler.setMatrixAt(i, b.m);
        filler.setColorAt(i, b.color);
      });
      filler.receiveShadow = true;
      filler.userData.ownsResources = true;
      filler.computeBoundingSphere();
      fg.add(filler);
    }
  });

  return { group, pickables, bookMeshes, wingAnchors, floorLights, overflowByWing };
}

/** bookcaseOpen(좁은 개방형) 선반 높이와 내부 폭 */
const OPEN_SHELF_LEVELS = [0.13, 0.37, 0.61];
const OPEN_SHELF_INNER_HALF = 0.17;

/**
 * 책장 하나(로컬 좌표: x=폭, z=깊이, 정면 +z)의 선반에 책을 꽂는다.
 * real이 주어지면 대기열의 실제 자료부터 꽂고, 남은 칸은 장식 책으로 72~92% 채운다.
 */
function fillBookcase(
  caseMatrix: THREE.Matrix4,
  levels: number[],
  innerHalf: number,
  r: () => number,
  fillerBooks: Array<{ m: THREE.Matrix4; color: THREE.Color }>,
  real?: {
    queue: { items: KnowledgeItem[]; idx: number };
    realBooks: Array<{ m: THREE.Matrix4; color: THREE.Color; itemId: string }>;
    colorOfItem: (item: KnowledgeItem) => string;
  },
): void {
  const half = innerHalf * FURN_S;
  for (const level of levels) {
    const shelfY = level * FURN_S + 0.02;
    let x = -half + 0.03;
    const xEnd = half - 0.03;
    const shelfFill = 0.72 + r() * 0.2;
    while (x < xEnd - 0.08) {
      if (real && real.queue.idx < real.queue.items.length) {
        const item = real.queue.items[real.queue.idx]!;
        const t = 0.115;
        if (x + t > xEnd) break;
        const h = 0.5 + r() * 0.06;
        const local = new THREE.Matrix4().compose(
          new THREE.Vector3(x + t / 2, shelfY, 0.02),
          new THREE.Quaternion(),
          new THREE.Vector3(t * 0.92, h, BOOKCASE_D * 0.72),
        );
        real.realBooks.push({ m: caseMatrix.clone().multiply(local), color: new THREE.Color(real.colorOfItem(item)), itemId: item.id });
        real.queue.idx += 1;
        x += t;
        continue;
      }
      if ((x + half) / (half * 2) > shelfFill) break;
      const t = 0.08 + r() * 0.05;
      if (r() < 0.07) {
        x += t * 1.6; // 듬성듬성한 빈칸
        continue;
      }
      const h = Math.min(0.52, 0.36 + r() * 0.16);
      const lean = r() < 0.06 ? 0.22 : 0;
      const local = new THREE.Matrix4().compose(
        new THREE.Vector3(x + t / 2 + lean * 0.3, shelfY, -0.02),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -lean),
        new THREE.Vector3(t * 0.92, h, BOOKCASE_D * 0.66),
      );
      const tone = new THREE.Color(FILLER_TONES[Math.floor(r() * FILLER_TONES.length)]!);
      tone.multiplyScalar(0.78 + r() * 0.2);
      fillerBooks.push({ m: caseMatrix.clone().multiply(local), color: tone });
      x += t + (lean ? 0.12 : 0.004);
    }
  }
}

function buildWing(
  placer: Placer,
  wing: PopulatedLibraryWing,
  wx: number,
  y0: number,
  span: number,
  theme: FloorTheme,
  r: () => number,
  realBooks: Array<{ m: THREE.Matrix4; color: THREE.Color; itemId: string }>,
  fillerBooks: Array<{ m: THREE.Matrix4; color: THREE.Color }>,
  opts: LibraryInteriorOptions,
  overflowByWing: Map<string, number>,
  isWingSel: boolean,
): void {
  const items = [...wing.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const layout = layoutWingShelves(span, items.length);
  const caseKey = 'bookcaseClosedWide';
  const wallZ = -BLDG_D / 2 + 0.28 + BOOKCASE_D / 2;

  // 책장 목록(배치 순서 = 책 채우는 순서): 벽면 → 독립 열
  const cases: Array<{ x: number; z: number }> = layout.wallCases.map((dx) => ({ x: wx + dx, z: wallZ }));
  layout.freeCases.forEach((dx) => cases.push({ x: wx + dx, z: -0.9 }));
  for (const c of cases) placer.place(caseKey, c.x, y0, c.z, 0, FURN_S);

  // 책 꽂기: 실제 자료부터, 남은 칸은 장식 책으로 채움 (빈 도서관도 완성된 서가로 보이게)
  const queue = { items, idx: 0 };
  for (const c of cases) {
    fillBookcase(new THREE.Matrix4().makeTranslation(c.x, y0, c.z), SHELF_LEVELS, SHELF_INNER_HALF, r, fillerBooks, {
      queue,
      realBooks,
      colorOfItem: opts.colorOfItem,
    });
  }
  if (queue.idx < items.length) overflowByWing.set(wing.id, items.length - queue.idx);

  // 벽면 책장 양끝 남는 자리에 좁은 개방형 책장 (장식 책)
  const usedHalf = (layout.wallCases.length * (BOOKCASE_W + 0.06)) / 2;
  const openW = 0.4 * FURN_S;
  if (span / 2 - usedHalf > openW + 0.35) {
    for (const sx of [-1, 1]) {
      const ox = wx + sx * (usedHalf + openW / 2 + 0.05);
      placer.place('bookcaseOpen', ox, y0, wallZ, 0, FURN_S);
      fillBookcase(new THREE.Matrix4().makeTranslation(ox, y0, wallZ), OPEN_SHELF_LEVELS, OPEN_SHELF_INNER_HALF, r, fillerBooks);
    }
  }

  // 러그 (구획 색) + 테마 가구
  const rugTint = new THREE.Color(wing.color).lerp(new THREE.Color(isWingSel ? '#ffffff' : '#7a4a36'), isWingSel ? 0.12 : 0.28);
  const rugSize = placer.size('rugRectangle');
  placer.place(
    'rugRectangle',
    wx,
    y0 + 0.01,
    1.25,
    0,
    new THREE.Vector3((span - 0.9) / Math.max(0.1, rugSize.x), 1, 3.6 / Math.max(0.1, rugSize.z)),
    `#${rugTint.getHexString()}`,
  );

  const tz = 1.35;
  const rot = (r() - 0.5) * 0.08;
  switch (theme) {
    case 'lobby': {
      // 안내 데스크 + 등받이 의자 + 책 더미 + 스탠드
      placer.place('desk', wx, y0, tz, rot, FURN_S * 1.1);
      placer.place('chairCushion', wx, y0, tz - 1.35, rot, FURN_S);
      placer.place('lampSquareTable', wx - 0.6, y0 + 0.38 * FURN_S * 1.1, tz - 0.1, 0, FURN_S);
      placer.place('books', wx + 0.5, y0 + 0.38 * FURN_S * 1.1, tz + 0.1, 0.4, FURN_S);
      placer.place('pottedPlant', wx + span / 2 - 0.7, y0, 2.9, 0, FURN_S * 1.1);
      break;
    }
    case 'tech': {
      // 긴 열람 테이블 + 노트북 + 의자 4
      // tableCross는 모델 높이(0.83)가 커서 별도 축척(상판 높이 ≈1.0)
      const tS = 1.2;
      const topY = y0 + placer.size('tableCross').y * tS;
      placer.place('tableCross', wx, y0, tz, Math.PI / 2 + rot, tS);
      for (const dz of [-0.62, 0.62]) {
        placer.place('chair', wx - 1.12, y0, tz + dz, Math.PI / 2, FURN_S * 0.9);
        placer.place('chair', wx + 1.12, y0, tz + dz, -Math.PI / 2, FURN_S * 0.9);
      }
      placer.place('laptop', wx - 0.1, topY, tz - 0.45, 0.3, FURN_S * 0.6);
      placer.place('lampRoundTable', wx + 0.15, topY, tz + 0.55, 0, FURN_S * 0.9);
      break;
    }
    case 'archive': {
      // 문서 보관: 낮은 책장 + 보관 상자 + 작은 열람 책상
      placer.place('bookcaseOpenLow', wx - span / 2 + 1.0, y0, 0.2, Math.PI / 2, FURN_S);
      placer.place('desk', wx + 0.4, y0, tz + 0.2, rot, FURN_S);
      placer.place('chairDesk', wx + 0.4, y0, tz + 1.25, Math.PI + rot, FURN_S);
      placer.place('cardboardBoxClosed', wx + span / 2 - 0.8, y0, 2.6, r(), FURN_S);
      placer.place('cardboardBoxClosed', wx + span / 2 - 0.85, y0 + 0.28 * FURN_S, 2.62, r(), FURN_S * 0.92);
      placer.place('cardboardBoxClosed', wx + span / 2 - 1.5, y0, 2.9, r(), FURN_S);
      placer.place('lampSquareTable', wx + 0.95, y0 + 0.38 * FURN_S, tz + 0.1, 0, FURN_S);
      break;
    }
    case 'lab': {
      // 검증 작업대: 모니터 책상 2 + 사무 의자
      for (const dx of [-0.95, 0.95]) {
        placer.place('desk', wx + dx, y0, tz, rot, FURN_S);
        placer.place('computerScreen', wx + dx, y0 + 0.38 * FURN_S, tz - 0.25, 0, FURN_S);
        placer.place('chairDesk', wx + dx, y0, tz + 1.15, Math.PI, FURN_S);
      }
      placer.place('radio', wx - 1.5, y0 + 0.38 * FURN_S, tz + 0.2, 0.4, FURN_S);
      break;
    }
    case 'lounge': {
      // 연구 라운지: 소파 + 라운드 테이블 + 플로어 스탠드 + 큰 화분
      placer.place('loungeSofa', wx, y0, tz + 1.6, Math.PI, FURN_S);
      placer.place('tableCoffee', wx, y0, tz + 0.1, 0, FURN_S);
      placer.place('books', wx + 0.2, y0 + 0.2 * FURN_S, tz + 0.1, 1.1, FURN_S);
      placer.place('lampSquareFloor', wx - span / 2 + 0.6, y0, tz + 1.6, 0, FURN_S);
      placer.place('pottedPlant', wx + span / 2 - 0.6, y0, tz + 1.7, 0, FURN_S * 1.25);
      break;
    }
  }
}

// ─────────────────────────────── 하늘 · 원경 (정적 + 구름만 움직임) ───────────────────────────────
export interface LibrarySkyHandle {
  group: THREE.Group;
  update: (dt: number) => void;
}

/** 도서관 장면의 태양 방향 (KnowledgeLibrary3D의 DirectionalLight와 동일) */
export const LIBRARY_SUN_DIR = new THREE.Vector3(-20, 34, 26).normalize();

/**
 * 따뜻한 오후 하늘: 맑은 하늘색 천정 → 복숭앗빛 지평선 그라데이션, 고층 권운, 태양 광륜.
 * 원경에는 안개에 녹아드는 로우폴리 언덕 띠와 천천히 흐르는 뭉게구름.
 */
export function buildLibrarySky(quality: GraphicsQuality): LibrarySkyHandle {
  const group = new THREE.Group();
  const uniforms = { uTime: { value: 0 }, uSunDir: { value: LIBRARY_SUN_DIR.clone() } };
  const skyMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec3 vDir;
      float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = p * 2.05 + vec2(1.3, -0.7); a *= 0.5; }
        return v;
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        // 톤매핑 후에도 맑은 하늘색이 남도록 채도를 넉넉히: 복숭앗빛 지평선 띠 → 하늘색 → 깊은 파랑
        // (선형 색공간 값) 지평선 #ffd9b8 · 중간 #6eb2ea · 천정 #3474c8
        vec3 horizon = vec3(1.0, 0.69, 0.48);
        vec3 mid = vec3(0.155, 0.445, 0.82);
        vec3 zenith = vec3(0.034, 0.178, 0.578);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.09, h));
        col = mix(col, zenith, smoothstep(0.07, 0.55, h));
        // 태양 쪽 지평선은 더 따뜻하게
        vec3 sunD = normalize(uSunDir);
        float sunDot = max(dot(d, sunD), 0.0);
        col += vec3(1.0, 0.72, 0.42) * pow(sunDot, 5.0) * 0.32;
        col += vec3(1.0, 0.9, 0.7) * pow(sunDot, 60.0) * 0.55;
        col = mix(col, vec3(1.0, 0.98, 0.9), smoothstep(0.9978, 0.9992, sunDot));
        // 고층 권운
        vec2 cp = d.xz / max(d.y + 0.15, 0.06) * 1.2 + vec2(uTime * 0.006, uTime * 0.002);
        float cl = fbm(cp * 1.3) * 0.7 + fbm(cp * 3.4 + 2.0) * 0.3;
        float cloud = smoothstep(0.52, 0.8, cl) * smoothstep(0.05, 0.35, d.y);
        col = mix(col, vec3(1.0, 0.98, 0.95), cloud * 0.5);
        // 지평선 아래는 안개색
        col = mix(col, vec3(0.86, 0.9, 0.86), smoothstep(0.03, -0.06, d.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(420, 40, 20), skyMat);
  dome.renderOrder = -10;
  group.add(dome);

  // 바깥 초원 (정원 원판 너머 지평선까지)
  const meadow = new THREE.Mesh(new THREE.CircleGeometry(300, 48).rotateX(-Math.PI / 2), stdMat('#88b86f', 0.95));
  meadow.position.y = -0.62;
  meadow.receiveShadow = false;
  group.add(meadow);

  // 원경 언덕 띠: 안개에 녹아드는 로우폴리 봉우리
  const r = rng(77);
  const hillCount = quality === 'mobile' ? 26 : 42;
  const hillGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < hillCount; i += 1) {
    const ang = (i / hillCount) * Math.PI * 2 + r() * 0.12;
    const dist = 185 + r() * 60;
    const height = 9 + r() * 16;
    const rad = 34 + r() * 22;
    const g = new THREE.ConeGeometry(rad, height, 6 + Math.floor(r() * 3), 1).toNonIndexed();
    g.rotateY(r() * Math.PI);
    g.translate(Math.cos(ang) * dist, height / 2 - 1.5, Math.sin(ang) * dist);
    hillGeos.push(g);
  }
  const hillsGeo = mergeGeometries(hillGeos.map((g) => { g.deleteAttribute('uv'); return g; }), false);
  hillGeos.forEach((g) => g.dispose());
  if (hillsGeo) {
    hillsGeo.computeVertexNormals();
    const hills = new THREE.Mesh(hillsGeo, stdMat('#93b58c', 0.95, { flatShading: true }));
    group.add(hills);
  }

  // 뭉게구름: 납작한 로우폴리 퍼프 묶음, 천천히 원을 그리며 이동
  const cloudMat = new THREE.MeshLambertMaterial({
    color: '#ffffff',
    emissive: new THREE.Color('#fbe6d0'),
    emissiveIntensity: 0.45,
    flatShading: true,
    fog: false,
  });
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const clouds: Array<{ g: THREE.Group; ang: number; dist: number; y: number; speed: number }> = [];
  const cloudCount = quality === 'mobile' ? 6 : 10;
  for (let i = 0; i < cloudCount; i += 1) {
    const g = new THREE.Group();
    const puffs = 3 + Math.floor(r() * 3);
    for (let p = 0; p < puffs; p += 1) {
      const m = new THREE.Mesh(puffGeo, cloudMat);
      const sz = 3.6 + r() * 2.6;
      m.scale.set(sz * 1.3, sz * 0.62, sz);
      m.position.set((p - (puffs - 1) / 2) * 4.4, r() * 1.6, (r() - 0.5) * 3);
      g.add(m);
    }
    const ang = (i / cloudCount) * Math.PI * 2 + r() * 0.5;
    const dist = 70 + r() * 55;
    const y = 34 + r() * 22;
    g.position.set(Math.cos(ang) * dist, y, Math.sin(ang) * dist);
    g.rotation.y = -ang;
    group.add(g);
    clouds.push({ g, ang, dist, y, speed: 0.006 + r() * 0.006 });
  }

  let t = 0;
  return {
    group,
    update: (dt: number) => {
      t += dt;
      uniforms.uTime.value = t;
      for (const c of clouds) {
        c.ang += dt * c.speed;
        c.g.position.set(Math.cos(c.ang) * c.dist, c.y, Math.sin(c.ang) * c.dist);
        c.g.rotation.y = -c.ang;
      }
    },
  };
}
