import React, { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldAlert, UserCheck } from 'lucide-react';
import type { RegisteredDevice } from '@devatlas/shared';
import { api } from '../../api/client';
import { Logo } from '../../components/space/primitives';

const field = 'w-full rounded-lg border border-[var(--bg-3)] bg-[var(--bg-1)] px-3 py-2 text-sm';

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

interface DeviceGateViewProps {
  hasAdminDevice: boolean;
  pending: { state: 'pending' | 'approved_ready' | 'revoked'; device: RegisteredDevice } | null;
}

/**
 * 미등록 기기 전용 전체 잠금 화면.
 * 기기 등록 및 승인 대기 기능만 노출하며 프로젝트·코드·지식·서버 정보는 일절 표시하지 않는다.
 */
export const DeviceGateView: React.FC<DeviceGateViewProps> = ({ hasAdminDevice, pending }) => {
  const queryClient = useQueryClient();
  const [deviceName, setDeviceName] = useState(defaultDeviceName);
  const [enrollCode, setEnrollCode] = useState('');
  const [requestName, setRequestName] = useState(defaultDeviceName);

  const onAuthenticated = () => {
    void queryClient.invalidateQueries({ queryKey: ['device-status'] });
    void queryClient.invalidateQueries({ queryKey: ['auth-me'] });
  };

  const enrollMutation = useMutation({
    mutationFn: () => api.devices.enroll({ code: enrollCode.trim(), name: deviceName.trim() }),
    onSuccess: () => {
      setEnrollCode('');
      onAuthenticated();
    },
  });

  const requestMutation = useMutation({
    mutationFn: () => api.devices.requestApproval(requestName.trim()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['device-status'] });
    },
  });

  const claimMutation = useMutation({
    mutationFn: () => api.devices.claim(),
    onSuccess: onAuthenticated,
  });

  useEffect(() => {
    if (pending?.state === 'approved_ready' && !claimMutation.isPending && !claimMutation.isSuccess) {
      claimMutation.mutate();
    }
  }, [pending?.state]);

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

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-[var(--bg)] p-4 text-[var(--fg)]">
      <div className="panel grid w-full max-w-lg gap-4 p-6">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <ShieldAlert size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Logo />
              <h1 className="m-0 text-base font-semibold">기기 인증이 필요합니다</h1>
            </div>
            <p className="dim m-0 mt-0.5 text-xs">
              등록 및 승인된 기기에서만 DevAtlas 데이터와 기능에 접근할 수 있습니다. 1회 등록 후에는 별도 키 입력 없이 자동 인증됩니다.
            </p>
          </div>
        </div>

        {!hasAdminDevice && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs leading-relaxed">
            <div className="mb-1 font-semibold text-sky-300">최초 관리자 기기 등록 (홈서버 터미널)</div>
            <p className="m-0 text-[var(--fg-1)]">
              홈서버 SSH 터미널에서 아래 명령으로 1회용 관리자 등록 코드(10분 유효)를 발급받아 입력하세요.
            </p>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-black/30 p-2 text-[11px] text-sky-200">
              devatlas-device issue-admin --name &quot;내 메인 PC&quot;
            </pre>
          </div>
        )}

        <form className="grid gap-3 rounded-xl border border-[var(--bg-3)] p-4" onSubmit={onEnrollSubmit}>
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <KeyRound size={15} /> 일회성 등록 코드로 등록
          </div>
          <label className="grid gap-1 text-xs">
            기기 이름
            <input
              className={field}
              required
              maxLength={80}
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder="예: 내 메인 PC"
            />
          </label>
          <label className="grid gap-1 text-xs">
            일회성 등록 코드
            <input
              className={`${field} font-mono uppercase`}
              required
              maxLength={64}
              autoComplete="off"
              value={enrollCode}
              onChange={(e) => setEnrollCode(e.target.value)}
              placeholder="DA-XXXX-XXXX-XXXX"
            />
          </label>
          {enrollMutation.error && (
            <p role="alert" className="m-0 text-xs text-rose-400">{enrollMutation.error.message}</p>
          )}
          <button
            type="submit"
            className="btn primary justify-self-start text-xs"
            disabled={enrollMutation.isPending || !enrollCode.trim() || !deviceName.trim()}
          >
            {enrollMutation.isPending ? '등록 확인 중…' : '이 기기 등록'}
          </button>
        </form>

        {hasAdminDevice && (
          <div className="grid gap-3 rounded-xl border border-[var(--bg-3)] p-4">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <UserCheck size={15} /> 기존 인증 기기에서 승인 요청
            </div>
            {pending?.state === 'pending' ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
                <strong>{pending.device.name}</strong> 승인 대기 중 (최대 15분 유효). 기존 인증 기기의 <strong>[설정 &gt; 기기 관리]</strong>에서 승인하면 이 화면이 자동으로 열립니다.
              </div>
            ) : pending?.state === 'approved_ready' ? (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                관리자 승인이 확인되었습니다. 기기 인증을 완료하는 중…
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
                    placeholder="예: 내 스마트폰"
                  />
                </label>
                <button
                  type="submit"
                  className="btn ghost text-xs"
                  disabled={requestMutation.isPending || !requestName.trim()}
                >
                  {requestMutation.isPending ? '요청 중…' : '승인 요청 보내기'}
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

        <p className="dim m-0 text-[11px] leading-relaxed">
          기존 기기를 모두 분실한 경우 홈서버 SSH 터미널에서{' '}
          <code className="text-[11px]">devatlas-device recover-admin --revoke-all</code>로 관리자 기기를 안전하게 복구할 수 있습니다.
        </p>
      </div>
    </div>
  );
};
