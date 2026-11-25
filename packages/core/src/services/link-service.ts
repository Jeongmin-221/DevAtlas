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
}

export interface RelatedEntitiesSummary {
  links: EntityLink[];
  codeNodeKeys: string[];
  knowledgeItems: Array<{ id: string; title: string; type: string; status: string; updatedAt: string }>;
  wikiPages: Array<{ id: string; slug: string; title: string; category: string; status: string }>;
}

export class LinkService {
  constructor(private readonly database: DevAtlasDatabase) {}

  public createLink(projectId: string, input: CreateEntityLinkInput): EntityLink {
    const relation = input.relation ?? 'references';
    const existing = this.database.db
      .prepare(
        `SELECT * FROM entity_links
         WHERE project_id = ? AND source_type = ? AND source_id = ?
           AND target_type = ? AND target_id = ? AND relation = ?`,
      )
      .get(
        projectId,
        input.sourceType,
        input.sourceId,
        input.targetType,
        input.targetId,
        relation,
      ) as EntityLinkRow | undefined;

    if (existing) {
      return this.mapRow(existing);
    }

    const id = newId('lnk');
    const createdAt = nowIso();
    const createdBy = input.createdBy ?? 'web';

    this.database.db
      .prepare(
        `INSERT INTO entity_links (
          id, project_id, source_type, source_id, target_type, target_id,
          relation, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        projectId,
        input.sourceType,
        input.sourceId,
        input.targetType,
        input.targetId,
        relation,
        createdBy,
        createdAt,
      );

    return {
      id,
      projectId,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      targetType: input.targetType,
      targetId: input.targetId,
      relation,
      createdBy,
      createdAt,
    };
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
  ): { outgoing: EntityLink[]; incoming: EntityLink[]; all: EntityLink[] } {
    const outRows = this.database.db
      .prepare(
        `SELECT * FROM entity_links
         WHERE project_id = ? AND source_type = ? AND source_id = ?
         ORDER BY created_at DESC`,
      )
      .all(projectId, entityType, entityId) as unknown as EntityLinkRow[];

    const inRows = this.database.db
      .prepare(
        `SELECT * FROM entity_links
         WHERE project_id = ? AND target_type = ? AND target_id = ?
         ORDER BY created_at DESC`,
      )
      .all(projectId, entityType, entityId) as unknown as EntityLinkRow[];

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
    const refs = extractInlineEntityRefs(markdown);
    for (const ref of refs) {
      let targetId = ref.targetId;
      if (ref.entityType === 'wiki_page') {
        // slug로 적혀있을 경우 실제 wiki_page.id로 정규화 시도
        const wikiRow = this.database.db
          .prepare('SELECT id FROM wiki_pages WHERE project_id = ? AND (id = ? OR slug = ?)')
          .get(projectId, ref.targetId, ref.targetId) as { id: string } | undefined;
        if (wikiRow) targetId = wikiRow.id;
      }

      if (sourceType === ref.entityType && sourceId === targetId) continue;

      this.createLink(projectId, {
        sourceType,
        sourceId,
        targetType: ref.entityType,
        targetId,
        relation: sourceType === 'wiki_page' && ref.entityType === 'code_node' ? 'documents' : 'references',
        createdBy,
      });
    }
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
      links: all,
      codeNodeKeys: Array.from(codeKeys),
      knowledgeItems,
      wikiPages,
    };
  }

  private mapRow(row: EntityLinkRow): EntityLink {
    return {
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
