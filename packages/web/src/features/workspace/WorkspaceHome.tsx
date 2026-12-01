import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { parseWorkspaceOrder, WORKSPACE_ORDER_PREFIX, type WorkSession } from '@devatlas/shared';
import { api, type WorkspaceRun } from '../../api/client';
import { useIsMobile } from '../../components/space/primitives';
import { useWorkspaceStore } from '../../stores/workspace';
import { useStationStore } from './station-store';

const field = 'w-full rounded-lg border border-[var(--bg-3)] bg-[var(--bg-1)] px-3 py-2 text-sm';
const panel = 'min-w-0 rounded-xl border border-[var(--bg-3)] p-4';
const statusLabels: Record<WorkspaceRun['status'], string> = {
  queued: '대기 중', running: '실행 중', completed: '완료', failed: '실패', interrupted: '중단됨',
};
const active = (run: WorkspaceRun | null) => run?.status === 'queued' || run?.status === 'running';

export function WorkspaceHome() {
  const previousProject = useWorkspaceStore((state) => state.selectedProjectSlug);
  // 지도(대륙 · 배)에서 고른 프로젝트와 같은 상태를 쓴다
  const projectChoice = useStationStore((state) => state.pickedProjectId) ?? '';
  const pick = useStationStore((state) => state.pick);
  const mobile = useIsMobile();
  const projects = useQuery({ queryKey: ['workspace-projects'], queryFn: api.projects.list });
  const capabilities = useQuery({ queryKey: ['workspace-capabilities'], queryFn: api.workspace.capabilities });
  const choices = projects.data?.projects.filter((item) => item.config?.hideFromSolarSystem !== true) ?? [];
  const project = choices.find((p) => p.id === projectChoice) ?? choices.find((p) => p.slug === previousProject) ?? choices[0];

  return (
    <aside
      aria-label="작업 본부"
      className="anim-sheet absolute z-30 overflow-y-auto border border-[var(--line)] bg-[var(--bg-1)]"
      style={
        mobile
          ? { left: 0, right: 0, bottom: 0, height: '56%', borderRadius: '16px 16px 0 0', paddingBottom: 'env(safe-area-inset-bottom)' }
          : { right: 16, top: 56, bottom: 16, width: 'min(460px, calc(100% - 32px))', borderRadius: 14, boxShadow: 'var(--shadow)' }
      }
    >
      <div className="grid gap-4 p-4">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-lg font-semibold">작업 본부</h1>
            <div className="flex flex-wrap gap-1">
              <a className="btn ghost text-sm" href="/mobile/">모바일 대화</a>
              <a className="btn ghost text-sm" href="https://claude.ai/code" target="_blank" rel="noreferrer">Claude 구독으로 열기</a>
            </div>
          </div>
          <p className="text-[12.5px] text-[var(--fg-2)]">작업을 실행하면 로봇 작업자가 사무실 책상에 앉아 일하고, 세계지도에서는 배가 그 프로젝트 대륙으로 출항합니다. 책상을 누르면 그 작업을 볼 수 있습니다.</p>
        </div>
        <label className="grid gap-1.5 text-sm">
          프로젝트
          <select className={field} value={project?.id ?? ''} onChange={(event) => pick(event.target.value)}>
            {!project && <option value="">{projects.isLoading ? '불러오는 중…' : '프로젝트 없음'}</option>}
            {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {projects.error && <p role="alert">{projects.error.message}</p>}
        {capabilities.error && <p role="alert">{capabilities.error.message}</p>}
        {project && <ProjectOrders key={project.id} projectId={project.id} enabled={capabilities.data?.tools.includes('Codex') ?? false} />}
      </div>
    </aside>
  );
}

function ProjectOrders({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const pickedSession = useStationStore((state) => state.pickedSessionId);
  const [selected, setSelected] = useState(pickedSession ?? '');
  useEffect(() => {
    if (pickedSession) setSelected(pickedSession);
  }, [pickedSession]);
  const queryClient = useQueryClient();
  const queryKey = ['work-sessions', projectId];
  const sessions = useQuery({ queryKey, queryFn: () => api.sessions.list(projectId) });
  const orders = (sessions.data?.sessions ?? []).filter((session) => parseWorkspaceOrder(session.description));
  const session = orders.find((item) => item.id === selected);
  const prefix = `${WORKSPACE_ORDER_PREFIX}Codex\n\n`;
  const save = useMutation({
    mutationFn: () => api.sessions.create(projectId, { name: name.trim(), description: prefix + instructions.trim() }),
    onSuccess: ({ session: created }) => {
      setName('');
      setInstructions('');
      setSelected(created.id);
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim() && instructions.trim()) save.mutate();
  }

  return (
    <div className="grid items-start gap-4">
      <div className="grid gap-4">
        <form className={`${panel} grid gap-3`} onSubmit={submit}>
          <h2 className="font-semibold">새 작업 지시</h2>
          <label className="grid gap-1 text-sm">제목
            <input className={field} required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">실행 도구
            <select className={field} defaultValue="Codex"><option>Codex</option></select>
          </label>
          <label className="grid gap-1 text-sm">작업할 내용
            <textarea className={field} rows={5} required maxLength={5000 - prefix.length} value={instructions} onChange={(event) => setInstructions(event.target.value)} />
          </label>
          {save.error && <div role="alert" className="text-sm">{save.error.message}</div>}
          <button className="btn primary justify-self-start" type="submit" disabled={save.isPending || !name.trim() || !instructions.trim()}>지시 저장</button>
        </form>
        <section className={panel}>
          <h2 className="mb-2 font-semibold">저장된 작업 지시</h2>
          {sessions.error ? <p role="alert">{sessions.error.message}</p>
            : !orders.length && <p className="text-sm text-[var(--fg-2)]">{sessions.isLoading ? '불러오는 중…' : '저장된 작업 지시가 없습니다.'}</p>}
          <ul className="grid gap-1">
            {orders.map((order) => (
              <li key={order.id}>
                <button type="button" className={`btn w-full justify-start text-left ${selected === order.id ? 'primary' : 'ghost'}`}
                  aria-pressed={selected === order.id} onClick={() => setSelected(order.id)}>
                  <span className="truncate">{order.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {session && <OrderDetail key={session.id} projectId={projectId} session={session} enabled={enabled} />}
    </div>
  );
}

function OrderDetail({ projectId, session, enabled }: { projectId: string; session: WorkSession; enabled: boolean }) {
  const order = parseWorkspaceOrder(session.description);
  const [token, setToken] = useState('');
  const [watch, setWatch] = useState<{ token: string } | null>(null);
  const [run, setRun] = useState<WorkspaceRun | null>(null);
  const [runError, setRunError] = useState('');
  const start = useMutation({
    mutationFn: (key: string) => api.workspace.run(projectId, session.id, session.revision, key),
    onSuccess: ({ run: started }, key) => {
      setRun(started);
      setRunError('');
      setWatch({ token: key });
    },
  });
  const polling = active(run);
  const upsertRun = useStationStore((state) => state.upsertRun);

  // 실행 상태를 작업 본부와 지도에 알린다 (배 출항 · 귀환)
  useEffect(() => {
    if (!run || !order) return;
    upsertRun({ sessionId: session.id, projectId, title: session.name, tool: order.tool, status: run.status });
  }, [run, order?.tool, session.id, session.name, projectId, upsertRun]);

  useEffect(() => {
    if (!watch) return;
    const key = watch.token;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      try {
        const response = await api.workspace.get(projectId, session.id, key, abort.signal);
        if (abort.signal.aborted) return;
        setRun(response.run);
        setRunError('');
        if (active(response.run)) timer = setTimeout(() => void read(), 2000);
      } catch (error) {
        if (abort.signal.aborted) return;
        setRunError(error instanceof Error ? error.message : '실행 결과를 불러오지 못했습니다.');
        setWatch(null);
      }
    }
    void read();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [watch, projectId, session.id]);

  if (!order) return null;
  const executable = enabled && order.tool === 'Codex';
  return (
    <section className={`${panel} grid gap-4`}>
      <div>
        <h2 className="break-words text-lg font-semibold">{session.name}</h2>
        <div className="text-sm text-[var(--fg-2)]">{order.tool} · {session.status === 'closed' ? '종료된 세션' : '열린 세션'}</div>
      </div>
      <p className="whitespace-pre-wrap break-words text-sm">{order.prompt}</p>
      {executable ? (
        <div className="grid gap-2">
          <label className="grid gap-1 text-sm">홈서버 실행 키
            <input className={field} type="password" autoComplete="off" value={token} disabled={start.isPending}
              onChange={(event) => {
                setToken(event.target.value);
                setWatch(null);
                setRun(null);
                setRunError('');
                start.reset();
              }} />
          </label>
          <p className="text-sm text-[var(--fg-2)]">실행하면 프로젝트의 커밋된 코드를 복사해 작업합니다. 결과에서 변경 내용을 확인할 수 있습니다.</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn primary" type="button" disabled={!token || !order.prompt || session.status !== 'active' || start.isPending || polling}
              onClick={() => start.mutate(token)}>홈서버에서 실행</button>
            <button className="btn ghost" type="button" disabled={!token || start.isPending || polling}
              onClick={() => setWatch({ token })}>최근 실행 확인</button>
          </div>
        </div>
      ) : <p className="text-sm text-[var(--fg-2)]">{order.tool === 'Codex' ? '홈서버에서 Codex 실행이 활성화되면 여기서 실행할 수 있습니다.' : '이 도구의 홈서버 실행은 지원하지 않습니다.'}</p>}
      {(start.error || runError) && <p role="alert" className="text-sm">{start.error?.message || runError}</p>}
      {run && (
        <div className="grid gap-2 border-t border-[var(--bg-3)] pt-3">
          <h3 className="font-semibold" aria-live="polite">실행 {statusLabels[run.status]}</h3>
          {run.error && <p className="text-sm" role="alert">{run.error}</p>}
          {run.result && (
            <>
              <p className="whitespace-pre-wrap break-words text-sm">{run.result.summary}</p>
              <p className="break-all text-xs text-[var(--fg-2)]">기준 커밋 {run.result.baseCommit}</p>
              {run.result.patchTruncated && <p className="text-sm">변경량 또는 Git 오류로 패치를 표시할 수 없습니다.</p>}
              {run.result.patch && <details><summary className="cursor-pointer text-sm">변경 내용</summary>
                <pre className="mt-2 max-h-96 overflow-auto rounded-lg bg-[var(--bg-1)] p-3 text-xs">{run.result.patch}</pre>
              </details>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
