import { test, expect, type Page } from '@playwright/test';
const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor', exact: true });
async function range(page: Page, start: number, end = start, direction: 'forward' | 'backward' = 'forward') {
  await editor(page).evaluate((input: HTMLTextAreaElement, selection) => { input.focus(); input.setSelectionRange(selection.start, selection.end, selection.direction); }, { start, end, direction });
}
async function selection(page: Page) { return editor(page).evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd, input.selectionDirection]); }
async function command(page: Page, name: string) {
  await page.getByRole('button', { name: 'Command palette', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Command palette', exact: true }); await dialog.getByRole('combobox', { name: 'Find a command' }).fill(name);
  await dialog.getByRole('option', { name, exact: true }).click(); await expect(dialog).not.toBeVisible(); await expect(editor(page)).toBeFocused();
}
test('block indentation preserves native selection direction and one-step undo through keyboard and palette', async ({ page }, testInfo) => {
  await page.goto('/'); await editor(page).fill('a\nb\nc'); await range(page, 0, 4, 'backward');
  await editor(page).press('Tab'); await expect(editor(page)).toHaveValue('  a\n  b\nc'); expect(await selection(page)).toEqual([2, 8, 'backward']);
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(page)).toHaveValue('a\nb\nc'); expect(await selection(page)).toEqual([0, 4, 'backward']);
  await command(page, 'Indent'); await expect(editor(page)).toHaveValue('  a\n  b\nc'); expect(await selection(page)).toEqual([2, 8, 'backward']);
  await page.screenshot({ path: testInfo.outputPath('indentation-desktop.png'), fullPage: true });
  await command(page, 'Outdent'); await expect(editor(page)).toHaveValue('a\nb\nc'); expect(await selection(page)).toEqual([0, 4, 'backward']);
  await editor(page).press('Control+z'); await expect(editor(page)).toHaveValue('  a\n  b\nc');
  await editor(page).press('Control+Shift+z'); await expect(editor(page)).toHaveValue('a\nb\nc');
  await editor(page).press('Escape'); await editor(page).press('Tab'); await expect(editor(page)).not.toBeFocused();
});

test('caret outdent, no-op history, composition and growth limits preserve source', async ({ page }) => {
  await page.goto('/'); await editor(page).fill('plain'); await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await page.reload();
  await range(page, 0); await editor(page).press('Shift+Tab'); await expect(editor(page)).toHaveValue('plain'); await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await editor(page).fill('  body'); await range(page, 0); await editor(page).press('Shift+Tab'); await expect(editor(page)).toHaveValue('body');
  await editor(page).press('Control+z'); await expect(editor(page)).toHaveValue('  body');
  await editor(page).evaluate(input => input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await editor(page).evaluate(input => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', isComposing: true, bubbles: true })));
  await expect(editor(page)).toHaveValue('  body'); await editor(page).evaluate(input => input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
  const huge = 'a'.repeat(102400); await editor(page).fill(huge); await editor(page).press('Control+a'); await editor(page).press('Tab'); await expect(page.getByRole('alert')).toContainText('100 KiB'); await expect(editor(page)).toHaveValue(huge);
  await page.getByRole('button', { name: 'Close main.ts', exact: true }).click(); await page.getByRole('button', { name: 'Command palette', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Command palette', exact: true }); await dialog.getByRole('combobox', { name: 'Find a command' }).fill('indent');
  await expect(dialog.getByRole('option', { name: 'Indent', exact: true })).toBeDisabled(); await expect(dialog.getByRole('option', { name: 'Outdent', exact: true })).toBeDisabled();
});

test('offline indentation and peer body replacement converge without deleting or reseeding the body', async ({ browser }) => {
  const first = await browser.newContext(), second = await browser.newContext();
  try {
    const a = await first.newPage(), b = await second.newPage(), room = `indent-${crypto.randomUUID().slice(0, 12)}`;
    await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]); for (const page of [a, b]) await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await editor(a).fill('alpha\nbeta'); await expect(editor(b)).toHaveValue('alpha\nbeta');
    await first.setOffline(true); await expect(a.getByTestId('connection-status')).toHaveText(/Disconnected/);
    await range(a, 0, 10); await editor(a).press('Tab'); await expect(editor(a)).toHaveValue('  alpha\n  beta');
    await range(b, 1, 2); await editor(b).pressSequentially('REMOTE'); await expect(editor(b)).toHaveValue('aREMOTEpha\nbeta');
    await first.setOffline(false); await expect(editor(a)).toHaveValue('  aREMOTEpha\n  beta'); await expect(editor(b)).toHaveValue('  aREMOTEpha\n  beta');
    await a.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(b)).toHaveValue('aREMOTEpha\nbeta');
    await b.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(a)).toHaveValue('alpha\nbeta');
  } finally { await first.setOffline(false); await first.close(); await second.close(); }
});

test('mobile palette indents and outdents selected lines without needing a Tab key', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/'); await editor(page).fill('first\nsecond'); await range(page, 0, 12);
  await page.getByRole('button', { name: 'Command palette', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Command palette', exact: true });
  await dialog.getByRole('combobox', { name: 'Find a command' }).fill('indent'); await page.screenshot({ path: testInfo.outputPath('indentation-mobile.png'), fullPage: true });
  await dialog.getByRole('option', { name: 'Indent', exact: true }).click(); await expect(editor(page)).toHaveValue('  first\n  second');
  await command(page, 'Outdent'); await expect(editor(page)).toHaveValue('first\nsecond'); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
