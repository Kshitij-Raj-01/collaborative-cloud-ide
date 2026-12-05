import type { SyntaxToken, TokenKind } from './syntax';

const keywords = new Set('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '));
const literals = new Set(['True', 'False', 'None']);
const prefixes = new Set(['r', 'u', 'b', 'f', 't', 'br', 'rb', 'fr', 'rf', 'tr', 'rt']);
const idStart = /[_\p{ID_Start}]/u;
const idContinue = /[_\p{ID_Continue}]/u;

// Rendering-only lexical scan. Interpolation expressions and soft keywords need a parser.
export function pythonSyntaxTokens(text: string, limit: number): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const number = /(?:0[xX](?:_?[0-9a-fA-F])+|0[bB](?:_?[01])+|0[oO](?:_?[0-7])+|(?:(?:[0-9](?:_?[0-9])*)?\.[0-9](?:_?[0-9])*|[0-9](?:_?[0-9])*\.(?:[0-9](?:_?[0-9])*)?|[0-9](?:_?[0-9])*)(?:[eE][+-]?[0-9](?:_?[0-9])*)?[jJ]?)/y;
  const point = (at: number) => at < text.length ? String.fromCodePoint(text.codePointAt(at)!) : '';
  const add = (start: number, end: number, kind: TokenKind) => {
    const previous = tokens.at(-1);
    if (previous?.kind === kind && previous.end === start) previous.end = end;
    else tokens.push({ start, end, kind });
  };
  let i = 0;
  while (i < text.length) {
    if (tokens.length >= limit) { add(i, text.length, 'plain'); break; }
    const start = i;
    let kind: TokenKind = 'plain';
    let quoteAt = i;
    if (/[a-zA-Z]/.test(text[i])) {
      let end = i;
      while (end < Math.min(i + 2, text.length) && /[a-zA-Z]/.test(text[end])) end++;
      if (prefixes.has(text.slice(i, end).toLowerCase()) && (text[end] === '"' || text[end] === "'")) quoteAt = end;
    }
    const quote = text[quoteAt];
    if (text[i] === '#') {
      kind = 'comment'; while (i < text.length && text[i] !== '\n') i++;
    } else if (quote === '"' || quote === "'") {
      kind = 'string';
      const triple = text.slice(quoteAt, quoteAt + 3) === quote.repeat(3);
      const delimiter = triple ? quote.repeat(3) : quote;
      i = quoteAt + delimiter.length;
      while (i < text.length) {
        if (text[i] === '\\') { i = Math.min(text.length, i + 2); continue; }
        if (text.startsWith(delimiter, i)) { i += delimiter.length; break; }
        if (!triple && text[i] === '\n') break;
        i += point(i).length;
      }
    } else if (idStart.test(point(i))) {
      i += point(i).length; while (i < text.length && idContinue.test(point(i))) i += point(i).length;
      const word = text.slice(start, i);
      if (literals.has(word)) kind = 'literal';
      else if (keywords.has(word)) kind = 'keyword';
    } else {
      number.lastIndex = i;
      const match = number.exec(text);
      if (match) { kind = 'number'; i = number.lastIndex; }
      else i += point(i).length;
    }
    add(start, i, kind);
  }
  return tokens;
}
