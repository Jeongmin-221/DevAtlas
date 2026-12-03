import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import type { CoreContext } from '@devatlas/core';
import {
  isOriginAllowed,
  resolveRegisteredDevice,
  SESSION_COOKIE_NAME,
} from './auth-middleware.js';
import { DeviceConnectionRegistry } from './device-connections.js';
import { registerAiSessionRoutes } from './routes/ai-sessions.js';
import { registerAnalysisRoutes } from './routes/analysis.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerDeviceRoutes } from './routes/devices.js';
import { registerWorkSessionRoutes } from './routes/work-sessions.js';
import { registerKnowledgeRoutes } from './routes/knowledge.js';
import { registerLinkAndSearchRoutes } from './routes/links-search.js';
import { registerMcpHttpRoutes } from './routes/mcp-http.js';
import { registerOrchestrationRoutes } from './routes/orchestration.js';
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
    bodyLimit: 36 * 1024 * 1024, // 36MB (25MB artifact upload base64 여유)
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

  // 공개 헬스체크 (최소 상태 정보만 노출)
  app.get('/api/v1/health', async () => ({
    status: 'ok',
    service: 'devatlas',
    timestamp: new Date().toISOString(),
  }));

  const deviceConnections = new DeviceConnectionRegistry();
  app.addHook('onClose', async () => {
    deviceConnections.disconnectAll();
  });

  // 전역 기기 인증 게이트 (Fail-Closed):
  // 미등록 기기는 기기 등록/승인 대기 엔드포인트와 최소 헬스체크 외 모든 API/SSE/파일 다운로드/MCP 접근 차단
  const PUBLIC_API_ENDPOINTS = new Set([
    'GET:/api/v1/health',
    'GET:/api/v1/auth/me',
    'POST:/api/v1/auth/login',
    'POST:/api/v1/auth/logout',
    'GET:/api/v1/devices/status',
    'POST:/api/v1/devices/enroll',
    'POST:/api/v1/devices/request',
    'POST:/api/v1/devices/claim',
    'POST:/api/v1/devices/logout',
  ]);

  app.addHook('preHandler', async (req, reply) => {
    const rawUrl = req.url.split('?')[0] ?? req.url;
    if (!rawUrl.startsWith('/api/') && !rawUrl.startsWith('/mcp')) {
      return;
    }
    if (PUBLIC_API_ENDPOINTS.has(`${req.method.toUpperCase()}:${rawUrl}`)) {
      return;
    }
    if (!isOriginAllowed(req, core.config)) {
      reply.code(403).send({ error: '허용되지 않은 요청 출처입니다.' });
      return;
    }

    // DEVATLAS_DEVICE_AUTH_ENABLED=false 인 경우(Tailnet 전용 테스트 모드) 기기 게이트 생략
    if (!core.config.deviceAuthEnabled) {
      return;
    }

    // 1. 기기별 HttpOnly 쿠키 인증 (최우선)
    const device = resolveRegisteredDevice(req, core);
    if (device) {
      return;
    }

    // 2. 명시적 Bearer API 토큰 인증 (MCP / 자동화 클라이언트용)
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (core.auth.verifyToken(token)) {
        return;
      }
    }

    // 3. token 모드 세션 쿠키 (authMode === 'token'일 때만)
    if (core.config.authMode === 'token') {
      const sessionCookie = req.cookies?.[SESSION_COOKIE_NAME];
      if (sessionCookie && core.auth.verifySession(sessionCookie)) {
        return;
      }
    }

    reply.header('Cache-Control', 'no-store');
    reply.code(401).send({
      error: '기기 인증이 필요합니다. 기기를 등록하고 승인을 완료해 주세요.',
      code: 'DEVICE_AUTH_REQUIRED',
    });
  });

  registerAuthRoutes(app, core);
  registerDeviceRoutes(app, core, deviceConnections);
  registerProjectRoutes(app, core);
  registerSolarSystemRoutes(app, core);
  registerAnalysisRoutes(app, core, deviceConnections);
  registerKnowledgeRoutes(app, core);
  registerWorkSessionRoutes(app, core);
  const runner = options?.workspaceRunner === undefined ? workspaceRunnerFromEnv() : options.workspaceRunner;
  registerWorkspaceRoutes(app, core, runner);
  registerOrchestrationRoutes(app, core, runner);
  registerAiSessionRoutes(app, core, runner);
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

    const STATIC_ASSET_EXT = /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|json|webmanifest|wasm|txt|xml)$/i;

    app.setNotFoundHandler((req, reply) => {
      const rawPath = (req.url.split('?')[0] ?? req.url).trim();
      const method = req.method.toUpperCase();

      // API / MCP 경로는 절대 SPA HTML로 폴백하지 않는다.
      if (rawPath === '/api' || rawPath.startsWith('/api/') || rawPath === '/mcp' || rawPath.startsWith('/mcp/')) {
        return reply.code(404).send({ error: 'Not found' });
      }

      // GET / HEAD 외 메서드나 존재하지 않는 정적 파일 요청은 404 반환
      if ((method !== 'GET' && method !== 'HEAD') || STATIC_ASSET_EXT.test(rawPath)) {
        return reply.code(404).send({ error: 'Not found' });
      }

      // 별도 모바일 앱 하위 경로 보존
      if (rawPath.startsWith('/mobile/') && fs.existsSync(path.join(webDistDir, 'mobile', 'index.html'))) {
        return reply.sendFile('mobile/index.html');
      }

      return reply.sendFile('index.html');
    });
  }

  return app;
}
