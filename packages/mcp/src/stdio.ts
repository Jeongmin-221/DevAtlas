#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createCoreContext } from '@devatlas/core';
import { createDevAtlasMcpServer } from './register.js';
import { startRemoteMcpBridge } from './remote-bridge.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const modeArg = args.find((a) => a.startsWith('--mode='))?.split('=')[1];
  const serverUrl = process.env.DEVATLAS_SERVER_URL?.trim();
  const apiToken = process.env.DEVATLAS_API_TOKEN?.trim();

  const useRemote = modeArg === 'remote' || (modeArg !== 'local' && Boolean(serverUrl));

  if (useRemote) {
    if (!serverUrl) {
      process.stderr.write('Error: DEVATLAS_SERVER_URL is required in remote MCP bridge mode.\n');
      process.exit(1);
    }
    const closeBridge = await startRemoteMcpBridge({ serverUrl, apiToken });
    const shutdown = async () => {
      await closeBridge();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
    return;
  }

  // 로컬 개발/직접 접근 모드 (SQLite WAL 직접 공유)
  const core = createCoreContext();
  const mcp = createDevAtlasMcpServer(core, { actor: 'mcp:stdio-local' });
  const transport = new StdioServerTransport();

  await mcp.connect(transport);

  const shutdown = async () => {
    await mcp.close().catch(() => {});
    core.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main().catch((err) => {
  process.stderr.write(`[devatlas-mcp] fatal error: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
