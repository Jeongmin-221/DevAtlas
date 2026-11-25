import type { ApiTokenSummary, TokenScope } from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import { generateSecretToken, newId, nowIso, sha256Hex } from '../utils/id.js';

export interface AuthPrincipal {
  tokenId: string;
  name: string;
  scopes: TokenScope[];
  authType: 'token' | 'session' | 'disabled';
}

interface TokenRow {
  id: string;
  name: string;
  token_hash: string;
  scopes_json: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export class AuthService {
  constructor(private readonly database: DevAtlasDatabase) {}

  public hasScope(scopes: TokenScope[], required: TokenScope): boolean {
    if (scopes.includes('admin')) return true;
    if (required === 'read') return scopes.includes('read') || scopes.includes('write');
    if (required === 'write') return scopes.includes('write');
    return false;
  }

  public ensureBootstrapToken(plainToken: string, name = 'bootstrap-admin'): ApiTokenSummary {
    const hash = sha256Hex(plainToken);
    const existing = this.database.db
      .prepare('SELECT * FROM api_tokens WHERE token_hash = ?')
      .get(hash) as TokenRow | undefined;

    if (existing) {
      if (existing.revoked_at) {
        this.database.db
          .prepare('UPDATE api_tokens SET revoked_at = NULL WHERE id = ?')
          .run(existing.id);
      }
      return this.mapTokenRow({ ...existing, revoked_at: null });
    }

    const id = newId('tok');
    const createdAt = nowIso();
    const scopes: TokenScope[] = ['read', 'write', 'admin'];
    this.database.db
      .prepare(
        `INSERT INTO api_tokens (id, name, token_hash, scopes_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, name, hash, JSON.stringify(scopes), createdAt);

    return {
      id,
      name,
      scopes,
      lastUsedAt: null,
      revokedAt: null,
      createdAt,
    };
  }

  public createToken(name: string, scopes: TokenScope[]): { token: string; summary: ApiTokenSummary } {
    const plainToken = generateSecretToken('dat');
    const hash = sha256Hex(plainToken);
    const id = newId('tok');
    const createdAt = nowIso();
    const uniqueScopes = Array.from(new Set(scopes));

    this.database.db
      .prepare(
        `INSERT INTO api_tokens (id, name, token_hash, scopes_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, name, hash, JSON.stringify(uniqueScopes), createdAt);

    return {
      token: plainToken,
      summary: {
        id,
        name,
        scopes: uniqueScopes,
        lastUsedAt: null,
        revokedAt: null,
        createdAt,
      },
    };
  }

  public verifyToken(plainToken: string): AuthPrincipal | null {
    if (!plainToken.trim()) return null;
    const hash = sha256Hex(plainToken.trim());
    const row = this.database.db
      .prepare('SELECT * FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL')
      .get(hash) as TokenRow | undefined;

    if (!row) return null;

    this.database.db
      .prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?')
      .run(nowIso(), row.id);

    return {
      tokenId: row.id,
      name: row.name,
      scopes: JSON.parse(row.scopes_json) as TokenScope[],
      authType: 'token',
    };
  }

  public revokeToken(tokenId: string): boolean {
    const now = nowIso();
    const res = this.database.db
      .prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(now, tokenId);
    this.database.db.prepare('DELETE FROM auth_sessions WHERE token_id = ?').run(tokenId);
    return Number(res.changes ?? 0) > 0;
  }

  public listTokens(): ApiTokenSummary[] {
    const rows = this.database.db
      .prepare('SELECT * FROM api_tokens ORDER BY created_at DESC')
      .all() as unknown as TokenRow[];
    return rows.map((r) => this.mapTokenRow(r));
  }

  public hasActiveTokens(): boolean {
    const row = this.database.db
      .prepare('SELECT COUNT(*) as cnt FROM api_tokens WHERE revoked_at IS NULL')
      .get() as { cnt: number };
    return Number(row.cnt) > 0;
  }

  public createSession(tokenId: string, ttlHours = 168): { sessionToken: string; expiresAt: string } {
    const sessionToken = generateSecretToken('das');
    const sessionHash = sha256Hex(sessionToken);
    const id = newId('ses');
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();

    this.database.db
      .prepare(
        `INSERT INTO auth_sessions (id, token_id, session_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, tokenId, sessionHash, expiresAt, createdAt);

    return { sessionToken, expiresAt };
  }

  public verifySession(sessionToken: string): AuthPrincipal | null {
    if (!sessionToken.trim()) return null;
    const sessionHash = sha256Hex(sessionToken.trim());
    const now = nowIso();

    const row = this.database.db
      .prepare(
        `SELECT t.id, t.name, t.scopes_json, s.expires_at
         FROM auth_sessions s
         JOIN api_tokens t ON t.id = s.token_id
         WHERE s.session_hash = ? AND t.revoked_at IS NULL AND s.expires_at > ?`,
      )
      .get(sessionHash, now) as { id: string; name: string; scopes_json: string; expires_at: string } | undefined;

    if (!row) return null;

    return {
      tokenId: row.id,
      name: row.name,
      scopes: JSON.parse(row.scopes_json) as TokenScope[],
      authType: 'session',
    };
  }

  public deleteSession(sessionToken: string): void {
    const sessionHash = sha256Hex(sessionToken.trim());
    this.database.db.prepare('DELETE FROM auth_sessions WHERE session_hash = ?').run(sessionHash);
  }

  public pruneExpiredSessions(): number {
    const res = this.database.db
      .prepare('DELETE FROM auth_sessions WHERE expires_at <= ?')
      .run(nowIso());
    return Number(res.changes ?? 0);
  }

  private mapTokenRow(row: TokenRow): ApiTokenSummary {
    return {
      id: row.id,
      name: row.name,
      scopes: JSON.parse(row.scopes_json) as TokenScope[],
      lastUsedAt: row.last_used_at,
      revokedAt: row.revoked_at,
      createdAt: row.created_at,
    };
  }
}
