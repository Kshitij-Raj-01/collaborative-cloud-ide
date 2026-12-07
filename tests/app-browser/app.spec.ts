import { test, expect, type BrowserContext } from '@playwright/test';
import { initialTree } from '../../src/workspace/files';
import { planProjectImport } from '../../src/workspace/import';
import { projectTemplate } from '../../src/workspace/project-templates';

const api = 'http://127.0.0.1:23147', headers = { Origin: 'http://127.0.0.1:5187' };
async function register(context: BrowserContext) {
  const email = `app-${crypto.randomUUID()}@example.test`;
  const response = await context.request.post(`${api}/api/auth/register`, { headers, data: { email, password: `Test-only-${crypto.randomUUID()}` } });
  expect(response.status()).toBe(200); return (await response.json()).user;
}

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
