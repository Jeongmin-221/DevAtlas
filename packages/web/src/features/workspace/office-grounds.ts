import * as THREE from 'three';
import { cloneProp, loadMapAssets, type MapAssetPack, type PropName } from '../world-map/map-assets';
import { OFFICE } from './office-scene';

/**
 * 사무실 바깥: 본부 섬의 잔디 마당 · 모래사장 · 산책로 · 부두.
 * 섬 둘레는 세계지도와 같은 바다 셰이더(OfficeView에서 붙인다)가 감싼다.
 * 소품: 세계지도 에셋(Kenney Pirate · Watercraft · City Kit, CC0)
 */

export const LAWN_Y = -0.02;
export const BEACH_Y = -0.42;
export const SEA_Y = -0.7;

function blobShape(rx: number, rz: number, seed: number, wobble: number): THREE.Shape {
  const shape = new THREE.Shape();
  const n = 72;
  for (let i = 0; i <= n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + Math.sin(a * 3 + seed) * wobble + Math.sin(a * 5 + seed * 2.1) * wobble * 0.6 + Math.cos(a * 2 + seed * 0.7) * wobble * 0.5;
    const x = Math.cos(a) * rx * k;
    const y = Math.sin(a) * rz * k;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  return shape;
}

/** 윗면이 y=top인 두께 있는 땅 (윗면 · 옆면 재질 분리) */
function slab(shape: THREE.Shape, depth: number, top: number, topColor: string, sideColor: string): THREE.Mesh {
  const geom = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.12, bevelSegments: 2, curveSegments: 4 });
  geom.rotateX(Math.PI / 2);
  const mesh = new THREE.Mesh(geom, [
    new THREE.MeshStandardMaterial({ color: topColor, roughness: 0.95 }),
    new THREE.MeshStandardMaterial({ color: sideColor, roughness: 0.95 }),
  ]);
  mesh.position.y = top;
  mesh.receiveShadow = true;
  return mesh;
}

/** 모델을 원하는 높이(m)로 맞춘 바닥 중심 복제본 */
function sized(pack: MapAssetPack, name: PropName, height: number): THREE.Group | null {
  const o = cloneProp(pack, name);
  if (!o) return null;
  const box = new THREE.Box3().setFromObject(o);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const s = height / Math.max(size.y, 0.001);
  o.position.set(-center.x * s, -box.min.y * s, -center.z * s);
  o.scale.setScalar(s);
  const holder = new THREE.Group();
  holder.add(o);
  return holder;
}

export function buildOfficeGrounds(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'office-grounds';
  const { halfX, halfZ } = OFFICE;

  // 잔디 마당 (사무실보다 넉넉히) → 모래사장
  const lawn = slab(blobShape(halfX + 4.2, halfZ + 4.4, 1.3, 0.06), 0.4, LAWN_Y - 0.15, '#8fc873', '#8a6a48');
  root.add(lawn);
  const beach = slab(blobShape(halfX + 7.5, halfZ + 7.2, 2.7, 0.08), 0.5, BEACH_Y, '#efd9a7', '#c8ad7a');
  root.add(beach);

  // 정문(앞쪽 열린 면)에서 부두까지 디딤돌 길
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#d8d2c6', roughness: 0.85 });
  for (let i = 0; i < 9; i += 1) {
    const z = halfZ + 0.9 + i * 0.95;
    const y = i < 4 ? LAWN_Y - 0.12 : BEACH_Y + 0.04;
    const stone = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.6), stoneMat);
    stone.position.set(1.2 + Math.sin(i * 0.9) * 0.3, y, z);
    stone.receiveShadow = true;
    root.add(stone);
  }

  // 꽃밭 (정문 양옆)
  const flowerColors = ['#f472b6', '#facc15', '#fb923c', '#a78bfa', '#f87171'];
  for (const side of [-1, 1]) {
    const bed = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.25, 0.8), new THREE.MeshStandardMaterial({ color: '#7b5a3c', roughness: 0.9 }));
    bed.position.set(side * 4.4, LAWN_Y - 0.05, halfZ + 1.2);
    root.add(bed);
    for (let i = 0; i < 14; i += 1) {
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), new THREE.MeshStandardMaterial({ color: flowerColors[i % flowerColors.length], roughness: 0.6 }));
      f.position.set(side * 4.4 - 1.4 + (i % 7) * 0.47, LAWN_Y + 0.15, halfZ + 1.0 + Math.floor(i / 7) * 0.4);
      f.castShadow = true;
      root.add(f);
    }
  }

  void loadMapAssets().then((pack) => {
    const put = (name: PropName, h: number, x: number, y: number, z: number, rotY = 0) => {
      const o = sized(pack, name, h);
      if (!o) return null;
      o.position.set(x, y, z);
      o.rotation.y = rotY;
      o.traverse((c) => {
        const m = c as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
      root.add(o);
      return o;
    };
    // 마당 나무 (사무실 옆 · 뒤)
    for (const [x, z, h] of [
      [-halfX - 1.8, -halfZ + 0.5, 3.4],
      [-halfX - 2.2, 1.5, 2.8],
      [halfX + 1.9, -halfZ + 1.2, 3.2],
      [halfX + 2.3, 2.4, 2.6],
      [-3, -halfZ - 2, 3.0],
      [3.5, -halfZ - 2.3, 3.6],
    ] as Array<[number, number, number]>) {
      put(h > 3 ? 'suburban/tree-large' : 'suburban/tree-small', h, x, LAWN_Y - 0.05, z, x);
    }
    // 바닷가 야자수
    for (const [x, z, h, name] of [
      [-halfX - 5, halfZ + 2.5, 4.2, 'pirate/palm-bend'],
      [halfX + 5.2, halfZ + 1.5, 4.6, 'pirate/palm-straight'],
      [-halfX - 5.6, -halfZ - 1, 4.4, 'pirate/palm-straight'],
      [halfX + 5.6, -halfZ - 2.5, 4.0, 'pirate/palm-bend'],
      [-4.5, halfZ + 6.5, 3.8, 'pirate/palm-bend'],
    ] as Array<[number, number, number, PropName]>) {
      put(name, h, x, BEACH_Y, z, x * 0.7);
    }
    // 앞마당 테라스 파라솔 · 화분
    put('commercial/detail-parasol-a', 1.3, -2.6, LAWN_Y - 0.05, halfZ + 2.4, 0.3);
    put('commercial/detail-parasol-b', 1.3, -1.0, LAWN_Y - 0.05, halfZ + 2.9, -0.4);
    put('suburban/planter', 0.5, 3.0, LAWN_Y - 0.05, halfZ + 0.7);
    put('suburban/planter', 0.5, -0.4, LAWN_Y - 0.05, halfZ + 0.7);
    // 부두 + 정박한 돛단배 + 부표
    const dock = put('pirate/structure-platform-dock', 1.0, 1.4, SEA_Y - 0.15, halfZ + 9.6);
    if (dock) dock.scale.multiplyScalar(1.6);
    put('watercraft/boat-sail-a', 3.4, 4.6, SEA_Y, halfZ + 10.2, 0.4);
    put('watercraft/buoy-flag', 1.1, -2.5, SEA_Y, halfZ + 11.5);
    put('watercraft/buoy', 0.8, 7.5, SEA_Y, halfZ + 8);
    put('watercraft/cargo-pile-a', 1.0, -0.4, BEACH_Y, halfZ + 7.6, 0.5);
  });

  return root;
}
