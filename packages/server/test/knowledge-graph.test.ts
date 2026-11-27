import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect,it } from 'vitest';
import { createCoreContext } from '@devatlas/core';
import { createServerApp } from '../src/app.js';

it('returns only actual project links and membership with bounded cyclic traversal',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devatlas-graph-'));
  const root=path.join(dir,'repo');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root,'fixture.ts'),'export const example = 1;');
  const core=createCoreContext({dataDir:dir,dbPath:path.join(dir,'test.db'),artifactsDir:path.join(dir,'artifacts'),bootstrapToken:'isolated'});
  const app=await createServerApp(core);
  try {
    const project=core.projects.create({name:'Graph test',rootPath:root,sourceType:'local'});
    const foreign=core.projects.create({name:'Foreign',rootPath:dir,sourceType:'local'});
    await core.analysis.runAnalysisSync(project.id);
    const session=core.sessions.create(project.id,{name:'Session'});
    const a=core.knowledge.create(project.id,{type:'decision',title:'A',sessionId:session.id});
    const b=core.knowledge.create(project.id,{type:'experiment',title:'B'});
    const unrelated=core.knowledge.create(project.id,{type:'note',title:'Not connected'});
    const secret=core.knowledge.create(foreign.id,{type:'note',title:'Foreign record'});
    const link=(sourceId:string,targetType:'code_node'|'knowledge',targetId:string)=>
      core.links.createLink(project.id,{sourceType:'knowledge',sourceId,targetType,targetId});
    const ab=link(a.id,'knowledge',b.id);
    const ba=link(b.id,'knowledge',a.id);
    const code=link(b.id,'code_node','file:fixture.ts');
    const query=(type:string,id:string,depth:number)=>app.inject({
      url:`/api/v1/projects/${project.id}/knowledge-graph?${new URLSearchParams({type,id,depth:String(depth)})}`,
      headers:{authorization:'Bearer isolated'},
    });
    const result=await query('work_session',session.id,3);
    expect(result.statusCode).toBe(200);
    const {graph}=result.json();
    expect(graph.nodes.map((node:{id:string})=>node.id).sort()).toEqual([session.id,a.id,b.id,'file:fixture.ts'].sort());
    expect(graph.edges.map((edge:{id:string})=>edge.id).sort()).toEqual([ab.id,ba.id,code.id,'membership:'+a.id].sort());
    expect(graph.nodes.some((node:{id:string})=>node.id===unrelated.id)).toBe(false);
    expect((await query('knowledge',secret.id,2)).statusCode).toBe(404);
    expect((await query('knowledge',a.id,4)).statusCode).toBe(400);
    for(let i=0;i<65;i++)core.knowledge.create(project.id,{type:'note',title:`Member ${i}`,sessionId:session.id});
    const bounded=(await query('work_session',session.id,1)).json().graph;
    expect(bounded.nodes).toHaveLength(60);
    expect(bounded.truncated).toBe(true);
  } finally {
    await app.close();core.close();fs.rmSync(dir,{recursive:true,force:true});
  }
});
