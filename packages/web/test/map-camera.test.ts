import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { advanceMapCamera } from '../src/features/world-map/map-camera.js';

it('preserves the map camera angle even when sidebar pans are interrupted or frame times vary', () => {
  const target = new Vector3(2, 1, 4);
  const offset = new Vector3(0, 12, 10);
  const position = target.clone().add(offset);
  const destination = new Vector3(14, 3, -5);
  const goals = { camTargetGoal: destination.clone() as Vector3 | null, camPosGoal: destination.clone().add(offset) as Vector3 | null };

  for (const delta of [0.016, 0.032, 0.008]) {
    expect(advanceMapCamera(target, position, goals, delta)).toBe(true);
    expect(position.clone().sub(target).distanceTo(offset)).toBeLessThan(1e-10);
  }

  goals.camTargetGoal = destination.clone().multiplyScalar(-1);
  goals.camPosGoal = goals.camTargetGoal.clone().add(offset);
  for (let frame = 0; frame < 200 && goals.camTargetGoal; frame++) {
    advanceMapCamera(target, position, goals, 1 / 60);
    expect(position.clone().sub(target).distanceTo(offset)).toBeLessThan(1e-10);
  }
  expect(advanceMapCamera(target, position, goals, 1 / 60)).toBe(false);
  expect(target.toArray()).toEqual(destination.clone().negate().toArray());
});
