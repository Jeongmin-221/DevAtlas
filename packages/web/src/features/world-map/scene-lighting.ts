import * as THREE from 'three';
import {
  computeTimeOfDay,
  getSharedDayPhase,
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
  let state = computeTimeOfDay(getSharedDayPhase(), theme);
  let lastFrame = -Infinity;

  return (frameTime) => {
    if (frameTime - lastFrame < 80) return state;
    lastFrame = frameTime;
    state = computeTimeOfDay(getSharedDayPhase(), theme);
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
