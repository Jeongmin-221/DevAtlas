import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCoreContext } from '@devatlas/core';
import { expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';

it('persists custom main-library floor and study names across server restarts', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'devatlas-library-layout-'));
  const config = {
    dataDir,
    dbPath: path.join(dataDir, 'devatlas.db'),
    artifactsDir: path.join(dataDir, 'artifacts'),
    bootstrapToken: 'library-layout-tests-only',
  };
  const headers = { authorization: 'Bearer library-layout-tests-only' };
  let core = createCoreContext(config);
  let app = await createServerApp(core);
  try {
    const endpoint = '/api/v1/library/layout';
    expect((await app.inject({ method: 'PUT', url: endpoint, payload: { floors: {}, wings: {} } })).statusCode).toBe(401);

    const initial = await app.inject({ url: endpoint, headers });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({ labels: { floors: {}, wings: {}, customWings: [], updatedAt: null } });

    const invalid = await app.inject({
      method: 'PUT',
      url: endpoint,
      headers,
      payload: { floors: { '0': { code: '0F' } }, wings: {} },
    });
    expect(invalid.statusCode).toBe(400);

    const updated = await app.inject({
      method: 'PUT',
      url: endpoint,
      headers,
      payload: {
        floors: {
          '1': { code: ' 1층 ', title: ' 아이디어 창고 ' },
          '2': { title: '아키텍처 연구실' },
        },
        wings: {
          '1f-overview': ' 핵심 개요 서재 ',
          '2f-decisions': '결정 아카이브',
        },
        customWings: [
          { id: 'custom-4f-os', floorNumber: 4, label: ' 운영체제 ', color: '#6d9dc5' },
        ],
      },
    });
    expect(updated.statusCode).toBe(200);
    const body = updated.json();
    expect(body.labels.floors).toEqual({
      '1': { code: '1층', title: '아이디어 창고' },
      '2': { title: '아키텍처 연구실' },
    });
    expect(body.labels.wings).toEqual({
      '1f-overview': '핵심 개요 서재',
      '2f-decisions': '결정 아카이브',
    });
    expect(body.labels.customWings).toEqual([
      { id: 'custom-4f-os', floorNumber: 4, label: '운영체제', color: '#6d9dc5' },
    ]);
    expect(typeof body.labels.updatedAt).toBe('string');

    // Restart server and verify persistence
    await app.close();
    core.close();
    core = createCoreContext(config);
    app = await createServerApp(core);

    const afterRestart = await app.inject({ url: endpoint, headers });
    expect(afterRestart.statusCode).toBe(200);
    expect(afterRestart.json()).toEqual(body);

    // Reset back to defaults
    const reset = await app.inject({
      method: 'PUT',
      url: endpoint,
      headers,
      payload: { floors: {}, wings: {} },
    });
    expect(reset.statusCode).toBe(200);
    expect(reset.json().labels.floors).toEqual({});
    expect(reset.json().labels.wings).toEqual({});
  } finally {
    await app.close();
    core.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

it('attaches, downloads, and deletes arbitrary non-markdown files on personal library knowledge items', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'devatlas-library-files-'));
  const config = {
    dataDir,
    dbPath: path.join(dataDir, 'devatlas.db'),
    artifactsDir: path.join(dataDir, 'artifacts'),
    bootstrapToken: 'library-files-tests-only',
  };
  const headers = { authorization: 'Bearer library-files-tests-only' };
  const core = createCoreContext(config);
  const app = await createServerApp(core);
  try {
    const personal = await app.inject({ method: 'PUT', url: '/api/v1/library/personal', headers });
    expect(personal.statusCode).toBe(200);

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/projects/personal-library/knowledge',
      headers,
      payload: {
        type: 'document',
        title: '랜덤포레스트 강의 PDF',
        summary: '',
        contentMd: '',
        tags: ['학교', '랜덤포레스트'],
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().item.id as string;

    const samplePdf = Buffer.from('%PDF-1.4\n%sample binary content\n%%EOF\n', 'utf-8');
    const attached = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/personal-library/knowledge/${id}/artifacts`,
      headers,
      payload: {
        fileName: '랜덤포레스트_실습.pdf',
        contentBase64: samplePdf.toString('base64'),
        mimeType: 'application/pdf',
      },
    });
    expect(attached.statusCode).toBe(201);
    const artifacts = attached.json().item.artifacts;
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0].name).toBe('랜덤포레스트_실습.pdf');
    const relPath = artifacts[0].relativePath as string;

    const downloaded = await app.inject({
      url: `/api/v1/projects/personal-library/knowledge/${id}/artifacts/${encodeURIComponent(relPath)}`,
      headers,
    });
    expect(downloaded.statusCode).toBe(200);
    expect(Buffer.compare(downloaded.rawPayload, samplePdf)).toBe(0);
    expect(downloaded.headers['content-disposition']).toContain(encodeURIComponent('랜덤포레스트_실습.pdf'));

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/projects/personal-library/knowledge/${id}/artifacts/${encodeURIComponent(relPath)}`,
      headers,
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().item.artifacts).toHaveLength(0);

    const missing = await app.inject({
      url: `/api/v1/projects/personal-library/knowledge/${id}/artifacts/${encodeURIComponent(relPath)}`,
      headers,
    });
    expect(missing.statusCode).toBe(404);
  } finally {
    await app.close();
    core.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
