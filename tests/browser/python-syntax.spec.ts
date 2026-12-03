import { test, expect, type Page } from '@playwright/test';
const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor', exact: true });
const layer = (page: Page) => page.getByTestId('syntax-layer');
async function rename(page: Page, before: string, after: string) {
  await page.getByRole('button', { name: `Rename ${before}`, exact: true }).click();
  await page.getByRole('textbox', { name: 'Entry name' }).fill(after);
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
}

test('Python source colors are lossless, source-safe and usable on desktop/mobile', async ({ page }, testInfo) => {
  await page.goto('/'); await rename(page, 'main.ts', 'main.py');
  const source = '# Python demo\nasync def greet(name):\n\tmessage = f"Hello {name} 🌍"\n\tvalue = 0xFF + .5j\n\treturn True\n\nnote = """<script>window.pythonSyntaxAttack = 1</script>\n# still a string"""\n';
  await editor(page).fill(source);
  await expect(editor(page)).toHaveClass(/syntax-input/); await expect(layer(page).locator('pre')).toHaveText(source, { useInnerText: false });
  await expect(layer(page).locator('.syntax-keyword')).toHaveText(['async', 'def', 'return']);
  await expect(layer(page).locator('.syntax-comment')).toHaveText('# Python demo');
  await expect(layer(page).locator('.syntax-number')).toHaveText(['0xFF', '.5j']);
  await expect(layer(page).locator('.syntax-literal')).toHaveText('True');
  await expect(layer(page).locator('script')).toHaveCount(0); expect(await page.evaluate(() => (window as unknown as { pythonSyntaxAttack?: number }).pythonSyntaxAttack)).toBeUndefined();
  await editor(page).press('Control+a'); expect(await editor(page).evaluate((element: HTMLTextAreaElement) => element.value.slice(element.selectionStart, element.selectionEnd))).toBe(source);
  await editor(page).press('Control+Home');
  await page.emulateMedia({ colorScheme: 'dark' }); await page.screenshot({ path: testInfo.outputPath('python-syntax-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: testInfo.outputPath('python-syntax-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(page)).not.toHaveValue(source);
  await page.getByRole('button', { name: 'Redo', exact: true }).click(); await expect(editor(page)).toHaveValue(source);
});

test('Python coloring tracks scroll and filename mode without interfering with composition or forced colors', async ({ page }) => {
  await page.goto('/'); await rename(page, 'main.ts', 'main.PY');
  const source = Array.from({ length: 80 }, (_, i) => `value_${i} = "${'x'.repeat(180)}"\t# 🌍`).join('\n'); await editor(page).fill(source);
  await editor(page).evaluate((input: HTMLTextAreaElement) => { input.scrollTop = 500; input.scrollLeft = 250; input.dispatchEvent(new Event('scroll')); });
  const aligned = () => page.evaluate(() => {
    const input = document.querySelector<HTMLTextAreaElement>('#code-editor')!, pre = document.querySelector<HTMLElement>('.syntax-content')!;
    const viewport = document.querySelector<HTMLElement>('.syntax-layer')!;
    const a = getComputedStyle(input), b = getComputedStyle(pre), matrix = new DOMMatrixReadOnly(b.transform);
    return a.font === b.font && a.lineHeight === b.lineHeight && a.tabSize === b.tabSize && Math.abs(matrix.m41 + input.scrollLeft) < 1 && Math.abs(matrix.m42 + input.scrollTop) < 1 && Math.abs(viewport.getBoundingClientRect().width - input.clientWidth) < 1;
  });
  await expect.poll(aligned).toBe(true); await page.setViewportSize({ width: 900, height: 700 }); await expect.poll(aligned).toBe(true);
  await editor(page).evaluate(element => element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await expect(layer(page)).not.toBeVisible(); await expect(editor(page)).not.toHaveClass(/syntax-input/);
  await editor(page).evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
  await expect(layer(page)).toBeVisible(); await expect(editor(page)).toHaveValue(source);
  await page.emulateMedia({ forcedColors: 'active' }); await expect(layer(page)).not.toBeVisible(); expect(await editor(page).evaluate(element => getComputedStyle(element).color)).not.toBe('rgba(0, 0, 0, 0)');
  await page.emulateMedia({ forcedColors: 'none' }); await rename(page, 'main.PY', 'data.json'); await editor(page).fill('{"key": true}'); await expect(layer(page).locator('.syntax-property')).toHaveText('"key"');
  await rename(page, 'data.json', 'notes.txt'); await expect(layer(page)).not.toBeVisible(); await expect(editor(page)).not.toHaveClass(/syntax-input/); await expect(editor(page)).toHaveValue('{"key": true}');
});

test('a shared rename enables Python colors in both browsers and preserves independent undo', async ({ browser }) => {
  const first = await browser.newContext(), second = await browser.newContext();
  try {
    const a = await first.newPage(), b = await second.newPage(), room = `python-colors-${crypto.randomUUID().slice(0, 12)}`;
    await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]); for (const page of [a, b]) await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    const source = 'def greet():\n    return True'; await editor(a).fill(source); await expect(editor(b)).toHaveValue(source); await rename(a, 'main.ts', 'main.py');
    for (const page of [a, b]) { await expect(page.getByRole('tab', { name: 'main.py', exact: true })).toBeVisible(); await expect(layer(page).locator('.syntax-keyword')).toHaveText(['def', 'return']); }
    await expect(b.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await editor(b).press('Control+End'); await editor(b).pressSequentially(' # peer'); await expect(layer(a).locator('.syntax-comment')).toHaveText('# peer');
    await b.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(layer(a).locator('.syntax-comment')).toHaveCount(0); await expect(editor(a)).toHaveValue(source);
    await a.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(b)).toBeEmpty(); await expect(layer(b).locator('.syntax-keyword')).toHaveCount(0);
  } finally { await first.close(); await second.close(); }
});
