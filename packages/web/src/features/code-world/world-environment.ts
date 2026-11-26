import * as THREE from 'three';
import type { CelestialArchetype, PlanetBiomePalette } from '../solar-system/solar-model';
import type { LowPolyBatch } from './lowpoly-models';

export interface WorldBiomeTheme {
  name: string;
  archetype: CelestialArchetype;
  skyZenith: string;
  skyMid: string;
  skyHorizon: string;
  sunWarm: string;
  fogColor: string;
  ambientColor: string;
  ambientIntensity: number;
  hemiSky: string;
  hemiGround: string;
  sunColor: string;
  sunIntensity: number;
  oceanShallow: string;
  oceanDeep: string;
  seawallColor: string;
  shoreColor: string;
  groundTint: string;
  mountainBase: string;
  mountainAlt: string;
  mountainCap: string;
  treeColorA: string;
  treeColorB: string;
  cloudColor: string;
  cloudOpacity: number;
  hasCrystals: boolean;
  crystalColor: string;
  hasSkyRing: boolean;
  skyRingColor: string;
}

const ARCHETYPE_THEMES: Record<CelestialArchetype, WorldBiomeTheme> = {
  terrestrial: {
    name: 'Emerald Oasis',
    archetype: 'terrestrial',
    skyZenith: '#2568b5',
    skyMid: '#6db8eb',
    skyHorizon: '#e4f2f8',
    sunWarm: '#fff2c9',
    fogColor: '#c8e4f5',
    ambientColor: '#ffffff',
    ambientIntensity: 0.58,
    hemiSky: '#d9f0ff',
    hemiGround: '#567355',
    sunColor: '#fff6e0',
    sunIntensity: 1.55,
    oceanShallow: '#2684b5',
    oceanDeep: '#154770',
    seawallColor: '#8d9aa6',
    shoreColor: '#e6d8b3',
    groundTint: '#63b56c',
    mountainBase: '#5b6978',
    mountainAlt: '#6b7a8a',
    mountainCap: '#eef6fc',
    treeColorA: '#2d7a4f',
    treeColorB: '#40945d',
    cloudColor: '#ffffff',
    cloudOpacity: 0.88,
    hasCrystals: false,
    crystalColor: '#6ee7b7',
    hasSkyRing: false,
    skyRingColor: '#ebd09e',
  },
  ringed_giant: {
    name: 'Aurelia Ringed',
    archetype: 'ringed_giant',
    skyZenith: '#3c68a6',
    skyMid: '#9bc0db',
    skyHorizon: '#f7e1be',
    sunWarm: '#ffe1a6',
    fogColor: '#ebd9bd',
    ambientColor: '#fff6e6',
    ambientIntensity: 0.62,
    hemiSky: '#ffe8c2',
    hemiGround: '#8c6d49',
    sunColor: '#ffebc2',
    sunIntensity: 1.65,
    oceanShallow: '#398f9e',
    oceanDeep: '#1e5469',
    seawallColor: '#a89074',
    shoreColor: '#f2dfb8',
    groundTint: '#e3bd7d',
    mountainBase: '#b87644',
    mountainAlt: '#9e5e33',
    mountainCap: '#f5d9a6',
    treeColorA: '#689957',
    treeColorB: '#86ab5e',
    cloudColor: '#fff7e8',
    cloudOpacity: 0.72,
    hasCrystals: false,
    crystalColor: '#fde68a',
    hasSkyRing: true,
    skyRingColor: '#f0d29c',
  },
  gas_giant: {
    name: 'Coral Isles',
    archetype: 'gas_giant',
    skyZenith: '#2b6cb0',
    skyMid: '#7cbce0',
    skyHorizon: '#fce4d8',
    sunWarm: '#ffdcc4',
    fogColor: '#e6dce2',
    ambientColor: '#fff7f2',
    ambientIntensity: 0.6,
    hemiSky: '#ffe5dc',
    hemiGround: '#7a5c52',
    sunColor: '#fff0e0',
    sunIntensity: 1.55,
    oceanShallow: '#2187a6',
    oceanDeep: '#124c6b',
    seawallColor: '#9c8d94',
    shoreColor: '#f2d9cc',
    groundTint: '#e09877',
    mountainBase: '#a86459',
    mountainAlt: '#8f524c',
    mountainCap: '#fae3d9',
    treeColorA: '#4e9e6d',
    treeColorB: '#66b57f',
    cloudColor: '#fff5f2',
    cloudOpacity: 0.85,
    hasCrystals: false,
    crystalColor: '#fda4af',
    hasSkyRing: false,
    skyRingColor: '#fda4af',
  },
  ice_giant: {
    name: 'Glacio Crystal',
    archetype: 'ice_giant',
    skyZenith: '#1a4c8a',
    skyMid: '#5ca9de',
    skyHorizon: '#dff5ff',
    sunWarm: '#d6f5ff',
    fogColor: '#c9e8f7',
    ambientColor: '#eef8ff',
    ambientIntensity: 0.68,
    hemiSky: '#cceeff',
    hemiGround: '#5f84a8',
    sunColor: '#eef8ff',
    sunIntensity: 1.48,
    oceanShallow: '#216db0',
    oceanDeep: '#0f3869',
    seawallColor: '#8baac4',
    shoreColor: '#d9f0fa',
    groundTint: '#cbe8f5',
    mountainBase: '#6da4cc',
    mountainAlt: '#558cb8',
    mountainCap: '#f5fbff',
    treeColorA: '#3f8eb8',
    treeColorB: '#57a9cf',
    cloudColor: '#f2faff',
    cloudOpacity: 0.82,
    hasCrystals: true,
    crystalColor: '#67e8f9',
    hasSkyRing: true,
    skyRingColor: '#9be0ff',
  },
  desert: {
    name: 'Terracotta Mesa',
    archetype: 'desert',
    skyZenith: '#38518c',
    skyMid: '#a87d91',
    skyHorizon: '#f7c597',
    sunWarm: '#ffd29e',
    fogColor: '#e8c4a7',
    ambientColor: '#ffeedd',
    ambientIntensity: 0.6,
    hemiSky: '#ffd9b8',
    hemiGround: '#874c34',
    sunColor: '#ffe0b8',
    sunIntensity: 1.65,
    oceanShallow: '#2e7d8a',
    oceanDeep: '#184454',
    seawallColor: '#9e6249',
    shoreColor: '#ebb98d',
    groundTint: '#d67c4f',
    mountainBase: '#9c432b',
    mountainAlt: '#7d3322',
    mountainCap: '#f0b17f',
    treeColorA: '#5f8f54',
    treeColorB: '#7ea65b',
    cloudColor: '#ffe9d6',
    cloudOpacity: 0.65,
    hasCrystals: false,
    crystalColor: '#fdba74',
    hasSkyRing: false,
    skyRingColor: '#fdba74',
  },
  silicate: {
    name: 'Amethyst Spire',
    archetype: 'silicate',
    skyZenith: '#1e1c47',
    skyMid: '#4c468f',
    skyHorizon: '#b9a8e8',
    sunWarm: '#e6d4ff',
    fogColor: '#8f84bf',
    ambientColor: '#e4dcff',
    ambientIntensity: 0.62,
    hemiSky: '#c7b8f5',
    hemiGround: '#433b6b',
    sunColor: '#f2e8ff',
    sunIntensity: 1.42,
    oceanShallow: '#394a8f',
    oceanDeep: '#1b2252',
    seawallColor: '#6c6894',
    shoreColor: '#c3bae0',
    groundTint: '#8d80bd',
    mountainBase: '#5d538a',
    mountainAlt: '#4a4173',
    mountainCap: '#dfd8fa',
    treeColorA: '#6b5eb0',
    treeColorB: '#8a7cc9',
    cloudColor: '#ebe6ff',
    cloudOpacity: 0.7,
    hasCrystals: true,
    crystalColor: '#c4b5fd',
    hasSkyRing: false,
    skyRingColor: '#c4b5fd',
  },
};

export function resolveWorldBiomeTheme(planetBiome?: PlanetBiomePalette | null): WorldBiomeTheme {
  if (!planetBiome) return ARCHETYPE_THEMES.terrestrial;
  return ARCHETYPE_THEMES[planetBiome.archetype] ?? ARCHETYPE_THEMES.terrestrial;
}

export interface SkySystemHandle {
  group: THREE.Group;
  update: (dt: number) => void;
}

/**
 * 행성 바이옴에 맞춘 하늘 돔 셰이더 + 태양 광휘 + 로우폴리 구름 + (고리 행성일 경우) 하늘을 가로지르는 행성 고리 아치
 */
export function createDaytimeSkySystem(theme: WorldBiomeTheme): SkySystemHandle {
  const group = new THREE.Group();
  const sunDir = new THREE.Vector3(95, 140, 80).normalize();

  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir },
      uZenithColor: { value: new THREE.Color(theme.skyZenith) },
      uMidSkyColor: { value: new THREE.Color(theme.skyMid) },
      uHorizonColor: { value: new THREE.Color(theme.skyHorizon) },
      uSunWarmColor: { value: new THREE.Color(theme.sunWarm) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunWarmColor;
      varying vec3 vWorldDir;

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);

        vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.28, h));
        col = mix(col, uZenithColor, smoothstep(0.24, 0.88, h));

        float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunWarmColor * pow(sunDot, 7.0) * 0.34;
        col += vec3(1.0, 0.98, 0.9) * smoothstep(0.9965, 0.9992, sunDot) * 1.1;

        if (d.y < 0.0) {
          col = mix(uHorizonColor, uMidSkyColor * 0.65, smoothstep(0.0, -0.35, d.y));
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });

  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1400, 32, 20), skyMat);
  group.add(skyDome);

  // 고리 행성(Aurelia Ringed, Glacio Crystal)에 착륙했을 때 하늘을 웅장하게 가로지르는 행성 고리 아치!
  if (theme.hasSkyRing) {
    const skyRing = new THREE.Mesh(
      new THREE.RingGeometry(620, 740, 80, 1, 0, Math.PI),
      new THREE.MeshBasicMaterial({
        color: theme.skyRingColor,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    skyRing.position.set(0, -110, -260);
    skyRing.rotation.x = 0.42;
    skyRing.rotation.z = 0.28;
    group.add(skyRing);
  }

  // 로우폴리 뭉게구름 클러스터 (높은 고도 외곽에 배치해 섬 뷰를 가리지 않음)
  const cloudGroup = new THREE.Group();
  const cloudMat = new THREE.MeshStandardMaterial({
    color: theme.cloudColor,
    emissive: theme.skyHorizon,
    emissiveIntensity: 0.24,
    roughness: 0.92,
    flatShading: true,
    transparent: true,
    opacity: theme.cloudOpacity,
  });
  const puffGeo = new THREE.IcosahedronGeometry(1, 0);

  const clouds: Array<{ mesh: THREE.Group; speed: number; radius: number; angle: number; y: number }> = [];
  const cloudCount = 18;
  for (let i = 0; i < cloudCount; i += 1) {
    const cg = new THREE.Group();
    const puffs = 3 + (i % 2);
    for (let p = 0; p < puffs; p += 1) {
      const puff = new THREE.Mesh(puffGeo, cloudMat);
      const sx = 7 + ((i * 7 + p * 5) % 8);
      const sy = 2.8 + ((i + p) % 3) * 0.9;
      const sz = 5.5 + ((i * 3 + p * 7) % 6);
      puff.scale.set(sx, sy, sz);
      puff.position.set((p - (puffs - 1) / 2) * 8.5, ((p % 2) - 0.5) * 1.4, ((p * 3) % 4) - 1.5);
      cg.add(puff);
    }
    const angle = (i / cloudCount) * Math.PI * 2 + (i % 5) * 0.23;
    const radius = 210 + (i % 5) * 65;
    const y = 96 + (i % 4) * 18;
    cg.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
    cg.rotation.y = -angle;
    cloudGroup.add(cg);
    clouds.push({ mesh: cg, speed: 0.0035 + (i % 4) * 0.0015, radius, angle, y });
  }
  group.add(cloudGroup);

  return {
    group,
    update: (dt: number) => {
      for (const c of clouds) {
        c.angle += dt * c.speed;
        c.mesh.position.set(Math.cos(c.angle) * c.radius, c.y, Math.sin(c.angle) * c.radius);
      }
    },
  };
}

export interface OceanHandle {
  mesh: THREE.Mesh;
  update: (elapsedSec: number) => void;
}

/**
 * 바이옴 색상에 맞춰 반짝이는 GLSL 물결 바다 셰이더
 */
export function createShimmeringOcean(theme: WorldBiomeTheme): OceanHandle {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(95, 140, 80).normalize() },
    uShallowColor: { value: new THREE.Color(theme.oceanShallow) },
    uDeepColor: { value: new THREE.Color(theme.oceanDeep) },
    uFogColor: { value: new THREE.Color(theme.fogColor) },
    uFogDensity: { value: 0.00115 },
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
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz * 0.085;
        float w1 = sin(p.x * 1.7 + uTime * 1.15) * cos(p.y * 1.4 - uTime * 0.85);
        float w2 = sin((p.x + p.y) * 2.6 - uTime * 1.55) * 0.5;
        float w3 = cos((p.x * 0.8 - p.y * 1.9) * 3.1 + uTime * 0.95) * 0.35;
        float ripple = (w1 + w2 + w3) * 0.25;

        vec3 N = normalize(vec3(ripple * 0.22, 1.0, (w2 - w3) * 0.22));
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);

        float distFromCenter = length(vWorldPos.xz);
        vec3 baseCol = mix(uShallowColor, uDeepColor, smoothstep(40.0, 420.0, distFromCenter));
        baseCol += vec3(0.05, 0.11, 0.14) * ripple;

        float spec = pow(max(dot(N, H), 0.0), 42.0) * 0.58;
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2) * 0.34;
        vec3 col = baseCol + vec3(1.0, 0.96, 0.84) * spec + uFogColor * fresnel * 0.85;

        float camDist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(camDist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.92));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2800, 2800, 1, 1), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.45;

  return {
    mesh,
    update: (elapsedSec: number) => {
      uniforms.uTime.value = elapsedSec;
    },
  };
}

/**
 * 행성 바이옴 컨셉에 맞춘 외곽 로우폴리 산맥·크리스탈 첨탑·숲 군락
 */
export function addAlpineMountainRange(
  batch: LowPolyBatch,
  cx: number,
  cz: number,
  radius: number,
  seed: number,
  theme: WorldBiomeTheme,
): void {
  const baseAngle = (seed % 360) * (Math.PI / 180);
  const peakCount = 3;

  for (let i = 0; i < peakCount; i += 1) {
    const a = baseAngle + (i - 1) * 0.34;
    const dist = radius * (i === 1 ? 0.8 : 0.86);
    const px = cx + Math.cos(a) * dist;
    const pz = cz + Math.sin(a) * dist;
    const h = (i === 1 ? 12.5 : 8.5) + ((seed + i * 7) % 4) * 1.2;
    const w = i === 1 ? 9.5 : 7.0;

    // 산맥 본체
    batch.addCone(px, 0.3 + h * 0.45, pz, w, h, w * 0.9, i === 1 ? theme.mountainBase : theme.mountainAlt, {
      yaw: seed * 0.5 + i * 1.1,
    });

    // 정상 캡 (설산/사암/크리스탈 캡)
    const capH = h * 0.34;
    batch.addCone(px, 0.3 + h * 0.78, pz, w * 0.36, capH, w * 0.34, theme.mountainCap, {
      yaw: seed * 0.5 + i * 1.1,
    });
  }

  // 산기슭 자연 군락 (크리스탈 바이옴은 수정 기둥, 일반 바이옴은 바이옴 컬러 침엽수림)
  const forestCount = 14;
  for (let f = 0; f < forestCount; f += 1) {
    const fa = baseAngle + (f / (forestCount - 1) - 0.5) * 1.35;
    const fr = radius * (0.68 + ((f * 13 + seed) % 5) * 0.045);
    const tx = cx + Math.cos(fa) * fr;
    const tz = cz + Math.sin(fa) * fr;
    const sc = 0.85 + ((f + seed) % 4) * 0.18;

    if (theme.hasCrystals && f % 2 === 0) {
      batch.addCone(tx, 0.35 + 1.25 * sc, tz, 0.55 * sc, 2.3 * sc, 0.55 * sc, theme.crystalColor, {
        yaw: f * 0.7,
        pitch: ((f % 3) - 1) * 0.14,
      });
    } else {
      batch.addCylinder(tx, 0.35 + 0.3 * sc, tz, 0.13 * sc, 0.65 * sc, 0.13 * sc, '#6e5a47');
      batch.addCone(
        tx,
        0.35 + 1.05 * sc,
        tz,
        0.72 * sc,
        1.35 * sc,
        0.72 * sc,
        f % 2 === 0 ? theme.treeColorA : theme.treeColorB,
        { yaw: f * 0.9 },
      );
    }
  }
}

/**
 * 인접 국가(섬) 사이를 바다 위로 잇는 해상 교량(현수교/교각 다리)
 */
export function addIslandBridge(
  batch: LowPolyBatch,
  startX: number,
  startZ: number,
  endX: number,
  endZ: number,
): void {
  const dx = endX - startX;
  const dz = endZ - startZ;
  const len = Math.hypot(dx, dz);
  if (len < 4) return;

  const midX = (startX + endX) / 2;
  const midZ = (startZ + endZ) / 2;
  const yaw = Math.atan2(dx, dz);

  batch.addBox(midX, 0.82, midZ, 2.7, 0.24, len, '#46505c', { yaw });
  batch.addBox(midX, 0.96, midZ, 0.12, 0.04, len * 0.96, '#f1e7cc', { yaw });

  const pierFracs = [0.28, 0.72];
  for (const frac of pierFracs) {
    const px = startX + dx * frac;
    const pz = startZ + dz * frac;
    batch.addBox(px, 0.05, pz, 2.9, 1.5, 0.95, '#9aa5b1', { yaw });
    const perpX = Math.cos(yaw) * 1.25;
    const perpZ = -Math.sin(yaw) * 1.25;
    batch.addBox(px + perpX, 2.9, pz + perpZ, 0.32, 4.2, 0.32, '#c95c48', { yaw });
    batch.addBox(px - perpX, 2.9, pz - perpZ, 0.32, 4.2, 0.32, '#c95c48', { yaw });
    batch.addBox(px, 4.7, pz, 2.8, 0.28, 0.32, '#c95c48', { yaw });
  }
}
