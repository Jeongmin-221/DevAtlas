import React,{useEffect,useState} from 'react';
import {useMutation,useQueryClient} from '@tanstack/react-query';
import type{WorkSession}from '@devatlas/shared';
import{api}from '../../api/client';
export function WorkSessionPanel({projectSlug,sessions,selected,onSelect}:{projectSlug:string;sessions:WorkSession[];selected:string|null;onSelect:(id:string|null)=>void}){
 const query=useQueryClient();const [editing,setEditing]=useState<{id:string;revision:number}|null>(null);
 const [show,setShow]=useState(false),[name,setName]=useState(''),[description,setDescription]=useState('');
 const current=sessions.find(s=>s.id===selected);
 useEffect(()=>{setEditing(null);setShow(false);},[projectSlug,selected]);
 const refresh=()=>{void query.invalidateQueries({queryKey:['sessions',projectSlug]});void query.invalidateQueries({queryKey:['knowledge',projectSlug]});void query.invalidateQueries({queryKey:['knowledge-detail',projectSlug]});};
 const save=useMutation({mutationFn:()=>editing?api.sessions.update(projectSlug,editing.id,{name,description,expectedRevision:editing.revision}):api.sessions.create(projectSlug,{name,description}),onSuccess:r=>{refresh();onSelect(r.session.id);setShow(false);setEditing(null);}});
 const status=useMutation({mutationFn:(s:WorkSession)=>api.sessions.update(projectSlug,s.id,{expectedRevision:s.revision,status:s.status==='active'?'closed':'active'}),onSuccess:refresh});
 const remove=useMutation({mutationFn:(s:WorkSession)=>api.sessions.delete(projectSlug,s.id,s.revision),onSuccess:()=>{refresh();onSelect(null);}});
 const error=save.error||status.error||remove.error;
 return <section aria-label="작업 세션 관리" className="border-b border-[var(--border-subtle)] px-3 py-2 text-xs">
  <div className="flex flex-wrap items-center gap-2"><label>작업 세션 <select aria-label="작업 세션 필터" value={selected??''} onChange={e=>onSelect(e.target.value||null)}><option value="">전체 자료</option><option value="none">세션 없는 자료</option>{sessions.map(s=><option key={s.id} value={s.id}>{s.name} · {s.status} · {s.itemCount}개</option>)}</select></label>
  <button type="button" onClick={()=>{setEditing(null);setName('');setDescription('');setShow(true);}}>새 작업 세션</button>
  {current&&<><button type="button" onClick={()=>{setEditing({id:current.id,revision:current.revision});setName(current.name);setDescription(current.description);setShow(true);}}>세션 수정</button><button type="button" disabled={status.isPending} onClick={()=>status.mutate(current)}>{current.status==='active'?'세션 종료':'세션 재개'}</button><button type="button" disabled={remove.isPending} onClick={()=>{if(window.confirm('세션을 삭제하고 자료는 프로젝트에 보존합니다. 계속할까요?'))remove.mutate(current);}}>세션 삭제</button></>}
  </div>
  {current&&<p className="mt-1 text-[var(--text-muted)]">{current.description} · 생성 {current.createdAt} · 수정 {current.updatedAt}</p>}
  {error&&<p role="alert" className="text-red-300">{error.message}</p>}
  {show&&<form aria-label="세션 편집" className="mt-2 flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();save.mutate();}}><input aria-label="세션 이름" placeholder="세션 이름" required value={name} onChange={e=>setName(e.target.value)} maxLength={200}/><input aria-label="세션 설명" placeholder="세션 설명" value={description} onChange={e=>setDescription(e.target.value)} maxLength={5000}/><button disabled={save.isPending} type="submit">세션 저장</button><button type="button" onClick={()=>setShow(false)}>취소</button></form>}
 </section>;
}
