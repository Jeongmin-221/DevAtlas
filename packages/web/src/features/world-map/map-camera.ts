import { MathUtils, Spherical, type Vector3 } from 'three';

interface CameraGoals {
  camTargetGoal: Vector3 | null;
  camPosGoal: Vector3 | null;
  restoreOrbit?: Vector3 | null;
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
