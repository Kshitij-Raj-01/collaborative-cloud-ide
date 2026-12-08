import { expect, it } from 'vitest';
import { GithubPublisher } from '../../server/github';
import type { WorkspaceSnapshot } from './snapshot';

const a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40), d = 'd'.repeat(40);
const projectId = 'project-123';
const snapshot = (content = 'console.log("hello");'): WorkspaceSnapshot => ({
  entries: [
    { id: projectId, parentId: null, name: 'app', kind: 'folder', deleted: false },
    { id: 'file', parentId: projectId, name: 'index.js', kind: 'file', deleted: false },
  ], contents: { file: content },
});
type Step = { method: string; path: string; result: unknown; status?: number };
function mock(steps: Step[]) {
  const calls: { method: string; path: string; body: any }[] = [];
  const transport = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace('https://api.github.com', '');
    const method = init?.method ?? 'GET';
    const expected = steps.shift();
    expect({ method, path }).toEqual({ method: expected?.method, path: expected?.path });
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer github_pat_test_token_1234567890' });
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(expected?.result ?? {}, { status: expected?.status ?? 200 });
  }) as typeof fetch;
  return { publisher: new GithubPublisher(transport), calls, steps };
}
const repo = { full_name: 'student/demo', default_branch: 'main', permissions: { push: true } };
const commit = (tree: string, message = 'existing') => ({ tree: { sha: tree }, message });

it('connects per session, lists writable repositories, and publishes an isolated branch', async () => {
  const branch = 'coderoom/room-123-' + (await import('node:crypto')).createHash('sha256').update(projectId).digest('hex').slice(0, 12);
  const { publisher, calls, steps } = mock([
    { method: 'GET', path: '/user', result: { id: 7, login: 'student' } },
    { method: 'GET', path: '/user/repos?affiliation=owner,collaborator,organization_member&per_page=100&page=1', result: [repo, { ...repo, full_name: 'student/read-only', permissions: { push: false } }] },
    { method: 'GET', path: '/repos/student/demo', result: repo },
    { method: 'GET', path: `/repos/student/demo/git/ref/heads/${branch}`, result: {}, status: 404 },
    { method: 'GET', path: '/repos/student/demo/git/ref/heads/main', result: { object: { sha: a } } },
    { method: 'GET', path: `/repos/student/demo/git/commits/${a}`, result: commit(b) },
    { method: 'GET', path: `/repos/student/demo/git/trees/${b}`, result: { tree: [{ path: 'README.md', type: 'blob', sha: c }] } },
    { method: 'POST', path: '/repos/student/demo/git/trees', result: { sha: c } },
    { method: 'POST', path: '/repos/student/demo/git/commits', result: { sha: d } },
    { method: 'POST', path: '/repos/student/demo/git/refs', result: { ref: `refs/heads/${branch}` }, status: 201 },
  ]);
  expect(await publisher.connect('session-a', 'github_pat_test_token_1234567890')).toEqual({ id: 7, login: 'student' });
  expect(publisher.connection('session-b')).toBeNull();
  expect(await publisher.repositories('session-a')).toEqual([{ fullName: 'student/demo', defaultBranch: 'main' }]);
  const result = await publisher.publish('session-a', 'room-123', 'student/demo', projectId, snapshot(), a, 'Initial project', () => {});
  expect(result).toMatchObject({ repository: 'student/demo', branch, sha: d });
  expect(calls.find(call => call.path.endsWith('/git/trees') && call.method === 'POST')?.body).toEqual({ base_tree: b, tree: [{ path: 'app/index.js', mode: '100644', type: 'blob', content: 'console.log("hello");' }] });
  expect(calls.find(call => call.path.endsWith('/git/commits') && call.method === 'POST')?.body).toMatchObject({ parents: [a], tree: c });
  expect(calls.at(-1)?.body).toEqual({ ref: `refs/heads/${branch}`, sha: d });
  expect(steps).toHaveLength(0);
  publisher.disconnect('session-a'); expect(publisher.connection('session-a')).toBeNull();
});

it('updates its branch without force and removes deleted project files', async () => {
  const branch = 'coderoom/room-123-' + (await import('node:crypto')).createHash('sha256').update(projectId).digest('hex').slice(0, 12);
  const marker = `Initial\n\nCodeRoom-Workspace: room-123\nCodeRoom-Project: ${projectId}\nCodeRoom-Prefix: app`;
  const { publisher, calls } = mock([
    { method: 'GET', path: '/user', result: { id: 7, login: 'student' } },
    { method: 'GET', path: '/repos/student/demo', result: repo },
    { method: 'GET', path: `/repos/student/demo/git/ref/heads/${branch}`, result: { object: { sha: a } } },
    { method: 'GET', path: `/repos/student/demo/git/commits/${a}`, result: commit(b, marker) },
    { method: 'GET', path: `/repos/student/demo/git/trees/${b}`, result: { tree: [{ path: 'app', type: 'tree', sha: c }] } },
    { method: 'GET', path: `/repos/student/demo/git/trees/${c}?recursive=1`, result: { tree: [{ path: 'index.js', type: 'blob', mode: '100644', sha: d }, { path: 'old.js', type: 'blob', mode: '100644', sha: d }] } },
    { method: 'POST', path: '/repos/student/demo/git/trees', result: { sha: c } },
    { method: 'POST', path: '/repos/student/demo/git/commits', result: { sha: d } },
    { method: 'PATCH', path: `/repos/student/demo/git/refs/heads/${branch}`, result: { object: { sha: d } } },
  ]);
  await publisher.connect('session-a', 'github_pat_test_token_1234567890');
  await publisher.publish('session-a', 'room-123', 'student/demo', projectId, snapshot('changed'), a, 'Change project', () => {});
  expect(calls.find(call => call.path.endsWith('/git/trees') && call.method === 'POST')?.body.tree).toEqual([
    { path: 'app/old.js', mode: '100644', type: 'blob', sha: null },
    { path: 'app/index.js', mode: '100644', type: 'blob', content: 'changed' },
  ]);
  expect(calls.at(-1)?.body).toEqual({ sha: d, force: false });
});

it('rejects secret files and an existing destination before changing GitHub', async () => {
  const branch = 'coderoom/room-123-' + (await import('node:crypto')).createHash('sha256').update(projectId).digest('hex').slice(0, 12);
  const { publisher, calls } = mock([
    { method: 'GET', path: '/user', result: { id: 7, login: 'student' } },
    { method: 'GET', path: '/repos/student/demo', result: repo },
    { method: 'GET', path: `/repos/student/demo/git/ref/heads/${branch}`, result: {}, status: 404 },
    { method: 'GET', path: '/repos/student/demo/git/ref/heads/main', result: { object: { sha: a } } },
    { method: 'GET', path: `/repos/student/demo/git/commits/${a}`, result: commit(b) },
    { method: 'GET', path: `/repos/student/demo/git/trees/${b}`, result: { tree: [{ path: 'app', type: 'tree', sha: c }] } },
  ]);
  await publisher.connect('session-a', 'github_pat_test_token_1234567890');
  const secret = snapshot(); secret.entries[1].name = '.env';
  await expect(publisher.publish('session-a', 'room-123', 'student/demo', projectId, secret, a, 'Initial', () => {})).rejects.toThrow('Remove .git');
  await expect(publisher.publish('session-a', 'room-123', 'student/demo', projectId, snapshot(), a, 'Initial', () => {})).rejects.toThrow('already exists');
  expect(calls.some(call => call.method === 'POST')).toBe(false);
});

it('returns the same published commit after an uncertain response and stops on revoked access', async () => {
  const branch = 'coderoom/room-123-' + (await import('node:crypto')).createHash('sha256').update(projectId).digest('hex').slice(0, 12);
  const marker = `Initial\n\nCodeRoom-Workspace: room-123\nCodeRoom-Project: ${projectId}\nCodeRoom-Prefix: app\nCodeRoom-Local-Commit: ${a}`;
  const { publisher, calls } = mock([
    { method: 'GET', path: '/user', result: { id: 7, login: 'student' } },
    { method: 'GET', path: '/repos/student/demo', result: repo },
    { method: 'GET', path: `/repos/student/demo/git/ref/heads/${branch}`, result: { object: { sha: b } } },
    { method: 'GET', path: `/repos/student/demo/git/commits/${b}`, result: commit(c, marker) },
  ]);
  await publisher.connect('session-a', 'github_pat_test_token_1234567890');
  expect((await publisher.publish('session-a', 'room-123', 'student/demo', projectId, snapshot(), a, 'Initial', () => {})).sha).toBe(b);
  expect(calls.some(call => call.method === 'POST')).toBe(false);
  let checks = 0;
  await expect(publisher.publish('session-a', 'room-123', 'student/demo', projectId, snapshot(), a, 'Initial', () => { if (++checks > 0) throw new Error('revoked'); })).rejects.toThrow('revoked');
  expect(calls.some(call => call.method === 'POST')).toBe(false);
});
