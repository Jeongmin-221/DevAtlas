import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_ORCHESTRATION_SETTINGS,
  SUPPORTED_ORCHESTRATION_MODELS,
  type OrchestrationRun,
  type OrchestrationSettings,
  type OrchestrationTool,
} from '@devatlas/shared';
import { api } from '../../api/client';
import { isEditableEventTarget, isPlainEscapeEvent } from '../../components/space/escape-navigation';
import { useWorkspaceStore } from '../../stores/workspace';
import { useStationStore } from './station-store';
import {
  buildProjectSessionGroups,
  deriveTitleFromPrompt,
  isOrchestrationActive,
  isOrchestrationExecuting,
  parseStationSessionKey,
  type WorkspaceComposerMode,
  type WorkspaceSessionItem,
} from './workspace-session-model';
import { WorkspaceSidebar } from './WorkspaceSidebar';
import { WorkspaceTopBar } from './WorkspaceTopBar';
import { ConversationThread } from './ConversationThread';
import { PromptComposer } from './PromptComposer';
import { RoleSettingsModal } from './RoleSettingsModal';
import './workspace-chat-v1.css';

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

interface WorkspaceShellProps {
  variant?: 'fullscreen' | 'modal';
  onClose?: () => void;
}

/**
 * Codex 데스크톱 앱 스타일의 AI 개발 작업공간.
 * 3D 중앙본부 작업실 위 팝업(modal) 또는 전체 화면으로 렌더링된다.
 */
export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({ variant = 'fullscreen', onClose }) => {
  const queryClient = useQueryClient();
  const goSpace = useWorkspaceStore((s) => s.goSpace);
  const openAppSettings = useWorkspaceStore((s) => s.openSettings);
  const theme = useWorkspaceStore((s) => s.theme);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const selectedProjectSlug = useWorkspaceStore((s) => s.selectedProjectSlug);
  const workspaceProjectSlug = useWorkspaceStore((s) => s.workspaceProjectSlug);
  const workspaceSession = useWorkspaceStore((s) => s.workspaceSession);
  const openWorkspace = useWorkspaceStore((s) => s.openWorkspace);

  const pickedProjectId = useStationStore((s) => s.pickedProjectId);
  const pickedSessionId = useStationStore((s) => s.pickedSessionId);
  const pickStation = useStationStore((s) => s.pick);

  const [fallbackProjectId, setFallbackProjectId] = useState<string | null>(pickedProjectId);
  const [sideOpen, setSideOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > 760 : true,
  );

  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<WorkspaceComposerMode>('orchestration');
  const [selectedModel, setSelectedModel] = useState<string>('gemini-4-neon-medium');
  const [verifyCommand, setVerifyCommand] = useState('');

  const [roleSettingsOpen, setRoleSettingsOpen] = useState(false);
  const [roleSaving, setRoleSaving] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reportSavedTitle, setReportSavedTitle] = useState<string | null>(null);

  // 모달 팝업에서 Esc 키 처리: 역할 설정 -> 모바일 사이드바 -> 팝업 닫기 순으로 정리하고 하위 화면으로 전파 차단
  useEffect(() => {
    if (variant !== 'modal' || !onClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPlainEscapeEvent(event) || event.defaultPrevented) return;
      const ws = useWorkspaceStore.getState();
      if (ws.newProjectOpen || ws.searchModalOpen || ws.settingsOpen) return;
      if (roleSettingsOpen) {
        event.preventDefault();
        event.stopPropagation();
        setRoleSettingsOpen(false);
        return;
      }
      if (sideOpen && typeof window !== 'undefined' && window.innerWidth <= 760) {
        event.preventDefault();
        event.stopPropagation();
        setSideOpen(false);
        return;
      }
      if (isEditableEventTarget(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [variant, onClose, roleSettingsOpen, sideOpen]);

  const sessionsQuery = useQuery({
    queryKey: ['workspace-sessions'],
    queryFn: () => api.workspace.sessions(),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return false;
      const anyRunning =
        (data.sessions ?? []).some((s) => s.activeRunCount > 0 || s.queuedRunCount > 0) ||
        data.runs.some((r) => isOrchestrationExecuting(r.status)) ||
        data.chats.some((c) => c.latestStatus === 'queued' || c.latestStatus === 'running');
      return anyRunning ? 2000 : 12000;
    },
  });

  const projects = sessionsQuery.data?.projects ?? [];
  const aiSessions = sessionsQuery.data?.sessions ?? [];
  const runs = sessionsQuery.data?.runs ?? [];
  const chats = sessionsQuery.data?.chats ?? [];
  const availableTools = sessionsQuery.data?.tools ?? [];
  const supportedModels = sessionsQuery.data?.supportedModels ?? SUPPORTED_ORCHESTRATION_MODELS;
  const settings = sessionsQuery.data?.settings ?? DEFAULT_ORCHESTRATION_SETTINGS;

  const projectGroups = useMemo(
    () => buildProjectSessionGroups(projects, runs, chats, '', aiSessions),
    [projects, runs, chats, aiSessions],
  );

  const allSessions = useMemo(() => {
    const map = new Map<string, WorkspaceSessionItem>();
    for (const group of buildProjectSessionGroups(projects, runs, chats, '', aiSessions)) {
      for (const s of group.sessions) map.set(s.key, s);
    }
    return map;
  }, [projects, runs, chats, aiSessions]);

  const activeSessionKey = workspaceSession
    ? `${workspaceSession.kind === 'session' ? 'sess' : workspaceSession.kind === 'orchestration' ? 'orch' : 'chat'}:${workspaceSession.id}`
    : null;

  const routeProject = useMemo(() => {
    if (!workspaceProjectSlug) return null;
    return projects.find((p) => p.slug === workspaceProjectSlug || p.id === workspaceProjectSlug) ?? null;
  }, [projects, workspaceProjectSlug]);

  // 3D 중앙본부(NPC 책상) 또는 세계지도 선박에서 진입한 경우 URL 상태와 동기화
  useEffect(() => {
    if (!projects.length || workspaceSession || workspaceProjectSlug) return;
    if (pickedSessionId) {
      const parsed = parseStationSessionKey(pickedSessionId);
      if (parsed) {
        const key = `${parsed.kind === 'session' ? 'sess' : parsed.kind === 'orchestration' ? 'orch' : 'chat'}:${parsed.id}`;
        const found = allSessions.get(key);
        if (found) {
          const slug = projects.find((p) => p.id === found.projectId)?.slug ?? null;
          openWorkspace(slug, parsed);
          return;
        }
      }
    }
    if (pickedProjectId && projects.some((p) => p.id === pickedProjectId)) {
      setFallbackProjectId(pickedProjectId);
    }
  }, [pickedProjectId, pickedSessionId, projects, allSessions, workspaceSession, workspaceProjectSlug, openWorkspace]);

  // 초기 기본 프로젝트 결정 (URL이 /workspace인 경우 주소창을 덮어쓰지 않고 컴포저 기본 프로젝트만 선택)
  useEffect(() => {
    if (routeProject) {
      setFallbackProjectId(routeProject.id);
      return;
    }
    if (fallbackProjectId && projects.some((p) => p.id === fallbackProjectId)) return;
    const fromSlug = selectedProjectSlug ? projects.find((p) => p.slug === selectedProjectSlug) : null;
    const firstRunnable = projects.find((p) => p.canRun);
    const fallback = fromSlug ?? firstRunnable ?? projects[0] ?? null;
    if (fallback) setFallbackProjectId(fallback.id);
  }, [projects, routeProject, fallbackProjectId, selectedProjectSlug]);

  const activeSession = activeSessionKey ? allSessions.get(activeSessionKey) ?? null : null;
  const effectiveProject = useMemo(() => {
    const targetId = activeSession?.projectId ?? routeProject?.id ?? fallbackProjectId;
    return projects.find((p) => p.id === targetId) ?? projects[0] ?? null;
  }, [projects, activeSession, routeProject, fallbackProjectId]);

  // 모드 변경 시 해당 도구의 기본 지원 모델로 동기화
  useEffect(() => {
    if (activeSession?.kind === 'chat' && activeSession.chat) {
      const tool = activeSession.chat.tool;
      const models = supportedModels[tool] ?? SUPPORTED_ORCHESTRATION_MODELS[tool];
      const currentModel = activeSession.chat.model;
      if (currentModel && models.some((m) => m.id === currentModel)) {
        setSelectedModel(currentModel);
      } else if (models[0]) {
        setSelectedModel(models[0].id);
      }
      return;
    }
    if (mode !== 'orchestration') {
      const models = supportedModels[mode] ?? SUPPORTED_ORCHESTRATION_MODELS[mode];
      if (!models.some((m) => m.id === selectedModel) && models[0]) {
        setSelectedModel(models[0].id);
      }
    }
  }, [mode, activeSession, supportedModels, selectedModel]);

  // 선택된 통합 대화 세션 상세 조회
  const aiSessionDetailQuery = useQuery({
    queryKey: ['ai-session-detail', activeSession?.projectId, activeSession?.id],
    queryFn: () => api.aiSessions.get(activeSession!.projectId, activeSession!.id),
    enabled: activeSession?.kind === 'session',
    refetchInterval: (query) => {
      const s = query.state.data?.session;
      if (!s) return 2000;
      return s.activeRunCount > 0 || s.queuedRunCount > 0 ? 1200 : false;
    },
  });

  // 선택된 오케스트레이션 상세 조회 (레거시 호환)
  const orchDetailQuery = useQuery({
    queryKey: ['orchestration-detail', activeSession?.projectId, activeSession?.id],
    queryFn: () => api.orchestration.get(activeSession!.projectId, activeSession!.id),
    enabled: activeSession?.kind === 'orchestration',
    refetchInterval: (query) => {
      const st = query.state.data?.run.status;
      return st && isOrchestrationActive(st) ? 2000 : false;
    },
  });

  // 선택된 단일 AI 대화 턴 조회 (레거시 호환)
  const chatDetailQuery = useQuery({
    queryKey: ['workspace-chat-turns', activeSession?.projectId, activeSession?.id],
    queryFn: () => api.workspaceChats.listTurns(activeSession!.projectId, activeSession!.id),
    enabled: activeSession?.kind === 'chat',
    refetchInterval: (query) => {
      const turns = query.state.data?.turns ?? [];
      const running = turns.some((t) => t.status === 'queued' || t.status === 'running');
      return running ? 1500 : false;
    },
  });

  const activeExecuting = useMemo(() => {
    if (activeSession?.kind === 'session') {
      const s = aiSessionDetailQuery.data?.session ?? activeSession.session;
      return Boolean(s && (s.activeRunCount > 0 || s.queuedRunCount > 0));
    }
    if (activeSession?.kind === 'orchestration') {
      const st = orchDetailQuery.data?.run.status ?? activeSession.run?.status;
      return isOrchestrationExecuting(st);
    }
    if (activeSession?.kind === 'chat') {
      const turns = chatDetailQuery.data?.turns ?? [];
      return (
        turns.some((t) => t.status === 'queued' || t.status === 'running') ||
        activeSession.isExecuting
      );
    }
    return false;
  }, [activeSession, aiSessionDetailQuery.data, orchDetailQuery.data, chatDetailQuery.data]);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['workspace-sessions'] }),
      queryClient.invalidateQueries({ queryKey: ['orchestrations-active'] }),
      activeSession?.kind === 'session'
        ? queryClient.invalidateQueries({ queryKey: ['ai-session-detail', activeSession.projectId, activeSession.id] })
        : Promise.resolve(),
      activeSession?.kind === 'orchestration'
        ? queryClient.invalidateQueries({ queryKey: ['orchestration-detail', activeSession.projectId, activeSession.id] })
        : Promise.resolve(),
      activeSession?.kind === 'chat'
        ? queryClient.invalidateQueries({ queryKey: ['workspace-chat-turns', activeSession.projectId, activeSession.id] })
        : Promise.resolve(),
    ]);
  };

  const handleSelectSession = (session: WorkspaceSessionItem) => {
    setActionError(null);
    setReportSavedTitle(null);
    const slug = projects.find((p) => p.id === session.projectId)?.slug ?? workspaceProjectSlug;
    setFallbackProjectId(session.projectId);
    if (session.kind === 'session' && session.session) {
      if (session.session.mode === 'single' && session.session.preferredTool) {
        setMode(session.session.preferredTool);
        if (session.session.preferredModel) setSelectedModel(session.session.preferredModel);
      } else {
        setMode('orchestration');
      }
    }
    openWorkspace(slug, { kind: session.kind, id: session.id });
    pickStation(session.projectId, session.key);
  };

  const handleNewSession = (projectId?: string) => {
    setActionError(null);
    setReportSavedTitle(null);
    const targetProjectId = projectId ?? effectiveProject?.id ?? null;
    const targetSlug = targetProjectId ? projects.find((p) => p.id === targetProjectId)?.slug ?? null : null;
    if (targetProjectId) {
      setFallbackProjectId(targetProjectId);
      pickStation(targetProjectId, null);
    }
    openWorkspace(targetSlug, null);
  };

  const handleRenameSession = async (session: WorkspaceSessionItem, nextTitle: string) => {
    setActionError(null);
    try {
      if (session.kind === 'session') {
        await api.aiSessions.rename(session.projectId, session.id, nextTitle);
      } else if (session.kind === 'orchestration') {
        await api.orchestration.rename(session.projectId, session.id, nextTitle);
      } else {
        await api.workspaceChats.rename(session.projectId, session.id, nextTitle);
      }
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '세션 이름을 변경하지 못했습니다.');
    }
  };

  const handleDeleteSession = async (session: WorkspaceSessionItem) => {
    setActionError(null);
    try {
      if (session.kind === 'session') {
        await api.aiSessions.delete(session.projectId, session.id);
      } else if (session.kind === 'orchestration') {
        await api.orchestration.delete(session.projectId, session.id);
      } else {
        await api.workspaceChats.delete(session.projectId, session.id);
      }
      if (activeSessionKey === session.key) {
        const slug = projects.find((p) => p.id === session.projectId)?.slug ?? null;
        openWorkspace(slug, null);
        pickStation(session.projectId, null);
      }
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '세션을 삭제하지 못했습니다.');
    }
  };

  const handleSubmit = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || !effectiveProject) return;
    setSubmitting(true);
    setActionError(null);
    setReportSavedTitle(null);

    try {
      // 1. 기존 통합 대화 세션에 후속 메시지 이어서 전송 (승인 대기·실행 중에도 차단 없음)
      if (activeSession?.kind === 'session') {
        const sendMode = mode === 'orchestration' ? 'auto' : 'single';
        await api.aiSessions.sendMessage(activeSession.projectId, activeSession.id, {
          content: trimmed,
          requestId: makeRequestUuid(),
          mode: sendMode,
          tool: sendMode === 'single' ? (mode as OrchestrationTool) : undefined,
          model: sendMode === 'single' ? selectedModel || undefined : undefined,
          verifyCommand: verifyCommand.trim() || undefined,
        });
        setPrompt('');
        setVerifyCommand('');
        await queryClient.invalidateQueries({ queryKey: ['ai-session-detail', activeSession.projectId, activeSession.id] });
        await refreshAll();
        return;
      }

      // 2. 기존 레거시 단일 AI 대화 세션 이어하기
      if (activeSession?.kind === 'chat') {
        await api.workspaceChats.sendTurn(activeSession.projectId, activeSession.id, {
          message: trimmed,
          requestId: makeRequestUuid(),
          model: selectedModel || undefined,
        });
        setPrompt('');
        await refreshAll();
        return;
      }

      // 3. 새 통합 대화 세션 생성 + 첫 메시지 즉시 전송 (자동 Supervisor/오케스트레이션 또는 단일 AI 모두 연속 대화 UX)
      const sessionMode = mode === 'orchestration' ? 'auto' : 'single';
      const preferredTool = sessionMode === 'single' ? (mode as OrchestrationTool) : null;
      const preferredModel = sessionMode === 'single' ? selectedModel || null : null;
      const created = await api.aiSessions.create(effectiveProject.id, {
        title: deriveTitleFromPrompt(trimmed),
        mode: sessionMode,
        preferredTool,
        preferredModel,
      });
      await api.aiSessions.sendMessage(effectiveProject.id, created.session.id, {
        content: trimmed,
        requestId: makeRequestUuid(),
        mode: sessionMode,
        tool: preferredTool ?? undefined,
        model: preferredModel ?? undefined,
        verifyCommand: verifyCommand.trim() || undefined,
      });
      const newKey = `sess:${created.session.id}`;
      setPrompt('');
      setVerifyCommand('');
      openWorkspace(effectiveProject.slug, { kind: 'session', id: created.session.id });
      pickStation(effectiveProject.id, newKey);
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '작업을 시작하지 못했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelActive = async () => {
    if (!activeSession) return;
    setActionBusy('cancel');
    setActionError(null);
    try {
      if (activeSession.kind === 'session') {
        await api.aiSessions.cancel(activeSession.projectId, activeSession.id);
      } else if (activeSession.kind === 'orchestration') {
        await api.orchestration.cancel(activeSession.projectId, activeSession.id);
      } else {
        await api.workspaceChats.cancel(activeSession.projectId, activeSession.id);
      }
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '작업을 중단하지 못했습니다.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleResolveApproval = async (
    approvalId: string,
    decision: 'approve' | 'reject',
    note?: string,
    commitMessage?: string,
  ) => {
    if (activeSession?.kind !== 'session') return;
    setActionBusy(`approval:${approvalId}`);
    setActionError(null);
    try {
      await api.aiSessions.resolveApproval(activeSession.projectId, activeSession.id, approvalId, {
        decision,
        note,
        commitMessage,
      });
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '승인 처리에 실패했습니다.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleRequestCommit = async () => {
    if (activeSession?.kind !== 'session') return;
    setActionBusy('request-commit');
    setActionError(null);
    try {
      await api.aiSessions.requestCommit(activeSession.projectId, activeSession.id);
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '커밋 승인 준비에 실패했습니다.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleApprovePlan = async (run: OrchestrationRun) => {
    setActionBusy('approve');
    setActionError(null);
    try {
      await api.orchestration.approve(run.projectId, run.id);
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '계획 승인에 실패했습니다.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleCommitRun = async (run: OrchestrationRun) => {
    setActionBusy('commit');
    setActionError(null);
    try {
      await api.orchestration.commit(run.projectId, run.id);
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '로컬 브랜치 커밋에 실패했습니다.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleReworkRun = async (run: OrchestrationRun, feedback?: string) => {
    setActionBusy('rework');
    setActionError(null);
    try {
      await api.orchestration.rework(run.projectId, run.id, feedback);
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '재작업 요청에 실패했습니다.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleCancelRun = async (run: OrchestrationRun) => {
    setActionBusy('cancel');
    setActionError(null);
    try {
      await api.orchestration.cancel(run.projectId, run.id);
      await refreshAll();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '작업을 중단하지 못했습니다.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveReport = async (run: OrchestrationRun) => {
    setActionBusy('save-report');
    setActionError(null);
    try {
      const res = await api.orchestration.saveReport(run.projectId, run.id);
      setReportSavedTitle(res.item.title);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '보고서를 저장하지 못했습니다.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveRoleSettings = async (next: OrchestrationSettings) => {
    setRoleSaving(true);
    setRoleError(null);
    try {
      await api.orchestration.updateSettings(next);
      await queryClient.invalidateQueries({ queryKey: ['workspace-sessions'] });
      setRoleSettingsOpen(false);
    } catch (error) {
      setRoleError(error instanceof Error ? error.message : '설정을 저장하지 못했습니다.');
    } finally {
      setRoleSaving(false);
    }
  };

  const activeKind: 'new' | 'session' | 'orchestration' | 'chat' = activeSession ? activeSession.kind : 'new';
  const missingWorkspaceSession = Boolean(workspaceSession && sessionsQuery.isSuccess && !activeSession);

  const hasPendingApproval = Boolean(
    activeSession?.kind === 'session'
      ? aiSessionDetailQuery.data?.approvals.some((a) => a.status === 'pending')
      : activeSession?.isAwaiting,
  );
  const hasMessages = Boolean(
    activeSession?.kind === 'session'
      ? (aiSessionDetailQuery.data?.messages.length ?? 0) > 0
      : activeSession?.kind === 'chat'
        ? (chatDetailQuery.data?.turns.length ?? 0) > 0
        : activeSession?.kind === 'orchestration',
  );

  const shellBody = (
    <div
      className={
        variant === 'modal'
          ? `ws-v1 ${theme === 'dark' ? 'dark' : ''} anim-sheet relative z-10 h-full w-full overflow-hidden shadow-2xl md:h-[min(860px,calc(100vh-48px))] md:w-[min(1220px,calc(100vw-48px))] md:rounded-2xl md:border md:border-[var(--line2)]`
          : `ws-v1 ${theme === 'dark' ? 'dark' : ''} h-full w-full`
      }
      role={variant === 'modal' ? 'dialog' : undefined}
      aria-modal={variant === 'modal' ? true : undefined}
      aria-label={variant === 'modal' ? '작업 지시' : undefined}
    >
      <WorkspaceSidebar
        groups={projectGroups}
        selectedProjectId={effectiveProject?.id ?? null}
        activeSessionKey={activeSessionKey}
        open={sideOpen}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        onSelectSession={handleSelectSession}
        onNewSession={handleNewSession}
        onRenameSession={handleRenameSession}
        onDeleteSession={handleDeleteSession}
        onOpenAppSettings={openAppSettings}
        onBackToMap={() => goSpace('solar')}
        onCloseMobile={() => setSideOpen(false)}
      />

      <main className="ws-main">
        <WorkspaceTopBar
          projectName={effectiveProject?.name ?? ''}
          session={activeSession}
          onToggleSidebar={() => setSideOpen((v) => !v)}
          onClose={variant === 'modal' ? onClose : undefined}
        />

        {missingWorkspaceSession ? (
          <div style={{ maxWidth: 704, width: '100%', margin: '12px auto 0', padding: '0 16px' }}>
            <div className="ws-ask" style={{ marginTop: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="ws-note">요청한 대화 세션을 찾을 수 없습니다.</span>
              <button
                type="button"
                className="ws-btn ghost"
                onClick={() => openWorkspace(effectiveProject?.slug ?? null, null)}
              >
                새 대화로 이동
              </button>
            </div>
          </div>
        ) : null}

        <ConversationThread
          projects={projects}
          selectedProject={effectiveProject}
          onSelectProject={(projectId) => {
            setFallbackProjectId(projectId);
            const slug = projects.find((p) => p.id === projectId)?.slug ?? null;
            openWorkspace(slug, null);
            pickStation(projectId, null);
          }}
          activeKind={activeKind}
          sessionDetail={aiSessionDetailQuery.data ?? null}
          sessionLoading={aiSessionDetailQuery.isLoading}
          orchDetail={orchDetailQuery.data ?? null}
          orchLoading={orchDetailQuery.isLoading}
          chatDetail={chatDetailQuery.data ?? null}
          chatLoading={chatDetailQuery.isLoading}
          actionBusy={actionBusy}
          actionError={actionError}
          reportSavedTitle={reportSavedTitle}
          onResolveApproval={handleResolveApproval}
          onRequestCommit={handleRequestCommit}
          onApprovePlan={handleApprovePlan}
          onCommitRun={handleCommitRun}
          onReworkRun={handleReworkRun}
          onCancelRun={handleCancelRun}
          onSaveReport={handleSaveReport}
        />

        <PromptComposer
          prompt={prompt}
          onPromptChange={setPrompt}
          mode={mode}
          onModeChange={setMode}
          model={selectedModel}
          onModelChange={setSelectedModel}
          verifyCommand={verifyCommand}
          onVerifyCommandChange={setVerifyCommand}
          availableTools={availableTools}
          supportedModels={supportedModels}
          settings={settings}
          activeSession={activeSession}
          hasPendingApproval={hasPendingApproval}
          hasMessages={hasMessages}
          canRunProject={Boolean(effectiveProject?.canRun)}
          isSubmitting={submitting}
          isExecuting={activeExecuting}
          onSubmit={() => void handleSubmit()}
          onCancel={() => void handleCancelActive()}
          onOpenRoleSettings={() => {
            setRoleError(null);
            setRoleSettingsOpen(true);
          }}
        />
      </main>

      <RoleSettingsModal
        open={roleSettingsOpen}
        settings={settings}
        supportedModels={supportedModels}
        availableTools={availableTools}
        saving={roleSaving}
        error={roleError}
        onSave={handleSaveRoleSettings}
        onClose={() => setRoleSettingsOpen(false)}
      />
    </div>
  );

  if (variant === 'modal') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-0 md:p-6">
        <button
          type="button"
          aria-label="작업 지시 팝업 닫기"
          onClick={() => onClose?.()}
          className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
        />
        {shellBody}
      </div>
    );
  }

  return shellBody;
};
