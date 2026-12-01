import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * 3D 테이블 세계지도 에셋 (Kenney CC0 — public/models/kenney/CREDITS.md 참고).
 * - hexagon/: 대륙 지형 육각 타일 + 도시 건물 타일 (가로 1, 세로 1.155의 뾰족한 위쪽 육각형, 바닥 y=0)
 * - pirate/, watercraft/: 항구 소품과 배
 * - castle/: 본부 탑
 * 키트마다 같은 폴더의 Textures/colormap.png 팔레트 텍스처 하나를 공유한다.
 */

export const HEX_TILES = [
  'grass',
  'grass-forest',
  'grass-hill',
  'dirt',
  'dirt-lumber',
  'sand',
  'sand-desert',
  'sand-rocks',
  'stone',
  'stone-hill',
  'stone-mountain',
  'stone-rocks',
  'water',
  'water-island',
  'water-rocks',
] as const;

export const HEX_BUILDINGS = [
  'building-castle',
  'building-village',
  'building-house',
  'building-market',
  'building-farm',
  'building-mill',
  'building-watermill',
  'building-mine',
  'building-smelter',
  'building-tower',
  'building-wizard-tower',
  'building-cabin',
  'building-sheep',
  'building-archery',
  'building-port',
  'building-dock',
] as const;

export type HexTileName = (typeof HEX_TILES)[number];
export type HexBuildingName = (typeof HEX_BUILDINGS)[number];
export type HexAssetName = HexTileName | HexBuildingName;

const PROP_FILES = {
  'pirate/ship-large': 1,
  'pirate/ship-medium': 1,
  'pirate/ship-small': 1,
  'pirate/structure-platform-dock': 1,
  'pirate/structure-platform-dock-small': 1,
  'pirate/tower-watch': 1,
  'pirate/palm-bend': 1,
  'pirate/palm-straight': 1,
  'pirate/flag-high-pennant': 1,
  'pirate/barrel': 1,
  'pirate/crate': 1,
  'watercraft/ship-cargo-a': 1,
  'watercraft/ship-cargo-b': 1,
  'watercraft/ship-cargo-c': 1,
  'watercraft/boat-tug-a': 1,
  'watercraft/boat-sail-a': 1,
  'watercraft/boat-fishing-small': 1,
  'watercraft/buoy': 1,
  'watercraft/buoy-flag': 1,
  'watercraft/cargo-pile-a': 1,
  'watercraft/cargo-container-a': 1,
  'commercial/building-skyscraper-a': 1,
  'commercial/building-c': 1,
  'commercial/building-k': 1,
  'commercial/detail-parasol-a': 1,
  'commercial/detail-parasol-b': 1,
  'suburban/planter': 1,
  'suburban/building-type-a': 1,
  'suburban/building-type-f': 1,
  'suburban/tree-large': 1,
  'suburban/tree-small': 1,
  'industrial/solar-panel-landscape-group': 1,
  'industrial/building-c': 1,
  'castle/tower-hexagon-base': 1,
  'castle/tower-hexagon-mid': 1,
  'castle/tower-hexagon-top': 1,
  'castle/tower-hexagon-roof': 1,
  'castle/flag-wide': 1,
  'castle/wall': 1,
  'castle/gate': 1,
} as const;

export type PropName = keyof typeof PROP_FILES;

export interface MapAssetPack {
  hex: Map<HexAssetName, THREE.Object3D>;
  props: Map<PropName, THREE.Object3D>;
}

const BASE = '/models/kenney';
let packPromise: Promise<MapAssetPack> | null = null;

function prepare(scene: THREE.Object3D): THREE.Object3D {
  scene.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      // 팔레트 텍스처는 픽셀 단위 색 칸이라 선명하게
      if (std.map) {
        std.map.magFilter = THREE.NearestFilter;
        std.map.colorSpace = THREE.SRGBColorSpace;
      }
      std.metalness = 0;
      std.roughness = Math.max(0.75, std.roughness ?? 1);
    }
  });
  scene.updateMatrixWorld(true);
  return scene;
}

export function loadMapAssets(): Promise<MapAssetPack> {
  if (packPromise) return packPromise;
  packPromise = (async () => {
    const loader = new GLTFLoader();
    const hex = new Map<HexAssetName, THREE.Object3D>();
    const props = new Map<PropName, THREE.Object3D>();
    await Promise.all([
      ...[...HEX_TILES, ...HEX_BUILDINGS].map(async (name) => {
        try {
          const g = await loader.loadAsync(`${BASE}/hexagon/${name}.glb`);
          hex.set(name, prepare(g.scene));
        } catch {
          // 개별 타일이 없으면 그 타일만 생략 (배치 단계에서 대체 타일 사용)
        }
      }),
      ...(Object.keys(PROP_FILES) as PropName[]).map(async (name) => {
        try {
          const g = await loader.loadAsync(`${BASE}/${name}.glb`);
          props.set(name, prepare(g.scene));
        } catch {
          // 생략
        }
      }),
    ]);
    return { hex, props };
  })();
  packPromise.catch(() => {
    packPromise = null;
  });
  return packPromise;
}

/** 공유 지오메트리·재질을 쓰는 가벼운 복제 (dispose 대상 아님 표시) */
export function cloneProp(pack: MapAssetPack, name: PropName): THREE.Object3D | null {
  const src = pack.props.get(name);
  if (!src) return null;
  const c = src.clone(true);
  c.traverse((o) => {
    o.userData.sharedAsset = true;
  });
  return c;
}

/**
 * 같은 에셋을 여러 위치에 놓을 때 에셋·부품별 InstancedMesh로 묶는다.
 * 육각 타일 수백 장도 대륙당 타일 종류 수만큼의 draw call로 그린다.
 */
export class HexInstancer {
  private readonly placements = new Map<THREE.Object3D, THREE.Matrix4[]>();

  add(asset: THREE.Object3D | undefined, matrix: THREE.Matrix4): void {
    if (!asset) return;
    const list = this.placements.get(asset) ?? [];
    list.push(matrix.clone());
    this.placements.set(asset, list);
  }

  build(): THREE.Group {
    const group = new THREE.Group();
    const tmp = new THREE.Matrix4();
    for (const [asset, mats] of this.placements) {
      asset.updateMatrixWorld(true);
      asset.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, mats.length);
        mats.forEach((m, i) => {
          tmp.multiplyMatrices(m, mesh.matrixWorld);
          inst.setMatrixAt(i, tmp);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = true;
        inst.receiveShadow = true;
        inst.userData.sharedAsset = true;
        inst.computeBoundingSphere();
        inst.computeBoundingBox();
        group.add(inst);
      });
    }
    return group;
  }
}

/** 공유 에셋(지오메트리·재질)은 건드리지 않고 이 장면 전용 자원만 해제 */
export function disposeMapTree(root: THREE.Object3D): void {
  root.traverse((child) => {
    if (child.userData.sharedAsset) {
      if ((child as THREE.InstancedMesh).isInstancedMesh) (child as THREE.InstancedMesh).dispose();
      return;
    }
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      for (const key of ['map', 'alphaMap', 'emissiveMap'] as const) {
        const tex = (m as THREE.MeshStandardMaterial)[key];
        if (tex && !tex.userData?.shared) tex.dispose();
      }
      m.dispose();
    }
  });
}
