import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCoreContext, parseDeviceAuthEnabled } from '@devatlas/core';
import { describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';

function cookieHeader(res: { headers: Record<string, unknown> }, name: string): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const found = list.find((c) => typeof c === 'string' && c.startsWith(`${name}=`));
  if (!found) throw new Error(`Cookie ${name} not found in response`);
  return found.split(';')[0]!;
}

describe('per-device authentication (fail-closed gate, approval, revocation & rate limits)', () => {
  it('blocks ALL data endpoints for unregistered devices, ignores forged headers, supports code & pending approval, and revokes immediately', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-device-auth-'));
    const root = fs.realpathSync(fs.mkdirSync(path.join(dir, 'repo'), { recursive: true })!);
    const core = createCoreContext({
      authMode: 'disabled',
      dataDir: dir,
      dbPath: path.join(dir, 'db.sqlite'),
      artifactsDir: path.join(dir, 'artifacts'),
    });
    const project = core.projects.create({ name: 'Private Project', rootPath: root, sourceType: 'local' });
    const item = core.knowledge.create(project.id, {
      type: 'document',
      title: 'Secret Doc',
      summary: 'confidential',
      contentMd: '# Secret',
    });
    const app = await createServerApp(core);

    try {
      // 1. 미등록 기기: 모든 데이터 경로(프로젝트, 지식, 위키, 검색, 오케스트레이션, 서버 정보, SSE) 401 차단
      for (const url of [
        '/api/v1/projects',
        '/api/v1/solar-system?view=projects',
        `/api/v1/projects/${project.id}/knowledge`,
        `/api/v1/projects/${project.id}/knowledge/${item.id}`,
        '/api/v1/library/personal',
        '/api/v1/library/layout',
        '/api/v1/workspace/capabilities',
        '/api/v1/orchestrations/active',
        '/api/v1/orchestration/settings',
        '/api/v1/devices',
        '/api/v1/jobs/nonexistent/events',
      ]) {
        const res = await app.inject({
          url,
          headers: {
            // 클라이언트 위조 헤더(IP/Tailscale/기기명)는 절대 인증 근거로 신뢰하지 않음
            'x-forwarded-for': '100.64.0.1',
            'tailscale-user-login': 'spoofed@example.com',
            'x-device-name': 'Admin PC',
          },
        });
        expect(res.statusCode, `Expected 401 for ${url}`).toBe(401);
      }

      // 공개 허용 경로만 최소 상태 반환
      const health = await app.inject('/api/v1/health');
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ status: 'ok', service: 'devatlas' });
      expect((health.json() as Record<string, unknown>).authMode).toBeUndefined();

      const statusBefore = await app.inject('/api/v1/devices/status');
      expect(statusBefore.statusCode).toBe(200);
      expect(statusBefore.json()).toMatchObject({ registered: false, hasAdminDevice: false });

      // 2. 최초 관리자 기기 등록 (홈서버 CLI 발급 일회성 코드)
      const adminCode = core.devices.createEnrollmentCode({
        label: '내 메인 PC',
        role: 'admin',
        createdBy: 'home-server-cli',
        expiresInMinutes: 10,
      });

      const enrollAdmin = await app.inject({
        method: 'POST',
        url: '/api/v1/devices/enroll',
        payload: { code: adminCode.code, name: '내 메인 PC' },
      });
      expect(enrollAdmin.statusCode).toBe(201);
      const adminCookie = cookieHeader(enrollAdmin, 'devatlas_device');

      // 동일 일회성 코드 재사용 차단
      const reuseCode = await app.inject({
        method: 'POST',
        url: '/api/v1/devices/enroll',
        payload: { code: adminCode.code, name: '공격자 기기' },
      });
      expect(reuseCode.statusCode).toBe(400);

      // 관리자 기기 쿠키로는 별도 키 없이 모든 데이터 정상 접근
      const projectsRes = await app.inject({
        url: '/api/v1/projects',
        headers: { cookie: adminCookie },
      });
      expect(projectsRes.statusCode).toBe(200);
      expect((projectsRes.json() as { projects: unknown[] }).projects.length).toBe(1);

      // 3. 두 번째 기기: 승인 요청 → 관리자 승인 → 독립 쿠키 자동 수령
      const reqRes = await app.inject({
        method: 'POST',
        url: '/api/v1/devices/request',
        payload: { name: '내 스마트폰' },
      });
      expect(reqRes.statusCode).toBe(201);
      const pendingDeviceId = (reqRes.json() as { device: { id: string } }).device.id;
      const pendingCookie = cookieHeader(reqRes, 'devatlas_device_pending');

      // 승인 전에는 claim 불가 + 프로젝트 접근 불가
      expect((await app.inject({ method: 'POST', url: '/api/v1/devices/claim', headers: { cookie: pendingCookie } })).statusCode).toBe(409);
      expect((await app.inject({ url: '/api/v1/projects', headers: { cookie: pendingCookie } })).statusCode).toBe(401);

      // 기존 관리자 기기에서 승인
      const approveRes = await app.inject({
        method: 'POST',
        url: `/api/v1/devices/${pendingDeviceId}/approve`,
        headers: { cookie: adminCookie },
        payload: { role: 'member' },
      });
      expect(approveRes.statusCode).toBe(200);

      // 새 기기가 독립 쿠키 수령 (1회용 claim)
      const claimRes = await app.inject({
        method: 'POST',
        url: '/api/v1/devices/claim',
        headers: { cookie: pendingCookie },
      });
      expect(claimRes.statusCode).toBe(200);
      const phoneCookie = cookieHeader(claimRes, 'devatlas_device');
      expect(phoneCookie).not.toBe(adminCookie);

      // 등록된 스마트폰 자동 인증 확인
      expect((await app.inject({ url: '/api/v1/projects', headers: { cookie: phoneCookie } })).statusCode).toBe(200);

      // 일반 기기(member)는 관리자 기기 폐기 불가 (403)
      const adminId = (enrollAdmin.json() as { device: { id: string } }).device.id;
      const forbiddenRevoke = await app.inject({
        method: 'POST',
        url: `/api/v1/devices/${adminId}/revoke`,
        headers: { cookie: phoneCookie },
      });
      expect(forbiddenRevoke.statusCode).toBe(403);

      // 4. 관리자 기기에서 스마트폰 인증 폐기 → 즉시 차단 (401)
      const revokeRes = await app.inject({
        method: 'POST',
        url: `/api/v1/devices/${pendingDeviceId}/revoke`,
        headers: { cookie: adminCookie },
      });
      expect(revokeRes.statusCode).toBe(200);
      expect((await app.inject({ url: '/api/v1/projects', headers: { cookie: phoneCookie } })).statusCode).toBe(401);

      // 5. 관리자 긴급 복구 (revokeAllDevices) → 모든 기존 기기 즉시 무효화
      core.devices.revokeAllDevices();
      expect((await app.inject({ url: '/api/v1/projects', headers: { cookie: adminCookie } })).statusCode).toBe(401);
    } finally {
      await app.close();
      core.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces rate limits on device enrollment and approval requests', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-device-rate-'));
    const core = createCoreContext({
      authMode: 'disabled',
      dataDir: dir,
      dbPath: path.join(dir, 'db.sqlite'),
      artifactsDir: path.join(dir, 'artifacts'),
    });
    const app = await createServerApp(core);
    try {
      // 등록 코드 시도 5회까지 허용, 6회째 429 차단
      for (let i = 0; i < 5; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/devices/enroll',
          payload: { code: 'DA-AAAA-BBBB-CCCC', name: 'Test' },
        });
        expect(res.statusCode).toBe(400);
      }
      const blocked = await app.inject({
        method: 'POST',
        url: '/api/v1/devices/enroll',
        payload: { code: 'DA-AAAA-BBBB-CCCC', name: 'Test' },
      });
      expect(blocked.statusCode).toBe(429);
    } finally {
      await app.close();
      core.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('controls device auth via DEVATLAS_DEVICE_AUTH_ENABLED with safe default=true and keeps MCP working when false', async () => {
    // 누락 또는 잘못된 값 -> 안전 기본값 true (활성화)
    expect(parseDeviceAuthEnabled(undefined)).toBe(true);
    expect(parseDeviceAuthEnabled('')).toBe(true);
    expect(parseDeviceAuthEnabled('invalid')).toBe(true);
    expect(parseDeviceAuthEnabled('0')).toBe(true);
    expect(parseDeviceAuthEnabled('true')).toBe(true);
    expect(parseDeviceAuthEnabled('false')).toBe(false);
    expect(parseDeviceAuthEnabled(' FALSE ')).toBe(false);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-device-toggle-'));
    const root = fs.realpathSync(fs.mkdirSync(path.join(dir, 'repo'), { recursive: true })!);
    const core = createCoreContext({
      authMode: 'disabled',
      deviceAuthEnabled: false,
      dataDir: dir,
      dbPath: path.join(dir, 'db.sqlite'),
      artifactsDir: path.join(dir, 'artifacts'),
    });
    core.projects.create({ name: 'Test Project', rootPath: root, sourceType: 'local' });
    const app = await createServerApp(core);
    try {
      const status = await app.inject('/api/v1/devices/status');
      expect(status.statusCode).toBe(200);
      expect(status.json()).toMatchObject({ enabled: false, registered: false });

      const me = await app.inject('/api/v1/auth/me');
      expect(me.statusCode).toBe(200);
      expect(me.json()).toMatchObject({ authenticated: true, deviceAuthEnabled: false });

      const projects = await app.inject('/api/v1/projects');
      expect(projects.statusCode).toBe(200);
      expect((projects.json() as { projects: unknown[] }).projects.length).toBe(1);

      // MCP 연결 정상 동작 확인 (Streamable HTTP initialize)
      const mcpInit = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'test-mcp-client', version: '1.0.0' },
          },
        },
      });
      expect(mcpInit.statusCode).toBe(200);
      expect(mcpInit.body).toContain('devatlas');
    } finally {
      await app.close();
      core.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
