import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { EditorDocument, MAX_BYTES, type Selection } from './document';
import { duplicateLines } from './duplicate-lines';

const caret = (at: number): Selection => ({ start: at, end: at });
function apply(model: EditorDocument, before: Selection, direction: 'above' | 'below' = 'below') {
  const command = duplicateLines(model.value, before, direction);
  model.replace(command.change, before, command.selection, true);
  return command.selection;
}
it('duplicates a whole caret line while selecting the corresponding position in the new copy', () => {
  for (const direction of ['above', 'below'] as const) {
    const model = new EditorDocument('one\ntwo\nthree');
    const after = apply(model, caret(5), direction);
    expect(model.value).toBe('one\ntwo\ntwo\nthree');
    expect(after).toEqual({ start: direction === 'above' ? 5 : 9, end: direction === 'above' ? 5 : 9, direction: undefined });
    expect(model.undo()).toEqual(caret(5)); expect(model.value).toBe('one\ntwo\nthree');
    expect(model.redo()).toEqual(after); model.destroy();
  }
});
it('duplicates selected logical lines, preserves backward ranges and excludes a column-one ending', () => {
  const text = 'aa\nbb\ncc\ndd';
  for (const direction of ['above', 'below'] as const) {
    const model = new EditorDocument(text);
    const before: Selection = { start: 1, end: 6, direction: 'backward' };
    const after = apply(model, before, direction);
    expect(model.value).toBe('aa\nbb\naa\nbb\ncc\ndd');
    const shift = direction === 'above' ? 0 : 6;
    expect(after).toEqual({ start: 1 + shift, end: 6 + shift, direction: 'backward' });
    expect(model.undo()).toEqual(before); expect(model.value).toBe(text); model.destroy();
  }
});
it('handles missing final newline, complete ranges, Unicode, tabs, blank and trailing empty lines', () => {
  const cases: [string, Selection, string, number][] = [
    ['last', caret(2), 'last\nlast', 5],
    ['\t🌍\nend', { start: 1, end: 7, direction: 'forward' }, '\t🌍\nend\n\t🌍\nend', 8],
    ['', caret(0), '\n', 1],
    ['a\n', caret(2), 'a\n\n', 1],
    ['\na', caret(0), '\n\na', 1],
    ['a\nb\n', { start: 0, end: 4 }, 'a\nb\na\nb\n', 4],
  ];
  for (const [text, before, result, shift] of cases) {
    for (const direction of ['above', 'below'] as const) {
      const model = new EditorDocument(text); const after = apply(model, before, direction);
      expect(model.value).toBe(result);
      expect(after.start).toBe(before.start + (direction === 'above' ? 0 : shift));
      expect(after.end).toBe(before.end + (direction === 'above' ? 0 : shift));
      model.undo(); expect(model.value).toBe(text); model.destroy();
    }
  }
});
it('makes each repeat its own undo step and seeds no replacement of the original block', () => {
  const model = new EditorDocument('a'); const command = duplicateLines('a', caret(1), 'below');
  expect(command.change).toEqual({ start: 1, end: 1, text: '\na' });
  const after = apply(model, caret(1)); apply(model, after);
  expect(model.value).toBe('a\na\na'); model.undo(); expect(model.value).toBe('a\na'); model.undo(); expect(model.value).toBe('a'); model.destroy();
});
it('rejects malformed/split-surrogate selections and UTF-8 overflow without changing history or text', () => {
  for (const selection of [{ start: -1, end: 0 }, { start: 2, end: 1 }, { start: 0, end: 4 }, { start: 0.5, end: 1 }, { start: 1, end: 1 }]) expect(() => duplicateLines('🌍a', selection, 'below')).toThrow();
  const text = '🌍'.repeat(MAX_BYTES / 4); const model = new EditorDocument(text);
  expect(() => apply(model, caret(0))).toThrow('100 KiB'); expect(model.value).toBe(text); expect(model.canUndo).toBe(false); model.destroy();
});
it('preserves a peer edit to original text when the duplication is undone after an offline merge', () => {
  for (const direction of ['above', 'below'] as const) {
    const a = new EditorDocument('first\nsecond'); const doc = new Y.Doc(); Y.applyUpdate(doc, Y.encodeStateAsUpdate(a.doc)); const b = new EditorDocument('', doc);
    apply(a, caret(2), direction);
    b.replace({ start: 2, end: 2, text: 'REMOTE' }, caret(2), caret(8), true);
    const sync = () => { Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), 'remote'); Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote'); };
    sync(); expect(a.value).toBe(direction === 'above' ? 'first\nfiREMOTErst\nsecond' : 'fiREMOTErst\nfirst\nsecond');
    expect(b.value).toBe(a.value); a.undo(); sync(); expect(a.value).toBe('fiREMOTErst\nsecond');
    b.undo(); sync(); expect(a.value).toBe('first\nsecond'); a.destroy(); b.destroy();
  }
});
it('retains a peer insertion inside the new copy when its creator undoes duplication', () => {
  const a = new EditorDocument('one'); const doc = new Y.Doc(); Y.applyUpdate(doc, Y.encodeStateAsUpdate(a.doc)); const b = new EditorDocument('', doc);
  apply(a, caret(1)); Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote');
  b.replace({ start: 5, end: 5, text: 'PEER' }, caret(5), caret(9), true); Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), 'remote');
  a.undo(); Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote'); expect(a.value).toBe('onePEER'); expect(b.value).toBe('onePEER');
  b.undo(); expect(b.value).toBe('one'); a.destroy(); b.destroy();
});
