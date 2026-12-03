import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CreateDeviceEnrollCodeInputSchema,
  DeviceRoleSchema,
  EnrollDeviceInputSchema,
  RequestDeviceApprovalInputSchema,
} from '@devatlas/shared';
import { summarizeUserAgent, type CoreContext } from '@devatlas/core';
import {
  DEVICE_COOKIE_NAME,
  DEVICE_PENDING_COOKIE_NAME,
  isOriginAllowed,
  requireRegisteredDevice,
  requireScope,
  resolveRegisteredDevice,
  shouldUseSecureCookie,
} from '../auth-middleware.js';
import type { DeviceConnectionRegistry } from '../device-connections.js';

const ApproveBodySchema = z.object({
  role: DeviceRoleSchema.default('member'),
}).optional();

const RenameBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
});

class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  public check(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (prev.length >= maxRequests) {
      const oldest = prev[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.hits.set(key, prev);
      return { allowed: false, retryAfterSec };
    }
    prev.push(now);
    this.hits.set(key, prev);
    return { allowed: true, retryAfterSec: 0 };
  }
}

export function registerDeviceRoutes(
  app: FastifyInstance,
  core: CoreContext,
  deviceConnections: DeviceConnectionRegistry,
): void {
  const limiter = new SlidingWindowRateLimiter();

  const originGuard = async (
    req: Parameters<typeof isOriginAllowed>[0],
    reply: { code: (n: number) => { send: (v: unknown) => void } },
  ) => {
    if (!isOriginAllowed(req, core.config)) {
      reply.code(403).send({ error: '허용되지 않은 요청 출처입니다.' });
    }
  };

  // 현재 브라우저 기기의 인증 상태 조회 (기기 등록 및 승인 대기 화면 전용)
  app.get('/api/v1/devices/status', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const enabled = core.config.deviceAuthEnabled;
    if (!enabled) {
      return {
        enabled: false,
        registered: false,
        isAdminDevice: false,
        hasAdminDevice: core.devices.hasActiveAdminDevice(),
        device: null,
        pending: null,
      };
    }
    const device = resolveRegisteredDevice(req, core);
    const hasAdminDevice = core.devices.hasActiveAdminDevice();

    let pending = null;
    if (!device) {
      const pendingCookie = req.cookies?.[DEVICE_PENDING_COOKIE_NAME];
      if (pendingCookie) {
        pending = core.devices.checkPendingClaim(pendingCookie);
        if (!pending) {
          reply.clearCookie(DEVICE_PENDING_COOKIE_NAME, { path: '/' });
        }
      }
    }

    return {
      enabled: true,
      registered: device !== null,
      isAdminDevice: device?.role === 'admin',
      hasAdminDevice,
      device,
      pending,
    };
  });

  // 실시간 기기 인증 감시 SSE (폐기 즉시 실시간 연결 종료 + 클라이언트 잠금)
  app.get(
    '/api/v1/devices/events',
    { preHandler: [requireScope(core, 'read'), requireRegisteredDevice(core)] },
    async (req, reply) => {
      const device = resolveRegisteredDevice(req, core)!;
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      reply.raw.write(`event: connected\ndata: ${JSON.stringify({ deviceId: device.id })}\n\n`);

      let closed = false;
      let unregisterConn: (() => void) | undefined;
      const closeWithRevoked = (sendRevokedEvent: boolean) => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unregisterConn?.();
        try {
          if (sendRevokedEvent) {
            reply.raw.write(`event: revoked\ndata: ${JSON.stringify({ deviceId: device.id })}\n\n`);
          }
          reply.raw.end();
        } catch {
          // ignore already closed socket
        }
      };

      // 다른 프로세스(CLI recover-admin/revoke)로 폐기된 경우도 주기적으로 즉시 감지
      const heartbeat = setInterval(() => {
        const rawCookie = req.cookies?.[DEVICE_COOKIE_NAME];
        if (!rawCookie || !core.devices.verifyDeviceToken(rawCookie)) {
          closeWithRevoked(true);
          return;
        }
        try {
          reply.raw.write(': keepalive\n\n');
        } catch {
          closeWithRevoked(false);
        }
      }, 15_000);
      heartbeat.unref();

      unregisterConn = deviceConnections.register(device.id, () => closeWithRevoked(true));
      req.raw.on('close', () => closeWithRevoked(false));

      return reply;
    },
  );

  // 일회성 등록 코드로 기기 등록 (최초 관리자 기기 또는 관리자 발급 코드 · 15분당 최대 5회 제한)
  app.post('/api/v1/devices/enroll', { preHandler: [originGuard] }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const bucket = `enroll:${req.socket.remoteAddress ?? 'local'}`;
    const rate = limiter.check(bucket, 5, 15 * 60_000);
    if (!rate.allowed) {
      reply.header('Retry-After', String(rate.retryAfterSec));
      return reply.code(429).send({
        error: `등록 코드 시도 횟수를 초과했습니다. ${Math.ceil(rate.retryAfterSec / 60)}분 후 다시 시도해 주세요.`,
      });
    }

    const parsed = EnrollDeviceInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '등록 코드와 기기 이름을 확인해 주세요.' });
    }
    try {
      const ua = summarizeUserAgent(req.headers['user-agent']);
      const enrolled = core.devices.enrollWithCode({
        code: parsed.data.code,
        name: parsed.data.name,
        userAgentSummary: ua,
      });

      reply.setCookie(DEVICE_COOKIE_NAME, enrolled.deviceToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: shouldUseSecureCookie(req, core.config),
        path: '/',
        expires: new Date(enrolled.expiresAt),
      });
      reply.clearCookie(DEVICE_PENDING_COOKIE_NAME, { path: '/' });

      return reply.code(201).send({
        device: enrolled.device,
        expiresAt: enrolled.expiresAt,
      });
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : '기기 등록에 실패했습니다.',
      });
    }
  });

  // 추가 기기 등록 승인 요청 (15분당 최대 3회 제한 · 요청 유효기간 15분)
  app.post('/api/v1/devices/request', { preHandler: [originGuard] }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const bucket = `request:${req.socket.remoteAddress ?? 'local'}`;
    const rate = limiter.check(bucket, 3, 15 * 60_000);
    if (!rate.allowed) {
      reply.header('Retry-After', String(rate.retryAfterSec));
      return reply.code(429).send({
        error: `등록 요청 횟수를 초과했습니다. ${Math.ceil(rate.retryAfterSec / 60)}분 후 다시 시도해 주세요.`,
      });
    }

    const parsed = RequestDeviceApprovalInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '기기 이름을 입력해 주세요.' });
    }
    try {
      const ua = summarizeUserAgent(req.headers['user-agent']);
      const requested = core.devices.requestApproval({
        name: parsed.data.name,
        userAgentSummary: ua,
      });
      reply.setCookie(DEVICE_PENDING_COOKIE_NAME, requested.claimSecret, {
        httpOnly: true,
        sameSite: 'lax',
        secure: shouldUseSecureCookie(req, core.config),
        path: '/',
        expires: new Date(requested.expiresAt),
      });
      return reply.code(201).send({
        device: requested.device,
        expiresAt: requested.expiresAt,
      });
    } catch (error) {
      return reply.code(409).send({
        error: error instanceof Error ? error.message : '승인 요청을 생성하지 못했습니다.',
      });
    }
  });

  // 관리자가 승인한 대기 기기의 독립 기기 쿠키 수령 (1회용 claim · 5분당 최대 30회)
  app.post('/api/v1/devices/claim', { preHandler: [originGuard] }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const bucket = `claim:${req.socket.remoteAddress ?? 'local'}`;
    const rate = limiter.check(bucket, 30, 5 * 60_000);
    if (!rate.allowed) {
      return reply.code(429).send({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
    }

    const pendingCookie = req.cookies?.[DEVICE_PENDING_COOKIE_NAME];
    if (!pendingCookie) {
      return reply.code(400).send({ error: '대기 중인 기기 등록 요청이 없습니다.' });
    }
    const claimed = core.devices.claimApprovedDevice(pendingCookie);
    if (!claimed) {
      return reply.code(409).send({ error: '아직 관리자 승인이 완료되지 않았거나 요청이 만료되었습니다.' });
    }

    reply.setCookie(DEVICE_COOKIE_NAME, claimed.deviceToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: shouldUseSecureCookie(req, core.config),
      path: '/',
      expires: new Date(claimed.expiresAt),
    });
    reply.clearCookie(DEVICE_PENDING_COOKIE_NAME, { path: '/' });

    return { device: claimed.device, expiresAt: claimed.expiresAt };
  });

  // 현재 브라우저에서 기기 인증 쿠키 제거 (즉시 잠금 화면으로 이동)
  app.post('/api/v1/devices/logout', { preHandler: [originGuard] }, async (req, reply) => {
    const device = resolveRegisteredDevice(req, core);
    if (device) {
      deviceConnections.disconnectDevice(device.id);
    }
    reply.clearCookie(DEVICE_COOKIE_NAME, { path: '/' });
    reply.clearCookie(DEVICE_PENDING_COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  // 등록된 기기 목록 조회 (등록된 기기 전용)
  app.get(
    '/api/v1/devices',
    { preHandler: [requireScope(core, 'read'), requireRegisteredDevice(core)] },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const current = resolveRegisteredDevice(req, core)!;
      return {
        currentDeviceId: current.id,
        isAdminDevice: current.role === 'admin',
        devices: core.devices.listDevices(),
        activeCodes: current.role === 'admin' ? core.devices.listActiveEnrollmentCodes() : [],
      };
    },
  );

  // 관리자 기기: 새 기기 등록용 일회성 코드 발급
  app.post(
    '/api/v1/devices/enroll-codes',
    { preHandler: [requireScope(core, 'write'), requireRegisteredDevice(core, { adminOnly: true })] },
    async (req, reply) => {
      const parsed = CreateDeviceEnrollCodeInputSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: '코드 발급 옵션을 확인해 주세요.' });
      }
      const admin = resolveRegisteredDevice(req, core)!;
      const issued = core.devices.createEnrollmentCode({
        label: parsed.data.label,
        role: parsed.data.role,
        expiresInMinutes: parsed.data.expiresInMinutes,
        createdBy: admin.name,
      });
      return reply.code(201).send(issued);
    },
  );

  // 관리자 기기: 미사용 등록 코드 취소
  app.delete<{ Params: { codeId: string } }>(
    '/api/v1/devices/enroll-codes/:codeId',
    { preHandler: [requireScope(core, 'write'), requireRegisteredDevice(core, { adminOnly: true })] },
    async (req, reply) => {
      const deleted = core.devices.revokeEnrollmentCode(req.params.codeId);
      if (!deleted) return reply.code(404).send({ error: '취소할 등록 코드를 찾을 수 없습니다.' });
      return { deleted: true };
    },
  );

  // 관리자 기기: 승인 대기 중인 새 기기 승인
  app.post<{ Params: { deviceId: string } }>(
    '/api/v1/devices/:deviceId/approve',
    { preHandler: [requireScope(core, 'write'), requireRegisteredDevice(core, { adminOnly: true })] },
    async (req, reply) => {
      const parsed = ApproveBodySchema.safeParse(req.body);
      const role = parsed.success && parsed.data ? parsed.data.role : 'member';
      const admin = resolveRegisteredDevice(req, core)!;
      const approved = core.devices.approvePendingDevice(req.params.deviceId, admin.name, role);
      if (!approved) {
        return reply.code(404).send({ error: '승인 대기 중인 기기를 찾을 수 없습니다.' });
      }
      return { device: approved };
    },
  );

  // 관리자 기기: 기기 이름 변경
  app.patch<{ Params: { deviceId: string } }>(
    '/api/v1/devices/:deviceId',
    { preHandler: [requireScope(core, 'write'), requireRegisteredDevice(core, { adminOnly: true })] },
    async (req, reply) => {
      const parsed = RenameBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '기기 이름을 확인해 주세요.' });
      const renamed = core.devices.renameDevice(req.params.deviceId, parsed.data.name);
      if (!renamed) return reply.code(404).send({ error: '기기를 찾을 수 없습니다.' });
      return { device: renamed };
    },
  );

  // 관리자 기기: 개별 기기 인증 폐기 및 기존 세션 + 실시간 연결 즉시 무효화
  app.post<{ Params: { deviceId: string } }>(
    '/api/v1/devices/:deviceId/revoke',
    { preHandler: [requireScope(core, 'write'), requireRegisteredDevice(core, { adminOnly: true })] },
    async (req, reply) => {
      const target = core.devices.getDeviceById(req.params.deviceId);
      if (!target) return reply.code(404).send({ error: '기기를 찾을 수 없습니다.' });
      if (target.role === 'admin' && target.status === 'active') {
        const activeAdmins = core.devices
          .listDevices()
          .filter((d) => d.role === 'admin' && d.status === 'active');
        if (activeAdmins.length <= 1) {
          return reply.code(409).send({
            error: '마지막 활성 관리자 기기는 폐기할 수 없습니다. 다른 관리자 기기를 먼저 등록하거나 홈서버 터미널에서 recover-admin을 사용해 주세요.',
          });
        }
      }
      const revoked = core.devices.revokeDevice(req.params.deviceId);
      if (!revoked) return reply.code(409).send({ error: '이미 폐기된 기기입니다.' });
      const disconnectedStreams = deviceConnections.disconnectDevice(req.params.deviceId);
      return {
        revoked: true,
        disconnectedStreams,
        device: core.devices.getDeviceById(req.params.deviceId),
      };
    },
  );
}
