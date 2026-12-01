import * as THREE from 'three';
import type { WorldMapLayout } from '../world-map/map-layout';

const SEGMENTS = 16;

export function buildContinentHorizon(
  layout: WorldMapLayout,
  homeSlug: string,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  seaLevel: number,
): THREE.Mesh | null {
  const home = layout.continents.find((continent) => continent.model.summary.project.slug === homeSlug);
  if (!home) return null;
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerZ = (bounds.minZ + bounds.maxZ) / 2;
  const localRadius = Math.hypot(bounds.maxX - centerX, bounds.maxZ - centerZ);
  const others = layout.continents.filter((continent) => continent !== home);
  if (!others.length) return null;
  const furthest = Math.max(...others.map((continent) => Math.hypot(continent.centerX - home.centerX, continent.centerZ - home.centerZ)));
  const scale = Math.min(1800 / furthest, Math.max(28, localRadius / (home.radius + 2) * 1.5));
  const vertices: number[] = [];
  const colors: number[] = [];
  const push = (point: number[], color: THREE.Color) => {
    vertices.push(...point);
    colors.push(color.r, color.g, color.b);
  };
  for (const continent of others) {
    const dx = continent.centerX - home.centerX;
    const dz = continent.centerZ - home.centerZ;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.001) continue;
    const offset = Math.max(distance * scale, localRadius + 140);
    const footprint = Math.min(scale * 0.64, (offset - localRadius - 70) / continent.radius);
    const x = centerX + dx * offset / distance;
    const z = centerZ + dz * offset / distance;
    // World-map cells determine each silhouette's width, orientation and ridge profile.
    const edges = Array.from({ length: SEGMENTS }, (_, i) => {
      const angle = i * Math.PI * 2 / SEGMENTS;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const reach = Math.max(...continent.land.map((tile) => (tile.x - continent.centerX) * cos + (tile.z - continent.centerZ) * sin));
      return [x + cos * reach * footprint, seaLevel + 0.4, z + sin * reach * footprint];
    });
    const shore = new THREE.Color('#718790').lerp(new THREE.Color(continent.model.biome.land), 0.42);
    const ridge = shore.clone().multiplyScalar(0.73);
    const peak = [x, seaLevel + Math.max(6, Math.min(55, continent.radius * footprint * (0.16 + continent.maxElevation * 0.05))), z];
    for (let i = 0; i < edges.length; i += 1) {
      push(edges[i]!, shore);
      push(peak, ridge);
      push(edges[(i + 1) % edges.length]!, shore);
    }
  }
  if (!vertices.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const silhouette = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, side: THREE.DoubleSide,
  }));
  silhouette.name = 'world-map-horizon';
  return silhouette;
}
