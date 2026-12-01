import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
async function create(page: Page, name: string, kind: 'file' | 'folder', parent: string) {
  await page.getByRole('button', { name: kind === 'file' ? 'New file' : 'New folder', exact: true }).click();
  await page.getByRole('textbox', { name: 'Entry name' }).fill(name);
  await page.getByRole('combobox', { name: 'Parent folder' }).selectOption({ label: parent });
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Entry name' })).toHaveCount(0);
}

test('whole local workspace ZIP includes unsaved closed buffers and leaves editor undo intact', async ({ page }, testInfo) => {
  await page.goto('/'); const editor = page.getByRole('textbox', { name: 'Code editor' });
  const initial = await editor.inputValue(); await editor.fill('unsaved main');
  await create(page, 'src', 'folder', 'Workspace root');
  await create(page, 'hello.py', 'file', 'src'); await editor.fill('print("नमस्ते 🌍")');
  await page.getByRole('button', { name: 'Close hello.py', exact: true }).click();
  await create(page, 'empty', 'folder', 'src');
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download workspace', exact: true }).click();
  const download = await pending; await download.saveAs(testInfo.outputPath('workspace.zip')); expect(download.suggestedFilename()).toBe('coderoom-local-workspace.zip');
  const zip = unzipSync(readFileSync((await download.path())!));
  expect(Object.keys(zip).sort()).toEqual(['workspace/', 'workspace/main.ts', 'workspace/src/', 'workspace/src/empty/', 'workspace/src/hello.py'].sort());
  expect(strFromU8(zip['workspace/main.ts'])).toBe('unsaved main'); expect(strFromU8(zip['workspace/src/hello.py'])).toBe('print("नमस्ते 🌍")');
  await expect(editor).toHaveValue('unsaved main');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor).toHaveValue(initial);
  await page.screenshot({ path: testInfo.outputPath('workspace-export.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Download workspace', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('an empty local workspace can be exported with no active editor', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Delete main.ts', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm delete', exact: true }).click();
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download workspace', exact: true }).click();
  const zip = unzipSync(readFileSync((await (await pending).path())!)); expect(Object.keys(zip)).toEqual(['workspace/']);
});
