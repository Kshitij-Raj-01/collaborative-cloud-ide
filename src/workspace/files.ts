export type Entry = { id: string; parentId: string | null; name: string; kind: 'file' | 'folder'; deleted: boolean };
export type FileTree = { version: number; entries: Entry[] };
export type FileOperation =
  | { type: 'create'; parentId: string | null; name: string; kind: 'file' | 'folder' }
  | { type: 'rename'; id: string; name: string }
  | { type: 'move'; id: string; parentId: string | null }
  | { type: 'delete'; id: string };

export const MAIN_FILE: Entry = { id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false };
export function initialTree(): FileTree { return { version: 0, entries: [{ ...MAIN_FILE }] }; }

export function validateName(value: unknown): string {
  if (typeof value !== 'string') throw new Error('A file or folder name is required.');
  const name = value.normalize('NFC');
  if (!name || name.length > 100 || name !== name.trim() || /[\/\\<>:"|?*\u0000-\u001f]/.test(name) || /[. ]$/.test(name) || name === '.' || name === '..') {
    throw new Error('Use a name of 1-100 characters without path separators, reserved symbols, or trailing dots/spaces.');
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) throw new Error('That name is reserved by the filesystem.');
  return name;
}

// Walk IDs, not path strings: moving a folder must never create a parent cycle.
function validMoveDestination(entries: Entry[], movingId: string, parentId: string | null): boolean {
  const live = new Map(entries.filter(entry => !entry.deleted).map(entry => [entry.id, entry]));
  const visited = new Set<string>(); let current = parentId;
  while (current !== null) {
    if (current === movingId || visited.has(current)) return false;
    const folder = live.get(current); if (!folder || folder.kind !== 'folder') return false;
    visited.add(current); current = folder.parentId;
  }
  return true;
}
export function moveDestinations(entries: Entry[], movingId: string): Entry[] {
  return entries.filter(entry => !entry.deleted && entry.kind === 'folder' && validMoveDestination(entries, movingId, entry.id)).sort((a, b) => entryPath(entries, a.id).localeCompare(entryPath(entries, b.id)));
}

export function applyFileOperation(tree: FileTree, operation: FileOperation, newId: string): FileTree {
  const entries = tree.entries.map(entry => ({ ...entry }));
  const live = entries.filter(entry => !entry.deleted);
  const unique = (name: string, parentId: string | null, except?: string) => {
    if (live.some(entry => entry.id !== except && entry.parentId === parentId && entry.name.toLowerCase() === name.toLowerCase())) throw new Error('A file or folder with that name already exists here.');
  };
  if (operation.type === 'create') {
    if (operation.kind !== 'file' && operation.kind !== 'folder') throw new Error('Invalid entry type.');
    if (entries.length >= 64) throw new Error('This prototype supports 64 entries, including deleted entries, per workspace.');
    if (entries.some(entry => entry.id === newId)) throw new Error('Entry ID already exists.');
    if (operation.parentId !== null && !live.some(entry => entry.id === operation.parentId && entry.kind === 'folder')) throw new Error('The destination folder is no longer available.');
    const name = validateName(operation.name);
    unique(name, operation.parentId);
    entries.push({ id: newId, parentId: operation.parentId, name, kind: operation.kind, deleted: false });
  } else {
    const entry = live.find(entry => entry.id === operation.id);
    if (!entry) throw new Error('This entry is no longer available.');
    if (operation.type === 'rename') {
      const name = validateName(operation.name);
      unique(name, entry.parentId, entry.id);
      entry.name = name;
    } else if (operation.type === 'move') {
      if (operation.parentId !== null && typeof operation.parentId !== 'string') throw new Error('Choose a valid destination folder.');
      if (!validMoveDestination(entries, entry.id, operation.parentId)) throw new Error('Choose a live destination folder outside this folder and its descendants.');
      if (entry.parentId === operation.parentId) throw new Error('This entry is already in that folder.');
      unique(entry.name, operation.parentId, entry.id);
      entry.parentId = operation.parentId;
    } else if (operation.type === 'delete') {
      if (entry.kind === 'folder' && live.some(child => child.parentId === entry.id)) throw new Error('Remove the folder contents before deleting it.');
      entry.deleted = true;
    } else throw new Error('Unknown file operation.');
  }
  return { version: tree.version + 1, entries };
}

export function entryPath(entries: Entry[], id: string): string {
  const parts: string[] = [];
  const visited = new Set<string>();
  let current = entries.find(entry => entry.id === id);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    parts.unshift(current.name);
    current = entries.find(entry => entry.id === current!.parentId);
  }
  return parts.join('/');
}

export function documentName(room: string, fileId: string): string {
  return fileId === 'main' ? room : `${room}~${fileId}`;
}

export function languageFor(name: string): string {
  const ext = name.split('.').at(-1)?.toLowerCase();
  return ({ ts: 'TypeScript', tsx: 'TypeScript JSX', js: 'JavaScript', jsx: 'JavaScript JSX', json: 'JSON', css: 'CSS', html: 'HTML', py: 'Python', md: 'Markdown' } as Record<string, string>)[ext ?? ''] ?? 'Plain text';
}
