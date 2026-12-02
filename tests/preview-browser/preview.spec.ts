import { test, expect, type BrowserContext } from '@playwright/test';
const api = 'http://127.0.0.1:43140'; const headers = { Origin: 'http://127.0.0.1:5180' };
async function register(context: BrowserContext) {
  const response = await context.request.post(`${api}/api/auth/register`, { headers, data: { email: `preview-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` } });
  expect(response.status()).toBe(200); return (await response.json()).user;
}
async function workspace(context: BrowserContext, html: string, css = 'h1 { color: rgb(12, 34, 56); }') {
  const folderId = crypto.randomUUID(), cssId = crypto.randomUUID();
  const response = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [
    { id: folderId, parentId: null, name: 'pages', kind: 'folder', deleted: false },
    { id: 'main', parentId: folderId, name: 'index.html', kind: 'file', deleted: false },
    { id: cssId, parentId: null, name: 'styles.css', kind: 'file', deleted: false },
  ], contents: { main: html, [cssId]: css } } });
  expect(response.status()).toBe(201); return (await response.json()).room as string;
}

test('renders local HTML/CSS while blocking scripts, navigation, embedded content and external resource requests', async ({ browser }, testInfo) => {
  const owner = await browser.newContext();
  try {
    await register(owner); const blocked: string[] = []; let networkRequests = 0;
    await owner.route('https://preview-attack.invalid/**', route => { networkRequests++; return route.abort(); });
    owner.on('requestfailed', request => { if (request.url().includes('preview-attack.invalid')) blocked.push(request.failure()?.errorText ?? ''); });
    const room = await workspace(owner, `<!doctype html><html><head><link rel="stylesheet" href="../styles.css"><meta http-equiv="refresh" content="0;url=https://preview-attack.invalid/"></head><body><h1>Shared preview</h1><p>Static content</p><script>parent.document.documentElement.dataset.previewAttack='yes'</script><img src="https://preview-attack.invalid/img" onerror="alert(1)"><iframe src="https://preview-attack.invalid/frame"></iframe><a href="https://preview-attack.invalid/link">External</a><button onclick="alert(1)">Action</button><form action="https://preview-attack.invalid/form"><input name="secret"></form><svg onload="alert(1)"></svg></body></html>`, `@import url('https://preview-attack.invalid/import'); h1 { color: rgb(12, 34, 56); } p { background-image: url('https://preview-attack.invalid/css'); } p::after { content: '</style><img src="https://preview-attack.invalid/escape">'; }`);
    const page = await owner.newPage(); await page.goto(`/?room=${room}`);
    await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button', { name: 'Preview HTML', exact: true }).click();
    const frame = page.frameLocator('iframe[title="Workspace HTML preview"]');
    await expect(frame.getByRole('heading', { name: 'Shared preview' })).toHaveCSS('color', 'rgb(12, 34, 56)');
    await expect(frame.locator('script, img, iframe, form, svg')).toHaveCount(0);
    await expect(frame.getByRole('button', { name: 'Action' })).toBeDisabled();
    await expect(frame.getByText('External', { exact: true })).not.toHaveAttribute('href');
    expect(await page.locator('html').getAttribute('data-preview-attack')).toBeNull();
    expect(await page.locator('iframe[title="Workspace HTML preview"]').getAttribute('sandbox')).toBe('');
    const child = page.frames().find(item => item.url() === 'about:srcdoc')!;
    expect(await child.evaluate(() => { try { return !!parent.document; } catch { return false; } })).toBe(false);
    await expect.poll(() => blocked.length).toBe(2);
    expect(blocked.every(reason => /csp/i.test(reason))).toBe(true);
    expect(networkRequests).toBe(0);
    expect((await page.getByRole('textbox', { name: 'Code editor' }).boundingBox())!.height).toBeGreaterThanOrEqual(150);
    await page.locator('iframe[title="Workspace HTML preview"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('static-preview-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await page.getByRole('textbox', { name: 'Code editor' }).boundingBox())!.height).toBeGreaterThanOrEqual(150);
    await page.getByRole('button', { name: 'Close preview', exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('static-preview-mobile.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Close preview', exact: true }).click();
    await expect(page.locator('iframe[title="Workspace HTML preview"]')).toHaveCount(0);
  } finally { await owner.close(); }
});

test('members preview saved snapshots, refresh explicitly after edits and lose the displayed preview on removal', async ({ browser }) => {
  const owner = await browser.newContext(); const member = await browser.newContext();
  try {
    await register(owner); const person = await register(member); const room = await workspace(owner, '<link rel="stylesheet" href="../styles.css"><h1>First version</h1>');
    const route = `${api}/api/workspaces/${room}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const page = await member.newPage(); await page.goto(`/?room=${room}`);
    await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button', { name: 'Preview HTML', exact: true }).click();
    const frame = page.frameLocator('iframe[title="Workspace HTML preview"]'); await expect(frame.getByRole('heading')).toHaveText('First version');
    await page.getByRole('textbox', { name: 'Code editor' }).fill('<h1>Second version</h1>');
    await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await expect(frame.getByRole('heading')).toHaveText('First version');
    await page.getByRole('button', { name: 'Refresh preview', exact: true }).click(); await expect(frame.getByRole('heading')).toHaveText('Second version');
    expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.id } })).status()).toBe(200);
    await expect(page.locator('iframe[title="Workspace HTML preview"]')).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ hasText: 'Preview access ended' })).toBeVisible();
    expect((await member.request.get(`${route}/preview?fileId=main`, { headers })).status()).toBe(404);
  } finally { await owner.close(); await member.close(); }
});

test('rejects unauthorized API reads and clears the frame on connection failure without changing editor text', async ({ browser }) => {
  const owner = await browser.newContext(); const outsider = await browser.newContext(); const anonymous = await browser.newContext();
  try {
    await register(owner); await register(outsider); const room = await workspace(owner, '<h1>Keep my source</h1>'); const route = `${api}/api/workspaces/${room}/preview`;
    expect((await outsider.request.get(`${route}?fileId=main`, { headers })).status()).toBe(404);
    expect((await anonymous.request.get(`${route}?fileId=main`, { headers })).status()).toBe(401);
    expect((await owner.request.get(route, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
    expect((await owner.request.post(route, { headers, data: {} })).status()).toBe(405);
    expect((await owner.request.get(`${route}?fileId=css`, { headers })).status()).toBe(400);
    const page = await owner.newPage(); await page.goto(`/?room=${room}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button', { name: 'Preview HTML', exact: true }).click(); await expect(page.frameLocator('iframe[title="Workspace HTML preview"]').getByRole('heading')).toHaveText('Keep my source');
    await page.route('**/preview', route => route.abort('failed'));
    await expect(page.locator('iframe[title="Workspace HTML preview"]')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('<h1>Keep my source</h1>');
    await page.unroute('**/preview'); await page.getByRole('button', { name: 'Refresh preview', exact: true }).click();
    await expect(page.frameLocator('iframe[title="Workspace HTML preview"]').getByRole('heading')).toHaveText('Keep my source');
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/preview?fileId=*', async route => { await held; await route.continue().catch(() => {}); });
    await page.getByRole('button', { name: 'Refresh preview', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Loading preview...' })).toBeVisible();
    await page.getByRole('button', { name: 'Close preview', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Preview HTML', exact: true })).toBeEnabled();
    release(); await page.unroute('**/preview?fileId=*');
    await page.getByRole('button', { name: 'Preview HTML', exact: true }).click();
    await expect(page.frameLocator('iframe[title="Workspace HTML preview"]').getByRole('heading')).toHaveText('Keep my source');
    expect((await owner.request.post(`${api}/api/auth/logout`, { headers, data: {} })).status()).toBe(200);
    await expect(page.locator('iframe[title="Workspace HTML preview"]')).toHaveCount(0);
  } finally { await owner.close(); await outsider.close(); await anonymous.close(); }
});
