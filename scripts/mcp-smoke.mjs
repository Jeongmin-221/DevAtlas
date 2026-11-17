// End-to-end MCP check: spawns `devatlas mcp` over stdio with the official SDK client
// and exercises every tool. Usage: node scripts/mcp-smoke.mjs [projectPath]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.resolve(process.argv[2] ?? path.join(root, 'test/fixtures/sample'));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(root, 'dist/src/cli.js'), 'mcp'],
  env: { ...process.env },
  cwd: target, // project arg can be omitted: server falls back to its cwd
});
const client = new Client({ name: 'devatlas-smoke', version: '0.0.0' });
await client.connect(transport);

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  if (r.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
};

const tools = (await client.listTools()).tools.map((t) => t.name);
console.log('tools:', tools.join(', '));
const project = await call('register_project', { path: target });
console.log('registered:', project.name, project.stats);
console.log('projects:', (await call('list_projects')).map((p) => p.name).join(', '));
const hits = await call('search_symbols', { query: process.argv[3] ?? 'add' });
console.log('search:', hits.slice(0, 5).map((n) => `${n.kind} ${n.qualifiedName}`));
if (hits[0]) {
  const sym = await call('get_symbol', { symbol: String(hits[0].id) });
  console.log('get_symbol incoming:', sym.incoming.map((r) => `${r.kind} <- ${r.node.qualifiedName}`));
  const h = await call('get_call_hierarchy', { symbol: String(hits[0].id), direction: 'callers', depth: 3 });
  console.log('callers:', h.edges.map((e) => `d${e.depth} ${e.node.qualifiedName}`));
  if (hits[0].location) {
    const file = hits[0].location.split(':')[0];
    const deps = await call('get_file_dependencies', { file });
    console.log(`deps of ${file}:`, { imports: deps.imports.map((r) => r.node.name), importedBy: deps.importedBy.map((r) => r.node.name) });
  }
}
await client.close();
