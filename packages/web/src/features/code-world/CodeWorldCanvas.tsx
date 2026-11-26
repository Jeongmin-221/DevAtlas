import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Globe,
  Orbit,
  Pause,
  Play,
  Plus,
  Plane,
  RefreshCw,
  TrainFront,
  Bus,
  X,
} from 'lucide-react';
import type { CodeEdgeKind } from '@devatlas/shared';
import {
  addAmbientCottage,
  addCityWikiLibrary,
  addCoastalPierAndBoat,
  addCodeBuilding,
  addCountryAirstrip,
  addMiniPolyPark,
  addParkingLot,
  addStreetLamp,
  addTrainStation,
  createLowPolyAirplaneMesh,
  createLowPolyBusMesh,
  createLowPolyCarMesh,
  createLowPolyTrainMesh,
  LowPolyBatch,
} from './lowpoly-models';
import {
  WORLD_TILE_SCALE,
  type CityLibrary,
  type CodeWorldLevel,
  type CodeWorldModel,
  type TransportRoute,
} from './world-model';
import type { PlanetBiomePalette } from '../solar-system/solar-model';
import {
  createDaytimeSkySystem,
  createShimmeringOcean,
  resolveWorldBiomeTheme,
  SUN_DIRECTION,
  type OceanHandle,
} from './world-environment';
import {
  addBroadleaf,
  addConifer,
  addRailTrackGeometry,
  buildWorldTerrainPlan,
  CITY_GROUND_Y,
  createCountryTerrainMesh,
  createOceanDepthMap,
  detectGraphicsQuality,
  railDeckPath,
  routeOnRailNetwork,
  scatterCountryNature,
  SEA_LEVEL,
  terrainSignature,
} from './world-terrain';
import {
  createKenneyAmbientShopInstance,
  createKenneyBuildingInstance,
  createKenneyCottageInstance,
  createKenneyLandmarkPropInstance,
  createKenneyParasolInstance,
  createKenneyYardPropInstance,
  GlbInstancer,
  loadKenneyCityPack,
  type KenneyCityPack,
} from './glb-city-assets';

interface CodeWorldCanvasProps {
  world: CodeWorldModel;
  planetBiome?: PlanetBiomePalette;
  selectedNodeKey: string | null;
  onSelectNode: (key: string | null) => void;
  onOpenWikiPage: (slug: string) => void;
  onStartNewWiki: (canonicalKey: string) => void;
  onBackToSolarSystem?: () => void;
  onRegenerateWorld?: () => void;
  isRegenerating?: boolean;
}

interface ProjectedWorldLabel {
  id: string;
  text: string;
  sub?: string;
  x: number;
  y: number;
  kind: 'country' | 'city' | 'building' | 'library';
  highlighted: boolean;
}

type Vec3 = [number, number, number];

interface AnimatedVehicle {
  mesh: THREE.Group;
  pts: Vec3[];
  cum: number[];
  total: number;
  phase: number;
  /** 월드 단위/초 */
  speed: number;
  arcHeight: number;
}

interface LabelAnchor {
  id: string;
  text: string;
  sub?: string;
  pos: THREE.Vector3;
  kind: 'country' | 'city' | 'building' | 'library';
  countryKey: string;
  cityId?: string;
  highlighted: boolean;
}

/** 도시·인프라 레이어가 오버레이 레이어에 넘겨주는 정적 산출물 */
interface StaticWorldArtifacts {
  countryHits: THREE.Object3D[];
  cityHits: THREE.Object3D[];
  buildingHitsByCountry: Map<string, THREE.Object3D[]>;
  libraryHitsByCountry: Map<string, THREE.Object3D[]>;
  trackHitsByCountry: Map<string, THREE.Object3D[]>;
  railPaths: Map<string, Vec3[]>;
  flightAnchors: Map<string, Vec3>;
}

const ROUTE_COLORS: Record<CodeEdgeKind, string> = {
  imports: '#2b82b8',
  exports: '#2c9b78',
  calls: '#d98a2b',
  extends: '#875cb8',
  implements: '#c45b90',
  depends_on: '#4a7ec7',
  contains: '#64748b',
};

const MAX_ANIMATED_PLANES = 18;
const MAX_ANIMATED_TRAINS = 24;
const MAX_ANIMATED_BUSES = 28;
const FOG_DENSITY = 0.00095;

function disposeGroup(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child.userData?.sharedAsset) return;
    if ('geometry' in child && child.geometry instanceof THREE.BufferGeometry) {
      child.geometry.dispose();
    }
    if ('material' in child) {
      const mat = child.material as THREE.Material | THREE.Material[];
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    }
  });
}

function clearGroup(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children.pop()!;
    group.remove(child);
    disposeGroup(child);
  }
}

function makeVehicle(mesh: THREE.Group, pts: Vec3[], speed: number, phase: number, arcHeight = 0): AnimatedVehicle {
  const cum: number[] = [0];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    cum.push(cum[i]! + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  return { mesh, pts, cum, total: Math.max(0.001, cum[cum.length - 1]!), phase, speed, arcHeight };
}

/** 누적 길이 캐시 기반 폴리라인 샘플링 */
function sampleVehicle(v: AnimatedVehicle, t: number, out: THREE.Vector3): void {
  const { pts, cum } = v;
  if (pts.length === 0) {
    out.set(0, 0, 0);
    return;
  }
  if (pts.length === 1) {
    out.set(pts[0]![0], pts[0]![1], pts[0]![2]);
    return;
  }
  const target = Math.max(0, Math.min(1, t)) * v.total;
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! <= target) lo = mid;
    else hi = mid;
  }
  const a = pts[lo]!;
  const b = pts[hi]!;
  const segLen = cum[hi]! - cum[lo]!;
  const f = segLen > 1e-5 ? (target - cum[lo]!) / segLen : 0;
  out.set(
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f + Math.sin(t * Math.PI) * v.arcHeight,
    a[2] + (b[2] - a[2]) * f,
  );
}

function invisibleHit(geo: THREE.BufferGeometry, userData: Record<string, unknown>): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.visible = false;
  mesh.userData = userData;
  return mesh;
}

export const CodeWorldCanvas: React.FC<CodeWorldCanvasProps> = ({
  world,
  planetBiome,
  selectedNodeKey,
  onSelectNode,
  onOpenWikiPage,
  onStartNewWiki,
  onBackToSolarSystem,
  onRegenerateWorld,
  isRegenerating = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const biomeTheme = useMemo(() => resolveWorldBiomeTheme(planetBiome), [planetBiome]);
  const quality = useMemo(() => detectGraphicsQuality(), []);

  const [level, setLevel] = useState<CodeWorldLevel>('world');
  const [activeCountryKey, setActiveCountryKey] = useState<string | null>(null);
  const [activeCityId, setActiveCityId] = useState<string | null>(null);
  const [animateTraffic, setAnimateTraffic] = useState<boolean>(true);
  const [selectedRoute, setSelectedRoute] = useState<TransportRoute | null>(null);
  const [selectedLibrary, setSelectedLibrary] = useState<CityLibrary | null>(null);
  const [labels, setLabels] = useState<ProjectedWorldLabel[]>([]);
  const [kenneyPack, setKenneyPack] = useState<KenneyCityPack | null>(null);

  useEffect(() => {
    let alive = true;
    void loadKenneyCityPack().then((pack) => {
      if (alive && pack) setKenneyPack(pack);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 지형은 영속 세계 배치(국가·도시 좌표)에만 의존 → 엣지 필터 변경 시 해안선·산맥이 흔들리지 않음
  const terrainSig = useMemo(() => terrainSignature(world), [world]);
  const worldRef = useRef(world);
  worldRef.current = world;
  const terrainPlan = useMemo(
    () => buildWorldTerrainPlan(worldRef.current, biomeTheme, quality),
    [terrainSig, biomeTheme, quality],
  );

  const activeCountry = activeCountryKey ? world.countryByKey.get(activeCountryKey) ?? null : null;
  const activeCity = activeCityId ? world.cityById.get(activeCityId) ?? null : null;

  // 검색 결과나 위키에서 코드 노드로 점프했을 때 해당 국가·도시로 부드럽게 이동
  useEffect(() => {
    if (!selectedNodeKey) return;
    if (selectedNodeKey.startsWith('category:')) {
      if (world.countryByKey.has(selectedNodeKey)) {
        setActiveCountryKey(selectedNodeKey);
        setActiveCityId(null);
        setLevel('country');
      }
      return;
    }
    const fileKey = selectedNodeKey.startsWith('symbol:')
      ? `file:${selectedNodeKey.slice('symbol:'.length, selectedNodeKey.indexOf('#'))}`
      : selectedNodeKey;
    const building = world.buildingByKey.get(fileKey);
    if (building) {
      setActiveCountryKey(building.categoryKey);
      setActiveCityId(building.cityId);
      setLevel('city');
      setSelectedLibrary(null);
    }
  }, [selectedNodeKey, world]);

  useEffect(() => {
    if (level === 'country' && !activeCountry) {
      setLevel('world');
      setActiveCountryKey(null);
    } else if (level === 'city' && (!activeCity || !activeCountry)) {
      setLevel(activeCountry ? 'country' : 'world');
      setActiveCityId(null);
    }
  }, [level, activeCountry, activeCity]);

  const activeRoutesCount = useMemo(() => {
    if (level === 'world') return world.flightRoutes.length;
    if (level === 'country' && activeCountry) return activeCountry.railRoutes.length;
    if (level === 'city' && activeCity) return activeCity.busRoutes.length;
    return 0;
  }, [level, world, activeCountry, activeCity]);

  const externalCountryFlights = useMemo(() => {
    if (!activeCountry) return [];
    return world.flightRoutes.filter(
      (r) => r.sourceId === activeCountry.key || r.targetId === activeCountry.key,
    );
  }, [activeCountry, world.flightRoutes]);

  const stateRef = useRef({
    level,
    activeCountryKey,
    activeCityId,
    selectedNodeKey,
    animateTraffic,
    onSelectNode,
  });
  stateRef.current = {
    level,
    activeCountryKey,
    activeCityId,
    selectedNodeKey,
    animateTraffic,
    onSelectNode,
  };

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    ocean: OceanHandle;
    terrainGroup: THREE.Group;
    cityGroup: THREE.Group;
    overlayGroup: THREE.Group;
    countryHits: THREE.Object3D[];
    detailLayers: THREE.Object3D[];
    artifacts: StaticWorldArtifacts | null;
    pickables: THREE.Object3D[];
    vehicles: AnimatedVehicle[];
    labelAnchors: LabelAnchor[];
    camTargetGoal: THREE.Vector3 | null;
    camPosGoal: THREE.Vector3 | null;
  } | null>(null);

  // 1. 렌더러·조명·하늘·바다 (행성 바이옴/품질 변경 시에만 재생성)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(biomeTheme.fogColor);
    scene.fog = new THREE.FogExp2(biomeTheme.fogColor, FOG_DENSITY);

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.5, 3200);
    camera.position.set(0, 160, 190);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === 'high' ? 2 : 1.5));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = quality === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    // 세계는 정적 → 그림자 맵은 시점(그림자 카메라)이 움직이거나 레이어가 재구성될 때만 다시 그림
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.94;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.44;
    controls.minPolarAngle = 0.2;
    controls.minDistance = 10;
    controls.maxDistance = 620;

    // 반구광(하늘/지면 바운스) + 낮은 고도의 따뜻한 태양 → 부드러운 그림자와 지형 굴곡 강조
    scene.add(new THREE.HemisphereLight(biomeTheme.hemiSky, biomeTheme.hemiGround, biomeTheme.hemiIntensity));
    const sun = new THREE.DirectionalLight(biomeTheme.sunColor, biomeTheme.sunIntensity);
    sun.castShadow = true;
    const shadowRes = quality === 'high' ? 2048 : 1024;
    sun.shadow.mapSize.set(shadowRes, shadowRes);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    sun.shadow.camera.near = 20;
    sun.shadow.camera.far = 900;
    scene.add(sun);
    scene.add(sun.target);

    const skySystem = createDaytimeSkySystem(biomeTheme);
    scene.add(skySystem.group);
    const ocean = createShimmeringOcean(biomeTheme, FOG_DENSITY);
    ocean.mesh.position.y = SEA_LEVEL;
    scene.add(ocean.mesh);

    const terrainGroup = new THREE.Group();
    const cityGroup = new THREE.Group();
    const overlayGroup = new THREE.Group();
    scene.add(terrainGroup, cityGroup, overlayGroup);

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      ocean,
      terrainGroup,
      cityGroup,
      overlayGroup,
      countryHits: [],
      detailLayers: [],
      artifacts: null,
      pickables: [],
      vehicles: [],
      labelAnchors: [],
      camTargetGoal: null,
      camPosGoal: null,
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDown = { x: 0, y: 0 };

    const pickHit = (clientX: number, clientY: number): Record<string, unknown> | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(sceneRefs.current?.pickables ?? [], true);
      for (const hit of hits) {
        let cur: THREE.Object3D | null = hit.object;
        while (cur) {
          if (cur.userData && cur.userData.pickType) {
            return cur.userData;
          }
          cur = cur.parent;
        }
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDown = { x: e.clientX, y: e.clientY };
      if (sceneRefs.current) sceneRefs.current.camPosGoal = null;
    };

    let lastMoveCheck = 0;
    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastMoveCheck < 60) return;
      lastMoveCheck = now;
      const hit = pickHit(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
    };

    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y) > 6) return;
      const hit = pickHit(e.clientX, e.clientY);
      if (!hit) {
        setSelectedRoute(null);
        setSelectedLibrary(null);
        return;
      }

      if (hit.pickType === 'building') {
        const canonicalKey = String(hit.canonicalKey);
        setSelectedRoute(null);
        setSelectedLibrary(null);
        setActiveCountryKey(String(hit.countryKey));
        setActiveCityId(String(hit.cityId));
        setLevel('city');
        stateRef.current.onSelectNode(canonicalKey);
      } else if (hit.pickType === 'library') {
        const lib = hit.library as CityLibrary;
        setSelectedRoute(null);
        setSelectedLibrary(lib);
        setActiveCountryKey(lib.countryKey);
        setActiveCityId(lib.cityId);
        setLevel('city');
      } else if (hit.pickType === 'route') {
        setSelectedLibrary(null);
        setSelectedRoute(hit.route as TransportRoute);
      } else if (hit.pickType === 'city') {
        setSelectedRoute(null);
        setSelectedLibrary(null);
        setActiveCountryKey(String(hit.countryKey));
        setActiveCityId(String(hit.cityId));
        setLevel('city');
      } else if (hit.pickType === 'country') {
        const key = String(hit.countryKey);
        setSelectedRoute(null);
        setSelectedLibrary(null);
        setActiveCountryKey(key);
        setActiveCityId(null);
        setLevel('country');
        stateRef.current.onSelectNode(key);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('click', onClick);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 600;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let isDisposed = false;
    let frame = 0;
    let elapsedSec = 0;
    let prevTime = performance.now();
    let shadowHalf = 0;
    let shadowDirty = true;
    const tmpPos = new THREE.Vector3();
    const tmpNext = new THREE.Vector3();
    const tmpProj = new THREE.Vector3();

    const animate = () => {
      if (isDisposed || document.hidden) {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;
      elapsedSec += dt;

      skySystem.update(dt, camera.position);
      ocean.update(elapsedSec);

      const refs = sceneRefs.current;
      if (!refs) return;

      if (refs.camTargetGoal) {
        controls.target.lerp(refs.camTargetGoal, 0.085);
        if (controls.target.distanceTo(refs.camTargetGoal) < 0.2) refs.camTargetGoal = null;
      }
      if (refs.camPosGoal) {
        camera.position.lerp(refs.camPosGoal, 0.075);
        if (camera.position.distanceTo(refs.camPosGoal) < 0.4) refs.camPosGoal = null;
      }

      // 그림자 카메라가 시점을 따라다니며 화면에 보이는 범위에만 해상도를 집중
      const camDist = camera.position.distanceTo(controls.target);
      const half = THREE.MathUtils.clamp(camDist * 0.75, 28, 300);
      if (Math.abs(half - shadowHalf) > shadowHalf * 0.1) {
        shadowHalf = half;
        const sc = sun.shadow.camera;
        sc.left = -half;
        sc.right = half;
        sc.top = half;
        sc.bottom = -half;
        sc.updateProjectionMatrix();
        shadowDirty = true;
      }
      const showDetail = camDist < (quality === 'high' ? 560 : 170);
      for (const layer of refs.detailLayers) {
        if (layer.visible !== showDetail) {
          layer.visible = showDetail;
          shadowDirty = true;
        }
      }
      const texel = (half * 2) / shadowRes;
      const tx = Math.round(controls.target.x / texel) * texel;
      const tz = Math.round(controls.target.z / texel) * texel;
      if (tx !== sun.target.position.x || tz !== sun.target.position.z || shadowDirty) {
        sun.target.position.set(tx, 0, tz);
        sun.position.set(tx, 0, tz).addScaledVector(SUN_DIRECTION, 420);
        sun.target.updateMatrixWorld();
        renderer.shadowMap.needsUpdate = true;
        shadowDirty = false;
      }

      if (stateRef.current.animateTraffic && refs.vehicles.length > 0) {
        for (const v of refs.vehicles) {
          v.phase = (v.phase + (dt * v.speed) / v.total) % 1;
          const t = v.phase;
          const nt = Math.min(0.9995, t + Math.min(0.02, 0.6 / v.total));
          sampleVehicle(v, t, tmpPos);
          sampleVehicle(v, nt, tmpNext);
          v.mesh.position.copy(tmpPos);
          if (tmpPos.distanceToSquared(tmpNext) > 0.00001) v.mesh.lookAt(tmpNext);
        }
      }

      controls.update();
      renderer.render(scene, camera);

      frame += 1;
      if (frame % 5 === 0) {
        const w = container.clientWidth || 800;
        const h = container.clientHeight || 600;
        const { level: curLevel, activeCountryKey: cKey, activeCityId: cId } = stateRef.current;

        const candidates = refs.labelAnchors
          .map((a) => ({ anchor: a, dist: camera.position.distanceTo(a.pos) }))
          .filter(({ anchor, dist }) => {
            if (anchor.highlighted) return true;
            if (curLevel === 'world') return anchor.kind === 'country';
            if (curLevel === 'country') {
              if (anchor.kind === 'country' && anchor.countryKey !== cKey) return dist < 260;
              if (anchor.kind === 'city' && anchor.countryKey === cKey) return true;
              return false;
            }
            if (anchor.kind === 'library' && anchor.cityId === cId) return true;
            if (anchor.kind === 'city' && anchor.cityId !== cId && anchor.countryKey === cKey) return dist < 130;
            if (anchor.kind === 'building' && anchor.cityId === cId) return dist < 48;
            return false;
          })
          .sort((a, b) => {
            const pA = a.anchor.highlighted ? 1000 : a.anchor.kind === 'library' ? 700 : 120 - a.dist;
            const pB = b.anchor.highlighted ? 1000 : b.anchor.kind === 'library' ? 700 : 120 - b.dist;
            return pB - pA;
          })
          .slice(0, 26);

        const nextLabels: ProjectedWorldLabel[] = [];
        for (const { anchor } of candidates) {
          tmpProj.copy(anchor.pos).project(camera);
          if (tmpProj.z > 1) continue;
          const sx = (tmpProj.x * 0.5 + 0.5) * w;
          const sy = (-tmpProj.y * 0.5 + 0.5) * h;
          if (sx < -40 || sx > w + 40 || sy < -20 || sy > h + 20) continue;
          if (!anchor.highlighted) {
            const overlaps = nextLabels.some(
              (other) => Math.abs(other.x - sx) < 112 && Math.abs(other.y - sy) < 26,
            );
            if (overlaps) continue;
          }
          nextLabels.push({
            id: anchor.id,
            text: anchor.text,
            sub: anchor.sub,
            x: sx,
            y: sy,
            kind: anchor.kind,
            highlighted: anchor.highlighted,
          });
          if (nextLabels.length >= 16) break;
        }
        setLabels(nextLabels);
      }
    };
    const onVisibilityChange = () => {
      if (!document.hidden && !isDisposed && rafId === 0) {
        prevTime = performance.now();
        animate();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    animate();

    return () => {
      isDisposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('click', onClick);
      clearGroup(terrainGroup);
      clearGroup(cityGroup);
      clearGroup(overlayGroup);
      disposeGroup(skySystem.group);
      ocean.dispose();
      controls.dispose();
      renderer.dispose();
      sceneRefs.current = null;
    };
  }, [biomeTheme, quality]);

  // 2. 지형 레이어: 국가 하이트필드 + 수심 텍스처 + 숲·바위 군락 (영속 배치가 바뀔 때만)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    clearGroup(refs.terrainGroup);

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.95,
      metalness: 0,
    });
    const natureBatch = new LowPolyBatch();
    const countryHits: THREE.Object3D[] = [];
    for (const ct of terrainPlan.countries) {
      const mesh = createCountryTerrainMesh(ct, terrainMat);
      mesh.userData.sharedAsset = false;
      refs.terrainGroup.add(mesh);
      scatterCountryNature(ct, natureBatch, biomeTheme, quality);
      const hit = invisibleHit(new THREE.CylinderGeometry(ct.radius, ct.radius, 0.6, 28), {
        pickType: 'country',
        countryKey: ct.key,
      });
      hit.position.set(ct.cx, 0.1, ct.cz);
      refs.terrainGroup.add(hit);
      countryHits.push(hit);
    }
    refs.terrainGroup.add(natureBatch.buildGroup({ castShadow: true, receiveShadow: quality === 'high' }));
    refs.terrainGroup.updateMatrixWorld(true);
    refs.renderer.shadowMap.needsUpdate = true;
    refs.countryHits = countryHits;

    const depthMap = createOceanDepthMap(terrainPlan);
    refs.ocean.setDepthMap(depthMap);
    return () => {
      refs.ocean.setDepthMap(null);
      depthMap.texture.dispose();
      terrainMat.dispose();
    };
  }, [terrainPlan, biomeTheme, quality]);

  // 3. 도시·건물·철도·공항·항구 레이어 (세계 데이터/에셋 변경 시)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    clearGroup(refs.cityGroup);

    const batch = new LowPolyBatch();
    const glb = new GlbInstancer();
    // 거리 기반 LOD: 비클릭 배경 주택·상가·소품은 원거리(세계 지도 줌)에서 숨김
    const detailGlb = new GlbInstancer();
    const heightAt = terrainPlan.heightAt;
    const artifacts: StaticWorldArtifacts = {
      countryHits: refs.countryHits,
      cityHits: [],
      buildingHitsByCountry: new Map(),
      libraryHitsByCountry: new Map(),
      trackHitsByCountry: new Map(),
      railPaths: new Map(),
      flightAnchors: new Map(),
    };
    const flightCountries = new Set<string>();
    for (const fr of world.flightRoutes) {
      flightCountries.add(fr.sourceId);
      flightCountries.add(fr.targetId);
    }

    for (const country of world.countries) {
      const ct = terrainPlan.byKey.get(country.key);
      const seedVal = ct?.seed ?? Math.abs(Math.round(country.x * 13 + country.z * 7));
      const buildingHits: THREE.Object3D[] = [];
      const libraryHits: THREE.Object3D[] = [];
      const trackHits: THREE.Object3D[] = [];
      const pal = ct?.palette ?? biomeTheme.terrain;
      // 도시 가로수·공원수도 들판 숲과 같은 조형 언어(원뿔 침엽수/구형 활엽수)로 통일
      const cityTree = (x: number, y: number, z: number, s: number, seed: number) => {
        const k = Math.abs(seed) % 7;
        if (k < 2) addConifer(batch, x, y, z, s * 0.62, pal.conifer[k % pal.conifer.length]!, pal.trunk, seed * 0.7);
        else addBroadleaf(batch, x, y, z, s * 0.7, pal.broadleaf[k % pal.broadleaf.length]!, pal.trunk);
      };

      // ── 철도: 안정 철도망 위에서 실제 관계 쌍이 쓰는 구간만 부설
      const usedLinks = new Map<string, TransportRoute>();
      const deckPaths = new Map<string, Vec3[]>();
      if (ct) {
        for (const link of ct.links) deckPaths.set(link.id, railDeckPath(link.pts, heightAt));
        for (const route of country.railRoutes) {
          const r = routeOnRailNetwork(ct, route.sourceId, route.targetId, deckPaths);
          if (!r) continue;
          artifacts.railPaths.set(route.id, r.path);
          for (const l of r.links) {
            const prev = usedLinks.get(l.id);
            if (!prev || prev.weight < route.weight) usedLinks.set(l.id, route);
          }
        }
        const stationed = new Set<string>();
        for (const link of ct.links) {
          const owner = usedLinks.get(link.id);
          if (!owner) continue;
          const deck = deckPaths.get(link.id)!;
          addRailTrackGeometry(batch, deck, heightAt);
          for (let i = 3; i < deck.length - 3; i += 4) {
            const a = deck[i]!;
            const b = deck[Math.min(deck.length - 1, i + 4)]!;
            const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
            if (len < 0.5) continue;
            const hit = invisibleHit(new THREE.BoxGeometry(2.2, 1.4, len), { pickType: 'route', route: owner });
            hit.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
            hit.rotation.y = Math.atan2(b[0] - a[0], b[2] - a[2]);
            refs.cityGroup.add(hit);
            trackHits.push(hit);
          }
          for (const cityId of [link.a, link.b]) {
            if (stationed.has(cityId)) continue;
            const st = ct.stations.get(cityId);
            if (!st) continue;
            stationed.add(cityId);
            const px = Math.cos(st.yaw) * 2.0;
            const pz = -Math.sin(st.yaw) * 2.0;
            addTrainStation(batch, st.x + px, CITY_GROUND_Y, st.z + pz, st.yaw);
            batch.addBox(st.x, CITY_GROUND_Y + 0.06, st.z, 1.6, 0.12, 3.6, '#a69a89', { yaw: st.yaw });
          }
        }

        // ── 공항: 국가 간 실제 비행 관계가 있는 국가만
        if (ct.airport && flightCountries.has(country.key)) {
          addCountryAirstrip(batch, ct.airport.x, CITY_GROUND_Y - 0.02, ct.airport.z, ct.airport.yaw);
          artifacts.flightAnchors.set(country.key, [ct.airport.x, CITY_GROUND_Y + 0.6, ct.airport.z]);
        }
        // ── 항구 + 돛단배
        if (ct.harbor) {
          addCoastalPierAndBoat(batch, ct.harbor.x, SEA_LEVEL + 0.6, ct.harbor.z, ct.harbor.yaw);
        }
      }

      for (const city of country.cities) {
        const stationTile = (() => {
          const st = ct?.stations.get(city.id);
          if (!st) return null;
          return {
            x: Math.round((st.x - city.worldX) / WORLD_TILE_SCALE),
            z: Math.round((st.z - city.worldZ) / WORLD_TILE_SCALE),
          };
        })();

        const cityHit = invisibleHit(new THREE.CylinderGeometry(city.radius * 0.92, city.radius * 0.92, 0.5, 16), {
          pickType: 'city',
          cityId: city.id,
          countryKey: country.key,
        });
        cityHit.position.set(city.worldX, CITY_GROUND_Y + 0.1, city.worldZ);
        refs.cityGroup.add(cityHit);
        artifacts.cityHits.push(cityHit);

        if (city.roadTiles && city.roadTiles.length > 0) {
          // --- MiniPoly 영속 도로망 (arterial / collector / local)
          const roadSet = new Set(city.roadTiles.map((rt) => `${rt.x},${rt.z}`));

          for (const rt of city.roadTiles) {
            const rx = city.worldX + rt.x * WORLD_TILE_SCALE;
            const rz = city.worldZ + rt.z * WORLD_TILE_SCALE;
            const hasE = roadSet.has(`${rt.x + 1},${rt.z}`);
            const hasW = roadSet.has(`${rt.x - 1},${rt.z}`);
            const hasN = roadSet.has(`${rt.x},${rt.z - 1}`);
            const hasS = roadSet.has(`${rt.x},${rt.z + 1}`);

            // 보도 블록 (도로 폭에 맞춘 연석 테두리)
            batch.addBox(rx, 0.37, rz, WORLD_TILE_SCALE + 0.04, 0.1, WORLD_TILE_SCALE + 0.04, '#e2dccb');

            const roadW = rt.role === 'arterial' ? 2.15 : rt.role === 'collector' ? 1.7 : 1.3;
            const roadColor = rt.role === 'arterial' ? '#6d7279' : rt.role === 'collector' ? '#787d83' : '#83878c';
            batch.addBox(rx, 0.43, rz, roadW, 0.05, roadW, roadColor);
            if (hasE) batch.addBox(rx + WORLD_TILE_SCALE * 0.26, 0.43, rz, WORLD_TILE_SCALE * 0.52, 0.05, roadW, roadColor);
            if (hasW) batch.addBox(rx - WORLD_TILE_SCALE * 0.26, 0.43, rz, WORLD_TILE_SCALE * 0.52, 0.05, roadW, roadColor);
            if (hasS) batch.addBox(rx, 0.43, rz + WORLD_TILE_SCALE * 0.26, roadW, 0.05, WORLD_TILE_SCALE * 0.52, roadColor);
            if (hasN) batch.addBox(rx, 0.43, rz - WORLD_TILE_SCALE * 0.26, roadW, 0.05, WORLD_TILE_SCALE * 0.52, roadColor);

            const neighborCount = (hasE ? 1 : 0) + (hasW ? 1 : 0) + (hasN ? 1 : 0) + (hasS ? 1 : 0);
            if (rt.role !== 'local') {
              if ((hasE || hasW) && !(hasN || hasS)) {
                batch.addBox(rx, 0.46, rz, 1.1, 0.02, 0.09, '#efe8d6');
                if ((rt.x + rt.z) % 2 === 0) addStreetLamp(batch, rx, 0.41, rz + (roadW * 0.5 + 0.36));
              } else if ((hasN || hasS) && !(hasE || hasW)) {
                batch.addBox(rx, 0.46, rz, 0.09, 0.02, 1.1, '#efe8d6');
                if ((rt.x + rt.z) % 2 === 0) addStreetLamp(batch, rx + (roadW * 0.5 + 0.36), 0.41, rz);
              }
              if (neighborCount >= 3) {
                for (let stripe = -1; stripe <= 1; stripe += 1) {
                  if (hasS) batch.addBox(rx + stripe * 0.34, 0.465, rz + 1.18, 0.16, 0.02, 0.38, '#f3efe4');
                  if (hasE) batch.addBox(rx + 1.18, 0.465, rz + stripe * 0.34, 0.38, 0.02, 0.16, '#f3efe4');
                }
              }
            }
          }

          const findRoadFacingYaw = (tx: number, tz: number, fallbackSeed: number): number => {
            const dirs: Array<[number, number]> = [
              [0, 1],
              [0, -1],
              [1, 0],
              [-1, 0],
            ];
            for (const [ox, oz] of dirs) {
              if (roadSet.has(`${tx + ox},${tz + oz}`)) return Math.atan2(ox, oz);
            }
            return (Math.abs(fallbackSeed) % 4) * (Math.PI / 2);
          };

          const occupiedTiles = new Set<string>(roadSet);
          occupiedTiles.add(
            `${Math.round(city.library.x / WORLD_TILE_SCALE)},${Math.round(city.library.z / WORLD_TILE_SCALE)}`,
          );
          for (const b of city.buildings) {
            occupiedTiles.add(`${Math.round(b.x / WORLD_TILE_SCALE)},${Math.round(b.z / WORLD_TILE_SCALE)}`);
          }
          if (stationTile) {
            for (let ox = -1; ox <= 1; ox += 1) {
              for (let oz = -1; oz <= 1; oz += 1) occupiedTiles.add(`${stationTile.x + ox},${stationTile.z + oz}`);
            }
          }

          for (const dec of city.decorations ?? []) {
            if (occupiedTiles.has(`${dec.x},${dec.z}`)) continue;
            occupiedTiles.add(`${dec.x},${dec.z}`);
            const dx = city.worldX + dec.x * WORLD_TILE_SCALE;
            const dz = city.worldZ + dec.z * WORLD_TILE_SCALE;
            const dSeed = Math.abs(dec.x * 31 + dec.z * 17);
            if (dec.kind === 'park') {
              addMiniPolyPark(batch, dx, 0.32, dz, dSeed);
              if (kenneyPack) detailGlb.add(createKenneyParasolInstance(kenneyPack, dx + 1.05, 0.5, dz - 0.95, dSeed));
            } else if (dec.kind === 'plaza') {
              batch.addBox(dx, 0.36, dz, WORLD_TILE_SCALE * 0.9, 0.1, WORLD_TILE_SCALE * 0.9, '#e3d9c4');
              batch.addCylinder(dx, 0.45, dz, 0.65, 0.12, 0.65, '#5cb8c9');
              if (kenneyPack) detailGlb.add(createKenneyParasolInstance(kenneyPack, dx - 1.0, 0.42, dz + 0.9, dSeed));
            } else if (dec.kind === 'cottage') {
              const yaw = findRoadFacingYaw(dec.x, dec.z, dSeed);
              const cottage = kenneyPack ? createKenneyCottageInstance(kenneyPack, dx, 0.4, dz, dSeed, yaw) : null;
              if (cottage) {
                batch.addBox(dx, 0.35, dz, WORLD_TILE_SCALE * 0.92, 0.08, WORLD_TILE_SCALE * 0.92, '#9cc874');
                detailGlb.add(cottage);
                detailGlb.add(
                  createKenneyYardPropInstance(
                    kenneyPack!,
                    dx + Math.sin(yaw) * 1.15,
                    0.4,
                    dz + Math.cos(yaw) * 1.15,
                    yaw,
                    dSeed % 2 === 0 ? 'driveway' : 'stonePath',
                  ),
                );
              } else {
                addAmbientCottage(batch, dx, 0.32, dz, dSeed);
              }
            } else if (dec.kind === 'trees') {
              cityTree(dx - 0.6, 0.32, dz - 0.5, 1.0, dSeed);
              cityTree(dx + 0.7, 0.32, dz + 0.4, 0.85, dSeed + 1);
              if (dSeed % 2 === 0) cityTree(dx - 0.3, 0.32, dz + 0.9, 0.7, dSeed + 2);
              if (kenneyPack) detailGlb.add(createKenneyLandmarkPropInstance(kenneyPack, dx + 0.9, 0.32, dz - 0.8, dSeed, 'flower'));
            }
          }

          // 도로변 빈 부지 채우기: 도심은 소형 상가·주차장, 외곽은 마당 있는 주택 (비클릭 배경)
          const fillerCandidates: Array<{ tx: number; tz: number; yaw: number; dist: number }> = [];
          const seenFiller = new Set<string>();
          for (const rt of city.roadTiles) {
            const dirs: Array<[number, number]> = [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ];
            for (const [ox, oz] of dirs) {
              const tx = rt.x + ox;
              const tz = rt.z + oz;
              const key = `${tx},${tz}`;
              if (occupiedTiles.has(key) || seenFiller.has(key)) continue;
              const dist = Math.hypot(tx, tz);
              if (dist * WORLD_TILE_SCALE > city.radius * 0.9) continue;
              seenFiller.add(key);
              fillerCandidates.push({ tx, tz, yaw: Math.atan2(-ox, -oz), dist });
            }
          }
          fillerCandidates.sort((a, b) => a.dist - b.dist || a.tx - b.tx || a.tz - b.tz);
          const maxFillers = Math.min(56, fillerCandidates.length);
          for (let fi = 0; fi < maxFillers; fi += 1) {
            const cand = fillerCandidates[fi]!;
            const fSeed = Math.abs(cand.tx * 73 + cand.tz * 41 + seedVal);
            const fx = city.worldX + cand.tx * WORLD_TILE_SCALE;
            const fz = city.worldZ + cand.tz * WORLD_TILE_SCALE;
            // 약 1/5은 작은 녹지(나무 한두 그루)로 남겨 숨 쉴 공간 확보
            if (fSeed % 5 === 0) {
              cityTree(fx - 0.5, 0.32, fz + 0.3, 1.0, fSeed);
              if (fSeed % 2 === 0) cityTree(fx + 0.6, 0.32, fz - 0.5, 0.8, fSeed + 1);
              continue;
            }
            if (cand.dist <= 2.3) {
              if (fSeed % 6 === 1) {
                addParkingLot(batch, fx, 0.36, fz, fSeed);
              } else if (kenneyPack) {
                batch.addBox(fx, 0.4, fz, WORLD_TILE_SCALE * 0.92, 0.08, WORLD_TILE_SCALE * 0.92, '#d9d1c1');
                detailGlb.add(createKenneyAmbientShopInstance(kenneyPack, fx, 0.44, fz, fSeed, cand.yaw));
              }
            } else if (kenneyPack) {
              batch.addBox(fx, 0.35, fz, WORLD_TILE_SCALE * 0.92, 0.08, WORLD_TILE_SCALE * 0.92, '#9cc874');
              detailGlb.add(createKenneyCottageInstance(kenneyPack, fx, 0.4, fz, fSeed, cand.yaw));
              detailGlb.add(
                createKenneyYardPropInstance(
                  kenneyPack,
                  fx - Math.sin(cand.yaw) * 1.25,
                  0.4,
                  fz - Math.cos(cand.yaw) * 1.25,
                  cand.yaw,
                  'fence',
                ),
              );
              if (fSeed % 3 === 0) cityTree(fx - Math.sin(cand.yaw) * 1.1 + 0.9, 0.32, fz - Math.cos(cand.yaw) * 1.1, 0.75, fSeed);
            } else {
              addAmbientCottage(batch, fx, 0.32, fz, fSeed);
            }
          }
        } else {
          // 폴백: 직교 블록 렌더링
          const { roadXs, roadZs, halfW, halfD } = city.streetGrid;
          batch.addBox(city.worldX, 0.36, city.worldZ, halfW * 2, 0.1, halfD * 2, '#ddd6c6');
          for (const rx of roadXs) batch.addBox(city.worldX + rx, 0.43, city.worldZ, 1.55, 0.05, halfD * 2, '#5b636b');
          for (const rz of roadZs) batch.addBox(city.worldX, 0.435, city.worldZ + rz, halfW * 2, 0.05, 1.55, '#5b636b');
        }

        // 도시 LLM 위키 도서관: 기둥·돔을 가진 고전 양식 랜드마크 + 광장 + 가로수
        const lib = city.library;
        batch.addBox(lib.worldX, 0.4, lib.worldZ, 3.5, 0.1, 3.5, '#e6dcc6');
        addCityWikiLibrary(batch, { x: lib.worldX, y: 0.42, z: lib.worldZ, hasWiki: lib.hasWiki });
        cityTree(lib.worldX - 1.55, 0.42, lib.worldZ + 1.5, 0.7, 2);
        cityTree(lib.worldX + 1.55, 0.42, lib.worldZ + 1.5, 0.7, 4);
        const libHit = invisibleHit(new THREE.BoxGeometry(3.0, 3.6, 2.8), { pickType: 'library', library: lib });
        libHit.position.set(lib.worldX, 2.0, lib.worldZ);
        refs.cityGroup.add(libHit);
        libraryHits.push(libHit);

        // 소스코드 건물 (entranceRoad를 정면으로 바라보도록 정렬)
        for (const b of city.buildings) {
          let yaw = ((b.styleVariant % 4) * Math.PI) / 2;
          if (b.entranceRoad) {
            const bx = Math.round(b.x / WORLD_TILE_SCALE);
            const bz = Math.round(b.z / WORLD_TILE_SCALE);
            const rdx = b.entranceRoad.x - bx;
            const rdz = b.entranceRoad.z - bz;
            if (rdx !== 0 || rdz !== 0) yaw = Math.atan2(rdx, rdz);
          }

          const glbBldg = kenneyPack
            ? createKenneyBuildingInstance(kenneyPack, {
                x: b.worldX,
                y: 0.5,
                z: b.worldZ,
                width: b.width,
                depth: b.depth,
                height: b.height,
                variant: b.styleVariant,
                seedKey: b.canonicalKey,
                level: b.level,
                zone: b.zone,
                yaw,
                cityStage:
                  city.stage ??
                  (city.buildings.length <= 5 ? 'village' : city.buildings.length <= 16 ? 'town' : city.buildings.length <= 40 ? 'city' : 'metropolis'),
              })
            : null;

          if (glbBldg) {
            batch.addBox(
              b.worldX,
              0.44,
              b.worldZ,
              WORLD_TILE_SCALE * 0.94,
              0.1,
              WORLD_TILE_SCALE * 0.94,
              b.zone === 'residential' ? '#9cc874' : '#ddd5c4',
            );
            glb.add(glbBldg);
          } else {
            addCodeBuilding(batch, {
              x: b.worldX,
              y: 0.45,
              z: b.worldZ,
              width: b.width,
              depth: b.depth,
              height: b.height,
              wallColor: b.wallColor,
              roofColor: b.roofColor,
              variant: b.styleVariant,
              level: b.level,
              zone: b.zone,
            });
          }

          const hit = invisibleHit(new THREE.BoxGeometry(b.width + 0.3, b.height + 0.6, b.depth + 0.3), {
            pickType: 'building',
            canonicalKey: b.canonicalKey,
            cityId: city.id,
            countryKey: country.key,
          });
          hit.position.set(b.worldX, 0.45 + (b.height + 0.4) / 2, b.worldZ);
          refs.cityGroup.add(hit);
          buildingHits.push(hit);
        }
      }

      artifacts.buildingHitsByCountry.set(country.key, buildingHits);
      artifacts.libraryHitsByCountry.set(country.key, libraryHits);
      artifacts.trackHitsByCountry.set(country.key, trackHits);
      if (!artifacts.flightAnchors.has(country.key)) {
        artifacts.flightAnchors.set(country.key, [country.x, 6, country.z]);
      }
    }

    refs.cityGroup.add(batch.buildGroup({ castShadow: true, receiveShadow: true }));
    refs.cityGroup.add(glb.build({ castShadow: true }));
    const detailLayer = detailGlb.build({ castShadow: true });
    detailLayer.userData.lodDetail = true;
    refs.cityGroup.add(detailLayer);
    refs.detailLayers = [detailLayer];
    refs.cityGroup.updateMatrixWorld(true);
    refs.renderer.shadowMap.needsUpdate = true;
    refs.artifacts = artifacts;
  }, [world, terrainPlan, kenneyPack, biomeTheme]);

  // 4. 오버레이 레이어: 선택 강조·교통수단·라벨·피킹 대상 (탐색/선택 변경 시 가볍게 재구성)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !refs.artifacts) return;
    const { overlayGroup } = refs;
    clearGroup(overlayGroup);
    const art = refs.artifacts;

    const vehicles: AnimatedVehicle[] = [];
    const labelAnchors: LabelAnchor[] = [];
    const pickables: THREE.Object3D[] = [...art.countryHits, ...art.cityHits];
    let totalTrains = 0;
    let totalBuses = 0;

    const connectedBuildings = new Set<string>();
    if (selectedNodeKey && activeCity) {
      for (const r of activeCity.busRoutes) {
        if (r.sourceId === selectedNodeKey) connectedBuildings.add(r.targetId);
        if (r.targetId === selectedNodeKey) connectedBuildings.add(r.sourceId);
      }
    }

    for (const country of world.countries) {
      const inActiveCountry = activeCountryKey === country.key;
      if (inActiveCountry) {
        pickables.push(...(art.buildingHitsByCountry.get(country.key) ?? []));
        pickables.push(...(art.libraryHitsByCountry.get(country.key) ?? []));
        pickables.push(...(art.trackHitsByCountry.get(country.key) ?? []));
      }
      const ct = terrainPlan.byKey.get(country.key);
      const labelY = ct ? Math.max(9, terrainPlan.heightAt(country.x, country.z) + 8) : 9;
      labelAnchors.push({
        id: country.key,
        text: country.name,
        sub: `도시 ${country.cities.length} · 파일 ${country.fileCount}`,
        pos: new THREE.Vector3(country.x, labelY, country.z),
        kind: 'country',
        countryKey: country.key,
        highlighted: selectedNodeKey === country.key,
      });

      for (const city of country.cities) {
        const isCurrentCity = activeCityId === city.id;
        labelAnchors.push({
          id: city.id,
          text: city.name,
          sub: `건물 ${city.buildings.length}${city.library.hasWiki ? ' · 위키' : ''}`,
          pos: new THREE.Vector3(city.worldX, 6.2, city.worldZ),
          kind: 'city',
          countryKey: country.key,
          cityId: city.id,
          highlighted: isCurrentCity,
        });
        labelAnchors.push({
          id: city.library.id,
          text: `${city.name} 위키 도서관`,
          sub: city.library.hasWiki ? `${city.library.wikiPages.length}개` : '미작성',
          pos: new THREE.Vector3(city.library.worldX, 4.4, city.library.worldZ),
          kind: 'library',
          countryKey: country.key,
          cityId: city.id,
          highlighted: selectedLibrary?.id === city.library.id,
        });

        for (const b of city.buildings) {
          const isSel = selectedNodeKey === b.canonicalKey;
          const isConn = isCurrentCity && connectedBuildings.has(b.canonicalKey);
          if (isSel || isConn) {
            const ring = new THREE.Mesh(
              new THREE.RingGeometry(Math.max(b.width, b.depth) * 0.7, Math.max(b.width, b.depth) * 0.88, 32),
              new THREE.MeshBasicMaterial({ color: isSel ? '#0284c7' : '#f59e0b', side: THREE.DoubleSide }),
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(b.worldX, 0.52, b.worldZ);
            overlayGroup.add(ring);
          }
          if (inActiveCountry) {
            labelAnchors.push({
              id: b.canonicalKey,
              text: b.name,
              sub: b.symbolCount > 0 ? `심볼 ${b.symbolCount}` : undefined,
              pos: new THREE.Vector3(b.worldX, b.height + 1.3, b.worldZ),
              kind: 'building',
              countryKey: country.key,
              cityId: city.id,
              highlighted: isSel || isConn,
            });
          }
        }

        // 파일 간 버스 (현재 도시 또는 현재 국가 내부 도로망 위)
        if (isCurrentCity || inActiveCountry) {
          const busLimit = isCurrentCity ? MAX_ANIMATED_BUSES : 6;
          city.busRoutes.slice(0, busLimit).forEach((route, bIdx) => {
            const isSel =
              selectedRoute?.id === route.id ||
              (selectedNodeKey !== null && (route.sourceId === selectedNodeKey || route.targetId === selectedNodeKey));
            if (isSel) {
              const pts = route.waypoints.map((p) => new THREE.Vector3(p[0], 0.52, p[2]));
              overlayGroup.add(
                new THREE.Line(
                  new THREE.BufferGeometry().setFromPoints(pts),
                  new THREE.LineBasicMaterial({ color: ROUTE_COLORS[route.kind] ?? '#0284c7' }),
                ),
              );
            }
            if (totalBuses < MAX_ANIMATED_BUSES) {
              const busMesh = createLowPolyBusMesh(ROUTE_COLORS[route.kind] ?? '#329b80');
              busMesh.scale.setScalar(0.95);
              busMesh.userData = { pickType: 'route', route };
              overlayGroup.add(busMesh);
              pickables.push(busMesh);
              vehicles.push(makeVehicle(busMesh, route.waypoints, 2.6, (bIdx * 0.31) % 1));
              totalBuses += 1;
            }
          });
        }

        // 살아있는 도시: 간선·집산도로를 오가는 배경 자동차 (현재 국가에서만)
        if (inActiveCountry && city.roadTiles && city.roadTiles.length > 0) {
          const majorRoads = city.roadTiles.filter((rt) => rt.role !== 'local');
          const roadCols = new Map<number, number[]>();
          const roadRows = new Map<number, number[]>();
          for (const rt of majorRoads) {
            roadCols.set(rt.x, [...(roadCols.get(rt.x) ?? []), rt.z]);
            roadRows.set(rt.z, [...(roadRows.get(rt.z) ?? []), rt.x]);
          }
          const carColors = ['#e06d53', '#f2c14e', '#4ea8de', '#52b788', '#f8fafc'];
          let spawned = 0;
          for (const [rxTile, zs] of roadCols.entries()) {
            if (spawned >= 2) break;
            if (zs.length < 3) continue;
            const wx = city.worldX + rxTile * WORLD_TILE_SCALE + 0.38;
            const pA: Vec3 = [wx, 0.47, city.worldZ + Math.min(...zs) * WORLD_TILE_SCALE];
            const pB: Vec3 = [wx, 0.47, city.worldZ + Math.max(...zs) * WORLD_TILE_SCALE];
            const car = createLowPolyCarMesh(carColors[(spawned + zs.length) % carColors.length]!);
            overlayGroup.add(car);
            vehicles.push(makeVehicle(car, [pA, pB, pA], 2.2, (spawned * 0.37) % 1));
            spawned += 1;
          }
          for (const [rzTile, xs] of roadRows.entries()) {
            if (spawned >= 3) break;
            if (xs.length < 3) continue;
            const wz = city.worldZ + rzTile * WORLD_TILE_SCALE + 0.38;
            const pA: Vec3 = [city.worldX + Math.min(...xs) * WORLD_TILE_SCALE, 0.47, wz];
            const pB: Vec3 = [city.worldX + Math.max(...xs) * WORLD_TILE_SCALE, 0.47, wz];
            const car = createLowPolyCarMesh(carColors[(spawned + xs.length + 2) % carColors.length]!);
            overlayGroup.add(car);
            vehicles.push(makeVehicle(car, [pA, pB, pA], 2.0, (spawned * 0.41) % 1));
            spawned += 1;
          }
        }
      }

      // 도시 간 기차: 안정 철도망 위 실제 관계 경로를 왕복 주행
      country.railRoutes.forEach((route, rIdx) => {
        const path = art.railPaths.get(route.id);
        if (!path || path.length < 2) return;
        const isSel = selectedRoute?.id === route.id;
        if (isSel) {
          const line = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(path.map((p) => new THREE.Vector3(p[0], p[1] + 0.35, p[2]))),
            new THREE.LineBasicMaterial({ color: ROUTE_COLORS[route.kind] ?? '#d98a2b' }),
          );
          overlayGroup.add(line);
        }
        if (totalTrains < MAX_ANIMATED_TRAINS) {
          const trainMesh = createLowPolyTrainMesh(ROUTE_COLORS[route.kind] ?? '#d98a2b');
          trainMesh.userData = { pickType: 'route', route };
          overlayGroup.add(trainMesh);
          pickables.push(trainMesh);
          const lifted = path.map((p) => [p[0], p[1] + 0.12, p[2]] as Vec3);
          vehicles.push(makeVehicle(trainMesh, lifted, 6.5, (rIdx * 0.27) % 1));
          totalTrains += 1;
        }
      });
    }

    // 국가 간 비행 항로 (공항 ↔ 공항) & 비행기
    world.flightRoutes.forEach((route, fIdx) => {
      const s = art.flightAnchors.get(route.sourceId) ?? route.start;
      const e = art.flightAnchors.get(route.targetId) ?? route.end;
      const dist = Math.hypot(e[0] - s[0], e[2] - s[2]);
      const arcH = Math.min(30, Math.max(12, dist * 0.16));
      const isSel = selectedRoute?.id === route.id;
      const colorHex = ROUTE_COLORS[route.kind] ?? '#2b82b8';
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 32; i += 1) {
        const t = i / 32;
        pts.push(
          new THREE.Vector3(
            s[0] + (e[0] - s[0]) * t,
            s[1] + (e[1] - s[1]) * t + Math.sin(t * Math.PI) * arcH,
            s[2] + (e[2] - s[2]) * t,
          ),
        );
      }
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineDashedMaterial({
          color: colorHex,
          dashSize: 2.4,
          gapSize: 2.0,
          transparent: true,
          opacity: isSel ? 0.95 : level === 'world' ? 0.42 : 0.14,
          depthWrite: false,
        }),
      );
      line.computeLineDistances();
      overlayGroup.add(line);

      if (fIdx < MAX_ANIMATED_PLANES) {
        const plane = createLowPolyAirplaneMesh(colorHex);
        plane.scale.setScalar(1.5);
        plane.userData = { pickType: 'route', route };
        overlayGroup.add(plane);
        pickables.push(plane);
        vehicles.push(makeVehicle(plane, [s, e], 16, (fIdx * 0.37) % 1, arcH));
      }
    });

    overlayGroup.updateMatrixWorld(true);
    refs.pickables = pickables;
    refs.vehicles = vehicles;
    refs.labelAnchors = labelAnchors;
  }, [
    world,
    terrainPlan,
    kenneyPack,
    biomeTheme,
    activeCountryKey,
    activeCityId,
    activeCity,
    selectedNodeKey,
    selectedRoute,
    selectedLibrary,
    level,
  ]);

  // 5. 탐색 단계/선택 변경 시 연속 공간에서 카메라만 부드럽게 비행 이동
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    if (level === 'city' && activeCity) {
      const selBuilding = selectedNodeKey ? world.buildingByKey.get(selectedNodeKey) : null;
      if (selBuilding && selBuilding.cityId === activeCity.id) {
        refs.camTargetGoal = new THREE.Vector3(selBuilding.worldX, 1.5, selBuilding.worldZ);
        refs.camPosGoal = new THREE.Vector3(selBuilding.worldX + 16, 18, selBuilding.worldZ + 20);
      } else {
        const d = Math.max(26, activeCity.radius * 1.45);
        refs.camTargetGoal = new THREE.Vector3(activeCity.worldX, 1.0, activeCity.worldZ);
        refs.camPosGoal = new THREE.Vector3(activeCity.worldX + d * 0.5, d * 0.7, activeCity.worldZ + d * 0.82);
      }
    } else if (level === 'country' && activeCountry) {
      const d = Math.max(50, activeCountry.radius * 1.5);
      refs.camTargetGoal = new THREE.Vector3(activeCountry.x, 1.5, activeCountry.z);
      refs.camPosGoal = new THREE.Vector3(activeCountry.x + d * 0.32, d * 0.74, activeCountry.z + d * 0.88);
    } else {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const c of world.countries) {
        minX = Math.min(minX, c.x - c.radius);
        maxX = Math.max(maxX, c.x + c.radius);
        minZ = Math.min(minZ, c.z - c.radius);
        maxZ = Math.max(maxZ, c.z + c.radius);
      }
      const centerX = Number.isFinite(minX) ? (minX + maxX) / 2 : 0;
      const centerZ = Number.isFinite(minZ) ? (minZ + maxZ) / 2 : 0;
      const span = Number.isFinite(minX) ? Math.max(maxX - minX, maxZ - minZ) * 0.55 : 60;
      const d = Math.min(440, Math.max(80, span * 1.38));
      refs.camTargetGoal = new THREE.Vector3(centerX, 0, centerZ);
      refs.camPosGoal = new THREE.Vector3(centerX, d * 0.72, centerZ + d * 0.8);
    }
  }, [level, activeCountry, activeCity, selectedNodeKey, world, biomeTheme, quality]);

  const goBack = () => {
    setSelectedRoute(null);
    setSelectedLibrary(null);
    if (level === 'city') {
      setLevel('country');
      setActiveCityId(null);
    } else if (level === 'country') {
      setLevel('world');
      setActiveCountryKey(null);
    }
  };

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full touch-none" />

      {/* 상단 탐색 경로(Breadcrumb) 및 교통 제어 오버레이 */}
      <div className="absolute left-3 top-3 z-20 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-900/15 bg-white/88 px-2.5 py-1.5 text-xs text-slate-800 shadow-md backdrop-blur">
        {onBackToSolarSystem && (
          <>
            <button
              type="button"
              onClick={onBackToSolarSystem}
              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-1 font-medium text-sky-200 hover:bg-slate-800 cursor-pointer"
              title="전체 프로젝트 태양계로 복귀"
            >
              <Orbit className="h-3.5 w-3.5" /> 태양계
            </button>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          </>
        )}
        {level !== 'world' && (
          <button
            type="button"
            onClick={goBack}
            className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> 상위
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setLevel('world');
            setActiveCountryKey(null);
            setActiveCityId(null);
            setSelectedRoute(null);
            setSelectedLibrary(null);
          }}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium cursor-pointer ${
            level === 'world' ? 'bg-sky-600 text-white' : 'hover:bg-slate-100 text-slate-700'
          }`}
        >
          <Globe className="h-3.5 w-3.5" /> 세계 지도
        </button>

        {activeCountry && (
          <>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            <button
              type="button"
              onClick={() => {
                setLevel('country');
                setActiveCityId(null);
                setSelectedRoute(null);
                setSelectedLibrary(null);
              }}
              className={`rounded-md px-2 py-1 font-medium cursor-pointer ${
                level === 'country' ? 'bg-sky-600 text-white' : 'hover:bg-slate-100 text-slate-700'
              }`}
            >
              {activeCountry.name}
            </button>
          </>
        )}

        {activeCity && (
          <>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            <span className="rounded-md bg-sky-600 px-2 py-1 font-medium text-white">
              {activeCity.name}
            </span>
          </>
        )}

        <span className="mx-1 h-4 w-px bg-slate-300" />

        <button
          type="button"
          onClick={() => setAnimateTraffic((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium cursor-pointer ${
            animateTraffic
              ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
          title="정적 코드 관계 교통수단 애니메이션 전환"
        >
          {animateTraffic ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          교통 {animateTraffic ? '이동 중' : '정지'}
        </button>

        {onRegenerateWorld && (
          <button
            type="button"
            disabled={isRegenerating}
            onClick={() => {
              if (
                window.confirm(
                  '현재 보존된 도시 배치를 새 시드로 완전히 재생성할까요? (일반 재분석에서는 기존 도시가 유지·성장합니다)',
                )
              ) {
                onRegenerateWorld();
              }
            }}
            className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-1 font-medium text-amber-900 hover:bg-amber-200 disabled:opacity-50 cursor-pointer"
            title="명시적 전체 세계 재생성"
          >
            <RefreshCw className={`h-3 w-3 ${isRegenerating ? 'animate-spin' : ''}`} />
            세계 재생성
          </button>
        )}
      </div>

      {/* 국가 보기에서 타 국가 연결 항공편 빠른 이동 바 */}
      {level === 'country' && activeCountry && externalCountryFlights.length > 0 && (
        <div className="absolute right-3 top-3 z-20 max-w-xs rounded-xl border border-slate-900/15 bg-white/88 p-2.5 text-xs text-slate-800 shadow-md backdrop-blur">
          <div className="mb-1.5 flex items-center gap-1 font-semibold text-slate-700">
            <Plane className="h-3.5 w-3.5 text-sky-600" /> 연결된 외부 국가 ({externalCountryFlights.length})
          </div>
          <div className="flex flex-wrap gap-1">
            {externalCountryFlights.slice(0, 6).map((f) => {
              const targetKey = f.sourceId === activeCountry.key ? f.targetId : f.sourceId;
              const targetLabel = f.sourceId === activeCountry.key ? f.targetLabel : f.sourceLabel;
              const arrow = f.sourceId === activeCountry.key ? '→' : '←';
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setActiveCountryKey(targetKey);
                    setActiveCityId(null);
                  }}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] hover:border-sky-400 hover:bg-sky-50 cursor-pointer"
                >
                  {arrow} {targetLabel} ({f.weight})
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 3D 좌표 투영 LOD 라벨 */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {labels.map((lbl) => (
          <div
            key={lbl.id}
            style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -100%)` }}
            className={`absolute whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] shadow-md backdrop-blur-sm ${
              lbl.kind === 'library'
                ? 'z-20 border border-sky-400/60 bg-sky-950/90 font-semibold text-sky-100'
                : lbl.highlighted
                  ? 'z-20 border border-amber-400 bg-slate-950/95 font-semibold text-amber-200'
                  : lbl.kind === 'country' || lbl.kind === 'city'
                    ? 'z-10 border border-white/15 bg-slate-950/82 font-semibold text-slate-100'
                    : 'bg-slate-950/75 text-slate-200'
            }`}
          >
            <span>{lbl.text}</span>
            {lbl.sub && <span className="ml-1.5 text-[10px] opacity-75">{lbl.sub}</span>}
          </div>
        ))}
      </div>

      {/* 도시 내 LLM 위키 도서관 선택 패널 */}
      {selectedLibrary && (
        <div className="absolute bottom-14 right-3 z-30 w-80 max-w-[calc(100%-1.5rem)] rounded-xl border border-slate-900/15 bg-white/95 p-3.5 text-slate-800 shadow-xl backdrop-blur">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-bold text-sky-800">
                <BookOpen className="h-4 w-4" /> {selectedLibrary.cityName} 모듈 도서관 (LLM 위키)
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                이 도시의 모듈 개요·아키텍처·데이터 흐름 위키 문서
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedLibrary(null)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {selectedLibrary.hasWiki ? (
            <div className="mt-2.5 space-y-1.5">
              {selectedLibrary.wikiPages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenWikiPage(p.slug)}
                  className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-left text-xs hover:border-sky-400 hover:bg-sky-50 cursor-pointer"
                >
                  <span className="truncate font-medium text-slate-800">{p.title}</span>
                  <span className="ml-2 shrink-0 text-[10px] text-slate-500">{p.category}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-center">
              <p className="text-xs font-medium text-slate-600">
                아직 이 모듈에 작성된 LLM 위키 문서가 없습니다.
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                임의 내용은 자동 생성하지 않으며, 직접 또는 MCP를 통해 작성할 수 있습니다.
              </p>
              <button
                type="button"
                onClick={() => onStartNewWiki(selectedLibrary.countryKey)}
                className="mt-2.5 inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> 이 모듈 위키 작성
              </button>
            </div>
          )}
        </div>
      )}

      {/* 교통 경로(비행기/기차/버스) 선택 상세 카드 */}
      {selectedRoute && (
        <div className="absolute bottom-14 left-3 z-30 w-80 max-w-[calc(100%-1.5rem)] rounded-xl border border-slate-900/15 bg-white/95 p-3 text-xs text-slate-800 shadow-xl backdrop-blur">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
              {selectedRoute.mode === 'airplane' ? (
                <Plane className="h-3.5 w-3.5 text-sky-600" />
              ) : selectedRoute.mode === 'train' ? (
                <TrainFront className="h-3.5 w-3.5 text-amber-600" />
              ) : (
                <Bus className="h-3.5 w-3.5 text-emerald-600" />
              )}
              {selectedRoute.mode === 'airplane'
                ? '국가 간 항공 의존성'
                : selectedRoute.mode === 'train'
                  ? '도시 간 철도 의존성'
                  : '파일 간 버스 의존성'}
            </span>
            <button
              type="button"
              onClick={() => setSelectedRoute(null)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-slate-700">
            {selectedRoute.sourceLabel} → {selectedRoute.targetLabel}
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
              {selectedRoute.kind}
            </span>
            <span>집계 관계 {selectedRoute.weight}건</span>
          </div>
          <p className="mt-1.5 rounded bg-sky-50 px-2 py-1 text-[10px] text-sky-800">
            정적 코드 분석으로 확인된 관계 방향입니다 (런타임 호출 발생을 의미하지 않음).
          </p>
        </div>
      )}

      {/* 하단 간결 안내 바 */}
      <div className="pointer-events-none absolute bottom-3 left-3 hidden flex-wrap items-center gap-3 rounded-lg border border-slate-900/15 bg-white/85 px-3 py-1.5 text-[11px] text-slate-700 shadow-sm backdrop-blur sm:flex">
        <span>
          {level === 'world'
            ? '연속 세계 지도 · 국가 섬 클릭 시 부드럽게 확대'
            : level === 'country'
              ? '도시 클릭 시 도로망으로 확대 · 인접 도시와 철도/기차 실시간 연결'
              : '건물 클릭: 코드 상세 · 도서관: LLM 위키 · 버스: 직교 도로 주행'}
        </span>
        <span className="text-slate-400">|</span>
        <span className="text-slate-500">현재 단계 경로 {activeRoutesCount}개 (정적 분석 기준)</span>
      </div>
    </div>
  );
};
