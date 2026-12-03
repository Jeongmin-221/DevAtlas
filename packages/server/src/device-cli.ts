#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createCoreContext } from '@devatlas/core';

function loadProdDbPath(): string {
  if (process.env.DEVATLAS_DB_PATH) return process.env.DEVATLAS_DB_PATH;
  const envFile = '/home/jeongmin/.config/devatlas/production.env';
  if (fs.existsSync(envFile)) {
    const text = fs.readFileSync(envFile, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith('DEVATLAS_DATA_DIR=')) {
        const dir = trimmed.slice('DEVATLAS_DATA_DIR='.length).replace(/^["']|["']$/g, '').trim();
        if (dir) return path.join(dir, 'devatlas.db');
      }
    }
  }
  return '/home/jeongmin/.local/share/devatlas/production/devatlas.db';
}

function parseArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

const [, , command, ...rest] = process.argv;
const dbPath = parseArg(rest, '--db') ?? loadProdDbPath();
const dataDir = path.dirname(dbPath);

const core = createCoreContext(
  {
    authMode: 'disabled',
    dataDir,
    dbPath,
    artifactsDir: path.join(dataDir, 'artifacts'),
  },
  { dbPathOverride: dbPath, skipRecovery: true },
);

try {
  if (command === 'issue-admin' || command === 'issue-member' || command === 'recover-admin') {
    const isRecover = command === 'recover-admin';
    const role = command === 'issue-member' ? 'member' : 'admin';
    const revokeAll = isRecover && rest.includes('--revoke-all');
    if (revokeAll) {
      const count = core.devices.revokeAllDevices();
      console.log(`기존 등록 기기 및 대기 요청 ${count}건을 모두 즉시 폐기했습니다.`);
    }
    const label = parseArg(rest, '--name') ?? (isRecover ? '복구 관리자 기기' : role === 'admin' ? '관리자 기기' : '등록 기기');
    const minsRaw = Number(parseArg(rest, '--minutes') ?? '10');
    const expiresInMinutes = Number.isFinite(minsRaw) ? Math.min(30, Math.max(1, Math.round(minsRaw))) : 10;
    const issued = core.devices.createEnrollmentCode({
      label,
      role,
      expiresInMinutes,
      createdBy: isRecover ? 'home-server-recovery-cli' : 'home-server-cli',
    });
    console.log('');
    console.log(isRecover ? '=== DevAtlas 관리자 긴급 복구 코드 발급 완료 ===' : '=== DevAtlas 일회성 기기 등록 코드 발급 완료 ===');
    console.log(`권한      : ${role === 'admin' ? '관리자 (admin)' : '일반 기기 (member)'}`);
    console.log(`라벨      : ${issued.summary.label}`);
    console.log(`등록 코드 : ${issued.code}`);
    console.log(`만료 시각 : ${issued.summary.expiresAt} (${expiresInMinutes}분, 1회용)`);
    console.log('');
    console.log('브라우저에서 DevAtlas 접속 → 기기 등록 화면에서 위 코드를 입력해 등록하세요.');
  } else if (command === 'revoke-all') {
    const count = core.devices.revokeAllDevices();
    console.log(`모든 기기 인증 및 미사용 코드가 즉시 폐기되었습니다. (폐기 기기 ${count}건)`);
  } else if (command === 'list') {
    const devices = core.devices.listDevices();
    if (!devices.length) {
      console.log('등록된 기기가 없습니다.');
    } else {
      for (const d of devices) {
        console.log(
          `${d.id}\t${d.status}\t${d.role}\t${d.name}\tcreated=${d.createdAt}\tlastSeen=${d.lastSeenAt ?? '-'}`,
        );
      }
    }
  } else if (command === 'approve') {
    const deviceId = rest[0];
    if (!deviceId) {
      console.error('사용법: device-cli approve <deviceId> [--role admin|member]');
      process.exitCode = 1;
    } else {
      const role = parseArg(rest, '--role') === 'admin' ? 'admin' : 'member';
      const approved = core.devices.approvePendingDevice(deviceId, 'home-server-cli', role);
      if (!approved) {
        console.error('승인 대기 중인 기기를 찾을 수 없습니다:', deviceId);
        process.exitCode = 1;
      } else {
        console.log(`승인 완료: ${approved.id} (${approved.name}, role=${approved.role})`);
      }
    }
  } else if (command === 'revoke') {
    const deviceId = rest[0];
    if (!deviceId) {
      console.error('사용법: device-cli revoke <deviceId>');
      process.exitCode = 1;
    } else {
      const ok = core.devices.revokeDevice(deviceId);
      if (!ok) {
        console.error('기기를 찾을 수 없거나 이미 폐기되었습니다:', deviceId);
        process.exitCode = 1;
      } else {
        console.log(`폐기 완료 (즉시 차단됨): ${deviceId}`);
      }
    }
  } else {
    console.log('사용법:');
    console.log('  devatlas-device issue-admin [--name "내 PC"] [--minutes 10]');
    console.log('  devatlas-device recover-admin [--name "복구 PC"] [--revoke-all] [--minutes 10]');
    console.log('  devatlas-device issue-member [--name "모바일"] [--minutes 10]');
    console.log('  devatlas-device list');
    console.log('  devatlas-device approve <deviceId> [--role admin|member]');
    console.log('  devatlas-device revoke <deviceId>');
    console.log('  devatlas-device revoke-all');
    process.exitCode = 1;
  }
} finally {
  core.close();
}
