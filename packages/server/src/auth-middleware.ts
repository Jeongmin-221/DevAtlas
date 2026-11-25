import type { FastifyReply, FastifyRequest } from 'fastify';
import type { TokenScope } from '@devatlas/shared';
import type { AppConfig, AuthPrincipal, CoreContext } from '@devatlas/core';

export const SESSION_COOKIE_NAME = 'devatlas_session';

declare module 'fastify' {
  interface FastifyRequest {
    principal?: AuthPrincipal | null;
  }
}

export function shouldUseSecureCookie(req: FastifyRequest, config: AppConfig): boolean {
  if (config.cookieSecure === 'true') return true;
  if (config.cookieSecure === 'false') return false;
  return req.protocol === 'https';
}

export function isOriginAllowed(req: FastifyRequest, config: AppConfig): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients (CLI, curl, native MCP)

  const host = req.headers.host;
  if (host) {
    const sameOriginHttp = `http://${host}`;
    const sameOriginHttps = `https://${host}`;
    if (origin === sameOriginHttp || origin === sameOriginHttps) {
      return true;
    }
  }

  if (config.allowedOrigins.length > 0) {
    return config.allowedOrigins.includes(origin);
  }

  return false;
}

export function resolvePrincipal(req: FastifyRequest, core: CoreContext): AuthPrincipal | null {
  if (req.principal !== undefined) {
    return req.principal;
  }

  if (core.config.authMode === 'disabled') {
    const localPrincipal: AuthPrincipal = {
      tokenId: 'local-disabled',
      name: 'local-dev',
      scopes: ['read', 'write', 'admin'],
      authType: 'disabled',
    };
    req.principal = localPrincipal;
    return localPrincipal;
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    const verified = core.auth.verifyToken(token);
    if (verified) {
      req.principal = verified;
      return verified;
    }
  }

  const sessionCookie = req.cookies?.[SESSION_COOKIE_NAME];
  if (sessionCookie) {
    const verified = core.auth.verifySession(sessionCookie);
    if (verified) {
      req.principal = verified;
      return verified;
    }
  }

  req.principal = null;
  return null;
}

export function requireScope(core: CoreContext, scope: TokenScope) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!isOriginAllowed(req, core.config)) {
      reply.code(403).send({ error: 'Forbidden origin' });
      return;
    }

    const principal = resolvePrincipal(req, core);
    if (!principal) {
      reply.code(401).send({ error: 'Authentication required' });
      return;
    }

    if (!core.auth.hasScope(principal.scopes, scope)) {
      reply.code(403).send({ error: `Insufficient scope: requires "${scope}"` });
      return;
    }
  };
}
