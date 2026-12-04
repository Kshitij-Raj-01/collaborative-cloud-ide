import { test, expect, type Page } from '@playwright/test';
const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Search workspace', exact: true });
async function open(page: Page, query = 'foo') {
  await page.getByRole('button', { name: 'Search workspace', exact: true }).click();
  await dialog(page).getByRole('textbox', { name: 'Search workspace text' }).fill(query);
}
async function run(page: Page) { await dialog(page).getByRole('button', { name: 'Search', exact: true }).click(); }
async function options(page: Page) {
  await dialog(page).getByRole('button', { name: 'Case sensitive', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Whole word', exact: true }).click();
}
test('local workspace options search unopened and unsaved files and select their original mixed-case source', async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('coderoom.workspace.local.v1', JSON.stringify({ tree: { version: 1, entries: [
    { id: 'main', name: 'main.ts', parentId: null, kind: 'file', deleted: false }, { id: 'other', name: 'helper.py', parentId: null, kind: 'file', deleted: false },
  ] }, contents: { main: 'foo saved', other: 'Foo food FOO _foo' } })));
  await page.goto('/'); await editor(page).fill('FOO unsaved'); await open(page); await run(page); await expect(dialog(page).getByRole('status')).toContainText('2 matches');
  await options(page); await expect(dialog(page).getByRole('button', { name: /^Open match/ })).toHaveCount(0); await run(page);
  await expect(dialog(page).getByRole('status')).toContainText('3 matches in 2 files');
  await page.screenshot({ path: testInfo.outputPath('workspace-options-desktop.png'), fullPage: true }); await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('workspace-options-mobile.png'), fullPage: true }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog(page).getByRole('button', { name: 'Open match helper.py:1:1', exact: true }).click(); await expect(editor(page)).toHaveValue('Foo food FOO _foo');
  await expect.poll(() => editor(page).evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd))).toBe('Foo');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});
test('shared option results preserve stale-source checks and refresh to new mixed-case offsets', async ({ browser }) => {
  const first = await browser.newContext(), second = await browser.newContext();
  try {
    const a = await first.newPage(), b = await second.newPage(), room = `word-search-${crypto.randomUUID().slice(0, 12)}`;
    await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]); for (const page of [a, b]) await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await editor(b).fill('Foo food FOO _foo'); await expect(editor(a)).toHaveValue('Foo food FOO _foo'); await open(a); await options(a); await run(a); await expect(dialog(a).getByRole('status')).toContainText('2 matches');
    await editor(b).fill('prefix Foo food FOO _foo'); await expect(editor(a)).toHaveValue('prefix Foo food FOO _foo');
    await dialog(a).getByRole('button', { name: 'Open match main.ts:1:1', exact: true }).click(); await expect(a.getByRole('alert')).toContainText('changed since the search');
    await open(a); await run(a); await dialog(a).getByRole('button', { name: 'Open match main.ts:1:8', exact: true }).click();
    await expect.poll(() => editor(a).evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd))).toBe('Foo');
    await expect(a.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  } finally { await first.close(); await second.close(); }
});
test('changing an option invalidates a pending response and incompatible server semantics fail visibly', async ({ page }) => {
  const room = `option-late-${crypto.randomUUID().slice(0, 12)}`; await page.goto(`/?room=${room}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await editor(page).fill('Foo foo'); let release: (() => void) | undefined; let intercepted = false, delivered = false;
  try {
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/search', async route => { const response = await route.fetch(); intercepted = true; await gate; await route.fulfill({ response }).catch(() => {}); delivered = true; });
    await open(page); await run(page); await expect.poll(() => intercepted).toBe(true);
    await dialog(page).getByRole('button', { name: 'Case sensitive', exact: true }).click(); release?.(); await expect.poll(() => delivered).toBe(true);
    await expect(dialog(page).getByRole('button', { name: /^Open match/ })).toHaveCount(0); await expect(dialog(page).getByRole('button', { name: 'Search', exact: true })).toBeEnabled();
    await page.unroute('**/search'); await run(page); await expect(dialog(page).getByRole('status')).toContainText('2 matches');
    await page.route('**/search', async route => { const response = await route.fetch(); const data = await response.json(); delete data.options; await route.fulfill({ response, json: data }); });
    await run(page); await expect(dialog(page).getByRole('alert')).toContainText('incompatible matching options'); await expect(dialog(page).getByRole('button', { name: /^Open match/ })).toHaveCount(0);
  } finally { release?.(); }
});
