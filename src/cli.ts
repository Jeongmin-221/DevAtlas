#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { defaultDbPath, openDb } from './db.js';
import { Store } from './store.js';

const HELP = `DevAtlas - local code structure atlas

Usage:
  devatlas add <path> [--name <name>] [--no-analyze]   Register a local Git project (and analyze it)
  devatlas analyze <project>                            Re-run static analysis (id, name or path)
  devatlas list                                         List registered projects
  devatlas remove <project>                             Unregister a project and delete its graph
  devatlas web [--port 4317]                            Start the web UI at http://127.0.0.1:<port>
  devatlas mcp                                          Run the MCP server over stdio

Database: ${defaultDbPath()}  (override with DEVATLAS_DB)`;

function summary(p: { id: number; name: string; rootPath: string; analyzedAt: string | null; stats: any }) {
  const s = p.stats;
  return `#${p.id} ${p.name}  ${p.rootPath}\n    ${s
    ? `${s.files} files, ${s.symbols} symbols, ${s.importEdges} imports, ${s.callEdges} calls, ${s.renderEdges} renders ` +
      `(unlinked calls: ${s.unlinkedCalls}, ${s.durationMs} ms) @ ${p.analyzedAt}`
    : 'not analyzed'}`;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      'no-analyze': { type: 'boolean' },
      port: { type: 'string', default: '4317' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, arg] = positionals;

  switch (cmd) {
    case 'mcp': {
      const { runMcpServer } = await import('./mcp.js');
      await runMcpServer();
      return;
    }
    case 'web': {
      const { startWebServer } = await import('./web.js');
      const port = Number(values.port);
      startWebServer(port).on('listening', () => console.log(`DevAtlas UI: http://127.0.0.1:${port}`));
      return;
    }
    case 'add':
    case 'analyze':
    case 'list':
    case 'remove': {
      const store = new Store(openDb());
      if (cmd === 'list') {
        const projects = store.listProjects();
        console.log(projects.length ? projects.map(summary).join('\n') : 'No projects registered.');
      } else if (!arg) {
        throw new Error(`Missing argument for "${cmd}"`);
      } else if (cmd === 'add') {
        const p = store.registerProject(arg, values.name);
        console.log(summary(values['no-analyze'] ? p : store.analyze(p.id)));
      } else if (cmd === 'analyze') {
        console.log(summary(store.analyze(arg)));
      } else {
        console.log(`Removed ${store.removeProject(arg).name}`);
      }
      return;
    }
    default:
      console.log(HELP);
  }
}

main().catch((e) => {
  console.error(`Error: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
