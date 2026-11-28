import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SolarPlanetRenderModel } from './solar-model';

export type GraphicsQuality = 'high' | 'mobile';

// --- 결정론적 3D Value Noise / fBM (구면 좌표 기반 -> UV 이음새 없음) ---
function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let h =
    (Math.imul(ix, 374761393) +
      Math.imul(iy, 668265263) +
      Math.imul(iz, 2147483647) +
      Math.imul(seed, 1597334677)) |
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function noise3D(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const fz = smoothstep(z - iz);

  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const nx00 = lerp(n000, n100, fx);
  const nx10 = lerp(n010, n110, fx);
  const nx01 = lerp(n001, n101, fx);
  const nx11 = lerp(n011, n111, fx);

  return lerp(lerp(nx00, nx10, fy), lerp(nx01, nx11, fy), fz);
}

function fbm3D(x: number, y: number, z: number, seed: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    value += noise3D(x * freq, y * freq, z * freq, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return value / norm;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * c),
    Math.round(a[1] + (b[1] - a[1]) * c),
    Math.round(a[2] + (b[2] - a[2]) * c),
  ];
}

/** 부드러운 원형 방사형 그라데이션 스프라이트 텍스처 (별, 태양 코로나 공용) */
function createRadialGlowTexture(
  size: number,
  stops: Array<[number, string]>,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  for (const [offset, color] of stops) {
    grad.addColorStop(offset, color);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1. 깊은 우주 배경: 이음새·픽셀화가 전혀 없는 3D 구면 GLSL 은하수·성운 셰이더 + 선명한 2층 시차 별빛
 */
export function createCosmicEnvironment(quality: GraphicsQuality): THREE.Group {
  const group = new THREE.Group();

  // 1-A. 순수 3D 구면 방향 벡터 기반 GLSL 은하수·성운 스카이 돔 (UV 이음새 0%, 해상도 무관 선명함)
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.07 + vec3(0.31, -0.19, 0.27);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);

        // 깊은 우주 바탕색
        vec3 col = vec3(0.008, 0.014, 0.032);

        // 기울어진 은하수 평면 거리 (대각선으로 유려하게 흐르는 은하수 띠)
        vec3 galNormal = normalize(vec3(0.32, 0.86, -0.39));
        float galDist = abs(dot(d, galNormal));
        float band = exp(-galDist * 5.2);
        float wideHalo = exp(-galDist * 2.2);

        float n1 = fbm(d * 3.4);
        float n2 = fbm(d * 7.2 + vec3(n1 * 1.4));
        float dustLane = smoothstep(0.38, 0.72, fbm(d * 6.0 + vec3(2.1, -1.3, 0.8)));

        // 푸른빛·남보라·은빛 은하수 성운 블렌딩
        vec3 deepIndigo = vec3(0.07, 0.12, 0.28);
        vec3 cosmicBlue = vec3(0.18, 0.34, 0.62);
        vec3 nebulaViolet = vec3(0.26, 0.20, 0.48);
        vec3 silverCore = vec3(0.55, 0.70, 0.92);

        col += deepIndigo * wideHalo * (0.45 + 0.55 * n1) * 0.55;
        col += mix(cosmicBlue, nebulaViolet, n2) * band * smoothstep(0.28, 0.78, n1) * 0.62;
        col += silverCore * band * smoothstep(0.58, 0.88, n2) * 0.34;

        // 은하수 중심의 어두운 암흑 성운 띠(입체감)
        col *= 1.0 - band * dustLane * 0.42;

        // 원경 은은한 성운 패치 1~2곳
        float patch1 = smoothstep(0.66, 0.92, fbm(d * 2.3 + vec3(-1.4, 0.9, 2.2)));
        col += vec3(0.12, 0.24, 0.45) * patch1 * 0.26;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(560, 32, 20), skyMat);
  group.add(skyDome);

  // 1-B. 선명한 2층 3D 시차 별빛 필드 (미세 배경 별 + 소수의 밝은 1등성)
  const starSprite = createRadialGlowTexture(64, [
    [0.0, 'rgba(255,255,255,1)'],
    [0.18, 'rgba(240,248,255,0.92)'],
    [0.45, 'rgba(175,210,255,0.18)'],
    [1.0, 'rgba(0,0,0,0)'],
  ]);

  const buildStarLayer = (count: number, size: number, seedOffset: number, minR: number, maxR: number) => {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const cBlue = new THREE.Color('#c2e2ff');
    const cWhite = new THREE.Color('#ffffff');
    const cGold = new THREE.Color('#ffe8be');
    const cAmber = new THREE.Color('#ffd099');
    const tmpColor = new THREE.Color();

    for (let i = 0; i < count; i += 1) {
      const r = minR + hash3(i, 10, 20, seedOffset) * (maxR - minR);
      const theta = hash3(i, 11, 21, seedOffset + 1) * Math.PI * 2;
      const phi = Math.acos(2 * hash3(i, 12, 22, seedOffset + 2) - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const spec = hash3(i, 13, 23, seedOffset + 3);
      const brightness = 0.5 + hash3(i, 14, 24, seedOffset + 4) * 0.5;
      if (spec < 0.35) tmpColor.copy(cBlue);
      else if (spec < 0.78) tmpColor.copy(cWhite);
      else if (spec < 0.92) tmpColor.copy(cGold);
      else tmpColor.copy(cAmber);
      tmpColor.multiplyScalar(brightness);
      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        size,
        map: starSprite,
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
  };

  group.add(buildStarLayer(quality === 'mobile' ? 1100 : 2400, quality === 'mobile' ? 0.95 : 1.15, 41, 190, 480));
  group.add(buildStarLayer(quality === 'mobile' ? 120 : 240, quality === 'mobile' ? 1.85 : 2.15, 193, 210, 460));

  return group;
}

/**
 * 2. 발광 항성(태양): GLSL 플라즈마 표면 셰이더 + 다층 코로나 글로우
 */
/** 태양 반지름 (첫 궤도 16과의 간격을 유지하는 선에서 확대) */
export const SUN_RADIUS = 5.6;

/** 가운데서 퍼지는 빛줄기 텍스처 (결정적 시드) */
function createSunRaysTexture(size: number, seed: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  ctx.globalCompositeOperation = 'lighter';
  const rays = 22;
  for (let i = 0; i < rays; i += 1) {
    const ang = (i / rays) * Math.PI * 2 + (hash3(i, 3, 5, seed) - 0.5) * 0.25;
    const len = c * (0.45 + hash3(i, 7, 11, seed) * 0.55);
    const width = 0.035 + hash3(i, 13, 17, seed) * 0.05;
    const grad = ctx.createRadialGradient(c, c, c * 0.12, c, c, len);
    grad.addColorStop(0, 'rgba(255, 226, 150, 0.55)');
    grad.addColorStop(0.45, 'rgba(255, 170, 70, 0.22)');
    grad.addColorStop(1, 'rgba(255, 120, 40, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, len, ang - width, ang + width);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface SunSystemHandle {
  group: THREE.Group;
  update: (elapsedSec: number) => void;
}

export function createSunSystem(quality: GraphicsQuality): SunSystemHandle {
  const group = new THREE.Group();
  const segs = quality === 'mobile' ? 28 : 48;

  const uniforms = {
    uTime: { value: 0 },
  };

  // 경량 절차적 3D 노이즈 기반 항성 광구 셰이더
  const sunMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vNormalDir;
      varying vec3 vLocalPos;
      varying vec3 vViewDir;
      void main() {
        vLocalPos = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalDir = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vNormalDir;
      varying vec3 vLocalPos;
      varying vec3 vViewDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.06 + vec3(0.13, -0.17, 0.09);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 p = vLocalPos * 4.8 + vec3(uTime * 0.06, -uTime * 0.04, uTime * 0.05);
        float n1 = fbm(p);
        float n2 = fbm(p * 2.1 - vec3(uTime * 0.08));
        // 쌀알 무늬(granulation) — 작은 대류 셀
        float gran = fbm(vLocalPos * 15.0 + vec3(uTime * 0.12));
        float plasma = clamp(n1 * 0.62 + n2 * 0.48 + (gran - 0.5) * 0.28, 0.0, 1.0);

        // 톤매핑을 끄고(toneMapped=false) 채도 높은 백열 → 황금 → 주황 플라즈마
        vec3 coreWhite = vec3(1.0, 0.97, 0.82);
        vec3 midGold   = vec3(1.0, 0.72, 0.16);
        vec3 deepFlare = vec3(0.93, 0.34, 0.04);

        vec3 col = mix(deepFlare, midGold, smoothstep(0.16, 0.56, plasma));
        col = mix(col, coreWhite, smoothstep(0.6, 0.92, plasma));

        // 흑점: 드물게 나타나는 어두운 반점
        float spot = smoothstep(0.7, 0.8, fbm(vLocalPos * 3.2 + vec3(4.1, uTime * 0.01, 1.7)));
        col *= 1.0 - spot * 0.45;

        // 주연감광(limb darkening): 중심은 눈부시게, 가장자리는 짙은 주황빛
        float ndotv = max(dot(normalize(vNormalDir), normalize(vViewDir)), 0.0);
        float limb = pow(ndotv, 0.45);
        col = mix(vec3(1.0, 0.42, 0.06), col, limb);
        col += coreWhite * pow(ndotv, 3.0) * 0.35;

        gl_FragColor = vec4(col * 1.12, 1.0);
      }
    `,
    toneMapped: false,
  });

  const sunSphere = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS, segs, Math.round(segs * 0.7)), sunMat);
  group.add(sunSphere);

  const glowMat = (map: THREE.Texture, opacity = 1) =>
    new THREE.SpriteMaterial({ map, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });

  // 표면 바로 위 백열 코로나 (가장자리를 부드럽게 번지게)
  const innerCorona = new THREE.Sprite(
    glowMat(
      createRadialGlowTexture(256, [
        [0.0, 'rgba(255, 250, 225, 1)'],
        [0.3, 'rgba(255, 232, 150, 0.95)'],
        [0.42, 'rgba(255, 186, 70, 0.6)'],
        [0.62, 'rgba(255, 128, 30, 0.2)'],
        [1.0, 'rgba(0, 0, 0, 0)'],
      ]),
    ),
  );
  innerCorona.scale.setScalar(SUN_RADIUS * 3.3);
  group.add(innerCorona);

  // 천천히 도는 빛줄기(코로나 스트리머) 2겹 — 반대 방향 회전으로 일렁임
  const raysTex = createSunRaysTexture(512, 7);
  const raysA = new THREE.Sprite(glowMat(raysTex, 0.75));
  raysA.scale.setScalar(SUN_RADIUS * 6.4);
  group.add(raysA);
  const raysB = new THREE.Sprite(glowMat(createSunRaysTexture(512, 29), 0.45));
  raysB.scale.setScalar(SUN_RADIUS * 8.6);
  group.add(raysB);

  // 넓은 빛 번짐 (행성 라벨 가독성을 해치지 않는 선)
  const outerCorona = new THREE.Sprite(
    glowMat(
      createRadialGlowTexture(256, [
        [0.0, 'rgba(255, 196, 96, 0.55)'],
        [0.22, 'rgba(255, 150, 50, 0.22)'],
        [0.5, 'rgba(220, 100, 40, 0.07)'],
        [1.0, 'rgba(0, 0, 0, 0)'],
      ]),
    ),
  );
  outerCorona.scale.setScalar(SUN_RADIUS * 11);
  group.add(outerCorona);

  return {
    group,
    update: (elapsedSec: number) => {
      uniforms.uTime.value = elapsedSec;
      sunSphere.rotation.y = elapsedSec * 0.04;
      (raysA.material as THREE.SpriteMaterial).rotation = elapsedSec * 0.025;
      (raysB.material as THREE.SpriteMaterial).rotation = -elapsedSec * 0.016;
      const pulse = 1 + Math.sin(elapsedSec * 0.9) * 0.025;
      innerCorona.scale.setScalar(SUN_RADIUS * 3.3 * pulse);
    },
  };
}

/** 태양 방향을 인지하는 대기 산란(Fresnel) 셰이더 머티리얼 */
function createAtmosphereMaterial(colorHex: string, intensity = 0.85): THREE.ShaderMaterial {
  const col = new THREE.Color(colorHex);
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: col },
      uSunPos: { value: new THREE.Vector3(0, 0, 0) },
      uIntensity: { value: intensity },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uSunPos;
      uniform float uIntensity;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunPos - vWorldPos);

        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.1);
        float sunFacing = smoothstep(-0.22, 0.72, dot(N, L));
        float glow = fresnel * (0.14 + 0.86 * sunFacing) * uIntensity;

        gl_FragColor = vec4(uColor * (1.1 + sunFacing * 0.35), glow);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

export interface CelestialPlanetHandle {
  root: THREE.Group;
  rotator: THREE.Group;
  cloudMesh: THREE.Object3D | null;
}

/**
 * 커스텀 로우폴리 조각 행성 생성 (Blender / The Universim 스타일):
 * - 정점 변위(Vertex Displacement)된 각진 Icosahedron 대륙 + 면별 바이옴 플랫 컬러
 * - 내부 광택 로우폴리 바다 구체
 * - 실제 육지 고도 위에만 정확히 배치되는 미니어처 나무·산봉우리·MiniPoly 도시 타워(야간 불빛)
 * - 떠다니는 로우폴리 뭉게구름 & 소행성 조각 띠(고리 행성) + 태양 방향 대기광 셰이더
 */
export function createCelestialPlanet(
  model: SolarPlanetRenderModel,
  quality: GraphicsQuality,
): CelestialPlanetHandle {
  const root = new THREE.Group();
  const rotator = new THREE.Group();
  const { radius: r, biome, summary } = model;
  const seed = summary.planetSeed;
  const detail = quality === 'mobile' ? 2 : 3;

  // 행성 자전축 기울기
  const axialTilt = ((seed % 22) - 11) * 0.02;
  rotator.rotation.z = axialTilt;
  root.add(rotator);

  const hasOcean =
    biome.archetype === 'terrestrial' ||
    biome.archetype === 'gas_giant' ||
    biome.archetype === 'ice_giant' ||
    biome.archetype === 'silicate';
  const seaLevel = biome.archetype === 'terrestrial' ? 0.5 : biome.archetype === 'ice_giant' ? 0.48 : 0.46;

  // 1. 광택 로우폴리 바다 구체 (대륙 사이로 반짝이는 물결 면)
  if (hasOcean) {
    const oceanMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(r * 0.992, detail),
      new THREE.MeshStandardMaterial({
        color: biome.ocean,
        roughness: 0.34,
        metalness: 0.14,
        flatShading: true,
      }),
    );
    rotator.add(oceanMesh);
  }

  // 2. 버텍스 변위 + 면별 바이옴 컬러를 입힌 커스텀 로우폴리 지형 구체
  const baseGeo = new THREE.IcosahedronGeometry(r, detail);
  const terrainGeo = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
  if (baseGeo !== terrainGeo) baseGeo.dispose();

  const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);

  const colOcean = new THREE.Color(biome.ocean);
  const colSand = new THREE.Color('#ead6a4');
  const colLand = new THREE.Color(biome.land);
  const colForest = new THREE.Color(biome.forest);
  const colMtn = new THREE.Color(biome.mountain);
  const colSnow = new THREE.Color(biome.archetype === 'desert' ? '#f7d5a8' : '#f1f7fc');
  const tmpDir = new THREE.Vector3();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const faceColor = new THREE.Color();

  // 실제 육지 면(대륙)의 중심 방향과 높이를 수집 -> 나무·도시를 정확히 육지 위에만 배치!
  const landAnchors: Array<{ dir: THREE.Vector3; surfaceR: number; elev: number }> = [];

  const sampleElev = (nx: number, ny: number, nz: number): number => {
    const n1 = fbm3D(nx * 2.25, ny * 2.25, nz * 2.25, seed, 4);
    const n2 = fbm3D(nx * 5.1, ny * 5.1, nz * 5.1, seed + 37, 2);
    return n1 * 0.8 + n2 * 0.2;
  };

  const computeDisplacedRadius = (elev: number): number => {
    if (hasOcean) {
      if (elev < seaLevel) {
        return r * (0.935 + (elev / seaLevel) * 0.045);
      }
      const above = (elev - seaLevel) / (1 - seaLevel);
      // 계단식 로우폴리 지형감 (해변 -> 고원 -> 산맥)
      const terraced = above * 0.72 + Math.floor(above * 4) * 0.07;
      return r * (1.005 + terraced * 0.165);
    }
    // 사막/고리형 암석 행성은 전체가 조각된 크레이터·메사 지형
    const centered = (elev - 0.5) * 2.0;
    return r * (1.0 + centered * 0.12);
  };

  // 삼각형(3개 정점) 단위로 변위 + 균일한 플랫 바이옴 색상 부여
  for (let i = 0; i < posAttr.count; i += 3) {
    let avgElev = 0;
    let avgLat = 0;
    const faceRadii: number[] = [];

    for (let k = 0; k < 3; k += 1) {
      const vi = i + k;
      tmpDir.set(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi)).normalize();
      const elev = sampleElev(tmpDir.x, tmpDir.y, tmpDir.z);
      const dispR = computeDisplacedRadius(elev);
      posAttr.setXYZ(vi, tmpDir.x * dispR, tmpDir.y * dispR, tmpDir.z * dispR);
      avgElev += elev;
      avgLat += Math.abs(tmpDir.y);
      faceRadii.push(dispR);
    }

    avgElev /= 3;
    avgLat /= 3;

    // 면별 플랫 셰이딩 바이옴 색상 결정
    if (avgLat > 0.84 && biome.archetype !== 'desert' && biome.archetype !== 'ringed_giant') {
      faceColor.copy(colSnow);
    } else if (hasOcean && avgElev < seaLevel) {
      faceColor.copy(colOcean);
    } else if (hasOcean && avgElev < seaLevel + 0.045) {
      faceColor.copy(biome.archetype === 'ice_giant' ? colSnow : colSand);
    } else if (avgElev < seaLevel + 0.14) {
      faceColor.copy(colLand);
    } else if (avgElev < seaLevel + 0.22) {
      faceColor.copy(colForest);
    } else if (avgElev < seaLevel + 0.3) {
      faceColor.copy(colMtn);
    } else {
      faceColor.copy(colSnow);
    }

    // 면마다 아주 미세한 명도 변주를 주어 로우폴리 보석 같은 질감 강조
    const shadeJitter = 0.94 + hash3(i, 7, 13, seed) * 0.12;
    faceColor.multiplyScalar(shadeJitter);

    for (let k = 0; k < 3; k += 1) {
      const ci = (i + k) * 3;
      colors[ci] = faceColor.r;
      colors[ci + 1] = faceColor.g;
      colors[ci + 2] = faceColor.b;
    }

    // 실제 육지 중 중위도 평지/초원 면을 장식 앵커 후보로 등록
    if ((!hasOcean || avgElev > seaLevel + 0.05) && avgLat < 0.78) {
      vA.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      vB.set(posAttr.getX(i + 1), posAttr.getY(i + 1), posAttr.getZ(i + 1));
      vC.set(posAttr.getX(i + 2), posAttr.getY(i + 2), posAttr.getZ(i + 2));
      const centroid = vA.add(vB).add(vC).multiplyScalar(1 / 3);
      const surfaceR = (faceRadii[0]! + faceRadii[1]! + faceRadii[2]!) / 3;
      landAnchors.push({ dir: centroid.normalize(), surfaceR, elev: avgElev });
    }
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const terrainMesh = new THREE.Mesh(
    terrainGeo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.05,
      flatShading: true,
    }),
  );
  rotator.add(terrainMesh);

  // 3. 실제 육지 앵커 위에만 배치하는 커스텀 로우폴리 숲·크리스탈·MiniPoly 도시 타워(야간 불빛)
  const up = new THREE.Vector3(0, 1, 0);
  if (landAnchors.length > 0) {
    const towerMat = new THREE.MeshStandardMaterial({
      color: '#f2ead8',
      roughness: 0.58,
      flatShading: true,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      color: biome.accent,
      roughness: 0.62,
      flatShading: true,
    });
    const warmLightMat = new THREE.MeshBasicMaterial({ color: '#ffe094' });
    const treeMat = new THREE.MeshStandardMaterial({
      color: biome.forest,
      roughness: 0.82,
      flatShading: true,
    });
    const trunkMat = new THREE.MeshStandardMaterial({
      color: '#7a5c43',
      roughness: 0.88,
      flatShading: true,
    });

    const crystalMat = new THREE.MeshStandardMaterial({
      color: biome.accent,
      emissive: biome.accent,
      emissiveIntensity: 0.25,
      roughness: 0.25,
      flatShading: true,
    });

    // 자연(소나무/크리스탈) 장식 8~14개
    const natureCount = Math.min(quality === 'mobile' ? 7 : 13, landAnchors.length);
    const step = Math.max(1, Math.floor(landAnchors.length / natureCount));
    for (let n = 0; n < natureCount; n += 1) {
      const anchor = landAnchors[(n * step + (seed % step)) % landAnchors.length]!;
      const isCrystal = biome.archetype === 'ice_giant' || biome.archetype === 'silicate';
      if (isCrystal) {
        const ch = r * (0.1 + hash3(n, 5, 2, seed) * 0.07);
        const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(r * 0.045, 0), crystalMat);
        crystal.scale.set(0.8, ch / (r * 0.045), 0.8);
        crystal.position.copy(anchor.dir).multiplyScalar(anchor.surfaceR + ch * 0.32);
        crystal.quaternion.setFromUnitVectors(up, anchor.dir);
        rotator.add(crystal);
      } else {
        const th = r * (0.095 + hash3(n, 3, 9, seed) * 0.055);
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.012, r * 0.018, th * 0.35, 5), trunkMat);
        trunk.position.copy(anchor.dir).multiplyScalar(anchor.surfaceR + th * 0.14);
        trunk.quaternion.setFromUnitVectors(up, anchor.dir);
        rotator.add(trunk);

        const crown = new THREE.Mesh(new THREE.ConeGeometry(r * 0.05, th, 5), treeMat);
        crown.position.copy(anchor.dir).multiplyScalar(anchor.surfaceR + th * 0.68);
        crown.quaternion.setFromUnitVectors(up, anchor.dir);
        rotator.add(crown);
      }
    }

    // MiniPoly 문명 클러스터 (프로젝트 파일 규모 civilizationTier에 비례)
    const civClusters =
      model.civilizationTier === 0
        ? 0
        : model.civilizationTier === 1
          ? 2
          : model.civilizationTier === 2
            ? 4
            : 6;

    const civStep = Math.max(1, Math.floor(landAnchors.length / Math.max(1, civClusters)));
    for (let c = 0; c < civClusters; c += 1) {
      const anchor = landAnchors[(c * civStep + 3) % landAnchors.length]!;
      const bW = r * (0.055 + (c % 2) * 0.018);
      const bH = r * (0.09 + hash3(c, 11, 17, seed) * 0.08);
      const tower = new THREE.Mesh(new THREE.BoxGeometry(bW, bH, bW), towerMat);
      tower.position.copy(anchor.dir).multiplyScalar(anchor.surfaceR + bH * 0.44);
      tower.quaternion.setFromUnitVectors(up, anchor.dir);
      rotator.add(tower);

      const roof = new THREE.Mesh(new THREE.ConeGeometry(bW * 0.8, bH * 0.36, 4), roofMat);
      roof.position.copy(anchor.dir).multiplyScalar(anchor.surfaceR + bH * 1.04);
      roof.quaternion.setFromUnitVectors(up, anchor.dir);
      rotator.add(roof);

      // 밤 쪽에서도 은은히 빛나는 따뜻한 도시 창문 불빛
      const lightBand = new THREE.Mesh(new THREE.BoxGeometry(bW * 1.04, bH * 0.18, bW * 1.04), warmLightMat);
      lightBand.position.copy(anchor.dir).multiplyScalar(anchor.surfaceR + bH * 0.62);
      lightBand.quaternion.setFromUnitVectors(up, anchor.dir);
      rotator.add(lightBand);
    }
  }

  // 4. 행성 위를 천천히 도는 각진 로우폴리 뭉게구름
  let cloudMesh: THREE.Group | null = null;
  if (biome.hasClouds) {
    cloudMesh = new THREE.Group();
    const cloudMat = new THREE.MeshStandardMaterial({
      color: '#f8fbff',
      roughness: 0.9,
      flatShading: true,
      transparent: true,
      opacity: 0.86,
    });
    const puffGeo = new THREE.IcosahedronGeometry(r * 0.085, 0);
    const cloudCount = quality === 'mobile' ? 4 : 6;

    for (let i = 0; i < cloudCount; i += 1) {
      const theta = (i / cloudCount) * Math.PI * 2 + hash3(i, 2, 7, seed) * 0.8;
      const lat = (hash3(i, 4, 11, seed) - 0.5) * 1.1;
      const dir = new THREE.Vector3(
        Math.cos(lat) * Math.cos(theta),
        Math.sin(lat),
        Math.cos(lat) * Math.sin(theta),
      ).normalize();

      const cluster = new THREE.Group();
      for (let p = 0; p < 3; p += 1) {
        const puff = new THREE.Mesh(puffGeo, cloudMat);
        puff.scale.set(1.2 - p * 0.15, 0.55, 0.85);
        puff.position.set((p - 1) * r * 0.085, (p % 2) * r * 0.02, 0);
        cluster.add(puff);
      }
      cluster.position.copy(dir).multiplyScalar(r * 1.24);
      cluster.quaternion.setFromUnitVectors(up, dir);
      cloudMesh.add(cluster);
    }
    rotator.add(cloudMesh);
  }

  // 5. 태양 방향 인지 대기 산란 림 셰이더 (우주 배경과 고급스럽게 조화)
  const atmoMesh = new THREE.Mesh(
    new THREE.SphereGeometry(r * 1.15, quality === 'mobile' ? 20 : 32, quality === 'mobile' ? 14 : 22),
    createAtmosphereMaterial(biome.atmosphere, 0.65),
  );
  root.add(atmoMesh);

  // 6. 로우폴리 행성 고리 (은은한 반투명 링 + 각진 소행성/얼음 조각 띠 InstancedMesh)
  if (biome.hasRing) {
    const ringPivot = new THREE.Group();
    ringPivot.rotation.x = 0.34;
    ringPivot.rotation.z = 0.22;
    root.add(ringPivot);

    const innerR = r * 1.42;
    const outerR = biome.archetype === 'ringed_giant' ? r * 2.18 : r * 1.78;
    const ringBand = new THREE.Mesh(
      new THREE.RingGeometry(innerR, outerR, 48),
      new THREE.MeshBasicMaterial({
        color: biome.ringColor ?? '#ebd09e',
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ringBand.rotation.x = Math.PI / 2;
    ringPivot.add(ringBand);

    // 각진 소행성·얼음 조각 48개를 InstancedMesh 1드로우콜로 배치
    const rockCount = quality === 'mobile' ? 28 : 48;
    const rockGeo = new THREE.DodecahedronGeometry(r * 0.048, 0);
    const rockMat = new THREE.MeshStandardMaterial({
      color: biome.ringColor ?? '#ebd09e',
      roughness: 0.72,
      flatShading: true,
    });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < rockCount; i += 1) {
      const a = (i / rockCount) * Math.PI * 2 + hash3(i, 1, 3, seed) * 0.15;
      const rr = innerR + hash3(i, 2, 5, seed) * (outerR - innerR);
      const ry = (hash3(i, 3, 7, seed) - 0.5) * r * 0.12;
      const sc = 0.55 + hash3(i, 4, 9, seed) * 1.15;
      dummy.position.set(Math.cos(a) * rr, ry, Math.sin(a) * rr);
      dummy.rotation.set(a, a * 1.7, a * 0.5);
      dummy.scale.set(sc, sc * 0.75, sc);
      dummy.updateMatrix();
      rocks.setMatrixAt(i, dummy.matrix);
    }
    rocks.instanceMatrix.needsUpdate = true;
    ringPivot.add(rocks);
  }

  // 정적 장식(나무·도시·구름 조각)을 재질별로 병합 → 행성당 드로우콜 약 60 → 10 (외형 동일)
  mergeStaticDescendants(rotator, cloudMesh ? new Set([cloudMesh]) : undefined);
  if (cloudMesh) mergeStaticDescendants(cloudMesh);
  return { root, rotator, cloudMesh };
}

/**
 * 4. 외부 서비스 인공위성 (금박/티타늄 본체 + 양쪽 태양광 패널 + 파라볼라 안테나 + 카테고리 비콘)
 */
export function createSpaceSatelliteMesh(color: string, isGroup: boolean): THREE.Group {
  const g = new THREE.Group();
  const s = isGroup ? 0.7 : 0.54;

  const goldFoilMat = new THREE.MeshStandardMaterial({
    color: '#d8b46a',
    roughness: 0.34,
    metalness: 0.72,
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.38,
    metalness: 0.65,
  });
  const solarPanelMat = new THREE.MeshStandardMaterial({
    color: '#17376b',
    emissive: '#0c234d',
    emissiveIntensity: 0.35,
    roughness: 0.28,
    metalness: 0.55,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.95,
    roughness: 0.25,
  });

  // 본체 버스
  const bus = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * s, 0.2 * s, 0.36 * s, 8), goldFoilMat);
  g.add(bus);

  // 상단 파라볼라 안테나 접시
  const dish = new THREE.Mesh(
    new THREE.ConeGeometry(0.16 * s, 0.1 * s, 12, 1, true),
    titaniumMat,
  );
  dish.position.y = 0.25 * s;
  dish.rotation.x = Math.PI;
  g.add(dish);

  // 카테고리 상태 비콘 LED
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.065 * s, 10, 8), beaconMat);
  beacon.position.y = 0.31 * s;
  g.add(beacon);

  // 태양광 패널 지지대 + 양쪽 날개
  const strut = new THREE.Mesh(new THREE.BoxGeometry(1.55 * s, 0.03 * s, 0.03 * s), titaniumMat);
  g.add(strut);

  const leftWing = new THREE.Mesh(new THREE.BoxGeometry(0.58 * s, 0.025 * s, 0.28 * s), solarPanelMat);
  leftWing.position.x = -0.52 * s;
  g.add(leftWing);

  const rightWing = new THREE.Mesh(new THREE.BoxGeometry(0.58 * s, 0.025 * s, 0.28 * s), solarPanelMat);
  rightWing.position.x = 0.52 * s;
  g.add(rightWing);

  // 패널 테두리 액센트(카테고리 식별 용이)
  const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.58 * s, 0.03 * s, 0.025 * s), beaconMat);
  trimL.position.set(-0.52 * s, 0, 0.14 * s);
  g.add(trimL);

  const trimR = new THREE.Mesh(new THREE.BoxGeometry(0.58 * s, 0.03 * s, 0.025 * s), beaconMat);
  trimR.position.set(0.52 * s, 0, 0.14 * s);
  g.add(trimR);

  return g;
}

/** 씬 트리 전체의 Geometry, Material, CanvasTexture 안전 해제 */
export function disposeCelestialTree(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if ('geometry' in child && child.geometry instanceof THREE.BufferGeometry) {
      child.geometry.dispose();
    }
    if ('material' in child) {
      const mats = Array.isArray(child.material)
        ? (child.material as THREE.Material[])
        : [child.material as THREE.Material];
      for (const m of mats) {
        if (!m) continue;
        const anyMat = m as unknown as Record<string, unknown>;
        for (const key of ['map', 'bumpMap', 'roughnessMap', 'alphaMap']) {
          const tex = anyMat[key];
          if (tex instanceof THREE.Texture) {
            tex.dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

/**
 * parent 하위의 정적 Mesh를 재질별로 하나의 지오메트리로 병합한다 (parent 로컬 좌표 기준).
 * 같은 재질의 Mesh가 2개 이상일 때만 병합하며, exclude 하위 트리(독립 회전 구름 등)는 건드리지 않는다.
 */
function mergeStaticDescendants(parent: THREE.Object3D, exclude?: Set<THREE.Object3D>): void {
  parent.updateMatrixWorld(true);
  const inv = parent.matrixWorld.clone().invert();
  const byMat = new Map<THREE.Material, THREE.Mesh[]>();
  const visit = (obj: THREE.Object3D) => {
    for (const child of obj.children) {
      if (exclude?.has(child)) continue;
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material) && !(mesh as unknown as THREE.InstancedMesh).isInstancedMesh) {
        const list = byMat.get(mesh.material) ?? [];
        list.push(mesh);
        byMat.set(mesh.material, list);
      }
      visit(child);
    }
  };
  visit(parent);
  for (const [mat, meshes] of byMat) {
    if (meshes.length < 2) continue;
    const geos = meshes.map((m) => {
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(inv.clone().multiply(m.matrixWorld));
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
      return g;
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const disposed = new Set<THREE.BufferGeometry>();
    for (const m of meshes) {
      m.parent?.remove(m);
      if (!disposed.has(m.geometry)) {
        m.geometry.dispose();
        disposed.add(m.geometry);
      }
    }
    const mergedMesh = new THREE.Mesh(merged, mat);
    mergedMesh.castShadow = meshes[0]!.castShadow;
    mergedMesh.receiveShadow = meshes[0]!.receiveShadow;
    parent.add(mergedMesh);
  }
}
