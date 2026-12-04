import { test, expect, type Page } from '@playwright/test';
const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor', exact: true });
async function range(page: Page, start: number, end = start, direction: 'forward' | 'backward' = 'forward') {
  await editor(page).evaluate((input: HTMLTextAreaElement, value) => { input.focus(); input.setSelectionRange(value.start, value.end, value.direction); }, { start, end, direction });
}
async function selection(page: Page) { return editor(page).evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd, input.selectionDirection]); }
async function trim(page: Page) {
  await page.getByRole('button', { name: 'Command palette', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Command palette', exact: true });
  await dialog.getByRole('combobox', { name: 'Find a command' }).fill('Trim trailing whitespace');
  await dialog.getByRole('option', { name: 'Trim trailing whitespace', exact: true }).click();
  await expect(dialog).not.toBeVisible(); await expect(editor(page)).toBeFocused();
}
test('explicit cleanup preserves backward selection and one-step undo, then saved reload starts fresh', async ({ page }) => {
  await page.goto('/'); const source = '  α  \n\t \n🌍\t\nlast  \t'; await editor(page).fill(source); await range(page, 4, source.length, 'backward');
  await trim(page); const clean = '  α\n\n🌍\nlast'; await expect(editor(page)).toHaveValue(clean); expect(await selection(page)).toEqual([3, clean.length, 'backward']);
  await editor(page).press('Control+z'); await expect(editor(page)).toHaveValue(source); expect(await selection(page)).toEqual([4, source.length, 'backward']);
  await editor(page).press('Control+Shift+z'); await expect(editor(page)).toHaveValue(clean);
  await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await page.reload(); await expect(editor(page)).toHaveValue(clean); await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await trim(page); await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});
test('cleanup is disabled without an active file and during composition; cancel and save do not trim implicitly', async ({ page }) => {
  await page.goto('/'); const source = 'keep  \n'; await editor(page).fill(source);
  await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await expect(editor(page)).toHaveValue(source);
  await editor(page).evaluate(input => input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await expect(page.getByRole('button', { name: 'Command palette', exact: true })).toBeDisabled(); await expect(editor(page)).toHaveValue(source);
  await editor(page).evaluate(input => input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
  await page.getByRole('button', { name: 'Command palette', exact: true }).click();
  await page.getByRole('combobox', { name: 'Find a command' }).fill('Trim trailing whitespace'); await page.getByRole('combobox', { name: 'Find a command' }).press('Escape'); await expect(editor(page)).toHaveValue(source);
  await page.getByRole('button', { name: 'Close main.ts', exact: true }).click(); await page.getByRole('button', { name: 'Command palette', exact: true }).click();
  await page.getByRole('combobox', { name: 'Find a command' }).fill('Trim trailing whitespace'); await expect(page.getByRole('option', { name: 'Trim trailing whitespace', exact: true })).toBeDisabled();
});
test('offline cleanup preserves concurrent peer edits and independent undo', async ({ browser }) => {
  const first = await browser.newContext(), second = await browser.newContext();
  try {
    const a = await first.newPage(), b = await second.newPage(), room = `trim-${crypto.randomUUID().slice(0, 12)}`;
    await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]); for (const page of [a, b]) await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await editor(a).fill('alpha  \nbeta\t'); await expect(editor(b)).toHaveValue('alpha  \nbeta\t');
    await first.setOffline(true); await expect(a.getByTestId('connection-status')).toHaveText(/Disconnected/); await trim(a); await expect(editor(a)).toHaveValue('alpha\nbeta');
    await range(b, 1, 2); await editor(b).pressSequentially('REMOTE');
    await first.setOffline(false); await expect(editor(a)).toHaveValue('aREMOTEpha\nbeta'); await expect(editor(b)).toHaveValue('aREMOTEpha\nbeta');
    await a.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(b)).toHaveValue('aREMOTEpha  \nbeta\t');
    await b.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(a)).toHaveValue('alpha  \nbeta\t');
  } finally { await first.setOffline(false); await first.close(); await second.close(); }
});
test('mobile palette trims the whole active file and reveals a clamped final caret', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/'); const source = 'line  \n'.repeat(80) + '🌍  ';
  await editor(page).fill(source); await range(page, source.length); await trim(page); const clean = 'line\n'.repeat(80) + '🌍';
  await expect(editor(page)).toHaveValue(clean); expect((await selection(page)).slice(0, 2)).toEqual([clean.length, clean.length]);
  await expect(page.getByRole('button', { name: 'Go to line', exact: true })).toHaveText('Ln 81, Col 3');
  expect(await editor(page).evaluate(input => input.scrollTop > 0)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('trim-whitespace-mobile.png'), fullPage: true });
});
