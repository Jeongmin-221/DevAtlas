import React, { useEffect, useState } from 'react';
import {
  SUPPORTED_ORCHESTRATION_MODELS,
  type OrchestrationModelOption,
  type OrchestrationRoleId,
  type OrchestrationSettings,
  type OrchestrationTaskRole,
  type OrchestrationTool,
} from '@devatlas/shared';
import { X } from 'lucide-react';

interface RoleSettingsModalProps {
  open: boolean;
  settings: OrchestrationSettings;
  supportedModels: Record<OrchestrationTool, readonly OrchestrationModelOption[]>;
  availableTools: readonly OrchestrationTool[];
  saving: boolean;
  error: string | null;
  onSave: (next: OrchestrationSettings) => Promise<void>;
  onClose: () => void;
}

const ROLE_ORDER: readonly OrchestrationRoleId[] = [
  'planner',
  'mainWorker',
  'reviewer',
  'supervisor',
  'advancedWorker',
];

const ROLE_LABELS: Record<OrchestrationRoleId, { name: string; hint: string }> = {
  planner: { name: 'Planner', hint: '읽기 전용 작업 분석 · 실행 계획 수립' },
  mainWorker: { name: 'Main Worker', hint: '격리 저장소 코드 구현 · 테스트' },
  reviewer: { name: 'Reviewer', hint: 'Diff 검토 · 승인 또는 재작업 판정' },
  supervisor: { name: 'Supervisor', hint: '전체 작업 조율' },
  advancedWorker: { name: 'Advanced Worker', hint: '고난도 작업 (Claude Code 연결 시 사용)' },
};

const TASK_LABELS: Record<OrchestrationTaskRole, string> = {
  research: '조사 · 분석',
  implement: '코드 구현',
  test: '테스트 작성',
  review: '코드 검토',
};

const ALL_TOOLS: readonly OrchestrationTool[] = ['Antigravity', 'Codex', 'Claude Code'];

export const RoleSettingsModal: React.FC<RoleSettingsModalProps> = ({
  open,
  settings,
  supportedModels,
  availableTools,
  saving,
  error,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<OrchestrationSettings>(() => structuredClone(settings));

  useEffect(() => {
    if (open) setDraft(structuredClone(settings));
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const updateRoleTool = (roleId: OrchestrationRoleId, tool: OrchestrationTool) => {
    const models = supportedModels[tool] ?? SUPPORTED_ORCHESTRATION_MODELS[tool];
    const nextModel = models[0]?.id ?? draft.roles[roleId].model;
    setDraft((prev) => ({
      ...prev,
      roles: {
        ...prev.roles,
        [roleId]: { ...prev.roles[roleId], tool, model: nextModel },
      },
    }));
  };

  const updateRoleModel = (roleId: OrchestrationRoleId, model: string) => {
    setDraft((prev) => ({
      ...prev,
      roles: {
        ...prev.roles,
        [roleId]: { ...prev.roles[roleId], model },
      },
    }));
  };

  const toggleRoleEnabled = (roleId: OrchestrationRoleId) => {
    setDraft((prev) => ({
      ...prev,
      roles: {
        ...prev.roles,
        [roleId]: { ...prev.roles[roleId], enabled: !prev.roles[roleId].enabled },
      },
    }));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="설정 닫기"
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="오케스트레이션 역할 및 모델 설정"
        className="relative z-10 flex max-h-[85vh] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border border-[var(--line-2)] bg-[var(--bg-1)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-3.5">
          <div>
            <h2 className="m-0 text-[15px] font-semibold text-[var(--fg)]">역할 · 모델 설정</h2>
            <p className="mt-0.5 text-[12px] text-[var(--fg-3)]">
              지정된 CLI와 모델만 사용하며, 미연결 도구로 임의 대체하지 않습니다.
            </p>
          </div>
          <button type="button" onClick={onClose} className="btn ghost ic" aria-label="닫기">
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <div className="space-y-2.5">
            <div className="sec">역할별 CLI · 모델</div>
            {ROLE_ORDER.map((roleId) => {
              const cfg = draft.roles[roleId];
              const meta = ROLE_LABELS[roleId];
              const models = supportedModels[cfg.tool] ?? SUPPORTED_ORCHESTRATION_MODELS[cfg.tool];
              const isConnected = availableTools.includes(cfg.tool);
              const isOptional = roleId === 'advancedWorker';

              return (
                <div
                  key={roleId}
                  className="flex flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[var(--fg)]">{meta.name}</span>
                      {!isConnected ? (
                        <span className="badge s-off text-[10.5px]">미연결</span>
                      ) : null}
                      {isOptional ? (
                        <button
                          type="button"
                          onClick={() => toggleRoleEnabled(roleId)}
                          className={`switch ${cfg.enabled ? 'on' : ''}`}
                          aria-label={`${meta.name} 활성화 전환`}
                        >
                          <i />
                        </button>
                      ) : null}
                    </div>
                    <div className="text-[11.5px] text-[var(--fg-3)]">{meta.hint}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <select
                      aria-label={`${meta.name} 도구`}
                      value={cfg.tool}
                      onChange={(e) => updateRoleTool(roleId, e.target.value as OrchestrationTool)}
                      className="h-8 rounded-lg border border-[var(--line-2)] bg-[var(--bg-1)] px-2 text-[12px] text-[var(--fg)]"
                    >
                      {ALL_TOOLS.map((tool) => (
                        <option key={tool} value={tool}>
                          {availableTools.includes(tool) ? tool : `${tool} (미연결)`}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`${meta.name} 모델`}
                      value={cfg.model}
                      onChange={(e) => updateRoleModel(roleId, e.target.value)}
                      className="h-8 max-w-[180px] rounded-lg border border-[var(--line-2)] bg-[var(--bg-1)] px-2 font-mono text-[11.5px] text-[var(--fg)]"
                    >
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="space-y-2.5">
            <div className="sec">작업 유형별 역할 배정</div>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(TASK_LABELS) as OrchestrationTaskRole[]).map((taskRole) => (
                <label
                  key={taskRole}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg)]/50 px-3 py-2 text-[12px]"
                >
                  <span className="text-[var(--fg-2)]">{TASK_LABELS[taskRole]}</span>
                  <select
                    value={draft.taskRouting[taskRole]}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        taskRouting: { ...prev.taskRouting, [taskRole]: e.target.value as OrchestrationRoleId },
                      }))
                    }
                    className="h-7 rounded-md border border-[var(--line-2)] bg-[var(--bg-1)] px-1.5 text-[11.5px] text-[var(--fg)]"
                  >
                    {ROLE_ORDER.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r].name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--bg)]/50 px-3.5 py-2.5">
            <div>
              <div className="text-[12.5px] font-medium text-[var(--fg)]">최대 재작업 횟수</div>
              <div className="text-[11.5px] text-[var(--fg-3)]">무한 반복 방지를 위해 최대 2회로 제한됩니다.</div>
            </div>
            <select
              aria-label="최대 재작업 횟수"
              value={draft.maxReworks}
              onChange={(e) => setDraft((prev) => ({ ...prev, maxReworks: Number(e.target.value) }))}
              className="h-8 rounded-lg border border-[var(--line-2)] bg-[var(--bg-1)] px-2.5 text-[12.5px] text-[var(--fg)]"
            >
              <option value={0}>0회 (재작업 없음)</option>
              <option value={1}>1회</option>
              <option value={2}>2회</option>
            </select>
          </div>

          {error ? <div className="rounded-lg bg-[var(--err-bg)] px-3 py-2 text-[12px] text-[var(--err)]">{error}</div> : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--line)] px-5 py-3">
          <button type="button" onClick={onClose} className="btn ghost">
            취소
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void onSave(draft)}
            className="btn pri"
          >
            {saving ? '저장 중…' : '설정 저장'}
          </button>
        </div>
      </div>
    </div>
  );
};
