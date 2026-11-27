import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { api } from '../api/client';
import { Logo } from './space/primitives';

export const LoginView: React.FC = () => {
  const queryClient = useQueryClient();
  const [token, setToken] = useState('');
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const loginMutation = useMutation({
    mutationFn: (t: string) => api.auth.login(t),
    onSuccess: () => {
      setErrMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['auth-me'] });
    },
    onError: (err) => setErrMsg(err instanceof Error ? err.message : '로그인에 실패했습니다.'),
  });

  return (
    <div className="flex min-h-full items-center justify-center bg-[var(--bg)] p-6 text-[var(--fg)]">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!token.trim()) return;
          loginMutation.mutate(token.trim());
        }}
        className="flex w-full max-w-[380px] flex-col gap-[22px]"
        aria-label="DevAtlas 로그인"
      >
        <div className="flex items-center gap-2.5">
          <Logo size={28} />
          <span className="text-[18px] font-semibold">DevAtlas</span>
        </div>
        <div>
          <h1 className="h1">홈서버에 로그인</h1>
          <p className="muted mb-0 mt-1.5 text-[13px]">
            관리자가 발급한 액세스 토큰(dat_…)을 입력하세요. 첫 기동 시 서버 터미널에 한 번 출력됩니다.
          </p>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] font-medium">액세스 토큰</span>
          <span className="input" style={{ height: 40 }}>
            <KeyRound className="h-4 w-4" strokeWidth={1.6} />
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="dat_…"
              aria-label="액세스 토큰"
              autoFocus
              required
              className="mono"
            />
          </span>
        </label>
        {errMsg && <p className="m-0 text-xs text-[var(--err)]">{errMsg}</p>}
        <button type="submit" className="btn pri lg justify-center" disabled={loginMutation.isPending}>
          {loginMutation.isPending ? '확인 중…' : '로그인'}
        </button>
        <div className="panel flex items-center gap-2 px-3 py-2.5 text-xs">
          <span className="dot text-[var(--ok)]" style={{ width: 6, height: 6 }} />
          <span className="muted">{window.location.host} · 서버 연결됨</span>
        </div>
      </form>
    </div>
  );
};
