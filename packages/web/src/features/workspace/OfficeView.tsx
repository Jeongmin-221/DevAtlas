import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { api } from '../../api/client';
import { useIsMobile } from '../../components/space/primitives';
import { buildOceanScene, HORIZON_COLOR } from '../world-map/ocean-scene';
import { createSceneLighting } from '../world-map/scene-lighting';
import { buildOfficeGrounds, SEA_Y } from './office-grounds';
import { buildOfficeScene, FLOOR1_H, OFFICE, type OfficeScene } from './office-scene';
import { isActiveRunStatus, useStationStore, type StationRun } from './station-store';

/**
 * 작업공간 = 작업 본부 사무실 내부.
 * 실행 중인 작업마다 책상에 로봇 작업자가 앉아 일하고, 책상을 누르면 그 작업을 고른다.
 * 시점은 위에서 비스듬히 고정(회전 없음), 드래그 이동 · 휠 확대만.
 */

const STATUS_LABEL: Record<StationRun['status'], string> = {
  queued: '대기 중',
  running: '작업 중',
  completed: '완료',
  failed: '실패',
  interrupted: '중단됨',
};
const STATUS_DOT: Record<StationRun['status'], string> = {
  queued: '#fbbf24',
  running: '#38bdf8',
  completed: '#4ade80',
  failed: '#f87171',
  interrupted: '#f87171',
};

interface DeskLabel {
  id: string;
  x: number;
  y: number;
  title: string;
  sub: string;
  status: StationRun['status'];
  picked: boolean;
}

export function OfficeView({ onOpenWork, showWorkStatus }: { onOpenWork: () => void; showWorkStatus: boolean }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useIsMobile();
  const [labels, setLabels] = useState<DeskLabel[]>([]);
  const runs = useStationStore((s) => s.runs);
  const pick = useStationStore((s) => s.pick);
  const pickedSession = useStationStore((s) => s.pickedSessionId);
  const projects = useQuery({ queryKey: ['workspace-projects'], queryFn: api.projects.list });
  const projectNames = useRef(new Map<string, string>());
  projectNames.current = new Map((projects.data?.projects ?? []).map((p) => [p.id, p.name]));
  const pickedRef = useRef(pickedSession);
  pickedRef.current = pickedSession;
  const officeRef = useRef<OfficeScene | null>(null);
  const mobileRef = useRef(isMobile);
  mobileRef.current = isMobile;
  const hasWorkPanel = useRef(showWorkStatus);
  hasWorkPanel.current = showWorkStatus;
  const fitCameraRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      return;
    }
    const width = container.clientWidth || 960;
    const height = container.clientHeight || 640;
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = HORIZON_COLOR.clone();
    // near를 너무 작게 잡으면 깊이 정밀도가 떨어져 가까운 면끼리 깜빡인다
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.5, 700);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enableRotate = false;
    controls.screenSpacePanning = false;
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.minDistance = 4;
    controls.maxDistance = 40;

    const hemi = new THREE.HemisphereLight('#ffffff', '#c8b9a6', 1.25);
    const ambient = new THREE.AmbientLight('#ffffff', 0.2);
    scene.add(hemi, ambient);
    const sun = new THREE.DirectionalLight('#fff4e2', 2.2);
    sun.position.set(-7, 13, 9); // 앞쪽 왼편 위: 정면 외관과 2층 안이 함께 밝게
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -14;
    sun.shadow.camera.right = 14;
    sun.shadow.camera.top = 14;
    sun.shadow.camera.bottom = -14;
    sun.shadow.camera.far = 60;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    scene.add(sun);
    const updateLighting = createSceneLighting(scene, hemi, ambient, sun);

    const office = buildOfficeScene();
    scene.add(office.root);
    // 바깥: 본부 섬 마당 · 모래사장 + 세계지도와 같은 바다 · 하늘
    const grounds = buildOfficeGrounds();
    scene.add(grounds);
    const ocean = buildOceanScene(15, 'high');
    ocean.root.position.y = SEA_Y;
    scene.add(ocean.root);
    officeRef.current = office;
    office.syncRuns(useStationStore.getState().runs);
    const unsubscribe = useStationStore.subscribe((s) => office.syncRuns(s.runs));

    // 시점 맞춤: 방 모서리를 투영해 작업 패널(데스크톱 우측 · 모바일 하단)에 가리지 않는 영역에 들어오게
    const fitCamera = () => {
      const mobile = mobileRef.current;
      const elev = mobile ? 1.05 : 0.95;
      const dir = new THREE.Vector3(0, Math.sin(elev), Math.cos(elev));
      const target = new THREE.Vector3(0, FLOOR1_H * 0.7, 0.4);
      const { halfX, halfZ, wallH } = OFFICE;
      const corners = [
        // 1층 앞 바닥 모서리 ~ 2층 뒷벽 위 모서리 (2층 건물 전체)
        [-halfX, 0, halfZ],
        [halfX, 0, halfZ],
        [-halfX, FLOOR1_H + wallH, -halfZ],
        [halfX, FLOOR1_H + wallH, -halfZ],
        [-halfX, FLOOR1_H + wallH, halfZ],
        [halfX, FLOOR1_H + wallH, halfZ],
      ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
      const xMax = hasWorkPanel.current && !mobile ? 0.3 : 0.95;
      const yMin = hasWorkPanel.current && mobile ? 0.05 : -0.72;
      const probe = camera.clone();
      const ndc = new THREE.Vector3();
      const box = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
      const measure = (d: number, t: THREE.Vector3) => {
        probe.position.copy(t).addScaledVector(dir, d);
        probe.lookAt(t);
        probe.updateMatrixWorld();
        box.minX = box.minY = Infinity;
        box.maxX = box.maxY = -Infinity;
        for (const c of corners) {
          ndc.copy(c).project(probe);
          box.minX = Math.min(box.minX, ndc.x);
          box.maxX = Math.max(box.maxX, ndc.x);
          box.minY = Math.min(box.minY, ndc.y);
          box.maxY = Math.max(box.maxY, ndc.y);
        }
      };
      // 거리: 방이 차지하는 화면 폭 · 높이가 허용 영역에 들어오는 가장 가까운 값
      const availW = xMax + 0.95;
      const availH = 0.9 - yMin;
      let lo = 3;
      let hi = 60;
      for (let i = 0; i < 26; i += 1) {
        const mid = (lo + hi) / 2;
        measure(mid, target);
        if (box.maxX - box.minX <= availW && box.maxY - box.minY <= availH) hi = mid;
        else lo = mid;
      }
      // 방 둘레 마당 · 바다가 조금 보이게 한 걸음 물러난다
      hi *= 1.22;
      measure(hi, target);
      // 허용 영역 가운데로 오도록 타깃을 화면 기준으로 옮긴다
      const wantCx = (xMax - 0.95) / 2;
      const wantCy = (0.9 + yMin) / 2;
      const curCx = (box.minX + box.maxX) / 2;
      const curCy = (box.minY + box.maxY) / 2;
      const viewH = 2 * hi * Math.tan((camera.fov * Math.PI) / 360);
      const viewW = viewH * camera.aspect;
      const right = new THREE.Vector3(1, 0, 0);
      const up = new THREE.Vector3(0, Math.cos(elev), -Math.sin(elev));
      target.addScaledVector(right, ((curCx - wantCx) / 2) * viewW);
      target.addScaledVector(up, ((curCy - wantCy) / 2) * viewH);
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(dir, hi);
      controls.maxDistance = hi * 1.6;
      controls.update();
    };
    fitCameraRef.current = fitCamera;
    fitCamera();

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };
    const pickDesk = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(office.pickables(), false)[0];
      if (!hit) return null;
      return office.desks[hit.object.userData.deskIndex as number] ?? null;
    };
    const onDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };
    const onMove = (e: PointerEvent) => {
      if (e.buttons !== 0) return;
      const d = pickDesk(e.clientX, e.clientY);
      renderer.domElement.style.cursor = d?.run ? 'pointer' : 'grab';
    };
    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      const d = pickDesk(e.clientX, e.clientY);
      if (d?.run) {
        pick(d.run.projectId, d.run.sessionId);
        onOpenWork();
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('click', onClick);

    const resize = new ResizeObserver(() => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 600;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      fitCamera();
    });
    resize.observe(container);

    let raf = 0;
    let disposed = false;
    let prev = performance.now();
    let elapsed = 0;
    let frame = 0;
    const tmp = new THREE.Vector3();
    const animate = () => {
      if (disposed || document.hidden) {
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      elapsed += dt;
      office.update(elapsed, dt);
      const light = updateLighting(now);
      office.setNight(light.windowGlow);
      ocean.update(elapsed, camera, light);
      controls.update();
      renderer.render(scene, camera);

      frame += 1;
      if (frame % 4 === 0) {
        const cw = container.clientWidth || 800;
        const ch = container.clientHeight || 600;
        const next: DeskLabel[] = [];
        for (const d of office.desks) {
          if (!d.run) continue;
          tmp.copy(d.labelPos).project(camera);
          if (tmp.z > 1) continue;
          next.push({
            id: d.run.sessionId,
            x: (tmp.x * 0.5 + 0.5) * cw,
            y: (-tmp.y * 0.5 + 0.5) * ch,
            title: d.run.title,
            sub: `${projectNames.current.get(d.run.projectId) ?? '프로젝트'} · ${d.run.tool} · ${STATUS_LABEL[d.run.status]}`,
            status: d.run.status,
            picked: pickedRef.current === d.run.sessionId,
          });
        }
        setLabels(next);
      }
    };
    const onVisible = () => {
      if (!document.hidden && !disposed && raf === 0) {
        prev = performance.now();
        animate();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    animate();

    return () => {
      disposed = true;
      fitCameraRef.current = null;
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisible);
      resize.disconnect();
      unsubscribe();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('click', onClick);
      for (const g of [office.root, grounds, ocean.root]) g.traverse((o) => {
        if (o.userData.sharedAsset) return;
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mat of mats) {
          (mat as THREE.MeshBasicMaterial).map?.dispose();
          mat.dispose();
        }
      });
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      officeRef.current = null;
    };
  }, [onOpenWork, pick]);

  useEffect(() => {
    fitCameraRef.current?.();
  }, [showWorkStatus]);

  const activeCount = Object.values(runs).filter((r) => isActiveRunStatus(r.status)).length;

  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {labels.map((l) => (
          <div
            key={l.id}
            className="absolute -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg px-2.5 py-1 text-center shadow-md"
            style={{
              left: l.x,
              top: l.y,
              background: l.picked ? 'rgba(30,41,59,0.95)' : 'rgba(30,41,59,0.82)',
              outline: l.picked ? '2px solid #8fa2ff' : 'none',
              color: '#f1f5f9',
            }}
          >
            <div className="flex items-center justify-center gap-1.5 text-[12px] font-semibold">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: STATUS_DOT[l.status] }} />
              {l.title}
            </div>
            <div className="text-[10.5px] text-[#b6c2d4]">{l.sub}</div>
          </div>
        ))}
      </div>
      {showWorkStatus && <div
        className="pointer-events-none absolute left-4 rounded-lg bg-[rgba(30,41,59,0.78)] px-3 py-1.5 text-[12px] text-[#e2e8f0]"
        style={{ top: isMobile ? 64 : 56 }}
      >
        {activeCount > 0 ? `작업자 ${activeCount}명 일하는 중 · 책상을 눌러 작업 보기` : '지금 일하는 작업자가 없습니다 · 작업을 실행하면 책상에 앉아요'}
      </div>}
    </div>
  );
}
