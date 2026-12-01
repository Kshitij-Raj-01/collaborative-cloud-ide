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
