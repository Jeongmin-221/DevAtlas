import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createCoreContext } from '@devatlas/core';
import { createDevAtlasMcpServer } from '@devatlas/mcp';
import { MIGRATIONS } from '../../core/src/storage/migrations.js';
import { createServerApp } from '../src/app.js';
import type { WikiBlock, WikiBlockInput } from '@devatlas/shared';

const dirs: string[] = [];
const token = 'phase1c-isolated-test-admin';
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-c1-')); dirs.push(dir);
  const projectRoot = path.join(dir, 'repos/sample'); fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'a.ts'), 'export function run() { return 1; }');
  const dataDir = path.join(dir, 'data');
  const config = { dataDir, dbPath: path.join(dataDir, 'devatlas.db'), artifactsDir: path.join(dataDir, 'projects'),
    projectsBaseDir: path.join(dir, 'repos'), bootstrapToken: token, authMode: 'token' as const };
  const core = createCoreContext(config);
  const project = core.projects.create({ name: 'Sample', rootPath: projectRoot, sourceType: 'local' });
  return { core, project, projectRoot, dir, config };
}
const input = (b: WikiBlock): WikiBlockInput => ({ id: b.id, blockType: b.blockType, heading: b.heading,
  contentMd: b.contentMd, provenance: b.provenance, confidence: b.confidence, sourceKeys: b.sourceKeys });
const human = (heading: string): WikiBlockInput => ({ blockType: 'human_note', heading, contentMd: heading,
  provenance: 'human_verified', confidence: null, sourceKeys: ['file:a.ts'] });

describe('Phase 1C-1 wiki preservation and security', () => {
  it('preserves mixed blocks verbatim, checks revisions, explicitly deletes and restarts safely', async () => {
    const { core, project, config } = setup();
    await core.analysis.runAnalysisSync(project.id);
    let page = core.wiki.upsertPage(project.id, { slug: 'overview', title: 'ignored legacy title', category: 'overview',
      blocks: [human('first'), { ...human('AI'), provenance: 'ai_inferred' }, human('second')] });
    const untouched = page.blocks.filter(b => b.heading !== 'first');
    const first = page.blocks.find(b => b.heading === 'first')!;
    const revision = page.revision;
    page = core.wiki.upsertPage(project.id, { slug: 'overview', category: 'overview', title: page.title,
      expectedRevision: revision, blocks: [{ ...input(first), contentMd: 'one edited block' }] });
    expect(page.blocks.filter(b => b.id !== first.id)).toEqual(untouched);
    expect(page.blocks.find(b => b.id === first.id)?.createdBy).toBe(first.createdBy);
    expect(() => core.wiki.upsertPage(project.id, { slug: 'overview', category: 'overview', title: 'stale',
      expectedRevision: revision, blocks: [{ ...input(first), contentMd: 'stale write' }] })).toThrow(/revision conflict/);
    expect(() => core.wiki.upsertPage(project.id, { slug: 'overview', category: 'overview', title: page.title,
      blocks: [{ ...input(first), contentMd: 'unversioned write' }] })).toThrow(/expectedRevision/);
    page = core.wiki.upsertPage(project.id, { slug: 'overview', category: 'overview', title: page.title,
      expectedRevision: page.revision, operation: 'delete_blocks', deleteBlockIds: [first.id], blocks: [] });
    expect(page.blocks.some(b => b.id === first.id)).toBe(false);
    expect(page.blocks).toEqual(untouched);
    await core.analysis.runAnalysisSync(project.id);
    const before = core.wiki.getPage(project.id, 'overview')!;
    expect(before.blocks.filter(b => b.provenance !== 'static_analysis')).toEqual(untouched.filter(b => b.provenance !== 'static_analysis'));
    core.close();
    const reopened = createCoreContext(config);
    expect(reopened.wiki.getPage(project.id, 'overview')).toEqual(before);
    reopened.close();
  });

  it('unifies REST/MCP merges and reports stale writers while protecting user/fact blocks', async () => {
    const { core, project } = setup(); await core.analysis.runAnalysisSync(project.id);
    const page = core.wiki.upsertPage(project.id, { slug: 'overview', title: 'Sample', category: 'overview', blocks: [human('user')] });
    const app = await createServerApp(core);
    const server = createDevAtlasMcpServer(core, { actor: 'mcp:test', principal: core.auth.verifyToken(token) });
    const [ct, st] = InMemoryTransport.createLinkedPair(); const client = new Client({ name: 'c1', version: '1' });
    try {
      await Promise.all([server.connect(st), client.connect(ct)]);
      const updated = await client.callTool({ name: 'upsert_wiki_page', arguments: { project: project.slug, slug: 'overview',
        title: 'AI title', category: 'overview', blocks: [{ ...human('new AI'), provenance: 'ai_inferred' }] } });
      expect(updated.isError).not.toBe(true);
      let current = core.wiki.getPage(project.id, 'overview')!;
      expect(current.blocks.some(b => b.heading === 'user')).toBe(true);
      expect(current.blocks.some(b => b.provenance === 'static_analysis')).toBe(true);
      const user = current.blocks.find(b => b.heading === 'user')!;
      const denied = await client.callTool({ name: 'upsert_wiki_page', arguments: { project: project.slug, slug: 'overview',
        category: 'overview', title: current.title, expectedRevision: current.revision,
        blocks: [{ ...input(user), contentMd: 'AI overwrite attempt' }] } });
      expect(denied.isError).toBe(true);
      const conflict = await app.inject({ method: 'POST', url: `/api/v1/projects/${project.slug}/wiki`,
        headers: { authorization: `Bearer ${token}` }, payload: { slug: 'overview', category: 'overview', title: 'stale',
          expectedRevision: page.revision, blocks: [input(user)] } });
      expect(conflict.statusCode).toBe(409);
      current = core.wiki.upsertPage(project.id, { slug: 'overview', category: 'overview', title: current.title,
        expectedRevision: current.revision, operation: 'replace', blocks: [human('explicit replacement')] });
      expect(current.blocks.map(b => b.heading)).toContain('explicit replacement');
      expect(current.blocks.some(b => b.provenance === 'static_analysis')).toBe(true);
      expect(current.blocks.some(b => b.heading === 'user')).toBe(false);
    } finally { await client.close(); await server.close(); await app.close(); core.close(); }
  });

  it('rolls back wiki rows, revisions, search and links on indexing/link failures', async () => {
    const { core, project } = setup(); await core.analysis.runAnalysisSync(project.id);
    const before = core.wiki.getPage(project.id, 'overview')!;
    const searchBefore = core.database.db.prepare('SELECT * FROM fts_search ORDER BY entity_id').all();
    const original = core.links.syncCodeEvidence;
    core.links.syncCodeEvidence = () => { throw new Error('injected link failure'); };
    expect(() => core.wiki.upsertPage(project.id, { slug: 'overview', category: 'overview', title: before.title,
      expectedRevision: before.revision, blocks: [human('must roll back')] })).toThrow(/injected/);
    core.links.syncCodeEvidence = original;
    expect(core.wiki.getPage(project.id, 'overview')).toEqual(before);
    expect(core.database.db.prepare('SELECT * FROM fts_search ORDER BY entity_id').all()).toEqual(searchBefore);
    core.close();
  });

  it('migrates version-4 wiki data without replacing IDs, ordering, hashes, or content', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-c1-upgrade-')); dirs.push(dir);
    const dbPath = path.join(dir, 'old.db'); const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT)');
    for (const m of MIGRATIONS.filter(m => m.version <= 4)) { db.exec(m.sql); db.prepare('INSERT INTO schema_migrations VALUES (?,?,?)').run(m.version,m.name,'old'); }
    db.exec(`INSERT INTO projects(id,slug,name,root_path,created_at,updated_at) VALUES('p','p','p','${dir}','old','old');
      INSERT INTO wiki_pages(id,project_id,slug,category,title,created_at,updated_at) VALUES('w','p','old','feature','Old','old','old');
      INSERT INTO wiki_blocks(id,page_id,sort_order,block_type,heading,content_md,provenance,source_hashes_json,updated_at)
      VALUES('b','w',7,'human_note','Original','preserve me','human_verified','{"file:a.ts":"oldhash"}','old');`);
    db.close();
    const core = createCoreContext({ dataDir: dir, dbPath, artifactsDir: path.join(dir,'artifacts'), bootstrapToken: token });
    const page = core.wiki.getPage('p','old')!;
    expect(page.revision).toBe(1);
    expect(page.blocks[0]).toMatchObject({ id:'b',sortOrder:7,contentMd:'preserve me',sourceHashes:{'file:a.ts':'oldhash'},createdBy:'legacy',updatedAt:'old' });
    core.close();
  });

  it('blocks sensitive previews for all scopes including encodings, real paths and symlinks', async () => {
    const { core, project, projectRoot, dir } = setup(); const app = await createServerApp(core);
    fs.writeFileSync(path.join(projectRoot,'.env'),'DUMMY_ONLY');
    fs.mkdirSync(path.join(projectRoot,'.git')); fs.writeFileSync(path.join(projectRoot,'.git/config'),'DUMMY_ONLY');
    fs.writeFileSync(path.join(projectRoot,'id_rsa'),'DUMMY_ONLY');
    fs.writeFileSync(path.join(projectRoot,'.npmrc'),'DUMMY_ONLY');
    fs.symlinkSync(path.join(projectRoot,'.env'),path.join(projectRoot,'alias.ts'));
    fs.writeFileSync(path.join(dir,'outside.ts'),'OUTSIDE_DUMMY');
    fs.symlinkSync(path.join(dir,'outside.ts'),path.join(projectRoot,'outside.ts'));
    const tokens=[token,core.auth.createToken('reader',['read']).token,core.auth.createToken('writer',['write']).token];
    try {
      for (const t of tokens) for (const name of ['.env','id_rsa','.npmrc','.git/config','alias.ts','outside.ts','../outside.ts']) {
        const response=await app.inject({method:'GET',url:`/api/v1/projects/${project.slug}/files/preview?path=${encodeURIComponent(name)}`,headers:{authorization:`Bearer ${t}`}});
        expect(response.statusCode,name).toBe(403);expect(response.body).not.toContain('DUMMY_ONLY');expect(response.body).not.toContain('OUTSIDE_DUMMY');
      }
      const encoded=await app.inject({method:'GET',url:`/api/v1/projects/${project.slug}/files/preview?path=%2eenv`,headers:{authorization:`Bearer ${token}`}});
      expect(encoded.statusCode).toBe(403);
      const ok=await app.inject({method:'GET',url:`/api/v1/projects/${project.slug}/files/preview?path=a.ts`,headers:{authorization:`Bearer ${token}`}});
      expect(ok.statusCode).toBe(200);expect(ok.json().content).toContain('function run');
      fs.symlinkSync(dir,path.join(dir,'repos/escape'));
      expect(()=>core.projects.create({name:'escape',rootPath:path.join(dir,'repos/escape'),sourceType:'local'})).toThrow(/denied/);
    } finally { await app.close();core.close(); }
  });

  it('downloads HTML/SVG with safe headers without trusting MIME or filename', async () => {
    const {core,project}=setup();const app=await createServerApp(core);
    const item=core.knowledge.create(project.id,{type:'note',title:'attachments'});
    try {
      for(const mime of ['text/html','image/svg+xml','text/plain']){
        const bytes=Buffer.from('<script>window.harmlessTest=true</script>');
        const attached=core.knowledge.attachArtifact(project.id,item.id,'../bad"\r\nname.html',bytes,mime)!;
        const art=attached.artifacts.at(-1)!;
        const response=await app.inject({method:'GET',url:`/api/v1/projects/${project.slug}/knowledge/${item.id}/artifacts/${art.relativePath}`,headers:{authorization:`Bearer ${token}`}});
        expect(response.statusCode).toBe(200);expect(response.rawPayload).toEqual(bytes);
        expect(response.headers['content-type']).toBe('application/octet-stream');
        expect(response.headers['content-disposition']).toMatch(/^attachment;/);
        expect(response.headers['content-disposition']).not.toMatch(/[\r\n]/);
        expect(response.headers['x-content-type-options']).toBe('nosniff');
        expect(response.headers['content-security-policy']).toContain('sandbox');
      }
    }finally{await app.close();core.close();}
  });
});
