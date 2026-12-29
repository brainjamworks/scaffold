export function focusLayoutButton(source: HTMLButtonElement, scopeSelector: string, id: string) {
  const scope = source.closest(scopeSelector);
  const target = scope?.querySelector<HTMLButtonElement>(`button#${CSS.escape(id)}`);
  if (!target) return;
  source.ownerDocument.defaultView?.requestAnimationFrame(() => {
    if (source.isConnected && scope?.contains(source) && scope.contains(target)) target.focus();
  });
}
