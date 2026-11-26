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

export interface SkySystemHandle {
  group: THREE.Group;
  update: (dt: number, cameraPos: THREE.Vector3) => void;
}

/**
 * 하늘 돔 + 지평선 대기 산란 그라데이션 + 원경 구름.
 * 구름은 세계 지도 카메라 고도보다 바깥(원경)에만 두어 섬을 가리지 않는다.
 */
export function createDaytimeSkySystem(theme: WorldBiomeTheme): SkySystemHandle {
  const group = new THREE.Group();

  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uZenithColor: { value: new THREE.Color(theme.skyZenith) },
      uMidSkyColor: { value: new THREE.Color(theme.skyMid) },
      uHorizonColor: { value: new THREE.Color(theme.skyHorizon) },
      uSunWarmColor: { value: new THREE.Color(theme.sunWarm) },
      uFogColor: { value: new THREE.Color(theme.fogColor) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunWarmColor;
      uniform vec3 uFogColor;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.32, h));
        col = mix(col, uZenithColor, smoothstep(0.3, 0.95, h));
        float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunWarmColor * pow(sunDot, 6.0) * 0.28;
        col += vec3(1.0, 0.97, 0.88) * smoothstep(0.9975, 0.9993, sunDot);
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
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 16), skyMat);
  skyDome.renderOrder = -10;
  group.add(skyDome);

  if (theme.hasSkyRing) {
    const skyRing = new THREE.Mesh(
      new THREE.RingGeometry(640, 760, 96, 1, 0, Math.PI),
      new THREE.MeshBasicMaterial({
        color: theme.skyRingColor,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      }),
    );
    skyRing.position.set(0, -110, -320);
    skyRing.rotation.x = 0.42;
    skyRing.rotation.z = 0.28;
    group.add(skyRing);
  }

  // 원경 구름: 납작한 로우폴리 퍼프 클러스터를 지평선 근처 원환에 배치
  const cloudGroup = new THREE.Group();
  const cloudMat = new THREE.MeshLambertMaterial({
    color: theme.cloudColor,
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

  return {
    group,
    update: (dt: number, cameraPos: THREE.Vector3) => {
      // 하늘 돔과 구름 링은 카메라를 따라다녀 어떤 줌에서도 지평선이 일정하게 유지됨
      group.position.set(cameraPos.x, 0, cameraPos.z);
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
        col = mix(col, uSkyColor, fresnel * 0.45);
        col += vec3(1.0, 0.96, 0.86) * spec;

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
    update: (elapsedSec: number) => {
      uniforms.uTime.value = elapsedSec;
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
