import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {afterEach,describe,expect,it}from 'vitest';
import {createCoreContext}from '@devatlas/core';import{createServerApp}from '../src/app.js';
const dirs:string[]=[];afterEach(()=>{for(const d of dirs.splice(0))fs.rmSync(d,{recursive:true,force:true});});
function setup(){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devatlas-search-'));dirs.push(dir);const core=createCoreContext({dataDir:dir,dbPath:path.join(dir,'db'),artifactsDir:path.join(dir,'artifacts'),bootstrapToken:'search-tests-only'});const p=core.projects.create({name:'한글 프로젝트',rootPath:dir,sourceType:'local'});return{core,p};}
describe('combined material queries',()=>{
 it('combines project/session/type/exact tags/dates before limit and enriches FTS and Korean substring results',()=>{
  const{core,p}=setup();try{
   const session=core.sessions.create(p.id,{name:'코드 이해 세션'});
   for(let i=0;i<110;i++)core.knowledge.create(p.id,{type:'note',title:'alpha noise '+i});
   const item=core.knowledge.create(p.id,{type:'ai_result',title:'alpha 결과',contentMd:'코드베이스 이해하기 beta',sessionId:session.id,tags:['결과','100%_literal']});
   core.database.db.prepare('UPDATE knowledge_items SET created_at=?,updated_at=? WHERE id=?').run('2026-01-10T12:00:00.000Z','2026-02-10T12:00:00.000Z',item.id);
   const filter={sessionId:session.id,type:'ai_result' as const,tags:['결과','100%_literal'],from:'2026-01-10',to:'2026-01-10',dateField:'createdAt' as const,limit:1};
   expect(core.knowledge.list(p.id,{...filter,query:'이해'}).map(k=>k.id)).toEqual([item.id]);
   const english=core.search.search(p.id,'alpha',{limit:1,knowledgeFilter:filter});
   expect(english).toMatchObject([{entityId:item.id,projectName:p.name,sessionId:session.id,sessionName:session.name,knowledgeType:'ai_result'}]);
   expect(core.search.search(p.id,'이해',{knowledgeFilter:filter}).map(k=>k.entityId)).toEqual([item.id]);
   expect(core.knowledge.list(p.id,{...filter,tag:'100%'})).toEqual([]);
   expect(core.knowledge.list(p.id,{...filter,dateField:'updatedAt'})).toEqual([]);
   expect(core.knowledge.list(p.id,{sessionId:null}).some(k=>k.id===item.id)).toBe(false);
  }finally{core.close();}
 });
 it('supports FTS multi-word terms, literal substring wildcards, date ordering and pagination',()=>{
  const{core,p}=setup();try{
   const a=core.knowledge.create(p.id,{type:'note',title:'alpha',contentMd:'beta 100%_done'}),b=core.knowledge.create(p.id,{type:'experiment',title:'bravo'});
   core.database.db.prepare('UPDATE knowledge_items SET created_at=? WHERE id=?').run('2020-01-01T00:00:00.000Z',a.id);
   expect(core.knowledge.list(p.id,{query:'alpha beta'}).map(k=>k.id)).toEqual([a.id]);
   expect(core.knowledge.list(p.id,{query:'%_'}).map(k=>k.id)).toEqual([a.id]);
   expect(core.knowledge.list(p.id,{sortBy:'createdAt',sortOrder:'asc',limit:1,offset:0})[0].id).toBe(a.id);
   expect(core.knowledge.list(p.id,{sortBy:'createdAt',sortOrder:'asc',limit:1,offset:1})[0].id).toBe(b.id);
   const updated=core.knowledge.update(p.id,a.id,{expectedRevision:a.revision,contentMd:'gamma'} )!;
   expect(core.search.search(p.id,'beta')).toEqual([]);expect(core.knowledge.list(p.id,{query:'gamma'})[0].id).toBe(updated.id);
  }finally{core.close();}
 });
 it('validates REST filters and keeps results inside the requested project',async()=>{
  const{core,p}=setup();const app=await createServerApp(core);const headers={authorization:'Bearer search-tests-only'};try{
   const foreign=core.projects.create({name:'Other',rootPath:os.tmpdir(),sourceType:'local'});
   const s=core.sessions.create(foreign.id,{name:'Foreign'});core.knowledge.create(foreign.id,{type:'note',title:'foreign result',sessionId:s.id});
   for(const qs of ['type=invalid','from=not-a-date','from=2026-02-01&to=2026-01-01','sortBy=title%3BDROP%20TABLE%20projects','limit=NaN'])expect((await app.inject({url:`/api/v1/projects/${p.id}/knowledge?${qs}`,headers})).statusCode).toBe(400);
   const result=await app.inject({url:`/api/v1/projects/${p.id}/knowledge?sessionId=${s.id}&q=foreign`,headers});expect(result.json().items).toEqual([]);
   expect((await app.inject({url:`/api/v1/projects/${p.id}/search?q=foreign&sessionId=${s.id}`,headers})).json().results).toEqual([]);
   expect((await app.inject({url:`/api/v1/projects/${p.id}/search?q=x&from=bad`,headers})).statusCode).toBe(400);
  }finally{await app.close();core.close();}
 });
});
