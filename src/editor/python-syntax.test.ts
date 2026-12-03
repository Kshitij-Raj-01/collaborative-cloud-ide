import { expect, it } from 'vitest';
import { syntaxTokens, SYNTAX_TEXT_LIMIT, SYNTAX_TOKEN_LIMIT } from './syntax';

function classified(text: string) {
  const tokens = syntaxTokens(text, 'python');
  expect(tokens.map(token => text.slice(token.start, token.end)).join('')).toBe(text);
  let end = 0;
  for (const token of tokens) { expect(token.start).toBe(end); expect(token.end).toBeGreaterThan(token.start); end = token.end; }
  expect(end).toBe(text.length);
  return tokens.map(token => [token.kind, text.slice(token.start, token.end)]);
}
it('colors Python hard keywords and literals without treating builtins, soft keywords or JS words as keywords', () => {
  const source = 'async def main():\n\tif True and not False:\n\t\treturn None\nprint(self, match, case, type, const, true)';
  const tokens = classified(source);
  for (const keyword of ['async', 'def', 'if', 'and', 'not', 'return']) expect(tokens).toContainEqual(['keyword', keyword]);
  for (const literal of ['True', 'False', 'None']) expect(tokens).toContainEqual(['literal', literal]);
  expect(tokens.filter(([kind]) => kind === 'keyword')).toHaveLength(6);
});
it('recognizes decimal, base-prefixed, underscored, exponent, fractional and imaginary numbers', () => {
  const values = ['0', '1_000', '0x_FF', '0B_101', '0o_77', '.5', '1.', '1.e2', '1_2.3_4e-5_6', '2j', '.5J'];
  const tokens = classified(values.join(' + '));
  for (const value of values) expect(tokens).toContainEqual(['number', value]);
  expect(classified('name12 + ...')).toEqual([['plain', 'name12 + ...']]);
});
it('keeps hash comments and escaped/triple strings opaque without consuming a following statement', () => {
  expect(classified('# def True 12\nreturn "# not comment"')).toContainEqual(['comment', '# def True 12']);
  expect(classified('"# not comment"')).toEqual([['string', '"# not comment"']]);
  expect(classified("'it\\'s # text' + True")).toContainEqual(['string', "'it\\'s # text'"]);
  expect(classified('"""multi\n# still string\n\"\"inside\"\"\n"""\nreturn')).toContainEqual(['string', '"""multi\n# still string\n\"\"inside\"\"\n"""']);
  expect(classified("'''unfinished\n# comment?\nreturn")).toEqual([['string', "'''unfinished\n# comment?\nreturn"]]);
  expect(classified('"unfinished\ndef next():')).toContainEqual(['keyword', 'def']);
});
it('includes valid Python string prefixes while leaving interpolation bodies in an opaque lexical string', () => {
  for (const prefix of ['r', 'U', 'b', 'F', 't', 'Br', 'rB', 'fR', 'Rf', 'Tr', 'rT']) {
    const source = prefix + '"# value {name}"'; expect(classified(source)).toEqual([['string', source]]);
  }
  expect(classified('rb"""raw\n# value"""')).toEqual([['string', 'rb"""raw\n# value"""']]);
  expect(classified('f "value"')).toEqual([['plain', 'f '], ['string', '"value"']]);
  expect(classified('prefixf"value"')).toEqual([['plain', 'prefixf'], ['string', '"value"']]);
  expect(classified('r"a\\\"# text"')).toEqual([['string', 'r"a\\\"# text"']]);
});
it('preserves code-point boundaries, escaped newlines and HTML-looking source losslessly', () => {
  for (const source of ['नमस्ते = "🌍"\n𐐀 = 42', '"line\\\ncontinued"', '<script>window.bad = True</script>', '😀\n', '', '"\\']) classified(source);
  expect(classified('नमस्ते = 42')).toContainEqual(['number', '42']);
  expect(classified('"line\\\ncontinued"')).toEqual([['string', '"line\\\ncontinued"']]);
});
it('retains complete source within the shared token/text budgets even with adversarial unfinished input', () => {
  const source = 'if x: return "value" # comment\n'.repeat(3000), tokens = syntaxTokens(source, 'python');
  expect(tokens.length).toBeLessThanOrEqual(SYNTAX_TOKEN_LIMIT + 1); expect(tokens.at(-1)?.kind).toBe('plain');
  expect(tokens.map(token => source.slice(token.start, token.end)).join('')).toBe(source);
  const huge = '#'.repeat(SYNTAX_TEXT_LIMIT + 1); expect(syntaxTokens(huge, 'python')).toEqual([{ start: 0, end: huge.length, kind: 'plain' }]);
  for (const text of ['"""' + '\\'.repeat(50000), 'a'.repeat(SYNTAX_TEXT_LIMIT), '0'.repeat(50000) + 'e+']) {
    const result = syntaxTokens(text, 'python'); expect(result.map(token => text.slice(token.start, token.end)).join('')).toBe(text);
  }
});
