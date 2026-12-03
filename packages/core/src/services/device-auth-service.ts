import crypto from 'node:crypto';
import {
  CreateDeviceEnrollCodeInputSchema,
  EnrollDeviceInputSchema,
  RequestDeviceApprovalInputSchema,
  type DeviceEnrollmentCodeSummary,
  type DeviceRole,
  type DeviceStatus,
  type RegisteredDevice,
} from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';

interface DeviceRow {
  id: string;
  name: string;
  role: DeviceRole;
  status: DeviceStatus;
  token_hash: string | null;
  claim_secret_hash: string | null;
  user_agent_summary: string | null;
  created_by: string;
  created_at: string;
  approved_at: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
  expires_at: string | null;
}

interface EnrollCodeRow {
  id: string;
  code_hash: string;
  label: string;
  role: DeviceRole;
  created_by: string;
  expires_at: string;
  used_at: string | null;
  used_by_device_id: string | null;
  created_at: string;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const DEVICE_TTL_DAYS = 180;
const PENDING_TTL_MINUTES = 15;
const MAX_PENDING_REQUESTS = 5;

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function generateOneTimeCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    chars += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return `DA-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function summarizeUserAgent(ua?: string | null): string | null {
  if (!ua || !ua.trim()) return null;
  const s = ua.trim();
  const os = /iPhone|iPad/i.test(s)
    ? 'iOS'
    : /Android/i.test(s)
      ? 'Android'
      : /Mac OS X|Macintosh/i.test(s)
        ? 'macOS'
        : /Windows/i.test(s)
          ? 'Windows'
          : /Linux/i.test(s)
            ? 'Linux'
            : 'Unknown OS';
  const browser = /Edg\//i.test(s)
    ? 'Edge'
    : /Chrome\//i.test(s)
      ? 'Chrome'
      : /Safari\//i.test(s) && !/Chrome\//i.test(s)
        ? 'Safari'
        : /Firefox\//i.test(s)
          ? 'Firefox'
          : 'Browser';
  return `${os} · ${browser}`;
}

export class DeviceAuthService {
  constructor(private readonly database: DevAtlasDatabase) {}

  public hasActiveAdminDevice(): boolean {
    const now = nowIso();
    const row = this.database.db
      .prepare(
        `SELECT 1 FROM registered_devices
         WHERE role = 'admin' AND status = 'active'
           AND token_hash IS NOT NULL
           AND (expires_at IS NULL OR expires_at > ?)
         LIMIT 1`,
      )
      .get(now);
    return Boolean(row);
  }

  public listDevices(): RegisteredDevice[] {
    this.cleanupExpiredPending();
    const rows = this.database.db
      .prepare(
        `SELECT * FROM registered_devices
         ORDER BY
           CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END ASC,
           COALESCE(last_seen_at, created_at) DESC`,
      )
      .all() as unknown as DeviceRow[];
    return rows.map((r) => this.mapDevice(r));
  }

  public getDeviceById(deviceId: string): RegisteredDevice | null {
    const row = this.database.db
      .prepare('SELECT * FROM registered_devices WHERE id = ?')
      .get(deviceId) as unknown as DeviceRow | undefined;
    return row ? this.mapDevice(row) : null;
  }

  public listActiveEnrollmentCodes(): DeviceEnrollmentCodeSummary[] {
    const now = nowIso();
    const rows = this.database.db
      .prepare(
        `SELECT * FROM device_enrollment_codes
         WHERE used_at IS NULL AND expires_at > ?
         ORDER BY created_at DESC LIMIT 20`,
      )
      .all(now) as unknown as EnrollCodeRow[];
    return rows.map((r) => this.mapCode(r));
  }

  public createEnrollmentCode(input: {
    label?: string;
    role?: DeviceRole;
    createdBy: string;
    expiresInMinutes?: number;
  }): { code: string; summary: DeviceEnrollmentCodeSummary } {
    const parsed = CreateDeviceEnrollCodeInputSchema.parse({
      label: input.label ?? '새 기기',
      role: input.role ?? 'member',
      expiresInMinutes: input.expiresInMinutes ?? 10,
    });
    const id = newId('dcode');
    const code = generateOneTimeCode();
    const codeHash = sha256(normalizeCode(code));
    const now = nowIso();
    const expiresAt = new Date(Date.now() + parsed.expiresInMinutes * 60_000).toISOString();

    this.database.db
      .prepare(
        `INSERT INTO device_enrollment_codes (
          id, code_hash, label, role, created_by, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, codeHash, parsed.label, parsed.role, input.createdBy, expiresAt, now);

    const row = this.database.db
      .prepare('SELECT * FROM device_enrollment_codes WHERE id = ?')
      .get(id) as unknown as EnrollCodeRow;

    return { code, summary: this.mapCode(row) };
  }

  public enrollWithCode(input: {
    code: string;
    name: string;
    userAgentSummary?: string | null;
  }): { device: RegisteredDevice; deviceToken: string; expiresAt: string } {
    const parsed = EnrollDeviceInputSchema.parse({ code: input.code, name: input.name });
    const codeHash = sha256(normalizeCode(parsed.code));
    const now = nowIso();

    return this.database.transaction(() => {
      const codeRow = this.database.db
        .prepare('SELECT * FROM device_enrollment_codes WHERE code_hash = ?')
        .get(codeHash) as unknown as EnrollCodeRow | undefined;

      if (!codeRow) {
        throw new Error('유효하지 않은 일회성 등록 코드입니다.');
      }
      if (codeRow.used_at) {
        throw new Error('이미 사용된 등록 코드입니다. 새 코드를 발급받아 주세요.');
      }
      if (codeRow.expires_at <= now) {
        throw new Error('만료된 등록 코드입니다. 새 코드를 발급받아 주세요.');
      }

      const deviceId = newId('dev');
      const deviceToken = `dev_${crypto.randomBytes(32).toString('hex')}`;
      const tokenHash = sha256(deviceToken);
      const expiresAt = new Date(Date.now() + DEVICE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();

      this.database.db
        .prepare(
          `INSERT INTO registered_devices (
            id, name, role, status, token_hash, user_agent_summary,
            created_by, created_at, approved_at, last_seen_at, expires_at
          ) VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          deviceId,
          parsed.name,
          codeRow.role,
          tokenHash,
          input.userAgentSummary ?? null,
          codeRow.created_by,
          now,
          now,
          now,
          expiresAt,
        );

      const updated = this.database.db
        .prepare(
          `UPDATE device_enrollment_codes
           SET used_at = ?, used_by_device_id = ?
           WHERE id = ? AND used_at IS NULL`,
        )
        .run(now, deviceId, codeRow.id);

      if (updated.changes !== 1) {
        throw new Error('등록 코드 처리 중 충돌이 발생했습니다.');
      }

      return {
        device: this.getDeviceById(deviceId)!,
        deviceToken,
        expiresAt,
      };
    });
  }

  public requestApproval(input: {
    name: string;
    userAgentSummary?: string | null;
  }): { device: RegisteredDevice; claimSecret: string; expiresAt: string } {
    this.cleanupExpiredPending();
    if (!this.hasActiveAdminDevice()) {
      throw new Error('최초 관리자 기기가 아직 등록되지 않았습니다. 홈서버 터미널에서 최초 관리자 등록 코드를 발급해 주세요.');
    }
    const pendingCountRow = this.database.db
      .prepare("SELECT COUNT(*) AS cnt FROM registered_devices WHERE status = 'pending'")
      .get() as { cnt: number };
    if ((pendingCountRow?.cnt ?? 0) >= MAX_PENDING_REQUESTS) {
      throw new Error('대기 중인 기기 등록 요청이 최대치에 도달했습니다. 기존 관리자 기기에서 처리 후 다시 시도해 주세요.');
    }
    const parsed = RequestDeviceApprovalInputSchema.parse({ name: input.name });
    const deviceId = newId('dev');
    const claimSecret = `dclaim_${crypto.randomBytes(32).toString('hex')}`;
    const claimSecretHash = sha256(claimSecret);
    const now = nowIso();
    const expiresAt = new Date(Date.now() + PENDING_TTL_MINUTES * 60_000).toISOString();

    this.database.db
      .prepare(
        `INSERT INTO registered_devices (
          id, name, role, status, claim_secret_hash, user_agent_summary,
          created_by, created_at, expires_at
        ) VALUES (?, ?, 'member', 'pending', ?, ?, 'self-request', ?, ?)`,
      )
      .run(deviceId, parsed.name, claimSecretHash, input.userAgentSummary ?? null, now, expiresAt);

    return {
      device: this.getDeviceById(deviceId)!,
      claimSecret,
      expiresAt,
    };
  }

  public approvePendingDevice(
    deviceId: string,
    approverName: string,
    role: DeviceRole = 'member',
  ): RegisteredDevice | null {
    const now = nowIso();
    const claimExpires = new Date(Date.now() + PENDING_TTL_MINUTES * 60_000).toISOString();
    const res = this.database.db
      .prepare(
        `UPDATE registered_devices
         SET status = 'active', role = ?, approved_at = ?, created_by = ?, expires_at = ?
         WHERE id = ? AND status = 'pending' AND claim_secret_hash IS NOT NULL`,
      )
      .run(role, now, approverName, claimExpires, deviceId);
    if (res.changes === 0) return null;
    return this.getDeviceById(deviceId);
  }

  public checkPendingClaim(claimSecret: string): {
    state: 'pending' | 'approved_ready' | 'revoked';
    device: RegisteredDevice;
  } | null {
    const hash = sha256(claimSecret);
    const row = this.database.db
      .prepare('SELECT * FROM registered_devices WHERE claim_secret_hash = ?')
      .get(hash) as unknown as DeviceRow | undefined;
    if (!row) return null;
    const now = nowIso();
    if (row.expires_at && row.expires_at <= now) {
      this.revokeDevice(row.id);
      return null;
    }
    if (row.status === 'pending') return { state: 'pending', device: this.mapDevice(row) };
    if (row.status === 'active' && !row.token_hash) return { state: 'approved_ready', device: this.mapDevice(row) };
    return { state: 'revoked', device: this.mapDevice(row) };
  }

  public claimApprovedDevice(
    claimSecret: string,
  ): { device: RegisteredDevice; deviceToken: string; expiresAt: string } | null {
    const hash = sha256(claimSecret);
    const now = nowIso();

    return this.database.transaction(() => {
      const row = this.database.db
        .prepare(
          `SELECT * FROM registered_devices
           WHERE claim_secret_hash = ? AND status = 'active' AND token_hash IS NULL`,
        )
        .get(hash) as unknown as DeviceRow | undefined;
      if (!row) return null;
      if (row.expires_at && row.expires_at <= now) {
        this.revokeDevice(row.id);
        return null;
      }

      const deviceToken = `dev_${crypto.randomBytes(32).toString('hex')}`;
      const tokenHash = sha256(deviceToken);
      const expiresAt = new Date(Date.now() + DEVICE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();

      const updated = this.database.db
        .prepare(
          `UPDATE registered_devices
           SET token_hash = ?, claim_secret_hash = NULL, last_seen_at = ?, expires_at = ?
           WHERE id = ? AND token_hash IS NULL`,
        )
        .run(tokenHash, now, expiresAt, row.id);
      if (updated.changes !== 1) return null;

      return {
        device: this.getDeviceById(row.id)!,
        deviceToken,
        expiresAt,
      };
    });
  }

  public verifyDeviceToken(rawToken: string): RegisteredDevice | null {
    if (!rawToken || !rawToken.startsWith('dev_')) return null;
    const hash = sha256(rawToken);
    const row = this.database.db
      .prepare("SELECT * FROM registered_devices WHERE token_hash = ? AND status = 'active'")
      .get(hash) as unknown as DeviceRow | undefined;
    if (!row) return null;

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (row.expires_at && row.expires_at <= now) {
      return null;
    }

    // 마지막 접속일은 60초 간격으로 갱신해 읽기 부하 최소화
    const lastSeenMs = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
    if (!lastSeenMs || nowMs - lastSeenMs >= 60_000) {
      this.database.db
        .prepare('UPDATE registered_devices SET last_seen_at = ? WHERE id = ?')
        .run(now, row.id);
      row.last_seen_at = now;
    }

    return this.mapDevice(row);
  }

  public revokeDevice(deviceId: string): boolean {
    const now = nowIso();
    const res = this.database.db
      .prepare(
        `UPDATE registered_devices
         SET status = 'revoked', revoked_at = ?, token_hash = NULL, claim_secret_hash = NULL
         WHERE id = ? AND status != 'revoked'`,
      )
      .run(now, deviceId);
    return res.changes > 0;
  }

  public revokeAllDevices(): number {
    const now = nowIso();
    const res = this.database.db
      .prepare(
        `UPDATE registered_devices
         SET status = 'revoked', revoked_at = ?, token_hash = NULL, claim_secret_hash = NULL
         WHERE status != 'revoked'`,
      )
      .run(now);
    this.database.db.prepare('DELETE FROM device_enrollment_codes WHERE used_at IS NULL').run();
    return Number(res.changes);
  }

  public renameDevice(deviceId: string, name: string): RegisteredDevice | null {
    const trimmed = name.trim().slice(0, 80);
    if (!trimmed) return null;
    const res = this.database.db
      .prepare('UPDATE registered_devices SET name = ? WHERE id = ?')
      .run(trimmed, deviceId);
    if (res.changes === 0) return null;
    return this.getDeviceById(deviceId);
  }

  public revokeEnrollmentCode(codeId: string): boolean {
    const res = this.database.db
      .prepare('DELETE FROM device_enrollment_codes WHERE id = ? AND used_at IS NULL')
      .run(codeId);
    return res.changes > 0;
  }

  private cleanupExpiredPending(): void {
    const now = nowIso();
    this.database.db
      .prepare(
        `UPDATE registered_devices
         SET status = 'revoked', revoked_at = ?, claim_secret_hash = NULL
         WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= ?`,
      )
      .run(now, now);
  }

  private mapDevice(row: DeviceRow): RegisteredDevice {
    return {
      id: row.id,
      name: row.name,
      role: row.role,
      status: row.status,
      userAgentSummary: row.user_agent_summary,
      createdBy: row.created_by,
      createdAt: row.created_at,
      approvedAt: row.approved_at,
      lastSeenAt: row.last_seen_at,
      revokedAt: row.revoked_at,
    };
  }

  private mapCode(row: EnrollCodeRow): DeviceEnrollmentCodeSummary {
    return {
      id: row.id,
      label: row.label,
      role: row.role,
      createdBy: row.created_by,
      expiresAt: row.expires_at,
      usedAt: row.used_at,
      createdAt: row.created_at,
    };
  }
}
