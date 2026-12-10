import { test, expect, type BrowserContext } from '@playwright/test';
const api = 'http://127.0.0.1:23136';
const headers = { Origin: 'http://127.0.0.1:5176' };
const fresh = () => ({ email: `test-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` });
async function account(context: BrowserContext) {
  const credentials = fresh();
  const response = await context.request.post(`${api}/api/auth/register`, { headers, data: credentials });
  expect(response.status()).toBe(200);
  return { ...credentials, user: (await response.json()).user };
}
async function makeRoom(context: BrowserContext, text = 'private code') {
  const response = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false }], contents: { main: text } } });
  expect(response.status()).toBe(201); return (await response.json()).room as string;
}

test('control API rejects an alternate Host and sends no-store security headers', async ({ request }) => {
  const normal = await request.get(`${api}/api/auth/me`, { headers });
  expect(normal.status()).toBe(200);
  expect(normal.headers()['cache-control']).toBe('no-store');
  expect(normal.headers()['x-content-type-options']).toBe('nosniff');
  expect(normal.headers()['referrer-policy']).toBe('no-referrer');
  const rebound = await request.get(`${api}/api/auth/me`, { headers: { ...headers, Host: 'attacker.example' } });
  expect(rebound.status()).toBe(403);
  const callback = await request.get(`${api}/api/github/oauth/callback?state=invalid`, { headers: { Host: 'attacker.example' } });
  expect(callback.status()).toBe(403);
});

test('registration, sign-out and sign-in preserve the browser draft and use an HttpOnly session', async ({ page, context }, testInfo) => {
  const credentials = fresh();
  await page.addInitScript(() => localStorage.setItem('coderoom.local.main.v1', JSON.stringify({ text: 'legacy browser draft' })));
  await page.goto('/');
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('account-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('account-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  if (await page.getByRole('button', { name: 'Create an account', exact: true }).isVisible()) await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Display name', { exact: true }).fill('Test Developer');
  await page.getByLabel('Email', { exact: true }).fill(credentials.email);
  await page.getByLabel('Password', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await expect(editor).toHaveValue('legacy browser draft'); await editor.fill('my local draft');
  const cookie = (await context.cookies(api)).find(item => item.name === 'coderoom_session')!;
  expect(cookie.httpOnly).toBe(true); expect(cookie.sameSite).toBe('Strict');
  expect(await page.evaluate(() => document.cookie)).not.toContain('coderoom_session');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill(credentials.email);
  await page.getByLabel('Password', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(editor).toHaveValue('my local draft');
  await page.getByRole('button', { name: 'Share this workspace', exact: true }).click();
  await expect(page).toHaveURL(/\?room=/);
  await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await expect(editor).toHaveValue('my local draft');
});

test('outsiders cannot list, read, rename or synchronize another account’s workspace', async ({ browser }) => {
  const owner = await browser.newContext(); const outsider = await browser.newContext(); const anonymous = await browser.newContext();
  try {
    await account(owner); await account(outsider); const room = await makeRoom(owner, 'owner secret');
    expect((await anonymous.request.get(`${api}/api/workspaces`, { headers })).status()).toBe(401);
    expect((await anonymous.request.get(`${api}/api/workspaces`, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
    const list = await (await outsider.request.get(`${api}/api/workspaces`, { headers })).json();
    expect(list.workspaces.some((item: { room: string }) => item.room === room)).toBe(false);
    expect((await outsider.request.get(`${api}/api/workspaces/${room}/files`, { headers })).status()).toBe(404);
    expect((await outsider.request.post(`${api}/api/workspaces/${room}/name`, { headers, data: { version: 0, name: 'stolen' } })).status()).toBe(404);
    const denied = await outsider.newPage(); await denied.goto(`/?room=${room}`);
    await expect(denied.getByRole('textbox', { name: 'Code editor' })).toBeEmpty();
    await expect(denied.getByRole('textbox', { name: 'Code editor' })).not.toBeEditable();
    await expect(denied.getByTestId('connection-status')).toContainText('rejected');
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('owner secret');
  } finally { await owner.close(); await outsider.close(); await anonymous.close(); }
});

test('owners add collaborators and removal cuts off established editing connections', async ({ browser }, testInfo) => {
  test.setTimeout(60000);
  const owner = await browser.newContext(); const collaborator = await browser.newContext();
  try {
    await account(owner); const person = await account(collaborator); const room = await makeRoom(owner);
    const a = await owner.newPage(); await a.goto(`/?room=${room}`);
    await expect(a.getByTestId('connection-status')).toHaveText('Synced to local server');
    await a.getByRole('button', { name: 'Manage access', exact: true }).click();
    const dialog = a.getByRole('dialog', { name: 'Workspace access' });
    await dialog.getByRole('textbox', { name: 'Collaborator email' }).fill(person.email);
    await dialog.getByRole('button', { name: 'Add collaborator', exact: true }).click();
    await expect(dialog.getByRole('button', { name: `Remove ${person.email}`, exact: true })).toBeVisible();
    const activityResponse = await owner.request.get(`${api}/api/workspaces/${room}/audit`, { headers });
    expect(activityResponse.status()).toBe(200);
    expect(activityResponse.headers()['cache-control']).toBe('no-store');
    expect((await activityResponse.json()).events.map((event: { action: string }) => event.action)).toEqual(['member.added', 'workspace.created']);
    expect((await collaborator.request.get(`${api}/api/workspaces/${room}/audit`, { headers })).status()).toBe(404);
    await dialog.getByRole('button', { name: 'Activity', exact: true }).click();
    await expect(dialog.getByRole('region', { name: 'Management activity' }).getByText('member added', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Members', exact: true }).click();
    await a.screenshot({ path: testInfo.outputPath('workspace-access.png'), fullPage: true });
    await a.setViewportSize({ width: 390, height: 844 });
    await a.screenshot({ path: testInfo.outputPath('workspace-access-mobile.png'), fullPage: true });
    expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await a.setViewportSize({ width: 1280, height: 720 });
    const b = await collaborator.newPage(); await b.goto(`/?room=${room}`);
    await expect(b.getByTestId('connection-status')).toHaveText('Synced to local server');
    await b.getByRole('textbox', { name: 'Code editor' }).fill('collaborator edit');
    await expect(a.getByRole('textbox', { name: 'Code editor' })).toHaveValue('collaborator edit');
    await dialog.getByRole('button', { name: 'Close access' }).click();
    await a.getByRole('button', { name: 'Show explorer' }).click();
    // Creating a starter is one durable tree+document update visible to both peers.
    await a.getByRole('button', { name: 'New project', exact: true }).click();
    const projectDialog = a.getByRole('dialog', { name: 'New project', exact: true });
    await projectDialog.getByRole('textbox', { name: 'Project folder' }).fill('team-react');
    await projectDialog.getByRole('button', { name: 'Create project' }).click();
    await expect(projectDialog).not.toBeVisible();
    await expect(a.getByRole('textbox', { name: 'Code editor' })).toHaveValue('collaborator edit');
    await expect(b.getByRole('button', { name: 'Folder team-react', exact: true })).toBeVisible();
    await b.getByRole('button', { name: 'Folder team-react', exact: true }).click();
    await b.getByRole('button', { name: 'Folder team-react/src', exact: true }).click();
    await b.getByRole('button', { name: 'Open team-react/src/App.tsx', exact: true }).click();
    await expect(b.getByRole('textbox', { name: 'Code editor' })).toHaveValue(/Hello from CodeRoom!/);
    const projectRoute = `${api}/api/workspaces/${room}/projects`;
    const tree = await (await owner.request.get(`${api}/api/workspaces/${room}/files`, { headers })).json();
    expect((await owner.request.post(projectRoute, { headers, data: { version: tree.version, kind: 'react', folder: 'team-react' } })).status()).toBe(400);
    expect((await owner.request.post(projectRoute, { headers, data: { version: tree.version - 1, kind: 'node', folder: 'stale' } })).status()).toBe(409);
    const anonymous = await browser.newContext();
    try { expect((await anonymous.request.post(projectRoute, { headers, data: { version: tree.version, kind: 'node', folder: 'stolen' } })).status()).toBe(401); }
    finally { await anonymous.close(); }
    await b.getByRole('button', { name: 'New project', exact: true }).click();
    const memberProjectDialog = b.getByRole('dialog', { name: 'New project', exact: true });
    await memberProjectDialog.getByRole('combobox', { name: 'Project type' }).selectOption('node');
    await memberProjectDialog.getByRole('textbox', { name: 'Project folder' }).fill('team-node');
    await memberProjectDialog.getByRole('button', { name: 'Create project' }).click();
    await expect(memberProjectDialog).not.toBeVisible();
    await expect(a.getByRole('button', { name: 'Folder team-node', exact: true })).toBeVisible();
    await a.reload();
    await expect(a.getByRole('button', { name: 'Folder team-react', exact: true })).toBeVisible();
    await expect(a.getByRole('button', { name: 'Folder team-node', exact: true })).toBeVisible();
    expect((await collaborator.request.post(`${api}/api/workspaces/${room}/name`, { headers, data: { version: 0, name: 'not owner' } })).status()).toBe(404);
    expect((await collaborator.request.post(`${api}/api/workspaces/${room}/members/remove`, { headers, data: { userId: person.user.id } })).status()).toBe(404);
    await b.getByRole('button', { name: 'Quick open file', exact: true }).click();
    await expect(b.getByRole('dialog', { name: 'Quick open file' }).getByRole('option').filter({ hasText: 'main.ts' }).first()).toContainText('main.ts');
    await a.getByRole('button', { name: 'Manage access', exact: true }).click();
    await dialog.getByRole('button', { name: `Remove ${person.email}`, exact: true }).click();
    await expect(b.getByTestId('connection-status')).toContainText('rejected', { timeout: 10000 });
    expect((await collaborator.request.get(`${api}/api/workspaces/${room}/files`, { headers })).status()).toBe(404);
    await expect(b.getByRole('textbox', { name: 'Code editor' })).not.toBeEditable();
    await expect(b.getByRole('dialog', { name: 'Quick open file' })).not.toBeVisible();
    await expect(b.getByRole('button', { name: 'Quick open file', exact: true })).toBeDisabled();
  } finally { await owner.close(); await collaborator.close(); }
});

test('one account cannot exhaust all document connections and closing a tab frees its slot', async ({ browser }) => {
  test.setTimeout(90000);
  const owner = await browser.newContext(); const member = await browser.newContext();
  try {
    await account(owner); const person = await account(member); const room = await makeRoom(owner);
    expect((await owner.request.post(`${api}/api/workspaces/${room}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const pages = [];
    for (let index = 0; index < 8; index++) {
      const page = await owner.newPage(); pages.push(page);
      await page.goto(`/?room=${room}`);
      await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    }
    const excess = await owner.newPage(); await excess.goto(`/?room=${room}`);
    await expect(excess.getByTestId('connection-status')).toContainText('rejected');
    const peer = await member.newPage(); await peer.goto(`/?room=${room}`);
    await expect(peer.getByTestId('connection-status')).toHaveText('Synced to local server');
    await pages[0].close(); await excess.close();
    const replacement = await owner.newPage(); await replacement.goto(`/?room=${room}`);
    await expect(replacement.getByTestId('connection-status')).toHaveText('Synced to local server');
  } finally { await owner.close(); await member.close(); }
});

test('logout revokes the same session in an already connected tab', async ({ browser }) => {
  const context = await browser.newContext();
  try {
    await account(context); const room = await makeRoom(context);
    const page = await context.newPage(); await page.goto(`/?room=${room}`);
    await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button', { name: 'Go to line', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Go to line' })).toBeVisible();
    const response = await context.request.post(`${api}/api/auth/logout`, { headers, data: {} });
    expect(response.status()).toBe(200);
    await expect(page.getByTestId('connection-status')).toContainText('rejected', { timeout: 10000 });
    expect((await context.request.get(`${api}/api/workspaces`, { headers })).status()).toBe(401);
    await expect(page.getByRole('dialog', { name: 'Go to line' })).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Go to line', exact: true })).toBeDisabled();
  } finally { await context.close(); }
});

test('different accounts in the same browser have separate local drafts', async ({ context, page }) => {
  const alice = await account(context);
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('Alice local draft');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await account(context);
  await page.reload();
  await expect(editor).not.toHaveValue('Alice local draft');
  await editor.fill('Bob local draft');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  const response = await context.request.post(`${api}/api/auth/login`, { headers, data: { email: alice.email, password: alice.password } });
  expect(response.status()).toBe(200);
  await page.reload();
  await expect(editor).toHaveValue('Alice local draft');
});


test('workspace search authorizes members, rejects outsiders and clears UI on revocation', async ({ browser }) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext(); const anonymous = await browser.newContext();
  try { await account(owner); const person = await account(member); await account(outsider); const room = await makeRoom(owner, '<script>search-secret</script>'); const route = `${api}/api/workspaces/${room}`; expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const hit = await member.request.post(`${route}/search`, { headers, data: { query: 'search-secret' } }); expect(hit.status()).toBe(200); expect((await hit.json()).matches[0].preview).toBe('<script>search-secret</script>'); expect(hit.headers()['cache-control']).toBe('no-store');
    const options = { caseSensitive: false, wholeWord: true };
    const folded = await member.request.post(`${route}/search`, { headers, data: { query: 'SEARCH-SECRET', options } }); expect(folded.status()).toBe(200); const foldedResult = await folded.json(); expect(foldedResult.options).toEqual(options); expect(foldedResult.matches).toHaveLength(1);
    expect((await outsider.request.post(`${route}/search`, { headers, data: { query: 'SEARCH-SECRET', options } })).status()).toBe(404);
    for (const invalid of [null, {}, { caseSensitive: 'false', wholeWord: true }, { ...options, regex: true }]) expect((await owner.request.post(`${route}/search`, { headers, data: { query: 'secret', options: invalid } })).status()).toBe(400);
    expect((await outsider.request.post(`${route}/search`, { headers, data: { query: 'secret' } })).status()).toBe(404); expect((await anonymous.request.post(`${route}/search`, { headers, data: { query: 'secret' } })).status()).toBe(401); expect((await owner.request.post(`${route}/search`, { headers: { Origin: 'https://unrelated.example' }, data: { query: 'secret' } })).status()).toBe(403); expect((await owner.request.post(`${route}/search`, { headers, data: { query: '' } })).status()).toBe(400); expect((await owner.request.post(`${route}/search`, { headers, data: { query: 'x'.repeat(5000) } })).status()).toBe(413); expect((await owner.request.get(`${route}/search`, { headers })).status()).toBe(405);
    const page = await member.newPage(); await page.goto(`/?room=${room}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server'); await page.getByRole('button', { name: 'Search workspace', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Search workspace', exact: true }); await dialog.getByRole('textbox', { name: 'Search workspace text' }).fill('search-secret'); await dialog.getByRole('button', { name: 'Search', exact: true }).click(); await expect(dialog.getByRole('button', { name: 'Open match main.ts:1:9', exact: true })).toContainText('<script>'); await expect(dialog.locator('script')).toHaveCount(0); expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.user.id } })).status()).toBe(200); await expect(dialog).not.toBeVisible(); await expect(page.getByRole('button', { name: 'Search workspace', exact: true })).toBeDisabled(); expect((await member.request.post(`${route}/search`, { headers, data: { query: 'secret' } })).status()).toBe(404);
  } finally { await owner.close(); await member.close(); await outsider.close(); await anonymous.close(); }
});


test('command palette closes and disables actions after session logout', async ({ browser }) => {
  const context = await browser.newContext();
  try { await account(context); const room = await makeRoom(context); const page = await context.newPage(); await page.goto(`/?room=${room}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server'); await page.getByRole('textbox', { name: 'Code editor' }).press('Control+Shift+p'); const palette = page.getByRole('dialog', { name: 'Command palette', exact: true }); await expect(palette).toBeVisible(); expect((await context.request.post(`${api}/api/auth/logout`, { headers, data: {} })).status()).toBe(200); await expect(page.getByTestId('connection-status')).toContainText('rejected'); await expect(palette).not.toBeVisible(); await expect(page.getByRole('button', { name: 'Command palette', exact: true })).toBeDisabled();
  } finally { await context.close(); }
});


test('members can move stable files while outsiders, stale writes and revoked members are rejected', async ({ browser }) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext();
  try { await account(owner); const person = await account(member); await account(outsider); const room = await makeRoom(owner, 'unchanged source'); const route = `${api}/api/workspaces/${room}`; expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200); const tree = await (await owner.request.get(`${route}/files`, { headers })).json(); const createdResponse = await owner.request.post(`${route}/files`, { headers, data: { version: tree.version, operation: { type: 'create', kind: 'folder', name: 'src', parentId: null } } }); const created = await createdResponse.json(); const parent = created.entries.find((entry: { name: string }) => entry.name === 'src').id; const request = { version: created.version, operation: { type: 'move', id: 'main', parentId: parent } };
    expect((await outsider.request.post(`${route}/files`, { headers, data: request })).status()).toBe(404); const moved = await member.request.post(`${route}/files`, { headers, data: request }); expect(moved.status()).toBe(200); const current = await moved.json(); expect(current.entries.find((entry: { id: string }) => entry.id === 'main').parentId).toBe(parent); expect((await owner.request.post(`${route}/files`, { headers, data: request })).status()).toBe(409); expect((await owner.request.post(`${route}/files`, { headers, data: { version: current.version, operation: { type: 'move', id: parent, parentId: parent } } })).status()).toBe(400); expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.user.id } })).status()).toBe(200); expect((await member.request.post(`${route}/files`, { headers, data: { version: current.version, operation: { type: 'move', id: 'main', parentId: null } } })).status()).toBe(404); const latest = await (await owner.request.get(`${route}/files`, { headers })).json(); expect(latest.version).toBe(current.version); expect(latest.entries.find((entry: { id: string }) => entry.id === 'main').parentId).toBe(parent);
  } finally { await owner.close(); await member.close(); await outsider.close(); }
});
