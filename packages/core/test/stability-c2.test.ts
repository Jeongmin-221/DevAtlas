import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createInterface } from 'node:readline';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createCoreContext, type CoreContext } from '../src/index.js';
import { MIGRATIONS } from '../src/storage/migrations.js';

const dirs: string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))fs.rmSync(dir,{recursive:true,force:true});});
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
function setup(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devatlas-c2-'));dirs.push(dir);
 const root=path.join(dir,'repo');fs.mkdirSync(root);fs.writeFileSync(path.join(root,'a.ts'),'export function oldVersion(){return 1;}');fs.writeFileSync(path.join(root,'README.md'),'# Old document\nold');
 const dataDir=path.join(dir,'data');const config={dataDir,dbPath:path.join(dataDir,'devatlas.db'),artifactsDir:path.join(dataDir,'projects'),bootstrapToken:'phase1c-test-only'};
 const core=createCoreContext(config);const project=core.projects.create({name:'Fixture',rootPath:root,sourceType:'local'});
 return{dir,root,config,core,project};
}
function published(core:CoreContext){
 const tables=['code_nodes','code_edges','fts_search','knowledge_items','wiki_pages','wiki_blocks','entity_links','code_world_states','solar_planets','external_services'];
 return Object.fromEntries(tables.map(t=>[t,core.database.db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()]));
}

describe('Phase 1C-2 owned work and atomic analysis publication',()=>{
 it('upgrades v5 data while preserving fresh legacy work and published wiki contents',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devatlas-c2-upgrade-'));dirs.push(dir);
  const dbPath=path.join(dir,'old.db');const db=new DatabaseSync(dbPath);
  db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT)');
  for(const m of MIGRATIONS.filter(m=>m.version<=5)){db.exec(m.sql);db.prepare('INSERT INTO schema_migrations VALUES(?,?,?)').run(m.version,m.name,'old');}
  const now=new Date().toISOString();
  db.prepare(`INSERT INTO projects(id,slug,name,root_path,created_at,updated_at) VALUES('p','p','p',?,?,?)`).run(dir,now,now);
  db.prepare(`INSERT INTO jobs(id,project_id,type,status,requested_by,created_at,updated_at) VALUES('old-job','p','legacy','running','user',?,?)`).run(now,now);
  db.prepare(`INSERT INTO wiki_pages(id,project_id,slug,category,title,revision,created_at,updated_at) VALUES('w','p','overview','overview','Preserved',7,?,?)`).run(now,now);
  db.close();
  const core=createCoreContext({dataDir:dir,dbPath,artifactsDir:path.join(dir,'artifacts'),bootstrapToken:'test-only'});
  try{expect(core.jobs.getById('old-job')?.status).toBe('running');expect(core.wiki.getPage('p','overview')).toMatchObject({id:'w',title:'Preserved',revision:7});}
  finally{core.close();}
 });

 it('does not mistake a reused PID from a previous process start for a live owner',()=>{
  const{core,project}=setup();
  try{
   core.database.db.prepare(`INSERT INTO worker_owners(owner_id,host_id,pid,start_token,last_seen_at) VALUES('reused',?,?,?,?)`)
    .run(os.hostname(),process.pid,'previous-boot:previous-process',new Date().toISOString());
   core.database.db.prepare(`INSERT INTO jobs(id,project_id,type,status,requested_by,created_at,updated_at,owner_id) VALUES('reused-job',?,'test','running','test',?,?,'reused')`)
    .run(project.id,new Date().toISOString(),new Date().toISOString());
   core.database.recoverInterruptedWork();expect(core.jobs.getById('reused-job')?.status).toBe('interrupted');
  }finally{core.close();}
 });
 it.each(['graph','search','documents','world','services','wiki'])('rolls back all published data after failure at %s and retries after restart',async(point)=>{
  const fixture=setup();let core=fixture.core;
  await core.analysis.runAnalysisSync(fixture.project.id);
  const manual=core.knowledge.create(fixture.project.id,{type:'note',title:'Manual',contentMd:'keep user data'});
  const before=published(core);const oldSnapshot=core.codeGraph.getLatestCompletedSnapshot(fixture.project.id)!.id;
  fs.writeFileSync(path.join(fixture.root,'new.ts'),'export function newVersion(){return 2;}');
  fs.writeFileSync(path.join(fixture.root,'README.md'),'# New document\nnew');
  const target:any=point==='graph'?core.codeGraph:point==='search'?core.search:point==='documents'?core.knowledge:point==='world'?core.codeWorld:point==='services'?core.solarSystem:core.wiki;
  const method=point==='graph'?'completeSnapshot':point==='search'?'replaceCodeNodesIndex':point==='documents'?'syncCollectedDocuments':point==='world'?'syncFromSnapshot':point==='services'?'syncDetectedServices':'syncFactsFromSnapshot';
  const original=target[method];target[method]=function(...args:any[]){original.apply(this,args);throw new Error('injected '+point);};
  try{
   await expect(core.analysis.runAnalysisSync(fixture.project.id)).rejects.toThrow('injected');
   target[method]=original;
   expect(published(core)).toEqual(before);
   expect(core.codeGraph.getLatestCompletedSnapshot(fixture.project.id)!.id).toBe(oldSnapshot);
   expect(core.search.search(fixture.project.id,'newVersion')).toEqual([]);
   expect(core.codeGraph.listSnapshots(fixture.project.id).some(s=>s.status==='failed'&&s.errorMessage?.includes('injected'))).toBe(true);
   expect(core.knowledge.getById(fixture.project.id,manual.id)?.contentMd).toBe('keep user data');
   core.close();core=createCoreContext(fixture.config);
   expect(published(core)).toEqual(before);
   await core.analysis.runAnalysisSync(fixture.project.id);
   expect(core.search.search(fixture.project.id,'newVersion').length).toBeGreaterThan(0);
   expect(core.codeWorld.getWorld(fixture.project.id)?.lastSnapshotId).toBe(core.codeGraph.getLatestCompletedSnapshot(fixture.project.id)!.id);
  }finally{target[method]=original;core.close();}
 });

 it('preserves user edits made after analysis starts when later publication fails',async()=>{
  const{core,project}=setup();await core.analysis.runAnalysisSync(project.id);
  const note=core.knowledge.create(project.id,{type:'note',title:'User',contentMd:'before'});
  core.wiki.syncFactsFromSnapshot=()=>{throw new Error('late failure');};
  const job=core.analysis.enqueueAnalysis(project.id);let edited=false;
  const unsubscribe=core.jobs.subscribe(job.id,event=>{
   if(!edited&&event.job.progress===10){edited=true;core.knowledge.update(project.id,note.id,{expectedRevision:core.knowledge.getById(project.id,note.id)!.revision,contentMd:'user edit during analysis'});
    const page=core.wiki.getPage(project.id,'overview')!;
    core.wiki.upsertPage(project.id,{slug:'overview',category:'overview',title:page.title,expectedRevision:page.revision,blocks:[{blockType:'human_note',heading:'Concurrent user note',contentMd:'keep this latest text'}]});}
  });
  try{
   for(let i=0;i<100&&core.jobs.getById(job.id)!.status!=='failed';i++)await wait(10);
   expect(edited).toBe(true);expect(core.jobs.getById(job.id)!.status).toBe('failed');
   expect(core.knowledge.getById(project.id,note.id)!.contentMd).toBe('user edit during analysis');
   expect(core.wiki.getPage(project.id,'overview')!.blocks.some(b=>b.heading==='Concurrent user note')).toBe(true);
  }finally{unsubscribe();core.close();}
 });

 it('rejects overlapping requests for one project and allows the next request after completion',async()=>{
  const{core,project}=setup();
  try{
   const first=core.analysis.runAnalysisSync(project.id);
   await expect(core.analysis.runAnalysisSync(project.id)).rejects.toMatchObject({statusCode:409});
   await first;await core.analysis.runAnalysisSync(project.id);
   expect(core.codeGraph.listSnapshots(project.id).filter(s=>s.status==='completed')).toHaveLength(2);
   expect(core.database.db.prepare('SELECT * FROM analysis_locks').all()).toHaveLength(0);
  }finally{core.close();}
 });

 it('keeps live HTTP-owner work through local stdio startup and recovers it after SIGKILL',async()=>{
  const f=setup();f.core.close();let child:ChildProcess|undefined;let observer:CoreContext|undefined;let client:Client|undefined;
  const coreFile=path.resolve('packages/core/dist/index.js');const appFile=path.resolve('packages/server/dist/app.js');
  const script=`import {createCoreContext} from ${JSON.stringify(coreFile)};import {createServerApp} from ${JSON.stringify(appFile)};
   const c=createCoreContext(${JSON.stringify(f.config)});const app=await createServerApp(c);await app.listen({host:'127.0.0.1',port:0});
   c.jobs.registerHandler('hold',async()=>{await new Promise(()=>{});return {}});const j=c.jobs.enqueue({projectId:${JSON.stringify(f.project.id)},type:'hold'});
   const s=c.codeGraph.createRunningSnapshot(${JSON.stringify(f.project.id)});c.database.db.prepare('INSERT INTO analysis_locks VALUES(?,?,?)').run(${JSON.stringify(f.project.id)},c.database.workerId,new Date().toISOString());
   setTimeout(()=>console.log(JSON.stringify({job:j.id,snapshot:s.id})),30);`;
  try{
   child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:['ignore','pipe','pipe']});
   let stderr='';child.stderr!.on('data',d=>{stderr+=String(d)});
   const lines=createInterface({input:child.stdout!});
   const ready=await Promise.race([once(lines,'line').then(([s])=>JSON.parse(s as string)),wait(5000).then(()=>{throw new Error('Owner did not start: '+stderr)})]);
   observer=createCoreContext(f.config);
   client=new Client({name:'c2-local',version:'1'});
   const transport=new StdioClientTransport({command:process.execPath,args:[path.resolve('packages/mcp/dist/stdio.js'),'--mode=local'],env:{PATH:process.env.PATH!,HOME:os.homedir(),DEVATLAS_DATA_DIR:f.config.dataDir,DEVATLAS_BOOTSTRAP_TOKEN:'phase1c-test-only'},stderr:'pipe'});
   transport.stderr?.on('data',()=>{});await client.connect(transport);
   expect((await client.listTools()).tools.length).toBe(20);
   expect(observer.jobs.getById(ready.job)?.status).toBe('running');
   expect(observer.codeGraph.getSnapshotById(ready.snapshot)?.status).toBe('running');
   await expect(observer.analysis.runAnalysisSync(f.project.id)).rejects.toMatchObject({statusCode:409});
   const exit=once(child,'exit');child.kill('SIGKILL');await exit;lines.close();
   observer.database.recoverInterruptedWork();
   expect(observer.jobs.getById(ready.job)?.status).toBe('interrupted');
   expect(observer.codeGraph.getSnapshotById(ready.snapshot)?.status).toBe('interrupted');
   await observer.analysis.runAnalysisSync(f.project.id);
  }finally{await client?.close();if(child&&child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');observer?.close();}
 });

 it('preserves fresh legacy work and recovers stale legacy work after a grace period',()=>{
  const{core,project}=setup();
  try{
   for(const[id,date]of[['fresh',new Date().toISOString()],['old',new Date(Date.now()-600000).toISOString()]]){
    core.database.db.prepare(`INSERT INTO jobs(id,project_id,type,status,requested_by,created_at,updated_at) VALUES(?,?,'legacy','running','test',?,?)`).run(id!,project.id,date!,date!);
   }
   core.database.recoverInterruptedWork();expect(core.jobs.getById('fresh')!.status).toBe('running');expect(core.jobs.getById('old')!.status).toBe('interrupted');
  }finally{core.close();}
 });
});
