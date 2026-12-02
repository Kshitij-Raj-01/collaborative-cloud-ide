import type { WorkspaceSnapshot } from './snapshot';
import { workspaceSources } from './source';
export const SEARCH_LIMIT = 200;
export type SearchMatch = { fileId: string; path: string; sourceHash: string; start: number; end: number; line: number; column: number; preview: string };
export type SearchResults = { query: string; matches: SearchMatch[]; truncated: boolean; fileCount: number };
export type SearchReveal = { requestId: string; match: SearchMatch };
export async function sourceDigest(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
export function validateSearchQuery(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value.length || value.length > 256 || /[\r\n\0]/.test(value)) throw new Error('Enter literal text of 1–256 characters on one line.');
}
export async function searchWorkspace(snapshot: WorkspaceSnapshot, query: string): Promise<SearchResults> {
  validateSearchQuery(query);
  const sources = workspaceSources(snapshot).filter(entry => entry.kind === 'file').sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0).map(source => ({ ...source, text: snapshot.contents[source.id] }));
  const result: SearchResults = { query, matches: [], truncated: false, fileCount: sources.length };
  for (const source of sources) {
    const text = source.text; let start = text.indexOf(query); if (start < 0) continue;
    const sourceHash = await sourceDigest(text); let scanned = 0, line = 1, lineStart = 0;
    while (start >= 0) {
      if (result.matches.length === SEARCH_LIMIT) { result.truncated = true; return result; }
      for (; scanned < start; scanned++) if (text[scanned] === '\n') { line++; lineStart = scanned + 1; }
      const lineEnd = text.indexOf('\n', start); const end = lineEnd < 0 ? text.length : lineEnd;
      const previewStart = Math.max(lineStart, start - 60); const previewEnd = Math.min(end, start + query.length + 80, previewStart + 200);
      result.matches.push({ fileId: source.id, path: source.path, sourceHash, start, end: start + query.length, line, column: start - lineStart + 1, preview: (previewStart > lineStart ? '…' : '') + text.slice(previewStart, previewEnd) + (previewEnd < end ? '…' : '') });
      start = text.indexOf(query, start + query.length);
    }
  }
  return result;
}
