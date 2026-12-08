import { test, expect } from '@playwright/test';

const api = 'http://127.0.0.1:23136', headers = { Origin: 'http://127.0.0.1:5176' };

test('a user connects an external agent, reviews its proposed edit, and revokes access', async ({ page, context }) => {
  const registered = await context.request.post(`${api}/api/auth/register`, { headers, data: { email: `agent-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` } });
  expect(registered.status()).toBe(200);
  const created = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false }], contents: { main: 'hello\n' } } });
  expect(created.status()).toBe(201);
  const room = (await created.json()).room as string;
  await page.goto(`/?room=${room}`);
  await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await page.getByRole('button', { name: 'AI agents', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AI agents' });
  await dialog.getByText('Advanced: connect Codex or Claude Code on this computer').click();
  await dialog.getByRole('button', { name: 'Create connection' }).click();
  const command = await dialog.getByLabel('Codex setup command').textContent();
  const token = /CODEROOM_AGENT_TOKEN='([\w-]{43})'/.exec(command ?? '')?.[1];
  expect(token).toBeTruthy();
  const mcp = async (id: number, method: string, params: object) => {
    const response = await context.request.post(`${api}/mcp/${room}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' }, data: { jsonrpc: '2.0', id, method, params } });
    return { status: response.status(), body: await response.json() };
  };
  expect((await mcp(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).status).toBe(200);
  const read = await mcp(2, 'tools/call', { name: 'read_file', arguments: { fileId: 'main' } });
  const file = JSON.parse(read.body.result.content[0].text);
  const proposed = await mcp(3, 'tools/call', { name: 'propose_file_edit', arguments: { fileId: 'main', baseHash: file.hash, text: 'hello from agent\n' } });
  expect(proposed.status).toBe(200);
  await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('hello\n');
  const proposal = dialog.getByRole('region', { name: 'AI proposal for main.ts' });
  await expect(proposal).toBeVisible({ timeout: 10000 });
  await expect(proposal.getByText('hello from agent')).toBeVisible();
  await proposal.getByRole('button', { name: 'Approve edit' }).click();
  await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('hello from agent\n');
  const tree = JSON.parse((await mcp(4, 'tools/call', { name: 'list_workspace', arguments: {} })).body.result.content[0].text);
  expect((await mcp(5, 'tools/call', { name: 'propose_new_entry', arguments: { expectedVersion: tree.version, parentId: null, name: 'agent-notes.md', kind: 'file', text: '# Created by agent\n' } })).status).toBe(200);
  const creation = dialog.getByRole('region', { name: 'AI proposal for agent-notes.md' });
  await expect(creation).toBeVisible({ timeout: 10000 });
  await creation.getByRole('button', { name: 'Approve creation' }).click();
  await expect(page.getByRole('button', { name: 'Open agent-notes.md', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Disconnect agent' }).click();
  await dialog.getByRole('button', { name: 'Close AI agents' }).click();
  await page.getByRole('button', { name: 'Open agent-notes.md', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('# Created by agent\n');
  expect((await mcp(6, 'tools/list', {})).status).toBe(401);
});
