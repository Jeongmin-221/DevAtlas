export interface Project {
  id: number;
  name: string;
  rootPath: string;
  analyzedAt: string | null;
  stats: { files: number; symbols: number; importEdges: number; callEdges: number; renderEdges: number; unlinkedCalls: number; durationMs: number } | null;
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
export interface CodeEdge { id: number; kind: string; sourceId: number; targetId: number; line: number | null; count: number; detail: string | null }
export interface Relation extends CodeEdge { node: CodeNode }
export interface Graph { nodes: CodeNode[]; edges: CodeEdge[]; truncated: boolean }
export interface NodeDetail { node: CodeNode; outgoing: Relation[]; incoming: Relation[]; members: CodeNode[] }

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data as T;
}
const post = (body?: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

export const api = {
  projects: () => request<Project[]>('/api/projects'),
  register: (path: string) => request<Project>('/api/projects', post({ path })),
  analyze: (id: number) => request<Project>(`/api/projects/${id}/analyze`, post()),
  graph: (id: number, p: { view: string; focus?: number | null; depth: number; modules: boolean }) =>
    request<Graph>(`/api/projects/${id}/graph?view=${p.view}&depth=${p.depth}&modules=${p.modules ? 1 : 0}${p.focus ? `&focus=${p.focus}` : ''}`),
  search: (id: number, q: string) => request<CodeNode[]>(`/api/projects/${id}/search?q=${encodeURIComponent(q)}`),
  node: (id: number) => request<NodeDetail>(`/api/nodes/${id}`),
};
