import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OrchestrationRun, OrchestrationTask, OrchestrationTaskStatus } from '@devatlas/shared';
import { api, type RecentFinishedOrchestration, type WorkspaceRun } from '../../api/client';
import { useStationStore } from './station-store';

export type StationDepartureResolution =
  | { action: 'update'; status: WorkspaceRun['status'] }
  | { action: 'remove' };

function mapTaskFinalStatus(status: OrchestrationTaskStatus): WorkspaceRun['status'] | null {
  if (status === 'failed') return 'failed';
  if (status === 'cancelled' || status === 'skipped') return 'interrupted';
  if (status === 'completed') return 'completed';
  return null;
}

function mapRunFinalStatus(status: RecentFinishedOrchestration['status']): WorkspaceRun['status'] {
  if (status === 'failed') return 'failed';
  if (status === 'cancelled') return 'interrupted';
  return 'completed';
}

/**
 * 활성 목록에서 사라진 세션 키(`orch:<runId>` 또는 `orch:<runId>:<taskId>`)의
 * 실제 서버 최종 상태를 판정한다.
 * 서버에서 확인되지 않은 항목은 임의로 'completed' 처리하지 않는다.
 */
export function resolveStationDeparture(
  oldKey: string,
  activeRuns: ReadonlyArray<{ run: OrchestrationRun; tasks: OrchestrationTask[] }>,
  recentFinished: ReadonlyArray<RecentFinishedOrchestration>,
): StationDepartureResolution {
  if (!oldKey.startsWith('orch:')) {
    return { action: 'remove' };
  }
  const parts = oldKey.split(':');
  const runId = parts[1];
  const taskId = parts[2];
  if (!runId) return { action: 'remove' };

  // 1. 해당 오케스트레이션이 여전히 활성 상태인 경우 (단계 전환: planning → worker 등)
  const activeEntry = activeRuns.find((entry) => entry.run.id === runId);
  if (activeEntry) {
    if (!taskId) {
      // run-level 플레이스홀더가 개별 워커 키로 대체되었으므로 중복 제거
      return { action: 'remove' };
    }
    const task = activeEntry.tasks.find((t) => t.id === taskId);
    if (!task) return { action: 'remove' };
    const mapped = mapTaskFinalStatus(task.status);
    return mapped ? { action: 'update', status: mapped } : { action: 'remove' };
  }

  // 2. 최근 종료된 실행 목록에서 서버의 실제 최종 상태 확인
  const finished = recentFinished.find((entry) => entry.id === runId);
  if (finished) {
    if (taskId) {
      const task = finished.tasks.find((t) => t.id === taskId);
      const taskMapped = task ? mapTaskFinalStatus(task.status) : null;
      if (taskMapped) return { action: 'update', status: taskMapped };
    }
    return { action: 'update', status: mapRunFinalStatus(finished.status) };
  }

  // 3. 서버에서 삭제되었거나 최종 상태를 확인할 수 없는 경우 완료로 위장하지 않고 제거
  return { action: 'remove' };
}

/**
 * 활성 오케스트레이션 실행과 워커 상태를 3D 중앙본부(OfficeView)와
 * 세계지도 선박(WorldMapView)에 실시간으로 동기화한다.
 */
export function useOrchestrationStationSync(enabled: boolean): void {
  const seenKeysRef = useRef<Set<string>>(new Set());

  const { data } = useQuery({
    queryKey: ['orchestrations-active'],
    queryFn: () => api.orchestration.listActive(),
    enabled,
    refetchInterval: (query) => {
      const count = query.state.data?.runs?.length ?? 0;
      return count > 0 ? 3000 : 12000;
    },
    staleTime: 2000,
  });

  useEffect(() => {
    if (!enabled || !data) return;
    const store = useStationStore.getState();
    const currentKeys = new Set<string>();
    const recentFinished = data.recentFinished ?? [];

    for (const { run, tasks } of data.runs) {
      const activeTasks = tasks.filter((t) => t.status === 'running' || t.status === 'queued');
      if (activeTasks.length > 0) {
        for (const task of activeTasks) {
          const key = `orch:${run.id}:${task.id}`;
          currentKeys.add(key);
          store.upsertRun({
            sessionId: key,
            projectId: run.projectId,
            title: `[${task.taskKey}] ${task.title}`,
            tool: task.tool,
            status: task.status === 'running' ? 'running' : 'queued',
          });
        }
      } else {
        const key = `orch:${run.id}`;
        currentKeys.add(key);
        const label = run.title?.trim() || run.goal;
        const phaseTitle =
          run.status === 'planning'
            ? `계획 수립: ${label.slice(0, 32)}`
            : run.status === 'awaiting_approval'
              ? `계획 승인 대기: ${label.slice(0, 28)}`
              : run.status === 'reviewing'
                ? `결과 검토 중: ${label.slice(0, 28)}`
                : run.status === 'awaiting_final_approval'
                  ? `최종 승인 대기: ${label.slice(0, 28)}`
                  : run.status === 'integrating' || run.status === 'verifying'
                    ? `테스트·검증: ${label.slice(0, 28)}`
                    : label.slice(0, 36);
        store.upsertRun({
          sessionId: key,
          projectId: run.projectId,
          title: phaseTitle,
          tool: run.orchestratorTool,
          status:
            run.status === 'awaiting_approval' || run.status === 'awaiting_final_approval'
              ? 'queued'
              : 'running',
        });
      }
    }

    // 활성 목록에서 사라진 항목은 서버의 실제 최종 상태(completed/failed/cancelled)에 따라 반영
    for (const oldKey of seenKeysRef.current) {
      if (!currentKeys.has(oldKey)) {
        const existing = store.runs[oldKey];
        if (!existing) continue;
        const resolution = resolveStationDeparture(oldKey, data.runs, recentFinished);
        if (resolution.action === 'update') {
          store.upsertRun({ ...existing, status: resolution.status });
        } else {
          store.removeRun(oldKey);
        }
      }
    }

    seenKeysRef.current = currentKeys;
  }, [enabled, data]);
}
