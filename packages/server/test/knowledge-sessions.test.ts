import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createCoreContext, ArtifactStore } from '@devatlas/core';
import { createServerApp } from '../src/app.js';
import { MIGRATIONS } from '../../core/src/storage/migrations.js';
const dirs:string[]=[];
afterEach(()=>{for(const d of dirs.splice(0))fs.rmSync(d,{recursive:true,force:true});});
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devatlas-1d-'));dirs.push(dir);
 const root=path.join(dir,'repo');fs.mkdirSync(root);fs.writeFileSync(path.join(root,'a.ts'),'export const value=1;');
 const config={dataDir:dir,dbPath:path.join(dir,'data.db'),artifactsDir:path.join(dir,'artifacts'),bootstrapToken:'session-tests-only'};
 const core=createCoreContext(config);const p=core.projects.create({name:'Session fixture',rootPath:root,sourceType:'local'});
 return{core,p,dir,root,config};
}
describe('work sessions and preserved knowledge',()=>{
 it('creates, renames, moves, detaches, closes and deletes sessions without deleting legacy materials or attachments',()=>{
  const{core,p}=fixture();try{
   const a=core.sessions.create(p.id,{name:'First',description:'작업 계획'}),b=core.sessions.create(p.id,{name:'Second'});
   const legacy=core.knowledge.create(p.id,{type:'session',title:'Legacy session note'});
   let item=core.knowledge.create(p.id,{type:'ai_result',title:'한글 결과',sessionId:a.id,execution:{author:'test author',tool:'MCP client',model:'test-model',gitCommit:'abc123',tests:[{name:'unit',status:'PASS'}]}});
   item=core.knowledge.attachArtifact(p.id,item.id,'test.txt',Buffer.from('보존'))!;
   const original={id:item.id,createdAt:item.createdAt,sourceTool:item.sourceTool,artifacts:item.artifacts,execution:item.execution};
   expect(core.sessions.get(p.id,a.id)?.itemCount).toBe(1);
   item=core.knowledge.update(p.id,item.id,{expectedRevision:item.revision,sessionId:b.id})!;
   expect(core.sessions.get(p.id,a.id)?.itemCount).toBe(0);expect(core.sessions.get(p.id,b.id)?.itemCount).toBe(1);
   item=core.knowledge.update(p.id,item.id,{expectedRevision:item.revision,sessionId:null})!;expect(item.sessionId).toBeNull();
   item=core.knowledge.update(p.id,item.id,{expectedRevision:item.revision,sessionId:a.id})!;
   const closed=core.sessions.update(p.id,a.id,{expectedRevision:a.revision,status:'closed',name:'Closed first'})!;
   expect(core.sessions.list(p.id,'closed')).toMatchObject([{id:a.id,name:'Closed first'}]);
   expect(core.knowledge.getById(p.id,item.id)?.sessionId).toBe(a.id);
   core.sessions.delete(p.id,a.id,closed.revision);
   const after=core.knowledge.getById(p.id,item.id)!;expect(after).toMatchObject({...original,sessionId:null});
   expect(core.knowledge.readArtifact(p.id,item.id,item.artifacts[0].relativePath)?.data.toString()).toBe('보존');
   expect(core.knowledge.getById(p.id,legacy.id)?.type).toBe('session');
   expect(core.search.search(p.id,'한글').some(r=>r.entityId===item.id)).toBe(true);
  }finally{core.close();}
 });
 it('rejects cross-project membership at both service and SQL boundaries and keeps failed updates atomic',()=>{
  const{core,p,root}=fixture();try{
   fs.mkdirSync(root+'2');const other=core.projects.create({name:'Other',rootPath:root+'2',sourceType:'local'});
   const foreign=core.sessions.create(other.id,{name:'Foreign'}),item=core.knowledge.create(p.id,{type:'note',title:'original'});
   expect(()=>core.knowledge.create(p.id,{type:'note',title:'must-not-index',sessionId:foreign.id})).toThrow(/same project/);
   expect(()=>core.knowledge.update(p.id,item.id,{expectedRevision:item.revision,title:'must-not-index',sessionId:foreign.id})).toThrow();
   expect(()=>core.database.db.prepare('UPDATE knowledge_items SET session_id=? WHERE id=?').run(foreign.id,item.id)).toThrow(/same project/);
   expect(core.knowledge.getById(p.id,item.id)).toEqual(item);expect(core.search.search(p.id,'must-not-index')).toEqual([]);
   expect(core.sessions.get(p.id,foreign.id)).toBeNull();
  }finally{core.close();}
 });
 it('returns explicit revision errors for stale knowledge and session writers, including attachment changes',async()=>{
  const{core,p}=fixture();const app=await createServerApp(core);const headers={authorization:'Bearer session-tests-only'};const base=`/api/v1/projects/${p.id}`;
  try{
   const item=core.knowledge.create(p.id,{type:'note',title:'old'});
   const edit=(title:string,rev?:number)=>app.inject({method:'PATCH',url:base+'/knowledge/'+item.id,headers,payload:{title,expectedRevision:rev}});
   expect((await edit('missing revision')).statusCode).toBe(428);
   expect((await edit('winner',item.revision)).statusCode).toBe(200);
   expect((await edit('stale',item.revision)).statusCode).toBe(409);expect(core.knowledge.getById(p.id,item.id)?.title).toBe('winner');
   const beforeAttach=core.knowledge.getById(p.id,item.id)!;core.knowledge.attachArtifact(p.id,item.id,'test.txt',Buffer.from('test'));
   expect((await edit('outdated after append',beforeAttach.revision)).statusCode).toBe(409);
   const session=core.sessions.create(p.id,{name:'First'});
   expect((await app.inject({method:'PATCH',url:base+'/sessions/'+session.id,headers,payload:{expectedRevision:session.revision,name:'winner'}})).statusCode).toBe(200);
   expect((await app.inject({method:'PATCH',url:base+'/sessions/'+session.id,headers,payload:{expectedRevision:session.revision,name:'stale'}})).statusCode).toBe(409);
   expect((await app.inject({method:'DELETE',url:base+'/sessions/'+session.id+'?expectedRevision='+session.revision,headers})).statusCode).toBe(409);
  }finally{await app.close();core.close();}
 });
 it('upgrades v7 while preserving legacy IDs, dates, authorship, attachments, wiki blocks, link origins and FTS',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devatlas-v7-'));dirs.push(dir);const dbPath=path.join(dir,'old.db');const db=new DatabaseSync(dbPath);
  db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT)');
  for(const m of MIGRATIONS.filter(m=>m.version<=7)){db.exec(m.sql);db.prepare('INSERT INTO schema_migrations VALUES(?,?,?)').run(m.version,m.name,'old');}
  const now='2026-01-02T03:04:05.000Z';const artifactsDir=path.join(dir,'artifacts');const store=new ArtifactStore(artifactsDir);const artifact=store.saveArtifact('p','old.txt',Buffer.from('old preserved'),'text/plain');
  db.prepare(`INSERT INTO projects(id,slug,name,root_path,created_at,updated_at) VALUES('p','p','p',?,?,?)`).run(dir,now,now);
  db.prepare(`INSERT INTO knowledge_items(id,project_id,type,title,source_tool,artifacts_json,created_at,updated_at) VALUES('old','p','session','기존 세션 자료','old-MCP',?,?,?)`).run(JSON.stringify([artifact]),now,now);
  db.prepare(`INSERT INTO wiki_pages(id,project_id,slug,category,title,revision,created_at,updated_at) VALUES('w','p','old','feature','old wiki',8,?,?)`).run(now,now);
  db.prepare(`INSERT INTO wiki_blocks(id,page_id,sort_order,block_type,heading,content_md,provenance,created_by,updated_by,updated_at) VALUES('b','w',3,'human_note','old','preserved','human_verified','author','author',?)`).run(now);
  db.prepare(`INSERT INTO entity_links(id,project_id,source_type,source_id,target_type,target_id,relation,created_by,created_at,status) VALUES('l','p','wiki_page','w','knowledge','old','references','author',?,'active')`).run(now);
  for(const origin of ['manual','inline'])db.prepare('INSERT INTO entity_link_origins VALUES(?,?)').run('l',origin);
  db.prepare("INSERT INTO fts_search VALUES('p','knowledge','old','기존 세션 자료','preserved','session')").run();
  const tables=['wiki_pages','wiki_blocks','entity_links','entity_link_origins','fts_search'];const before=Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]));db.close();
  const core=createCoreContext({dataDir:dir,dbPath,artifactsDir,bootstrapToken:'upgrade-test-only'});try{
   for (const table of tables) {
     const expected = table === 'wiki_pages' ? before[table].map((page) => ({ ...page, parent_id: null })) : before[table];
     expect(core.database.db.prepare('SELECT * FROM ' + table).all()).toEqual(expected);
   }
   expect(core.knowledge.getById('p','old')).toMatchObject({id:'old',type:'session',createdAt:now,sourceTool:'old-MCP',sessionId:null,revision:1,execution:{},artifacts:[artifact]});
   expect(core.knowledge.readArtifact('p','old',artifact.relativePath)?.data.toString()).toBe('old preserved');expect(core.sessions.list('p')).toEqual([]);
  }finally{core.close();}
 });
 it('persists membership, metadata and related entities across restart and unlinks only the deleted session',()=>{
  const f=fixture();let core=f.core;try{
   const session=core.sessions.create(f.p.id,{name:'Persistent'}),item=core.knowledge.create(f.p.id,{type:'experiment',title:'Saved',sessionId:session.id,execution:{tool:'Client A'}});
   const other=core.knowledge.create(f.p.id,{type:'note',title:'Other'});
   const link=core.links.createLink(f.p.id,{sourceType:'knowledge',sourceId:item.id,targetType:'knowledge',targetId:other.id});
   core.links.createLink(f.p.id,{sourceType:'work_session',sourceId:session.id,targetType:'knowledge',targetId:item.id});
   core.close();core=createCoreContext(f.config);
   expect(core.sessions.get(f.p.id,session.id)).toMatchObject({name:'Persistent',itemCount:1});expect(core.knowledge.getById(f.p.id,item.id)).toEqual(item);
   core.sessions.delete(f.p.id,session.id,session.revision);
   expect(core.links.listLinksForEntity(f.p.id,'knowledge',item.id).outgoing).toMatchObject([{id:link.id}]);
   expect(core.knowledge.getById(f.p.id,item.id)?.sessionId).toBeNull();
  }finally{core.close();}
 });
});
