import { test, expect } from '@playwright/test';

const api = 'http://127.0.0.1:23136';
const headers = { Origin: 'http://127.0.0.1:5176' };

test('selects a new file task and sends the filename with the AI request', async ({ page, context }) => {
  const registered = await context.request.post(`${api}/api/auth/register`, { headers, data: { email: `ai-file-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` } });
  expect(registered.status()).toBe(200);
  const created = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false }], contents: { main: 'export const main = 1;\n' } } });
  expect(created.status()).toBe(201);
  const room = (await created.json()).room as string;
  let payload: Record<string, unknown> | undefined;
  let used = 0;
  await page.route(`**/api/workspaces/${room}/chatgpt**`, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/models')) return route.fulfill({ json: { models: [{ slug: 'gpt-test', name: 'Test model' }] } });
    if (path.endsWith('/ask')) { payload = route.request().postDataJSON(); used++; return route.fulfill({ json: { summary: 'Created helper', proposal: { id: 'test', path: 'helper.ts' } } }); }
    return route.fulfill({ json: { connected: true, email: 'user@example.test', requestLimit: 20, requestsRemaining: 20 - used, resetsAt: null } });
  });
  await page.goto(`/?room=${room}`);
  await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await page.getByRole('button', { name: 'AI agents', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AI agents' });
  await dialog.getByLabel('Task').selectOption('create');
  await dialog.getByLabel('New file name').fill('helper.ts');
  await dialog.getByLabel('What should the new file contain?').fill('Add a helper function');
  await dialog.getByRole('button', { name: 'Ask ChatGPT' }).click();
  await expect(dialog.getByRole('status')).toContainText('Created helper');
  await expect(dialog).toContainText('19 of 20 requests available');
  expect(payload).toMatchObject({ fileId: 'main', model: 'gpt-test', prompt: 'Add a helper function', newFileName: 'helper.ts' });
});

test('shows a read-only explanation without an edit proposal', async ({ page, context }) => {
  const registered = await context.request.post(`${api}/api/auth/register`, { headers, data: { email: `ai-explain-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` } });
  expect(registered.status()).toBe(200);
  const helperId = crypto.randomUUID();
  const created = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false }, { id: helperId, parentId: null, name: 'helper.ts', kind: 'file', deleted: false }], contents: { main: 'export const main = 1;\n', [helperId]: 'export const helper = 2;\n' } } });
  expect(created.status()).toBe(201);
  const room = (await created.json()).room as string;
  let payload: Record<string, unknown> | undefined;
  await page.route(`**/api/workspaces/${room}/chatgpt**`, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/models')) return route.fulfill({ json: { models: [{ slug: 'gpt-test', name: 'Test model' }] } });
    if (path.endsWith('/ask')) { payload = route.request().postDataJSON(); return route.fulfill({ json: { answer: 'This file exports the value 1.', path: 'main.ts' } }); }
    return route.fulfill({ json: { connected: true, email: 'user@example.test' } });
  });
  await page.goto(`/?room=${room}`);
  await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await page.getByRole('button', { name: 'AI agents', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AI agents' });
  await dialog.getByRole('checkbox', { name: 'helper.ts' }).check();
  await dialog.getByLabel('Task').selectOption('explain');
  await dialog.getByLabel('What do you want to understand?').fill('What does this file do?');
  await dialog.getByRole('button', { name: 'Ask ChatGPT' }).click();
  await expect(dialog.getByRole('region', { name: 'ChatGPT explanation' })).toContainText('This file exports the value 1.');
  await expect(dialog.getByText('No edits waiting for review.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('export const main = 1;\n');
  expect(payload).toMatchObject({ fileId: 'main', mode: 'explain', prompt: 'What does this file do?', contextFileIds: [helperId] });
});

test('offers cancellation while a ChatGPT request is running', async ({ page, context }) => {
  const registered = await context.request.post(`${api}/api/auth/register`, { headers, data: { email: `ai-cancel-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` } });
  expect(registered.status()).toBe(200);
  const created = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false }], contents: { main: 'hello\n' } } });
  expect(created.status()).toBe(201);
  const room = (await created.json()).room as string;
  let finish: (() => void) | undefined;
  let running = false;
  await page.route(`**/api/workspaces/${room}/chatgpt**`, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/models')) return route.fulfill({ json: { models: [{ slug: 'gpt-test', name: 'Test model' }] } });
    if (path.endsWith('/ask')) {
      running = true;
      await new Promise<void>(resolve => { finish = resolve; });
      return route.fulfill({ status: 409, json: { error: 'ChatGPT request canceled or timed out.' } });
    }
    if (path.endsWith('/cancel')) { running = false; finish?.(); return route.fulfill({ json: { canceled: true } }); }
    return route.fulfill({ json: { connected: true, email: 'user@example.test', running, requestLimit: 20, requestsRemaining: 19, resetsAt: null } });
  });
  await page.goto(`/?room=${room}`);
  await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await page.getByRole('button', { name: 'AI agents', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AI agents' });
  await dialog.getByLabel('What should ChatGPT change?').fill('Change the greeting');
  await dialog.getByRole('button', { name: 'Ask ChatGPT' }).click();
  await expect.poll(() => running).toBe(true);
  await dialog.getByRole('button', { name: 'Cancel request' }).click();
  await expect(dialog.getByRole('alert')).toContainText('canceled or timed out');
  await expect(dialog.getByRole('button', { name: 'Cancel request' })).toHaveCount(0);
  await expect(dialog.getByText('No edits waiting for review.')).toBeVisible();
});
