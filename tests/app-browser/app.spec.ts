import { test, expect, type BrowserContext } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { initialTree } from '../../src/workspace/files';
import { planProjectImport } from '../../src/workspace/import';
import { projectTemplate } from '../../src/workspace/project-templates';

const api = 'http://127.0.0.1:23147', headers = { Origin: 'http://127.0.0.1:5187' };
async function register(context: BrowserContext) {
  const email = `app-${crypto.randomUUID()}@example.test`;
  const response = await context.request.post(`${api}/api/auth/register`, { headers, data: { email, password: `Test-only-${crypto.randomUUID()}` } });
  expect(response.status()).toBe(200); return (await response.json()).user;
}
async function createProjectFile(page: import('@playwright/test').Page, name: string, parent: string) {
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByRole('textbox', { name: 'Entry name' }).fill(name);
  await page.getByLabel('Parent folder').selectOption({ label: parent });
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Entry name' })).toHaveCount(0);
}
async function waitForPackageApp(context: BrowserContext, base: string, label: string) {
  let app: { status: string; url?: string; error?: string; generation?: string } = { status: 'starting' };
  await expect.poll(async () => {
    app = (await (await context.request.get(`${base}/app`, { headers })).json()).app;
    return app.status === 'ready' || app.status === 'failed';
  }, { timeout: 90000 }).toBe(true);
  if (app.status !== 'ready') {
    const logs = (await (await context.request.get(`${base}/app/logs`, { headers })).json()).logs;
    let mount = '';
    try {
      const name = `coderoom-env-${app.generation}`;
      const details = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .Mounts}}', name], { encoding: 'utf8' }));
      mount = JSON.stringify(details.map((item: { Type: string; Destination: string; Name?: string }) => ({ type: item.Type, destination: item.Destination, name: item.Name })));
      mount += '; files=' + execFileSync('docker', ['exec', name, 'node', '-e', "const fs=require('node:fs');for(const p of ['/workspace/node_modules','/workspace/node_modules/is-number']){try{console.log(p,fs.readdirSync(p).slice(0,12))}catch(e){console.log(p,e.message)}}"], { encoding: 'utf8' });
    } catch (error) { mount += `; inspection failed: ${error}`; }
    throw new Error(`${label} package app: ${JSON.stringify(app)}; mounts: ${mount}; logs: ${logs}`);
  }
  return app;
}

for (const kind of ['react', 'node'] as const) test(`Run project prepares and previews a ${kind} starter in one action`, async ({ browser }) => {
  const owner = await browser.newContext(); let room = '', generation = '';
  try {
    await register(owner);
    const folder = `${kind}-one-click`;
    const project = planProjectImport(initialTree(), { main: '' }, projectTemplate(kind), folder);
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: project.tree.entries, contents: project.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const base = `${api}/api/workspaces/${room}`;
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await expect(dialog.getByTestId('environment-status')).toHaveText('stopped');
    await expect(dialog.getByRole('combobox', { name: 'App project folder' })).toHaveValue(project.folderId);
    await dialog.getByRole('button', { name: 'Run project', exact: true }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 60000 });
    generation = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment.generation;
    await expect(dialog.getByText('App: ready')).toBeVisible({ timeout: 45000 });
    await expect(dialog.getByRole('combobox', { name: 'Environment runtime' })).toHaveValue(kind);
    const title = kind === 'react' ? 'React app preview' : 'Node app preview';
    const heading = kind === 'react' ? 'Hello from CodeRoom!' : 'Hello from CodeRoom Node!';
    await expect(dialog.frameLocator(`iframe[title="${title}"]`).getByRole('heading', { name: heading })).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByRole('combobox', { name: 'Project to check' })).toHaveValue(project.folderId);
    await dialog.getByRole('button', { name: 'Check project', exact: true }).click();
    await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0', { timeout: 20000 });
    await expect(dialog.locator('.command-output code')).toContainText(kind === 'react' ? 'tsc --noEmit' : 'node --check');
    const audit = (await (await owner.request.get(`${base}/audit`, { headers })).json()).events;
    expect(audit.map((event: { action: string }) => event.action)).toEqual(expect.arrayContaining(['workspace.created', 'environment.start_requested', 'app.start_requested', 'command.start_requested']));
    expect(JSON.stringify(audit)).not.toContain('tsc --noEmit');
  } finally {
    if (room && generation) try { await owner.request.post(`${api}/api/workspaces/${room}/environment/stop`, { headers, data: { generation, requestId: crypto.randomUUID() } }); } catch { /* The test service also cleans up. */ }
    await owner.close();
  }
});

test('Check project reports a React type error even when its preview renders', async ({ browser }) => {
  const owner = await browser.newContext(); let room = '', generation = '';
  try {
    await register(owner);
    const files = projectTemplate('react').map(item => item.path === 'src/App.tsx' ? { ...item, text: 'export default function App() { const answer: number = "wrong"; return <h1>{answer}</h1>; }\n' } : item);
    const project = planProjectImport(initialTree(), { main: '' }, files, "react's-check");
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: project.tree.entries, contents: project.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await dialog.getByRole('button', { name: 'Run project', exact: true }).click();
    await expect(dialog.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'wrong' })).toBeVisible({ timeout: 60000 });
    generation = (await (await owner.request.get(`${api}/api/workspaces/${room}/environment`, { headers })).json()).environment.generation;
    await dialog.getByRole('button', { name: 'Check project', exact: true }).click();
    await expect(dialog.getByTestId('command-status')).toContainText('failed · Exit', { timeout: 20000 });
    await expect(dialog.getByLabel('Command standard output', { exact: true })).toContainText('TS2322');
    await expect(dialog.locator('.command-output code')).toContainText("react'\\''s-check");
    const diagnostic = dialog.getByRole('button', { name: /Open diagnostic src\/App\.tsx:\d+:\d+ TS2322/ });
    await expect(diagnostic).toBeVisible();
    await diagnostic.click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('tab', { name: "react's-check/src/App.tsx" })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('textbox', { name: 'Code editor', exact: true })).toHaveValue(/const answer: number = "wrong"/);
    expect(await page.getByRole('textbox', { name: 'Code editor', exact: true }).evaluate((input: HTMLTextAreaElement) => input.selectionStart)).toBeGreaterThan(0);
  } finally {
    if (room && generation) try { await owner.request.post(`${api}/api/workspaces/${room}/environment/stop`, { headers, data: { generation, requestId: crypto.randomUUID() } }); } catch { /* Test service cleans up. */ }
    await owner.close();
  }
});

test('Check project opens a Node syntax error in its source file', async ({ browser }) => {
  const owner = await browser.newContext(); let room = '', generation = '';
  try {
    await register(owner);
    const files = projectTemplate('node').map(item => item.path === 'src/server.js' ? { ...item, text: 'const broken = ;\n' } : item);
    const project = planProjectImport(initialTree(), { main: '' }, files, 'node-syntax-check');
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: project.tree.entries, contents: project.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await dialog.getByRole('button', { name: 'Run project', exact: true }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 60000 });
    generation = (await (await owner.request.get(`${api}/api/workspaces/${room}/environment`, { headers })).json()).environment.generation;
    await expect(dialog.getByText('App: failed')).toBeVisible({ timeout: 45000 });
    await dialog.getByRole('button', { name: 'Check project', exact: true }).click();
    await expect(dialog.getByTestId('command-status')).toContainText('failed · Exit', { timeout: 20000 });
    const diagnostic = dialog.getByRole('button', { name: /Open diagnostic src\/server\.js:1:\d+ SyntaxError/ });
    await expect(diagnostic).toBeVisible();
    await diagnostic.click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('tab', { name: 'node-syntax-check/src/server.js' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('textbox', { name: 'Code editor', exact: true })).toHaveValue('const broken = ;\n');
  } finally {
    if (room && generation) try { await owner.request.post(`${api}/api/workspaces/${room}/environment/stop`, { headers, data: { generation, requestId: crypto.randomUUID() } }); } catch { /* Test service cleans up. */ }
    await owner.close();
  }
});

test('Run project switches React and Node previews without interrupting an active command', async ({ browser }) => {
  const owner = await browser.newContext(); let room = '';
  try {
    await register(owner);
    const react = planProjectImport(initialTree(), { main: '' }, projectTemplate('react'), 'switch-react');
    const node = planProjectImport(react.tree, react.contents, projectTemplate('node'), 'switch-node');
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: node.tree.entries, contents: node.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const base = `${api}/api/workspaces/${room}`;
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    const picker = dialog.getByRole('combobox', { name: 'App project folder' });
    await picker.selectOption(react.folderId);
    await dialog.getByRole('button', { name: 'Run project', exact: true }).click();
    await expect(dialog.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'Hello from CodeRoom!' })).toBeVisible({ timeout: 60000 });
    const first = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment.generation;
    await picker.selectOption(node.folderId);
    await dialog.getByRole('button', { name: 'Run project', exact: true }).click();
    await expect.poll(async () => {
      const environment = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment;
      return environment.status === 'ready' && environment.runtime === 'node' && environment.generation !== first;
    }, { timeout: 60000 }).toBe(true);
    await expect(dialog.frameLocator('iframe[title="Node app preview"]').getByRole('heading', { name: 'Hello from CodeRoom Node!' })).toBeVisible({ timeout: 45000 });
    const second = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment.generation;
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('sleep 4');
    await dialog.getByRole('button', { name: 'Run command', exact: true }).click();
    await expect.poll(async () => (await (await owner.request.get(`${base}/commands`, { headers })).json()).command?.status, { timeout: 5000 }).toMatch(/preparing|running/);
    await picker.selectOption(react.folderId);
    await dialog.getByRole('button', { name: 'Run project', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Finish the active workspace command before switching projects.');
    expect((await (await owner.request.get(`${base}/environment`, { headers })).json()).environment.generation).toBe(second);
    await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0', { timeout: 15000 });
    await dialog.getByRole('button', { name: 'Run project', exact: true }).click();
    await expect.poll(async () => {
      const environment = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment;
      return environment.status === 'ready' && environment.runtime === 'react' && environment.generation !== second;
    }, { timeout: 60000 }).toBe(true);
    await expect(dialog.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'Hello from CodeRoom!' })).toBeVisible({ timeout: 45000 });
  } finally {
    if (room) try {
      const base = `${api}/api/workspaces/${room}`;
      const current = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment;
      if (current?.status === 'ready') await owner.request.post(`${base}/environment/stop`, { headers, data: { generation: current.generation, requestId: crypto.randomUUID() } });
    } catch { /* The isolated test service also cleans up. */ }
    await owner.close();
  }
});

test('owner runs a React starter and members see an isolated preview until access is removed', async ({ browser }) => {
  const owner = await browser.newContext(), member = await browser.newContext(), outsider = await browser.newContext(), anonymous = await browser.newContext();
  let room = '', generation = '';
  try {
    await register(owner); const teammate = await register(member); await register(outsider);
    const project = planProjectImport(initialTree(), { main: '' }, projectTemplate('react'), 'react-demo');
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: project.tree.entries, contents: project.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const base = `${api}/api/workspaces/${room}`;
    expect((await owner.request.post(`${base}/members`, { headers, data: { email: teammate.email } })).status()).toBe(200);
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await dialog.getByRole('combobox', { name: 'Environment runtime' }).selectOption('react');
    await dialog.getByRole('button', { name: 'Start environment' }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 30000 });
    generation = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment.generation;
    await dialog.getByRole('button', { name: 'Run React app' }).click();
    await expect(dialog.getByText('App: ready')).toBeVisible({ timeout: 30000 });
    const preview = dialog.frameLocator('iframe[title="React app preview"]');
    await expect(preview.getByRole('heading', { name: 'Hello from CodeRoom!' })).toBeVisible({ timeout: 15000 });
    const previewUrl = await dialog.getByRole('link', { name: 'Open protected preview' }).getAttribute('href');
    expect(previewUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect((await owner.request.get(previewUrl!)).status()).toBe(200);
    expect((await owner.request.get(`${base}/app`, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
    expect((await owner.request.post(`${base}/app/start`, { headers, data: { generation, projectId: crypto.randomUUID() } })).status()).toBe(400);
    expect((await owner.request.post(previewUrl!)).status()).toBe(405);
    expect((await member.request.get(previewUrl!)).status()).toBe(200);
    expect((await outsider.request.get(previewUrl!)).status()).toBe(404);
    expect((await anonymous.request.get(previewUrl!)).status()).toBe(401);
    const peer = await member.newPage(); await peer.goto(`/?room=${room}`); await peer.getByRole('button', { name: 'Runtime' }).click();
    await expect(peer.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'Hello from CodeRoom!' })).toBeVisible({ timeout: 15000 });
    await dialog.getByRole('button', { name: 'Close runtime' }).click();
    await page.getByRole('button', { name: 'Folder react-demo', exact: true }).click();
    await page.getByRole('button', { name: 'Folder react-demo/src', exact: true }).click();
    await page.getByRole('button', { name: 'Open react-demo/src/App.tsx', exact: true }).click();
    await page.getByRole('textbox', { name: 'Code editor', exact: true }).fill(projectTemplate('react').find(item => item.path === 'src/App.tsx')!.text.replace('Hello from CodeRoom!', 'Live collaborative edit!'));
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    await expect(dialog.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'Live collaborative edit!' })).toBeVisible({ timeout: 30000 });
    await expect(peer.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'Live collaborative edit!' })).toBeVisible({ timeout: 30000 });
    await dialog.getByRole('button', { name: 'Close runtime' }).click();
    await createProjectFile(page, 'NewMessage.tsx', 'react-demo/src');
    await page.getByRole('button', { name: 'Open react-demo/src/NewMessage.tsx', exact: true }).click();
    await page.getByRole('textbox', { name: 'Code editor', exact: true }).fill('export default function NewMessage() { return <h1>New shared component!</h1>; }\n');
    await page.getByRole('button', { name: 'Open react-demo/src/App.tsx', exact: true }).click();
    await page.getByRole('textbox', { name: 'Code editor', exact: true }).fill('import NewMessage from "./NewMessage";\nexport default function App() { return <NewMessage />; }\n');
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    await expect(dialog.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'New shared component!' })).toBeVisible({ timeout: 30000 });
    await expect(peer.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'New shared component!' })).toBeVisible({ timeout: 30000 });
    expect((await (await owner.request.get(`${base}/environment`, { headers })).json()).environment.generation).toBe(generation);
    expect((await member.request.post(`${base}/app/start`, { headers, data: { generation, projectId: project.folderId } })).status()).toBe(404);
    expect((await owner.request.post(`${base}/members/remove`, { headers, data: { userId: teammate.id } })).status()).toBe(200);
    expect((await member.request.get(previewUrl!)).status()).toBe(404);
    await expect(peer.locator('iframe[title="React app preview"]')).toHaveCount(0, { timeout: 5000 });
    expect((await owner.request.get(previewUrl!)).status()).toBe(200);
    await dialog.getByRole('button', { name: 'Stop environment' }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('stopped', { timeout: 15000 });
    expect((await owner.request.get(previewUrl!)).status()).toBe(410);
  } finally {
    if (room && generation) {
      const base = `${api}/api/workspaces/${room}`;
      try {
        const state = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment;
        if (state?.status === 'ready') await owner.request.post(`${base}/environment/stop`, { headers, data: { generation: state.generation, requestId: crypto.randomUUID() } });
      } catch { /* The isolated test service also cleans up on shutdown. */ }
    }
    await owner.close(); await member.close(); await outsider.close(); await anonymous.close();
  }
});

test('React CSS hot update preserves component state across saved edits', async ({ browser }) => {
  const owner = await browser.newContext(); let room = '', generation = '';
  try {
    const files = projectTemplate('react').map(item => item.path === 'src/App.tsx' ? { ...item, text: 'import { useState } from "react";\nexport default function App() { const [count, setCount] = useState(0); return <button onClick={() => setCount(count + 1)}>Count {count}</button>; }\n' } : item);
    await register(owner);
    const project = planProjectImport(initialTree(), { main: '' }, files, 'react-hmr');
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: project.tree.entries, contents: project.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await dialog.getByRole('button', { name: 'Run project', exact: true }).click();
    const preview = dialog.frameLocator('iframe[title="React app preview"]');
    const counter = preview.getByRole('button', { name: 'Count 0' });
    await expect(counter).toBeVisible({ timeout: 60000 });
    generation = (await (await owner.request.get(`${api}/api/workspaces/${room}/environment`, { headers })).json()).environment.generation;
    await counter.click();
    await expect(preview.getByRole('button', { name: 'Count 1' })).toBeVisible();
    const editor = await owner.newPage(); await editor.goto(`/?room=${room}`);
    await editor.getByRole('button', { name: 'Folder react-hmr', exact: true }).click();
    await editor.getByRole('button', { name: 'Folder react-hmr/src', exact: true }).click();
    await editor.getByRole('button', { name: 'Open react-hmr/src/style.css', exact: true }).click();
    const source = projectTemplate('react').find(item => item.path === 'src/style.css')!.text;
    await editor.getByRole('textbox', { name: 'Code editor', exact: true }).fill(source.replace('background: #141c2b', 'background: rgb(12, 34, 56)'));
    await expect.poll(() => preview.getByRole('button', { name: 'Count 1' }).evaluate(element => getComputedStyle(element.ownerDocument.documentElement).backgroundColor), { timeout: 30000 }).toBe('rgb(12, 34, 56)');
    await expect(preview.getByRole('button', { name: 'Count 1' })).toBeVisible();
  } finally {
    if (room && generation) try { await owner.request.post(`${api}/api/workspaces/${room}/environment/stop`, { headers, data: { generation, requestId: crypto.randomUUID() } }); } catch { /* Cleanup on service shutdown. */ }
    await owner.close();
  }
});

test('Node project debugger pauses, sets a breakpoint and inspects a value', async ({ browser }) => {
  const owner = await browser.newContext(); let room = '', generation = '';
  try {
    await register(owner);
    const project = planProjectImport(initialTree(), { main: '' }, projectTemplate('node'), 'node-debug');
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: project.tree.entries, contents: project.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await dialog.getByRole('combobox', { name: 'Environment runtime' }).selectOption('node');
    await dialog.getByRole('button', { name: 'Start environment', exact: true }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 60000 });
    generation = (await (await owner.request.get(`${api}/api/workspaces/${room}/environment`, { headers })).json()).environment.generation;
    await dialog.getByRole('button', { name: 'Debug Node project' }).click();
    await expect(dialog.getByLabel('Interactive terminal')).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByLabel('Command standard output', { exact: true })).toContainText('Break on start', { timeout: 15000 });
    await dialog.getByLabel('Breakpoint line').fill('3');
    await dialog.getByRole('button', { name: 'Set breakpoint' }).click();
    await dialog.getByLabel('Debugger expression').fill('process.version');
    await dialog.getByRole('button', { name: 'Inspect value' }).click();
    await expect(dialog.getByLabel('Command standard output', { exact: true })).toContainText('v24.', { timeout: 15000 });
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await dialog.getByRole('button', { name: 'Stop command & environment' }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('stopped', { timeout: 20000 });
  } finally {
    if (room && generation) try { await owner.request.post(`${api}/api/workspaces/${room}/environment/stop`, { headers, data: { generation, requestId: crypto.randomUUID() } }); } catch { /* Cleanup on service shutdown. */ }
    await owner.close();
  }
});

test('Node HTTP starter runs from a direct entry script and keeps its preview private', async ({ browser }) => {
  const owner = await browser.newContext(), outsider = await browser.newContext();
  let room = '', generation = '';
  try {
    await register(owner); await register(outsider);
    const project = planProjectImport(initialTree(), { main: '' }, projectTemplate('node'), 'node-demo');
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: project.tree.entries, contents: project.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const base = `${api}/api/workspaces/${room}`;
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await dialog.getByRole('button', { name: 'Start environment' }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 30000 });
    generation = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment.generation;
    await dialog.getByRole('button', { name: 'Run Node app' }).click();
    await expect(dialog.getByText('App: ready')).toBeVisible({ timeout: 30000 });
    await expect(dialog.frameLocator('iframe[title="Node app preview"]').getByRole('heading', { name: 'Hello from CodeRoom Node!' })).toBeVisible();
    const previewUrl = await dialog.getByRole('link', { name: 'Open protected preview' }).getAttribute('href');
    const initialRevision = (await (await owner.request.get(`${base}/app`, { headers })).json()).app.revision;
    expect((await owner.request.get(previewUrl!)).status()).toBe(200);
    expect((await outsider.request.get(previewUrl!)).status()).toBe(404);
    expect((await owner.request.post(`${base}/app/start`, { headers, data: { generation, projectId: crypto.randomUUID() } })).status()).toBe(400);
    await dialog.getByRole('button', { name: 'Close runtime' }).click();
    await page.getByRole('button', { name: 'Folder node-demo', exact: true }).click();
    await page.getByRole('button', { name: 'Folder node-demo/src', exact: true }).click();
    await page.getByRole('button', { name: 'Open node-demo/src/server.js', exact: true }).click();
    const originalServer = projectTemplate('node').find(item => item.path === 'src/server.js')!.text;
    await page.getByRole('textbox', { name: 'Code editor', exact: true }).fill(originalServer.replace('Hello from CodeRoom Node!', 'Live Node edit!'));
    await expect.poll(async () => (await (await owner.request.get(`${base}/app`, { headers })).json()).app.revision, { timeout: 15000 }).not.toBe(initialRevision);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    await expect(dialog.frameLocator('iframe[title="Node app preview"]').getByRole('heading', { name: 'Live Node edit!' })).toBeVisible({ timeout: 30000 });
    await dialog.getByRole('button', { name: 'Close runtime' }).click();
    await createProjectFile(page, 'message.js', 'node-demo/src');
    await page.getByRole('button', { name: 'Open node-demo/src/message.js', exact: true }).click();
    await page.getByRole('textbox', { name: 'Code editor', exact: true }).fill('export const message = "New Node module!";\n');
    await page.getByRole('button', { name: 'Open node-demo/src/server.js', exact: true }).click();
    const withModule = originalServer.replace('import { createServer }', 'import { message } from "./message.js";\nimport { createServer }').replace('Hello from CodeRoom Node!', '${message}').replace('response.end("<!doctype html>', 'response.end(`<!doctype html>').replace('</html>");', '</html>`);');
    await page.getByRole('textbox', { name: 'Code editor', exact: true }).fill(withModule);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    await expect(dialog.frameLocator('iframe[title="Node app preview"]').getByRole('heading', { name: 'New Node module!' })).toBeVisible({ timeout: 30000 });
    await dialog.getByRole('button', { name: 'Close runtime' }).click();
    await page.getByRole('textbox', { name: 'Code editor', exact: true }).fill(originalServer.replace('Hello from CodeRoom Node!', 'Hello from saved edits!'));
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    await dialog.getByRole('button', { name: 'Restart with saved edits' }).click();
    await expect(dialog.frameLocator('iframe[title="Node app preview"]').getByRole('heading', { name: 'Hello from saved edits!' })).toBeVisible({ timeout: 45000 });
    const refreshedUrl = await dialog.getByRole('link', { name: 'Open protected preview' }).getAttribute('href');
    expect(refreshedUrl).not.toBe(previewUrl);
    await dialog.getByRole('button', { name: 'Stop environment' }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('stopped', { timeout: 15000 });
    expect((await owner.request.get(refreshedUrl!)).status()).toBe(410);
  } finally {
    if (room && generation) {
      const base = `${api}/api/workspaces/${room}`;
      try {
        const state = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment;
        if (state?.status === 'ready') await owner.request.post(`${base}/environment/stop`, { headers, data: { generation: state.generation, requestId: crypto.randomUUID() } });
      } catch { /* Service shutdown also removes its isolated container. */ }
    }
    await owner.close(); await outsider.close();
  }
});

test('Node project installs declared npm packages before its offline app starts', async ({ browser }) => {
  test.setTimeout(180000);
  const owner = await browser.newContext(); let room = '', generation = '';
  try {
    await register(owner);
    const files = projectTemplate('node').map(item => {
      if (item.path === 'package.json') return { ...item, text: JSON.stringify({ ...JSON.parse(item.text), dependencies: { 'is-number': '7.0.0' } }) };
      if (item.path === 'src/server.js') return { ...item, text: item.text.replace('import { createServer }', 'import isNumber from "is-number";\nimport { createServer }').replace('Hello from CodeRoom Node!', 'Package loaded: ${isNumber(42)}').replace('response.end("<!doctype html>', 'response.end(`<!doctype html>').replace('</html>");', '</html>`);') };
      return item;
    });
    const project = planProjectImport(initialTree(), { main: '' }, files, 'node-with-package');
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: project.tree.entries, contents: project.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const base = `${api}/api/workspaces/${room}`;
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await dialog.getByRole('button', { name: 'Start environment' }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 60000 });
    generation = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment.generation;
    await dialog.getByRole('button', { name: 'Run Node app' }).click();
    const nodeApp = await waitForPackageApp(owner, base, 'Node');
    try { await expect(dialog.frameLocator('iframe[title="Node app preview"]').getByRole('heading', { name: 'Package loaded: true' })).toBeVisible({ timeout: 30000 }); }
    catch (error) {
      const preview = nodeApp.url ? await owner.request.get(nodeApp.url) : null;
      const logs = (await (await owner.request.get(`${base}/app/logs`, { headers })).json()).logs;
      throw new Error(`Node package preview: status=${preview?.status()} body=${(await preview?.text())?.slice(0, 1000)} logs=${logs}; ${error}`);
    }
  } finally {
    if (room && generation) try { await owner.request.post(`${api}/api/workspaces/${room}/environment/stop`, { headers, data: { generation, requestId: crypto.randomUUID() } }); } catch { /* Service cleanup also stops it. */ }
    await owner.close();
  }
});

test('React project imports an additional declared npm package from its isolated volume', async ({ browser }) => {
  test.setTimeout(180000);
  const owner = await browser.newContext(); let room = '', generation = '';
  try {
    await register(owner);
    const files = projectTemplate('react').map(item => {
      if (item.path === 'package.json') return { ...item, text: JSON.stringify({ ...JSON.parse(item.text), dependencies: { ...JSON.parse(item.text).dependencies, 'is-number': '7.0.0' } }) };
      if (item.path === 'src/App.tsx') return { ...item, text: 'import isNumber from "is-number";\nexport default function App() { return <h1>React package loaded: {String(isNumber(42))}</h1>; }\n' };
      return item;
    });
    const project = planProjectImport(initialTree(), { main: '' }, files, 'react-with-package');
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: project.tree.entries, contents: project.contents } });
    expect(created.status()).toBe(201); room = (await created.json()).room;
    const base = `${api}/api/workspaces/${room}`;
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await dialog.getByRole('combobox', { name: 'Environment runtime' }).selectOption('react');
    await dialog.getByRole('button', { name: 'Start environment' }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 60000 });
    generation = (await (await owner.request.get(`${base}/environment`, { headers })).json()).environment.generation;
    await dialog.getByRole('button', { name: 'Run React app' }).click();
    const reactApp = await waitForPackageApp(owner, base, 'React');
    try { await expect(dialog.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'React package loaded: true' })).toBeVisible({ timeout: 30000 }); }
    catch (error) {
      const preview = reactApp.url ? await owner.request.get(reactApp.url) : null;
      const logs = (await (await owner.request.get(`${base}/app/logs`, { headers })).json()).logs;
      throw new Error(`React package preview: status=${preview?.status()} body=${(await preview?.text())?.slice(0, 1000)} logs=${logs}; ${error}`);
    }
  } finally {
    if (room && generation) try { await owner.request.post(`${api}/api/workspaces/${room}/environment/stop`, { headers, data: { generation, requestId: crypto.randomUUID() } }); } catch { /* Service cleanup also stops it. */ }
    await owner.close();
  }
});
