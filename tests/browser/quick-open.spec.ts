import { test, expect, type Page } from '@playwright/test';
const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor' });
const picker = (page: Page) => page.getByRole('dialog', { name: 'Quick open file', exact: true });
const query = (page: Page) => picker(page).getByRole('combobox', { name: 'File name or path' });
async function seed(page: Page) {
  await page.addInitScript(() => {
    const entry = (id: string, name: string, parentId: string | null = null, kind = 'file') => ({ id, name, parentId, kind, deleted: false });
    localStorage.setItem('coderoom.workspace.local.v1', JSON.stringify({ tree: { version: 1, entries: [entry('main', 'main.ts'), entry('src', 'src', null, 'folder'), entry('lib', 'lib', null, 'folder'), entry('app-a', 'app.ts', 'src'), entry('app-b', 'app.ts', 'lib')] }, contents: { main: 'original main', 'app-a': 'source app', 'app-b': 'library app' } }));
  }); await page.goto('/');
}

test('Quick Open keyboard navigation reopens closed buffers with their unsaved text and undo intact', async ({ page }) => {
  await seed(page); await editor(page).fill('changed main'); await editor(page).press('Control+p'); await expect(query(page)).toBeFocused(); await query(page).fill('app'); await expect(picker(page).getByRole('option')).toHaveCount(2);
  await query(page).press('ArrowUp'); await expect(picker(page).getByRole('option', { selected: true })).toContainText('src/app.ts'); await query(page).press('ArrowDown'); await expect(picker(page).getByRole('option', { selected: true })).toContainText('lib/app.ts'); await query(page).press('ArrowDown'); await query(page).press('Enter'); await expect(picker(page)).not.toBeVisible(); await expect(editor(page)).toHaveValue('source app'); await expect(editor(page)).toBeFocused();
  await editor(page).press('Control+p'); await query(page).fill('MAIN'); await query(page).press('Enter'); await expect(editor(page)).toHaveValue('changed main'); await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(page)).toHaveValue('original main'); await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await page.getByRole('button', { name: 'Close main.ts', exact: true }).click(); await expect(editor(page)).toHaveValue('source app'); await editor(page).press('Control+p'); await query(page).fill('main.ts'); await query(page).press('Enter'); await expect(editor(page)).toHaveValue('changed main'); await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
});

test('Quick Open supports empty tabs, no matches, Escape focus and desktop/mobile paths', async ({ page }, testInfo) => {
  await seed(page); await editor(page).press('Control+p'); await query(page).fill('app'); await page.screenshot({ path: testInfo.outputPath('quick-open-desktop.png'), fullPage: true }); await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: testInfo.outputPath('quick-open-mobile.png'), fullPage: true }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await query(page).press('Control+p'); await expect(query(page)).toHaveValue('app'); await query(page).fill('missing'); await expect(picker(page).getByRole('status')).toContainText('No matching files.'); await query(page).press('Enter'); await expect(picker(page)).toBeVisible(); await query(page).press('Escape'); await expect(picker(page)).not.toBeVisible(); await expect(editor(page)).toBeFocused();
  await page.getByRole('button', { name: 'Close main.ts', exact: true }).click(); await expect(editor(page)).toHaveCount(0); await page.getByRole('button', { name: 'Quick open file', exact: true }).click(); await query(page).fill('src\\app'); await picker(page).getByRole('option').click(); await expect(editor(page)).toHaveValue('source app');
});

test('Quick Open does not navigate during composition in either the editor or picker', async ({ page }) => {
  await seed(page); await editor(page).evaluate(el => el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))); await expect(page.getByRole('button', { name: 'Quick open file', exact: true })).toBeDisabled(); await expect(page.getByRole('button', { name: 'Go to line', exact: true })).toBeDisabled(); await editor(page).evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'p', ctrlKey: true, isComposing: true }))); await expect(picker(page)).not.toBeVisible(); await editor(page).evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
  await editor(page).press('Control+p'); await query(page).fill('app'); await query(page).evaluate(el => { el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', isComposing: true })); }); await expect(picker(page)).toBeVisible(); await expect(editor(page)).toHaveValue('original main'); await query(page).evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }))); await query(page).press('Enter'); await expect(editor(page)).toHaveValue('library app');
});

test('shared Quick Open follows remote renames and deletions without leaking other rooms', async ({ browser }) => {
  const aContext = await browser.newContext(); const bContext = await browser.newContext();
  try {
    const room = `quick-${crypto.randomUUID().slice(0, 12)}`; const a = await aContext.newPage(); const b = await bContext.newPage(); await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]);
    for (const page of [a, b]) await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await a.getByRole('button', { name: 'New file', exact: true }).click(); await a.getByRole('textbox', { name: 'Entry name' }).fill('unique.ts'); await a.getByRole('button', { name: 'Create', exact: true }).click(); await editor(a).fill('shared unique content'); await expect(b.getByRole('button', { name: 'Open unique.ts', exact: true })).toBeVisible();
    await editor(b).press('Control+p'); await query(b).fill('unique'); await expect(picker(b).getByRole('option')).toContainText('unique.ts');
    await a.getByRole('button', { name: 'Rename unique.ts', exact: true }).click(); await a.getByRole('textbox', { name: 'Entry name' }).fill('renamed.ts'); await a.getByRole('button', { name: 'Rename', exact: true }).click(); await expect(picker(b).getByRole('option')).toHaveCount(0); await query(b).fill('renamed'); await expect(picker(b).getByRole('option')).toContainText('renamed.ts');
    await a.getByRole('button', { name: 'Delete renamed.ts', exact: true }).click(); await a.getByRole('button', { name: 'Confirm delete', exact: true }).click(); await expect(picker(b).getByRole('option')).toHaveCount(0); await query(b).press('Enter'); await expect(picker(b)).toBeVisible(); await query(b).press('Escape');
    await b.goto(`/?room=${room}-other`); await expect(b.getByTestId('connection-status')).toHaveText('Synced to local server'); await editor(b).press('Control+p'); await query(b).fill('renamed'); await expect(picker(b).getByRole('option')).toHaveCount(0);
  } finally { await aContext.close(); await bContext.close(); }
});
