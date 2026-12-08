import { zipSync, type Zippable } from 'fflate';
import type { WorkspaceSnapshot } from './snapshot';
import { workspaceSources } from './source';
export { EXPORT_MAX_BYTES } from './source';

export function archiveFilename(name: string): string {
  const slug = name.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-$/, '').toLowerCase();
  return `coderoom-${slug || 'workspace'}.zip`;
}

export function workspaceZip(snapshot: WorkspaceSnapshot): Uint8Array {
  const files: Zippable = Object.create(null);
  files['workspace/'] = new Uint8Array(0);
  for (const entry of workspaceSources(snapshot)) files[`workspace/${entry.path}${entry.kind === 'folder' ? '/' : ''}`] = entry.data;
  return zipSync(files, { level: 0 });
}

export function projectZip(snapshot: WorkspaceSnapshot, projectId: string): { name: string; bytes: Uint8Array } {
  // Validate the entire saved tree before selecting paths for the ZIP.
  const sources = workspaceSources(snapshot);
  const folder = snapshot.entries.find(entry => entry.id === projectId && !entry.deleted && entry.kind === 'folder' && entry.parentId === null);
  if (!folder) throw new Error('Choose a top-level project folder.');
  const files: Zippable = Object.create(null);
  const prefix = `${folder.name}/`;
  files[prefix] = new Uint8Array(0);
  for (const entry of sources) {
    if (entry.path.startsWith(prefix)) files[`${entry.path}${entry.kind === 'folder' ? '/' : ''}`] = entry.data;
  }
  return { name: folder.name, bytes: zipSync(files, { level: 0 }) };
}
