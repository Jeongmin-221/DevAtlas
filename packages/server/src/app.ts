import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import type { CoreContext } from '@devatlas/core';
import { registerAnalysisRoutes } from './routes/analysis.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerWorkSessionRoutes } from './routes/work-sessions.js';
import { registerKnowledgeRoutes } from './routes/knowledge.js';
import { registerLinkAndSearchRoutes } from './routes/links-search.js';
import { registerMcpHttpRoutes } from './routes/mcp-http.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerSolarSystemRoutes } from './routes/solar-system.js';
import { registerWorkspaceRoutes } from './routes/workspace.js';
import { workspaceRunnerFromEnv, type WorkspaceRunner } from './workspace-runner.js';
import { registerWikiRoutes } from './routes/wiki.js';

export interface CreateServerOptions {
  webDistDir?: string;
  logger?: boolean;
  workspaceRunner?: WorkspaceRunner | null;
}

export async function createServerApp(
  core: CoreContext,
  options?: CreateServerOptions,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options?.logger ?? false,
    trustProxy: core.config.trustProxy,
    bodyLimit: 15 * 1024 * 1024, // 15MB (artifact upload base64 여유)
  });

  await app.register(fastifyCookie);
  await app.register(fastifyCors, {
    credentials: true,
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (core.config.allowedOrigins.length === 0) return cb(null, true);
      if (core.config.allowedOrigins.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
  });

  // 공개 헬스체크 (Ubuntu systemd / Tailnet 모니터링용, 민감 정보 미노출)
  app.get('/api/v1/health', async () => ({
    status: 'ok',
    service: 'devatlas',
    version: '0.1.0',
    authMode: core.config.authMode,
    timestamp: new Date().toISOString(),
  }));

  registerAuthRoutes(app, core);
  registerProjectRoutes(app, core);
  registerSolarSystemRoutes(app, core);
  registerAnalysisRoutes(app, core);
  registerKnowledgeRoutes(app, core);
  registerWorkSessionRoutes(app, core);
  registerWorkspaceRoutes(app, core, options?.workspaceRunner === undefined ? workspaceRunnerFromEnv() : options.workspaceRunner);
  registerWikiRoutes(app, core);
  registerLinkAndSearchRoutes(app, core);
  registerMcpHttpRoutes(app, core);

  // 빌드된 Web SPA 정적 서빙 (홈서버 단일 프로세스 통합 운영)
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const defaultWebDist = path.resolve(__dirname, '../../web/dist');
  const webDistDir = options?.webDistDir ?? defaultWebDist;

  if (fs.existsSync(webDistDir) && fs.existsSync(path.join(webDistDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: false,
    });

    if (fs.existsSync(path.join(webDistDir, 'mobile', 'index.html'))) {
      app.get('/mobile', async (_req, reply) => reply.redirect('/mobile/'));
    }

    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/mcp')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
