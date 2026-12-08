import { test, expect, type Page, type Browser } from '@playwright/test';

const editor = (page: Page) => page.getByRole('textbox', { name: 'Code editor' });
const synced = (page: Page) => expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
const roomName = () => `test-${crypto.randomUUID().slice(0, 12)}`;

async function pair(browser: Browser) {
  const aContext = await browser.newContext();
  const bContext = await browser.newContext();
  const a = await aContext.newPage();
  const b = await bContext.newPage();
  const room = roomName();
  await Promise.all([a.goto(`/?room=${room}`), b.goto(`/?room=${room}`)]);
  await Promise.all([synced(a), synced(b)]);
  return { a, b, aContext, bContext, room };
}

test('two independent browsers synchronize edits and undo only their own changes', async ({ browser }, testInfo) => {
  const { a, b, aContext, bContext } = await pair(browser);
  try {
    await editor(a).fill('Hello World');
    await expect(editor(b)).toHaveValue('Hello World');
    await expect(b.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await editor(a).press('Home');
    // Select the same exact range on every OS before testing replacement/sync.
    for (let offset = 0; offset < 'Hello '.length; offset++) await editor(a).press('ArrowRight');
    await editor(a).press('Shift+End');
    await expect.poll(() => editor(a).evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd))).toBe('World');
    await editor(a).pressSequentially('Earth');
    await expect(editor(b)).toHaveValue('Hello Earth');
    await editor(b).press('Home');
    await editor(b).pressSequentially('Team ');
    await expect(editor(a)).toHaveValue('Team Hello Earth');
    await a.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(editor(a)).toHaveValue('Team Hello World');
    await expect(editor(b)).toHaveValue('Team Hello World');
    await b.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(editor(a)).toHaveValue('Hello World');
    await expect(a.getByRole('complementary', { name: 'Workspace explorer' })).toBeVisible();
    await expect(a.getByLabel('Collaborators')).toContainText('2 in this session');
    await a.screenshot({ path: testInfo.outputPath('shared-desktop.png'), fullPage: true });
    await a.setViewportSize({ width: 390, height: 844 });
    await a.screenshot({ path: testInfo.outputPath('shared-narrow.png'), fullPage: true });
    expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await aContext.close(); await bContext.close(); }
});

test('three browsers converge across 100 edits and record local visibility latency', async ({ browser }, testInfo) => {
  test.setTimeout(120000);
  const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
  try {
    const pages = await Promise.all(contexts.map(context => context.newPage()));
    const room = roomName();
    await Promise.all(pages.map(page => page.goto(`/?room=${room}`)));
    await Promise.all(pages.map(page => synced(page)));
    const samples: number[] = [];
    for (let index = 0; index < 100; index++) {
      const writer = index % pages.length;
      const value = `revision-${String(index).padStart(3, '0')}`;
      const started = performance.now();
      await editor(pages[writer]).fill(value);
      await Promise.all(pages.filter((_, position) => position !== writer).map(page => expect(editor(page)).toHaveValue(value, { timeout: 5000 })));
      samples.push(performance.now() - started);
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const metrics = { users: 3, edits: samples.length, p50Ms: Math.round(sorted[49]), p95Ms: Math.round(sorted[94]), maxMs: Math.round(sorted[99]), measurement: 'Browser action start to both other editors displaying the same value on this test host; includes Playwright and UI polling.' };
    await testInfo.attach('collaboration-capacity.json', { body: Buffer.from(JSON.stringify(metrics, null, 2)), contentType: 'application/json' });
    console.log(`Collaboration capacity: ${JSON.stringify(metrics)}`);
    await pages[2].reload(); await synced(pages[2]);
    await expect(editor(pages[2])).toHaveValue('revision-099');
  } finally { await Promise.all(contexts.map(context => context.close())); }
});

test('three browsers remain synchronized for fifteen minutes', async ({ browser }, testInfo) => {
  test.skip(process.env.CODEROOM_ENDURANCE !== '1', 'Run explicitly with CODEROOM_ENDURANCE=1 for the release measurement.');
  test.setTimeout(20 * 60 * 1000);
  const { cpus, freemem, totalmem } = await import('node:os');
  const cpu = () => cpus().reduce((sum, core) => ({ idle: sum.idle + core.times.idle, total: sum.total + Object.values(core.times).reduce((a, b) => a + b, 0) }), { idle: 0, total: 0 });
  const beforeCpu = cpu();
  const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
  const startedAt = performance.now();
  let minimumFreeBytes = freemem();
  let edits = 0;
  const samples: number[] = [];
  let failure = '';
  let priorCycle = startedAt;
  try {
    const pages = await Promise.all(contexts.map(context => context.newPage()));
    const room = roomName();
    await Promise.all(pages.map(page => page.goto(`/?room=${room}`)));
    await Promise.all(pages.map(page => synced(page)));
    for (let index = 0; index < 180; index++) {
      const cycle = performance.now();
      if (cycle - priorCycle > 20000) throw new Error('Host activity paused for over 20 seconds; this is not a continuous endurance run.');
      priorCycle = cycle;
      const writer = edits % pages.length;
      const value = `endurance-${String(edits).padStart(4, '0')}`;
      const started = performance.now();
      await editor(pages[writer]).fill(value);
      await Promise.all(pages.filter((_, position) => position !== writer).map(page => expect(editor(page)).toHaveValue(value, { timeout: 5000 })));
      samples.push(performance.now() - started);
      edits++;
      minimumFreeBytes = Math.min(minimumFreeBytes, freemem());
      if (index < 179) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    await pages[2].reload(); await synced(pages[2]);
    await expect(editor(pages[2])).toHaveValue(`endurance-${String(edits - 1).padStart(4, '0')}`);
  } catch (error) { failure = error instanceof Error ? error.message : String(error); throw error; }
  finally {
    const afterCpu = cpu();
    const sorted = [...samples].sort((a, b) => a - b);
    const totalCpu = afterCpu.total - beforeCpu.total;
    const metrics = { users: 3, elapsedSeconds: Math.round((performance.now() - startedAt) / 1000), edits, hostLogicalCpus: cpus().length, hostTotalMemoryGiB: +(totalmem() / 2 ** 30).toFixed(1), minimumFreeMemoryGiB: +(minimumFreeBytes / 2 ** 30).toFixed(1), approximateHostCpuBusyPercent: totalCpu > 0 ? Math.round(100 * (1 - (afterCpu.idle - beforeCpu.idle) / totalCpu)) : null, p50Ms: sorted.length ? Math.round(sorted[Math.ceil(sorted.length * 0.5) - 1]) : null, p95Ms: sorted.length ? Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]) : null, maxMs: sorted.length ? Math.round(sorted.at(-1)!) : null, failure: failure || null, measurement: 'Browser action start to both peer editors displaying the same value; Playwright and UI polling included. Edits rotate sequentially approximately every five seconds; 180 completed cycles are required.' };
    await testInfo.attach('collaboration-endurance.json', { body: Buffer.from(JSON.stringify(metrics, null, 2)), contentType: 'application/json' });
    console.log(`Collaboration endurance: ${JSON.stringify(metrics)}`);
    await Promise.all(contexts.map(context => context.close()));
  }
});

test('different rooms remain isolated and a refresh does not re-seed duplicate text', async ({ browser }) => {
  const { a, b, aContext, bContext, room } = await pair(browser);
  try {
    await editor(a).fill('Shared room text');
    await expect(editor(b)).toHaveValue('Shared room text');
    await b.reload();
    await synced(b);
    await expect(editor(b)).toHaveValue('Shared room text');
    await expect(b.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await b.goto(`/?room=${room}-other`);
    await synced(b);
    await expect(editor(b)).toHaveValue('');
    await expect(editor(a)).toHaveValue('Shared room text');
  } finally { await aContext.close(); await bContext.close(); }
});

test('remote insertion preserves the local selection and updates participant location', async ({ browser }) => {
  const { a, b, aContext, bContext } = await pair(browser);
  try {
    await editor(a).fill('Hello World');
    await expect(editor(b)).toHaveValue('Hello World');
    await editor(b).focus();
    await editor(b).press('End');
    await editor(b).press('Control+Shift+ArrowLeft');
    await editor(a).press('Home');
    await editor(a).pressSequentially('Team ');
    await expect(editor(b)).toHaveValue('Team Hello World');
    const selected = await editor(b).evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));
    expect(selected).toBe('World');
    await expect(a.getByLabel('Collaborators')).toContainText('(5 selected)');
  } finally { await aContext.close(); await bContext.close(); }
});

test('remote edits survive while another browser commits composition', async ({ browser }) => {
  const { a, b, aContext, bContext } = await pair(browser);
  try {
    await editor(a).fill('Hello World');
    await expect(editor(b)).toHaveValue('Hello World');
    await editor(b).evaluate((el: HTMLTextAreaElement) => {
      el.focus(); el.setSelectionRange(6, 11);
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, 'Hello Earth');
      el.setSelectionRange(11, 11);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', isComposing: true }));
    });
    await editor(a).press('Home');
    await editor(a).pressSequentially('Team ');
    await synced(a);
    // Presence comes through the same collaboration transport; wait for B to
    // report A's selection, proving B processed incoming messages while composing.
    await expect(b.getByLabel('Collaborators')).toContainText('Col 6');
    await expect(editor(b)).toHaveValue('Hello Earth');
    await editor(b).evaluate((el: HTMLTextAreaElement) => {
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'Earth' }));
    });
    await expect(editor(a)).toHaveValue('Team Hello Earth');
    await expect(editor(b)).toHaveValue('Team Hello Earth');
    await b.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(editor(a)).toHaveValue('Team Hello World');
  } finally { await aContext.close(); await bContext.close(); }
});

test('offline edits converge after reconnect without discarding another browser edits', async ({ browser }) => {
  const { a, b, aContext, bContext } = await pair(browser);
  try {
    await editor(a).fill('Hello World');
    await expect(editor(b)).toHaveValue('Hello World');
    await bContext.setOffline(true);
    await expect(b.getByTestId('connection-status')).toContainText('Disconnected');
    await editor(b).press('End');
    await editor(b).pressSequentially('!');
    await editor(a).press('Home');
    await editor(a).pressSequentially('Team ');
    await bContext.setOffline(false);
    await synced(b);
    await expect(editor(a)).toHaveValue('Team Hello World!');
    await expect(editor(b)).toHaveValue('Team Hello World!');
  } finally { await aContext.close(); await bContext.close(); }
});

test('unrelated origins are rejected before the WebSocket upgrade', async ({ request }) => {
  const response = await request.get('http://127.0.0.1:23135', {
    headers: {
      Origin: 'https://unrelated.example',
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
      'Sec-WebSocket-Version': '13',
    },
  });
  expect(response.status()).toBe(403);
});


test('overlapping offline replacements converge and departure removes presence', async ({ browser }) => {
  const { a, b, aContext, bContext } = await pair(browser);
  try {
    await editor(a).fill('Hello World');
    await expect(editor(b)).toHaveValue('Hello World');
    await bContext.setOffline(true);
    await expect(b.getByTestId('connection-status')).toContainText('Disconnected');
    await editor(a).press('Home');
    await editor(a).press('Control+a');
    await editor(a).pressSequentially('Hello Work');
    await editor(b).press('Home');
    await editor(b).press('Control+a');
    await editor(b).pressSequentially('World Hello');
    await bContext.setOffline(false);
    await synced(b);
    await expect.poll(async () => (await editor(a).inputValue()) === (await editor(b).inputValue())).toBe(true);
    await bContext.close();
    await expect(a.getByLabel('Collaborators')).toContainText('1 in this session');
  } finally { await aContext.close(); await bContext.close(); }
});

test('room controls open a shared empty document and invalid room IDs stay read-only', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create shared room' }).click();
  await synced(page);
  await expect(editor(page)).toHaveValue('');
  await page.goto('/?room=INVALID!');
  await expect(page.getByTestId('connection-status')).toHaveText('Invalid room');
  await expect(editor(page)).toHaveAttribute('readonly', '');
});


test('replace all syncs one local undo action and preserves the other collaborator edits', async ({ browser }) => {
  const { a, b, aContext, bContext } = await pair(browser);
  try {
    await editor(a).fill('foo gap foo'); await expect(editor(b)).toHaveValue('foo gap foo'); await editor(a).press('Control+h'); await a.getByRole('textbox', { name: 'Search text' }).fill('foo'); await a.getByRole('textbox', { name: 'Replacement text' }).fill('bar'); await a.getByRole('button', { name: 'Replace all', exact: true }).click(); await expect(editor(b)).toHaveValue('bar gap bar');
    // Insert into the untouched gap. Boundary inserts can move relative to restored text on CRDT undo.
    await editor(b).press('Home'); for (let i = 0; i < 4; i++) await editor(b).press('ArrowRight'); await editor(b).pressSequentially('Team '); await expect(editor(a)).toHaveValue('bar Team gap bar'); await a.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(a)).toHaveValue('foo Team gap foo'); await expect(editor(b)).toHaveValue('foo Team gap foo');
    await b.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(editor(a)).toHaveValue('foo gap foo'); await a.getByRole('button', { name: 'Redo', exact: true }).click(); await expect(editor(b)).toHaveValue('bar gap bar');
  } finally { await aContext.close(); await bContext.close(); }
});
