import * as THREE from 'three';
import {
  computeTimeOfDay,
  getSceneDayPhase,
  resolveWorldBiomeTheme,
  type TimeOfDayState,
} from '../code-world/world-environment';

export function createSceneLighting(
  scene: THREE.Scene,
  hemi: THREE.HemisphereLight,
  ambient: THREE.AmbientLight,
  sun: THREE.DirectionalLight,
): (frameTime: number) => TimeOfDayState {
  const theme = {
    ...resolveWorldBiomeTheme(),
    skyHorizon: '#cfe8f3',
    skyZenith: '#3f8fdc',
    hemiSky: `#${hemi.color.getHexString()}`,
    hemiGround: `#${hemi.groundColor.getHexString()}`,
    hemiIntensity: hemi.intensity,
    sunColor: `#${sun.color.getHexString()}`,
    sunIntensity: sun.intensity,
  };
  const sunlightDistance = sun.position.length();
  const ambientColor = ambient.color.clone();
  const ambientIntensity = ambient.intensity;
  // 세계지도 · 사무실도 Code World 시간 조절(자동/낮/노을/밤) 설정을 그대로 따른다
  let state = computeTimeOfDay(getSceneDayPhase(), theme);
  let lastFrame = -Infinity;

  return (frameTime) => {
    if (frameTime - lastFrame < 80) return state;
    lastFrame = frameTime;
    state = computeTimeOfDay(getSceneDayPhase(), theme);
    if (scene.background instanceof THREE.Color) scene.background.copy(state.skyHorizon);
    hemi.color.copy(state.hemiSky);
    hemi.groundColor.copy(state.hemiGround);
    hemi.intensity = state.hemiIntensity;
    ambient.color.copy(ambientColor).lerp(state.ambientTint, state.night * 0.35);
    ambient.intensity = THREE.MathUtils.lerp(ambientIntensity, 0.32, state.night);
    sun.color.copy(state.keyColor);
    sun.position.copy(state.keyDir).multiplyScalar(sunlightDistance);
    sun.intensity = theme.sunIntensity * THREE.MathUtils.smoothstep(state.sunDir.y, -0.03, 0.22) + 0.45 * state.night;
    return state;
  };
}
