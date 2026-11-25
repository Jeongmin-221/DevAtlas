import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Lock, Compass } from 'lucide-react';
import { api } from '../api/client';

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
    onError: (err) => {
      setErrMsg(err instanceof Error ? err.message : '로그인에 실패했습니다.');
    },
  });

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 shadow-2xl">
        <div className="mb-5 flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400">
            <Compass className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold">DevAtlas</h1>
            <p className="text-xs text-[var(--text-secondary)]">Private Tailnet 워크스페이스 인증</p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!token.trim()) return;
            loginMutation.mutate(token.trim());
          }}
          className="space-y-4"
        >
          <div>
            <label className="mb-1.5 flex items-center gap-1 text-xs font-medium text-[var(--text-secondary)]">
              <Lock className="h-3.5 w-3.5" /> 액세스 토큰
            </label>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="dat_..."
              autoFocus
              required
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2.5 font-mono text-sm outline-none focus:border-sky-400"
            />
          </div>

          {errMsg && <p className="text-xs text-rose-300">{errMsg}</p>}

          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="w-full rounded-lg bg-sky-600 py-2.5 text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
          >
            {loginMutation.isPending ? '인증 확인 중...' : '워크스페이스 입장'}
          </button>
        </form>
      </div>
    </div>
  );
};
