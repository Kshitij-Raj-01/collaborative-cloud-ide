import { validateName, type Entry, type FileTree } from './files';

export const SHARE_MAX_BYTES = 2 * 1024 * 1024;
export type WorkspaceSnapshot = { entries: Entry[]; contents: Record<string, string> };

// Both API input and disk snapshots are untrusted at their boundary.
export function validateSnapshot(value: unknown): { tree: FileTree; contents: Record<string, string> } {
  const input = value as WorkspaceSnapshot;
  if (!input || !Array.isArray(input.entries) || input.entries.length > 64 || !input.contents || typeof input.contents !== 'object' || Array.isArray(input.contents)) throw new Error('Invalid workspace snapshot.');
  const entries: Entry[] = [];
  const contents: Record<string, string> = {};
  for (const item of input.entries) {
    if (!item || typeof item.id !== 'string' || (item.id !== 'main' && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(item.id)) || entries.some(entry => entry.id === item.id) || !['file', 'folder'].includes(item.kind) || item.deleted !== false || (item.parentId !== null && typeof item.parentId !== 'string')) throw new Error('Invalid workspace entry.');
    const name = validateName(item.name);
    if (entries.some(entry => entry.parentId === item.parentId && entry.name.toLowerCase() === name.toLowerCase())) throw new Error('Duplicate workspace name.');
    entries.push({ id: item.id, parentId: item.parentId, name, kind: item.kind, deleted: false });
    if (item.kind === 'file') {
      if (!Object.hasOwn(input.contents, item.id) || typeof input.contents[item.id] !== 'string' || new TextEncoder().encode(input.contents[item.id]).length > 100 * 1024) throw new Error('Each file must contain text of at most 100 KiB.');
      contents[item.id] = input.contents[item.id];
    }
  }
  for (const entry of entries) {
    const seen = new Set<string>([entry.id]);
    let parent = entry.parentId;
    while (parent !== null) {
      const folder = entries.find(item => item.id === parent && item.kind === 'folder');
      if (!folder || seen.has(folder.id)) throw new Error('Invalid workspace folder hierarchy.');
      seen.add(folder.id); parent = folder.parentId;
    }
  }
  if (new TextEncoder().encode(JSON.stringify({ entries, contents })).length > SHARE_MAX_BYTES) throw new Error('Workspace sharing limit is 2 MiB.');
  // Start a new metadata version and a new collaboration history.
  return { tree: { version: 1, entries }, contents };
}
