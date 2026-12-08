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
  await page.route(`**/api/workspaces/${room}/chatgpt**`, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/models')) return route.fulfill({ json: { models: [{ slug: 'gpt-test', name: 'Test model' }] } });
    if (path.endsWith('/ask')) { payload = route.request().postDataJSON(); return route.fulfill({ json: { summary: 'Created helper', proposal: { id: 'test', path: 'helper.ts' } } }); }
    return route.fulfill({ json: { connected: true, email: 'user@example.test' } });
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
  expect(payload).toMatchObject({ fileId: 'main', model: 'gpt-test', prompt: 'Add a helper function', newFileName: 'helper.ts' });
});
