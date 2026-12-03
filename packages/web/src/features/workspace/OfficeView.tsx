import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_ORCHESTRATION_SETTINGS,
  SUPPORTED_ORCHESTRATION_MODELS,
  type OrchestrationSettings,
} from '@devatlas/shared';
import {
  ArrowUpRight,
  BookOpen,
  ClipboardList,
  Menu,
  PenSquare,
  Search,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { api } from '../../api/client';
import { useIsMobile } from '../../components/space/primitives';
import { useWorkspaceStore } from '../../stores/workspace';
import { buildOceanScene, HORIZON_COLOR } from '../world-map/ocean-scene';
import { createSceneLighting } from '../world-map/scene-lighting';
import { DISPATCH_STATUS_COLOR, resolveLlmProfile } from './dispatch-robot';
import { buildOfficeGrounds, SEA_Y } from './office-grounds';
import { buildOfficeScene, FLOOR1_H, OFFICE, type OfficeDispatchPhase, type OfficeScene } from './office-scene';
import { RoleSettingsModal } from './RoleSettingsModal';
import { isActiveRunStatus, useStationStore, type StationRun } from './station-store';
import { WorkOrderModal, type WorkOrderSubmission } from './WorkOrderModal';

/**
 * 중앙본부 3D 작업실.
 * - LLM 캐릭터(Neon · Sol · Opus)는 2층 작업실에 상주하며 원격 콘솔을 조작한다.
 * - 실제 작업이 실행되면 해당 LLM 소속의 저폴리 작업 로봇이 부두에서 선박에 탑승해 출항한다.
 * - 작업 지시 입력은 우측 상단 메뉴의 '작업 지시' 팝업으로 분리하고, 상세 세션 화면은 /workspace로 연결한다.
 */

const STATUS_LABEL: Record<StationRun['status'], string> = {
  queued: '승인·대기 중',
  running: '원격 조종 중',
  completed: '완료',
  failed: '실패',
  interrupted: '중단됨',
};

const DISPATCH_PHASE_LABEL: Record<OfficeDispatchPhase, string> = {
  boarding: '로봇 선박 탑승 중',
  departing: '프로젝트 도시로 출항',
  dispatched: '파견 작업 중',
  returning: '본부 귀항 중',
};

interface ResidentLabel {
  key: string;
  x: number;
  y: number;
  name: string;
  tool: string;
  accent: string;
  statusText: string;
  statusColor: string;
  connected: boolean;
  sessionId: string | null;
  projectId: string | null;
  picked: boolean;
}

interface DispatchLabel {
  key: string;
  x: number;
  y: number;
  title: string;
  sub: string;
  status: StationRun['status'];
  accent: string;
  sessionId: string;
  projectId: string;
  picked: boolean;
}

interface OfficeViewProps {
  onOpenWork: () => void;
  onOpenLibrary?: () => void;
  showWorkStatus?: boolean;
}

export function OfficeView({ onOpenWork, onOpenLibrary, showWorkStatus = false }: OfficeViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();

  const [residentLabels, setResidentLabels] = useState<ResidentLabel[]>([]);
  const [dispatchLabels, setDispatchLabels] = useState<DispatchLabel[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [roleSettingsOpen, setRoleSettingsOpen] = useState(false);
  const [roleSaving, setRoleSaving] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [submittedNotice, setSubmittedNotice] = useState<WorkOrderSubmission | null>(null);

  const runs = useStationStore((s) => s.runs);
  const pick = useStationStore((s) => s.pick);
  const pickedSession = useStationStore((s) => s.pickedSessionId);
  const pickedProjectId = useStationStore((s) => s.pickedProjectId);

  const openWorkspace = useWorkspaceStore((s) => s.openWorkspace);
  const openAppSettings = useWorkspaceStore((s) => s.openSettings);
  const setSearchOpen = useWorkspaceStore((s) => s.setSearchModalOpen);

  const sessionsQuery = useQuery({
    queryKey: ['workspace-sessions'],
    queryFn: () => api.workspace.sessions(),
    staleTime: 10_000,
  });

  const projects = sessionsQuery.data?.projects ?? [];
  const availableTools = sessionsQuery.data?.tools ?? [];
  const supportedModels = sessionsQuery.data?.supportedModels ?? SUPPORTED_ORCHESTRATION_MODELS;
  const settings = sessionsQuery.data?.settings ?? DEFAULT_ORCHESTRATION_SETTINGS;

  const projectNamesRef = useRef(new Map<string, string>());
  projectNamesRef.current = new Map(projects.map((p) => [p.id, p.name]));
  const availableToolsRef = useRef(new Set<string>());
  availableToolsRef.current = new Set(availableTools);
  const pickedRef = useRef(pickedSession);
  pickedRef.current = pickedSession;
  const officeRef = useRef<OfficeScene | null>(null);
  const mobileRef = useRef(isMobile);
  mobileRef.current = isMobile;
  const hasWorkPanel = useRef(showWorkStatus);
  hasWorkPanel.current = showWorkStatus;
  const fitCameraRef = useRef<(() => void) | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // 메뉴 외부 클릭 및 Esc 닫기
  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [menuOpen]);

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
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.5, 700);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enableRotate = false;
    controls.screenSpacePanning = false;
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.minDistance = 4;
    controls.maxDistance = 48;

    const hemi = new THREE.HemisphereLight('#ffffff', '#c8b9a6', 1.25);
    const ambient = new THREE.AmbientLight('#ffffff', 0.2);
    scene.add(hemi, ambient);
    const sun = new THREE.DirectionalLight('#fff4e2', 2.2);
    sun.position.set(-7, 13, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -16;
    sun.shadow.camera.right = 16;
    sun.shadow.camera.top = 18;
    sun.shadow.camera.bottom = -18;
    sun.shadow.camera.far = 65;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    scene.add(sun);
    const updateLighting = createSceneLighting(scene, hemi, ambient, sun);

    const office = buildOfficeScene();
    scene.add(office.root);
    const grounds = buildOfficeGrounds();
    scene.add(grounds);
    const ocean = buildOceanScene(15, 'high');
    ocean.root.position.y = SEA_Y;
    scene.add(ocean.root);
    officeRef.current = office;
    office.syncRuns(useStationStore.getState().runs);
    const unsubscribe = useStationStore.subscribe((s) => office.syncRuns(s.runs));

    // 시점 맞춤: 2층 상주 LLM 작업실 + 앞마당 부두(로봇 탑승·출항 구역)가 한눈에 들어오도록 배치
    const fitCamera = () => {
      const mobile = mobileRef.current;
      const elev = mobile ? 1.0 : 0.9;
      const dir = new THREE.Vector3(0, Math.sin(elev), Math.cos(elev));
      const target = new THREE.Vector3(0, FLOOR1_H * 0.55, 2.2);
      const { halfX, halfZ, wallH } = OFFICE;
      const corners = [
        [-halfX, 0, halfZ + 7.5],
        [halfX, 0, halfZ + 7.5],
        [-halfX, FLOOR1_H + wallH, -halfZ],
        [halfX, FLOOR1_H + wallH, -halfZ],
        [-halfX, FLOOR1_H + wallH, halfZ],
        [halfX, FLOOR1_H + wallH, halfZ],
      ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
      const xMax = hasWorkPanel.current && !mobile ? 0.3 : 0.94;
      const yMin = hasWorkPanel.current && mobile ? 0.05 : -0.82;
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
      const availW = xMax + 0.94;
      const availH = 0.88 - yMin;
      let lo = 4;
      let hi = 68;
      for (let i = 0; i < 26; i += 1) {
        const mid = (lo + hi) / 2;
        measure(mid, target);
        if (box.maxX - box.minX <= availW && box.maxY - box.minY <= availH) hi = mid;
        else lo = mid;
      }
      hi *= 1.16;
      measure(hi, target);
      const wantCx = (xMax - 0.94) / 2;
      const wantCy = (0.88 + yMin) / 2;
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

    const pickTarget = (clientX: number, clientY: number): { projectId: string; sessionId: string } | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(office.pickables(), false)[0];
      if (!hit) return null;
      const ud = hit.object.userData as { pickType?: string; deskIndex?: number; sessionId?: string; projectId?: string };
      if (ud.pickType === 'dispatch' && ud.sessionId && ud.projectId) {
        return { projectId: ud.projectId, sessionId: ud.sessionId };
      }
      if (ud.pickType === 'desk' && typeof ud.deskIndex === 'number') {
        const d = office.desks[ud.deskIndex];
        if (d?.run) return { projectId: d.run.projectId, sessionId: d.run.sessionId };
      }
      return null;
    };

    const onDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };
    const onMove = (e: PointerEvent) => {
      if (e.buttons !== 0) return;
      renderer.domElement.style.cursor = pickTarget(e.clientX, e.clientY) ? 'pointer' : 'grab';
    };
    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      const picked = pickTarget(e.clientX, e.clientY);
      if (picked) {
        pick(picked.projectId, picked.sessionId);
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
        const nextResidents: ResidentLabel[] = [];
        for (const res of office.residents) {
          tmp.copy(res.labelPos).project(camera);
          if (tmp.z > 1) continue;
          const connected = availableToolsRef.current.size === 0 || availableToolsRef.current.has(res.profile.tool);
          const run = res.run;
          const statusText = run
            ? STATUS_LABEL[run.status]
            : connected
              ? '상주 · 대기'
              : '미연결';
          const statusColor = run
            ? DISPATCH_STATUS_COLOR[run.status]
            : connected
              ? res.profile.accent
              : '#64748b';
          nextResidents.push({
            key: `res:${res.profile.tool}`,
            x: (tmp.x * 0.5 + 0.5) * cw,
            y: (-tmp.y * 0.5 + 0.5) * ch,
            name: res.profile.name,
            tool: res.profile.tool,
            accent: res.profile.accent,
            statusText,
            statusColor,
            connected,
            sessionId: run?.sessionId ?? null,
            projectId: run?.projectId ?? null,
            picked: Boolean(run && pickedRef.current === run.sessionId),
          });
        }
        setResidentLabels(nextResidents);

        const nextDispatches: DispatchLabel[] = [];
        for (const unit of office.dispatches) {
          tmp.copy(unit.labelPos).project(camera);
          if (tmp.z > 1) continue;
          const profile = resolveLlmProfile(unit.run.tool);
          const projName = projectNamesRef.current.get(unit.run.projectId) ?? '프로젝트';
          const phaseText =
            unit.run.status === 'failed'
              ? '실패 · 귀항 중'
              : unit.run.status === 'interrupted'
                ? '중단됨 · 귀항 중'
                : unit.run.status === 'completed'
                  ? '완료 · 귀항 중'
                  : DISPATCH_PHASE_LABEL[unit.phase];
          nextDispatches.push({
            key: `disp:${unit.sessionId}`,
            x: (tmp.x * 0.5 + 0.5) * cw,
            y: (-tmp.y * 0.5 + 0.5) * ch,
            title: `${profile.name} 로봇 → ${projName}`,
            sub: `${phaseText} · ${unit.run.title}`,
            status: unit.run.status,
            accent: profile.accent,
            sessionId: unit.sessionId,
            projectId: unit.run.projectId,
            picked: pickedRef.current === unit.sessionId,
          });
        }
        setDispatchLabels(nextDispatches);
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
      for (const g of [office.root, grounds, ocean.root]) {
        g.traverse((o) => {
          if (o.userData.sharedAsset) return;
          const m = o as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
          for (const mat of mats) {
            (mat as THREE.MeshBasicMaterial).map?.dispose();
            mat.dispose();
          }
        });
      }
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

  const handleSaveRoleSettings = async (next: OrchestrationSettings) => {
    setRoleSaving(true);
    setRoleError(null);
    try {
      await api.orchestration.updateSettings(next);
      await queryClient.invalidateQueries({ queryKey: ['workspace-sessions'] });
      setRoleSettingsOpen(false);
    } catch (err) {
      setRoleError(err instanceof Error ? err.message : '설정을 저장하지 못했습니다.');
    } finally {
      setRoleSaving(false);
    }
  };

  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="absolute inset-0" />

      {/* 3D 상주 LLM 캐릭터 명패 및 파견 작업 로봇 라벨 */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {residentLabels.map((l) => (
          <button
            key={l.key}
            type="button"
            disabled={!l.sessionId}
            onClick={() => {
              if (!l.sessionId || !l.projectId) return;
              pick(l.projectId, l.sessionId);
              onOpenWork();
            }}
            className={`absolute -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg px-2 py-0.5 text-center shadow-md transition-opacity ${
              l.sessionId ? 'pointer-events-auto cursor-pointer hover:brightness-110' : 'pointer-events-none'
            }`}
            style={{
              left: l.x,
              top: l.y,
              background: l.picked ? 'rgba(20,27,42,0.95)' : 'rgba(20,27,42,0.84)',
              border: `1px solid ${l.accent}66`,
              outline: l.picked ? `2px solid ${l.accent}` : 'none',
              color: '#f1f5f9',
              opacity: l.connected ? 1 : 0.72,
            }}
          >
            <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold leading-tight">
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: l.statusColor }} />
              <span>{l.name}</span>
              <span className="font-normal text-[#94a3b8]">{l.tool}</span>
            </div>
            <div className="text-[9.5px] leading-tight text-[#cbd5e1]">{l.statusText}</div>
          </button>
        ))}

        {dispatchLabels.map((d) => (
          <button
            key={d.key}
            type="button"
            onClick={() => {
              pick(d.projectId, d.sessionId);
              onOpenWork();
            }}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-full cursor-pointer whitespace-nowrap rounded-full px-2.5 py-1 text-center shadow-lg transition-transform hover:scale-[1.03]"
            style={{
              left: d.x,
              top: d.y,
              background: 'rgba(15, 23, 42, 0.9)',
              border: `1px solid ${DISPATCH_STATUS_COLOR[d.status]}88`,
              color: '#f8fafc',
            }}
          >
            <div className="flex items-center justify-center gap-1.5 text-[11.5px] font-semibold">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ background: DISPATCH_STATUS_COLOR[d.status] }}
              />
              <span>{d.title}</span>
            </div>
            <div className="max-w-[220px] truncate text-[10px] text-[#cbd5e1]">{d.sub}</div>
          </button>
        ))}
      </div>

      {/* 우측 상단 간결한 작업실 메뉴 버튼 */}
      <div
        ref={menuRef}
        className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-40 flex items-center gap-1.5"
      >
        <button
          type="button"
          className="btn ic"
          aria-label="통합 검색"
          title="통합 검색 (Ctrl K)"
          onClick={() => setSearchOpen(true)}
        >
          <Search size={16} />
        </button>

        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="작업실 메뉴"
            onClick={() => setMenuOpen((v) => !v)}
            className="btn font-medium"
          >
            {menuOpen ? <X size={15} /> : <Menu size={15} />}
            <span>메뉴</span>
            {activeCount > 0 ? (
              <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--info-bg)] px-1 text-[10.5px] font-semibold text-[var(--info)]">
                {activeCount}
              </span>
            ) : null}
          </button>

          {menuOpen ? (
            <div
              role="menu"
              aria-label="작업실 메뉴 항목"
              className="panel anim-card absolute right-0 top-[calc(100%+6px)] w-52 overflow-hidden p-1.5 shadow-2xl"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setOrderModalOpen(true);
                }}
                className="ni h-9 font-medium text-[var(--fg)]"
              >
                <PenSquare size={15} className="text-[var(--accent)]" />
                <span>작업 지시</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenWork();
                }}
                className="ni h-9"
              >
                <ClipboardList size={15} />
                <span className="flex-1">작업 세션 상세</span>
                {activeCount > 0 ? (
                  <span className="rounded-full bg-[var(--info-bg)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--info)]">
                    {activeCount}
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setRoleError(null);
                  setRoleSettingsOpen(true);
                }}
                className="ni h-9"
              >
                <SlidersHorizontal size={15} />
                <span>역할 · 모델 설정</span>
              </button>

              <div className="my-1 border-t border-[var(--line)]" />

              {onOpenLibrary ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenLibrary();
                  }}
                  className="ni h-9"
                >
                  <BookOpen size={15} />
                  <span>메인 도서관</span>
                </button>
              ) : null}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  openAppSettings();
                }}
                className="ni h-9"
              >
                <Settings size={15} />
                <span>DevAtlas 설정</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* 하단 초간결 파견 현황 바 (3D 시야 방해 최소화) */}
      <div className="pointer-events-none absolute inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 flex flex-col items-center gap-2">
        {submittedNotice ? (
          <div className="pointer-events-auto panel anim-card flex max-w-lg items-center gap-3 px-3.5 py-2 text-[12.5px] shadow-xl">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--info)] ws-dot-pulse" />
            <span className="min-w-0 flex-1 truncate text-[var(--fg)]">
              <strong>{submittedNotice.projectName}</strong> · {submittedNotice.toolLabel} 로봇 파견 시작
            </span>
            <button
              type="button"
              onClick={() => {
                const target = submittedNotice;
                setSubmittedNotice(null);
                openWorkspace(target.projectSlug, target.session);
              }}
              className="btn pri h-7 px-2.5 text-[11.5px]"
            >
              <span>상세 보기</span>
              <ArrowUpRight size={12} />
            </button>
            <button
              type="button"
              aria-label="알림 닫기"
              onClick={() => setSubmittedNotice(null)}
              className="btn ghost ic h-6 w-6"
            >
              <X size={13} />
            </button>
          </div>
        ) : null}

        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-1)_88%,transparent)] px-3.5 py-1.5 text-[12px] text-[var(--fg-2)] shadow-lg backdrop-blur-md">
          <span
            className={`h-2 w-2 rounded-full ${activeCount > 0 ? 'bg-[var(--info)] ws-dot-pulse' : 'bg-[var(--ok)]'}`}
          />
          <span>
            {activeCount > 0
              ? `파견 로봇 ${activeCount}대 활동 중 · 로봇 또는 LLM 클릭 시 상세 보기`
              : 'LLM 직원 3명 상주 중 · 우측 상단 메뉴에서 작업을 지시하세요'}
          </span>
        </div>
      </div>

      {/* 작업 지시 팝업 */}
      <WorkOrderModal
        open={orderModalOpen}
        projects={projects}
        availableTools={availableTools}
        supportedModels={supportedModels}
        settings={settings}
        initialProjectId={pickedProjectId}
        onClose={() => setOrderModalOpen(false)}
        onSubmitted={(submission) => {
          setOrderModalOpen(false);
          setSubmittedNotice(submission);
        }}
        onOpenRoleSettings={() => {
          setRoleError(null);
          setRoleSettingsOpen(true);
        }}
        onOpenSessionsDetail={onOpenWork}
      />

      {/* 역할 · 모델 설정 모달 */}
      <RoleSettingsModal
        open={roleSettingsOpen}
        settings={settings}
        supportedModels={supportedModels}
        availableTools={availableTools}
        saving={roleSaving}
        error={roleError}
        onSave={handleSaveRoleSettings}
        onClose={() => setRoleSettingsOpen(false)}
      />
    </div>
  );
}
