import {
  extractInlineEntityRefs,
  type CreateEntityLinkInput,
  type EntityLink,
  type EntityType,
  type LinkRelation,
} from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';

interface EntityLinkRow {
  id: string;
  project_id: string;
  source_type: EntityType;
  source_id: string;
  target_type: EntityType;
  target_id: string;
  relation: LinkRelation;
  created_by: string;
  created_at: string;
  status: 'active' | 'missing';
}

export interface RelatedEntitiesSummary {
  sessions:Array<{id:string;name:string;status:string}>;
  links: EntityLink[];
  codeNodeKeys: string[];
  knowledgeItems: Array<{ id: string; title: string; type: string; status: string; updatedAt: string }>;
  wikiPages: Array<{ id: string; slug: string; title: string; category: string; status: string }>;
}

export class LinkService {
  constructor(private readonly database: DevAtlasDatabase) {}

  /** Explicit links must resolve in this project. All transports use this contract. */
  public createLink(projectId: string, input: CreateEntityLinkInput): EntityLink {
    return this.database.transaction(() => this.saveLink(projectId, input, 'manual', false));
  }

  private resolve(projectId: string, type: EntityType, id: string): string | null {
    if (type === 'code_node') {
      return this.database.db.prepare(`SELECT canonical_key FROM code_nodes WHERE project_id=? AND canonical_key=?
        AND snapshot_id=(SELECT id FROM analysis_snapshots WHERE project_id=? AND status='completed'
          ORDER BY completed_at DESC, rowid DESC LIMIT 1)`).get(projectId, id, projectId) ? id : null;
    }
    if (type === 'work_session') return this.database.db.prepare('SELECT id FROM work_sessions WHERE project_id=? AND id=?').get(projectId,id) ? id : null;
    if (type === 'wiki_page') {
      const row = this.database.db.prepare('SELECT id FROM wiki_pages WHERE project_id=? AND (id=? OR slug=?)')
        .get(projectId,id,id) as {id:string}|undefined;
      return row?.id ?? null;
    }
    return this.database.db.prepare('SELECT id FROM knowledge_items WHERE project_id=? AND id=?')
      .get(projectId,id) ? id : null;
  }

  private saveLink(projectId: string, input: CreateEntityLinkInput,
    origin: 'manual'|'inline'|'evidence', allowMissingCode: boolean): EntityLink {
    const sourceId = this.resolve(projectId,input.sourceType,input.sourceId);
    const resolvedTarget = this.resolve(projectId,input.targetType,input.targetId);
    const missingCode = !resolvedTarget && allowMissingCode && input.targetType === 'code_node';
    if (!sourceId || (!resolvedTarget && !missingCode)) {
      throw Object.assign(new Error('Link endpoints must exist in the same project'), {statusCode:400});
    }
    const targetId = resolvedTarget ?? input.targetId;
    const relation = input.relation ?? 'references';
    let row = this.database.db.prepare(`SELECT * FROM entity_links WHERE project_id=? AND source_type=?
      AND source_id=? AND target_type=? AND target_id=? AND relation=?`)
      .get(projectId,input.sourceType,sourceId,input.targetType,targetId,relation) as EntityLinkRow|undefined;
    if (!row) {
      const id = newId('lnk');
      this.database.db.prepare(`INSERT INTO entity_links(id,project_id,source_type,source_id,target_type,
        target_id,relation,created_by,created_at,status) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(id,projectId,input.sourceType,sourceId,input.targetType,targetId,relation,input.createdBy??'web',nowIso(),missingCode?'missing':'active');
      row = this.database.db.prepare('SELECT * FROM entity_links WHERE id=?').get(id) as unknown as EntityLinkRow;
    }
    this.database.db.prepare('UPDATE entity_links SET status=? WHERE id=?').run(missingCode?'missing':'active',row.id);
    row.status = missingCode?'missing':'active';
    this.database.db.prepare('INSERT OR IGNORE INTO entity_link_origins(link_id,origin) VALUES(?,?)').run(row.id,origin);
    return this.mapRow(row);
  }

  /** Keep user references when code disappears, and reactivate them if the code returns. */
  public reconcileCodeLinks(projectId: string): void {
    const rows = this.database.db.prepare("SELECT * FROM entity_links WHERE project_id=? AND (source_type='code_node' OR target_type='code_node')")
      .all(projectId) as unknown as EntityLinkRow[];
    for (const row of rows) {
      const missing = !this.resolve(projectId,row.source_type,row.source_id) || !this.resolve(projectId,row.target_type,row.target_id);
      this.database.db.prepare('UPDATE entity_links SET status=? WHERE id=?').run(missing?'missing':'active',row.id);
    }
  }

  private syncGenerated(projectId:string, sourceType:EntityType, sourceId:string,
    refs:Array<{targetType:EntityType;targetId:string}>, createdBy:string, origin:'inline'|'evidence'):void {
    this.database.transaction(() => {
      const old = this.database.db.prepare(`SELECT l.id FROM entity_links l JOIN entity_link_origins o ON o.link_id=l.id
        WHERE l.project_id=? AND l.source_type=? AND l.source_id=? AND o.origin=?`)
        .all(projectId,sourceType,sourceId,origin) as Array<{id:string}>;
      const wanted = new Set<string>();
      for (const ref of refs) {
        // Unresolved prose remains intact; do not manufacture links to unknown entities.
        const knownCodeReference = ref.targetType==='code_node' && !!this.database.db.prepare(`SELECT id FROM entity_links
          WHERE project_id=? AND source_type=? AND source_id=? AND target_type='code_node' AND target_id=?`)
          .get(projectId,sourceType,sourceId,ref.targetId);
        const keepMissingCode = ref.targetType==='code_node' && (origin==='evidence' || knownCodeReference);
        if (!this.resolve(projectId,ref.targetType,ref.targetId) && !keepMissingCode) continue;
        const link = this.saveLink(projectId,{sourceType,sourceId,...ref,
          relation:sourceType==='wiki_page' && ref.targetType==='code_node'?'documents':'references',createdBy},origin,keepMissingCode);
        wanted.add(link.id);
      }
      for (const row of old) if (!wanted.has(row.id)) {
        this.database.db.prepare('DELETE FROM entity_link_origins WHERE link_id=? AND origin=?').run(row.id,origin);
        this.database.db.prepare('DELETE FROM entity_links WHERE id=? AND NOT EXISTS(SELECT 1 FROM entity_link_origins WHERE link_id=?)').run(row.id,row.id);
      }
    });
  }

  public syncCodeEvidence(projectId:string, pageId:string, sourceKeys:string[], actor:string):void {
    this.syncGenerated(projectId,'wiki_page',pageId,sourceKeys.map(targetId=>({targetType:'code_node',targetId})),actor,'evidence');
  }

  public deleteLink(projectId: string, linkId: string): boolean {
    const res = this.database.db
      .prepare('DELETE FROM entity_links WHERE project_id = ? AND id = ?')
      .run(projectId, linkId);
    return Number(res.changes ?? 0) > 0;
  }

  public removeAllLinksForEntity(projectId: string, entityType: EntityType, entityId: string): void {
    this.database.db
      .prepare(
        `DELETE FROM entity_links
         WHERE project_id = ?
           AND ((source_type = ? AND source_id = ?) OR (target_type = ? AND target_id = ?))`,
      )
      .run(projectId, entityType, entityId, entityType, entityId);
  }

  public listLinksForEntity(
    projectId: string,
    entityType: EntityType,
    entityId: string,
    limit = -1,
  ): { outgoing: EntityLink[]; incoming: EntityLink[]; all: EntityLink[] } {
    const outRows = this.database.db
      .prepare(
        `SELECT * FROM entity_links
         WHERE project_id = ? AND source_type = ? AND source_id = ?
         ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(projectId, entityType, entityId, limit) as unknown as EntityLinkRow[];

    const inRows = this.database.db
      .prepare(
        `SELECT * FROM entity_links
         WHERE project_id = ? AND target_type = ? AND target_id = ?
         ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(projectId, entityType, entityId, limit) as unknown as EntityLinkRow[];

    const outgoing = outRows.map((r) => this.mapRow(r));
    const incoming = inRows.map((r) => this.mapRow(r));
    return { outgoing, incoming, all: [...outgoing, ...incoming] };
  }

  /**
   * 마크다운 본문에 포함된 `[[file:...]]`, `[[knowledge:...]]`, `[[wiki:...]]` 인라인 참조를
   * 자동으로 entity_links에 반영한다.
   */
  public syncInlineLinks(
    projectId: string,
    sourceType: EntityType,
    sourceId: string,
    markdown: string,
    createdBy: string,
  ): void {
    const refs = extractInlineEntityRefs(markdown).map(ref=>({targetType:ref.entityType,targetId:ref.targetId}));
    this.syncGenerated(projectId,sourceType,sourceId,refs,createdBy,'inline');
  }

  public getRelatedSummary(
    projectId: string,
    entityType: EntityType,
    entityId: string,
  ): RelatedEntitiesSummary {
    const { all } = this.listLinksForEntity(projectId, entityType, entityId);

    const codeKeys = new Set<string>();
    const knowledgeIds = new Set<string>();
    const wikiIds = new Set<string>();
    const sessionIds=new Set<string>();

    for (const link of all) {
      const otherType =
        link.sourceType === entityType && link.sourceId === entityId
          ? link.targetType
          : link.sourceType;
      const otherId =
        link.sourceType === entityType && link.sourceId === entityId
          ? link.targetId
          : link.sourceId;

      if (otherType === 'code_node') codeKeys.add(otherId);
      if (otherType === 'knowledge') knowledgeIds.add(otherId);
      if (otherType === 'wiki_page') wikiIds.add(otherId);
      if(otherType==='work_session')sessionIds.add(otherId);
    }

    const knowledgeItems: RelatedEntitiesSummary['knowledgeItems'] = [];
    if (knowledgeIds.size > 0) {
      const ids = Array.from(knowledgeIds);
      const rows = this.database.db
        .prepare(
          `SELECT id, title, type, status, updated_at
           FROM knowledge_items
           WHERE project_id = ? AND id IN (${ids.map(() => '?').join(',')})
           ORDER BY updated_at DESC`,
        )
        .all(projectId, ...ids) as Array<{
        id: string;
        title: string;
        type: string;
        status: string;
        updated_at: string;
      }>;
      for (const r of rows) {
        knowledgeItems.push({
          id: r.id,
          title: r.title,
          type: r.type,
          status: r.status,
          updatedAt: r.updated_at,
        });
      }
    }

    const wikiPages: RelatedEntitiesSummary['wikiPages'] = [];
    if (wikiIds.size > 0) {
      const ids = Array.from(wikiIds);
      const rows = this.database.db
        .prepare(
          `SELECT id, slug, title, category, status
           FROM wiki_pages
           WHERE project_id = ? AND (id IN (${ids.map(() => '?').join(',')}) OR slug IN (${ids.map(() => '?').join(',')}))
           ORDER BY updated_at DESC`,
        )
        .all(projectId, ...ids, ...ids) as Array<{
        id: string;
        slug: string;
        title: string;
        category: string;
        status: string;
      }>;
      for (const r of rows) {
        wikiPages.push(r);
      }
    }

    return {
      sessions:Array.from(sessionIds).flatMap(id=>{
        const session=this.database.db.prepare('SELECT id,name,status FROM work_sessions WHERE project_id=? AND id=?').get(projectId,id) as {id:string;name:string;status:string}|undefined;
        return session?[session]:[];
      }),
      links: all,
      codeNodeKeys: Array.from(codeKeys),
      knowledgeItems,
      wikiPages,
    };
  }

  private mapRow(row: EntityLinkRow): EntityLink {
    return {
      status: row.status,
      origins: (this.database.db.prepare('SELECT origin FROM entity_link_origins WHERE link_id=? ORDER BY origin')
        .all(row.id) as Array<{origin:'manual'|'inline'|'evidence'}>).map(r=>r.origin),
      id: row.id,
      projectId: row.project_id,
      sourceType: row.source_type,
      sourceId: row.source_id,
      targetType: row.target_type,
      targetId: row.target_id,
      relation: row.relation,
      createdBy: row.created_by,
      createdAt: row.created_at,
    };
  }
}
