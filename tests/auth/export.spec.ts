import { test, expect, type BrowserContext } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
const api = 'http://127.0.0.1:23136'; const headers = { Origin: 'http://127.0.0.1:5176' };
async function register(context: BrowserContext) {
  const response = await context.request.post(`${api}/api/auth/register`, { headers, data: { email: `export-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` } });
  expect(response.status()).toBe(200); return (await response.json()).user;
}

test('members download current server files including unopened and renamed files; outsiders and revoked members cannot export', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext();
  try {
    await register(owner); const person = await register(member); await register(outsider);
    const folder = crypto.randomUUID(), helper = crypto.randomUUID(), gone = crypto.randomUUID();
    const response = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: [
      { id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false },
      { id: folder, parentId: null, name: 'src', kind: 'folder', deleted: false },
      { id: helper, parentId: folder, name: 'unopened.py', kind: 'file', deleted: false },
      { id: gone, parentId: null, name: 'gone.ts', kind: 'file', deleted: false },
    ], contents: { main: 'server main', [helper]: 'print("shared")', [gone]: 'deleted secret' } } });
    expect(response.status()).toBe(201); const room = (await response.json()).room;
    const route = `${api}/api/workspaces/${room}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    expect((await owner.request.post(`${route}/files`, { headers, data: { version: 1, operation: { type: 'rename', id: folder, name: 'lib' } } })).status()).toBe(200);
    expect((await owner.request.post(`${route}/files`, { headers, data: { version: 2, operation: { type: 'delete', id: gone } } })).status()).toBe(200);
    expect((await owner.request.post(`${route}/name`, { headers, data: { version: 0, name: '../../ Robot / Project' } })).status()).toBe(200);
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('textbox', { name: 'Code editor' }).fill('latest shared edit');
    await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    const pending = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download workspace', exact: true }).click();
    const download = await pending; await download.saveAs(testInfo.outputPath('workspace.zip')); expect(download.suggestedFilename()).toBe('coderoom-robot-project.zip');
    const zip = unzipSync(readFileSync((await download.path())!));
    expect(Object.keys(zip).sort()).toEqual(['workspace/', 'workspace/main.ts', 'workspace/lib/', 'workspace/lib/unopened.py'].sort());
    expect(strFromU8(zip['workspace/main.ts'])).toBe('latest shared edit');
    expect(strFromU8(zip['workspace/lib/unopened.py'])).toBe('print("shared")');
    await page.screenshot({ path: testInfo.outputPath('shared-export-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: testInfo.outputPath('shared-export-mobile.png'), fullPage: true });
    await expect(page.getByRole('button', { name: 'Download workspace', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 720 });
    const anonymous = await browser.newContext();
    try { expect((await anonymous.request.get(`${route}/export`, { headers })).status()).toBe(401); } finally { await anonymous.close(); }
    expect((await member.request.get(`${route}/export`, { headers })).status()).toBe(200);
    expect((await outsider.request.get(`${route}/export`, { headers })).status()).toBe(404);
    expect((await owner.request.get(`${route}/export`, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
    expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.id } })).status()).toBe(200);
    expect((await member.request.get(`${route}/export`, { headers })).status()).toBe(404);
    await page.route('**/export', route => route.abort('failed'));
    await page.getByRole('button', { name: 'Download workspace', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Could not reach the export service' }).first()).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('latest shared edit');
  } finally { await owner.close(); await member.close(); await outsider.close(); }
});

test('members download only the selected project; invalid selection and revoked access fail', async ({ browser }) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext();
  try {
    await register(owner); const person = await register(member); await register(outsider);
    const react = crypto.randomUUID(), node = crypto.randomUUID(), component = crypto.randomUUID(), server = crypto.randomUUID(), reactPackage = crypto.randomUUID(), nodePackage = crypto.randomUUID();
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: [
      { id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false },
      { id: react, parentId: null, name: 'react-app', kind: 'folder', deleted: false },
      { id: reactPackage, parentId: react, name: 'package.json', kind: 'file', deleted: false },
      { id: component, parentId: react, name: 'App.tsx', kind: 'file', deleted: false },
      { id: node, parentId: null, name: 'node-app', kind: 'folder', deleted: false },
      { id: nodePackage, parentId: node, name: 'package.json', kind: 'file', deleted: false },
      { id: server, parentId: node, name: 'server.js', kind: 'file', deleted: false },
    ], contents: { main: '', [reactPackage]: '{"name":"react-app"}', [nodePackage]: '{"name":"node-app"}', [component]: 'export default "React";', [server]: 'console.log("Node")' } } });
    expect(created.status()).toBe(201); const room = (await created.json()).room;
    const route = `${api}/api/workspaces/${room}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const page = await member.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await dialog.getByRole('combobox', { name: 'App project folder' }).selectOption(react);
    const pending = page.waitForEvent('download'); await dialog.getByRole('button', { name: 'Download project ZIP' }).click();
    const download = await pending; expect(download.suggestedFilename()).toBe('coderoom-react-app.zip');
    const zip = unzipSync(readFileSync((await download.path())!));
    expect(Object.keys(zip).sort()).toEqual(['react-app/', 'react-app/App.tsx', 'react-app/package.json'].sort());
    expect(strFromU8(zip['react-app/App.tsx'])).toBe('export default "React";');
    const selected = `${route}/export?projectId=${encodeURIComponent(react)}`;
    expect((await member.request.get(`${route}/export?projectId=${component}`, { headers })).status()).toBe(400);
    expect((await outsider.request.get(selected, { headers })).status()).toBe(404);
    expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.id } })).status()).toBe(200);
    expect((await member.request.get(selected, { headers })).status()).toBe(404);
  } finally { await owner.close(); await member.close(); await outsider.close(); }
});
