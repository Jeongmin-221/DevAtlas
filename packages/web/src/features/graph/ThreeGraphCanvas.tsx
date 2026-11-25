import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CodeEdgeKind } from '@devatlas/shared';
import {
  computeFocusNeighborhood,
  type Computed3DGraph,
  type PositionedNode,
} from './layout';

interface ThreeGraphCanvasProps {
  graph3d: Computed3DGraph;
  selectedNodeKey: string | null;
  focusedNodeKey: string | null;
  focusHops: number;
  onSelectNode: (key: string | null) => void;
  onToggleExpand: (node: PositionedNode) => void;
}

interface ProjectedLabel {
  key: string;
  text: string;
  x: number;
  y: number;
  isHighlighted: boolean;
  isCategory: boolean;
}

const EDGE_COLORS: Record<CodeEdgeKind, number> = {
  imports: 0x38bdf8,
  exports: 0x34d399,
  calls: 0xfbbf24,
  extends: 0xc084fc,
  implements: 0xf472b6,
  depends_on: 0x60a5fa,
  contains: 0x475569,
};

const UP_VEC = new THREE.Vector3(0, 1, 0);

export const ThreeGraphCanvas: React.FC<ThreeGraphCanvasProps> = ({
  graph3d,
  selectedNodeKey,
  focusedNodeKey,
  focusHops,
  onSelectNode,
  onToggleExpand,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);

  // 최신 props/callbacks를 렌더 루프에서 안전하게 참조하기 위한 refs
  const stateRef = useRef({
    graph3d,
    selectedNodeKey,
    focusedNodeKey,
    focusHops,
    hoveredKey,
    onSelectNode,
    onToggleExpand,
  });
  stateRef.current = {
    graph3d,
    selectedNodeKey,
    focusedNodeKey,
    focusHops,
    hoveredKey,
    onSelectNode,
    onToggleExpand,
  };

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    graphGroup: THREE.Group;
    pickableMeshes: THREE.Mesh[];
    cameraTargetGoal: THREE.Vector3 | null;
  } | null>(null);

  // 1. WebGL 씬 초기화 (1회)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1020);

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 800);
    camera.position.set(0, 26, 56);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = 260;
    controls.minDistance = 4;

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.85));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.9);
    dirLight.position.set(35, 50, 40);
    scene.add(dirLight);
    const backLight = new THREE.DirectionalLight(0x38bdf8, 0.35);
    backLight.position.set(-40, -20, -35);
    scene.add(backLight);

    // 공간 기준 보조 그리드 (순차 실행 흐름이 아닌 3D 좌표 참조면)
    const grid = new THREE.GridHelper(120, 24, 0x1e293b, 0x131c33);
    grid.position.y = -24;
    scene.add(grid);

    const graphGroup = new THREE.Group();
    scene.add(graphGroup);

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      graphGroup,
      pickableMeshes: [],
      cameraTargetGoal: null,
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const getHitNodeKey = (clientX: number, clientY: number): string | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(sceneRefs.current?.pickableMeshes ?? [], false);
      const first = hits[0];
      return first ? (first.object.userData.nodeKey as string) ?? null : null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      const hit = getHitNodeKey(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      setHoveredKey((prev) => (prev === hit ? prev : hit));
    };

    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 5) return;
      const hit = getHitNodeKey(e.clientX, e.clientY);
      stateRef.current.onSelectNode(hit);
    };

    const onDoubleClick = (e: MouseEvent) => {
      const hit = getHitNodeKey(e.clientX, e.clientY);
      if (!hit) return;
      const node = stateRef.current.graph3d.nodeMap.get(hit);
      if (node && (node.kind === 'category' || node.kind === 'file')) {
        stateRef.current.onToggleExpand(node);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('click', onClick);
    renderer.domElement.addEventListener('dblclick', onDoubleClick);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 600;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let frameCount = 0;
    const tempVec = new THREE.Vector3();

    const animate = () => {
      rafId = requestAnimationFrame(animate);

      if (sceneRefs.current?.cameraTargetGoal) {
        controls.target.lerp(sceneRefs.current.cameraTargetGoal, 0.1);
        if (controls.target.distanceTo(sceneRefs.current.cameraTargetGoal) < 0.15) {
          sceneRefs.current.cameraTargetGoal = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      // 4프레임마다 LOD 라벨 투영 업데이트 (높은 FPS 유지)
      frameCount += 1;
      if (frameCount % 4 === 0) {
        const w = container.clientWidth || 800;
        const h = container.clientHeight || 600;
        const { graph3d: g, selectedNodeKey: sel, focusedNodeKey: foc, hoveredKey: hov } = stateRef.current;

        const candidates: Array<{ node: PositionedNode; dist: number; priority: number }> = [];
        for (const n of g.nodes) {
          const isImportant = n.key === sel || n.key === foc || n.key === hov;
          const isCategory = n.kind === 'category';
          tempVec.set(n.x, n.y + n.radius + 0.6, n.z);
          const dist = camera.position.distanceTo(tempVec);
          if (!isImportant && !isCategory && dist > 62) continue;
          const priority = isImportant ? 1000 : isCategory ? 500 : Math.max(0, 100 - dist);
          candidates.push({ node: n, dist, priority });
        }

        candidates.sort((a, b) => b.priority - a.priority);
        const top = candidates.slice(0, 36);
        const nextLabels: ProjectedLabel[] = [];

        for (const item of top) {
          tempVec.set(item.node.x, item.node.y + item.node.radius + 0.75, item.node.z);
          tempVec.project(camera);
          if (tempVec.z > 1) continue;
          const sx = (tempVec.x * 0.5 + 0.5) * w;
          const sy = (-tempVec.y * 0.5 + 0.5) * h;
          if (sx < -40 || sx > w + 40 || sy < -20 || sy > h + 20) continue;

          nextLabels.push({
            key: item.node.key,
            text: item.node.label,
            x: sx,
            y: sy,
            isHighlighted:
              item.node.key === sel || item.node.key === foc || item.node.key === hov,
            isCategory: item.node.kind === 'category',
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
      renderer.domElement.removeEventListener('dblclick', onDoubleClick);
      controls.dispose();
      renderer.dispose();
      sceneRefs.current = null;
    };
  }, []);

  // 2. 그래프 데이터/선택/포커스 변경 시 3D 노드, 직선 엣지, 방향 화살표 재구성
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    const { graphGroup } = refs;
    while (graphGroup.children.length > 0) {
      const child = graphGroup.children.pop()!;
      graphGroup.remove(child);
      if ('geometry' in child && child.geometry instanceof THREE.BufferGeometry) {
        child.geometry.dispose();
      }
      if ('material' in child) {
        const mat = child.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    }

    const focusInfo = focusedNodeKey
      ? computeFocusNeighborhood(graph3d.edges, focusedNodeKey, focusHops)
      : null;

    // 카테고리 펼침 반투명 경계 영역(Halo)
    for (const halo of graph3d.halos) {
      const haloGeo = new THREE.SphereGeometry(halo.radius, 20, 14);
      const haloMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(halo.color),
        wireframe: true,
        transparent: true,
        opacity: focusInfo ? 0.05 : 0.12,
      });
      const haloMesh = new THREE.Mesh(haloGeo, haloMat);
      haloMesh.position.set(halo.x, halo.y, halo.z);
      graphGroup.add(haloMesh);
    }

    // 노드 지오메트리 재사용
    const categoryGeo = new THREE.OctahedronGeometry(1, 0);
    const fileGeo = new THREE.BoxGeometry(1.45, 1.45, 1.45);
    const symbolGeo = new THREE.SphereGeometry(1, 14, 12);

    const pickable: THREE.Mesh[] = [];

    for (const node of graph3d.nodes) {
      const isSelected = node.key === selectedNodeKey || node.key === focusedNodeKey;
      const inFocus = !focusInfo || focusInfo.nodeKeys.has(node.key);

      const geo =
        node.kind === 'category'
          ? categoryGeo
          : node.kind === 'file'
            ? fileGeo
            : symbolGeo;

      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(node.color),
        emissive: isSelected ? new THREE.Color(node.color) : new THREE.Color(0x000000),
        emissiveIntensity: isSelected ? 0.55 : 0,
        roughness: 0.35,
        metalness: 0.15,
        transparent: !inFocus,
        opacity: inFocus ? 1 : 0.16,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(node.x, node.y, node.z);
      const scale = isSelected ? node.radius * 1.25 : node.radius;
      mesh.scale.setScalar(scale);
      mesh.userData = { nodeKey: node.key };
      graphGroup.add(mesh);
      pickable.push(mesh);
    }

    refs.pickableMeshes = pickable;

    // 3. 직선 연결선 (THREE.LineSegments — 곡선 절대 사용 안 함) + 방향 화살표 (InstancedMesh Cone)
    const activeEdges = graph3d.edges.filter(
      (e) => graph3d.nodeMap.has(e.sourceKey) && graph3d.nodeMap.has(e.targetKey),
    );

    if (activeEdges.length > 0) {
      const brightPositions: number[] = [];
      const brightColors: number[] = [];
      const dimPositions: number[] = [];
      const dimColors: number[] = [];

      const arrowConeGeo = new THREE.ConeGeometry(0.32, 0.95, 8);
      const arrowMat = new THREE.MeshBasicMaterial({
        vertexColors: false,
        transparent: true,
        opacity: 0.92,
      });

      const brightArrows: Array<{ pos: THREE.Vector3; quat: THREE.Quaternion; color: THREE.Color; scale: number }> = [];
      const dimArrows: Array<{ pos: THREE.Vector3; quat: THREE.Quaternion; color: THREE.Color; scale: number }> = [];

      const startV = new THREE.Vector3();
      const endV = new THREE.Vector3();
      const dirV = new THREE.Vector3();
      const lineStart = new THREE.Vector3();
      const lineEnd = new THREE.Vector3();
      const arrowPos = new THREE.Vector3();

      for (const edge of activeEdges) {
        const src = graph3d.nodeMap.get(edge.sourceKey)!;
        const dst = graph3d.nodeMap.get(edge.targetKey)!;
        startV.set(src.x, src.y, src.z);
        endV.set(dst.x, dst.y, dst.z);

        dirV.subVectors(endV, startV);
        const totalLen = dirV.length();
        if (totalLen < 0.01) continue;
        dirV.divideScalar(totalLen);

        // 노드 표면에서 시작·종료하여 화살표가 노드에 파묻히지 않게 배치
        const startOffset = Math.min(src.radius + 0.15, totalLen * 0.35);
        const endOffset = Math.min(dst.radius + 0.55, totalLen * 0.45);

        lineStart.copy(startV).addScaledVector(dirV, startOffset);
        lineEnd.copy(endV).addScaledVector(dirV, -endOffset);

        const c = new THREE.Color(EDGE_COLORS[edge.kind] ?? 0x64748b);
        const inFocus = !focusInfo || focusInfo.edgeIds.has(edge.id);

        if (inFocus) {
          brightPositions.push(lineStart.x, lineStart.y, lineStart.z, lineEnd.x, lineEnd.y, lineEnd.z);
          brightColors.push(c.r, c.g, c.b, c.r, c.g, c.b);
        } else {
          dimPositions.push(lineStart.x, lineStart.y, lineStart.z, lineEnd.x, lineEnd.y, lineEnd.z);
          dimColors.push(c.r, c.g, c.b, c.r, c.g, c.b);
        }

        // 화살표 원뿔(Cone)은 목적지 방향(dirV)으로 정확히 정렬
        const quat = new THREE.Quaternion().setFromUnitVectors(UP_VEC, dirV);
        arrowPos.copy(lineEnd);
        const arrowScale = edge.isAggregated ? Math.min(1.6, 1 + Math.log2(edge.weight + 1) * 0.2) : 0.9;

        if (inFocus) {
          brightArrows.push({ pos: arrowPos.clone(), quat, color: c, scale: arrowScale });
        } else {
          dimArrows.push({ pos: arrowPos.clone(), quat, color: c, scale: arrowScale * 0.85 });
        }
      }

      if (brightPositions.length > 0) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(brightPositions, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(brightColors, 3));
        const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 });
        graphGroup.add(new THREE.LineSegments(geo, mat));
      }

      if (dimPositions.length > 0) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(dimPositions, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(dimColors, 3));
        const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.1 });
        graphGroup.add(new THREE.LineSegments(geo, mat));
      }

      const dummy = new THREE.Object3D();
      if (brightArrows.length > 0) {
        const inst = new THREE.InstancedMesh(arrowConeGeo, arrowMat, brightArrows.length);
        brightArrows.forEach((a, idx) => {
          dummy.position.copy(a.pos);
          dummy.quaternion.copy(a.quat);
          dummy.scale.setScalar(a.scale);
          dummy.updateMatrix();
          inst.setMatrixAt(idx, dummy.matrix);
          inst.setColorAt(idx, a.color);
        });
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        graphGroup.add(inst);
      }

      if (dimArrows.length > 0) {
        const dimMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.12 });
        const inst = new THREE.InstancedMesh(arrowConeGeo, dimMat, dimArrows.length);
        dimArrows.forEach((a, idx) => {
          dummy.position.copy(a.pos);
          dummy.quaternion.copy(a.quat);
          dummy.scale.setScalar(a.scale);
          dummy.updateMatrix();
          inst.setMatrixAt(idx, dummy.matrix);
          inst.setColorAt(idx, a.color);
        });
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        graphGroup.add(inst);
      }
    }

    // 포커스 노드가 변경되면 카메라 타겟을 부드럽게 이동
    if (focusedNodeKey) {
      const targetNode = graph3d.nodeMap.get(focusedNodeKey);
      if (targetNode) {
        refs.cameraTargetGoal = new THREE.Vector3(targetNode.x, targetNode.y, targetNode.z);
      }
    }
  }, [graph3d, selectedNodeKey, focusedNodeKey, focusHops]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full touch-none" />

      {/* 3D 좌표 투영 LOD 라벨 오버레이 */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {labels.map((lbl) => (
          <div
            key={lbl.key}
            style={{ transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -100%)` }}
            className={`absolute whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium shadow ${
              lbl.isHighlighted
                ? 'z-20 border border-sky-400 bg-slate-900/95 text-sky-100'
                : lbl.isCategory
                  ? 'z-10 border border-[var(--border-strong)] bg-slate-900/85 text-slate-100'
                  : 'bg-slate-950/70 text-slate-300'
            }`}
          >
            {lbl.text}
          </div>
        ))}
      </div>

      {/* 하단 3D 조작 및 범례 안내 */}
      <div className="pointer-events-none absolute bottom-3 left-3 hidden flex-wrap items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-slate-950/80 px-3 py-1.5 text-[11px] text-[var(--text-secondary)] backdrop-blur sm:flex">
        <span>클릭: 선택·코드 확인</span>
        <span>더블클릭: 카테고리/파일 펼치기·접기</span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-full bg-sky-400" /> imports
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-full bg-amber-400" /> calls
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-full bg-purple-400" /> extends
        </span>
      </div>
    </div>
  );
};
