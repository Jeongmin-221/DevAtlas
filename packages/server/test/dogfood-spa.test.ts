import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCoreContext } from '@devatlas/core';
import type { SolarDisplayPlanet } from '@devatlas/shared';
import { createServerApp } from '../src/app.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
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

describe('DevAtlas end-to-end dogfooding & single-server SPA serving', () => {
  it('publishes a grouped solar display while keeping all project records addressable', async () => {
    const dataDir = makeTempDir('devatlas-solar-api-');
    const core = createCoreContext({
      host: '127.0.0.1', port: 0, dataDir, dbPath: path.join(dataDir, 'devatlas.db'),
      artifactsDir: path.join(dataDir, 'projects'), projectsBaseDir: null, authMode: 'disabled',
    });
    const app = await createServerApp(core);
    const { code } = core.devices.createEnrollmentCode({ label: 'Dogfood Test', role: 'admin', createdBy: 'test' });
    const enrolled = core.devices.enrollWithCode({ code, name: 'Dogfood Test' });
    const headers = { cookie: `devatlas_device=${enrolled.deviceToken}` };
    try {
      for (const [slug, name, config] of [
        ['arena', 'Original Arena', { solarGroup: 'arena', solarGroupName: 'minecraft shorts' }],
        ['server', 'Server', { solarGroup: 'arena' }],
        ['library', 'Library', { solarGroup: 'arena' }],
        ['hidden', 'Hidden', { hideFromSolarSystem: true }],
        ['solo', 'Solo', {}],
      ] as const) {
        const registered = await app.inject({ method: 'POST', url: '/api/v1/projects', headers, payload: { slug, name, config, rootPath: dataDir } });
        expect(registered.statusCode).toBe(201);
      }
      const display = await app.inject({ method: 'GET', url: '/api/v1/solar-system', headers });
      expect(display.statusCode).toBe(200);
      const planets = display.json<{ planets: SolarDisplayPlanet[] }>().planets;
      expect(planets.map((p) => p.project.name).sort()).toEqual(['Solo', 'minecraft shorts']);
      const group = planets.find((p) => p.project.slug === 'arena');
      expect(group).toMatchObject({
        countryCount: 3,
      });
      expect(group?.members?.[0]?.project.name).toBe('Original Arena');
      expect(group?.members?.map((member) => member.project.slug).sort()).toEqual(['arena', 'library', 'server']);
      const raw = await app.inject({ method: 'GET', url: '/api/v1/solar-system?view=projects', headers });
      expect(raw.statusCode).toBe(200);
      expect(raw.json().planets).toHaveLength(5);
      const projects = await app.inject({ method: 'GET', url: '/api/v1/projects', headers });
      expect(projects.json().projects).toHaveLength(5);
    } finally {
      await app.close();
      core.close();
    }
  });

  it('serves built web SPA + manifest and analyzes DevAtlas own monorepo codebase end-to-end', async () => {
    const dataDir = makeTempDir('devatlas-dogfood-');
    const repoRoot = path.resolve(process.cwd());
    const webDist = path.join(repoRoot, 'packages', 'web', 'dist');
    const adminToken = 'dat_dogfood_admin_token';

    const core = createCoreContext({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      dbPath: path.join(dataDir, 'devatlas.db'),
      artifactsDir: path.join(dataDir, 'projects'),
      projectsBaseDir: null,
      authMode: 'token',
      bootstrapToken: adminToken,
    });

    const app = await createServerApp(core, { webDistDir: webDist });
    await app.ready();

    try {
      // 1. 단일 서버 SPA 및 PWA 매니페스트 정적 서빙 확인
      const indexRes = await app.inject({ method: 'GET', url: '/' });
      expect(indexRes.statusCode).toBe(200);
      expect(indexRes.body).toContain('<title>DevAtlas');

      const manifestRes = await app.inject({ method: 'GET', url: '/manifest.webmanifest' });
      expect(manifestRes.statusCode).toBe(200);
      expect(manifestRes.json().name).toBe('DevAtlas');

      // 2. DevAtlas 자기 자신을 프로젝트로 등록하고 정적 코드 분석 실행
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/projects',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          name: 'DevAtlas',
          description: 'Self-hosted Tailnet AI developer workspace',
          rootPath: repoRoot,
        },
      });
      expect(createRes.statusCode).toBe(201);
      const slug = createRes.json().project.slug as string;

      const analyzeRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${slug}/analyze?sync=true`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(analyzeRes.statusCode).toBe(200);
      const { snapshot } = analyzeRes.json();
      expect(snapshot.status).toBe('completed');
      expect(snapshot.fileCount).toBeGreaterThan(20);
      expect(snapshot.nodeCount).toBeGreaterThan(40);
      expect(snapshot.edgeCount).toBeGreaterThan(40);

      // 3. 실제 모노레포 카테고리 및 패키지 간 집계 의존성 검증
      const graphRes = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${slug}/graph`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(graphRes.statusCode).toBe(200);
      const graph = graphRes.json().graph;
      const categoryKeys = graph.nodes
        .filter((n: { kind: string }) => n.kind === 'category')
        .map((n: { canonicalKey: string }) => n.canonicalKey);

      expect(categoryKeys).toContain('category:packages/shared');
      expect(categoryKeys).toContain('category:packages/core');
      expect(categoryKeys).toContain('category:packages/analyzer');
      expect(categoryKeys).toContain('category:packages/server');
      expect(categoryKeys).toContain('category:packages/mcp');
      expect(categoryKeys).toContain('category:packages/web');

      expect(
        graph.aggregatedEdges.some(
          (e: { sourceCategory: string; targetCategory: string }) =>
            e.sourceCategory === 'category:packages/server' &&
            e.targetCategory === 'category:packages/core',
        ),
      ).toBe(true);

      // 4. 자동 생성된 LLM 위키 overview / architecture Fact 블록 확인
      const wikiListRes = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${slug}/wiki`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(wikiListRes.statusCode).toBe(200);
      const wikiPages = wikiListRes.json().pages;
      expect(wikiPages.some((p: { slug: string }) => p.slug === 'overview')).toBe(true);
      expect(wikiPages.some((p: { slug: string }) => p.slug === 'architecture')).toBe(true);

      // 5. 지식 저장 -> 코드 노드 인스펙터에서 양방향 백링크 확인
      const knRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${slug}/knowledge`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          type: 'decision',
          title: 'node:sqlite WAL 기반 중앙 저장소 채택',
          summary: 'Windows 개발과 Ubuntu 홈서버 운영 호환성 확보',
          contentMd: '[[file:packages/core/src/storage/db.ts]]에서 WAL과 busy_timeout을 설정합니다.',
          tags: ['dogfood', 'sqlite'],
        },
      });
      expect(knRes.statusCode).toBe(201);

      const inspectRes = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${slug}/nodes/inspect?key=${encodeURIComponent('file:packages/core/src/storage/db.ts')}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(inspectRes.statusCode).toBe(200);
      expect(
        inspectRes.json().related.knowledgeItems.some(
          (k: { title: string }) => k.title === 'node:sqlite WAL 기반 중앙 저장소 채택',
        ),
      ).toBe(true);

      const routesRes = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${slug}/nodes/inspect?key=${encodeURIComponent('symbol:packages/server/src/routes/analysis.ts#registerAnalysisRoutes')}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(routesRes.statusCode).toBe(200);
      expect(routesRes.json().node.metadata.codeOverview.facts).toEqual(expect.arrayContaining([
        { kind: 'route', text: 'POST /api/v1/projects/:projectId/analyze', line: expect.any(Number) },
        { kind: 'route', text: 'GET /api/v1/projects/:projectId/nodes/inspect', line: expect.any(Number) },
      ]));
    } finally {
      await app.close();
      core.close();
    }
  });
});
