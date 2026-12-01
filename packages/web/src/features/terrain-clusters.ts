export const SQUARE_NEIGHBORS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1],
] as const;

/** Reject a placement if it would grow or join same-kind groups beyond three cells. */
export function createTerrainClusterLimiter(neighbors: ReadonlyArray<readonly [number, number]>) {
  const placed = new Map<string, string>();
  return (x: number, z: number, kind: string): boolean => {
    const key = `${x},${z}`;
    if (placed.has(key)) return false;
    const queue: Array<[number, number]> = [[x, z]];
    const connected = new Set([key]);
    for (const [cx, cz] of queue) {
      for (const [dx, dz] of neighbors) {
        const nx = cx + dx;
        const nz = cz + dz;
        const neighbor = `${nx},${nz}`;
        if (connected.has(neighbor) || placed.get(neighbor) !== kind) continue;
        if (connected.size === 3) return false;
        connected.add(neighbor);
        queue.push([nx, nz]);
      }
    }
    placed.set(key, kind);
    return true;
  };
}
