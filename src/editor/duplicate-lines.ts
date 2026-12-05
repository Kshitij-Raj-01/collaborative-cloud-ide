import type { Replacement, Selection } from './document';

// Copy logical lines using one insertion. Keep original Y.Text identities intact.
export function duplicateLines(text: string, selection: Selection, direction: 'above' | 'below'): { change: Replacement; selection: Selection } {
  const { start, end } = selection;
  const splitsPair = (at: number) => at > 0 && at < text.length && /[\ud800-\udbff]/.test(text[at - 1]) && /[\udc00-\udfff]/.test(text[at]);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length || splitsPair(start) || splitsPair(end)) throw new RangeError('Invalid line selection.');
  if (direction !== 'above' && direction !== 'below') throw new Error('Choose a duplication direction.');
  const first = text.slice(0, start).lastIndexOf('\n') + 1;
  // A range ending at column one belongs to the preceding line.
  const lastPosition = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const newline = text.indexOf('\n', lastPosition);
  const last = newline === -1 ? text.length : newline;
  const body = text.slice(first, last);
  const at = direction === 'above' ? first : newline === -1 ? last : last + 1;
  const inserted = direction === 'below' && newline === -1 ? '\n' + body : body + '\n';
  const shift = direction === 'above' ? 0 : body.length + 1;
  return {
    change: { start: at, end: at, text: inserted },
    selection: { start: start + shift, end: end + shift, direction: selection.direction },
  };
}
