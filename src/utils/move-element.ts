/**
 * Moves an element to the end of another one without losing what the browser forgets when a node
 * leaves the document: scroll positions, focus, the visible selection and the given ranges.
 * Returns a function that restores the scroll and the focus, to be called once `host` is rendered.
 */
export function moveElement(el: HTMLElement, host: HTMLElement, ranges: Range[]): () => void {
  const scrolled = [el, ...el.querySelectorAll('*')]
    .filter(e => e.scrollTop || e.scrollLeft)
    .map(e => ({ e, top: e.scrollTop, left: e.scrollLeft }));
  const focused = el.contains(document.activeElement) ? document.activeElement as HTMLElement : null;

  // Live ranges collapse when their nodes are removed.
  const kept = ranges
    .filter(range => el.contains(range.startContainer) && el.contains(range.endContainer))
    .map(range => ({ range, start: range.startContainer, startOffset: range.startOffset, end: range.endContainer, endOffset: range.endOffset }));
  const selection = document.getSelection();
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection ?? {};
  const selected = !!selection && !selection.isCollapsed && el.contains(anchorNode!) && el.contains(focusNode!);

  host.append(el);

  for (const { range, start, startOffset, end, endOffset } of kept) {
    range.setStart(start, startOffset);
    range.setEnd(end, endOffset);
  }
  if (selected) selection.setBaseAndExtent(anchorNode!, anchorOffset!, focusNode!, focusOffset!);

  return () => {
    focused?.focus({ preventScroll: true });
    for (const { e, top, left } of scrolled) {
      e.scrollTop = top;
      e.scrollLeft = left;
    }
  };
}
