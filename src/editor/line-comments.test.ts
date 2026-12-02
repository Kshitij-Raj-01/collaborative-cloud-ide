import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { EditorDocument, MAX_BYTES, type Selection } from './document';
import { lineCommentPrefix, toggleLineComments } from './line-comments';
const caret = (at: number): Selection => ({ start: at, end: at });
function apply(model: EditorDocument, selection: Selection, prefix: '//' | '#' = '//') { const command = toggleLineComments(model.value, selection, prefix); model.replaceMany(command.changes, selection, command.selection); return command.selection; }

it('chooses script/Python line markers and excludes JSON, markup and plain files', () => { for (const name of ['x.js', 'x.TS', 'x.tsx', 'x.jsx', 'x.mjs', 'x.cts']) expect(lineCommentPrefix(name)).toBe('//'); expect(lineCommentPrefix('x.py')).toBe('#'); for (const name of ['x.json', 'x.html', 'x.css', 'x.txt', 'README']) expect(lineCommentPrefix(name)).toBeNull(); });
it('comments at each line indentation and excludes a trailing column-one boundary', () => {
  const model = new EditorDocument('  a\n\tb\nc'); const before = { start: 0, end: 7, direction: 'backward' as const }; const after = apply(model, before); expect(model.value).toBe('  // a\n\t// b\nc'); expect(after).toEqual({ start: 0, end: 13, direction: 'backward' }); const restored = apply(model, after); expect(model.value).toBe('  a\n\tb\nc'); expect(restored).toEqual(before); model.destroy();
});
it('keeps blank lines untouched in ranges and supports commenting a blank caret line', () => {
  const model = new EditorDocument('a\n  \nb'); apply(model, { start: 0, end: model.value.length }); expect(model.value).toBe('// a\n  \n// b'); model.undo(); const blank = new EditorDocument('  '); const after = apply(blank, caret(2)); expect(blank.value).toBe('  // '); expect(after.start).toBe(5); apply(blank, after); expect(blank.value).toBe('  '); const untouched = new EditorDocument(' \n\t'); apply(untouched, { start: 0, end: 3 }); expect(untouched.canUndo).toBe(false); model.destroy(); blank.destroy(); untouched.destroy();
});
it('adds one outer layer for mixed comments and removes at most one space on uncomment', () => {
  const model = new EditorDocument('// a\nb'); const after = apply(model, { start: 0, end: model.value.length }); expect(model.value).toBe('// // a\n// b'); apply(model, after); expect(model.value).toBe('// a\nb'); const python = new EditorDocument('  #  value'); apply(python, caret(4), '#'); expect(python.value).toBe('   value'); model.destroy(); python.destroy();
});
it('maps caret positions through prefixes and restores anchored selection with one undo item', () => {
  const model = new EditorDocument('  hello 🌍'); const before = caret(4); const after = apply(model, before); expect(after.start).toBe(7); expect(model.value).toBe('  // hello 🌍'); expect(model.undo()).toEqual(before); expect(model.value).toBe('  hello 🌍'); expect(model.redo()).toEqual(after); expect(model.value).toBe('  // hello 🌍'); model.destroy();
});
it('rejects invalid selections and growth over the file limit before mutating source/history', () => {
  expect(() => toggleLineComments('abc', { start: -1, end: 2 }, '//')).toThrow(); expect(() => toggleLineComments('abc', { start: 2, end: 1 }, '//')).toThrow(); const model = new EditorDocument('x'.repeat(MAX_BYTES)); expect(() => apply(model, caret(0))).toThrow('100 KiB'); expect(model.value).toBe('x'.repeat(MAX_BYTES)); expect(model.canUndo).toBe(false); model.destroy();
});
it('preserves concurrent text and independent undo because only marker ranges are changed', () => {
  const a = new EditorDocument('first\nsecond'); const docB = new Y.Doc(); Y.applyUpdate(docB, Y.encodeStateAsUpdate(a.doc)); const b = new EditorDocument('', docB);
  apply(a, { start: 0, end: a.value.length }); b.replace({ start: 2, end: 2, text: 'REMOTE' }, caret(2), caret(8), true);
  const sync = () => { Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), 'remote'); Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote'); };
  sync(); expect(a.value).toBe('// fiREMOTErst\n// second'); expect(b.value).toBe(a.value); a.undo(); sync(); expect(a.value).toBe('fiREMOTErst\nsecond'); b.undo(); sync(); expect(a.value).toBe('first\nsecond'); expect(b.value).toBe(a.value); a.destroy(); b.destroy();
});
