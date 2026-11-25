import type { CodeNode, EntityType, SearchResult } from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';

export class SearchService {
  constructor(private readonly database: DevAtlasDatabase) {}

  public indexEntry(
    projectId: string,
    entityType: EntityType,
    entityId: string,
    title: string,
    body: string,
    tags = '',
  ): void {
    this.removeEntry(projectId, entityType, entityId);
    this.database.db
      .prepare(
        `INSERT INTO fts_search (project_id, entity_type, entity_id, title, body, tags)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(projectId, entityType, entityId, title, body, tags);
  }

  public removeEntry(projectId: string, entityType: EntityType, entityId: string): void {
    this.database.db
      .prepare(
        `DELETE FROM fts_search
         WHERE project_id = ? AND entity_type = ? AND entity_id = ?`,
      )
      .run(projectId, entityType, entityId);
  }

  public replaceCodeNodesIndex(projectId: string, nodes: CodeNode[]): void {
    this.database.transaction(() => {
      this.database.db
        .prepare(`DELETE FROM fts_search WHERE project_id = ? AND entity_type = 'code_node'`)
        .run(projectId);

      const stmt = this.database.db.prepare(
        `INSERT INTO fts_search (project_id, entity_type, entity_id, title, body, tags)
         VALUES (?, 'code_node', ?, ?, ?, ?)`,
      );

      for (const node of nodes) {
        const body = [node.canonicalKey, node.filePath ?? '', node.signature ?? '', node.categoryKey]
          .filter(Boolean)
          .join(' ');
        const tags = [node.kind, node.language ?? ''].filter(Boolean).join(' ');
        stmt.run(projectId, node.canonicalKey, node.name, body, tags);
      }
    });
  }

  public search(
    projectId: string,
    rawQuery: string,
    options?: { entityTypes?: EntityType[]; limit?: number },
  ): SearchResult[] {
    const query = rawQuery.trim();
    if (!query) return [];
    const limit = Math.min(Math.max(options?.limit ?? 30, 1), 100);
    const entityTypes = options?.entityTypes?.length ? options.entityTypes : null;

    const ftsQuery = this.buildSafeFtsQuery(query);
    const results: SearchResult[] = [];
    const seen = new Set<string>();

    if (ftsQuery) {
      try {
        const typeFilter = entityTypes
          ? `AND entity_type IN (${entityTypes.map(() => '?').join(',')})`
          : '';
        const params: Array<string | number> = [ftsQuery, projectId];
        if (entityTypes) params.push(...entityTypes);
        params.push(limit);

        const rows = this.database.db
          .prepare(
            `SELECT project_id, entity_type, entity_id, title,
                    snippet(fts_search, 4, '[', ']', '...', 18) AS snippet,
                    tags,
                    bm25(fts_search) AS rank
             FROM fts_search
             WHERE fts_search MATCH ? AND project_id = ? ${typeFilter}
             ORDER BY rank ASC
             LIMIT ?`,
          )
          .all(...params) as Array<{
          project_id: string;
          entity_type: EntityType;
          entity_id: string;
          title: string;
          snippet: string;
          tags: string;
          rank: number;
        }>;

        for (const r of rows) {
          const dedup = `${r.entity_type}:${r.entity_id}`;
          seen.add(dedup);
          results.push({
            projectId: r.project_id,
            entityType: r.entity_type,
            entityId: r.entity_id,
            title: r.title,
            snippet: r.snippet || r.title,
            tags: r.tags,
            score: Number.isFinite(r.rank) ? -r.rank : 0,
          });
        }
      } catch {
        // Fallback to LIKE search below
      }
    }

    // 한글 부분 문자열이나 특수문자 포함 경로/식별자 검색 보완
    if (results.length < limit) {
      const likePattern = `%${query}%`;
      const typeFilter = entityTypes
        ? `AND entity_type IN (${entityTypes.map(() => '?').join(',')})`
        : '';
      const params: Array<string | number> = [
        projectId,
        likePattern,
        likePattern,
        likePattern,
        likePattern,
      ];
      if (entityTypes) params.push(...entityTypes);
      params.push(limit);

      const fallbackRows = this.database.db
        .prepare(
          `SELECT project_id, entity_type, entity_id, title, body, tags
           FROM fts_search
           WHERE project_id = ?
             AND (title LIKE ? OR body LIKE ? OR tags LIKE ? OR entity_id LIKE ?)
             ${typeFilter}
           LIMIT ?`,
        )
        .all(...params) as Array<{
        project_id: string;
        entity_type: EntityType;
        entity_id: string;
        title: string;
        body: string;
        tags: string;
      }>;

      for (const r of fallbackRows) {
        if (results.length >= limit) break;
        const dedup = `${r.entity_type}:${r.entity_id}`;
        if (seen.has(dedup)) continue;
        seen.add(dedup);
        results.push({
          projectId: r.project_id,
          entityType: r.entity_type,
          entityId: r.entity_id,
          title: r.title,
          snippet: r.body.slice(0, 180),
          tags: r.tags,
          score: 0.1,
        });
      }
    }

    return results;
  }

  private buildSafeFtsQuery(input: string): string {
    const tokens = input
      .split(/\s+/)
      .map((t) => t.replace(/["*^():]/g, '').trim())
      .filter((t) => t.length > 0);
    if (tokens.length === 0) return '';
    return tokens.map((t) => `"${t}"*`).join(' AND ');
  }
}
