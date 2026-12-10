import { test, expect, type Page, type Browser } from '@playwright/test';

const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor' });

async function pair(browser: Browser) {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const a = await contextA.newPage();
  const b = await contextB.newPage();
  const room = `cursor-${crypto.randomUUID().slice(0, 12)}`;
  await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]);
  await Promise.all([a, b].map(page => expect(page.getByTestId('connection-status')).toHaveText('Synced to local server')));
  return { a, b, contextA, contextB };
}

async function select(page: Page, start: number, end = start, backward = false) {
  await editor(page).focus();
  await editor(page).evaluate((input: HTMLTextAreaElement, selection) => {
    input.setSelectionRange(selection.start, selection.end, selection.backward ? 'backward' : 'forward');
    document.dispatchEvent(new Event('selectionchange'));
  }, { start, end, backward });
}

async function expectCaret(page: Page, offset: number) {
  await expect(page.getByTestId('remote-caret')).toHaveCount(1);
  await expect.poll(async () => {
    const input = await editor(page).evaluate((el: HTMLTextAreaElement, at) => {
      const style = getComputedStyle(el);
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d')!;
      context.font = style.font;
      const prefix = el.value.slice(0, at);
      const line = prefix.split('\n').length - 1;
      const columnText = prefix.slice(prefix.lastIndexOf('\n') + 1);
      const rect = el.getBoundingClientRect();
      return {
        left: rect.left + Number.parseFloat(style.paddingLeft) + context.measureText(columnText).width - el.scrollLeft,
        top: rect.top + Number.parseFloat(style.paddingTop) + line * Number.parseFloat(style.lineHeight) - el.scrollTop,
      };
    }, offset);
    const actual = await page.getByTestId('remote-caret').boundingBox();
    return actual ? Math.max(Math.abs(actual.x - input.left), Math.abs(actual.y - input.top)) : Infinity;
  }).toBeLessThan(1.5);
}

test('remote carets and multi-line selections follow edits, direction and departure', async ({ browser }, testInfo) => {
  const { a, b, contextA, contextB } = await pair(browser);
  try {
    await editor(a).fill('alpha\nHello World\nomega\n');
    await expect(editor(b)).toHaveValue('alpha\nHello World\nomega\n');
    await select(b, 12);
    await expectCaret(a, 12);
    await select(b, 2, 20, true);
    await expect(a.getByTestId('remote-selection')).toHaveCount(3);
    await expectCaret(a, 2);
    await expect(a.getByTestId('remote-caret')).toContainText('Developer');
    await a.emulateMedia({ colorScheme: 'dark' });
    await a.screenshot({ path: testInfo.outputPath('presence-dark.png'), fullPage: true });
    await a.emulateMedia({ colorScheme: 'light' });
    await a.screenshot({ path: testInfo.outputPath('presence-light.png'), fullPage: true });
    // Local typing must pass through the decorative selection overlay.
    await editor(a).press('Home');
    await editor(a).press('Control+Home');
    await editor(a).pressSequentially('Team ');
    await expectCaret(a, 7);
    await contextB.close();
    await expect(a.getByTestId('remote-caret')).toHaveCount(0);
    await expect(a.getByTestId('remote-selection')).toHaveCount(0);
  } finally { await contextA.close(); await contextB.close(); }
});

test('carets stay aligned after vertical/horizontal scrolling and resizing', async ({ browser }) => {
  const { a, b, contextA, contextB } = await pair(browser);
  try {
    const content = Array.from({ length: 80 }, (_, i) => `${i}: ${'x'.repeat(250)}`).join('\n');
    await editor(a).fill(content);
    await expect(editor(b)).toHaveValue(content);
    const offset = content.indexOf('25: ') + 120;
    await select(b, offset);
    await editor(a).evaluate((input: HTMLTextAreaElement) => { input.scrollTop = 24 * 23; input.scrollLeft = 700; input.dispatchEvent(new Event('scroll')); });
    await expectCaret(a, offset);
    await a.setViewportSize({ width: 390, height: 844 });
    // The narrower viewport can clip column 120. Bring it into view before
    // asserting its position; offscreen remote carets are intentionally hidden.
    await editor(a).evaluate((input: HTMLTextAreaElement) => {
      const style = getComputedStyle(input);
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d')!;
      context.font = style.font;
      input.scrollLeft = Math.max(0, context.measureText('25: ' + 'x'.repeat(116)).width - input.clientWidth / 2);
      input.dispatchEvent(new Event('scroll'));
    });
    await expectCaret(a, offset);
    await a.getByTestId('remote-caret').evaluate(el => {
      const rect = el.getBoundingClientRect();
      const target = document.elementFromPoint(rect.left + 1, rect.top + 5);
      if (!(target instanceof HTMLTextAreaElement)) throw new Error('Overlay blocked native input');
    });
    await editor(a).evaluate((input: HTMLTextAreaElement) => { input.scrollTop = 0; input.scrollLeft = 0; input.dispatchEvent(new Event('scroll')); });
    await expect(a.getByTestId('remote-caret')).toHaveCount(0);
  } finally { await contextA.close(); await contextB.close(); }
});

test('empty final lines, emoji and tabs are measured without corrupting input', async ({ browser }) => {
  const { a, b, contextA, contextB } = await pair(browser);
  try {
    const content = 'Hello \u{1f600}\n\tWorld\n';
    await editor(a).fill(content);
    await expect(editor(b)).toHaveValue(content);
    await select(b, content.length);
    await expectCaret(a, content.length);
    const emptyLine = await a.getByTestId('remote-caret').boundingBox();
    // Before and after a tab should differ by exactly a two-space tab stop.
    await select(b, content.indexOf('World'));
    // Wait for the new remote selection to be painted before measuring it.
    await expect.poll(async () => (await a.getByTestId('remote-caret').boundingBox())?.x).toBeGreaterThan(emptyLine!.x + 5);
    const afterTab = await a.getByTestId('remote-caret').boundingBox();
    await select(b, content.indexOf('\t'));
    await expect.poll(async () => (await a.getByTestId('remote-caret').boundingBox())?.x).toBeLessThan(afterTab!.x - 5);
    await select(b, 8); // after the surrogate-pair emoji
    await expectCaret(a, 8);
    await expect(editor(a)).toHaveValue(content);
  } finally { await contextA.close(); await contextB.close(); }
});

test('overlays hide during local composition and offline state, then recover', async ({ browser }) => {
  const { a, b, contextA, contextB } = await pair(browser);
  try {
    await editor(a).fill('Hello');
    await expect(editor(b)).toHaveValue('Hello');
    await select(b, 3);
    await expectCaret(a, 3);
    await editor(a).evaluate(input => input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
    await expect(a.getByTestId('remote-caret')).toHaveCount(0);
    await editor(a).evaluate(input => input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
    await expectCaret(a, 3);
    await contextA.setOffline(true);
    await expect(a.getByTestId('connection-status')).toContainText('Disconnected');
    await expect(a.getByTestId('remote-caret')).toHaveCount(0);
    await contextA.setOffline(false);
    await expect(a.getByTestId('connection-status')).toHaveText('Synced to local server');
    await expectCaret(a, 3);
  } finally { await contextA.close(); await contextB.close(); }
});
