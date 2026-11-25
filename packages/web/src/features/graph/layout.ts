import type { CodeEdgeKind, CodeGraph, CodeNode, CodeNodeKind } from '@devatlas/shared';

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
}

export interface PositionedEdge {
  id: string;
  sourceKey: string;
  targetKey: string;
  kind: CodeEdgeKind;
  weight: number;
  isAggregated: boolean;
}

export interface CategoryHalo {
  categoryKey: string;
  name: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  color: string;
}

export interface Computed3DGraph {
  nodes: PositionedNode[];
  edges: PositionedEdge[];
  halos: CategoryHalo[];
  nodeMap: Map<string, PositionedNode>;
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

/**
 * 피보나치 구면 분포(Golden-angle 3D sphere)를 이용해 노드를 인위적인 순차 흐름이 아닌
 * 균형 잡힌 3차원 구조 공간에 결정적으로 배치한다.
 */
function fibonacciSpherePoint(index: number, total: number, radius: number): [number, number, number] {
  if (total <= 1) return [0, 0, 0];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const y = 1 - (index / Math.max(total - 1, 1)) * 2;
  const ringR = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = goldenAngle * index;
  return [Math.cos(theta) * ringR * radius, y * radius * 0.72, Math.sin(theta) * ringR * radius];
}

/**
 * 카테고리·파일 펼침/접힘 상태와 엣지 필터를 반영하여
 * 가시 3D 노드·직선 방향 엣지·카테고리 클러스터 좌표를 계산한다.
 */
export function computeVisible3DGraph(
  graph: CodeGraph,
  options: {
    expandedCategories: Set<string>;
    expandedFiles: Set<string>;
    allowedEdgeKinds: Set<CodeEdgeKind>;
    searchFilter?: string;
  },
): Computed3DGraph {
  const categories = graph.nodes
    .filter((n) => n.kind === 'category')
    .sort((a, b) => a.canonicalKey.localeCompare(b.canonicalKey));

  const filesByCategory = new Map<string, CodeNode[]>();
  const symbolsByFile = new Map<string, CodeNode[]>();
  const nodeByKey = new Map<string, CodeNode>();

  for (const n of graph.nodes) {
    nodeByKey.set(n.canonicalKey, n);
    if (n.kind === 'file') {
      const list = filesByCategory.get(n.categoryKey) ?? [];
      list.push(n);
      filesByCategory.set(n.categoryKey, list);
    } else if (['class', 'interface', 'function', 'method'].includes(n.kind) && n.filePath) {
      const fileKey = `file:${n.filePath}`;
      const list = symbolsByFile.get(fileKey) ?? [];
      list.push(n);
      symbolsByFile.set(fileKey, list);
    }
  }

  // 1. 카테고리 중심 좌표 계산 (구면 배치 + 결합도 기반 약한 인력 완화)
  const catBaseRadius = Math.max(18, Math.sqrt(Math.max(categories.length, 1)) * 12);
  const catPos = new Map<string, { x: number; y: number; z: number }>();

  categories.forEach((cat, idx) => {
    const [x, y, z] = fibonacciSpherePoint(idx, categories.length, catBaseRadius);
    catPos.set(cat.canonicalKey, { x, y, z });
  });

  // 결합도가 높은 카테고리끼리 살짝 가까워지도록 12회 결정적 완화 (최소 거리 유지)
  for (let iter = 0; iter < 12; iter += 1) {
    for (const agg of graph.aggregatedEdges) {
      const a = catPos.get(agg.sourceCategory);
      const b = catPos.get(agg.targetCategory);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dy, dz) || 1;
      const desired = 22;
      if (dist > desired) {
        const pull = Math.min(0.06, (agg.weight * 0.008)) * ((dist - desired) / dist);
        a.x += dx * pull;
        a.y += dy * pull;
        a.z += dz * pull;
        b.x -= dx * pull;
        b.y -= dy * pull;
        b.z -= dz * pull;
      }
    }
    // 반발력 (카테고리 겹침 방지)
    for (let i = 0; i < categories.length; i += 1) {
      for (let j = i + 1; j < categories.length; j += 1) {
        const a = catPos.get(categories[i]!.canonicalKey)!;
        const b = catPos.get(categories[j]!.canonicalKey)!;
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

  const visibleNodes: PositionedNode[] = [];
  const halos: CategoryHalo[] = [];
  const visibleKeyMap = new Map<string, string>(); // original canonicalKey -> currently visible representative key

  for (const cat of categories) {
    const center = catPos.get(cat.canonicalKey) ?? { x: 0, y: 0, z: 0 };
    const catFiles = (filesByCategory.get(cat.canonicalKey) ?? []).sort((a, b) =>
      a.canonicalKey.localeCompare(b.canonicalKey),
    );
    const isExpanded = options.expandedCategories.has(cat.canonicalKey);
    const catColor = getCategoryColor(cat.canonicalKey);

    if (!isExpanded) {
      const clusterRadius = Math.min(3.4, 1.5 + Math.log2(catFiles.length + 1) * 0.45);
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
      const clusterSpread = Math.max(5.5, Math.min(13, Math.sqrt(Math.max(catFiles.length, 1)) * 2.8));
      halos.push({
        categoryKey: cat.canonicalKey,
        name: cat.name,
        x: center.x,
        y: center.y,
        z: center.z,
        radius: clusterSpread + 2.2,
        color: catColor,
      });

      // 펼친 카테고리의 헤더/앵커 노드
      visibleNodes.push({
        key: cat.canonicalKey,
        label: cat.name,
        kind: 'category',
        categoryKey: cat.canonicalKey,
        filePath: null,
        x: center.x,
        y: center.y + clusterSpread + 1.4,
        z: center.z,
        radius: 1.25,
        color: catColor,
        memberCount: catFiles.length,
        isExpanded: true,
      });
      visibleKeyMap.set(cat.canonicalKey, cat.canonicalKey);

      catFiles.forEach((file, fIdx) => {
        const [ox, oy, oz] = fibonacciSpherePoint(fIdx, catFiles.length, clusterSpread);
        const fx = center.x + ox;
        const fy = center.y + oy;
        const fz = center.z + oz;
        const fileSymbols = (symbolsByFile.get(file.canonicalKey) ?? []).sort((a, b) =>
          (a.startLine ?? 0) - (b.startLine ?? 0),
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
          radius: fileExpanded ? 1.15 : 0.95,
          color: catColor,
          memberCount: fileSymbols.length,
          isExpanded: fileExpanded,
        });
        visibleKeyMap.set(file.canonicalKey, file.canonicalKey);

        if (fileExpanded && fileSymbols.length > 0) {
          const symRadius = Math.max(2.2, Math.min(4.8, 1.8 + fileSymbols.length * 0.22));
          fileSymbols.forEach((sym, sIdx) => {
            const [sx, sy, sz] = fibonacciSpherePoint(sIdx, fileSymbols.length, symRadius);
            visibleNodes.push({
              key: sym.canonicalKey,
              label: sym.name,
              kind: sym.kind,
              categoryKey: cat.canonicalKey,
              filePath: sym.filePath,
              x: fx + sx,
              y: fy + sy,
              z: fz + sz,
              radius: sym.kind === 'class' || sym.kind === 'interface' ? 0.68 : 0.52,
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

  // 검색 필터 적용 시 매칭 노드만 강조/유지하지 않고 전체 구조는 유지하되 호출측이 필터링 가능하게 함
  const nodeMap = new Map(visibleNodes.map((n) => [n.key, n]));

  // 2. 가시 노드 기준으로 직선 방향 엣지 매핑 및 집계
  const edgeAcc = new Map<string, PositionedEdge>();

  for (const edge of graph.edges) {
    if (edge.kind === 'contains') {
      // 파일이 펼쳐졌을 때 파일 -> 심볼 소속 선은 선택적으로 표시
      if (!options.allowedEdgeKinds.has('contains')) continue;
    } else if (!options.allowedEdgeKinds.has(edge.kind)) {
      continue;
    }

    const repSrc = visibleKeyMap.get(edge.sourceKey);
    const repDst = visibleKeyMap.get(edge.targetKey);
    if (!repSrc || !repDst || repSrc === repDst) continue;
    if (!nodeMap.has(repSrc) || !nodeMap.has(repDst)) continue;

    const isAggregated = repSrc !== edge.sourceKey || repDst !== edge.targetKey;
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
      });
    }
  }

  return {
    nodes: visibleNodes,
    edges: Array.from(edgeAcc.values()),
    halos,
    nodeMap,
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
