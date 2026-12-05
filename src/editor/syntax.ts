import { pythonSyntaxTokens } from './python-syntax';
export type SyntaxLanguage = 'script' | 'json' | 'python';
export type TokenKind = 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'property' | 'literal';
export type SyntaxToken = { start: number; end: number; kind: TokenKind };
export const SYNTAX_TOKEN_LIMIT = 4000;
export const SYNTAX_TEXT_LIMIT = 100 * 1024;
const keywords = new Set(('as async await break case catch class const continue debugger declare default delete do else enum export extends finally for from function get if implements import in infer instanceof interface keyof let module namespace new of private protected public readonly return satisfies set static super switch symbol this throw try type typeof var void while with yield abstract asserts constructor is never number object string boolean unknown any').split(' '));
const literals = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);
const idStart = /[$_\p{ID_Start}]/u; const idContinue = /[$\u200c\u200d\p{ID_Continue}]/u;
export function syntaxLanguage(name: string): SyntaxLanguage | null {
  const ext = name.split('.').at(-1)?.toLowerCase();
  return ext === 'js' || ext === 'ts' ? 'script' : ext === 'json' ? 'json' : ext === 'py' ? 'python' : null;
}
export function syntaxTokens(text: string, language: SyntaxLanguage, tokenLimit = SYNTAX_TOKEN_LIMIT): SyntaxToken[] {
  const limit = Math.max(1, Math.min(SYNTAX_TEXT_LIMIT, Number.isSafeInteger(tokenLimit) ? tokenLimit : SYNTAX_TOKEN_LIMIT));
  if (!text) return [];
  if (text.length > SYNTAX_TEXT_LIMIT) return [{ start: 0, end: text.length, kind: 'plain' }];
  if (language === 'python') return pythonSyntaxTokens(text, limit);
  const tokens: SyntaxToken[] = [];
  const add = (start: number, end: number, kind: TokenKind) => {
    const previous = tokens.at(-1);
    if (previous?.kind === kind && previous.end === start) previous.end = end; else tokens.push({ start, end, kind });
  };
  const point = (at: number) => at < text.length ? String.fromCodePoint(text.codePointAt(at)!) : '';
  let i = 0;
  while (i < text.length) {
    if (tokens.length >= limit) { add(i, text.length, 'plain'); break; }
    const start = i; const char = text[i]; let kind: TokenKind = 'plain';
    if (language === 'script' && char === '/' && text[i + 1] === '/') {
      kind = 'comment'; i += 2; while (i < text.length && text[i] !== '\n') i++;
    } else if (language === 'script' && char === '/' && text[i + 1] === '*') {
      kind = 'comment'; i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; if (i < text.length) i += 2;
    } else if (char === '"' || (language === 'script' && (char === "'" || char === '`'))) {
      kind = 'string'; const quote = char; i++;
      while (i < text.length) {
        if (text[i] === '\\') { i = Math.min(text.length, i + 2); continue; }
        if (text[i] === quote) { i++; break; }
        if (quote !== '`' && text[i] === '\n') break;
        i++;
      }
      if (language === 'json') { let next = i; while (/\s/.test(text[next] ?? '') && next < text.length) next++; if (text[next] === ':') kind = 'property'; }
    } else if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(text[i + 1] ?? '')) || (language === 'json' && char === '-' && /[0-9]/.test(text[i + 1] ?? ''))) {
      kind = 'number'; if (char === '-') i++;
      if (language === 'script' && text[i] === '0' && /[xXbBoO]/.test(text[i + 1] ?? '')) { i += 2; while (i < text.length && /[0-9a-fA-F_]/.test(text[i])) i++; }
      else {
        while (i < text.length && /[0-9_]/.test(text[i])) i++;
        if (text[i] === '.') { i++; while (i < text.length && /[0-9_]/.test(text[i])) i++; }
        if (text[i] === 'e' || text[i] === 'E') { i++; if (text[i] === '+' || text[i] === '-') i++; while (i < text.length && /[0-9_]/.test(text[i])) i++; }
      }
      if (language === 'script' && text[i] === 'n') i++;
    } else if (idStart.test(point(i))) {
      i += point(i).length; while (i < text.length && idContinue.test(point(i))) i += point(i).length;
      const word = text.slice(start, i);
      if ((language === 'script' && literals.has(word)) || (language === 'json' && ['true', 'false', 'null'].includes(word))) kind = 'literal';
      else if (language === 'script' && keywords.has(word)) kind = 'keyword';
    } else i += point(i).length;
    add(start, i, kind);
  }
  return tokens;
}
