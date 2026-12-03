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
  {
    version: 12,
    name: 'library_layout_settings',
    sql: `
      CREATE TABLE IF NOT EXISTS library_layout_settings (
        scope TEXT PRIMARY KEY,
        config_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 13,
    name: 'orchestration_runs',
    sql: `
      CREATE TABLE IF NOT EXISTS orchestration_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        goal TEXT NOT NULL,
        orchestrator_tool TEXT NOT NULL CHECK(orchestrator_tool IN ('Codex', 'Claude Code', 'Antigravity')),
        worker_tools_json TEXT NOT NULL DEFAULT '["Codex"]',
        status TEXT NOT NULL DEFAULT 'queued',
        branch_name TEXT,
        base_commit TEXT,
        commit_sha TEXT,
        verify_command TEXT,
        verify_output TEXT,
        summary TEXT,
        error_message TEXT,
        context_summary TEXT,
        knowledge_ids_json TEXT NOT NULL DEFAULT '[]',
        require_plan_approval INTEGER NOT NULL DEFAULT 0,
        max_concurrency INTEGER NOT NULL DEFAULT 3,
        plan_json TEXT,
        patch_text TEXT,
        patch_truncated INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_orch_runs_project ON orchestration_runs(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS orchestration_tasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES orchestration_runs(id) ON DELETE CASCADE,
        task_key TEXT NOT NULL,
        title TEXT NOT NULL,
        role TEXT NOT NULL,
        tool TEXT NOT NULL CHECK(tool IN ('Codex', 'Claude Code', 'Antigravity')),
        prompt TEXT NOT NULL,
        owned_paths_json TEXT NOT NULL DEFAULT '[]',
        depends_on_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'queued',
        summary TEXT,
        error_message TEXT,
        changed_files_json TEXT NOT NULL DEFAULT '[]',
        patch_text TEXT,
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_orch_tasks_run ON orchestration_tasks(run_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS orchestration_events (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES orchestration_runs(id) ON DELETE CASCADE,
        task_id TEXT,
        level TEXT NOT NULL DEFAULT 'info',
        phase TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_orch_events_run ON orchestration_events(run_id, created_at ASC);
    `,
  },
  {
    version: 14,
    name: 'orchestration_antigravity_tool',
    sql: `
      CREATE TABLE orchestration_runs_v14 (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        goal TEXT NOT NULL,
        orchestrator_tool TEXT NOT NULL CHECK(orchestrator_tool IN ('Codex', 'Claude Code', 'Antigravity')),
        worker_tools_json TEXT NOT NULL DEFAULT '["Codex"]',
        status TEXT NOT NULL DEFAULT 'queued',
        branch_name TEXT,
        base_commit TEXT,
        commit_sha TEXT,
        verify_command TEXT,
        verify_output TEXT,
        summary TEXT,
        error_message TEXT,
        context_summary TEXT,
        knowledge_ids_json TEXT NOT NULL DEFAULT '[]',
        require_plan_approval INTEGER NOT NULL DEFAULT 0,
        max_concurrency INTEGER NOT NULL DEFAULT 3,
        plan_json TEXT,
        patch_text TEXT,
        patch_truncated INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
      );
      INSERT INTO orchestration_runs_v14 SELECT * FROM orchestration_runs;

      CREATE TABLE orchestration_tasks_v14 (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES orchestration_runs_v14(id) ON DELETE CASCADE,
        task_key TEXT NOT NULL,
        title TEXT NOT NULL,
        role TEXT NOT NULL,
        tool TEXT NOT NULL CHECK(tool IN ('Codex', 'Claude Code', 'Antigravity')),
        prompt TEXT NOT NULL,
        owned_paths_json TEXT NOT NULL DEFAULT '[]',
        depends_on_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'queued',
        summary TEXT,
        error_message TEXT,
        changed_files_json TEXT NOT NULL DEFAULT '[]',
        patch_text TEXT,
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO orchestration_tasks_v14 SELECT * FROM orchestration_tasks;

      CREATE TABLE orchestration_events_v14 (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES orchestration_runs_v14(id) ON DELETE CASCADE,
        task_id TEXT,
        level TEXT NOT NULL DEFAULT 'info',
        phase TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      INSERT INTO orchestration_events_v14 SELECT * FROM orchestration_events;

      DROP TABLE orchestration_events;
      DROP TABLE orchestration_tasks;
      DROP TABLE orchestration_runs;

      ALTER TABLE orchestration_runs_v14 RENAME TO orchestration_runs;
      ALTER TABLE orchestration_tasks_v14 RENAME TO orchestration_tasks;
      ALTER TABLE orchestration_events_v14 RENAME TO orchestration_events;

      CREATE INDEX IF NOT EXISTS idx_orch_runs_project ON orchestration_runs(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_orch_tasks_run ON orchestration_tasks(run_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_orch_events_run ON orchestration_events(run_id, created_at ASC);
    `,
  },
  {
    version: 15,
    name: 'orchestration_roles_and_review',
    sql: `
      CREATE TABLE IF NOT EXISTS orchestration_settings (
        scope TEXT PRIMARY KEY,
        config_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      ALTER TABLE orchestration_runs ADD COLUMN review_verdict TEXT;
      ALTER TABLE orchestration_runs ADD COLUMN review_summary TEXT;
      ALTER TABLE orchestration_runs ADD COLUMN rework_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE orchestration_runs ADD COLUMN max_reworks INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE orchestration_runs ADD COLUMN role_config_json TEXT;
      ALTER TABLE orchestration_tasks ADD COLUMN model TEXT;
    `,
  },
  {
    version: 16,
    name: 'registered_devices_auth',
    sql: `
      CREATE TABLE IF NOT EXISTS registered_devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin', 'member')),
        status TEXT NOT NULL CHECK(status IN ('pending', 'active', 'revoked')),
        token_hash TEXT UNIQUE,
        claim_secret_hash TEXT UNIQUE,
        user_agent_summary TEXT,
        created_by TEXT NOT NULL DEFAULT 'self',
        created_at TEXT NOT NULL,
        approved_at TEXT,
        last_seen_at TEXT,
        revoked_at TEXT,
        expires_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_registered_devices_status ON registered_devices(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS device_enrollment_codes (
        id TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin', 'member')),
        created_by TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        used_by_device_id TEXT REFERENCES registered_devices(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_device_enroll_codes_expires ON device_enrollment_codes(expires_at DESC);
    `,
  },
  {
    version: 17,
    name: 'workspace_sessions_v2',
    sql: `
      CREATE TABLE workspace_conversations_v17 (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        root_path TEXT NOT NULL,
        tool TEXT NOT NULL CHECK(tool IN ('Codex', 'Claude Code', 'Antigravity')),
        model TEXT,
        cli_session_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT
      );
      INSERT INTO workspace_conversations_v17 (
        id, project_id, name, root_path, tool, model, cli_session_id, created_at, updated_at
      )
      SELECT id, project_id, name, root_path, tool, NULL, NULL, created_at, created_at
      FROM workspace_conversations;
      DROP TABLE workspace_conversations;
      ALTER TABLE workspace_conversations_v17 RENAME TO workspace_conversations;
      CREATE INDEX IF NOT EXISTS idx_workspace_conversations_project
        ON workspace_conversations(project_id, updated_at DESC);

      ALTER TABLE orchestration_runs ADD COLUMN title TEXT;
    `,
  },
  {
    version: 18,
    name: 'ai_conversation_sessions_v1',
    sql: `
      CREATE TABLE IF NOT EXISTS ai_sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'auto' CHECK(mode IN ('auto', 'single')),
        preferred_tool TEXT CHECK(preferred_tool IS NULL OR preferred_tool IN ('Codex', 'Claude Code', 'Antigravity')),
        preferred_model TEXT,
        provider_sessions_json TEXT NOT NULL DEFAULT '{}',
        context_summary TEXT,
        working_base_commit TEXT,
        working_patch_text TEXT,
        working_patch_truncated INTEGER NOT NULL DEFAULT 0,
        working_changed_files_json TEXT NOT NULL DEFAULT '[]',
        working_branch_name TEXT,
        last_commit_sha TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_sessions_project_updated
        ON ai_sessions(project_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS ai_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL,
        run_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_messages_session_created
        ON ai_messages(session_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS ai_runs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_message_id TEXT NOT NULL REFERENCES ai_messages(id) ON DELETE CASCADE,
        assistant_message_id TEXT,
        request_id TEXT,
        intent TEXT NOT NULL DEFAULT 'chat' CHECK(intent IN ('chat', 'project_explain', 'code_analysis', 'small_edit', 'dev_task', 'complex_dev', 'commit_request', 'rework')),
        execution_mode TEXT NOT NULL DEFAULT 'direct_answer' CHECK(execution_mode IN ('direct_answer', 'readonly_research', 'single_worker', 'multi_agent', 'commit_flow')),
        status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'routing', 'running', 'awaiting_approval', 'verifying', 'reviewing', 'completed', 'failed', 'cancelled')),
        tool TEXT CHECK(tool IS NULL OR tool IN ('Codex', 'Claude Code', 'Antigravity')),
        model TEXT,
        is_write_operation INTEGER NOT NULL DEFAULT 0,
        dispatches_robot INTEGER NOT NULL DEFAULT 0,
        plan_json TEXT,
        summary TEXT,
        streaming_text TEXT,
        changed_files_json TEXT NOT NULL DEFAULT '[]',
        patch_text TEXT,
        patch_truncated INTEGER NOT NULL DEFAULT 0,
        base_commit TEXT,
        verify_command TEXT,
        verify_output TEXT,
        review_verdict TEXT CHECK(review_verdict IS NULL OR review_verdict IN ('approved', 'changes_requested')),
        review_summary TEXT,
        error_message TEXT,
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_runs_session_created
        ON ai_runs(session_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_ai_runs_project_status
        ON ai_runs(project_id, status, updated_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_runs_session_request
        ON ai_runs(session_id, request_id)
        WHERE request_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS ai_tasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
        task_key TEXT NOT NULL,
        title TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('research', 'implement', 'test', 'review')),
        tool TEXT NOT NULL CHECK(tool IN ('Codex', 'Claude Code', 'Antigravity')),
        model TEXT,
        prompt TEXT NOT NULL,
        owned_paths_json TEXT NOT NULL DEFAULT '[]',
        depends_on_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'running', 'completed', 'failed', 'skipped', 'cancelled')),
        summary TEXT,
        error_message TEXT,
        changed_files_json TEXT NOT NULL DEFAULT '[]',
        patch_text TEXT,
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_tasks_run_created
        ON ai_tasks(run_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS ai_approvals (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('plan_execution', 'git_commit')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'superseded', 'expired')),
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        decision_note TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_approvals_session_status
        ON ai_approvals(session_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS ai_run_events (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
        task_id TEXT,
        level TEXT NOT NULL DEFAULT 'info' CHECK(level IN ('info', 'warn', 'error', 'success')),
        phase TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_run_events_run_created
        ON ai_run_events(run_id, created_at ASC);
    `,
  },
];
