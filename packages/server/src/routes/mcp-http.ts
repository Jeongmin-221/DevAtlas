import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { CoreContext } from '@devatlas/core';
import { createDevAtlasMcpServer } from '@devatlas/mcp';
import { isOriginAllowed, resolvePrincipal } from '../auth-middleware.js';

interface McpSessionEntry {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  tokenId: string;
  lastAccessAt: number;
}

const SESSION_TTL_MS = 30 * 60 * 1000;

export function registerMcpHttpRoutes(app: FastifyInstance, core: CoreContext): void {
  const sessions = new Map<string, McpSessionEntry>();

  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (const [sid, entry] of sessions.entries()) {
      if (entry.lastAccessAt < cutoff) {
        sessions.delete(sid);
        void entry.transport.close().catch(() => {});
        void entry.server.close().catch(() => {});
      }
    }
  }, 5 * 60 * 1000);
  cleanupTimer.unref();

  app.addHook('onClose', async () => {
    clearInterval(cleanupTimer);
    for (const entry of sessions.values()) {
      await Promise.allSettled([entry.transport.close(), entry.server.close()]);
    }
    sessions.clear();
  });

  app.all('/mcp', async (req, reply) => {
    // 1. DNS Rebinding 방어: Origin 헤더 검증
    if (!isOriginAllowed(req, core.config)) {
      return reply.code(403).send({
        jsonrpc: '2.0',
        error: { code: -32003, message: 'Forbidden Origin' },
        id: null,
      });
    }

    // 2. Bearer 토큰 / 세션 인증 (최소 read 스코프 필요, 쓰기 도구는 MCP 내부에서 write 스코프 검증)
    const principal = resolvePrincipal(req, core);
    if (!principal) {
      return reply.code(401).send({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'Authentication required' },
        id: null,
      });
    }
    if (!core.auth.hasScope(principal.scopes, 'read')) {
      return reply.code(403).send({
        jsonrpc: '2.0',
        error: { code: -32003, message: 'Insufficient token scope' },
        id: null,
      });
    }

    const sessionIdHeader = req.headers['mcp-session-id'];
    const sessionId = Array.isArray(sessionIdHeader) ? sessionIdHeader[0] : sessionIdHeader;

    let entry: McpSessionEntry | undefined;

    if (sessionId && sessions.has(sessionId)) {
      entry = sessions.get(sessionId)!;
      // 세션 소유 토큰 검증 (타 토큰의 세션 하이재킹 방지)
      if (entry.tokenId !== principal.tokenId) {
        return reply.code(403).send({
          jsonrpc: '2.0',
          error: { code: -32003, message: 'MCP session belongs to another principal' },
          id: null,
        });
      }
      entry.lastAccessAt = Date.now();
    } else if (req.method === 'POST' && !sessionId && isInitializeRequest(req.body)) {
      const mcpServer = createDevAtlasMcpServer(core, {
        actor: `mcp:${principal.name}`,
        principal,
      });

      let transport!: StreamableHTTPServerTransport;
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          sessions.set(sid, {
            server: mcpServer,
            transport,
            tokenId: principal.tokenId,
            lastAccessAt: Date.now(),
          });
        },
      });

      transport.onclose = () => {
        if (transport.sessionId) {
          sessions.delete(transport.sessionId);
        }
      };

      await mcpServer.connect(transport);
      entry = {
        server: mcpServer,
        transport,
        tokenId: principal.tokenId,
        lastAccessAt: Date.now(),
      };
    } else {
      return reply.code(400).send({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Bad Request: Missing or invalid MCP session' },
        id: null,
      });
    }

    reply.hijack();
    await entry.transport.handleRequest(req.raw, reply.raw, req.body);
  });
}
