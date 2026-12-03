import {
  readCodeFeatures,
  readCodeRoleAssessment,
  type CodeEdge,
  type CodeFeatureSummary,
  type CodeFeatureTag,
  type CodeGraph,
  type CodeNode,
  type CodeRole,
  type CodeRoleAssessment,
} from '@devatlas/shared';

/**
 * 분석기 그래프 → 도시 탐색용 색인 (순수 계산, 스냅샷당 한 번).
 * - 파일 역할 · 근거 · 신뢰도 (분석기 metadata.codeRole)
 * - 기능 축 (metadata.features + 스냅샷 stats.codeFeatures)
 * - 함수 · 클래스 목록과 호출 관계 (calls 엣지, 인자 · 줄 번호)
 * - 데이터 흐름: API 요청 → 엔드포인트(추론), DB 접근, 반환 · 인자
 */

export interface SymbolInfo {
  key: string;
  name: string;
  kind: CodeNode['kind'];
  filePath: string;
  fileKey: string;
  startLine: number | null;
  endLine: number | null;
  signature: string | null;
  exported: boolean;
  dataFlow: { routes?: string[]; requests?: string[]; dbAccess?: number } | null;
  returns: string[];
}

export interface SymbolRelation {
  symbol: SymbolInfo;
  /** out: 고른 함수가 호출 · 요청, in: 상대가 고른 함수를 호출 · 요청 */
  direction: 'out' | 'in';
  kind: 'call' | 'api';
  /** 같은 파일 안 호출 */
  internal: boolean;
  /** 확정(정적 해석) / 추론(경로 문자열 대조 등) */
  inferred: boolean;
  line: number | null;
  args: string[];
  detail: string | null;
}

export interface CodeInsight {
  roleByFile: Map<string, CodeRoleAssessment>;
  featuresByFile: Map<string, CodeFeatureTag[]>;
  features: CodeFeatureSummary[];
  filesByFeature: Map<string, Set<string>>;
  symbolsByFile: Map<string, SymbolInfo[]>;
  symbolByKey: Map<string, SymbolInfo>;
  /** 심볼 키 → 나가는/들어오는 호출 · API 엣지 */
  outEdges: Map<string, CodeEdge[]>;
  inEdges: Map<string, CodeEdge[]>;
  /** 파일 단위 API 엣지 (분석기가 함수를 특정하지 못한 요청) */
  fileApiEdges: CodeEdge[];
  fileSignals: Map<string, { routes: string[]; requests: string[]; dbAccess: number; externalDb: string[] }>;
  hasAnalyzerRoles: boolean;
}

const fileKeyOf = (key: string): string | null => {
  if (key.startsWith('file:')) return key;
  if (key.startsWith('symbol:')) {
    const rest = key.slice('symbol:'.length);
    const i = rest.indexOf('#');
    return i > 0 ? `file:${rest.slice(0, i)}` : null;
  }
  return null;
};

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

export function buildCodeInsight(graph: CodeGraph | null | undefined): CodeInsight {
  const insight: CodeInsight = {
    roleByFile: new Map(),
    featuresByFile: new Map(),
    features: [],
    filesByFeature: new Map(),
    symbolsByFile: new Map(),
    symbolByKey: new Map(),
    outEdges: new Map(),
    inEdges: new Map(),
    fileApiEdges: [],
    fileSignals: new Map(),
    hasAnalyzerRoles: false,
  };
  if (!graph) return insight;

  for (const node of graph.nodes) {
    if (node.kind === 'file') {
      const role = readCodeRoleAssessment(node.metadata);
      if (role) {
        insight.roleByFile.set(node.canonicalKey, role);
        insight.hasAnalyzerRoles = true;
      }
      const features = readCodeFeatures(node.metadata);
      if (features.length) insight.featuresByFile.set(node.canonicalKey, features);
      for (const f of features) {
        const set = insight.filesByFeature.get(f.key) ?? new Set<string>();
        set.add(node.canonicalKey);
        insight.filesByFeature.set(f.key, set);
      }
      const signals = node.metadata.signals as { routes?: string[]; requests?: string[]; sqlStrings?: number; dbCalls?: number } | undefined;
      const external = Array.isArray(node.metadata.externalImports) ? (node.metadata.externalImports as string[]) : [];
      if (signals) {
        insight.fileSignals.set(node.canonicalKey, {
          routes: signals.routes ?? [],
          requests: signals.requests ?? [],
          dbAccess: (signals.sqlStrings ?? 0) + (signals.dbCalls ?? 0),
          externalDb: external.filter((s) => /sqlite|postgres|^pg$|mysql|mongo|prisma|drizzle|typeorm|sequelize|knex|redis|supabase|sqlalchemy|psycopg/.test(s)),
        });
      }
      continue;
    }
    if (!node.filePath || !['function', 'method', 'class', 'interface'].includes(node.kind)) continue;
    const fileKey = `file:${node.filePath}`;
    const overview = node.metadata.codeOverview as { facts?: Array<{ kind: string; text: string }> } | undefined;
    const info: SymbolInfo = {
      key: node.canonicalKey,
      name: node.name,
      kind: node.kind,
      filePath: node.filePath,
      fileKey,
      startLine: node.startLine,
      endLine: node.endLine,
      signature: node.signature,
      exported: node.exported,
      dataFlow: (node.metadata.dataFlow as SymbolInfo['dataFlow']) ?? null,
      returns: (overview?.facts ?? []).filter((f) => f.kind === 'return').map((f) => f.text).slice(0, 3),
    };
    push(insight.symbolsByFile, fileKey, info);
    insight.symbolByKey.set(info.key, info);
  }
  for (const list of insight.symbolsByFile.values()) list.sort((a, b) => (a.startLine ?? 0) - (b.startLine ?? 0));

  for (const edge of graph.edges) {
    const isApi = edge.kind === 'depends_on' && edge.metadata?.flow === 'api';
    if (edge.kind !== 'calls' && !isApi) continue;
    if (isApi && (edge.sourceKey.startsWith('file:') || edge.targetKey.startsWith('file:'))) insight.fileApiEdges.push(edge);
    push(insight.outEdges, edge.sourceKey, edge);
    push(insight.inEdges, edge.targetKey, edge);
  }

  const stats = graph.snapshot.stats as { codeFeatures?: CodeFeatureSummary[] };
  insight.features = Array.isArray(stats.codeFeatures)
    ? stats.codeFeatures.filter((f) => insight.filesByFeature.has(f.key))
    : [...insight.filesByFeature.entries()].map(([key, files]) => ({
        key,
        label: [...insight.featuresByFile.values()].flat().find((t) => t.key === key)?.label ?? key,
        fileCount: files.size,
        roles: {},
      })).sort((a, b) => b.fileCount - a.fileCount);
  return insight;
}

/** 파일 역할 (분석기 판정이 있으면 그것, 없으면 undefined → 경로 규칙으로 대신) */
export function analyzedRole(insight: CodeInsight, fileKey: string): CodeRole | null | undefined {
  const a = insight.roleByFile.get(fileKey);
  return a ? a.role : insight.hasAnalyzerRoles ? null : undefined;
}

function relationOf(insight: CodeInsight, edge: CodeEdge, selfKey: string, direction: 'out' | 'in'): SymbolRelation | null {
  const otherKey = direction === 'out' ? edge.targetKey : edge.sourceKey;
  const isApi = edge.kind === 'depends_on';
  const other = insight.symbolByKey.get(otherKey);
  const otherFile = fileKeyOf(otherKey);
  const selfFile = fileKeyOf(selfKey);
  const symbol: SymbolInfo | null = other ?? (otherFile ? {
    key: otherKey, name: otherFile.slice('file:'.length).split('/').pop() ?? otherKey, kind: 'file' as CodeNode['kind'],
    filePath: otherFile.slice('file:'.length), fileKey: otherFile, startLine: null, endLine: null, signature: null, exported: false, dataFlow: null, returns: [],
  } : null);
  if (!symbol) return null;
  const meta = edge.metadata ?? {};
  return {
    symbol,
    direction,
    kind: isApi ? 'api' : 'call',
    internal: Boolean(selfFile && selfFile === otherFile),
    inferred: edge.resolution === 'heuristic',
    line: typeof meta.line === 'number' ? meta.line : null,
    args: Array.isArray(meta.args) ? (meta.args as string[]) : [],
    detail: isApi ? `${String(meta.request ?? '')}${meta.route && meta.route !== meta.request ? ` → ${String(meta.route)}` : ''}` : null,
  };
}

/** 심볼 하나의 호출 대상(out)과 호출자(in) */
export function symbolRelations(insight: CodeInsight, symbolKey: string): { callees: SymbolRelation[]; callers: SymbolRelation[] } {
  const callees = (insight.outEdges.get(symbolKey) ?? []).flatMap((e) => relationOf(insight, e, symbolKey, 'out') ?? []);
  const callers = (insight.inEdges.get(symbolKey) ?? []).flatMap((e) => relationOf(insight, e, symbolKey, 'in') ?? []);
  const order = (a: SymbolRelation, b: SymbolRelation) => Number(a.inferred) - Number(b.inferred) || Number(b.internal) - Number(a.internal) || a.symbol.name.localeCompare(b.symbol.name);
  return { callees: callees.sort(order), callers: callers.sort(order) };
}

/** 파일 단위 데이터 흐름 요약: 내보내는 요청 · 받는 엔드포인트 · DB 접근 (확정/추론 구분) */
export function fileDataFlow(insight: CodeInsight, fileKey: string): {
  requests: Array<{ request: string; route: string | null; targetFile: string | null }>;
  routes: Array<{ route: string; callers: string[] }>;
  db: { statements: number; libraries: string[] } | null;
} {
  const signals = insight.fileSignals.get(fileKey);
  const apiOut: CodeEdge[] = [];
  const apiIn: CodeEdge[] = [];
  const consider = (e: CodeEdge) => {
    if (!(e.kind === 'depends_on' && e.metadata?.flow === 'api')) return;
    if (fileKeyOf(e.sourceKey) === fileKey) apiOut.push(e);
    if (fileKeyOf(e.targetKey) === fileKey) apiIn.push(e);
  };
  const seen = new Set<CodeEdge>();
  for (const sym of [{ key: fileKey }, ...(insight.symbolsByFile.get(fileKey) ?? [])]) {
    for (const e of [...(insight.outEdges.get(sym.key) ?? []), ...(insight.inEdges.get(sym.key) ?? [])]) {
      if (!seen.has(e)) { seen.add(e); consider(e); }
    }
  }
  const requests = (signals?.requests ?? []).map((request) => {
    const edge = apiOut.find((e) => e.metadata?.request === request);
    const target = edge ? fileKeyOf(edge.targetKey) : null;
    return { request, route: edge ? String(edge.metadata?.route ?? '') : null, targetFile: target ? target.slice('file:'.length) : null };
  });
  const routes = (signals?.routes ?? []).map((route) => ({
    route,
    callers: [...new Set(apiIn.filter((e) => e.metadata?.route === route).flatMap((e) => fileKeyOf(e.sourceKey)?.slice('file:'.length) ?? []))],
  }));
  const db = signals && (signals.dbAccess > 0 || signals.externalDb.length) ? { statements: signals.dbAccess, libraries: signals.externalDb } : null;
  return { requests, routes, db };
}
