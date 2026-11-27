import fs from 'node:fs';
import os from 'node:os';

export interface WorkerOwnerRow {
  owner_id: string;
  host_id: string;
  pid: number;
  start_token: string;
  last_seen_at: string;
  closed_at: string | null;
}

export function hostIdentity(): string {
  return os.hostname();
}

export function processStartToken(pid: number): string {
  if (process.platform !== 'linux') return '';
  const boot = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  return `${boot}:${stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/)[19]}`;
}

/** Local-process proof avoids expiring a healthy owner during a long CPU-bound scan. */
export function isWorkerAlive(owner: WorkerOwnerRow): boolean {
  if (owner.closed_at) return false;
  // Do not guess about processes on another host. This DB is a local-host store.
  if (owner.host_id !== hostIdentity()) return true;
  try {
    process.kill(owner.pid, 0);
    return !owner.start_token || processStartToken(owner.pid) === owner.start_token;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM' || (error as NodeJS.ErrnoException).code === 'EACCES';
  }
}
