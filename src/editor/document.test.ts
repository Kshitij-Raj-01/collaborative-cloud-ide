import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { CompositionDraft } from './composition';
import { EditorDocument, MAX_BYTES, findReplacement, normalizeText } from './document';
import { indent, matches, newline, literalReplacements } from './commands';

const caret = (at: number) => ({ start: at, end: at });

describe('document operations and selective history', () => {
  it('seeds a document without adding seed content to undo', () => {
    const model = new EditorDocument('Hello World');
    expect(model.canUndo).toBe(false);
    model.applyInput('Hello Work', caret(11), caret(10));
    expect(model.value).toBe('Hello Work');
    expect(model.undo()).toEqual(caret(11));
    expect(model.value).toBe('Hello World');
    expect(model.redo()).toEqual(caret(10));
    expect(model.value).toBe('Hello Work');
    model.destroy();
  });

  it('groups a typing burst and restores the original and final selections', () => {
    const model = new EditorDocument();
    model.applyInput('a', caret(0), caret(1));
    model.applyInput('ab', caret(1), caret(2));
    expect(model.undo()).toEqual(caret(0));
    expect(model.value).toBe('');
    expect(model.redo()).toEqual(caret(2));
    expect(model.value).toBe('ab');
    model.destroy();
  });

  it('separates paste/commands from adjacent typing', () => {
    const model = new EditorDocument();
    model.applyInput('a', caret(0), caret(1));
    model.applyInput('a pasted', caret(1), caret(8), true);
    model.applyInput('a pasted!', caret(8), caret(9));
    model.undo(); expect(model.value).toBe('a pasted');
    model.undo(); expect(model.value).toBe('a');
    model.undo(); expect(model.value).toBe('');
    model.destroy();
  });

  it('rejects an oversized replacement atomically without adding history', () => {
    const model = new EditorDocument('safe');
    expect(() => model.applyInput('é'.repeat(MAX_BYTES), caret(0), caret(0))).toThrow('100 KiB');
    expect(model.value).toBe('safe');
    expect(model.canUndo).toBe(false);
    model.destroy();
  });

  it('clears redo after a new local edit', () => {
    const model = new EditorDocument('a');
    model.applyInput('ab', caret(1), caret(2));
    model.undo();
    model.applyInput('ac', caret(1), caret(2));
    expect(model.canRedo).toBe(false);
    model.destroy();
  });

  it('keeps independent undo when two clients exchange non-overlapping edits', () => {
    const a = new EditorDocument('Hello World');
    const docB = new Y.Doc();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(a.doc));
    const b = new EditorDocument('', docB);
    a.doc.on('update', (update, origin) => { if (origin !== 'remote') Y.applyUpdate(b.doc, update, 'remote'); });
    b.doc.on('update', (update, origin) => { if (origin !== 'remote') Y.applyUpdate(a.doc, update, 'remote'); });
    a.replace({ start: 0, end: 5, text: 'Hi' }, caret(0), caret(2), true);
    b.replace({ start: 3, end: 8, text: 'Earth' }, caret(3), caret(8), true);
    expect(a.value).toBe('Hi Earth');
    a.undo();
    expect(a.value).toBe('Hello Earth');
    expect(b.value).toBe(a.value);
    b.undo();
    expect(a.value).toBe('Hello World');
    a.destroy(); b.destroy();
  });

  it('converges for offline overlapping replacements without claiming semantic intent', () => {
    const a = new EditorDocument('Hello World');
    const docB = new Y.Doc();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(a.doc));
    const b = new EditorDocument('', docB);
    a.applyInput('Hello Work', caret(11), caret(10));
    b.applyInput('World Hello', { start: 0, end: 11 }, caret(11));
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), 'remote');
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote');
    expect(a.value).toBe(b.value);
    a.undo();
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote');
    expect(a.value).toBe(b.value);
    a.destroy(); b.destroy();
  });

  it('normalizes file line endings', () => {
    expect(normalizeText('a\r\nb\rc')).toBe('a\nb\nc');
  });

  it('finds bounded edits without splitting surrogate pairs', () => {
    expect(findReplacement('x😀y', 'x😁y')).toEqual({ start: 1, end: 3, text: '😁' });
    expect(findReplacement('aaa', 'aba')).toEqual({ start: 1, end: 2, text: 'b' });
    for (const [before, after] of [['😀abc', 'abc'], ['abc', '😀abc'], ['a\nb', 'a\n世界b'], ['', '👩‍💻']]) {
      const change = findReplacement(before, after);
      expect(before.slice(0, change.start) + change.text + before.slice(change.end)).toBe(after);
    }
  });
});

describe('editing commands', () => {
  it('indents/outdents selected lines without including the next line', () => {
    const result = indent('a\nb\nc', { start: 0, end: 4 });
    expect(result.changes).toEqual([{ start: 0, end: 0, text: '  ' }, { start: 2, end: 2, text: '  ' }]);
    expect(result.selection).toMatchObject({ start: 2, end: 8 });
    expect(indent('  a\n  b\nc', { start: 0, end: 8 }, true).changes).toEqual([{ start: 0, end: 2, text: '' }, { start: 4, end: 6, text: '' }]);
  });
  it('inserts indentation and preserves it on newline', () => {
    expect(indent('a', caret(1)).changes).toEqual([{ start: 1, end: 1, text: '  ' }]);
    expect(newline('  hello', caret(7)).change.text).toBe('\n  ');
    expect(newline('\ntext', caret(0)).change).toEqual({ start: 0, end: 0, text: '\n' });
  });
  it('finds literal, non-overlapping matches and handles empty queries', () => {
    expect(matches('a.b a.b', 'a.b')).toEqual([0, 4]);
    expect(matches('aaa', 'aa')).toEqual([0]);
    expect(matches('abc', '')).toEqual([]);
  });
});


describe('relative selections and composition with remote edits', () => {
  it('rebases local selection and undo caret through a remote prefix insertion', () => {
    const a = new EditorDocument('Hello World');
    a.replace({ start: 6, end: 11, text: 'Earth' }, { start: 6, end: 11 }, caret(11), true);
    const selected = a.anchor({ start: 6, end: 11 });
    a.doc.transact(() => a.text.insert(0, 'Remote '), 'remote');
    expect(a.resolve(selected)).toMatchObject({ start: 13, end: 18 });
    expect(a.undo()).toMatchObject({ start: 13, end: 18 });
    expect(a.value).toBe('Remote Hello World');
    a.destroy();
  });

  it('merges a composing replacement without deleting concurrent remote insertion', () => {
    const model = new EditorDocument('Hello World');
    const draft = new CompositionDraft(model, { start: 6, end: 11 });
    model.doc.transact(() => model.text.insert(6, 'Remote '), 'remote');
    draft.commit('Hello Earth', caret(11));
    expect(model.value).toBe('Hello Remote Earth');
    model.undo();
    expect(model.value).toBe('Hello Remote World');
    model.destroy();
  });

  it('cancelled composition does not remove remote edits or add undo history', () => {
    const model = new EditorDocument('Hello');
    const draft = new CompositionDraft(model, caret(5));
    model.doc.transact(() => model.text.insert(0, 'Remote '), 'remote');
    draft.commit('Hello', caret(5));
    expect(model.value).toBe('Remote Hello');
    expect(model.canUndo).toBe(false);
    model.destroy();
  });
});


describe('literal replacement batches', () => {
  it('replaces disjoint ranges in one undo step separate from typing', () => {
    const model = new EditorDocument('foo gap foo');
    model.replaceMany(literalReplacements(model.value, 'foo', 'bar'), caret(2), caret(0));
    expect(model.value).toBe('bar gap bar'); model.replace({ start: 11, end: 11, text: '!' }, caret(11), caret(12));
    model.undo(); expect(model.value).toBe('bar gap bar'); expect(model.undo()).toEqual(caret(2)); expect(model.value).toBe('foo gap foo'); expect(model.canUndo).toBe(false);
    expect(model.redo()).toEqual(caret(0)); expect(model.value).toBe('bar gap bar'); model.destroy();
  });
  it('treats regex/replacement tokens literally, supports Unicode and empty deletion', () => {
    const model = new EditorDocument('a.b 😀 a.b A.B');
    model.replaceMany(literalReplacements(model.value, 'a.b', '$&🌍'), caret(0), caret(0)); expect(model.value).toBe('$&🌍 😀 $&🌍 A.B'); model.undo();
    model.replaceMany(literalReplacements(model.value, '😀', ''), caret(0), caret(0)); expect(model.value).toBe('a.b  a.b A.B'); model.undo();
    expect(literalReplacements('aaaa', 'aa', '')).toHaveLength(2); expect(literalReplacements('abc', '', 'x')).toEqual([]); model.destroy();
  });
  it('validates all ranges and the final UTF-8 size before changing any text or history', () => {
    const model = new EditorDocument('a😀a');
    for (const changes of [[{ start: 0, end: 1, text: 'valid' }, { start: 2, end: 3, text: 'splits emoji' }], [{ start: 0, end: 3, text: 'x' }, { start: 1, end: 4, text: 'y' }], [{ start: 0.5, end: 1, text: 'x' }], [{ start: 0, end: 99, text: 'x' }]]) {
      expect(() => model.replaceMany(changes, caret(0), caret(0))).toThrow(); expect(model.value).toBe('a😀a'); expect(model.canUndo).toBe(false);
    }
    expect(() => model.replaceMany(literalReplacements(model.value, 'a', 'é'.repeat(MAX_BYTES)), caret(0), caret(0))).toThrow('100 KiB'); expect(model.value).toBe('a😀a'); expect(model.canUndo).toBe(false); model.destroy();
  });
  it('does not create history for no-op batches and normalizes inserted line endings', () => {
    const model = new EditorDocument('x x'); expect(model.replaceMany(literalReplacements(model.value, 'x', 'x'), caret(0), caret(0))).toBe(0); expect(model.canUndo).toBe(false);
    model.replaceMany(literalReplacements(model.value, 'x', 'a\r\nb'), caret(0), caret(0)); expect(model.value).toBe('a\nb a\nb'); model.destroy();
  });
  it('preserves concurrent text inserted between matches and selective undo on both clients', () => {
    const a = new EditorDocument('foo gap foo'); const docB = new Y.Doc(); Y.applyUpdate(docB, Y.encodeStateAsUpdate(a.doc)); const b = new EditorDocument('', docB);
    a.replaceMany(literalReplacements(a.value, 'foo', 'bar'), caret(0), caret(0)); b.replace({ start: 4, end: 4, text: 'REMOTE ' }, caret(4), caret(11), true);
    const sync = () => { Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), 'remote'); Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote'); };
    sync(); expect(a.value).toBe('bar REMOTE gap bar'); expect(b.value).toBe(a.value);
    a.undo(); sync(); expect(a.value).toBe('foo REMOTE gap foo'); expect(b.value).toBe(a.value);
    b.undo(); sync(); expect(a.value).toBe('foo gap foo'); expect(b.value).toBe(a.value); a.destroy(); b.destroy();
  });
});


it('batch undo retains a remote insertion at a replaced boundary without promising semantic placement', () => {
  const a = new EditorDocument('foo gap foo'); const docB = new Y.Doc(); Y.applyUpdate(docB, Y.encodeStateAsUpdate(a.doc)); const b = new EditorDocument('', docB);
  const sync = () => { Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), 'remote'); Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote'); };
  a.replaceMany(literalReplacements(a.value, 'foo', 'bar'), caret(0), caret(0)); sync(); b.replace({ start: 0, end: 0, text: 'REMOTE' }, caret(0), caret(6), true); sync(); a.undo(); sync();
  expect(a.value).toBe(b.value); expect(a.value.split('REMOTE')).toHaveLength(2); expect(a.value.replace('REMOTE', '')).toBe('foo gap foo'); a.destroy(); b.destroy();
});
