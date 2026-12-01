import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCoreContext } from '@devatlas/core';
import { PERSONAL_LIBRARY_PROJECT_ID } from '@devatlas/shared';
import { expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';

it('keeps personal knowledge out of project discovery while preserving it across restart', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'devatlas-personal-library-'));
  const config = {
    dataDir,
    dbPath: path.join(dataDir, 'devatlas.db'),
    artifactsDir: path.join(dataDir, 'artifacts'),
    bootstrapToken: 'personal-library-tests-only',
  };
  const headers = { authorization: 'Bearer personal-library-tests-only' };
  let core = createCoreContext(config);
  let app = await createServerApp(core);
  try {
    const existing = core.projects.create({ name: 'Real project', slug: 'personal-library', rootPath: dataDir, sourceType: 'local' });
    const earlier = core.knowledge.create(existing.id, { type: 'note', title: '기존 개발 자료' });
    const endpoint = '/api/v1/library/personal';
    expect((await app.inject({ method: 'PUT', url: endpoint })).statusCode).toBe(401);
    expect((await app.inject({ url: endpoint, headers })).json()).toEqual({ project: null });

    const created = await app.inject({ method: 'PUT', url: endpoint, headers });
    expect(created.statusCode).toBe(200);
    const { project } = created.json();
    expect(project.id).toBe(PERSONAL_LIBRARY_PROJECT_ID);
    expect(project.slug).not.toBe(existing.slug);
    expect((await app.inject({ method: 'PUT', url: endpoint, headers })).json()).toEqual({ project });

    const notesPath = `/api/v1/projects/${project.id}/knowledge`;
    const saved = await app.inject({ method: 'POST', url: notesPath, headers, payload: { type: 'note', title: '개인 지식 보존' } });
    expect(saved.statusCode).toBe(201);
    const { item } = saved.json();
    expect(core.search.search(project.id, '개인').map((result) => result.entityId)).toContain(item.id);
    expect(core.knowledge.list(existing.id).map((entry) => entry.id)).toEqual([earlier.id]);

    for (const url of ['/api/v1/projects', '/api/v1/solar-system', '/api/v1/solar-system?view=projects']) {
      const result = await app.inject({ url, headers });
      expect(result.statusCode).toBe(200);
      expect(result.body).not.toContain(PERSONAL_LIBRARY_PROJECT_ID);
      expect(result.body).toContain(existing.id);
    }
    const projectPath = `/api/v1/projects/${project.id}`;
    expect((await app.inject({ method: 'DELETE', url: projectPath, headers })).statusCode).toBe(409);
    expect((await app.inject({ method: 'PATCH', url: projectPath, headers, payload: { rootPath: dataDir } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: projectPath + '/analyze', headers })).statusCode).toBe(400);

    await app.close();
    core.close();
    core = createCoreContext(config);
    app = await createServerApp(core);
    expect((await app.inject({ url: endpoint, headers })).json()).toEqual({ project });
    const afterRestart = await app.inject({ url: notesPath, headers });
    expect(afterRestart.json().items.map((entry: { id: string }) => entry.id)).toEqual([item.id]);
    expect(core.knowledge.getById(existing.id, earlier.id)?.title).toBe('기존 개발 자료');
  } finally {
    await app.close();
    core.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
