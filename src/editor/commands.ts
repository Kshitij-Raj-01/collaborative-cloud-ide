import type { Replacement, Selection } from './document';

export function indent(text: string, selection: Selection, outdent = false): { change: Replacement; selection: Selection } {
  const { start, end } = selection;
  if (!outdent && start === end) {
    return { change: { start, end, text: '  ' }, selection: { start: start + 2, end: start + 2 } };
  }
  const lineStart = text.slice(0, start).lastIndexOf('\n') + 1;
  // A selection ending just after a newline does not include the next line.
  const blockEnd = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const source = text.slice(lineStart, blockEnd);
  const lines = source.split('\n');
  const changes = lines.map(line => outdent ? -(line.match(/^( {1,2}|\t)/)?.[0].length ?? 0) : 2);
  const replacement = lines.map((line, i) => outdent ? line.slice(-changes[i]) : '  ' + line).join('\n');
  return {
    change: { start: lineStart, end: blockEnd, text: replacement },
    selection: {
      start: Math.max(lineStart, start + changes[0]),
      end: Math.max(lineStart, end + changes.reduce((sum, n) => sum + n, 0)),
      direction: selection.direction,
    },
  };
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
