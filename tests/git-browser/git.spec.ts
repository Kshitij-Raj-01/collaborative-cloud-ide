import { test, expect, type BrowserContext } from '@playwright/test';
const api = 'http://127.0.0.1:43142'; const headers = { Origin: 'http://127.0.0.1:5182' };
async function register(context: BrowserContext) {
  const response = await context.request.post(`${api}/api/auth/register`, { headers, data: { email: `git-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` } });
  expect(response.status()).toBe(200); return (await response.json()).user;
}
async function workspace(context: BrowserContext) {
  const response = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false }], contents: { main: 'console.log("Hello");' } } });
  expect(response.status()).toBe(201); return (await response.json()).room as string;
}

test('owner commits saved source, compares edits and keeps editor undo; members read history without commit capability', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext(); const anonymous = await browser.newContext();
  try {
    await register(owner); const person = await register(member); await register(outsider); const room = await workspace(owner); const route = `${api}/api/workspaces/${room}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const page = await owner.newPage(); await page.goto(`/?room=${room}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button', { name: 'Source control', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Workspace source control' });
    await expect(dialog.getByText('No commits yet', { exact: false })).toBeVisible(); await dialog.getByRole('button', { name: 'main.ts', exact: true }).click();
    await expect(dialog.getByLabel('Current saved source', { exact: true })).toHaveText('console.log("Hello");');
    await dialog.getByRole('textbox', { name: 'Commit message' }).fill('Initial workspace'); await dialog.getByRole('button', { name: 'Commit saved changes', exact: true }).click();
    await expect(dialog.getByText('No saved source changes.', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close source control', exact: true }).click();
    await page.getByRole('textbox', { name: 'Code editor' }).fill('console.log("Next");'); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button', { name: 'Source control', exact: true }).click(); await dialog.getByRole('button', { name: 'main.ts', exact: true }).click();
    await expect(dialog.getByLabel('Last committed source', { exact: true })).toHaveText('console.log("Hello");'); await expect(dialog.getByLabel('Current saved source', { exact: true })).toHaveText('console.log("Next");');
    await page.screenshot({ path: testInfo.outputPath('source-control-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: testInfo.outputPath('source-control-mobile.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await dialog.getByRole('textbox', { name: 'Commit message' }).fill('Second version'); await dialog.getByRole('button', { name: 'Commit saved changes', exact: true }).click();
    await expect(dialog.getByText('No saved source changes.', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close source control', exact: true }).click(); await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('console.log("Hello");');
    const other = await member.newPage(); await other.goto(`/?room=${room}`); await other.getByRole('button', { name: 'Source control', exact: true }).click();
    const memberDialog = other.getByRole('dialog', { name: 'Workspace source control' }); await expect(memberDialog.getByText('Only the owner can create commits.', { exact: true })).toBeVisible();
    await expect(memberDialog.getByRole('button', { name: 'Commit saved changes', exact: true })).toHaveCount(0); await expect(memberDialog.locator('.git-history li')).toHaveCount(2);
    expect((await member.request.post(`${route}/git/commit`, { headers, data: { message: 'Forbidden', requestId: crypto.randomUUID() } })).status()).toBe(404);
    expect((await outsider.request.get(`${route}/git`, { headers })).status()).toBe(404); expect((await anonymous.request.get(`${route}/git`, { headers })).status()).toBe(401);
    expect((await owner.request.get(`${route}/git`, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
    await page.reload(); await page.getByRole('button', { name: 'Source control', exact: true }).click(); await expect(dialog.locator('.git-history li')).toHaveCount(2);
  } finally { await owner.close(); await member.close(); await outsider.close(); await anonymous.close(); }
});

test('an uncertain successful commit retries the same ID without duplicates and reopening the dialog recovers', async ({ browser }) => {
  const owner = await browser.newContext();
  try {
    await register(owner); const room = await workspace(owner); const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await page.getByRole('button', { name: 'Source control', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Workspace source control' });
    await expect(dialog.getByRole('textbox', { name: 'Commit message' })).toBeVisible();
    let lost = false; const ids: string[] = [];
    await page.route('**/git/commit', async route => { ids.push(route.request().postDataJSON().requestId); if (!lost) { lost = true; const response = await route.fetch(); expect(response.status()).toBe(201); await route.abort('failed'); } else await route.continue(); });
    await dialog.getByRole('textbox', { name: 'Commit message' }).fill('Exactly once'); await dialog.getByRole('button', { name: 'Commit saved changes', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Retry commit', exact: true })).toBeEnabled(); await expect(dialog.getByRole('textbox', { name: 'Commit message' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Retry commit', exact: true }).click(); await expect(dialog.getByText('No saved source changes.', { exact: true })).toBeVisible();
    expect(ids).toHaveLength(2); expect(ids[0]).toBe(ids[1]); await expect(dialog.locator('.git-history li')).toHaveCount(1);
    await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible(); await page.getByRole('button', { name: 'Source control', exact: true }).click(); await expect(dialog.locator('.git-history li')).toHaveCount(1);
    const route = `${api}/api/workspaces/${room}/git`;
    expect((await owner.request.post(`${route}/commit`, { headers, data: { message: 'bad\nmessage', requestId: crypto.randomUUID() } })).status()).toBe(400);
    expect((await owner.request.post(route, { headers, data: {} })).status()).toBe(405);
    expect((await owner.request.get(`${route}/comparison?path=..%2Fsecret`, { headers })).status()).toBe(409);
  } finally { await owner.close(); }
});

test('removal, connection failure and logout clear displayed source-control data', async ({ browser }) => {
  const owner = await browser.newContext(); const member = await browser.newContext();
  try {
    await register(owner); const person = await register(member); const room = await workspace(owner); const route = `${api}/api/workspaces/${room}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    expect((await owner.request.post(`${route}/git/commit`, { headers, data: { message: 'Private history', requestId: crypto.randomUUID() } })).status()).toBe(201);
    const page = await member.newPage(); await page.goto(`/?room=${room}`); await page.getByRole('button', { name: 'Source control', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Workspace source control' });
    await expect(dialog.locator('.git-history li')).toHaveCount(1);
    expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.id } })).status()).toBe(200);
    await expect(dialog.locator('.git-history li')).toHaveCount(0); await expect(dialog.getByRole('alert')).toContainText('access or connection ended');
    expect((await member.request.get(`${route}/git`, { headers })).status()).toBe(404);
    const a = await owner.newPage(); await a.goto(`/?room=${room}`); await a.getByRole('button', { name: 'Source control', exact: true }).click(); const ownerDialog = a.getByRole('dialog', { name: 'Workspace source control' }); await expect(ownerDialog.locator('.git-history li')).toHaveCount(1);
    await a.route('**/git/access', route => route.abort('failed')); await expect(ownerDialog.locator('.git-history li')).toHaveCount(0);
    await ownerDialog.getByRole('button', { name: 'Close source control', exact: true }).click(); await a.unroute('**/git/access'); await a.getByRole('button', { name: 'Source control', exact: true }).click(); await expect(ownerDialog.locator('.git-history li')).toHaveCount(1);
    expect((await owner.request.post(`${api}/api/auth/logout`, { headers, data: {} })).status()).toBe(200); await expect(ownerDialog.locator('.git-history li')).toHaveCount(0);
  } finally { await owner.close(); await member.close(); }
});
