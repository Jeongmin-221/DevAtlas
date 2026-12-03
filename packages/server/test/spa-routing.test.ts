import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCoreContext } from '@devatlas/core';
import { createServerApp } from '../src/app.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('SPA fallback routing & auth isolation', () => {
  it('serves SPA index.html for deep frontend URLs while returning 404 for API, MCP, non-GET, and missing static assets', async () => {
    const dataDir = makeTempDir('devatlas-spa-fallback-');
    const webDist = path.resolve(process.cwd(), 'packages', 'web', 'dist');
    const core = createCoreContext({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      dbPath: path.join(dataDir, 'devatlas.db'),
      artifactsDir: path.join(dataDir, 'projects'),
      projectsBaseDir: null,
      authMode: 'disabled',
      deviceAuthEnabled: true,
    });
    const app = await createServerApp(core, { webDistDir: webDist });
    await app.ready();

    try {
      // 1. 프론트엔드 하위 URL 직접 GET 접속 → index.html 정상 반환
      for (const route of [
        '/headquarters',
        '/projects/devatlas/codebase',
        '/projects/devatlas/wiki/architecture',
        '/knowledge/floors/2',
        '/workspace/devatlas/orchestrations/orch_1',
        '/settings/devices',
        '/unknown-frontend-route',
      ]) {
        const res = await app.inject({ method: 'GET', url: route });
        expect(res.statusCode).toBe(200);
        expect(res.headers['content-type']).toContain('text/html');
        expect(res.body).toContain('<div id="root"></div>');
      }

      // 2. 인증되지 않은 기기가 실제 보호 API/MCP 호출 시 401 유지 (SPA 폴백이 인증 실패를 숨기지 않음)
      const unauthApi = await app.inject({ method: 'GET', url: '/api/v1/projects' });
      expect(unauthApi.statusCode).toBe(401);
      expect(unauthApi.json().code).toBe('DEVICE_AUTH_REQUIRED');

      const unauthMcp = await app.inject({ method: 'GET', url: '/mcp' });
      expect(unauthMcp.statusCode).toBe(401);

      // 3. 등록된 기기로 미존재 API / MCP 하위 경로 요청 시 절대 index.html로 폴백하지 않음 (404 JSON)
      const { code } = core.devices.createEnrollmentCode({ label: 'Router Test', role: 'admin', createdBy: 'test' });
      const enrolled = core.devices.enrollWithCode({ code, name: 'Router Test' });
      const authHeaders = { cookie: `devatlas_device=${enrolled.deviceToken}` };

      for (const apiPath of ['/api', '/api/v1/does-not-exist', '/mcp/unknown']) {
        const res = await app.inject({ method: 'GET', url: apiPath, headers: authHeaders });
        expect(res.statusCode).toBe(404);
        expect(res.headers['content-type']).toContain('application/json');
      }

      // 4. 존재하지 않는 정적 에셋 파일은 404 반환 (HTML 반환 금지)
      for (const assetPath of ['/assets/missing-bundle.js', '/missing-style.css', '/missing-icon.png', '/foo.json']) {
        const res = await app.inject({ method: 'GET', url: assetPath });
        expect(res.statusCode).toBe(404);
      }

      // 5. GET/HEAD 외 메서드의 알 수 없는 경로는 404 반환
      const postUnknown = await app.inject({ method: 'POST', url: '/projects/devatlas/codebase' });
      expect(postUnknown.statusCode).toBe(404);
    } finally {
      await app.close();
      core.close();
    }
  });
});
