import type { Participant } from '../collaboration/session';

export type Box = { left: number; top: number; width: number; height: number };
export type PresenceGeometry = { id: number; name: string; color: number; caret?: Box; ranges: Box[] };

// Keep the palette deterministic across viewers. Names remain visible because
// two sessions can share a palette slot; color is not identity or authority.
export function presenceColor(id: number): number { return Math.abs(id) % 6; }

export function measurePresence(
  input: HTMLTextAreaElement,
  mirror: HTMLDivElement,
  text: string,
  people: Participant[],
): PresenceGeometry[] {
  const style = getComputedStyle(input);
  for (const property of [
    'font', 'font-family', 'font-size', 'font-weight', 'font-style',
    'font-variant', 'font-kerning', 'font-feature-settings', 'font-variation-settings',
    'line-height', 'letter-spacing', 'word-spacing', 'tab-size', 'text-indent',
    'text-transform', 'text-align', 'direction', 'unicode-bidi',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  ]) mirror.style.setProperty(property, style.getPropertyValue(property));
  mirror.style.width = `${input.clientWidth}px`;
  // A trailing sentinel gives the empty last line a measurable caret rectangle.
  // textContent is important: source code must never be interpreted as HTML.
  const projected = text + '\u200b';
  if (mirror.textContent !== projected) mirror.textContent = projected;
  const node = mirror.firstChild!;
  const origin = mirror.getBoundingClientRect();
  const lineHeight = Number.parseFloat(style.lineHeight);
  const paddingTop = Number.parseFloat(style.paddingTop);
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const lineAt = (offset: number) => {
    let low = 0, high = lineStarts.length;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (lineStarts[middle] <= offset) low = middle;
      else high = middle;
    }
    return low;
  };
  const firstLine = Math.max(0, Math.floor((input.scrollTop - paddingTop) / lineHeight));
  const lastLine = Math.min(lineStarts.length - 1, Math.ceil((input.scrollTop + input.clientHeight - paddingTop) / lineHeight));
  const bound = (offset: number) => Math.max(0, Math.min(text.length, Math.trunc(offset)));
  const visible = (box: Box) => box.top + box.height > 0 && box.top < input.clientHeight && box.left + box.width > 0 && box.left < input.clientWidth;
  const range = document.createRange();
  const result: PresenceGeometry[] = [];
  for (const person of people) {
    const selection = person.selection;
    if (!selection || !Number.isFinite(selection.start) || !Number.isFinite(selection.end)) continue;
    const start = bound(Math.min(selection.start, selection.end));
    const end = bound(Math.max(selection.start, selection.end));
    const head = selection.direction === 'backward' ? start : end;
    const headLine = lineAt(head);
    let caret: Box | undefined;
    if (headLine >= firstLine && headLine <= lastLine) {
      range.setStart(node, head);
      range.setEnd(node, head + 1);
      const rect = range.getClientRects()[0];
      if (rect) {
        const box = { left: rect.left - origin.left - input.scrollLeft, top: paddingTop + headLine * lineHeight - input.scrollTop, width: 2, height: lineHeight };
        if (visible(box)) caret = box;
      }
    }
    const ranges: Box[] = [];
    const clippedStart = Math.max(start, lineStarts[firstLine] ?? text.length);
    const clippedEnd = Math.min(end, lineStarts[lastLine + 1] ?? text.length);
    if (clippedEnd > clippedStart) {
      range.setStart(node, clippedStart);
      range.setEnd(node, clippedEnd);
      for (const rect of range.getClientRects()) {
        const box = {
          left: rect.left - origin.left - input.scrollLeft,
          top: paddingTop + Math.round((rect.top - origin.top - paddingTop) / lineHeight) * lineHeight - input.scrollTop,
          width: rect.width,
          height: lineHeight,
        };
        if (box.width > 0 && visible(box)) ranges.push(box);
      }
    }
    if (caret || ranges.length) result.push({ id: person.id, name: person.name, color: presenceColor(person.id), caret, ranges });
  }
  return result;
}
