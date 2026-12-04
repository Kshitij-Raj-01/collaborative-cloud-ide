import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { EditorDocument, MAX_BYTES, type Selection } from './document';
import { trimTrailingWhitespace } from './trim-whitespace';
const caret = (at: number): Selection => ({ start: at, end: at });
function apply(model: EditorDocument, before: Selection) {
  const plan = trimTrailingWhitespace(model.value, before);
  model.replaceMany(plan.changes, before, plan.selection); return plan.selection;
}
it('removes only ASCII spaces/tabs at line ends including blank/final lines', () => {
  const model = new EditorDocument('  α  \n\t \n🌍\t\nlast  \t');
  const before: Selection = { start: 4, end: model.value.length, direction: 'backward' };
  const after = apply(model, before); expect(model.value).toBe('  α\n\n🌍\nlast'); expect(after).toEqual({ start: 3, end: model.value.length, direction: 'backward' });
  expect(model.undo()).toEqual(before); expect(model.value).toBe('  α  \n\t \n🌍\t\nlast  \t'); expect(model.redo()).toEqual(after); model.destroy();
});
it('preserves newlines, interior whitespace, nonbreaking spaces and all untrimmed text anchors', () => {
  const model = new EditorDocument('a b  \n  c\u00a0\n\n'); const anchor = model.anchor(caret(9));
  const after = apply(model, { start: 0, end: model.value.length }); expect(model.value).toBe('a b\n  c\u00a0\n\n'); expect(after.end).toBe(model.value.length);
  expect(model.resolve(anchor)).toMatchObject(caret(7)); model.undo(); expect(model.resolve(anchor)).toMatchObject(caret(9)); model.destroy();
});
it('clamps carets inside deleted padding, maps following lines and keeps no-op history empty', () => {
  for (const [at, expected] of [[0, 0], [1, 1], [2, 1], [3, 1], [4, 2], [6, 3]]) {
    const model = new EditorDocument('a  \nb '); expect(apply(model, caret(at))).toMatchObject(caret(expected)); model.destroy();
  }
  for (const text of ['', 'clean\n', '  body', 'a\u00a0']) { const model = new EditorDocument(text); apply(model, caret(0)); expect(model.value).toBe(text); expect(model.canUndo).toBe(false); model.destroy(); }
});
it('rejects invalid selection offsets and handles a maximum-size whitespace file as one undo item', () => {
  for (const range of [{ start: -1, end: 0 }, { start: 2, end: 1 }, { start: 0, end: 9 }, { start: .5, end: 1 }, caret(1)]) expect(() => trimTrailingWhitespace('🌍 ', range)).toThrow();
  const model = new EditorDocument(' '.repeat(MAX_BYTES)); apply(model, caret(MAX_BYTES)); expect(model.value).toBe(''); model.undo(); expect(model.value.length).toBe(MAX_BYTES); model.destroy();
});
it('merges offline peer body edits and newly inserted suffix text without reseeding unchanged source', () => {
  const a = new EditorDocument('alpha  \nbeta\t'); const doc = new Y.Doc(); Y.applyUpdate(doc, Y.encodeStateAsUpdate(a.doc)); const b = new EditorDocument('', doc);
  apply(a, { start: 0, end: a.value.length });
  b.replace({ start: 1, end: 2, text: 'REMOTE' }, caret(1), caret(7), true);
  b.replace({ start: b.value.length, end: b.value.length, text: 'PEER' }, caret(b.value.length), caret(b.value.length + 4), true);
  const sync = () => { Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), 'remote'); Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote'); };
  sync(); expect(a.value).toBe('aREMOTEpha\nbetaPEER'); expect(b.value).toBe(a.value);
  a.undo(); sync(); expect(b.value).toBe('aREMOTEpha  \nbeta\tPEER');
  b.undo(); b.undo(); sync(); expect(a.value).toBe('alpha  \nbeta\t'); expect(b.value).toBe(a.value); a.destroy(); b.destroy();
});
