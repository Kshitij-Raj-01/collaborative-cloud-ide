import { randomUUID } from 'node:crypto';
import { validateName } from '../src/workspace/files';
import { validateSnapshot, type WorkspaceSnapshot } from '../src/workspace/snapshot';
import { workspaceSources } from '../src/workspace/source';
export function runtimeSnapshot(input: unknown, original?: WorkspaceSnapshot): WorkspaceSnapshot {
  if (!Array.isArray(input) || input.length > 64) throw new Error('Runtime must contain at most 64 text files/folders.');
  const prior = new Map(original ? workspaceSources(original).map(item => [item.path, item]) : []);
  const entries: WorkspaceSnapshot['entries'] = [], contents: Record<string, string> = Object.create(null), ids = new Map<string, string>();
  const sorted = [...input].sort((a, b) => String(a?.path).split('/').length - String(b?.path).split('/').length);
  for (const item of sorted) {
    if (!item || typeof item.path !== 'string' || !item.path || item.path.length > 4096 || !['file', 'folder'].includes(item.kind) || typeof item.text !== 'string' || item.text.includes('\0')) throw new Error('Invalid runtime text entry.');
    const parts = item.path.split('/'); for (const part of parts) if (validateName(part) !== part) throw new Error('Invalid runtime path.');
    const name = parts.pop()!, parent = parts.join('/');
    if (ids.has(item.path) || (parent && !ids.has(parent))) throw new Error('Invalid runtime directory tree.');
    const old = prior.get(item.path), id = old && old.kind === item.kind ? old.id : randomUUID(); ids.set(item.path, id);
    entries.push({ id, parentId: parent ? ids.get(parent)! : null, name, kind: item.kind, deleted: false });
    if (item.kind === 'file') contents[id] = item.text.replace(/\r\n?/g, '\n');
  }
  const parsed = validateSnapshot({ entries, contents }); return { entries: parsed.tree.entries, contents: parsed.contents };
}
