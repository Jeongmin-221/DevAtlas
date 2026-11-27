import type { CreateWorkSessionInput, UpdateWorkSessionInput, WorkSession } from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import type { LinkService } from './link-service.js';
import type { SearchService } from './search-service.js';
import { newId, nowIso } from '../utils/id.js';
interface Row {id:string;project_id:string;name:string;description:string;status:'active'|'closed';revision:number;created_at:string;updated_at:string;item_count:number;}
export class WorkSessionService {
  constructor(private readonly database:DevAtlasDatabase,private readonly links:LinkService,private readonly search:SearchService){}
  public list(projectId:string, status?:'active'|'closed'):WorkSession[]{
    const rows=this.database.db.prepare(`SELECT s.*,(SELECT count(*) FROM knowledge_items k WHERE k.session_id=s.id AND k.project_id=s.project_id) item_count
      FROM work_sessions s WHERE project_id=? ${status?'AND status=?':''} ORDER BY updated_at DESC,id DESC`)
      .all(...(status?[projectId,status]:[projectId])) as unknown as Row[];
    return rows.map(r=>this.map(r));
  }
  public get(projectId:string,id:string):WorkSession|null {
    const row=this.database.db.prepare(`SELECT s.*,(SELECT count(*) FROM knowledge_items k WHERE k.session_id=s.id AND k.project_id=s.project_id) item_count
      FROM work_sessions s WHERE project_id=? AND id=?`).get(projectId,id) as Row|undefined;
    return row?this.map(row):null;
  }
  public create(projectId:string,input:CreateWorkSessionInput):WorkSession {
    return this.database.transaction(()=>{
      const id=newId('ses'),now=nowIso();
      this.database.db.prepare('INSERT INTO work_sessions(id,project_id,name,description,created_at,updated_at) VALUES(?,?,?,?,?,?)')
        .run(id,projectId,input.name.trim(),input.description??'',now,now);
      const session=this.get(projectId,id)!;this.index(session);return session;
    });
  }
  public update(projectId:string,id:string,input:UpdateWorkSessionInput):WorkSession|null {
    return this.database.transaction(()=>{
      const old=this.get(projectId,id);if(!old)return null;this.assertRevision(old,input.expectedRevision);
      this.database.db.prepare(`UPDATE work_sessions SET name=?,description=?,status=?,revision=revision+1,updated_at=? WHERE project_id=? AND id=?`)
        .run(input.name?.trim()??old.name,input.description??old.description,input.status??old.status,nowIso(),projectId,id);
      const session=this.get(projectId,id)!;this.index(session);return session;
    });
  }
  public delete(projectId:string,id:string,expectedRevision:number):boolean {
    return this.database.transaction(()=>{
      const old=this.get(projectId,id);if(!old)return false;this.assertRevision(old,expectedRevision);
      this.database.db.prepare('UPDATE knowledge_items SET session_id=NULL,revision=revision+1,updated_at=? WHERE project_id=? AND session_id=?').run(nowIso(),projectId,id);
      this.links.removeAllLinksForEntity(projectId,'work_session',id);this.search.removeEntry(projectId,'work_session',id);
      this.database.db.prepare('DELETE FROM work_sessions WHERE project_id=? AND id=?').run(projectId,id);return true;
    });
  }
  private assertRevision(session:WorkSession, revision:number):void {
    if(revision===undefined)throw Object.assign(new Error('expectedRevision is required'),{statusCode:428});
    if(session.revision!==revision)throw Object.assign(new Error('Session revision conflict'),{statusCode:409});
  }
  private index(s:WorkSession):void{this.search.indexEntry(s.projectId,'work_session',s.id,s.name,s.description,s.status);}
  private map(r:Row):WorkSession{return{id:r.id,projectId:r.project_id,name:r.name,description:r.description,status:r.status,revision:r.revision,createdAt:r.created_at,updatedAt:r.updated_at,itemCount:r.item_count};}
}
