import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { WorkspaceGit, gitBlobHash } from '../../server/git';
import type { WorkspaceSnapshot } from './snapshot';
const root = resolve('work/git-tests'); mkdirSync(root, { recursive: true }); const directories: string[] = [];
function setup() { const directory = mkdtempSync(join(root, 'test-')); directories.push(directory); return { directory, git: new WorkspaceGit(directory) }; }
const snapshot = (text = 'console.log("Hello");'): WorkspaceSnapshot => ({ entries: [{ id: 'main', name: 'main.ts', parentId: null, kind: 'file', deleted: false }], contents: { main: text } });
afterEach(() => { for (const directory of directories.splice(0)) { const rel = relative(root, resolve(directory)); if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unsafe Git test cleanup'); rmSync(directory, { recursive: true, force: true }); } });
it('creates real commits from exact UTF-8 bytes, compares edits and retains idempotency after restart', async () => {
  const { git, directory } = setup(); const source = snapshot('नमस्ते 🌍\r\n');
  expect((await git.status('git-room', source)).changes).toEqual([{ path: 'main.ts', status: 'added' }]);
  expect(existsSync(join(git.root, 'git-room'))).toBe(false);
  const request = randomUUID(); const first = await git.commit('git-room', source, 'Initial source', request, () => {});
  expect(first.sha).toMatch(/^[a-f0-9]{40}$/); expect((await git.status('git-room', source)).changes).toEqual([]);
  const output = execFileSync('git', ['-c', `safe.directory=${join(git.root, 'git-room')}`, `--git-dir=${join(git.root, 'git-room')}`, 'show', `${first.sha}:main.ts`]); expect(output.equals(Buffer.from(source.contents.main))).toBe(true);
  const next = snapshot('Changed'); expect(await git.comparison('git-room', next, 'main.ts')).toEqual({ path: 'main.ts', status: 'modified', before: source.contents.main, after: 'Changed' });
  expect((await new WorkspaceGit(directory).commit('git-room', next, 'Another message', request, () => {})).sha).toBe(first.sha);
  const second = await git.commit('git-room', next, 'Second version', randomUUID(), () => {});
  const parent = execFileSync('git', ['-c', `safe.directory=${join(git.root, 'git-room')}`, `--git-dir=${join(git.root, 'git-room')}`, 'rev-parse', `${second.sha}^`], { encoding: 'utf8' }).trim(); expect(parent).toBe(first.sha);
  expect((await git.status('git-room', next)).commitCount).toBe(2);
}, 30000);
it('tracks deletion and renames as paths, ignores empty folders and preserves literal names and attributes as data', async () => {
  const { git } = setup(); const source = snapshot(); source.entries[0].name = 'hello, नमस्ते; file.ts';
  source.entries.push({ id: 'attributes', name: '.gitattributes', parentId: null, kind: 'file', deleted: false }, { id: 'empty', name: 'empty', parentId: null, kind: 'folder', deleted: false }); source.contents.attributes = '* filter=untrusted text eol=crlf';
  await git.commit('git-room', source, 'Literal paths', randomUUID(), () => {});
  expect((await git.status('git-room', source)).changes).toEqual([]);
  const renamed = structuredClone(source); renamed.entries[0].name = 'new.ts';
  expect((await git.status('git-room', renamed)).changes.map(item => item.status).sort()).toEqual(['added', 'deleted']);
  expect((await git.comparison('git-room', renamed, source.entries[0].name)).after).toBe('');
  renamed.entries[0].deleted = true; await git.commit('git-room', renamed, 'Remove file', randomUUID(), () => {});
  expect((await git.status('git-room', renamed)).changes).toEqual([]);
}, 30000);
it('rejects bad requests, concurrent work and revoked authorization without publishing a new commit', async () => {
  const { git } = setup(); const source = snapshot();
  await expect(git.commit('git-room', source, 'bad\nmessage', randomUUID(), () => {})).rejects.toThrow('single-line');
  await expect(git.commit('git-room', source, 'Initial', 'bad-id', () => {})).rejects.toThrow('request ID');
  const pending = git.commit('git-room', source, 'Initial', randomUUID(), () => {});
  await expect(git.status('git-room', source)).rejects.toThrow('busy'); await pending;
  await expect(git.commit('git-room', source, 'No changes', randomUUID(), () => {})).rejects.toThrow('No saved');
  let checks = 0;
  await expect(git.commit('git-room', snapshot('new'), 'Revoked', randomUUID(), () => { if (++checks > 1) throw new Error('Revoked access'); })).rejects.toThrow('Revoked access');
  expect((await git.status('git-room', source)).commitCount).toBe(1);
  await expect(git.comparison('git-room', source, '../secret')).rejects.toThrow('Changed file not found');
}, 30000);
it('matches Git blob hashes and rejects comparisons above the combined byte budget', async () => {
  expect(gitBlobHash(Buffer.from('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  const { git } = setup(); const source = snapshot('a'.repeat(140 * 1024));
  await git.commit('git-room', source, 'Large text', randomUUID(), () => {});
  await expect(git.comparison('git-room', snapshot('b'.repeat(140 * 1024)), 'main.ts')).rejects.toThrow('256 KiB');
}, 30000);

it('drains an in-progress commit during graceful shutdown and rejects new work', async () => {
  const { git, directory } = setup(); const source = snapshot();
  const pending = git.commit('git-room', source, 'Finish before exit', randomUUID(), () => {});
  const shutdown = git.shutdown();
  await expect(git.status('other-room', source)).rejects.toThrow('shutting down');
  const result = await pending; await shutdown;
  expect((await new WorkspaceGit(directory).status('git-room', source)).head).toBe(result.sha);
}, 30000);
