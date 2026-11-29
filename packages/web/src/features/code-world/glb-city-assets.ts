import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CelestialArchetype } from '../solar-system/solar-model';

export interface NormalizedAsset {
  scene: THREE.Group;
  width: number;
  height: number;
  depth: number;
}

export interface KenneyCityPack {
  skyscrapers: NormalizedAsset[];
  commercial: NormalizedAsset[];
  suburban: NormalizedAsset[];
  industrial: NormalizedAsset[];
  library: NormalizedAsset | null;
  props: {
    parasols: NormalizedAsset[];
    planter: NormalizedAsset | null;
    infra: NormalizedAsset[];
    rocks: NormalizedAsset[];
    flowers: NormalizedAsset[];
    yard: {
      fence: NormalizedAsset | null;
      driveway: NormalizedAsset | null;
      stonePath: NormalizedAsset | null;
    };
  };
  natureByBiome: Record<CelestialArchetype, NormalizedAsset[]>;
  trees: NormalizedAsset[];
}

const ASSET_BASE = '/models/kenney';

const PACK_MANIFEST = {
  skyscrapers: [
    'commercial/building-skyscraper-a.glb',
    'commercial/building-skyscraper-b.glb',
    'commercial/building-skyscraper-c.glb',
    'commercial/building-skyscraper-d.glb',
    'commercial/building-skyscraper-e.glb',
  ],
  commercial: [
    'commercial/building-a.glb',
    'commercial/building-b.glb',
    'commercial/building-c.glb',
    'commercial/building-d.glb',
    'commercial/building-e.glb',
    'commercial/building-f.glb',
    'commercial/building-g.glb',
    'commercial/building-h.glb',
    'commercial/building-i.glb',
    'commercial/building-j.glb',
    'commercial/building-k.glb',
    'commercial/building-l.glb',
    'commercial/building-n.glb',
  ],
  suburban: [
    'suburban/building-type-a.glb',
    'suburban/building-type-b.glb',
    'suburban/building-type-c.glb',
    'suburban/building-type-d.glb',
    'suburban/building-type-e.glb',
    'suburban/building-type-f.glb',
    'suburban/building-type-g.glb',
    'suburban/building-type-h.glb',
    'suburban/building-type-i.glb',
    'suburban/building-type-j.glb',
    'suburban/building-type-k.glb',
    'suburban/building-type-l.glb',
    'suburban/building-type-m.glb',
    'suburban/building-type-n.glb',
    'suburban/building-type-o.glb',
    'suburban/building-type-p.glb',
    'suburban/building-type-q.glb',
    'suburban/building-type-r.glb',
    'suburban/building-type-s.glb',
    'suburban/building-type-t.glb',
    'suburban/building-type-u.glb',
  ],
  industrial: [
    'industrial/building-a.glb',
    'industrial/building-b.glb',
    'industrial/building-c.glb',
    'industrial/building-d.glb',
    'industrial/building-e.glb',
    'industrial/building-f.glb',
    'industrial/building-g.glb',
    'industrial/building-h.glb',
    'industrial/building-i.glb',
    'industrial/building-j.glb',
    'industrial/building-k.glb',
    'industrial/building-l.glb',
  ],
  library: 'commercial/building-m.glb',
  parasols: ['commercial/detail-parasol-a.glb', 'commercial/detail-parasol-b.glb'],
  planter: 'suburban/planter.glb',
  infraProps: [
    'industrial/water-tower.glb',
    'industrial/windmill.glb',
    'industrial/solar-panel-landscape-group.glb',
    'industrial/shipping-container-a.glb',
  ],
  rocks: ['nature/rock_largeA.glb', 'nature/rock_largeB.glb'],
  flowers: ['nature/flower_yellowA.glb', 'nature/flower_purpleA.glb'],
  yard: {
    fence: 'suburban/fence-low.glb',
    driveway: 'suburban/driveway-short.glb',
    stonePath: 'suburban/path-stones-short.glb',
  },
  nature: {
    terrestrial: [
      'nature/tree_pineTallA.glb',
      'nature/tree_pineTallB.glb',
      'nature/tree_pineRoundA.glb',
      'nature/tree_oak.glb',
      'nature/tree_detailed.glb',
    ],
    ringed_giant: [
      'nature/tree_palm.glb',
      'nature/tree_palmTall.glb',
      'nature/tree_oak_fall.glb',
      'nature/tree_plateau.glb',
    ],
    gas_giant: [
      'nature/tree_palm.glb',
      'nature/tree_palmTall.glb',
      'nature/tree_palmBend.glb',
      'nature/tree_detailed_fall.glb',
    ],
    ice_giant: [
      'nature/tree_pineDefaultA.glb',
      'nature/tree_pineTallA.glb',
      'nature/tree_pineRoundA.glb',
    ],
    desert: [
      'nature/cactus_tall.glb',
      'nature/cactus_short.glb',
      'nature/tree_plateau.glb',
    ],
    silicate: [
      'nature/tree_oak_dark.glb',
      'nature/tree_pineDefaultA.glb',
      'nature/flower_purpleA.glb',
    ],
  } satisfies Record<CelestialArchetype, string[]>,
  fallbackTrees: ['suburban/tree-large.glb', 'suburban/tree-small.glb'],
};

let cachedPackPromise: Promise<KenneyCityPack | null> | null = null;

function normalizeGlbScene(raw: THREE.Object3D): NormalizedAsset {
  const wrapper = new THREE.Group();
  raw.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(raw);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  // 바닥을 y = 0에 정확히 맞추고 x, z 중심 정렬
  raw.position.set(-center.x, -box.min.y, -center.z);
  raw.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      child.userData.sharedAsset = true;
    }
  });
  wrapper.add(raw);
  wrapper.userData.sharedAsset = true;

  return {
    scene: wrapper,
    width: Math.max(0.1, size.x),
    height: Math.max(0.1, size.y),
    depth: Math.max(0.1, size.z),
  };
}

// ─────────────────────────────── 밤 창문 불빛 ───────────────────────────────
/**
 * Kenney City Kit 팔레트(colormap 8열 × 4행)에서 유리창은 6번째 열 · 2번째 행(연하늘색) 칸.
 * 그 칸만 따뜻한 빛을 내는 발광 맵을 만들어, 밤에 emissiveIntensity만 올리면 창문이 켜진다.
 */
let windowGlowMap: THREE.CanvasTexture | null = null;
const windowGlowMaterials = new Set<THREE.MeshStandardMaterial>();
let windowGlowLevel = 0;

function getWindowGlowMap(): THREE.CanvasTexture | null {
  if (windowGlowMap) return windowGlowMap;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 64, 32);
  g.fillStyle = '#ffc874';
  g.fillRect(40, 8, 8, 8); // 열 5 · 행 1 (8px × 8px 셀)
  windowGlowMap = new THREE.CanvasTexture(c);
  windowGlowMap.colorSpace = THREE.SRGBColorSpace;
  windowGlowMap.flipY = false; // glTF UV 규약과 동일
  windowGlowMap.magFilter = THREE.NearestFilter;
  windowGlowMap.minFilter = THREE.NearestFilter;
  windowGlowMap.generateMipmaps = false;
  return windowGlowMap;
}

function enableWindowGlow(root: THREE.Object3D): void {
  const map = getWindowGlowMap();
  if (!map) return;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (!std.isMeshStandardMaterial || !std.name.startsWith('colormap')) continue;
      std.emissiveMap = map;
      std.emissive = new THREE.Color('#ffffff');
      std.emissiveIntensity = windowGlowLevel;
      std.needsUpdate = true;
      windowGlowMaterials.add(std);
    }
  });
}

/** 도시 건물 창문 불빛 세기 (0 = 낮, 약 1.6 = 깊은 밤) */
export function setCityWindowGlow(level: number): void {
  if (Math.abs(level - windowGlowLevel) < 0.002) return;
  windowGlowLevel = level;
  for (const m of windowGlowMaterials) m.emissiveIntensity = level;
}

async function loadOne(loader: GLTFLoader, file: string): Promise<NormalizedAsset | null> {
  try {
    const gltf = await loader.loadAsync(`${ASSET_BASE}/${file}`);
    if (/^(commercial|suburban|industrial)\//.test(file)) enableWindowGlow(gltf.scene);
    return normalizeGlbScene(gltf.scene);
  } catch {
    return null;
  }
}

/**
 * 공식 CC0 Kenney 4대 에셋 팩(Commercial + Suburban + Industrial + Nature) 총 ~80종 .glb 로드 및 캐시
 */
export function loadKenneyCityPack(): Promise<KenneyCityPack | null> {
  if (cachedPackPromise) return cachedPackPromise;

  cachedPackPromise = (async () => {
    const loader = new GLTFLoader();
    const assetCache = new Map<string, Promise<NormalizedAsset | null>>();
    const loadCached = (file: string) => {
      let p = assetCache.get(file);
      if (!p) {
        p = loadOne(loader, file);
        assetCache.set(file, p);
      }
      return p;
    };

    const loadList = async (files: string[]) =>
      (await Promise.all(files.map(loadCached))).filter((a): a is NormalizedAsset => a !== null);

    const [
      skyscrapers,
      commercial,
      suburban,
      industrial,
      library,
      parasols,
      planter,
      infra,
      rocks,
      flowers,
      yardFence,
      yardDriveway,
      yardStonePath,
      fallbackTrees,
      natTerrestrial,
      natRinged,
      natGas,
      natIce,
      natDesert,
      natSilicate,
    ] = await Promise.all([
      loadList(PACK_MANIFEST.skyscrapers),
      loadList(PACK_MANIFEST.commercial),
      loadList(PACK_MANIFEST.suburban),
      loadList(PACK_MANIFEST.industrial),
      loadCached(PACK_MANIFEST.library),
      loadList(PACK_MANIFEST.parasols),
      loadCached(PACK_MANIFEST.planter),
      loadList(PACK_MANIFEST.infraProps),
      loadList(PACK_MANIFEST.rocks),
      loadList(PACK_MANIFEST.flowers),
      loadCached(PACK_MANIFEST.yard.fence),
      loadCached(PACK_MANIFEST.yard.driveway),
      loadCached(PACK_MANIFEST.yard.stonePath),
      loadList(PACK_MANIFEST.fallbackTrees),
      loadList(PACK_MANIFEST.nature.terrestrial),
      loadList(PACK_MANIFEST.nature.ringed_giant),
      loadList(PACK_MANIFEST.nature.gas_giant),
      loadList(PACK_MANIFEST.nature.ice_giant),
      loadList(PACK_MANIFEST.nature.desert),
      loadList(PACK_MANIFEST.nature.silicate),
    ]);

    const pack: KenneyCityPack = {
      skyscrapers,
      commercial,
      suburban,
      industrial,
      library,
      props: {
        parasols,
        planter,
        infra,
        rocks,
        flowers,
        yard: {
          fence: yardFence,
          driveway: yardDriveway,
          stonePath: yardStonePath,
        },
      },
      natureByBiome: {
        terrestrial: natTerrestrial.length > 0 ? natTerrestrial : fallbackTrees,
        ringed_giant: natRinged.length > 0 ? natRinged : fallbackTrees,
        gas_giant: natGas.length > 0 ? natGas : fallbackTrees,
        ice_giant: natIce.length > 0 ? natIce : fallbackTrees,
        desert: natDesert.length > 0 ? natDesert : fallbackTrees,
        silicate: natSilicate.length > 0 ? natSilicate : fallbackTrees,
      },
      trees: fallbackTrees,
    };

    const total = skyscrapers.length + commercial.length + suburban.length + industrial.length;
    return total > 0 ? pack : null;
  })();

  return cachedPackPromise;
}

/**
 * 배치 자리표시자: 실제 메시를 복제하지 않고 위치·회전·스케일과 원본 에셋 참조만 담는다.
 * GlbInstancer가 같은 에셋끼리 모아 InstancedMesh로 변환 → 건물 수백 채도 에셋 종류 수만큼의 드로우콜.
 */
function cloneShared(asset: NormalizedAsset): THREE.Group {
  const placeholder = new THREE.Group();
  placeholder.userData.assetRef = asset;
  placeholder.userData.sharedAsset = true;
  return placeholder;
}

export class GlbInstancer {
  private readonly placements = new Map<NormalizedAsset, THREE.Matrix4[]>();

  add(obj: THREE.Object3D | null): void {
    if (!obj) return;
    const asset = obj.userData.assetRef as NormalizedAsset | undefined;
    if (!asset) return;
    obj.updateMatrix();
    const list = this.placements.get(asset) ?? [];
    list.push(obj.matrix.clone());
    this.placements.set(asset, list);
  }

  get count(): number {
    let n = 0;
    for (const l of this.placements.values()) n += l.length;
    return n;
  }

  build(options?: { castShadow?: boolean }): THREE.Group {
    const group = new THREE.Group();
    const castShadow = options?.castShadow ?? true;
    const tmp = new THREE.Matrix4();
    for (const [asset, mats] of this.placements) {
      asset.scene.updateMatrixWorld(true);
      asset.scene.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const local = child.matrixWorld;
        const inst = new THREE.InstancedMesh(child.geometry, child.material, mats.length);
        mats.forEach((m, i) => {
          tmp.multiplyMatrices(m, local);
          inst.setMatrixAt(i, tmp);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = castShadow;
        inst.receiveShadow = true;
        inst.userData.sharedAsset = true;
        inst.computeBoundingSphere();
        group.add(inst);
      });
    }
    return group;
  }
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 코드 파일 건물(레벨 1~3, 구역별)에 어울리는 52종 Kenney .glb 건물 인스턴스 생성 */
export function createKenneyBuildingInstance(
  pack: KenneyCityPack,
  params: {
    x: number;
    y: number;
    z: number;
    width: number;
    depth: number;
    height: number;
    variant: number;
    seedKey?: string;
    level?: 1 | 2 | 3;
    zone?: 'downtown' | 'commercial' | 'residential' | 'industrial';
    yaw?: number;
    /** 도시 규모 단계: 마을에는 초고층을 세우지 않아 건물-도시 스케일 조화 유지 */
    cityStage?: 'village' | 'town' | 'city' | 'metropolis';
  },
): THREE.Group | null {
  const {
    x,
    y,
    z,
    width,
    depth,
    height,
    variant,
    seedKey,
    level = 1,
    zone = 'commercial',
    yaw = 0,
    cityStage = 'city',
  } = params;
  const allowTowers = cityStage === 'city' || cityStage === 'metropolis' || (cityStage === 'town' && zone === 'downtown');

  const pickIdx = seedKey ? hashString(seedKey) : Math.abs(variant);

  let pool: NormalizedAsset[];
  if (zone === 'industrial' && pack.industrial.length > 0) {
    pool = pack.industrial;
  } else if (allowTowers && (level === 3 || (zone === 'downtown' && level >= 2))) {
    pool = pack.skyscrapers.length > 0 ? pack.skyscrapers : pack.commercial;
  } else if (level >= 2 || zone === 'commercial' || zone === 'downtown') {
    // 상업 구역에 산업/오피스 건물을 약간 섞어 다채로운 스카이라인 구성
    pool = pack.commercial.length > 0 ? pack.commercial : pack.suburban;
  } else {
    pool = pack.suburban.length > 0 ? pack.suburban : pack.commercial;
  }

  if (pool.length === 0) return null;
  const asset = pool[pickIdx % pool.length]!;
  const obj = cloneShared(asset);

  const targetFootprint = Math.max(2.15, Math.min(3.4, Math.max(width, depth) * 1.5));
  const baseFootprint = Math.max(asset.width, asset.depth);
  const xzScale = targetFootprint / baseFootprint;

  const naturalHeight = asset.height * xzScale;
  const heightBoost =
    level === 3
      ? Math.max(1.0, Math.min(1.48, (height * 1.35) / Math.max(0.5, naturalHeight)))
      : level === 2
        ? Math.max(0.85, Math.min(1.25, (height * 1.1) / Math.max(0.5, naturalHeight)))
        : 0.96;

  const stageCap = cityStage === 'village' ? 1.0 : cityStage === 'town' ? 1.18 : 1.48;
  obj.scale.set(xzScale, xzScale * Math.min(heightBoost, stageCap), xzScale);
  obj.position.set(x, y, z);
  obj.rotation.y = yaw;
  return obj;
}

/** 도시 LLM 위키 도서관 랜드마크 .glb 인스턴스 */
export function createKenneyLibraryInstance(
  pack: KenneyCityPack,
  x: number,
  y: number,
  z: number,
): THREE.Group | null {
  const asset = pack.library ?? pack.commercial[0];
  if (!asset) return null;
  const obj = cloneShared(asset);
  const scale = 3.25 / Math.max(asset.width, asset.depth);
  obj.scale.set(scale, scale * 1.12, scale);
  obj.position.set(x, y, z);
  return obj;
}

/** 외곽 주거 장식 주택 .glb 인스턴스 (21종 바리에이션, 도로 정면 정렬 지원) */
export function createKenneyCottageInstance(
  pack: KenneyCityPack,
  x: number,
  y: number,
  z: number,
  seed: number,
  yaw?: number,
): THREE.Group | null {
  if (pack.suburban.length === 0) return null;
  const asset = pack.suburban[Math.abs(seed) % pack.suburban.length]!;
  const obj = cloneShared(asset);
  const scale = 2.08 / Math.max(asset.width, asset.depth);
  obj.scale.setScalar(scale);
  obj.position.set(x, y, z);
  obj.rotation.y = yaw ?? (Math.abs(seed) % 4) * (Math.PI / 2);
  return obj;
}

/** 도심 도로변 빈 부지를 채우는 소형 배경 상가/오피스 .glb 인스턴스 (비클릭, 코드 건물보다 살짝 아담) */
export function createKenneyAmbientShopInstance(
  pack: KenneyCityPack,
  x: number,
  y: number,
  z: number,
  seed: number,
  yaw: number,
): THREE.Group | null {
  if (pack.commercial.length === 0) return null;
  const asset = pack.commercial[Math.abs(seed) % pack.commercial.length]!;
  const obj = cloneShared(asset);
  const scale = 2.2 / Math.max(asset.width, asset.depth);
  obj.scale.set(scale, scale * 0.78, scale);
  obj.position.set(x, y, z);
  obj.rotation.y = yaw;
  return obj;
}

/** 주택 마당 울타리·진입로·돌길 .glb 프롭 인스턴스 */
export function createKenneyYardPropInstance(
  pack: KenneyCityPack,
  x: number,
  y: number,
  z: number,
  yaw: number,
  kind: 'fence' | 'driveway' | 'stonePath',
): THREE.Group | null {
  const asset = pack.props.yard[kind];
  if (!asset) return null;
  const obj = cloneShared(asset);
  const target = kind === 'fence' ? 1.85 : 1.45;
  const scale = target / Math.max(asset.width, asset.depth);
  obj.scale.setScalar(scale);
  obj.position.set(x, y, z);
  obj.rotation.y = yaw;
  return obj;
}

/** 행성 바이옴 맞춤형 자연(.glb 나무·야자수·선인장·소나무) 인스턴스 */
export function createKenneyTreeInstance(
  pack: KenneyCityPack,
  x: number,
  y: number,
  z: number,
  seed: number,
  scaleMult = 1,
  archetype: CelestialArchetype = 'terrestrial',
): THREE.Group | null {
  const pool = pack.natureByBiome[archetype] ?? pack.trees;
  if (pool.length === 0) return null;
  const asset = pool[Math.abs(seed) % pool.length]!;
  const obj = cloneShared(asset);
  const scale = (1.55 * scaleMult) / Math.max(asset.width, asset.depth);
  obj.scale.setScalar(scale);
  obj.position.set(x, y, z);
  obj.rotation.y = (seed * 1.37) % (Math.PI * 2);
  return obj;
}

/** 공원/광장 파라솔 프롭 .glb 인스턴스 */
export function createKenneyParasolInstance(
  pack: KenneyCityPack,
  x: number,
  y: number,
  z: number,
  seed: number,
): THREE.Group | null {
  const pool = pack.props.parasols;
  if (pool.length === 0) return null;
  const asset = pool[Math.abs(seed) % pool.length]!;
  const obj = cloneShared(asset);
  const scale = 1.15 / Math.max(asset.width, asset.depth);
  obj.scale.setScalar(scale);
  obj.position.set(x, y, z);
  obj.rotation.y = (seed * 0.9) % (Math.PI * 2);
  return obj;
}

/** 섬 외곽 풍차·급수탑·태양광 패널·바위 포인트 프롭 .glb 인스턴스 */
export function createKenneyLandmarkPropInstance(
  pack: KenneyCityPack,
  x: number,
  y: number,
  z: number,
  seed: number,
  kind: 'infra' | 'rock' | 'flower' = 'infra',
): THREE.Group | null {
  const pool =
    kind === 'rock' ? pack.props.rocks : kind === 'flower' ? pack.props.flowers : pack.props.infra;
  if (pool.length === 0) return null;
  const asset = pool[Math.abs(seed) % pool.length]!;
  const obj = cloneShared(asset);
  const targetSize = kind === 'rock' ? 2.4 : kind === 'flower' ? 0.85 : 2.35;
  const scale = targetSize / Math.max(asset.width, asset.depth);
  obj.scale.setScalar(scale);
  obj.position.set(x, y, z);
  obj.rotation.y = (seed * 1.15) % (Math.PI * 2);
  return obj;
}
