import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { X } from 'lucide-react';
import { relativeTime } from '../../components/space/primitives';
import {
  isEditableEventTarget,
  isPlainEscapeEvent,
  resolveLibrary3DEscapeAction,
} from '../../components/space/escape-navigation';
import { buildOceanScene, HORIZON_COLOR } from '../world-map/ocean-scene';
import { createSceneLighting } from '../world-map/scene-lighting';
import { typeMeta } from './knowledge-meta';
import type { KnowledgeItem } from '@devatlas/shared';
import { loadLibraryAssetPack, type LibraryAssetPack } from './library-assets';
import {
  buildLibraryInterior,
  buildLibraryShell,
  disposeLibraryGroup,
  floorY,
  type GraphicsQuality,
  type BookMesh,
  type LibraryInteriorBuild,
} from './library-scene';
import {
  populateKnowledgeLibrary,
  type PopulatedLibraryFloor,
  type PopulatedLibraryWing,
} from './knowledge-library-model';

interface KnowledgeLibrary3DProps {
  items: KnowledgeItem[];
  selectedKnowledgeId: string | null;
  onSelectKnowledge: (id: string) => void;
  /** 항목의 프로젝트 표시 정보 (전역 도서관) */
  projectOf?: (item: KnowledgeItem) => { name: string; color: string } | undefined;
  /** 서가 패널 하단 버튼 영역 */
  footer?: React.ReactNode;
  /** 모바일: 서가 패널을 하단 시트로 */
  compact?: boolean;
  /** 전체 보기 상태에서 Esc로 이전 공간 복귀 */
  onBack?: () => void;
  /** 문서 시트·프로젝트 메뉴 등 상위 오버레이가 열려 있을 때 Esc 처리 중지 */
  escapeDisabled?: boolean;
}

/** CSS 변수 유형 색 → 3D용 hex (다크 테마 기준) */
const TYPE_HEX: Record<string, string> = {
  'var(--g1)': '#9a8cff',
  'var(--g2)': '#5db0ff',
  'var(--g3)': '#45c9a5',
  'var(--g4)': '#e3a25b',
  'var(--g5)': '#e07fb3',
  'var(--g6)': '#b5bd5a',
};

function detectQuality(): GraphicsQuality {
  try {
    const pref = window.localStorage.getItem('devatlas.graphicsQuality');
    if (pref === 'high') return 'high';
    if (pref === 'low') return 'mobile';
  } catch {
    /* 무시 */
  }
  const touch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  const small = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 700;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return (touch && small) || (mem !== undefined && mem <= 4) ? 'mobile' : 'high';
}

/**
 * 층 단면 보기: 고른 층보다 위의 층·지붕을 숨겨 인형의 집처럼 내려다본다.
 * (그룹 visible 토글만 — 재구성 없음, 그림자만 1회 갱신)
 */
function applyFloorCut(
  refs: { shell: THREE.Group | null; interior: LibraryInteriorBuild | null; renderer: THREE.WebGLRenderer },
  selectedFloor: number | null,
): void {
  const apply = (root: THREE.Object3D | null | undefined) => {
    root?.children.forEach((c) => {
      const cut = c.userData.cutFloor as number | undefined;
      if (cut !== undefined) c.visible = selectedFloor === null || cut <= selectedFloor;
    });
  };
  apply(refs.shell);
  apply(refs.interior?.group);
  refs.renderer.shadowMap.needsUpdate = true;
}

interface ProjectedWingLabel {
  wingId: string;
  floorNumber: number;
  label: string;
  count: number;
  color: string;
  x: number;
  y: number;
}

export const KnowledgeLibrary3D: React.FC<KnowledgeLibrary3DProps> = ({
  items,
  selectedKnowledgeId,
  onSelectKnowledge,
  projectOf,
  footer,
  compact = false,
  onBack,
  escapeDisabled = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const floors = useMemo(() => populateKnowledgeLibrary(items), [items]);
  const quality = useMemo(detectQuality, []);

  const [selectedFloorNum, setSelectedFloorNum] = useState<number | null>(null);
  const [selectedWingId, setSelectedWingId] = useState<string | null>(null);
  const [pack, setPack] = useState<LibraryAssetPack | null>(null);
  const [packState, setPackState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [hoverBook, setHoverBook] = useState<{ id: string; x: number; y: number } | null>(null);
  const [wingLabels, setWingLabels] = useState<ProjectedWingLabel[]>([]);

  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  // 책 색: 프로젝트 색(전역 도서관) → 없으면 유형 색. projectOf는 매 렌더 새 함수라 ref로 보관
  const projectOfRef = useRef(projectOf);
  projectOfRef.current = projectOf;
  const colorOfItem = useMemo(() => {
    const map = new Map<string, string>();
    for (const it of items) {
      const proj = projectOfRef.current?.(it);
      map.set(it.id, proj?.color ?? TYPE_HEX[typeMeta(it.type).color] ?? '#c9a56b');
    }
    return (item: KnowledgeItem) => map.get(item.id) ?? '#c9a56b';
  }, [items]);

  const activeFloor: PopulatedLibraryFloor | null = useMemo(
    () => (selectedFloorNum ? floors.find((f) => f.floorNumber === selectedFloorNum) ?? null : null),
    [floors, selectedFloorNum],
  );

  const activeWing: PopulatedLibraryWing | null = useMemo(() => {
    if (!activeFloor) return null;
    if (selectedWingId) {
      return activeFloor.wings.find((w) => w.id === selectedWingId) ?? activeFloor.wings[0] ?? null;
    }
    return activeFloor.wings[0] ?? null;
  }, [activeFloor, selectedWingId]);

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    shell: THREE.Group | null;
    interior: LibraryInteriorBuild | null;
    selectionGlow: THREE.LineSegments;
    hoveredBook: { mesh: BookMesh; idx: number } | null;
    selectedBook: { mesh: BookMesh; idx: number } | null;
    camTargetGoal: THREE.Vector3 | null;
    camPosGoal: THREE.Vector3 | null;
    selectedFloor: number | null;
  } | null>(null);

  // 0. CC0 에셋 팩 로드 (모듈 캐시 — 재방문 시 즉시)
  useEffect(() => {
    let alive = true;
    loadLibraryAssetPack()
      .then((p) => {
        if (!alive) return;
        setPack(p);
        setPackState('ready');
      })
      .catch(() => {
        if (alive) setPackState('failed');
      });
    return () => {
      alive = false;
    };
  }, []);

  // 1. 렌더러 · 조명 · 카메라 (따뜻한 오후 햇살 + 정적 그림자)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = HORIZON_COLOR.clone();
    const shore = buildOceanScene(26, quality);
    shore.root.position.y = -0.13;
    scene.add(shore.root);

    const w = container.clientWidth || 640;
    const h = container.clientHeight || 480;
    const camera = new THREE.PerspectiveCamera(40, w / h, 0.3, 900);
    camera.position.set(22, 20, 52);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: quality === 'mobile' ? 'low-power' : 'high-performance' });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === 'mobile' ? 1.5 : 2));
    renderer.setSize(w, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false; // 정적 장면: 재구성 시에만 그림자 갱신
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 9, 0);
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.minDistance = 5;
    controls.maxDistance = 90;

    const hemi = new THREE.HemisphereLight('#eef8ff', '#91a5a7', 1.15);
    const ambient = new THREE.AmbientLight('#eff6ff', 0.28);
    scene.add(hemi, ambient);
    const sun = new THREE.DirectionalLight('#ffe4bd', 2.1);
    sun.position.set(-20, 34, 26);
    sun.castShadow = true;
    const sm = quality === 'mobile' ? 1024 : 2048;
    sun.shadow.mapSize.set(sm, sm);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 5, far: 110 });
    sun.target.position.set(0, 6, 0);
    scene.add(sun, sun.target);
    // 실내가 역광으로 어둡지 않도록 정면 보조광 (그림자 없음)
    const fill = new THREE.DirectionalLight('#fff0dc', 0.55);
    fill.position.set(6, 10, 30);
    scene.add(fill);
    const updateLighting = createSceneLighting(scene, hemi, ambient, sun);

    const glow = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)),
      new THREE.LineBasicMaterial({ color: '#fff3b0', transparent: true, opacity: 0.95, depthTest: false }),
    );
    glow.visible = false;
    glow.renderOrder = 10;
    scene.add(glow);

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      shell: null,
      interior: null,
      selectionGlow: glow,
      hoveredBook: null,
      selectedBook: null,
      camTargetGoal: null,
      camPosGoal: null,
      selectedFloor: null,
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const getHit = (clientX: number, clientY: number): { data: Record<string, unknown>; instanceId?: number; object?: THREE.Object3D } | null => {
      const refs = sceneRefs.current;
      if (!refs?.interior) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      // 숨겨진(단면 위쪽) 층은 제외
      const hits = raycaster.intersectObjects(refs.interior.pickables.filter((o) => o.parent?.visible !== false), false);
      // 책이 구획 히트박스 안쪽에 있으므로 책을 우선
      const book = hits.find((h) => h.object.userData.pickType === 'book');
      if (book && book.instanceId !== undefined) return { data: book.object.userData, instanceId: book.instanceId, object: book.object };
      const first = hits[0];
      return first ? { data: first.object.userData } : null;
    };

    const setBookPull = (b: { mesh: BookMesh; idx: number } | null, amount: number) => {
      if (!b) return;
      const ref = b.mesh.userData.bookRefs[b.idx];
      if (!ref) return;
      const m = ref.base.clone();
      if (amount) m.premultiply(new THREE.Matrix4().makeTranslation(0, 0.03, amount));
      b.mesh.setMatrixAt(b.idx, m);
      b.mesh.instanceMatrix.needsUpdate = true;
    };
    const sameBook = (a: { mesh: BookMesh; idx: number } | null, b: { mesh: BookMesh; idx: number } | null) =>
      a !== null && b !== null && a.mesh === b.mesh && a.idx === b.idx;

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
      if (sceneRefs.current) {
        sceneRefs.current.camPosGoal = null;
        sceneRefs.current.camTargetGoal = null;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const refs = sceneRefs.current;
      if (!refs || e.buttons) return;
      const hit = getHit(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      const book =
        hit?.data.pickType === 'book' && hit.instanceId !== undefined && hit.object ? { mesh: hit.object as BookMesh, idx: hit.instanceId } : null;
      if (!sameBook(book, refs.hoveredBook) && (book || refs.hoveredBook)) {
        if (refs.hoveredBook && !sameBook(refs.hoveredBook, refs.selectedBook)) setBookPull(refs.hoveredBook, 0);
        refs.hoveredBook = book;
        if (book && !sameBook(book, refs.selectedBook)) setBookPull(book, 0.14);
      }
      if (book) {
        const rect = renderer.domElement.getBoundingClientRect();
        setHoverBook({ id: book.mesh.userData.bookRefs[book.idx]!.itemId, x: e.clientX - rect.left, y: e.clientY - rect.top });
      } else {
        setHoverBook(null);
      }
    };

    const onPointerLeave = () => {
      const refs = sceneRefs.current;
      if (refs && refs.hoveredBook && !sameBook(refs.hoveredBook, refs.selectedBook)) setBookPull(refs.hoveredBook, 0);
      if (refs) refs.hoveredBook = null;
      setHoverBook(null);
    };

    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      const hit = getHit(e.clientX, e.clientY);
      if (!hit) return;
      const { data } = hit;
      if (data.pickType === 'book' && hit.instanceId !== undefined && hit.object) {
        const ref = (hit.object as BookMesh).userData.bookRefs[hit.instanceId];
        if (ref) onSelectRef.current(ref.itemId);
      } else if (data.pickType === 'wing') {
        setSelectedFloorNum(Number(data.floorNumber));
        setSelectedWingId(String(data.wingId));
      } else if (data.pickType === 'floor') {
        setSelectedFloorNum(Number(data.floorNumber));
        setSelectedWingId(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('click', onClick);

    const resizeObserver = new ResizeObserver(() => {
      const nw = container.clientWidth || 640;
      const nh = container.clientHeight || 480;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let frame = 0;
    let disposed = false;
    let prevTime = performance.now();
    let elapsed = 0;
    let lastShadowUpdate = -Infinity;
    const tmp = new THREE.Vector3();
    const animate = () => {
      if (disposed || document.hidden) {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      elapsed += Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;
      const refs = sceneRefs.current;
      if (!refs) return;
      if (refs.camTargetGoal) {
        controls.target.lerp(refs.camTargetGoal, 0.085);
        if (controls.target.distanceTo(refs.camTargetGoal) < 0.05) refs.camTargetGoal = null;
      }
      if (refs.camPosGoal) {
        camera.position.lerp(refs.camPosGoal, 0.075);
        if (camera.position.distanceTo(refs.camPosGoal) < 0.1) refs.camPosGoal = null;
      }
      controls.update();
      shore.update(elapsed, camera, updateLighting(now));
      if (quality === 'high' && now - lastShadowUpdate > 2600) {
        renderer.shadowMap.needsUpdate = true;
        lastShadowUpdate = now;
      }
      renderer.render(scene, camera);

      // 층을 고른 상태에서만 구획 명패를 화면에 투영 (4프레임마다)
      frame += 1;
      if (frame % 4 === 0) {
        const anchors = refs.interior?.wingAnchors ?? [];
        const sel = refs.selectedFloor;
        const cw = container.clientWidth;
        const ch = container.clientHeight;
        const next: ProjectedWingLabel[] = [];
        if (sel !== null) {
          for (const a of anchors) {
            if (a.floorNumber !== sel) continue;
            tmp.copy(a.position).project(camera);
            if (tmp.z > 1) continue;
            const x = (tmp.x * 0.5 + 0.5) * cw;
            const y = (-tmp.y * 0.5 + 0.5) * ch;
            if (x < -60 || x > cw + 60 || y < -20 || y > ch + 20) continue;
            next.push({ wingId: a.wingId, floorNumber: a.floorNumber, label: a.label, count: a.count, color: a.color, x, y });
          }
        }
        setWingLabels((prev) =>
          prev.length === next.length && prev.every((p, i) => p.wingId === next[i]!.wingId && Math.abs(p.x - next[i]!.x) < 0.5 && Math.abs(p.y - next[i]!.y) < 0.5)
            ? prev
            : next,
        );
      }
    };
    const onVisibility = () => {
      if (!document.hidden && !disposed && rafId === 0) animate();
    };
    document.addEventListener('visibilitychange', onVisibility);
    animate();

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibility);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('click', onClick);
      const refs = sceneRefs.current;
      if (refs?.shell) disposeLibraryGroup(refs.shell);
      if (refs?.interior) disposeLibraryGroup(refs.interior.group);
      disposeLibraryGroup(shore.root);
      sun.shadow.dispose();
      glow.geometry.dispose();
      (glow.material as THREE.Material).dispose();
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      sceneRefs.current = null;
    };
  }, [quality]);

  const onSelectRef = useRef(onSelectKnowledge);
  onSelectRef.current = onSelectKnowledge;

  // 2. 외관·정원 (에셋 팩 준비 후 1회)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || packState === 'loading') return;
    if (refs.shell) {
      refs.scene.remove(refs.shell);
      disposeLibraryGroup(refs.shell);
    }
    const shell = buildLibraryShell(pack, quality, floors.length).group;
    refs.scene.add(shell);
    refs.shell = shell;
    applyFloorCut(refs, refs.selectedFloor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack, packState, quality]);

  // 3. 내부: 층별 가구·서가·실제 지식 책 (데이터·선택 구획 변경 시 재구성)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || packState === 'loading') return;
    if (refs.interior) {
      refs.scene.remove(refs.interior.group);
      disposeLibraryGroup(refs.interior.group);
    }
    const interior = buildLibraryInterior(pack, floors, {
      quality,
      selectedFloor: selectedFloorNum,
      selectedWingId: activeWing?.id ?? null,
      colorOfItem,
    });
    refs.scene.add(interior.group);
    refs.interior = interior;
    refs.hoveredBook = null;
    refs.selectedBook = null;
    applyFloorCut(refs, selectedFloorNum);
  }, [pack, packState, floors, selectedFloorNum, activeWing, colorOfItem, quality]);

  // 4. 선택된 자료의 책을 빼내어 강조 (다른 층이면 해당 층·구획으로 이동)
  const selectedLoc = useMemo(() => {
    if (!selectedKnowledgeId) return null;
    for (const f of floors) for (const w of f.wings) if (w.items.some((i) => i.id === selectedKnowledgeId)) return { floor: f.floorNumber, wing: w.id };
    return null;
  }, [floors, selectedKnowledgeId]);

  useEffect(() => {
    if (!selectedLoc) return;
    setSelectedFloorNum(selectedLoc.floor);
    setSelectedWingId(selectedLoc.wing);
  }, [selectedLoc]);

  useEffect(() => {
    const refs = sceneRefs.current;
    const interior = refs?.interior;
    if (!refs || !interior) return;
    const prev = refs.selectedBook;
    if (prev) {
      const base = prev.mesh.userData.bookRefs[prev.idx]?.base;
      if (base) {
        prev.mesh.setMatrixAt(prev.idx, base);
        prev.mesh.instanceMatrix.needsUpdate = true;
      }
    }
    let found: { mesh: BookMesh; idx: number } | null = null;
    if (selectedKnowledgeId) {
      for (const mesh of interior.bookMeshes) {
        const idx = mesh.userData.bookRefs.findIndex((b) => b.itemId === selectedKnowledgeId);
        if (idx >= 0) {
          found = { mesh, idx };
          break;
        }
      }
    }
    refs.selectedBook = found;
    if (found) {
      const m = found.mesh.userData.bookRefs[found.idx]!.base.clone().premultiply(new THREE.Matrix4().makeTranslation(0, 0.05, 0.26));
      found.mesh.setMatrixAt(found.idx, m);
      found.mesh.instanceMatrix.needsUpdate = true;
      refs.selectionGlow.matrixAutoUpdate = false;
      refs.selectionGlow.matrix.copy(m).multiply(new THREE.Matrix4().makeScale(1.25, 1.06, 1.08));
      refs.selectionGlow.visible = true;
    } else {
      refs.selectionGlow.visible = false;
    }
  }, [selectedKnowledgeId, floors, selectedFloorNum, activeWing, packState]);

  // 5. 카메라: 전체(건물이 화면에 꽉 차도록) ↔ 층 단면 근접
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    refs.selectedFloor = selectedFloorNum;
    const cam = refs.camera;
    const vHalf = (cam.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * cam.aspect);
    if (selectedFloorNum) {
      // 위층·지붕을 숨긴 단면을 정면 위(약 36°)에서 내려다본다 — 책장(뒷벽)과 가구가 한눈에
      const y0 = floorY(selectedFloorNum - 1);
      const el = refs.renderer.domElement;
      const cw = el.clientWidth || 1280;
      const panelPx = compact ? 0 : 384; // 데스크톱 우측 서가 패널
      const navPx = compact ? 0 : 232; // 좌측 층 안내 (모바일은 시트에서 층 전환)
      const freeAspect = ((cw - panelPx - navPx) / cw) * cam.aspect;
      const hHalfFree = Math.atan(Math.tan(vHalf) * freeAspect);
      const elev = 0.63;
      // 모바일 세로 화면은 양옆(측벽·계단)을 조금 잘라내고 서가를 크게
      const dist = Math.max((compact ? 6.2 : 8.6) / Math.tan(hHalfFree), (compact ? 4.4 : 5.6) / Math.tan(vHalf));
      const visibleW = 2 * dist * Math.tan(hHalf);
      // 좌우 UI 사이 빈 영역의 중앙에 층이 오도록 화면 x 오프셋을 월드 단위로 환산
      const target = new THREE.Vector3(((panelPx - navPx) / 2 / cw) * visibleW - 0.2, y0 + 0.7, -0.9);
      if (compact) target.y -= dist * Math.tan(vHalf) * 0.5; // 하단 시트(50%) 위쪽 절반에 층이 오도록
      refs.camTargetGoal = target;
      refs.camPosGoal = target.clone().add(new THREE.Vector3(dist * 0.1, dist * Math.sin(elev), dist * Math.cos(elev)));
    } else {
      const topY = floorY(floors.length) + 5.6;
      const halfH = (topY + 0.5) / 2;
      const dist = Math.max(12 / Math.tan(hHalf), (halfH + 1.5) / Math.tan(vHalf)) * 1.12;
      const target = new THREE.Vector3(0, halfH - (compact ? 1.5 : 0.4), 0);
      refs.camTargetGoal = target;
      refs.camPosGoal = target.clone().add(new THREE.Vector3(0.34, 0.16, 1).normalize().multiplyScalar(dist));
    }
  }, [selectedFloorNum, floors.length, compact]);

  const closeFloor = () => {
    setSelectedFloorNum(null);
    setSelectedWingId(null);
  };

  useEffect(() => {
    if (escapeDisabled) return;
    const onEscape = (event: KeyboardEvent) => {
      if (!isPlainEscapeEvent(event) || isEditableEventTarget(event.target)) return;
      const action = resolveLibrary3DEscapeAction({
        hasSelectedFloor: selectedFloorNum !== null,
        canGoBack: Boolean(onBack),
      });
      if (action === 'none') return;
      event.preventDefault();
      if (action === 'close-floor') {
        setSelectedFloorNum(null);
        setSelectedWingId(null);
      } else {
        onBack?.();
      }
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [escapeDisabled, onBack, selectedFloorNum]);

  const hoverItem = hoverBook ? itemsById.get(hoverBook.id) ?? null : null;
  const hoverProj = hoverItem ? projectOf?.(hoverItem) : undefined;

  const shelfList = activeFloor ? (
    <>
      <div className="flex flex-col gap-2.5 border-b border-[var(--line)] px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="mono rounded-md px-2 py-0.5 text-[12.5px] font-semibold text-white" style={{ background: activeFloor.accentColor }}>
            {activeFloor.code}
          </span>
          <span className="flex-1 text-[15px] font-semibold">{activeFloor.title}</span>
          <span className="dim text-[12.5px] tabular-nums">{activeFloor.totalCount}건</span>
          {!compact && (
            <button type="button" className="btn ghost ic" aria-label="서가 닫기" onClick={closeFloor}>
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        {compact && (
          <div className="seg self-start" role="group" aria-label="층 이동">
            {floors.map((f) => (
              <button
                key={f.code}
                type="button"
                className={`mono ${f.floorNumber === activeFloor.floorNumber ? 'on' : ''}`}
                style={{ height: 34, minWidth: 44, justifyContent: 'center', fontSize: 13 }}
                onClick={() => {
                  setSelectedFloorNum(f.floorNumber);
                  setSelectedWingId(f.wings[0]?.id ?? null);
                }}
              >
                {f.code}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          {activeFloor.wings.map((wing) => (
            <button
              key={wing.id}
              type="button"
              className={`chip ${activeWing?.id === wing.id ? 'on' : ''}`}
              style={{ height: compact ? 34 : 28, fontSize: 12.5 }}
              onClick={() => setSelectedWingId(wing.id)}
            >
              <span className="dot" style={{ background: wing.color }} />
              {wing.label} <span className="opacity-70 tabular-nums">{wing.items.length}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {activeWing && activeWing.items.length === 0 && (
          <p className="dim m-0 px-4 py-5 text-[13px] leading-relaxed">
            이 서가에는 아직 꽂힌 자료가 없습니다.
            <br />
            새 지식을 기록하면 이 구획의 책장에 책으로 꽂힙니다.
          </p>
        )}
        {activeWing?.items.map((item) => {
          const meta = typeMeta(item.type);
          const proj = projectOf?.(item);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectKnowledge(item.id)}
              className="row w-full cursor-pointer border-x-0 border-t-0 bg-transparent text-left hover:bg-[var(--bg-2)]"
              style={{ minHeight: 60, padding: '9px 16px', background: selectedKnowledgeId === item.id ? 'var(--bg-2)' : undefined }}
            >
              <span className="h-7 w-1.5 shrink-0 rounded-sm" style={{ background: proj?.color ?? TYPE_HEX[meta.color] ?? meta.color }} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[var(--fg)]" style={{ fontSize: compact ? 15 : 13.5, fontWeight: 500 }}>
                  {item.title}
                </span>
                <span className="dim flex flex-wrap gap-2 text-[12px]">
                  {proj && <span>{proj.name}</span>}
                  <span>{meta.label}</span>
                  <span>{relativeTime(item.updatedAt)}</span>
                  {item.isAutoCollected && !item.sourceExists && <span className="text-[var(--err)]">원본 없음</span>}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {footer && <div className="flex gap-1.5 border-t border-[var(--line)] px-4 py-2.5">{footer}</div>}
    </>
  ) : null;

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="absolute inset-0 touch-none" />

      {packState === 'loading' && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-10 text-center text-[13px] text-[#5b6b62]">도서관을 짓는 중…</div>
      )}

      {/* 층 안내 (전체 · 5F → 1F): 데스크톱은 층 이름·자료 수까지, 모바일은 층 코드만 */}
      {!(compact && activeFloor) && (
      <nav
        aria-label="층 이동"
        className="lib-floors absolute left-3.5 z-20 flex flex-col"
        style={{ top: compact ? 'calc(112px + env(safe-area-inset-top))' : '50%', transform: compact ? undefined : 'translateY(-50%)' }}
      >
        <button type="button" className={`lib-floor ${selectedFloorNum === null ? 'on' : ''} ${compact ? 'compact' : ''}`} onClick={closeFloor}>
          {compact ? '전체' : '전체 보기'}
        </button>
        {[...floors].reverse().map((floor) => (
          <button
            key={floor.code}
            type="button"
            className={`lib-floor ${selectedFloorNum === floor.floorNumber ? 'on' : ''} ${compact ? 'compact' : ''}`}
            title={`${floor.code} ${floor.title} · ${floor.totalCount}건`}
            aria-label={`${floor.code} ${floor.title} ${floor.totalCount}건`}
            onClick={() => {
              setSelectedFloorNum(floor.floorNumber);
              setSelectedWingId(floor.wings[0]?.id ?? null);
            }}
          >
            <span className="lib-floor-code" style={{ ['--acc' as string]: floor.accentColor }}>
              {floor.code}
            </span>
            {!compact && (
              <>
                <span className="lib-floor-title">{floor.title}</span>
                <span className="lib-floor-n">{floor.totalCount}</span>
              </>
            )}
          </button>
        ))}
      </nav>
      )}

      {/* 층 단면의 구획 명패 (클릭 → 해당 서가) */}
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {wingLabels.map((l) => (
          <button
            key={l.wingId}
            type="button"
            tabIndex={-1}
            className={`lib-wing-tag ${activeWing?.id === l.wingId ? 'on' : ''}`}
            style={{ transform: `translate(${l.x}px, ${l.y}px) translate(-50%, -100%)`, ['--acc' as string]: l.color }}
            onClick={() => setSelectedWingId(l.wingId)}
          >
            {l.label}
            <span className="tabular-nums">{l.count}</span>
          </button>
        ))}
      </div>

      {/* 책 호버 툴팁 */}
      {hoverItem && hoverBook && !compact && (
        <div className="lib-book-tip pointer-events-none absolute z-30" style={{ left: hoverBook.x + 14, top: hoverBook.y + 14 }}>
          <div className="font-semibold">{hoverItem.title}</div>
          <div className="dim mt-0.5 text-[12px]">
            {hoverProj ? `${hoverProj.name} · ` : ''}
            {typeMeta(hoverItem.type).label} · {relativeTime(hoverItem.updatedAt)}
          </div>
        </div>
      )}

      {/* 서가 패널 — 층을 골랐을 때만 (데스크톱 360 · 모바일 하단 시트) */}
      {activeFloor &&
        (compact ? (
          <section
            aria-label="서가"
            className="anim-sheet absolute inset-x-0 bottom-0 z-30 flex flex-col overflow-hidden border-t border-[var(--line)] bg-[var(--bg-1)]"
            style={{ height: '50%', borderRadius: '16px 16px 0 0', boxShadow: '0 -8px 30px rgba(0,0,0,.35)', paddingBottom: 'env(safe-area-inset-bottom)' }}
          >
            <div className="flex items-center px-2 pt-1">
              <div className="sheet-grab mx-auto" />
              <button type="button" className="btn ghost ic absolute right-2 top-1.5" style={{ width: 40, height: 40 }} aria-label="서가 닫기" onClick={closeFloor}>
                <X className="h-5 w-5" />
              </button>
            </div>
            {shelfList}
          </section>
        ) : (
          <aside
            aria-label="서가"
            className="panel anim-card absolute bottom-[76px] right-3.5 top-[60px] z-20 flex w-[360px] flex-col overflow-hidden"
            style={{ boxShadow: 'var(--shadow)' }}
          >
            {shelfList}
          </aside>
        ))}
    </div>
  );
};
