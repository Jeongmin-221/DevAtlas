import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CreateApiTokenInputSchema } from '@devatlas/shared';
import type { CoreContext } from '@devatlas/core';
import {
  requireScope,
  resolvePrincipal,
  resolveRegisteredDevice,
  SESSION_COOKIE_NAME,
  shouldUseSecureCookie,
} from '../auth-middleware.js';

const LoginBodySchema = z.object({
  token: z.string().min(1),
});

export function registerAuthRoutes(app: FastifyInstance, core: CoreContext): void {
  app.get('/api/v1/auth/me', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const deviceAuthEnabled = core.config.deviceAuthEnabled;
    const device = deviceAuthEnabled ? resolveRegisteredDevice(req, core) : null;
    const principal = resolvePrincipal(req, core);
    const hasBearerOrTokenSession =
      principal !== null && principal.authType !== 'disabled';
    const authenticated = deviceAuthEnabled
      ? device !== null || hasBearerOrTokenSession
      : principal !== null;

    if (!authenticated) {
      return {
        authMode: core.config.authMode,
        deviceAuthEnabled,
        authenticated: false,
        principal: null,
        deviceRegistered: false,
        device: null,
      };
    }

    return {
      authMode: core.config.authMode,
      deviceAuthEnabled,
      authenticated: true,
      principal:
        device && (!principal || principal.authType === 'disabled')
          ? {
              tokenId: device.id,
              name: device.name,
              scopes: device.role === 'admin' ? ['read', 'write', 'admin'] : ['read', 'write'],
              authType: 'session' as const,
            }
          : principal,
      deviceRegistered: device !== null,
      device,
    };
  });

  app.post('/api/v1/auth/login', async (req, reply) => {
    if (core.config.authMode === 'disabled') {
      return {
        authenticated: true,
        principal: resolvePrincipal(req, core),
      };
    }

    const parsed = LoginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid login payload' });
    }

    const principal = core.auth.verifyToken(parsed.data.token);
    if (!principal) {
      return reply.code(401).send({ error: '유효하지 않은 액세스 토큰입니다.' });
    }

    const session = core.auth.createSession(principal.tokenId, 168);
    reply.setCookie(SESSION_COOKIE_NAME, session.sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: shouldUseSecureCookie(req, core.config),
      path: '/',
      expires: new Date(session.expiresAt),
    });

    return {
      authenticated: true,
      principal,
      expiresAt: session.expiresAt,
    };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const sessionCookie = req.cookies?.[SESSION_COOKIE_NAME];
    if (sessionCookie) {
      core.auth.deleteSession(sessionCookie);
    }
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  app.get(
    '/api/v1/auth/tokens',
    { preHandler: requireScope(core, 'admin') },
    async () => ({ tokens: core.auth.listTokens() }),
  );

  app.post(
    '/api/v1/auth/tokens',
    { preHandler: requireScope(core, 'admin') },
    async (req, reply) => {
      const parsed = CreateApiTokenInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      const created = core.auth.createToken(parsed.data.name, parsed.data.scopes);
      return reply.code(201).send(created);
    },
  );

  app.delete<{ Params: { tokenId: string } }>(
    '/api/v1/auth/tokens/:tokenId',
    { preHandler: requireScope(core, 'admin') },
    async (req, reply) => {
      const revoked = core.auth.revokeToken(req.params.tokenId);
      if (!revoked) {
        return reply.code(404).send({ error: 'Token not found or already revoked' });
      }
      return { revoked: true, tokenId: req.params.tokenId };
    },
  );
}
