import { test, expect, type Page } from '@playwright/test';

async function openLibrary(page: Page) {
  await page.getByRole('button', { name: 'Saved workspaces', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Saved workspaces', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('names a shared workspace and reopens it from a separate local editor without its URL', async ({ page, browser }, testInfo) => {
  const room = `library-${crypto.randomUUID().slice(0, 12)}`;
  const title = `Robotics ${crypto.randomUUID().slice(0, 8)}`;
  await page.goto(`/?room=${room}`);
  await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await page.getByRole('textbox', { name: 'Code editor' }).fill('console.log("saved project");');
  await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  const dialog = await openLibrary(page);
  await dialog.getByRole('button', { name: `Rename workspace ${room}`, exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Workspace name', exact: true }).fill(title);
  await dialog.getByRole('button', { name: 'Save name', exact: true }).click();
  await expect(dialog.getByRole('link', { name: title, exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('library-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('library-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('.topbar .breadcrumb')).toContainText(title);
  await page.reload();
  await expect(page.locator('.topbar .breadcrumb')).toContainText(title);
  const context = await browser.newContext();
  const visitor = await context.newPage();
  try {
    await visitor.goto('/');
    const library = await openLibrary(visitor);
    await library.getByRole('link', { name: title, exact: true }).click();
    await expect(visitor).toHaveURL(new RegExp(`room=${room}$`));
    await expect(visitor.getByRole('textbox', { name: 'Code editor' })).toHaveValue('console.log("saved project");');
    await expect(visitor.locator('.topbar .breadcrumb')).toContainText(title);
  } finally { await context.close(); }
});

test('simultaneous workspace renames reject the stale title and can be retried after refresh', async ({ page, browser }) => {
  const room = `rename-${crypto.randomUUID().slice(0, 12)}`;
  const context = await browser.newContext(); const peer = await context.newPage();
  try {
    await Promise.all([page.goto(`/?room=${room}`), peer.goto(`/?room=${room}`)]);
    for (const client of [page, peer]) await expect(client.getByTestId('connection-status')).toHaveText('Synced to local server');
    const a = await openLibrary(page); const b = await openLibrary(peer);
    for (const dialog of [a, b]) await dialog.getByRole('button', { name: `Rename workspace ${room}`, exact: true }).click();
    await a.getByRole('textbox', { name: 'Workspace name' }).fill('First title');
    await b.getByRole('textbox', { name: 'Workspace name' }).fill('Second title');
    await a.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(a.getByRole('link', { name: 'First title', exact: true })).toBeVisible();
    await b.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(b.getByRole('alert')).toContainText('Workspace changed.');
    await expect(b.getByRole('textbox', { name: 'Workspace name' })).toHaveValue('Second title');
    await b.getByRole('button', { name: 'Cancel rename', exact: true }).click();
    await b.getByRole('button', { name: `Rename workspace ${room}`, exact: true }).click();
    await b.getByRole('textbox', { name: 'Workspace name' }).fill('Reviewed title');
    await b.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(b.getByRole('link', { name: 'Reviewed title', exact: true })).toBeVisible();
    await b.getByRole('button', { name: 'Close saved workspaces', exact: true }).click();
    await expect(peer.locator('.topbar .breadcrumb')).toContainText('Reviewed title');
  } finally { await context.close(); }
});

test('library errors can be retried and the API does not disclose workspaces to unrelated origins', async ({ page, request }) => {
  await page.goto('/');
  await page.route('**/api/workspaces', route => route.abort('failed'));
  const dialog = await openLibrary(page);
  await expect(dialog.getByRole('alert')).toContainText('Cannot reach saved workspaces');
  await page.unroute('**/api/workspaces');
  await dialog.getByRole('button', { name: 'Refresh list', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  const denied = await request.get('http://127.0.0.1:43135/api/workspaces', { headers: { Origin: 'https://unrelated.example' } });
  expect(denied.status()).toBe(403);
});
