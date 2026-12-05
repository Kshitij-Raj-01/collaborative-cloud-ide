import { entryPath, type Entry } from './files';

export type FileCandidate = { id: string; name: string; path: string };
const folded = (text: string) => text.normalize('NFC').toLowerCase();
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

// Search metadata only. Stable IDs keep duplicate basenames and renamed files
// attached to the same cached buffer; full paths disambiguate the results.
export function quickOpenFiles(entries: Entry[], query: string): FileCandidate[] {
  const live = entries.filter(entry => !entry.deleted);
  const needle = folded(query.trim().replaceAll('\\', '/'));
  return live.filter(entry => entry.kind === 'file').map(entry => {
    const path = entryPath(live, entry.id);
    const name = folded(entry.name); const full = folded(path);
    const rank = !needle ? 0 : name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : full.includes(needle) ? 3 : -1;
    return { id: entry.id, name: entry.name, path, rank, full };
  }).filter(item => item.rank >= 0).sort((a, b) => a.rank - b.rank || compare(a.full, b.full) || compare(a.path, b.path) || compare(a.id, b.id)).map(({ id, name, path }) => ({ id, name, path }));
}
