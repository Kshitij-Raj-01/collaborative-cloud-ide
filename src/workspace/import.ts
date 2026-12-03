import { Inflate } from 'fflate';
import { MAX_BYTES, normalizeText } from '../editor/document';
import { applyFileOperation, validateName, type FileTree } from './files';
import { SHARE_MAX_BYTES, validateSnapshot } from './snapshot';

export const IMPORT_MAX_BYTES = SHARE_MAX_BYTES;
export type ProjectEntry = { path: string; kind: 'file' | 'folder'; text: string };
const invalid = () => new Error('Invalid or unsupported ZIP. Use a single-disk ZIP with stored or Deflate UTF-8 text files.');

// CRC covers the actual decoded bytes, rather than trusting ZIP size fields.
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function projectPath(raw: string): string {
  const parts = raw.split('/');
  if (parts.length > 64 || parts.some(part => !part)) throw new Error('ZIP paths must be relative and contain no empty segments.');
  return parts.map(validateName).join('/');
}

export function readProjectZip(bytes: Uint8Array): ProjectEntry[] {
  if (bytes.length > IMPORT_MAX_BYTES) throw new Error('Choose a ZIP no larger than 2 MiB.');
  if (bytes.length < 22) throw invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  // The end record may be followed by a bounded ZIP comment.
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < 0 || end < bytes.length - 65557) throw invalid();
  const count = u16(end + 10), directory = u32(end + 16);
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count || !count || count > 64 || directory + u32(end + 12) !== end) throw invalid();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const records: { path: string; kind: 'file' | 'folder'; start: number; size: number; original: number; method: number; crc: number }[] = [];
  const names = new Set<string>(); const spans: [number, number][] = [];
  let cursor = directory, declared = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) throw invalid();
    const flags = u16(cursor + 8), method = u16(cursor + 10), size = u32(cursor + 20), original = u32(cursor + 24);
    const nameLength = u16(cursor + 28), extraLength = u16(cursor + 30), next = cursor + 46 + nameLength + extraLength + u16(cursor + 32);
    const local = u32(cursor + 42), mode = (u32(cursor + 38) >>> 16) & 0xf000;
    // Reject encryption, patched streams, ZIP64, split disks and special files.
    if ((flags & ~0x080e) || ![0, 8].includes(method) || u16(cursor + 34) || next > end || (mode && mode !== 0x8000 && mode !== 0x4000)) throw invalid();
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    if (!(flags & 0x800) && nameBytes.some(byte => byte > 127)) throw new Error('Non-ASCII ZIP filenames must use the UTF-8 flag.');
    const raw = decoder.decode(nameBytes), kind = raw.endsWith('/') ? 'folder' : 'file';
    if ((mode === 0x4000 && kind !== 'folder') || (mode === 0x8000 && kind !== 'file')) throw invalid();
    const path = projectPath(kind === 'folder' ? raw.slice(0, -1) : raw);
    if (names.has(path.toLowerCase())) throw new Error('ZIP contains duplicate or case-colliding paths.');
    names.add(path.toLowerCase());
    if (original > MAX_BYTES || (kind === 'folder' && original)) throw new Error('Each imported text file must be at most 100 KiB; folders must be empty records.');
    declared += original;
    if (declared > IMPORT_MAX_BYTES) throw new Error('Expanded ZIP contents exceed 2 MiB.');
    if (local + 30 > directory || u32(local) !== 0x04034b50 || u16(local + 6) !== flags || u16(local + 8) !== method || u16(local + 26) !== nameLength) throw invalid();
    const start = local + 30 + nameLength + u16(local + 28), finish = start + size;
    if (finish > directory || start > directory || nameBytes.some((byte, i) => bytes[local + 30 + i] !== byte)) throw invalid();
    if (method === 0 && size !== original) throw invalid();
    if (!(flags & 8) && (u32(local + 14) !== u32(cursor + 16) || u32(local + 18) !== size || u32(local + 22) !== original)) throw invalid();
    let recordEnd = finish;
    if (flags & 8) {
      if (finish + 12 > directory) throw invalid();
      const descriptor = u32(finish) === 0x08074b50 ? finish + 4 : finish;
      recordEnd = descriptor + 12;
      if (recordEnd > directory || u32(descriptor) !== u32(cursor + 16) || u32(descriptor + 4) !== size || u32(descriptor + 8) !== original) throw invalid();
    }
    if (spans.some(([a, b]) => local < b && recordEnd > a)) throw invalid();
    spans.push([local, recordEnd]);
    records.push({ path, kind, start, size, original, method, crc: u32(cursor + 16) });
    cursor = next;
  }
  if (cursor !== end) throw invalid();

  return records.map(record => {
    const compressed = bytes.subarray(record.start, record.start + record.size);
    const output = new Uint8Array(record.original); let written = 0;
    const collect = (chunk: Uint8Array) => {
      if (written + chunk.length > record.original) throw new Error('ZIP expanded beyond its declared size.');
      output.set(chunk, written); written += chunk.length;
    };
    if (record.method === 0) collect(compressed);
    else {
      const inflate = new Inflate(collect);
      // Small pushes bound expansion before every size check, even if headers lie.
      if (!compressed.length) throw invalid();
      for (let at = 0; at < compressed.length; at += 256) inflate.push(compressed.subarray(at, at + 256), at + 256 >= compressed.length);
    }
    if (written !== record.original || crc32(output) !== record.crc) throw new Error('ZIP file size or checksum does not match.');
    const text = decoder.decode(output);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) throw new Error('Import supports UTF-8 text only; remove binary files from this ZIP.');
    return { path: record.path, kind: record.kind, text: normalizeText(text) };
  });
}

// Build a complete candidate first. Existing tree, buffers and undo stay untouched.
export function planProjectImport(tree: FileTree, contents: Record<string, string>, project: ProjectEntry[], folderName: string) {
  if (!project.length || project.length > 64) throw new Error('Choose a ZIP containing 1–64 entries.');
  const folderId = crypto.randomUUID();
  let next = applyFileOperation(tree, { type: 'create', kind: 'folder', parentId: null, name: folderName }, folderId);
  const paths = new Map<string, { id: string; path: string; kind: 'file' | 'folder'; explicit: boolean }>();
  const imported: Record<string, string> = {};
  for (const item of project) {
    const parts = projectPath(item.path).split('/'); let parentId: string = folderId;
    for (let index = 0; index < parts.length; index++) {
      const path = parts.slice(0, index + 1).join('/'), key = path.toLowerCase();
      const last = index === parts.length - 1, kind = last ? item.kind : 'folder';
      const existing = paths.get(key);
      if (existing) {
        if (existing.path !== path || existing.kind !== 'folder' || kind !== 'folder' || (last && existing.explicit)) throw new Error('ZIP has conflicting file or folder paths.');
        if (last) existing.explicit = true;
        parentId = existing.id; continue;
      }
      const id = crypto.randomUUID();
      next = applyFileOperation(next, { type: 'create', kind, parentId, name: parts[index] }, id);
      paths.set(key, { id, path, kind, explicit: last }); parentId = id;
      if (kind === 'file') imported[id] = item.text;
    }
  }
  const snapshot = validateSnapshot({ entries: next.entries.filter(entry => !entry.deleted), contents: { ...contents, ...imported } });
  return { tree: { ...next, version: tree.version + 1 }, contents: snapshot.contents, imported, folderId, folderIds: [folderId, ...[...paths.values()].filter(entry => entry.kind === 'folder').map(entry => entry.id)] };
}
