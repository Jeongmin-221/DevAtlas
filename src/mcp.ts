import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { openDb } from './db.js';
import { Store, type CodeNode, type Relation } from './store.js';

const compact = (n: CodeNode) => ({
  id: n.id,
  kind: n.kind,
  name: n.name,
  qualifiedName: n.qualifiedName,
  location: n.filePath ? `${n.filePath}:${n.startLine ?? 1}${n.endLine && n.endLine !== n.startLine ? `-${n.endLine}` : ''}` : undefined,
  exported: n.exported || undefined,
  signature: n.signature ?? undefined,
});
const rel = (r: Relation) => ({ kind: r.kind, line: r.line, count: r.count, detail: r.detail ?? undefined, node: compact(r.node) });

const json = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] });

const projectArg = z
  .string()
  .optional()
  .describe('Project id, name, or a path inside the project. Defaults to the project containing the server working directory.');
const readOnly = { readOnlyHint: true, openWorldHint: false };

export async function runMcpServer(): Promise<void> {
  const store = new Store(openDb());
  const project = (ref?: string) => store.requireProject(ref ?? process.cwd());
  const wrap = <A>(fn: (args: A) => unknown) => async (args: A) => {
    try { return json(await fn(args)); } catch (e) { return fail(e); }
  };

  const server = new McpServer({ name: 'devatlas', version: '0.1.0' });

  server.registerTool('list_projects', {
    description: 'List projects registered in DevAtlas with their last static-analysis summary.',
    inputSchema: {},
    annotations: readOnly,
  }, wrap(() => store.listProjects()));

  server.registerTool('register_project', {
    description: 'Register a local Git project directory (read-only; no files are modified) and run static analysis on it.',
    inputSchema: {
      path: z.string().describe('Absolute path to a directory inside a Git work tree'),
      name: z.string().optional().describe('Display name; defaults to the directory name'),
      analyze: z.boolean().optional().describe('Run analysis immediately (default true)'),
    },
    annotations: { openWorldHint: false },
  }, wrap(({ path, name, analyze }: { path: string; name?: string; analyze?: boolean }) => {
    const p = store.registerProject(path, name);
    return analyze === false ? p : store.analyze(p.id);
  }));

  server.registerTool('analyze_project', {
    description: 'Re-run TypeScript/JavaScript static analysis for a project and replace its stored code graph.',
    inputSchema: { project: projectArg },
    annotations: { openWorldHint: false, idempotentHint: true },
  }, wrap(({ project: ref }: { project?: string }) => store.analyze(project(ref).id)));

  server.registerTool('search_symbols', {
    description: 'Search functions, classes, methods, React components and files by (partial) name.',
    inputSchema: {
      project: projectArg,
      query: z.string().describe('Substring of the symbol name or qualified name'),
      kinds: z.array(z.enum(['function', 'class', 'method', 'component', 'file', 'module'])).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    annotations: readOnly,
  }, wrap(({ project: ref, query, kinds, limit }: { project?: string; query: string; kinds?: string[]; limit?: number }) =>
    store.searchSymbols(project(ref).id, query, { kinds, limit }).map(compact)));

  server.registerTool('get_symbol', {
    description:
      'Get a symbol or file with its direct relations: what it calls/renders/imports and what calls/renders/imports it. ' +
      'Only statically resolved relations are included; dynamic calls are never guessed.',
    inputSchema: {
      project: projectArg,
      symbol: z.string().describe('Node id, qualified name (e.g. "src/app.ts#main", "src/a.ts#Class.method"), file path, or bare name'),
    },
    annotations: readOnly,
  }, wrap(({ project: ref, symbol }: { project?: string; symbol: string }) => {
    const { node, candidates } = store.resolveNode(project(ref).id, symbol);
    if (!node) return { error: `No unique match for "${symbol}"`, candidates: candidates.map(compact) };
    const { outgoing, incoming } = store.relations(node.id);
    const parent = node.parentId ? store.getNodeById(node.parentId) : undefined;
    return {
      node: compact(node),
      parent: parent && compact(parent),
      members: store.childrenOf(node.id).map(compact),
      outgoing: outgoing.map(rel),
      incoming: incoming.map(rel),
    };
  }));

  server.registerTool('get_call_hierarchy', {
    description: 'Walk the static call/render graph from a symbol: its callers or callees up to N levels deep.',
    inputSchema: {
      project: projectArg,
      symbol: z.string().describe('Node id, qualified name, or bare name'),
      direction: z.enum(['callers', 'callees']),
      depth: z.number().int().min(1).max(6).optional().describe('Default 2'),
    },
    annotations: readOnly,
  }, wrap(({ project: ref, symbol, direction, depth }: { project?: string; symbol: string; direction: 'callers' | 'callees'; depth?: number }) => {
    const { node, candidates } = store.resolveNode(project(ref).id, symbol);
    if (!node) return { error: `No unique match for "${symbol}"`, candidates: candidates.map(compact) };
    return {
      root: compact(node),
      direction,
      edges: store.callHierarchy(node.id, direction, depth ?? 2).map((l) => ({
        depth: l.depth, fromId: l.from, kind: l.kind, line: l.line, count: l.count, node: compact(l.to),
      })),
    };
  }));

  server.registerTool('get_file_dependencies', {
    description: 'List the symbols declared in a file, the files/packages it imports, and the files importing it.',
    inputSchema: { project: projectArg, file: z.string().describe('File path relative to the project root, e.g. "src/index.ts"') },
    annotations: readOnly,
  }, wrap(({ project: ref, file }: { project?: string; file: string }) => {
    const { node, candidates } = store.resolveNode(project(ref).id, file.replace(/\\/g, '/').replace(/^\.\//, ''));
    if (!node || node.kind !== 'file') return { error: `File not found: ${file}`, candidates: candidates.map(compact) };
    const { outgoing, incoming } = store.relations(node.id);
    return {
      file: compact(node),
      symbols: store.childrenOf(node.id).map(compact),
      imports: outgoing.filter((r) => r.kind === 'imports').map(rel),
      importedBy: incoming.filter((r) => r.kind === 'imports').map(rel),
    };
  }));

  await server.connect(new StdioServerTransport());
}
