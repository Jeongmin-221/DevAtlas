import { useEffect, useRef } from 'react';
import { useWorkspaceStore } from '../stores/workspace';
import { formatAppRoute, parseAppUrl, titleForRoute } from './routes';

let hydratedOnce = false;
let suppressNextPush = false;

/**
 * 최초 렌더 직전 현재 브라우저 URL을 스토어에 즉시 반영한다.
 * 새로고침·직접 URL 접근 시 `/`가 깜빡이지 않도록 동기적으로 실행한다.
 */
export function hydrateRouteFromLocation(): void {
  if (hydratedOnce || typeof window === 'undefined') return;
  hydratedOnce = true;
  const parsed = parseAppUrl(window.location.pathname, window.location.search);
  suppressNextPush = true;
  try {
    useWorkspaceStore.getState().applyParsedRoute(parsed);
    if (parsed.matched && parsed.canonicalize) {
      const canonical = formatAppRoute(useWorkspaceStore.getState());
      const current = `${window.location.pathname}${window.location.search}`;
      if (canonical !== current) {
        window.history.replaceState({ devatlas: true }, '', canonical);
      }
    }
  } finally {
    suppressNextPush = false;
  }
}

/**
 * URL을 현재 히스토리 엔트리에서 조용히 정규화한다 (예: projectId -> projectSlug).
 * 불필요한 뒤로가기 항목을 쌓지 않는다.
 */
export function replaceCurrentUrlSilently(nextUrl: string): void {
  if (typeof window === 'undefined') return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current !== nextUrl) {
    window.history.replaceState({ devatlas: true }, '', nextUrl);
  }
}

/**
 * Zustand 라우트 상태 ↔ Browser History API 양방향 동기화 훅.
 * - 인증 전(기기 등록/로그인 대기)에는 브라우저 URL을 덮어쓰지 않아 인증 완료 후 의도한 URL로 진입한다.
 * - 의미 있는 페이지/탭/문서/세션 전환 시에만 pushState를 기록한다.
 * - popstate(브라우저·모바일 뒤로가기/앞으로가기) 수신 시 정확한 화면 상태를 복원한다.
 */
export function useAppRouter(authenticated: boolean, projectNameResolver?: (slug: string | null) => string | undefined): void {
  const applyingPopstateRef = useRef(false);

  // 1. popstate (브라우저 뒤로가기 / 앞으로가기 / 모바일 뒤로가기)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const parsed = parseAppUrl(window.location.pathname, window.location.search);
      applyingPopstateRef.current = true;
      suppressNextPush = true;
      try {
        useWorkspaceStore.getState().applyParsedRoute(parsed);
        if (parsed.matched && parsed.canonicalize) {
          const canonical = formatAppRoute(useWorkspaceStore.getState());
          replaceCurrentUrlSilently(canonical);
        }
      } finally {
        applyingPopstateRef.current = false;
        suppressNextPush = false;
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // 2. 스토어 변경 -> History pushState & document.title 동기화
  useEffect(() => {
    if (!authenticated || typeof window === 'undefined') return;

    const syncNow = (mode: 'push' | 'replace') => {
      const state = useWorkspaceStore.getState();
      const targetSlug =
        state.activeView === 'knowledge'
          ? state.libraryProjectSlug
          : state.activeView === 'work'
            ? state.workspaceProjectSlug
            : state.selectedProjectSlug;
      document.title = titleForRoute(state, projectNameResolver?.(targetSlug));

      if (applyingPopstateRef.current || suppressNextPush) return;

      const nextUrl = formatAppRoute(state);
      const currentUrl = `${window.location.pathname}${window.location.search}`;
      if (nextUrl === currentUrl) return;

      if (mode === 'replace') {
        window.history.replaceState({ devatlas: true }, '', nextUrl);
      } else {
        window.history.pushState({ devatlas: true }, '', nextUrl);
      }
    };

    // 인증 직후 초기 title 및 alias 정규화
    syncNow('replace');

    const unsubscribe = useWorkspaceStore.subscribe((state, prev) => {
      const prevUrl = formatAppRoute(prev);
      const nextUrl = formatAppRoute(state);
      const targetSlug =
        state.activeView === 'knowledge'
          ? state.libraryProjectSlug
          : state.activeView === 'work'
            ? state.workspaceProjectSlug
            : state.selectedProjectSlug;
      document.title = titleForRoute(state, projectNameResolver?.(targetSlug));

      if (applyingPopstateRef.current || suppressNextPush) return;
      if (prevUrl === nextUrl) return;

      const currentUrl = `${window.location.pathname}${window.location.search}`;
      if (nextUrl !== currentUrl) {
        window.history.pushState({ devatlas: true }, '', nextUrl);
      }
    });

    return unsubscribe;
  }, [authenticated, projectNameResolver]);
}
