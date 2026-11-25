import { createHash, randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function encodeTime(nowMs: number, length = 10): string {
  let mod = nowMs;
  let str = '';
  for (let i = length - 1; i >= 0; i -= 1) {
    str = CROCKFORD[mod % 32] + str;
    mod = Math.floor(mod / 32);
  }
  return str;
}

function encodeRandom(length = 16): string {
  const bytes = randomBytes(length);
  let str = '';
  for (let i = 0; i < length; i += 1) {
    str += CROCKFORD[(bytes[i] ?? 0) & 31];
  }
  return str;
}

export function newId(prefix: string): string {
  return `${prefix}_${encodeTime(Date.now())}${encodeRandom(16)}`;
}

export function generateSecretToken(prefix = 'dat'): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`;
}

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

export function nowIso(): string {
  return new Date().toISOString();
}
