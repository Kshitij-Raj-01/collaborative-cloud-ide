import { test, expect, type Page, type Browser } from '@playwright/test';
const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor' });
async function create(page: Page, name: string, kind: 'file' | 'folder' = 'file', parent?: string) {
  await page.getByRole('button', { name: kind === 'file' ? 'New file' : 'New folder', exact: true }).click();
  await page.getByRole('textbox', { name: 'Entry name' }).fill(name);
  if (parent !== undefined) await page.getByLabel('Parent folder').selectOption({ label: parent });
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Entry name' })).toHaveCount(0);
}
async function pair(browser: Browser) {
  const contextA = await browser.newContext(); const contextB = await browser.newContext();
  const a = await contextA.newPage(); const b = await contextB.newPage();
  const room = `files-${crypto.randomUUID().slice(0, 12)}`;
  await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]);
  for (const page of [a, b]) {
    await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await expect(page.getByRole('button', { name: 'New file', exact: true })).toBeEnabled();
  }
  return { a, b, contextA, contextB };
}

test('local files and folders save as a workspace and restore without undo history', async ({ page }) => {
  await page.goto('/');
  await create(page, 'src', 'folder');
  await create(page, 'app.ts', 'file', 'src');
  await editor(page).fill('export const app = 1;');
  await page.getByRole('button', { name: 'Open main.ts', exact: true }).click();
  await editor(page).fill('import { app } from "./src/app";');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await page.reload();
  await expect(editor(page)).toHaveValue('import { app } from "./src/app";');
  await page.getByRole('button', { name: 'Folder src', exact: true }).click();
  await page.getByRole('button', { name: 'Open src/app.ts', exact: true }).click();
  await expect(editor(page)).toHaveValue('export const app = 1;');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('shared files have independent content and undo survives tab switches and close/reopen', async ({ browser }, testInfo) => {
  const { a, b, contextA, contextB } = await pair(browser);
  try {
    await editor(a).fill('main content');
    await expect(editor(b)).toHaveValue('main content');
    await create(a, 'utils.ts');
    await editor(a).fill('export const value = 42;');
    await expect(b.getByRole('button', { name: 'Open utils.ts', exact: true })).toBeVisible();
    await expect(editor(b)).toHaveValue('main content');
    await b.getByRole('button', { name: 'Open utils.ts', exact: true }).click();
    await expect(editor(b)).toHaveValue('export const value = 42;');
    await a.getByRole('tab', { name: 'main.ts', exact: true }).click();
    await expect(editor(a)).toHaveValue('main content');
    await a.getByRole('tab', { name: 'utils.ts', exact: true }).click();
    await a.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(editor(a)).toHaveValue('');
    await expect(editor(b)).toHaveValue('');
    await a.getByRole('button', { name: 'Redo', exact: true }).click();
    await a.getByRole('button', { name: 'Close utils.ts', exact: true }).click();
    await a.getByRole('button', { name: 'Open utils.ts', exact: true }).click();
    await expect(editor(a)).toHaveValue('export const value = 42;');
    await expect(a.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
    await a.screenshot({ path: testInfo.outputPath('files-desktop.png'), fullPage: true });
  } finally { await contextA.close(); await contextB.close(); }
});

test('renaming folders and open files keeps shared content and history attached to stable IDs', async ({ browser }) => {
  const { a, b, contextA, contextB } = await pair(browser);
  try {
    await create(a, 'src', 'folder');
    await create(a, 'app.ts', 'file', 'src');
    await editor(a).fill('stable content');
    await expect(b.getByRole('button', { name: 'Folder src', exact: true })).toBeVisible();
    await b.getByRole('button', { name: 'Folder src', exact: true }).click();
    await b.getByRole('button', { name: 'Open src/app.ts', exact: true }).click();
    await expect(editor(b)).toHaveValue('stable content');
    await a.getByRole('button', { name: 'Rename src', exact: true }).click();
    await a.getByRole('textbox', { name: 'Entry name' }).fill('lib');
    await a.getByRole('button', { name: 'Rename', exact: true }).click();
    await a.getByRole('button', { name: 'Rename app.ts', exact: true }).click();
    await a.getByRole('textbox', { name: 'Entry name' }).fill('index.ts');
    await a.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(b.getByRole('tab', { name: 'lib/index.ts', exact: true })).toBeVisible();
    await expect(editor(b)).toHaveValue('stable content');
    await a.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(editor(b)).toHaveValue('');
    const download = b.waitForEvent('download');
    await b.getByRole('button', { name: 'Download', exact: true }).click();
    expect((await download).suggestedFilename()).toBe('index.ts');
  } finally { await contextA.close(); await contextB.close(); }
});

test('remote deletion closes the file and preserves an open buffer for download', async ({ browser }) => {
  const { a, b, contextA, contextB } = await pair(browser);
  try {
    await create(a, 'draft.txt');
    await editor(a).fill('recover this content');
    await expect(b.getByRole('button', { name: 'Open draft.txt', exact: true })).toBeVisible();
    await b.getByRole('button', { name: 'Open draft.txt', exact: true }).click();
    await expect(editor(b)).toHaveValue('recover this content');
    await a.getByRole('button', { name: 'Delete draft.txt', exact: true }).click();
    await a.getByRole('button', { name: 'Confirm delete', exact: true }).click();
    await expect(b.getByRole('tab', { name: 'draft.txt', exact: true })).toHaveCount(0);
    await expect(b.getByRole('heading', { name: 'No file open', exact: true })).toBeVisible();
    const result = b.waitForEvent('download');
    await b.getByRole('button', { name: 'Download draft.txt', exact: true }).click();
    const download = await result;
    expect(download.suggestedFilename()).toBe('draft.txt');
    const path = await download.path();
    const fs = await import('node:fs/promises');
    expect(await fs.readFile(path!, 'utf8')).toBe('recover this content');
    await b.getByRole('button', { name: 'Open main.ts', exact: true }).click();
    await expect(editor(b)).toHaveValue('');
  } finally { await contextA.close(); await contextB.close(); }
});

test('duplicate names and nonempty folder deletion show actionable errors', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByRole('textbox', { name: 'Entry name' }).fill('MAIN.TS');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('already exists');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await create(page, 'src', 'folder');
  await create(page, 'app.ts', 'file', 'src');
  await page.getByRole('button', { name: 'Delete src', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm delete', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('contents');
});

test('file API rejects stale versions and disallowed origins', async ({ request }) => {
  const url = `http://127.0.0.1:43135/api/workspaces/api-${crypto.randomUUID().slice(0, 12)}/files`;
  const headers = { Origin: 'http://127.0.0.1:5174' };
  expect((await request.get(url, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
  const first = await (await request.get(url, { headers })).json();
  const operation = { type: 'rename', id: 'main', name: 'index.ts' };
  expect((await request.post(url, { headers, data: { version: first.version, operation } })).status()).toBe(200);
  expect((await request.post(url, { headers, data: { version: first.version, operation } })).status()).toBe(409);
});


test('an empty local workspace can be saved and the narrow explorer can be closed', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Show explorer', exact: true }).click();
  await expect(page.getByRole('button', { name: 'New file', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close explorer', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Workspace explorer' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show explorer', exact: true }).click();
  await page.getByRole('button', { name: 'Delete main.ts', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm delete', exact: true }).click();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'No file open', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show explorer', exact: true }).click();
  await create(page, 'readme.md');
  await editor(page).fill('# New beginning');
  await page.screenshot({ path: testInfo.outputPath('files-narrow.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
