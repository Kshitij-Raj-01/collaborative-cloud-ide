import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { literalMatches, literalReplacements, matches, type FindOptions } from './commands';
import { EditorDocument, MAX_BYTES } from './document';
const ignoreCase: FindOptions = { caseSensitive: false, wholeWord: false };
const words: FindOptions = { caseSensitive: false, wholeWord: true };

it('keeps exact literal matching as the default and escapes every regular-expression operator', () => {
  expect(matches('Foo foo food', 'foo')).toEqual([4, 8]);
  for (const query of ['a.b', '[x]', '(a)+', '{2}', '^$', '*?', 'a|b', '\\', '\n']) {
    const text = `before ${query} after ${query}`; const result = literalMatches(text, query, ignoreCase);
    expect(result).toHaveLength(2); for (const match of result) expect(text.slice(match.start, match.end)).toBe(query);
  }
  expect(matches('aaa', 'aa', ignoreCase)).toEqual([0]); expect(matches('text', '', words)).toEqual([]);
});
it('uses Unicode simple folding and actual matched ranges without locale-specific expansion or normalization', () => {
  const text = 'K k K S s ſ ß SS İ i';
  expect(literalMatches(text, 'k', words).map(match => text.slice(match.start, match.end))).toEqual(['K', 'k', 'K']);
  expect(literalMatches(text, 's', words).map(match => text.slice(match.start, match.end))).toEqual(['S', 's', 'ſ']);
  expect(literalMatches(text, 'ss', words).map(match => text.slice(match.start, match.end))).toEqual(['SS']);
  expect(literalMatches('é e\u0301', 'é', ignoreCase)).toHaveLength(1);
  expect(literalMatches('İ i', 'i', words)).toEqual([{ start: 2, end: 3 }]);
});
it('checks Unicode identifier boundaries including marks, digits, underscores, dollar and joiners', () => {
  const text = 'foo Foo food _foo foo_ $foo foo$ caféfoo fooन foo𐐀 foo\u0301 foo\u200d foo';
  expect(literalMatches(text, 'foo', words).map(match => text.slice(match.start, match.end))).toEqual(['foo', 'Foo', 'foo']);
  expect(literalMatches('𐐀foo foo𐐀 🌍foo🌍', 'foo', words)).toEqual([{ start: 14, end: 17 }]);
  expect(literalMatches('नाम नाम2 अनाम नाम_', 'नाम', words)).toEqual([{ start: 0, end: 3 }]);
  expect(literalMatches('a\udc00foo', 'foo', words)).toEqual([{ start: 2, end: 5 }]);
});
it('does not split a surrogate pair and keeps supplementary literal matches on native UTF-16 offsets', () => {
  expect(literalMatches('🌍🌍', '🌍', ignoreCase)).toEqual([{ start: 0, end: 2 }, { start: 2, end: 4 }]);
  expect(literalMatches('🌍', '\ud83c', ignoreCase)).toEqual([]);
});
it('uses identical match ranges for replacement and treats replacement dollars literally', () => {
  const text = 'Foo foo food FOO'; const ranges = literalMatches(text, 'foo', words);
  const changes = literalReplacements(text, 'foo', '$&', words); expect(changes.map(({ start, end }) => ({ start, end }))).toEqual(ranges);
  const model = new EditorDocument(text); model.replaceMany(changes, { start: 0, end: 0 }, { start: 0, end: 0 });
  expect(model.value).toBe('$& $& food $&'); model.undo(); expect(model.value).toBe(text); model.destroy();
});
it('retains atomic growth limits with case-insensitive Replace All', () => {
  const model = new EditorDocument('A'.repeat(MAX_BYTES));
  expect(() => model.replaceMany(literalReplacements(model.value, 'a', 'XX', ignoreCase), { start: 0, end: 0 }, { start: 0, end: 0 })).toThrow('100 KiB');
  expect(model.value).toBe('A'.repeat(MAX_BYTES)); expect(model.canUndo).toBe(false); model.destroy();
});
it('keeps peer text intact when an option-filtered replacement batch is undone', () => {
  const a = new EditorDocument('Foo food FOO'); const doc = new Y.Doc(); Y.applyUpdate(doc, Y.encodeStateAsUpdate(a.doc)); const b = new EditorDocument('', doc);
  a.replaceMany(literalReplacements(a.value, 'foo', 'bar', words), { start: 0, end: 0 }, { start: 0, end: 0 });
  b.replace({ start: 7, end: 7, text: 'PEER' }, { start: 7, end: 7 }, { start: 11, end: 11 }, true);
  const sync = () => { Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), 'remote'); Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote'); };
  sync(); expect(a.value).toBe('bar fooPEERd bar'); a.undo(); sync(); expect(a.value).toBe('Foo fooPEERd FOO');
  b.undo(); sync(); expect(a.value).toBe('Foo food FOO'); a.destroy(); b.destroy();
});
