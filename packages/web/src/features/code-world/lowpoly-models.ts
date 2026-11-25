import * as THREE from 'three';

export interface LowPolyPart {
  p: [number, number, number];
  s: [number, number, number];
  color: string;
  yaw?: number;
  pitch?: number;
  roll?: number;
}

/**
 * MiniPoly의 인스턴스 배치 패턴을 계승한 경량 로우폴리 파트 수집기.
 * 수백 개의 건물·지붕·창문·나무를 4개 이하의 InstancedMesh 드로우콜로 합쳐
 * 데스크톱과 모바일(Tailnet 스마트폰) 모두에서 부드러운 프레임율을 유지한다.
 */
export class LowPolyBatch {
  public readonly box: LowPolyPart[] = [];
  public readonly cone: LowPolyPart[] = [];
  public readonly cylinder: LowPolyPart[] = [];
  public readonly leaf: LowPolyPart[] = [];

  public addBox(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    rot?: { yaw?: number; pitch?: number; roll?: number },
  ): void {
    this.box.push({ p: [x, y, z], s: [w, h, d], color, ...rot });
  }

  public addCone(
    x: number,
    y: number,
    z: number,
    rx: number,
    h: number,
    rz: number,
    color: string,
    rot?: { yaw?: number; pitch?: number; roll?: number },
  ): void {
    this.cone.push({ p: [x, y, z], s: [rx, h, rz], color, ...rot });
  }

  public addCylinder(
    x: number,
    y: number,
    z: number,
    rx: number,
    h: number,
    rz: number,
    color: string,
    rot?: { yaw?: number; pitch?: number; roll?: number },
  ): void {
    this.cylinder.push({ p: [x, y, z], s: [rx, h, rz], color, ...rot });
  }

  public addLeaf(
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    color: string,
  ): void {
    this.leaf.push({ p: [x, y, z], s: [sx, sy, sz], color });
  }

  public buildGroup(options?: { castShadow?: boolean; receiveShadow?: boolean }): THREE.Group {
    const group = new THREE.Group();
    const castShadow = options?.castShadow ?? true;
    const receiveShadow = options?.receiveShadow ?? true;

    const specs: Array<{ parts: LowPolyPart[]; geo: () => THREE.BufferGeometry }> = [
      { parts: this.box, geo: () => new THREE.BoxGeometry(1, 1, 1) },
      { parts: this.cone, geo: () => new THREE.ConeGeometry(0.55, 1, 6) },
      { parts: this.cylinder, geo: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 8) },
      { parts: this.leaf, geo: () => new THREE.IcosahedronGeometry(0.6, 0) },
    ];

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (const spec of specs) {
      if (spec.parts.length === 0) continue;
      const geo = spec.geo();
      const mat = new THREE.MeshStandardMaterial({
        roughness: 0.78,
        metalness: 0.04,
        flatShading: true,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, spec.parts.length);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;

      spec.parts.forEach((part, idx) => {
        dummy.position.set(part.p[0], part.p[1], part.p[2]);
        dummy.rotation.set(part.pitch ?? 0, part.yaw ?? 0, part.roll ?? 0);
        dummy.scale.set(part.s[0], part.s[1], part.s[2]);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        color.set(part.color);
        mesh.setColorAt(idx, color);
      });

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      group.add(mesh);
    }

    return group;
  }
}

/** MiniPoly 스타일 침엽수/활엽수 로우폴리 나무 추가 */
export function addLowPolyTree(batch: LowPolyBatch, x: number, y: number, z: number, scale = 1, seed = 0): void {
  const foliagePalette = ['#76a782', '#629474', '#8bb58b'];
  const c = foliagePalette[Math.abs(seed) % foliagePalette.length]!;
  batch.addCylinder(x, y + 0.35 * scale, z, 0.14 * scale, 0.7 * scale, 0.14 * scale, '#8b8463');
  if (seed % 2 === 0) {
    batch.addCone(x, y + 1.05 * scale, z, 0.8 * scale, 1.25 * scale, 0.8 * scale, c, { yaw: seed * 0.7 });
  } else {
    batch.addLeaf(x, y + 1.0 * scale, z, 0.72 * scale, 0.78 * scale, 0.72 * scale, c);
  }
}

/** MiniPoly 스타일 소스코드 건물 (레벨 1~3 및 구역별 건축 변형 반영: 저층 주택/상가 -> 중층 아파트/오피스 -> 도심 스텝 타워) */
export function addCodeBuilding(
  batch: LowPolyBatch,
  params: {
    x: number;
    y: number;
    z: number;
    width: number;
    depth: number;
    height: number;
    wallColor: string;
    roofColor: string;
    variant: number;
    level?: 1 | 2 | 3;
    zone?: 'downtown' | 'commercial' | 'residential' | 'industrial';
  },
): void {
  const { x, y, z, width: w, depth: d, height: h, wallColor, roofColor, variant, level = 1, zone = 'commercial' } = params;

  // 잔디/보도 대지 (주거는 잔디, 도심/상업은 석재 포디움)
  batch.addBox(x, y + 0.05, z, w + 0.55, 0.1, d + 0.55, zone === 'residential' ? '#a7c48c' : '#d8d2c3');

  // 건물 본체 (레벨 3 또는 스텝 변형은 포디움 + 상부 타워)
  const stepped = level === 3 || (level === 2 && variant % 2 === 1);
  const mainH = stepped ? h * 0.66 : h;
  batch.addBox(x, y + 0.1 + mainH / 2, z, w, mainH, d, wallColor);

  if (stepped) {
    const topH = h - mainH;
    const topScale = level === 3 ? 0.66 : 0.74;
    batch.addBox(x, y + 0.1 + mainH + topH / 2, z, w * topScale, topH, d * topScale, zone === 'downtown' ? '#d9e4ea' : wallColor);
    // 옥상 테라스 녹지
    batch.addLeaf(x + w * 0.28, y + 0.1 + mainH + 0.18, z + d * 0.25, 0.26, 0.22, 0.26, '#76a782');
  }

  // MiniPoly 유리 창문 밴드 (레벨에 비례한 층수)
  const rows = Math.min(7, Math.max(1, level === 1 ? 1 : level === 2 ? Math.max(2, Math.floor(mainH / 0.75)) : Math.max(3, Math.floor(mainH / 0.7))));
  const glassColor = zone === 'downtown' ? '#9bc5d4' : '#b7d3df';
  for (let r = 0; r < rows; r += 1) {
    const wy = y + 0.1 + ((r + 0.55) * mainH) / rows;
    batch.addBox(x, wy, z + d / 2 + 0.02, w * 0.78, 0.15, 0.03, glassColor);
    batch.addBox(x, wy, z - d / 2 - 0.02, w * 0.78, 0.15, 0.03, '#a9c8cf');
    batch.addBox(x + w / 2 + 0.02, wy, z, 0.03, 0.15, d * 0.78, '#c5dde4');
  }

  // 지붕 (레벨 1 주거/상가는 박공지붕, 레벨 2~3은 코니스 평지붕 또는 첨탑 포인트)
  if ((level === 1 || variant % 3 === 0) && !stepped && zone !== 'industrial') {
    for (const side of [-1, 1]) {
      batch.addBox(
        x + side * w * 0.24,
        y + 0.1 + mainH + 0.18,
        z,
        w * 0.58,
        0.12,
        d + 0.14,
        roofColor,
        { roll: -side * 0.48 },
      );
    }
  } else {
    const roofW = stepped ? w * (level === 3 ? 0.72 : 0.78) : w + 0.12;
    const roofD = stepped ? d * (level === 3 ? 0.72 : 0.78) : d + 0.12;
    batch.addBox(x, y + 0.1 + h + 0.08, z, roofW, 0.16, roofD, roofColor);
    if (level === 3) {
      batch.addBox(x, y + 0.1 + h + 0.3, z, roofW * 0.42, 0.28, roofD * 0.42, '#ece3cf');
    }
  }

  // 출입구
  batch.addBox(x, y + 0.3, z + d / 2 + 0.025, Math.min(0.36, w * 0.26), 0.44, 0.04, '#8d7f69');
}

/** MiniPoly 스타일 도시 공원 블록 (잔디 + 산책로 + 연못/분수 + 벤치 + 나무) */
export function addMiniPolyPark(batch: LowPolyBatch, x: number, y: number, z: number, seed = 0): void {
  // 공원 잔디 대지
  batch.addBox(x, y + 0.06, z, 4.4, 0.12, 4.4, '#8fbf7a');
  // 십자 산책로
  batch.addBox(x, y + 0.13, z, 4.2, 0.04, 0.65, '#e2d9c5');
  batch.addBox(x, y + 0.13, z, 0.65, 0.04, 4.2, '#e2d9c5');
  // 중앙 작은 연못/분수
  batch.addCylinder(x, y + 0.16, z, 0.95, 0.12, 0.95, '#d5ccb8');
  batch.addCylinder(x, y + 0.2, z, 0.78, 0.08, 0.78, '#69b9c4');
  // 공원 벤치 2개
  batch.addBox(x - 1.15, y + 0.24, z + 0.75, 0.65, 0.16, 0.24, '#9c7b5a');
  batch.addBox(x + 1.15, y + 0.24, z - 0.75, 0.65, 0.16, 0.24, '#9c7b5a');
  // 공원 나무 3그루
  addLowPolyTree(batch, x - 1.5, y + 0.1, z - 1.4, 0.95, seed);
  addLowPolyTree(batch, x + 1.45, y + 0.1, z + 1.4, 0.85, seed + 1);
  addLowPolyTree(batch, x + 1.45, y + 0.1, z - 1.35, 0.75, seed + 2);
}

/** 도시 외곽 장식용 소형 주거 주택 (클릭 비대상, 코드 건물보다 아담한 MiniPoly 1층 박공 주택) */
export function addAmbientCottage(batch: LowPolyBatch, x: number, y: number, z: number, seed = 0): void {
  const walls = ['#efe1c6', '#ebd1bc', '#e5d8c5', '#f2dfd0'];
  const roofs = ['#c7836c', '#b47a63', '#8ca496', '#a8836c'];
  const wall = walls[Math.abs(seed) % walls.length]!;
  const roof = roofs[Math.abs(seed >> 1) % roofs.length]!;
  const w = 1.15;
  const d = 1.05;
  const h = 0.85 + (Math.abs(seed) % 3) * 0.12;

  // 작은 정원 잔디
  batch.addBox(x, y + 0.04, z, 1.85, 0.08, 1.85, '#a2c388');
  // 1층 본체
  batch.addBox(x, y + 0.08 + h / 2, z, w, h, d, wall);
  // 박공 지붕
  for (const side of [-1, 1]) {
    batch.addBox(x + side * w * 0.24, y + 0.08 + h + 0.15, z, w * 0.58, 0.09, d + 0.12, roof, {
      roll: -side * 0.5,
    });
  }
  // 창문 + 마당 나무
  batch.addBox(x, y + 0.08 + h * 0.52, z + d / 2 + 0.02, 0.42, 0.22, 0.03, '#b7d3df');
  if (seed % 2 === 0) {
    addLowPolyTree(batch, x + 0.72, y + 0.06, z + 0.62, 0.48, seed);
  }
}

/** 도시 내 LLM 위키 도서관 건물 (일반 코드 건물과 외형적으로 명확히 구분되는 클래식 로우폴리 도서관) */
export function addCityWikiLibrary(
  batch: LowPolyBatch,
  params: { x: number; y: number; z: number; hasWiki: boolean },
): void {
  const { x, y, z, hasWiki } = params;
  const stone = hasWiki ? '#f3ead8' : '#d8d4cc';
  const roof = hasWiki ? '#3f87a6' : '#8a959c';
  const trim = hasWiki ? '#d9c6a3' : '#b7b3ab';

  // 넓은 석재 기단 + 계단
  batch.addBox(x, y + 0.14, z, 2.75, 0.28, 2.45, trim);
  batch.addBox(x, y + 0.08, z + 1.32, 1.3, 0.16, 0.36, '#e7dcc7');

  // 도서관 본관
  batch.addBox(x, y + 0.28 + 0.95, z - 0.06, 2.25, 1.9, 1.85, stone);

  // 정면 고전 기둥 4개
  for (const cx of [-0.78, -0.28, 0.28, 0.78]) {
    batch.addCylinder(x + cx, y + 0.28 + 0.85, z + 1.0, 0.14, 1.7, 0.14, '#f8f3e8');
  }

  // 페디먼트(지붕 처마) + 계단식 돔 지붕
  batch.addBox(x, y + 2.25, z + 0.05, 2.55, 0.22, 2.2, roof);
  batch.addBox(x, y + 2.52, z - 0.04, 1.65, 0.36, 1.4, roof);
  batch.addCone(x, y + 2.95, z - 0.04, 1.15, 0.56, 1.15, hasWiki ? '#2f6d88' : '#737f87', { yaw: Math.PI / 4 });

  // 큰 아치형 느낌의 밝은 창문
  batch.addBox(x, y + 1.35, z + 0.88, 1.4, 0.65, 0.05, hasWiki ? '#fff1bd' : '#aebbc2');
  batch.addBox(x + 1.14, y + 1.35, z - 0.06, 0.05, 0.65, 1.15, hasWiki ? '#d7ebf0' : '#aebbc2');
}

/** 직접 제작한 MiniPoly 스타일 로우폴리 비행기 메시 */
export function createLowPolyAirplaneMesh(accentColor: string): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf7f5ef, roughness: 0.55, flatShading: true });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.55, flatShading: true });

  // 동체 (+Z 방향 전진)
  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 1.85), bodyMat);
  g.add(fuselage);

  // 기수
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.52, 6), accentMat);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 1.15;
  g.add(nose);

  // 주익
  const wings = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.09, 0.52), accentMat);
  wings.position.set(0, -0.02, 0.08);
  g.add(wings);

  // 수평/수직 꼬리날개
  const tailH = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.28), bodyMat);
  tailH.position.set(0, 0.06, -0.78);
  g.add(tailH);

  const tailV = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.48, 0.34), accentMat);
  tailV.position.set(0, 0.32, -0.78);
  g.add(tailV);

  return g;
}

/** 직접 제작한 MiniPoly 스타일 로우폴리 기차 메시 (기관차 + 객차) */
export function createLowPolyTrainMesh(accentColor: string): THREE.Group {
  const g = new THREE.Group();
  const locoMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.6, flatShading: true });
  const carMat = new THREE.MeshStandardMaterial({ color: 0xf2e7d5, roughness: 0.65, flatShading: true });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xb6dadd, roughness: 0.4, flatShading: true });

  // 기관차
  const loco = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.52, 1.15), locoMat);
  loco.position.set(0, 0.3, 0.55);
  g.add(loco);
  const locoWin = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.18, 0.45), glassMat);
  locoWin.position.set(0, 0.42, 0.72);
  g.add(locoWin);

  // 객차
  const car = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.46, 1.05), carMat);
  car.position.set(0, 0.28, -0.68);
  g.add(car);
  const carWin = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.16, 0.78), glassMat);
  carWin.position.set(0, 0.38, -0.68);
  g.add(carWin);

  return g;
}

/** MiniPoly 버스 비율을 반영한 로우폴리 버스 메시 */
export function createLowPolyBusMesh(accentColor: string): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.65, flatShading: true });
  const windowMat = new THREE.MeshStandardMaterial({ color: 0xb6dadd, roughness: 0.4, flatShading: true });
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff1b2 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 1.05), bodyMat);
  body.position.y = 0.24;
  g.add(body);

  const roofWin = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.16, 0.78), windowMat);
  roofWin.position.y = 0.36;
  g.add(roofWin);

  const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.04), lightMat);
  headlight.position.set(0, 0.16, 0.53);
  g.add(headlight);

  return g;
}
