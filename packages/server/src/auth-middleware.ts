import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RegisteredDevice, TokenScope } from '@devatlas/shared';
import type { AppConfig, AuthPrincipal, CoreContext } from '@devatlas/core';

export const SESSION_COOKIE_NAME = 'devatlas_session';
export const DEVICE_COOKIE_NAME = 'devatlas_device';
export const DEVICE_PENDING_COOKIE_NAME = 'devatlas_device_pending';

declare module 'fastify' {
  interface FastifyRequest {
    principal?: AuthPrincipal | null;
    device?: RegisteredDevice | null;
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

/**
 * 기기별 HttpOnly 쿠키(devatlas_device)의 암호화 토큰 해시만으로 등록 기기를 검증한다.
 * 클라이언트가 임의로 전달하는 IP, 기기명, User-Agent, 커스텀 HTTP 헤더는 인증 근거로 사용하지 않는다.
 */
export function resolveRegisteredDevice(req: FastifyRequest, core: CoreContext): RegisteredDevice | null {
  if (req.device !== undefined) {
    return req.device;
  }
  const rawCookie = req.cookies?.[DEVICE_COOKIE_NAME];
  if (!rawCookie) {
    req.device = null;
    return null;
  }
  const verified = core.devices.verifyDeviceToken(rawCookie);
  req.device = verified;
  return verified;
}

export function requireRegisteredDevice(
  core: CoreContext,
  options?: { adminOnly?: boolean },
) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    reply.header('Cache-Control', 'no-store');
    if (!isOriginAllowed(req, core.config)) {
      reply.code(403).send({ error: '허용되지 않은 요청 출처입니다.' });
      return;
    }
    if (!core.config.deviceAuthEnabled) {
      if (options?.adminOnly) {
        reply.code(409).send({
          error: '기기 인증이 현재 비활성화(DEVATLAS_DEVICE_AUTH_ENABLED=false)되어 있습니다.',
          code: 'DEVICE_AUTH_DISABLED',
        });
      }
      return;
    }
    const device = resolveRegisteredDevice(req, core);
    if (!device) {
      reply.code(403).send({
        error: '등록된 기기만 AI 실행 및 변경 권한이 있습니다. [설정 > 기기 관리]에서 이 기기를 등록해 주세요.',
        code: 'DEVICE_NOT_REGISTERED',
      });
      return;
    }
    if (options?.adminOnly && device.role !== 'admin') {
      reply.code(403).send({
        error: '관리자 기기 권한이 필요합니다.',
        code: 'DEVICE_ADMIN_REQUIRED',
      });
    }
  };
}
