import React, { useEffect, useRef, useState } from 'react';
import {
  SUPPORTED_ORCHESTRATION_MODELS,
  type OrchestrationModelOption,
  type OrchestrationSettings,
  type OrchestrationTool,
} from '@devatlas/shared';
import { ArrowUp, SlidersHorizontal, Square, Terminal } from 'lucide-react';
import type { WorkspaceComposerMode, WorkspaceSessionItem } from './workspace-session-model';

interface PromptComposerProps {
  prompt: string;
  onPromptChange: (value: string) => void;
  mode: WorkspaceComposerMode;
  onModeChange: (mode: WorkspaceComposerMode) => void;
  model: string;
  onModelChange: (model: string) => void;
  verifyCommand: string;
  onVerifyCommandChange: (cmd: string) => void;
  availableTools: readonly OrchestrationTool[];
  supportedModels: Record<OrchestrationTool, readonly OrchestrationModelOption[]>;
  settings: OrchestrationSettings;
  activeSession: WorkspaceSessionItem | null;
  canRunProject: boolean;
  isSubmitting: boolean;
  isExecuting: boolean;
  onSubmit: () => void;
  onCancel: () => void;
  onOpenRoleSettings: () => void;
}

const SINGLE_AI_TOOLS: readonly OrchestrationTool[] = ['Antigravity', 'Codex', 'Claude Code'];

export const PromptComposer: React.FC<PromptComposerProps> = ({
  prompt,
  onPromptChange,
  mode,
  onModeChange,
  model,
  onModelChange,
  verifyCommand,
  onVerifyCommandChange,
  availableTools,
  supportedModels,
  settings,
  activeSession,
  canRunProject,
  isSubmitting,
  isExecuting,
  onSubmit,
  onCancel,
  onOpenRoleSettings,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [showVerifyInput, setShowVerifyInput] = useState(false);

  // 자동 높이 조절 (최대 ~180px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(44, el.scrollHeight))}px`;
  }, [prompt]);

  const isExistingChat = activeSession?.kind === 'chat';
  const isUnifiedSession = activeSession?.kind === 'session';
  const lockedTool: OrchestrationTool | null = isExistingChat ? activeSession.chat?.tool ?? null : null;
  const effectiveTool: OrchestrationTool | null = lockedTool ?? (mode === 'orchestration' ? null : mode);
  const modelsForTool = effectiveTool ? supportedModels[effectiveTool] ?? SUPPORTED_ORCHESTRATION_MODELS[effectiveTool] : [];

  const isModeAvailable =
    mode === 'orchestration'
      ? availableTools.includes(settings.roles.supervisor.tool) ||
        (availableTools.includes(settings.roles.planner.tool) && availableTools.includes(settings.roles.mainWorker.tool))
      : availableTools.includes(mode);

  // 통합 세션에서는 실행 중이거나 승인 대기 중에도 후속 메시지를 계속 입력·대기열 전송할 수 있다.
  const canSend =
    Boolean(prompt.trim()) &&
    canRunProject &&
    !isSubmitting &&
    (isUnifiedSession || !isExecuting) &&
    (isExistingChat ? (lockedTool ? availableTools.includes(lockedTool) : false) : isModeAvailable);

  const placeholder = !canRunProject
    ? '이 프로젝트는 홈서버 실행 허용 목록에 등록되지 않았습니다.'
    : isUnifiedSession && isExecuting
      ? '실행 중에도 후속 메시지를 보낼 수 있습니다 (완료 후 자동 실행)…'
      : isExecuting
        ? '실행 중입니다. 중단하려면 오른쪽 중지 버튼을 누르세요.'
        : isUnifiedSession
          ? '이어서 질문하거나 수정·재작업·커밋을 지시하세요… (Enter 전송, Shift+Enter 줄바꿈)'
          : isExistingChat
            ? `${lockedTool} 세션을 이어서 지시하세요… (Enter 전송, Shift+Enter 줄바꿈)`
            : mode === 'orchestration'
              ? '질문, 프로젝트 분석, 코드 수정, 개발 작업을 자유롭게 입력해 주세요…'
              : `${mode}에게 작업을 지시하세요… (Enter 전송, Shift+Enter 줄바꿈)`;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) onSubmit();
    }
  };

  return (
    <div className="shrink-0 bg-[var(--ws-main-bg)] px-3 pb-[max(14px,env(safe-area-inset-bottom))] pt-2 sm:px-6">
      <div className="mx-auto w-full max-w-[760px]">
        {showVerifyInput && mode === 'orchestration' && !isExistingChat ? (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--ws-composer-bg)] px-3 py-1.5">
            <Terminal size={13} className="shrink-0 text-[var(--fg-3)]" />
            <input
              type="text"
              value={verifyCommand}
              onChange={(e) => onVerifyCommandChange(e.target.value)}
              placeholder="선택: 검증 명령어 (예: npm test) — 비우면 Planner가 자동 제안"
              className="w-full min-w-0 border-0 bg-transparent font-mono text-[12px] text-[var(--fg)] placeholder:text-[var(--fg-3)] focus:outline-none"
            />
          </div>
        ) : null}

        <div className="rounded-2xl border border-[var(--line-2)] bg-[var(--ws-composer-bg)] transition-colors focus-within:border-[var(--accent)]">
          <textarea
            ref={textareaRef}
            rows={1}
            value={prompt}
            disabled={!canRunProject || (!isUnifiedSession && isExecuting)}
            onChange={(e) => onPromptChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label="작업 프롬프트 입력"
            className="block w-full resize-none border-0 bg-transparent px-4 pt-3.5 pb-2 text-[14px] leading-[1.55] text-[var(--fg)] placeholder:text-[var(--fg-3)] focus:outline-none disabled:opacity-60"
          />

          <div className="flex items-end justify-between gap-2 px-3 pb-2.5 pt-1">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {/* 모드 선택 (기존 단일 대화 중이면 도구 고정 표시) */}
              {isExistingChat && lockedTool ? (
                <span className="inline-flex h-7 items-center rounded-lg bg-[var(--bg-2)] px-2.5 text-[12px] font-medium text-[var(--fg-2)]">
                  {lockedTool}
                </span>
              ) : (
                <select
                  aria-label="실행 모드"
                  value={mode}
                  onChange={(e) => onModeChange(e.target.value as WorkspaceComposerMode)}
                  className="h-7 max-w-[205px] cursor-pointer rounded-lg border border-transparent bg-[var(--bg-2)] px-2 text-[12px] font-medium text-[var(--fg)] hover:border-[var(--line-2)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="orchestration">자동 (Supervisor · 오케스트레이션)</option>
                  {SINGLE_AI_TOOLS.map((tool) => {
                    const ready = availableTools.includes(tool);
                    return (
                      <option key={tool} value={tool} disabled={!ready}>
                        {ready ? `${tool} (단일 AI)` : `${tool} (미연결)`}
                      </option>
                    );
                  })}
                </select>
              )}

              {/* 모델 선택 또는 오케스트레이션 역할 요약 */}
              {effectiveTool ? (
                <select
                  aria-label="모델 선택"
                  value={model}
                  onChange={(e) => onModelChange(e.target.value)}
                  className="h-7 max-w-[210px] cursor-pointer rounded-lg border border-transparent bg-[var(--bg-2)] px-2 font-mono text-[11.5px] text-[var(--fg-2)] hover:border-[var(--line-2)] hover:text-[var(--fg)] focus:border-[var(--accent)] focus:outline-none"
                >
                  {modelsForTool.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onOpenRoleSettings}
                    className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--bg-2)] px-2.5 text-[11.5px] text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-3)] hover:text-[var(--fg)]"
                    title="역할별 모델 배정 변경"
                  >
                    <SlidersHorizontal size={12} />
                    <span className="truncate font-mono">
                      {settings.roles.planner.model.replace(/^gemini-4-/, '')} → {settings.roles.mainWorker.model}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVerifyInput((v) => !v)}
                    className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-[11.5px] transition-colors ${
                      showVerifyInput || verifyCommand.trim()
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg)]'
                    }`}
                    title="테스트·검증 명령어 지정"
                  >
                    <Terminal size={12} />
                    <span className="hidden sm:inline">검증 명령</span>
                  </button>
                </>
              )}
            </div>

            {/* 전송 및 중단 버튼 (통합 세션 실행 중에는 중단 + 대기열 전송 둘 다 지원) */}
            <div className="flex shrink-0 items-center gap-1.5">
              {isExecuting ? (
                <button
                  type="button"
                  onClick={onCancel}
                  aria-label="실행 중단"
                  title="실행 중단"
                  className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--err)] px-3 text-[12px] font-medium text-white transition-opacity hover:opacity-90"
                >
                  <Square size={12} fill="currentColor" />
                  <span>중단</span>
                </button>
              ) : null}
              {(!isExecuting || isUnifiedSession) ? (
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={onSubmit}
                  aria-label="전송"
                  title={isExecuting ? '대기열에 추가 (Enter)' : '전송 (Enter)'}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                    canSend
                      ? 'cursor-pointer bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-2)]'
                      : 'cursor-not-allowed bg-[var(--bg-3)] text-[var(--fg-3)]'
                  }`}
                >
                  <ArrowUp size={16} />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
