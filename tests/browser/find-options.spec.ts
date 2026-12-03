import { test, expect, type Page } from '@playwright/test';
const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor', exact: true });
async function search(page: Page, query: string) {
  await editor(page).press('Control+h'); await page.getByRole('textbox', { name: 'Search text', exact: true }).fill(query);
}
async function ignoreCaseWords(page: Page) {
  await page.getByRole('button', { name: 'Case sensitive', exact: true }).click();
  await page.getByRole('button', { name: 'Whole word', exact: true }).click();
}
test('case and whole-word options control literal navigation and one-step Replace All', async ({ page }, testInfo) => {
  await page.goto('/'); await editor(page).fill('Foo foo food FOO _foo'); await editor(page).press('Control+Home'); await search(page, 'foo');
  const sensitive = page.getByRole('button', { name: 'Case sensitive', exact: true }), whole = page.getByRole('button', { name: 'Whole word', exact: true });
  await expect(sensitive).toHaveAttribute('aria-pressed', 'true'); await expect(whole).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.find-bar .match-count').first()).toContainText('of 3');
  await ignoreCaseWords(page); await expect(page.locator('.find-bar .match-count').first()).toContainText('of 3');
  await page.getByRole('button', { name: 'Next match', exact: true }).click(); expect(await editor(page).evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd))).toBe('Foo');
  await page.getByRole('button', { name: 'Previous match', exact: true }).click(); expect(await editor(page).evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd))).toBe('FOO');
  await page.getByRole('textbox', { name: 'Replacement text', exact: true }).fill('bar'); await page.screenshot({ path: testInfo.outputPath('find-options-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Replace all', exact: true }).click(); await expect(editor(page)).toHaveValue('bar bar food bar _foo');
  await expect(page.getByRole('status').filter({ hasText: 'Replaced 3 matches.' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(page)).toHaveValue('Foo foo food FOO _foo');
  await page.getByRole('button', { name: 'Redo', exact: true }).click(); await expect(editor(page)).toHaveValue('bar bar food bar _foo');
});
test('literal punctuation, Unicode boundaries and option changes clear replacement feedback without editing', async ({ page }) => {
  await page.goto('/'); await editor(page).fill('K k K _k a.b A.B axb'); await editor(page).press('Control+Home'); await search(page, 'k'); await ignoreCaseWords(page);
  await page.getByRole('textbox', { name: 'Replacement text', exact: true }).fill('$&'); await page.getByRole('button', { name: 'Replace next', exact: true }).click(); await expect(editor(page)).toHaveValue('$& k K _k a.b A.B axb');
  await page.getByRole('button', { name: 'Whole word', exact: true }).click(); await expect(page.getByRole('status').filter({ hasText: 'Replaced 1 match.' })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Search text', exact: true }).fill('a.b'); await expect(page.locator('.find-bar .match-count').first()).toContainText('of 2');
  await page.getByRole('textbox', { name: 'Replacement text', exact: true }).fill(''); await page.getByRole('button', { name: 'Replace all', exact: true }).click(); await expect(editor(page)).toHaveValue('$& k K _k   axb');
});
test('option-filtered replacements sync to peers and undo preserves their unrelated edits', async ({ browser }) => {
  const first = await browser.newContext(), second = await browser.newContext();
  try {
    const a = await first.newPage(), b = await second.newPage(), room = `find-opts-${crypto.randomUUID().slice(0, 12)}`;
    await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]); for (const page of [a, b]) await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await editor(a).fill('Foo food FOO'); await expect(editor(b)).toHaveValue('Foo food FOO'); await search(a, 'foo'); await ignoreCaseWords(a);
    await editor(b).press('Control+End'); await editor(b).pressSequentially(' PEER'); await expect(editor(a)).toHaveValue('Foo food FOO PEER');
    await a.getByRole('textbox', { name: 'Replacement text', exact: true }).fill('bar'); await a.getByRole('button', { name: 'Replace all', exact: true }).click(); await expect(editor(b)).toHaveValue('bar food bar PEER');
    await a.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(b)).toHaveValue('Foo food FOO PEER');
    await b.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(a)).toHaveValue('Foo food FOO');
  } finally { await first.close(); await second.close(); }
});
test('find options stay usable on mobile and preserve source while toggled', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/'); const source = 'Foo foo food'; await editor(page).fill(source); await search(page, 'foo'); await ignoreCaseWords(page);
  await expect(page.getByRole('button', { name: 'Case sensitive', exact: true })).toHaveAttribute('aria-pressed', 'false'); await expect(page.getByRole('button', { name: 'Whole word', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: testInfo.outputPath('find-options-mobile.png'), fullPage: true }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await expect(editor(page)).toHaveValue(source);
  await page.getByRole('button', { name: 'Close search', exact: true }).click(); await editor(page).press('Control+h'); await expect(page.getByRole('button', { name: 'Whole word', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
