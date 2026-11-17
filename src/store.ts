import type { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeProject, type AnalysisResult, type AnalysisStats } from './analyzer.js';

export interface Project {
  id: number;
  name: string;
  rootPath: string;
  createdAt: string;
  analyzedAt: string | null;
  stats: AnalysisStats | null;
}

export interface CodeNode {
  id: number;
  kind: string;
  name: string;
  qualifiedName: string;
  filePath: string | null;
  parentId: number | null;
  startLine: number | null;
  endLine: number | null;
  exported: boolean;
  signature: string | null;
}

export interface CodeEdge {
  id: number;
  kind: string;
  sourceId: number;
  targetId: number;
  line: number | null;
  count: number;
  detail: string | null;
}

export interface Relation extends CodeEdge {
  node: CodeNode; // the node on the other end
}

const SYMBOL_KINDS = ['function', 'class', 'method', 'component'];

type Row = Record<string, any>;

const toProject = (r: Row): Project => ({
  id: r.id, name: r.name, rootPath: r.root_path, createdAt: r.created_at, analyzedAt: r.analyzed_at,
  stats: r.analysis_stats ? JSON.parse(r.analysis_stats) : null,
});
const toNode = (r: Row): CodeNode => ({
  id: r.id, kind: r.kind, name: r.name, qualifiedName: r.qualified_name, filePath: r.file_path, parentId: r.parent_id,
  startLine: r.start_line, endLine: r.end_line, exported: !!r.exported, signature: r.signature,
});
const toEdge = (r: Row): CodeEdge => ({
  id: r.id, kind: r.kind, sourceId: r.source_id, targetId: r.target_id, line: r.line, count: r.count, detail: r.detail,
});

const samePath = (a: string, b: string) =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const isInside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

export class Store {
  constructor(readonly db: DatabaseSync) {}

  // ---------- projects ----------

  listProjects(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY name').all() as Row[]).map(toProject);
  }

  /** Find a project by id, name, root path, or any path inside its root. */
  findProject(ref: string | number): Project | undefined {
    const projects = this.listProjects();
    const s = String(ref).trim();
    if (/^\d+$/.test(s)) {
      const p = projects.find((x) => x.id === Number(s));
      if (p) return p;
    }
    const byName = projects.find((x) => x.name === s);
    if (byName) return byName;
    const abs = path.resolve(s);
    return projects
      .filter((p) => samePath(p.rootPath, abs) || isInside(abs, p.rootPath))
      .sort((a, b) => b.rootPath.length - a.rootPath.length)[0];
  }

  requireProject(ref: string | number): Project {
    const p = this.findProject(ref);
    if (!p) throw new Error(`Project not found: ${ref}. Register it first (register_project / devatlas add).`);
    return p;
  }

  registerProject(dir: string, name?: string): Project {
    const root = path.resolve(dir);
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`Not a directory: ${root}`);
    try {
      execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, stdio: 'pipe' });
    } catch {
      throw new Error(`Not inside a Git work tree: ${root}`);
    }
    const existing = this.listProjects().find((p) => samePath(p.rootPath, root));
    if (existing) return existing;
    const projectName = name?.trim() || path.basename(root);
    if (this.listProjects().some((p) => p.name === projectName))
      throw new Error(`A project named "${projectName}" already exists; pass a different name.`);
    const r = this.db
      .prepare('INSERT INTO projects (name, root_path, created_at) VALUES (?, ?, ?) RETURNING *')
      .get(projectName, root, new Date().toISOString()) as Row;
    return toProject(r);
  }

  removeProject(ref: string | number): Project {
    const p = this.requireProject(ref);
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(p.id);
    return p;
  }

  // ---------- analysis ----------

  analyze(ref: string | number): Project {
    const p = this.requireProject(ref);
    this.saveAnalysis(p.id, analyzeProject(p.rootPath));
    return this.requireProject(p.id);
  }

  saveAnalysis(projectId: number, result: AnalysisResult): void {
    const db = this.db;
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM edges WHERE project_id = ?').run(projectId);
      db.prepare('DELETE FROM nodes WHERE project_id = ?').run(projectId);
      const ins = db.prepare(
        `INSERT INTO nodes (project_id, kind, name, qualified_name, file_path, start_line, end_line, exported, signature)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      );
      const ids = new Map<string, number>();
      for (const n of result.nodes) {
        const r = ins.get(projectId, n.kind, n.name, n.qualifiedName, n.filePath, n.startLine, n.endLine, n.exported ? 1 : 0, n.signature) as Row;
        ids.set(n.qualifiedName, r.id);
      }
      const setParent = db.prepare('UPDATE nodes SET parent_id = ? WHERE id = ?');
      for (const n of result.nodes) if (n.parent) setParent.run(ids.get(n.parent)!, ids.get(n.qualifiedName)!);
      const insEdge = db.prepare(
        'INSERT INTO edges (project_id, kind, source_id, target_id, line, count, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      for (const e of result.edges) insEdge.run(projectId, e.kind, ids.get(e.source)!, ids.get(e.target)!, e.line, e.count, e.detail);
      db.prepare('UPDATE projects SET analyzed_at = ?, analysis_stats = ? WHERE id = ?')
        .run(new Date().toISOString(), JSON.stringify(result.stats), projectId);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  // ---------- queries ----------

  searchSymbols(projectId: number, query: string, opts: { kinds?: string[]; limit?: number } = {}): CodeNode[] {
    const kinds = opts.kinds?.length ? opts.kinds : [...SYMBOL_KINDS, 'file'];
    const q = query.trim().toLowerCase();
    const rows = this.db
      .prepare(
        `SELECT * FROM nodes
         WHERE project_id = ? AND kind IN (${kinds.map(() => '?').join(',')})
           AND (lower(name) LIKE ? ESCAPE '\\' OR lower(qualified_name) LIKE ? ESCAPE '\\')
         ORDER BY (lower(name) = ?) DESC, (lower(name) LIKE ? ESCAPE '\\') DESC, exported DESC, length(name), qualified_name
         LIMIT ?`,
      )
      .all(projectId, ...kinds, `%${escapeLike(q)}%`, `%${escapeLike(q)}%`, q, `${escapeLike(q)}%`, opts.limit ?? 30) as Row[];
    return rows.map(toNode);
  }

  getNodeById(id: number): CodeNode | undefined {
    const r = this.db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as Row | undefined;
    return r && toNode(r);
  }

  /** Resolve a symbol reference: numeric id, qualified name (path#Name), file path, or a bare name. */
  resolveNode(projectId: number, ref: string | number): { node?: CodeNode; candidates: CodeNode[] } {
    const s = String(ref).trim();
    if (/^\d+$/.test(s)) {
      const n = this.getNodeById(Number(s));
      if (n) return { node: n, candidates: [] };
    }
    const exact = this.db
      .prepare('SELECT * FROM nodes WHERE project_id = ? AND qualified_name = ?')
      .get(projectId, s.replace(/\\/g, '/')) as Row | undefined;
    if (exact) return { node: toNode(exact), candidates: [] };
    const byName = (this.db
      .prepare(`SELECT * FROM nodes WHERE project_id = ? AND name = ? AND kind != 'module' ORDER BY exported DESC, qualified_name`)
      .all(projectId, s) as Row[]).map(toNode);
    if (byName.length === 1) return { node: byName[0], candidates: [] };
    return { candidates: byName.length ? byName : this.searchSymbols(projectId, s, { limit: 10 }) };
  }

  relations(nodeId: number): { outgoing: Relation[]; incoming: Relation[] } {
    const q = (col: 'source_id' | 'target_id', other: 'source_id' | 'target_id') =>
      (this.db
        .prepare(
          `SELECT e.*, n.id AS n_id, n.kind AS n_kind, n.name AS n_name, n.qualified_name AS n_qualified_name,
                  n.file_path AS n_file_path, n.parent_id AS n_parent_id, n.start_line AS n_start_line,
                  n.end_line AS n_end_line, n.exported AS n_exported, n.signature AS n_signature
           FROM edges e JOIN nodes n ON n.id = e.${other}
           WHERE e.${col} = ? ORDER BY e.kind, n.qualified_name`,
        )
        .all(nodeId) as Row[]).map((r) => ({
        ...toEdge(r),
        node: toNode(Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('n_')).map(([k, v]) => [k.slice(2), v]))),
      }));
    return { outgoing: q('source_id', 'target_id'), incoming: q('target_id', 'source_id') };
  }

  childrenOf(nodeId: number): CodeNode[] {
    return (this.db.prepare('SELECT * FROM nodes WHERE parent_id = ? ORDER BY start_line').all(nodeId) as Row[]).map(toNode);
  }

  /** Breadth-first traversal of calls/renders edges. */
  callHierarchy(nodeId: number, direction: 'callers' | 'callees', depth: number) {
    const [from, to] = direction === 'callees' ? ['source_id', 'target_id'] : ['target_id', 'source_id'];
    const stmt = this.db.prepare(
      `SELECT ${to} AS other, kind, line, count FROM edges WHERE ${from} = ? AND kind IN ('calls', 'renders')`,
    );
    const seen = new Set<number>([nodeId]);
    const levels: { depth: number; from: number; to: CodeNode; kind: string; line: number | null; count: number }[] = [];
    let frontier = [nodeId];
    for (let d = 1; d <= depth && frontier.length; d++) {
      const next: number[] = [];
      for (const id of frontier) {
        for (const r of stmt.all(id) as Row[]) {
          levels.push({ depth: d, from: id, to: this.getNodeById(r.other)!, kind: r.kind, line: r.line, count: r.count });
          if (!seen.has(r.other)) { seen.add(r.other); next.push(r.other); }
        }
      }
      frontier = next;
    }
    return levels;
  }

  /** Graph slice for visualization. */
  graph(projectId: number, opts: { view: 'files' | 'symbols'; focus?: number; depth?: number; includeModules?: boolean; limit?: number }) {
    const nodeKinds = opts.view === 'files' ? ['file', ...(opts.includeModules ? ['module'] : [])] : SYMBOL_KINDS;
    const edgeKinds = opts.view === 'files' ? ['imports'] : ['calls', 'renders'];
    const ph = (a: unknown[]) => a.map(() => '?').join(',');
    let nodes = (this.db
      .prepare(`SELECT * FROM nodes WHERE project_id = ? AND kind IN (${ph(nodeKinds)})`)
      .all(projectId, ...nodeKinds) as Row[]).map(toNode);
    const ids = new Set(nodes.map((n) => n.id));
    let edges = (this.db
      .prepare(`SELECT * FROM edges WHERE project_id = ? AND kind IN (${ph(edgeKinds)})`)
      .all(projectId, ...edgeKinds) as Row[]).map(toEdge).filter((e) => ids.has(e.sourceId) && ids.has(e.targetId));

    if (opts.focus !== undefined && ids.has(opts.focus)) {
      const keep = new Set([opts.focus]);
      let frontier = [opts.focus];
      for (let d = 0; d < (opts.depth ?? 2); d++) {
        const next: number[] = [];
        const current = new Set(frontier);
        for (const e of edges) {
          for (const [a, b] of [[e.sourceId, e.targetId], [e.targetId, e.sourceId]]) {
            if (current.has(a) && !keep.has(b)) { keep.add(b); next.push(b); }
          }
        }
        frontier = next;
      }
      nodes = nodes.filter((n) => keep.has(n.id));
    } else if (opts.view === 'symbols') {
      // Without a focus, hide symbols that have no relationships.
      const linked = new Set(edges.flatMap((e) => [e.sourceId, e.targetId]));
      nodes = nodes.filter((n) => linked.has(n.id));
    }

    const limit = opts.limit ?? 400;
    const truncated = nodes.length > limit;
    if (truncated) {
      const degree = new Map<number, number>();
      for (const e of edges) for (const id of [e.sourceId, e.targetId]) degree.set(id, (degree.get(id) ?? 0) + 1);
      nodes = nodes.sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0)).slice(0, limit);
    }
    const kept = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => kept.has(e.sourceId) && kept.has(e.targetId));
    return { nodes, edges, truncated };
  }
}

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}
