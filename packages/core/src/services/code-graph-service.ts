import {
  UpsertCodeNodeDescriptionInputSchema,
  type AnalysisSnapshot,
  type AnalysisSnapshotStatus,
  type CodeEdge,
  type CodeEdgeKind,
  type CodeGraph,
  type CodeNode,
  type CodeNodeDescription,
  type CodeNodeDescriptionSource,
  type CodeNodeKind,
  type EdgeResolution,
  type UpsertCodeNodeDescriptionInput,
} from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';
import type { LinkService, RelatedEntitiesSummary } from './link-service.js';
import type { SearchService } from './search-service.js';

interface SnapshotRow {
  id: string;
  project_id: string;
  status: AnalysisSnapshotStatus;
  git_commit: string | null;
  git_branch: string | null;
  file_count: number;
  node_count: number;
  edge_count: number;
  stats_json: string;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
}

interface CodeNodeRow {
  id: string;
  project_id: string;
  snapshot_id: string;
  canonical_key: string;
  kind: CodeNodeKind;
  name: string;
  file_path: string | null;
  parent_key: string | null;
  category_key: string;
  language: string | null;
  start_line: number | null;
  end_line: number | null;
  signature: string | null;
  exported: number;
  content_hash: string | null;
  metadata_json: string;
}

interface CodeEdgeRow {
  id: string;
  project_id: string;
  snapshot_id: string;
  source_key: string;
  target_key: string;
  kind: CodeEdgeKind;
  resolution: EdgeResolution;
  weight: number;
  metadata_json: string;
}

interface CodeNodeDescriptionRow {
  project_id: string;
  canonical_key: string;
  summary: string;
  details_md: string;
  key_points_json: string;
  content_hash: string | null;
  source: CodeNodeDescriptionSource;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface SaveSnapshotNodeInput {
  canonicalKey: string;
  kind: CodeNodeKind;
  name: string;
  filePath: string | null;
  parentKey: string | null;
  categoryKey: string;
  language: string | null;
  startLine: number | null;
  endLine: number | null;
  signature: string | null;
  exported: boolean;
  contentHash: string | null;
  metadata?: Record<string, unknown>;
}

export interface SaveSnapshotEdgeInput {
  sourceKey: string;
  targetKey: string;
  kind: CodeEdgeKind;
  resolution: EdgeResolution;
  weight?: number;
  metadata?: Record<string, unknown>;
}

export interface NodeInspectionResult {
  node: CodeNode;
  incomingEdges: CodeEdge[];
  outgoingEdges: CodeEdge[];
  related: RelatedEntitiesSummary;
  description: CodeNodeDescription | null;
}

export interface DependencyTraceResult {
  rootKey: string;
  depth: number;
  direction: 'both' | 'upstream' | 'downstream';
  nodes: CodeNode[];
  edges: CodeEdge[];
}

export class CodeGraphService {
  constructor(
    private readonly database: DevAtlasDatabase,
    private readonly search: SearchService,
    private readonly links: LinkService,
  ) {}

  public createRunningSnapshot(
    projectId: string,
    gitMeta?: { commit: string | null; branch: string | null },
  ): AnalysisSnapshot {
    const id = newId('snp');
    const startedAt = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO analysis_snapshots (
          id, project_id, status, git_commit, git_branch,
          file_count, node_count, edge_count, stats_json, started_at, owner_id
        ) VALUES (?, ?, 'running', ?, ?, 0, 0, 0, '{}', ?, ?)`,
      )
      .run(id, projectId, gitMeta?.commit ?? null, gitMeta?.branch ?? null, startedAt, this.database.workerId);

    return this.getSnapshotById(id)!;
  }

  public completeSnapshot(
    projectId: string,
    snapshotId: string,
    payload: {
      fileCount: number;
      nodes: SaveSnapshotNodeInput[];
      edges: SaveSnapshotEdgeInput[];
      stats: Record<string, unknown>;
    },
  ): AnalysisSnapshot {
    const completedAt = nowIso();
    const persistedNodes: CodeNode[] = [];

    this.database.transaction(() => {
      const insertNode = this.database.db.prepare(
        `INSERT OR REPLACE INTO code_nodes (
          id, project_id, snapshot_id, canonical_key, kind, name,
          file_path, parent_key, category_key, language,
          start_line, end_line, signature, exported, content_hash, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const n of payload.nodes) {
        const nodeId = newId('cdn');
        const metadata = n.metadata ?? {};
        insertNode.run(
          nodeId,
          projectId,
          snapshotId,
          n.canonicalKey,
          n.kind,
          n.name,
          n.filePath,
          n.parentKey,
          n.categoryKey,
          n.language,
          n.startLine,
          n.endLine,
          n.signature,
          n.exported ? 1 : 0,
          n.contentHash,
          JSON.stringify(metadata),
        );
        persistedNodes.push({
          id: nodeId,
          projectId,
          snapshotId,
          canonicalKey: n.canonicalKey,
          kind: n.kind,
          name: n.name,
          filePath: n.filePath,
          parentKey: n.parentKey,
          categoryKey: n.categoryKey,
          language: n.language,
          startLine: n.startLine,
          endLine: n.endLine,
          signature: n.signature,
          exported: n.exported,
          contentHash: n.contentHash,
          metadata,
        });
      }

      const insertEdge = this.database.db.prepare(
        `INSERT INTO code_edges (
          id, project_id, snapshot_id, source_key, target_key,
          kind, resolution, weight, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const e of payload.edges) {
        insertEdge.run(
          newId('cde'),
          projectId,
          snapshotId,
          e.sourceKey,
          e.targetKey,
          e.kind,
          e.resolution,
          e.weight ?? 1,
          JSON.stringify(e.metadata ?? {}),
        );
      }

      this.database.db
        .prepare(
          `UPDATE analysis_snapshots
           SET status = 'completed',
               file_count = ?,
               node_count = ?,
               edge_count = ?,
               stats_json = ?,
               completed_at = ?
           WHERE id = ?`,
        )
        .run(
          payload.fileCount,
          payload.nodes.length,
          payload.edges.length,
          JSON.stringify(payload.stats),
          completedAt,
          snapshotId,
        );
    });

    this.search.replaceCodeNodesIndex(projectId, persistedNodes, this.getDescriptionSearchMap(projectId));
    this.links.reconcileCodeLinks(projectId);
    return this.getSnapshotById(snapshotId)!;
  }

  public failSnapshot(snapshotId: string, errorMessage: string): void {
    this.database.db
      .prepare(
        `UPDATE analysis_snapshots
         SET status = 'failed', error_message = ?, completed_at = ?
         WHERE id = ?`,
      )
      .run(errorMessage, nowIso(), snapshotId);
  }

  public getSnapshotById(snapshotId: string): AnalysisSnapshot | null {
    const row = this.database.db
      .prepare('SELECT * FROM analysis_snapshots WHERE id = ?')
      .get(snapshotId) as SnapshotRow | undefined;
    return row ? this.mapSnapshot(row) : null;
  }

  public getLatestCompletedSnapshot(projectId: string): AnalysisSnapshot | null {
    const row = this.database.db
      .prepare(
        `SELECT * FROM analysis_snapshots
         WHERE project_id = ? AND status = 'completed'
         ORDER BY completed_at DESC, started_at DESC
         LIMIT 1`,
      )
      .get(projectId) as SnapshotRow | undefined;
    return row ? this.mapSnapshot(row) : null;
  }

  public listSnapshots(projectId: string, limit = 10): AnalysisSnapshot[] {
    const rows = this.database.db
      .prepare(
        `SELECT * FROM analysis_snapshots
         WHERE project_id = ?
         ORDER BY started_at DESC
         LIMIT ?`,
      )
      .all(projectId, limit) as unknown as SnapshotRow[];
    return rows.map((r) => this.mapSnapshot(r));
  }

  public getGraph(projectId: string, snapshotId?: string): CodeGraph | null {
    const snapshot = snapshotId
      ? this.getSnapshotById(snapshotId)
      : this.getLatestCompletedSnapshot(projectId);
    if (!snapshot || snapshot.projectId !== projectId) return null;

    const nodeRows = this.database.db
      .prepare('SELECT * FROM code_nodes WHERE snapshot_id = ?')
      .all(snapshot.id) as unknown as CodeNodeRow[];
    const edgeRows = this.database.db
      .prepare('SELECT * FROM code_edges WHERE snapshot_id = ?')
      .all(snapshot.id) as unknown as CodeEdgeRow[];

    const nodes = nodeRows.map((r) => this.mapNode(r));
    const edges = edgeRows.map((r) => this.mapEdge(r));
    const aggregatedEdges = this.computeCategoryAggregatedEdges(nodes, edges);

    return {
      snapshot,
      nodes,
      edges,
      aggregatedEdges,
    };
  }

  public getNodeByKey(projectId: string, canonicalKey: string, snapshotId?: string): CodeNode | null {
    const snapshot = snapshotId
      ? this.getSnapshotById(snapshotId)
      : this.getLatestCompletedSnapshot(projectId);
    if (!snapshot) return null;

    const row = this.database.db
      .prepare('SELECT * FROM code_nodes WHERE snapshot_id = ? AND canonical_key = ?')
      .get(snapshot.id, canonicalKey) as CodeNodeRow | undefined;
    return row ? this.mapNode(row) : null;
  }

  public getNodeHashesByKeys(projectId: string, keys: string[], snapshotId?: string): Record<string, string> {
    if (keys.length === 0) return {};
    const snapshot = snapshotId
      ? this.getSnapshotById(snapshotId)
      : this.getLatestCompletedSnapshot(projectId);
    if (!snapshot) return {};

    const uniqueKeys = Array.from(new Set(keys));
    const rows = this.database.db
      .prepare(
        `SELECT canonical_key, content_hash, signature
         FROM code_nodes
         WHERE snapshot_id = ? AND canonical_key IN (${uniqueKeys.map(() => '?').join(',')})`,
      )
      .all(snapshot.id, ...uniqueKeys) as Array<{
      canonical_key: string;
      content_hash: string | null;
      signature: string | null;
    }>;

    const map: Record<string, string> = {};
    for (const r of rows) {
      map[r.canonical_key] = r.content_hash ?? r.signature ?? 'present';
    }
    return map;
  }

  public inspectNode(projectId: string, canonicalKey: string): NodeInspectionResult | null {
    const snapshot = this.getLatestCompletedSnapshot(projectId);
    if (!snapshot) return null;

    const node = this.getNodeByKey(projectId, canonicalKey, snapshot.id);
    if (!node) return null;

    const incomingRows = this.database.db
      .prepare('SELECT * FROM code_edges WHERE snapshot_id = ? AND target_key = ?')
      .all(snapshot.id, canonicalKey) as unknown as CodeEdgeRow[];
    const outgoingRows = this.database.db
      .prepare('SELECT * FROM code_edges WHERE snapshot_id = ? AND source_key = ?')
      .all(snapshot.id, canonicalKey) as unknown as CodeEdgeRow[];

    const related = this.links.getRelatedSummary(projectId, 'code_node', canonicalKey);
    const description = this.getNodeDescription(projectId, canonicalKey, node.contentHash);

    return {
      node,
      incomingEdges: incomingRows.map((r) => this.mapEdge(r)),
      outgoingEdges: outgoingRows.map((r) => this.mapEdge(r)),
      related,
      description,
    };
  }

  public getNodeDescription(
    projectId: string,
    canonicalKey: string,
    currentContentHash?: string | null,
  ): CodeNodeDescription | null {
    const row = this.database.db
      .prepare('SELECT * FROM code_node_descriptions WHERE project_id = ? AND canonical_key = ?')
      .get(projectId, canonicalKey) as CodeNodeDescriptionRow | undefined;
    if (!row) return null;
    const hashToCompare =
      currentContentHash !== undefined
        ? currentContentHash
        : (this.getNodeByKey(projectId, canonicalKey)?.contentHash ?? null);
    return this.mapDescription(row, hashToCompare);
  }

  public listNodeDescriptions(projectId: string): CodeNodeDescription[] {
    const rows = this.database.db
      .prepare(
        `SELECT * FROM code_node_descriptions
         WHERE project_id = ?
         ORDER BY updated_at DESC, canonical_key ASC`,
      )
      .all(projectId) as unknown as CodeNodeDescriptionRow[];
    if (rows.length === 0) return [];
    const hashes = this.getNodeHashesByKeys(
      projectId,
      rows.map((r) => r.canonical_key),
    );
    return rows.map((row) => this.mapDescription(row, hashes[row.canonical_key] ?? null));
  }

  public upsertNodeDescription(
    projectId: string,
    rawInput: UpsertCodeNodeDescriptionInput,
    updatedBy = 'system',
  ): CodeNodeDescription {
    const input = UpsertCodeNodeDescriptionInputSchema.parse(rawInput);
    const node = this.getNodeByKey(projectId, input.canonicalKey);
    const contentHash = input.contentHash !== undefined ? input.contentHash : (node?.contentHash ?? null);
    const now = nowIso();

    this.database.db
      .prepare(
        `INSERT INTO code_node_descriptions (
          project_id, canonical_key, summary, details_md, key_points_json,
          content_hash, source, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, canonical_key) DO UPDATE SET
          summary = excluded.summary,
          details_md = excluded.details_md,
          key_points_json = excluded.key_points_json,
          content_hash = excluded.content_hash,
          source = excluded.source,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`,
      )
      .run(
        projectId,
        input.canonicalKey,
        input.summary,
        input.detailsMd,
        JSON.stringify(input.keyPoints),
        contentHash,
        input.source,
        updatedBy,
        now,
        now,
      );

    if (node) {
      this.reindexNodeWithDescription(projectId, node, input.summary, input.keyPoints);
    }

    return this.getNodeDescription(projectId, input.canonicalKey, node?.contentHash ?? null)!;
  }

  public upsertNodeDescriptionsBulk(
    projectId: string,
    items: UpsertCodeNodeDescriptionInput[],
    updatedBy = 'system',
  ): number {
    if (items.length === 0) return 0;
    const parsed = items.map((item) => UpsertCodeNodeDescriptionInputSchema.parse(item));
    const now = nowIso();
    const hashes = this.getNodeHashesByKeys(
      projectId,
      parsed.map((item) => item.canonicalKey),
    );

    this.database.transaction(() => {
      const stmt = this.database.db.prepare(
        `INSERT INTO code_node_descriptions (
          project_id, canonical_key, summary, details_md, key_points_json,
          content_hash, source, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, canonical_key) DO UPDATE SET
          summary = excluded.summary,
          details_md = excluded.details_md,
          key_points_json = excluded.key_points_json,
          content_hash = excluded.content_hash,
          source = excluded.source,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`,
      );

      for (const item of parsed) {
        const contentHash =
          item.contentHash !== undefined ? item.contentHash : (hashes[item.canonicalKey] ?? null);
        stmt.run(
          projectId,
          item.canonicalKey,
          item.summary,
          item.detailsMd,
          JSON.stringify(item.keyPoints),
          contentHash,
          item.source,
          updatedBy,
          now,
          now,
        );
      }
    });

    const graph = this.getGraph(projectId);
    if (graph) {
      this.search.replaceCodeNodesIndex(projectId, graph.nodes, this.getDescriptionSearchMap(projectId));
    }

    return parsed.length;
  }

  public deleteNodeDescription(projectId: string, canonicalKey: string): boolean {
    const res = this.database.db
      .prepare('DELETE FROM code_node_descriptions WHERE project_id = ? AND canonical_key = ?')
      .run(projectId, canonicalKey);
    const deleted = Number(res.changes ?? 0) > 0;
    if (deleted) {
      const node = this.getNodeByKey(projectId, canonicalKey);
      if (node) this.reindexNodeWithDescription(projectId, node, '', []);
    }
    return deleted;
  }

  private getDescriptionSearchMap(projectId: string): Map<string, string> {
    const rows = this.database.db
      .prepare('SELECT canonical_key, summary, key_points_json FROM code_node_descriptions WHERE project_id = ?')
      .all(projectId) as Array<{ canonical_key: string; summary: string; key_points_json: string }>;
    const map = new Map<string, string>();
    for (const row of rows) {
      let points: string[] = [];
      try {
        const parsed = JSON.parse(row.key_points_json) as unknown;
        if (Array.isArray(parsed)) points = parsed.filter((p): p is string => typeof p === 'string');
      } catch {
        points = [];
      }
      map.set(row.canonical_key, [row.summary, ...points].filter(Boolean).join(' '));
    }
    return map;
  }

  private reindexNodeWithDescription(
    projectId: string,
    node: CodeNode,
    summary: string,
    keyPoints: string[],
  ): void {
    const body = [
      node.canonicalKey,
      node.filePath ?? '',
      node.signature ?? '',
      node.categoryKey,
      summary,
      ...keyPoints,
    ]
      .filter(Boolean)
      .join(' ');
    const tags = [node.kind, node.language ?? ''].filter(Boolean).join(' ');
    this.search.indexEntry(projectId, 'code_node', node.canonicalKey, node.name, body, tags);
  }

  public traceDependencies(
    projectId: string,
    rootKey: string,
    options?: { depth?: number; direction?: 'both' | 'upstream' | 'downstream'; edgeKinds?: CodeEdgeKind[] },
  ): DependencyTraceResult | null {
    const graph = this.getGraph(projectId);
    if (!graph) return null;

    const nodeMap = new Map(graph.nodes.map((n) => [n.canonicalKey, n]));
    if (!nodeMap.has(rootKey)) return null;

    const maxDepth = Math.min(Math.max(options?.depth ?? 2, 1), 5);
    const direction = options?.direction ?? 'both';
    const allowedKinds = options?.edgeKinds?.length ? new Set(options.edgeKinds) : null;

    const relevantEdges = graph.edges.filter((e) => {
      if (e.kind === 'contains') return false;
      if (allowedKinds && !allowedKinds.has(e.kind)) return false;
      return true;
    });

    const outAdj = new Map<string, CodeEdge[]>();
    const inAdj = new Map<string, CodeEdge[]>();
    for (const e of relevantEdges) {
      const o = outAdj.get(e.sourceKey) ?? [];
      o.push(e);
      outAdj.set(e.sourceKey, o);

      const i = inAdj.get(e.targetKey) ?? [];
      i.push(e);
      inAdj.set(e.targetKey, i);
    }

    const visitedNodes = new Set<string>([rootKey]);
    const collectedEdges = new Map<string, CodeEdge>();
    const queue: Array<{ key: string; dist: number }> = [{ key: rootKey, dist: 0 }];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current.dist >= maxDepth) continue;

      if (direction === 'both' || direction === 'downstream') {
        for (const edge of outAdj.get(current.key) ?? []) {
          collectedEdges.set(edge.id, edge);
          if (!visitedNodes.has(edge.targetKey) && nodeMap.has(edge.targetKey)) {
            visitedNodes.add(edge.targetKey);
            queue.push({ key: edge.targetKey, dist: current.dist + 1 });
          }
        }
      }

      if (direction === 'both' || direction === 'upstream') {
        for (const edge of inAdj.get(current.key) ?? []) {
          collectedEdges.set(edge.id, edge);
          if (!visitedNodes.has(edge.sourceKey) && nodeMap.has(edge.sourceKey)) {
            visitedNodes.add(edge.sourceKey);
            queue.push({ key: edge.sourceKey, dist: current.dist + 1 });
          }
        }
      }
    }

    return {
      rootKey,
      depth: maxDepth,
      direction,
      nodes: Array.from(visitedNodes)
        .map((k) => nodeMap.get(k))
        .filter((n): n is CodeNode => Boolean(n)),
      edges: Array.from(collectedEdges.values()),
    };
  }

  public computeCategoryAggregatedEdges(
    nodes: CodeNode[],
    edges: CodeEdge[],
  ): CodeGraph['aggregatedEdges'] {
    const nodeToCategory = new Map<string, string>();
    for (const n of nodes) {
      nodeToCategory.set(n.canonicalKey, n.categoryKey);
    }

    const acc = new Map<
      string,
      { sourceCategory: string; targetCategory: string; kind: CodeEdgeKind; weight: number }
    >();

    for (const edge of edges) {
      if (edge.kind === 'contains') continue;
      const srcCat = nodeToCategory.get(edge.sourceKey);
      const dstCat = nodeToCategory.get(edge.targetKey);
      if (!srcCat || !dstCat || srcCat === dstCat) continue;

      const key = `${srcCat}=>${dstCat}::${edge.kind}`;
      const existing = acc.get(key);
      if (existing) {
        existing.weight += edge.weight;
      } else {
        acc.set(key, {
          sourceCategory: srcCat,
          targetCategory: dstCat,
          kind: edge.kind,
          weight: edge.weight,
        });
      }
    }

    return Array.from(acc.values()).sort((a, b) => b.weight - a.weight);
  }

  private mapSnapshot(row: SnapshotRow): AnalysisSnapshot {
    return {
      id: row.id,
      projectId: row.project_id,
      status: row.status,
      gitCommit: row.git_commit,
      gitBranch: row.git_branch,
      fileCount: row.file_count,
      nodeCount: row.node_count,
      edgeCount: row.edge_count,
      stats: JSON.parse(row.stats_json) as Record<string, unknown>,
      errorMessage: row.error_message,
      startedAt: row.started_at,
      completedAt: row.completed_at,
    };
  }

  private mapNode(row: CodeNodeRow): CodeNode {
    return {
      id: row.id,
      projectId: row.project_id,
      snapshotId: row.snapshot_id,
      canonicalKey: row.canonical_key,
      kind: row.kind,
      name: row.name,
      filePath: row.file_path,
      parentKey: row.parent_key,
      categoryKey: row.category_key,
      language: row.language,
      startLine: row.start_line,
      endLine: row.end_line,
      signature: row.signature,
      exported: row.exported === 1,
      contentHash: row.content_hash,
      metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
    };
  }

  private mapEdge(row: CodeEdgeRow): CodeEdge {
    return {
      id: row.id,
      projectId: row.project_id,
      snapshotId: row.snapshot_id,
      sourceKey: row.source_key,
      targetKey: row.target_key,
      kind: row.kind,
      resolution: row.resolution,
      weight: row.weight,
      metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
    };
  }

  private mapDescription(
    row: CodeNodeDescriptionRow,
    currentContentHash: string | null,
  ): CodeNodeDescription {
    let keyPoints: string[] = [];
    try {
      const parsed = JSON.parse(row.key_points_json) as unknown;
      if (Array.isArray(parsed)) {
        keyPoints = parsed.filter((p): p is string => typeof p === 'string');
      }
    } catch {
      keyPoints = [];
    }
    const isStale = Boolean(
      row.content_hash && currentContentHash && row.content_hash !== currentContentHash,
    );
    return {
      projectId: row.project_id,
      canonicalKey: row.canonical_key,
      summary: row.summary,
      detailsMd: row.details_md,
      keyPoints,
      contentHash: row.content_hash,
      source: row.source,
      updatedBy: row.updated_by,
      isStale,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
