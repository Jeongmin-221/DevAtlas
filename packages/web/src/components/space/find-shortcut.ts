export function isFindShortcut(event: KeyboardEvent): boolean {
  return !event.defaultPrevented && !event.isComposing &&
    (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
    event.key.toLowerCase() === 'f';
}
