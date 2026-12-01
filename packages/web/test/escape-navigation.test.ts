import { beforeEach, describe, expect, it } from 'vitest';
import {
  isEditableEventTarget,
  isPlainEscapeEvent,
  resolveCodeWorldEscapeAction,
  resolveGraphViewEscapeAction,
  resolveLibrary3DEscapeAction,
} from '../src/components/space/escape-navigation.js';
import { spaceOf, useWorkspaceStore } from '../src/stores/workspace.js';

describe('Esc 뒤로가기 판별', () => {
  it('단독 Escape 입력만 허용하고 반복·IME·수정키·이미 처리된 이벤트는 무시한다', () => {
    const base = {
      key: 'Escape',
      repeat: false,
      isComposing: false,
      defaultPrevented: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
    };

    expect(isPlainEscapeEvent(base)).toBe(true);
    expect(isPlainEscapeEvent({ ...base, key: 'Enter' })).toBe(false);
    expect(isPlainEscapeEvent({ ...base, repeat: true })).toBe(false);
    expect(isPlainEscapeEvent({ ...base, isComposing: true })).toBe(false);
    expect(isPlainEscapeEvent({ ...base, defaultPrevented: true })).toBe(false);
    expect(isPlainEscapeEvent({ ...base, ctrlKey: true })).toBe(false);
    expect(isPlainEscapeEvent({ ...base, metaKey: true })).toBe(false);
    expect(isPlainEscapeEvent({ ...base, altKey: true })).toBe(false);
  });

  it('입력 요소에서는 Esc 뒤로가기를 무시할 수 있게 판별한다', () => {
    expect(isEditableEventTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'BUTTON', isContentEditable: false } as unknown as EventTarget)).toBe(false);
    expect(isEditableEventTarget(null)).toBe(false);
  });

  it('Code World에서 카드 → 선택 노드 → 도시 → 국가 → 세계 지도 → 상위 공간 순서로 뒤로 간다', () => {
    expect(
      resolveCodeWorldEscapeAction({ hasCanvasCard: true, hasSelectedNode: true, level: 'city', canBackToParent: true }),
    ).toBe('clear-canvas-card');
    expect(
      resolveCodeWorldEscapeAction({ hasCanvasCard: false, hasSelectedNode: true, level: 'city', canBackToParent: true }),
    ).toBe('clear-node');
    expect(
      resolveCodeWorldEscapeAction({ hasCanvasCard: false, hasSelectedNode: false, level: 'city', canBackToParent: true }),
    ).toBe('go-country');
    expect(
      resolveCodeWorldEscapeAction({ hasCanvasCard: false, hasSelectedNode: false, level: 'country', canBackToParent: true }),
    ).toBe('go-world');
    expect(
      resolveCodeWorldEscapeAction({ hasCanvasCard: false, hasSelectedNode: false, level: 'world', canBackToParent: true }),
    ).toBe('back-to-parent');
    expect(
      resolveCodeWorldEscapeAction({ hasCanvasCard: false, hasSelectedNode: false, level: 'world', canBackToParent: false }),
    ).toBe('none');
  });

  it('GraphView에서는 팝오버를 먼저 닫고, 캔버스 미표시(트리/빈 상태)일 때 선택 해제 후 이전 공간으로 돌아간다', () => {
    expect(
      resolveGraphViewEscapeAction({ hasPopover: true, canvasHandlesEscape: true, hasSelectedNode: true }),
    ).toBe('close-popover');
    expect(
      resolveGraphViewEscapeAction({ hasPopover: false, canvasHandlesEscape: true, hasSelectedNode: true }),
    ).toBe('none');
    expect(
      resolveGraphViewEscapeAction({ hasPopover: false, canvasHandlesEscape: false, hasSelectedNode: true }),
    ).toBe('clear-node');
    expect(
      resolveGraphViewEscapeAction({ hasPopover: false, canvasHandlesEscape: false, hasSelectedNode: false }),
    ).toBe('go-back');
  });

  it('3D 도서관에서는 열린 층을 먼저 닫고, 전체 보기에서 이전 공간으로 돌아간다', () => {
    expect(resolveLibrary3DEscapeAction({ hasOpenShelf: true, hasSelectedFloor: true, canGoBack: true })).toBe('close-shelf');
    expect(resolveLibrary3DEscapeAction({ hasOpenShelf: false, hasSelectedFloor: true, canGoBack: true })).toBe('close-floor');
    expect(resolveLibrary3DEscapeAction({ hasOpenShelf: false, hasSelectedFloor: false, canGoBack: true })).toBe('go-back');
    expect(resolveLibrary3DEscapeAction({ hasOpenShelf: false, hasSelectedFloor: false, canGoBack: false })).toBe('none');
  });
});

describe('도서관 진입 전 뷰 복귀', () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      selectedProjectSlug: null,
      activeView: 'solar',
      selectedNodeKey: null,
      focusedNodeKey: null,
      selectedKnowledgeId: null,
      libraryProjectSlug: null,
      libraryReturnView: 'solar',
    });
  });

  it('도서관과 작업공간은 중앙본부에 속하고 도서관에서 본부로 복귀한다', () => {
    const store = useWorkspaceStore.getState();
    store.goSpace('headquarters');
    store.setActiveView('knowledge');
    expect(spaceOf(useWorkspaceStore.getState().activeView)).toBe('headquarters');
    store.returnFromLibrary();
    expect(useWorkspaceStore.getState().activeView).toBe('headquarters');
    store.setActiveView('work');
    expect(spaceOf(useWorkspaceStore.getState().activeView)).toBe('headquarters');
  });

  it('Code World에서 지식으로 이동한 뒤 도서관에서 Esc 복귀하면 원래 Code World로 돌아간다', () => {
    const store = useWorkspaceStore.getState();
    store.enterProjectCodeWorld('devatlas');
    store.jumpToKnowledge('k-1');
    // 도서관 내에서 다른 지식으로 옮겨도 원래 진입 뷰를 유지한다
    useWorkspaceStore.getState().jumpToKnowledge('k-2');

    expect(useWorkspaceStore.getState().activeView).toBe('knowledge');
    expect(useWorkspaceStore.getState().libraryReturnView).toBe('graph');

    useWorkspaceStore.getState().returnFromLibrary();
    expect(useWorkspaceStore.getState().activeView).toBe('graph');
    expect(useWorkspaceStore.getState().selectedProjectSlug).toBe('devatlas');
  });

  it('태양계에서 도서관으로 이동한 뒤 복귀하면 태양계로 돌아간다', () => {
    const store = useWorkspaceStore.getState();
    store.openProjectLibrary('devatlas');
    expect(useWorkspaceStore.getState().activeView).toBe('knowledge');

    useWorkspaceStore.getState().returnFromLibrary();
    expect(useWorkspaceStore.getState().activeView).toBe('solar');
  });

  it('복귀 대상이 프로젝트 뷰인데 프로젝트가 비어 있으면 안전하게 태양계로 돌아간다', () => {
    useWorkspaceStore.setState({
      selectedProjectSlug: null,
      activeView: 'knowledge',
      libraryReturnView: 'graph',
    });

    useWorkspaceStore.getState().returnFromLibrary();
    expect(useWorkspaceStore.getState().activeView).toBe('solar');
  });
});
