import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { indent } from './commands';
import { EditorDocument, MAX_BYTES, type Selection } from './document';

const caret = (at: number): Selection => ({ start: at, end: at });
function apply(model: EditorDocument, before: Selection, outdent = false) {
  const command = indent(model.value, before, outdent);
  model.replaceMany(command.changes, before, command.selection);
  return command.selection;
}
it('changes only line prefixes and preserves backward selections with a column-one ending', () => {
  const model = new EditorDocument('a\nb\nc'); const before: Selection = { start: 0, end: 4, direction: 'backward' };
  const plan = indent(model.value, before); expect(plan.changes).toEqual([{ start: 0, end: 0, text: '  ' }, { start: 2, end: 2, text: '  ' }]);
  const after = apply(model, before); expect(model.value).toBe('  a\n  b\nc'); expect(after).toEqual({ start: 2, end: 8, direction: 'backward' });
  expect(model.undo()).toEqual(before); expect(model.value).toBe('a\nb\nc'); expect(model.redo()).toEqual(after);
  expect(apply(model, after, true)).toEqual(before); expect(model.value).toBe('a\nb\nc'); model.destroy();
});
it('inserts at an inline caret but outdents only the leading whitespace and clamps carets inside it', () => {
  const model = new EditorDocument('alpha'); expect(apply(model, caret(2))).toMatchObject({ start: 4, end: 4 }); expect(model.value).toBe('al  pha');
  expect(apply(model, caret(4), true)).toMatchObject({ start: 4, end: 4 }); expect(model.value).toBe('al  pha'); model.destroy();
  for (const [text, at, result, next] of [['  alpha', 1, 'alpha', 0], ['\talpha', 1, 'alpha', 0], [' \talpha', 3, '\talpha', 2]] as const) {
    const input = new EditorDocument(text); expect(apply(input, caret(at), true)).toMatchObject({ start: next, end: next }); expect(input.value).toBe(result); input.destroy();
  }
});
it('handles selected blank lines, trailing empty lines, Unicode and different prefix widths', () => {
  const model = new EditorDocument('🌍\n\n\tβ\n');
  const before: Selection = { start: 0, end: model.value.length, direction: 'forward' };
  const after = apply(model, before); expect(model.value).toBe('  🌍\n  \n  \tβ\n'); expect(after.end).toBe(before.end + 6);
  apply(model, after, true); expect(model.value).toBe('🌍\n\n\tβ\n'); model.destroy();
  const empty = new EditorDocument(''); apply(empty, caret(0)); expect(empty.value).toBe('  '); empty.destroy();
  const trailing = new EditorDocument('a\n'); apply(trailing, caret(2)); expect(trailing.value).toBe('a\n  '); trailing.destroy();
});
it('does not create fake undo items for an outdent that changes nothing', () => {
  const model = new EditorDocument('a\nb'); expect(indent(model.value, { start: 0, end: 3 }, true).changes).toEqual([]);
  apply(model, { start: 0, end: 3 }, true); expect(model.canUndo).toBe(false); expect(model.value).toBe('a\nb'); model.destroy();
});
it('rejects bad offsets/split pairs and oversized growth before changing source or history', () => {
  for (const selection of [{ start: -1, end: 0 }, { start: 2, end: 1 }, { start: 0, end: 9 }, { start: 0.5, end: 1 }, { start: 1, end: 1 }]) expect(() => indent('🌍x', selection)).toThrow();
  const model = new EditorDocument('a'.repeat(MAX_BYTES)); expect(() => apply(model, { start: 0, end: model.value.length })).toThrow('100 KiB'); expect(model.value.length).toBe(MAX_BYTES); expect(model.canUndo).toBe(false); model.destroy();
});
it('keeps each indent batch in one separate undo item', () => {
  const model = new EditorDocument('a\nb'); let selection = apply(model, { start: 0, end: 3 }); selection = apply(model, selection);
  expect(model.value).toBe('    a\n    b'); model.undo(); expect(model.value).toBe('  a\n  b'); model.undo(); expect(model.value).toBe('a\nb'); model.destroy();
});
it.each([false, true])('preserves offline body replacements and independent undo when outdent=%s', outdent => {
  const original = outdent ? '  alpha\n\tbeta' : 'alpha\nbeta';
  const a = new EditorDocument(original); const doc = new Y.Doc(); Y.applyUpdate(doc, Y.encodeStateAsUpdate(a.doc)); const b = new EditorDocument('', doc);
  apply(a, { start: 0, end: a.value.length }, outdent);
  const at = outdent ? 3 : 1; b.replace({ start: at, end: at + 1, text: 'REMOTE' }, caret(at), caret(at + 6), true);
  const sync = () => { Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), 'remote'); Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote'); };
  sync(); expect(a.value).toBe(outdent ? 'aREMOTEpha\nbeta' : '  aREMOTEpha\n  beta'); expect(b.value).toBe(a.value);
  a.undo(); sync(); expect(a.value).toBe(outdent ? '  aREMOTEpha\n\tbeta' : 'aREMOTEpha\nbeta');
  b.undo(); sync(); expect(a.value).toBe(original); expect(b.value).toBe(original); a.destroy(); b.destroy();
});
it('retains anchors to original body characters instead of deleting and reseeding the selected block', () => {
  const model = new EditorDocument('alpha\nbeta'); const anchored = model.anchor(caret(2));
  apply(model, { start: 0, end: model.value.length }); expect(model.resolve(anchored)).toMatchObject({ start: 4, end: 4 });
  model.undo(); expect(model.resolve(anchored)).toMatchObject({ start: 2, end: 2 }); model.destroy();
});
