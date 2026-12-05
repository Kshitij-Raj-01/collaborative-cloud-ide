import { test, expect, type Page } from '@playwright/test';
const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor', exact: true });
async function range(page: Page, start: number, end = start, direction: 'forward' | 'backward' = 'forward') {
  await editor(page).evaluate((element, args) => { element.focus(); (element as HTMLTextAreaElement).setSelectionRange(args.start, args.end, args.direction); element.dispatchEvent(new Event('select', { bubbles: true })); }, { start, end, direction });
}
async function selection(page: Page) {
  return editor(page).evaluate(element => { const input = element as HTMLTextAreaElement; return [input.selectionStart, input.selectionEnd, input.selectionDirection]; });
}
async function command(page: Page, label: string) {
  await page.getByRole('button', { name: 'Command palette', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Command palette', exact: true });
  await dialog.getByRole('combobox', { name: 'Find a command' }).fill(label);
  await dialog.getByRole('option', { name: label, exact: true }).click();
  await expect(dialog).not.toBeVisible(); await expect(editor(page)).toBeFocused();
}

test('keyboard and palette duplicate logical lines and restore backward selections through undo', async ({ page }, testInfo) => {
  await page.goto('/'); await editor(page).fill('aa\nbb\ncc'); await range(page, 1, 6, 'backward');
  await editor(page).press('Alt+Shift+ArrowDown'); await expect(editor(page)).toHaveValue('aa\nbb\naa\nbb\ncc');
  expect(await selection(page)).toEqual([7, 12, 'backward']);
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(page)).toHaveValue('aa\nbb\ncc');
  expect(await selection(page)).toEqual([1, 6, 'backward']);
  await command(page, 'Duplicate lines above'); await expect(editor(page)).toHaveValue('aa\nbb\naa\nbb\ncc'); expect(await selection(page)).toEqual([1, 6, 'backward']);
  await page.screenshot({ path: testInfo.outputPath('duplicate-lines-desktop.png'), fullPage: true });
  await editor(page).press('Control+z'); await expect(editor(page)).toHaveValue('aa\nbb\ncc');
  await editor(page).press('Control+Shift+z'); await expect(editor(page)).toHaveValue('aa\nbb\naa\nbb\ncc');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await page.reload();
  await expect(editor(page)).toHaveValue('aa\nbb\naa\nbb\ncc'); await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('empty/final lines, UTF-8 limits and composition guards keep edits explicit', async ({ page }) => {
  await page.goto('/'); await editor(page).fill(''); await editor(page).press('Alt+Shift+ArrowDown'); await expect(editor(page)).toHaveValue('\n');
  expect((await selection(page)).slice(0, 2)).toEqual([1, 1]); await editor(page).press('Control+z'); await expect(editor(page)).toBeEmpty();
  await editor(page).fill('\t🌍'); await range(page, 3); await editor(page).press('Alt+Shift+ArrowUp'); await expect(editor(page)).toHaveValue('\t🌍\n\t🌍');
  await editor(page).evaluate(element => element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await editor(page).evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, shiftKey: true, isComposing: true, bubbles: true })));
  await expect(editor(page)).toHaveValue('\t🌍\n\t🌍');
  await editor(page).evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
  const huge = '🌍'.repeat(25600); await editor(page).fill(huge); await range(page, 0);
  await editor(page).press('Alt+Shift+ArrowDown'); await expect(page.getByRole('alert')).toContainText('100 KiB'); await expect(editor(page)).toHaveValue(huge);
  await page.getByRole('button', { name: 'Close main.ts', exact: true }).click();
  await page.getByRole('button', { name: 'Command palette', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Command palette', exact: true }); await dialog.getByRole('combobox', { name: 'Find a command' }).fill('Duplicate');
  await expect(dialog.getByRole('option', { name: 'Duplicate lines above', exact: true })).toBeDisabled(); await expect(dialog.getByRole('option', { name: 'Duplicate lines below', exact: true })).toBeDisabled();
});

test('shared duplicate undo preserves a collaborator edit to the original lines', async ({ browser }) => {
  const first = await browser.newContext(), second = await browser.newContext();
  try {
    const a = await first.newPage(), b = await second.newPage(); const room = `duplicate-${crypto.randomUUID().slice(0, 12)}`;
    await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]);
    for (const page of [a, b]) await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await editor(a).fill('first\nsecond'); await expect(editor(b)).toHaveValue('first\nsecond');
    await range(a, 2); await editor(a).press('Alt+Shift+ArrowDown'); await expect(editor(b)).toHaveValue('first\nfirst\nsecond');
    await range(b, 2); await editor(b).pressSequentially('REMOTE'); await expect(editor(a)).toHaveValue('fiREMOTErst\nfirst\nsecond');
    await a.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(b)).toHaveValue('fiREMOTErst\nsecond');
    await b.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(a)).toHaveValue('first\nsecond');
  } finally { await first.close(); await second.close(); }
});

test('mobile palette duplicates a long final line and keeps the copied caret visible', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/');
  const source = Array.from({ length: 80 }, (_, index) => `line ${index}`).join('\n'); await editor(page).fill(source); await range(page, source.length);
  await page.getByRole('button', { name: 'Command palette', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Command palette', exact: true }); await dialog.getByRole('combobox', { name: 'Find a command' }).fill('Duplicate');
  await page.screenshot({ path: testInfo.outputPath('duplicate-lines-mobile.png'), fullPage: true });
  await dialog.getByRole('option', { name: 'Duplicate lines below', exact: true }).click();
  await expect(editor(page)).toHaveValue(source + '\nline 79'); await expect(editor(page)).toBeFocused();
  expect((await selection(page)).slice(0, 2)).toEqual([source.length + 8, source.length + 8]);
  expect(await editor(page).evaluate(element => element.scrollTop > 0)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
