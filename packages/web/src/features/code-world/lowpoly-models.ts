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
      { parts: this.cylinder, geo: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 6) },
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

/** MiniPoly + dat.city 스타일 소스코드 건물 (레벨 1~3 및 구역별 건축 디테일: 어닝·창문·스텝 타워·옥상 설비) */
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

  // 잔디/석재 보도 포디움
  batch.addBox(x, y + 0.06, z, w + 0.62, 0.12, d + 0.62, zone === 'residential' ? '#95be7c' : '#ded6c6');

  // 건물 본체 (레벨 3은 고층 글래스 스텝 타워, 레벨 2는 상가/아파트, 레벨 1은 아담한 하우스/상점)
  const stepped = level === 3 || (level === 2 && variant % 2 === 1);
  const mainH = stepped ? h * 0.64 : h;
  const bodyColor = level === 3 && zone === 'downtown' ? '#d4e1ec' : wallColor;
  batch.addBox(x, y + 0.12 + mainH / 2, z, w, mainH, d, bodyColor);

  // 하부 석재 기단 트림
  batch.addBox(x, y + 0.24, z, w + 0.08, 0.22, d + 0.08, '#cfc7b8');

  if (stepped) {
    const topH = h - mainH;
    const topScale = level === 3 ? 0.65 : 0.74;
    const upperColor = level === 3 ? '#dce9f2' : wallColor;
    batch.addBox(x, y + 0.12 + mainH + topH / 2, z, w * topScale, topH, d * topScale, upperColor);

    // 상부 타워 창문 밴드
    const topRows = Math.min(4, Math.max(1, Math.floor(topH / 0.62)));
    for (let tr = 0; tr < topRows; tr += 1) {
      const twy = y + 0.12 + mainH + ((tr + 0.52) * topH) / topRows;
      batch.addBox(x, twy, z + (d * topScale) / 2 + 0.02, w * topScale * 0.8, 0.16, 0.03, '#7fc2de');
      batch.addBox(x, twy, z - (d * topScale) / 2 - 0.02, w * topScale * 0.8, 0.16, 0.03, '#68acc9');
      batch.addBox(x + (w * topScale) / 2 + 0.02, twy, z, 0.03, 0.16, d * topScale * 0.8, '#97d3ec');
    }

    // 옥상 테라스 녹지
    batch.addLeaf(x + w * 0.28, y + 0.12 + mainH + 0.18, z + d * 0.25, 0.24, 0.2, 0.24, '#5fa36c');
  }

  // 다층 유리 창문 그리드 (MiniPoly/dat.city 스타일 선명한 창문)
  const rows = Math.min(
    8,
    Math.max(1, level === 1 ? 1 : level === 2 ? Math.max(2, Math.floor(mainH / 0.72)) : Math.max(3, Math.floor(mainH / 0.65))),
  );
  const glassFront = zone === 'downtown' ? '#7ec3de' : '#96cee3';
  const glassSide = zone === 'downtown' ? '#68aec9' : '#7fb8cf';
  for (let r = 0; r < rows; r += 1) {
    const wy = y + 0.16 + ((r + 0.55) * (mainH - 0.12)) / rows;
    batch.addBox(x, wy, z + d / 2 + 0.022, w * 0.8, 0.17, 0.03, glassFront);
    batch.addBox(x, wy, z - d / 2 - 0.022, w * 0.8, 0.17, 0.03, glassSide);
    batch.addBox(x + w / 2 + 0.022, wy, z, 0.03, 0.17, d * 0.8, glassFront);
    batch.addBox(x - w / 2 - 0.022, wy, z, 0.03, 0.17, d * 0.8, glassSide);
  }

  // MiniPoly 상점 컬러 어닝(차양) — 상업/주거 1층 전면 포인트
  if (zone === 'commercial' || (zone === 'residential' && variant % 2 === 0)) {
    const awningColors = ['#d95f4a', '#2e9e8b', '#e09a3c', '#4f7fc7'];
    const awningColor = awningColors[variant % awningColors.length]!;
    batch.addBox(x, y + 0.64, z + d / 2 + 0.16, w * 0.74, 0.1, 0.3, awningColor, { pitch: 0.35 });
  }

  // 지붕 및 옥상 디테일 (박공지붕 + 굴뚝 / 코니스 + 옥상 설비 + 레벨 3 첨탑)
  if ((level === 1 || variant % 3 === 0) && !stepped && zone !== 'industrial') {
    for (const side of [-1, 1]) {
      batch.addBox(
        x + side * w * 0.24,
        y + 0.12 + mainH + 0.18,
        z,
        w * 0.58,
        0.12,
        d + 0.16,
        roofColor,
        { roll: -side * 0.48 },
      );
    }
    // 작은 굴뚝
    batch.addBox(x + w * 0.22, y + 0.12 + mainH + 0.36, z - d * 0.18, 0.18, 0.34, 0.18, '#a66d5b');
  } else {
    const roofW = stepped ? w * (level === 3 ? 0.72 : 0.78) : w + 0.14;
    const roofD = stepped ? d * (level === 3 ? 0.72 : 0.78) : d + 0.14;
    batch.addBox(x, y + 0.12 + h + 0.08, z, roofW, 0.16, roofD, roofColor);
    if (level === 3) {
      // 도심 타워 옥상 펜트하우스 + 첨탑 안테나
      batch.addBox(x, y + 0.12 + h + 0.32, z, roofW * 0.44, 0.32, roofD * 0.44, '#e6eef4');
      batch.addCylinder(x, y + 0.12 + h + 0.85, z, 0.06, 0.85, 0.06, '#94a3b8');
    } else if (level === 2) {
      // 옥상 에어컨/물탱크 프롭
      batch.addBox(x - roofW * 0.2, y + 0.12 + h + 0.24, z - roofD * 0.15, 0.26, 0.18, 0.22, '#cbd5e1');
    }
  }

  // 출입구
  batch.addBox(x, y + 0.34, z + d / 2 + 0.028, Math.min(0.38, w * 0.28), 0.46, 0.04, '#5e5347');
}

/** MiniPoly 스타일 도시 공원 블록 (석재 테두리 담장 + 산책로 + 2단 분수 + 벤치 + 나무) */
export function addMiniPolyPark(batch: LowPolyBatch, x: number, y: number, z: number, seed = 0): void {
  // 따뜻한 석재 테두리 플라자 기단 (MiniPoly 광장 스타일)
  batch.addBox(x, y + 0.05, z, 4.7, 0.1, 4.7, '#e5d8bf');
  // 공원 잔디 대지
  batch.addBox(x, y + 0.11, z, 4.15, 0.08, 4.15, '#7eb865');
  // 십자 산책로
  batch.addBox(x, y + 0.16, z, 4.3, 0.04, 0.65, '#ede3ce');
  batch.addBox(x, y + 0.16, z, 0.65, 0.04, 4.3, '#ede3ce');
  // 중앙 2단 분수대
  batch.addCylinder(x, y + 0.22, z, 1.02, 0.14, 1.02, '#dfd4be');
  batch.addCylinder(x, y + 0.27, z, 0.82, 0.08, 0.82, '#48b8d0');
  batch.addCylinder(x, y + 0.42, z, 0.22, 0.28, 0.22, '#efe6d5');
  // 공원 벤치 2개
  batch.addBox(x - 1.15, y + 0.26, z + 0.78, 0.65, 0.16, 0.24, '#9c734f');
  batch.addBox(x + 1.15, y + 0.26, z - 0.78, 0.65, 0.16, 0.24, '#9c734f');
  // 공원 나무 4그루
  addLowPolyTree(batch, x - 1.48, y + 0.14, z - 1.42, 0.95, seed);
  addLowPolyTree(batch, x + 1.45, y + 0.14, z + 1.4, 0.85, seed + 1);
  addLowPolyTree(batch, x + 1.45, y + 0.14, z - 1.38, 0.78, seed + 2);
  addLowPolyTree(batch, x - 1.45, y + 0.14, z + 1.38, 0.72, seed + 3);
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

/**
 * 중앙정부 — 행성(프로젝트)당 1개, 수도 광장의 LLM 위키 본청.
 * 넓은 기단 + 열주 회랑 + 금색 돔 + 프로젝트 색 깃발로 박스형 파일 건물과 실루엣을 확실히 구분한다.
 * 상태: stale 블록이 있으면 깃발이 주황, 위키가 비어 있으면 공사 중 비계.
 */
export function addGovernmentBuilding(
  batch: LowPolyBatch,
  params: { x: number; y: number; z: number; flagColor: string; stale: boolean; empty: boolean; scale?: number },
): void {
  const { x, y, z, flagColor, stale, empty } = params;
  const k = params.scale ?? 1;
  const box = (dx: number, dy: number, dz: number, w: number, h: number, d: number, c: string) =>
    batch.addBox(x + dx * k, y + dy * k, z + dz * k, w * k, h * k, d * k, c);
  const cyl = (dx: number, dy: number, dz: number, dia: number, h: number, c: string) =>
    batch.addCylinder(x + dx * k, y + dy * k, z + dz * k, dia * k, h * k, dia * k, c);
  const marble = '#f4efe3';
  const marbleShade = '#ddd5c3';
  const gold = '#e8c46a';
  const goldShade = '#cfa54a';
  const wood = '#b08a4a';

  // 3단 기단 + 정면 대계단 (상면 0.44)
  box(0, 0.12, 0, 4.6, 0.24, 4.2, marbleShade);
  box(0, 0.34, 0, 4.1, 0.2, 3.7, '#e9e2d2');
  box(0, 0.16, 2.25, 2.2, 0.32, 0.5, '#e9e2d2');
  const t = 0.44;

  // 본관 + 좌우 익랑
  box(0, t + 0.9, -0.2, 2.9, 1.8, 2.2, marble);
  box(-1.75, t + 0.6, -0.2, 0.8, 1.2, 1.9, marbleShade);
  box(1.75, t + 0.6, -0.2, 0.8, 1.2, 1.9, marbleShade);

  // 정면 열주 회랑 6주 + 엔타블러처 + 지붕판
  for (let i = 0; i < 6; i += 1) cyl(-1.25 + i * 0.5, t + 0.82, 1.25, 0.22, 1.64, '#fbf8f0');
  box(0, t + 1.74, 1.15, 3.2, 0.2, 0.6, marble);
  box(0, t + 1.9, 0.25, 3.3, 0.14, 2.6, marbleShade);

  // 드럼 + 금색 돔 + 랜턴
  cyl(0, t + 2.27, -0.25, 2.0, 0.6, marble);
  cyl(0, t + 2.6, -0.25, 2.15, 0.08, goldShade);
  batch.addLeaf(x, y + (t + 2.62) * k, z - 0.25 * k, 1.6 * k, 1.5 * k, 1.6 * k, gold);
  cyl(0, t + 3.5, -0.25, 0.3, 0.3, goldShade);

  // 깃대 + 깃발 (stale → 주황 경고)
  cyl(0, t + 4.1, -0.25, 0.06, 1.0, '#5b5f66');
  box(0.33, t + 4.4, -0.25, 0.62, 0.36, 0.04, stale ? '#e8935a' : flagColor);

  // 위키가 비어 있으면 공사 중 비계
  if (empty) {
    for (const sx of [-1.6, 1.6]) {
      for (const sz of [-1.3, 0.9]) box(sx, t + 1.4, sz, 0.07, 2.8, 0.07, wood);
    }
    for (const hy of [0.9, 1.9, 2.8]) {
      box(0, t + hy, 0.9, 3.3, 0.06, 0.07, wood);
      box(0, t + hy, -1.3, 3.3, 0.06, 0.07, wood);
    }
  }
}

/**
 * 여러 파트(Mesh)로 조립한 교통수단을 정점 색상 단일 메시로 굽는다.
 * 기차 1편성 15개 메시 → 1 드로우콜. 수십 대의 비행기·기차·버스가 움직여도 드로우콜이 차량 수에 비례.
 */
function bakeToSingleMesh(group: THREE.Group): THREE.Group {
  const geos: THREE.BufferGeometry[] = [];
  const color = new THREE.Color();
  group.updateMatrixWorld(true);
  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const src = child.geometry as THREE.BufferGeometry;
    const geo = (src.index ? src.toNonIndexed() : src.clone()) as THREE.BufferGeometry;
    geo.applyMatrix4(child.matrixWorld);
    const mat = child.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
    color.copy(mat.color);
    const count = geo.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'color') geo.deleteAttribute(name);
    }
    geos.push(geo);
    if (geo !== src) src.dispose();
    mat.dispose();
  });
  let total = 0;
  for (const g of geos) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let off = 0;
  for (const g of geos) {
    const n = g.getAttribute('position').count;
    pos.set(g.getAttribute('position').array as Float32Array, off * 3);
    nrm.set(g.getAttribute('normal').array as Float32Array, off * 3);
    col.set(g.getAttribute('color').array as Float32Array, off * 3);
    off += n;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  merged.computeBoundingSphere();
  const out = new THREE.Group();
  out.add(
    new THREE.Mesh(
      merged,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.02, flatShading: true }),
    ),
  );
  return out;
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

  return bakeToSingleMesh(g);
}

/** 직접 제작한 MiniPoly 스타일 로우폴리 기차 메시 (기관차 + 객차) */
export function createLowPolyTrainMesh(accentColor: string): THREE.Group {
  const g = new THREE.Group();
  const locoMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.6, flatShading: true });
  const carMat = new THREE.MeshStandardMaterial({ color: 0xf2e7d5, roughness: 0.65, flatShading: true });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xb6dadd, roughness: 0.4, flatShading: true });

  const roofMat = new THREE.MeshStandardMaterial({ color: 0x5b636b, roughness: 0.7, flatShading: true });
  const bodyGeo = new THREE.BoxGeometry(0.6, 0.5, 1.35);
  const roofGeo = new THREE.BoxGeometry(0.64, 0.08, 1.38);
  const winGeo = new THREE.BoxGeometry(0.62, 0.15, 1.0);

  // 기관차 (선두부 경사 노즈)
  const loco = new THREE.Mesh(bodyGeo, locoMat);
  loco.position.set(0, 0.33, 1.45);
  g.add(loco);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.32, 0.36), locoMat);
  nose.position.set(0, 0.24, 2.27);
  g.add(nose);
  const locoWin = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.16, 0.4), glassMat);
  locoWin.position.set(0, 0.46, 1.9);
  g.add(locoWin);
  const locoRoof = new THREE.Mesh(roofGeo, roofMat);
  locoRoof.position.set(0, 0.62, 1.45);
  g.add(locoRoof);

  // 객차 2량
  for (const z of [0, -1.45]) {
    const car = new THREE.Mesh(bodyGeo, carMat);
    car.position.set(0, 0.33, z);
    g.add(car);
    const win = new THREE.Mesh(winGeo, glassMat);
    win.position.set(0, 0.42, z);
    g.add(win);
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(0, 0.62, z);
    g.add(roof);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 1.36), locoMat);
    stripe.position.set(0, 0.2, z);
    g.add(stripe);
  }

  return bakeToSingleMesh(g);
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

  return bakeToSingleMesh(g);
}

/** 간선·집산도로를 순환하는 아기자기한 로우폴리 미니 자동차 메시 */
export function createLowPolyCarMesh(bodyColor: string): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.45, flatShading: true });
  const cabinMat = new THREE.MeshStandardMaterial({ color: 0xe2f1f8, roughness: 0.35, flatShading: true });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.85, flatShading: true });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.62), bodyMat);
  chassis.position.y = 0.14;
  g.add(chassis);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.32), cabinMat);
  cabin.position.set(0, 0.27, -0.03);
  g.add(cabin);

  for (const wx of [-0.17, 0.17]) {
    for (const wz of [-0.18, 0.18]) {
      const wheel = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.12), wheelMat);
      wheel.position.set(wx, 0.07, wz);
      g.add(wheel);
    }
  }
  return bakeToSingleMesh(g);
}

/** 도로 양옆을 밝히는 미니 가로등 (LowPolyBatch 통합 -> 드로우콜 증가 없음) */
export function addStreetLamp(batch: LowPolyBatch, x: number, y: number, z: number): void {
  batch.addCylinder(x, y + 0.52, z, 0.05, 1.04, 0.05, '#3b424d');
  batch.addBox(x, y + 1.06, z, 0.22, 0.06, 0.08, '#3b424d');
  batch.addBox(x, y + 1.01, z, 0.14, 0.08, 0.14, '#ffe9a8');
}

/** 도심 소형 주차장 (아스팔트 + 주차선 + 주차된 미니 차량 2대) */
export function addParkingLot(batch: LowPolyBatch, x: number, y: number, z: number, seed = 0): void {
  batch.addBox(x, y + 0.04, z, 3.1, 0.08, 3.1, '#58616c');
  batch.addBox(x - 0.72, y + 0.09, z, 0.07, 0.02, 2.4, '#e5e7eb');
  batch.addBox(x + 0.72, y + 0.09, z, 0.07, 0.02, 2.4, '#e5e7eb');
  const carColors = ['#e06d53', '#4f8ec9', '#e6b84c', '#5ca67c', '#e5e7eb'];
  const c1 = carColors[Math.abs(seed) % carColors.length]!;
  const c2 = carColors[Math.abs(seed + 2) % carColors.length]!;
  batch.addBox(x - 0.35, y + 0.19, z - 0.55, 0.42, 0.22, 0.78, c1);
  batch.addBox(x + 0.35, y + 0.19, z + 0.45, 0.42, 0.22, 0.78, c2);
}

/** 도시 철도 진입점 소형 기차역 (승강장 + 캐노피 + 시계탑) */
export function addTrainStation(
  batch: LowPolyBatch,
  x: number,
  y: number,
  z: number,
  yaw: number,
): void {
  batch.addBox(x, y + 0.14, z, 2.2, 0.28, 3.6, '#d9d2c3', { yaw });
  batch.addBox(x, y + 0.95, z, 1.5, 0.9, 2.4, '#ece4d3', { yaw });
  batch.addBox(x, y + 1.52, z, 2.1, 0.18, 3.2, '#b85a47', { yaw });
  batch.addBox(x, y + 1.95, z, 0.65, 0.7, 0.65, '#f2ead8', { yaw });
  batch.addCone(x, y + 2.52, z, 0.6, 0.48, 0.6, '#3f6a8a', { yaw });
}

/** 국가 외곽 미니 공항 활주로 + 관제탑 */
export function addCountryAirstrip(
  batch: LowPolyBatch,
  x: number,
  y: number,
  z: number,
  yaw: number,
): void {
  // 활주로 아스팔트 + 중앙선
  batch.addBox(x, y + 0.07, z, 3.2, 0.14, 11.5, '#464e59', { yaw });
  for (let i = -2; i <= 2; i += 1) {
    const dx = Math.sin(yaw) * i * 2.0;
    const dz = Math.cos(yaw) * i * 2.0;
    batch.addBox(x + dx, y + 0.15, z + dz, 0.16, 0.03, 1.1, '#f8fafc', { yaw });
  }
  // 소형 관제탑
  const towerX = x + Math.cos(yaw) * 2.8;
  const towerZ = z - Math.sin(yaw) * 2.8;
  batch.addBox(towerX, y + 0.9, towerZ, 1.1, 1.8, 1.1, '#e8e2d5', { yaw });
  batch.addBox(towerX, y + 2.05, towerZ, 1.5, 0.55, 1.5, '#6ec3e0', { yaw });
  batch.addBox(towerX, y + 2.42, towerZ, 1.65, 0.16, 1.65, '#c95c48', { yaw });
}

/** 해안가 나무 부두(Pier) + 로우폴리 돛단배 */
export function addCoastalPierAndBoat(
  batch: LowPolyBatch,
  x: number,
  y: number,
  z: number,
  yaw: number,
): void {
  // 바다로 뻗은 나무 부두
  const dirX = Math.sin(yaw);
  const dirZ = Math.cos(yaw);
  batch.addBox(x + dirX * 2.4, y + 0.16, z + dirZ * 2.4, 1.3, 0.14, 5.2, '#a37b52', { yaw });
  for (const d of [1.2, 3.2, 4.8]) {
    batch.addCylinder(x + dirX * d, y - 0.2, z + dirZ * d, 0.14, 0.8, 0.14, '#755638');
  }
  // 부두 옆 물 위의 귀여운 돛단배
  const boatX = x + dirX * 3.8 + Math.cos(yaw) * 1.9;
  const boatZ = z + dirZ * 3.8 - Math.sin(yaw) * 1.9;
  batch.addBox(boatX, y - 0.15, boatZ, 0.72, 0.3, 1.85, '#f5f0e4', { yaw });
  batch.addBox(boatX, y - 0.05, boatZ, 0.76, 0.09, 1.9, '#3b82b8', { yaw });
  batch.addCylinder(boatX, y + 0.75, boatZ, 0.05, 1.6, 0.05, '#7a5c43');
  batch.addCone(boatX, y + 0.85, boatZ + 0.1, 0.45, 1.35, 0.95, '#ffffff', { yaw });
}
