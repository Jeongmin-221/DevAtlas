import { create } from 'zustand';
import type { WorkspaceRun } from '../../api/client';

/**
 * 우주정거장 장면이 그리는 작업 비행 정보.
 * 실행 상태는 홈서버 실행 키가 있어야 읽을 수 있으므로, 이 브라우저에서 실행하거나
 * '최근 실행 확인'으로 지켜보는 작업만 여기에 올라온다(서버 공개 범위는 그대로).
 */
export interface StationRun {
  sessionId: string;
  projectId: string;
  title: string;
  tool: string;
  status: WorkspaceRun['status'];
  /** 이 브라우저에서 처음 관측한 시각 */
  seenAt: number;
}

interface StationState {
  runs: Record<string, StationRun>;
  /** 장면에서 고른 프로젝트 · 작업 지시 (작업 패널이 따라감) */
  pickedProjectId: string | null;
  pickedSessionId: string | null;
  pick: (projectId: string | null, sessionId?: string | null) => void;
  upsertRun: (run: Omit<StationRun, 'seenAt'>) => void;
  removeRun: (sessionId: string) => void;
}

export const useStationStore = create<StationState>((set) => ({
  runs: {},
  pickedProjectId: null,
  pickedSessionId: null,
  pick: (projectId, sessionId = null) => set({ pickedProjectId: projectId, pickedSessionId: sessionId }),
  upsertRun: (run) =>
    set((s) => {
      const prev = s.runs[run.sessionId];
      if (prev && prev.status === run.status && prev.title === run.title) return s;
      return { runs: { ...s.runs, [run.sessionId]: { ...run, seenAt: prev?.seenAt ?? Date.now() } } };
    }),
  removeRun: (sessionId) =>
    set((s) => {
      if (!s.runs[sessionId]) return s;
      const next = { ...s.runs };
      delete next[sessionId];
      return { runs: next };
    }),
}));

export const isActiveRunStatus = (status: WorkspaceRun['status']) => status === 'queued' || status === 'running';

// 개발 서버에서만: 브라우저 콘솔로 비행 연출을 확인할 수 있게 노출 (실행 키 없이 장면만 검증)
const isDevBuild = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
if (isDevBuild && typeof window !== 'undefined') {
  (window as unknown as { __devatlasStation?: typeof useStationStore }).__devatlasStation = useStationStore;
}
