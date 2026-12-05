import type { Replacement, Selection } from './document';

export function indent(text: string, selection: Selection, outdent = false): { changes: Replacement[]; selection: Selection } {
  const { start, end } = selection;
  const splitsPair = (at: number) => at > 0 && at < text.length && /[\ud800-\udbff]/.test(text[at - 1]) && /[\udc00-\udfff]/.test(text[at]);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length || splitsPair(start) || splitsPair(end)) throw new RangeError('Invalid indentation selection.');
  if (!outdent && start === end) {
    return { changes: [{ start, end, text: '  ' }], selection: { start: start + 2, end: start + 2, direction: selection.direction } };
  }
  // A selection ending just after a newline does not include the next line.
  const blockEnd = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const changes: Replacement[] = [];
  let offset = text.slice(0, start).lastIndexOf('\n') + 1;
  while (offset <= blockEnd) {
    const next = text.indexOf('\n', offset);
    if (outdent) {
      // Delete only leading whitespace; never replace the unchanged line body.
      const count = text[offset] === '\t' ? 1 : text[offset] === ' ' ? (text[offset + 1] === ' ' ? 2 : 1) : 0;
      if (count) changes.push({ start: offset, end: offset + count, text: '' });
    } else changes.push({ start: offset, end: offset, text: '  ' });
    if (next < 0) break;
    offset = next + 1;
  }
  const mapped = (position: number) => {
    let delta = 0;
    for (const change of changes) {
      if (position < change.start) break;
      if (position < change.end) return change.start + delta;
      delta += change.text.length - (change.end - change.start);
    }
    return position + delta;
  };
  return { changes, selection: { start: mapped(start), end: mapped(end), direction: selection.direction } };
}

export function newline(text: string, selection: Selection): { change: Replacement; selection: Selection } {
  const start = text.slice(0, selection.start).lastIndexOf('\n') + 1;
  const prefix = text.slice(start, selection.start).match(/^[\t ]*/)?.[0] ?? '';
  const inserted = '\n' + prefix;
  const caret = selection.start + inserted.length;
  return { change: { start: selection.start, end: selection.end, text: inserted }, selection: { start: caret, end: caret } };
}

export function matches(text: string, query: string): number[] {
  if (!query) return [];
  const found: number[] = [];
  let offset = 0;
  while (offset <= text.length - query.length) {
    const next = text.indexOf(query, offset);
    if (next === -1) break;
    found.push(next);
    offset = next + query.length;
  }
  return found;
}

// Literal, case-sensitive and non-overlapping, just like Find. Replacements do
// not interpret regex syntax or JavaScript replacement tokens such as $&.
export function literalReplacements(text: string, query: string, replacement: string): Replacement[] {
  return matches(text, query).map(start => ({ start, end: start + query.length, text: replacement }));
}
