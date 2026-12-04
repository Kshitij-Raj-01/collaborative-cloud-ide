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

export type FindOptions = { caseSensitive: boolean; wholeWord: boolean };
export type TextMatch = { start: number; end: number };
const defaultFindOptions: FindOptions = { caseSensitive: true, wholeWord: false };
const wordCharacter = /[$_\u200c\u200d\p{ID_Continue}]/u;
export function* iterateLiteralMatches(text: string, query: string, options: FindOptions = defaultFindOptions): Generator<TextMatch> {
  if (!query || query.length > text.length) return;
  // Escape every operator: case folding does not turn literal Find into regex Find.
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(escaped, options.caseSensitive ? 'gu' : 'giu');
  for (const match of text.matchAll(pattern)) {
    const start = match.index, end = start + match[0].length;
    if (options.wholeWord) {
      const previous = Array.from(text.slice(Math.max(0, start - 2), start)).at(-1) ?? '';
      const next = end < text.length ? String.fromCodePoint(text.codePointAt(end)!) : '';
      if (wordCharacter.test(previous) || wordCharacter.test(next)) continue;
    }
    yield { start, end };
  }
}
export function literalMatches(text: string, query: string, options: FindOptions = defaultFindOptions): TextMatch[] {
  return [...iterateLiteralMatches(text, query, options)];
}
export function matches(text: string, query: string, options: FindOptions = defaultFindOptions): number[] {
  return literalMatches(text, query, options).map(match => match.start);
}

// Literal and non-overlapping, using exactly the same options as Find. Replacements do
// not interpret regex syntax or JavaScript replacement tokens such as $&.
export function literalReplacements(text: string, query: string, replacement: string, options: FindOptions = defaultFindOptions): Replacement[] {
  return literalMatches(text, query, options).map(match => ({ ...match, text: replacement }));
}
