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
  type SunSystemHandle,
} from './celestial-assets';
import {
  buildSolarSystemRenderModels,
  SERVICE_CATEGORY_META,
  type SatelliteNode,
  type SolarPlanetRenderModel,
} from './solar-model';

interface SolarSystemViewProps {
  isAdmin: boolean;
  onOpenNewProject: () => void;
  onEnterCodeWorld: (projectSlug: string) => void;
  onJumpToProjectNode: (projectSlug: string, canonicalKey: string) => void;
  onOpenProjectLibrary: (projectSlug: string) => void;
}

interface ProjectedSolarLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  kind: 'planet' | 'satellite';
  highlighted: boolean;
  opacity: number;
}

export const SolarSystemView: React.FC<SolarSystemViewProps> = ({
  isAdmin,
  onOpenNewProject,
  onEnterCodeWorld,
  onJumpToProjectNode,
  onOpenProjectLibrary,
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
  const [stageSize, setStageSize] = useState({ w: 1280, h: 800 });
  const isMobile = useIsMobile();
  const [selectedPlanetId, setSelectedPlanetId] = useState<string | null>(null);
  const [selectedSatelliteId, setSelectedSatelliteId] = useState<string | null>(null);
  const [showAddService, setShowAddService] = useState<boolean>(false);
  const [labels, setLabels] = useState<ProjectedSolarLabel[]>([]);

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
    }>;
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
    labelAnchors: Array<{
      id: string;
      text: string;
      getPos: () => THREE.Vector3;
      kind: 'planet' | 'satellite';
      projectId: string;
      highlighted: boolean;
    }>;
    hoveredPlanetId: string | null;
    hoveredSatId: string | null;
    camTargetGoal: THREE.Vector3 | null;
    camPosGoal: THREE.Vector3 | null;
  } | null>(null);

  const stateRef = useRef({
    animateMotion,
    selectedPlanetId,
    selectedSatelliteId,
    planets,
    onEnterCodeWorld,
  });
  stateRef.current = {
    animateMotion,
    selectedPlanetId,
    selectedSatelliteId,
    planets,
    onEnterCodeWorld,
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

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      solarGroup,
      sunHandle: null,
      pickables: [],
      planetOrbits: [],
      satelliteOrbits: [],
      labelAnchors: [],
      hoveredPlanetId: null,
      hoveredSatId: null,
      camTargetGoal: null,
      camPosGoal: null,
    };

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
      const hits = raycaster.intersectObjects(refs.pickables, true);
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
      const refs = sceneRefs.current;
      if (refs) {
        refs.camTargetGoal = null;
        refs.camPosGoal = null;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const hit = pickHit(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      const refs = sceneRefs.current;
      if (refs) {
        // 행성이나 위성에 커서를 올리면 해당 천체의 공전을 잠시 멈춰 클릭 편의성 확보
        refs.hoveredPlanetId = hit?.projectId ? String(hit.projectId) : null;
        refs.hoveredSatId = hit?.pickType === 'satellite' ? String(hit.satId) : null;
      }
    };

    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      const hit = pickHit(e.clientX, e.clientY);
      if (!hit) {
        setSelectedPlanetId(null);
        setSelectedSatelliteId(null);
        setShowAddService(false);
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

      // 카메라 거리 기반 위성 LOD: 행성을 선택했을 때만 소궤도 링을 표시해 전체 태양계 가독성 극대화
      const selPlanet = stateRef.current.selectedPlanetId;
      for (const sat of refs.satelliteOrbits) {
        const distToCam = camera.position.distanceTo(sat.pivot.position);
        sat.ring.visible = sat.projectId === selPlanet;
        sat.mesh.visible = sat.projectId === selPlanet || distToCam < 115;
      }

      controls.update();
      renderer.render(scene, camera);

      // 5프레임마다 거리 기반 간결 라벨 투영 (행성 이름 중심, 최소 HUD)
      frame += 1;
      if (frame % 5 === 0) {
        const cw = container.clientWidth || 800;
        const ch = container.clientHeight || 600;
        const isSmallScreen = cw < 640;
        const nextLabels: ProjectedSolarLabel[] = [];

        for (const a of refs.labelAnchors) {
          const worldPos = a.getPos();
          const dist = camera.position.distanceTo(worldPos);

          if (a.kind === 'satellite') {
            if (a.projectId !== selPlanet && !a.highlighted) continue;
            if (isSmallScreen && !a.highlighted) continue;
            if (dist > 52 && !a.highlighted) continue;
          }

          tmpProj.copy(worldPos).project(camera);
          if (tmpProj.z > 1) continue;
          const sx = (tmpProj.x * 0.5 + 0.5) * cw;
          const sy = (-tmpProj.y * 0.5 + 0.5) * ch;
          if (sx < -40 || sx > cw + 40 || sy < -20 || sy > ch + 20) continue;

          const opacity = a.highlighted
            ? 1
            : a.kind === 'planet'
              ? Math.max(0.42, Math.min(0.95, 1.15 - dist / 240))
              : 0.88;

          nextLabels.push({
            id: a.id,
            text: a.text,
            x: sx,
            y: sy,
            kind: a.kind,
            highlighted: a.highlighted,
            opacity,
          });
        }
        setLabels(nextLabels.slice(0, isSmallScreen ? 8 : 20));
      }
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
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('click', onClick);
      disposeCelestialTree(cosmos);
      disposeCelestialTree(solarGroup);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      sceneRefs.current = null;
    };
  }, [canRender3d, effectiveQuality]);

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
      const liveAngle = planetAnglesRef.current.get(summary.projectId) ?? summary.angleRad;
      planetAnglesRef.current.set(summary.projectId, liveAngle);
      const px = Math.cos(liveAngle) * summary.orbitRadius;
      const pz = Math.sin(liveAngle) * summary.orbitRadius;

      // 레퍼런스 스타일의 섬세한 황금·샴페인 동심원 공전 궤도선
      const orbitPts: THREE.Vector3[] = [];
      for (let i = 0; i <= orbitSegs; i += 1) {
        const a = (i / orbitSegs) * Math.PI * 2;
        orbitPts.push(new THREE.Vector3(Math.cos(a) * summary.orbitRadius, 0, Math.sin(a) * summary.orbitRadius));
      }
      const orbitLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(orbitPts),
        new THREE.LineBasicMaterial({
          color: isSelected ? '#7dd3fc' : '#c9a66b',
          transparent: true,
          opacity: isSelected ? 0.65 : 0.26,
          depthWrite: false,
        }),
      );
      solarGroup.add(orbitLine);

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
      const orbitSpeed = 0.055 / Math.pow(Math.max(10, summary.orbitRadius) / 18, 0.72);
      planetOrbits.push({
        projectId: summary.projectId,
        pivot: planetPivot,
        orbitRadius: summary.orbitRadius,
        angle: liveAngle,
        orbitSpeed,
        rotator: celestial.rotator,
        cloud: celestial.cloudMesh,
        rotSpeed: 0.075 + (summary.planetSeed % 5) * 0.014,
      });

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
        text: summary.project.name,
        getPos: () => new THREE.Vector3(planetPivot.position.x, radius + 0.88, planetPivot.position.z),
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
          text: sat.label,
          getPos: () =>
            new THREE.Vector3(
              planetPivot.position.x + satMesh.position.x,
              planetPivot.position.y + satMesh.position.y + 0.65,
              planetPivot.position.z + satMesh.position.z,
            ),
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
      const curX = Math.cos(liveAngle) * selectedPlanet.summary.orbitRadius;
      const curZ = Math.sin(liveAngle) * selectedPlanet.summary.orbitRadius;
      const portrait = Math.min(2.1, Math.max(1, 1.15 / Math.max(0.35, refs.camera.aspect)));
      const dist = Math.max(6.8, selectedPlanet.radius * (selectedPlanet.biome.hasRing ? 4.4 : 3.4)) * portrait;
      // 태양(0,0,0)에서 행성으로 향하는 벡터 기준으로 약 52° 측면에서 바라봐 낮/밤 명암과 대기를 극적으로 표현
      const toSunAngle = Math.atan2(-curZ, -curX);
      const viewAngle = toSunAngle + 0.9;
      refs.camTargetGoal = new THREE.Vector3(curX, 0, curZ);
      refs.camPosGoal = new THREE.Vector3(
        curX + Math.cos(viewAngle) * dist,
        dist * 0.34,
        curZ + Math.sin(viewAngle) * dist,
      );
    } else {
      const maxOrbit = planets.reduce((m, p) => Math.max(m, p.summary.orbitRadius), 24);
      // 세로 화면(모바일)은 가로 시야가 좁으므로 궤도 전체가 들어오도록 거리를 늘린다
      const aspectBoost = Math.min(2.1, Math.max(1, 1.15 / Math.max(0.35, refs.camera.aspect)));
      const dist = Math.min(165, Math.max(54, maxOrbit * 1.48)) * aspectBoost;
      refs.camTargetGoal = new THREE.Vector3(0, -1.5, 0);
      refs.camPosGoal = new THREE.Vector3(0, dist * 0.36, dist * 0.96);
    }
  }, [selectedPlanet, planets, canRender3d, effectiveQuality]);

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
                  국가 {p.summary.countryCount} · 도시 {p.summary.cityCount} · 파일 {p.summary.fileCount} · 위성 {p.summary.services.length}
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

          {/* 행성 이름 라벨 (선택 시 나머지는 흐리게) */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {labels.map((lbl) => {
              const dim = selectedPlanet && lbl.kind === 'planet' && !lbl.highlighted;
              return (
                <div
                  key={lbl.id}
                  style={{
                    transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -100%)`,
                    opacity: dim ? Math.min(lbl.opacity, 0.55) : lbl.opacity,
                    textShadow: '0 1px 3px rgba(0,0,0,.6)',
                  }}
                  className={`absolute whitespace-nowrap transition-opacity duration-150 ${
                    lbl.kind === 'satellite'
                      ? 'rounded px-1.5 py-0.5 text-[10.5px] text-[#c9ced8]'
                      : `text-[12px] text-[#e8eaed] ${lbl.highlighted ? 'font-semibold' : 'font-medium'}`
                  }`}
                >
                  {lbl.text}
                </div>
              );
            })}
          </div>

          {/* 선택 카드 (데스크톱) — 선택했을 때만 */}
          {!isMobile && selectedPlanet && (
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
          {isMobile && (
            <BottomSheet open={Boolean(selectedPlanet)} height={selectedSatellite || showAddService ? 420 : 214} label="행성 상세">
              {selectedSatellite ? satelliteCardBody : planetCardBody}
            </BottomSheet>
          )}
        </>
      )}

      {/* 우하단: 보기 옵션 · 전체 보기 */}
      {!(isMobile && selectedPlanet) && (
        <div className="absolute bottom-3.5 right-3.5 z-30 flex gap-1.5" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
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
            style={isMobile ? { width: 44, height: 44 } : undefined}
            aria-label="보기 옵션 (그래픽 품질 · 모션)"
            aria-expanded={showViewOptions}
            title="보기 옵션"
            onClick={() => setShowViewOptions((v) => !v)}
          >
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            className="btn ic"
            style={isMobile ? { width: 44, height: 44 } : undefined}
            aria-label="전체 보기 (F)"
            title="전체 보기 (F)"
            onClick={clearSelection}
          >
            <Maximize className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>
      )}

      {!isMobile && viewMode === '3d' && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 text-[11.5px] text-[#7f8799]">
          드래그 회전 · 휠 확대 · Ctrl K 프로젝트 찾기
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
