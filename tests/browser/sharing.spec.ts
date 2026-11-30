import { test, expect } from '@playwright/test';

test('sharing enters the shared room automatically with invite controls and a preserved local backup', async ({ page, browser }, testInfo) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  const dialogs: string[] = [];
  page.on('dialog', async dialog => { dialogs.push(dialog.type()); await dialog.dismiss(); });
  await page.goto('/');
  await editor.fill('unsaved main content');
  await page.getByRole('button', { name: 'New folder', exact: true }).click();
  await page.getByRole('textbox', { name: 'Entry name' }).fill('src');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByRole('textbox', { name: 'Entry name' }).fill('helper.ts');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await editor.fill('export const answer = 42;');
  await page.getByRole('button', { name: 'Close helper.ts', exact: true }).click();
  await page.getByRole('button', { name: 'Share this workspace', exact: true }).click();
  await expect(page).toHaveURL(/\?room=/);
  await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await expect(page.getByRole('button', { name: 'Copy workspace link', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create shared room', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Join room', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Share this workspace', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Room name', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Collaborators')).toBeVisible();
  await expect(editor).toHaveValue('unsaved main content');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  expect(dialogs).toEqual([]);
  const backup = await page.evaluate(() => JSON.parse(localStorage.getItem('coderoom.workspace.local.v1')!));
  expect(backup.contents.main).toBe('unsaved main content');
  expect(Object.values(backup.contents)).toContain('export const answer = 42;');
  await page.screenshot({ path: testInfo.outputPath('sharing-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('sharing-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Show explorer', exact: true }).click();
  const context = await browser.newContext();
  const peer = await context.newPage();
  try {
    await peer.goto(page.url());
    await expect(peer.getByRole('textbox', { name: 'Code editor' })).toHaveValue('unsaved main content');
    await page.getByRole('button', { name: 'Folder src', exact: true }).click();
    await page.getByRole('button', { name: 'Open src/helper.ts', exact: true }).click();
    await expect(editor).toHaveValue('export const answer = 42;');
    await peer.getByRole('button', { name: 'Folder src', exact: true }).click();
    await peer.getByRole('button', { name: 'Open src/helper.ts', exact: true }).click();
    await editor.fill('shared edit');
    await expect(peer.getByRole('textbox', { name: 'Code editor' })).toHaveValue('shared edit');
    await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    // A separate local-editor tab restores the backup made before sharing.
    const local = await page.context().newPage();
    await local.goto('/');
    await expect(local.getByRole('textbox', { name: 'Code editor' })).toHaveValue('unsaved main content');
    await local.close();
  } finally { await context.close(); }
});

test('failed sharing leaves all local text available and allows retry', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Code editor' }).fill('keep this unsaved');
  await page.route('**/api/workspaces', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Storage unavailable.' }) }));
  await page.getByRole('button', { name: 'Share this workspace', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Storage unavailable.' }).first()).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('keep this unsaved');
  await expect(page.getByRole('link', { name: 'Open shared workspace' })).toHaveCount(0);
  await page.unroute('**/api/workspaces');
  await page.getByRole('button', { name: 'Share this workspace', exact: true }).click();
  await expect(page).toHaveURL(/\?room=/);
  await expect(page.getByRole('button', { name: 'Copy workspace link', exact: true })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Storage unavailable.' })).toHaveCount(0);
});

test('unreachable or outdated backend gives recovery instructions without losing the local draft', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Code editor' }).fill('keep my work');
  await page.route('**/api/workspaces', route => route.abort('failed'));
  await page.getByRole('button', { name: 'Share this workspace', exact: true }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'Cannot reach the sharing API' }).first();
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('restart npm run dev');
  await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('keep my work');
  await expect(page.getByRole('button', { name: 'Share this workspace', exact: true })).toBeEnabled();
  await page.unroute('**/api/workspaces');
  await page.route('**/api/workspaces', route => route.fulfill({ status: 200, contentType: 'text/plain', body: 'Old server response' }));
  await page.getByRole('button', { name: 'Share this workspace', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'incompatible response' }).first()).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('keep my work');
});

test('backup failure prevents sharing navigation and preserves the open text', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); };
  });
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Code editor' }).fill('unsaved text stays open');
  let imports = 0;
  await page.route('**/api/workspaces', route => { imports++; return route.abort(); });
  await page.getByRole('button', { name: 'Share this workspace', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not save a local backup' }).first()).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('unsaved text stays open');
  await expect(page.getByRole('button', { name: 'Share this workspace', exact: true })).toBeEnabled();
  await expect(page).toHaveURL(/5174\/$/);
  expect(imports).toBe(0);
});
