import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  createCelestialPlanet,
  createCosmicEnvironment,
  createSpaceSatelliteMesh,
  createSunSystem,
  disposeCelestialTree,
  type GraphicsQuality,
  SUN_RADIUS,
  type SunSystemHandle,
} from './celestial-assets';
import {
  buildSolarSystemRenderModels,
  SERVICE_CATEGORY_META,
  type SatelliteNode,
  type SolarPlanetRenderModel,
} from './solar-model';
import { createStationLayer, STATION_POSITION, type StationLabelAnchor, type StationLayer } from '../workspace/station-layer';
import { useStationStore } from '../workspace/station-store';

interface SolarSystemViewProps {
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

function positionStationLabel(element: HTMLElement, label: ProjectedStationLabel) {
  const rise = label.kind === 'station' ? '0px' : '-100%';
  const transform = `translate3d(${label.x}px, ${label.y}px, 0) translate(-50%, ${rise})`;
  if (element.style.transform !== transform) element.style.transform = transform;
}


interface SolarLabelAnchor {
  id: string;
  projectId: string;
  width: number;
  mobileWidth: number;
  getPos: (out: THREE.Vector3) => THREE.Vector3;
  kind: 'planet' | 'satellite';
  highlighted: boolean;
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
const MIN_PLANET_PX_DESKTOP = 8.5;
const MIN_PLANET_PX_MOBILE = 7;
const PLANET_PICK_RADIUS_PX = 13;
const MAX_PLANET_DISPLAY_BOOST = 3.4;
const PLANET_CARD_WIDTH = 268;
type SolarPick =
  | { pickType: 'planet'; projectId: string }
  | { pickType: 'satellite'; projectId: string; satId: string }
  | { pickType: 'station' }
  | { pickType: 'ship'; projectId: string; sessionId: string };

export const SolarSystemView: React.FC<SolarSystemViewProps> = ({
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
  const labelElements = useRef(new Map<string, HTMLElement>());
  const selectionCard = useRef<HTMLDivElement | null>(null);
  const bindLabel = (id: string, el: HTMLElement | null) => {
    if (el) labelElements.current.set(id, el);
    else labelElements.current.delete(id);
  };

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
  const isMobile = useIsMobile();
  const [selectedPlanetId, setSelectedPlanetId] = useState<string | null>(null);
  const [selectedSatelliteId, setSelectedSatelliteId] = useState<string | null>(null);
  const [showAddService, setShowAddService] = useState<boolean>(false);
  const [stationLabels, setStationLabels] = useState<ProjectedStationLabel[]>([]);
  const stationLabelsRef = useRef<ProjectedStationLabel[]>([]);
  const stationLabelElements = useRef(new Map<string, HTMLElement>());
  const bindStationLabel = (id: string, element: HTMLElement | null) => {
    if (!element) {
      stationLabelElements.current.delete(id);
      return;
    }
    stationLabelElements.current.set(id, element);
    const label = stationLabelsRef.current.find((item) => item.id === id);
    if (label) positionStationLabel(element, label);
  };
  const [showFinder, setShowFinder] = useState(false);
  const [finderQuery, setFinderQuery] = useState('');
  const [showHint, setShowHint] = useState(true);

  // 외부 서비스 추가 폼 상태
  const [svcName, setSvcName] = useState('');
  const [svcCategory, setSvcCategory] = useState<ExternalServiceCategory>('ai');
  const [svcRole, setSvcRole] = useState('');
  const [svcDocsUrl, setSvcDocsUrl] = useState('');

  const clearSelection = useCallback(() => {
    setSelectedPlanetId(null);
    setSelectedSatelliteId(null);
    setShowAddService(false);
  }, []);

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

  const viewOptionsVisible = showViewOptions && !(isMobile && selectedPlanet);
  const finderVisible = showFinder && viewMode === '3d' && !(isMobile && selectedPlanet);
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.isComposing || event.defaultPrevented) return;

      if (finderVisible) setShowFinder(false);
      else if (viewOptionsVisible) setShowViewOptions(false);
      else if (viewMode !== '3d' || !selectedPlanet) return;
      else if (showAddService) setShowAddService(false);
      else if (selectedSatellite) setSelectedSatelliteId(null);
      else clearSelection();

      event.preventDefault();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [clearSelection, finderVisible, selectedPlanet, selectedSatellite, showAddService, viewMode, viewOptionsVisible]);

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

  const planetAnglesRef = useRef<Map<string, number>>(new Map());
  const satAnglesRef = useRef<Map<string, number>>(new Map());

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    solarGroup: THREE.Group;
    sunHandle: SunSystemHandle | null;
    pickables: THREE.Object3D[];
    planetOrbits: Array<{
      projectId: string;
      pivot: THREE.Group;
      orbitRadius: number;
      angle: number;
      orbitSpeed: number;
      rotator: THREE.Object3D;
      cloud: THREE.Object3D | null;
      rotSpeed: number;
      /** 행성 본체(대기·고리 포함) — 최소 화면 크기 보정 스케일 대상 */
      body: THREE.Object3D;
      radius: number;
      displayScale: number;
      orbitLine: THREE.Line;
      trail: THREE.Line;
    }>;
    halo: THREE.Mesh;
    satelliteOrbits: Array<{
      mesh: THREE.Object3D;
      ring: THREE.Object3D;
      pivot: THREE.Group;
      radius: number;
      angle: number;
      tilt: number;
      speed: number;
      satId: string;
      projectId: string;
    }>;
    labelAnchors: SolarLabelAnchor[];
    hoveredPlanetId: string | null;
    hoveredSatId: string | null;
    camTargetGoal: THREE.Vector3 | null;
    camPosGoal: THREE.Vector3 | null;
    station: StationLayer;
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

  // 작업공간(정거장 모드)으로 들어가면 행성 선택 카드를 닫는다
  useEffect(() => {
    if (!stationMode) return;
    setSelectedPlanetId(null);
    setSelectedSatelliteId(null);
    setShowAddService(false);
  }, [stationMode]);

  // 1. WebGL 씬 + 은하수·성운 우주 환경 + 항성 중심 조명 + 비활성 탭 렌더링 중지
  const canRender3d = viewMode === '3d' && !isLoading && !error && planets.length > 0;
  useEffect(() => {
    if (!canRender3d) return;
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 960;
    const height = container.clientHeight || 640;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: effectiveQuality === 'high',
        powerPreference: effectiveQuality === 'mobile' ? 'low-power' : 'high-performance',
      });
    } catch {
      setViewMode('list');
      return;
    }

    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, effectiveQuality === 'mobile' ? 1.5 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#02040a');

    // 레퍼런스처럼 태양계를 비스듬히 내려다보는 광활한 시네마틱 카메라
    const camera = new THREE.PerspectiveCamera(46, width / height, 0.2, 1600);
    camera.position.set(0, 30, 82);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.maxDistance = 320;
    controls.minDistance = 4.5;
    controls.target.set(0, -1.5, 0);

    // 은하수 + 성운 + 다층 별빛 우주 환경 (바닥 격자·좌표축 완전 배제)
    const cosmos = createCosmicEnvironment(effectiveQuality);
    scene.add(cosmos);

    // 태양 중심 조명 + 행성 밤 쪽이 까맣게 뭉개지지 않도록 은은한 우주 청색 반사광 보강
    scene.add(new THREE.AmbientLight('#4a6696', 0.48));
    scene.add(new THREE.HemisphereLight('#7aa6e8', '#1c2944', 0.36));
    const sunLight = new THREE.PointLight('#fff4dc', 4.4, 0, 0.08);
    sunLight.position.set(0, 0, 0);
    scene.add(sunLight);

    const solarGroup = new THREE.Group();
    scene.add(solarGroup);

    // 호버 행성 강조용 빌보드 헤일로 (하나를 재사용)
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(1, 1.075, 72),
      new THREE.MeshBasicMaterial({ color: '#cfe9ff', transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }),
    );
    halo.visible = false;
    halo.renderOrder = 5;
    scene.add(halo);

    // 태양 위 작업 정거장 + 작업 셔틀 (작업공간 실행 상태를 비행으로 보여줌)
    const station = createStationLayer();
    scene.add(station.root);
    station.syncRuns(useStationStore.getState().runs);
    const unsubscribeStation = useStationStore.subscribe((s) => station.syncRuns(s.runs));

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      solarGroup,
      sunHandle: null,
      pickables: [],
      planetOrbits: [],
      halo,
      satelliteOrbits: [],
      labelAnchors: [],
      hoveredPlanetId: null,
      hoveredSatId: null,
      camTargetGoal: null,
      camPosGoal: null,
      station,
    };

    const raycaster = new THREE.Raycaster();
    const pickPosition = new THREE.Vector3();
    const pointer = new THREE.Vector2();
    let selectionPress: { pointerId: number; x: number; y: number } | null = null;

    const movedBeyondTap = (event: PointerEvent, press: { x: number; y: number }) =>
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6;

    const pickHit = (clientX: number, clientY: number): SolarPick | null => {
      const refs = sceneRefs.current;
      if (!refs) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects([...refs.pickables, ...refs.station.pickables()], true);
      for (const h of hits) {
        let obj: THREE.Object3D | null = h.object;
        while (obj) {
          const { pickType, projectId, satId, sessionId } = obj.userData;
          if (pickType === 'station') return { pickType };
          if (typeof projectId === 'string') {
            if (pickType === 'planet') return { pickType, projectId };
            if (pickType === 'ship' && typeof sessionId === 'string') return { pickType, projectId, sessionId };
            if (pickType === 'satellite' && typeof satId === 'string') return { pickType, projectId, satId };
          }
          obj = obj.parent;
        }
      }
      // 작게 그린 행성도 주변 몇 픽셀까지 선택할 수 있게 한다. 실제 메시 클릭을 우선한다.
      let nearest: { pickType: 'planet'; projectId: string } | null = null;
      let nearestDistance = PLANET_PICK_RADIUS_PX;
      for (const planet of refs.planetOrbits) {
        pickPosition.copy(planet.pivot.position).project(camera);
        if (pickPosition.z < -1 || pickPosition.z > 1) continue;
        const dx = (pickPosition.x - pointer.x) * rect.width / 2;
        const dy = (pickPosition.y - pointer.y) * rect.height / 2;
        const distance = Math.hypot(dx, dy);
        if (distance >= nearestDistance) continue;
        nearestDistance = distance;
        nearest = { pickType: 'planet', projectId: planet.projectId };
      }
      return nearest;
    };

    const onPointerDown = (e: PointerEvent) => {
      selectionPress = e.isPrimary && e.button === 0
        ? { pointerId: e.pointerId, x: e.clientX, y: e.clientY }
        : null;
      setShowHint(false);
      const refs = sceneRefs.current;
      if (refs) {
        refs.camTargetGoal = null;
        refs.camPosGoal = null;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (selectionPress?.pointerId === e.pointerId && movedBeyondTap(e, selectionPress)) {
        selectionPress = null;
      }
      const hit = pickHit(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      const refs = sceneRefs.current;
      if (refs) {
        // 행성이나 위성에 커서를 올리면 해당 천체의 공전을 잠시 멈춰 클릭 편의성 확보
        refs.hoveredPlanetId = hit?.pickType === 'planet' || hit?.pickType === 'satellite' ? hit.projectId : null;
        refs.hoveredSatId = hit?.pickType === 'satellite' ? String(hit.satId) : null;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (selectionPress?.pointerId !== e.pointerId) return;
      const press = selectionPress;
      selectionPress = null;
      if (e.button !== 0 || movedBeyondTap(e, press)) return;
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
        // 작업공간: 행성을 누르면 그 프로젝트를 작업 대상으로 고른다 (상세 카드 없음)
        if (hit?.pickType === 'planet' || hit?.pickType === 'satellite') stateRef.current.onPickProject?.(String(hit.projectId));
        return;
      }
      if (!hit) {
        clearSelection();
        return;
      }
      if (hit.pickType === 'planet') {
        const clickedId = String(hit.projectId);
        // 이미 선택해 근접 관찰 중인 행성을 한 번 더 클릭하면 바로 Code World로 진입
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

    const onPointerCancel = () => {
      selectionPress = null;
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerCancel);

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
    const labelPosition = new THREE.Vector3();
    const planetScreenRadii = new Map<string, number>();
    const visibleLabelIds = new Set<string>();
    let lastSelection: string | null = null;
    let lastHovered: string | null = null;
    let lastSatellite: string | null = null;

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
        if (controls.target.distanceTo(refs.camTargetGoal) < 0.1) refs.camTargetGoal = null;
      }
      if (refs.camPosGoal) {
        camera.position.lerp(refs.camPosGoal, 0.07);
        if (camera.position.distanceTo(refs.camPosGoal) < 0.2) refs.camPosGoal = null;
      }

      if (stateRef.current.animateMotion) {
        elapsedSec += dt;
        refs.sunHandle?.update(elapsedSec);

        const activeSelectedPlanetId = stateRef.current.selectedPlanetId;
        for (const p of refs.planetOrbits) {
          // 행성 자전 + 구름 회전
          p.rotator.rotation.y += dt * p.rotSpeed;
          if (p.cloud) {
            p.cloud.rotation.y += dt * (p.rotSpeed * 0.45);
          }

          // 케플러식 느린 공전 (커서를 올린 행성만 클릭 안정성을 위해 잠시 일시정지)
          if (refs.hoveredPlanetId !== p.projectId) {
            const prevX = p.pivot.position.x;
            const prevZ = p.pivot.position.z;
            p.angle += dt * p.orbitSpeed;
            planetAnglesRef.current.set(p.projectId, p.angle);
            const nextX = Math.cos(p.angle) * p.orbitRadius;
            const nextZ = Math.sin(p.angle) * p.orbitRadius;
            p.pivot.position.set(nextX, 0, nextZ);
            p.trail.rotation.y = -p.angle;

            // 현재 근접 관찰 중인 행성이 공전할 때 카메라·타겟도 함께 유려하게 추적
            if (activeSelectedPlanetId === p.projectId) {
              const dx = nextX - prevX;
              const dz = nextZ - prevZ;
              controls.target.x += dx;
              controls.target.z += dz;
              camera.position.x += dx;
              camera.position.z += dz;
              if (refs.camTargetGoal) {
                refs.camTargetGoal.x += dx;
                refs.camTargetGoal.z += dz;
              }
              if (refs.camPosGoal) {
                refs.camPosGoal.x += dx;
                refs.camPosGoal.z += dz;
              }
            }
          }
        }

        for (const sat of refs.satelliteOrbits) {
          // 사용자가 마우스를 올렸거나 선택 중인 위성은 공전을 멈춰 클릭/탐색 방해 방지
          const pauseThis =
            refs.hoveredSatId === sat.satId || stateRef.current.selectedSatelliteId === sat.satId;
          if (!pauseThis) {
            sat.angle += dt * sat.speed;
            satAnglesRef.current.set(sat.satId, sat.angle);
            sat.mesh.position.set(
              Math.cos(sat.angle) * sat.radius,
              Math.sin(sat.angle) * sat.radius * Math.sin(sat.tilt),
              Math.sin(sat.angle) * sat.radius * Math.cos(sat.tilt),
            );
            sat.mesh.rotation.y = -sat.angle;
          }
        }
      }

      const selPlanet = stateRef.current.selectedPlanetId;
      const hoverPlanet = refs.hoveredPlanetId;
      const cw = container.clientWidth || 800;
      const ch = container.clientHeight || 600;
      const isSmallScreen = cw < 640;
      // 픽셀/월드 단위 환산 초점거리
      const focalPx = ch / 2 / Math.tan((camera.fov * Math.PI) / 360);
      // 행성을 골라 근접 관찰 중이면 나머지 행성의 최소 크기 보정을 줄여 주인공을 가리지 않게
      const minPx = (isSmallScreen ? MIN_PLANET_PX_MOBILE : MIN_PLANET_PX_DESKTOP) * (selPlanet ? 0.55 : 1);

      // 행성 최소 화면 크기 보정 + 궤도선 강조/감쇠 + 호버 헤일로
      let haloTarget: (typeof refs.planetOrbits)[number] | null = null;
      for (const p of refs.planetOrbits) {
        const dist = Math.max(0.001, camera.position.distanceTo(p.pivot.position));
        const screenR = (p.radius * focalPx) / dist;
        const goal = Math.min(MAX_PLANET_DISPLAY_BOOST, Math.max(1, minPx / Math.max(0.01, screenR)));
        p.displayScale += (goal - p.displayScale) * 0.18;
        p.body.scale.setScalar(p.displayScale);
        planetScreenRadii.set(p.projectId, screenR * p.displayScale);

        const isSel = p.projectId === selPlanet;
        const isHover = p.projectId === hoverPlanet;
        const orbitGoal = isSel ? 0.5 : isHover ? 0.34 : selPlanet ? 0.045 : 0.085;
        const orbitMat = p.orbitLine.material as THREE.LineBasicMaterial;
        orbitMat.opacity += (orbitGoal - orbitMat.opacity) * 0.2;
        const trailMat = p.trail.material as THREE.LineBasicMaterial;
        const trailGoal = selPlanet && !isSel ? 0.35 : 1;
        trailMat.opacity += (trailGoal - trailMat.opacity) * 0.2;
        if (isHover && !isSel) haloTarget = p;
      }
      // 태양 최소 화면 크기: 멀리서도 항성으로 읽히도록 (첫 궤도와 겹치지 않게 최대 2배)
      if (refs.sunHandle) {
        const sunDist = Math.max(0.001, camera.position.length());
        const sunPx = (SUN_RADIUS * focalPx) / sunDist;
        const sunGoal = Math.min(2, Math.max(1, (isSmallScreen ? 24 : 38) / sunPx));
        const sg = refs.sunHandle.group;
        sg.scale.setScalar(sg.scale.x + (sunGoal - sg.scale.x) * 0.18);
      }

      // 작업 정거장 · 셔틀 (공전 일시정지와 무관하게 비행은 계속)
      stationClock += dt;
      refs.station.update(dt, stationClock, {
        camera,
        focalPx,
        smallScreen: isSmallScreen,
        planetPosition: (projectId) => refs.planetOrbits.find((o) => o.projectId === projectId)?.pivot.position ?? null,
        planetRadius: (projectId) => {
          const o = refs.planetOrbits.find((p) => p.projectId === projectId);
          return o ? o.radius * o.displayScale : 1;
        },
        projectColor: (projectId) =>
          stateRef.current.planets.find((p) => p.summary.projectId === projectId)?.biome.land ?? '#9fb4d8',
      });

      if (haloTarget) {
        refs.halo.visible = true;
        refs.halo.position.copy(haloTarget.pivot.position);
        refs.halo.scale.setScalar(haloTarget.radius * haloTarget.displayScale * 1.55);
        refs.halo.quaternion.copy(camera.quaternion);
      } else {
        refs.halo.visible = false;
      }

      // 카메라 거리 기반 위성 LOD: 선택 행성 또는 충분히 가까운 행성만 위성 표시
      for (const sat of refs.satelliteOrbits) {
        const distToCam = camera.position.distanceTo(sat.pivot.position);
        const planet = refs.planetOrbits.find((p) => p.projectId === sat.projectId);
        const boosted = (planet?.displayScale ?? 1) > 1.2;
        sat.ring.visible = sat.projectId === selPlanet;
        sat.mesh.visible = sat.projectId === selPlanet || (distToCam < 115 && !boosted);
      }

      controls.update();
      renderer.render(scene, camera);

      // 매 프레임 카메라 좌표를 적용한다. 겹침 검사와 표시 개수는 별도로 갱신한다.
      frame += 1;
      const selectedSatellite = stateRef.current.selectedSatelliteId;
      const updateLayout = frame % 4 === 0 || selPlanet !== lastSelection ||
        hoverPlanet !== lastHovered || selectedSatellite !== lastSatellite;
      lastSelection = selPlanet;
      lastHovered = hoverPlanet;
      lastSatellite = selectedSatellite;
      const candidates: Array<{
        anchor: SolarLabelAnchor; el: HTMLElement; x: number; y: number; hovered: boolean; priority: number;
      }> = [];
      for (const anchor of refs.labelAnchors) {
        const el = labelElements.current.get(anchor.id);
        if (!el) continue;
        const worldPos = anchor.getPos(labelPosition);
        const dist = camera.position.distanceTo(worldPos);
        const satellite = anchor.kind === 'satellite';
        if (satellite && !anchor.highlighted && (anchor.projectId !== selPlanet || isSmallScreen || dist > 52)) {
          el.style.visibility = 'hidden';
          continue;
        }
        tmpProj.copy(worldPos).project(camera);
        const x = (tmpProj.x * 0.5 + 0.5) * cw;
        const centerY = (-tmpProj.y * 0.5 + 0.5) * ch;
        if (tmpProj.z < -1 || tmpProj.z > 1 || x < -40 || x > cw + 40 || centerY < -20 || centerY > ch + 20) {
          el.style.visibility = 'hidden';
          continue;
        }
        const radius = satellite ? 0 : (planetScreenRadii.get(anchor.projectId) ?? 8);
        const hovered = !satellite && anchor.projectId === hoverPlanet;
        const y = centerY + (satellite ? -8 : radius + 5);
        const priority = (anchor.highlighted ? 1000 : 0) + (hovered ? 500 : 0) + radius + (satellite ? 100 : 0);
        candidates.push({ anchor, el, x, y, hovered, priority });
      }
      if (updateLayout) {
        candidates.sort((a, b) => b.priority - a.priority);
        visibleLabelIds.clear();
        const placed: Array<{ l: number; r: number; t: number; b: number }> = [];
        const maxLabels = isSmallScreen ? 10 : 30;
        for (const { anchor, x, y, hovered } of candidates) {
          if (placed.length >= maxLabels) break;
          const width = isSmallScreen ? anchor.mobileWidth : anchor.width;
          const height = anchor.kind === 'satellite' ? 20 : isSmallScreen ? 24 : 25;
          const top = anchor.kind === 'satellite' ? y - height : y;
          const rect = { l: x - width / 2 - 3, r: x + width / 2 + 3, t: top - 2, b: top + height + 2 };
          const overlaps = placed.some((p) => rect.l < p.r && rect.r > p.l && rect.t < p.b && rect.b > p.t);
          if (overlaps && !anchor.highlighted && !hovered) continue;
          placed.push(rect);
          visibleLabelIds.add(anchor.id);
        }
      }

      for (const { anchor, el, x, y, hovered } of candidates) {
        const visible = visibleLabelIds.has(anchor.id);
        const visibility = visible ? 'visible' : 'hidden';
        if (el.style.visibility !== visibility) el.style.visibility = visibility;
        if (!visible) continue;
        const originY = anchor.kind === 'satellite' ? '-100%' : '0px';
        const transform = `translate3d(${Math.round(x * 100) / 100}px, ${Math.round(y * 100) / 100}px, 0px) translate(-50%, ${originY})`;
        if (el.style.transform !== transform) el.style.transform = transform;
        el.classList.toggle('hov', hovered);
        const opacity = selPlanet && !anchor.highlighted && !hovered && anchor.kind === 'planet' ? '0.5' : '1';
        if (el.style.opacity !== opacity) el.style.opacity = opacity;
      }

      const card = selectionCard.current;
      if (card && selPlanet) {
        const selected = candidates.find(({ anchor }) => anchor.kind === 'planet' && anchor.id === selPlanet);
        const width = selectedSatellite ? 340 : PLANET_CARD_WIDTH;
        const left = Math.max(14, Math.min(cw - width - 14, selected ? selected.x + Math.max(90, ch * 0.23) : cw));
        const top = selected ? Math.max(60, Math.min(ch - 330, selected.y - 40)) : 70;
        const leftStyle = `${Math.round(left)}px`;
        const topStyle = `${Math.round(top)}px`;
        if (card.style.left !== leftStyle) card.style.left = leftStyle;
        if (card.style.top !== topStyle) {
          card.style.top = topStyle;
          card.style.maxHeight = `calc(100% - ${Math.round(top) + 70}px)`;
        }
      }

      // 정거장 · 셔틀 라벨 (행성 라벨과 별도 층: 항상 표시)
      const nextStation: ProjectedStationLabel[] = [];
      for (const a of refs.station.labelAnchors()) {
        tmpProj.copy(a.position).project(camera);
        if (tmpProj.z > 1) continue;
        const sx = (tmpProj.x * 0.5 + 0.5) * cw;
        const sy = (-tmpProj.y * 0.5 + 0.5) * ch;
        if (sx < -60 || sx > cw + 60 || sy < -30 || sy > ch + 30) continue;
        const r = (a.worldRadius * focalPx) / Math.max(0.001, camera.position.distanceTo(a.position));
        nextStation.push({ id: a.id, kind: a.kind, text: a.text, sub: a.sub, status: a.status, x: sx, y: a.kind === 'station' ? sy + Math.max(r * 0.9, 16) + 6 : sy - Math.max(r, 6) - 6 });
      }
      const previousStation = stationLabelsRef.current;
      for (const label of nextStation) {
        const element = stationLabelElements.current.get(label.id);
        if (element) positionStationLabel(element, label);
      }
      if (previousStation.length !== nextStation.length || nextStation.some((label, index) => {
        const previous = previousStation[index];
        return !previous || label.id !== previous.id || label.status !== previous.status ||
          label.text !== previous.text || label.sub !== previous.sub;
      })) setStationLabels(nextStation);
      stationLabelsRef.current = nextStation;
    };

    // 브라우저 탭 비활성화 시 렌더링 완전 중지 -> 배터리·GPU 절약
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
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerCancel);
      disposeCelestialTree(cosmos);
      disposeCelestialTree(solarGroup);
      disposeCelestialTree(halo);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      sceneRefs.current = null;
    };
  }, [canRender3d, clearSelection, effectiveQuality]);

  // 2. 태양 + 프로젝트 행성 + 금빛 궤도 + 인공위성 구성
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !canRender3d) return;

    const { solarGroup } = refs;
    while (solarGroup.children.length > 0) {
      const c = solarGroup.children.pop()!;
      solarGroup.remove(c);
      disposeCelestialTree(c);
    }

    const pickables: THREE.Object3D[] = [];
    const planetOrbits: typeof refs.planetOrbits = [];
    const satelliteOrbits: typeof refs.satelliteOrbits = [];
    const labelAnchors: typeof refs.labelAnchors = [];

    // 발광 태양 (GLSL 플라즈마 광구 + 다층 코로나)
    const sunHandle = createSunSystem(effectiveQuality);
    solarGroup.add(sunHandle.group);
    refs.sunHandle = sunHandle;

    const orbitSegs = effectiveQuality === 'mobile' ? 72 : 128;

    for (const model of planets) {
      const { summary, radius, satellites } = model;
      const isSelected = selectedPlanetId === summary.projectId;
      const orbitR = model.displayOrbitRadius;
      const liveAngle = planetAnglesRef.current.get(summary.projectId) ?? summary.angleRad;
      planetAnglesRef.current.set(summary.projectId, liveAngle);
      const px = Math.cos(liveAngle) * orbitR;
      const pz = Math.sin(liveAngle) * orbitR;

      // 궤도선: 전체 원은 아주 옅게(선택·호버 시에만 또렷하게), 행성 뒤에는 짧은 빛 꼬리로 방향감만 전달
      const orbitPts: THREE.Vector3[] = [];
      for (let i = 0; i <= orbitSegs; i += 1) {
        const a = (i / orbitSegs) * Math.PI * 2;
        orbitPts.push(new THREE.Vector3(Math.cos(a) * orbitR, 0, Math.sin(a) * orbitR));
      }
      const orbitLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(orbitPts),
        new THREE.LineBasicMaterial({
          color: isSelected ? '#7dd3fc' : '#a9bde0',
          transparent: true,
          opacity: isSelected ? 0.5 : 0.085,
          depthWrite: false,
        }),
      );
      solarGroup.add(orbitLine);

      const trailSegs = effectiveQuality === 'mobile' ? 20 : 36;
      const trailSpan = Math.min(1.1, 9 / orbitR); // 궤도와 무관하게 비슷한 호 길이
      const trailPos = new Float32Array((trailSegs + 1) * 3);
      const trailCol = new Float32Array((trailSegs + 1) * 4);
      const trailColor = new THREE.Color(isSelected ? '#7dd3fc' : model.biome.atmosphere);
      for (let i = 0; i <= trailSegs; i += 1) {
        const t = i / trailSegs;
        const a = -trailSpan * (1 - t);
        trailPos.set([Math.cos(a) * orbitR, 0, Math.sin(a) * orbitR], i * 3);
        trailCol.set([trailColor.r, trailColor.g, trailColor.b, Math.pow(t, 1.7) * 0.62], i * 4);
      }
      const trailGeom = new THREE.BufferGeometry();
      trailGeom.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
      trailGeom.setAttribute('color', new THREE.BufferAttribute(trailCol, 4));
      const trail = new THREE.Line(
        trailGeom,
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 1, depthWrite: false }),
      );
      trail.rotation.y = -liveAngle;
      solarGroup.add(trail);

      // 행성·선택링·인공위성을 하나로 묶어 공전시키는 피벗 그룹
      const planetPivot = new THREE.Group();
      planetPivot.position.set(px, 0, pz);
      solarGroup.add(planetPivot);

      // 실사 절차적 천체 행성 (구면 텍스처 + 대기 산란 셰이더 + 구름 + 고리 + 은은한 MiniPoly 디테일)
      const celestial = createCelestialPlanet(model, effectiveQuality);
      celestial.root.userData = { pickType: 'planet', projectId: summary.projectId };
      planetPivot.add(celestial.root);
      pickables.push(celestial.root);

      // 안쪽 궤도는 조금 더 경쾌하게, 바깥쪽 궤도는 유유히 공전 (케플러식 완만한 속도)
      const orbitSpeed = 0.055 / Math.pow(Math.max(10, orbitR) / 18, 0.72);
      planetOrbits.push({
        projectId: summary.projectId,
        pivot: planetPivot,
        orbitRadius: orbitR,
        angle: liveAngle,
        orbitSpeed,
        rotator: celestial.rotator,
        cloud: celestial.cloudMesh,
        rotSpeed: 0.075 + (summary.planetSeed % 5) * 0.014,
        body: celestial.root,
        radius,
        displayScale: refs.planetOrbits.find((o) => o.projectId === summary.projectId)?.displayScale ?? 1,
        orbitLine,
        trail,
      });
      celestial.root.scale.setScalar(planetOrbits[planetOrbits.length - 1]!.displayScale);

      // 행성 선택 시 절제된 시안 오비탈 타겟 링
      if (isSelected) {
        const ringR = model.biome.hasRing ? radius * 2.4 : radius * 1.38;
        const selPts: THREE.Vector3[] = [];
        for (let i = 0; i <= 64; i += 1) {
          const a = (i / 64) * Math.PI * 2;
          selPts.push(new THREE.Vector3(Math.cos(a) * ringR, 0, Math.sin(a) * ringR));
        }
        const targetRing = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(selPts),
          new THREE.LineBasicMaterial({
            color: '#38bdf8',
            transparent: true,
            opacity: 0.72,
            depthWrite: false,
          }),
        );
        planetPivot.add(targetRing);
      }

      labelAnchors.push({
        id: summary.projectId,
        width: estimateLabelWidth(summary.project.name, 13),
        mobileWidth: estimateLabelWidth(summary.project.name, 12.5),
        getPos: (out) => out.copy(planetPivot.position),
        kind: 'planet',
        projectId: summary.projectId,
        highlighted: isSelected,
      });

      // 행성 주변 인공위성 (단일 공유 소궤도 링으로 겹침 제거 + 최대 4개 위성 균등 배치)
      const satBaseBoost = model.biome.hasRing ? radius * 0.85 : 0;
      let sharedSatRing: THREE.Object3D | null = null;
      if (satellites.length > 0) {
        const sharedR = satellites[0]!.orbitRadius + satBaseBoost;
        const satPts: THREE.Vector3[] = [];
        for (let i = 0; i <= 56; i += 1) {
          const a = (i / 56) * Math.PI * 2;
          satPts.push(new THREE.Vector3(Math.cos(a) * sharedR, 0, Math.sin(a) * sharedR));
        }
        sharedSatRing = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(satPts),
          new THREE.LineBasicMaterial({
            color: '#94a3b8',
            transparent: true,
            opacity: isSelected ? 0.34 : 0.0,
            depthWrite: false,
          }),
        );
        planetPivot.add(sharedSatRing);
      }

      for (const sat of satellites) {
        const isSatSel = selectedSatelliteId === sat.id;
        const satOrbitR = sat.orbitRadius + satBaseBoost;
        const liveSatAngle = satAnglesRef.current.get(sat.id) ?? sat.initialAngle;
        satAnglesRef.current.set(sat.id, liveSatAngle);

        const satMesh = createSpaceSatelliteMesh(sat.color, sat.isGroup);
        satMesh.position.set(
          Math.cos(liveSatAngle) * satOrbitR,
          Math.sin(liveSatAngle) * satOrbitR * Math.sin(sat.orbitTilt),
          Math.sin(liveSatAngle) * satOrbitR * Math.cos(sat.orbitTilt),
        );
        satMesh.userData = {
          pickType: 'satellite',
          projectId: summary.projectId,
          satId: sat.id,
        };
        planetPivot.add(satMesh);
        pickables.push(satMesh);

        satelliteOrbits.push({
          mesh: satMesh,
          ring: sharedSatRing!,
          pivot: planetPivot,
          radius: satOrbitR,
          angle: liveSatAngle,
          tilt: sat.orbitTilt,
          speed: 0.2,
          satId: sat.id,
          projectId: summary.projectId,
        });

        labelAnchors.push({
          id: sat.id,
          width: estimateLabelWidth(sat.label, 11.5),
          mobileWidth: estimateLabelWidth(sat.label, 11.5),
          getPos: (out) => {
            out.copy(planetPivot.position).add(satMesh.position);
            out.y += 0.65;
            return out;
          },
          kind: 'satellite',
          projectId: summary.projectId,
          highlighted: isSatSel,
        });
      }
    }

    refs.pickables = pickables;
    refs.planetOrbits = planetOrbits;
    refs.satelliteOrbits = satelliteOrbits;
    refs.labelAnchors = labelAnchors;
  }, [planets, selectedPlanetId, selectedSatelliteId, canRender3d, effectiveQuality]);

  // 3. 시네마틱 기본 카메라 & 행성 근접 관찰(현재 공전 위치 기준 태양빛 3/4 앵글) 부드러운 이동
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !canRender3d) return;

    if (selectedPlanet) {
      const liveAngle =
        planetAnglesRef.current.get(selectedPlanet.summary.projectId) ?? selectedPlanet.summary.angleRad;
      const curX = Math.cos(liveAngle) * selectedPlanet.displayOrbitRadius;
      const curZ = Math.sin(liveAngle) * selectedPlanet.displayOrbitRadius;
      const portrait = Math.min(2.1, Math.max(1, 1.15 / Math.max(0.35, refs.camera.aspect)));
      const dist = Math.max(11, selectedPlanet.radius * (selectedPlanet.biome.hasRing ? 7 : 6)) * portrait;
      // 태양(0,0,0)에서 행성으로 향하는 벡터 기준으로 약 52° 측면에서 바라봐 낮/밤 명암과 대기를 극적으로 표현
      const toSunAngle = Math.atan2(-curZ, -curX);
      const viewAngle = toSunAngle + 0.9;
      const target = new THREE.Vector3(curX, 0, curZ);
      const pos = new THREE.Vector3(curX + Math.cos(viewAngle) * dist, dist * 0.34, curZ + Math.sin(viewAngle) * dist);
      // 상세 카드(데스크톱: 우측, 모바일: 하단 시트)에 가리지 않도록 행성을 화면 좌측/상단으로 비켜 둔다
      const forward = target.clone().sub(pos).normalize();
      const offset = isMobile
        ? new THREE.Vector3(0, -dist * 0.2, 0)
        : forward.clone().cross(new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(dist * 0.2);
      refs.camTargetGoal = target.add(offset);
      refs.camPosGoal = pos.add(offset);
    } else {
      // 가장 바깥 표시 궤도 전체가 화면 가로·세로에 모두 들어오도록 거리를 계산 (약 50° 부감)
      const maxOrbit = planets.reduce((m, p) => Math.max(m, p.displayOrbitRadius), 24) + 4;
      const cam = refs.camera;
      const vHalf = (cam.fov * Math.PI) / 360;
      const hHalf = Math.atan(Math.tan(vHalf) * cam.aspect);
      const portrait = cam.aspect < 0.9;
      const elev = portrait ? 1.2 : 0.88; // 세로 화면은 더 내려다봐 궤도 원판이 화면 세로도 활용하도록
      const distW = maxOrbit / Math.tan(hHalf);
      const distH = (maxOrbit * Math.sin(elev)) / Math.tan(vHalf);
      // 세로 화면은 가장 바깥 궤도 끝이 살짝 잘리는 대신 행성을 크게 (최소 화면 크기 보정이 원거리 행성을 보장)
      const dist = Math.max(40, Math.max(distW, distH) * (portrait ? 0.86 : 1.1));
      refs.controls.maxDistance = Math.max(320, dist * 1.7);
      if (stationMode) {
        // 작업공간: 정거장을 조금 가까이, 작업 패널(데스크톱 우측 · 모바일 하단)에 가리지 않는 쪽으로 비켜 잡는다
        // 정거장이 주인공으로 크게 보이되 주변 행성으로 출동하는 셔틀도 보이는 거리
        const d = isMobile ? 46 : 38;
        const target = new THREE.Vector3(STATION_POSITION.x, STATION_POSITION.y - 3, STATION_POSITION.z);
        if (isMobile) target.y -= d * Math.tan(vHalf) * 0.4;
        else target.x += d * Math.tan(hHalf) * 0.36;
        refs.camTargetGoal = target;
        const stationElev = isMobile ? 0.75 : 0.5; // 낮게 비스듬히: 정거장 입체감 + 뒤쪽 궤도까지 보이게
        refs.camPosGoal = target.clone().add(new THREE.Vector3(0, d * Math.sin(stationElev), d * Math.cos(stationElev)));
      } else {
        refs.camTargetGoal = new THREE.Vector3(0, 0, maxOrbit * 0.1); // 원근상 가까운 쪽 궤도가 화면 밖으로 나가지 않게
        refs.camPosGoal = new THREE.Vector3(0, dist * Math.sin(elev), dist * Math.cos(elev));
      }
    }
  }, [selectedPlanet, planets, canRender3d, effectiveQuality, isMobile, stationMode]);

  if (isLoading) {
    return <div className="flex h-full items-center justify-center bg-[#06080e] text-[#7f8799]">태양계 공간을 불러오는 중…</div>;
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center bg-[#06080e] p-6 text-[var(--err)]">
        태양계 조회 오류: {error instanceof Error ? error.message : String(error)}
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
          <h2 className="m-0 text-[15px] font-semibold text-[#e8eaed]">아직 태양계에 행성이 없습니다</h2>
          <p className="mx-auto mt-1.5 max-w-md text-[12.5px] text-[#a9aeb8]">
            프로젝트를 등록하면 고유한 행성이 생기고, 정적 분석 후 Code World와 외부 서비스 위성을 탐험할 수 있습니다.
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

  const setHoveredFromUi = (projectId: string | null) => {
    const refs = sceneRefs.current;
    if (refs) refs.hoveredPlanetId = projectId;
  };

  /** 라벨·행성 목록에서 선택: 이미 선택된 행성을 다시 누르면 행성 클릭과 동일하게 Code World 진입 */
  const selectPlanetFromUi = (projectId: string) => {
    setShowHint(false);
    if (selectedPlanetId === projectId && !selectedSatelliteId) {
      const target = planets.find((p) => p.summary.projectId === projectId);
      if (target && (target.group || target.summary.fileCount > 0)) {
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
    .filter((p) => !finderTerm || p.group?.name.toLowerCase().includes(finderTerm) || (p.group?.members ?? [p.summary]).some(({ project }) =>
      project.name.toLowerCase().includes(finderTerm) || project.slug.includes(finderTerm),
    ));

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
            aria-label="외부 서비스 위성 추가"
          >
            <input className="field" value={svcName} onChange={(e) => setSvcName(e.target.value)} required placeholder="서비스명 (예: OpenAI API)" />
            <select className="field" aria-label="위성 분류" value={svcCategory} onChange={(e) => setSvcCategory(e.target.value as ExternalServiceCategory)}>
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
                위성 등록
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
              {selectedSatellite.isGroup ? ` · 그룹 위성 ${selectedSatellite.services.length}개` : ''}
            </div>
          </div>
          <button type="button" className="btn ghost ic" onClick={() => setSelectedSatelliteId(null)} aria-label="위성 닫기">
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
                title="위성 삭제"
                aria-label={`${svc.name} 위성 삭제`}
                onClick={() => {
                  if (window.confirm(`${svc.name} 위성을 삭제할까요?`)) {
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
                aria-label="위성 분류"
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
                  {p.group ? `국가 ${p.group.members.length} · 파일 ${p.summary.fileCount}`
                    : `국가 ${p.summary.countryCount} · 도시 ${p.summary.cityCount} · 파일 ${p.summary.fileCount} · 위성 ${p.summary.services.length}`}
                </div>
                <button type="button" className="btn pri justify-center" onClick={() => onEnterCodeWorld(p.summary.project.slug)}>
                  <WorldIcon /> {p.group ? '통합 행성 열기' : 'Code World 진입'}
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
            {planets.map(({ summary }) => (
              <button
                key={summary.projectId}
                ref={(el) => bindLabel(summary.projectId, el)}
                type="button"
                tabIndex={-1}
                style={{ visibility: 'hidden' }}
                className={`solar-label absolute left-0 top-0 ${selectedPlanetId === summary.projectId ? 'sel' : ''}`}
                onMouseEnter={() => setHoveredFromUi(summary.projectId)}
                onMouseLeave={() => setHoveredFromUi(null)}
                onClick={() => stationMode ? onPickProject?.(summary.projectId) : selectPlanetFromUi(summary.projectId)}
              >
                {summary.project.name}
              </button>
            ))}
            {selectedPlanet?.satellites.map((satellite) => (
              <div
                key={satellite.id}
                ref={(el) => bindLabel(satellite.id, el)}
                style={{ visibility: 'hidden', textShadow: '0 1px 3px rgba(0,0,0,.7)' }}
                className={`solar-sat-label absolute left-0 top-0 whitespace-nowrap ${selectedSatelliteId === satellite.id ? 'on' : ''}`}
              >
                {satellite.label}
              </div>
            ))}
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
                  ref={(el) => bindStationLabel(lbl.id, el)}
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
                  ref={(el) => bindStationLabel(lbl.id, el)}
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
              ref={selectionCard}
              className="panel anim-card absolute z-30 flex flex-col overflow-y-auto p-3.5"
              style={{
                left: 14,
                top: 70,
                width: selectedSatellite ? 340 : PLANET_CARD_WIDTH,
                maxHeight: 'calc(100% - 140px)',
                boxShadow: 'var(--shadow)',
              }}
            >
              {selectedSatellite ? satelliteCardBody : planetCardBody}
            </div>
          )}

          {/* 모바일 시트 */}
          {isMobile && !stationMode && (
            <BottomSheet open={Boolean(selectedPlanet)} height={selectedSatellite || showAddService ? 420 : 214} label="행성 상세">
              {selectedSatellite ? satelliteCardBody : planetCardBody}
            </BottomSheet>
          )}
        </>
      )}

      {/* 우하단: 보기 옵션 · 전체 보기 */}
      {!(isMobile && selectedPlanet) && !stationMode && (
        <div className="absolute bottom-3.5 right-3.5 z-30 flex gap-1.5" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
          {finderVisible && (
            <div
              className="panel anim-card absolute bottom-12 right-0 flex flex-col overflow-hidden"
              style={{ boxShadow: 'var(--shadow)', width: isMobile ? 'min(320px, calc(100vw - 28px))' : 288, maxHeight: isMobile ? '56vh' : 'min(440px, calc(100vh - 140px))' }}
              role="dialog"
              aria-label="행성 찾기"
            >
              <div className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
                <Search className="h-4 w-4 shrink-0 opacity-60" />
                <input
                  autoFocus={!isMobile}
                  className="min-w-0 flex-1 border-0 bg-transparent text-[14px] text-[var(--fg)] outline-none"
                  placeholder={`프로젝트 ${planets.length}개 중 찾기`}
                  aria-label="행성 이름 검색"
                  value={finderQuery}
                  onChange={(e) => setFinderQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && finderRows[0]) {
                      selectPlanetFromUi(finderRows[0].summary.projectId);
                      setShowFinder(false);
                    }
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
              aria-label="행성 찾기"
              aria-expanded={showFinder}
              title="행성 찾기"
              onClick={() => {
                setShowFinder((v) => !v);
                setShowViewOptions(false);
              }}
            >
              <Search className="h-4 w-4" strokeWidth={1.7} />
              {!isMobile && (
                <>
                  행성 찾기 <span className="dim tabular-nums">{planets.length}</span>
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
                    우주
                  </button>
                  <button type="button" className={viewMode === 'list' ? 'on' : ''} onClick={() => setViewMode('list')}>
                    <List className="h-3.5 w-3.5" /> 목록
                  </button>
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
                  aria-label="행성 자전 · 위성 공전 모션"
                  className={`switch ${animateMotion ? 'on' : ''}`}
                  onClick={() => setAnimateMotion((v) => !v)}
                >
                  <i />
                </button>
                모션 (자전 · 공전)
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
            aria-label="보기 옵션 (그래픽 품질 · 모션)"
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
          좌클릭 선택 · 왼쪽 드래그 이동 · 오른쪽 드래그 회전 · 휠 확대 · Esc 뒤로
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
  const { data: wikiData } = useQuery({ queryKey: ['wiki', slug], queryFn: () => api.wiki.list(slug), enabled: hasWorld && !planet.group });
  const { data: knData } = useQuery({
    queryKey: ['knowledge', slug, 'all'],
    queryFn: () => api.knowledge.list(slug, { limit: 500 }),
    enabled: !planet.group,
  });
  const wikiCount = wikiData?.pages.length;
  const staleCount = wikiData?.pages.filter((p) => p.blocks.some((b) => b.isStale)).length ?? 0;
  const knCount = knData?.items.length;
  const sats = planet.satellites;

  if (planet.group) {
    return (
      <div className="flex flex-col gap-2.5">
        <strong className="text-sm">{planet.summary.project.name}</strong>
        <ul aria-label="저장소 국가" className="muted m-0 list-none p-0 text-xs">
          {planet.group.members.map(({ project }) => <li key={project.id} className="py-0.5">{project.name}</li>)}
        </ul>
        <button type="button" className={`btn pri justify-center ${large ? 'tl' : ''}`} onClick={onEnter}>
          <WorldIcon /> 통합 행성 열기
        </button>
      </div>
    );
  }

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
              <span>위성</span>
            </>
          )}
          {isAdmin && (
            <button type="button" className="btn ghost" style={{ height: 20, padding: '0 6px', fontSize: 11 }} onClick={onToggleAddService}>
              <Plus className="h-3 w-3" /> 위성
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
          {!large && <div className="dim text-[11px]">행성을 한 번 더 클릭해도 진입합니다</div>}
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
