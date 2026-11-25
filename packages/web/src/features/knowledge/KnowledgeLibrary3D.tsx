import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BookOpen, Layers } from 'lucide-react';
import type { KnowledgeItem } from '@devatlas/shared';
import { addLowPolyTree, LowPolyBatch } from '../code-world/lowpoly-models';
import {
  populateKnowledgeLibrary,
  type PopulatedLibraryFloor,
  type PopulatedLibraryWing,
} from './knowledge-library-model';

interface KnowledgeLibrary3DProps {
  items: KnowledgeItem[];
  selectedKnowledgeId: string | null;
  onSelectKnowledge: (id: string) => void;
}

const FLOOR_HEIGHT = 3.2;
const BLDG_WIDTH = 16;
const BLDG_DEPTH = 8.4;

function disposeObj(obj: THREE.Object3D): void {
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

export const KnowledgeLibrary3D: React.FC<KnowledgeLibrary3DProps> = ({
  items,
  selectedKnowledgeId,
  onSelectKnowledge,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const floors = useMemo(() => populateKnowledgeLibrary(items), [items]);

  const [selectedFloorNum, setSelectedFloorNum] = useState<number | null>(null);
  const [selectedWingId, setSelectedWingId] = useState<string | null>(null);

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
    libraryGroup: THREE.Group;
    pickables: THREE.Object3D[];
    camTargetGoal: THREE.Vector3 | null;
    camPosGoal: THREE.Vector3 | null;
  } | null>(null);

  // 1. MiniPoly 스타일 밝은 주간 단면형 대형 도서관 씬 초기화
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const sky = new THREE.Color('#c6e2ed');
    const scene = new THREE.Scene();
    scene.background = sky;
    scene.fog = new THREE.Fog(sky, 70, 175);

    const w = container.clientWidth || 640;
    const h = container.clientHeight || 480;
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.5, 300);
    camera.position.set(16, 13, 28);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 8, 0);
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 10;
    controls.maxDistance = 68;

    scene.add(new THREE.AmbientLight(0xffffff, 0.78));
    scene.add(new THREE.HemisphereLight(0xfff1d7, 0x6a8067, 0.65));
    const sun = new THREE.DirectionalLight(0xfff8e6, 1.45);
    sun.position.set(22, 36, 26);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005;
    sun.shadow.camera.left = -28;
    sun.shadow.camera.right = 28;
    sun.shadow.camera.top = 28;
    sun.shadow.camera.bottom = -28;
    scene.add(sun);

    // 밝은 로우폴리 정원 지면
    const ground = new THREE.Mesh(
      new THREE.CylinderGeometry(36, 38, 1.2, 16),
      new THREE.MeshStandardMaterial({ color: '#9ac78d', roughness: 0.9, flatShading: true }),
    );
    ground.position.y = -0.6;
    ground.receiveShadow = true;
    scene.add(ground);

    // 도서관 앞 석재 광장
    const plaza = new THREE.Mesh(
      new THREE.BoxGeometry(22, 0.24, 15),
      new THREE.MeshStandardMaterial({ color: '#e7dcc7', roughness: 0.9, flatShading: true }),
    );
    plaza.position.set(0, 0.12, 1.8);
    plaza.receiveShadow = true;
    scene.add(plaza);

    const libraryGroup = new THREE.Group();
    scene.add(libraryGroup);

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      libraryGroup,
      pickables: [],
      camTargetGoal: null,
      camPosGoal: null,
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const getHit = (clientX: number, clientY: number): Record<string, unknown> | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(sceneRefs.current?.pickables ?? [], false);
      return hits[0]?.object.userData ?? null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
      if (sceneRefs.current) sceneRefs.current.camPosGoal = null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const hit = getHit(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
    };

    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      const hit = getHit(e.clientX, e.clientY);
      if (!hit) return;
      if (hit.pickType === 'wing') {
        setSelectedFloorNum(Number(hit.floorNumber));
        setSelectedWingId(String(hit.wingId));
      } else if (hit.pickType === 'floor') {
        setSelectedFloorNum(Number(hit.floorNumber));
        setSelectedWingId(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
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
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const refs = sceneRefs.current;
      if (!refs) return;
      if (refs.camTargetGoal) {
        controls.target.lerp(refs.camTargetGoal, 0.09);
        if (controls.target.distanceTo(refs.camTargetGoal) < 0.08) refs.camTargetGoal = null;
      }
      if (refs.camPosGoal) {
        camera.position.lerp(refs.camPosGoal, 0.08);
        if (camera.position.distanceTo(refs.camPosGoal) < 0.2) refs.camPosGoal = null;
      }
      controls.update();
      renderer.render(scene, camera);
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

  // 2. 단면형(개방형) 5층 로우폴리 대형 도서관 건물 및 층별 서가 렌더링
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    const { libraryGroup } = refs;
    while (libraryGroup.children.length > 0) {
      const c = libraryGroup.children.pop()!;
      libraryGroup.remove(c);
      disposeObj(c);
    }

    const batch = new LowPolyBatch();
    const pickables: THREE.Object3D[] = [];

    // 주변 정원 나무
    const treeCoords: Array<[number, number, number]> = [
      [-13, 0, -5],
      [-14.5, 0, 2],
      [-12, 0, 8],
      [13, 0, -4],
      [14.5, 0, 3],
      [12.5, 0, 8.5],
      [-7, 0, -9],
      [7, 0, -9],
    ];
    treeCoords.forEach(([tx, ty, tz], idx) => addLowPolyTree(batch, tx, ty, tz, 1.45, idx));

    // 건물 기초 계단
    batch.addBox(0, 0.35, 0.4, BLDG_WIDTH + 1.8, 0.7, BLDG_DEPTH + 1.6, '#d9c6a3');
    batch.addBox(0, 0.22, BLDG_DEPTH / 2 + 1.45, 7.5, 0.44, 1.3, '#ece1cd');

    const baseTopY = 0.7;

    floors.forEach((floor, fIdx) => {
      const y0 = baseTopY + fIdx * FLOOR_HEIGHT;
      const isFloorSelected = selectedFloorNum === floor.floorNumber;

      // 층 바닥 슬래브
      batch.addBox(
        0,
        y0 + 0.14,
        0,
        BLDG_WIDTH,
        0.28,
        BLDG_DEPTH,
        isFloorSelected ? '#f8f0df' : '#eee3ce',
      );

      // 뒷벽 & 양쪽 측벽 (정면은 개방하여 내부 서가와 분류를 직접 탐색)
      batch.addBox(0, y0 + FLOOR_HEIGHT / 2, -BLDG_DEPTH / 2 + 0.2, BLDG_WIDTH, FLOOR_HEIGHT, 0.4, '#f3ead8');
      batch.addBox(-BLDG_WIDTH / 2 + 0.22, y0 + FLOOR_HEIGHT / 2, 0, 0.44, FLOOR_HEIGHT, BLDG_DEPTH, '#e8dcc6');
      batch.addBox(BLDG_WIDTH / 2 - 0.22, y0 + FLOOR_HEIGHT / 2, 0, 0.44, FLOOR_HEIGHT, BLDG_DEPTH, '#e8dcc6');

      // 정면 외곽 고전 기둥 (시야를 가리지 않도록 양끝에만 배치)
      batch.addCylinder(-BLDG_WIDTH / 2 + 0.65, y0 + FLOOR_HEIGHT / 2, BLDG_DEPTH / 2 - 0.4, 0.38, FLOOR_HEIGHT, 0.38, '#f8f3e8');
      batch.addCylinder(BLDG_WIDTH / 2 - 0.65, y0 + FLOOR_HEIGHT / 2, BLDG_DEPTH / 2 - 0.4, 0.38, FLOOR_HEIGHT, 0.38, '#f8f3e8');

      // 층 컬러 액센트 띠 (좌측 벽면)
      batch.addBox(-BLDG_WIDTH / 2 - 0.08, y0 + FLOOR_HEIGHT * 0.5, 0, 0.2, FLOOR_HEIGHT * 0.65, BLDG_DEPTH * 0.85, floor.accentColor);

      // 층 내부 구획(서가) 배치
      const wingCount = floor.wings.length;
      const usableW = BLDG_WIDTH - 2.6;
      const wingSpan = usableW / wingCount;

      floor.wings.forEach((wing, wIdx) => {
        const wx = -usableW / 2 + wingSpan * (wIdx + 0.5);
        const isWingSel = isFloorSelected && activeWing?.id === wing.id;

        // 구획 바닥 러그
        batch.addBox(
          wx,
          y0 + 0.3,
          0.2,
          wingSpan - 0.7,
          0.06,
          BLDG_DEPTH - 1.8,
          isWingSel ? floor.accentColor : wing.color,
        );

        // 목재 서가 본체 (뒷벽쪽)
        const shelfW = Math.min(4.2, wingSpan - 1.2);
        batch.addBox(wx, y0 + 1.45, -BLDG_DEPTH / 2 + 1.15, shelfW, 2.2, 0.75, '#8c6b4f');

        // 실제 문서 수에 비례하는 책 꽂힘 밀도 표현
        const bookBlocks = Math.min(18, Math.max(wing.items.length > 0 ? 2 : 0, Math.ceil(wing.items.length / 2)));
        const bookPalette = [wing.color, floor.accentColor, '#f4e3c1', '#6d99ad', '#d68973'];
        for (let b = 0; b < bookBlocks; b += 1) {
          const row = Math.floor(b / 6);
          const col = b % 6;
          const bx = wx - shelfW * 0.38 + (col / 5) * (shelfW * 0.76);
          const by = y0 + 0.75 + row * 0.66;
          batch.addBox(bx, by, -BLDG_DEPTH / 2 + 1.42, 0.34, 0.46, 0.36, bookPalette[b % bookPalette.length]!);
        }

        // 열람 테이블 (문서가 있는 구획)
        if (wing.items.length > 0) {
          batch.addBox(wx, y0 + 0.72, 1.35, Math.min(2.2, shelfW * 0.65), 0.1, 1.1, '#c8a882');
          batch.addBox(wx, y0 + 0.46, 1.35, 0.35, 0.45, 0.35, '#8c6b4f');
        }

        // 구획 클릭 히트박스
        const hit = new THREE.Mesh(
          new THREE.BoxGeometry(wingSpan - 0.35, FLOOR_HEIGHT - 0.3, BLDG_DEPTH - 0.8),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
        );
        hit.position.set(wx, y0 + FLOOR_HEIGHT / 2, 0.2);
        hit.userData = { pickType: 'wing', floorNumber: floor.floorNumber, wingId: wing.id };
        libraryGroup.add(hit);
        pickables.push(hit);
      });
    });

    // 최상층 클래식 도서관 지붕 + 돔
    const roofY = baseTopY + floors.length * FLOOR_HEIGHT;
    batch.addBox(0, roofY + 0.25, 0, BLDG_WIDTH + 1.0, 0.5, BLDG_DEPTH + 1.0, '#3f87a6');
    batch.addBox(0, roofY + 0.9, -0.2, BLDG_WIDTH * 0.62, 0.85, BLDG_DEPTH * 0.68, '#32728e');
    batch.addCone(0, roofY + 2.25, -0.2, 4.6, 1.9, 4.6, '#2a5f78', { yaw: Math.PI / 4 });

    libraryGroup.add(batch.buildGroup({ castShadow: true, receiveShadow: true }));
    refs.pickables = pickables;

    // 층 선택 시 해당 층으로 부드럽게 확대
    if (selectedFloorNum) {
      const targetY = baseTopY + (selectedFloorNum - 0.5) * FLOOR_HEIGHT;
      refs.camTargetGoal = new THREE.Vector3(0, targetY, 0);
      refs.camPosGoal = new THREE.Vector3(4, targetY + 2.2, 19);
    } else {
      refs.camTargetGoal = new THREE.Vector3(0, 8.2, 0);
      refs.camPosGoal = new THREE.Vector3(15, 13, 28);
    }
  }, [floors, selectedFloorNum, activeWing]);

  return (
    <div className="flex h-full flex-col lg:flex-row">
      {/* 3D 단면형 대형 도서관 캔버스 */}
      <div className="relative h-72 shrink-0 border-b border-[var(--border-subtle)] lg:h-full lg:w-[54%] lg:border-b-0 lg:border-r">
        <div ref={containerRef} className="h-full w-full touch-none" />

        {/* 좌측 층별 빠른 이동 패널 (5F ~ 1F + 전체 보기) */}
        <div className="absolute left-3 top-3 z-20 flex flex-col gap-1 rounded-xl border border-slate-900/15 bg-white/90 p-1.5 text-xs text-slate-800 shadow-md backdrop-blur">
          <button
            type="button"
            onClick={() => {
              setSelectedFloorNum(null);
              setSelectedWingId(null);
            }}
            className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left font-medium cursor-pointer ${
              selectedFloorNum === null ? 'bg-sky-600 text-white' : 'hover:bg-slate-100 text-slate-700'
            }`}
          >
            <span className="inline-flex items-center gap-1">
              <Layers className="h-3.5 w-3.5" /> 전체 층
            </span>
            <span className="text-[10px] opacity-80">{items.length}</span>
          </button>

          {[...floors].reverse().map((floor) => {
            const active = selectedFloorNum === floor.floorNumber;
            return (
              <button
                key={floor.code}
                type="button"
                onClick={() => {
                  setSelectedFloorNum(floor.floorNumber);
                  setSelectedWingId(floor.wings[0]?.id ?? null);
                }}
                className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left cursor-pointer ${
                  active ? 'bg-sky-600 text-white font-semibold' : 'hover:bg-slate-100 text-slate-700'
                }`}
              >
                <span>
                  <span className="font-mono text-[11px]">{floor.code}</span> {floor.title}
                </span>
                <span className="rounded bg-black/10 px-1.5 py-0.5 text-[10px]">{floor.totalCount}</span>
              </button>
            );
          })}
        </div>

        <div className="pointer-events-none absolute bottom-3 left-3 hidden rounded-lg border border-slate-900/15 bg-white/85 px-2.5 py-1 text-[11px] text-slate-700 shadow-sm backdrop-blur sm:block">
          도서관 내부 서가 클릭 또는 좌측 층 선택으로 구획별 문서를 바로 탐색할 수 있습니다.
        </div>
      </div>

      {/* 우측 층/구획 문서 목록 패널 (실용적인 기존 상세/편집 화면으로 즉시 연결) */}
      <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-subtle)] p-3">
          {activeFloor ? (
            <>
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <BookOpen className="h-4 w-4 text-amber-400" />
                  {activeFloor.code} · {activeFloor.title} ({activeFloor.totalCount}건)
                </h3>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {activeFloor.wings.map((wing) => {
                  const isSel = activeWing?.id === wing.id;
                  return (
                    <button
                      key={wing.id}
                      type="button"
                      onClick={() => setSelectedWingId(wing.id)}
                      className={`rounded-md border px-2.5 py-1 text-xs cursor-pointer ${
                        isSel
                          ? 'border-amber-500/60 bg-amber-500/20 text-amber-200 font-medium'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      {wing.label} ({wing.items.length})
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                <BookOpen className="h-4 w-4 text-amber-400" /> 3D 지식 도서관 전체 요약 ({items.length}건)
              </h3>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                층이나 서가를 클릭하면 해당 구획의 문서 목록이 열리고, 문서를 클릭하면 상세 읽기·편집 화면으로 이동합니다.
              </p>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {activeWing ? (
            activeWing.items.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">이 서가 구획에 등록된 문서가 아직 없습니다.</p>
            ) : (
              <div className="space-y-1.5">
                {activeWing.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectKnowledge(item.id)}
                    className={`w-full rounded-lg border p-2.5 text-left transition cursor-pointer ${
                      selectedKnowledgeId === item.id
                        ? 'border-amber-500/60 bg-[var(--bg-elevated)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-app)]/60 hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-cyan-300">
                          {item.isAutoCollected ? '자동 수집' : '수동 작성'}
                        </span>
                        {item.isAutoCollected && !item.sourceExists && (
                          <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-300">
                            원본 없음
                          </span>
                        )}
                      </div>
                      {item.sourcePath && (
                        <span className="truncate font-mono text-[var(--text-muted)]">
                          {item.sourcePath}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate text-xs font-semibold text-[var(--text-primary)]">
                      {item.title}
                    </div>
                    {item.summary && (
                      <div className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                        {item.summary}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {floors.map((floor) => (
                <button
                  key={floor.code}
                  type="button"
                  onClick={() => {
                    setSelectedFloorNum(floor.floorNumber);
                    setSelectedWingId(floor.wings[0]?.id ?? null);
                  }}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)]/60 p-3 text-left hover:border-amber-500/50 hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-amber-300">{floor.code}</span>
                    <span className="text-xs text-[var(--text-muted)]">{floor.totalCount}건</span>
                  </div>
                  <div className="mt-1 text-sm font-semibold">{floor.title}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {floor.wings.map((w) => (
                      <span
                        key={w.id}
                        className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]"
                      >
                        {w.label} ({w.items.length})
                      </span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
