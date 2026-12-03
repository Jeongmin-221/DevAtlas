import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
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
  LIBRARY_FLOOR_CONFIG,
  populateKnowledgeLibrary,
  type LibraryFloorDefinition,
  type PopulatedLibraryFloor,
} from './knowledge-library-model';

interface KnowledgeLibrary3DProps {
  items: KnowledgeItem[];
  selectedKnowledgeId: string | null;
  onSelectKnowledge: (id: string) => void;
  /** 층·서재 라벨 구성 (메인 도서관 커스텀 이름 적용용, 미지정 시 기본값) */
  floorConfig?: LibraryFloorDefinition[];
  /** 중앙본부 메인 도서관 전용: 층 단위·이름 인라인 변경 */
  onRenameFloor?: (floorNumber: number, next: { code: string; title: string }) => void;
  /** 중앙본부 메인 도서관 전용: 서재 이름 인라인 변경 */
  onRenameWing?: (wingId: string, label: string) => void;
  /** 중앙본부 메인 도서관 전용: 층에 커스텀 서재 추가 */
  onAddWing?: (floorNumber: number, label: string) => void;
  /** 중앙본부 메인 도서관 전용: 커스텀 서재 삭제 */
  onDeleteWing?: (wingId: string) => void;
  /** 현재 열린 서재에 바로 새 자료 추가 */
  onCreateInWing?: (floorNumber: number, wingId: string) => void;
  /** 항목의 프로젝트 표시 정보 (전역 도서관) */
  projectOf?: (item: KnowledgeItem) => { name: string; color: string } | undefined;
  /** 서가 패널 하단 버튼 영역 */
  footer?: React.ReactNode;
  /** 모바일 조작과 카메라 프레이밍 */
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
  floorConfig = LIBRARY_FLOOR_CONFIG,
  onRenameFloor,
  onRenameWing,
  onAddWing,
  onDeleteWing,
  onCreateInWing,
  projectOf,
  footer,
  compact = false,
  onBack,
  escapeDisabled = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wingLabelEls = useRef(new Map<string, HTMLElement>());
  const floors = useMemo(() => populateKnowledgeLibrary(items, floorConfig), [items, floorConfig]);
  const quality = useMemo(detectQuality, []);

  const [selectedFloorNum, setSelectedFloorNum] = useState<number | null>(null);
  const [shelfOpen, setShelfOpen] = useState(false);
  const [selectedWingId, setSelectedWingId] = useState<string | null>(null);
  const [editingFloor, setEditingFloor] = useState<{ floorNumber: number; code: string; title: string } | null>(null);
  const [editingWing, setEditingWing] = useState<{ wingId: string; label: string; scope: 'tag' | 'shelf' } | null>(null);
  const [addingWing, setAddingWing] = useState<{ floorNumber: number; label: string } | null>(null);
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

  const activeWing = activeFloor?.wings.find((wing) => wing.id === selectedWingId) ?? null;
  const openShelf = (floor: number, wingId: string) => {
    setSelectedFloorNum(floor);
    setSelectedWingId(wingId);
    setShelfOpen(true);
  };
  const viewFloor = (floor: number | null) => {
    setSelectedFloorNum(floor);
    setSelectedWingId(null);
    setShelfOpen(false);
    setAddingWing(null);
  };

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
      // A book inside the nearest shelf can show a tooltip, but never pick through another shelf.
      const firstShelf = hits.find((h) => h.object.userData.pickType === 'shelf');
      const book = hits.find((h) => h.object.userData.pickType === 'book'
        && (!firstShelf || h.object.parent === firstShelf.object.parent && h.distance - firstShelf.distance < 0.55));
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
        if (ref) openShelf(Number(data.floorNumber), ref.wingId);
      } else if (data.pickType === 'shelf') {
        openShelf(Number(data.floorNumber), String(data.wingId));
      } else if (data.pickType === 'floor') {
        viewFloor(Number(data.floorNumber));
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

      // 층을 고른 상태에서만 구획 명패를 매 프레임 DOM transform으로 60fps 밀착 갱신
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
          const el = wingLabelEls.current.get(a.wingId);
          if (el) el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
        }
      }
      setWingLabels((prev) =>
        prev.length === next.length &&
        prev.every(
          (p, i) =>
            p.wingId === next[i]!.wingId &&
            p.label === next[i]!.label &&
            p.count === next[i]!.count &&
            p.color === next[i]!.color,
        )
          ? prev
          : next,
      );
      frame += 1;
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
      const elev = 0.63;
      const dist = Math.max((compact ? 6.2 : 8.6) / Math.tan(hHalf), (compact ? 4.4 : 5.6) / Math.tan(vHalf));
      const target = new THREE.Vector3(0, y0 + 0.7, -0.9);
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

  useEffect(() => {
    if (escapeDisabled) return;
    const onEscape = (event: KeyboardEvent) => {
      if (!isPlainEscapeEvent(event)) return;
      if (editingFloor || editingWing || addingWing) {
        event.preventDefault();
        setEditingFloor(null);
        setEditingWing(null);
        setAddingWing(null);
        return;
      }
      if (isEditableEventTarget(event.target)) return;
      const action = resolveLibrary3DEscapeAction({
        hasOpenShelf: shelfOpen,
        hasSelectedFloor: selectedFloorNum !== null,
        canGoBack: Boolean(onBack),
      });
      if (action === 'none') return;
      event.preventDefault();
      if (action === 'close-shelf') {
        setShelfOpen(false);
      } else if (action === 'close-floor') {
        viewFloor(null);
      } else {
        onBack?.();
      }
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [addingWing, editingFloor, editingWing, escapeDisabled, onBack, selectedFloorNum, shelfOpen]);

  const commitFloorRename = () => {
    if (!editingFloor || !onRenameFloor) return;
    onRenameFloor(editingFloor.floorNumber, { code: editingFloor.code, title: editingFloor.title });
    setEditingFloor(null);
  };

  const commitWingRename = () => {
    if (!editingWing || !onRenameWing) return;
    onRenameWing(editingWing.wingId, editingWing.label);
    setEditingWing(null);
  };

  const commitAddWing = () => {
    if (!addingWing || !onAddWing) return;
    const trimmed = addingWing.label.trim();
    if (!trimmed) return;
    onAddWing(addingWing.floorNumber, trimmed);
    setAddingWing(null);
  };

  const hoverItem = hoverBook ? itemsById.get(hoverBook.id) ?? null : null;
  const hoverProj = hoverItem ? projectOf?.(hoverItem) : undefined;

  const isEditingShelfWing = Boolean(
    activeWing && editingWing && editingWing.scope === 'shelf' && editingWing.wingId === activeWing.id,
  );

  const shelfList = activeFloor && activeWing ? (
    <>
      <div className="flex flex-col gap-2.5 border-b border-[var(--line)] px-4 py-3.5">
        <div className="lib-inline-host flex items-center gap-2">
          <span className="mono rounded-md px-2 py-0.5 text-[12.5px] font-semibold text-white" style={{ background: activeFloor.accentColor }}>
            {activeFloor.code}
          </span>
          {isEditingShelfWing && editingWing ? (
            <form
              className="flex min-w-0 flex-1 items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                commitWingRename();
              }}
            >
              <input
                autoFocus
                className="lib-inline-input min-w-0 flex-1"
                maxLength={60}
                aria-label="서재 이름"
                value={editingWing.label}
                onChange={(e) => setEditingWing({ ...editingWing, label: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.stopPropagation();
                    setEditingWing(null);
                  }
                }}
              />
              <button type="submit" className="btn ghost ic h-7 w-7 shrink-0" aria-label="저장" title="저장">
                <Check className="h-3.5 w-3.5" />
              </button>
              <button type="button" className="btn ghost ic h-7 w-7 shrink-0" aria-label="취소" title="취소" onClick={() => setEditingWing(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </form>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <span className="truncate text-[15px] font-semibold">{activeWing.label}</span>
              {onRenameWing && (
                <button
                  type="button"
                  className="lib-rename-btn"
                  aria-label={`${activeWing.label} 서재 이름 바꾸기`}
                  title="서재 이름 바꾸기"
                  onClick={() => setEditingWing({ wingId: activeWing.id, label: activeWing.label, scope: 'shelf' })}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
              {activeWing.isCustom && onDeleteWing && (
                <button
                  type="button"
                  className="lib-rename-btn"
                  aria-label={`${activeWing.label} 서재 삭제`}
                  title="커스텀 서재 삭제"
                  onClick={() => {
                    if (window.confirm(`"${activeWing.label}" 서재를 삭제할까요? (안에 있던 자료는 삭제되지 않고 기타 문서로 이동합니다.)`)) {
                      onDeleteWing(activeWing.id);
                      setShelfOpen(false);
                    }
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 text-[var(--err)]" />
                </button>
              )}
            </div>
          )}
          <span className="dim text-[12.5px] tabular-nums">{activeWing.items.length}건</span>
          {onCreateInWing && (
            <button
              type="button"
              className="btn pri shrink-0"
              style={{ height: 30, padding: '0 10px', fontSize: 12 }}
              onClick={() => onCreateInWing(activeFloor.floorNumber, activeWing.id)}
            >
              <Plus className="h-3.5 w-3.5" /> 자료 추가
            </button>
          )}
          <button type="button" className="btn ghost ic h-9 w-9 shrink-0" aria-label="서가 닫기" onClick={() => setShelfOpen(false)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {activeWing && activeWing.items.length === 0 && (
          <p className="dim m-0 px-4 py-5 text-[13px] leading-relaxed">
            이 서가에는 아직 자료가 없습니다.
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
                <span className="line-clamp-2 break-words text-[15px] font-semibold text-[var(--fg)]">
                  {item.title}
                </span>
                {item.summary && <span className="muted line-clamp-2 break-words text-[13px]">{item.summary}</span>}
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
      {!(compact && shelfOpen) && (
      <nav
        aria-label="층 이동"
        className="lib-floors absolute left-3.5 z-20 flex flex-col"
        style={{ top: compact ? 'calc(112px + env(safe-area-inset-top))' : '50%', transform: compact ? undefined : 'translateY(-50%)' }}
      >
        <button type="button" className={`lib-floor ${selectedFloorNum === null ? 'on' : ''} ${compact ? 'compact' : ''}`} onClick={() => viewFloor(null)}>
          {compact ? '전체' : '전체 보기'}
        </button>
        {[...floors].reverse().map((floor) => {
          const isEditingThisFloor = !compact && editingFloor?.floorNumber === floor.floorNumber;
          if (isEditingThisFloor && editingFloor) {
            return (
              <form
                key={floor.floorNumber}
                className="flex items-center gap-1 rounded-lg bg-[var(--bg-2)] px-1.5 py-1"
                style={{ width: 224 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  commitFloorRename();
                }}
              >
                <input
                  className="lib-inline-input mono"
                  style={{ width: 46 }}
                  maxLength={16}
                  aria-label={`${floor.floorNumber}층 단위`}
                  value={editingFloor.code}
                  onChange={(e) => setEditingFloor({ ...editingFloor, code: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingFloor(null);
                    }
                  }}
                />
                <input
                  autoFocus
                  className="lib-inline-input min-w-0 flex-1"
                  maxLength={60}
                  aria-label={`${floor.floorNumber}층 이름`}
                  value={editingFloor.title}
                  onChange={(e) => setEditingFloor({ ...editingFloor, title: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingFloor(null);
                    }
                  }}
                />
                <button type="submit" className="btn ghost ic h-6 w-6 shrink-0" aria-label="저장" title="저장">
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button type="button" className="btn ghost ic h-6 w-6 shrink-0" aria-label="취소" title="취소" onClick={() => setEditingFloor(null)}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </form>
            );
          }
          return (
            <div key={floor.floorNumber} className="lib-floor-row">
              <button
                type="button"
                className={`lib-floor ${selectedFloorNum === floor.floorNumber ? 'on' : ''} ${compact ? 'compact' : ''}`}
                title={`${floor.code} ${floor.title} · ${floor.totalCount}건`}
                aria-label={`${floor.code} ${floor.title} ${floor.totalCount}건`}
                onClick={() => viewFloor(floor.floorNumber)}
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
              {!compact && onRenameFloor && (
                <button
                  type="button"
                  className="lib-rename-btn ml-0.5"
                  aria-label={`${floor.code} ${floor.title} 이름 바꾸기`}
                  title="층 단위 · 이름 바꾸기"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingWing(null);
                    setEditingFloor({ floorNumber: floor.floorNumber, code: floor.code, title: floor.title });
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </nav>
      )}

      {/* 층 단면의 구획 명패 (클릭 → 해당 서가, 호버 연필 → 서재 이름 변경) */}
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {wingLabels.map((l) => {
          const isEditingThisTag = editingWing?.scope === 'tag' && editingWing.wingId === l.wingId;
          return (
            <div
              key={l.wingId}
              ref={(el) => {
                if (el) wingLabelEls.current.set(l.wingId, el);
                else wingLabelEls.current.delete(l.wingId);
              }}
              className={`lib-wing-tag ${activeWing?.id === l.wingId ? 'on' : ''}`}
              style={{ transform: `translate3d(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px, 0) translate(-50%, -100%)`, willChange: 'transform', ['--acc' as string]: l.color }}
            >
              {isEditingThisTag && editingWing ? (
                <form
                  className="flex items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitWingRename();
                  }}
                >
                  <input
                    autoFocus
                    className="lib-inline-input"
                    style={{ width: 130 }}
                    maxLength={60}
                    aria-label="서재 이름"
                    value={editingWing.label}
                    onChange={(e) => setEditingWing({ ...editingWing, label: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.stopPropagation();
                        setEditingWing(null);
                      }
                    }}
                  />
                  <button type="submit" className="lib-rename-btn" style={{ opacity: 1 }} aria-label="저장" title="저장">
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" className="lib-rename-btn" style={{ opacity: 1 }} aria-label="취소" title="취소" onClick={() => setEditingWing(null)}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    aria-label={`${l.label} 책장`}
                    className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-inherit text-inherit"
                    onClick={() => openShelf(l.floorNumber, l.wingId)}
                  >
                    {l.label}
                    <span className="tabular-nums">{l.count}</span>
                  </button>
                  {onRenameWing && (
                    <button
                      type="button"
                      className="lib-rename-btn"
                      aria-label={`${l.label} 서재 이름 바꾸기`}
                      title="서재 이름 바꾸기"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingFloor(null);
                        setEditingWing({ wingId: l.wingId, label: l.label, scope: 'tag' });
                      }}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  )}
                  {onDeleteWing && floors.find((f) => f.floorNumber === l.floorNumber)?.wings.find((w) => w.id === l.wingId)?.isCustom && (
                    <button
                      type="button"
                      className="lib-rename-btn"
                      aria-label={`${l.label} 서재 삭제`}
                      title="커스텀 서재 삭제"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (window.confirm(`"${l.label}" 서재를 삭제할까요? (안에 있던 자료는 삭제되지 않고 기타 문서로 이동합니다.)`)) {
                          onDeleteWing(l.wingId);
                        }
                      }}
                    >
                      <Trash2 className="h-3 w-3 text-[var(--err)]" />
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* 층 단면 보기 하단: 현재 층에 새 서재 추가 (중앙본부 메인 도서관 전용) */}
      {activeFloor && onAddWing && !shelfOpen && (
        <div
          className="absolute bottom-4 left-1/2 z-20 -translate-x-1/2"
          style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
        >
          {addingWing && addingWing.floorNumber === activeFloor.floorNumber ? (
            <form
              className="panel flex items-center gap-1.5 px-2.5 py-1.5"
              style={{ boxShadow: 'var(--shadow)' }}
              onSubmit={(e) => {
                e.preventDefault();
                commitAddWing();
              }}
            >
              <span className="mono rounded px-1.5 py-0.5 text-[11px] font-semibold text-white" style={{ background: activeFloor.accentColor }}>
                {activeFloor.code}
              </span>
              <input
                autoFocus
                className="lib-inline-input"
                style={{ width: 150 }}
                maxLength={60}
                placeholder="새 서재 이름"
                aria-label={`${activeFloor.code} 새 서재 이름`}
                value={addingWing.label}
                onChange={(e) => setAddingWing({ ...addingWing, label: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.stopPropagation();
                    setAddingWing(null);
                  }
                }}
              />
              <button type="submit" className="btn pri" style={{ height: 26, padding: '0 10px', fontSize: 12 }} disabled={!addingWing.label.trim()}>
                추가
              </button>
              <button type="button" className="btn ghost ic h-6 w-6" aria-label="취소" onClick={() => setAddingWing(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="panel inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-semibold text-[var(--fg)] hover:bg-[var(--bg-2)]"
              style={{ boxShadow: 'var(--shadow)' }}
              onClick={() => {
                setEditingFloor(null);
                setEditingWing(null);
                setAddingWing({ floorNumber: activeFloor.floorNumber, label: '' });
              }}
            >
              <Plus className="h-3.5 w-3.5" /> {activeFloor.code} {activeFloor.title}에 서재 추가
            </button>
          )}
        </div>
      )}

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

      {shelfOpen && activeFloor && activeWing && (
        <div className="pointer-events-none absolute inset-0 z-[32] grid place-items-center px-3 py-6">
          <section
            aria-label="서가"
            className="panel anim-card pointer-events-auto flex max-h-[min(75dvh,720px)] w-full max-w-2xl flex-col overflow-hidden bg-[var(--bg-1)]"
            style={{ boxShadow: 'var(--shadow)' }}
          >
            {shelfList}
          </section>
        </div>
      )}
    </div>
  );
};
