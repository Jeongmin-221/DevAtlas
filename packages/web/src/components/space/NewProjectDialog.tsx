import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '../../api/client';
import { useWorkspaceStore } from '../../stores/workspace';

/** 프로젝트(행성) 등록 — 태양계 공간 위 모달 */
export const NewProjectDialog: React.FC = () => {
  const queryClient = useQueryClient();
  const open = useWorkspaceStore((s) => s.newProjectOpen);
  const setOpen = useWorkspaceStore((s) => s.setNewProjectOpen);
  const setProjectSlug = useWorkspaceStore((s) => s.setProjectSlug);
  const [name, setName] = useState('');
  const [rootPath, setRootPath] = useState('');
  const [desc, setDesc] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      api.projects.create({ name: name.trim(), rootPath: rootPath.trim(), description: desc.trim(), sourceType: 'local' }),
    onSuccess: (res) => {
      setError(null);
      setOpen(false);
      setName('');
      setRootPath('');
      setDesc('');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['solar-system'] });
      setProjectSlug(res.project.slug);
    },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  });

  if (!open) return null;

  return (
    <div className="anim-fade absolute inset-0 z-[70] flex items-center justify-center p-4" style={{ background: 'rgba(4,6,12,.55)' }} onClick={() => setOpen(false)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
        onClick={(e) => e.stopPropagation()}
        className="panel anim-card flex w-full max-w-md flex-col gap-4 p-5"
        style={{ boxShadow: 'var(--shadow)', borderRadius: 12 }}
        aria-label="새 프로젝트 등록"
      >
        <div className="flex items-center justify-between">
          <h3 className="m-0 text-[15px] font-semibold">새 프로젝트 등록</h3>
          <button type="button" className="btn ghost ic" onClick={() => setOpen(false)} aria-label="닫기">
            <X className="h-4 w-4" />
          </button>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">프로젝트 이름</span>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} required placeholder="예: DevAtlas" />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">서버 내 프로젝트 절대 경로</span>
          <input
            className="field mono"
            value={rootPath}
            onChange={(e) => setRootPath(e.target.value)}
            required
            placeholder="/srv/projects/devatlas 또는 C:\Projects\DevAtlas"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="dim text-xs">설명 (선택)</span>
          <input className="field" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="프로젝트 간단 소개" />
        </label>
        {error && <p className="m-0 text-xs text-[var(--err)]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            취소
          </button>
          <button type="submit" className="btn pri" disabled={mutation.isPending}>
            {mutation.isPending ? '등록 중…' : '등록'}
          </button>
        </div>
      </form>
    </div>
  );
};
