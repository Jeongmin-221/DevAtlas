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
  Satellite,
  Trash2,
  X,
} from 'lucide-react';
import type { ExternalService, ExternalServiceCategory } from '@devatlas/shared';
import { api } from '../../api/client';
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
  sub?: string;
  x: number;
  y: number;
  kind: 'planet' | 'satellite';
  highlighted: boolean;
}

function seededUnit(seed: number, idx: number): number {
  let h = (seed ^ Math.imul(idx + 1, 374761393)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function disposeTree(obj: THREE.Object3D): void {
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

/**
 * The Universim 스타일의 로우폴리 디오라마 행성 생성:
 * 단순 색상 구체가 아니라 바다 구체 + 돌출 대륙 패치 + 산맥 원뿔 + 숲 + 코드 규모 기반 문명 구조물을 조합.
 */
function createDioramaPlanetMesh(model: SolarPlanetRenderModel): THREE.Group {
  const group = new THREE.Group();
  const { radius: r, biome, civilizationTier, summary } = model;
  const seed = summary.planetSeed;

  // 1. 바다 구체 (로우폴리 패싯)
  const ocean = new THREE.Mesh(
    new THREE.IcosahedronGeometry(r, 2),
    new THREE.MeshStandardMaterial({
      color: biome.ocean,
      roughness: 0.72,
      metalness: 0.08,
      flatShading: true,
    }),
  );
  group.add(ocean);

  // 2. 대륙 패치 (구면 위 결정적 방향으로 5~7개 육지 블록 배치)
  const continentCount = 5 + (seed % 3);
  const continentDirs: THREE.Vector3[] = [];
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < continentCount; i += 1) {
    const theta = seededUnit(seed, i * 3) * Math.PI * 2;
    const phi = Math.acos(2 * seededUnit(seed, i * 3 + 1) - 1);
    const dir = new THREE.Vector3(
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta),
    ).normalize();
    continentDirs.push(dir);

    const patchRadius = r * (0.34 + seededUnit(seed, i * 3 + 2) * 0.22);
    const patch = new THREE.Mesh(
      new THREE.CylinderGeometry(patchRadius * 0.85, patchRadius, r * 0.16, 7),
      new THREE.MeshStandardMaterial({
        color: biome.land,
        roughness: 0.85,
        flatShading: true,
      }),
    );
    patch.position.copy(dir).multiplyScalar(r * 0.96);
    patch.quaternion.setFromUnitVectors(up, dir);
    group.add(patch);

    // 산맥 원뿔 (대륙 일부에 배치)
    if (i % 2 === 0) {
      const mtn = new THREE.Mesh(
        new THREE.ConeGeometry(r * 0.16, r * 0.34, 5),
        new THREE.MeshStandardMaterial({
          color: biome.mountain,
          roughness: 0.88,
          flatShading: true,
        }),
      );
      mtn.position.copy(dir).multiplyScalar(r * 1.12);
      mtn.quaternion.setFromUnitVectors(up, dir);
      group.add(mtn);
    }

    // 숲 클러스터
    const treeDir = dir
      .clone()
      .add(new THREE.Vector3(0.18, 0.1, -0.14))
      .normalize();
    const tree = new THREE.Mesh(
      new THREE.ConeGeometry(r * 0.09, r * 0.24, 5),
      new THREE.MeshStandardMaterial({
        color: biome.forest,
        roughness: 0.85,
        flatShading: true,
      }),
    );
    tree.position.copy(treeDir).multiplyScalar(r * 1.07);
    tree.quaternion.setFromUnitVectors(up, treeDir);
    group.add(tree);
  }

  // 3. 경량 문명 표현 (실제 분석된 국가·도시·파일 규모에 비례하는 미니 건물/돔)
  const civCount = civilizationTier === 0 ? 0 : civilizationTier === 1 ? 2 : civilizationTier === 2 ? 4 : 7;
  for (let c = 0; c < civCount; c += 1) {
    const baseDir = continentDirs[c % continentDirs.length]!;
    const offsetDir = baseDir
      .clone()
      .add(
        new THREE.Vector3(
          (seededUnit(seed, 50 + c) - 0.5) * 0.28,
          (seededUnit(seed, 70 + c) - 0.5) * 0.28,
          (seededUnit(seed, 90 + c) - 0.5) * 0.28,
        ),
      )
      .normalize();

    const towerH = r * (0.14 + (c % 3) * 0.06);
    const tower = new THREE.Mesh(
      new THREE.BoxGeometry(r * 0.1, towerH, r * 0.1),
      new THREE.MeshStandardMaterial({
        color: c % 2 === 0 ? '#f3ead8' : biome.accent,
        roughness: 0.65,
        flatShading: true,
      }),
    );
    tower.position.copy(offsetDir).multiplyScalar(r * 1.02 + towerH * 0.4);
    tower.quaternion.setFromUnitVectors(up, offsetDir);
    group.add(tower);
  }

  return group;
}

/** 로우폴리 외부 서비스 위성 모델 (코어 + 카테고리 색상 태양전지 날개 + 안테나) */
function createSatelliteMesh(color: string, isGroup: boolean): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.5,
    metalness: 0.25,
    flatShading: true,
  });
  const wingMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.18,
    roughness: 0.45,
    flatShading: true,
  });

  const coreScale = isGroup ? 1.25 : 0.95;
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.32 * coreScale, 0), bodyMat);
  g.add(core);

  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.35 * coreScale, 0.06, 0.34 * coreScale), wingMat);
  g.add(wing);

  const dish = new THREE.Mesh(new THREE.ConeGeometry(0.16 * coreScale, 0.22 * coreScale, 5), wingMat);
  dish.position.y = 0.28 * coreScale;
  g.add(dish);

  return g;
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
  const [selectedPlanetId, setSelectedPlanetId] = useState<string | null>(null);
  const [selectedSatelliteId, setSelectedSatelliteId] = useState<string | null>(null);
  const [showAddService, setShowAddService] = useState<boolean>(false);
  const [labels, setLabels] = useState<ProjectedSolarLabel[]>([]);

  // 외부 서비스 추가 폼 상태
  const [svcName, setSvcName] = useState('');
  const [svcCategory, setSvcCategory] = useState<ExternalServiceCategory>('ai');
  const [svcRole, setSvcRole] = useState('');
  const [svcDocsUrl, setSvcDocsUrl] = useState('');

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
        docsUrl: svcDocsUrl.trim() || null,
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
    mutationFn: (params: {
      projectSlug: string;
      serviceId: string;
      patch: { category?: ExternalServiceCategory; detectionSource?: ExternalService['detectionSource'] };
    }) => api.solarSystem.updateService(params.projectSlug, params.serviceId, params.patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
    },
  });

  const deleteServiceMutation = useMutation({
    mutationFn: (params: { projectSlug: string; serviceId: string }) =>
      api.solarSystem.deleteService(params.projectSlug, params.serviceId),
    onSuccess: () => {
      setSelectedSatelliteId(null);
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
    },
  });

  const stateRef = useRef({
    animateMotion,
    selectedPlanetId,
    selectedSatelliteId,
  });
  stateRef.current = { animateMotion, selectedPlanetId, selectedSatelliteId };

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    solarGroup: THREE.Group;
    pickables: THREE.Object3D[];
    planetRotators: THREE.Object3D[];
    satelliteOrbits: Array<{
      mesh: THREE.Object3D;
      center: THREE.Vector3;
      radius: number;
      angle: number;
      tilt: number;
      speed: number;
      satId: string;
    }>;
    labelAnchors: Array<{
      id: string;
      text: string;
      sub?: string;
      getPos: () => THREE.Vector3;
      kind: 'planet' | 'satellite';
      projectId: string;
      highlighted: boolean;
    }>;
    camTargetGoal: THREE.Vector3 | null;
    camPosGoal: THREE.Vector3 | null;
  } | null>(null);

  const canRender3d = viewMode === '3d' && !isLoading && !error && planets.length > 0;

  // 1. Astroneer 영감 로우폴리 우주 씬 초기화
  useEffect(() => {
    if (!canRender3d) return;
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070c18');

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    const camera = new THREE.PerspectiveCamera(45, w / h, 0.5, 900);
    camera.position.set(0, 34, 54);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      // WebGL 사용이 어려운 기기에서는 목록 보기로 자동 폴백
      setViewMode('list');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minDistance = 8;
    controls.maxDistance = 240;

    // 절제된 태양 조명 (과도한 블룸/파티클 금지)
    scene.add(new THREE.AmbientLight(0xdbeafe, 0.55));
    scene.add(new THREE.HemisphereLight(0xfef3c7, 0x1e293b, 0.45));
    const sunLight = new THREE.PointLight(0xfff4d4, 2.6, 320, 0.45);
    sunLight.position.set(0, 0, 0);
    scene.add(sunLight);
    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
    rimLight.position.set(-40, 35, -40);
    scene.add(rimLight);

    const solarGroup = new THREE.Group();
    scene.add(solarGroup);

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      solarGroup,
      pickables: [],
      planetRotators: [],
      satelliteOrbits: [],
      labelAnchors: [],
      camTargetGoal: null,
      camPosGoal: null,
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const pickHit = (clientX: number, clientY: number): Record<string, unknown> | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(sceneRefs.current?.pickables ?? [], true);
      for (const hit of hits) {
        let cur: THREE.Object3D | null = hit.object;
        while (cur) {
          if (cur.userData?.pickType) return cur.userData;
          cur = cur.parent;
        }
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
      if (sceneRefs.current) sceneRefs.current.camPosGoal = null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const hit = pickHit(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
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
        setSelectedPlanetId(String(hit.projectId));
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
    let frame = 0;
    let prevTime = performance.now();
    const tmpProj = new THREE.Vector3();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;

      const refs = sceneRefs.current;
      if (!refs) return;

      if (refs.camTargetGoal) {
        controls.target.lerp(refs.camTargetGoal, 0.085);
        if (controls.target.distanceTo(refs.camTargetGoal) < 0.12) refs.camTargetGoal = null;
      }
      if (refs.camPosGoal) {
        camera.position.lerp(refs.camPosGoal, 0.075);
        if (camera.position.distanceTo(refs.camPosGoal) < 0.25) refs.camPosGoal = null;
      }

      // 행성 느린 자전 + 위성 공전 (행성 공전 위치는 고정해 클릭 안정성 보장)
      if (stateRef.current.animateMotion) {
        for (const pRot of refs.planetRotators) {
          pRot.rotation.y += dt * 0.14;
        }
        for (const sat of refs.satelliteOrbits) {
          sat.angle += dt * sat.speed;
          sat.mesh.position.set(
            sat.center.x + Math.cos(sat.angle) * sat.radius,
            sat.center.y + Math.sin(sat.angle) * sat.radius * Math.sin(sat.tilt),
            sat.center.z + Math.sin(sat.angle) * sat.radius * Math.cos(sat.tilt),
          );
          sat.mesh.rotation.y = -sat.angle;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      // 5프레임마다 화면 크기·선택 기반 간결 라벨 투영
      frame += 1;
      if (frame % 5 === 0) {
        const cw = container.clientWidth || 800;
        const ch = container.clientHeight || 600;
        const isSmallScreen = cw < 640;
        const selPlanet = stateRef.current.selectedPlanetId;
        const nextLabels: ProjectedSolarLabel[] = [];

        for (const a of refs.labelAnchors) {
          if (a.kind === 'satellite' && a.projectId !== selPlanet && !a.highlighted) continue;
          if (isSmallScreen && a.kind === 'satellite' && !a.highlighted) continue;

          tmpProj.copy(a.getPos()).project(camera);
          if (tmpProj.z > 1) continue;
          const sx = (tmpProj.x * 0.5 + 0.5) * cw;
          const sy = (-tmpProj.y * 0.5 + 0.5) * ch;
          if (sx < -40 || sx > cw + 40 || sy < -20 || sy > ch + 20) continue;

          nextLabels.push({
            id: a.id,
            text: a.text,
            sub: a.sub,
            x: sx,
            y: sy,
            kind: a.kind,
            highlighted: a.highlighted,
          });
        }
        setLabels(nextLabels.slice(0, isSmallScreen ? 10 : 24));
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
      disposeTree(scene);
      renderer.dispose();
      renderer.domElement.remove();
      sceneRefs.current = null;
    };
  }, [canRender3d]);

  // 2. 태양 + 프로젝트 행성 + 공전 궤도 + 외부 서비스 위성 구성
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || viewMode !== '3d') return;

    const { solarGroup } = refs;
    while (solarGroup.children.length > 0) {
      const c = solarGroup.children.pop()!;
      solarGroup.remove(c);
      disposeTree(c);
    }

    const pickables: THREE.Object3D[] = [];
    const planetRotators: THREE.Object3D[] = [];
    const satelliteOrbits: typeof refs.satelliteOrbits = [];
    const labelAnchors: typeof refs.labelAnchors = [];

    // 중앙 태양 (Astroneer 스타일 절제된 로우폴리 별)
    const sunCore = new THREE.Mesh(
      new THREE.IcosahedronGeometry(4.4, 2),
      new THREE.MeshStandardMaterial({
        color: '#fcd34d',
        emissive: '#f59e0b',
        emissiveIntensity: 0.65,
        roughness: 0.35,
        flatShading: true,
      }),
    );
    solarGroup.add(sunCore);
    planetRotators.push(sunCore);

    const sunHalo = new THREE.Mesh(
      new THREE.SphereGeometry(5.5, 24, 16),
      new THREE.MeshBasicMaterial({
        color: '#fbbf24',
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
      }),
    );
    solarGroup.add(sunHalo);

    for (const model of planets) {
      const { summary, x, z, radius, satellites } = model;
      const isSelected = selectedPlanetId === summary.projectId;

      // 얇고 은은한 공전 궤도 링
      const orbitRing = new THREE.Mesh(
        new THREE.RingGeometry(summary.orbitRadius - 0.08, summary.orbitRadius + 0.08, 72),
        new THREE.MeshBasicMaterial({
          color: isSelected ? '#38bdf8' : '#475569',
          transparent: true,
          opacity: isSelected ? 0.45 : 0.2,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      orbitRing.rotation.x = -Math.PI / 2;
      solarGroup.add(orbitRing);

      // Universim 스타일 디오라마 행성
      const planetGroup = createDioramaPlanetMesh(model);
      planetGroup.position.set(x, 0, z);
      planetGroup.userData = { pickType: 'planet', projectId: summary.projectId };
      solarGroup.add(planetGroup);
      pickables.push(planetGroup);
      planetRotators.push(planetGroup);

      // Outer Wilds 스타일 타겟 선택 하이라이트 링
      if (isSelected) {
        const targetRing = new THREE.Mesh(
          new THREE.RingGeometry(radius + 0.55, radius + 0.8, 36),
          new THREE.MeshBasicMaterial({
            color: '#38bdf8',
            transparent: true,
            opacity: 0.8,
            side: THREE.DoubleSide,
          }),
        );
        targetRing.rotation.x = -Math.PI / 2;
        targetRing.position.set(x, 0, z);
        solarGroup.add(targetRing);
      }

      labelAnchors.push({
        id: summary.projectId,
        text: summary.project.name,
        sub: summary.fileCount > 0 ? `파일 ${summary.fileCount}` : '미분석',
        getPos: () => new THREE.Vector3(x, radius + 1.35, z),
        kind: 'planet',
        projectId: summary.projectId,
        highlighted: isSelected,
      });

      // 행성 주변 외부 서비스 위성
      const centerVec = new THREE.Vector3(x, 0, z);
      for (const sat of satellites) {
        const isSatSel = selectedSatelliteId === sat.id;

        // 위성 소궤도 링 (선택된 행성 주변에서 선명하게 표시)
        const satRing = new THREE.Mesh(
          new THREE.RingGeometry(sat.orbitRadius - 0.035, sat.orbitRadius + 0.035, 40),
          new THREE.MeshBasicMaterial({
            color: sat.color,
            transparent: true,
            opacity: isSelected || isSatSel ? 0.4 : 0.14,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        satRing.position.copy(centerVec);
        satRing.rotation.x = -Math.PI / 2 + sat.orbitTilt;
        solarGroup.add(satRing);

        const satMesh = createSatelliteMesh(sat.color, sat.isGroup);
        satMesh.position.set(
          x + Math.cos(sat.initialAngle) * sat.orbitRadius,
          Math.sin(sat.initialAngle) * sat.orbitRadius * Math.sin(sat.orbitTilt),
          z + Math.sin(sat.initialAngle) * sat.orbitRadius * Math.cos(sat.orbitTilt),
        );
        satMesh.userData = {
          pickType: 'satellite',
          projectId: summary.projectId,
          satId: sat.id,
        };
        solarGroup.add(satMesh);
        pickables.push(satMesh);

        satelliteOrbits.push({
          mesh: satMesh,
          center: centerVec,
          radius: sat.orbitRadius,
          angle: sat.initialAngle,
          tilt: sat.orbitTilt,
          speed: 0.35,
          satId: sat.id,
        });

        labelAnchors.push({
          id: sat.id,
          text: sat.label,
          getPos: () => satMesh.position.clone().add(new THREE.Vector3(0, 0.85, 0)),
          kind: 'satellite',
          projectId: summary.projectId,
          highlighted: isSatSel,
        });
      }
    }

    refs.pickables = pickables;
    refs.planetRotators = planetRotators;
    refs.satelliteOrbits = satelliteOrbits;
    refs.labelAnchors = labelAnchors;
  }, [planets, selectedPlanetId, selectedSatelliteId, viewMode]);

  // 3. 행성 선택 시 부드러운 카메라 이동
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || viewMode !== '3d') return;

    if (selectedPlanet) {
      const dist = Math.max(13, selectedPlanet.radius * 4.2);
      refs.camTargetGoal = new THREE.Vector3(selectedPlanet.x, 0, selectedPlanet.z);
      refs.camPosGoal = new THREE.Vector3(
        selectedPlanet.x + dist * 0.55,
        dist * 0.62,
        selectedPlanet.z + dist * 0.85,
      );
    } else {
      const maxOrbit = planets.reduce((m, p) => Math.max(m, p.summary.orbitRadius), 24);
      const dist = Math.min(140, Math.max(46, maxOrbit * 1.65));
      refs.camTargetGoal = new THREE.Vector3(0, 0, 0);
      refs.camPosGoal = new THREE.Vector3(0, dist * 0.65, dist * 0.92);
    }
  }, [selectedPlanet, planets, viewMode]);

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
        태양계 워크스페이스를 불러오는 중...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-rose-300">
        태양계 조회 오류: {error instanceof Error ? error.message : String(error)}
      </div>
    );
  }

  if (planets.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <Orbit className="h-14 w-14 text-amber-400/80" />
        <div>
          <h2 className="text-base font-semibold">아직 태양계에 등록된 프로젝트 행성이 없습니다</h2>
          <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
            프로젝트를 등록하면 태양계에 고유한 행성이 생성되고, 정적 코드 분석 후 행성 내부의 Code World와 외부 서비스 위성을 탐색할 수 있습니다.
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
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* 상단 태양계 컨트롤 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 cursor-pointer ${
                viewMode === '3d' ? 'bg-[var(--bg-elevated)] text-amber-300 font-medium' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Orbit className="h-3.5 w-3.5" /> 3D 태양계
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 cursor-pointer ${
                viewMode === 'list' ? 'bg-[var(--bg-elevated)] text-amber-300 font-medium' : 'text-[var(--text-secondary)]'
              }`}
            >
              <List className="h-3.5 w-3.5" /> 프로젝트 목록
            </button>
          </div>

          {viewMode === '3d' && (
            <>
              <button
                type="button"
                onClick={() => setAnimateMotion((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs cursor-pointer ${
                  animateMotion
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {animateMotion ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                자전·위성 {animateMotion ? 'ON' : 'OFF'}
              </button>

              {selectedPlanet && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlanetId(null);
                    setSelectedSatelliteId(null);
                  }}
                  className="rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  전체 태양계 보기
                </button>
              )}
            </>
          )}
        </div>

        <span className="text-xs text-[var(--text-muted)]">
          행성(프로젝트) {planets.length}개 · 위성 그룹 임계값 {solarData?.satelliteGroupThreshold ?? 4}개 초과 시 자동 그룹화
        </span>
      </div>

      {/* 메인 3D 태양계 또는 WebGL 미지원 기기용 목록 폴백 */}
      {viewMode === 'list' ? (
        <div className="flex-1 overflow-y-auto p-4">
          <div className="mx-auto grid max-w-5xl gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {planets.map((p) => (
              <div
                key={p.summary.projectId}
                className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold">
                      <span
                        className="inline-block h-3 w-3 rounded-full"
                        style={{ backgroundColor: p.biome.land }}
                      />
                      {p.summary.project.name}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      궤도 #{p.summary.orbitIndex}
                    </span>
                  </div>
                  {p.summary.project.description && (
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">
                      {p.summary.project.description}
                    </p>
                  )}
                  <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <span>국가 {p.summary.countryCount}</span>
                    <span>· 도시 {p.summary.cityCount}</span>
                    <span>· 파일 {p.summary.fileCount}</span>
                    <span>· 위성 {p.summary.services.length}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onEnterCodeWorld(p.summary.project.slug)}
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 cursor-pointer"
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

          {/* 3D 투영 라벨 */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {labels.map((lbl) => (
              <div
                key={lbl.id}
                style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -100%)` }}
                className={`absolute whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] shadow ${
                  lbl.kind === 'satellite'
                    ? lbl.highlighted
                      ? 'z-20 border border-purple-400 bg-slate-900/95 font-semibold text-purple-100'
                      : 'z-10 border border-slate-700 bg-slate-900/85 text-slate-200'
                    : lbl.highlighted
                      ? 'z-20 border border-sky-400 bg-slate-900/95 font-semibold text-sky-100'
                      : 'z-10 border border-slate-700/80 bg-slate-950/80 font-medium text-slate-100'
                }`}
              >
                <span>{lbl.text}</span>
                {lbl.sub && <span className="ml-1.5 text-[10px] opacity-70">{lbl.sub}</span>}
              </div>
            ))}
          </div>

          {/* 행성 선택 요약 카드 (Outer Wilds 스타일 간결한 정보 탐색 + Code World 진입) */}
          {selectedPlanet && !selectedSatellite && (
            <div className="absolute bottom-4 right-4 z-30 w-80 max-w-[calc(100%-2rem)] rounded-xl border border-slate-700 bg-slate-950/92 p-4 text-xs text-slate-100 shadow-2xl backdrop-blur">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: selectedPlanet.biome.land }}
                    />
                    <span className="text-sm font-bold">{selectedPlanet.summary.project.name}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                    궤도 #{selectedPlanet.summary.orbitIndex} · {selectedPlanet.biome.name}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPlanetId(null)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {selectedPlanet.summary.project.description && (
                <p className="mt-2 text-slate-300">{selectedPlanet.summary.project.description}</p>
              )}

              <div className="mt-3 grid grid-cols-4 gap-1.5 rounded-lg bg-slate-900/90 p-2 text-center">
                <div>
                  <div className="text-[10px] text-slate-400">국가</div>
                  <div className="font-semibold text-sky-300">{selectedPlanet.summary.countryCount}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">도시</div>
                  <div className="font-semibold text-emerald-300">{selectedPlanet.summary.cityCount}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">파일</div>
                  <div className="font-semibold text-amber-300">{selectedPlanet.summary.fileCount}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">위성</div>
                  <div className="font-semibold text-purple-300">{selectedPlanet.summary.services.length}</div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onEnterCodeWorld(selectedPlanet.summary.project.slug)}
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 cursor-pointer"
              >
                <Globe className="h-4 w-4" /> 행성 착륙 · Code World 열기
              </button>

              {/* 외부 서비스 위성 목록 및 추가 */}
              <div className="mt-3 border-t border-slate-800 pt-2.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-300">
                    <Satellite className="h-3.5 w-3.5 text-purple-400" /> 외부 서비스 위성 ({selectedPlanet.summary.services.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAddService((v) => !v)}
                    className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-2 py-0.5 text-[11px] text-sky-300 hover:bg-slate-700 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" /> 추가
                  </button>
                </div>

                {showAddService && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!svcName.trim()) return;
                      createServiceMutation.mutate(selectedPlanet.summary.project.slug);
                    }}
                    className="mt-2 space-y-1.5 rounded-lg border border-slate-700 bg-slate-900 p-2"
                  >
                    <input
                      value={svcName}
                      onChange={(e) => setSvcName(e.target.value)}
                      required
                      placeholder="서비스명 (예: OpenAI API, Firebase)"
                      className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs outline-none focus:border-sky-400"
                    />
                    <select
                      value={svcCategory}
                      onChange={(e) => setSvcCategory(e.target.value as ExternalServiceCategory)}
                      className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs outline-none"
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
                      className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs outline-none focus:border-sky-400"
                    />
                    <input
                      value={svcDocsUrl}
                      onChange={(e) => setSvcDocsUrl(e.target.value)}
                      placeholder="공식 문서 URL (선택)"
                      className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs outline-none focus:border-sky-400"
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
                        className="rounded bg-purple-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-purple-500 cursor-pointer"
                      >
                        위성 등록
                      </button>
                    </div>
                  </form>
                )}

                {selectedPlanet.satellites.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {selectedPlanet.satellites.map((sat) => (
                      <button
                        key={sat.id}
                        type="button"
                        onClick={() => setSelectedSatelliteId(sat.id)}
                        className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] hover:border-purple-400 cursor-pointer"
                      >
                        <span
                          className="inline-block h-2 w-2 rounded-full"
                          style={{ backgroundColor: sat.color }}
                        />
                        {sat.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 위성 선택 상세 카드 (개별 위성 또는 기능별 그룹 위성) */}
          {selectedSatellite && selectedPlanet && (
            <div className="absolute bottom-4 right-4 z-30 max-h-[75%] w-96 max-w-[calc(100%-2rem)] overflow-y-auto rounded-xl border border-purple-500/40 bg-slate-950/95 p-4 text-xs text-slate-100 shadow-2xl backdrop-blur">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Satellite className="h-4 w-4" style={{ color: selectedSatellite.color }} />
                    <span className="text-sm font-bold">{selectedSatellite.label}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {selectedPlanet.summary.project.name} · {SERVICE_CATEGORY_META[selectedSatellite.category].label}
                    {selectedSatellite.isGroup ? ` (그룹 위성 · ${selectedSatellite.services.length}개 서비스)` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSatelliteId(null)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-3 space-y-3">
                {selectedSatellite.services.map((svc) => (
                  <div
                    key={svc.id}
                    className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-2"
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
                            ? '자동 탐지 (미확인)'
                            : svc.detectionSource === 'user_confirmed'
                              ? '사용자 확인됨'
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

                    {/* 분류 변경 + 자동 탐지 사용자 확인 버튼 */}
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
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] outline-none"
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
                          className="inline-flex items-center gap-1 rounded bg-emerald-600/80 px-2 py-0.5 text-[11px] text-white hover:bg-emerald-500 cursor-pointer"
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
                        <ul className="mt-0.5 list-disc pl-4 space-y-0.5">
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
                              className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-200 hover:bg-sky-500/20 cursor-pointer"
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

          {/* 좌하단 간결 조작 안내 */}
          <div className="pointer-events-none absolute bottom-3 left-3 hidden rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-1.5 text-[11px] text-slate-400 backdrop-blur sm:block">
            행성 클릭: 프로젝트 요약 · 위성 클릭: 외부 API/서비스 상세 · 드래그/핀치: 회전 및 확대
          </div>
        </div>
      )}
    </div>
  );
};
