import { test, expect } from '@playwright/test';

test('shares unsaved active and closed files, nested folders and opens an independent collaborative copy', async ({ page, browser }, testInfo) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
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
  const link = page.getByRole('link', { name: 'Open shared workspace', exact: true });
  await expect(link).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('sharing-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('sharing-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const href = (await link.getAttribute('href'))!;
  // Sharing never navigates away or clears the unsaved local source.
  await expect(editor).toHaveValue('unsaved main content');
  await expect(page).toHaveURL(/5174\/$/);
  const context = await browser.newContext();
  const shared = await context.newPage();
  try {
    await shared.goto(href);
    await expect(shared.getByTestId('connection-status')).toHaveText('Synced to local server');
    await expect(shared.getByRole('textbox', { name: 'Code editor' })).toHaveValue('unsaved main content');
    await expect(shared.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await shared.getByRole('button', { name: 'Folder src', exact: true }).click();
    await shared.getByRole('button', { name: 'Open src/helper.ts', exact: true }).click();
    await expect(shared.getByRole('textbox', { name: 'Code editor' })).toHaveValue('export const answer = 42;');
    await shared.getByRole('textbox', { name: 'Code editor' }).fill('shared edit');
    await expect(shared.getByTestId('connection-status')).toHaveText('Synced to local server');
    await shared.reload();
    await shared.getByRole('button', { name: 'Folder src', exact: true }).click();
    await shared.getByRole('button', { name: 'Open src/helper.ts', exact: true }).click();
    await expect(shared.getByRole('textbox', { name: 'Code editor' })).toHaveValue('shared edit');
    await expect(editor).toHaveValue('unsaved main content');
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
  await expect(page.getByRole('link', { name: 'Open shared workspace' })).toBeVisible();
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
