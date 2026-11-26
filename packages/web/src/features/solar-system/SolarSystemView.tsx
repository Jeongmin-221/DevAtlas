import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CheckCircle2,
  Code2,
  ExternalLink,
  FolderPlus,
  Globe,
  List,
  Orbit,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Satellite,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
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
}) => {
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [viewMode, setViewMode] = useState<'3d' | 'list'>('3d');
  const [animateMotion, setAnimateMotion] = useState<boolean>(true);
  const [qualityPref, setQualityPref] = useState<'auto' | GraphicsQuality>('auto');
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
      const dist = Math.max(6.8, selectedPlanet.radius * (selectedPlanet.biome.hasRing ? 4.4 : 3.4));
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
      const dist = Math.min(165, Math.max(54, maxOrbit * 1.48));
      refs.camTargetGoal = new THREE.Vector3(0, -1.5, 0);
      refs.camPosGoal = new THREE.Vector3(0, dist * 0.36, dist * 0.96);
    }
  }, [selectedPlanet, planets, canRender3d, effectiveQuality]);

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center bg-[#02040a] text-sm text-slate-400">
        태양계 공간을 불러오는 중...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center bg-[#02040a] p-6 text-sm text-rose-300">
        태양계 조회 오류: {error instanceof Error ? error.message : String(error)}
      </div>
    );
  }

  if (planets.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-[#02040a] p-6 text-center">
        <Orbit className="h-14 w-14 text-amber-300/80" />
        <div>
          <h2 className="text-base font-semibold text-slate-100">아직 태양계에 등록된 프로젝트 행성이 없습니다</h2>
          <p className="mt-1 max-w-md text-xs text-slate-400">
            프로젝트를 등록하면 태양계에 고유한 천체 행성이 생성되고, 정적 분석 후 Code World와 외부 서비스 위성을 탐색할 수 있습니다.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={onOpenNewProject}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 cursor-pointer"
          >
            <FolderPlus className="h-4 w-4" /> 첫 프로젝트 등록
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-[#02040a]">
      {/* 최소화된 우상단 플로팅 컨트롤 (우주 공간 몰입감 극대화) */}
      <div className="pointer-events-auto absolute right-3 top-3 z-20 flex flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950/65 px-2 py-1.5 text-xs text-slate-200 shadow-lg backdrop-blur-md">
        <div className="inline-flex rounded-lg bg-white/5 p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('3d')}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer ${
              viewMode === '3d' ? 'bg-white/15 font-medium text-amber-200' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Orbit className="h-3.5 w-3.5" /> 우주
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer ${
              viewMode === 'list' ? 'bg-white/15 font-medium text-amber-200' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <List className="h-3.5 w-3.5" /> 목록
          </button>
        </div>

        {viewMode === '3d' && (
          <>
            <button
              type="button"
              onClick={() => setAnimateMotion((v) => !v)}
              title="행성 자전 및 위성 공전 애니메이션 전환"
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] cursor-pointer ${
                animateMotion
                  ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-white/5 text-slate-400 hover:text-slate-200'
              }`}
            >
              {animateMotion ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span className="hidden sm:inline">{animateMotion ? '모션 ON' : '정지'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setQualityPref((q) => (q === 'auto' ? 'high' : q === 'high' ? 'mobile' : 'auto'))
              }
              title="그래픽 품질 전환 (자동 / 높음 / 모바일 절전)"
              className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 cursor-pointer"
            >
              <Sparkles className="h-3 w-3 text-amber-300" />
              <span className="hidden sm:inline">
                {qualityPref === 'auto' ? '자동' : qualityPref === 'high' ? '고화질' : '절전'}
              </span>
            </button>

            {selectedPlanet && (
              <button
                type="button"
                onClick={() => {
                  setSelectedPlanetId(null);
                  setSelectedSatelliteId(null);
                  setShowAddService(false);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-500/20 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-500/30 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" /> 전체 시점
              </button>
            )}
          </>
        )}
      </div>

      {/* 메인 3D 태양계 또는 WebGL 미지원·모바일용 목록 폴백 */}
      {viewMode === 'list' ? (
        <div className="flex-1 overflow-y-auto p-4 pt-16">
          <div className="mx-auto grid max-w-5xl gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {planets.map((p) => (
              <div
                key={p.summary.projectId}
                className="flex flex-col justify-between rounded-xl border border-white/10 bg-slate-900/75 p-4 backdrop-blur"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-100">
                      <span
                        className="inline-block h-3 w-3 rounded-full ring-2 ring-white/20"
                        style={{ backgroundColor: p.biome.atmosphere }}
                      />
                      {p.summary.project.name}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      궤도 #{p.summary.orbitIndex}
                    </span>
                  </div>
                  {p.summary.project.description && (
                    <p className="mt-1.5 text-xs text-slate-400">
                      {p.summary.project.description}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-slate-400">
                    <span>국가 {p.summary.countryCount}</span>
                    <span>· 도시 {p.summary.cityCount}</span>
                    <span>· 파일 {p.summary.fileCount}</span>
                    <span>· 위성 {p.summary.services.length}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onEnterCodeWorld(p.summary.project.slug)}
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 cursor-pointer"
                >
                  <Globe className="h-3.5 w-3.5" /> Code World 진입
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="relative flex-1 overflow-hidden">
          <div ref={containerRef} className="h-full w-full touch-none" />

          {/* 행성 이름 중심의 미니멀 3D 투영 라벨 */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {labels.map((lbl) => (
              <div
                key={lbl.id}
                style={{
                  transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -100%)`,
                  opacity: lbl.opacity,
                }}
                className={`absolute whitespace-nowrap transition-opacity duration-150 ${
                  lbl.kind === 'satellite'
                    ? lbl.highlighted
                      ? 'z-20 rounded-md border border-purple-400/70 bg-slate-950/90 px-2 py-0.5 text-[11px] font-medium text-purple-100'
                      : 'z-10 rounded-md bg-slate-950/65 px-1.5 py-0.5 text-[10px] text-slate-300'
                    : lbl.highlighted
                      ? 'z-20 rounded-full border border-sky-400/60 bg-slate-950/85 px-2.5 py-0.5 text-xs font-semibold tracking-wide text-sky-100 shadow-lg'
                      : 'z-10 px-1.5 py-0.5 text-[11px] font-medium tracking-wide text-slate-100/90 [text-shadow:0_1px_6px_rgba(0,0,0,0.95)]'
                }`}
              >
                {lbl.text}
              </div>
            ))}
          </div>

          {/* 행성 선택 시 우측 하단 반투명 미니멀 텔레메트리 HUD (국가·도시·파일·위성) */}
          {selectedPlanet && !selectedSatellite && (
            <div className="absolute bottom-4 right-4 z-30 w-64 max-w-[calc(100%-2rem)] rounded-2xl border border-white/10 bg-slate-950/32 px-3.5 py-3 text-xs text-slate-100 shadow-lg backdrop-blur-md">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor: selectedPlanet.biome.atmosphere,
                      boxShadow: `0 0 8px ${selectedPlanet.biome.atmosphere}`,
                    }}
                  />
                  <span className="truncate text-xs font-medium tracking-wide text-slate-100/95">
                    {selectedPlanet.summary.project.name}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => onEnterCodeWorld(selectedPlanet.summary.project.slug)}
                    title="Code World 진입 (행성 다시 클릭으로도 진입 가능)"
                    className="rounded-md p-1 text-slate-300/80 hover:bg-white/10 hover:text-sky-200 cursor-pointer"
                  >
                    <Globe className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddService((v) => !v)}
                    title="외부 서비스 위성 추가"
                    className="rounded-md p-1 text-slate-300/80 hover:bg-white/10 hover:text-purple-200 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedPlanetId(null)}
                    title="닫기"
                    className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-2.5 grid grid-cols-4 gap-1 text-center">
                <div>
                  <div className="text-[10px] text-slate-300/65">국가</div>
                  <div className="text-sm font-semibold tabular-nums text-sky-300/95">
                    {selectedPlanet.summary.countryCount}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-300/65">도시</div>
                  <div className="text-sm font-semibold tabular-nums text-emerald-300/95">
                    {selectedPlanet.summary.cityCount}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-300/65">파일</div>
                  <div className="text-sm font-semibold tabular-nums text-amber-300/95">
                    {selectedPlanet.summary.fileCount}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-300/65">위성</div>
                  <div className="text-sm font-semibold tabular-nums text-purple-300/95">
                    {selectedPlanet.summary.services.length}
                  </div>
                </div>
              </div>

              {selectedPlanet.satellites.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1 border-t border-white/10 pt-2">
                  {selectedPlanet.satellites.map((sat) => (
                    <button
                      key={sat.id}
                      type="button"
                      onClick={() => setSelectedSatelliteId(sat.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-200 hover:border-purple-400/70 hover:bg-white/10 cursor-pointer"
                    >
                      <span
                        className="inline-block h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: sat.color }}
                      />
                      {sat.label}
                    </button>
                  ))}
                </div>
              )}

              {showAddService && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!svcName.trim()) return;
                    createServiceMutation.mutate(selectedPlanet.summary.project.slug);
                  }}
                  className="mt-2.5 space-y-1.5 rounded-xl border border-white/10 bg-slate-950/75 p-2.5"
                >
                  <input
                    value={svcName}
                    onChange={(e) => setSvcName(e.target.value)}
                    required
                    placeholder="서비스명 (예: OpenAI API, Firebase)"
                    className="w-full rounded-md border border-white/10 bg-slate-950/90 px-2 py-1 text-xs outline-none focus:border-sky-400"
                  />
                  <select
                    value={svcCategory}
                    onChange={(e) => setSvcCategory(e.target.value as ExternalServiceCategory)}
                    className="w-full rounded-md border border-white/10 bg-slate-950/90 px-2 py-1 text-xs outline-none"
                  >
                    {(Object.keys(SERVICE_CATEGORY_META) as ExternalServiceCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {SERVICE_CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                  <input
                    value={svcRole}
                    onChange={(e) => setSvcRole(e.target.value)}
                    placeholder="프로젝트에서의 역할"
                    className="w-full rounded-md border border-white/10 bg-slate-950/90 px-2 py-1 text-xs outline-none focus:border-sky-400"
                  />
                  <input
                    value={svcDocsUrl}
                    onChange={(e) => setSvcDocsUrl(e.target.value)}
                    placeholder="공식 문서 URL (선택)"
                    className="w-full rounded-md border border-white/10 bg-slate-950/90 px-2 py-1 text-xs outline-none focus:border-sky-400"
                  />
                  <div className="flex justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => setShowAddService(false)}
                      className="rounded px-2 py-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
                    >
                      취소
                    </button>
                    <button
                      type="submit"
                      disabled={createServiceMutation.isPending}
                      className="rounded-md bg-purple-600/90 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-purple-500 cursor-pointer"
                    >
                      위성 등록
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* 위성 선택 상세 카드 */}
          {selectedSatellite && selectedPlanet && (
            <div className="absolute bottom-4 right-4 z-30 max-h-[75%] w-96 max-w-[calc(100%-2rem)] overflow-y-auto rounded-2xl border border-purple-400/35 bg-slate-950/88 p-4 text-xs text-slate-100 shadow-2xl backdrop-blur-md">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Satellite className="h-4 w-4" style={{ color: selectedSatellite.color }} />
                    <span className="text-sm font-semibold">{selectedSatellite.label}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {selectedPlanet.summary.project.name} · {SERVICE_CATEGORY_META[selectedSatellite.category].label}
                    {selectedSatellite.isGroup ? ` (그룹 위성 · ${selectedSatellite.services.length}개 서비스)` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSatelliteId(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-3 space-y-2.5">
                {selectedSatellite.services.map((svc) => (
                  <div
                    key={svc.id}
                    className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{svc.name}</span>
                      <div className="flex items-center gap-1">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            svc.detectionSource === 'auto_detected'
                              ? 'bg-amber-500/20 text-amber-200'
                              : svc.detectionSource === 'user_confirmed'
                                ? 'bg-emerald-500/20 text-emerald-200'
                                : 'bg-sky-500/20 text-sky-200'
                          }`}
                        >
                          {svc.detectionSource === 'auto_detected'
                            ? '자동 탐지'
                            : svc.detectionSource === 'user_confirmed'
                              ? '확인됨'
                              : '수동 등록'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            deleteServiceMutation.mutate({
                              projectSlug: selectedPlanet.summary.project.slug,
                              serviceId: svc.id,
                            })
                          }
                          title="위성 삭제"
                          className="rounded p-1 text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {svc.role && <p className="text-slate-300">{svc.role}</p>}

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={svc.category}
                        onChange={(e) =>
                          updateServiceMutation.mutate({
                            projectSlug: selectedPlanet.summary.project.slug,
                            serviceId: svc.id,
                            patch: { category: e.target.value as ExternalServiceCategory },
                          })
                        }
                        className="rounded-md border border-white/10 bg-slate-950 px-2 py-0.5 text-[11px] outline-none"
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
                          onClick={() =>
                            updateServiceMutation.mutate({
                              projectSlug: selectedPlanet.summary.project.slug,
                              serviceId: svc.id,
                              patch: { detectionSource: 'user_confirmed' },
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600/80 px-2 py-0.5 text-[11px] text-white hover:bg-emerald-500 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3 w-3" /> 실제 사용 확인
                        </button>
                      )}

                      {svc.docsUrl && (
                        <a
                          href={svc.docsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" /> 공식 문서
                        </a>
                      )}
                    </div>

                    {svc.evidence.length > 0 && (
                      <div className="text-[11px] text-slate-400">
                        <div className="font-medium text-slate-300">탐지 근거:</div>
                        <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                          {svc.evidence.slice(0, 4).map((ev) => (
                            <li key={ev}>{ev}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {svc.relatedNodeKeys.length > 0 && (
                      <div>
                        <div className="mb-1 text-[11px] font-medium text-slate-300">관련 코드 (Code World 이동):</div>
                        <div className="flex flex-wrap gap-1">
                          {svc.relatedNodeKeys.slice(0, 6).map((key) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => onJumpToProjectNode(selectedPlanet.summary.project.slug, key)}
                              className="inline-flex items-center gap-1 rounded border border-sky-400/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-200 hover:bg-sky-500/20 cursor-pointer"
                            >
                              <Code2 className="h-3 w-3" /> {key.replace(/^file:/, '')}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
