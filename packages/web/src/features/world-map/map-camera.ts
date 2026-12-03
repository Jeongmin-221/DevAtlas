import { MathUtils, Spherical, type Vector3 } from 'three';

export interface MapPanBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface CameraGoals {
  camTargetGoal: Vector3 | null;
  camPosGoal: Vector3 | null;
  restoreOrbit?: Vector3 | null;
}

/**
 * 분석 모드에서 대륙이 화면 안에 잘 보이도록 시점 중심(target)의 상하좌우 이동 범위를 계산한다.
 * 데스크톱 우측 패널·모바일 하단 시트 쪽은 대륙 끝부분이 패널에 가리지 않도록 여유를 조금 더 둔다.
 */
export function computeAnalysisPanBounds(
  points: ReadonlyArray<{ x: number; z: number }>,
  fallback: { x: number; z: number; radius: number },
  options: { isMobile?: boolean } = {},
): MapPanBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  if (!Number.isFinite(minX)) {
    const r = Math.max(1.2, fallback.radius);
    minX = fallback.x - r;
    maxX = fallback.x + r;
    minZ = fallback.z - r;
    maxZ = fallback.z + r;
  }
  const span = Math.max(maxX - minX, maxZ - minZ, fallback.radius * 2, 2);
  const margin = Math.min(1.0, Math.max(0.35, span * 0.08));
  const rightMargin = options.isMobile ? margin : Math.min(2.4, Math.max(0.9, span * 0.2));
  const bottomMargin = options.isMobile ? Math.min(2.2, Math.max(0.8, span * 0.18)) : margin;
  return {
    minX: minX - margin,
    maxX: maxX + rightMargin,
    minZ: minZ - margin,
    maxZ: maxZ + bottomMargin,
  };
}

/** 시점 중심(target)을 지정된 XZ 범위 안으로 제한하고, 카메라도 같은 만큼 평행 이동해 시점 각도를 유지한다. */
export function clampTargetToPanBounds(target: Vector3, position: Vector3, bounds: MapPanBounds): boolean {
  const nx = MathUtils.clamp(target.x, bounds.minX, bounds.maxX);
  const nz = MathUtils.clamp(target.z, bounds.minZ, bounds.maxZ);
  if (nx === target.x && nz === target.z) return false;
  position.x += nx - target.x;
  position.z += nz - target.z;
  target.x = nx;
  target.z = nz;
  return true;
}

export function advanceMapCamera(target: Vector3, position: Vector3, goals: CameraGoals, delta: number): boolean {
  if (goals.restoreOrbit) {
    // Turn around the current target at a fixed distance before the zoom-out phase.
    const orbit = new Spherical().setFromVector3(position.clone().sub(target));
    const desired = new Spherical().setFromVector3(goals.restoreOrbit);
    const theta = MathUtils.euclideanModulo(desired.theta - orbit.theta + Math.PI, Math.PI * 2) - Math.PI;
    const phi = desired.phi - orbit.phi;
    if (Math.abs(theta) < 0.015 && Math.abs(phi) < 0.015) {
      orbit.theta = desired.theta;
      orbit.phi = desired.phi;
      goals.restoreOrbit = null;
    } else {
      const fraction = 1 - Math.pow(0.8, delta * 60);
      orbit.theta += theta * fraction;
      orbit.phi += phi * fraction;
    }
    position.setFromSpherical(orbit).add(target);
    return true;
  }

  if (!goals.camTargetGoal && !goals.camPosGoal) return false;

  // Apply one fraction to both vectors so a pan preserves position minus target.
  const fraction = 1 - Math.pow(0.925, delta * 60);
  if (goals.camTargetGoal) target.lerp(goals.camTargetGoal, fraction);
  if (goals.camPosGoal) position.lerp(goals.camPosGoal, fraction);
  const arrived = (!goals.camTargetGoal || target.distanceToSquared(goals.camTargetGoal) < 0.0025)
    && (!goals.camPosGoal || position.distanceToSquared(goals.camPosGoal) < 0.0025);
  if (arrived) {
    if (goals.camTargetGoal) target.copy(goals.camTargetGoal);
    if (goals.camPosGoal) position.copy(goals.camPosGoal);
    goals.camTargetGoal = null;
    goals.camPosGoal = null;
  }
  return true;
}
