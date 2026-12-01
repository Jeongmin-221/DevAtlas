export type CodeWorldEscapeLevel = 'world' | 'country' | 'city';

export type CodeWorldEscapeAction =
  | 'clear-canvas-card'
  | 'clear-node'
  | 'go-country'
  | 'go-world'
  | 'back-to-parent'
  | 'none';

export type GraphViewEscapeAction = 'close-popover' | 'clear-node' | 'go-back' | 'none';

export type Library3DEscapeAction = 'close-shelf' | 'close-floor' | 'go-back' | 'none';

export function isPlainEscapeEvent(
  event: Pick<KeyboardEvent, 'key' | 'repeat' | 'isComposing' | 'defaultPrevented' | 'ctrlKey' | 'metaKey' | 'altKey'>,
): boolean {
  return (
    event.key === 'Escape' &&
    !event.repeat &&
    !event.isComposing &&
    !event.defaultPrevented &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  );
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function resolveCodeWorldEscapeAction(state: {
  hasCanvasCard: boolean;
  hasSelectedNode: boolean;
  level: CodeWorldEscapeLevel;
  canBackToParent: boolean;
}): CodeWorldEscapeAction {
  if (state.hasCanvasCard) return 'clear-canvas-card';
  if (state.hasSelectedNode) return 'clear-node';
  if (state.level === 'city') return 'go-country';
  if (state.level === 'country') return 'go-world';
  if (state.canBackToParent) return 'back-to-parent';
  return 'none';
}

export function resolveGraphViewEscapeAction(state: {
  hasPopover: boolean;
  canvasHandlesEscape: boolean;
  hasSelectedNode: boolean;
}): GraphViewEscapeAction {
  if (state.hasPopover) return 'close-popover';
  if (state.canvasHandlesEscape) return 'none';
  if (state.hasSelectedNode) return 'clear-node';
  return 'go-back';
}

export function resolveLibrary3DEscapeAction(state: {
  hasOpenShelf: boolean;
  hasSelectedFloor: boolean;
  canGoBack: boolean;
}): Library3DEscapeAction {
  if (state.hasOpenShelf) return 'close-shelf';
  if (state.hasSelectedFloor) return 'close-floor';
  if (state.canGoBack) return 'go-back';
  return 'none';
}
