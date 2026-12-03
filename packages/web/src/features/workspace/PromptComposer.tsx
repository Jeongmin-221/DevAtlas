import React, { useEffect, useRef, useState } from 'react';
import {
  SUPPORTED_ORCHESTRATION_MODELS,
  type OrchestrationModelOption,
  type OrchestrationSettings,
  type OrchestrationTool,
} from '@devatlas/shared';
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
  hasPendingApproval?: boolean;
  hasMessages?: boolean;
  canRunProject: boolean;
  isSubmitting: boolean;
  isExecuting: boolean;
  onSubmit: () => void;
  onCancel: () => void;
  onOpenRoleSettings: () => void;
}

const SINGLE_TOOLS: readonly OrchestrationTool[] = ['Antigravity', 'Codex', 'Claude Code'];

function modelSubtext(tool: OrchestrationTool, modelId: string, ready: boolean): string {
  if (!ready) return `${tool} · 미연결`;
  if (modelId.includes('xhigh') || modelId.includes('high') || modelId.includes('opus')) {
    return `${tool} · 깊은 추론 · 큰 작업`;
  }
  if (tool === 'Codex') return `${tool} · 코드 생성·수정 특화`;
  return `${tool} · 빠른 응답 · 일상 작업`;
}

export const PromptComposer: React.FC<PromptComposerProps> = ({
  prompt,
  onPromptChange,
  mode,
  onModeChange,
  model,
  onModelChange,
  availableTools,
  supportedModels,
  settings,
  activeSession,
  hasPendingApproval = false,
  hasMessages = false,
  canRunProject,
  isSubmitting,
  isExecuting,
  onSubmit,
  onCancel,
  onOpenRoleSettings,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [menu, setMenu] = useState<'mode' | 'model' | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(240, Math.max(40, el.scrollHeight))}px`;
  }, [prompt]);

  const isLegacyChat = activeSession?.kind === 'chat';
  const isUnifiedSession = activeSession?.kind === 'session';
  const isMulti = !isLegacyChat && mode === 'orchestration';
  const activeSingleTool: OrchestrationTool =
    isLegacyChat && activeSession?.chat
      ? activeSession.chat.tool
      : mode !== 'orchestration'
        ? mode
        : availableTools[0] ?? 'Antigravity';

  const isModeAvailable = isMulti
    ? availableTools.includes(settings.roles.supervisor.tool) ||
      (availableTools.includes(settings.roles.planner.tool) && availableTools.includes(settings.roles.mainWorker.tool))
    : availableTools.includes(activeSingleTool);

  const canSend =
    Boolean(prompt.trim()) &&
    canRunProject &&
    !isSubmitting &&
    (isUnifiedSession || !isExecuting) &&
    isModeAvailable;

  // 단일 AI 모드에서 선택 가능한 전체 (도구, 모델) 옵션 목록
  const singleModelOptions: Array<{
    tool: OrchestrationTool;
    id: string;
    label: string;
    sub: string;
    ready: boolean;
    selected: boolean;
  }> = [];

  const toolsToShow: readonly OrchestrationTool[] = isLegacyChat ? [activeSingleTool] : SINGLE_TOOLS;
  for (const tool of toolsToShow) {
    const ready = availableTools.includes(tool);
    const models = supportedModels[tool] ?? SUPPORTED_ORCHESTRATION_MODELS[tool] ?? [];
    for (const m of models) {
      singleModelOptions.push({
        tool,
        id: m.id,
        label: m.label,
        sub: modelSubtext(tool, m.id, ready),
        ready,
        selected: !isMulti && activeSingleTool === tool && model === m.id,
      });
    }
  }

  const currentModelLabel = isMulti
    ? `${(supportedModels[settings.roles.supervisor.tool]?.find((m) => m.id === settings.roles.supervisor.model)?.label ?? settings.roles.supervisor.model).replace(/\s*\([^)]*\)/, '')}`
    : singleModelOptions.find((o) => o.selected)?.label ??
      singleModelOptions.find((o) => o.tool === activeSingleTool)?.label ??
      model;

  const placeholder = !canRunProject
    ? '이 프로젝트는 홈서버 실행 허용 목록에 등록되지 않았습니다'
    : hasPendingApproval
      ? '승인 대기 중에도 후속 질문이나 지시를 바로 입력할 수 있습니다'
      : isExecuting && isUnifiedSession
        ? '실행 중에도 후속 메시지를 보낼 수 있습니다 (완료 후 자동 실행)'
        : hasMessages
          ? '후속 질문이나 지시를 입력하세요'
          : '무엇이든 물어보거나 작업을 맡겨 보세요';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const native = e.nativeEvent;
    if (e.key === 'Enter' && !e.shiftKey && !native.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      if (canSend) onSubmit();
    }
  };

  const draftLines = Math.min(Math.max(prompt.split('\n').length, 1), 8);
  const showStopPrimary = isExecuting && (!isUnifiedSession || !prompt.trim());

  return (
    <div className="ws-dock">
      <div className="ws-dock-in">
        {menu ? (
          <button
            type="button"
            className="ws-scrim"
            aria-label="메뉴 닫기"
            onClick={() => setMenu(null)}
          />
        ) : null}

        <div className="ws-box">
          <label
            htmlFor="ws-v1-composer"
            style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}
          >
            메시지
          </label>
          <textarea
            id="ws-v1-composer"
            ref={textareaRef}
            className="ws-ta"
            rows={draftLines}
            value={prompt}
            disabled={!canRunProject || (!isUnifiedSession && isExecuting)}
            onChange={(e) => onPromptChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label="작업 프롬프트 입력"
          />

          <div className="ws-bar">
            {/* 모드 선택 칩 */}
            <div className="ws-wrap">
              <button
                type="button"
                className={menu === 'mode' ? 'ws-chip on' : 'ws-chip'}
                aria-haspopup="menu"
                aria-expanded={menu === 'mode'}
                disabled={isLegacyChat}
                onClick={() => setMenu((cur) => (cur === 'mode' ? null : 'mode'))}
              >
                {isMulti ? (
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="6" cy="6" r="2.5" />
                    <circle cx="18" cy="6" r="2.5" />
                    <circle cx="6" cy="18" r="2.5" />
                    <circle cx="18" cy="18" r="2.5" />
                    <path d="M8.5 6h7" />
                    <path d="M6 8.5v7" />
                    <path d="M18 8.5v7" />
                    <path d="M8.5 18h7" />
                  </svg>
                ) : (
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="8" />
                    <circle cx="12" cy="12" r="2.5" />
                  </svg>
                )}
                <span>{isMulti ? '멀티 에이전트' : '단일 AI'}</span>
                {!isLegacyChat ? (
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                ) : null}
              </button>

              {menu === 'mode' ? (
                <div className="ws-menu" role="menu">
                  <button
                    type="button"
                    className="ws-opt"
                    role="menuitemradio"
                    aria-checked={!isMulti}
                    onClick={() => {
                      const nextTool = availableTools[0] ?? 'Antigravity';
                      onModeChange(nextTool);
                      const firstModel = supportedModels[nextTool]?.[0]?.id;
                      if (firstModel) onModelChange(firstModel);
                      setMenu(null);
                    }}
                  >
                    <span className="lab">
                      단일 AI
                      <span className="sub">하나의 모델이 바로 답합니다</span>
                    </span>
                    <span className="ck">
                      {!isMulti ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m5 12 5 5 9-10" />
                        </svg>
                      ) : null}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="ws-opt"
                    role="menuitemradio"
                    aria-checked={isMulti}
                    onClick={() => {
                      onModeChange('orchestration');
                      setMenu(null);
                    }}
                  >
                    <span className="lab">
                      멀티 에이전트
                      <span className="sub">Planner · Supervisor · Worker · Reviewer</span>
                    </span>
                    <span className="ck">
                      {isMulti ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m5 12 5 5 9-10" />
                        </svg>
                      ) : null}
                    </span>
                  </button>
                </div>
              ) : null}
            </div>

            {/* 모델 / 역할 선택 칩 */}
            <div className="ws-wrap">
              <button
                type="button"
                className={menu === 'model' ? 'ws-chip on' : 'ws-chip'}
                aria-haspopup="menu"
                aria-expanded={menu === 'model'}
                onClick={() => setMenu((cur) => (cur === 'model' ? null : 'model'))}
              >
                <span>{currentModelLabel}</span>
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>

              {menu === 'model' ? (
                <div className="ws-menu" role="menu">
                  {isMulti ? (
                    <>
                      <div style={{ padding: '6px 10px 8px', fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
                        <div style={{ fontWeight: 500, color: 'var(--text)', marginBottom: 4 }}>역할별 배정 모델</div>
                        <div>Supervisor · Planner: {settings.roles.planner.model}</div>
                        <div>Worker: {settings.roles.mainWorker.model}</div>
                        <div>Reviewer: {settings.roles.reviewer.model}</div>
                      </div>
                      <button
                        type="button"
                        className="ws-opt"
                        role="menuitem"
                        onClick={() => {
                          setMenu(null);
                          onOpenRoleSettings();
                        }}
                      >
                        <span className="lab">
                          역할 · 모델 배정 설정
                          <span className="sub">Planner, Worker, Reviewer 모델 변경</span>
                        </span>
                      </button>
                    </>
                  ) : (
                    singleModelOptions.map((opt) => (
                      <button
                        key={`${opt.tool}:${opt.id}`}
                        type="button"
                        className="ws-opt"
                        role="menuitemradio"
                        aria-checked={opt.selected}
                        disabled={!opt.ready}
                        onClick={() => {
                          if (!isLegacyChat) onModeChange(opt.tool);
                          onModelChange(opt.id);
                          setMenu(null);
                        }}
                      >
                        <span className="lab">
                          {opt.label}
                          <span className="sub">{opt.sub}</span>
                        </span>
                        <span className="ck">
                          {opt.selected ? (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="m5 12 5 5 9-10" />
                            </svg>
                          ) : null}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </div>

            <div className="ws-grow" />

            {/* 실행 중 중단 버튼 + 통합 세션 대기열 전송 버튼 */}
            {showStopPrimary ? (
              <button
                type="button"
                className="ws-send"
                aria-label="작업 중단"
                title="작업 중단"
                onClick={onCancel}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
                </svg>
              </button>
            ) : (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {isExecuting ? (
                  <button
                    type="button"
                    className="ws-ib"
                    aria-label="작업 중단"
                    title="현재 작업 중단"
                    onClick={onCancel}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
                    </svg>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ws-send"
                  aria-label="보내기"
                  title={isExecuting ? '대기열에 보내기 (Enter)' : '보내기 (Enter)'}
                  disabled={!canSend}
                  onClick={onSubmit}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 19V5" />
                    <path d="m5 12 7-7 7 7" />
                  </svg>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
