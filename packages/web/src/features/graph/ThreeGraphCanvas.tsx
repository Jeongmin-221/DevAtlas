import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CodeEdgeKind } from '@devatlas/shared';
import {
  computeFocusNeighborhood,
  type Computed3DGraph,
  type GraphDesignVariant,
  type PositionedNode,
} from './layout';

interface ThreeGraphCanvasProps {
  graph3d: Computed3DGraph;
  designVariant: GraphDesignVariant;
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

const VARIANT_BG: Record<GraphDesignVariant, number> = {
  legacy: 0x0b1020,
  cosmic: 0x050811,
  architecture: 0x0b0f17,
  cluster: 0x090d14,
};

const UP_VEC = new THREE.Vector3(0, 1, 0);

function disposeObject3D(obj: THREE.Object3D): void {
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

export const ThreeGraphCanvas: React.FC<ThreeGraphCanvasProps> = ({
  graph3d,
  designVariant,
  selectedNodeKey,
  focusedNodeKey,
  focusHops,
  onSelectNode,
  onToggleExpand,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);

  const stateRef = useRef({
    graph3d,
    designVariant,
    selectedNodeKey,
    focusedNodeKey,
    focusHops,
    hoveredKey,
    onSelectNode,
    onToggleExpand,
  });
  stateRef.current = {
    graph3d,
    designVariant,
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
    legacyGrid: THREE.GridHelper;
    graphGroup: THREE.Group;
    pickableMeshes: THREE.Mesh[];
    cameraTargetGoal: THREE.Vector3 | null;
    cameraPosGoal: THREE.Vector3 | null;
  } | null>(null);

  // 1. WebGL 씬 초기화 (1회)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(VARIANT_BG.legacy);

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 1000);
    camera.position.set(0, 26, 58);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxDistance = 320;
    controls.minDistance = 4;

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.82));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.92);
    dirLight.position.set(35, 55, 42);
    scene.add(dirLight);
    const backLight = new THREE.DirectionalLight(0x38bdf8, 0.32);
    backLight.position.set(-40, -18, -35);
    scene.add(backLight);

    // 기존 디자인 전용 바닥 격자 (A/B/C 시안에서는 완전 숨김)
    const legacyGrid = new THREE.GridHelper(120, 24, 0x1e293b, 0x131c33);
    legacyGrid.position.y = -24;
    scene.add(legacyGrid);

    const graphGroup = new THREE.Group();
    scene.add(graphGroup);

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      controls,
      legacyGrid,
      graphGroup,
      pickableMeshes: [],
      cameraTargetGoal: null,
      cameraPosGoal: null,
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
      return first ? ((first.object.userData.nodeKey as string) ?? null) : null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
      if (sceneRefs.current) {
        sceneRefs.current.cameraPosGoal = null;
      }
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
        controls.target.lerp(sceneRefs.current.cameraTargetGoal, 0.09);
        if (controls.target.distanceTo(sceneRefs.current.cameraTargetGoal) < 0.12) {
          sceneRefs.current.cameraTargetGoal = null;
        }
      }
      if (sceneRefs.current?.cameraPosGoal) {
        camera.position.lerp(sceneRefs.current.cameraPosGoal, 0.07);
        if (camera.position.distanceTo(sceneRefs.current.cameraPosGoal) < 0.25) {
          sceneRefs.current.cameraPosGoal = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      // 4프레임마다 줌 거리(LOD) 기반 라벨 투영 업데이트
      frameCount += 1;
      if (frameCount % 4 === 0) {
        const w = container.clientWidth || 800;
        const h = container.clientHeight || 600;
        const {
          graph3d: g,
          designVariant: variant,
          selectedNodeKey: sel,
          focusedNodeKey: foc,
          hoveredKey: hov,
        } = stateRef.current;

        const camDist = camera.position.distanceTo(controls.target);
        const fileMaxDist = variant === 'legacy' ? 62 : camDist < 42 ? 68 : camDist < 85 ? 48 : 28;
        const symMaxDist = camDist < 34 ? 36 : 18;
        const maxLabels = variant === 'legacy' ? 36 : camDist < 45 ? 42 : 26;

        const candidates: Array<{ node: PositionedNode; dist: number; priority: number }> = [];
        for (const n of g.nodes) {
          const isImportant = n.key === sel || n.key === foc || n.key === hov;
          const isCategory = n.kind === 'category';
          const isFile = n.kind === 'file';
          tempVec.set(n.x, n.y + n.radius + 0.65, n.z);
          const dist = camera.position.distanceTo(tempVec);

          if (!isImportant && !isCategory) {
            if (isFile && dist > fileMaxDist) continue;
            if (!isFile && dist > symMaxDist) continue;
          }
          const priority = isImportant ? 1000 : isCategory ? 500 : Math.max(0, 120 - dist);
          candidates.push({ node: n, dist, priority });
        }

        candidates.sort((a, b) => b.priority - a.priority);
        const top = candidates.slice(0, maxLabels);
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

  // 시안 전환 시 배경색, 바닥 격자 유무 및 부드러운 카메라 시점 조정
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    refs.scene.background = new THREE.Color(VARIANT_BG[designVariant]);
    refs.legacyGrid.visible = designVariant === 'legacy';

    if (designVariant === 'architecture') {
      refs.cameraTargetGoal = new THREE.Vector3(0, 0, 0);
      refs.cameraPosGoal = new THREE.Vector3(0, 46, 56);
    } else if (designVariant === 'cosmic') {
      refs.cameraTargetGoal = new THREE.Vector3(0, 0, 0);
      refs.cameraPosGoal = new THREE.Vector3(0, 22, 68);
    } else if (designVariant === 'cluster') {
      refs.cameraTargetGoal = new THREE.Vector3(0, 0, 0);
      refs.cameraPosGoal = new THREE.Vector3(0, 28, 66);
    } else {
      refs.cameraTargetGoal = new THREE.Vector3(0, 0, 0);
      refs.cameraPosGoal = new THREE.Vector3(0, 26, 56);
    }
  }, [designVariant]);

  // 2. 그래프 데이터/시안/선택/포커스 변경 시 3D 노드, 직선 엣지, 방향 화살표 재구성
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    const { graphGroup } = refs;
    while (graphGroup.children.length > 0) {
      const child = graphGroup.children.pop()!;
      graphGroup.remove(child);
      disposeObject3D(child);
    }

    const focusInfo = focusedNodeKey
      ? computeFocusNeighborhood(graph3d.edges, focusedNodeKey, focusHops)
      : null;

    // A/B/C 시안에서는 노드 선택만으로도 연결된 엣지 강조 + 비연결 엣지 저불투명 처리
    const selectionNeighborhood =
      !focusInfo && designVariant !== 'legacy' && selectedNodeKey
        ? computeFocusNeighborhood(graph3d.edges, selectedNodeKey, 1)
        : null;

    // 2-1. 카테고리 공간 영역(Halo / Zone / Cluster Shell)
    for (const halo of graph3d.halos) {
      if (halo.shape === 'wireframe_sphere') {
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
      } else if (halo.shape === 'arch_zone') {
        const w = halo.width ?? 10;
        const h = halo.height ?? 0.35;
        const d = halo.depth ?? 7;
        const zoneGeo = new THREE.BoxGeometry(w, h, d);
        const zoneMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(halo.color),
          roughness: 0.85,
          metalness: 0.1,
          transparent: true,
          opacity: focusInfo ? 0.05 : halo.isExpanded ? 0.12 : 0.08,
          depthWrite: false,
        });
        const zoneMesh = new THREE.Mesh(zoneGeo, zoneMat);
        zoneMesh.position.set(halo.x, halo.y, halo.z);
        graphGroup.add(zoneMesh);

        const edgesGeo = new THREE.EdgesGeometry(zoneGeo);
        const edgesMat = new THREE.LineBasicMaterial({
          color: new THREE.Color(halo.color),
          transparent: true,
          opacity: focusInfo ? 0.12 : halo.isExpanded ? 0.42 : 0.28,
        });
        const zoneBorder = new THREE.LineSegments(edgesGeo, edgesMat);
        zoneBorder.position.set(halo.x, halo.y, halo.z);
        graphGroup.add(zoneBorder);
      } else if (halo.shape === 'cluster_shell') {
        const shellGeo = new THREE.SphereGeometry(halo.radius, 28, 20);
        const shellMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(halo.color),
          roughness: 0.55,
          metalness: 0.05,
          transparent: true,
          opacity: focusInfo ? 0.03 : halo.isExpanded ? 0.09 : 0.07,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const shellMesh = new THREE.Mesh(shellGeo, shellMat);
        shellMesh.position.set(halo.x, halo.y, halo.z);
        graphGroup.add(shellMesh);

        // 얇은 적도 링으로 3D 공간 영역 경계를 절제되게 표현
        const ringGeo = new THREE.RingGeometry(halo.radius - 0.08, halo.radius, 48);
        const ringMat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(halo.color),
          transparent: true,
          opacity: focusInfo ? 0.06 : halo.isExpanded ? 0.24 : 0.16,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.rotation.x = Math.PI / 2;
        ringMesh.position.set(halo.x, halo.y, halo.z);
        graphGroup.add(ringMesh);
      }
    }

    // 2-2. 시안별 노드 지오메트리
    const legacyCategoryGeo = new THREE.OctahedronGeometry(1, 0);
    const legacyFileGeo = new THREE.BoxGeometry(1.45, 1.45, 1.45);
    const sphereGeo = new THREE.SphereGeometry(1, 22, 16);
    const archCategoryGeo = new THREE.BoxGeometry(2.1, 0.75, 1.45);
    const archFileGeo = new THREE.BoxGeometry(1.4, 0.85, 1.1);
    const archSymbolGeo = new THREE.BoxGeometry(0.95, 0.95, 0.95);
    const clusterFileGeo = new THREE.CapsuleGeometry(0.58, 0.55, 8, 16);

    const pickable: THREE.Mesh[] = [];

    for (const node of graph3d.nodes) {
      const isSelected = node.key === selectedNodeKey || node.key === focusedNodeKey;
      const inFocus = !focusInfo || focusInfo.nodeKeys.has(node.key);
      const inSelectionNeighbor = !selectionNeighborhood || selectionNeighborhood.nodeKeys.has(node.key);

      let geo: THREE.BufferGeometry;
      if (designVariant === 'legacy') {
        geo =
          node.kind === 'category'
            ? legacyCategoryGeo
            : node.kind === 'file'
              ? legacyFileGeo
              : sphereGeo;
      } else if (designVariant === 'cosmic') {
        geo = sphereGeo;
      } else if (designVariant === 'architecture') {
        geo =
          node.kind === 'category'
            ? archCategoryGeo
            : node.kind === 'file'
              ? archFileGeo
              : archSymbolGeo;
      } else {
        // cluster
        geo =
          node.kind === 'category'
            ? sphereGeo
            : node.kind === 'file'
              ? clusterFileGeo
              : sphereGeo;
      }

      const baseEmissive =
        designVariant === 'cosmic'
          ? node.kind === 'category'
            ? 0.34
            : 0.2
          : designVariant === 'cluster'
            ? node.kind === 'category'
              ? 0.16
              : 0.08
            : 0.04;

      const dimmed = !inFocus || (selectionNeighborhood !== null && !inSelectionNeighbor);
      const nodeOpacity = !inFocus ? 0.15 : dimmed ? 0.32 : 1;

      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(node.color),
        emissive:
          isSelected || designVariant === 'cosmic' || designVariant === 'cluster'
            ? new THREE.Color(node.color)
            : new THREE.Color(0x000000),
        emissiveIntensity: isSelected ? 0.65 : dimmed ? baseEmissive * 0.3 : baseEmissive,
        roughness: designVariant === 'architecture' ? 0.45 : designVariant === 'cosmic' ? 0.28 : 0.35,
        metalness: designVariant === 'architecture' ? 0.22 : 0.12,
        transparent: nodeOpacity < 1,
        opacity: nodeOpacity,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(node.x, node.y, node.z);
      const scale = isSelected ? node.radius * 1.22 : node.radius;
      mesh.scale.setScalar(scale);
      mesh.userData = { nodeKey: node.key };
      graphGroup.add(mesh);
      pickable.push(mesh);

      // B안: 직육면체 노드에 정돈된 얇은 윤곽선 추가
      if (designVariant === 'architecture' && (node.kind === 'category' || isSelected)) {
        const rimGeo = new THREE.EdgesGeometry(geo);
        const rimMat = new THREE.LineBasicMaterial({
          color: isSelected ? 0xffffff : new THREE.Color(node.color),
          transparent: true,
          opacity: isSelected ? 0.85 : dimmed ? 0.14 : 0.5,
        });
        const rim = new THREE.LineSegments(rimGeo, rimMat);
        rim.position.copy(mesh.position);
        rim.scale.copy(mesh.scale);
        graphGroup.add(rim);
      }
    }

    refs.pickableMeshes = pickable;

    // 2-3. 직선 연결선 (THREE.LineSegments) + 방향 화살표 (InstancedMesh Cone)
    const activeEdges = graph3d.edges.filter(
      (e) => graph3d.nodeMap.has(e.sourceKey) && graph3d.nodeMap.has(e.targetKey),
    );

    if (activeEdges.length > 0) {
      const brightPositions: number[] = [];
      const brightColors: number[] = [];
      const mediumPositions: number[] = [];
      const mediumColors: number[] = [];
      const dimPositions: number[] = [];
      const dimColors: number[] = [];

      const arrowConeGeo = new THREE.ConeGeometry(
        designVariant === 'cosmic' ? 0.24 : 0.3,
        designVariant === 'cosmic' ? 0.78 : 0.9,
        8,
      );

      const brightArrows: Array<{ pos: THREE.Vector3; quat: THREE.Quaternion; color: THREE.Color; scale: number }> = [];
      const mediumArrows: Array<{ pos: THREE.Vector3; quat: THREE.Quaternion; color: THREE.Color; scale: number }> = [];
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

        const startOffset = Math.min(src.radius + 0.18, totalLen * 0.35);
        const endOffset = Math.min(dst.radius + 0.55, totalLen * 0.45);

        lineStart.copy(startV).addScaledVector(dirV, startOffset);
        lineEnd.copy(endV).addScaledVector(dirV, -endOffset);

        const c = new THREE.Color(EDGE_COLORS[edge.kind] ?? 0x64748b);
        const quat = new THREE.Quaternion().setFromUnitVectors(UP_VEC, dirV);
        arrowPos.copy(lineEnd);
        const arrowScale = edge.isAggregated
          ? Math.min(1.45, 0.95 + Math.log2(edge.weight + 1) * 0.16)
          : 0.85;

        let tier: 'bright' | 'medium' | 'dim';
        if (focusInfo) {
          tier = focusInfo.edgeIds.has(edge.id) ? 'bright' : 'dim';
        } else if (selectionNeighborhood) {
          tier = selectionNeighborhood.edgeIds.has(edge.id) ? 'bright' : 'dim';
        } else if (designVariant === 'legacy') {
          tier = 'bright';
        } else if (designVariant === 'cluster') {
          // C안: 카테고리 간 관계는 medium(선명), 카테고리 내부 관계는 dim(절제)
          tier = edge.isIntraCategory ? 'dim' : 'medium';
        } else {
          // A/B안: 비선택 상태에서는 차분한 저불투명(medium) 유지
          tier = 'medium';
        }

        if (tier === 'bright') {
          brightPositions.push(lineStart.x, lineStart.y, lineStart.z, lineEnd.x, lineEnd.y, lineEnd.z);
          brightColors.push(c.r, c.g, c.b, c.r, c.g, c.b);
          brightArrows.push({ pos: arrowPos.clone(), quat, color: c, scale: arrowScale });
        } else if (tier === 'medium') {
          mediumPositions.push(lineStart.x, lineStart.y, lineStart.z, lineEnd.x, lineEnd.y, lineEnd.z);
          mediumColors.push(c.r, c.g, c.b, c.r, c.g, c.b);
          mediumArrows.push({ pos: arrowPos.clone(), quat, color: c, scale: arrowScale * 0.9 });
        } else {
          dimPositions.push(lineStart.x, lineStart.y, lineStart.z, lineEnd.x, lineEnd.y, lineEnd.z);
          dimColors.push(c.r, c.g, c.b, c.r, c.g, c.b);
          dimArrows.push({ pos: arrowPos.clone(), quat, color: c, scale: arrowScale * 0.8 });
        }
      }

      const addLineBatch = (positions: number[], colors: number[], opacity: number) => {
        if (positions.length === 0) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity });
        graphGroup.add(new THREE.LineSegments(geo, mat));
      };

      const dummy = new THREE.Object3D();
      const addArrowBatch = (
        arrows: Array<{ pos: THREE.Vector3; quat: THREE.Quaternion; color: THREE.Color; scale: number }>,
        opacity: number,
      ) => {
        if (arrows.length === 0) return;
        const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity });
        const inst = new THREE.InstancedMesh(arrowConeGeo, mat, arrows.length);
        arrows.forEach((a, idx) => {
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
      };

      addLineBatch(brightPositions, brightColors, designVariant === 'legacy' ? 0.85 : 0.92);
      addLineBatch(mediumPositions, mediumColors, designVariant === 'cluster' ? 0.42 : 0.28);
      addLineBatch(dimPositions, dimColors, designVariant === 'cluster' && !focusInfo && !selectionNeighborhood ? 0.16 : 0.09);

      addArrowBatch(brightArrows, 0.94);
      addArrowBatch(mediumArrows, designVariant === 'cluster' ? 0.55 : 0.42);
      addArrowBatch(dimArrows, 0.12);
    }

    // 선택/포커스 노드가 있으면 카메라 타겟을 부드럽게 이동
    const targetKey = focusedNodeKey ?? (designVariant !== 'legacy' ? selectedNodeKey : null);
    if (targetKey) {
      const targetNode = graph3d.nodeMap.get(targetKey);
      if (targetNode) {
        refs.cameraTargetGoal = new THREE.Vector3(targetNode.x, targetNode.y, targetNode.z);
      }
    }
  }, [graph3d, designVariant, selectedNodeKey, focusedNodeKey, focusHops]);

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
        <span>클릭: 선택·연결 강조</span>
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
