import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Plus, Shield, Trash2 } from 'lucide-react';
import type { TokenScope } from '@devatlas/shared';
import { api } from '../../api/client';

export const TokensView: React.FC = () => {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<TokenScope[]>(['read', 'write']);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['tokens'],
    queryFn: () => api.auth.listTokens(),
  });

  const createMutation = useMutation({
    mutationFn: () => api.auth.createToken(name.trim(), scopes),
    onSuccess: (res) => {
      setIssuedToken(res.token);
      setName('');
      void queryClient.invalidateQueries({ queryKey: ['tokens'] });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => api.auth.revokeToken(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tokens'] });
    },
  });

  const toggleScope = (scope: TokenScope) => {
    setScopes((prev) =>
      prev.includes(scope) ? (prev.length > 1 ? prev.filter((s) => s !== scope) : prev) : [...prev, scope],
    );
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://<tailnet-host>';

  return (
    <div className="h-full overflow-y-auto p-4 md:p-6">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold">
            <Shield className="h-5 w-5 text-sky-400" /> 접근 토큰 및 원격 MCP 연결
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Tailnet 내 휴대폰·노트북·외부 AI 도구(Claude Code, Cursor, Antigravity 등)별로 권한이 분리된 토큰을 발급하고 폐기할 수 있습니다.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            createMutation.mutate();
          }}
          className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
        >
          <h2 className="text-sm font-semibold">새 액세스 토큰 발급</h2>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: laptop-claude-code, phone-browser"
              required
              className="flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-sm outline-none focus:border-sky-400"
            />
            <div className="flex items-center gap-2">
              {(['read', 'write', 'admin'] as TokenScope[]).map((s) => (
                <label
                  key={s}
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={scopes.includes(s)}
                    onChange={() => toggleScope(s)}
                  />
                  {s}
                </label>
              ))}
            </div>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="inline-flex items-center justify-center gap-1 rounded-md bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> 발급
            </button>
          </div>
        </form>

        {issuedToken && (
          <div className="space-y-3 rounded-xl border border-emerald-500/50 bg-emerald-950/25 p-4 text-xs">
            <div className="font-semibold text-emerald-200">
              새 토큰이 발급되었습니다 (보안을 위해 지금 1회만 표시됩니다):
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded bg-slate-950 px-3 py-2 font-mono text-emerald-300">
                {issuedToken}
              </code>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(issuedToken)}
                className="inline-flex items-center gap-1 rounded border border-emerald-500/40 px-2.5 py-2 text-emerald-200 hover:bg-emerald-500/20 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" /> 복사
              </button>
            </div>
            <div>
              <div className="mb-1 text-[var(--text-secondary)]">원격 Streamable HTTP MCP 연결 예시:</div>
              <pre className="overflow-x-auto rounded bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300">
{JSON.stringify(
  {
    mcpServers: {
      devatlas: {
        url: `${origin}/mcp`,
        headers: { Authorization: `Bearer ${issuedToken}` },
      },
    },
  },
  null,
  2,
)}
              </pre>
            </div>
          </div>
        )}

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="border-b border-[var(--border-subtle)] px-4 py-3 text-sm font-semibold">
            발급된 토큰 목록
          </div>
          {isLoading && <p className="p-4 text-xs text-[var(--text-muted)]">불러오는 중...</p>}
          {error && (
            <p className="p-4 text-xs text-rose-300">
              토큰 조회 권한(admin)이 필요합니다: {error instanceof Error ? error.message : String(error)}
            </p>
          )}
          <div className="divide-y divide-[var(--border-subtle)]">
            {(data?.tokens ?? []).map((t) => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-3.5 w-3.5 text-sky-400" />
                    <span className="font-semibold">{t.name}</span>
                    {t.revokedAt && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                        폐기됨
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    권한: {t.scopes.join(', ')} · 최근 사용: {t.lastUsedAt ?? '없음'}
                  </div>
                </div>
                {!t.revokedAt && (
                  <button
                    type="button"
                    onClick={() => revokeMutation.mutate(t.id)}
                    className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" /> 폐기
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
