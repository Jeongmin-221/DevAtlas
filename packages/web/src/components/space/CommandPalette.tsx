import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Code2, FileText, Lightbulb, Search, X } from 'lucide-react';
import type { SearchResult } from '@devatlas/shared';
import { api } from '../../api/client';
import { useWorkspaceStore } from '../../stores/workspace';
import { isFindShortcut } from './find-shortcut';
import { GovIcon, useIsMobile } from './primitives';
import { useProjectMetas, type ProjectMeta } from './project-meta';

type Group = 'project' | 'code' | 'wiki' | 'knowledge';

interface PaletteItem {
  key: string;
  group: Group;
  title: string;
  meta: string;
  mono?: boolean;
  color?: string;
  run: () => void;
}

const GROUP_LABEL: Record<Group, string> = {
  project: '프로젝트',
  code: '코드 · Code World',
  wiki: '위키 · 중앙정부',
  knowledge: '지식 · 도서관',
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

/**
 * 전역 통합 검색 (Ctrl K) — 프로젝트(행성) · 코드 · 위키 · 지식.
 * 검색 API는 프로젝트 범위이므로 클라이언트에서 프로젝트별 요청을 합친다(서버 변경 없음).
 * 접두어: @ 프로젝트 · # 지식 · / 코드
 */
export const CommandPalette: React.FC = () => {
  const open = useWorkspaceStore((s) => s.searchModalOpen);
  const setOpen = useWorkspaceStore((s) => s.setSearchModalOpen);
  const enterProjectCodeWorld = useWorkspaceStore((s) => s.enterProjectCodeWorld);
  const jumpToProjectCodeNode = useWorkspaceStore((s) => s.jumpToProjectCodeNode);
  const jumpToProjectWiki = useWorkspaceStore((s) => s.jumpToProjectWiki);
  const jumpToKnowledge = useWorkspaceStore((s) => s.jumpToKnowledge);
  const openProjectLibrary = useWorkspaceStore((s) => s.openProjectLibrary);
  const metas = useProjectMetas();
  const mobile = useIsMobile();

  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isFindShortcut(e)) {
        e.preventDefault();
        const { searchModalOpen, settingsOpen, newProjectOpen } = useWorkspaceStore.getState();
        if (settingsOpen || newProjectOpen) return;
        if (searchModalOpen) {
          searchInput.current?.focus();
          searchInput.current?.select();
        } else {
          setOpen(true);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useWorkspaceStore.getState().searchModalOpen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setOpen]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setCursor(0);
    }
  }, [open]);

  const prefix = query.startsWith('@') ? 'project' : query.startsWith('#') ? 'knowledge' : query.startsWith('/') ? 'code' : null;
  const term = (prefix ? query.slice(1) : query).trim();
  const debounced = useDebounced(term, 180);

  const results = useQueries({
    queries: metas.list.map((m) => ({
      queryKey: ['unified-search', m.slug, debounced],
      queryFn: () => api.search(m.slug, debounced),
      enabled: open && debounced.length > 0 && prefix !== 'project',
      staleTime: 30_000,
    })),
  });
  const fetching = results.some((r) => r.isFetching);

  const items: PaletteItem[] = useMemo(() => {
    const out: PaletteItem[] = [];
    const t = term.toLowerCase();
    if (!prefix || prefix === 'project') {
      const projects = metas.list.filter((m) => !m.isPersonal && (!t || m.name.toLowerCase().includes(t) || m.slug.includes(t)));
      for (const m of projects.slice(0, 6)) {
        out.push({
          key: `p:${m.id}`,
          group: 'project',
          title: m.name,
          meta: m.hasWorld ? `대륙 · 국가 ${m.countryCount} · 파일 ${m.fileCount}` : '대륙 · 분석 전',
          color: m.color,
          run: () => enterProjectCodeWorld(m.slug),
        });
      }
    }
    if (prefix !== 'project' && debounced.length > 0) {
      const merged: Array<{ r: SearchResult; m: ProjectMeta }> = [];
      results.forEach((res, i) => {
        const m = metas.list[i];
        if (!m || !res.data) return;
        for (const r of res.data.results) merged.push({ r, m });
      });
      merged.sort((a, b) => b.r.score - a.r.score);
      const per: Record<Group, number> = { project: 0, code: 0, wiki: 0, knowledge: 0 };
      for (const { r, m } of merged) {
        const group: Group = r.entityType === 'code_node' ? 'code' : r.entityType === 'wiki_page' ? 'wiki' : 'knowledge';
        if (prefix && prefix !== group) continue;
        if (per[group] >= (prefix ? 14 : 5)) continue;
        per[group] += 1;
        out.push({
          key: `${r.entityType}:${m.slug}:${r.entityId}`,
          group,
          title: r.title,
          meta:
            group === 'code'
              ? `${m.name} › ${r.entityId.replace(/^(file|symbol|category|dir):/, '').split('#')[0]}`
              : group === 'wiki'
                ? `${m.name} 중앙정부`
                : `${m.name}${r.entityType === 'work_session' ? ' · 작업 세션' : r.snippet ? ` · ${r.snippet.slice(0, 40)}` : ''}`,
          mono: group === 'code',
          color: m.color,
          run: () => {
            if (group === 'code') jumpToProjectCodeNode(m.slug, r.entityId);
            else if (group === 'wiki') jumpToProjectWiki(m.slug, r.entityId);
            else if (r.entityType === 'work_session' && !m.isPersonal) openProjectLibrary(m.slug);
            else jumpToKnowledge(r.entityId, m.isPersonal ? null : m.slug);
          },
        });
      }
    }
    const order: Group[] = ['project', 'code', 'wiki', 'knowledge'];
    return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  }, [term, prefix, debounced, metas.list, results, enterProjectCodeWorld, jumpToProjectCodeNode, jumpToProjectWiki, jumpToKnowledge, openProjectLibrary]);

  useEffect(() => setCursor(0), [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${cursor}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  if (!open) return null;

  const close = () => setOpen(false);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(items.length - 1, c + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(0, c - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[cursor]?.run();
    }
  };

  let lastGroup: Group | null = null;

  return (
    <>
      <div className="anim-fade absolute inset-0 z-[60]" style={{ background: 'rgba(4,6,12,.55)' }} onClick={close} />
      <div
        role="dialog"
        aria-label="통합 검색"
        className="panel anim-card absolute z-[61] flex flex-col overflow-hidden"
        style={
          mobile
            ? { inset: 0, borderRadius: 0, paddingTop: 'env(safe-area-inset-top)' }
            : { left: '50%', top: 110, width: 'min(640px, calc(100% - 32px))', transform: 'translateX(-50%)', boxShadow: 'var(--shadow)', maxHeight: 'calc(100% - 160px)' }
        }
        onKeyDown={onKeyDown}
      >
        <div className="flex h-[50px] shrink-0 items-center gap-2.5 border-b border-[var(--line)] px-4">
          <Search className="h-4 w-4 text-[var(--fg-3)]" strokeWidth={1.6} />
          <input
            autoFocus
            ref={searchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="프로젝트 · 코드 · 위키 · 지식 검색"
            aria-label="통합 검색어"
            className="min-w-0 flex-1 border-0 bg-transparent text-[15px] text-[var(--fg)] outline-none placeholder:text-[var(--fg-3)]"
          />
          {fetching && <span className="dim text-[11.5px]">검색 중…</span>}
          {mobile ? (
            <button type="button" className="btn ghost ic" style={{ width: 44, height: 44 }} onClick={close} aria-label="닫기">
              <X className="h-5 w-5" />
            </button>
          ) : (
            <span className="kbd">Esc</span>
          )}
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pb-1.5">
          {items.length === 0 && (
            <p className="dim m-0 p-6 text-center text-xs">
              {term ? (fetching ? '검색 중…' : '결과가 없습니다.') : '파일명 · 함수명 · 위키 제목 · 의사결정 키워드를 입력하세요.'}
            </p>
          )}
          {items.map((it, idx) => {
            const header = it.group !== lastGroup ? GROUP_LABEL[it.group] : null;
            lastGroup = it.group;
            const on = idx === cursor;
            return (
              <React.Fragment key={it.key}>
                {header && <div className="sec px-3.5 pb-1 pt-2.5">{header}</div>}
                <button
                  type="button"
                  data-idx={idx}
                  onMouseMove={() => setCursor(idx)}
                  onClick={() => it.run()}
                  className="mx-1.5 flex w-[calc(100%-12px)] cursor-pointer items-center gap-2.5 rounded-md border-0 px-3 text-left text-[var(--fg)]"
                  style={{ height: mobile ? 44 : 36, background: on ? 'var(--bg-3)' : 'transparent' }}
                >
                  <span className="inline-flex w-4 shrink-0 justify-center text-[var(--fg-3)]">
                    {it.group === 'project' ? (
                      <span className="h-2 w-2 rounded-full" style={{ background: it.color }} />
                    ) : it.group === 'code' ? (
                      <Code2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                    ) : it.group === 'wiki' ? (
                      <GovIcon size={14} />
                    ) : (
                      <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.6} />
                    )}
                  </span>
                  <span className={`min-w-0 flex-1 truncate ${it.mono ? 'mono text-[12.5px]' : ''}`}>{it.title}</span>
                  <span className="dim max-w-[45%] truncate text-[11.5px]">{it.meta}</span>
                  {on && it.group === 'project' && !mobile && <span className="kbd">↵ 진입</span>}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        {!mobile && (
          <div className="dim flex shrink-0 flex-wrap gap-3.5 border-t border-[var(--line)] px-3.5 py-2 text-[11.5px]">
            <span>
              <span className="kbd">↑↓</span> 이동
            </span>
            <span>
              <span className="kbd">↵</span> 열기 · 대륙은 Code World 진입
            </span>
            <span>
              <span className="kbd">@</span> 프로젝트
            </span>
            <span>
              <span className="kbd">#</span> 지식
            </span>
            <span>
              <span className="kbd">/</span> 코드
            </span>
            <span className="ml-auto inline-flex items-center gap-1">
              <FileText className="h-3 w-3" /> 프로젝트 {metas.list.length}개 범위
            </span>
          </div>
        )}
      </div>
    </>
  );
};
