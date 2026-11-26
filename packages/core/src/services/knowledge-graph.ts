import type { EntityType, KnowledgeGraph, KnowledgeGraphEdge, KnowledgeGraphNode } from '@devatlas/shared';
import type { CoreContext } from '../context.js';

const MAX_NODES = 60;
const MAX_EDGES = 180;
const nodeKey = (type: EntityType, id: string) => `${type}:${id}`;

export function getKnowledgeGraph(core: CoreContext, projectId: string, type: EntityType, id: string, depth: number): KnowledgeGraph | null {
  function resolve(type: EntityType, id: string): KnowledgeGraphNode | null {
    const base = {type,id,key:nodeKey(type,id)};
    if (type === 'knowledge') {
      const item = core.knowledge.getById(projectId,id);
      return item ? {...base,title:item.title,sessionId:item.sessionId,materialType:item.type} : null;
    }
    if (type === 'work_session') {
      const session = core.sessions.get(projectId,id);
      return session ? {...base,title:session.name} : null;
    }
    if (type === 'wiki_page') {
      const page = core.wiki.getPage(projectId,id);
      return page ? {...base,id:page.id,key:nodeKey(type,page.id),title:page.title} : null;
    }
    const code = core.codeGraph.getNodeByKey(projectId,id);
    return code ? {...base,title:code.name} : null;
  }

  const root = resolve(type,id);
  if (!root) return null;
  const nodes = new Map([[root.key,root]]);
  const edges = new Map<string,KnowledgeGraphEdge>();
  const queue = [{node:root,level:0}];
  let truncated = false;

  function connect(node: KnowledgeGraphNode, edge: KnowledgeGraphEdge, level: number) {
    if (edges.has(edge.id)) return;
    if (edges.size >= MAX_EDGES || (!nodes.has(node.key) && nodes.size >= MAX_NODES)) {
      truncated = true;
      return;
    }
    if (!nodes.has(node.key)) {
      nodes.set(node.key,node);
      queue.push({node,level});
    }
    edges.set(edge.id,edge);
  }

  for (const {node,level} of queue) {
    if (level >= depth || node.missing) continue;
    for (const link of core.links.listLinksForEntity(projectId,node.type,node.id,MAX_EDGES+1).all) {
      const source=nodeKey(link.sourceType,link.sourceId);
      const target=nodeKey(link.targetType,link.targetId);
      const otherType=source===node.key ? link.targetType : link.sourceType;
      const otherId=source===node.key ? link.targetId : link.sourceId;
      const other=nodes.get(nodeKey(otherType,otherId)) ?? resolve(otherType,otherId);
      // A stale published code reference can be shown without opening a deleted node.
      const missing=link.status==='missing';
      const endpoint=other ?? (missing && otherType==='code_node'
        ? {id:otherId,type:otherType,key:nodeKey(otherType,otherId),title:otherId,missing:true}
        : null);
      if (endpoint) connect(endpoint,{id:link.id,source,target,relation:link.relation,missing},level+1);
    }
    function addMember(member: KnowledgeGraphNode, session: KnowledgeGraphNode, neighbor: KnowledgeGraphNode) {
      connect(neighbor,{id:`membership:${member.id}`,source:session.key,target:member.key,relation:'contains'},level+1);
    }
    if (node.type==='work_session') {
      const items=core.knowledge.list(projectId,{sessionId:node.id,limit:MAX_NODES+1});
      for (const item of items) {
        const member=resolve('knowledge',item.id);
        if(member)addMember(member,node,member);
      }
    } else if (node.type==='knowledge' && node.sessionId) {
      const session=resolve('work_session',node.sessionId);
      if(session)addMember(node,session,session);
    }
  }

  return {root:root.key,nodes:[...nodes.values()],edges:[...edges.values()],truncated};
}
