import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CheckCircle2,
  Code2,
  ExternalLink,
  FolderPlus,
  List,
  Maximize,
  Plus,
  RefreshCw,
  Satellite,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { BottomSheet, LibraryIcon, Logo, useIsMobile } from '../../components/space/primitives';
import type { ExternalService, ExternalServiceCategory } from '@devatlas/shared';
import { api } from '../../api/client';
import {
  buildSolarSystemRenderModels,
  SERVICE_CATEGORY_META,
  type SatelliteNode,
  type SolarPlanetRenderModel,
} from '../solar-system/solar-model';
import type { StationLabelAnchor } from '../workspace/station-layer';
import { useStationStore } from '../workspace/station-store';
import { disposeMapTree, loadMapAssets, type MapAssetPack } from './map-assets';
import { buildWorldMapLayout, hexToWorld, type WorldMapLayout, mapAspectBucket } from './map-layout';
import { buildWorldMapScene, type WorldMapScene } from './map-scene';
import { createHqLayer, HQ_POSITION, type HqLayer } from './hq-layer';
import { createSceneLighting } from './scene-lighting';
import { readStoredTimeOfDayMode, TIME_OF_DAY_STORAGE_KEY, type TimeOfDayMode } from '../code-world/world-environment';

type GraphicsQuality = 'high' | 'mobile';

interface WorldMapViewProps {
  isAdmin: boolean;
  onOpenNewProject: () => void;
  onEnterCodeWorld: (projectSlug: string) => void;
  onJumpToProjectNode: (projectSlug: string, canonicalKey: string) => void;
  onOpenProjectLibrary: (projectSlug: string) => void;
  /** 작업공간: 정거장을 주인공으로 잡고, 행성 선택 카드 대신 프로젝트 고르기로 동작 */
  stationMode?: boolean;
  /** 정거장을 눌렀을 때 (태양계 → 작업공간) */
  onOpenStation?: () => void;
  /** 작업공간에서 행성·셔틀을 눌러 프로젝트/작업을 고름 */
  onPickProject?: (projectId: string) => void;
  onPickRun?: (sessionId: string, projectId: string) => void;
}

interface ProjectedStationLabel {
  id: string;
  kind: StationLabelAnchor['kind'];
  text: string;
  sub: string;
  status: StationLabelAnchor['status'];
  x: number;
  y: number;
}

interface ProjectedSolarLabel {
  id: string;
  projectId: string;
  text: string;
  x: number;
  y: number;
  kind: 'planet' | 'satellite';
  highlighted: boolean;
  hovered: boolean;
  opacity: number;
}

/** 라벨 폭 추정 (한글·전각은 글꼴 크기의 약 1배, 라틴 문자는 약 0.6배) */
function estimateLabelWidth(text: string, fontPx: number): number {
  let w = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    w += code > 0x1100 ? fontPx * 0.98 : /[A-Z]/.test(ch) ? fontPx * 0.66 : fontPx * 0.56;
  }
  return w + 22; // 좌우 패딩 + 여유
}

/** 행성 최소 화면 반경(px): 멀리 있어도 클릭·인지 가능한 크기를 보장 */
const MIN_PLANET_PX_DESKTOP = 11;
const MIN_PLANET_PX_MOBILE = 8.5;
const MAX_PLANET_DISPLAY_BOOST = 3.4;

export const WorldMapView: React.FC<WorldMapViewProps> = ({
  isAdmin,
  onOpenNewProject,
  onEnterCodeWorld,
  onJumpToProjectNode,
  onOpenProjectLibrary,
  stationMode = false,
  onOpenStation,
  onPickProject,
  onPickRun,
}) => {
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [viewMode, setViewMode] = useState<'3d' | 'list'>('3d');
  const [animateMotion, setAnimateMotion] = useState<boolean>(true);
  const [qualityPref, setQualityPref] = useState<'auto' | GraphicsQuality>(() => {
    try {
      const v = window.localStorage.getItem('devatlas.graphicsQuality');
      return v === 'high' ? 'high' : v === 'low' ? 'mobile' : 'auto';
    } catch {
      return 'auto';
    }
  });
  const [showViewOptions, setShowViewOptions] = useState(false);
  // 시간대: Code World 시간 조절과 같은 저장값을 쓴다 (조명은 scene-lighting이 매번 읽는다)
  const [timeMode, setTimeMode] = useState<TimeOfDayMode>(readStoredTimeOfDayMode);
  const changeTimeMode = (mode: TimeOfDayMode) => {
    setTimeMode(mode);
    try {
      window.localStorage.setItem(TIME_OF_DAY_STORAGE_KEY, mode);
    } catch {
      /* 저장 실패는 무시 */
    }
  };
  const [stageSize, setStageSize] = useState({ w: 1280, h: 800 });
  const isMobile = useIsMobile();
  const [selectedPlanetId, setSelectedPlanetId] = useState<string | null>(null);
  const [selectedSatelliteId, setSelectedSatelliteId] = useState<string | null>(null);
  const [showAddService, setShowAddService] = useState<boolean>(false);
  const [labels, setLabels] = useState<ProjectedSolarLabel[]>([]);
  const [stationLabels, setStationLabels] = useState<ProjectedStationLabel[]>([]);
  const [showFinder, setShowFinder] = useState(false);
  const [finderQuery, setFinderQuery] = useState('');
  const [showHint, setShowHint] = useState(true);

  // 외부 서비스 추가 폼 상태
  const [svcName, setSvcName] = useState('');
  const [svcCategory, setSvcCategory] = useState<ExternalServiceCategory>('ai');
  const [svcRole, setSvcRole] = useState('');
  const [svcDocsUrl, setSvcDocsUrl] = useState('');

  const effectiveQuality: GraphicsQuality = useMemo(() => {
    if (qualityPref !== 'auto') return qualityPref;
    if (typeof window !== 'undefined' && window.innerWidth < 768) return 'mobile';
    return 'high';
  }, [qualityPref]);

  const { data: solarData, isLoading, error } = useQuery({
    queryKey: ['solar-system'],
    queryFn: () => api.solarSystem.get(),
  });

  const planets = useMemo(
    () => (solarData ? buildSolarSystemRenderModels(solarData) : []),
    [solarData],
  );

  const selectedPlanet = useMemo(
    () => planets.find((p) => p.summary.projectId === selectedPlanetId) ?? null,
    [planets, selectedPlanetId],
  );

  const selectedSatellite: SatelliteNode | null = useMemo(() => {
    if (!selectedSatelliteId) return null;
    for (const p of planets) {
      const found = p.satellites.find((s) => s.id === selectedSatelliteId);
      if (found) return found;
    }
    return null;
  }, [planets, selectedSatelliteId]);

  const createServiceMutation = useMutation({
    mutationFn: (projectSlug: string) =>
      api.solarSystem.createService(projectSlug, {
        name: svcName.trim(),
        category: svcCategory,
        role: svcRole.trim(),
        docsUrl: svcDocsUrl.trim() ? svcDocsUrl.trim() : null,
        relatedNodeKeys: [],
      }),
    onSuccess: () => {
      setSvcName('');
      setSvcRole('');
      setSvcDocsUrl('');
      setShowAddService(false);
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
    },
  });

  const updateServiceMutation = useMutation({
    mutationFn: (args: {
      projectSlug: string;
      serviceId: string;
      patch: Partial<Pick<ExternalService, 'category' | 'detectionSource' | 'role' | 'docsUrl'>>;
    }) => api.solarSystem.updateService(args.projectSlug, args.serviceId, args.patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
    },
  });

  const deleteServiceMutation = useMutation({
    mutationFn: (args: { projectSlug: string; serviceId: string }) =>
      api.solarSystem.deleteService(args.projectSlug, args.serviceId),
    onSuccess: () => {
      setSelectedSatelliteId(null);
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
    },
  });

  const analyzeMutation = useMutation({
    mutationFn: (projectSlug: string) => api.analysis.triggerSync(projectSlug),
    onSuccess: (_res, projectSlug) => {
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['graph', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['code-world', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['wiki', projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ['knowledge', projectSlug] });
    },
  });

  // 지도 에셋 (Kenney CC0 GLB)
  const [mapPack, setMapPack] = useState<MapAssetPack | null>(null);
  useEffect(() => {
    let alive = true;
    void loadMapAssets().then((p) => alive && setMapPack(p));
    return () => {
      alive = false;
    };
  }, []);

  // 지도 사각형을 화면 비율에 맞춰 꽉 차게 (휴대폰 세로 화면이면 세로로 긴 지도)
  const aspectBucket = mapAspectBucket(stageSize.w, stageSize.h);
  const layout: WorldMapLayout | null = useMemo(
    () => (planets.length > 0 ? buildWorldMapLayout(planets, aspectBucket) : null),
    [planets, aspectBucket],
  );

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    sun: THREE.DirectionalLight;
    map: WorldMapScene | null;
    pickables: THREE.Object3D[];
    labelAnchors: Array<{
      id: string;
      text: string;
      pos: THREE.Vector3;
      kind: 'planet' | 'satellite';
      projectId: string;
    }>;
    hoveredPlanetId: string | null;
    hoveredSatId: string | null;
    camTargetGoal: THREE.Vector3 | null;
    camPosGoal: THREE.Vector3 | null;
    station: HqLayer;
  } | null>(null);

  const stateRef = useRef({
    animateMotion,
    selectedPlanetId,
    selectedSatelliteId,
    planets,
    onEnterCodeWorld,
    stationMode,
    onOpenStation,
    onPickProject,
    onPickRun,
  });
  stateRef.current = {
    animateMotion,
    selectedPlanetId,
    selectedSatelliteId,
    planets,
    onEnterCodeWorld,
    stationMode,
    onOpenStation,
    onPickProject,
    onPickRun,
  };

  // 선택 카드 배치용 무대 크기
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setStageSize({ w: el.clientWidth || 1280, h: el.clientHeight || 800 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, planets.length]);

  // 작업공간(정거장 모드)으로 들어가면 행성 선택 카드를 닫는다
  useEffect(() => {
    if (!stationMode) return;
    setSelectedPlanetId(null);
    setSelectedSatelliteId(null);
    setShowAddService(false);
  }, [stationMode]);

  // 1. WebGL 씬 + 테이블 조명 + 입력 + 렌더 루프 (비활성 탭이면 렌더링 중지)
  const canRender3d = viewMode === '3d' && !isLoading && !error && planets.length > 0;
  useEffect(() => {
    if (!canRender3d) return;
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 960;
    const height = container.clientHeight || 640;
    const high = effectiveQuality === 'high';

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: high,
        powerPreference: high ? 'high-performance' : 'low-power',
      });
    } catch {
      setViewMode('list');
      return;
    }

    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, high ? 2 : 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = high;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    // 하늘 돔이 덮기 전 기본 배경 = 수평선 색
    scene.background = new THREE.Color('#cfe8f3');

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.5, 4000);
    camera.position.set(0, 40, 36);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 3.5;
    controls.maxDistance = 220;
    // 테이블 아래로 내려가거나 완전히 수평이 되지 않게
    controls.minPolarAngle = 0.12;
    controls.maxPolarAngle = 1.36; // 수평선이 보일 만큼 기울일 수 있게
    // 지도답게: 드래그 = 이동, 휠 · 두 손가락 = 확대. 시점 각도는 고정 (회전 · 기울이기 없음)
    controls.enableRotate = false;
    controls.screenSpacePanning = false;
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.target.set(0, 0, 0);

    // 따뜻한 실내 조명 + 비스듬한 창빛 그림자
    const hemi = new THREE.HemisphereLight('#eaf6ff', '#3d8fb0', 1.15);
    const ambient = new THREE.AmbientLight('#ffffff', 0.25);
    scene.add(hemi, ambient);
    const sun = new THREE.DirectionalLight('#fff6e6', 2.4);
    sun.position.set(-30, 34, 21); // ocean-scene SUN_DIR과 같은 방향
    sun.castShadow = high;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    scene.add(sun);
    scene.add(sun.target);
    const updateLighting = createSceneLighting(scene, hemi, ambient, sun);

    // 중앙 섬의 작업 본부 + 작업 배
    const hqDockCell = hexToWorld(0, 2);
    const station = createHqLayer({ x: hqDockCell.x, z: hqDockCell.z + 0.3 });
    scene.add(station.root);
    station.syncRuns(useStationStore.getState().runs);
    const unsubscribeStation = useStationStore.subscribe((s) => station.syncRuns(s.runs));

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      sun,
      map: null,
      pickables: [],
      labelAnchors: [],
      hoveredPlanetId: null,
      hoveredSatId: null,
      camTargetGoal: null,
      camPosGoal: null,
      station,
    };

    // 개발 서버에서만: 콘솔에서 카메라를 옮겨 장면을 점검할 수 있게 노출
    if ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) {
      (window as unknown as { __devatlasMap?: typeof sceneRefs }).__devatlasMap = sceneRefs;
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const pickHit = (clientX: number, clientY: number) => {
      const refs = sceneRefs.current;
      if (!refs) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects([...refs.pickables, ...refs.station.pickables()], true);
      for (const h of hits) {
        let obj: THREE.Object3D | null = h.object;
        while (obj) {
          if (obj.userData?.pickType) return obj.userData;
          obj = obj.parent;
        }
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
      setShowHint(false);
      const refs = sceneRefs.current;
      if (refs) {
        refs.camTargetGoal = null;
        refs.camPosGoal = null;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.buttons !== 0) return;
      const hit = pickHit(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      const refs = sceneRefs.current;
      if (refs) {
        refs.hoveredPlanetId = hit?.projectId ? String(hit.projectId) : null;
        refs.hoveredSatId = hit?.pickType === 'satellite' ? String(hit.satId) : null;
      }
    };

    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      const hit = pickHit(e.clientX, e.clientY);
      if (hit?.pickType === 'station') {
        stateRef.current.onOpenStation?.();
        return;
      }
      if (hit?.pickType === 'ship') {
        stateRef.current.onPickRun?.(String(hit.sessionId), String(hit.projectId));
        return;
      }
      if (stateRef.current.stationMode) {
        // 작업공간: 대륙을 누르면 그 프로젝트를 작업 대상으로 고른다 (상세 카드 없음)
        if (hit?.pickType === 'planet' || hit?.pickType === 'satellite') stateRef.current.onPickProject?.(String(hit.projectId));
        return;
      }
      if (!hit) {
        setSelectedPlanetId(null);
        setSelectedSatelliteId(null);
        setShowAddService(false);
        return;
      }
      if (hit.pickType === 'planet') {
        const clickedId = String(hit.projectId);
        // 이미 선택해 확대 중인 대륙을 한 번 더 누르면 바로 Code World로
        if (stateRef.current.selectedPlanetId === clickedId && !stateRef.current.selectedSatelliteId) {
          const target = stateRef.current.planets.find((p) => p.summary.projectId === clickedId);
          if (target) {
            stateRef.current.onEnterCodeWorld(target.summary.project.slug);
            return;
          }
        }
        setSelectedPlanetId(clickedId);
        setSelectedSatelliteId(null);
        setShowAddService(false);
      } else if (hit.pickType === 'satellite') {
        setSelectedPlanetId(String(hit.projectId));
        setSelectedSatelliteId(String(hit.satId));
        setShowAddService(false);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('click', onClick);

    const resizeObserver = new ResizeObserver(() => {
      const nw = container.clientWidth || 800;
      const nh = container.clientHeight || 600;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let isDisposed = false;
    let frame = 0;
    let elapsedSec = 0;
    let stationClock = 0;
    let prevTime = performance.now();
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

      const refs = sceneRefs.current;
      if (!refs) return;

      if (refs.camTargetGoal) {
        controls.target.lerp(refs.camTargetGoal, 0.08);
        if (controls.target.distanceTo(refs.camTargetGoal) < 0.05) refs.camTargetGoal = null;
      }
      if (refs.camPosGoal) {
        camera.position.lerp(refs.camPosGoal, 0.07);
        if (camera.position.distanceTo(refs.camPosGoal) < 0.1) refs.camPosGoal = null;
      }

      if (stateRef.current.animateMotion) elapsedSec += dt;
      const light = updateLighting(now);
      refs.map?.update(elapsedSec, camera, light);

      const selPlanet = stateRef.current.selectedPlanetId;
      const selSat = stateRef.current.selectedSatelliteId;
      const hoverPlanet = refs.hoveredPlanetId;
      const cw = container.clientWidth || 800;
      const ch = container.clientHeight || 600;
      const isSmallScreen = cw < 640;
      const focalPx = ch / 2 / Math.tan((camera.fov * Math.PI) / 360);

      // 선택·호버 대륙: 물 위 고리
      if (refs.map) {
        for (const c of refs.map.continents) {
          const isSel = c.projectId === selPlanet;
          const isHover = c.projectId === hoverPlanet;
          const m = c.ring.material as THREE.MeshBasicMaterial;
          const goal = isSel ? 0.9 : isHover ? 0.55 : 0;
          m.opacity += (goal - m.opacity) * 0.2;
          m.color.set(isSel ? '#ffe9a8' : '#fff6d8');
          c.ring.visible = m.opacity > 0.01;
        }
        for (const h of refs.map.harbors) {
          const active = h.satId === selSat || h.satId === refs.hoveredSatId;
          const s = h.marker.scale.x + ((active ? 1.6 : 1) - h.marker.scale.x) * 0.2;
          h.marker.scale.setScalar(s);
          h.marker.position.y = h.labelPos.y - 0.2 + Math.sin(elapsedSec * 2 + h.labelPos.x) * 0.05;
        }
      }

      // 작업 배 (모션 설정과 무관하게 항해는 계속)
      stationClock += dt;
      refs.station.update(dt, stationClock, {
        camera,
        focalPx,
        smallScreen: isSmallScreen,
        planetPosition: (projectId) => refs.map?.continents.find((c) => c.projectId === projectId)?.center ?? null,
        planetRadius: (projectId) => refs.map?.continents.find((c) => c.projectId === projectId)?.radius ?? 2,
        projectColor: (projectId) =>
          stateRef.current.planets.find((p) => p.summary.projectId === projectId)?.biome.land ?? '#9fb4d8',
      });

      controls.update();
      renderer.render(scene, camera);

      // 4프레임마다 라벨 투영: 우선순위(선택 > 호버 > 가까움) 순으로 겹침 없이 배치
      frame += 1;
      if (frame % 4 === 0) {
        const fontPx = isSmallScreen ? 12.5 : 13;
        const labelH = isSmallScreen ? 24 : 25;
        const candidates: Array<ProjectedSolarLabel & { priority: number; w: number }> = [];

        for (const a of refs.labelAnchors) {
          const dist = camera.position.distanceTo(a.pos);
          const highlighted = a.kind === 'planet' ? a.projectId === selPlanet : a.id === selSat;
          const isHover = a.kind === 'planet' && a.projectId === hoverPlanet;

          if (a.kind === 'satellite') {
            // 항구 이름: 고른 대륙이거나 충분히 가까울 때만
            if (a.projectId !== selPlanet && !highlighted && dist > 18) continue;
            if (isSmallScreen && !highlighted && a.projectId !== selPlanet) continue;
          }

          tmpProj.copy(a.pos).project(camera);
          if (tmpProj.z > 1) continue;
          const sx = (tmpProj.x * 0.5 + 0.5) * cw;
          const sy = (-tmpProj.y * 0.5 + 0.5) * ch - (a.kind === 'satellite' ? 8 : 0);
          if (sx < -40 || sx > cw + 40 || sy < -20 || sy > ch + 20) continue;

          const priority =
            a.kind === 'planet'
              ? (highlighted ? 1000 : 0) + (isHover ? 500 : 0) + 200 / Math.max(1, dist)
              : highlighted
                ? 900
                : 100;
          const w = a.kind === 'planet' ? estimateLabelWidth(a.text, fontPx) : estimateLabelWidth(a.text, 11.5);
          candidates.push({
            id: a.id,
            projectId: a.projectId,
            text: a.text,
            x: sx,
            y: sy,
            kind: a.kind,
            highlighted,
            hovered: isHover,
            opacity: selPlanet && a.kind === 'planet' && !highlighted ? 0.6 : 1,
            priority,
            w,
          });
        }

        candidates.sort((a, b) => b.priority - a.priority);
        const placed: Array<{ l: number; r: number; t: number; b: number }> = [];
        const nextLabels: ProjectedSolarLabel[] = [];
        const maxLabels = isSmallScreen ? 10 : 30;
        for (const c of candidates) {
          if (nextLabels.length >= maxLabels) break;
          const h = c.kind === 'planet' ? labelH : 20;
          const top = c.kind === 'planet' ? c.y : c.y - h;
          const rect = { l: c.x - c.w / 2 - 3, r: c.x + c.w / 2 + 3, t: top - 2, b: top + h + 2 };
          const overlaps = placed.some((p) => rect.l < p.r && rect.r > p.l && rect.t < p.b && rect.b > p.t);
          if (overlaps && !c.highlighted && !c.hovered) continue;
          placed.push(rect);
          const { priority: _p, w: _w, ...label } = c;
          nextLabels.push(label);
        }
        setLabels(nextLabels);

        // 본부 · 작업 배 라벨 (대륙 라벨과 별도 층: 항상 표시)
        const nextStation: ProjectedStationLabel[] = [];
        for (const a of refs.station.labelAnchors()) {
          tmpProj.copy(a.position).project(camera);
          if (tmpProj.z > 1) continue;
          const sx = (tmpProj.x * 0.5 + 0.5) * cw;
          const sy = (-tmpProj.y * 0.5 + 0.5) * ch;
          if (sx < -60 || sx > cw + 60 || sy < -30 || sy > ch + 30) continue;
          const r = (a.worldRadius * focalPx) / Math.max(0.001, camera.position.distanceTo(a.position));
          nextStation.push({ id: a.id, kind: a.kind, text: a.text, sub: a.sub, status: a.status, x: sx, y: a.kind === 'station' ? sy + Math.max(r * 0.6, 14) + 6 : sy - 6 });
        }
        setStationLabels(nextStation);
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
      unsubscribeStation();
      station.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('click', onClick);
      const map = sceneRefs.current?.map;
      if (map) disposeMapTree(map.root);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      sceneRefs.current = null;
    };
  }, [canRender3d, effectiveQuality]);

  // 2. 테이블 지도 조립: 대륙(프로젝트) · 항구(외부 서비스) · 본부 섬 · 바다 장식
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !canRender3d || !mapPack || !layout) return;

    if (refs.map) {
      refs.scene.remove(refs.map.root);
      disposeMapTree(refs.map.root);
      refs.map = null;
    }

    const map = buildWorldMapScene(mapPack, layout, effectiveQuality);
    refs.scene.add(map.root);
    refs.map = map;
    refs.pickables = map.pickables;

    const labelAnchors: NonNullable<typeof sceneRefs.current>['labelAnchors'] = [];
    for (const c of map.continents) {
      const model = planets.find((p) => p.summary.projectId === c.projectId);
      if (!model) continue;
      // 이름표는 대륙 중심 조금 위 (수도 깃발과 겹치지 않게)
      labelAnchors.push({
        id: c.projectId,
        text: model.summary.project.name,
        pos: c.center.clone().setY(c.center.y + 0.4),
        kind: 'planet',
        projectId: c.projectId,
      });
    }
    for (const h of map.harbors) {
      const sat = planets.flatMap((p) => p.satellites).find((s) => s.id === h.satId);
      labelAnchors.push({ id: h.satId, text: (sat?.label ?? '항구').replace('위성', '항구'), pos: h.labelPos.clone(), kind: 'satellite', projectId: h.projectId });
    }
    refs.labelAnchors = labelAnchors;
    // 작업 배는 대륙마다 미리 찾아 둔 물길로 다닌다 (육지를 가로지르지 않게)
    refs.station.setRoutes(new Map(layout.continents.map((c) => [c.projectId, c.hqRoute])));

    // 그림자 범위를 지도 크기에 맞춘다
    const span = layout.extent + 6;
    const cam = refs.sun.shadow.camera;
    cam.left = -span;
    cam.right = span;
    cam.top = span;
    cam.bottom = -span;
    cam.near = 1;
    cam.far = 160;
    cam.updateProjectionMatrix();
    refs.controls.maxDistance = Math.max(80, layout.extent * 7);
  }, [planets, layout, mapPack, canRender3d, effectiveQuality]);

  // 3. 카메라: 전체 지도 맞춤 / 대륙 확대 / 작업 본부
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !canRender3d || !layout) return;
    const cam = refs.camera;
    const vHalf = (cam.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * cam.aspect);

    const continent = selectedPlanet ? layout.continents.find((c) => c.projectId === selectedPlanet.summary.projectId) : null;
    if (continent) {
      const portrait = Math.min(2.1, Math.max(1, 1.15 / Math.max(0.35, cam.aspect)));
      const dist = Math.max(8.5, continent.radius * 3.7) * portrait;
      const elev = 0.92;
      const target = new THREE.Vector3(continent.centerX, continent.maxElevation * 0.5, continent.centerZ);
      const pos = target.clone().add(new THREE.Vector3(0, dist * Math.sin(elev), dist * Math.cos(elev)));
      // 상세 카드(데스크톱: 우측, 모바일: 하단 시트)에 가리지 않도록 대륙을 화면 좌측/상단으로 비켜 둔다
      const offset = isMobile ? new THREE.Vector3(0, 0, dist * 0.22) : new THREE.Vector3(dist * 0.24, 0, 0);
      refs.camTargetGoal = target.add(offset);
      refs.camPosGoal = pos.add(offset);
      return;
    }

    if (stationMode) {
      // 작업공간: 본부 섬을 가까이, 작업 패널(데스크톱 우측 · 모바일 하단)에 가리지 않는 쪽으로
      const d = isMobile ? 21 : 15;
      const target = HQ_POSITION.clone();
      if (isMobile) target.z += d * Math.tan(vHalf) * 0.45;
      else target.x += d * Math.tan(hHalf) * 0.4;
      refs.camTargetGoal = target;
      const elev = isMobile ? 0.95 : 0.78;
      refs.camPosGoal = target.clone().add(new THREE.Vector3(0, d * Math.sin(elev), d * Math.cos(elev)));
      return;
    }

    // 전체 지도: 섬 범위의 모서리를 실제로 투영해 모두 들어오는 가장 가까운 거리를 찾는다.
    // 장식 암초는 빼고 프로젝트 대륙 + 본부 섬만으로 범위를 잡는다
    const b = { minX: -2.5, maxX: 2.5, minZ: -2.5, maxZ: 2.5 };
    for (const c of layout.continents) {
      b.minX = Math.min(b.minX, c.centerX - c.radius);
      b.maxX = Math.max(b.maxX, c.centerX + c.radius);
      b.minZ = Math.min(b.minZ, c.centerZ - c.radius);
      b.maxZ = Math.max(b.maxZ, c.centerZ + c.radius);
    }
    const portraitView = cam.aspect < 0.9;
    // 위에서 비스듬히 내려다보는 고정 각도 (세로 화면은 조금 더 위에서)
    const elev = portraitView ? 1.0 : 0.82;
    const topLimit = 0.92;
    const dir = new THREE.Vector3(0, Math.sin(elev), Math.cos(elev));
    const target = new THREE.Vector3((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
    // 사각형 모서리(빈 바다일 수 있음) 대신 각 대륙의 실제 가장자리 점들로 맞춘다
    const corners: THREE.Vector3[] = [];
    for (const c of layout.continents) {
      const r = c.radius * 0.85;
      for (const [dx, dz] of [
        [r, 0],
        [-r, 0],
        [0, r],
        [0, -r],
      ] as Array<[number, number]>) {
        corners.push(new THREE.Vector3(c.centerX + dx, 0.6, c.centerZ + dz));
      }
      corners.push(new THREE.Vector3(c.capital.x, c.capital.elevation + 1.6, c.capital.z));
    }
    const probe = cam.clone();
    const ndc = new THREE.Vector3();
    const fits = (d: number) => {
      probe.position.copy(target).addScaledVector(dir, d);
      probe.lookAt(target);
      probe.updateMatrixWorld();
      return corners.every((c) => {
        ndc.copy(c).project(probe);
        return ndc.z < 1 && Math.abs(ndc.x) <= 0.97 && ndc.y >= -0.9 && ndc.y <= topLimit;
      });
    };
    let lo = 8;
    let hi = Math.max(60, layout.extent * 12);
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    refs.controls.maxDistance = Math.max(refs.controls.maxDistance, hi * 1.3);
    refs.camTargetGoal = target;
    refs.camPosGoal = target.clone().addScaledVector(dir, hi);
  }, [selectedPlanet, layout, canRender3d, effectiveQuality, isMobile, stationMode, mapPack]);

  if (isLoading) {
    return <div className="flex h-full items-center justify-center bg-[#06080e] text-[#7f8799]">세계지도를 펼치는 중…</div>;
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center bg-[#06080e] p-6 text-[var(--err)]">
        세계지도 조회 오류: {error instanceof Error ? error.message : String(error)}
      </div>
    );
  }

  if (planets.length === 0) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center"
        style={{ background: 'radial-gradient(ellipse at 50% 45%, #141d3a, #06080e 72%)' }}
      >
        <Logo size={40} />
        <div>
          <h2 className="m-0 text-[15px] font-semibold text-[#e8eaed]">아직 지도에 대륙이 없습니다</h2>
          <p className="mx-auto mt-1.5 max-w-md text-[12.5px] text-[#a9aeb8]">
            프로젝트를 등록하면 고유한 대륙이 생기고, 정적 분석 후 Code World와 외부 서비스 항구를 탐험할 수 있습니다.
          </p>
        </div>
        {isAdmin && (
          <button type="button" className="btn pri lg" onClick={onOpenNewProject}>
            <FolderPlus className="h-4 w-4" /> 첫 프로젝트 등록
          </button>
        )}
      </div>
    );
  }

  const cardWidth = 268;
  const selectedLabel = selectedPlanet ? labels.find((l) => l.id === selectedPlanet.summary.projectId) ?? null : null;
  const stage = stageSize;
  const cardPos = selectedLabel
    ? {
        left: Math.max(14, Math.min(stage.w - cardWidth - 14, selectedLabel.x + Math.max(90, stage.h * 0.23))),
        top: Math.max(60, Math.min(stage.h - 330, selectedLabel.y - 40)),
      }
    : { left: Math.max(14, stage.w - cardWidth - 14), top: 70 };

  const clearSelection = () => {
    setSelectedPlanetId(null);
    setSelectedSatelliteId(null);
    setShowAddService(false);
  };

  const setHoveredFromUi = (projectId: string | null) => {
    const refs = sceneRefs.current;
    if (refs) refs.hoveredPlanetId = projectId;
  };

  /** 라벨·행성 목록에서 선택: 이미 선택된 행성을 다시 누르면 행성 클릭과 동일하게 Code World 진입 */
  const selectPlanetFromUi = (projectId: string) => {
    setShowHint(false);
    if (selectedPlanetId === projectId && !selectedSatelliteId) {
      const target = planets.find((p) => p.summary.projectId === projectId);
      if (target && target.summary.fileCount > 0) {
        onEnterCodeWorld(target.summary.project.slug);
        return;
      }
    }
    setSelectedPlanetId(projectId);
    setSelectedSatelliteId(null);
    setShowAddService(false);
  };

  const finderTerm = finderQuery.trim().toLowerCase();
  const finderRows = [...planets]
    .sort((a, b) => a.summary.project.name.localeCompare(b.summary.project.name))
    .filter((p) => !finderTerm || p.summary.project.name.toLowerCase().includes(finderTerm) || p.summary.project.slug.includes(finderTerm));

  const planetCardBody = selectedPlanet ? (
    <PlanetSummary
      planet={selectedPlanet}
      large={isMobile}
      isAdmin={isAdmin}
      analyzing={analyzeMutation.isPending && analyzeMutation.variables === selectedPlanet.summary.project.slug}
      onEnter={() => onEnterCodeWorld(selectedPlanet.summary.project.slug)}
      onLibrary={() => onOpenProjectLibrary(selectedPlanet.summary.project.slug)}
      onAnalyze={() => analyzeMutation.mutate(selectedPlanet.summary.project.slug)}
      onPickSatellite={(id) => setSelectedSatelliteId(id)}
      onToggleAddService={() => setShowAddService((v) => !v)}
      addServiceForm={
        showAddService ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!svcName.trim()) return;
              createServiceMutation.mutate(selectedPlanet.summary.project.slug);
            }}
            className="flex flex-col gap-1.5 border-t border-[var(--line)] pt-2.5"
            aria-label="외부 서비스 항구 추가"
          >
            <input className="field" value={svcName} onChange={(e) => setSvcName(e.target.value)} required placeholder="서비스명 (예: OpenAI API)" />
            <select className="field" aria-label="항구 분류" value={svcCategory} onChange={(e) => setSvcCategory(e.target.value as ExternalServiceCategory)}>
              {(Object.keys(SERVICE_CATEGORY_META) as ExternalServiceCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {SERVICE_CATEGORY_META[cat].label}
                </option>
              ))}
            </select>
            <input className="field" value={svcRole} onChange={(e) => setSvcRole(e.target.value)} placeholder="프로젝트에서의 역할" />
            <input className="field" value={svcDocsUrl} onChange={(e) => setSvcDocsUrl(e.target.value)} placeholder="공식 문서 URL (선택)" />
            <div className="flex justify-end gap-1.5">
              <button type="button" className="btn ghost" onClick={() => setShowAddService(false)}>
                취소
              </button>
              <button type="submit" className="btn pri" disabled={createServiceMutation.isPending}>
                항구 등록
              </button>
            </div>
          </form>
        ) : null
      }
    />
  ) : null;

  const satelliteCardBody =
    selectedSatellite && selectedPlanet ? (
      <div className="flex flex-col gap-2.5">
        <div className="flex items-start gap-2">
          <Satellite className="mt-0.5 h-4 w-4 shrink-0" style={{ color: selectedSatellite.color }} />
          <div className="min-w-0 flex-1">
            <div className="text-[14.5px] font-semibold">{selectedSatellite.label}</div>
            <div className="dim text-xs">
              {selectedPlanet.summary.project.name} · {SERVICE_CATEGORY_META[selectedSatellite.category].label}
              {selectedSatellite.isGroup ? ` · 그룹 항구 ${selectedSatellite.services.length}개` : ''}
            </div>
          </div>
          <button type="button" className="btn ghost ic" onClick={() => setSelectedSatelliteId(null)} aria-label="항구 닫기">
            <X className="h-4 w-4" />
          </button>
        </div>
        {selectedSatellite.services.map((svc) => (
          <div key={svc.id} className="flex flex-col gap-2 rounded-lg bg-[var(--bg-2)] p-2.5">
            <div className="flex items-center gap-2">
              <span className="flex-1 font-semibold">{svc.name}</span>
              <span className={`badge ${svc.detectionSource === 'user_confirmed' ? 's-ok' : svc.detectionSource === 'auto_detected' ? 's-warn' : 's-acc'}`}>
                {svc.detectionSource === 'auto_detected' ? '자동 탐지' : svc.detectionSource === 'user_confirmed' ? '확인됨' : '수동 등록'}
              </span>
              <button
                type="button"
                className="btn ghost ic"
                title="항구 삭제"
                aria-label={`${svc.name} 항구 삭제`}
                onClick={() => {
                  if (window.confirm(`${svc.name} 항구를 삭제할까요?`)) {
                    deleteServiceMutation.mutate({ projectSlug: selectedPlanet.summary.project.slug, serviceId: svc.id });
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5 text-[var(--err)]" />
              </button>
            </div>
            {svc.role && <p className="muted m-0 text-[12.5px]">{svc.role}</p>}
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="항구 분류"
                className="field"
                style={{ width: 'auto', padding: '3px 8px', fontSize: 12 }}
                value={svc.category}
                onChange={(e) =>
                  updateServiceMutation.mutate({
                    projectSlug: selectedPlanet.summary.project.slug,
                    serviceId: svc.id,
                    patch: { category: e.target.value as ExternalServiceCategory },
                  })
                }
              >
                {(Object.keys(SERVICE_CATEGORY_META) as ExternalServiceCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    분류: {SERVICE_CATEGORY_META[cat].label}
                  </option>
                ))}
              </select>
              {svc.detectionSource === 'auto_detected' && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    updateServiceMutation.mutate({
                      projectSlug: selectedPlanet.summary.project.slug,
                      serviceId: svc.id,
                      patch: { detectionSource: 'user_confirmed' },
                    })
                  }
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> 실제 사용 확인
                </button>
              )}
              {svc.docsUrl && (
                <a href={svc.docsUrl} target="_blank" rel="noreferrer" className="btn ghost">
                  <ExternalLink className="h-3.5 w-3.5" /> 공식 문서
                </a>
              )}
            </div>
            {svc.evidence.length > 0 && (
              <div className="dim text-[11.5px]">
                탐지 근거
                <ul className="m-0 mt-0.5 list-disc pl-4">
                  {svc.evidence.slice(0, 4).map((ev) => (
                    <li key={ev}>{ev}</li>
                  ))}
                </ul>
              </div>
            )}
            {svc.relatedNodeKeys.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {svc.relatedNodeKeys.slice(0, 6).map((key) => (
                  <button key={key} type="button" className="code-link" onClick={() => onJumpToProjectNode(selectedPlanet.summary.project.slug, key)}>
                    <Code2 className="h-3 w-3" /> {key.replace(/^file:/, '')}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    ) : null;

  return (
    <div className="relative h-full overflow-hidden bg-[#06080e]">
      {viewMode === 'list' ? (
        <div className="h-full overflow-y-auto px-4 pb-24 pt-[72px]">
          <div className="mx-auto grid max-w-5xl gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {planets.map((p) => (
              <div key={p.summary.projectId} className="panel flex flex-col gap-3 p-3.5">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full" style={{ background: p.biome.land }} />
                  <span className="flex-1 truncate font-semibold">{p.summary.project.name}</span>
                </div>
                {p.summary.project.description && <p className="muted m-0 text-xs">{p.summary.project.description}</p>}
                <div className="dim text-xs">
                  국가 {p.summary.countryCount} · 도시 {p.summary.cityCount} · 파일 {p.summary.fileCount} · 항구 {p.summary.services.length}
                </div>
                <button type="button" className="btn pri justify-center" onClick={() => onEnterCodeWorld(p.summary.project.slug)}>
                  <WorldIcon /> Code World 진입
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 45%, #141d3a, #06080e 72%)' }} />
          <div ref={containerRef} className="absolute inset-0 touch-none" />

          {/* 행성 이름 라벨: 행성 아래 알약형, 겹침 제거, 클릭·호버로 바로 선택 (선택 시 나머지는 흐리게) */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {labels.map((lbl) => {
              if (lbl.kind === 'satellite') {
                return (
                  <div
                    key={lbl.id}
                    style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -100%)`, textShadow: '0 1px 3px rgba(0,0,0,.7)' }}
                    className={`solar-sat-label absolute whitespace-nowrap ${lbl.highlighted ? 'on' : ''}`}
                  >
                    {lbl.text}
                  </div>
                );
              }
              const dim = Boolean(selectedPlanet) && !lbl.highlighted && !lbl.hovered;
              return (
                <button
                  key={lbl.id}
                  type="button"
                  tabIndex={-1}
                  style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, 0)`, opacity: dim ? 0.5 : 1 }}
                  className={`solar-label absolute ${lbl.highlighted ? 'sel' : ''} ${lbl.hovered ? 'hov' : ''}`}
                  onMouseEnter={() => setHoveredFromUi(lbl.projectId)}
                  onMouseLeave={() => setHoveredFromUi(null)}
                  onClick={() => (stationMode ? onPickProject?.(lbl.projectId) : selectPlanetFromUi(lbl.projectId))}
                >
                  {lbl.text}
                </button>
              );
            })}
          </div>

          {/* 작업 정거장 · 출동 셔틀 라벨 */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {stationLabels.map((lbl) =>
              lbl.kind === 'station' ? (
                <button
                  key={lbl.id}
                  type="button"
                  tabIndex={-1}
                  className={`station-label absolute ${stationMode ? 'on' : ''}`}
                  style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, 0)` }}
                  onClick={() => onOpenStation?.()}
                >
                  <span className="station-label-title">{lbl.text}</span>
                  <span className="station-label-sub">{lbl.sub}</span>
                </button>
              ) : (
                <div
                  key={lbl.id}
                  className="ship-label absolute"
                  data-status={lbl.status ?? undefined}
                  style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -100%)` }}
                >
                  <span className="ship-label-dot" />
                  <span className="ship-label-title">{lbl.text}</span>
                  <span className="ship-label-sub">{lbl.sub}</span>
                </div>
              ),
            )}
          </div>

          {/* 선택 카드 (데스크톱) — 선택했을 때만 */}
          {!isMobile && selectedPlanet && !stationMode && (
            <div
              key={selectedPlanet.summary.projectId + (selectedSatellite?.id ?? '')}
              className="panel anim-card absolute z-30 flex flex-col overflow-y-auto p-3.5"
              style={{
                left: selectedSatellite ? Math.min(cardPos.left, stage.w - 354) : cardPos.left,
                top: cardPos.top,
                width: selectedSatellite ? 340 : cardWidth,
                maxHeight: `calc(100% - ${cardPos.top + 70}px)`,
                boxShadow: 'var(--shadow)',
              }}
            >
              {selectedSatellite ? satelliteCardBody : planetCardBody}
            </div>
          )}

          {/* 모바일 시트 */}
          {isMobile && !stationMode && (
            <BottomSheet open={Boolean(selectedPlanet)} height={selectedSatellite || showAddService ? 420 : 214} label="대륙 상세">
              {selectedSatellite ? satelliteCardBody : planetCardBody}
            </BottomSheet>
          )}
        </>
      )}

      {/* 우하단: 보기 옵션 · 전체 보기 */}
      {!(isMobile && selectedPlanet) && !stationMode && (
        <div className="absolute bottom-3.5 right-3.5 z-30 flex gap-1.5" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
          {showFinder && viewMode === '3d' && (
            <div
              className="panel anim-card absolute bottom-12 right-0 flex flex-col overflow-hidden"
              style={{ boxShadow: 'var(--shadow)', width: isMobile ? 'min(320px, calc(100vw - 28px))' : 288, maxHeight: isMobile ? '56vh' : 'min(440px, calc(100vh - 140px))' }}
              role="dialog"
              aria-label="대륙 찾기"
            >
              <div className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
                <Search className="h-4 w-4 shrink-0 opacity-60" />
                <input
                  autoFocus={!isMobile}
                  className="min-w-0 flex-1 border-0 bg-transparent text-[14px] text-[var(--fg)] outline-none"
                  placeholder={`프로젝트 ${planets.length}개 중 찾기`}
                  aria-label="대륙 이름 검색"
                  value={finderQuery}
                  onChange={(e) => setFinderQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && finderRows[0]) {
                      selectPlanetFromUi(finderRows[0].summary.projectId);
                      setShowFinder(false);
                    } else if (e.key === 'Escape') setShowFinder(false);
                  }}
                />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto py-1">
                {finderRows.length === 0 && <p className="dim m-0 px-3 py-3 text-[13px]">일치하는 프로젝트가 없습니다.</p>}
                {finderRows.map((p) => {
                  const on = selectedPlanetId === p.summary.projectId;
                  return (
                    <button
                      key={p.summary.projectId}
                      type="button"
                      className={`ni ${on ? 'on' : ''}`}
                      style={{ height: isMobile ? 44 : 34, width: '100%', paddingInline: 12 }}
                      onMouseEnter={() => setHoveredFromUi(p.summary.projectId)}
                      onMouseLeave={() => setHoveredFromUi(null)}
                      onClick={() => {
                        setSelectedPlanetId(p.summary.projectId);
                        setSelectedSatelliteId(null);
                        setShowAddService(false);
                        setHoveredFromUi(null);
                        if (isMobile) setShowFinder(false);
                      }}
                    >
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.biome.land, boxShadow: `0 0 6px ${p.biome.atmosphere}` }} />
                      <span className="min-w-0 flex-1 truncate text-left text-[13.5px]">{p.summary.project.name}</span>
                      <span className="dim text-[12px] tabular-nums">{p.summary.fileCount > 0 ? `파일 ${p.summary.fileCount}` : '분석 전'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {viewMode === '3d' && (
            <button
              type="button"
              className={`btn ${isMobile ? 'ic' : ''}`}
              style={isMobile ? { width: 44, height: 44 } : { height: 34, paddingInline: 12, fontSize: 13 }}
              aria-label="대륙 찾기"
              aria-expanded={showFinder}
              title="대륙 찾기"
              onClick={() => {
                setShowFinder((v) => !v);
                setShowViewOptions(false);
              }}
            >
              <Search className="h-4 w-4" strokeWidth={1.7} />
              {!isMobile && (
                <>
                  대륙 찾기 <span className="dim tabular-nums">{planets.length}</span>
                </>
              )}
            </button>
          )}
          {showViewOptions && (
            <div className="panel anim-card absolute bottom-12 right-0 flex w-60 flex-col gap-3 p-3" style={{ boxShadow: 'var(--shadow)' }}>
              <div className="flex flex-col gap-1.5">
                <span className="sec">보기</span>
                <div className="seg self-start">
                  <button type="button" className={viewMode === '3d' ? 'on' : ''} onClick={() => setViewMode('3d')}>
                    지도
                  </button>
                  <button type="button" className={viewMode === 'list' ? 'on' : ''} onClick={() => setViewMode('list')}>
                    <List className="h-3.5 w-3.5" /> 목록
                  </button>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="sec">시간대</span>
                <div className="seg self-start" role="radiogroup" aria-label="시간대">
                  {(
                    [
                      ['auto', '자동'],
                      ['day', '낮'],
                      ['sunset', '노을'],
                      ['night', '밤'],
                    ] as const
                  ).map(([v, l]) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={timeMode === v}
                      className={timeMode === v ? 'on' : ''}
                      onClick={() => changeTimeMode(v)}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="sec">그래픽 품질</span>
                <div className="seg self-start">
                  {(
                    [
                      ['auto', '자동'],
                      ['high', '높음'],
                      ['mobile', '절전'],
                    ] as const
                  ).map(([v, l]) => (
                    <button key={v} type="button" className={qualityPref === v ? 'on' : ''} onClick={() => setQualityPref(v)}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2 text-[12.5px]">
                <button
                  type="button"
                  role="switch"
                  aria-checked={animateMotion}
                  aria-label="깃발 · 배경 배 움직임"
                  className={`switch ${animateMotion ? 'on' : ''}`}
                  onClick={() => setAnimateMotion((v) => !v)}
                >
                  <i />
                </button>
                모션 (깃발 · 배)
              </div>
              {isAdmin && (
                <button type="button" className="btn justify-center" onClick={onOpenNewProject}>
                  <FolderPlus className="h-3.5 w-3.5" /> 프로젝트 등록
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            className="btn ic"
            style={isMobile ? { width: 44, height: 44 } : { width: 34, height: 34 }}
            aria-label="보기 옵션 (시간대 · 그래픽 품질 · 모션)"
            aria-expanded={showViewOptions}
            title="보기 옵션"
            onClick={() => {
              setShowViewOptions((v) => !v);
              setShowFinder(false);
            }}
          >
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            className="btn ic"
            style={isMobile ? { width: 44, height: 44 } : { width: 34, height: 34 }}
            aria-label="전체 보기 (F)"
            title="전체 보기 (F)"
            onClick={clearSelection}
          >
            <Maximize className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>
      )}

      {/* 조작 안내: 첫 상호작용 전까지만 좌하단에 작게 */}
      {!isMobile && viewMode === '3d' && showHint && !selectedPlanet && !stationMode && (
        <div className="pointer-events-none absolute bottom-5 left-4 z-20 text-[12.5px] text-[#9aa3b5]">
          드래그 이동 · 휠 확대 · 대륙이나 이름을 눌러 선택
        </div>
      )}
    </div>
  );
};

const WorldIcon: React.FC = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" />
    <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
  </svg>
);

interface PlanetSummaryProps {
  planet: SolarPlanetRenderModel;
  large: boolean;
  isAdmin: boolean;
  analyzing: boolean;
  onEnter: () => void;
  onLibrary: () => void;
  onAnalyze: () => void;
  onPickSatellite: (id: string) => void;
  onToggleAddService: () => void;
  addServiceForm: React.ReactNode;
}

/** 행성 요약 카드 본문 — 선택 카드(데스크톱)와 시트(모바일)가 공유 */
const PlanetSummary: React.FC<PlanetSummaryProps> = ({
  planet,
  large,
  isAdmin,
  analyzing,
  onEnter,
  onLibrary,
  onAnalyze,
  onPickSatellite,
  onToggleAddService,
  addServiceForm,
}) => {
  const slug = planet.summary.project.slug;
  const hasWorld = planet.summary.fileCount > 0;
  const { data: wikiData } = useQuery({ queryKey: ['wiki', slug], queryFn: () => api.wiki.list(slug), enabled: hasWorld });
  const { data: knData } = useQuery({
    queryKey: ['knowledge', slug, 'all'],
    queryFn: () => api.knowledge.list(slug, { limit: 500 }),
  });
  const wikiCount = wikiData?.pages.length;
  const staleCount = wikiData?.pages.filter((p) => p.blocks.some((b) => b.isStale)).length ?? 0;
  const knCount = knData?.items.length;
  const sats = planet.satellites;

  return (
    <div className="flex flex-col" style={{ gap: large ? 12 : 10 }}>
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: planet.biome.land, boxShadow: `0 0 8px ${planet.biome.atmosphere}` }} />
        <span className="min-w-0 flex-1 truncate font-[650]" style={{ fontSize: large ? 18 : 15 }}>
          {planet.summary.project.name}
        </span>
        <span className="dim text-xs" title="Git 상태는 확인된 정보만 표시합니다 (동기화 기능 미구현)">
          Git 미확인
        </span>
      </div>
      <div className="muted flex flex-col gap-[3px]" style={{ fontSize: large ? 13.5 : 12 }}>
        <span>
          {hasWorld
            ? `국가 ${planet.summary.countryCount} · 도시 ${planet.summary.cityCount} · 파일 ${planet.summary.fileCount}`
            : '아직 세계가 없음 (분석 전)'}
        </span>
        <span>
          위키 {wikiCount ?? (hasWorld ? '…' : 0)}
          {staleCount > 0 && <span className="text-[var(--warn)]"> · 검토 필요 {staleCount}</span>} · 지식 {knCount ?? '…'}
        </span>
        <span className="dim flex flex-wrap items-center gap-x-1.5 gap-y-1">
          {sats.length === 0 ? (
            <span>외부 서비스 없음</span>
          ) : (
            <>
              {sats.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="inline-flex cursor-pointer items-center gap-1 rounded border-0 bg-transparent p-0 text-[inherit] hover:text-[var(--fg)]"
                  onClick={() => onPickSatellite(s.id)}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
                  {s.label}
                </button>
              ))}
              <span>항구</span>
            </>
          )}
          {isAdmin && (
            <button type="button" className="btn ghost" style={{ height: 20, padding: '0 6px', fontSize: 11 }} onClick={onToggleAddService}>
              <Plus className="h-3 w-3" /> 항구
            </button>
          )}
        </span>
      </div>
      {hasWorld ? (
        <>
          <div className="flex gap-1.5">
            <button type="button" className={`btn pri flex-1 justify-center ${large ? 'tl' : ''}`} onClick={onEnter}>
              <WorldIcon /> Code World 진입
            </button>
            <button type="button" className={`btn ${large ? 'tl' : ''}`} onClick={onLibrary} title="도서관에서 이 프로젝트 지식 보기">
              <LibraryIcon size={15} /> 지식
            </button>
          </div>
          {!large && <div className="dim text-[11px]">대륙을 한 번 더 클릭해도 진입합니다</div>}
        </>
      ) : (
        <button type="button" className={`btn pri justify-center ${large ? 'tl' : ''}`} onClick={onAnalyze} disabled={analyzing}>
          <RefreshCw className={`h-3.5 w-3.5 ${analyzing ? 'animate-spin' : ''}`} />
          {analyzing ? '정적 코드 분석 중…' : '정적 코드 분석 시작'}
        </button>
      )}
      {addServiceForm}
    </div>
  );
};
