import React, { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  KeyRound,
  Laptop,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { DeviceRole } from '@devatlas/shared';
import { api } from '../../api/client';

const field = 'w-full rounded-lg border border-[var(--bg-3)] bg-[var(--bg-1)] px-3 py-2 text-sm';

function formatTime(iso: string | null): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('ko-KR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function defaultDeviceName(): string {
  if (typeof navigator === 'undefined') return '내 기기';
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return '내 iPhone';
  if (/iPad/i.test(ua)) return '내 iPad';
  if (/Android/i.test(ua)) return '내 Android';
  if (/Macintosh|Mac OS X/i.test(ua)) return '내 Mac';
  if (/Windows/i.test(ua)) return '내 Windows PC';
  return '내 Linux PC';
}

export const DevicesSettingsSection: React.FC = () => {
  const queryClient = useQueryClient();
  const [enrollCode, setEnrollCode] = useState('');
  const [deviceName, setDeviceName] = useState(defaultDeviceName);
  const [requestName, setRequestName] = useState(defaultDeviceName);
  const [newCodeLabel, setNewCodeLabel] = useState('추가 기기');
  const [newCodeRole, setNewCodeRole] = useState<DeviceRole>('member');
  const [issuedCode, setIssuedCode] = useState<{ code: string; expiresAt: string; role: DeviceRole } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const statusQuery = useQuery({
    queryKey: ['device-status'],
    queryFn: () => api.devices.status(),
    refetchInterval: (query) => {
      const pendingState = query.state.data?.pending?.state;
      return pendingState === 'pending' || pendingState === 'approved_ready' ? 2500 : false;
    },
  });

  const registered = Boolean(statusQuery.data?.registered);
  const isAdminDevice = Boolean(statusQuery.data?.isAdminDevice);
  const hasAdminDevice = Boolean(statusQuery.data?.hasAdminDevice);
  const currentDevice = statusQuery.data?.device ?? null;
  const pending = statusQuery.data?.pending ?? null;

  const listQuery = useQuery({
    queryKey: ['devices-list'],
    queryFn: () => api.devices.list(),
    enabled: registered,
    refetchInterval: isAdminDevice ? 8000 : false,
  });

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['device-status'] });
    void queryClient.invalidateQueries({ queryKey: ['devices-list'] });
  };

  const enrollMutation = useMutation({
    mutationFn: () => api.devices.enroll({ code: enrollCode.trim(), name: deviceName.trim() }),
    onSuccess: () => {
      setEnrollCode('');
      refreshAll();
    },
  });

  const requestMutation = useMutation({
    mutationFn: () => api.devices.requestApproval(requestName.trim()),
    onSuccess: refreshAll,
  });

  const claimMutation = useMutation({
    mutationFn: () => api.devices.claim(),
    onSuccess: refreshAll,
  });

  // 관리자가 승인 완료하면 대기 중 기기가 자동으로 1회용 기기 인증 쿠키를 수령
  useEffect(() => {
    if (pending?.state === 'approved_ready' && !claimMutation.isPending && !claimMutation.isSuccess) {
      claimMutation.mutate();
    }
  }, [pending?.state]);

  const logoutMutation = useMutation({
    mutationFn: () => api.devices.logout(),
    onSuccess: refreshAll,
  });

  const issueCodeMutation = useMutation({
    mutationFn: () =>
      api.devices.createEnrollCode({
        label: newCodeLabel.trim() || '추가 기기',
        role: newCodeRole,
        expiresInMinutes: 10,
      }),
    onSuccess: (res) => {
      setIssuedCode({ code: res.code, expiresAt: res.summary.expiresAt, role: res.summary.role });
      void queryClient.invalidateQueries({ queryKey: ['devices-list'] });
    },
  });

  const approveMutation = useMutation({
    mutationFn: ({ deviceId, role }: { deviceId: string; role: DeviceRole }) => api.devices.approve(deviceId, role),
    onSuccess: refreshAll,
  });

  const revokeMutation = useMutation({
    mutationFn: (deviceId: string) => api.devices.revoke(deviceId),
    onSuccess: refreshAll,
  });

  const onEnrollSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!enrollCode.trim() || !deviceName.trim()) return;
    enrollMutation.mutate();
  };

  const onRequestSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!requestName.trim()) return;
    requestMutation.mutate();
  };

  const copyIssuedCode = () => {
    if (!issuedCode) return;
    void navigator.clipboard?.writeText(issuedCode.code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const devices = listQuery.data?.devices ?? [];
  const pendingDevices = devices.filter((d) => d.status === 'pending');
  const activeDevices = devices.filter((d) => d.status === 'active');
  const revokedDevices = devices.filter((d) => d.status === 'revoked');

  return (
    <div className="flex flex-col gap-4">
      {/* 현재 기기 상태 카드 */}
      <div className="panel flex flex-wrap items-center gap-3" style={{ padding: '14px 16px' }}>
        <span
          className={`inline-flex h-9 w-9 items-center justify-center rounded-full ${
            registered ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'
          }`}
        >
          {registered ? <ShieldCheck size={18} /> : <ShieldAlert size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            <span>{currentDevice ? currentDevice.name : '미등록 기기 (읽기 전용)'}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                registered
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-amber-500/15 text-amber-400'
              }`}
            >
              {registered ? (isAdminDevice ? '관리자 기기 · 자동 인증' : '등록 기기 · 자동 인증') : '읽기 전용'}
            </span>
          </div>
          <div className="dim mt-0.5 text-xs">
            {currentDevice
              ? `등록일 ${formatTime(currentDevice.createdAt)} · 마지막 접속 ${formatTime(currentDevice.lastSeenAt)} · 별도 키 입력 없이 AI 실행 및 승인 가능`
              : '미등록 기기에서는 조회만 가능합니다. 기기를 1회 등록하면 이후 별도 키 입력 없이 자동 인증됩니다.'}
          </div>
        </div>
        {registered && (
          <button
            type="button"
            className="btn ghost text-xs"
            disabled={logoutMutation.isPending}
            onClick={() => logoutMutation.mutate()}
          >
            <LogOut size={13} /> 이 브라우저 인증 해제
          </button>
        )}
      </div>

      {/* 미등록 기기 등록 섹션 */}
      {!registered && (
        <div className="grid gap-4">
          {!hasAdminDevice && (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs leading-relaxed">
              <div className="mb-1 font-semibold text-sky-300">최초 관리자 기기 등록 안내</div>
              <p className="m-0 text-[var(--fg-1)]">
                아직 등록된 관리자 기기가 없습니다. 홈서버 SSH 터미널에서 아래 명령으로 1회용 관리자 등록 코드를 발급받아 입력해 주세요.
              </p>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-black/30 p-2 text-[11px] text-sky-200">
                /home/jeongmin/.local/share/devatlas/runtimes/node-v24.22.3-linux-x64/bin/node /home/jeongmin/projects/DevAtlas/packages/server/dist/device-cli.js issue-admin --name &quot;내 메인 PC&quot;
              </pre>
            </div>
          )}

          <form className="panel grid gap-3" style={{ padding: '14px 16px' }} onSubmit={onEnrollSubmit}>
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <KeyRound size={15} /> 일회성 등록 코드로 이 기기 등록
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-xs">
                기기 이름
                <input
                  className={field}
                  required
                  maxLength={80}
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  placeholder="예: 내 메인 맥북"
                />
              </label>
              <label className="grid gap-1 text-xs">
                일회성 등록 코드
                <input
                  className={`${field} font-mono uppercase`}
                  required
                  maxLength={64}
                  value={enrollCode}
                  onChange={(e) => setEnrollCode(e.target.value)}
                  placeholder="DA-XXXX-XXXX-XXXX"
                />
              </label>
            </div>
            {enrollMutation.error && (
              <p role="alert" className="m-0 text-xs text-rose-400">{enrollMutation.error.message}</p>
            )}
            <button
              type="submit"
              className="btn primary justify-self-start text-xs"
              disabled={enrollMutation.isPending || !enrollCode.trim() || !deviceName.trim()}
            >
              {enrollMutation.isPending ? '등록 중…' : '이 기기 등록 완료'}
            </button>
          </form>

          {hasAdminDevice && (
            <div className="panel grid gap-3" style={{ padding: '14px 16px' }}>
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <UserCheck size={15} /> 기존 관리자 기기에서 승인받기
              </div>
              {pending?.state === 'pending' ? (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <strong>{pending.device.name}</strong> 등록 승인 대기 중입니다. 기존 관리자 기기의 [설정 &gt; 기기 관리]에서 승인 버튼을 누르면 이 기기가 자동으로 인증됩니다.
                </div>
              ) : (
                <form className="flex flex-wrap items-end gap-2" onSubmit={onRequestSubmit}>
                  <label className="grid min-w-[200px] flex-1 gap-1 text-xs">
                    기기 이름
                    <input
                      className={field}
                      required
                      maxLength={80}
                      value={requestName}
                      onChange={(e) => setRequestName(e.target.value)}
                      placeholder="예: 내 아이폰"
                    />
                  </label>
                  <button
                    type="submit"
                    className="btn ghost text-xs"
                    disabled={requestMutation.isPending || !requestName.trim()}
                  >
                    {requestMutation.isPending ? '요청 중…' : '관리자 승인 요청'}
                  </button>
                </form>
              )}
              {(requestMutation.error || claimMutation.error) && (
                <p role="alert" className="m-0 text-xs text-rose-400">
                  {(requestMutation.error || claimMutation.error)?.message}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* 관리자 기기 전용: 새 기기 등록 코드 발급 */}
      {isAdminDevice && (
        <div className="panel grid gap-3" style={{ padding: '14px 16px' }}>
          <div className="text-sm font-semibold">추가 기기 일회성 등록 코드 발급</div>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="grid gap-1 text-xs">
              기기 메모
              <input
                className={field}
                maxLength={80}
                value={newCodeLabel}
                onChange={(e) => setNewCodeLabel(e.target.value)}
                placeholder="예: 태블릿"
              />
            </label>
            <label className="grid gap-1 text-xs">
              부여 권한
              <select
                className={field}
                value={newCodeRole}
                onChange={(e) => setNewCodeRole(e.target.value as DeviceRole)}
              >
                <option value="member">일반 기기 (AI 실행·승인·커밋)</option>
                <option value="admin">관리자 기기 (기기 관리 포함)</option>
              </select>
            </label>
            <div className="flex items-end">
              <button
                type="button"
                className="btn primary w-full text-xs"
                disabled={issueCodeMutation.isPending}
                onClick={() => issueCodeMutation.mutate()}
              >
                <KeyRound size={13} /> {issueCodeMutation.isPending ? '발급 중…' : '1회용 코드 발급 (10분)'}
              </button>
            </div>
          </div>

          {issuedCode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
              <div className="grid gap-0.5">
                <span className="text-[11px] text-emerald-300">
                  1회용 코드 ({issuedCode.role === 'admin' ? '관리자' : '일반'} · 만료 {formatTime(issuedCode.expiresAt)})
                </span>
                <code className="font-mono text-sm font-bold tracking-wider text-emerald-200">{issuedCode.code}</code>
              </div>
              <button type="button" className="btn ghost text-xs" onClick={copyIssuedCode}>
                {copiedCode ? <><Check size={13} /> 복사됨</> : <><Copy size={13} /> 코드 복사</>}
              </button>
            </div>
          )}
          {issueCodeMutation.error && (
            <p role="alert" className="m-0 text-xs text-rose-400">{issueCodeMutation.error.message}</p>
          )}
        </div>
      )}

      {/* 관리자 기기 전용: 승인 대기 목록 */}
      {isAdminDevice && pendingDevices.length > 0 && (
        <div className="panel grid gap-2" style={{ padding: '14px 16px' }}>
          <div className="text-sm font-semibold text-amber-300">승인 대기 중인 기기 ({pendingDevices.length})</div>
          {pendingDevices.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs">
              <div>
                <div className="font-semibold">{d.name}</div>
                <div className="dim text-[11px]">
                  요청일 {formatTime(d.createdAt)}{d.userAgentSummary ? ` · ${d.userAgentSummary}` : ''}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className="btn primary text-xs"
                  disabled={approveMutation.isPending}
                  onClick={() => approveMutation.mutate({ deviceId: d.id, role: 'member' })}
                >
                  일반 승인
                </button>
                <button
                  type="button"
                  className="btn ghost text-xs"
                  disabled={approveMutation.isPending}
                  onClick={() => approveMutation.mutate({ deviceId: d.id, role: 'admin' })}
                >
                  관리자 승인
                </button>
                <button
                  type="button"
                  className="btn ghost text-xs text-rose-400"
                  disabled={revokeMutation.isPending}
                  onClick={() => revokeMutation.mutate(d.id)}
                >
                  거절
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 등록된 기기 목록 */}
      {registered && (
        <div className="flex flex-col gap-2">
          <div className="sec">등록된 기기 ({activeDevices.length} 활성 / {revokedDevices.length} 폐기)</div>
          {(approveMutation.error || revokeMutation.error) && (
            <p role="alert" className="m-0 text-xs text-rose-400">
              {(approveMutation.error || revokeMutation.error)?.message}
            </p>
          )}
          <div className="panel grid divide-y divide-[var(--line)]">
            {activeDevices.length === 0 && <div className="row dim text-xs">활성 기기가 없습니다.</div>}
            {activeDevices.map((d) => {
              const isSelf = d.id === listQuery.data?.currentDeviceId;
              return (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                      <Laptop size={13} className="shrink-0 text-[var(--fg-2)]" />
                      <span>{d.name}</span>
                      {isSelf && (
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10.5px] text-sky-300">현재 기기</span>
                      )}
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] text-emerald-400">
                        활성 · {d.role === 'admin' ? '관리자' : '일반'}
                      </span>
                    </div>
                    <div className="dim mt-0.5 text-[11px]">
                      등록일 {formatTime(d.createdAt)} · 마지막 접속 {formatTime(d.lastSeenAt)}
                      {d.userAgentSummary ? ` · ${d.userAgentSummary}` : ''}
                    </div>
                  </div>
                  {isAdminDevice && (
                    <button
                      type="button"
                      className="btn ghost text-xs text-rose-400"
                      disabled={revokeMutation.isPending}
                      onClick={() => revokeMutation.mutate(d.id)}
                    >
                      <Trash2 size={12} /> 권한 폐기
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {revokedDevices.length > 0 && (
            <details className="panel px-3.5 py-2 text-xs">
              <summary className="cursor-pointer font-semibold text-[var(--fg-2)]">
                폐기된 기기 기록 ({revokedDevices.length})
              </summary>
              <div className="mt-2 grid gap-1.5">
                {revokedDevices.map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--fg-2)]">
                    <span>{d.name} ({d.role === 'admin' ? '관리자' : '일반'})</span>
                    <span>폐기일 {formatTime(d.revokedAt)}</span>
                  </div>
                ))}
              </div>
            </details>
          )}

          <details className="panel px-3.5 py-2 text-xs">
            <summary className="cursor-pointer font-semibold text-[var(--fg-2)]">
              등록 기기를 모두 분실한 경우 (홈서버 관리자 복구)
            </summary>
            <p className="dim m-0 mt-1.5 text-[11px] leading-relaxed">
              홈서버 SSH 터미널에서 아래 명령을 실행하면 기존 모든 기기 인증을 즉시 폐기하고 새 관리자 기기 등록 코드를 발급합니다.
            </p>
            <pre className="mt-1.5 overflow-x-auto rounded-lg bg-black/30 p-2 text-[11px] text-sky-200">
              devatlas-device recover-admin --revoke-all --name &quot;복구 관리자 PC&quot;
            </pre>
          </details>
        </div>
      )}
    </div>
  );
};
