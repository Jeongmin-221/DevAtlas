import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Anchor,
  CheckCircle2,
  Code2,
  ExternalLink,
  FolderPlus,
  List,
  Maximize,
  Minus,
  Plus,
  RefreshCw,
  Satellite,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { BottomSheet, LibraryIcon, Logo, useIsMobile } from '../../components/space/primitives';
import { isFindShortcut } from '../../components/space/find-shortcut';
import {
  CodeOverviewSchema,
  type CodeNodeDescription,
  type ExternalService,
  type ExternalServiceCategory,
  type PersistedBuilding,
} from '@devatlas/shared';
import { api } from '../../api/client';
import { describeCodeNode } from '../../components/space/code-summary';
import { useWorkspaceStore } from '../../stores/workspace';
import {
  buildSolarSystemRenderModels,
  SERVICE_CATEGORY_META,
  type SatelliteNode,
  type SolarPlanetRenderModel,
} from '../solar-system/solar-model';
import type { StationLabelAnchor } from '../workspace/station-layer';
import { useStationStore } from '../workspace/station-store';
import { disposeMapTree, loadMapAssets, type MapAssetPack } from './map-assets';
import { advanceMapCamera, clampTargetToPanBounds, computeAnalysisPanBounds, type MapPanBounds } from './map-camera';
import { buildWorldMapLayout, hexToWorld, LAND_TILE_HEIGHT, type WorldMapLayout, mapAspectBucket } from './map-layout';
import { buildWorldMapScene, type WorldMapScene } from './map-scene';
import { createHqLayer, HQ_POSITION, type HqLayer } from './hq-layer';
import { createSceneLighting } from './scene-lighting';
import {
  buildCodeCityLayout,
  buildCodeCityScene,
  edgeRelation,
  resolveCodeCityConnections,
  toFileCanonicalKey,
  type CityLink,
  type BuildingConnection,
  type CodeBuildingSpot,
  type CodeCityScene,
  type CodeDistrict,
  type CodePick,
  type CodeRoleResolver,
  CONNECTION_RELATION_META,
  shortDistrictName,
  spotRole,
} from './code-city';
import { analyzedRole, buildCodeInsight, type CodeInsight, type SymbolInfo } from './code-insight';
import { FeatureFilter, FileDataFlow, RelationLegend, RoleEvidence, SymbolExplorer } from './CodeInsightSections';
import { buildStreetMesh } from './map-scene';
import { readStoredTimeOfDayMode, TIME_OF_DAY_STORAGE_KEY, type TimeOfDayMode } from '../code-world/world-environment';
import { CODE_ROLES, CODE_ROLE_META, UNCLASSIFIED_META, classifyCodeRole, type CodeRole } from '../code-world/code-role';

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
/** 구역 이름표 크기 캐시 (매 프레임 레이아웃 읽기를 피한다) */
const labelSizes = new WeakMap<HTMLElement, { w: number; h: number }>();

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
  const labelEls = useRef(new Map<string, HTMLElement>());
  const stationLabelEls = useRef(new Map<string, HTMLElement>());
  const districtLabelEls = useRef(new Map<string, HTMLElement>());
  const portLabelEl = useRef<HTMLButtonElement | null>(null);
  const selectionCardWrapEl = useRef<HTMLDivElement | null>(null);
  const selectionCardPanelEl = useRef<HTMLDivElement | null>(null);
  const bindEl = (map: Map<string, HTMLElement>, id: string, el: HTMLElement | null) => {
    if (el) map.set(id, el);
    else map.delete(id);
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
  const finderInput = useRef<HTMLInputElement>(null);
  const focusFinderWhenOpen = useRef(false);
  const [overviewRequest, setOverviewRequest] = useState(0);
  const projectHoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listScrollingUntil = useRef(0);
  const listPointerDown = useRef(false);
  const [showHint, setShowHint] = useState(true);
  // 분석 모드: 대륙 하나에 시점을 고정하고 그 위에 코드베이스 도시를 세운다
  const [analysisId, setAnalysisId] = useState<string | null>(null);
  const mapOrbitBeforeAnalysis = useRef<THREE.Vector3 | null>(null);
  const [codePick, setCodePick] = useState<CodePick | null>(null);
  const [analysisPort, setAnalysisPort] = useState<{ satId: string | null } | null>(null);
  const [listedFile, setListedFile] = useState<PersistedBuilding | null>(null);
  const [focusDistrict, setFocusDistrict] = useState<string | null>(null);
  /** 범례에서 고른 역할 지구 (그 역할 건물만 밝게) */
  const [focusRole, setFocusRole] = useState<CodeRole | null>(null);
  /** 기능 축 선택 (로그인 등): 관련 건물 · 관계만 강조 */
  const [focusFeature, setFocusFeature] = useState<string | null>(null);
  /** 함수 · 클래스 선택: 호출 대상 · 호출자 탐색 */
  const [focusSymbol, setFocusSymbol] = useState<string | null>(null);
  useEffect(() => {
    setFocusRole(null);
    setFocusFeature(null);
    setFocusSymbol(null);
  }, [analysisId]);
  const [districtLabels, setDistrictLabels] = useState<Array<{ key: string; name: string; title: string; role: CodeRole; color: string; x: number; y: number }>>([]);
  const [portLabel, setPortLabel] = useState<{ label: string; title: string; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!showFinder || !focusFinderWhenOpen.current) return;
    focusFinderWhenOpen.current = false;
    finderInput.current?.focus();
    finderInput.current?.select();
  }, [showFinder]);

  useEffect(() => {
    if (viewMode !== '3d' || stationMode || analysisId) return;
    const openProjectSearch = (event: KeyboardEvent) => {
      if (!isFindShortcut(event)) return;
      const { searchModalOpen, settingsOpen, newProjectOpen } = useWorkspaceStore.getState();
      if (searchModalOpen || settingsOpen || newProjectOpen) return;
      const input = finderInput.current;
      if (input) {
        event.preventDefault();
        input.focus();
        input.select();
      } else if (isMobile && !selectedPlanetId && containerRef.current) {
        event.preventDefault();
        focusFinderWhenOpen.current = true;
        setShowViewOptions(false);
        setShowFinder(true);
      }
    };
    window.addEventListener('keydown', openProjectSearch, true);
    return () => window.removeEventListener('keydown', openProjectSearch, true);
  }, [viewMode, stationMode, analysisId, isMobile, selectedPlanetId]);

  useEffect(() => () => {
    if (projectHoverTimer.current !== null) {
      clearTimeout(projectHoverTimer.current);
      projectHoverTimer.current = null;
    }
  }, [viewMode, isMobile, stationMode, analysisId]);

  useEffect(() => {
    function onEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.repeat || event.isComposing || event.defaultPrevented) return;
      if (showFinder) setShowFinder(false);
      else if (showViewOptions) setShowViewOptions(false);
      else if (listedFile) setListedFile(null);
      else if (analysisPort) setAnalysisPort(null);
      else if (focusSymbol) setFocusSymbol(null);
      else if (codePick) setCodePick(null);
      else if (focusDistrict) setFocusDistrict(null);
      else if (focusRole) setFocusRole(null);
      else if (focusFeature) setFocusFeature(null);
      else if (analysisId) setAnalysisId(null);
      else if (showAddService) setShowAddService(false);
      else if (selectedSatelliteId) setSelectedSatelliteId(null);
      else if (selectedPlanetId) setSelectedPlanetId(null);
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [showFinder, showViewOptions, showAddService, selectedSatelliteId, selectedPlanetId, listedFile, analysisPort, codePick, focusDistrict, focusRole, focusFeature, focusSymbol, analysisId]);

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

  const analysisPlanet = useMemo(() => planets.find((p) => p.summary.projectId === analysisId) ?? null, [planets, analysisId]);
  const analysisSlug = analysisPlanet?.summary.project.slug ?? null;
  const { data: codeWorldData, isLoading: codeWorldLoading } = useQuery({
    queryKey: ['code-world', analysisSlug],
    queryFn: () => api.analysis.getCodeWorld(analysisSlug!),
    enabled: Boolean(analysisSlug),
  });
  const { data: analysisGraphData } = useQuery({
    queryKey: ['graph', analysisSlug],
    queryFn: () => api.analysis.getGraph(analysisSlug!),
    enabled: Boolean(analysisSlug),
  });
  const { data: analysisDescriptionsData } = useQuery({
    queryKey: ['node-descriptions', analysisSlug],
    queryFn: () => api.analysis.listNodeDescriptions(analysisSlug!),
    enabled: Boolean(analysisSlug),
  });
  const descriptionByKey = useMemo(
    () => new Map((analysisDescriptionsData?.descriptions ?? []).map((d) => [d.canonicalKey, d])),
    [analysisDescriptionsData],
  );
  // 분석기 판정(역할 · 기능 · 함수 호출 · 데이터 흐름) 색인 — 스냅샷당 한 번
  const insight = useMemo(() => buildCodeInsight(analysisGraphData?.graph), [analysisGraphData]);
  const roleOfFileKey = useCallback(
    (fileKey: string, filePath?: string): CodeRole | null => {
      const analyzed = analyzedRole(insight, fileKey);
      return analyzed !== undefined ? analyzed : classifyCodeRole(filePath ?? fileKey.replace(/^file:/, ''));
    },
    [insight],
  );
  const resolveRole = useCallback((file: PersistedBuilding) => analyzedRole(insight, file.canonicalKey), [insight]);
  const codeLayout = useMemo(() => {
    const continent = layout?.continents.find((c) => c.projectId === analysisId);
    const world = codeWorldData?.world;
    return continent && world ? buildCodeCityLayout(continent, world, resolveRole) : null;
  }, [layout, analysisId, codeWorldData, resolveRole]);

  const activeBuildingPick = useMemo<CodePick | null>(() => {
    if (listedFile && codeLayout) {
      const match = codeLayout.buildings.find((b) =>
        b.kind === 'file'
          ? b.building.canonicalKey === listedFile.canonicalKey
          : b.files.some((f) => f.canonicalKey === listedFile.canonicalKey),
      );
      if (match) return match;
    }
    return codePick;
  }, [listedFile, codeLayout, codePick]);

  // 고른 파일 안의 함수 · 클래스 (함수 단위 호출 탐색)
  const pickedFileKey = listedFile?.canonicalKey ?? (codePick?.kind === 'file' ? codePick.building.canonicalKey : null);
  useEffect(() => {
    if (focusSymbol && insight.symbolByKey.get(focusSymbol)?.fileKey !== pickedFileKey) setFocusSymbol(null);
  }, [pickedFileKey, focusSymbol, insight]);

  const codeConnections = useMemo(
    () =>
      codeLayout && analysisGraphData?.graph
        ? resolveCodeCityConnections(
            codeLayout,
            analysisGraphData.graph.edges,
            activeBuildingPick,
            listedFile,
            { symbolKey: focusSymbol, roleOfFile: (k) => roleOfFileKey(k) },
          )
        : [],
    [codeLayout, analysisGraphData, activeBuildingPick, listedFile, focusSymbol, roleOfFileKey],
  );

  // 기능 선택: 그 기능 파일들 사이의 관계만 길로 그린다 (건물 쌍마다 한 줄)
  const featureFileKeys = useMemo(() => (focusFeature ? insight.filesByFeature.get(focusFeature) ?? null : null), [focusFeature, insight]);
  const featureLinks = useMemo<CityLink[]>(() => {
    if (!featureFileKeys || !codeLayout || !analysisGraphData?.graph) return [];
    const spotOf = new Map<string, CodeBuildingSpot>();
    for (const b of codeLayout.buildings) {
      for (const f of b.kind === 'file' ? [b.building] : b.files) spotOf.set(f.canonicalKey, b);
    }
    const pairs = new Map<string, CityLink>();
    for (const edge of analysisGraphData.graph.edges) {
      if (edge.kind === 'contains') continue;
      const src = toFileCanonicalKey(edge.sourceKey);
      const dst = toFileCanonicalKey(edge.targetKey);
      if (!src || !dst || src === dst || !featureFileKeys.has(src) || !featureFileKeys.has(dst)) continue;
      const from = spotOf.get(src);
      const to = spotOf.get(dst);
      if (!from || !to || from === to) continue;
      const id = `${from.tileKey}:${from.x}>${to.tileKey}:${to.x}`;
      const reverse = `${to.tileKey}:${to.x}>${from.tileKey}:${from.x}`;
      const relation = edgeRelation(edge, roleOfFileKey(dst), roleOfFileKey(src));
      const existing = pairs.get(id) ?? pairs.get(reverse);
      if (existing) {
        if (pairs.has(reverse) && existing.direction === 'out') existing.direction = 'both';
        continue;
      }
      pairs.set(id, { from, to, direction: 'out', relation, inferred: edge.resolution === 'heuristic' });
    }
    return [...pairs.values()].slice(0, 80);
  }, [featureFileKeys, codeLayout, analysisGraphData, roleOfFileKey]);

  const startAnalysis = (projectId: string) => {
    const planet = planets.find(({ summary }) => summary.projectId === projectId);
    if (planet?.group) {
      onEnterCodeWorld(planet.summary.project.slug);
      return;
    }
    const refs = sceneRefs.current;
    if (refs) mapOrbitBeforeAnalysis.current = refs.camera.position.clone().sub(refs.controls.target);
    setAnalysisId(projectId);
    setCodePick(null);
    setAnalysisPort(null);
    setListedFile(null);
    setFocusDistrict(null);
    setSelectedSatelliteId(null);
    setShowAddService(false);
    setShowFinder(false);
  };
  const stopAnalysis = () => {
    setAnalysisId(null);
    setCodePick(null);
    setAnalysisPort(null);
    setListedFile(null);
    setFocusDistrict(null);
  };

  const selectCodePick = (next: CodePick | null) => {
    setCodePick(next);
    if (next) setAnalysisPort(null);
    setListedFile(null);
  };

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
    restoreOrbit: THREE.Vector3 | null;
    station: HqLayer;
    codeCity: CodeCityScene | null;
    districtAnchors: Array<{ key: string; name: string; title: string; role: CodeRole; color: string; pos: THREE.Vector3 }>;
    portAnchor: { label: string; title: string; pos: THREE.Vector3 } | null;
    /** 지도 밖으로 끌고 나가지 못하게 하는 시점 중심 범위 */
    panBounds: MapPanBounds | null;
    /** 분석 모드에서 대륙이 화면 안에 잘 보이게 유지하는 상하좌우 이동 범위 */
    analysisPanBounds: MapPanBounds | null;
    /** 전체 지도에서 허용하는 최대 줌아웃 거리 */
    worldMaxDistance: number;
    /** 마지막으로 카메라를 맞춘 화면(분석 대상 · 선택 대륙 등) — 같은 화면이면 다시 맞추지 않는다 */
    frameKey: string | null;
    /** 그 뒤로 사용자가 직접 끌거나 확대했는지 */
    userAdjusted: boolean;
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
    analysisId,
    focusDistrict,
    setCodePick: selectCodePick,
    setAnalysisPort,
    startAnalysis,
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
    analysisId,
    focusDistrict,
    setCodePick: selectCodePick,
    setAnalysisPort,
    startAnalysis,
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
      codeCity: null,
      districtAnchors: [],
      portAnchor: null,
      panBounds: null,
      analysisPanBounds: null,
      worldMaxDistance: 220,
      frameKey: null,
      userAdjusted: false,
      camTargetGoal: null,
      camPosGoal: null,
      restoreOrbit: null,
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
        refs.restoreOrbit = null;
      }
    };

    const pickCode = (clientX: number, clientY: number): CodePick | null => {
      const refs = sceneRefs.current;
      if (!refs?.codeCity) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      for (const hit of raycaster.intersectObjects(refs.codeCity.pickables, false)) {
        const picked = refs.codeCity.pick(hit);
        if (picked) return picked;
      }
      return null;
    };

    const pickAnalysisPort = (clientX: number, clientY: number): { satId: string | null } | null => {
      const refs = sceneRefs.current;
      const projectId = stateRef.current.analysisId;
      if (!refs?.map || !projectId) return null;
      const handle = refs.map.continents.find((c) => c.projectId === projectId);
      const targets: THREE.Object3D[] = [];
      for (const h of refs.map.harbors) {
        if (h.projectId === projectId) targets.push(h.object);
      }
      if (handle?.port) targets.push(handle.port);
      if (!targets.length) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      for (const hit of raycaster.intersectObjects(targets, true)) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj) {
          if (obj.userData?.pickType === 'satellite') return { satId: String(obj.userData.satId) };
          if (obj.userData?.analysisPort) return { satId: null };
          obj = obj.parent;
        }
      }
      return null;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.buttons !== 0) return;
      if (stateRef.current.analysisId) {
        const overCode = Boolean(pickCode(e.clientX, e.clientY));
        const overPort = !overCode && Boolean(pickAnalysisPort(e.clientX, e.clientY));
        renderer.domElement.style.cursor = overCode || overPort ? 'pointer' : 'grab';
        return;
      }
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
      // 분석 모드: 코드 건물·도서관·해안 항구를 선택한다. 빈 곳을 누르면 선택 해제
      if (stateRef.current.analysisId) {
        const codeHit = pickCode(e.clientX, e.clientY);
        if (codeHit) {
          stateRef.current.setAnalysisPort(null);
          stateRef.current.setCodePick(codeHit);
          return;
        }
        const portHit = pickAnalysisPort(e.clientX, e.clientY);
        if (portHit) {
          stateRef.current.setCodePick(null);
          stateRef.current.setAnalysisPort(portHit);
          return;
        }
        stateRef.current.setCodePick(null);
        stateRef.current.setAnalysisPort(null);
        return;
      }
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
        // 이미 선택해 확대 중인 대륙을 한 번 더 누르면 바로 분석 시작
        if (stateRef.current.selectedPlanetId === clickedId && !stateRef.current.selectedSatelliteId) {
          stateRef.current.startAnalysis(clickedId);
          return;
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
    // 휠 · 핀치 · 드래그를 시작하면 진행 중인 자동 카메라 이동을 멈춘다 (안 멈추면 확대하자마자 원래 거리로 끌려 나간다)
    const onControlStart = () => {
      const refs = sceneRefs.current;
      if (!refs) return;
      refs.camTargetGoal = null;
      refs.camPosGoal = null;
      refs.restoreOrbit = null;
      refs.userAdjusted = true;
    };
    controls.addEventListener('start', onControlStart);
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
    const panAnchor = new THREE.Vector2();
    let panEdge: 'near' | 'far' | null = null;

    const animate = () => {
      if (isDisposed || document.hidden) {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const frameSeconds = (now - prevTime) / 1000;
      const dt = Math.min(0.05, frameSeconds);
      prevTime = now;

      const refs = sceneRefs.current;
      if (!refs) return;

      const framing = advanceMapCamera(controls.target, camera.position, refs, frameSeconds);
      if (!stateRef.current.analysisId && !framing) controls.minDistance = 3.5;
      controls.update();
      if (stateRef.current.analysisId) {
        panEdge = null;
        if (refs.analysisPanBounds && !framing) {
          clampTargetToPanBounds(controls.target, camera.position, refs.analysisPanBounds);
        }
      } else if (refs.panBounds) {
        // At either zoom limit, keep incidental dragging close to the framed point.
        const b = refs.panBounds;
        const t = controls.target;
        const distance = controls.getDistance();
        const edge = distance <= controls.minDistance * 1.35 ? 'near' : distance >= controls.maxDistance * 0.98 ? 'far' : null;
        if (framing || edge !== panEdge) panAnchor.set(t.x, t.z);
        panEdge = edge;
        const radius = edge === 'near' ? 0.6 : edge === 'far' ? 1.1 : Infinity;
        const x = THREE.MathUtils.clamp(panAnchor.x, b.minX, b.maxX);
        const z = THREE.MathUtils.clamp(panAnchor.y, b.minZ, b.maxZ);
        const nx = THREE.MathUtils.clamp(t.x, Math.max(b.minX, x - radius), Math.min(b.maxX, x + radius));
        const nz = THREE.MathUtils.clamp(t.z, Math.max(b.minZ, z - radius), Math.min(b.maxZ, z + radius));
        if (nx !== t.x || nz !== t.z) {
          camera.position.x += nx - t.x;
          camera.position.z += nz - t.z;
          t.x = nx;
          t.z = nz;
        }
      } else {
        panEdge = null;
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
          const goal = stateRef.current.analysisId ? 0 : isSel ? 0.9 : isHover ? 0.55 : 0;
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
      const continentForProject = (projectId: string) => {
        const model = stateRef.current.planets.find(({ summary, group }) =>
          summary.projectId === projectId || group?.members.some((member) => member.projectId === projectId));
        return refs.map?.continents.find((continent) => continent.projectId === model?.summary.projectId);
      };
      refs.station.update(dt, stationClock, {
        camera,
        focalPx,
        smallScreen: isSmallScreen,
        planetPosition: (projectId) => continentForProject(projectId)?.center ?? null,
        planetRadius: (projectId) => continentForProject(projectId)?.radius ?? 2,
        projectColor: (projectId) =>
          stateRef.current.planets.find((p) => p.summary.projectId === projectId)?.biome.land ?? '#9fb4d8',
      });

      renderer.render(scene, camera);

      // 매 프레임 직접 DOM transform 갱신(60fps 밀착 추적) + 목록/상태가 바뀔 때만 React 재렌더
      const fontPx = isSmallScreen ? 12.5 : 13;
      const labelH = isSmallScreen ? 24 : 25;
      const candidates: Array<ProjectedSolarLabel & { priority: number; w: number }> = [];

      const analyzing = Boolean(stateRef.current.analysisId);
      const nextDistricts: Array<{ key: string; name: string; title: string; role: CodeRole; color: string; x: number; y: number }> = [];
      // 이름표 겹침 숨김: 고른 구역 → 큰 구역 순으로 자리를 잡고, 이미 잡힌 자리와 겹치면 숨긴다
      const takenLabels: Array<{ l: number; t: number; r: number; b: number }> = [];
      const focusKey = stateRef.current.focusDistrict;
      const labelOrder = focusKey
        ? [...refs.districtAnchors].sort((a, b) => Number(b.key === focusKey) - Number(a.key === focusKey))
        : refs.districtAnchors;
      for (const d of labelOrder) {
        tmpProj.copy(d.pos).project(camera);
        if (tmpProj.z > 1) continue;
        const dx = (tmpProj.x * 0.5 + 0.5) * cw;
        const dy = (-tmpProj.y * 0.5 + 0.5) * ch;
        nextDistricts.push({ key: d.key, name: d.name, title: d.title, role: d.role, color: d.color, x: dx, y: dy });
        const el = districtLabelEls.current.get(d.key);
        if (!el) continue;
        el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) translate(-50%, -100%)`;
        let size = labelSizes.get(el);
        if (!size) {
          size = { w: el.offsetWidth || d.name.length * 7 + 16, h: el.offsetHeight || 20 };
          labelSizes.set(el, size);
        }
        const { w, h } = size;
        const rect = { l: dx - w / 2 - 3, t: dy - h - 2, r: dx + w / 2 + 3, b: dy + 2 };
        const hidden = takenLabels.some((o) => rect.l < o.r && rect.r > o.l && rect.t < o.b && rect.b > o.t);
        if (!hidden) takenLabels.push(rect);
        el.style.visibility = hidden ? 'hidden' : 'visible';
      }
      setDistrictLabels((prev) =>
        prev.length === nextDistricts.length &&
        prev.every((p, i) => p.key === nextDistricts[i]!.key && p.name === nextDistricts[i]!.name && p.color === nextDistricts[i]!.color)
          ? prev
          : nextDistricts,
      );

      if (refs.portAnchor && analyzing) {
        tmpProj.copy(refs.portAnchor.pos).project(camera);
        if (tmpProj.z <= 1) {
          const px = (tmpProj.x * 0.5 + 0.5) * cw;
          const py = (-tmpProj.y * 0.5 + 0.5) * ch;
          if (portLabelEl.current) {
            portLabelEl.current.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`;
          }
          const nextPort = { label: refs.portAnchor.label, title: refs.portAnchor.title, x: px, y: py };
          setPortLabel((prev) => (prev && prev.label === nextPort.label && prev.title === nextPort.title ? prev : nextPort));
        } else {
          setPortLabel((prev) => (prev === null ? prev : null));
        }
      } else {
        setPortLabel((prev) => (prev === null ? prev : null));
      }

      for (const a of analyzing ? [] : refs.labelAnchors) {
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
        const el = labelEls.current.get(label.id);
        if (el) {
          el.style.transform =
            label.kind === 'satellite'
              ? `translate3d(${label.x.toFixed(1)}px, ${label.y.toFixed(1)}px, 0) translate(-50%, -100%)`
              : `translate3d(${label.x.toFixed(1)}px, ${label.y.toFixed(1)}px, 0) translate(-50%, 0)`;
        }
      }
      setLabels((prev) =>
        prev.length === nextLabels.length &&
        prev.every(
          (p, i) =>
            p.id === nextLabels[i]!.id &&
            p.text === nextLabels[i]!.text &&
            p.highlighted === nextLabels[i]!.highlighted &&
            p.hovered === nextLabels[i]!.hovered &&
            p.opacity === nextLabels[i]!.opacity,
        )
          ? prev
          : nextLabels,
      );

      // 선택된 대륙 상세 카드도 60fps로 즉시 위치 최신화
      const cardWrap = selectionCardWrapEl.current;
      if (cardWrap && selPlanet && !analyzing && !stateRef.current.stationMode) {
        const anchor = refs.labelAnchors.find((a) => a.kind === 'planet' && a.projectId === selPlanet);
        const hasSat = Boolean(selSat);
        const cardW = hasSat ? 340 : 268;
        let left = Math.max(14, cw - cardW - 14);
        let top = 70;
        if (anchor) {
          tmpProj.copy(anchor.pos).project(camera);
          if (tmpProj.z <= 1) {
            const sx = (tmpProj.x * 0.5 + 0.5) * cw;
            const sy = (-tmpProj.y * 0.5 + 0.5) * ch;
            const baseLeft = Math.max(isSmallScreen ? 14 : 204, Math.min(cw - 268 - 14, sx + Math.max(90, ch * 0.23)));
            left = hasSat ? Math.min(baseLeft, cw - 354) : baseLeft;
            top = Math.max(60, Math.min(ch - 330, sy - 40));
          }
        }
        cardWrap.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
        const panelEl = selectionCardPanelEl.current;
        if (panelEl) panelEl.style.maxHeight = `calc(100vh - ${Math.round(top) + 70}px)`;
      }

      // 본부 · 작업 배 라벨 (대륙 라벨과 별도 층: 항상 표시)
      const nextStation: ProjectedStationLabel[] = [];
      for (const a of refs.station.labelAnchors()) {
        tmpProj.copy(a.position).project(camera);
        if (tmpProj.z > 1) continue;
        const sx = (tmpProj.x * 0.5 + 0.5) * cw;
        const sy = (-tmpProj.y * 0.5 + 0.5) * ch;
        if (sx < -60 || sx > cw + 60 || sy < -30 || sy > ch + 30) continue;
        const r = (a.worldRadius * focalPx) / Math.max(0.001, camera.position.distanceTo(a.position));
        const ly = a.kind === 'station' ? sy + Math.max(r * 0.6, 14) + 6 : sy - 6;
        nextStation.push({ id: a.id, kind: a.kind, text: a.text, sub: a.sub, status: a.status, x: sx, y: ly });
        const el = stationLabelEls.current.get(a.id);
        if (el) {
          el.style.transform =
            a.kind === 'station'
              ? `translate3d(${sx.toFixed(1)}px, ${ly.toFixed(1)}px, 0) translate(-50%, 0)`
              : `translate3d(${sx.toFixed(1)}px, ${ly.toFixed(1)}px, 0) translate(-50%, -100%)`;
        }
      }
      setStationLabels((prev) =>
        prev.length === nextStation.length &&
        prev.every(
          (p, i) =>
            p.id === nextStation[i]!.id &&
            p.text === nextStation[i]!.text &&
            p.sub === nextStation[i]!.sub &&
            p.status === nextStation[i]!.status,
        )
          ? prev
          : nextStation,
      );
      frame += 1;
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
      controls.removeEventListener('start', onControlStart);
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
    const routes = new Map<string, Array<{ x: number; z: number }>>();
    for (const continent of layout.continents) {
      routes.set(continent.projectId, continent.hqRoute);
      for (const member of continent.model.group?.members ?? []) routes.set(member.projectId, continent.hqRoute);
    }
    refs.station.setRoutes(routes);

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
    refs.panBounds = layout.bounds;
  }, [planets, layout, mapPack, canRender3d, effectiveQuality]);

  // 분석 모드: 회전은 끄고, 대륙이 잘 보이는 범위 안에서 상하좌우 이동과 확대/축소를 허용한다.
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !canRender3d) return;
    const c = refs.controls;
    c.enableRotate = false;
    c.enablePan = true;
    c.minPolarAngle = 0.12;
    c.maxPolarAngle = 1.36;
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    if (analysisId) {
      c.minDistance = 1.5;
    } else {
      if (!mapOrbitBeforeAnalysis.current) c.minDistance = 3.5;
      c.maxDistance = refs.worldMaxDistance;
      refs.analysisPanBounds = null;
    }
  }, [analysisId, canRender3d, effectiveQuality]);

  // 분석 모드: 모든 대륙의 장식 도시·깃발(및 다른 대륙 항구)을 숨기고, 분석 중인 대륙 위에만 클릭 가능한 코드 도시를 세운다
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !canRender3d || !refs.map || !codeLayout || !analysisId) return;
    if (!mapPack) return;
    const city = buildCodeCityScene(codeLayout, mapPack, buildStreetMesh);
    refs.scene.add(city.root);
    refs.codeCity = city;
    // 큰 구역부터: 이름표가 겹치면 앞(큰 구역) 것만 남긴다
    refs.districtAnchors = [...codeLayout.districts]
      .sort((a, b) => b.files.length - a.files.length)
      .flatMap((d) => d.labelPos ? [{
        key: d.key,
        name: `${shortDistrictName(d.name)} · ${d.files.length}`,
        title: `${d.name} — ${CODE_ROLE_META[d.role].district} · 파일 ${d.files.length}개`,
        role: d.role,
        color: d.color,
        pos: d.labelPos,
      }] : []);
    const continents = refs.map.continents;
    const harbors = refs.map.harbors;
    for (const c of continents) {
      c.city.visible = false;
      c.flag.visible = false;
      if (c.port && c.projectId !== analysisId) c.port.visible = false;
    }
    for (const h of harbors) {
      if (h.projectId !== analysisId) h.object.visible = false;
    }
    // 지형을 회색 쪽으로 눌러 구역 바닥색과 역할 건물이 먼저 읽히게 한다
    const tintLand = (hex: string) => {
      const tint = new THREE.Color(hex);
      for (const c of continents) {
        c.group.getObjectByName('continent-land')?.traverse((o) => {
          const mesh = o as THREE.InstancedMesh;
          if (!mesh.isInstancedMesh) return;
          for (let i = 0; i < mesh.count; i += 1) mesh.setColorAt(i, tint);
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        });
      }
    };
    tintLand('#c4c9d1');
    return () => {
      tintLand('#ffffff');
      refs.scene.remove(city.root);
      disposeMapTree(city.root);
      refs.codeCity = null;
      refs.districtAnchors = [];
      for (const c of continents) {
        c.city.visible = true;
        c.flag.visible = true;
        if (c.port) c.port.visible = true;
      }
      for (const h of harbors) {
        h.object.visible = true;
      }
      setDistrictLabels([]);
    };
  }, [codeLayout, analysisId, canRender3d, mapPack, layout, effectiveQuality]);

  // 함수 단위 탐색: 다른 파일의 함수로 넘어가면 그 건물을 고르고, 지나온 함수는 trail에 쌓는다
  const [symbolTrail, setSymbolTrail] = useState<string[]>([]);
  const goToSymbol = (symbolKey: string | null, fileKey: string) => {
    if (codeLayout && fileKey !== pickedFileKey) {
      const spot = codeLayout.buildings.find((b) =>
        b.kind === 'file' ? b.building.canonicalKey === fileKey : b.files.some((f) => f.canonicalKey === fileKey));
      if (spot) {
        setCodePick(spot);
        setListedFile(spot.kind === 'group' ? spot.files.find((f) => f.canonicalKey === fileKey) ?? null : null);
        setAnalysisPort(null);
      }
    }
    setFocusSymbol(symbolKey && insight.symbolByKey.has(symbolKey) ? symbolKey : null);
  };

  // 고른 건물 · 구역 · 역할 · 기능 강조와 관계 길 (색 = 관계 종류, 화살표 = 방향, 점선 = 추론)
  useEffect(() => {
    const from = activeBuildingPick && activeBuildingPick.kind !== 'library' ? activeBuildingPick : null;
    const links: CityLink[] = from
      ? codeConnections.map((c) => ({ from, to: c.target, direction: c.direction, relation: c.relation, inferred: c.inferred }))
      : featureLinks;
    sceneRefs.current?.codeCity?.highlight({
      pick: activeBuildingPick,
      districtKey: focusDistrict,
      focusRole,
      focusFileKeys: featureFileKeys,
      links,
    });
  }, [activeBuildingPick, focusDistrict, focusRole, codeLayout, codeConnections, featureLinks, featureFileKeys]);

  // 분석 모드: 대륙 항구 위치 이름표 앵커 유지
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !canRender3d || !analysisId || !layout || !analysisPlanet) {
      if (refs) refs.portAnchor = null;
      setPortLabel(null);
      return;
    }
    const continent = layout.continents.find((c) => c.projectId === analysisId);
    if (!continent) {
      refs.portAnchor = null;
      setPortLabel(null);
      return;
    }
    const services = analysisPlanet.summary.services;
    const label = services.length > 0 ? `항구 · ${services.length}` : '항구';
    const title = services.length > 0
      ? `외부 서비스 항구: ${services.map((s) => s.name).join(', ')}`
      : '외부 서비스 항구';
    refs.portAnchor = {
      label,
      title,
      pos: new THREE.Vector3(continent.port.x, LAND_TILE_HEIGHT + 1.15, continent.port.z),
    };
    return () => {
      if (refs) refs.portAnchor = null;
      setPortLabel(null);
    };
  }, [analysisId, layout, analysisPlanet, canRender3d]);

  const zoomAnalysis = (factor: number) => {
    const refs = sceneRefs.current;
    if (!refs) return;
    const { camera, controls } = refs;
    const target = refs.camTargetGoal ?? controls.target;
    const offset = (refs.camPosGoal ?? camera.position).clone().sub(target);
    const distance = THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance);
    refs.camPosGoal = target.clone().add(offset.setLength(distance));
  };

  const focusAnalysisPort = () => {
    setCodePick(null);
    setListedFile(null);
    setAnalysisPort({ satId: null });
    const refs = sceneRefs.current;
    const continent = analysisId ? layout?.continents.find((c) => c.projectId === analysisId) : null;
    if (!refs || !continent) return;
    const target = new THREE.Vector3(continent.port.x, LAND_TILE_HEIGHT + 0.35, continent.port.z);
    if (refs.analysisPanBounds) {
      target.x = THREE.MathUtils.clamp(target.x, refs.analysisPanBounds.minX, refs.analysisPanBounds.maxX);
      target.z = THREE.MathUtils.clamp(target.z, refs.analysisPanBounds.minZ, refs.analysisPanBounds.maxZ);
    }
    const offset = refs.camera.position.clone().sub(refs.controls.target);
    const dist = THREE.MathUtils.clamp(Math.min(offset.length(), 9.5), refs.controls.minDistance, refs.controls.maxDistance);
    refs.camTargetGoal = target;
    refs.camPosGoal = target.clone().add(offset.setLength(dist));
  };

  // 3. 카메라: 전체 지도 맞춤 / 대륙 확대 / 작업 본부 / 분석
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !canRender3d || !layout) return;
    const cam = refs.camera;
    const vHalf = (cam.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * cam.aspect);
    // 같은 화면에서 창 크기 · 데이터 새로고침 · 화질 변경으로 다시 실행될 때는 범위만 갱신하고,
    // 사용자가 이미 직접 확대 · 이동했다면 카메라를 처음 위치로 되돌리지 않는다
    const frameKey = [
      analysisId ?? '', codeLayout ? 'city' : 'land', selectedPlanet?.summary.projectId ?? '',
      stationMode ? 'hq' : '', isMobile ? 'm' : 'd', overviewRequest,
    ].join('|');
    const sameView = refs.frameKey === frameKey;
    refs.frameKey = frameKey;
    if (!sameView) refs.userAdjusted = false;
    const keepCamera = sameView && refs.userAdjusted;
    const aim = (target: THREE.Vector3, pos: THREE.Vector3) => {
      if (keepCamera) return;
      refs.camTargetGoal = target;
      refs.camPosGoal = pos;
    };

    // 분석: 도시 가운데에 시점을 맞추고 대륙이 잘 보이는 선 안에서 상하좌우 이동 범위를 설정한다
    const analyzed = analysisId ? layout.continents.find((c) => c.projectId === analysisId) : null;
    if (analyzed) {
      refs.restoreOrbit = null;
      // 코드 도시가 서면 도시 범위에, 아직이면 대륙 전체에 맞춘다
      const portrait = Math.min(2.1, Math.max(1, 1.15 / Math.max(0.35, cam.aspect)));
      const focus = codeLayout
        ? { x: codeLayout.center.x, y: codeLayout.center.top * 0.6, z: codeLayout.center.z, r: codeLayout.radius + 1.2 }
        : { x: analyzed.centerX, y: analyzed.maxElevation * 0.4, z: analyzed.centerZ, r: analyzed.radius };
      const dist = Math.min(refs.worldMaxDistance, Math.max(6.5, focus.r * 2.6) * portrait);
      const elev = 0.8;
      const target = new THREE.Vector3(focus.x, focus.y, focus.z);
      const boundPoints: Array<{ x: number; z: number }> = analyzed.land.map((t) => ({ x: t.x, z: t.z }));
      if (codeLayout) {
        for (const d of codeLayout.districts) {
          for (const cell of d.cells) boundPoints.push({ x: cell.x, z: cell.z });
        }
      }
      refs.analysisPanBounds = computeAnalysisPanBounds(
        boundPoints,
        { x: focus.x, z: focus.z, radius: focus.r },
        { isMobile },
      );
      refs.controls.maxDistance = Math.min(refs.worldMaxDistance, Math.max(dist * 1.6, focus.r * 4.2));
      aim(target, target.clone().add(new THREE.Vector3(0, dist * Math.sin(elev), dist * Math.cos(elev))));
      return;
    }

    refs.controls.maxDistance = refs.worldMaxDistance;
    refs.analysisPanBounds = null;

    if (mapOrbitBeforeAnalysis.current) {
      refs.restoreOrbit = mapOrbitBeforeAnalysis.current;
      mapOrbitBeforeAnalysis.current = null;
    }
    const continent = selectedPlanet ? layout.continents.find((c) => c.projectId === selectedPlanet.summary.projectId) : null;
    if (continent) {
      const portrait = Math.min(2.1, Math.max(1, 1.15 / Math.max(0.35, cam.aspect)));
      const dist = Math.min(refs.controls.maxDistance, Math.max(8.5, continent.radius * 3.7) * portrait);
      const target = new THREE.Vector3(continent.centerX, continent.maxElevation * 0.5, continent.centerZ);
      const orbitOffset = (refs.restoreOrbit?.clone() ?? cam.position.clone().sub(refs.controls.target)).setLength(dist);
      const pos = target.clone().add(orbitOffset);
      // 상세 카드(데스크톱: 우측, 모바일: 하단 시트)에 가리지 않도록 대륙을 화면 좌측/상단으로 비켜 둔다
      const offset = isMobile ? new THREE.Vector3(0, 0, dist * 0.22) : new THREE.Vector3(dist * 0.24, 0, 0);
      aim(target.add(offset), pos.add(offset));
      return;
    }

    if (stationMode) {
      // 작업공간: 본부 섬을 가까이, 작업 패널(데스크톱 우측 · 모바일 하단)에 가리지 않는 쪽으로
      const d = isMobile ? 21 : 15;
      const target = HQ_POSITION.clone();
      if (isMobile) target.z += d * Math.tan(vHalf) * 0.45;
      else target.x += d * Math.tan(hHalf) * 0.4;
      const elev = isMobile ? 0.95 : 0.78;
      aim(target, target.clone().add(new THREE.Vector3(0, d * Math.sin(elev), d * Math.cos(elev))));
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
    // 실제 육지에 맞춘 후 전체 보기에서 조금만 더 축소할 수 있게 한다.
    const corners: THREE.Vector3[] = layout.hqLand.map((tile) => new THREE.Vector3(tile.x, 2, tile.z));
    for (const c of layout.continents) {
      for (const tile of c.land) {
        corners.push(new THREE.Vector3(tile.x, (tile.elevation ?? 0) + 1.2, tile.z));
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
        return ndc.z < 1 && Math.abs(ndc.x) <= 0.94 && ndc.y >= -0.9 && ndc.y <= topLimit;
      });
    };
    let lo = 8;
    let hi = Math.max(60, layout.extent * 12);
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    refs.worldMaxDistance = hi * 1.08;
    refs.controls.maxDistance = refs.worldMaxDistance;
    aim(target, target.clone().addScaledVector(dir, hi));
  }, [selectedPlanet, layout, canRender3d, effectiveQuality, isMobile, stationMode, mapPack, analysisId, codeLayout, stageSize.w, stageSize.h, overviewRequest]);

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
  const stage = stageSize;
  const cardPos = (() => {
    const refs = sceneRefs.current;
    if (selectedPlanet && refs) {
      const anchor = refs.labelAnchors.find((a) => a.kind === 'planet' && a.projectId === selectedPlanet.summary.projectId);
      if (anchor) {
        const p = anchor.pos.clone().project(refs.camera);
        if (p.z <= 1) {
          const sx = (p.x * 0.5 + 0.5) * stage.w;
          const sy = (-p.y * 0.5 + 0.5) * stage.h;
          return {
            left: Math.max(isMobile ? 14 : 204, Math.min(stage.w - cardWidth - 14, sx + Math.max(90, stage.h * 0.23))),
            top: Math.max(60, Math.min(stage.h - 330, sy - 40)),
          };
        }
      }
    }
    const selectedLabel = selectedPlanet ? labels.find((l) => l.id === selectedPlanet.summary.projectId) ?? null : null;
    return selectedLabel
      ? {
          left: Math.max(isMobile ? 14 : 204, Math.min(stage.w - cardWidth - 14, selectedLabel.x + Math.max(90, stage.h * 0.23))),
          top: Math.max(60, Math.min(stage.h - 330, selectedLabel.y - 40)),
        }
      : { left: Math.max(14, stage.w - cardWidth - 14), top: 70 };
  })();

  const clearSelection = () => {
    queueProjectPreview(null);
    setSelectedPlanetId(null);
    setSelectedSatelliteId(null);
    setShowAddService(false);
    setOverviewRequest((request) => request + 1);
  };

  const setHoveredFromUi = (projectId: string | null) => {
    const refs = sceneRefs.current;
    if (refs) refs.hoveredPlanetId = projectId;
  };

  const markListScrolling = (holdMs = 500) => {
    listScrollingUntil.current = Math.max(listScrollingUntil.current, performance.now() + holdMs);
    if (projectHoverTimer.current !== null) {
      clearTimeout(projectHoverTimer.current);
      projectHoverTimer.current = null;
    }
    setHoveredFromUi(null);
  };

  const queueProjectPreview = (projectId: string | null) => {
    if (projectHoverTimer.current !== null) {
      clearTimeout(projectHoverTimer.current);
      projectHoverTimer.current = null;
    }
    if (projectId && (listPointerDown.current || performance.now() < listScrollingUntil.current)) {
      return;
    }
    setHoveredFromUi(projectId);
    if (isMobile || !projectId) return;
    projectHoverTimer.current = setTimeout(() => {
      projectHoverTimer.current = null;
      if (listPointerDown.current || performance.now() < listScrollingUntil.current) return;
      const refs = sceneRefs.current;
      const continent = refs?.map?.continents.find((item) => item.projectId === projectId);
      if (!refs || !continent || refs.restoreOrbit) return;
      const orbitOffset = refs.camera.position.clone().sub(refs.controls.target);
      refs.camTargetGoal = continent.center.clone();
      refs.camPosGoal = continent.center.clone().add(orbitOffset);
    }, 180);
  };

  /** 라벨 · 대륙 목록에서 선택: 이미 선택된 대륙을 다시 누르면 대륙 클릭과 같이 분석 시작 */
  const selectPlanetFromUi = (projectId: string) => {
    setShowHint(false);
    if (selectedPlanetId === projectId && !selectedSatelliteId) {
      startAnalysis(projectId);
      return;
    }
    setSelectedPlanetId(projectId);
    setSelectedSatelliteId(null);
    setShowAddService(false);
  };

  const finderTerm = finderQuery.trim().toLowerCase();
  const finderRows = [...planets]
    .sort((a, b) => a.summary.project.name.localeCompare(b.summary.project.name))
    .filter((p) => !finderTerm || p.summary.project.name.toLowerCase().includes(finderTerm) || p.summary.project.slug.includes(finderTerm));

  const projectFinder = (
    <>
      <div className={`flex items-center gap-1.5 ${isMobile ? 'border-b border-[var(--line)] px-3 py-2' : 'px-2.5 py-1.5'}`}>
        <Search className={`${isMobile ? 'h-4 w-4' : 'h-3.5 w-3.5'} shrink-0 opacity-60`} aria-hidden="true" />
        <input
          ref={finderInput}
          className={`min-w-0 flex-1 border-0 bg-transparent text-[var(--fg)] outline-none ${isMobile ? 'text-[13px]' : 'text-[12px]'}`}
          placeholder={`프로젝트 ${planets.length}개 중 찾기`}
          aria-label="대륙 이름 검색"
          value={finderQuery}
          onChange={(e) => setFinderQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && finderRows[0]) {
              queueProjectPreview(null);
              selectPlanetFromUi(finderRows[0].summary.projectId);
              if (isMobile) setShowFinder(false);
            } else if (e.key === 'Escape' && (isMobile || finderQuery)) {
              e.preventDefault();
              setFinderQuery('');
              if (isMobile) setShowFinder(false);
            }
          }}
        />
      </div>
      <div
        className="map-project-sidebar-list min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y px-1 py-0.5"
        onWheel={(e) => {
          e.stopPropagation();
          markListScrolling(500);
        }}
        onScroll={() => markListScrolling(500)}
        onPointerDown={(e) => {
          e.stopPropagation();
          listPointerDown.current = true;
          markListScrolling(500);
          const release = () => {
            listPointerDown.current = false;
            markListScrolling(500);
            window.removeEventListener('pointerup', release);
            window.removeEventListener('pointercancel', release);
          };
          window.addEventListener('pointerup', release);
          window.addEventListener('pointercancel', release);
        }}
      >
        {finderRows.length === 0 && <p className="dim m-0 px-2.5 py-2.5 text-[12px]">일치하는 프로젝트가 없습니다.</p>}
        {finderRows.map((p) => {
          const id = p.summary.projectId;
          const on = selectedPlanetId === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={on ? 'location' : undefined}
              title={p.summary.project.name}
              className={`ni ${on ? 'on' : ''}`}
              style={{ height: isMobile ? 44 : 28, width: '100%', paddingInline: isMobile ? 9 : 7 }}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') queueProjectPreview(id);
              }}
              onPointerLeave={() => queueProjectPreview(null)}
              onClick={() => {
                queueProjectPreview(null);
                setShowHint(false);
                setSelectedPlanetId(id);
                setSelectedSatelliteId(null);
                setShowAddService(false);
                if (isMobile) setShowFinder(false);
              }}
            >
              <span className={`${isMobile ? 'h-2.5 w-2.5' : 'h-2 w-2'} shrink-0 rounded-full`} style={{ background: p.biome.land }} />
              <span className={`min-w-0 flex-1 truncate text-left ${isMobile ? 'text-[13px]' : 'text-[12px]'}`}>{p.summary.project.name}</span>
            </button>
          );
        })}
      </div>
    </>
  );

  const planetCardBody = selectedPlanet ? (
    <PlanetSummary
      planet={selectedPlanet}
      large={isMobile}
      isAdmin={isAdmin}
      analyzing={analyzeMutation.isPending && analyzeMutation.variables === selectedPlanet.summary.project.slug}
      onEnter={() => startAnalysis(selectedPlanet.summary.projectId)}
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
            {onOpenStation && (
              <button type="button" className="btn justify-center sm:col-span-2 lg:col-span-3" onClick={onOpenStation}>중앙본부</button>
            )}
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
                <button
                  type="button"
                  className="btn pri justify-center"
                  onClick={() => {
                    setViewMode('3d');
                    setSelectedPlanetId(p.summary.projectId);
                    startAnalysis(p.summary.projectId);
                  }}
                >
                  <Code2 className="h-4 w-4" /> 코드 분석
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 45%, #141d3a, #06080e 72%)' }} />
          <div ref={containerRef} className="absolute inset-0 touch-none" />
          {!isMobile && !stationMode && !analysisId && (
            <nav
              aria-label="프로젝트 목록"
              data-selected={selectedPlanet ? '' : undefined}
              className="panel map-project-sidebar absolute left-3 top-1/2 z-30 flex w-44 -translate-y-1/2 flex-col overflow-hidden"
              style={{ maxHeight: 'min(340px, 46vh)' }}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') markListScrolling(500);
              }}
              onPointerLeave={() => queueProjectPreview(null)}
            >
              {projectFinder}
            </nav>
          )}

          {/* 행성 이름 라벨: 행성 아래 알약형, 겹침 제거, 클릭·호버로 바로 선택 (선택 시 나머지는 흐리게) */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {labels.map((lbl) => {
              if (lbl.kind === 'satellite') {
                return (
                  <div
                    key={lbl.id}
                    ref={(el) => bindEl(labelEls.current, lbl.id, el)}
                    style={{ transform: `translate3d(${lbl.x.toFixed(1)}px, ${lbl.y.toFixed(1)}px, 0) translate(-50%, -100%)`, textShadow: '0 1px 3px rgba(0,0,0,.7)', willChange: 'transform' }}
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
                  ref={(el) => bindEl(labelEls.current, lbl.id, el)}
                  type="button"
                  tabIndex={-1}
                  style={{ transform: `translate3d(${lbl.x.toFixed(1)}px, ${lbl.y.toFixed(1)}px, 0) translate(-50%, 0)`, opacity: dim ? 0.5 : 1, willChange: 'transform' }}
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
                  ref={(el) => bindEl(stationLabelEls.current, lbl.id, el)}
                  type="button"
                  tabIndex={-1}
                  className={`station-label absolute ${stationMode ? 'on' : ''}`}
                  style={{ transform: `translate3d(${lbl.x.toFixed(1)}px, ${lbl.y.toFixed(1)}px, 0) translate(-50%, 0)`, willChange: 'transform' }}
                  onClick={() => onOpenStation?.()}
                >
                  <span className="station-label-title">{lbl.text}</span>
                  <span className="station-label-sub">{lbl.sub}</span>
                </button>
              ) : (
                <div
                  key={lbl.id}
                  ref={(el) => bindEl(stationLabelEls.current, lbl.id, el)}
                  className="ship-label absolute"
                  data-status={lbl.status ?? undefined}
                  style={{ transform: `translate3d(${lbl.x.toFixed(1)}px, ${lbl.y.toFixed(1)}px, 0) translate(-50%, -100%)`, willChange: 'transform' }}
                >
                  <span className="ship-label-dot" />
                  <span className="ship-label-title">{lbl.text}</span>
                  <span className="ship-label-sub">{lbl.sub}</span>
                </div>
              ),
            )}
          </div>

          {/* 선택 카드 (데스크톱) — 선택했을 때만, 60fps 직접 DOM 위치 추적 */}
          {!isMobile && selectedPlanet && !stationMode && !analysisId && (
            <div
              ref={selectionCardWrapEl}
              className="absolute left-0 top-0 z-30"
              style={{
                transform: `translate3d(${(selectedSatellite ? Math.min(cardPos.left, stage.w - 354) : cardPos.left).toFixed(1)}px, ${cardPos.top.toFixed(1)}px, 0)`,
                willChange: 'transform',
              }}
            >
              <div
                ref={selectionCardPanelEl}
                key={selectedPlanet.summary.projectId + (selectedSatellite?.id ?? '')}
                className="panel anim-card flex flex-col overflow-y-auto p-3.5"
                style={{
                  width: selectedSatellite ? 340 : cardWidth,
                  maxHeight: `calc(100vh - ${Math.round(cardPos.top) + 70}px)`,
                  boxShadow: 'var(--shadow)',
                }}
              >
                {selectedSatellite ? satelliteCardBody : planetCardBody}
              </div>
            </div>
          )}

          {/* 모바일 시트 */}
          {isMobile && !stationMode && (
            <BottomSheet open={Boolean(selectedPlanet) && !analysisId} height={selectedSatellite || showAddService ? 420 : 214} label="대륙 상세">
              {selectedSatellite ? satelliteCardBody : planetCardBody}
            </BottomSheet>
          )}

          {/* 분석 모드: 구역(폴더) 이름표 + 분석 패널 */}
          {analysisPlanet && (
            <>
              <div className="pointer-events-none absolute inset-0 overflow-hidden">
                {districtLabels.map((d) => (
                  <button
                    key={d.key}
                    ref={(el) => bindEl(districtLabelEls.current, d.key, el)}
                    type="button"
                    className="pointer-events-auto absolute whitespace-nowrap rounded-md px-2 py-0.5 text-[11.5px] font-semibold text-white shadow"
                    style={{
                      transform: `translate3d(${d.x.toFixed(1)}px, ${d.y.toFixed(1)}px, 0) translate(-50%, -100%)`,
                      willChange: 'transform',
                      background: d.color,
                      opacity: (focusDistrict && focusDistrict !== d.key) || (focusRole && focusRole !== d.role) ? 0.4 : 0.95,
                    }}
                    title={d.title}
                    onClick={() => { setCodePick(null); setAnalysisPort(null); setListedFile(null); setFocusRole(null); setFocusDistrict((k) => (k === d.key ? null : d.key)); }}
                  >
                    {d.name}
                  </button>
                ))}
                {portLabel && (
                  <button
                    ref={portLabelEl}
                    type="button"
                    title={portLabel.title}
                    className="pointer-events-auto absolute inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11.5px] font-semibold text-white shadow"
                    style={{
                      transform: `translate3d(${portLabel.x.toFixed(1)}px, ${portLabel.y.toFixed(1)}px, 0) translate(-50%, -100%)`,
                      willChange: 'transform',
                      background: analysisPort ? '#0284c7' : 'rgba(14, 116, 144, 0.92)',
                      borderColor: analysisPort ? '#7dd3fc' : 'rgba(125, 211, 252, 0.55)',
                    }}
                    onClick={focusAnalysisPort}
                  >
                    <Anchor className="h-3 w-3 shrink-0" />
                    {portLabel.label}
                  </button>
                )}
              </div>
              <div className="absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-30 flex gap-1.5" role="group" aria-label="코드 분석 확대 조작">
                <button type="button" className="btn ic" aria-label="코드 도시 확대" title="코드 도시 확대" onClick={() => zoomAnalysis(0.72)}><Plus size={17} /></button>
                <button type="button" className="btn ic" aria-label="코드 도시 축소" title="코드 도시 축소" onClick={() => zoomAnalysis(1.38)}><Minus size={17} /></button>
              </div>
              <AnalysisPanel
                key={analysisPlanet.summary.projectId}
                planet={analysisPlanet}
                mobile={isMobile}
                loading={codeWorldLoading}
                districts={codeLayout?.districts ?? []}
                buildingCount={codeLayout?.buildings.length ?? 0}
                libraryCount={codeLayout?.libraries.length ?? 0}
                hasWorld={Boolean(codeWorldData?.world)}
                pick={codePick}
                portPick={analysisPort}
                listedFile={listedFile}
                connections={codeConnections}
                descriptionByKey={descriptionByKey}
                focusDistrict={focusDistrict}
                onFocusDistrict={(key) => { setCodePick(null); setAnalysisPort(null); setListedFile(null); setFocusRole(null); setFocusDistrict(key); }}
                focusRole={focusRole}
                onFocusRole={(role) => { setCodePick(null); setAnalysisPort(null); setListedFile(null); setFocusDistrict(null); setFocusRole(role); }}
                onClearPick={() => { setCodePick(null); setAnalysisPort(null); setListedFile(null); }}
                onClearPortPick={() => setAnalysisPort(null)}
                onSelectListedFile={(next) => { setAnalysisPort(null); setListedFile(next); }}
                insight={insight}
                resolveRole={resolveRole}
                focusFeature={focusFeature}
                onFocusFeature={(key) => {
                  setCodePick(null); setAnalysisPort(null); setListedFile(null); setFocusDistrict(null); setFocusRole(null);
                  setFocusFeature(key);
                }}
                focusSymbol={focusSymbol}
                symbolTrail={symbolTrail}
                onFocusSymbol={(key) => { setSymbolTrail([]); setFocusSymbol(key); }}
                onOpenSymbol={(symbol) => {
                  if (focusSymbol) setSymbolTrail((t) => [...t, focusSymbol].slice(-20));
                  goToSymbol(symbol.key, symbol.fileKey);
                }}
                onSymbolBack={() => {
                  const prev = symbolTrail[symbolTrail.length - 1];
                  if (!prev) { setFocusSymbol(null); return; }
                  setSymbolTrail((t) => t.slice(0, -1));
                  const info = insight.symbolByKey.get(prev);
                  if (info) goToSymbol(prev, info.fileKey);
                }}
                onJumpConnection={(target, targetFileKey) => {
                  setCodePick(target);
                  if (target.kind === 'group' && targetFileKey) {
                    const member = target.files.find((f) => f.canonicalKey === targetFileKey) ?? null;
                    setListedFile(member);
                  } else {
                    setListedFile(null);
                  }
                }}
                analyzing={analyzeMutation.isPending}
                onAnalyze={() => analyzeMutation.mutate(analysisPlanet.summary.project.slug)}
                onFocusPort={focusAnalysisPort}
                onOpenLibrary={() => onOpenProjectLibrary(analysisPlanet.summary.project.slug)}
                onClose={stopAnalysis}
              />
              {!isMobile && (
                <div className="pointer-events-none absolute bottom-3.5 left-1/2 z-20 -translate-x-1/2 rounded-full bg-[rgba(15,23,42,0.72)] px-3 py-1 text-[12px] text-[#e2e8f0]">
                  드래그로 이동 · 휠로 확대 · 건물 클릭으로 내용 보기
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* 우하단: 보기 옵션 · 전체 보기 */}
      {!(isMobile && selectedPlanet) && !stationMode && !analysisId && (
        <div className="absolute bottom-3.5 right-3.5 z-30 flex gap-1.5" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
          {isMobile && showFinder && viewMode === '3d' && (
            <div
              className="panel anim-card absolute bottom-12 right-0 flex flex-col overflow-hidden"
              style={{ boxShadow: 'var(--shadow)', width: isMobile ? 'min(320px, calc(100vw - 28px))' : 288, maxHeight: isMobile ? '56vh' : 'min(440px, calc(100vh - 140px))' }}
              role="dialog"
              aria-label="대륙 찾기"
            >
              {projectFinder}
            </div>
          )}
          {isMobile && viewMode === '3d' && (
            <button
              type="button"
              className="btn ic"
              style={{ width: 44, height: 44 }}
              aria-label="대륙 찾기"
              aria-expanded={showFinder}
              title="대륙 찾기"
              onClick={() => {
                setShowFinder((v) => !v);
                setShowViewOptions(false);
              }}
            >
              <Search className="h-4 w-4" strokeWidth={1.7} />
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
      {!isMobile && viewMode === '3d' && showHint && !selectedPlanet && !stationMode && !analysisId && (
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
              <Code2 className="h-4 w-4" /> 코드 분석
            </button>
            <button type="button" className={`btn ${large ? 'tl' : ''}`} onClick={onLibrary} title="도서관에서 이 프로젝트 지식 보기">
              <LibraryIcon size={15} /> 도서관
            </button>
          </div>
          {!large && <div className="dim text-[11px]">대륙을 한 번 더 클릭해도 코드 분석이 열립니다</div>}
        </>
      ) : (
        <div className="flex gap-1.5">
          <button type="button" className={`btn pri flex-1 justify-center ${large ? 'tl' : ''}`} onClick={onAnalyze} disabled={analyzing}>
            <RefreshCw className={`h-3.5 w-3.5 ${analyzing ? 'animate-spin' : ''}`} />
            {analyzing ? '정적 코드 분석 중…' : '정적 코드 분석 시작'}
          </button>
          <button type="button" className={`btn ${large ? 'tl' : ''}`} onClick={onLibrary} title="도서관에서 이 프로젝트 지식 보기">
            <LibraryIcon size={15} /> 도서관
          </button>
        </div>
      )}
      {addServiceForm}
    </div>
  );
};

/** 분석 모드 패널: 구역(폴더) 목록 · 고른 파일 설명/연결/미리보기 */
const AnalysisPanel: React.FC<{
  planet: SolarPlanetRenderModel;
  mobile: boolean;
  loading: boolean;
  districts: CodeDistrict[];
  buildingCount: number;
  libraryCount: number;
  hasWorld: boolean;
  pick: CodePick | null;
  portPick: { satId: string | null } | null;
  listedFile: PersistedBuilding | null;
  connections: BuildingConnection[];
  descriptionByKey: ReadonlyMap<string, CodeNodeDescription>;
  focusDistrict: string | null;
  onFocusDistrict: (key: string | null) => void;
  focusRole: CodeRole | null;
  onFocusRole: (role: CodeRole | null) => void;
  onClearPick: () => void;
  onClearPortPick: () => void;
  onSelectListedFile: (file: PersistedBuilding | null) => void;
  onJumpConnection: (target: CodeBuildingSpot, targetFileKey?: string) => void;
  insight: CodeInsight;
  resolveRole: CodeRoleResolver;
  focusFeature: string | null;
  onFocusFeature: (key: string | null) => void;
  focusSymbol: string | null;
  symbolTrail: ReadonlyArray<string>;
  onFocusSymbol: (key: string | null) => void;
  onOpenSymbol: (symbol: SymbolInfo) => void;
  onSymbolBack: () => void;
  analyzing: boolean;
  onAnalyze: () => void;
  onFocusPort: () => void;
  onOpenLibrary: () => void;
  onClose: () => void;
}> = ({
  planet,
  mobile,
  loading,
  districts,
  buildingCount,
  libraryCount,
  hasWorld,
  pick,
  portPick,
  listedFile,
  connections,
  descriptionByKey,
  onFocusPort,
  onOpenLibrary,
  focusDistrict,
  onFocusDistrict,
  focusRole,
  onFocusRole,
  onClearPick,
  onClearPortPick,
  onSelectListedFile,
  onJumpConnection,
  insight,
  resolveRole,
  focusFeature,
  onFocusFeature,
  focusSymbol,
  symbolTrail,
  onFocusSymbol,
  onOpenSymbol,
  onSymbolBack,
  analyzing,
  onAnalyze,
  onClose,
}) => {
  const slug = planet.summary.project.slug;
  const [showPreview, setShowPreview] = useState(false);
  const selectedDistrict = districts.find((d) => d.key === focusDistrict);
  const scope = pick ?? selectedDistrict?.key ?? null;
  const file = pick?.kind === 'file' ? pick.building : listedFile;
  useEffect(() => setShowPreview(false), [file?.id]);
  const group = pick?.kind === 'group' ? pick : pick ? null : selectedDistrict;
  const clearFile = () => {
    onSelectListedFile(null);
    if (pick?.kind === 'file') onClearPick();
  };
  const nodeInspect = useQuery({
    queryKey: ['node-inspect', slug, file?.canonicalKey],
    queryFn: () => api.analysis.inspectNode(slug, file!.canonicalKey),
    enabled: Boolean(file),
  });
  const preview = useQuery({
    queryKey: ['file-preview', slug, file?.filePath],
    queryFn: () => api.projects.previewFile(slug, file!.filePath),
    enabled: Boolean(file && showPreview),
  });
  const fileDescription = file
    ? (nodeInspect.data?.description ?? descriptionByKey.get(file.canonicalKey) ?? null)
    : null;
  const fileOverview = CodeOverviewSchema.safeParse(nodeInspect.data?.node?.metadata.codeOverview).data;
  const total = districts.reduce((s, d) => s + d.files.length, 0);
  const [unclassifiedCount, roleCounts] = useMemo(() => {
    const counts = new Map<CodeRole, number>();
    let none = 0;
    for (const d of districts) {
      for (const f of d.files) {
        const role = spotRole(f, resolveRole);
        if (role) counts.set(role, (counts.get(role) ?? 0) + 1);
        else none += 1;
      }
    }
    return [none, CODE_ROLES.filter((r) => counts.has(r)).map((role) => ({ role, count: counts.get(role)! }))] as const;
  }, [districts, resolveRole]);
  const [sourceLine, setSourceLine] = useState<number | null>(null);
  useEffect(() => setSourceLine(null), [file?.id]);
  const previewRef = useRef<HTMLPreElement | null>(null);
  useEffect(() => {
    if (!showPreview || !sourceLine || !previewRef.current) return;
    previewRef.current.querySelector(`[data-line="${sourceLine}"]`)?.scrollIntoView({ block: 'center' });
  }, [showPreview, sourceLine, preview.data]);
  const district = pick ? districts.find((d) => d.key === pick.districtKey) : selectedDistrict;
  const dirLabel = (dir: 'out' | 'in' | 'both') => (dir === 'both' ? '↔' : dir === 'out' ? '→' : '←');
  const projectOverviewText = useMemo(() => {
    const raw = planet.summary.project.description.trim();
    if (raw) return raw;
    if (!districts.length) return '정적 분석을 실행하면 코드 구역과 파일 요약이 여기에 표시됩니다.';
    const langCounts = new Map<string, number>();
    for (const d of districts) {
      for (const f of d.files) {
        if (!f.language || f.language === 'other') continue;
        langCounts.set(f.language, (langCounts.get(f.language) ?? 0) + 1);
      }
    }
    const topLangs = [...langCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([lang]) => lang);
    const topDistricts = districts.slice(0, 3).map((d) => d.name).join(' · ');
    const langLead = topLangs.length ? `${topLangs.join(' · ')} 기반 코드베이스로, ` : '';
    return `${langLead}${topDistricts} 등 ${districts.length}개 구역(${total}개 파일)으로 구성되어 있습니다.`;
  }, [planet.summary.project.description, districts, total]);

  return (
    <aside
      aria-label="코드 분석"
      className="panel anim-card absolute z-30 flex flex-col gap-3 overflow-y-auto p-3.5"
      style={
        mobile
          ? { left: 8, right: 8, bottom: 8, maxHeight: '46%', boxShadow: 'var(--shadow)' }
          : { right: 14, top: 58, bottom: 14, width: 320, boxShadow: 'var(--shadow)' }
      }
    >
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: planet.biome.land }} />
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{planet.summary.project.name} 분석</span>
        <button type="button" className="btn ghost" onClick={onClose}>
          <X className="h-3.5 w-3.5" /> 분석 종료
        </button>
      </div>

      {loading ? (
        <p className="dim m-0 text-[12.5px]">코드 도시를 세우는 중…</p>
      ) : !hasWorld ? (
        <div className="flex flex-col gap-2 text-[12.5px]">
          <div className="rounded-md bg-[var(--bg-2)] px-2.5 py-2">
            <div className="sec mb-1">프로젝트 개요</div>
            <p className="m-0 break-words text-[12px] leading-relaxed text-[var(--fg)]">{projectOverviewText}</p>
          </div>
          <p className="dim m-0">아직 이 프로젝트의 분석 결과가 없어요. 분석을 실행하면 폴더가 구역으로 표시돼요.</p>
          <button type="button" className="btn pri justify-center" disabled={analyzing} onClick={onAnalyze}>
            <RefreshCw className={`h-3.5 w-3.5 ${analyzing ? 'animate-spin' : ''}`} /> {analyzing ? '분석 중…' : '분석 실행'}
          </button>
        </div>
      ) : (
        <>
          <section aria-label="프로젝트 개요" className="rounded-md bg-[var(--bg-2)] px-2.5 py-2">
            <div className="mb-1 flex items-center gap-1.5">
              <span className="sec m-0 flex-1">프로젝트 개요</span>
              <button
                type="button"
                className="btn ghost"
                style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                onClick={onFocusPort}
              >
                <Anchor className="h-3 w-3" /> 항구{planet.summary.services.length > 0 ? ` ${planet.summary.services.length}` : ''}
              </button>
              {libraryCount > 0 && (
                <button
                  type="button"
                  className="btn ghost"
                  style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                  onClick={onOpenLibrary}
                >
                  <LibraryIcon size={12} /> 도서관
                </button>
              )}
            </div>
            <p className="m-0 break-words text-[12px] leading-relaxed text-[var(--fg)]">{projectOverviewText}</p>
            <div className="dim mt-1.5 text-[11px]">
              구역 {districts.length} · 파일 {total}
              {buildingCount > 0 ? ` · 건물 ${buildingCount}` : ''}
            </div>
          </section>

          <FeatureFilter insight={insight} focusFeature={focusFeature} onFocusFeature={onFocusFeature} />

          {portPick && !pick && !listedFile ? (() => {
            const matchedSat = portPick.satId
              ? planet.satellites.find((s) => s.id === portPick.satId) ?? null
              : null;
            const services = matchedSat ? matchedSat.services : planet.summary.services;
            return (
              <div className="flex flex-col gap-2 rounded-lg border border-[var(--line)] p-2.5">
                <div className="flex items-start gap-2">
                  <Satellite
                    className="mt-0.5 h-4 w-4 shrink-0"
                    style={{ color: matchedSat?.color ?? '#38bdf8' }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-semibold">
                      {matchedSat ? matchedSat.label : `${planet.summary.project.name} 외부 서비스 항구`}
                    </div>
                    <div className="dim text-[11.5px]">
                      {matchedSat
                        ? SERVICE_CATEGORY_META[matchedSat.category].label
                        : `연결된 외부 서비스 ${services.length}개`}
                    </div>
                  </div>
                  <button type="button" className="btn ghost ic" onClick={onClearPortPick} aria-label="항구 선택 해제">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {services.length === 0 ? (
                  <p className="dim m-0 text-[12px]">이 프로젝트에 등록된 외부 API·서비스가 없습니다. 대륙 선택 카드에서 외부 서비스 항구를 추가할 수 있어요.</p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {services.map((svc) => (
                      <div key={svc.id} className="flex flex-col gap-1 rounded-md bg-[var(--bg-2)] px-2.5 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{svc.name}</span>
                          <span className="dim shrink-0 text-[10.5px]">{SERVICE_CATEGORY_META[svc.category].label}</span>
                        </div>
                        {svc.role && <p className="muted m-0 break-words text-[11.5px] leading-snug">{svc.role}</p>}
                        {svc.evidence.length > 0 && (
                          <div className="dim text-[10.5px] leading-snug">
                            탐지 근거: {svc.evidence.slice(0, 2).join(', ')}
                          </div>
                        )}
                        {svc.docsUrl && (
                          <a href={svc.docsUrl} target="_blank" rel="noreferrer" className="code-link self-start text-[11px]">
                            <ExternalLink className="h-3 w-3" /> 공식 문서
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })() : pick?.kind === 'library' ? (
            <div className="flex flex-col gap-2 rounded-lg border border-[var(--line)] p-2.5">
              <div className="flex items-start gap-2">
                <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: district?.color ?? '#94a3b8' }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-semibold">{planet.summary.project.name} 도서관</div>
                  <div className="dim text-[11.5px]">이 프로젝트의 위키 · 지식 자료가 모이는 곳</div>
                </div>
                <button type="button" className="btn ghost ic" onClick={onClearPick} aria-label="선택 해제">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <button type="button" className="btn pri justify-center" onClick={onOpenLibrary}>
                <LibraryIcon size={14} /> 도서관 열기
              </button>
            </div>
          ) : file ? (
            <div className="flex flex-col gap-2 rounded-lg border border-[var(--line)] p-2.5">
              <div className="flex items-start gap-2">
                <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: district?.color ?? '#94a3b8' }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-semibold">{file.name}</div>
                  <div className="dim break-all text-[11.5px]">{file.filePath}</div>
                </div>
                <button type="button" className="btn ghost ic" onClick={clearFile} aria-label="파일 선택 해제">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <RoleEvidence
                assessment={insight.roleByFile.get(file.canonicalKey)}
                fallbackPathRole={CODE_ROLE_META[classifyCodeRole(file.filePath)].district}
              />
              {(insight.featuresByFile.get(file.canonicalKey) ?? []).length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {insight.featuresByFile.get(file.canonicalKey)!.map((f) => (
                    <button key={f.key} type="button" className="badge" style={{ height: 18, fontSize: 10.5 }} title={f.source === 'name' ? '경로 · 이름 근거' : '의존 관계로 추론'} onClick={() => onFocusFeature(f.key)}>
                      {f.label}{f.source === 'dependency' ? ' · 추론' : ''}
                    </button>
                  ))}
                </div>
              )}

              <div className="rounded-md bg-[var(--bg-2)] px-2.5 py-2">
                <div className="mb-1 flex items-center gap-1.5">
                  <span className="sec m-0 flex-1">건물 설명</span>
                  {fileDescription?.isStale && (
                    <span className="badge" style={{ height: 18, fontSize: 10, color: 'var(--warn)' }}>코드 변경됨</span>
                  )}
                </div>
                {fileDescription ? (
                  <div className="flex flex-col gap-1">
                    <p className="m-0 break-words text-[12px] leading-relaxed text-[var(--fg)]">
                      {fileDescription.summary}
                    </p>
                    {fileDescription.keyPoints.length > 0 && (
                      <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4 text-[11px] leading-relaxed text-[var(--fg-2)]">
                        {fileDescription.keyPoints.slice(0, 3).map((pt, idx) => (
                          <li key={idx} className="break-words">{pt}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : fileOverview?.documentation ? (
                  <p className="muted m-0 break-words text-[12px] leading-relaxed">{fileOverview.documentation.text}</p>
                ) : nodeInspect.isLoading ? (
                  <p className="dim m-0 text-[11.5px]">설명을 불러오는 중…</p>
                ) : nodeInspect.data ? (
                  <p className="muted m-0 break-words text-[12px] leading-relaxed">{describeCodeNode(nodeInspect.data)}</p>
                ) : (
                  <p className="dim m-0 text-[11.5px]">저장된 파일 설명이 없습니다.</p>
                )}
              </div>

              <div className="rounded-md border border-[var(--line)]/80 px-2.5 py-2">
                <div className="mb-1 flex items-center gap-1.5">
                  <span className="sec m-0 flex-1">
                    {focusSymbol ? `${insight.symbolByKey.get(focusSymbol)?.name ?? '함수'}와 연결된 건물` : '연결된 건물'} {connections.length}곳
                  </span>
                </div>
                {connections.length > 0 && <RelationLegend relations={connections.map((c) => c.relation)} />}
                {connections.length === 0 ? (
                  <p className="dim m-0 text-[11.5px]">도시 내 다른 건물과 직접 연결된 정적 참조가 없습니다.</p>
                ) : (
                  <div className="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
                    {connections.slice(0, 14).map((conn, idx) => {
                      const primaryFile = conn.files[0];
                      const label = conn.target.kind === 'file'
                        ? conn.target.building.name
                        : conn.files.length === 1 && primaryFile
                          ? primaryFile.name
                          : `${conn.target.name} (${conn.files.length}개)`;
                      return (
                        <button
                          key={`${conn.target.districtKey}:${conn.target.tileKey}:${idx}`}
                          type="button"
                          className="ni h-auto min-h-7 w-full items-center gap-1.5 px-1.5 py-1 text-left"
                          onClick={() => onJumpConnection(conn.target, primaryFile?.canonicalKey)}
                        >
                          <span className="mono shrink-0 text-[11px]" style={{ color: CONNECTION_RELATION_META[conn.relation].color }}>{dirLabel(conn.direction)}</span>
                          <span className="min-w-0 flex-1 truncate text-[11.5px]">{label}</span>
                          <span className="dim shrink-0 text-[10.5px]">
                            {CONNECTION_RELATION_META[conn.relation].label.replace(' (추론)', '')}{conn.inferred ? ' · 추론' : ''}
                          </span>
                        </button>
                      );
                    })}
                    {connections.length > 14 && (
                      <span className="dim px-1.5 pt-0.5 text-[11px]">외 {connections.length - 14}곳</span>
                    )}
                  </div>
                )}
              </div>

              <SymbolExplorer
                insight={insight}
                fileKey={file.canonicalKey}
                focusSymbol={focusSymbol}
                trail={symbolTrail}
                onFocusSymbol={onFocusSymbol}
                onOpenSymbol={onOpenSymbol}
                onBack={onSymbolBack}
                onShowSource={(line) => { setSourceLine(line); setShowPreview(true); }}
              />
              <FileDataFlow insight={insight} fileKey={file.canonicalKey} />

              <div className="grid grid-cols-3 gap-1.5 text-center text-[11.5px]">
                <div className="rounded-md bg-[var(--bg-2)] py-1">
                  <div className="font-semibold">{file.lineCount}</div>
                  <div className="dim">줄</div>
                </div>
                <div className="rounded-md bg-[var(--bg-2)] py-1">
                  <div className="font-semibold">{file.symbolCount}</div>
                  <div className="dim">심볼</div>
                </div>
                <div className="rounded-md bg-[var(--bg-2)] py-1">
                  <div className="font-semibold">{file.language}</div>
                  <div className="dim">언어</div>
                </div>
              </div>
              {file.isAuxiliary && <div className="dim text-[11.5px]">보조 파일 (테스트 · 설정 등)</div>}
              <button type="button" className="btn w-full justify-center" onClick={() => setShowPreview((v) => !v)}>
                {showPreview ? '미리보기 닫기' : '파일 미리보기'}
              </button>
              {showPreview && (
                <pre ref={previewRef} className="m-0 max-h-72 overflow-auto rounded-md bg-[#0f1724] p-2 text-[11px] leading-snug text-[#e2e8f0]">
                  {preview.isLoading
                    ? '불러오는 중…'
                    : preview.error
                      ? `미리보기를 열 수 없어요: ${preview.error instanceof Error ? preview.error.message : String(preview.error)}`
                      : (() => {
                          const focusedSym = focusSymbol ? insight.symbolByKey.get(focusSymbol) : null;
                          const from = sourceLine ?? 0;
                          const to = focusedSym?.startLine === sourceLine ? focusedSym?.endLine ?? from : from;
                          return (
                            <>
                              {(preview.data?.content ?? '').split('\n').map((text, i) => (
                                <div key={i} data-line={i + 1} style={i + 1 >= from && i + 1 <= to ? { background: 'rgba(250, 204, 21, 0.16)' } : undefined}>
                                  <span className="select-none pr-2 text-[#64748b]">{String(i + 1).padStart(4, ' ')}</span>{text}
                                </div>
                              ))}
                              {preview.data?.truncated ? `… (전체 ${preview.data.totalLines}줄 중 일부)` : null}
                            </>
                          );
                        })()}
                </pre>
              )}
            </div>
          ) : !group ? (
            <p className="dim m-0 text-[12px]">건물이나 구역을 눌러 설명과 연결된 노란 길을 볼 수 있어요.</p>
          ) : null}
          {group && scope && (
            <div hidden={Boolean(file)}>
              <GroupedFileList
                key={typeof scope === 'string' ? scope : `${scope.districtKey}:${group.name}`}
                name={group.name}
                files={group.files}
                descriptionByKey={descriptionByKey}
                connectionCount={pick?.kind === 'group' ? connections.length : 0}
                onSelect={(selected) => onSelectListedFile(selected)}
                onClose={() => {
                  onSelectListedFile(null);
                  if (pick) onClearPick();
                  else onFocusDistrict(null);
                }}
              />
            </div>
          )}

          {roleCounts.length > 0 && (
            <div className="flex flex-col gap-1" aria-label="역할 지구 범례">
              <span className="sec">역할 지구 · 건물 모양</span>
              {roleCounts.map(({ role, count }) => (
                <button
                  key={role}
                  type="button"
                  aria-pressed={focusRole === role}
                  className={`ni flex items-center gap-2 text-left text-[12px] ${focusRole === role ? 'on' : ''}`}
                  style={focusRole && focusRole !== role ? { opacity: 0.55 } : undefined}
                  title={`${CODE_ROLE_META[role].meaning} — 눌러서 이 역할 건물만 보기`}
                  onClick={() => onFocusRole(focusRole === role ? null : role)}
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: CODE_ROLE_META[role].color }} />
                  <span className="font-semibold">{CODE_ROLE_META[role].district}</span>
                  <span className="dim min-w-0 flex-1 truncate">{CODE_ROLE_META[role].meaning}</span>
                  <span className="dim text-[11.5px] tabular-nums">{count}</span>
                </button>
              ))}
              {unclassifiedCount > 0 && (
                <div className="flex items-center gap-2 px-2 text-[12px]" title="정적 근거가 모자라 지구를 정하지 않은 파일 (작업장 건물)">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: UNCLASSIFIED_META.color }} />
                  <span className="font-semibold">{UNCLASSIFIED_META.district}</span>
                  <span className="dim min-w-0 flex-1 truncate">{UNCLASSIFIED_META.meaning}</span>
                  <span className="dim text-[11.5px] tabular-nums">{unclassifiedCount}</span>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col gap-1">
            <span className="sec">기능·폴더 구역</span>
            {districts.map((d) => (
              <button
                key={d.key}
                type="button"
                className={`ni flex items-center gap-2 text-left ${focusDistrict === d.key ? 'on' : ''}`}
                onClick={() => { onSelectListedFile(null); onFocusDistrict(focusDistrict === d.key ? null : d.key); }}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: d.color }} />
                <span className="min-w-0 flex-1 truncate text-[12.5px]">{d.name}</span>
                <span className="dim text-[11.5px] tabular-nums">
                  {d.files.length}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </aside>
  );
};


function GroupedFileList({ name, files, descriptionByKey, connectionCount, onSelect, onClose }: {
  name: string;
  files: PersistedBuilding[];
  descriptionByKey: ReadonlyMap<string, CodeNodeDescription>;
  connectionCount: number;
  onSelect: (file: PersistedBuilding) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(25);
  const term = query.trim().toLowerCase();
  const matching = term ? files.filter((file) => {
    const summary = descriptionByKey.get(file.canonicalKey)?.summary.toLowerCase() ?? '';
    return file.filePath.toLowerCase().includes(term) || summary.includes(term);
  }) : files;
  return (
    <section aria-label="구역 파일 목록" className="flex flex-col gap-2 rounded-lg border border-[var(--line)] p-2.5">
      <div className="flex items-center gap-2">
        <h3 className="m-0 min-w-0 flex-1 break-all text-[13.5px] font-semibold">{name} · {files.length}개 파일</h3>
        <button type="button" className="btn ghost ic" onClick={onClose} aria-label="파일 목록 닫기"><X size={14} /></button>
      </div>
      {connectionCount > 0 && (
        <div className="dim flex items-center gap-1.5 text-[11.5px]">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: '#facc15' }} />
          연결된 건물 {connectionCount}곳을 노란 길로 표시 중
        </div>
      )}
      {files.length > 8 && (
        <input className="field" aria-label="파일 목록 검색" placeholder="파일 이름 · 경로 · 설명" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(25); }} />
      )}
      {matching.slice(0, limit).map((file) => {
        const desc = descriptionByKey.get(file.canonicalKey);
        return (
          <button key={file.id} type="button" className="ni h-auto w-full flex-col items-start gap-0.5 py-1.5 text-left" onClick={() => onSelect(file)}>
            <span className="w-full break-all text-[12px] font-medium">{file.filePath}</span>
            {desc && <span className="dim line-clamp-2 w-full text-[11px] leading-snug">{desc.summary}</span>}
          </button>
        );
      })}
      {matching.length === 0 && <p className="dim m-0 text-[12px]">일치하는 파일이 없습니다.</p>}
      {matching.length > limit && (
        <button type="button" className="btn ghost" onClick={() => setLimit((n) => n + 25)}>파일 더 보기 ({limit}/{matching.length})</button>
      )}
    </section>
  );
}
