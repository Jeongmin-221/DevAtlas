import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createCoreContext } from '@devatlas/core';
import { createDevAtlasMcpServer } from '@devatlas/mcp';
import { createServerApp } from '../src/app.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function parseSseOrJson(rawBody: string): Record<string, unknown> {
  const trimmed = rawBody.trim();
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed) as Record<string, unknown>;
  }
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .filter(Boolean);
  const last = dataLines[dataLines.length - 1];
  if (!last) {
    throw new Error(`Unexpected MCP response body: ${rawBody}`);
  }
  return JSON.parse(last) as Record<string, unknown>;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup issues
    }
  }
});

describe('@devatlas/server REST API, auth/security & remote Streamable HTTP MCP', () => {
  it('enforces auth scopes, login cookie session, origin check, path security, and full REST + /mcp HTTP + MCP SDK flow', async () => {
    const dataDir = makeTempDir('devatlas-srv-data-');
    const projectsBaseDir = makeTempDir('devatlas-srv-projects-');
    const sampleRepo = path.join(projectsBaseDir, 'sample-ts');
    fs.mkdirSync(path.join(sampleRepo, 'src/core'), { recursive: true });
    fs.mkdirSync(path.join(sampleRepo, 'src/api'), { recursive: true });

    fs.writeFileSync(
      path.join(sampleRepo, 'src/core/math.ts'),
      'export function add(a: number, b: number): number { return a + b; }\n',
    );
    fs.writeFileSync(
      path.join(sampleRepo, 'src/api/handler.ts'),
      "import { add } from '../core/math.js';\nexport function handle(): number { return add(2, 3); }\n",
    );

    const adminToken = 'dat_test_admin_token_123456';
    const core = createCoreContext({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      dbPath: path.join(dataDir, 'devatlas.db'),
      artifactsDir: path.join(dataDir, 'projects'),
      projectsBaseDir,
      authMode: 'token',
      bootstrapToken: adminToken,
      cookieSecure: 'auto',
      allowedOrigins: ['https://devatlas.tailnet.ts.net'],
    });

    const app = await createServerApp(core);
    await app.ready();

    try {
      // 1. Public Healthcheck
      const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(health.statusCode).toBe(200);
      expect(health.json().status).toBe('ok');

      // 2. Unauthenticated blocked (401)
      const unauth = await app.inject({ method: 'GET', url: '/api/v1/projects' });
      expect(unauth.statusCode).toBe(401);

      // 3. Disallowed Origin blocked (403)
      const badOrigin = await app.inject({
        method: 'GET',
        url: '/api/v1/projects',
        headers: {
          authorization: `Bearer ${adminToken}`,
          origin: 'https://evil.example.com',
        },
      });
      expect(badOrigin.statusCode).toBe(403);

      // 4. Read-only token cannot create project (403)
      const readTokenRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/tokens',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { name: 'phone-readonly', scopes: ['read'] },
      });
      expect(readTokenRes.statusCode).toBe(201);
      const readToken = readTokenRes.json().token as string;

      const forbiddenCreate = await app.inject({
        method: 'POST',
        url: '/api/v1/projects',
        headers: { authorization: `Bearer ${readToken}` },
        payload: { name: 'Sample', rootPath: sampleRepo },
      });
      expect(forbiddenCreate.statusCode).toBe(403);

      // 5. Web Cookie Login works over HTTP (cookieSecure=auto -> Secure=false on HTTP)
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { token: adminToken },
      });
      expect(loginRes.statusCode).toBe(200);
      const setCookie = loginRes.headers['set-cookie'];
      expect(setCookie).toBeDefined();
      const cookieHeader = Array.isArray(setCookie)
        ? setCookie[0]!.split(';')[0]!
        : setCookie!.split(';')[0]!;

      // 6. Register Project + Sync Static Analysis via Cookie Session
      const createProj = await app.inject({
        method: 'POST',
        url: '/api/v1/projects',
        headers: { cookie: cookieHeader },
        payload: { name: 'Sample TS', rootPath: sampleRepo },
      });
      expect(createProj.statusCode).toBe(201);
      const project = createProj.json().project;

      const analyzeRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.slug}/analyze?sync=true`,
        headers: { cookie: cookieHeader },
      });
      expect(analyzeRes.statusCode).toBe(200);
      expect(analyzeRes.json().snapshot.status).toBe('completed');

      // 7. File preview security check (valid works, path traversal blocked)
      const okPreview = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${project.slug}/files/preview?path=src/api/handler.ts`,
        headers: { cookie: cookieHeader },
      });
      expect(okPreview.statusCode).toBe(200);
      expect(okPreview.json().content).toContain('handle()');

      const badPreview = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${project.slug}/files/preview?path=../outside.txt`,
        headers: { cookie: cookieHeader },
      });
      expect(badPreview.statusCode).toBe(403);

      // 8. Remote Streamable HTTP `/mcp` route security + JSON-RPC lifecycle via Fastify inject
      const mcpUnauth = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { accept: 'application/json, text/event-stream' },
        payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      });
      expect(mcpUnauth.statusCode).toBe(401);

      const mcpBadOrigin = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer ${adminToken}`,
          origin: 'https://evil.example.com',
          accept: 'application/json, text/event-stream',
        },
        payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      });
      expect(mcpBadOrigin.statusCode).toBe(403);

      const mcpInit = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer ${adminToken}`,
          accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'vitest-http-mcp', version: '0.1.0' },
          },
        },
      });
      expect(mcpInit.statusCode).toBe(200);
      const mcpSessionId = mcpInit.headers['mcp-session-id'] as string;
      expect(mcpSessionId).toBeTruthy();

      // Cross-token session hijack must be blocked (403)
      const hijackRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer ${readToken}`,
          'mcp-session-id': mcpSessionId,
          accept: 'application/json, text/event-stream',
        },
        payload: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      });
      expect(hijackRes.statusCode).toBe(403);

      // Valid Streamable HTTP tool call (list_projects)
      const mcpListProjects = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'mcp-session-id': mcpSessionId,
          accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'list_projects', arguments: {} },
        },
      });
      expect(mcpListProjects.statusCode).toBe(200);
      const listPayload = parseSseOrJson(mcpListProjects.body);
      expect(JSON.stringify(listPayload)).toContain(project.slug);

      // 9. Full MCP SDK Client <-> DevAtlas MCP Server (tools + resources + scope check)
      const adminPrincipal = core.auth.verifyToken(adminToken)!;
      const mcpServer = createDevAtlasMcpServer(core, {
        actor: 'mcp:vitest-admin',
        principal: adminPrincipal,
      });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const mcpClient = new Client({ name: 'vitest-mcp-client', version: '0.1.0' });
      await Promise.all([mcpServer.connect(serverTransport), mcpClient.connect(clientTransport)]);

      try {
        const tools = await mcpClient.listTools();
        expect(tools.tools.some((t) => t.name === 'save_knowledge')).toBe(true);
        expect(tools.tools.some((t) => t.name === 'upsert_wiki_page')).toBe(true);
        expect(tools.tools.some((t) => t.name === 'trace_dependencies')).toBe(true);

        const saveKn = await mcpClient.callTool({
          name: 'save_knowledge',
          arguments: {
            project: project.slug,
            type: 'decision',
            title: '핸들러 모듈 분리 결정',
            summary: 'api 핸들러가 core/math만 의존하도록 유지',
            contentMd: '[[file:src/api/handler.ts]]에서 [[symbol:src/core/math.ts#add]]를 호출합니다.',
            tags: ['mcp-test'],
          },
        });
        const savedText = (saveKn.content as Array<{ type: string; text: string }>)[0]!.text;
        expect(savedText).toContain('핸들러 모듈 분리 결정');

        const upsertWiki = await mcpClient.callTool({
          name: 'upsert_wiki_page',
          arguments: {
            project: project.slug,
            slug: 'overview',
            category: 'overview',
            title: 'Sample TS 프로젝트 개요',
            status: 'published',
            blocks: [
              {
                blockType: 'inference',
                heading: 'AI 아키텍처 해설',
                contentMd: '[[file:src/api/handler.ts]]는 진입점 핸들러입니다.',
                sourceKeys: ['file:src/api/handler.ts'],
              },
            ],
          },
        });
        const parsedWiki = JSON.parse(
          (upsertWiki.content as Array<{ type: string; text: string }>)[0]!.text,
        );
        expect(parsedWiki.page.blocks[0].provenance).toBe('static_analysis');
        expect(parsedWiki.page.blocks[1].provenance).toBe('ai_inferred');

        const traceRes = await mcpClient.callTool({
          name: 'trace_dependencies',
          arguments: {
            project: project.slug,
            canonicalKey: 'file:src/api/handler.ts',
            depth: 2,
            direction: 'downstream',
          },
        });
        const traceText = (traceRes.content as Array<{ type: string; text: string }>)[0]!.text;
        expect(traceText).toContain('file:src/core/math.ts');

        const resourceRes = await mcpClient.readResource({
          uri: `devatlas://project/${project.slug}/overview`,
        });
        const resText =
          resourceRes.contents[0] && 'text' in resourceRes.contents[0]
            ? resourceRes.contents[0].text
            : '';
        expect(resText).toContain('핸들러 모듈 분리 결정');
      } finally {
        await Promise.all([mcpClient.close(), mcpServer.close()]);
      }

      // 10. Read-only MCP token blocked on write tool
      const roPrincipal = core.auth.verifyToken(readToken)!;
      const roServer = createDevAtlasMcpServer(core, { actor: 'mcp:ro', principal: roPrincipal });
      const [roClientT, roServerT] = InMemoryTransport.createLinkedPair();
      const roClient = new Client({ name: 'vitest-ro', version: '0.1.0' });
      await Promise.all([roServer.connect(roServerT), roClient.connect(roClientT)]);
      try {
        const deniedRes = await roClient.callTool({
          name: 'save_knowledge',
          arguments: { project: project.slug, type: 'note', title: 'Should fail' },
        });
        expect(deniedRes.isError).toBe(true);
      } finally {
        await Promise.all([roClient.close(), roServer.close()]);
      }
    } finally {
      await app.close();
      core.close();
    }
  });
});
