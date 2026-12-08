import { createHash } from 'node:crypto';
import { AccessError } from './identity';
import { workspaceSources } from '../src/workspace/source';
import type { WorkspaceSnapshot } from '../src/workspace/snapshot';

const sha = /^[a-f0-9]{40}$/i;
const repoName = /^[A-Za-z0-9_.-]{1,100}$/;
const api = 'https://api.github.com';
type GithubRepo = { full_name: string; default_branch: string; permissions?: { push?: boolean }; archived?: boolean; disabled?: boolean };
type Json = Record<string, any>;
export type GithubConnection = { login: string; id: number };
export type GithubRepository = { fullName: string; defaultBranch: string };

export class GithubPublisher {
  private readonly sessions = new Map<string, { token: string; account: GithubConnection; expiresAt: number | null }>();
  private readonly busy = new Set<string>();
  constructor(private readonly transport: typeof fetch = fetch) {}
  disconnect(session: string) { this.sessions.delete(session); }
  prune(active: (session: string) => boolean) { for (const session of this.sessions.keys()) if (!this.connection(session) || !active(session)) this.sessions.delete(session); }
  connection(session: string) { const value = this.sessions.get(session); if (value?.expiresAt && value.expiresAt <= Date.now()) { this.disconnect(session); return null; } return value?.account ?? null; }
  private credential(session: string) {
    this.connection(session);
    const value = this.sessions.get(session);
    if (!value) throw new AccessError('Connect GitHub in Source control first.', 409);
    return value.token;
  }
  private async request(token: string, path: string, method = 'GET', body?: unknown): Promise<Json> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await this.transport(`${api}${path}`, { method, redirect: 'error', signal: controller.signal, headers: {
        Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (!response.ok) {
        if (response.status === 401) throw new AccessError('GitHub connection expired or was revoked. Connect again.', 401);
        if (response.status === 403) throw new AccessError('GitHub denied access or hit a rate limit. Check the token repository permissions.', 403);
        if (response.status === 404) throw new AccessError('GitHub repository or branch was not found. Check token access and initialize the repository with a README.', 404);
        if (response.status === 409 || response.status === 422) throw new AccessError('GitHub rejected the branch update. Refresh and check for a branch collision or changed repository.', 409);
        throw new AccessError(`GitHub request failed (${response.status}). Retry later.`, 502);
      }
      return await response.json() as Json;
    } catch (error) {
      if (error instanceof AccessError) throw error;
      throw new AccessError('Could not reach GitHub. Check the server network and retry.', 503);
    } finally { clearTimeout(timeout); }
  }
  async connect(session: string, token: unknown, expiresIn?: number) {
    if (typeof token !== 'string' || !/^[\x21-\x7e]{20,255}$/.test(token) || /\s/.test(token)) throw new AccessError('GitHub returned an invalid access token.', 502);
    const user = await this.request(token, '/user');
    if (typeof user.login !== 'string' || !Number.isInteger(user.id)) throw new AccessError('GitHub returned an invalid account.', 502);
    const account = { login: user.login, id: user.id };
    this.sessions.set(session, { token, account, expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : null });
    return account;
  }
  async repositories(session: string): Promise<GithubRepository[]> {
    const token = this.credential(session);
    const result: GithubRepository[] = [];
    for (let page = 1; page <= 5; page++) {
      const items = await this.request(token, `/user/repos?affiliation=owner,collaborator,organization_member&per_page=100&page=${page}`);
      if (!Array.isArray(items)) throw new AccessError('GitHub returned an invalid repository list.', 502);
      for (const item of items as GithubRepo[]) {
        if (item.permissions?.push && !item.archived && !item.disabled && typeof item.full_name === 'string' && typeof item.default_branch === 'string') result.push({ fullName: item.full_name, defaultBranch: item.default_branch });
      }
      if (items.length < 100) break;
    }
    return result;
  }
  async publish(session: string, room: string, repository: unknown, projectId: unknown, snapshot: WorkspaceSnapshot, localSha: string, message: string, authorize: () => void) {
    const token = this.credential(session);
    if (typeof repository !== 'string' || !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository)) throw new AccessError('Choose a GitHub repository.', 400);
    if (typeof projectId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(projectId)) throw new AccessError('Choose a project folder.', 400);
    const project = snapshot.entries.find(entry => entry.id === projectId && !entry.deleted && entry.kind === 'folder' && entry.parentId === null);
    if (!project) throw new AccessError('Choose a top-level project folder.', 400);
    if (!sha.test(localSha) || !message || message.length > 200) throw new AccessError('Commit the workspace before publishing.', 409);
    const sources = workspaceSources(snapshot).filter(entry => entry.kind === 'file' && entry.path.startsWith(`${project.name}/`));
    if (!sources.length) throw new AccessError('The selected project has no saved files.', 400);
    if (sources.some(entry => entry.path.split('/').some(part => part.toLowerCase() === '.git' || /^\.env(?:\.|$)/i.test(part) || /\.(pem|key|p12|pfx)$/i.test(part) || /^id_(?:rsa|ed25519|ecdsa)$/i.test(part)))) throw new AccessError('Remove .git, .env, or private-key files before publishing.', 400);
    const branch = `coderoom/${room}-${createHash('sha256').update(projectId).digest('hex').slice(0, 12)}`;
    const lock = `${room}:${repository}:${projectId}`;
    if (this.busy.has(lock)) throw new AccessError('This GitHub publish is already in progress.', 409);
    if (this.busy.size >= 2) throw new AccessError('Two GitHub publishes are already in progress. Retry shortly.', 429);
    this.busy.add(lock);
    try {
      authorize();
      const [owner, name] = repository.split('/');
      if (!repoName.test(owner) || !repoName.test(name) || owner === '.' || owner === '..' || name === '.' || name === '..') throw new AccessError('Invalid GitHub repository.', 400);
      const root = `/repos/${owner}/${name}`;
      const repo = await this.request(token, root) as GithubRepo;
      if (repo.full_name?.toLowerCase() !== repository.toLowerCase() || !repo.permissions?.push || repo.archived || repo.disabled || !repo.default_branch) throw new AccessError('You need write access to an active GitHub repository.', 403);
      const marker = `CodeRoom-Workspace: ${room}\nCodeRoom-Project: ${projectId}`;
      const publication = (remoteSha: string) => ({ repository: repo.full_name, branch, sha: remoteSha, url: `https://github.com/${repo.full_name}/tree/${branch}` });
      let parent: string;
      let oldPrefix: string | null = null;
      let priorTree: string;
      let existing = false;
      let branchRef: Json | null = null;
      try { branchRef = await this.request(token, `${root}/git/ref/heads/${branch}`); }
      catch (error) { if (!(error instanceof AccessError) || error.status !== 404) throw error; }
      if (branchRef) {
        const ref = branchRef;
        if (!sha.test(ref.object?.sha)) throw new AccessError('Invalid GitHub branch head.', 502);
        parent = ref.object.sha;
        const commit = await this.request(token, `${root}/git/commits/${parent}`);
        if (typeof commit.message !== 'string' || !commit.message.includes(marker) || !sha.test(commit.tree?.sha)) throw new AccessError('The publish branch was changed outside CodeRoom. Review it on GitHub before continuing.', 409);
        if (commit.message.includes(`CodeRoom-Local-Commit: ${localSha}`)) { authorize(); return publication(parent); }
        oldPrefix = /^CodeRoom-Prefix: (.+)$/m.exec(commit.message)?.[1] ?? null;
        if (!oldPrefix) throw new AccessError('The publish branch has no project path marker.', 409);
        priorTree = commit.tree.sha; existing = true;
      } else {
        const ref = await this.request(token, `${root}/git/ref/heads/${repo.default_branch}`);
        if (!sha.test(ref.object?.sha)) throw new AccessError('Invalid GitHub default branch.', 502);
        parent = ref.object.sha;
        const commit = await this.request(token, `${root}/git/commits/${parent}`);
        if (!sha.test(commit.tree?.sha)) throw new AccessError('Invalid GitHub tree.', 502);
        priorTree = commit.tree.sha;
      }
      const rootTree = await this.request(token, `${root}/git/trees/${priorTree}`);
      if (!Array.isArray(rootTree.tree)) throw new AccessError('Invalid GitHub tree.', 502);
      if (!existing && rootTree.tree.some((entry: Json) => entry.path === project.name)) throw new AccessError('A folder with this project name already exists in the repository. Rename the CodeRoom project before publishing.', 409);
      const oldPaths: string[] = [];
      if (oldPrefix) {
        const folder = rootTree.tree.find((entry: Json) => entry.path === oldPrefix);
        if (folder?.type !== 'tree' || !sha.test(folder.sha)) throw new AccessError('The published project folder was changed. Review it on GitHub.', 409);
        const tree = await this.request(token, `${root}/git/trees/${folder.sha}?recursive=1`);
        if (tree.truncated || !Array.isArray(tree.tree)) throw new AccessError('The GitHub project tree is too large to update safely.', 413);
        if (tree.tree.length > 64 || tree.tree.some((entry: Json) => !['blob', 'tree'].includes(entry.type) || (entry.type === 'blob' && entry.mode !== '100644'))) throw new AccessError('The published project branch contains unsupported files. Review it on GitHub.', 409);
        for (const entry of tree.tree) if (entry.type === 'blob') oldPaths.push(`${oldPrefix}/${entry.path}`);
      }
      const current = new Set(sources.map(entry => entry.path));
      const treeEntries = [
        ...oldPaths.filter(path => !current.has(path)).map(path => ({ path, mode: '100644', type: 'blob', sha: null })),
        ...sources.map(entry => ({ path: entry.path, mode: '100644', type: 'blob', content: new TextDecoder().decode(entry.data) })),
      ];
      authorize();
      const tree = await this.request(token, `${root}/git/trees`, 'POST', { base_tree: priorTree, tree: treeEntries });
      if (!sha.test(tree.sha)) throw new AccessError('GitHub returned an invalid tree.', 502);
      const commit = await this.request(token, `${root}/git/commits`, 'POST', { message: `${message}\n\n${marker}\nCodeRoom-Prefix: ${project.name}\nCodeRoom-Local-Commit: ${localSha}`, tree: tree.sha, parents: [parent] });
      if (!sha.test(commit.sha)) throw new AccessError('GitHub returned an invalid commit.', 502);
      authorize();
      if (existing) await this.request(token, `${root}/git/refs/heads/${branch}`, 'PATCH', { sha: commit.sha, force: false });
      else await this.request(token, `${root}/git/refs`, 'POST', { ref: `refs/heads/${branch}`, sha: commit.sha });
      return publication(commit.sha);
    } finally { this.busy.delete(lock); }
  }
}
