import type { WorkspaceSnapshot } from './snapshot';
import { workspaceSources } from './source';

export const PREVIEW_MAX_BYTES = 512 * 1024;
export type PreviewSource = { path: string; html: string; stylesheets: { path: string; text: string }[] };
export const previewableFile = (path: string) => /\.html?$/i.test(path);

export function previewSource(snapshot: WorkspaceSnapshot, fileId: string): PreviewSource {
  const sources = workspaceSources(snapshot);
  const selected = sources.find(entry => entry.id === fileId && entry.kind === 'file');
  if (!selected || !previewableFile(selected.path)) throw new Error('Select an HTML file (.html or .htm) to preview.');
  const styles = sources.filter(entry => entry.kind === 'file' && /\.css$/i.test(entry.path));
  if (selected.data.length + styles.reduce((sum, entry) => sum + entry.data.length, 0) > PREVIEW_MAX_BYTES) throw new Error('HTML and CSS preview exceeds 512 KiB.');
  const decoder = new TextDecoder();
  return { path: selected.path, html: decoder.decode(selected.data), stylesheets: styles.map(entry => ({ path: entry.path, text: decoder.decode(entry.data) })) };
}
