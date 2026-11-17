import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** DB lives outside any Git repository: ~/.devatlas/devatlas.db unless DEVATLAS_DB is set. */
export function defaultDbPath(): string {
  return process.env.DEVATLAS_DB ?? path.join(os.homedir(), '.devatlas', 'devatlas.db');
}

// Each entry migrates user_version N -> N+1. Append only.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE projects (
    id            INTEGER PRIMARY KEY,
    name          TEXT NOT NULL UNIQUE,
    root_path     TEXT NOT NULL UNIQUE,
    created_at    TEXT NOT NULL,
    analyzed_at   TEXT,
    analysis_stats TEXT            -- JSON summary of the last analysis
  );

  -- Code graph nodes: file | module | function | class | method | component
  CREATE TABLE nodes (
    id             INTEGER PRIMARY KEY,
    project_id     INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind           TEXT NOT NULL,
    name           TEXT NOT NULL,
    qualified_name TEXT NOT NULL,  -- file: rel path; symbol: path#Name / path#Class.method; module: package name
    file_path      TEXT,
    parent_id      INTEGER REFERENCES nodes(id) ON DELETE CASCADE,
    start_line     INTEGER,
    end_line       INTEGER,
    exported       INTEGER NOT NULL DEFAULT 0,
    signature      TEXT,
    UNIQUE (project_id, qualified_name)
  );
  CREATE INDEX nodes_project_name ON nodes(project_id, name);

  -- Code graph edges: imports | calls | renders (only statically resolved targets)
  CREATE TABLE edges (
    id         INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    source_id  INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    target_id  INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    line       INTEGER,            -- first occurrence in the source file
    count      INTEGER NOT NULL DEFAULT 1,
    detail     TEXT
  );
  CREATE INDEX edges_source ON edges(source_id);
  CREATE INDEX edges_target ON edges(target_id);
  CREATE INDEX edges_project_kind ON edges(project_id, kind);
  `,
];

export function openDb(file = defaultDbPath()): DatabaseSync {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}
