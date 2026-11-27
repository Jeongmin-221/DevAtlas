import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 3D 지식 도서관 전용 CC0 에셋 팩 (Kenney Furniture Kit · Building Kit · Nature Kit).
 * - GLB 하나를 재질별 단일 지오메트리로 굽고(노드 변환 적용), x/z 중심·바닥 y=0으로 정규화한다.
 * - 재질은 이름(wood·metal·lamp …) 기준으로 도서관의 따뜻한 팔레트로 교체한다.
 * - 같은 팩을 모든 도서관 인스턴스가 공유하므로 모듈 단위로 한 번만 로드한다.
 */

export interface LibraryAssetPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** 인스턴스별 색(instanceColor)을 받는 재질 (러그 등) */
  tintable: boolean;
}

export interface LibraryAsset {
  parts: LibraryAssetPart[];
  size: THREE.Vector3;
}

export type LibraryAssetPack = Map<string, LibraryAsset>;

const BASE = '/models/kenney';

export const LIBRARY_FURNITURE = [
  'bookcaseClosedWide',
  'bookcaseOpen',
  'bookcaseOpenLow',
  'books',
  'desk',
  'chair',
  'chairCushion',
  'chairDesk',
  'tableCross',
  'tableCoffee',
  'lampRoundFloor',
  'lampSquareFloor',
  'lampRoundTable',
  'lampSquareTable',
  'lampWall',
  'pottedPlant',
  'plantSmall2',
  'plantSmall3',
  'stairs',
  'rugRectangle',
  'loungeChair',
  'loungeSofa',
  'sideTable',
  'laptop',
  'computerScreen',
  'benchCushion',
  'cardboardBoxClosed',
  'radio',
] as const;

export const LIBRARY_BUILDING = [
  'wall-window-wide-round-detailed',
  'wall-window-wide-square-detailed',
] as const;

export const LIBRARY_NATURE = ['tree_oak', 'tree_detailed', 'tree_pineRoundA', 'flower_yellowA', 'flower_purpleA', 'rock_largeA'] as const;

/** Kenney 재질 이름 → 도서관 팔레트 (sRGB) */
const FURNITURE_PALETTE: Record<string, { color: string; roughness?: number; metalness?: number; emissive?: string; emissiveIntensity?: number }> = {
  wood: { color: '#b98256', roughness: 0.72 },
  woodDark: { color: '#7b5234', roughness: 0.75 },
  metal: { color: '#b9a77f', roughness: 0.45, metalness: 0.35 }, // 황동 느낌
  metalMedium: { color: '#5f5a52', roughness: 0.55, metalness: 0.2 },
  metalDark: { color: '#45403a', roughness: 0.6, metalness: 0.2 },
  carpet: { color: '#b4584c', roughness: 0.95 },
  carpetDarker: { color: '#7f3d36', roughness: 0.95 },
  carpetWhite: { color: '#f1e7d4', roughness: 0.9 },
  plant: { color: '#5f9d55', roughness: 0.85 },
  lamp: { color: '#fff1cf', roughness: 0.4, emissive: '#ffcf86', emissiveIntensity: 1.25 },
  leafsGreen: { color: '#6fae58', roughness: 0.85 },
  leafsDark: { color: '#4f8f4a', roughness: 0.85 },
  woodBark: { color: '#8a5a3c', roughness: 0.9 },
  woodBarkDark: { color: '#6e4630', roughness: 0.9 },
  grass: { color: '#6aa84f', roughness: 0.9 },
  dirt: { color: '#8b6a4b', roughness: 0.95 },
  colorYellow: { color: '#f2c94c', roughness: 0.8 },
  colorPurple: { color: '#a77bd6', roughness: 0.8 },
  stone: { color: '#a8a196', roughness: 0.9 },
  _defaultMat: { color: '#e8dcc4', roughness: 0.8 },
};

/** 러그는 구획 색으로 인스턴스 착색 */
const TINTABLE_ASSETS = new Set(['rugRectangle']);

let packPromise: Promise<LibraryAssetPack> | null = null;

/** 도서관 에셋 팩 로드 (실패한 개별 에셋은 건너뛰고, 호출부에서 절차적 대체물로 그린다) */
export function loadLibraryAssetPack(): Promise<LibraryAssetPack> {
  if (!packPromise) {
    packPromise = buildPack().catch((err) => {
      packPromise = null;
      throw err;
    });
  }
  return packPromise;
}

async function buildPack(): Promise<LibraryAssetPack> {
  const loader = new GLTFLoader();
  const pack: LibraryAssetPack = new Map();
  const stoneTexture = await loadRemappedPalette(`${BASE}/building/Textures/colormap.png`).catch(() => null);

  const materialCache = new Map<string, THREE.Material>();
  const furnitureMaterial = (name: string, tint: boolean): THREE.Material => {
    const key = `${name}|${tint}`;
    const hit = materialCache.get(key);
    if (hit) return hit;
    const spec = FURNITURE_PALETTE[name] ?? FURNITURE_PALETTE._defaultMat!;
    const mat = new THREE.MeshStandardMaterial({
      color: tint ? '#ffffff' : spec.color,
      roughness: spec.roughness ?? 0.8,
      metalness: spec.metalness ?? 0,
      emissive: spec.emissive ? new THREE.Color(spec.emissive) : undefined,
      emissiveIntensity: spec.emissiveIntensity ?? 0,
    });
    mat.name = `lib:${name}`;
    materialCache.set(key, mat);
    return mat;
  };
  const buildingMaterial = (name: string): THREE.Material => {
    const key = `bld|${name}`;
    const hit = materialCache.get(key);
    if (hit) return hit;
    let mat: THREE.Material;
    if (name === 'glass') {
      mat = new THREE.MeshStandardMaterial({
        color: '#a9d4e4',
        roughness: 0.12,
        metalness: 0.1,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      });
    } else {
      mat = new THREE.MeshStandardMaterial({
        color: stoneTexture ? '#ffffff' : '#e8d9bd',
        map: stoneTexture,
        roughness: 0.88,
      });
    }
    mat.name = `lib-bld:${name}`;
    materialCache.set(key, mat);
    return mat;
  };

  const jobs: Array<Promise<void>> = [];
  const add = (key: string, url: string, kind: 'furniture' | 'building' | 'nature') => {
    jobs.push(
      loader
        .loadAsync(url)
        .then((gltf) => {
          const asset = bakeAsset(gltf.scene, (matName) =>
            kind === 'building' ? buildingMaterial(matName) : furnitureMaterial(matName, kind === 'furniture' && TINTABLE_ASSETS.has(key)),
          );
          if (asset) {
            if (kind === 'furniture' && TINTABLE_ASSETS.has(key)) asset.parts.forEach((p) => (p.tintable = true));
            pack.set(key, asset);
          }
        })
        .catch(() => {
          /* 개별 에셋 실패 → 절차적 대체 */
        }),
    );
  };
  for (const n of LIBRARY_FURNITURE) add(n, `${BASE}/furniture/${n}.glb`, 'furniture');
  for (const n of LIBRARY_BUILDING) add(n, `${BASE}/building/${n}.glb`, 'building');
  for (const n of LIBRARY_NATURE) add(n, `${BASE}/nature/${n}.glb`, 'nature');
  await Promise.all(jobs);
  return pack;
}

/** 노드 변환을 적용해 재질별로 지오메트리를 병합하고 바닥 중심 기준으로 정규화 */
function bakeAsset(root: THREE.Object3D, materialFor: (name: string) => THREE.Material): LibraryAsset | null {
  root.updateMatrixWorld(true);
  const byMat = new Map<string, THREE.BufferGeometry[]>();
  root.traverse((obj) => {
    if (obj.name.includes('(%ignore)')) {
      obj.visible = false;
      return;
    }
    let hidden = false;
    for (let p: THREE.Object3D | null = obj; p; p = p.parent) if (!p.visible || p.name.includes('(%ignore)')) hidden = true;
    const mesh = obj as THREE.Mesh;
    if (hidden || !mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const groups = geo.groups.length > 0 ? geo.groups : [{ start: 0, count: geo.index ? geo.index.count : geo.attributes.position!.count, materialIndex: 0 }];
    for (const g of groups) {
      const m = mats[g.materialIndex ?? 0] ?? mats[0]!;
      const name = m.name || '_defaultMat';
      const part = extractGroup(geo, g.start, g.count);
      const list = byMat.get(name) ?? [];
      list.push(part);
      byMat.set(name, list);
    }
  });
  if (byMat.size === 0) return null;

  const parts: LibraryAssetPart[] = [];
  const box = new THREE.Box3();
  for (const [name, geos] of byMat) {
    const merged = geos.length === 1 ? geos[0]! : mergeGeometries(normalizeAttributes(geos), false);
    if (!merged) continue;
    merged.computeBoundingBox();
    box.union(merged.boundingBox!);
    parts.push({ geometry: merged, material: materialFor(name), tintable: false });
  }
  const center = box.getCenter(new THREE.Vector3());
  const shift = new THREE.Matrix4().makeTranslation(-center.x, -box.min.y, -center.z);
  for (const p of parts) {
    p.geometry.applyMatrix4(shift);
    p.geometry.computeBoundingSphere();
    p.geometry.computeBoundingBox();
  }
  return { parts, size: box.getSize(new THREE.Vector3()) };
}

function extractGroup(geo: THREE.BufferGeometry, start: number, count: number): THREE.BufferGeometry {
  const src = geo.index ? geo.toNonIndexed() : geo;
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv'] as const) {
    const attr = src.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (!attr) continue;
    const arr = (attr.array as Float32Array).slice(start * attr.itemSize, (start + count) * attr.itemSize);
    out.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize));
  }
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  return out;
}

/** 병합 전에 속성 구성을 맞춘다 (uv가 없는 조각은 0으로 채움) */
function normalizeAttributes(geos: THREE.BufferGeometry[]): THREE.BufferGeometry[] {
  const needUv = geos.some((g) => g.getAttribute('uv'));
  return geos.map((g) => {
    if (needUv && !g.getAttribute('uv')) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position')!.count * 2), 2));
    } else if (!needUv) g.deleteAttribute('uv');
    return g;
  });
}

/**
 * Building Kit 팔레트 텍스처(라벤더·회청색 위주)를 명도 기준으로 따뜻한 사암·목재 팔레트로 재매핑.
 * 원본 그라데이션 명암은 유지되어 창틀·벽면 구분이 살아 있다.
 */
async function loadRemappedPalette(url: string): Promise<THREE.Texture> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  const dark = [104, 74, 52]; // 짙은 목재(몰딩)
  const mid = [214, 190, 152]; // 사암
  const light = [250, 242, 226]; // 크림 석회
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]!, g = px[i + 1]!, b = px[i + 2]!;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    let out: number[];
    if (lum < 0.42) {
      const t = Math.max(0, lum / 0.42);
      out = dark.map((d, k) => d + (mid[k]! - d) * t * 0.35);
    } else {
      const t = Math.min(1, (lum - 0.42) / 0.58);
      const s = t * t * (3 - 2 * t);
      out = mid.map((m, k) => m + (light[k]! - m) * s);
    }
    px[i] = out[0]!;
    px[i + 1] = out[1]!;
    px[i + 2] = out[2]!;
  }
  ctx.putImageData(data, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.flipY = false; // glTF UV 규약
  tex.needsUpdate = true;
  return tex;
}
