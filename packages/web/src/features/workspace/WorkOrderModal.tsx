import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_ORCHESTRATION_SETTINGS,
  SUPPORTED_ORCHESTRATION_MODELS,
  type OrchestrationModelOption,
  type OrchestrationSettings,
  type OrchestrationTool,
} from '@devatlas/shared';
import { ArrowUpRight, Send, SlidersHorizontal, Terminal, X } from 'lucide-react';
import { api, type WorkspaceProjectSummary } from '../../api/client';
import type { WorkspaceSessionRouteRef } from '../../router/routes';
import { deriveTitleFromPrompt, type WorkspaceComposerMode } from './workspace-session-model';

export interface WorkOrderSubmission {
  projectId: string;
  projectSlug: string;
  projectName: string;
  session: WorkspaceSessionRouteRef;
  toolLabel: string;
  title: string;
}

interface WorkOrderModalProps {
  open: boolean;
  projects: WorkspaceProjectSummary[];
  availableTools: readonly OrchestrationTool[];
  supportedModels: Record<OrchestrationTool, readonly OrchestrationModelOption[]>;
  settings: OrchestrationSettings;
  initialProjectId?: string | null;
  onClose: () => void;
  onSubmitted: (result: WorkOrderSubmission) => void;
  onOpenRoleSettings: () => void;
  onOpenSessionsDetail: () => void;
}

const SINGLE_AI_TOOLS: readonly OrchestrationTool[] = ['Antigravity', 'Codex', 'Claude Code'];

function makeRequestUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * 3D 중앙본부 작업실 위에서 열리는 독립 '작업 지시' 팝업.
 * 충분한 입력 공간을 제공하고, 전송 즉시 기존 백엔드 오케스트레이션/단일 AI 엔진을 실행한다.
 */
export const WorkOrderModal: React.FC<WorkOrderModalProps> = ({
  open,
  projects,
  availableTools,
  supportedModels,
  settings,
  initialProjectId,
  onClose,
  onSubmitted,
  onOpenRoleSettings,
  onOpenSessionsDetail,
}) => {
  const queryClient = useQueryClient();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [projectId, setProjectId] = useState<string>('');
  const [mode, setMode] = useState<WorkspaceComposerMode>('orchestration');
  const [model, setModel] = useState<string>('gemini-4-neon-medium');
  const [verifyCommand, setVerifyCommand] = useState('');
  const [prompt, setPrompt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveSettings = settings ?? DEFAULT_ORCHESTRATION_SETTINGS;

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (!projectId || !projects.some((p) => p.id === projectId)) {
      const preferred =
        (initialProjectId ? projects.find((p) => p.id === initialProjectId || p.slug === initialProjectId) : null) ??
        projects.find((p) => p.canRun) ??
        projects[0];
      if (preferred) setProjectId(preferred.id);
    }
    const timer = window.setTimeout(() => textareaRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open, projects, initialProjectId, projectId]);

  useEffect(() => {
    if (mode === 'orchestration') return;
    const list = supportedModels[mode] ?? SUPPORTED_ORCHESTRATION_MODELS[mode];
    if (!list.some((m) => m.id === model) && list[0]) {
      setModel(list[0].id);
    }
  }, [mode, supportedModels, model]);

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

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === projectId) ?? projects[0] ?? null,
    [projects, projectId],
  );

  if (!open) return null;

  const singleModels =
    mode === 'orchestration' ? [] : supportedModels[mode] ?? SUPPORTED_ORCHESTRATION_MODELS[mode];

  const isModeReady =
    mode === 'orchestration'
      ? availableTools.includes(effectiveSettings.roles.planner.tool) &&
        availableTools.includes(effectiveSettings.roles.mainWorker.tool)
      : availableTools.includes(mode);

  const canSubmit = Boolean(selectedProject?.canRun && prompt.trim() && isModeReady && !submitting);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = prompt.trim();
    if (!selectedProject || !trimmed || !canSubmit) return;

    setSubmitting(true);
    setError(null);
    const derivedTitle = deriveTitleFromPrompt(trimmed);

    try {
      let submission: WorkOrderSubmission;

      if (mode === 'orchestration') {
        const res = await api.orchestration.create(selectedProject.id, {
          title: derivedTitle,
          goal: trimmed,
          knowledgeIds: [],
          requirePlanApproval: true,
          maxConcurrency: 2,
          maxReworks: effectiveSettings.maxReworks,
          verifyCommand: verifyCommand.trim() || undefined,
        });
        submission = {
          projectId: selectedProject.id,
          projectSlug: selectedProject.slug,
          projectName: selectedProject.name,
          session: { kind: 'orchestration', id: res.run.id },
          toolLabel: '오케스트레이션',
          title: res.run.title?.trim() || derivedTitle,
        };
      } else {
        const tool: OrchestrationTool = mode;
        const created = await api.workspaceChats.create(selectedProject.id, {
          name: derivedTitle,
          tool,
          model: model || undefined,
        });
        await api.workspaceChats.sendTurn(selectedProject.id, created.chat.id, {
          message: trimmed,
          requestId: makeRequestUuid(),
          model: model || undefined,
        });
        submission = {
          projectId: selectedProject.id,
          projectSlug: selectedProject.slug,
          projectName: selectedProject.name,
          session: { kind: 'chat', id: created.chat.id },
          toolLabel: tool,
          title: created.chat.name,
        };
      }

      setPrompt('');
      setVerifyCommand('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['orchestrations-active'] }),
        queryClient.invalidateQueries({ queryKey: ['workspace-sessions'] }),
      ]);
      onSubmitted(submission);
    } catch (err) {
      setError(err instanceof Error ? err.message : '작업을 시작하지 못했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
      <button
        type="button"
        aria-label="작업 지시 팝업 닫기"
        onClick={onClose}
        className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label="작업 지시"
        onSubmit={(e) => void handleSubmit(e)}
        className="anim-sheet relative z-10 flex max-h-[90vh] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl border border-[var(--line-2)] bg-[var(--bg-1)] text-[var(--fg)] shadow-2xl"
      >
        {/* 헤더 */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-3.5">
          <div>
            <h2 className="m-0 text-[15.5px] font-semibold text-[var(--fg)]">작업 지시</h2>
            <p className="mt-0.5 text-[12px] text-[var(--fg-3)]">
              지시를 전송하면 담당 LLM이 작업 로봇을 선박에 태워 프로젝트 도시로 파견합니다.
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSessionsDetail();
              }}
              className="btn ghost text-[12px]"
              title="전체 화면 작업 세션 상세 보기"
            >
              <span>세션 상세</span>
              <ArrowUpRight size={13} />
            </button>
            <button type="button" onClick={onClose} className="btn ghost ic" aria-label="닫기">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* 본문 */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* 대상 프로젝트 + 실행 모드 + 모델 선택 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-[12px] text-[var(--fg-2)]">
              <span className="font-medium">대상 프로젝트</span>
              <select
                aria-label="대상 프로젝트"
                value={selectedProject?.id ?? ''}
                onChange={(e) => setProjectId(e.target.value)}
                className="field h-9"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.canRun ? '' : ' (실행 비허용)'}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-[12px] text-[var(--fg-2)]">
              <span className="font-medium">실행 방식 · 담당 LLM</span>
              <select
                aria-label="실행 방식"
                value={mode}
                onChange={(e) => setMode(e.target.value as WorkspaceComposerMode)}
                className="field h-9"
              >
                <option value="orchestration">멀티 에이전트 오케스트레이션</option>
                {SINGLE_AI_TOOLS.map((tool) => {
                  const ready = availableTools.includes(tool);
                  return (
                    <option key={tool} value={tool} disabled={!ready}>
                      {ready ? `${tool} (단일 AI)` : `${tool} (미연결)`}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>

          {/* 모델 / 역할 설정 행 */}
          {mode === 'orchestration' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 px-3.5 py-2.5 text-[12px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--fg-2)]">
                <span>
                  Planner <code className="font-mono text-[var(--fg)]">{effectiveSettings.roles.planner.model}</code>
                </span>
                <span className="text-[var(--fg-3)]">→</span>
                <span>
                  Worker <code className="font-mono text-[var(--fg)]">{effectiveSettings.roles.mainWorker.model}</code>
                </span>
                <span className="text-[var(--fg-3)]">→</span>
                <span>
                  Reviewer <code className="font-mono text-[var(--fg)]">{effectiveSettings.roles.reviewer.model}</code>
                </span>
              </div>
              <button type="button" onClick={onOpenRoleSettings} className="btn ghost h-7 px-2 text-[12px]">
                <SlidersHorizontal size={12} />
                역할 · 모델 설정
              </button>
            </div>
          ) : (
            <label className="flex flex-col gap-1.5 text-[12px] text-[var(--fg-2)]">
              <span className="font-medium">사용 모델</span>
              <select
                aria-label="사용 모델"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="field h-9 font-mono text-[12.5px]"
              >
                {singleModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* 충분한 크기의 작업 내용 입력창 */}
          <label className="flex flex-col gap-1.5 text-[12px] text-[var(--fg-2)]">
            <span className="font-medium">작업 내용</span>
            <textarea
              ref={textareaRef}
              rows={7}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={
                mode === 'orchestration'
                  ? '구현·수정할 목표를 자세히 입력하세요. Planner가 먼저 계획을 세우고 사용자 승인 후 워커를 실행합니다.'
                  : `${mode}에게 지시할 작업 내용을 입력하세요.`
              }
              className="field min-h-[168px] resize-y text-[13.5px] leading-[1.6]"
            />
          </label>

          {/* 선택 검증 명령어 (오케스트레이션 모드 전용) */}
          {mode === 'orchestration' ? (
            <label className="flex flex-col gap-1.5 text-[12px] text-[var(--fg-2)]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Terminal size={12} />
                검증 명령어 (선택)
              </span>
              <input
                type="text"
                value={verifyCommand}
                onChange={(e) => setVerifyCommand(e.target.value)}
                placeholder="예: npm test — 비워 두면 Planner가 자동 제안합니다"
                className="field h-9 font-mono text-[12.5px]"
              />
            </label>
          ) : null}

          {selectedProject && !selectedProject.canRun ? (
            <div className="rounded-lg bg-[var(--warn-bg)] px-3 py-2 text-[12px] text-[var(--warn)]">
              이 프로젝트는 홈서버 실행 허용 목록(DEVATLAS_WORKSPACE_PROJECTS)에 등록되어 있지 않습니다.
            </div>
          ) : null}

          {!isModeReady ? (
            <div className="rounded-lg bg-[var(--warn-bg)] px-3 py-2 text-[12px] text-[var(--warn)]">
              선택한 실행 도구 또는 역할의 CLI가 홈서버에 연결되어 있지 않습니다.
            </div>
          ) : null}

          {error ? (
            <div role="alert" className="rounded-lg bg-[var(--err-bg)] px-3 py-2 text-[12.5px] text-[var(--err)]">
              {error}
            </div>
          ) : null}
        </div>

        {/* 푸터 */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--line)] px-5 py-3">
          <span className="text-[11.5px] text-[var(--fg-3)]">Ctrl + Enter 로 바로 전송</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="btn ghost lg">
              취소
            </button>
            <button type="submit" disabled={!canSubmit} className="btn pri lg">
              <Send size={14} />
              {submitting ? '전송 중…' : '작업 지시 전송'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
