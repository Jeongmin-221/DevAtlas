import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { Store } from './store.js';

// dist/src/web.js -> <package root>/web/dist
const STATIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json',
};

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function readJson(req: http.IncomingMessage): Promise<any> {
  // Requiring JSON forces a CORS preflight for cross-origin pages, which this server never approves.
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Expected application/json');
  let body = '';
  for await (const chunk of req) body += chunk;
  return body ? JSON.parse(body) : {};
}

export function startWebServer(port: number, host = '127.0.0.1'): http.Server {
  const store = new Store(openDb());

  const api = async (req: http.IncomingMessage, url: URL): Promise<unknown> => {
    const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"
    const m = req.method;
    if (parts[0] === 'projects' && parts.length === 1) {
      if (m === 'GET') return store.listProjects();
      if (m === 'POST') {
        const { path: dir, name, analyze } = await readJson(req);
        const p = store.registerProject(String(dir ?? ''), name);
        return analyze === false ? p : store.analyze(p.id);
      }
    }
    if (parts[0] === 'projects' && parts.length >= 2) {
      const project = store.requireProject(parts[1]);
      if (parts.length === 2 && m === 'DELETE') return store.removeProject(project.id);
      if (parts[2] === 'analyze' && m === 'POST') return store.analyze(project.id);
      if (parts[2] === 'graph' && m === 'GET') {
        const focus = url.searchParams.get('focus');
        return store.graph(project.id, {
          view: url.searchParams.get('view') === 'files' ? 'files' : 'symbols',
          focus: focus ? Number(focus) : undefined,
          depth: Number(url.searchParams.get('depth') ?? 2),
          includeModules: url.searchParams.get('modules') === '1',
        });
      }
      if (parts[2] === 'search' && m === 'GET') {
        return store.searchSymbols(project.id, url.searchParams.get('q') ?? '', { limit: 50 });
      }
    }
    if (parts[0] === 'nodes' && parts[1] && m === 'GET') {
      const node = store.getNodeById(Number(parts[1]));
      if (!node) throw new HttpError(404, 'Node not found');
      return { node, ...store.relations(node.id), members: store.childrenOf(node.id) };
    }
    throw new HttpError(404, 'Not found');
  };

  const server = http.createServer(async (req, res) => {
    const hostHeader = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(hostHeader)) {
      res.writeHead(403).end('Forbidden host'); // DNS-rebinding guard
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      try {
        const data = await api(req, url);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      } catch (e) {
        const status = e instanceof HttpError ? e.status : 400;
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: (e as Error).message }));
      }
      return;
    }
    let file = path.join(STATIC_DIR, path.normalize(decodeURIComponent(url.pathname)).replace(/^([\\/]\.\.)+/, ''));
    if (!file.startsWith(STATIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(STATIC_DIR, 'index.html');
    if (!fs.existsSync(file)) {
      res.writeHead(500).end('UI not built. Run `npm run build` first.');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  server.listen(port, host);
  return server;
}
