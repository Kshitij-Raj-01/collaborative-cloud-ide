import type { Replacement, Selection } from './document';

// Text is LF-normalized by EditorDocument. Delete only ASCII line-end padding;
// retain newlines, indentation on nonblank lines and every other Unicode space.
export function trimTrailingWhitespace(text: string, selection: Selection): { changes: Replacement[]; selection: Selection } {
  const { start, end } = selection;
  const splitsPair = (at: number) => at > 0 && at < text.length && /[\ud800-\udbff]/.test(text[at - 1]) && /[\udc00-\udfff]/.test(text[at]);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length || splitsPair(start) || splitsPair(end)) throw new RangeError('Invalid whitespace cleanup selection.');
  const changes: Replacement[] = [];
  // Scan each line once; avoid a suffix-lookahead regex repeatedly scanning long runs.
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf('\n', lineStart);
    const lineEnd = newline < 0 ? text.length : newline;
    let trimStart = lineEnd;
    while (trimStart > lineStart && (text[trimStart - 1] === ' ' || text[trimStart - 1] === '\t')) trimStart--;
    if (trimStart < lineEnd) changes.push({ start: trimStart, end: lineEnd, text: '' });
    if (newline < 0) break;
    lineStart = newline + 1;
  }
  const mapped = (position: number) => {
    let removed = 0;
    for (const change of changes) {
      if (position < change.start) break;
      if (position <= change.end) return change.start - removed;
      removed += change.end - change.start;
    }
    return position - removed;
  };
  return { changes, selection: { start: mapped(start), end: mapped(end), direction: selection.direction } };
}
