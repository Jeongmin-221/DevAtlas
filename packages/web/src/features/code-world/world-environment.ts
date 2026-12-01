import * as THREE from 'three';
import type { CelestialArchetype, PlanetBiomePalette } from '../solar-system/solar-model';

/**
 * 지형 정점 색상 팔레트.
 * Dorfromantik·Islanders 계열의 "따뜻한 채도 + 낮은 대비" 원칙:
 *  - 초지 3단(밝음/중간/짙음) 사이 명도 차를 작게 두어 패치워크가 시끄럽지 않게
 *  - 모래·암석·눈은 초지보다 채도를 낮춰 도시(건물 색)와 경쟁하지 않게
 */
export interface TerrainPalette {
  sand: string;
  grassLight: string;
  grassMid: string;
  grassDark: string;
  meadow: string;
  forestFloor: string;
  cityLawn: string;
  rock: string;
  rockDark: string;
  snow: string;
  fields: string[];
  conifer: string[];
  broadleaf: string[];
  autumn: string[];
  trunk: string;
}

export interface WorldBiomeTheme {
  name: string;
  archetype: CelestialArchetype;
  skyZenith: string;
  skyMid: string;
  skyHorizon: string;
  sunWarm: string;
  fogColor: string;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sunColor: string;
  sunIntensity: number;
  oceanCoast: string;
  oceanShallow: string;
  oceanDeep: string;
  foamColor: string;
  cloudColor: string;
  cloudOpacity: number;
  hasCrystals: boolean;
  crystalColor: string;
  hasSkyRing: boolean;
  skyRingColor: string;
  terrain: TerrainPalette;
}

const ARCHETYPE_THEMES: Record<CelestialArchetype, WorldBiomeTheme> = {
  terrestrial: {
    name: 'Emerald Oasis',
    archetype: 'terrestrial',
    skyZenith: '#3f7fc4',
    skyMid: '#8cc4ea',
    skyHorizon: '#e9f3f1',
    sunWarm: '#ffe7b8',
    fogColor: '#d6e9ee',
    hemiSky: '#dcecff',
    hemiGround: '#6f7f4c',
    hemiIntensity: 0.85,
    sunColor: '#fff0d4',
    sunIntensity: 2.25,
    oceanCoast: '#6fd3c6',
    oceanShallow: '#3aa6c2',
    oceanDeep: '#1d5f88',
    foamColor: '#f6fbf7',
    cloudColor: '#ffffff',
    cloudOpacity: 0.7,
    hasCrystals: false,
    crystalColor: '#6ee7b7',
    hasSkyRing: false,
    skyRingColor: '#ebd09e',
    terrain: {
      sand: '#e9d6a2',
      grassLight: '#a9d276',
      grassMid: '#8cc263',
      grassDark: '#72ad53',
      meadow: '#c3d77f',
      forestFloor: '#5e9649',
      cityLawn: '#a2cf77',
      rock: '#a39c90',
      rockDark: '#837d73',
      snow: '#f4f6f2',
      fields: ['#ead06e', '#dcb95e', '#b8d56c', '#cfa76d', '#a6cb62', '#e3c779'],
      conifer: ['#3f7a4d', '#4a8955', '#356d46'],
      broadleaf: ['#70ae50', '#83be59', '#62a049', '#8fc461'],
      autumn: ['#e6aa42', '#da7c3c', '#cb5d3b', '#e9c84f'],
      trunk: '#7a5a3e',
    },
  },
  ringed_giant: {
    name: 'Aurelia Ringed',
    archetype: 'ringed_giant',
    skyZenith: '#4a73ad',
    skyMid: '#a8c6dd',
    skyHorizon: '#f6e4c6',
    sunWarm: '#ffe1a6',
    fogColor: '#efe0c6',
    hemiSky: '#ffeccc',
    hemiGround: '#8c6d49',
    hemiIntensity: 1.0,
    sunColor: '#ffebc2',
    sunIntensity: 2.35,
    oceanCoast: '#7fd4c4',
    oceanShallow: '#46a3ad',
    oceanDeep: '#22607a',
    foamColor: '#fffaf0',
    cloudColor: '#fff7e8',
    cloudOpacity: 0.6,
    hasCrystals: false,
    crystalColor: '#fde68a',
    hasSkyRing: true,
    skyRingColor: '#f0d29c',
    terrain: {
      sand: '#f1deb2',
      grassLight: '#d6c57e',
      grassMid: '#c3b46d',
      grassDark: '#a9a160',
      meadow: '#e2d08a',
      forestFloor: '#8f9a58',
      cityLawn: '#cdc282',
      rock: '#b88a63',
      rockDark: '#966b47',
      snow: '#f6e2bb',
      fields: ['#ebcf7c', '#dcb265', '#c2bd6c', '#e4c18a'],
      conifer: ['#6b8f4e', '#5e8046', '#7a9a55'],
      broadleaf: ['#88a457', '#9db561', '#77904c'],
      autumn: ['#da9b46', '#c97b3b', '#e2b453'],
      trunk: '#7a5a3e',
    },
  },
  gas_giant: {
    name: 'Coral Isles',
    archetype: 'gas_giant',
    skyZenith: '#3b76b8',
    skyMid: '#8ec3e2',
    skyHorizon: '#fbe6dc',
    sunWarm: '#ffdcc4',
    fogColor: '#ede0e2',
    hemiSky: '#ffe9e0',
    hemiGround: '#7a6152',
    hemiIntensity: 1.0,
    sunColor: '#fff0e0',
    sunIntensity: 2.3,
    oceanCoast: '#78dccd',
    oceanShallow: '#35a2bd',
    oceanDeep: '#185a7c',
    foamColor: '#fffaf6',
    cloudColor: '#fff5f2',
    cloudOpacity: 0.68,
    hasCrystals: false,
    crystalColor: '#fda4af',
    hasSkyRing: false,
    skyRingColor: '#fda4af',
    terrain: {
      sand: '#f4dfcd',
      grassLight: '#b9d88c',
      grassMid: '#a1c97a',
      grassDark: '#88b56a',
      meadow: '#d9d49a',
      forestFloor: '#6f9f63',
      cityLawn: '#b2d38a',
      rock: '#b8918a',
      rockDark: '#9a756f',
      snow: '#fbeae4',
      fields: ['#efc9a8', '#e8b98f', '#c4d58b', '#f0d397'],
      conifer: ['#4e9e6d', '#438c60', '#5bab79'],
      broadleaf: ['#66b57f', '#78c28d', '#5aa673'],
      autumn: ['#ef9d84', '#e07f6b', '#f3b98d'],
      trunk: '#7e5a48',
    },
  },
  ice_giant: {
    name: 'Glacio Crystal',
    archetype: 'ice_giant',
    skyZenith: '#2d5f9c',
    skyMid: '#76b5e2',
    skyHorizon: '#e6f6ff',
    sunWarm: '#d6f5ff',
    fogColor: '#d7ecf6',
    hemiSky: '#d8f0ff',
    hemiGround: '#5f84a8',
    hemiIntensity: 1.1,
    sunColor: '#eef8ff',
    sunIntensity: 2.15,
    oceanCoast: '#86d8e6',
    oceanShallow: '#3d8ec4',
    oceanDeep: '#163e73',
    foamColor: '#ffffff',
    cloudColor: '#f2faff',
    cloudOpacity: 0.7,
    hasCrystals: true,
    crystalColor: '#7ee6f6',
    hasSkyRing: true,
    skyRingColor: '#9be0ff',
    terrain: {
      sand: '#e2eef0',
      grassLight: '#cfe4e6',
      grassMid: '#b9d6da',
      grassDark: '#a0c4ca',
      meadow: '#dce9e6',
      forestFloor: '#7fa8ae',
      cityLawn: '#c8dfe2',
      rock: '#8099ad',
      rockDark: '#667f93',
      snow: '#f8fbff',
      fields: ['#d9e7e9', '#c5dadd', '#e3ecec'],
      conifer: ['#2f6e72', '#3c7f80', '#295f66'],
      broadleaf: ['#4f8f96', '#5d9fa5', '#457f87'],
      autumn: ['#7fb7c4', '#93c7d1'],
      trunk: '#5d4a3f',
    },
  },
  desert: {
    name: 'Terracotta Mesa',
    archetype: 'desert',
    skyZenith: '#40609c',
    skyMid: '#b08f9e',
    skyHorizon: '#f6cfa6',
    sunWarm: '#ffd29e',
    fogColor: '#edd0b5',
    hemiSky: '#ffdcbc',
    hemiGround: '#874c34',
    hemiIntensity: 1.0,
    sunColor: '#ffe0b8',
    sunIntensity: 2.35,
    oceanCoast: '#78cbbd',
    oceanShallow: '#3a8d98',
    oceanDeep: '#1b4a5c',
    foamColor: '#fff6ea',
    cloudColor: '#ffe9d6',
    cloudOpacity: 0.55,
    hasCrystals: false,
    crystalColor: '#fdba74',
    hasSkyRing: false,
    skyRingColor: '#fdba74',
    terrain: {
      sand: '#f1cc98',
      grassLight: '#dfaa74',
      grassMid: '#cf9763',
      grassDark: '#bb8355',
      meadow: '#e6bd84',
      forestFloor: '#a08c57',
      cityLawn: '#d9b07c',
      rock: '#ae5d40',
      rockDark: '#8c4733',
      snow: '#f3c693',
      fields: ['#e9c47c', '#d6a663', '#b9a65c', '#e1b78a'],
      conifer: ['#6f8a4a', '#5e7a40', '#7d9852'],
      broadleaf: ['#7f9a50', '#90a85a', '#728b47'],
      autumn: ['#d39a4c', '#c27a40'],
      trunk: '#7a5a3e',
    },
  },
  silicate: {
    name: 'Amethyst Spire',
    archetype: 'silicate',
    skyZenith: '#2a2860',
    skyMid: '#5c56a0',
    skyHorizon: '#c5b6ea',
    sunWarm: '#e6d4ff',
    fogColor: '#a79dd0',
    hemiSky: '#d0c4f8',
    hemiGround: '#433b6b',
    hemiIntensity: 1.05,
    sunColor: '#f2e8ff',
    sunIntensity: 2.1,
    oceanCoast: '#8fa6e6',
    oceanShallow: '#4a5ca6',
    oceanDeep: '#1f275c',
    foamColor: '#f3efff',
    cloudColor: '#ebe6ff',
    cloudOpacity: 0.6,
    hasCrystals: true,
    crystalColor: '#c9b9ff',
    hasSkyRing: false,
    skyRingColor: '#c4b5fd',
    terrain: {
      sand: '#dcd2ef',
      grassLight: '#ab9dd8',
      grassMid: '#9687c6',
      grassDark: '#8071b3',
      meadow: '#c1b4e4',
      forestFloor: '#7064a8',
      cityLawn: '#b4a8dd',
      rock: '#625b94',
      rockDark: '#4d467a',
      snow: '#efe9ff',
      fields: ['#c9baf1', '#b7a6e7', '#d9cbf5', '#a99be0'],
      conifer: ['#5a4fa0', '#6d60b5', '#4c4290'],
      broadleaf: ['#8a7cc9', '#9d8fd6', '#7a6cbc'],
      autumn: ['#d3a6e8', '#c48ad9'],
      trunk: '#5b4a66',
    },
  },
};

export function resolveWorldBiomeTheme(planetBiome?: PlanetBiomePalette | null): WorldBiomeTheme {
  if (!planetBiome) return ARCHETYPE_THEMES.terrestrial;
  return ARCHETYPE_THEMES[planetBiome.archetype] ?? ARCHETYPE_THEMES.terrestrial;
}

/** 태양 방향 (조명·하늘·바다 스펙큘러가 모두 같은 방향을 공유) */
export const SUN_DIRECTION = new THREE.Vector3(0.62, 0.58, 0.52).normalize();

// ─────────────────────────────── 낮과 밤 ───────────────────────────────

export type TimeOfDayMode = 'auto' | 'day' | 'sunset' | 'night';

export function readTimeOfDayPreference(): TimeOfDayMode {
  try {
    const value = window.localStorage.getItem('devatlas.timeOfDay');
    if (value === 'day' || value === 'sunset' || value === 'night') return value;
  } catch { /* 저장소를 사용할 수 없으면 자동 시간대를 사용한다. */ }
  return 'auto';
}

/** 고정 시간대의 위상 (0 = 일출, 0.25 = 정오, 0.5 = 일몰, 0.75 = 자정) */
export const TIME_OF_DAY_PRESETS: Record<Exclude<TimeOfDayMode, 'auto'>, number> = {
  day: 0.16, // 기존 낮 조명과 비슷한 태양 고도
  sunset: 0.49,
  night: 0.76,
};

/** 자동 모드 하루 길이(초). 밤은 낮보다 2.2배 빠르게 지나간다 */
export const DAY_CYCLE_SECONDS = 300;

export interface TimeOfDayState {
  phase: number;
  /** 태양 방향 (지평선 아래면 y < 0) */
  sunDir: THREE.Vector3;
  /** 달 방향 (태양 반대편, 항상 지평선 위) */
  moonDir: THREE.Vector3;
  /** 0(밤) ~ 1(낮) */
  day: number;
  /** 노을 강도 0 ~ 1 (태양이 지평선 근처일 때 최대) */
  dusk: number;
  /** 0 ~ 1 (완전한 밤일수록 1) */
  night: number;
  /** 주광원(태양 또는 달) */
  keyDir: THREE.Vector3;
  keyColor: THREE.Color;
  keyIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fogColor: THREE.Color;
  /** 무광 셰이더(바다 등)에 곱할 빛 색 */
  ambientTint: THREE.Color;
  skyHorizon: THREE.Color;
  /** 도시 창문 불빛 0 ~ 1 */
  windowGlow: number;
}

const tmpA = new THREE.Color();
const tmpB = new THREE.Color();

/** 낮 색 → 노을 색(가중 wB) → 밤 색(가중 wC) 순차 혼합 */
function mix3(a: string | THREE.Color, b: string | THREE.Color, c: string | THREE.Color, wB: number, wC: number): THREE.Color {
  const out = new THREE.Color(a);
  out.lerp(tmpA.set(b), THREE.MathUtils.clamp(wB, 0, 1));
  out.lerp(tmpB.set(c), THREE.MathUtils.clamp(wC, 0, 1));
  return out;
}

/** 위상 → 태양 방향. 최대 고도 약 62°, 하루 동안 방위가 천천히 돈다 */
export function sunDirectionAt(phase: number): THREE.Vector3 {
  const theta = phase * Math.PI * 2;
  const elev = Math.sin(theta) * 1.08;
  const az = 0.69 + (phase - 0.16) * 2.4;
  return new THREE.Vector3(Math.cos(elev) * Math.cos(az), Math.sin(elev), Math.cos(elev) * Math.sin(az)).normalize();
}

/** 위상과 바이옴 테마로 하늘·조명·안개 상태를 계산 (순수 함수) */
export function computeTimeOfDay(phase: number, theme: WorldBiomeTheme): TimeOfDayState {
  const p = ((phase % 1) + 1) % 1;
  const sunDir = sunDirectionAt(p);
  const moonDir = new THREE.Vector3(-sunDir.x, Math.abs(sunDir.y) * 0.85 + 0.12, -sunDir.z).normalize();
  const h = sunDir.y;
  const day = THREE.MathUtils.smoothstep(h, -0.06, 0.22);
  const dusk = Math.max(0, 1 - Math.abs(h - 0.03) / 0.2) * (1 - THREE.MathUtils.smoothstep(h, 0.18, 0.3));
  const night = 1 - THREE.MathUtils.smoothstep(h, -0.22, -0.02);

  const sunUp = h > -0.03;
  const keyDir = sunUp ? sunDir.clone() : moonDir.clone();
  const keyColor = sunUp ? new THREE.Color(theme.sunColor).lerp(tmpA.set('#ff8a4c'), dusk * 0.85) : new THREE.Color('#9db4ff');
  const keyIntensity = sunUp ? theme.sunIntensity * (0.18 + 0.82 * THREE.MathUtils.smoothstep(h, -0.03, 0.3)) : 0.5 * night + 0.06;

  const nightFog = new THREE.Color(theme.skyZenith).lerp(tmpA.set('#0b1430'), 0.82);
  const fogColor = mix3(theme.fogColor, '#f2b48c', nightFog, dusk * 0.75, night);
  const hemiSky = mix3(theme.hemiSky, '#ffc8a2', '#3d5994', dusk * 0.7, night);
  const hemiGround = mix3(theme.hemiGround, '#6b4e46', '#141a2c', dusk * 0.5, night);
  const hemiIntensity = THREE.MathUtils.lerp(theme.hemiIntensity, 0.75, night);
  const ambientTint = mix3('#ffffff', '#ffd2b4', '#3a4a78', dusk * 0.7, night * 0.95);
  const skyHorizon = mix3(theme.skyHorizon, '#ffb27a', '#1d2c55', dusk, night);
  const windowGlow = THREE.MathUtils.smoothstep(-h, -0.08, 0.12);

  return {
    phase: p,
    sunDir,
    moonDir,
    day,
    dusk,
    night,
    keyDir,
    keyColor,
    keyIntensity,
    hemiSky,
    hemiGround,
    hemiIntensity,
    fogColor,
    ambientTint,
    skyHorizon,
    windowGlow,
  };
}

const TWILIGHT_PHASE = Math.asin(Math.asin(0.05) / 1.08) / (Math.PI * 2);
const NIGHT_START = 0.5 + TWILIGHT_PHASE;
const NIGHT_END = 1 - TWILIGHT_PHASE;
const NIGHT_RATE = 2.2;
const NIGHT_DURATION = (NIGHT_END - NIGHT_START) / NIGHT_RATE;
const CYCLE_DURATION = NIGHT_START + NIGHT_DURATION + 1 - NIGHT_END;

/** 낮과 노을은 길게, 밤은 빠르게 진행한다. 큰 시간 간격도 경계에서 정확히 계산한다. */
export function advanceDayPhase(phase: number, dt: number): number {
  const p = ((phase % 1) + 1) % 1;
  const daylight = Math.min(p, NIGHT_START);
  const night = Math.max(0, Math.min(p, NIGHT_END) - NIGHT_START);
  const dawn = Math.max(0, p - NIGHT_END);
  const start = daylight + night / NIGHT_RATE + dawn;
  const units = start + (dt / DAY_CYCLE_SECONDS) % CYCLE_DURATION;
  const elapsed = ((units % CYCLE_DURATION) + CYCLE_DURATION) % CYCLE_DURATION;
  if (elapsed < NIGHT_START) return elapsed;
  if (elapsed < NIGHT_START + NIGHT_DURATION) return NIGHT_START + (elapsed - NIGHT_START) * NIGHT_RATE;
  return NIGHT_END + elapsed - NIGHT_START - NIGHT_DURATION;
}

/** 공통 시계는 화면이 바뀌거나 탭을 다시 열어도 같은 위상을 계산한다. */
export function getSharedDayPhase(now = Date.now()): number {
  return advanceDayPhase(0, now / 1000);
}

/** 사용자가 고른 시간대 (Code World 시간 조절이 저장하는 값) */
export const TIME_OF_DAY_STORAGE_KEY = 'devatlas.timeOfDay';

export function readStoredTimeOfDayMode(): TimeOfDayMode {
  try {
    const v = window.localStorage.getItem(TIME_OF_DAY_STORAGE_KEY);
    return v === 'day' || v === 'sunset' || v === 'night' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

/** 저장된 시간대 설정을 따르는 현재 위상: 자동이면 공통 시계, 고정이면 그 시간대 */
export function getSceneDayPhase(now = Date.now()): number {
  const mode = readStoredTimeOfDayMode();
  return mode === 'auto' ? getSharedDayPhase(now) : TIME_OF_DAY_PRESETS[mode];
}

export interface SkySystemHandle {
  group: THREE.Group;
  update: (dt: number, cameraPos: THREE.Vector3, tod?: TimeOfDayState) => void;
}

/**
 * 하늘 돔: 낮(바이옴 팔레트) · 노을 · 밤 3단 그라데이션 + 고층 권운 + 태양 원반·광륜 + 달 + 별.
 * 원경 로우폴리 구름은 시간대에 맞춰 색이 바뀐다. 구름은 세계 지도 카메라 고도 바깥(원경)에만 둔다.
 */
export function createDaytimeSkySystem(theme: WorldBiomeTheme): SkySystemHandle {
  const group = new THREE.Group();

  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: SUN_DIRECTION.clone() },
    uMoonDir: { value: new THREE.Vector3(-0.6, 0.5, -0.6).normalize() },
    uDusk: { value: 0 },
    uNight: { value: 0 },
    uZenithColor: { value: new THREE.Color(theme.skyZenith) },
    uMidSkyColor: { value: new THREE.Color(theme.skyMid) },
    uHorizonColor: { value: new THREE.Color(theme.skyHorizon) },
    uSunWarmColor: { value: new THREE.Color(theme.sunWarm) },
    uFogColor: { value: new THREE.Color(theme.fogColor) },
  };

  const skyMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform float uDusk;
      uniform float uNight;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunWarmColor;
      uniform vec3 uFogColor;
      varying vec3 vWorldDir;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = p * 2.03 + vec2(1.7, -0.9); a *= 0.5; }
        return v;
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 sunD = normalize(uSunDir);

        // 낮: 바이옴 팔레트
        // 지평선 띠는 얇게, 그 위는 곧바로 하늘색 → 천정 파랑 (낮은 시점에서도 푸른 하늘이 보이게)
        vec3 dayCol = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.1, h));
        dayCol = mix(dayCol, uZenithColor, smoothstep(0.08, 0.55, h));
        // 노을: 지평선 주홍 → 분홍 → 보랏빛 천정, 태양 쪽 하늘이 더 붉게
        vec2 dh = normalize(d.xz + vec2(1e-4));
        vec2 sh = normalize(sunD.xz + vec2(1e-4));
        float sunSide = max(dot(dh, sh), 0.0);
        vec3 duskCol = mix(vec3(1.0, 0.55, 0.30), vec3(0.93, 0.47, 0.55), smoothstep(0.0, 0.22, h));
        duskCol = mix(duskCol, vec3(0.27, 0.27, 0.55), smoothstep(0.18, 0.8, h));
        duskCol = mix(duskCol * vec3(0.78, 0.72, 0.95), duskCol, 0.45 + 0.55 * sunSide);
        // 밤: 짙은 남색, 지평선은 살짝 밝게
        vec3 nightCol = mix(vec3(0.035, 0.06, 0.15), vec3(0.01, 0.02, 0.07), smoothstep(0.0, 0.4, h));

        vec3 col = mix(dayCol, duskCol, uDusk);
        col = mix(col, nightCol, uNight);

        // 고층 권운: 하늘 면에 투영한 fbm, 시간대 색
        vec2 cp = d.xz / max(d.y + 0.12, 0.05) * 1.35 + vec2(uTime * 0.004, uTime * 0.0015);
        float cl = fbm(cp * 1.2) * 0.75 + fbm(cp * 3.1 + 4.0) * 0.25;
        float cloud = smoothstep(0.5, 0.78, cl) * smoothstep(0.03, 0.32, d.y) * (1.0 - smoothstep(0.75, 1.0, d.y));
        vec3 cloudDusk = mix(vec3(1.0, 0.66, 0.5), vec3(1.0, 0.82, 0.62), sunSide);
        vec3 cloudCol = mix(mix(vec3(1.0), cloudDusk, uDusk), vec3(0.16, 0.2, 0.32), uNight);
        col = mix(col, cloudCol, cloud * mix(0.55, 0.1, uNight)); // 밤에는 은하수를 가리지 않게 옅게

        // 태양: 넓은 대기광 + 원반 (지평선 아래로 지면 사라짐)
        float sunDot = max(dot(d, sunD), 0.0);
        float sunVis = smoothstep(-0.08, 0.02, sunD.y);
        col += mix(uSunWarmColor, vec3(1.0, 0.5, 0.2), uDusk) * pow(sunDot, 6.0) * (0.3 + uDusk * 0.5) * sunVis;
        col += vec3(1.0, 0.85, 0.6) * pow(sunDot, 64.0) * 0.5 * sunVis;
        col = mix(col, vec3(1.0, 0.97, 0.86), smoothstep(0.9975, 0.9992, sunDot) * sunVis);

        // ── 은하수: Code World 카메라는 지평선 위 약 10°까지만 보이므로,
        //    기본 시선(-z) 쪽 지평선 위로 낮게 아치를 그리는 대원 띠로 배치 ──
        vec3 galN = normalize(vec3(0.1, 0.98, 0.17));
        vec3 galU = normalize(cross(galN, vec3(0.0, 1.0, 0.0)));
        vec3 galV = cross(galN, galU);
        float gLat = dot(d, galN);
        float gLon = atan(dot(d, galV), dot(d, galU));
        float width = 0.11 + 0.04 * sin(gLon * 1.7 + 0.8);
        float core = exp(-pow(gLat / width, 2.0));
        float bulge = exp(-pow(dot(d, normalize(vec3(-0.25, 0.12, -1.0))) - 1.0, 2.0) / 0.08); // 기본 시선 쪽 은하 중심부: 더 밝고 따뜻하게
        vec2 gp = vec2(gLon * 4.0, gLat * 18.0);
        float neb = fbm(gp * 1.5) * 0.6 + fbm(gp * 4.3 + 3.0) * 0.4;
        // 띠 가운데를 가르는 어두운 성간 먼지 줄
        float dust = smoothstep(0.42, 0.72, fbm(gp * 2.2 + 7.0)) * exp(-pow(gLat / (width * 0.4), 2.0));
        float nebC = smoothstep(0.28, 0.82, neb); // 구름 같은 덩어리감
        float milky = core * (0.12 + 1.35 * nebC) * (0.6 + 0.9 * bulge) * (1.0 - dust * 0.85);
        vec3 mwCol = mix(vec3(0.09, 0.12, 0.3), vec3(0.5, 0.38, 0.26), bulge * core * core);
        float skyFade = smoothstep(-0.01, 0.045, d.y) * (1.0 - cloud * 0.3) * uNight;
        col += mwCol * milky * 0.8 * skyFade;
        // 분홍빛 성운 조각
        col += vec3(0.55, 0.16, 0.28) * smoothstep(0.66, 0.86, fbm(gp * 3.1 + 11.0)) * core * 0.22 * skyFade;

        // 별: 밝은 별 + 은하수 띠에 몰린 잔별, 반짝임, 지평선 근처와 구름 뒤는 옅게
        vec3 sd = d * 260.0;
        float hs = hash3(floor(sd));
        float star = step(0.975 - core * 0.012, hs) * smoothstep(0.32, 0.0, length(fract(sd) - 0.5));
        float twinkle = 0.65 + 0.35 * sin(uTime * (1.5 + hs * 4.0) + hs * 40.0);
        vec3 sd2 = d * 620.0;
        float hs2 = hash3(floor(sd2) + 17.0);
        float dimStar = step(0.991 - core * 0.09, hs2) * smoothstep(0.3, 0.0, length(fract(sd2) - 0.5));
        vec3 starTint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.88, 0.7), step(0.6, fract(hs * 7.0)));
        col += starTint * star * twinkle * skyFade * 1.1;
        col += vec3(0.8, 0.85, 1.0) * dimStar * (0.3 + core * 0.55) * skyFade;

        // 달: 원반 + 은은한 광륜
        vec3 moonD = normalize(uMoonDir);
        float moonDot = max(dot(d, moonD), 0.0);
        float moonVis = uNight * smoothstep(0.0, 0.08, moonD.y);
        col += vec3(0.55, 0.65, 0.95) * pow(moonDot, 40.0) * 0.35 * moonVis;
        float disc = smoothstep(0.99935, 0.9996, moonDot);
        float crater = 0.85 + 0.15 * vnoise(d.xz * 900.0);
        col = mix(col, vec3(0.93, 0.95, 1.0) * crater, disc * moonVis);

        // 지평선 아래는 안개색으로 녹여 바다 원경과 이음매 없이 연결
        col = mix(col, uFogColor, smoothstep(0.06, -0.04, d.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), skyMat);
  skyDome.renderOrder = -10;
  group.add(skyDome);

  let skyRingMat: THREE.MeshBasicMaterial | null = null;
  if (theme.hasSkyRing) {
    skyRingMat = new THREE.MeshBasicMaterial({
      color: theme.skyRingColor,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    });
    const skyRing = new THREE.Mesh(new THREE.RingGeometry(640, 760, 96, 1, 0, Math.PI), skyRingMat);
    skyRing.position.set(0, -110, -320);
    skyRing.rotation.x = 0.42;
    skyRing.rotation.z = 0.28;
    group.add(skyRing);
  }

  // 원경 구름: 납작한 로우폴리 퍼프 클러스터를 지평선 근처 원환에 배치
  const cloudGroup = new THREE.Group();
  const cloudBase = new THREE.Color(theme.cloudColor);
  const cloudMat = new THREE.MeshLambertMaterial({
    color: cloudBase.clone(),
    emissive: new THREE.Color(theme.skyHorizon),
    emissiveIntensity: 0.35,
    flatShading: true,
    transparent: true,
    opacity: theme.cloudOpacity,
    depthWrite: false,
    fog: false,
  });
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const clouds: Array<{ mesh: THREE.Group; speed: number; radius: number; angle: number; y: number }> = [];
  const cloudCount = 14;
  for (let i = 0; i < cloudCount; i += 1) {
    const cg = new THREE.Group();
    const puffs = 4 + (i % 3);
    for (let p = 0; p < puffs; p += 1) {
      const puff = new THREE.Mesh(puffGeo, cloudMat);
      const s = 9 + ((i * 7 + p * 5) % 7);
      puff.scale.set(s * 1.3, s * 0.45, s);
      puff.position.set((p - (puffs - 1) / 2) * 13, ((p * 5) % 3) * 1.4, ((p * 3) % 4) * 3 - 4);
      cg.add(puff);
    }
    const angle = (i / cloudCount) * Math.PI * 2 + (i % 5) * 0.21;
    const radius = 640 + (i % 4) * 90;
    const y = 110 + (i % 3) * 26;
    cg.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
    cg.rotation.y = -angle;
    cloudGroup.add(cg);
    clouds.push({ mesh: cg, speed: 0.0025 + (i % 4) * 0.001, radius, angle, y });
  }
  group.add(cloudGroup);

  let elapsed = 0;
  return {
    group,
    update: (dt: number, cameraPos: THREE.Vector3, tod?: TimeOfDayState) => {
      elapsed += dt;
      uniforms.uTime.value = elapsed;
      // 하늘 돔과 구름 링은 카메라를 따라다녀 어떤 줌에서도 지평선이 일정하게 유지됨
      group.position.set(cameraPos.x, 0, cameraPos.z);
      for (const c of clouds) {
        c.angle += dt * c.speed;
        c.mesh.position.set(Math.cos(c.angle) * c.radius, c.y, Math.sin(c.angle) * c.radius);
      }
      if (tod) {
        uniforms.uSunDir.value.copy(tod.sunDir);
        uniforms.uMoonDir.value.copy(tod.moonDir);
        uniforms.uDusk.value = tod.dusk;
        uniforms.uNight.value = tod.night;
        uniforms.uFogColor.value.copy(tod.fogColor);
        // 밤 구름은 어두운 덩어리 대신 달빛 받은 옅은 푸른 구름으로, 은하수를 가리지 않게 반투명
        cloudMat.color.copy(cloudBase).lerp(tmpA.set('#ffb89a'), tod.dusk * 0.6).lerp(tmpB.set('#5d6f9c'), tod.night * 0.8);
        cloudMat.emissive.copy(tod.skyHorizon).lerp(tmpB.set('#3b4a78'), tod.night);
        cloudMat.emissiveIntensity = THREE.MathUtils.lerp(0.35, 0.5, tod.night);
        cloudMat.opacity = theme.cloudOpacity * THREE.MathUtils.lerp(1, 0.38, tod.night);
        if (skyRingMat) skyRingMat.opacity = THREE.MathUtils.lerp(0.2, 0.32, tod.night);
      }
    },
  };
}

export interface OceanHandle {
  mesh: THREE.Mesh;
  update: (elapsedSec: number, tod?: TimeOfDayState) => void;
  setDepthMap: (map: { texture: THREE.Texture; minX: number; minZ: number; sizeX: number; sizeZ: number } | null) => void;
  dispose: () => void;
}

/**
 * 수심 기반 바다 셰이더.
 *  - 지형 하이트필드에서 구운 수심 텍스처로 해안 → 얕은 여울 → 심해 그라데이션
 *  - 해안선 포말 띠(파도가 해안으로 밀려오는 애니메이션)
 *  - 회전된 다중 스케일 value-noise 법선 → 반복 패턴이 보이지 않는 잔물결 + 태양 반짝임
 */
export function createShimmeringOcean(theme: WorldBiomeTheme, fogDensity: number): OceanHandle {
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blank.needsUpdate = true;

  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: SUN_DIRECTION.clone() },
    uCoastColor: { value: new THREE.Color(theme.oceanCoast) },
    uShallowColor: { value: new THREE.Color(theme.oceanShallow) },
    uDeepColor: { value: new THREE.Color(theme.oceanDeep) },
    uFoamColor: { value: new THREE.Color(theme.foamColor) },
    uSkyColor: { value: new THREE.Color(theme.skyHorizon) },
    uFogColor: { value: new THREE.Color(theme.fogColor) },
    uFogDensity: { value: fogDensity },
    uDepthTex: { value: blank as THREE.Texture },
    uDepthMin: { value: new THREE.Vector2(0, 0) },
    uDepthSize: { value: new THREE.Vector2(1, 1) },
    uHasDepth: { value: 0 },
    uLightTint: { value: new THREE.Color('#ffffff') },
    uSpecColor: { value: new THREE.Color(1.0, 0.96, 0.86) },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uCoastColor;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uFoamColor;
      uniform vec3 uSkyColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform sampler2D uDepthTex;
      uniform vec2 uDepthMin;
      uniform vec2 uDepthSize;
      uniform float uHasDepth;
      uniform vec3 uLightTint;
      uniform vec3 uSpecColor;
      varying vec3 vWorldPos;

      float hash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }
      float waves(vec2 p) {
        const mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
        float t = uTime;
        float v = vnoise(p * 0.11 + vec2(t * 0.035, t * 0.021)) * 0.55;
        p = rot * p;
        v += vnoise(p * 0.27 - vec2(t * 0.05, -t * 0.04)) * 0.3;
        p = rot * p;
        v += vnoise(p * 0.63 + vec2(-t * 0.08, t * 0.06)) * 0.15;
        return v;
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float depth = 1.0;
        if (uHasDepth > 0.5) {
          vec2 uv = (p - uDepthMin) / uDepthSize;
          if (uv.x > 0.0 && uv.y > 0.0 && uv.x < 1.0 && uv.y < 1.0) {
            depth = texture2D(uDepthTex, uv).r;
          }
        }

        // 잔물결 법선 (유한 차분)
        float e = 0.6;
        float w0 = waves(p);
        float wx = waves(p + vec2(e, 0.0));
        float wz = waves(p + vec2(0.0, e));
        vec3 N = normalize(vec3((w0 - wx) * 1.6, 1.0, (w0 - wz) * 1.6));

        vec3 col = mix(uCoastColor, uShallowColor, smoothstep(0.0, 0.16, depth));
        col = mix(col, uDeepColor, smoothstep(0.12, 0.75, depth));
        col *= 0.94 + w0 * 0.12;

        // 해안 포말: 얕은 띠 + 해안으로 밀려오는 물결선
        float shore = 1.0 - smoothstep(0.0, 0.07, depth);
        float bands = sin(depth * 160.0 - uTime * 1.4 + w0 * 6.0) * 0.5 + 0.5;
        float foam = shore * smoothstep(0.55, 0.95, bands) * 0.55 + (1.0 - smoothstep(0.0, 0.018, depth)) * 0.6;
        col = mix(col, uFoamColor, clamp(foam, 0.0, 0.85));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 90.0) * 0.55;
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        col *= uLightTint;
        col = mix(col, uSkyColor, fresnel * 0.45);
        col += uSpecColor * spec * step(0.0, L.y);

        float camDist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(camDist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000, 1, 1), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.45;
  mesh.receiveShadow = false;

  return {
    mesh,
    update: (elapsedSec: number, tod?: TimeOfDayState) => {
      uniforms.uTime.value = elapsedSec;
      if (tod) {
        uniforms.uSunDir.value.copy(tod.keyDir);
        uniforms.uLightTint.value.copy(tod.ambientTint);
        uniforms.uSkyColor.value.copy(tod.skyHorizon);
        uniforms.uFogColor.value.copy(tod.fogColor);
        uniforms.uSpecColor.value.copy(tod.keyColor).multiplyScalar(tod.night > 0.5 ? 0.55 : 1);
      }
    },
    setDepthMap: (map) => {
      if (!map) {
        uniforms.uHasDepth.value = 0;
        uniforms.uDepthTex.value = blank;
        return;
      }
      uniforms.uDepthTex.value = map.texture;
      uniforms.uDepthMin.value.set(map.minX, map.minZ);
      uniforms.uDepthSize.value.set(map.sizeX, map.sizeZ);
      uniforms.uHasDepth.value = 1;
    },
    dispose: () => {
      mesh.geometry.dispose();
      mat.dispose();
      blank.dispose();
    },
  };
}
