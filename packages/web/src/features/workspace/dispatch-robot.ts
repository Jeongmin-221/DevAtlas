import * as THREE from 'three';
import type { OrchestrationTool } from '@devatlas/shared';
import type { StationRun } from './station-store';

export interface LlmResidentProfile {
  tool: OrchestrationTool;
  name: string;
  roleHint: string;
  accent: string;
  jacket: string;
  visor: string;
  hair: string;
  deskIndex: number;
}

export const RESIDENT_LLM_PROFILES: readonly LlmResidentProfile[] = [
  {
    tool: 'Antigravity',
    name: 'Neon',
    roleHint: 'Planner · Reviewer',
    accent: '#8c93ff',
    jacket: '#5b63d6',
    visor: '#c4b5fd',
    hair: '#252942',
    deskIndex: 0,
  },
  {
    tool: 'Codex',
    name: 'Sol',
    roleHint: 'Main Worker',
    accent: '#4f8ef7',
    jacket: '#2d6cdf',
    visor: '#93c5fd',
    hair: '#1e293b',
    deskIndex: 4,
  },
  {
    tool: 'Claude Code',
    name: 'Opus',
    roleHint: 'Advanced Worker',
    accent: '#e08a5f',
    jacket: '#c96f45',
    visor: '#fed7aa',
    hair: '#3b261e',
    deskIndex: 2,
  },
];

export const DISPATCH_STATUS_COLOR: Record<StationRun['status'], string> = {
  queued: '#fbbf24',
  running: '#38bdf8',
  completed: '#4ade80',
  failed: '#f87171',
  interrupted: '#f87171',
};

export function resolveLlmProfile(tool: string): LlmResidentProfile {
  const lowered = tool.toLowerCase();
  if (lowered.includes('antigravity') || lowered.includes('neon') || lowered.includes('gemini')) {
    return RESIDENT_LLM_PROFILES[0]!;
  }
  if (lowered.includes('claude') || lowered.includes('opus')) {
    return RESIDENT_LLM_PROFILES[2]!;
  }
  return RESIDENT_LLM_PROFILES[1]!;
}

/**
 * 실제 실행 중인 StationRun 목록을 상주 LLM 캐릭터별 상태로 매핑한다.
 * LLM 캐릭터는 작업이 파견되어도 작업실에서 사라지지 않고 원격 조종 상태를 표시한다.
 */
export function resolveResidentRunForTool(
  tool: OrchestrationTool,
  runs: Record<string, StationRun>,
): StationRun | null {
  const matching = Object.values(runs)
    .filter((run) => resolveLlmProfile(run.tool).tool === tool)
    .sort((a, b) => {
      const rank = (s: StationRun['status']) =>
        s === 'running' ? 4 : s === 'queued' ? 3 : s === 'failed' || s === 'interrupted' ? 2 : 1;
      return rank(b.status) - rank(a.status) || b.seenAt - a.seenAt;
    });
  return matching[0] ?? null;
}

export interface ResidentAvatarRig {
  root: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  halo: THREE.Mesh;
  bulb: THREE.Mesh;
}

/**
 * 중앙본부 2층 작업실에 상주하는 저폴리 LLM 직원 캐릭터.
 * 파견용 작업 로봇과 시각적으로 명확히 구분되는 인간형 스타일라이즈드 캐릭터로 구성한다.
 */
export function buildResidentLlmAvatar(profile: LlmResidentProfile): ResidentAvatarRig {
  const root = new THREE.Group();

  const jacketMat = new THREE.MeshStandardMaterial({ color: profile.jacket, roughness: 0.55 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: '#f3f5f8', roughness: 0.5 });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#f2d3bc', roughness: 0.65 });
  const hairMat = new THREE.MeshStandardMaterial({ color: profile.hair, roughness: 0.6 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#2b3344', roughness: 0.7 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: profile.accent,
    emissive: profile.accent,
    emissiveIntensity: 0.25,
    roughness: 0.3,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#171c28', roughness: 0.35 });

  // 스툴 의자 (등받이가 캐릭터를 가리지 않도록 간결한 형태)
  const stoolMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.5, metalness: 0.25 });
  const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.21, 0.06, 12), stoolMat);
  seat.position.y = -0.02;
  root.add(seat);
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 8), stoolMat);
  leg.position.y = -0.25;
  root.add(leg);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.04, 10), stoolMat);
  base.position.y = -0.44;
  root.add(base);

  // 앉은 하체
  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.24), pantsMat);
  hips.position.set(0, 0.08, -0.02);
  hips.castShadow = true;
  root.add(hips);
  for (const sx of [-1, 1]) {
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 0.24), pantsMat);
    thigh.position.set(sx * 0.09, 0.06, -0.18);
    root.add(thigh);
  }

  // 상체 그룹 (타이핑/휴식 기울기 애니메이션용)
  const torso = new THREE.Group();
  torso.position.set(0, 0.14, 0);
  root.add(torso);

  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.38, 0.22), jacketMat);
  chest.position.y = 0.21;
  chest.castShadow = true;
  torso.add(chest);

  // 셔츠 칼라 + 소속 LLM 배지 라인
  const collar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.23), shirtMat);
  collar.position.set(0, 0.37, -0.005);
  torso.add(collar);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.37, 0.05, 0.23), accentMat);
  stripe.position.set(0, 0.26, 0);
  torso.add(stripe);

  // 팔 (책상 키보드 방향 = -z)
  const makeArm = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.23, 0.34, -0.02);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.22, 4, 8), jacketMat);
    upper.position.set(0, -0.06, -0.14);
    upper.rotation.x = -1.15;
    upper.castShadow = true;
    pivot.add(upper);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 6), skinMat);
    hand.position.set(0, -0.13, -0.27);
    pivot.add(hand);
    torso.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // 머리 + 헤드셋 + 스타일라이즈드 헤어
  const head = new THREE.Group();
  head.position.set(0, 0.57, 0);
  torso.add(head);

  const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.18, 1), skinMat);
  skull.castShadow = true;
  head.add(skull);

  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
  hairCap.position.y = 0.025;
  hairCap.castShadow = true;
  head.add(hairCap);

  // 앞쪽(-z) 안경형 바이저
  const glasses = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.075, 0.04), darkMat);
  glasses.position.set(0, 0.0, -0.165);
  head.add(glasses);

  // 헤드셋 밴드 + LLM 컬러 이어컵 (원격 로봇 조종 교신 장치)
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.195, 0.016, 6, 14, Math.PI), darkMat);
  band.position.y = 0.02;
  head.add(band);
  for (const sx of [-1, 1]) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.035, 10), accentMat);
    cup.rotation.z = Math.PI / 2;
    cup.position.set(sx * 0.195, 0.01, 0);
    head.add(cup);
  }

  // 머리 위 원격 교신 상태 크리스털(작은 다이아몬드)
  const bulb = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.055, 0),
    new THREE.MeshBasicMaterial({ color: profile.accent, toneMapped: false }),
  );
  bulb.position.y = 0.34;
  head.add(bulb);

  // 원격 조종 중일 때 활성화되는 링
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.26, 0.31, 20),
    new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = -0.4;
  root.add(halo);

  root.scale.setScalar(1.18);
  return { root, torso, head, leftArm, rightArm, halo, bulb };
}

export interface WorkRobotRig {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  beacon: THREE.Mesh;
}

/**
 * LLM 직원이 원격 조종하여 선박에 탑승·파견하는 로우폴리 작업 로봇.
 * 통일된 드로이드 실루엣을 유지하고, 어깨·가슴 코어·바이저 색상으로 담당 LLM을 식별한다.
 */
export function buildWorkRobot(tool: string): WorkRobotRig {
  const profile = resolveLlmProfile(tool);
  const root = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({ color: '#e6ebf2', roughness: 0.4, metalness: 0.18 });
  const baseMat = new THREE.MeshStandardMaterial({ color: '#2b3446', roughness: 0.5, metalness: 0.35 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: profile.accent,
    emissive: profile.accent,
    emissiveIntensity: 0.22,
    roughness: 0.35,
  });
  const visorMat = new THREE.MeshBasicMaterial({ color: profile.visor, toneMapped: false });

  // 하부 트레드/호버 베이스
  const tread = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.11, 0.42), baseMat);
  tread.position.y = 0.055;
  tread.castShadow = true;
  root.add(tread);

  // 상체 그룹
  const body = new THREE.Group();
  body.position.y = 0.11;
  root.add(body);

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.3, 0.28), hullMat);
  chassis.position.y = 0.16;
  chassis.castShadow = true;
  body.add(chassis);

  // 소속 LLM 식별 띠 & 코어
  const chestBand = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.075, 0.3), accentMat);
  chestBand.position.y = 0.21;
  body.add(chestBand);

  // 어깨 식별 패드 + 작업 팔
  const makeBotArm = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.21, 0.24, 0);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.14), accentMat);
    pivot.add(pad);
    const limb = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.07), baseMat);
    limb.position.set(0, -0.1, 0.05);
    limb.rotation.x = -0.35;
    pivot.add(limb);
    body.add(pivot);
    return pivot;
  };
  const leftArm = makeBotArm(-1);
  const rightArm = makeBotArm(1);

  // 로우폴리 헤드 + 발광 바이저 + 안테나 비컨
  const head = new THREE.Group();
  head.position.y = 0.34;
  body.add(head);

  const headBox = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.18, 0.22), hullMat);
  headBox.position.y = 0.09;
  headBox.castShadow = true;
  head.add(headBox);

  // 전방(+z) 광학 바이저
  const visorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.03), baseMat);
  visorFrame.position.set(0, 0.09, 0.11);
  head.add(visorFrame);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.02), visorMat);
  visor.position.set(0, 0.09, 0.125);
  head.add(visor);

  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.14, 6), baseMat);
  antenna.position.y = 0.24;
  head.add(antenna);

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.045, 10, 8),
    new THREE.MeshBasicMaterial({ color: '#38bdf8', toneMapped: false }),
  );
  beacon.position.y = 0.32;
  head.add(beacon);

  return { root, body, head, leftArm, rightArm, beacon };
}
