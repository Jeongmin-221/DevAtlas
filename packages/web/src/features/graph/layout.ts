import type { CodeEdgeKind, CodeGraph, CodeNode, CodeNodeKind } from '@devatlas/shared';

export type GraphDesignVariant = 'legacy' | 'cosmic' | 'architecture' | 'cluster';

export interface PositionedNode {
  key: string;
  label: string;
  kind: CodeNodeKind;
  categoryKey: string;
  filePath: string | null;
  x: number;
  y: number;
  z: number;
  radius: number;
  color: string;
  memberCount: number;
  isExpanded: boolean;
  isAuxiliary?: boolean;
}

export interface PositionedEdge {
  id: string;
  sourceKey: string;
  targetKey: string;
  kind: CodeEdgeKind;
  weight: number;
  isAggregated: boolean;
  isIntraCategory: boolean;
}

export interface CategoryHalo {
  categoryKey: string;
  name: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  color: string;
  shape: 'wireframe_sphere' | 'arch_zone' | 'cluster_shell';
  width?: number;
  height?: number;
  depth?: number;
  isExpanded?: boolean;
}

export interface Computed3DGraph {
  nodes: PositionedNode[];
  edges: PositionedEdge[];
  halos: CategoryHalo[];
  nodeMap: Map<string, PositionedNode>;
  auxiliaryHiddenCount: number;
}

const CATEGORY_PALETTE = [
  '#38bdf8',
  '#34d399',
  '#a78bfa',
  '#fbbf24',
  '#f472b6',
  '#60a5fa',
  '#fb7185',
  '#2dd4bf',
  '#facc15',
  '#818cf8',
];

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function getCategoryColor(categoryKey: string): string {
  return CATEGORY_PALETTE[hashString(categoryKey) % CATEGORY_PALETTE.length]!;
}

export function getNodeKindColor(kind: CodeNodeKind, categoryKey: string): string {
  switch (kind) {
    case 'category':
      return getCategoryColor(categoryKey);
    case 'file':
      return getCategoryColor(categoryKey);
    case 'class':
      return '#f59e0b';
    case 'interface':
      return '#c084fc';
    case 'function':
      return '#22d3ee';
    case 'method':
      return '#4ade80';
    default:
      return '#94a3b8';
  }
}

export function isAuxiliaryNode(node: CodeNode): boolean {
  const meta = node.metadata ?? {};
  return meta.fileClass === 'auxiliary_code' || meta.isAuxiliary === true;
}

function fibonacciSpherePoint(index: number, total: number, radius: number): [number, number, number] {
  if (total <= 1) return [0, 0, 0];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const y = 1 - (index / Math.max(total - 1, 1)) * 2;
  const ringR = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = goldenAngle * index;
  return [Math.cos(theta) * ringR * radius, y * radius * 0.72, Math.sin(theta) * ringR * radius];
}

function constellationRingPoint(
  index: number,
  total: number,
  spread: number,
  tiltSeed: number,
): [number, number, number] {
  if (total <= 1) return [0, 0, 0];
  const ringCount = total <= 10 ? 1 : total <= 28 ? 2 : 3;
  const ringIdx = index % ringCount;
  const posInRing = Math.floor(index / ringCount);
  const itemsInRing = Math.ceil((total - ringIdx) / ringCount);
  const r = spread * (0.46 + (ringIdx / Math.max(ringCount, 1)) * 0.56);
  const angle = (posInRing / Math.max(itemsInRing, 1)) * Math.PI * 2 + ringIdx * 0.65;
  const tilt = ((tiltSeed % 7) - 3) * 0.12;
  const rawX = Math.cos(angle) * r;
  const rawZ = Math.sin(angle) * r;
  const rawY = Math.sin(angle * 2 + ringIdx) * (spread * 0.14);
  return [
    rawX,
    rawY * Math.cos(tilt) - rawZ * Math.sin(tilt),
    rawY * Math.sin(tilt) + rawZ * Math.cos(tilt),
  ];
}

function resolveCategoryCentersWithRadii(
  categories: CodeNode[],
  aggregatedEdges: CodeGraph['aggregatedEdges'],
  radiusByCategory: Map<string, number>,
  baseRadius: number,
  padding: number,
  yCompression = 0.72,
): Map<string, { x: number; y: number; z: number }> {
  const catPos = new Map<string, { x: number; y: number; z: number }>();
  categories.forEach((cat, idx) => {
    const [x, y, z] = fibonacciSpherePoint(idx, categories.length, baseRadius);
    catPos.set(cat.canonicalKey, { x, y: y * (yCompression / 0.72), z });
  });

  for (let iter = 0; iter < 18; iter += 1) {
    for (const agg of aggregatedEdges) {
      const a = catPos.get(agg.sourceCategory);
      const b = catPos.get(agg.targetCategory);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dy, dz) || 1;
      const desired = (radiusByCategory.get(agg.sourceCategory) ?? 3) + (radiusByCategory.get(agg.targetCategory) ?? 3) + padding + 4;
      if (dist > desired) {
        const pull = Math.min(0.05, agg.weight * 0.006) * ((dist - desired) / dist);
        a.x += dx * pull;
        a.y += dy * pull;
        a.z += dz * pull;
        b.x -= dx * pull;
        b.y -= dy * pull;
        b.z -= dz * pull;
      }
    }

    for (let i = 0; i < categories.length; i += 1) {
      for (let j = i + 1; j < categories.length; j += 1) {
        const keyA = categories[i]!.canonicalKey;
        const keyB = categories[j]!.canonicalKey;
        const a = catPos.get(keyA)!;
        const b = catPos.get(keyB)!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dy, dz) || 0.1;
        const minDist = (radiusByCategory.get(keyA) ?? 3) + (radiusByCategory.get(keyB) ?? 3) + padding;
        if (dist < minDist) {
          const push = ((minDist - dist) / dist) * 0.45;
          a.x -= dx * push;
          a.y -= dy * push;
          a.z -= dz * push;
          b.x += dx * push;
          b.y += dy * push;
          b.z += dz * push;
        }
      }
    }
  }

  return catPos;
}

/**
 * 카테고리·파일 펼침/접힘 상태, 보조 코드 필터, 엣지 필터 및 디자인 시안(legacy/cosmic/architecture/cluster)을
 * 반영하여 가시 3D 노드·직선 방향 엣지·공간 영역 좌표를 계산한다.
 */
export function computeVisible3DGraph(
  graph: CodeGraph,
  options: {
    expandedCategories: Set<string>;
    expandedFiles: Set<string>;
    allowedEdgeKinds: Set<CodeEdgeKind>;
    designVariant?: GraphDesignVariant;
    showAuxiliary?: boolean;
    searchFilter?: string;
  },
): Computed3DGraph {
  const variant: GraphDesignVariant = options.designVariant ?? 'legacy';
  const showAuxiliary = options.showAuxiliary ?? false;

  const filesByCategory = new Map<string, CodeNode[]>();
  const symbolsByFile = new Map<string, CodeNode[]>();
  let auxiliaryHiddenCount = 0;

  for (const n of graph.nodes) {
    if (n.kind === 'file') {
      const aux = isAuxiliaryNode(n);
      if (aux && !showAuxiliary) {
        auxiliaryHiddenCount += 1;
        continue;
      }
      const list = filesByCategory.get(n.categoryKey) ?? [];
      list.push(n);
      filesByCategory.set(n.categoryKey, list);
    } else if (['class', 'interface', 'function', 'method'].includes(n.kind) && n.filePath) {
      if (isAuxiliaryNode(n) && !showAuxiliary) continue;
      const fileKey = `file:${n.filePath}`;
      const list = symbolsByFile.get(fileKey) ?? [];
      list.push(n);
      symbolsByFile.set(fileKey, list);
    }
  }

  const categories = graph.nodes
    .filter((n) => {
      if (n.kind !== 'category') return false;
      const files = filesByCategory.get(n.canonicalKey);
      return Boolean(files && files.length > 0);
    })
    .sort((a, b) => a.canonicalKey.localeCompare(b.canonicalKey));

  const visibleNodes: PositionedNode[] = [];
  const halos: CategoryHalo[] = [];
  const visibleKeyMap = new Map<string, string>();

  if (variant === 'architecture') {
    // --- B안: 아키텍처형 그래프 (정돈된 공간 구획 + 디렉터리 계층 그리드 + 겹침 없는 동적 구획 배치) ---
    interface ZonePlan {
      cat: CodeNode;
      files: CodeNode[];
      isExpanded: boolean;
      width: number;
      depth: number;
      cols: number;
      rows: number;
      tierY: number;
    }

    // 의존성 방향 기반 층위 계산 (in-degree가 높을수록 하위 기반 계층, out-degree가 높을수록 상위 계층)
    const inWeight = new Map<string, number>();
    const outWeight = new Map<string, number>();
    for (const agg of graph.aggregatedEdges) {
      outWeight.set(agg.sourceCategory, (outWeight.get(agg.sourceCategory) ?? 0) + agg.weight);
      inWeight.set(agg.targetCategory, (inWeight.get(agg.targetCategory) ?? 0) + agg.weight);
    }

    const plans: ZonePlan[] = categories.map((cat) => {
      const catFiles = (filesByCategory.get(cat.canonicalKey) ?? []).sort((a, b) =>
        (a.filePath ?? a.canonicalKey).localeCompare(b.filePath ?? b.canonicalKey),
      );
      const isExpanded = options.expandedCategories.has(cat.canonicalKey);
      const cols = isExpanded ? Math.max(2, Math.ceil(Math.sqrt(catFiles.length))) : 1;
      const rows = isExpanded ? Math.max(1, Math.ceil(catFiles.length / cols)) : 1;
      const spacingX = 4.2;
      const spacingZ = 3.8;
      const width = isExpanded ? Math.max(11, cols * spacingX + 4.5) : 9.5;
      const depth = isExpanded ? Math.max(8, rows * spacingZ + 4.5) : 6.5;

      const score = (outWeight.get(cat.canonicalKey) ?? 0) - (inWeight.get(cat.canonicalKey) ?? 0);
      const tierY = score > 3 ? 4.5 : score < -3 ? -4.5 : 0;

      return { cat, files: catFiles, isExpanded, width, depth, cols, rows, tierY };
    });

    const gridCols = Math.max(1, Math.ceil(Math.sqrt(plans.length)));
    const rowGap = 9;
    const colGap = 9;

    // 행별 최대 깊이 & 열별 최대 너비를 계산해 구획 간 겹침을 원천 차단
    const rowCount = Math.ceil(plans.length / gridCols);
    const colWidths = new Array<number>(gridCols).fill(0);
    const rowDepths = new Array<number>(rowCount).fill(0);

    plans.forEach((p, idx) => {
      const r = Math.floor(idx / gridCols);
      const c = idx % gridCols;
      colWidths[c] = Math.max(colWidths[c]!, p.width);
      rowDepths[r] = Math.max(rowDepths[r]!, p.depth);
    });

    const totalW = colWidths.reduce((a, b) => a + b, 0) + Math.max(0, gridCols - 1) * colGap;
    const totalD = rowDepths.reduce((a, b) => a + b, 0) + Math.max(0, rowCount - 1) * rowGap;

    const colCenters: number[] = [];
    let accX = -totalW / 2;
    for (let c = 0; c < gridCols; c += 1) {
      colCenters.push(accX + colWidths[c]! / 2);
      accX += colWidths[c]! + colGap;
    }

    const rowCenters: number[] = [];
    let accZ = -totalD / 2;
    for (let r = 0; r < rowCount; r += 1) {
      rowCenters.push(accZ + rowDepths[r]! / 2);
      accZ += rowDepths[r]! + rowGap;
    }

    plans.forEach((plan, idx) => {
      const r = Math.floor(idx / gridCols);
      const c = idx % gridCols;
      const cx = colCenters[c]!;
      const cy = plan.tierY;
      const cz = rowCenters[r]!;
      const catColor = getCategoryColor(plan.cat.canonicalKey);

      halos.push({
        categoryKey: plan.cat.canonicalKey,
        name: plan.cat.name,
        x: cx,
        y: cy - 1.1,
        z: cz,
        radius: Math.max(plan.width, plan.depth) * 0.5,
        width: plan.width,
        height: 0.35,
        depth: plan.depth,
        color: catColor,
        shape: 'arch_zone',
        isExpanded: plan.isExpanded,
      });

      if (!plan.isExpanded) {
        const blockRadius = Math.min(2.6, 1.45 + Math.log2(plan.files.length + 1) * 0.25);
        visibleNodes.push({
          key: plan.cat.canonicalKey,
          label: `${plan.cat.name} (${plan.files.length})`,
          kind: 'category',
          categoryKey: plan.cat.canonicalKey,
          filePath: null,
          x: cx,
          y: cy + 0.35,
          z: cz,
          radius: blockRadius,
          color: catColor,
          memberCount: plan.files.length,
          isExpanded: false,
        });
        visibleKeyMap.set(plan.cat.canonicalKey, plan.cat.canonicalKey);
        for (const f of plan.files) {
          visibleKeyMap.set(f.canonicalKey, plan.cat.canonicalKey);
          for (const sym of symbolsByFile.get(f.canonicalKey) ?? []) {
            visibleKeyMap.set(sym.canonicalKey, plan.cat.canonicalKey);
          }
        }
      } else {
        // 구획 상단 헤더 블록
        visibleNodes.push({
          key: plan.cat.canonicalKey,
          label: `${plan.cat.name} (${plan.files.length})`,
          kind: 'category',
          categoryKey: plan.cat.canonicalKey,
          filePath: null,
          x: cx,
          y: cy + 0.5,
          z: cz - plan.depth / 2 + 1.4,
          radius: 1.25,
          color: catColor,
          memberCount: plan.files.length,
          isExpanded: true,
        });
        visibleKeyMap.set(plan.cat.canonicalKey, plan.cat.canonicalKey);

        const spacingX = 4.2;
        const spacingZ = 3.8;
        const gridStartX = cx - ((plan.cols - 1) * spacingX) / 2;
        const gridStartZ = cz - ((plan.rows - 1) * spacingZ) / 2 + 1.1;

        plan.files.forEach((file, fIdx) => {
          const fc = fIdx % plan.cols;
          const fr = Math.floor(fIdx / plan.cols);
          const fx = gridStartX + fc * spacingX;
          const fy = cy + 0.25;
          const fz = gridStartZ + fr * spacingZ;
          const fileSymbols = (symbolsByFile.get(file.canonicalKey) ?? []).sort(
            (a, b) => (a.startLine ?? 0) - (b.startLine ?? 0),
          );
          const fileExpanded = options.expandedFiles.has(file.canonicalKey);

          visibleNodes.push({
            key: file.canonicalKey,
            label: file.name,
            kind: 'file',
            categoryKey: plan.cat.canonicalKey,
            filePath: file.filePath,
            x: fx,
            y: fy,
            z: fz,
            radius: fileExpanded ? 1.1 : 0.9,
            color: catColor,
            memberCount: fileSymbols.length,
            isExpanded: fileExpanded,
            isAuxiliary: isAuxiliaryNode(file),
          });
          visibleKeyMap.set(file.canonicalKey, file.canonicalKey);

          if (fileExpanded && fileSymbols.length > 0) {
            const sCols = Math.max(1, Math.ceil(Math.sqrt(fileSymbols.length)));
            fileSymbols.forEach((sym, sIdx) => {
              const sc = sIdx % sCols;
              const sr = Math.floor(sIdx / sCols);
              const sx = fx + (sc - (sCols - 1) / 2) * 1.45;
              const sy = fy + 2.3 + Math.floor(sIdx / (sCols * 2)) * 1.25;
              const sz = fz + (sr - (Math.ceil(fileSymbols.length / sCols) - 1) / 2) * 1.35;
              visibleNodes.push({
                key: sym.canonicalKey,
                label: sym.name,
                kind: sym.kind,
                categoryKey: plan.cat.canonicalKey,
                filePath: sym.filePath,
                x: sx,
                y: sy,
                z: sz,
                radius: sym.kind === 'class' || sym.kind === 'interface' ? 0.62 : 0.48,
                color: getNodeKindColor(sym.kind, plan.cat.canonicalKey),
                memberCount: 0,
                isExpanded: false,
              });
              visibleKeyMap.set(sym.canonicalKey, sym.canonicalKey);
            });
          } else {
            for (const sym of fileSymbols) {
              visibleKeyMap.set(sym.canonicalKey, file.canonicalKey);
            }
          }
        });
      }
    });
  } else {
    // --- Legacy / A안(cosmic) / C안(cluster) ---
    const radiusByCategory = new Map<string, number>();
    for (const cat of categories) {
      const count = (filesByCategory.get(cat.canonicalKey) ?? []).length;
      const isExpanded = options.expandedCategories.has(cat.canonicalKey);
      if (variant === 'legacy') {
        radiusByCategory.set(cat.canonicalKey, isExpanded ? Math.max(5.5, Math.min(13, Math.sqrt(Math.max(count, 1)) * 2.8)) : 3);
      } else if (variant === 'cosmic') {
        radiusByCategory.set(cat.canonicalKey, isExpanded ? Math.max(7.5, Math.min(16, Math.sqrt(Math.max(count, 1)) * 3.1)) : 3.2);
      } else {
        // cluster
        radiusByCategory.set(cat.canonicalKey, isExpanded ? Math.max(7.2, Math.min(15.5, Math.sqrt(Math.max(count, 1)) * 3.0)) : 4.2);
      }
    }

    const avgRadius =
      Array.from(radiusByCategory.values()).reduce((a, b) => a + b, 0) / Math.max(categories.length, 1);
    const catBaseRadius =
      variant === 'legacy'
        ? Math.max(18, Math.sqrt(Math.max(categories.length, 1)) * 12)
        : Math.max(24, Math.sqrt(Math.max(categories.length, 1)) * (10 + avgRadius * 0.9));

    const catPos =
      variant === 'legacy'
        ? (() => {
            const map = new Map<string, { x: number; y: number; z: number }>();
            categories.forEach((cat, idx) => {
              const [x, y, z] = fibonacciSpherePoint(idx, categories.length, catBaseRadius);
              map.set(cat.canonicalKey, { x, y, z });
            });
            for (let iter = 0; iter < 12; iter += 1) {
              for (const agg of graph.aggregatedEdges) {
                const a = map.get(agg.sourceCategory);
                const b = map.get(agg.targetCategory);
                if (!a || !b) continue;
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const dz = b.z - a.z;
                const dist = Math.hypot(dx, dy, dz) || 1;
                const desired = 22;
                if (dist > desired) {
                  const pull = Math.min(0.06, agg.weight * 0.008) * ((dist - desired) / dist);
                  a.x += dx * pull;
                  a.y += dy * pull;
                  a.z += dz * pull;
                  b.x -= dx * pull;
                  b.y -= dy * pull;
                  b.z -= dz * pull;
                }
              }
              for (let i = 0; i < categories.length; i += 1) {
                for (let j = i + 1; j < categories.length; j += 1) {
                  const a = map.get(categories[i]!.canonicalKey)!;
                  const b = map.get(categories[j]!.canonicalKey)!;
                  const dx = b.x - a.x;
                  const dy = b.y - a.y;
                  const dz = b.z - a.z;
                  const dist = Math.hypot(dx, dy, dz) || 0.1;
                  const minDist = 17;
                  if (dist < minDist) {
                    const push = ((minDist - dist) / dist) * 0.35;
                    a.x -= dx * push;
                    a.y -= dy * push;
                    a.z -= dz * push;
                    b.x += dx * push;
                    b.y += dy * push;
                    b.z += dz * push;
                  }
                }
              }
            }
            return map;
          })()
        : resolveCategoryCentersWithRadii(
            categories,
            graph.aggregatedEdges,
            radiusByCategory,
            catBaseRadius,
            variant === 'cluster' ? 9.5 : 8.0,
            variant === 'cosmic' ? 0.62 : 0.68,
          );

    for (const cat of categories) {
      const center = catPos.get(cat.canonicalKey) ?? { x: 0, y: 0, z: 0 };
      const catFiles = (filesByCategory.get(cat.canonicalKey) ?? []).sort((a, b) =>
        a.canonicalKey.localeCompare(b.canonicalKey),
      );
      const isExpanded = options.expandedCategories.has(cat.canonicalKey);
      const catColor = getCategoryColor(cat.canonicalKey);
      const spread = radiusByCategory.get(cat.canonicalKey) ?? 6;

      if (!isExpanded) {
        const clusterRadius =
          variant === 'cosmic'
            ? Math.min(2.8, 1.35 + Math.log2(catFiles.length + 1) * 0.34)
            : variant === 'cluster'
              ? Math.min(2.6, 1.3 + Math.log2(catFiles.length + 1) * 0.3)
              : Math.min(3.4, 1.5 + Math.log2(catFiles.length + 1) * 0.45);

        if (variant === 'cluster') {
          halos.push({
            categoryKey: cat.canonicalKey,
            name: cat.name,
            x: center.x,
            y: center.y,
            z: center.z,
            radius: clusterRadius + 1.8,
            color: catColor,
            shape: 'cluster_shell',
            isExpanded: false,
          });
        }

        visibleNodes.push({
          key: cat.canonicalKey,
          label: `${cat.name} (${catFiles.length})`,
          kind: 'category',
          categoryKey: cat.canonicalKey,
          filePath: null,
          x: center.x,
          y: center.y,
          z: center.z,
          radius: clusterRadius,
          color: catColor,
          memberCount: catFiles.length,
          isExpanded: false,
        });

        visibleKeyMap.set(cat.canonicalKey, cat.canonicalKey);
        for (const f of catFiles) {
          visibleKeyMap.set(f.canonicalKey, cat.canonicalKey);
          for (const sym of symbolsByFile.get(f.canonicalKey) ?? []) {
            visibleKeyMap.set(sym.canonicalKey, cat.canonicalKey);
          }
        }
      } else {
        if (variant === 'legacy') {
          halos.push({
            categoryKey: cat.canonicalKey,
            name: cat.name,
            x: center.x,
            y: center.y,
            z: center.z,
            radius: spread + 2.2,
            color: catColor,
            shape: 'wireframe_sphere',
            isExpanded: true,
          });
        } else if (variant === 'cluster') {
          halos.push({
            categoryKey: cat.canonicalKey,
            name: cat.name,
            x: center.x,
            y: center.y,
            z: center.z,
            radius: spread + 2.4,
            color: catColor,
            shape: 'cluster_shell',
            isExpanded: true,
          });
        }

        visibleNodes.push({
          key: cat.canonicalKey,
          label: cat.name,
          kind: 'category',
          categoryKey: cat.canonicalKey,
          filePath: null,
          x: center.x,
          y: variant === 'cosmic' ? center.y : center.y + spread + 1.5,
          z: center.z,
          radius: variant === 'cosmic' ? 1.45 : 1.25,
          color: catColor,
          memberCount: catFiles.length,
          isExpanded: true,
        });
        visibleKeyMap.set(cat.canonicalKey, cat.canonicalKey);

        const seed = hashString(cat.canonicalKey);
        catFiles.forEach((file, fIdx) => {
          const [ox, oy, oz] =
            variant === 'cosmic'
              ? constellationRingPoint(fIdx, catFiles.length, spread, seed)
              : fibonacciSpherePoint(fIdx, catFiles.length, variant === 'cluster' ? spread * 0.85 : spread);
          const fx = center.x + ox;
          const fy = center.y + oy;
          const fz = center.z + oz;
          const fileSymbols = (symbolsByFile.get(file.canonicalKey) ?? []).sort(
            (a, b) => (a.startLine ?? 0) - (b.startLine ?? 0),
          );
          const fileExpanded = options.expandedFiles.has(file.canonicalKey);

          visibleNodes.push({
            key: file.canonicalKey,
            label: file.name,
            kind: 'file',
            categoryKey: cat.canonicalKey,
            filePath: file.filePath,
            x: fx,
            y: fy,
            z: fz,
            radius: variant === 'cosmic' ? (fileExpanded ? 0.95 : 0.72) : fileExpanded ? 1.15 : 0.92,
            color: catColor,
            memberCount: fileSymbols.length,
            isExpanded: fileExpanded,
            isAuxiliary: isAuxiliaryNode(file),
          });
          visibleKeyMap.set(file.canonicalKey, file.canonicalKey);

          if (fileExpanded && fileSymbols.length > 0) {
            const symRadius = Math.max(2.0, Math.min(4.4, 1.6 + fileSymbols.length * 0.2));
            fileSymbols.forEach((sym, sIdx) => {
              const [sx, sy, sz] =
                variant === 'cosmic'
                  ? constellationRingPoint(sIdx, fileSymbols.length, symRadius, seed + fIdx)
                  : fibonacciSpherePoint(sIdx, fileSymbols.length, symRadius);
              visibleNodes.push({
                key: sym.canonicalKey,
                label: sym.name,
                kind: sym.kind,
                categoryKey: cat.canonicalKey,
                filePath: sym.filePath,
                x: fx + sx,
                y: fy + sy,
                z: fz + sz,
                radius: sym.kind === 'class' || sym.kind === 'interface' ? 0.62 : 0.46,
                color: getNodeKindColor(sym.kind, cat.canonicalKey),
                memberCount: 0,
                isExpanded: false,
              });
              visibleKeyMap.set(sym.canonicalKey, sym.canonicalKey);
            });
          } else {
            for (const sym of fileSymbols) {
              visibleKeyMap.set(sym.canonicalKey, file.canonicalKey);
            }
          }
        });
      }
    }
  }

  const nodeMap = new Map(visibleNodes.map((n) => [n.key, n]));

  // 가시 노드 기준으로 직선 방향 엣지 매핑 및 집계
  const edgeAcc = new Map<string, PositionedEdge>();

  for (const edge of graph.edges) {
    if (edge.kind === 'contains') {
      if (!options.allowedEdgeKinds.has('contains')) continue;
    } else if (!options.allowedEdgeKinds.has(edge.kind)) {
      continue;
    }

    const repSrc = visibleKeyMap.get(edge.sourceKey);
    const repDst = visibleKeyMap.get(edge.targetKey);
    if (!repSrc || !repDst || repSrc === repDst) continue;
    const srcNode = nodeMap.get(repSrc);
    const dstNode = nodeMap.get(repDst);
    if (!srcNode || !dstNode) continue;

    const isAggregated = repSrc !== edge.sourceKey || repDst !== edge.targetKey;
    const isIntraCategory = srcNode.categoryKey === dstNode.categoryKey;
    const accKey = `${repSrc}=>${repDst}::${edge.kind}`;
    const existing = edgeAcc.get(accKey);
    if (existing) {
      existing.weight += edge.weight;
      existing.isAggregated = true;
    } else {
      edgeAcc.set(accKey, {
        id: accKey,
        sourceKey: repSrc,
        targetKey: repDst,
        kind: edge.kind,
        weight: edge.weight,
        isAggregated,
        isIntraCategory,
      });
    }
  }

  return {
    nodes: visibleNodes,
    edges: Array.from(edgeAcc.values()),
    halos,
    nodeMap,
    auxiliaryHiddenCount,
  };
}

export function computeFocusNeighborhood(
  edges: PositionedEdge[],
  rootKey: string,
  hops = 1,
): { nodeKeys: Set<string>; edgeIds: Set<string> } {
  const nodeKeys = new Set<string>([rootKey]);
  const edgeIds = new Set<string>();
  let frontier = new Set<string>([rootKey]);

  for (let h = 0; h < hops; h += 1) {
    const nextFrontier = new Set<string>();
    for (const e of edges) {
      if (frontier.has(e.sourceKey) || frontier.has(e.targetKey)) {
        edgeIds.add(e.id);
        if (!nodeKeys.has(e.sourceKey)) {
          nodeKeys.add(e.sourceKey);
          nextFrontier.add(e.sourceKey);
        }
        if (!nodeKeys.has(e.targetKey)) {
          nodeKeys.add(e.targetKey);
          nextFrontier.add(e.targetKey);
        }
      }
    }
    frontier = nextFrontier;
    if (frontier.size === 0) break;
  }

  return { nodeKeys, edgeIds };
}
