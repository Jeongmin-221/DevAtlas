export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_unified_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        root_path TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'local',
        remote_url TEXT,
        default_branch TEXT,
        repo_fingerprint TEXT,
        sync_status TEXT NOT NULL DEFAULT 'idle',
        last_synced_at TEXT,
        config_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS analysis_snapshots (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        git_commit TEXT,
        git_branch TEXT,
        file_count INTEGER NOT NULL DEFAULT 0,
        node_count INTEGER NOT NULL DEFAULT 0,
        edge_count INTEGER NOT NULL DEFAULT 0,
        stats_json TEXT NOT NULL DEFAULT '{}',
        error_message TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_snapshots_project_started
        ON analysis_snapshots(project_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS code_nodes (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES analysis_snapshots(id) ON DELETE CASCADE,
        canonical_key TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        file_path TEXT,
        parent_key TEXT,
        category_key TEXT NOT NULL,
        language TEXT,
        start_line INTEGER,
        end_line INTEGER,
        signature TEXT,
        exported INTEGER NOT NULL DEFAULT 0,
        content_hash TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        UNIQUE(snapshot_id, canonical_key)
      );
      CREATE INDEX IF NOT EXISTS idx_code_nodes_snapshot_kind
        ON code_nodes(snapshot_id, kind);
      CREATE INDEX IF NOT EXISTS idx_code_nodes_snapshot_category
        ON code_nodes(snapshot_id, category_key);
      CREATE INDEX IF NOT EXISTS idx_code_nodes_project_key
        ON code_nodes(project_id, canonical_key);

      CREATE TABLE IF NOT EXISTS code_edges (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES analysis_snapshots(id) ON DELETE CASCADE,
        source_key TEXT NOT NULL,
        target_key TEXT NOT NULL,
        kind TEXT NOT NULL,
        resolution TEXT NOT NULL DEFAULT 'exact',
        weight INTEGER NOT NULL DEFAULT 1,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_code_edges_snapshot_source
        ON code_edges(snapshot_id, source_key);
      CREATE INDEX IF NOT EXISTS idx_code_edges_snapshot_target
        ON code_edges(snapshot_id, target_key);

      CREATE TABLE IF NOT EXISTS knowledge_items (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        content_md TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_tool TEXT NOT NULL DEFAULT 'web',
        artifacts_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_knowledge_project_updated
        ON knowledge_items(project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_knowledge_project_type
        ON knowledge_items(project_id, type);

      CREATE TABLE IF NOT EXISTS wiki_pages (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        slug TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        last_synced_snapshot_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, slug)
      );
      CREATE INDEX IF NOT EXISTS idx_wiki_pages_project_category
        ON wiki_pages(project_id, category);

      CREATE TABLE IF NOT EXISTS wiki_blocks (
        id TEXT PRIMARY KEY,
        page_id TEXT NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL,
        block_type TEXT NOT NULL,
        heading TEXT NOT NULL,
        content_md TEXT NOT NULL DEFAULT '',
        provenance TEXT NOT NULL,
        confidence TEXT,
        source_keys_json TEXT NOT NULL DEFAULT '[]',
        source_hashes_json TEXT NOT NULL DEFAULT '{}',
        is_stale INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_wiki_blocks_page_order
        ON wiki_blocks(page_id, sort_order ASC);

      CREATE TABLE IF NOT EXISTS entity_links (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        relation TEXT NOT NULL DEFAULT 'references',
        created_by TEXT NOT NULL DEFAULT 'web',
        created_at TEXT NOT NULL,
        UNIQUE(project_id, source_type, source_id, target_type, target_id, relation)
      );
      CREATE INDEX IF NOT EXISTS idx_entity_links_source
        ON entity_links(project_id, source_type, source_id);
      CREATE INDEX IF NOT EXISTS idx_entity_links_target
        ON entity_links(project_id, target_type, target_id);

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        worker_type TEXT NOT NULL DEFAULT 'analyzer',
        status TEXT NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0,
        requested_by TEXT NOT NULL DEFAULT 'system',
        payload_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_project_created
        ON jobs(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS api_tokens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        scopes_json TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_sessions (
        id TEXT PRIMARY KEY,
        token_id TEXT NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,
        session_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires
        ON auth_sessions(expires_at);

      CREATE VIRTUAL TABLE IF NOT EXISTS fts_search USING fts5(
        project_id UNINDEXED,
        entity_type UNINDEXED,
        entity_id UNINDEXED,
        title,
        body,
        tags
      );
    `,
  },
  {
    version: 2,
    name: 'knowledge_auto_collection_metadata',
    sql: `
      ALTER TABLE knowledge_items ADD COLUMN source_path TEXT;
      ALTER TABLE knowledge_items ADD COLUMN doc_category TEXT;
      ALTER TABLE knowledge_items ADD COLUMN doc_category_locked INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE knowledge_items ADD COLUMN content_hash TEXT;
      ALTER TABLE knowledge_items ADD COLUMN source_modified_at TEXT;
      ALTER TABLE knowledge_items ADD COLUMN first_collected_at TEXT;
      ALTER TABLE knowledge_items ADD COLUMN last_synced_at TEXT;
      ALTER TABLE knowledge_items ADD COLUMN is_auto_collected INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE knowledge_items ADD COLUMN source_exists INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE knowledge_items ADD COLUMN user_notes_md TEXT NOT NULL DEFAULT '';

      CREATE UNIQUE INDEX IF NOT EXISTS idx_knowledge_project_source_path
        ON knowledge_items(project_id, source_path)
        WHERE source_path IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_knowledge_project_doc_category
        ON knowledge_items(project_id, doc_category);
      CREATE INDEX IF NOT EXISTS idx_knowledge_project_auto
        ON knowledge_items(project_id, is_auto_collected, source_exists);
    `,
  },
  {
    version: 3,
    name: 'code_world_persistent_state',
    sql: `
      CREATE TABLE IF NOT EXISTS code_world_states (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        world_seed INTEGER NOT NULL,
        last_snapshot_id TEXT,
        state_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 4,
    name: 'solar_system_and_external_services',
    sql: `
      CREATE TABLE IF NOT EXISTS solar_planets (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        planet_seed INTEGER NOT NULL,
        orbit_index INTEGER NOT NULL,
        orbit_radius REAL NOT NULL,
        angle_rad REAL NOT NULL,
        biome_index INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS external_services (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'other',
        role TEXT NOT NULL DEFAULT '',
        docs_url TEXT,
        detection_source TEXT NOT NULL DEFAULT 'manual',
        evidence_json TEXT NOT NULL DEFAULT '[]',
        related_node_keys_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_external_services_project
        ON external_services(project_id, category);
    `,
  },
  {
    version: 5,
    name: 'wiki_revisions_and_authorship',
    sql: `
      ALTER TABLE wiki_pages ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE wiki_blocks ADD COLUMN created_by TEXT NOT NULL DEFAULT 'legacy';
      ALTER TABLE wiki_blocks ADD COLUMN updated_by TEXT NOT NULL DEFAULT 'legacy';
    `,
  },
  {
    version: 6,
    name: 'process_owned_work_and_analysis_lock',
    sql: `
      CREATE TABLE worker_owners (
        owner_id TEXT PRIMARY KEY, host_id TEXT NOT NULL, pid INTEGER NOT NULL,
        start_token TEXT NOT NULL, last_seen_at TEXT NOT NULL, closed_at TEXT
      );
      ALTER TABLE jobs ADD COLUMN owner_id TEXT;
      ALTER TABLE analysis_snapshots ADD COLUMN owner_id TEXT;
      CREATE TABLE analysis_locks (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        owner_id TEXT NOT NULL, acquired_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 7,
    name: 'link_origins_and_missing_code_references',
    sql: `
      ALTER TABLE entity_links ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
      CREATE TABLE entity_link_origins (
        link_id TEXT NOT NULL REFERENCES entity_links(id) ON DELETE CASCADE,
        origin TEXT NOT NULL,
        PRIMARY KEY(link_id, origin)
      );
      -- Old rows have no reliable ownership information: preserve them as manual links.
      INSERT INTO entity_link_origins(link_id, origin) SELECT id, 'manual' FROM entity_links;
    `,
  },
  {
    version:8, name:'work_sessions_and_knowledge_revisions',
    sql:`
      CREATE TABLE work_sessions (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active',
        revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_sessions_project_recent ON work_sessions(project_id,updated_at DESC);
      ALTER TABLE knowledge_items ADD COLUMN session_id TEXT REFERENCES work_sessions(id) ON DELETE SET NULL;
      ALTER TABLE knowledge_items ADD COLUMN execution_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE knowledge_items ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
      CREATE INDEX idx_knowledge_session ON knowledge_items(project_id,session_id);
      CREATE TRIGGER knowledge_session_insert BEFORE INSERT ON knowledge_items
      WHEN NEW.session_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM work_sessions WHERE id=NEW.session_id AND project_id=NEW.project_id)
      BEGIN SELECT RAISE(ABORT,'Session must belong to the same project'); END;
      CREATE TRIGGER knowledge_session_update BEFORE UPDATE OF session_id,project_id ON knowledge_items
      WHEN NEW.session_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM work_sessions WHERE id=NEW.session_id AND project_id=NEW.project_id)
      BEGIN SELECT RAISE(ABORT,'Session must belong to the same project'); END;
    `,
  },
  {
    version: 9,
    name: 'wiki_page_hierarchy',
    sql: `
      ALTER TABLE wiki_pages ADD COLUMN parent_id TEXT REFERENCES wiki_pages(id) ON DELETE SET NULL;
      CREATE INDEX idx_wiki_parent ON wiki_pages(project_id, parent_id);
    `,
  },
  {
    version: 10,
    name: 'code_node_descriptions',
    sql: `
      CREATE TABLE IF NOT EXISTS code_node_descriptions (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        canonical_key TEXT NOT NULL,
        summary TEXT NOT NULL,
        details_md TEXT NOT NULL DEFAULT '',
        key_points_json TEXT NOT NULL DEFAULT '[]',
        content_hash TEXT,
        source TEXT NOT NULL DEFAULT 'ai',
        updated_by TEXT NOT NULL DEFAULT 'system',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (project_id, canonical_key)
      );
      CREATE INDEX IF NOT EXISTS idx_code_node_descriptions_project
        ON code_node_descriptions(project_id, updated_at DESC);
    `,
  },
  {
    version: 11,
    name: 'workspace_conversations',
    sql: `
      CREATE TABLE workspace_conversations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        root_path TEXT NOT NULL,
        tool TEXT NOT NULL CHECK(tool IN ('Codex', 'Claude Code')),
        created_at TEXT NOT NULL
      );
      CREATE INDEX workspace_chat_jobs ON jobs(project_id, json_extract(payload_json, '$.chatId'))
        WHERE type = 'workspace.codex' AND json_valid(payload_json);
    `,
  },
];
