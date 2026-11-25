import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

export interface RemoteBridgeOptions {
  serverUrl: string;
  apiToken?: string;
}

/**
 * 로컬 stdio 전용 AI 클라이언트가 Tailnet 홈서버의 `/mcp` (Streamable HTTP)에
 * 연결할 수 있도록 투명하게 JSON-RPC 메시지를 중계한다.
 */
export async function startRemoteMcpBridge(options: RemoteBridgeOptions): Promise<() => Promise<void>> {
  const endpoint = new URL('/mcp', options.serverUrl.endsWith('/') ? options.serverUrl : `${options.serverUrl}/`);
  const headers: Record<string, string> = {};
  if (options.apiToken) {
    headers.Authorization = `Bearer ${options.apiToken}`;
  }

  const remote = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers },
  });
  const stdio = new StdioServerTransport();

  stdio.onmessage = (message) => {
    void remote.send(message).catch((err) => {
      process.stderr.write(`[devatlas-mcp bridge] remote send error: ${String(err)}\n`);
    });
  };

  remote.onmessage = (message) => {
    void stdio.send(message).catch((err) => {
      process.stderr.write(`[devatlas-mcp bridge] stdio send error: ${String(err)}\n`);
    });
  };

  remote.onerror = (err) => {
    process.stderr.write(`[devatlas-mcp bridge] remote error: ${String(err)}\n`);
  };

  stdio.onerror = (err) => {
    process.stderr.write(`[devatlas-mcp bridge] stdio error: ${String(err)}\n`);
  };

  await remote.start();
  await stdio.start();

  return async () => {
    await Promise.allSettled([stdio.close(), remote.close()]);
  };
}
