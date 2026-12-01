import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { AccessError } from './identity';
import { workspaceSources, type SourceEntry } from '../src/workspace/source';
import type { WorkspaceSnapshot } from '../src/workspace/snapshot';
import type { GitChange, GitCommit } from '../src/workspace/git';

const shaPattern = /^[a-f0-9]{40}$/;
const requestPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const GIT_COMMIT_LIMIT = 64;
type History = GitCommit & { requestId: string };
export function gitBlobHash(data: Uint8Array) { return createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex'); }

export class WorkspaceGit {
  readonly root: string;
  private readonly empty: string;
  private readonly busy = new Set<string>();
  private readonly tasks = new Set<Promise<unknown>>();
  private closing = false;
  constructor(dataDirectory: string) {
    this.root = join(realpathSync(dataDirectory), '_git'); this.checkedDirectory(this.root);
    this.empty = join(this.root, '_empty'); this.checkedDirectory(this.empty);
  }
  private checkedDirectory(path: string) {
    if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
    if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) throw new Error('Invalid Git storage directory.');
  }
  private repository(room: string) {
    if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(room)) throw new AccessError('Invalid workspace.', 400);
    const path = join(this.root, room);
    if (existsSync(path) && (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory())) throw new Error('Invalid workspace Git directory.');
    return path;
  }
  private async command(repo: string, args: string[], input?: Uint8Array | string): Promise<Buffer> {
    // Explicit private Git directory; no shell, project worktree, inherited Git
    // overrides, global/system config, hooks, filters or background maintenance.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
    Object.assign(env, { GIT_CONFIG_GLOBAL: join(this.empty, 'no-global-config'), GIT_CONFIG_SYSTEM: join(this.empty, 'no-system-config'), GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'CodeRoom', GIT_AUTHOR_EMAIL: 'workspace@coderoom.local', GIT_COMMITTER_NAME: 'CodeRoom', GIT_COMMITTER_EMAIL: 'workspace@coderoom.local' });
    return new Promise((resolve, reject) => {
      const child = execFile('git', ['--no-pager', '--no-replace-objects', '--literal-pathspecs', `--git-dir=${repo}`, '-c', `safe.directory=${repo}`, '-c', `core.hooksPath=${this.empty}`, '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], { cwd: this.root, env, windowsHide: true, shell: false, timeout: 10000, maxBuffer: 9 * 1024 * 1024, encoding: 'buffer' }, (error, stdout, stderr) => {
        if (error) { reject(new Error(`Git is unavailable or its command failed: ${stderr.toString() || error.message}`)); return; } resolve(stdout);
      });
      child.stdin?.on('error', () => {}); child.stdin?.end(input);
    });
  }
  private async exclusive<T>(room: string, task: () => Promise<T>) {
    if (this.closing) throw new AccessError('Source control is shutting down. Retry after restarting the server.', 503);
    if (this.busy.has(room)) throw new AccessError('Source control is busy. Retry shortly.', 409);
    if (this.busy.size >= 2) throw new AccessError('Source control is busy in two workspaces. Retry shortly.', 429);
    this.busy.add(room); const operation = task(); this.tasks.add(operation);
    try { return await operation; } finally { this.busy.delete(room); this.tasks.delete(operation); }
  }
  async shutdown() { this.closing = true; await Promise.allSettled([...this.tasks]); }
  private sources(snapshot: WorkspaceSnapshot) {
    const sources = workspaceSources(snapshot).filter(entry => entry.kind === 'file');
    if (sources.some(entry => entry.path.split('/').some(part => part.toLowerCase() === '.git'))) throw new AccessError('A .git path cannot be committed. Git metadata is managed separately.', 400);
    return sources;
  }
  private async head(repo: string) {
    if (!existsSync(repo)) return null;
    const head = (await this.command(repo, ['for-each-ref', '--format=%(objectname)', 'refs/heads/main'])).toString().trim();
    if (head && !shaPattern.test(head)) throw new Error('Invalid Git head.');
    return head || null;
  }
  private async history(repo: string, head: string | null): Promise<History[]> {
    if (!head) return [];
    const output = (await this.command(repo, ['log', '--max-count=65', '--format=%H%x00%s%x00%b%x00%aI%x1e', head])).toString('utf8');
    return output.split('\x1e').filter(item => item.trim()).map(item => {
      const [sha, message, body, createdAt] = item.trimStart().split('\0');
      if (!shaPattern.test(sha)) throw new Error('Invalid Git history.');
      return { sha, message, createdAt, requestId: /^CodeRoom-Request: ([a-f0-9-]+)$/m.exec(body)?.[1] ?? '' };
    });
  }
  private async tree(repo: string, head: string | null) {
    const entries = new Map<string, string>(); if (!head) return entries;
    const raw = (await this.command(repo, ['ls-tree', '-rz', '--full-tree', head])).toString('utf8');
    for (const entry of raw.split('\0').filter(Boolean)) {
      const match = /^100644 blob ([a-f0-9]{40})\t(.+)$/.exec(entry);
      if (!match) throw new Error('Unsupported stored Git tree.');
      entries.set(match[2], match[1]);
    }
    return entries;
  }
  private changes(sources: SourceEntry[], previous: Map<string, string>): GitChange[] {
    const current = new Map(sources.map(entry => [entry.path, gitBlobHash(entry.data)]));
    return [...new Set([...current.keys(), ...previous.keys()])].sort().flatMap(path => {
      if (current.get(path) === previous.get(path)) return [];
      return [{ path, status: !previous.has(path) ? 'added' : !current.has(path) ? 'deleted' : 'modified' } as GitChange];
    });
  }
  status(room: string, snapshot: WorkspaceSnapshot) {
    return this.exclusive(room, async () => {
      const sources = this.sources(snapshot); const repo = this.repository(room); const head = await this.head(repo);
      const history = await this.history(repo, head);
      return { head, changes: this.changes(sources, await this.tree(repo, head)), history: history.slice(0, 10).map(({ sha, message, createdAt }) => ({ sha, message, createdAt })), commitCount: history.length };
    });
  }
  comparison(room: string, snapshot: WorkspaceSnapshot, path: string) {
    return this.exclusive(room, async () => {
      const sources = this.sources(snapshot); const repo = this.repository(room); const head = await this.head(repo); const previous = await this.tree(repo, head);
      const change = this.changes(sources, previous).find(entry => entry.path === path);
      if (!change) throw new AccessError('Changed file not found. Refresh source control.', 409);
      const old = previous.get(path); const before = old ? await this.command(repo, ['cat-file', 'blob', old]) : Buffer.alloc(0);
      const after = sources.find(entry => entry.path === path)?.data ?? new Uint8Array();
      if (before.length + after.length > 256 * 1024) throw new AccessError('Comparison exceeds 256 KiB. Export the workspace for larger files.', 413);
      return { ...change, before: before.toString('utf8'), after: new TextDecoder().decode(after) };
    });
  }
  commit(room: string, snapshot: WorkspaceSnapshot, message: unknown, requestId: unknown, authorize: () => void) {
    return this.exclusive(room, async () => {
      authorize();
      if (typeof message !== 'string' || !message.trim() || message.trim().length > 200 || /[\x00-\x1f\x7f]/.test(message)) throw new AccessError('Enter a single-line commit message of 1–200 characters.', 400);
      if (typeof requestId !== 'string' || !requestPattern.test(requestId)) throw new AccessError('Invalid commit request ID.', 400);
      const deadline = Date.now() + 20000;
      const check = () => { authorize(); if (Date.now() > deadline) throw new AccessError('Commit preparation timed out. Retry the same request after checking local Git/storage.', 503); };
      const sources = this.sources(snapshot); const repo = this.repository(room); let head = await this.head(repo);
      const history = await this.history(repo, head); const prior = history.find(entry => entry.requestId === requestId);
      if (prior) { authorize(); return { sha: prior.sha, message: prior.message, createdAt: prior.createdAt }; }
      if (history.length >= GIT_COMMIT_LIMIT) throw new AccessError('Local Git history limit reached (64 commits). Export your project; history retention is not implemented yet.', 429);
      if (!this.changes(sources, await this.tree(repo, head)).length) throw new AccessError('No saved source changes to commit.', 409);
      if (!existsSync(repo)) await this.command(repo, ['init', '--bare', '--initial-branch=main', '--object-format=sha1', `--template=${this.empty}`, repo]);
      await this.command(repo, ['read-tree', '--empty']);
      for (const source of sources) {
        check();
        const hash = (await this.command(repo, ['hash-object', '-w', '--no-filters', '--stdin'], source.data)).toString().trim();
        if (hash !== gitBlobHash(source.data)) throw new Error('Git source hash mismatch.');
        await this.command(repo, ['update-index', '--add', '--cacheinfo', '100644', hash, source.path]);
      }
      const tree = (await this.command(repo, ['write-tree'])).toString().trim(); if (!shaPattern.test(tree)) throw new Error('Invalid Git tree.');
      check();
      const sha = (await this.command(repo, ['commit-tree', tree, ...(head ? ['-p', head] : [])], `${message.trim()}\n\nCodeRoom-Request: ${requestId}\n`)).toString().trim();
      if (!shaPattern.test(sha)) throw new Error('Invalid Git commit.');
      check(); await this.command(repo, ['update-ref', 'refs/heads/main', sha, head ?? '0'.repeat(40)]);
      head = sha; const result = (await this.history(repo, head))[0]; return { sha: result.sha, message: result.message, createdAt: result.createdAt };
    });
  }
}
