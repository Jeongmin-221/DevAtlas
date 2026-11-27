import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createCoreContext } from '@devatlas/core';
import { createDevAtlasMcpServer } from '@devatlas/mcp';

it('shares session records between independent MCP clients while enforcing scopes and revisions', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-session-mcp-'));
  const core = createCoreContext({dataDir:dir,dbPath:path.join(dir,'test.db'),artifactsDir:path.join(dir,'artifacts'),bootstrapToken:'isolated'});
  const project = core.projects.create({name:'MCP fixture',rootPath:dir,sourceType:'local'}).id;
  const clients: Client[] = [];
  const servers: ReturnType<typeof createDevAtlasMcpServer>[] = [];
  async function connect(scopes: ('read'|'write')[]) {
    const server = createDevAtlasMcpServer(core,{principal:{name:'fixture',scopes,tokenId:'test',authType:'token'}});
    const client = new Client({name:'fixture',version:'1'});
    const [a,b]=InMemoryTransport.createLinkedPair();
    clients.push(client);
    servers.push(server);
    await server.connect(a);
    await client.connect(b);
    return client;
  }
  const call = (client:Client,name:string,args:Record<string,unknown>) => client.callTool({name,arguments:{project,...args}});
  const parse = (result: Awaited<ReturnType<typeof call>>) => {
    expect(result.isError).not.toBe(true);
    return JSON.parse((result.content as Array<{text:string}>)[0].text);
  };
  try {
    const writer=await connect(['read','write']);
    const reader=await connect(['read']);
    const {session}=parse(await call(writer,'manage_work_session',{change:{operation:'create',name:'공유 세션'}}));
    const {item}=parse(await call(writer,'save_knowledge',{type:'ai_result',title:'한글 결과',sessionId:session.id,execution:{tool:'fixture'}}));
    expect(parse(await call(reader,'list_knowledge',{sessionId:session.id,query:'결과'})).items).toMatchObject([{id:item.id,execution:{tool:'fixture'}}]);
    expect(parse(await call(reader,'get_work_session',{id:session.id})).session.itemCount).toBe(1);
    const resource=await reader.readResource({uri:`devatlas://project/${project}/sessions/${session.id}`});
    expect(resource.contents[0]).toHaveProperty('text',expect.stringContaining('공유 세션'));
    expect((await call(reader,'manage_work_session',{change:{operation:'delete',id:session.id,expectedRevision:1}})).isError).toBe(true);
    expect((await call(writer,'update_knowledge',{id:item.id,title:'missing revision'})).isError).toBe(true);
    parse(await call(writer,'update_knowledge',{id:item.id,title:'new title',expectedRevision:item.revision}));
    expect((await call(writer,'update_knowledge',{id:item.id,title:'stale',expectedRevision:item.revision})).isError).toBe(true);
  } finally {
    await Promise.allSettled(clients.map(client=>client.close()));
    await Promise.allSettled(servers.map(server=>server.close()));
    core.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
