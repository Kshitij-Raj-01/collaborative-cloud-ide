import type { Replacement, Selection } from './document';
export type LineCommentPrefix = '//' | '#';
export function lineCommentPrefix(filename: string): LineCommentPrefix | null {
  const extension = filename.split('.').at(-1)?.toLowerCase();
  return ['js', 'ts', 'jsx', 'tsx', 'mjs', 'cjs', 'mts', 'cts'].includes(extension ?? '') ? '//' : extension === 'py' ? '#' : null;
}

export function toggleLineComments(text: string, selection: Selection, prefix: LineCommentPrefix): { changes: Replacement[]; selection: Selection } {
  const { start, end } = selection;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length) throw new RangeError('Invalid comment selection.');
  // Ending at a new line's column 1 does not include that next line.
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const lines: { marker: number; commented: boolean }[] = [];
  let offset = text.slice(0, start).lastIndexOf('\n') + 1;
  while (offset <= last) {
    const next = text.indexOf('\n', offset); const lineEnd = next < 0 ? text.length : next;
    const line = text.slice(offset, lineEnd); const indent = line.match(/^[\t ]*/)![0].length;
    if (line.trim() || start === end) lines.push({ marker: offset + indent, commented: line.slice(indent).startsWith(prefix) });
    if (next < 0) break; offset = next + 1;
  }
  const uncomment = lines.length > 0 && lines.every(line => line.commented);
  const changes: Replacement[] = lines.map(line => uncomment
    ? { start: line.marker, end: line.marker + prefix.length + (text[line.marker + prefix.length] === ' ' ? 1 : 0), text: '' }
    : { start: line.marker, end: line.marker, text: prefix + ' ' });
  // Map the original selection through the prefix edits without expanding any
  // operation to include untouched source. A range starts before a new prefix;
  // a collapsed caret follows it so it remains at the same source character.
  const mapped = (position: number, right: boolean) => {
    let delta = 0;
    for (const change of changes) {
      if (position < change.start || (position === change.start && change.start === change.end && !right)) break;
      if (position < change.end) return change.start + delta + change.text.length;
      delta += change.text.length - (change.end - change.start);
    }
    return position + delta;
  };
  return { changes, selection: { start: mapped(start, start === end), end: mapped(end, true), direction: selection.direction } };
}
