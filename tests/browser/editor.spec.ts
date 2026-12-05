import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => { await page.goto('/'); });

test('typing, selection replacement, undo and redo work through native input', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('Hello World');
  await editor.press('Home');
  // Word-navigation shortcuts stop at different whitespace boundaries on Linux/Windows.
  for (let offset = 0; offset < 'Hello '.length; offset++) await editor.press('ArrowRight');
  await editor.press('Shift+End');
  await expect.poll(() => editor.evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd))).toBe('World');
  await editor.pressSequentially('Earth');
  await expect(editor).toHaveValue('Hello Earth');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('Hello World');
  await editor.press('Control+Shift+z');
  await expect(editor).toHaveValue('Hello Earth');
});

test('indent, autoindent, outdent and escape-tab preserve navigation', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('hello');
  await editor.press('Home');
  await editor.press('Tab');
  await expect(editor).toHaveValue('  hello');
  await editor.press('End');
  await editor.press('Enter');
  await expect(editor).toHaveValue('  hello\n  ');
  await editor.press('Shift+Tab');
  await expect(editor).toHaveValue('  hello\n');
  await editor.press('Escape');
  await editor.press('Tab');
  await expect(editor).not.toBeFocused();
});

test('find searches literal content and selects the next match', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('a.b x a.b');
  await editor.press('Control+f');
  await page.getByRole('textbox', { name: 'Search text' }).fill('a.b');
  await page.getByRole('button', { name: 'Next match', exact: true }).click();
  const selected = await editor.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));
  expect(selected).toBe('a.b');
  await expect(page.getByRole('search')).toContainText('of 2');
});

test('saved browser draft restores on reload with a fresh undo history', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('const message = "नमस्ते 👩‍💻";');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.reload();
  await expect(editor).toHaveValue('const message = "नमस्ते 👩‍💻";');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('composition is committed once as a single undoable action', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('Hello ');
  await editor.press('End');
  await editor.evaluate((el: HTMLTextAreaElement) => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(el, 'Hello नमस्ते');
    el.setSelectionRange(el.value.length, el.value.length);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', isComposing: true, data: 'नमस्ते' }));
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'नमस्ते' }));
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'नमस्ते' }));
  });
  await expect(editor).toHaveValue('Hello नमस्ते');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(editor).toHaveValue('Hello ');
});

test('native history events route through the application undo manager', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('first');
  await editor.press('End');
  await editor.press('ArrowLeft');
  await editor.pressSequentially('!');
  await editor.evaluate((el: HTMLTextAreaElement) => {
    el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'historyUndo' }));
  });
  await expect(editor).toHaveValue('first');
});

test('oversized input is rejected without losing the previous text', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('keep me');
  await editor.fill('x'.repeat(102401));
  await expect(editor).toHaveValue('keep me');
  await expect(page.getByRole('alert')).toContainText('100 KiB');
});

test('download exports current content and narrow layout remains usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('export const answer = 42;');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('main.ts');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('emoji input and deletion keep valid text and a single application history', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('Hello ');
  await editor.press('End');
  await editor.press('ArrowLeft');
  await editor.press('ArrowRight');
  await page.keyboard.insertText('😀');
  await expect(editor).toHaveValue('Hello 😀');
  await editor.press('ArrowLeft');
  await editor.press('ArrowRight');
  await editor.press('Backspace');
  await expect(editor).toHaveValue('Hello ');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('Hello 😀');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('Hello ');
});

test('workspace renders without runtime errors at desktop and narrow widths', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1440, height: 960 });
  await expect(page.getByRole('textbox', { name: 'Code editor' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('narrow.png'), fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.screenshot({ path: testInfo.outputPath('light.png'), fullPage: true });
  expect(errors).toEqual([]);
});


test('literal replace next and all have separate undo steps and support empty deletion', async ({ page }, testInfo) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' }); await editor.fill('a.b a.b A.B'); await editor.press('Home'); await editor.press('Control+h');
  await page.getByRole('textbox', { name: 'Search text' }).fill('a.b'); await page.getByRole('textbox', { name: 'Replacement text' }).fill('$&🌍');
  await page.getByRole('button', { name: 'Replace next', exact: true }).click(); await expect(editor).toHaveValue('$&🌍 a.b A.B'); await expect(page.getByRole('search')).toContainText('Replaced 1 match.');
  await page.getByRole('button', { name: 'Replace all', exact: true }).click(); await expect(editor).toHaveValue('$&🌍 $&🌍 A.B'); await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor).toHaveValue('$&🌍 a.b A.B'); await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor).toHaveValue('a.b a.b A.B');
  await page.getByRole('textbox', { name: 'Replacement text' }).fill('Hi'); await page.getByRole('button', { name: 'Replace all', exact: true }).click(); await expect(editor).toHaveValue('Hi Hi A.B'); await expect(page.getByRole('search')).toContainText('Replaced 2 matches.');
  await page.screenshot({ path: testInfo.outputPath('replace-desktop.png'), fullPage: true }); await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: testInfo.outputPath('replace-mobile.png'), fullPage: true }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await page.getByRole('textbox', { name: 'Replacement text' }).fill(''); await page.getByRole('button', { name: 'Replace all', exact: true }).click(); await expect(editor).toHaveValue('  A.B'); await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor).toHaveValue('a.b a.b A.B');
  await page.getByRole('textbox', { name: 'Search text' }).fill(''); await expect(page.getByRole('button', { name: 'Replace all', exact: true })).toBeDisabled(); await page.getByRole('textbox', { name: 'Replacement text' }).press('Escape'); await expect(page.getByRole('search')).toHaveCount(0); await expect(editor).toBeFocused();
});

test('replacement growth is rejected atomically and replacement is disabled during composition', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: 'Code editor' }); const original = await editor.inputValue(); await editor.fill('a'.repeat(100 * 1024)); await editor.press('Control+h');
  await page.getByRole('textbox', { name: 'Search text' }).fill('a'); await page.getByRole('textbox', { name: 'Replacement text' }).fill('aa'); await page.getByRole('button', { name: 'Replace all', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('100 KiB'); await expect(editor).toHaveValue('a'.repeat(100 * 1024)); await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor).toHaveValue(original);
  await editor.fill('a a'); await editor.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))); await expect(page.getByRole('button', { name: 'Replace next', exact: true })).toBeDisabled(); await expect(page.getByRole('button', { name: 'Replace all', exact: true })).toBeDisabled(); await editor.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }))); await expect(editor).toHaveValue('a a'); await expect(page.getByRole('button', { name: 'Replace all', exact: true })).toBeEnabled();
});
