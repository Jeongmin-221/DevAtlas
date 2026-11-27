import type { KnowledgeQuery } from '@devatlas/shared';
/** Parameterized predicates shared by listing, FTS filtering and transports. */
export function knowledgeWhere(projectId:string, filter?:KnowledgeQuery):{sql:string;params:Array<string|number>} {
 const clauses=['project_id=?'],params:Array<string|number>=[projectId];
 const add=(clause:string,...values:Array<string|number>)=>{clauses.push(clause);params.push(...values);};
 for(const [key,column]of [['type','type'],['status','status'],['docCategory','doc_category']] as const)if(filter?.[key])add(column+'=?',filter[key]!);
 if(filter?.sessionId===null)add('session_id IS NULL');else if(filter?.sessionId)add('session_id=?',filter.sessionId);
 if(filter?.isAutoCollected!==undefined)add('is_auto_collected=?',filter.isAutoCollected?1:0);
 if(filter?.sourceExists!==undefined)add('source_exists=?',filter.sourceExists?1:0);
 for(const tag of new Set([...(filter?.tags??[]),...(filter?.tag?[filter.tag]:[])]))add('EXISTS(SELECT 1 FROM json_each(knowledge_items.tags_json) WHERE value=?)',tag);
 const dateField=filter?.dateField==='createdAt'?'created_at':'updated_at';
 for(const [key,op]of [['from','>='],['to','<=']] as const)if(filter?.[key]) {
  const raw=filter[key]!;const normalized=new Date(raw.length===10?raw+(key==='from'?'T00:00:00.000Z':'T23:59:59.999Z'):raw).toISOString();
  add(dateField+op+'?',normalized);
 }
 if(filter?.query?.trim()) {
  const query=filter.query.trim(),like='%'+query.replace(/[\\%_]/g,'\\$&')+'%';
  const fts=query.split(/\s+/).map(t=>t.replace(/["*^():]/g,'').trim()).filter(Boolean).map(t=>'"'+t+'"*').join(' AND ');
  const patterns="(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR content_md LIKE ? ESCAPE '\\' OR user_notes_md LIKE ? ESCAPE '\\' OR source_path LIKE ? ESCAPE '\\')";
  if(fts)add(`(${patterns} OR id IN (SELECT entity_id FROM fts_search WHERE fts_search MATCH ? AND project_id=? AND entity_type='knowledge'))`,like,like,like,like,like,fts,projectId);
  else add(patterns,like,like,like,like,like);
 }
 return{sql:clauses.join(' AND '),params};
}
