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
  addLowPolyTree,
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
  addAlpineMountainRange,
  addIslandBridge,
  createDaytimeSkySystem,
  createShimmeringOcean,
  resolveWorldBiomeTheme,
} from './world-environment';
import {
  createKenneyAmbientShopInstance,
  createKenneyBuildingInstance,
  createKenneyCottageInstance,
  createKenneyLandmarkPropInstance,
  createKenneyLibraryInstance,
  createKenneyParasolInstance,
  createKenneyTreeInstance,
  createKenneyYardPropInstance,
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

interface AnimatedVehicle {
  mesh: THREE.Group;
  route: TransportRoute;
  phase: number;
  speed: number;
  arcHeight: number;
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

/** 웨이포인트 폴리라인 위 t ∈ [0, 1] 위치와 진행 방향 좌표 샘플링 */
function samplePolyline(
  pts: Array<[number, number, number]>,
  t: number,
  arcHeight: number,
  out: THREE.Vector3,
): void {
  if (pts.length === 0) {
    out.set(0, 0, 0);
    return;
  }
  if (pts.length === 1) {
    out.set(pts[0]![0], pts[0]![1], pts[0]![2]);
    return;
  }

  let totalLen = 0;
  const segLens: number[] = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    segLens.push(len);
    totalLen += len;
  }

  if (totalLen < 0.001) {
    out.set(pts[0]![0], pts[0]![1], pts[0]![2]);
    return;
  }

  let target = Math.max(0, Math.min(1, t)) * totalLen;
  for (let i = 0; i < segLens.length; i += 1) {
    const segLen = segLens[i]!;
    if (target <= segLen || i === segLens.length - 1) {
      const frac = segLen > 0.0001 ? Math.max(0, Math.min(1, target / segLen)) : 0;
      const a = pts[i]!;
      const b = pts[i + 1]!;
      out.set(
        a[0] + (b[0] - a[0]) * frac,
        a[1] + (b[1] - a[1]) * frac + Math.sin(t * Math.PI) * arcHeight,
        a[2] + (b[2] - a[2]) * frac,
      );
      return;
    }
    target -= segLen;
  }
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
    worldGroup: THREE.Group;
    pickables: THREE.Object3D[];
    vehicles: AnimatedVehicle[];
    labelAnchors: Array<{
      id: string;
      text: string;
      sub?: string;
      pos: THREE.Vector3;
      kind: 'country' | 'city' | 'building' | 'library';
      countryKey: string;
      cityId?: string;
      highlighted: boolean;
    }>;
    camTargetGoal: THREE.Vector3 | null;
    camPosGoal: THREE.Vector3 | null;
  } | null>(null);

  // 1. 행성 바이옴 맞춤형 하늘 돔·구름·행성 고리 + 물결 바다 + 연속 세계 WebGL 씬 초기화
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const skyColor = new THREE.Color(biomeTheme.fogColor);
    const scene = new THREE.Scene();
    scene.background = skyColor;
    scene.fog = new THREE.FogExp2(biomeTheme.fogColor, 0.00115);

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;
    const camera = new THREE.PerspectiveCamera(44, width / height, 0.5, 2200);
    camera.position.set(0, 120, 150);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.minPolarAngle = 0.22;
    controls.minDistance = 10;
    controls.maxDistance = 520;

    scene.add(new THREE.AmbientLight(biomeTheme.ambientColor, biomeTheme.ambientIntensity));
    scene.add(new THREE.HemisphereLight(biomeTheme.hemiSky, biomeTheme.hemiGround, 0.72));
    // 오후 4시 골든아워 사선 조명: 건물 사이로 길고 입체적인 그림자 형성
    const sun = new THREE.DirectionalLight(biomeTheme.sunColor, biomeTheme.sunIntensity * 1.06);
    sun.position.set(148, 86, 112);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.camera.left = -190;
    sun.shadow.camera.right = 190;
    sun.shadow.camera.top = 190;
    sun.shadow.camera.bottom = -190;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 480;
    scene.add(sun);

    // 행성 바이옴 맞춤형 하늘 돔 + 뭉게구름 + (고리 행성일 때 하늘 고리) + 반짝이는 바다 셰이더
    const skySystem = createDaytimeSkySystem(biomeTheme);
    scene.add(skySystem.group);

    const oceanHandle = createShimmeringOcean(biomeTheme);
    scene.add(oceanHandle.mesh);

    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      worldGroup,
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

    const onPointerMove = (e: PointerEvent) => {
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
        const cityId = String(hit.cityId);
        const countryKey = String(hit.countryKey);
        setSelectedRoute(null);
        setSelectedLibrary(null);
        setActiveCountryKey(countryKey);
        setActiveCityId(cityId);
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
        const route = hit.route as TransportRoute;
        setSelectedLibrary(null);
        setSelectedRoute(route);
      } else if (hit.pickType === 'city') {
        const cityId = String(hit.cityId);
        const countryKey = String(hit.countryKey);
        setSelectedRoute(null);
        setSelectedLibrary(null);
        setActiveCountryKey(countryKey);
        setActiveCityId(cityId);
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

      skySystem.update(dt);
      oceanHandle.update(elapsedSec);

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

      // 비행기(세계) + 기차(도시 간 철도) + 버스(도시 내 직교 도로) 연속 주행
      if (stateRef.current.animateTraffic && refs.vehicles.length > 0) {
        for (const v of refs.vehicles) {
          v.phase = (v.phase + dt * v.speed) % 1;
          const t = v.phase;
          const nt = Math.min(0.999, t + 0.015);
          samplePolyline(v.route.waypoints, t, v.arcHeight, tmpPos);
          samplePolyline(v.route.waypoints, nt, v.arcHeight, tmpNext);
          v.mesh.position.copy(tmpPos);
          if (tmpPos.distanceToSquared(tmpNext) > 0.0001) {
            v.mesh.lookAt(tmpNext);
          }
        }
      }

      controls.update();
      renderer.render(scene, camera);

      // 5프레임마다 카메라 거리 & 현재 레벨 기반 LOD 라벨 투영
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
              if (anchor.kind === 'country' && anchor.countryKey !== cKey) return dist < 240;
              if (anchor.kind === 'city' && anchor.countryKey === cKey) return true;
              return false;
            }
            // city level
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

          // 2D 화면 좌표 겹침 방지 (중요/선택 라벨 우선 유지, 나머지 겹치는 라벨 자동 스킵)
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
      disposeGroup(skySystem.group);
      disposeGroup(oceanHandle.mesh);
      controls.dispose();
      renderer.dispose();
      sceneRefs.current = null;
    };
  }, [biomeTheme]);

  // 2. 하나의 연속된 전체 로우폴리 세계(모든 국가 + 모든 도시 + 직교 도로망 + 철도 + 항공 + 버스) 구축
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    const { worldGroup } = refs;
    while (worldGroup.children.length > 0) {
      const child = worldGroup.children.pop()!;
      worldGroup.remove(child);
      disposeGroup(child);
    }

    const pickables: THREE.Object3D[] = [];
    const vehicles: AnimatedVehicle[] = [];
    const labelAnchors: typeof refs.labelAnchors = [];
    const batch = new LowPolyBatch();

    let totalTrainVehicles = 0;
    let totalBusVehicles = 0;

    // 선택된 건물과 연결된 건물 집합 계산
    const connectedBuildings = new Set<string>();
    if (selectedNodeKey && activeCity) {
      for (const r of activeCity.busRoutes) {
        if (r.sourceId === selectedNodeKey) connectedBuildings.add(r.targetId);
        if (r.targetId === selectedNodeKey) connectedBuildings.add(r.sourceId);
      }
    }

    for (const country of world.countries) {
      // 자연스러운 다엽 대륙 지형 (단순 원형 섬 대신 주 대륙 + 보조 반도/언덕 로브)
      const seedVal = country.seed ?? Math.abs(Math.round(country.x * 13 + country.z * 7));
      const lobes: Array<{ dx: number; dz: number; r: number }> = [
        { dx: 0, dz: 0, r: country.radius },
        {
          dx: Math.cos(seedVal) * country.radius * 0.36,
          dz: Math.sin(seedVal) * country.radius * 0.36,
          r: country.radius * 0.68,
        },
        {
          dx: Math.cos(seedVal + 2.2) * country.radius * 0.38,
          dz: Math.sin(seedVal + 2.2) * country.radius * 0.38,
          r: country.radius * 0.62,
        },
      ];

      lobes.forEach((lobe, lIdx) => {
        // 행성 바이옴 색상과 통일된 해안 석축 방파제 + 산책로 해안선 + 로우폴리 대륙 지반
        const seawall = new THREE.Mesh(
          new THREE.CylinderGeometry(lobe.r * 1.055, lobe.r * 1.11, 0.72, 14),
          new THREE.MeshStandardMaterial({ color: biomeTheme.seawallColor, roughness: 0.88, flatShading: true }),
        );
        seawall.position.set(country.x + lobe.dx, -0.26, country.z + lobe.dz);
        seawall.rotation.y = seedVal * 0.3 + lIdx;
        seawall.receiveShadow = true;
        worldGroup.add(seawall);

        const shore = new THREE.Mesh(
          new THREE.CylinderGeometry(lobe.r * 1.025, lobe.r * 1.05, 0.48, 14),
          new THREE.MeshStandardMaterial({ color: biomeTheme.shoreColor, roughness: 0.9, flatShading: true }),
        );
        shore.position.set(country.x + lobe.dx, -0.05, country.z + lobe.dz);
        shore.rotation.y = seedVal * 0.3 + lIdx;
        shore.receiveShadow = true;
        worldGroup.add(shore);

        const landColor = new THREE.Color(biomeTheme.groundTint).lerp(new THREE.Color(country.groundColor), 0.25);
        const land = new THREE.Mesh(
          new THREE.CylinderGeometry(lobe.r, lobe.r * 1.02, 0.45, 14),
          new THREE.MeshStandardMaterial({ color: landColor, roughness: 0.86, flatShading: true }),
        );
        land.position.set(country.x + lobe.dx, 0.08, country.z + lobe.dz);
        land.rotation.y = seedVal * 0.3 + lIdx;
        land.receiveShadow = true;
        land.userData = { pickType: 'country', countryKey: country.key };
        worldGroup.add(land);
        pickables.push(land);
      });

      // 행성 바이옴 컨셉의 알파인 산맥 / 크리스탈 첨탑 + 자연 숲 군락
      addAlpineMountainRange(batch, country.x, country.z, country.radius, seedVal, biomeTheme);

      // 해안가 나무 부두(Pier) + 돛단배 (산맥 반대편 해안선에 배치)
      const pierAngle = ((seedVal % 360) * Math.PI) / 180 + Math.PI;
      addCoastalPierAndBoat(
        batch,
        country.x + Math.cos(pierAngle) * (country.radius * 0.99),
        0.18,
        country.z + Math.sin(pierAngle) * (country.radius * 0.99),
        Math.atan2(Math.cos(pierAngle), Math.sin(pierAngle)),
      );

      // 타 국가와 비행 항로가 연결된 국가는 외곽에 미니 공항 활주로 + 관제탑 배치
      const hasFlights = world.flightRoutes.some(
        (fr) => fr.sourceId === country.key || fr.targetId === country.key,
      );
      if (hasFlights && country.radius >= 16) {
        const airAngle = pierAngle + Math.PI * 0.48;
        const airDist = country.radius * 0.76;
        addCountryAirstrip(
          batch,
          country.x + Math.cos(airAngle) * airDist,
          0.34,
          country.z + Math.sin(airAngle) * airDist,
          airAngle + Math.PI / 2,
        );
      }

      const treeRing = Math.min(20, Math.max(8, Math.floor(country.radius * 0.36)));
      for (let t = 0; t < treeRing; t += 1) {
        const a = (t / treeRing) * Math.PI * 2 + country.x * 0.03;
        const r = country.radius * 0.9;
        const tx = country.x + Math.cos(a) * r;
        const tz = country.z + Math.sin(a) * r;
        if (kenneyPack) {
          // 섬 외곽에 바이옴별 실제 .glb 나무·바위·풍차/태양광 프롭을 조화롭게 배치
          if (t % 7 === 0) {
            const prop = createKenneyLandmarkPropInstance(kenneyPack, tx, 0.32, tz, seedVal + t, 'infra');
            if (prop) worldGroup.add(prop);
          } else if (t % 5 === 0) {
            const rock = createKenneyLandmarkPropInstance(kenneyPack, tx, 0.28, tz, seedVal + t, 'rock');
            if (rock) worldGroup.add(rock);
          } else {
            const glbTree = createKenneyTreeInstance(kenneyPack, tx, 0.3, tz, seedVal + t, 1.15, biomeTheme.archetype);
            if (glbTree) worldGroup.add(glbTree);
          }
        } else {
          addLowPolyTree(batch, tx, 0.3, tz, 1.25, t);
        }
      }

      labelAnchors.push({
        id: country.key,
        text: country.name,
        sub: `도시 ${country.cities.length} · 파일 ${country.fileCount}`,
        pos: new THREE.Vector3(country.x, 8.5, country.z),
        kind: 'country',
        countryKey: country.key,
        highlighted: selectedNodeKey === country.key,
      });

      // 국가 내부의 모든 도시를 실제 좌표에 연속 렌더링
      for (const city of country.cities) {
        const isCurrentCity = activeCityId === city.id;

        if (city.roadTiles && city.roadTiles.length > 0) {
          // --- MiniPoly 실제 유기적 도로망 타일(arterial / collector / local) + 장식 타일 렌더링 ---
          const roadSet = new Set(city.roadTiles.map((rt) => `${rt.x},${rt.z}`));

          // 도시 클릭 진입용 투명 영역 패드
          const cityHit = new THREE.Mesh(
            new THREE.CylinderGeometry(city.radius * 0.92, city.radius * 0.95, 0.18, 10),
            new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
          );
          cityHit.position.set(city.worldX, 0.33, city.worldZ);
          cityHit.userData = { pickType: 'city', cityId: city.id, countryKey: country.key };
          worldGroup.add(cityHit);
          pickables.push(cityHit);

          for (const rt of city.roadTiles) {
            const rx = city.worldX + rt.x * WORLD_TILE_SCALE;
            const rz = city.worldZ + rt.z * WORLD_TILE_SCALE;
            const hasE = roadSet.has(`${rt.x + 1},${rt.z}`);
            const hasW = roadSet.has(`${rt.x - 1},${rt.z}`);
            const hasN = roadSet.has(`${rt.x},${rt.z - 1}`);
            const hasS = roadSet.has(`${rt.x},${rt.z + 1}`);

            // 보도 기단
            batch.addBox(rx, 0.34, rz, WORLD_TILE_SCALE + 0.18, 0.14, WORLD_TILE_SCALE + 0.18, '#dcd5c5');

            // 역할별 도로 폭 & 색상 (arterial 간선 > collector 집산 > local 국지)
            const roadW = rt.role === 'arterial' ? 2.15 : rt.role === 'collector' ? 1.65 : 1.25;
            const roadColor = rt.role === 'arterial' ? '#49525c' : rt.role === 'collector' ? '#58626d' : '#66707a';

            // 교차점 코어
            batch.addBox(rx, 0.43, rz, roadW, 0.06, roadW, roadColor);
            // 인접 도로 방향 암 연결
            if (hasE) batch.addBox(rx + WORLD_TILE_SCALE * 0.25, 0.43, rz, WORLD_TILE_SCALE * 0.52, 0.06, roadW, roadColor);
            if (hasW) batch.addBox(rx - WORLD_TILE_SCALE * 0.25, 0.43, rz, WORLD_TILE_SCALE * 0.52, 0.06, roadW, roadColor);
            if (hasS) batch.addBox(rx, 0.43, rz + WORLD_TILE_SCALE * 0.25, roadW, 0.06, WORLD_TILE_SCALE * 0.52, roadColor);
            if (hasN) batch.addBox(rx, 0.43, rz - WORLD_TILE_SCALE * 0.25, roadW, 0.06, WORLD_TILE_SCALE * 0.52, roadColor);

            // 간선/집산도로 중앙선, 교차로 횡단보도 및 가로등 배치
            const neighborCount = (hasE ? 1 : 0) + (hasW ? 1 : 0) + (hasN ? 1 : 0) + (hasS ? 1 : 0);
            if (rt.role !== 'local') {
              if ((hasE || hasW) && !(hasN || hasS)) {
                batch.addBox(rx, 0.47, rz, 1.1, 0.02, 0.1, '#f4efe2');
                if ((rt.x + rt.z) % 2 === 0) {
                  addStreetLamp(batch, rx, 0.41, rz + (roadW * 0.5 + 0.34));
                }
              } else if ((hasN || hasS) && !(hasE || hasW)) {
                batch.addBox(rx, 0.47, rz, 0.1, 0.02, 1.1, '#f4efe2');
                if ((rt.x + rt.z) % 2 === 0) {
                  addStreetLamp(batch, rx + (roadW * 0.5 + 0.34), 0.41, rz);
                }
              }
              if (neighborCount >= 3) {
                for (let stripe = -1; stripe <= 1; stripe += 1) {
                  if (hasS) batch.addBox(rx + stripe * 0.34, 0.475, rz + 1.18, 0.16, 0.02, 0.38, '#f8fafc');
                  if (hasE) batch.addBox(rx + 1.18, 0.475, rz + stripe * 0.34, 0.38, 0.02, 0.16, '#f8fafc');
                }
              }
            }
          }

          // 인접 도로 방향(yaw) 계산 헬퍼 -> 모든 주택·상가가 자기 앞 도로를 바라보게 정렬!
          const findRoadFacingYaw = (tx: number, tz: number, fallbackSeed: number): number => {
            const dirs: Array<[number, number]> = [
              [0, 1],
              [0, -1],
              [1, 0],
              [-1, 0],
            ];
            for (const [ox, oz] of dirs) {
              if (roadSet.has(`${tx + ox},${tz + oz}`)) {
                return Math.atan2(ox, oz);
              }
            }
            return (Math.abs(fallbackSeed) % 4) * (Math.PI / 2);
          };

          // MiniPoly zoneAndLandscape 장식(공원, 광장, 숲, 정원, 소형 주거 주택)
          const occupiedTiles = new Set<string>(roadSet);
          occupiedTiles.add(
            `${Math.round(city.library.x / WORLD_TILE_SCALE)},${Math.round(city.library.z / WORLD_TILE_SCALE)}`,
          );
          for (const b of city.buildings) {
            occupiedTiles.add(`${Math.round(b.x / WORLD_TILE_SCALE)},${Math.round(b.z / WORLD_TILE_SCALE)}`);
          }

          for (const dec of city.decorations ?? []) {
            occupiedTiles.add(`${dec.x},${dec.z}`);
            const dx = city.worldX + dec.x * WORLD_TILE_SCALE;
            const dz = city.worldZ + dec.z * WORLD_TILE_SCALE;
            const dSeed = Math.abs(dec.x * 31 + dec.z * 17);
            if (dec.kind === 'park') {
              addMiniPolyPark(batch, dx, 0.34, dz, dSeed);
              if (kenneyPack) {
                const parasol = createKenneyParasolInstance(kenneyPack, dx + 1.05, 0.52, dz - 0.95, dSeed);
                if (parasol) worldGroup.add(parasol);
              }
            } else if (dec.kind === 'plaza') {
              batch.addBox(dx, 0.36, dz, WORLD_TILE_SCALE * 0.86, 0.12, WORLD_TILE_SCALE * 0.86, '#e5dcc8');
              batch.addCylinder(dx, 0.46, dz, 0.65, 0.14, 0.65, '#48b8d0');
              if (kenneyPack) {
                const parasol = createKenneyParasolInstance(kenneyPack, dx - 1.0, 0.44, dz + 0.9, dSeed);
                if (parasol) worldGroup.add(parasol);
              }
            } else if (dec.kind === 'cottage') {
              const yaw = findRoadFacingYaw(dec.x, dec.z, dSeed);
              const glbCottage = kenneyPack ? createKenneyCottageInstance(kenneyPack, dx, 0.44, dz, dSeed, yaw) : null;
              if (glbCottage) {
                batch.addBox(dx, 0.38, dz, WORLD_TILE_SCALE * 0.88, 0.1, WORLD_TILE_SCALE * 0.88, '#95be7c');
                worldGroup.add(glbCottage);
                const yardProp = createKenneyYardPropInstance(
                  kenneyPack!,
                  dx + Math.sin(yaw) * 1.15,
                  0.44,
                  dz + Math.cos(yaw) * 1.15,
                  yaw,
                  dSeed % 2 === 0 ? 'driveway' : 'stonePath',
                );
                if (yardProp) worldGroup.add(yardProp);
              } else {
                addAmbientCottage(batch, dx, 0.34, dz, dSeed);
              }
            } else if (dec.kind === 'trees') {
              const glbTree = kenneyPack
                ? createKenneyTreeInstance(kenneyPack, dx, 0.34, dz, dSeed, 1.05, biomeTheme.archetype)
                : null;
              if (glbTree) {
                worldGroup.add(glbTree);
                const flower = createKenneyLandmarkPropInstance(kenneyPack!, dx + 0.85, 0.34, dz + 0.6, dSeed, 'flower');
                if (flower) worldGroup.add(flower);
              } else {
                addLowPolyTree(batch, dx - 0.5, 0.32, dz - 0.4, 0.85, dSeed);
                addLowPolyTree(batch, dx + 0.6, 0.32, dz + 0.5, 0.72, dSeed + 1);
              }
            } else {
              batch.addBox(dx, 0.35, dz, WORLD_TILE_SCALE * 0.8, 0.08, WORLD_TILE_SCALE * 0.8, '#9ec488');
            }
          }

          // 도로변 빈 부지 밀도 채우기 (파일이 적은 도시도 꽉 찬 진짜 마을/도시처럼 보이도록 비클릭 배경 건물·주차장·주택 배치)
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
              if (dist * WORLD_TILE_SCALE > city.radius * 0.94) continue;
              seenFiller.add(key);
              fillerCandidates.push({ tx, tz, yaw: Math.atan2(-ox, -oz), dist });
            }
          }

          const maxFillers = Math.min(20, fillerCandidates.length);
          for (let fi = 0; fi < maxFillers; fi += 1) {
            const cand = fillerCandidates[fi]!;
            const fSeed = Math.abs(cand.tx * 73 + cand.tz * 41 + seedVal);
            // 약 25%는 여유 녹지로 남겨 숨 쉴 공간 확보
            if (fSeed % 4 === 0) continue;

            const fx = city.worldX + cand.tx * WORLD_TILE_SCALE;
            const fz = city.worldZ + cand.tz * WORLD_TILE_SCALE;

            if (cand.dist <= 2.3) {
              // 도심 인접 빈 부지: 소형 상가 또는 미니 주차장
              if (fSeed % 5 === 1) {
                addParkingLot(batch, fx, 0.38, fz, fSeed);
              } else if (kenneyPack) {
                batch.addBox(fx, 0.42, fz, WORLD_TILE_SCALE * 0.88, 0.1, WORLD_TILE_SCALE * 0.88, '#dad2c2');
                const shop = createKenneyAmbientShopInstance(kenneyPack, fx, 0.48, fz, fSeed, cand.yaw);
                if (shop) worldGroup.add(shop);
              }
            } else if (kenneyPack) {
              // 외곽 도로변 빈 부지: 도로를 바라보는 아담한 주거 주택 + 울타리/진입로
              batch.addBox(fx, 0.38, fz, WORLD_TILE_SCALE * 0.88, 0.1, WORLD_TILE_SCALE * 0.88, '#95be7c');
              const house = createKenneyCottageInstance(kenneyPack, fx, 0.44, fz, fSeed, cand.yaw);
              if (house) worldGroup.add(house);
              const fence = createKenneyYardPropInstance(
                kenneyPack,
                fx - Math.sin(cand.yaw) * 1.25,
                0.44,
                fz - Math.cos(cand.yaw) * 1.25,
                cand.yaw,
                'fence',
              );
              if (fence) worldGroup.add(fence);
            } else {
              addAmbientCottage(batch, fx, 0.34, fz, fSeed);
            }
          }

          // 살아있는 도시: 간선·집산도로를 천천히 순환하는 배경 미니 자동차 (최대 3대/도시)
          if (isCurrentCity || activeCountryKey === country.key) {
            const majorRoads = city.roadTiles.filter((rt) => rt.role !== 'local');
            const roadCols = new Map<number, number[]>();
            const roadRows = new Map<number, number[]>();
            for (const rt of majorRoads) {
              const col = roadCols.get(rt.x) ?? [];
              col.push(rt.z);
              roadCols.set(rt.x, col);
              const row = roadRows.get(rt.z) ?? [];
              row.push(rt.x);
              roadRows.set(rt.z, row);
            }
            const carColors = ['#e06d53', '#f2c14e', '#4ea8de', '#52b788', '#f8fafc'];
            let spawnedCars = 0;

            for (const [rxTile, zs] of roadCols.entries()) {
              if (spawnedCars >= 2) break;
              if (zs.length < 3) continue;
              const minZ = Math.min(...zs);
              const maxZ = Math.max(...zs);
              const wx = city.worldX + rxTile * WORLD_TILE_SCALE + 0.38;
              const pA: [number, number, number] = [wx, 0.49, city.worldZ + minZ * WORLD_TILE_SCALE];
              const pB: [number, number, number] = [wx, 0.49, city.worldZ + maxZ * WORLD_TILE_SCALE];
              const car = createLowPolyCarMesh(carColors[(spawnedCars + seedVal) % carColors.length]!);
              worldGroup.add(car);
              vehicles.push({
                mesh: car,
                route: {
                  id: `ambient-car-v:${city.id}:${rxTile}`,
                  mode: 'bus',
                  sourceId: city.id,
                  targetId: city.id,
                  sourceLabel: city.name,
                  targetLabel: city.name,
                  kind: 'imports',
                  weight: 1,
                  start: pA,
                  end: pB,
                  waypoints: [pA, pB, pA],
                },
                phase: (spawnedCars * 0.37) % 1,
                speed: 0.09,
                arcHeight: 0,
              });
              spawnedCars += 1;
            }

            for (const [rzTile, xs] of roadRows.entries()) {
              if (spawnedCars >= 3) break;
              if (xs.length < 3) continue;
              const minX = Math.min(...xs);
              const maxX = Math.max(...xs);
              const wz = city.worldZ + rzTile * WORLD_TILE_SCALE + 0.38;
              const pA: [number, number, number] = [city.worldX + minX * WORLD_TILE_SCALE, 0.49, wz];
              const pB: [number, number, number] = [city.worldX + maxX * WORLD_TILE_SCALE, 0.49, wz];
              const car = createLowPolyCarMesh(carColors[(spawnedCars + seedVal + 2) % carColors.length]!);
              worldGroup.add(car);
              vehicles.push({
                mesh: car,
                route: {
                  id: `ambient-car-h:${city.id}:${rzTile}`,
                  mode: 'bus',
                  sourceId: city.id,
                  targetId: city.id,
                  sourceLabel: city.name,
                  targetLabel: city.name,
                  kind: 'imports',
                  weight: 1,
                  start: pA,
                  end: pB,
                  waypoints: [pA, pB, pA],
                },
                phase: (spawnedCars * 0.41) % 1,
                speed: 0.085,
                arcHeight: 0,
              });
              spawnedCars += 1;
            }
          }
        } else {
          // 폴백: 기존 직교 블록 렌더링
          const { roadXs, roadZs, halfW, halfD } = city.streetGrid;
          const sidewalk = new THREE.Mesh(
            new THREE.BoxGeometry(halfW * 2, 0.22, halfD * 2),
            new THREE.MeshStandardMaterial({ color: '#ddd6c6', roughness: 0.92, flatShading: true }),
          );
          sidewalk.position.set(city.worldX, 0.32, city.worldZ);
          sidewalk.receiveShadow = true;
          sidewalk.userData = { pickType: 'city', cityId: city.id, countryKey: country.key };
          worldGroup.add(sidewalk);
          pickables.push(sidewalk);
          for (const rx of roadXs) batch.addBox(city.worldX + rx, 0.44, city.worldZ, 1.55, 0.05, halfD * 2, '#525a63');
          for (const rz of roadZs) batch.addBox(city.worldX, 0.445, city.worldZ + rz, halfW * 2, 0.05, 1.55, '#525a63');
        }

        // 도시 내 LLM 위키 도서관 (중앙 광장 — Kenney .glb 랜드마크 우선 적용)
        const glbLib = kenneyPack
          ? createKenneyLibraryInstance(kenneyPack, city.library.worldX, 0.56, city.library.worldZ)
          : null;
        if (glbLib) {
          batch.addBox(city.library.worldX, 0.48, city.library.worldZ, 3.8, 0.16, 3.8, '#e8dfc9');
          const libRing = new THREE.Mesh(
            new THREE.RingGeometry(1.95, 2.25, 32),
            new THREE.MeshBasicMaterial({
              color: city.library.hasWiki ? '#38bdf8' : '#94a3b8',
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0.75,
            }),
          );
          libRing.rotation.x = -Math.PI / 2;
          libRing.position.set(city.library.worldX, 0.57, city.library.worldZ);
          worldGroup.add(libRing);
          worldGroup.add(glbLib);
        } else {
          addCityWikiLibrary(batch, {
            x: city.library.worldX,
            y: 0.45,
            z: city.library.worldZ,
            hasWiki: city.library.hasWiki,
          });
        }

        // 도서관 클릭 히트박스 (현재 국가/도시에서 바로 클릭 가능)
        if (activeCountryKey === country.key || isCurrentCity) {
          const libHit = new THREE.Mesh(
            new THREE.BoxGeometry(3.0, 3.4, 2.8),
            new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
          );
          libHit.position.set(city.library.worldX, 2.0, city.library.worldZ);
          libHit.userData = { pickType: 'library', library: city.library };
          worldGroup.add(libHit);
          pickables.push(libHit);
        }

        labelAnchors.push({
          id: city.id,
          text: city.name,
          sub: `건물 ${city.buildings.length}${city.library.hasWiki ? ' · 위키' : ''}`,
          pos: new THREE.Vector3(city.worldX, 5.8, city.worldZ),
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

        // 도시 내 모든 소스코드 건물 (자기 앞 도로 entranceRoad를 정면으로 바라보게 정렬 + 접지 그림자)
        for (const b of city.buildings) {
          const isSel = selectedNodeKey === b.canonicalKey;
          const isConn = isCurrentCity && connectedBuildings.has(b.canonicalKey);

          let yaw = ((b.styleVariant % 4) * Math.PI) / 2;
          if (b.entranceRoad) {
            const bx = Math.round(b.x / WORLD_TILE_SCALE);
            const bz = Math.round(b.z / WORLD_TILE_SCALE);
            const rdx = b.entranceRoad.x - bx;
            const rdz = b.entranceRoad.z - bz;
            if (rdx !== 0 || rdz !== 0) {
              yaw = Math.atan2(rdx, rdz);
            }
          }

          const glbBldg = kenneyPack
            ? createKenneyBuildingInstance(kenneyPack, {
                x: b.worldX,
                y: 0.53,
                z: b.worldZ,
                width: b.width,
                depth: b.depth,
                height: b.height,
                variant: b.styleVariant,
                seedKey: b.canonicalKey,
                level: b.level,
                zone: b.zone,
                yaw,
              })
            : null;

          if (glbBldg) {
            // 연속 보도/잔디 대지 + 건물 밑바닥 접지 그림자(AO) 패드
            batch.addBox(
              b.worldX,
              0.46,
              b.worldZ,
              WORLD_TILE_SCALE * 0.96,
              0.12,
              WORLD_TILE_SCALE * 0.96,
              b.zone === 'residential' ? '#95be7c' : '#ded6c6',
            );
            batch.addBox(
              b.worldX,
              0.525,
              b.worldZ,
              Math.min(3.2, Math.max(b.width, b.depth) * 1.44),
              0.02,
              Math.min(3.2, Math.max(b.width, b.depth) * 1.44),
              '#4a525e',
            );
            worldGroup.add(glbBldg);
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

          if (isSel || isConn) {
            const ring = new THREE.Mesh(
              new THREE.RingGeometry(Math.max(b.width, b.depth) * 0.65, Math.max(b.width, b.depth) * 0.85, 24),
              new THREE.MeshBasicMaterial({ color: isSel ? '#0284c7' : '#f59e0b', side: THREE.DoubleSide }),
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(b.worldX, 0.54, b.worldZ);
            worldGroup.add(ring);
          }

          if (isCurrentCity || activeCountryKey === country.key) {
            const hit = new THREE.Mesh(
              new THREE.BoxGeometry(b.width + 0.3, b.height + 0.6, b.depth + 0.3),
              new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
            );
            hit.position.set(b.worldX, 0.45 + (b.height + 0.4) / 2, b.worldZ);
            hit.userData = {
              pickType: 'building',
              canonicalKey: b.canonicalKey,
              cityId: city.id,
              countryKey: country.key,
            };
            worldGroup.add(hit);
            pickables.push(hit);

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

        // 도시 내 파일 간 버스 (현재 도시 또는 현재 국가 내부에서 직교 도로 위 주행!)
        if (isCurrentCity || activeCountryKey === country.key) {
          const busLimit = isCurrentCity ? MAX_ANIMATED_BUSES : 6;
          city.busRoutes.slice(0, busLimit).forEach((route, bIdx) => {
            const isSel =
              selectedRoute?.id === route.id ||
              (selectedNodeKey !== null &&
                (route.sourceId === selectedNodeKey || route.targetId === selectedNodeKey));

            // 선택된 건물/경로와 연결된 도로 구간만 선명한 색상 라인으로 강조
            if (isSel) {
              const pts = route.waypoints.map((p) => new THREE.Vector3(p[0], 0.52, p[2]));
              const line = new THREE.Line(
                new THREE.BufferGeometry().setFromPoints(pts),
                new THREE.LineBasicMaterial({ color: ROUTE_COLORS[route.kind] ?? '#0284c7' }),
              );
              worldGroup.add(line);
            }

            if (totalBusVehicles < MAX_ANIMATED_BUSES) {
              const busMesh = createLowPolyBusMesh(ROUTE_COLORS[route.kind] ?? '#329b80');
              busMesh.scale.setScalar(0.95);
              busMesh.userData = { pickType: 'route', route };
              worldGroup.add(busMesh);
              pickables.push(busMesh);
              vehicles.push({
                mesh: busMesh,
                route,
                phase: (bIdx * 0.31) % 1,
                speed: 0.16,
                arcHeight: 0,
              });
              totalBusVehicles += 1;
            }
          });
        }
      }

      // 국가 내부 도시 간 철도 & 기차 + 도시 철도 진입점 소형 기차역 배치
      const stationedCities = new Set<string>();
      country.railRoutes.forEach((route, rIdx) => {
        const [sx, , sz] = route.start;
        const [ex, , ez] = route.end;
        const len = Math.hypot(ex - sx, ez - sz);
        if (len > 0.5) {
          const midX = (sx + ex) / 2;
          const midZ = (sz + ez) / 2;
          const yaw = Math.atan2(ex - sx, ez - sz);
          const isSel = selectedRoute?.id === route.id;

          // 출발·도착 도시 외곽 철도 진입점에 소형 기차역 1개씩 배치
          const ux = (ex - sx) / len;
          const uz = (ez - sz) / len;
          if (!stationedCities.has(route.sourceId) && len > 10) {
            stationedCities.add(route.sourceId);
            addTrainStation(batch, sx + ux * 4.5 + uz * 1.9, 0.35, sz + uz * 4.5 - ux * 1.9, yaw);
          }
          if (!stationedCities.has(route.targetId) && len > 10) {
            stationedCities.add(route.targetId);
            addTrainStation(batch, ex - ux * 4.5 - uz * 1.9, 0.35, ez - uz * 4.5 + ux * 1.9, yaw);
          }

          // 철도 자갈 노반
          const rail = new THREE.Mesh(
            new THREE.BoxGeometry(isSel ? 1.15 : 0.9, 0.1, len),
            new THREE.MeshStandardMaterial({
              color: isSel ? ROUTE_COLORS[route.kind] : '#7b6f63',
              roughness: 0.88,
            }),
          );
          rail.position.set(midX, 0.36, midZ);
          rail.rotation.y = yaw;
          rail.receiveShadow = true;
          rail.userData = { pickType: 'route', route };
          worldGroup.add(rail);
          pickables.push(rail);

          // 목재 침목 (간격 배치)
          const ties = Math.min(28, Math.floor(len / 2.2));
          for (let ti = 1; ti < ties; ti += 1) {
            const frac = ti / ties;
            batch.addBox(
              sx + (ex - sx) * frac,
              0.42,
              sz + (ez - sz) * frac,
              1.1,
              0.04,
              0.24,
              '#594a3d',
              { yaw },
            );
          }
        }

        if (totalTrainVehicles < MAX_ANIMATED_TRAINS) {
          const trainMesh = createLowPolyTrainMesh(ROUTE_COLORS[route.kind] ?? '#d98a2b');
          trainMesh.scale.setScalar(1.15);
          trainMesh.userData = { pickType: 'route', route };
          worldGroup.add(trainMesh);
          pickables.push(trainMesh);
          vehicles.push({
            mesh: trainMesh,
            route,
            phase: (rIdx * 0.27) % 1,
            speed: 0.12,
            arcHeight: 0,
          });
          totalTrainVehicles += 1;
        }
      });
    }

    // 인접 국가(섬) 간 해상 교량 (dat.city 스타일로 바다 위를 잇는 다리)
    const bridgedPairs = new Set<string>();
    let bridgeCount = 0;
    for (const route of world.flightRoutes) {
      if (bridgeCount >= 6) break;
      const cA = world.countryByKey.get(route.sourceId);
      const cB = world.countryByKey.get(route.targetId);
      if (!cA || !cB || cA.key === cB.key) continue;
      const pairKey = [cA.key, cB.key].sort().join('|');
      if (bridgedPairs.has(pairKey)) continue;
      const dx = cB.x - cA.x;
      const dz = cB.z - cA.z;
      const centerDist = Math.hypot(dx, dz);
      const waterGap = centerDist - cA.radius - cB.radius;
      if (waterGap > 3 && waterGap < 68) {
        const ux = dx / centerDist;
        const uz = dz / centerDist;
        addIslandBridge(
          batch,
          cA.x + ux * (cA.radius * 0.96),
          cA.z + uz * (cA.radius * 0.96),
          cB.x - ux * (cB.radius * 0.96),
          cB.z - uz * (cB.radius * 0.96),
        );
        bridgedPairs.add(pairKey);
        bridgeCount += 1;
      }
    }

    // 국가 간 비행 항로 & 비행기 (세계 어디서나 하늘 위로 연결성 확인 가능)
    world.flightRoutes.forEach((route, fIdx) => {
      const [sx, sy, sz] = route.start;
      const [ex, ey, ez] = route.end;
      const arcH = Math.min(22, Math.max(9, Math.hypot(ex - sx, ez - sz) * 0.14));
      const isSel = selectedRoute?.id === route.id;
      const colorHex = ROUTE_COLORS[route.kind] ?? '#2b82b8';

      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 18; i += 1) {
        const t = i / 18;
        pts.push(
          new THREE.Vector3(
            sx + (ex - sx) * t,
            sy + (ey - sy) * t + Math.sin(t * Math.PI) * arcH,
            sz + (ez - sz) * t,
          ),
        );
      }
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineDashedMaterial({
          color: colorHex,
          dashSize: 2.2,
          gapSize: 1.4,
          transparent: true,
          opacity: isSel ? 0.95 : level === 'world' ? 0.55 : 0.22,
        }),
      );
      line.computeLineDistances();
      worldGroup.add(line);

      if (fIdx < MAX_ANIMATED_PLANES) {
        const plane = createLowPolyAirplaneMesh(colorHex);
        plane.scale.setScalar(1.45);
        plane.userData = { pickType: 'route', route };
        worldGroup.add(plane);
        pickables.push(plane);
        vehicles.push({
          mesh: plane,
          route,
          phase: (fIdx * 0.37) % 1,
          speed: 0.085,
          arcHeight: arcH,
        });
      }
    });

    worldGroup.add(batch.buildGroup({ castShadow: true, receiveShadow: true }));
    refs.pickables = pickables;
    refs.vehicles = vehicles;
    refs.labelAnchors = labelAnchors;
  }, [world, biomeTheme, activeCountryKey, activeCityId, activeCity, selectedNodeKey, selectedRoute, selectedLibrary, level, kenneyPack]);

  // 3. 탐색 단계/선택 변경 시 연속 공간에서 카메라만 부드럽게 비행 이동!
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    if (level === 'city' && activeCity) {
      const selBuilding = selectedNodeKey ? world.buildingByKey.get(selectedNodeKey) : null;
      if (selBuilding && selBuilding.cityId === activeCity.id) {
        refs.camTargetGoal = new THREE.Vector3(selBuilding.worldX, 1.5, selBuilding.worldZ);
        refs.camPosGoal = new THREE.Vector3(selBuilding.worldX + 16, 18, selBuilding.worldZ + 20);
      } else {
        const d = Math.max(24, activeCity.radius * 1.35);
        refs.camTargetGoal = new THREE.Vector3(activeCity.worldX, 1.0, activeCity.worldZ);
        refs.camPosGoal = new THREE.Vector3(activeCity.worldX + d * 0.55, d * 0.72, activeCity.worldZ + d * 0.78);
      }
    } else if (level === 'country' && activeCountry) {
      const d = Math.max(46, activeCountry.radius * 1.45);
      refs.camTargetGoal = new THREE.Vector3(activeCountry.x, 1.5, activeCountry.z);
      refs.camPosGoal = new THREE.Vector3(activeCountry.x + d * 0.35, d * 0.78, activeCountry.z + d * 0.85);
    } else {
      // 모든 국가의 실제 바운딩 박스 중심을 계산해 단일·비대칭 프로젝트도 화면 정중앙에 배치!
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
      const d = Math.min(320, Math.max(78, span * 1.42));
      refs.camTargetGoal = new THREE.Vector3(centerX, 0, centerZ);
      refs.camPosGoal = new THREE.Vector3(centerX, d * 0.68, centerZ + d * 0.84);
    }
  }, [level, activeCountry, activeCity, selectedNodeKey, world, biomeTheme]);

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
