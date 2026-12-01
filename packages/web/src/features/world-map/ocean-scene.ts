import * as THREE from 'three';
import type { TimeOfDayState } from '../code-world/world-environment';
import { SEA_LEVEL } from './map-layout';

/**
 * 수평선까지 이어지는 열린 바다 + 하늘.
 * - 바다: 셰이더로 그린 양식화된 물결 (섬 주변은 맑은 청록, 멀어질수록 깊은 남색),
 *   잔물결 하이라이트 · 햇빛 반짝임, 수평선은 하늘색으로 녹아든다.
 * - 하늘: 그라데이션 돔 + 해 주변 빛무리
 */

export const HORIZON_COLOR = new THREE.Color('#cfe8f3');
const ZENITH_COLOR = new THREE.Color('#3f8fdc');
export const SUN_DIR = new THREE.Vector3(-0.55, 0.62, 0.38).normalize();

const oceanVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const oceanFragment = /* glsl */ `
  uniform float uTime;
  uniform float uInner;
  uniform float uOuter;
  uniform vec3 uShallow;
  uniform vec3 uMid;
  uniform vec3 uDeep;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uWaterTint;
  uniform vec3 uLightColor;
  uniform float uLightStrength;
  uniform float uFogNear;
  uniform float uFogFar;
  varying vec3 vWorld;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  // 물결 높이장 (여러 방향 사인 + 잡음)
  float waves(vec2 p, float t) {
    float h = 0.0;
    h += sin(dot(p, vec2(0.21, 0.13)) + t * 0.9) * 0.5;
    h += sin(dot(p, vec2(-0.17, 0.29)) + t * 1.15) * 0.35;
    h += sin(dot(p, vec2(0.37, -0.11)) - t * 1.4) * 0.2;
    h += (noise(p * 0.35 + t * 0.12) - 0.5) * 0.6;
    return h;
  }

  void main() {
    vec2 p = vWorld.xz;
    float t = uTime;
    float d = length(p);

    // 섬 지대(가운데)는 맑은 청록 → 바깥은 깊은 남색
    float depthK = smoothstep(uInner, uOuter, d);
    vec3 col = mix(uShallow, uMid, smoothstep(uInner * 0.35, uInner, d));
    col = mix(col, uDeep, depthK);

    // 높이장 기울기로 근사 법선 → 햇빛 반짝임 · 명암
    float e = 0.35;
    float h = waves(p, t);
    float hx = waves(p + vec2(e, 0.0), t) - h;
    float hz = waves(p + vec2(0.0, e), t) - h;
    vec3 n = normalize(vec3(-hx * 0.9, 1.0, -hz * 0.9));
    vec3 viewDir = normalize(cameraPosition - vWorld);
    float diff = clamp(dot(n, uSunDir), 0.0, 1.0);
    col *= 0.86 + diff * 0.2;

    // 잔물결 하이라이트 (양식화된 흰 물결 무늬)
    // 가는 물결선: 잡음 등고선의 얇은 띠만 하얗게
    float rn = noise(p * 1.1 + vec2(t * 0.22, -t * 0.15)) + 0.5 * noise(p * 2.3 - vec2(t * 0.18, t * 0.26));
    float band = abs(fract(rn * 2.2) - 0.5);
    float streak = (1.0 - smoothstep(0.0, 0.045, band)) * smoothstep(0.55, 0.95, rn);
    col = mix(col, vec3(1.0), streak * mix(0.4, 0.18, depthK));
    // 아주 옅은 큰 물빛 얼룩 (밝은 곳 · 어두운 곳)
    col *= 0.94 + noise(p * 0.08 + t * 0.02) * 0.12;

    // 햇빛 반짝임
    vec3 hv = normalize(uSunDir + viewDir);
    float spec = pow(max(dot(n, hv), 0.0), 140.0);
    col = col * uWaterTint + uLightColor * spec * uLightStrength;

    // 프레넬: 비스듬히 볼수록 하늘이 비친다
    float fres = pow(1.0 - max(dot(viewDir, vec3(0.0, 1.0, 0.0)), 0.0), 4.0);
    col = mix(col, uHorizon, fres * 0.45);

    // 수평선으로 녹아드는 거리 안개
    float dist = length(cameraPosition - vWorld);
    float fog = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, uHorizon, fog);

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);
    vec4 p = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }
`;

const skyFragment = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uNight;
  varying vec3 vDir;
  void main() {
    vec3 dir = normalize(vDir);
    float y = clamp(dir.y, -0.2, 1.0);
    vec3 col = mix(uHorizon, uZenith, pow(max(y, 0.0), 0.55));
    float sun = max(dot(dir, uSunDir), 0.0);
    float sunlight = smoothstep(-0.1, 0.06, uSunDir.y);
    col += vec3(1.0, 0.92, 0.75) * (pow(sun, 18.0) * 0.35 + pow(sun, 600.0) * 1.2) * sunlight;
    float moon = max(dot(dir, uMoonDir), 0.0);
    col += vec3(0.55, 0.68, 1.0) * (pow(moon, 32.0) * 0.10 + pow(moon, 950.0) * 0.85) * uNight;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

export interface OceanScene {
  root: THREE.Group;
  update: (elapsed: number, camera: THREE.Camera, light: TimeOfDayState) => void;
}

/** @param extent 섬이 놓인 반경 */
export function buildOceanScene(extent: number, quality: 'high' | 'mobile'): OceanScene {
  const root = new THREE.Group();
  root.name = 'open-ocean';

  const size = Math.max(900, extent * 40);
  const ocean = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size, 1, 1),
    new THREE.ShaderMaterial({
      vertexShader: oceanVertex,
      fragmentShader: oceanFragment,
      uniforms: {
        uTime: { value: 0 },
        uInner: { value: extent * 1.05 },
        uOuter: { value: extent * 2.6 },
        uShallow: { value: new THREE.Color('#41c6d3') },
        uMid: { value: new THREE.Color('#1f9fc4') },
        uDeep: { value: new THREE.Color('#145a96') },
        uHorizon: { value: HORIZON_COLOR.clone() },
        uSunDir: { value: SUN_DIR.clone() },
        uWaterTint: { value: new THREE.Color('#ffffff') },
        uLightColor: { value: new THREE.Color('#fff5d9') },
        uLightStrength: { value: 0.9 },
        uFogNear: { value: extent * 5 },
        uFogFar: { value: extent * 13 },
      },
    }),
  );
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = SEA_LEVEL - 0.02;
  ocean.frustumCulled = false;
  root.add(ocean);

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(size * 0.45, 32, 16),
    new THREE.ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: ZENITH_COLOR.clone() },
        uHorizon: { value: HORIZON_COLOR.clone() },
        uSunDir: { value: SUN_DIR.clone() },
        uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
        uNight: { value: 0 },
      },
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  root.add(sky);

  const uniforms = ocean.material.uniforms;
  const skyUniforms = sky.material.uniforms;
  const twilightZenith = new THREE.Color('#50659a');
  const nightZenith = new THREE.Color('#0a142f');
  const twilightWater = new THREE.Color('#d6a9a4');
  const nightWater = new THREE.Color('#374871');
  let previousLight: TimeOfDayState | undefined;
  return {
    root,
    update: (elapsed, camera, light) => {
      if (light !== previousLight) {
        previousLight = light;
        uniforms.uHorizon!.value.copy(light.skyHorizon);
        uniforms.uSunDir!.value.copy(light.keyDir);
        uniforms.uLightColor!.value.copy(light.keyColor);
        uniforms.uLightStrength!.value = 0.9 * THREE.MathUtils.smoothstep(light.sunDir.y, -0.03, 0.22) + 0.25 * light.night;
        uniforms.uWaterTint!.value.set('#ffffff').lerp(twilightWater, light.dusk * 0.65).lerp(nightWater, light.night);
        skyUniforms.uHorizon!.value.copy(light.skyHorizon);
        skyUniforms.uZenith!.value.copy(ZENITH_COLOR).lerp(twilightZenith, light.dusk).lerp(nightZenith, light.night);
        skyUniforms.uSunDir!.value.copy(light.sunDir);
        skyUniforms.uMoonDir!.value.copy(light.moonDir);
        skyUniforms.uNight!.value = light.night;
      }
      uniforms.uTime!.value = elapsed;
      // 안개는 카메라가 멀어지면 같이 물러나 섬을 덮지 않게 (수평선만 흐리게)
      const camDist = camera.position.length();
      uniforms.uFogNear!.value = Math.max(extent * 5, camDist * 1.6);
      uniforms.uFogFar!.value = Math.max(extent * 13, camDist * 4.5);
      sky.position.copy(camera.position);
    },
  };
}
