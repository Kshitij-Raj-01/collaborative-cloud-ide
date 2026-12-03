import { test, expect, type Page } from '@playwright/test';
import { zipSync, strToU8, unzipSync, strFromU8 } from 'fflate';
import { readFile } from 'node:fs/promises';

const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor', exact: true });
function zip(files: Record<string, string>) {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)]))));
}
async function choose(page: Page, files: Record<string, string>) {
  await page.getByLabel('ZIP file', { exact: true }).setInputFiles({ name: 'project.zip', mimeType: 'application/zip', buffer: zip(files) });
}
async function show(page: Page) {
  await page.getByRole('button', { name: 'Import ZIP', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import project ZIP', exact: true });
  await expect(dialog).toBeVisible(); return dialog;
}
test('ZIP imports preserve unsaved buffers and undo, save/reload fresh history, and export complete paths', async ({ page }, testInfo) => {
  await page.goto('/'); await editor(page).fill('existing unsaved text');
  const dialog = await show(page);
  await choose(page, { 'src/hello.ts': 'console.log("नमस्ते 🌍");\r\n', 'empty/': '', '__proto__.txt': '<script>window.importExecuted=true</script>' });
  await expect(dialog.getByRole('status')).toContainText('Ready: 2 files');
  await expect(page.getByRole('button', { name: 'Open imported-project/src/hello.ts', exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('import-desktop.png'), fullPage: true });
  await dialog.getByRole('button', { name: 'Import into folder', exact: true }).click(); await expect(dialog).not.toBeVisible();
  await expect(editor(page)).toHaveValue('existing unsaved text');
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(page)).not.toHaveValue('existing unsaved text');
  await page.getByRole('button', { name: 'Redo', exact: true }).click(); await expect(editor(page)).toHaveValue('existing unsaved text');
  await page.getByRole('button', { name: 'Open imported-project/src/hello.ts', exact: true }).click();
  await expect(editor(page)).toHaveValue('console.log("नमस्ते 🌍");\n'); await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await page.reload();
  await page.getByRole('button', { name: 'Folder imported-project', exact: true }).click();
  await page.getByRole('button', { name: 'Folder imported-project/src', exact: true }).click();
  await page.getByRole('button', { name: 'Open imported-project/src/hello.ts', exact: true }).click();
  await expect(editor(page)).toHaveValue('console.log("नमस्ते 🌍");\n'); await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download workspace', exact: true }).click();
  const data = unzipSync(await readFile((await (await download).path())!));
  expect(strFromU8(data['workspace/main.ts'])).toBe('existing unsaved text');
  expect(strFromU8(data['workspace/imported-project/src/hello.ts'])).toContain('नमस्ते');
  expect(data['workspace/imported-project/empty/']).toBeDefined();
  expect(await page.evaluate(() => (window as unknown as { importExecuted?: boolean }).importExecuted)).toBeUndefined();
});

test('invalid archives and destination collisions leave files intact and allow a corrected retry', async ({ page }) => {
  await page.goto('/'); await editor(page).fill('do not lose this'); const dialog = await show(page);
  await choose(page, { '../escape.ts': 'bad' }); await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Import into folder', exact: true })).toBeDisabled();
  await choose(page, { 'src/a.ts': 'A' }); await expect(dialog.getByRole('status')).toContainText('Ready: 1 file');
  await dialog.getByRole('textbox', { name: 'New folder name', exact: true }).fill('MAIN.TS');
  await dialog.getByRole('button', { name: 'Import into folder', exact: true }).click(); await expect(dialog.getByRole('alert')).toContainText('already exists');
  await expect(page.getByRole('button', { name: 'Folder imported-project', exact: true })).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'New folder name', exact: true }).fill('safe');
  await dialog.getByRole('button', { name: 'Import into folder', exact: true }).click(); await expect(dialog).not.toBeVisible();
  await expect(editor(page)).toHaveValue('do not lose this'); await page.getByRole('button', { name: 'Open safe/src/a.ts', exact: true }).click();
  await expect(editor(page)).toHaveValue('A');
});

test('imported source shares through the existing workspace flow and remains collaborative', async ({ page, browser }) => {
  await page.goto('/'); const dialog = await show(page); await choose(page, { 'a.ts': 'imported' });
  await expect(dialog.getByRole('status')).toContainText('Ready: 1 file'); await dialog.getByRole('button', { name: 'Import into folder', exact: true }).click();
  await page.getByRole('button', { name: 'Share this workspace', exact: true }).click(); await expect(page).toHaveURL(/\?room=/);
  await expect(page.getByRole('button', { name: 'Import ZIP', exact: true })).toHaveCount(0);
  const context = await browser.newContext(); const peer = await context.newPage();
  try {
    await peer.goto(page.url());
    for (const tab of [page, peer]) {
      await expect(tab.getByTestId('connection-status')).toHaveText('Synced to local server');
      await tab.getByRole('button', { name: 'Folder imported-project', exact: true }).click();
      await tab.getByRole('button', { name: 'Open imported-project/a.ts', exact: true }).click();
      await expect(editor(tab)).toHaveValue('imported');
    }
    await editor(page).fill('imported and shared'); await expect(editor(peer)).toHaveValue('imported and shared');
    await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(peer)).toHaveValue('imported');
  } finally { await context.close(); }
});

test('mobile import cancels without changes, traps focus, and ignores a late file read', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/');
  await page.getByRole('button', { name: 'Show explorer', exact: true }).click();
  const dialog = await show(page);
  await choose(page, { 'src/very-long-but-valid-file-name.ts': 'safe' }); await expect(dialog.getByRole('status')).toContainText('Ready: 1 file');
  await page.screenshot({ path: testInfo.outputPath('import-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const bounds = await dialog.boundingBox(); expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await dialog.getByRole('button', { name: 'Import into folder', exact: true }).focus(); await page.keyboard.press('Tab');
  expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible(); await expect(page.getByRole('button', { name: 'Import ZIP', exact: true })).toBeFocused();
  await page.evaluate(() => {
    const original = File.prototype.arrayBuffer;
    const state = window as unknown as { releaseRead: () => void; readFinished: boolean };
    state.readFinished = false; const gate = new Promise<void>(resolve => { state.releaseRead = resolve; });
    File.prototype.arrayBuffer = async function () { const bytes = await original.call(this); await gate; File.prototype.arrayBuffer = original; state.readFinished = true; return bytes; };
  });
  await show(page); await choose(page, { 'late.ts': 'late' }); await expect(dialog.getByRole('status')).toHaveText('Validating ZIP…');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await show(page);
  await page.evaluate(() => (window as unknown as { releaseRead: () => void }).releaseRead());
  await expect.poll(() => page.evaluate(() => (window as unknown as { readFinished: boolean }).readFinished)).toBe(true);
  await expect(dialog.getByRole('status')).toHaveCount(0); await expect(dialog.getByRole('button', { name: 'Import into folder', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Folder imported-project', exact: true })).toHaveCount(0);
});
