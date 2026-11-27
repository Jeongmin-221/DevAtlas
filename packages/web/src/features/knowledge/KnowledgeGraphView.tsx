import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { EntityType, KnowledgeGraphNode } from '@devatlas/shared';
import { api } from '../../api/client';

interface Props {
  projectSlug: string;
  root: { type: EntityType; id: string } | null;
  sessionNames: ReadonlyMap<string,string>;
  onOpen: (node: KnowledgeGraphNode) => void;
}

const relationNames = {
  contains:'세션 소속', references:'참조', documents:'문서화',
  decides_for:'결정 근거', discusses:'논의', derived_from:'파생',
};

export function KnowledgeGraphView({projectSlug,root,sessionNames,onOpen}: Props) {
  const id=useId().replaceAll(':','');
  const [depth,setDepth]=useState(2);
  const [groupBy,setGroupBy]=useState<'type'|'session'>('session');
  const [selection,setSelection]=useState<string>();
  const [focus,setFocus]=useState<Props['root']>(null);
  const origin=focus??root;
  const query=useQuery({
    queryKey:['knowledge-graph',projectSlug,origin?.type,origin?.id,depth],
    queryFn:()=>api.knowledge.graph(projectSlug,origin!.type,origin!.id,depth),
    enabled:!!origin,
  });
  const graph=query.data?.graph;
  const selected=graph?.nodes.find(node=>node.key===selection)??graph?.nodes.find(node=>node.key===graph.root);
  const neighbors=graph?.edges.filter(edge=>edge.source===selected?.key||edge.target===selected?.key)??[];
  const groups=new Map<string,KnowledgeGraphNode[]>();
  for(const node of graph?.nodes??[]) {
    const type=node.materialType??({knowledge:'자료',work_session:'작업 세션',wiki_page:'위키',code_node:'코드 근거'}[node.type]);
    const group=groupBy==='session' && node.type==='knowledge'
      ? (node.sessionId ? sessionNames.get(node.sessionId)??node.sessionId : '세션 미소속')
      : type;
    groups.set(group,[...(groups.get(group)??[]),node]);
  }
  const positions=new Map<string,{x:number;y:number}>();
  const columns=Array.from(groups);
  columns.forEach(([,nodes],col)=>nodes.forEach((node,row)=>positions.set(node.key,{x:117+col*230,y:56+row*57})));
  const width=Math.max(300,columns.length*230+35);
  const height=Math.max(140,...columns.map(([,nodes])=>nodes.length*57+40));
  const activeKeys=new Set(neighbors.flatMap(edge=>[edge.source,edge.target]));
  return <section aria-label="지식 관계 그래프" className="min-h-0 flex-1 overflow-auto p-3 text-xs">
    <div className="mb-3 flex flex-wrap gap-3">
      <label>탐색 깊이 <select value={depth} onChange={e=>setDepth(Number(e.target.value))}><option>1</option><option>2</option><option>3</option></select></label>
      <label>그룹 <select value={groupBy} onChange={e=>setGroupBy(e.target.value as typeof groupBy)}><option value="session">세션별</option><option value="type">유형별</option></select></label>
      {focus&&<button type="button" onClick={()=>setFocus(null)}>처음 기준으로</button>}
    </div>
    {!origin&&<p>목록에서 자료나 세션을 선택하세요.</p>}
    {query.isLoading&&<p>관계를 불러오는 중…</p>}
    {query.error&&<p role="alert">{query.error.message}</p>}
    {graph?.truncated&&<p>표시 한도에 도달했습니다. 노드를 선택해 주변 관계를 탐색하세요.</p>}
    {graph&&<div className="overflow-auto border border-[var(--border-subtle)]">
      <svg width={width} height={height} aria-label="방향과 연결 유형을 표시하는 그래프">
        <defs><marker id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="context-stroke"/></marker></defs>
        {columns.map(([name],col)=><text key={name} x={25+col*230} y={21} fill="currentColor">{name.slice(0,27)}</text>)}
        {graph.edges.map(edge=>{
          const a=positions.get(edge.source),b=positions.get(edge.target);
          if(!a||!b)return null;
          const active=edge.source===selected?.key||edge.target===selected?.key;
          const right=b.x>=a.x;
          const side=right?1:-1;
          const x1=a.x+side*92,x2=b.x-side*96;
          let d=`M ${x1} ${a.y} Q ${(x1+x2)/2} ${(a.y+b.y)/2+side*23}, ${x2} ${b.y}`;
          if(a.x===b.x)d=`M ${a.x+92} ${a.y-5} C ${a.x+135} ${a.y-14}, ${a.x+135} ${b.y+16}, ${b.x+96} ${b.y+5}`;
          return <path key={edge.id} d={d} fill="none" stroke={active?'#fbbf24':edge.relation==='contains'?'#34d399':'#64748b'}
            strokeWidth={active?2:1.3} strokeDasharray={edge.missing?'4 4':undefined} markerEnd={`url(#${id})`}>
            <title>{relationNames[edge.relation]}</title>
          </path>;
        })}
        {graph.nodes.map(node=>{
          const {x,y}=positions.get(node.key)!;
          const current=node.key===selected?.key;
          return <g key={node.key} role="button" tabIndex={0} aria-label={node.title} aria-pressed={current}
            onClick={()=>setSelection(node.key)} onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();setSelection(node.key);}}}
            className="cursor-pointer" opacity={current||activeKeys.has(node.key)?1:0.72}>
            <rect x={x-91} y={y-16} rx="4" width="182" height="32" fill={current?'#713f12':'#1e293b'} stroke={current?'#fbbf24':'#64748b'}/>
            <text textAnchor="middle" x={x} y={y+4} fill="#fff">{node.title.length>25?node.title.slice(0,24)+'…':node.title}</text>
            <title>{node.title}</title>
          </g>;
        })}
      </svg>
    </div>}
    {selected&&<div className="mt-3 space-y-2" aria-label="선택한 노드">
      <strong>{selected.title}</strong>
      {!selected.missing&&<div className="flex gap-3">
        <button type="button" className="underline" onClick={()=>onOpen(selected)}>선택 자료 상세 열기</button>
        <button type="button" className="underline" onClick={()=>setFocus({type:selected.type,id:selected.id})}>이 노드 주변 탐색</button>
      </div>}
      <ul>{neighbors.map(edge=>{
        const outgoing=edge.source===selected.key;
        const other=graph?.nodes.find(node=>node.key===(outgoing?edge.target:edge.source));
        if(!other)return null;
        return <li key={edge.id} className="py-1">{outgoing?'→':'←'} {relationNames[edge.relation]}{' '}
          <button type="button" className="underline" onClick={()=>setSelection(other.key)}>{other.title}</button>
          {edge.missing&&' (이전 코드 근거)'}
        </li>;
      })}</ul>
    </div>}
  </section>;
}
