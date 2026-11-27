import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createCoreContext } from '@devatlas/core';
import { createDevAtlasMcpServer } from '@devatlas/mcp';
import { createServerApp } from '../src/app.js';
import { MIGRATIONS } from '../../core/src/storage/migrations.js';

const token = 'wiki-test-only-token';
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-phase1f-test-'));
  const root = path.join(dir, 'source');
  fs.mkdirSync(root);
  const file = path.join(root, 'a.ts');
  fs.writeFileSync(file, 'export const a = 1;');
  fs.writeFileSync(path.join(root, 'b.ts'), 'export const b = 1;');
  const config = { dataDir: dir, dbPath: path.join(dir, 'db'), artifactsDir: path.join(dir, 'artifacts'),
    bootstrapToken: token, authMode: 'token' as const };
  const core = createCoreContext(config);
  const project = core.projects.create({ name: 'Wiki fixture', rootPath: root, sourceType: 'local' });
  return { dir, root, file, core, project, config };
}

it('moves wiki pages safely, searches body text and resolves reverse knowledge and session links over REST and MCP', async () => {
  const { dir, root, core, project } = fixture();
  const app = await createServerApp(core);
  const server = createDevAtlasMcpServer(core);
  const client = new Client({ name: 'phase1f-test', version: '1' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(ct), server.connect(st)]);
    const headers = { authorization: `Bearer ${token}` };
    const wiki = `/api/v1/projects/${project.id}/wiki`;
    const other = core.projects.create({ name: 'Other', rootPath: dir, sourceType: 'local' });
    const foreign = core.wiki.upsertPage(other.id, { title: 'Foreign', category: 'feature', blocks: [] });
    const parent = core.wiki.upsertPage(project.id, { title: 'Parent', category: 'feature', blocks: [] });
    const session = core.sessions.create(project.id, { name: 'Wiki session' });
    const knowledge = core.knowledge.create(project.id, { type: 'decision', title: 'Decision', sessionId: session.id });
    const created = await client.callTool({ name: 'upsert_wiki_page', arguments: { project: project.id, slug: 'child',
      title: 'Child', category: 'feature', parentId: parent.id, blocks: [{ heading: '본문', blockType: 'inference',
        contentMd: `정책상세검증 [[session:${session.id}]] [[knowledge:${knowledge.id}]] [[wiki:parent]]` }] } });
    expect(created.isError).not.toBe(true);
    const details = (await app.inject({ url: wiki + '/child', headers })).json();
    expect(details.page.parentId).toBe(parent.id);
    expect(details.related.sessions[0].id).toBe(session.id);
    expect(details.related.wikiPages[0].id).toBe(parent.id);
    expect(core.links.getRelatedSummary(project.id, 'knowledge', knowledge.id).wikiPages[0].id).toBe(details.page.id);
    expect((await app.inject({ url: wiki + '?q=' + encodeURIComponent('상세검증'), headers })).json().pages.map((p: { id: string }) => p.id)).toEqual([details.page.id]);
    expect((await app.inject({ url: `/api/v1/projects/${other.id}/wiki/child`, headers })).statusCode).toBe(404);
    for (const [parentId, expectedRevision, status] of [[foreign.id, details.page.revision, 400],
      [details.page.id, details.page.revision, 400], [null, undefined, 428], [null, details.page.revision + 1, 409]]) {
      const res = await app.inject({ url: wiki, method: 'POST', headers, payload: {
        slug: 'child', title: 'Child', category: 'feature', parentId, expectedRevision,
      } });
      expect(res.statusCode).toBe(status);
    }
    const cycle = await app.inject({ url: wiki, method: 'POST', headers, payload: {
      slug: 'parent', title: 'Parent', category: 'feature', parentId: details.page.id, expectedRevision: parent.revision,
    } });
    expect(cycle.statusCode).toBe(400);
    expect(core.wiki.deletePage(project.id, parent.id)).toBe(true);
    expect(core.wiki.getPage(project.id, 'child')).toMatchObject({ parentId: null, revision: details.page.revision + 1, blocks: details.page.blocks });
    expect(fs.existsSync(root)).toBe(true);
  } finally {
    await client.close(); await server.close(); await app.close(); core.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('reports current, changed, removed and unverified evidence and confirms only an inspected published snapshot', async () => {
  const { dir, root, file, core, project, config } = fixture();
  try {
    await core.analysis.runAnalysisSync(project.id);
    const identity = { slug: 'review', title: 'Review', category: 'feature' as const };
    const initial = core.wiki.upsertPage(project.id, { ...identity, status: 'published', blocks: [
      { heading: 'AI', blockType: 'inference', provenance: 'ai_inferred', contentMd: '[[file:a.ts]]' },
      { heading: 'Writer', blockType: 'human_note', contentMd: 'keep exact' },
    ] });
    const other = core.wiki.upsertPage(project.id, { title: 'Unrelated', category: 'feature', status: 'published', blocks: [
      { heading: 'Other', blockType: 'human_note', contentMd: '[[file:b.ts]]' },
    ] });
    const ai = initial.blocks[0];
    const oldSnapshot = core.wiki.evidenceForPage(initial).snapshotId!;
    expect(core.wiki.evidenceForPage(initial).byBlock[ai.id]['file:a.ts']).toBe('current');
    fs.writeFileSync(file, 'export const a = 2;');
    await core.analysis.runAnalysisSync(project.id);
    const changed = core.wiki.getPage(project.id, initial.id)!;
    const evidence = core.wiki.evidenceForPage(changed);
    expect(evidence.byBlock[ai.id]['file:a.ts']).toBe('changed');
    expect(changed.status).toBe('needs_review');
    expect(core.wiki.getPage(project.id, other.id)).toEqual(other);
    const newBlock = { ...ai, confirmEvidence: true };
    expect(() => core.wiki.upsertPage(project.id, { ...identity, expectedRevision: changed.revision,
      expectedSnapshotId: oldSnapshot, blocks: [newBlock] })).toThrow(/snapshot conflict/);
    const reviewed = core.wiki.upsertPage(project.id, { ...identity, status: 'published',
      expectedRevision: changed.revision, expectedSnapshotId: evidence.snapshotId!, blocks: [newBlock] },
    { actor: 'external', forceProvenance: 'ai_inferred' });
    expect(reviewed.status).toBe('published');
    expect(reviewed.blocks[1]).toEqual(initial.blocks[1]);
    expect(core.wiki.evidenceForPage(reviewed).byBlock[ai.id]['file:a.ts']).toBe('current');
    fs.unlinkSync(file);
    await core.analysis.runAnalysisSync(project.id);
    const removed = core.wiki.getPage(project.id, initial.id)!;
    expect(core.wiki.evidenceForPage(removed).byBlock[ai.id]['file:a.ts']).toBe('removed');
    expect(() => core.wiki.upsertPage(project.id, { ...identity, expectedRevision: removed.revision,
      expectedSnapshotId: core.wiki.evidenceForPage(removed).snapshotId!, blocks: [newBlock] })).toThrow(/current code references/);
    const unresolved = core.wiki.upsertPage(project.id, { title: 'Unresolved', category: 'feature', status: 'published',
      blocks: [{ heading: 'Unknown', blockType: 'inference', contentMd: '[[file:not-present.ts]]' }] });
    expect(unresolved.status).toBe('needs_review');
    const emptyProject = core.projects.create({ name: 'Empty analysis', rootPath: root, sourceType: 'local' });
    const unverified = core.wiki.upsertPage(emptyProject.id, { title: 'No analysis', category: 'feature',
      blocks: [{ heading: 'Unverified', blockType: 'inference', contentMd: '[[file:b.ts]]' }] });
    expect(core.wiki.evidenceForPage(unverified).byBlock[unverified.blocks[0].id]['file:b.ts']).toBe('unverified');
    core.close();
    const reopened = createCoreContext(config);
    try { expect(reopened.wiki.getPage(project.id, initial.id)).toEqual(removed); } finally { reopened.close(); }
  } finally { core.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

it('migrates an existing v8 wiki without rewriting pages, revisions or authored blocks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-v8-fixture-'));
  const dbPath = path.join(dir, 'legacy.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
    for (const migration of MIGRATIONS.filter((m) => m.version <= 8)) {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?,?,?)').run(migration.version, migration.name, 'legacy');
    }
    db.prepare("INSERT INTO projects(id,slug,name,root_path,created_at,updated_at) VALUES('p','p','Project',?,'old','old')").run(dir);
    db.exec(`INSERT INTO wiki_pages(id,project_id,slug,title,category,created_at,updated_at,revision) VALUES ('w','p','legacy','Legacy','feature','old','old',12);
      INSERT INTO wiki_blocks(id,page_id,sort_order,block_type,heading,content_md,provenance,updated_at,created_by,updated_by)
      VALUES ('b','w',0,'human_note','Protected','Keep me','human_verified','old','dev','dev');`);
  } finally { db.close(); }
  const core = createCoreContext({ dataDir: dir, dbPath, artifactsDir: path.join(dir, 'artifacts'), bootstrapToken: token });
  try {
    expect(core.wiki.getPage('p', 'legacy')).toMatchObject({ id: 'w', parentId: null, revision: 12, createdAt: 'old',
      blocks: [{ id: 'b', contentMd: 'Keep me', createdBy: 'dev', updatedBy: 'dev' }] });
    expect(core.database.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally { core.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
