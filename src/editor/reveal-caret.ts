// A temporary text mirror handles tabs, Unicode and horizontal scrolling using
// browser layout rather than estimating character widths. Source remains text.
export function revealCaret(input: HTMLTextAreaElement, offset: number): void {
  const mirror = document.createElement('div');
  Object.assign(mirror.style, { position: 'fixed', left: '-100000px', top: '0', whiteSpace: 'pre', visibility: 'hidden', pointerEvents: 'none', boxSizing: 'border-box' });
  const style = getComputedStyle(input);
  for (const property of ['font', 'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'font-kerning', 'font-feature-settings', 'font-variation-settings', 'line-height', 'letter-spacing', 'word-spacing', 'tab-size', 'text-indent', 'text-transform', 'text-align', 'direction', 'unicode-bidi', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left']) mirror.style.setProperty(property, style.getPropertyValue(property));
  mirror.style.width = `${input.clientWidth}px`;
  mirror.textContent = input.value + '\u200b';
  document.body.append(mirror);
  try {
    const range = document.createRange(); const node = mirror.firstChild!;
    range.setStart(node, offset); range.setEnd(node, offset + 1);
    const caret = range.getClientRects()[0]; const origin = mirror.getBoundingClientRect();
    if (caret) {
      input.scrollLeft = Math.max(0, caret.left - origin.left - input.clientWidth / 2);
      input.scrollTop = Math.max(0, caret.top - origin.top - input.clientHeight / 2);
    }
  } finally { mirror.remove(); }
}
