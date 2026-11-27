import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createCoreContext, type CoreContext } from '../src/index.js';
import { MIGRATIONS } from '../src/storage/migrations.js';
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))fs.rmSync(dir,{recursive:true,force:true});});
function setup(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devatlas-c3-'));dirs.push(dir);
 const root=path.join(dir,'repo');fs.mkdirSync(root);fs.writeFileSync(path.join(root,'a.ts'),'export function recur(n:number):number{return n?recur(n-1):0;}');
 const dataDir=path.join(dir,'data');const config={dataDir,dbPath:path.join(dataDir,'devatlas.db'),artifactsDir:path.join(dataDir,'projects'),bootstrapToken:'test-only'};
 const core=createCoreContext(config);const project=core.projects.create({name:'Fixture',rootPath:root,sourceType:'local'});
 return{dir,root,core,project,config};
}
function links(core:CoreContext,p:string,id:string){return core.links.listLinksForEntity(p,'knowledge',id).outgoing;}
describe('Phase 1C-3 link integrity and recursive graph data',()=>{
 it('reconciles inline links while preserving the same manually owned link and its ID',()=>{
  const{core,project}=setup();try{
   const target=core.knowledge.create(project.id,{type:'note',title:'target'});
   const source=core.knowledge.create(project.id,{type:'note',title:'source',contentMd:`[[knowledge:${target.id}]]`});
   const automatic=links(core,project.id,source.id)[0];expect(automatic.origins).toEqual(['inline']);
   core.knowledge.update(project.id,source.id,{expectedRevision:core.knowledge.getById(project.id,source.id)!.revision,contentMd:'removed'});expect(links(core,project.id,source.id)).toEqual([]);
   core.knowledge.update(project.id,source.id,{expectedRevision:core.knowledge.getById(project.id,source.id)!.revision,contentMd:`[[knowledge:${target.id}]]`});
   const manual=core.links.createLink(project.id,{sourceType:'knowledge',sourceId:source.id,targetType:'knowledge',targetId:target.id});
   expect(manual.origins).toEqual(['inline','manual']);
   core.knowledge.update(project.id,source.id,{expectedRevision:core.knowledge.getById(project.id,source.id)!.revision,contentMd:''});expect(links(core,project.id,source.id)).toMatchObject([{id:manual.id,origins:['manual']}]);
   core.knowledge.delete(project.id,target.id);expect(links(core,project.id,source.id)).toEqual([]);expect(core.knowledge.getById(project.id,source.id)).not.toBeNull();
  }finally{core.close();}
 });
 it('rejects missing and cross-project endpoints and rolls back knowledge/search writes',()=>{
  const{core,project,root}=setup();try{
   fs.mkdirSync(root+'-other');const other=core.projects.create({name:'Other',rootPath:root+'-other',sourceType:'local'});
   const src=core.knowledge.create(project.id,{type:'note',title:'source'});
   const dst=core.knowledge.create(other.id,{type:'note',title:'target'});
   for(const id of ['missing',dst.id])expect(()=>core.links.createLink(project.id,{sourceType:'knowledge',sourceId:src.id,targetType:'knowledge',targetId:id})).toThrow(/same project/);
   expect(()=>core.knowledge.create(project.id,{type:'note',title:'rollback-marker',linkedRefs:[{targetType:'knowledge',targetId:dst.id}]})).toThrow();
   expect(core.search.search(project.id,'rollback-marker')).toEqual([]);
   expect(core.database.db.prepare("SELECT id FROM knowledge_items WHERE title='rollback-marker'").get()).toBeUndefined();
   core.knowledge.update(project.id,src.id,{expectedRevision:core.knowledge.getById(project.id,src.id)!.revision,contentMd:'[[knowledge:missing]]'});expect(links(core,project.id,src.id)).toEqual([]);
  }finally{core.close();}
 });
 it('reconciles wiki blocks as a whole and keeps stale code evidence through reanalysis and restart',async()=>{
  const f=setup();let core=f.core;try{
   await core.analysis.runAnalysisSync(f.project.id);
   const note=core.knowledge.create(f.project.id,{type:'note',title:'related'});
   const page=core.wiki.upsertPage(f.project.id,{slug:'manual',title:'manual',category:'feature',blocks:[{heading:'user',contentMd:`[[knowledge:${note.id}]] [[file:a.ts]]`,blockType:'human_note',provenance:'human_verified',sourceKeys:['file:a.ts']}]});
   const fact=core.wiki.getPage(f.project.id,'overview')!;
   core.wiki.upsertPage(f.project.id,{slug:'overview',title:fact.title,category:fact.category,blocks:[{heading:'user reference',contentMd:`[[knowledge:${note.id}]]`,blockType:'human_note',provenance:'human_verified'}]});
   await core.analysis.runAnalysisSync(f.project.id);
   expect(core.links.listLinksForEntity(f.project.id,'wiki_page',fact.id).outgoing.some(l=>l.targetId===note.id)).toBe(true);
   const stable=core.wiki.getPage(f.project.id,page.id)!;
   fs.unlinkSync(path.join(f.root,'a.ts'));fs.writeFileSync(path.join(f.root,'b.ts'),'export const replacement = 1;');
   await core.analysis.runAnalysisSync(f.project.id);
   const after=core.wiki.getPage(f.project.id,page.id)!;expect(after.blocks[0].contentMd).toBe(stable.blocks[0].contentMd);expect(after.blocks[0].isStale).toBe(true);
   const evidence=core.links.listLinksForEntity(f.project.id,'wiki_page',page.id).outgoing.find(l=>l.targetId==='file:a.ts')!;
   expect(evidence.status).toBe('missing');expect(evidence.origins).toEqual(['evidence','inline']);
   core.close();core=createCoreContext(f.config);
   expect(core.links.listLinksForEntity(f.project.id,'wiki_page',page.id).outgoing.find(l=>l.id===evidence.id)?.status).toBe('missing');
   fs.writeFileSync(path.join(f.root,'a.ts'),'export const restored = 1;');await core.analysis.runAnalysisSync(f.project.id);
   expect(core.links.listLinksForEntity(f.project.id,'wiki_page',page.id).outgoing.find(l=>l.id===evidence.id)?.status).toBe('active');
   const current=core.wiki.getPage(f.project.id,page.id)!;
   core.wiki.upsertPage(f.project.id,{slug:current.slug,title:current.title,category:current.category,expectedRevision:current.revision,blocks:[{...current.blocks[0],contentMd:'no references',sourceKeys:[]}]});
   expect(core.links.listLinksForEntity(f.project.id,'wiki_page',page.id).outgoing).toEqual([]);
  }finally{core.close();}
 });
 it('preserves self recursion, mutual calls and circular imports with terminating incoming/outgoing N-hop queries',async()=>{
  const{core,project,root}=setup();try{
   fs.writeFileSync(path.join(root,'b.ts'),"import { c } from './c.js'; export function b(n:number):number{return n?c(n-1):0;}");
   fs.writeFileSync(path.join(root,'c.ts'),"import { b } from './b.js'; export function c(n:number):number{return n?b(n-1):0;}");
   await core.analysis.runAnalysisSync(project.id);
   const self='symbol:a.ts#recur',b='symbol:b.ts#b',c='symbol:c.ts#c';
   const graph=core.codeGraph.getGraph(project.id)!;
   for(const[sourceKey,targetKey,kind]of [[self,self,'calls'],[b,c,'calls'],[c,b,'calls'],['file:b.ts','file:c.ts','imports'],['file:c.ts','file:b.ts','imports']])expect(graph.edges).toEqual(expect.arrayContaining([expect.objectContaining({sourceKey,targetKey,kind})]));
   const node=core.codeGraph.inspectNode(project.id,self)!;
   expect(node.incomingEdges.some(e=>e.sourceKey===self)).toBe(true);expect(node.outgoingEdges.some(e=>e.targetKey===self)).toBe(true);
   for(const direction of ['both','upstream','downstream'] as const){const trace=core.codeGraph.traceDependencies(project.id,b,{depth:5,direction})!;expect(trace.nodes.length).toBe(2);expect(trace.edges.length).toBe(2);}
  }finally{core.close();}
 });
 it('upgrades v6 links without deleting ambiguous legacy manual data',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devatlas-c3-upgrade-'));dirs.push(dir);const dbPath=path.join(dir,'old.db');const db=new DatabaseSync(dbPath);
  db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT)');
  for(const m of MIGRATIONS.filter(m=>m.version<=6)){db.exec(m.sql);db.prepare('INSERT INTO schema_migrations VALUES(?,?,?)').run(m.version,m.name,'old');}
  const now=new Date().toISOString();db.prepare(`INSERT INTO projects(id,slug,name,root_path,created_at,updated_at) VALUES('p','p','p',?,?,?)`).run(dir,now,now);
  for(const id of ['a','b'])db.prepare(`INSERT INTO knowledge_items(id,project_id,type,title,created_at,updated_at) VALUES(?,'p','note',?,?,?)`).run(id,id,now,now);
  db.prepare(`INSERT INTO entity_links(id,project_id,source_type,source_id,target_type,target_id,relation,created_by,created_at) VALUES('old','p','knowledge','a','knowledge','b','references','web',?)`).run(now);db.close();
  const core=createCoreContext({dataDir:dir,dbPath,artifactsDir:path.join(dir,'artifacts'),bootstrapToken:'test-only'});try{
   expect(links(core,'p','a')).toMatchObject([{id:'old',status:'active',origins:['manual']}]);
   core.knowledge.update('p','a',{expectedRevision:core.knowledge.getById('p','a')!.revision,contentMd:'no inline refs'});expect(links(core,'p','a')[0].id).toBe('old');
  }finally{core.close();}
 });
});
