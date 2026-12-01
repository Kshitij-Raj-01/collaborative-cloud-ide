import { validateName, type Entry } from './files';
import type { WorkspaceSnapshot } from './snapshot';
export const EXPORT_MAX_BYTES = 8 * 1024 * 1024;
export type SourceEntry = { id: string; path: string; kind: 'file' | 'folder'; data: Uint8Array };
export function workspaceSources(snapshot: WorkspaceSnapshot): SourceEntry[] {
  if (!snapshot || !Array.isArray(snapshot.entries) || snapshot.entries.length > 64 || !snapshot.contents || typeof snapshot.contents !== 'object' || Array.isArray(snapshot.contents)) throw new Error('Invalid workspace export.');
  if (snapshot.entries.some(entry => !entry || typeof entry.deleted !== 'boolean')) throw new Error('Invalid export entry.');
  const live = snapshot.entries.filter(entry => !entry.deleted);
  const entries = new Map<string, Entry>();
  const siblings = new Set<string>();
  for (const entry of live) {
    if (typeof entry.id !== 'string' || !entry.id || entries.has(entry.id) || !['file', 'folder'].includes(entry.kind) || entry.deleted !== false || (entry.parentId !== null && typeof entry.parentId !== 'string')) throw new Error('Invalid export entry.');
    if (validateName(entry.name) !== entry.name) throw new Error('Invalid export name.');
    const sibling = JSON.stringify([entry.parentId, entry.name.toLowerCase()]);
    if (siblings.has(sibling)) throw new Error('Duplicate export path.');
    siblings.add(sibling); entries.set(entry.id, entry);
  }
  const files: SourceEntry[] = [];
  let size = 0;
  for (const entry of live) {
    const segments = [entry.name]; const seen = new Set([entry.id]); let parent = entry.parentId;
    while (parent !== null) {
      const folder = entries.get(parent);
      if (!folder || folder.kind !== 'folder' || seen.has(folder.id)) throw new Error('Invalid export folder hierarchy.');
      seen.add(folder.id); segments.unshift(folder.name); parent = folder.parentId;
    }
    const path = segments.join('/');
    let text = '';
    if (entry.kind === 'file') {
      if (!Object.hasOwn(snapshot.contents, entry.id) || typeof snapshot.contents[entry.id] !== 'string') throw new Error('Missing exported file contents.');
      text = snapshot.contents[entry.id];
    }
    // UTF-8 output is at least as large as the UTF-16 code-unit count.
    // Reject huge strings before allocating their encoded copies.
    if (text.length > EXPORT_MAX_BYTES) throw new Error('Workspace export exceeds 8 MiB.');
    const data = new TextEncoder().encode(text);
    size += data.length + new TextEncoder().encode(path).length;
    if (size > EXPORT_MAX_BYTES) throw new Error('Workspace export exceeds 8 MiB.');
    files.push({ id: entry.id, path, kind: entry.kind, data });
  }
  return files;
}
