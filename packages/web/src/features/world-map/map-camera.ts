import type { Vector3 } from 'three';

interface CameraGoals {
  camTargetGoal: Vector3 | null;
  camPosGoal: Vector3 | null;
}

export function advanceMapCamera(target: Vector3, position: Vector3, goals: CameraGoals, delta: number): boolean {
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
