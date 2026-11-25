import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Globe,
  Pause,
  Play,
  Plus,
  Plane,
  TrainFront,
  Bus,
  X,
} from 'lucide-react';
import type { CodeEdgeKind } from '@devatlas/shared';
import {
  addCityWikiLibrary,
  addCodeBuilding,
  addLowPolyTree,
  createLowPolyAirplaneMesh,
  createLowPolyBusMesh,
  createLowPolyTrainMesh,
  LowPolyBatch,
} from './lowpoly-models';
import type {
  CityLibrary,
  CodeWorldLevel,
  CodeWorldModel,
  TransportRoute,
} from './world-model';

interface CodeWorldCanvasProps {
  world: CodeWorldModel;
  selectedNodeKey: string | null;
  onSelectNode: (key: string | null) => void;
  onOpenWikiPage: (slug: string) => void;
  onStartNewWiki: (canonicalKey: string) => void;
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
const MAX_ANIMATED_TRAINS = 18;
const MAX_ANIMATED_BUSES = 24;

function disposeGroup(obj: THREE.Object3D): void {
  obj.traverse((child) => {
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

export const CodeWorldCanvas: React.FC<CodeWorldCanvasProps> = ({
  world,
  selectedNodeKey,
  onSelectNode,
  onOpenWikiPage,
  onStartNewWiki,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [level, setLevel] = useState<CodeWorldLevel>('world');
  const [activeCountryKey, setActiveCountryKey] = useState<string | null>(null);
  const [activeCityId, setActiveCityId] = useState<string | null>(null);
  const [animateTraffic, setAnimateTraffic] = useState<boolean>(true);
  const [selectedRoute, setSelectedRoute] = useState<TransportRoute | null>(null);
  const [selectedLibrary, setSelectedLibrary] = useState<CityLibrary | null>(null);
  const [labels, setLabels] = useState<ProjectedWorldLabel[]>([]);

  const activeCountry = activeCountryKey ? world.countryByKey.get(activeCountryKey) ?? null : null;
  const activeCity = activeCityId ? world.cityById.get(activeCityId) ?? null : null;

  // 검색 결과나 위키에서 특정 코드 노드(파일/심볼/카테고리)로 점프했을 때 해당 국가/도시로 자동 이동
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

  // 현재 레벨에서 유효한 국가/도시가 사라졌을 경우 안전하게 world로 복귀
  useEffect(() => {
    if (level === 'country' && !activeCountry) {
      setLevel('world');
      setActiveCountryKey(null);
    } else if (level === 'city' && (!activeCity || !activeCountry)) {
      setLevel(activeCountry ? 'country' : 'world');
      setActiveCityId(null);
    }
  }, [level, activeCountry, activeCity]);

  const activeRoutes = useMemo(() => {
    if (level === 'world') return world.flightRoutes;
    if (level === 'country' && activeCountry) return activeCountry.railRoutes;
    if (level === 'city' && activeCity) return activeCity.busRoutes;
    return [];
  }, [level, world, activeCountry, activeCity]);

  const externalCountryFlights = useMemo(() => {
    if (!activeCountry) return [];
    return world.flightRoutes.filter(
      (r) => r.sourceId === activeCountry.key || r.targetId === activeCountry.key,
    );
  }, [activeCountry, world.flightRoutes]);

  const stateRef = useRef({
    level,
    activeCountry,
    activeCity,
    selectedNodeKey,
    animateTraffic,
    onSelectNode,
  });
  stateRef.current = {
    level,
    activeCountry,
    activeCity,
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
      highlighted: boolean;
    }>;
    camTargetGoal: THREE.Vector3 | null;
    camPosGoal: THREE.Vector3 | null;
  } | null>(null);

  // 1. MiniPoly 스타일 밝은 주간 WebGL 씬 초기화 (1회)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const skyColor = new THREE.Color('#c6e2ed');
    const scene = new THREE.Scene();
    scene.background = skyColor;
    scene.fog = new THREE.Fog(skyColor, 130, 320);

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;
    const camera = new THREE.PerspectiveCamera(44, width / height, 0.5, 600);
    camera.position.set(0, 52, 64);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.46; // MiniPoly 스타일: 지면 아래로 내려가지 않도록 제한
    controls.minPolarAngle = 0.25;
    controls.minDistance = 8;
    controls.maxDistance = 240;

    // MiniPoly 조명 구성: 따뜻한 주간 햇빛 + 초원 반사광 + 부드러운 그림자
    scene.add(new THREE.AmbientLight(0xffffff, 0.72));
    scene.add(new THREE.HemisphereLight(0xfff1d7, 0x6a8067, 0.62));
    const sun = new THREE.DirectionalLight(0xfff8e6, 1.5);
    sun.position.set(42, 64, 34);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005;
    sun.shadow.camera.left = -85;
    sun.shadow.camera.right = 85;
    sun.shadow.camera.top = 85;
    sun.shadow.camera.bottom = -85;
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 220;
    scene.add(sun);

    // 잔잔한 로우폴리 바다 평면 (바닥 격자·좌표축 없음)
    const oceanGeo = new THREE.PlaneGeometry(700, 700);
    const oceanMat = new THREE.MeshStandardMaterial({
      color: '#69aebe',
      roughness: 0.88,
      metalness: 0.04,
    });
    const ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -0.45;
    ocean.receiveShadow = true;
    scene.add(ocean);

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
      if (sceneRefs.current) {
        sceneRefs.current.camPosGoal = null;
      }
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

      if (hit.pickType === 'country') {
        const key = String(hit.countryKey);
        setSelectedRoute(null);
        setSelectedLibrary(null);
        setActiveCountryKey(key);
        setActiveCityId(null);
        setLevel('country');
        stateRef.current.onSelectNode(key);
      } else if (hit.pickType === 'city') {
        const cityId = String(hit.cityId);
        setSelectedRoute(null);
        setSelectedLibrary(null);
        setActiveCityId(cityId);
        setLevel('city');
      } else if (hit.pickType === 'building') {
        const canonicalKey = String(hit.canonicalKey);
        setSelectedRoute(null);
        setSelectedLibrary(null);
        stateRef.current.onSelectNode(canonicalKey);
      } else if (hit.pickType === 'library') {
        const lib = hit.library as CityLibrary;
        setSelectedRoute(null);
        setSelectedLibrary(lib);
      } else if (hit.pickType === 'route') {
        const route = hit.route as TransportRoute;
        setSelectedLibrary(null);
        setSelectedRoute(route);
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
    let frame = 0;
    let prevTime = performance.now();
    const tmpPos = new THREE.Vector3();
    const tmpNext = new THREE.Vector3();
    const tmpProj = new THREE.Vector3();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;

      const refs = sceneRefs.current;
      if (!refs) return;

      if (refs.camTargetGoal) {
        controls.target.lerp(refs.camTargetGoal, 0.09);
        if (controls.target.distanceTo(refs.camTargetGoal) < 0.15) {
          refs.camTargetGoal = null;
        }
      }
      if (refs.camPosGoal) {
        camera.position.lerp(refs.camPosGoal, 0.075);
        if (camera.position.distanceTo(refs.camPosGoal) < 0.35) {
          refs.camPosGoal = null;
        }
      }

      // 교통수단(비행기/기차/버스) 이동 애니메이션 (React 상태 변경 없이 Three.js 직접 업데이트)
      if (stateRef.current.animateTraffic && refs.vehicles.length > 0) {
        for (const v of refs.vehicles) {
          v.phase = (v.phase + dt * v.speed) % 1;
          const t = v.phase;
          const [sx, sy, sz] = v.route.start;
          const [ex, ey, ez] = v.route.end;
          const x = sx + (ex - sx) * t;
          const z = sz + (ez - sz) * t;
          const y = sy + (ey - sy) * t + Math.sin(t * Math.PI) * v.arcHeight;
          tmpPos.set(x, y, z);

          const nt = Math.min(0.999, t + 0.02);
          const nx = sx + (ex - sx) * nt;
          const nz = sz + (ez - sz) * nt;
          const ny = sy + (ey - sy) * nt + Math.sin(nt * Math.PI) * v.arcHeight;
          tmpNext.set(nx, ny, nz);

          v.mesh.position.copy(tmpPos);
          v.mesh.lookAt(tmpNext);
        }
      }

      controls.update();
      renderer.render(scene, camera);

      // 5프레임마다 거리(LOD) 기반 간결 라벨 투영
      frame += 1;
      if (frame % 5 === 0) {
        const w = container.clientWidth || 800;
        const h = container.clientHeight || 600;
        const camDist = camera.position.distanceTo(controls.target);
        const maxCount = camDist < 36 ? 28 : 18;

        const candidates = refs.labelAnchors
          .map((a) => ({ anchor: a, dist: camera.position.distanceTo(a.pos) }))
          .filter((item) => {
            if (item.anchor.highlighted || item.anchor.kind === 'country' || item.anchor.kind === 'library') {
              return true;
            }
            if (item.anchor.kind === 'city') return item.dist < 95;
            return item.dist < 42;
          })
          .sort((a, b) => {
            const pA = a.anchor.highlighted ? 1000 : a.anchor.kind === 'library' ? 600 : 100 - a.dist;
            const pB = b.anchor.highlighted ? 1000 : b.anchor.kind === 'library' ? 600 : 100 - b.dist;
            return pB - pA;
          })
          .slice(0, maxCount);

        const nextLabels: ProjectedWorldLabel[] = [];
        for (const { anchor } of candidates) {
          tmpProj.copy(anchor.pos).project(camera);
          if (tmpProj.z > 1) continue;
          const sx = (tmpProj.x * 0.5 + 0.5) * w;
          const sy = (-tmpProj.y * 0.5 + 0.5) * h;
          if (sx < -40 || sx > w + 40 || sy < -20 || sy > h + 20) continue;
          nextLabels.push({
            id: anchor.id,
            text: anchor.text,
            sub: anchor.sub,
            x: sx,
            y: sy,
            kind: anchor.kind,
            highlighted: anchor.highlighted,
          });
        }
        setLabels(nextLabels);
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('click', onClick);
      controls.dispose();
      renderer.dispose();
      sceneRefs.current = null;
    };
  }, []);

  // 2. 현재 탐색 단계(세계 지도 / 국가 내부 / 도시 내부)에 맞는 로우폴리 3D 씬 구성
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

    const addIslandDisc = (x: number, z: number, radius: number, groundColor: string, pickMeta?: Record<string, unknown>) => {
      // 모래 해안 기단
      const shoreGeo = new THREE.CylinderGeometry(radius * 1.04, radius * 1.12, 0.55, 10);
      const shoreMat = new THREE.MeshStandardMaterial({ color: '#d9d7b1', roughness: 0.9, flatShading: true });
      const shore = new THREE.Mesh(shoreGeo, shoreMat);
      shore.position.set(x, -0.22, z);
      shore.receiveShadow = true;
      worldGroup.add(shore);

      // 초원 지형
      const landGeo = new THREE.CylinderGeometry(radius, radius * 1.03, 0.45, 10);
      const landMat = new THREE.MeshStandardMaterial({ color: groundColor, roughness: 0.88, flatShading: true });
      const land = new THREE.Mesh(landGeo, landMat);
      land.position.set(x, 0.08, z);
      land.receiveShadow = true;
      if (pickMeta) {
        land.userData = pickMeta;
        pickables.push(land);
      }
      worldGroup.add(land);
    };

    const addRoutePathAndVehicle = (
      route: TransportRoute,
      index: number,
      maxVehicles: number,
      highlighted: boolean,
    ) => {
      const [sx, sy, sz] = route.start;
      const [ex, ey, ez] = route.end;
      const arcH = route.mode === 'airplane' ? Math.min(12, Math.max(4.5, Math.hypot(ex - sx, ez - sz) * 0.16)) : 0;
      const colorHex = ROUTE_COLORS[route.kind] ?? '#3b82f6';

      const pts: THREE.Vector3[] = [];
      const steps = route.mode === 'airplane' ? 16 : 2;
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        pts.push(
          new THREE.Vector3(
            sx + (ex - sx) * t,
            sy + (ey - sy) * t + Math.sin(t * Math.PI) * arcH,
            sz + (ez - sz) * t,
          ),
        );
      }

      if (route.mode === 'airplane') {
        const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
        const lineMat = new THREE.LineDashedMaterial({
          color: colorHex,
          dashSize: 1.2,
          gapSize: 0.7,
          transparent: true,
          opacity: highlighted ? 0.92 : 0.48,
        });
        const line = new THREE.Line(lineGeo, lineMat);
        line.computeLineDistances();
        worldGroup.add(line);
      } else {
        // 철도(기차) 또는 도시 도로(버스) 스트립
        const len = Math.hypot(ex - sx, ez - sz);
        if (len > 0.2) {
          const midX = (sx + ex) / 2;
          const midZ = (sz + ez) / 2;
          const yaw = Math.atan2(ex - sx, ez - sz);
          const stripW = route.mode === 'train' ? 0.55 : highlighted ? 0.52 : 0.36;
          const stripColor =
            route.mode === 'train'
              ? highlighted
                ? colorHex
                : '#7c6f64'
              : highlighted
                ? colorHex
                : '#737d87';
          const roadGeo = new THREE.BoxGeometry(stripW, 0.08, len);
          const roadMat = new THREE.MeshStandardMaterial({
            color: stripColor,
            roughness: 0.85,
            transparent: !highlighted,
            opacity: highlighted ? 1 : 0.72,
          });
          const road = new THREE.Mesh(roadGeo, roadMat);
          road.position.set(midX, 0.32, midZ);
          road.rotation.y = yaw;
          road.receiveShadow = true;
          road.userData = { pickType: 'route', route };
          worldGroup.add(road);
          pickables.push(road);
        }
      }

      // 교통수단 모델 (수량 제한으로 성능 유지)
      if (index < maxVehicles) {
        const mesh =
          route.mode === 'airplane'
            ? createLowPolyAirplaneMesh(colorHex)
            : route.mode === 'train'
              ? createLowPolyTrainMesh(colorHex)
              : createLowPolyBusMesh(colorHex);
        mesh.scale.setScalar(route.mode === 'airplane' ? 1.15 : route.mode === 'train' ? 1.0 : 0.85);
        mesh.userData = { pickType: 'route', route };
        const initPhase = (index * 0.37) % 1;
        const ix = sx + (ex - sx) * initPhase;
        const iz = sz + (ez - sz) * initPhase;
        const iy = sy + (ey - sy) * initPhase + Math.sin(initPhase * Math.PI) * arcH;
        mesh.position.set(ix, iy, iz);
        worldGroup.add(mesh);
        pickables.push(mesh);

        vehicles.push({
          mesh,
          route,
          phase: initPhase,
          speed: route.mode === 'airplane' ? 0.14 : route.mode === 'train' ? 0.18 : 0.24,
          arcHeight: arcH,
        });
      }
    };

    if (level === 'world') {
      // --- 1단계: 세계 지도 (국가 섬 + 축소 도시 + 비행 항로 + 비행기) ---
      let maxR = 24;
      for (const country of world.countries) {
        maxR = Math.max(maxR, Math.hypot(country.x, country.z) + country.radius);
        addIslandDisc(country.x, country.z, country.radius, country.groundColor, {
          pickType: 'country',
          countryKey: country.key,
        });

        // 국가 내부 축소 도시 실루엣 + 숲
        for (const city of country.cities) {
          const cx = country.x + city.x * 0.58;
          const cz = country.z + city.z * 0.58;
          const towerH = Math.min(3.4, 1.1 + Math.log2(city.buildings.length + 1) * 0.65);
          batch.addBox(cx, 0.32 + towerH / 2, cz, 1.8, towerH, 1.8, '#e8dcc8');
          batch.addBox(cx, 0.32 + towerH + 0.14, cz, 1.95, 0.24, 1.95, country.accentColor);
        }

        const treeCount = Math.min(10, Math.max(4, Math.floor(country.radius * 0.45)));
        for (let t = 0; t < treeCount; t += 1) {
          const angle = (t / treeCount) * Math.PI * 2 + country.x * 0.1;
          const tr = country.radius * 0.82;
          addLowPolyTree(batch, country.x + Math.cos(angle) * tr, 0.3, country.z + Math.sin(angle) * tr, 0.9, t);
        }

        labelAnchors.push({
          id: country.key,
          text: country.name,
          sub: `도시 ${country.cities.length} · 파일 ${country.fileCount}`,
          pos: new THREE.Vector3(country.x, 4.2, country.z),
          kind: 'country',
          highlighted: selectedNodeKey === country.key,
        });
      }

      world.flightRoutes.forEach((route, idx) => {
        const isSel = selectedRoute?.id === route.id;
        addRoutePathAndVehicle(route, idx, MAX_ANIMATED_PLANES, isSel);
      });

      const dist = Math.min(165, Math.max(58, maxR * 1.45));
      refs.camTargetGoal = new THREE.Vector3(0, 0, 0);
      refs.camPosGoal = new THREE.Vector3(0, dist * 0.72, dist * 0.85);
    } else if (level === 'country' && activeCountry) {
      // --- 2단계: 국가 내부 (도시 블록 + 철도 + 기차) ---
      addIslandDisc(0, 0, activeCountry.radius + 5, activeCountry.groundColor);

      // 외곽 로우폴리 숲
      const ringTrees = 18;
      for (let t = 0; t < ringTrees; t += 1) {
        const a = (t / ringTrees) * Math.PI * 2;
        const r = activeCountry.radius + 2.4;
        addLowPolyTree(batch, Math.cos(a) * r, 0.3, Math.sin(a) * r, 1.15, t);
      }

      for (const city of activeCountry.cities) {
        // 도시 대지 패드 (클릭 시 도시 내부로 진입)
        const padGeo = new THREE.CylinderGeometry(city.radius * 0.9, city.radius * 0.96, 0.28, 8);
        const padMat = new THREE.MeshStandardMaterial({
          color: '#e6decb',
          roughness: 0.9,
          flatShading: true,
        });
        const pad = new THREE.Mesh(padGeo, padMat);
        pad.position.set(city.x, 0.36, city.z);
        pad.receiveShadow = true;
        pad.userData = { pickType: 'city', cityId: city.id };
        worldGroup.add(pad);
        pickables.push(pad);

        // 도시 내부 축소 건물 배치
        const sampleBuildings = city.buildings.slice(0, 14);
        sampleBuildings.forEach((b) => {
          const bx = city.x + b.x * 0.48;
          const bz = city.z + b.z * 0.48;
          const bh = Math.max(0.7, b.height * 0.55);
          batch.addBox(bx, 0.5 + bh / 2, bz, 0.85, bh, 0.85, b.wallColor);
          batch.addBox(bx, 0.5 + bh + 0.08, bz, 0.94, 0.14, 0.94, b.roofColor);
        });

        // 도시 내 도서관 실루엣
        addCityWikiLibrary(batch, {
          x: city.x + city.library.x * 0.45,
          y: 0.5,
          z: city.z + city.library.z * 0.45,
          hasWiki: city.library.hasWiki,
        });

        labelAnchors.push({
          id: city.id,
          text: city.name,
          sub: `건물 ${city.buildings.length}${city.library.hasWiki ? ' · 위키 있음' : ''}`,
          pos: new THREE.Vector3(city.x, 3.8, city.z),
          kind: 'city',
          highlighted: false,
        });
      }

      activeCountry.railRoutes.forEach((route, idx) => {
        const isSel = selectedRoute?.id === route.id;
        addRoutePathAndVehicle(route, idx, MAX_ANIMATED_TRAINS, isSel);
      });

      const dist = Math.min(110, Math.max(36, activeCountry.radius * 1.9));
      refs.camTargetGoal = new THREE.Vector3(0, 0, 0);
      refs.camPosGoal = new THREE.Vector3(0, dist * 0.75, dist * 0.82);
    } else if (level === 'city' && activeCity && activeCountry) {
      // --- 3단계: 도시 내부 (소스코드 건물 + LLM 위키 도서관 + 도로 + 버스) ---
      const townRadius = Math.max(12, activeCity.radius + 5);
      addIslandDisc(0, 0, townRadius, activeCountry.groundColor);

      // 도시 중심 포장 대지
      const plazaGeo = new THREE.CylinderGeometry(townRadius - 2.6, townRadius - 2.2, 0.24, 12);
      const plazaMat = new THREE.MeshStandardMaterial({ color: '#e5dfd2', roughness: 0.92, flatShading: true });
      const plaza = new THREE.Mesh(plazaGeo, plazaMat);
      plaza.position.set(0, 0.34, 0);
      plaza.receiveShadow = true;
      worldGroup.add(plaza);

      // 외곽 가로수
      for (let t = 0; t < 16; t += 1) {
        const a = (t / 16) * Math.PI * 2;
        const r = townRadius - 1.4;
        addLowPolyTree(batch, Math.cos(a) * r, 0.3, Math.sin(a) * r, 1.05, t);
      }

      // 선택된 건물과 연결된 건물 집합 계산
      const connectedBuildings = new Set<string>();
      if (selectedNodeKey) {
        for (const r of activeCity.busRoutes) {
          if (r.sourceId === selectedNodeKey) connectedBuildings.add(r.targetId);
          if (r.targetId === selectedNodeKey) connectedBuildings.add(r.sourceId);
        }
      }

      // 도시 내 LLM 위키 도서관 (클릭 시 위키 패널 표시)
      addCityWikiLibrary(batch, {
        x: activeCity.library.x,
        y: 0.45,
        z: activeCity.library.z,
        hasWiki: activeCity.library.hasWiki,
      });
      const libHitGeo = new THREE.BoxGeometry(2.8, 3.2, 2.5);
      const libHitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
      const libHit = new THREE.Mesh(libHitGeo, libHitMat);
      libHit.position.set(activeCity.library.x, 1.9, activeCity.library.z);
      libHit.userData = { pickType: 'library', library: activeCity.library };
      worldGroup.add(libHit);
      pickables.push(libHit);

      labelAnchors.push({
        id: activeCity.library.id,
        text: `${activeCity.name} 위키 도서관`,
        sub: activeCity.library.hasWiki ? `문서 ${activeCity.library.wikiPages.length}개` : '미작성',
        pos: new THREE.Vector3(activeCity.library.x, 4.2, activeCity.library.z),
        kind: 'library',
        highlighted: selectedLibrary?.id === activeCity.library.id,
      });

      // 개별 소스코드 파일 건물
      let selectedBuildingPos: THREE.Vector3 | null = null;
      for (const b of activeCity.buildings) {
        const isSel = selectedNodeKey === b.canonicalKey;
        const isConn = connectedBuildings.has(b.canonicalKey);

        addCodeBuilding(batch, {
          x: b.x,
          y: 0.45,
          z: b.z,
          width: b.width,
          depth: b.depth,
          height: b.height,
          wallColor: b.wallColor,
          roofColor: b.roofColor,
          variant: b.styleVariant,
        });

        // 선택/연결 하이라이트 링
        if (isSel || isConn) {
          const ringGeo = new THREE.RingGeometry(Math.max(b.width, b.depth) * 0.65, Math.max(b.width, b.depth) * 0.85, 24);
          const ringMat = new THREE.MeshBasicMaterial({
            color: isSel ? '#0284c7' : '#f59e0b',
            side: THREE.DoubleSide,
          });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(b.x, 0.52, b.z);
          worldGroup.add(ring);
        }

        // 투명 클릭 히트박스 (InstancedMesh와 분리해 정밀 레이캐스팅)
        const hitGeo = new THREE.BoxGeometry(b.width + 0.3, b.height + 0.6, b.depth + 0.3);
        const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
        const hitMesh = new THREE.Mesh(hitGeo, hitMat);
        hitMesh.position.set(b.x, 0.45 + (b.height + 0.4) / 2, b.z);
        hitMesh.userData = { pickType: 'building', canonicalKey: b.canonicalKey };
        worldGroup.add(hitMesh);
        pickables.push(hitMesh);

        if (isSel) {
          selectedBuildingPos = new THREE.Vector3(b.x, 1.2, b.z);
        }

        labelAnchors.push({
          id: b.canonicalKey,
          text: b.name,
          sub: b.symbolCount > 0 ? `심볼 ${b.symbolCount}` : undefined,
          pos: new THREE.Vector3(b.x, b.height + 1.2, b.z),
          kind: 'building',
          highlighted: isSel || isConn,
        });
      }

      // 파일 간 도로 & 버스
      activeCity.busRoutes.forEach((route, idx) => {
        const isSel =
          selectedRoute?.id === route.id ||
          (selectedNodeKey !== null && (route.sourceId === selectedNodeKey || route.targetId === selectedNodeKey));
        addRoutePathAndVehicle(route, idx, MAX_ANIMATED_BUSES, isSel);
      });

      if (selectedBuildingPos) {
        refs.camTargetGoal = selectedBuildingPos;
      } else {
        const dist = Math.min(72, Math.max(24, townRadius * 1.55));
        refs.camTargetGoal = new THREE.Vector3(0, 0.8, 0);
        refs.camPosGoal = new THREE.Vector3(dist * 0.55, dist * 0.72, dist * 0.78);
      }
    }

    worldGroup.add(batch.buildGroup({ castShadow: true, receiveShadow: true }));
    refs.pickables = pickables;
    refs.vehicles = vehicles;
    refs.labelAnchors = labelAnchors;
  }, [world, level, activeCountry, activeCity, selectedNodeKey, selectedRoute, selectedLibrary]);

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
            className={`absolute whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] shadow-sm ${
              lbl.kind === 'library'
                ? 'z-20 border border-sky-600/50 bg-sky-900/90 font-semibold text-sky-50'
                : lbl.highlighted
                  ? 'z-20 border border-amber-500 bg-amber-50/95 font-semibold text-amber-950'
                  : lbl.kind === 'country' || lbl.kind === 'city'
                    ? 'z-10 border border-slate-900/15 bg-white/90 font-semibold text-slate-800'
                    : 'bg-slate-900/75 text-slate-100'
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
            ? '국가 섬 클릭: 내부 진입 · 비행기: 국가 간 정적 의존성'
            : level === 'country'
              ? '도시 클릭: 내부 진입 · 기차: 도시 간 정적 의존성'
              : '건물 클릭: 코드 상세 · 도서관 클릭: LLM 위키 · 버스: 파일 간 정적 관계'}
        </span>
        <span className="text-slate-400">|</span>
        <span className="text-slate-500">현재 단계 경로 {activeRoutes.length}개 (정적 분석 기준)</span>
      </div>
    </div>
  );
};
