import { useCallback, useEffect, useMemo, useState } from 'react';
import { Background, Controls, MarkerType, MiniMap, Position, ReactFlow, type Edge, type Node } from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import { api, type CodeNode, type Graph, type NodeDetail, type Project, type Relation } from './api';

type View = 'symbols' | 'files';
const NODE_W = 210;
const NODE_H = 46;
const EDGE_COLOR: Record<string, string> = { calls: 'var(--edge-calls)', renders: 'var(--edge-renders)', imports: 'var(--edge-imports)' };
const viewFor = (kind: string): View => (kind === 'file' || kind === 'module' ? 'files' : 'symbols');

function layout(graph: Graph): { nodes: Node[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 18, ranksep: 70 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of graph.nodes) g.setNode(String(n.id), { width: NODE_W, height: NODE_H });
  for (const e of graph.edges) if (e.sourceId !== e.targetId) g.setEdge(String(e.sourceId), String(e.targetId));
  dagre.layout(g);
  const nodes: Node[] = graph.nodes.map((n) => {
    const p = g.node(String(n.id));
    return {
      id: String(n.id),
      position: { x: p.x - NODE_W / 2, y: p.y - NODE_H / 2 },
      data: {
        label: (
          <div className="node-label">
            <span className="node-name">{n.kind === 'method' ? n.qualifiedName.split('#')[1] : n.name}</span>
            <span className="node-sub">{n.kind === 'file' ? n.qualifiedName : n.kind === 'module' ? 'package' : `${n.kind} · ${n.filePath}`}</span>
          </div>
        ),
      },
      className: `kind-${n.kind}`,
      style: { width: NODE_W },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
    };
  });
  const edges: Edge[] = graph.edges.map((e) => ({
    id: String(e.id),
    source: String(e.sourceId),
    target: String(e.targetId),
    animated: e.kind === 'renders',
    label: e.count > 1 ? `×${e.count}` : undefined,
    style: { stroke: EDGE_COLOR[e.kind], strokeWidth: 1.4 },
    markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLOR[e.kind] },
  }));
  return { nodes, edges };
}

export function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [view, setView] = useState<View>('symbols');
  const [focus, setFocus] = useState<number | null>(null);
  const [depth, setDepth] = useState(2);
  const [modules, setModules] = useState(false);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [detail, setDetail] = useState<NodeDetail | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CodeNode[]>([]);
  const [newPath, setNewPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [graphVersion, setGraphVersion] = useState(0);

  const project = projects.find((p) => p.id === projectId) ?? null;

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }, []);

  const loadProjects = useCallback(async (select?: number) => {
    const list = await api.projects();
    setProjects(list);
    setProjectId((cur) => select ?? cur ?? list[0]?.id ?? null);
  }, []);

  useEffect(() => { run(() => loadProjects()); }, [run, loadProjects]);

  useEffect(() => {
    if (!projectId) return;
    run(async () => {
      setGraph(await api.graph(projectId, { view, focus, depth, modules }));
      setGraphVersion((v) => v + 1);
    });
  }, [projectId, view, focus, depth, modules, project?.analyzedAt, run]);

  const laidOut = useMemo(() => (graph ? layout(graph) : null), [graph]);

  useEffect(() => {
    if (!projectId || !query.trim()) { setResults([]); return; }
    const t = setTimeout(() => api.search(projectId, query).then(setResults).catch(() => setResults([])), 150);
    return () => clearTimeout(t);
  }, [projectId, query]);

  const select = (n: CodeNode, refocus = true) =>
    run(async () => {
      setDetail(await api.node(n.id));
      if (refocus) {
        setView(viewFor(n.kind));
        setFocus(n.id);
      }
    });

  const changeProject = (id: number) => {
    setProjectId(id);
    setFocus(null);
    setDetail(null);
    setQuery('');
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <h1>DevAtlas</h1>
        <section>
          <h2>Projects</h2>
          <ul className="list">
            {projects.map((p) => (
              <li key={p.id}>
                <button className={p.id === projectId ? 'active' : ''} onClick={() => changeProject(p.id)} title={p.rootPath}>
                  {p.name}
                </button>
              </li>
            ))}
            {!projects.length && <li className="muted">No projects yet.</li>}
          </ul>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const p = await api.register(newPath.trim());
                setNewPath('');
                await loadProjects(p.id);
                changeProject(p.id);
              });
            }}
          >
            <input value={newPath} onChange={(e) => setNewPath(e.target.value)} placeholder="Local Git project path" />
            <button disabled={busy || !newPath.trim()}>Add</button>
          </form>
        </section>

        {project && (
          <section>
            <h2>Analysis</h2>
            <p className="muted small">{project.rootPath}</p>
            {project.stats ? (
              <p className="small">
                {project.stats.files} files · {project.stats.symbols} symbols<br />
                {project.stats.importEdges} imports · {project.stats.callEdges} calls · {project.stats.renderEdges} renders<br />
                <span className="muted">{project.stats.unlinkedCalls} call sites not statically resolvable (not linked)</span>
              </p>
            ) : <p className="muted small">Not analyzed yet.</p>}
            <button disabled={busy} onClick={() => run(async () => { await api.analyze(project.id); setFocus(null); setDetail(null); await loadProjects(); })}>
              {busy ? 'Working…' : 'Re-analyze'}
            </button>
          </section>
        )}

        {project && (
          <section className="grow">
            <h2>Search</h2>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Function, component, file…" />
            <ul className="list results">
              {results.map((n) => (
                <li key={n.id}>
                  <button onClick={() => select(n)}>
                    <span className={`badge kind-${n.kind}`}>{n.kind}</span> {n.name}
                    <span className="muted small block">{n.filePath}:{n.startLine}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>

      <main className="canvas">
        <div className="toolbar">
          <div className="seg">
            <button className={view === 'symbols' ? 'active' : ''} onClick={() => { setView('symbols'); setFocus(null); }}>Call graph</button>
            <button className={view === 'files' ? 'active' : ''} onClick={() => { setView('files'); setFocus(null); }}>File imports</button>
          </div>
          {view === 'files' && (
            <label><input type="checkbox" checked={modules} onChange={(e) => setModules(e.target.checked)} /> packages</label>
          )}
          {focus && (
            <>
              <label>depth <select value={depth} onChange={(e) => setDepth(Number(e.target.value))}>{[1, 2, 3, 4].map((d) => <option key={d}>{d}</option>)}</select></label>
              <button onClick={() => setFocus(null)}>Show all</button>
            </>
          )}
          <span className="legend">
            <i style={{ background: 'var(--edge-calls)' }} /> calls <i style={{ background: 'var(--edge-renders)' }} /> renders{' '}
            <i style={{ background: 'var(--edge-imports)' }} /> imports
          </span>
          {graph?.truncated && <span className="warn">Large graph: showing most-connected nodes. Search a symbol to focus.</span>}
          {error && <span className="error">{error}</span>}
        </div>
        {project && laidOut ? (
          <ReactFlow
            key={graphVersion}
            defaultNodes={laidOut.nodes}
            defaultEdges={laidOut.edges}
            onNodeClick={(_, n) => { const c = graph?.nodes.find((x) => String(x.id) === n.id); if (c) select(c, false); }}
            onNodeDoubleClick={(_, n) => setFocus(Number(n.id))}
            nodesConnectable={false}
            fitView
            minZoom={0.05}
          >
            <Background />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        ) : <div className="empty">{project ? 'Loading…' : 'Register a local Git project to start.'}</div>}
        {project && graph && !graph.nodes.length && <div className="empty overlay">No relations found{project.stats ? '' : ' — run analysis'}.</div>}
      </main>

      {detail && <DetailPanel detail={detail} onSelect={(n) => select(n)} onClose={() => setDetail(null)} onFocus={() => select(detail.node)} />}
    </div>
  );
}

function DetailPanel({ detail, onSelect, onClose, onFocus }: { detail: NodeDetail; onSelect: (n: CodeNode) => void; onClose: () => void; onFocus: () => void }) {
  const { node } = detail;
  const group = (rels: Relation[], label: (r: Relation) => string) => {
    const byKind = new Map<string, Relation[]>();
    for (const r of rels) byKind.set(label(r), [...(byKind.get(label(r)) ?? []), r]);
    return [...byKind.entries()].map(([title, items]) => (
      <div key={title}>
        <h3>{title} ({items.length})</h3>
        <ul className="list">
          {items.map((r) => (
            <li key={r.id}>
              <button onClick={() => onSelect(r.node)} title={r.detail ?? undefined}>
                <span className={`badge kind-${r.node.kind}`}>{r.node.kind}</span> {r.node.kind === 'file' ? r.node.qualifiedName : r.node.name}
                <span className="muted small block">line {r.line}{r.count > 1 ? ` ×${r.count}` : ''}{r.detail ? ` · ${r.detail}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    ));
  };
  const outLabel: Record<string, string> = { calls: 'Calls', renders: 'Renders', imports: 'Imports' };
  const inLabel: Record<string, string> = { calls: 'Called by', renders: 'Rendered by', imports: 'Imported by' };
  return (
    <aside className="detail">
      <div className="row between">
        <span className={`badge kind-${node.kind}`}>{node.kind}</span>
        <button onClick={onClose} aria-label="Close">✕</button>
      </div>
      <h2 className="break">{node.name}</h2>
      {node.filePath && <p className="muted small break">{node.filePath}:{node.startLine}{node.endLine !== node.startLine ? `-${node.endLine}` : ''}</p>}
      {node.signature && <code className="sig">{node.signature}</code>}
      {node.exported && <p className="small">exported</p>}
      <button onClick={onFocus}>Focus in graph</button>
      {detail.members.length > 0 && (
        <div>
          <h3>Members ({detail.members.length})</h3>
          <ul className="list">
            {detail.members.map((m) => (
              <li key={m.id}><button onClick={() => onSelect(m)}><span className={`badge kind-${m.kind}`}>{m.kind}</span> {m.name}</button></li>
            ))}
          </ul>
        </div>
      )}
      {group(detail.outgoing, (r) => outLabel[r.kind] ?? r.kind)}
      {group(detail.incoming, (r) => inLabel[r.kind] ?? r.kind)}
      {!detail.outgoing.length && !detail.incoming.length && <p className="muted small">No statically resolved relations.</p>}
    </aside>
  );
}
