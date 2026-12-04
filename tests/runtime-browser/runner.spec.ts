import { test, expect, type BrowserContext } from '@playwright/test';
const api = 'http://127.0.0.1:23138'; const headers = { Origin: 'http://127.0.0.1:5178' };
async function register(context: BrowserContext) { const response = await context.request.post(`${api}/api/auth/register`, { headers, data: { email: `runtime-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` } }); expect(response.status()).toBe(200); return (await response.json()).user; }
async function room(context: BrowserContext, text: string, filename = 'main.ts') {
  const response = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', parentId: null, name: filename, kind: 'file', deleted: false }], contents: { main: text } } });
  expect(response.status()).toBe(201); return (await response.json()).room as string;
}

test('owner runs saved TypeScript and members can view the same output but cannot execute', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext();
  try {
    await register(owner); const person = await register(member); await register(outsider);
    const source = 'const message: string = "Hello from Docker"; console.log(message); console.error("stderr is visible");';
    const id = await room(owner, source); const route = `${api}/api/workspaces/${id}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const a = await owner.newPage(); await a.goto(`/?room=${id}`); await expect(a.getByTestId('connection-status')).toHaveText('Synced to local server');
    await a.getByRole('button', { name: 'Run file', exact: true }).click();
    await expect(a.getByTestId('run-status')).toHaveText('succeeded', { timeout: 15000 });
    await expect(a.getByLabel('Standard output', { exact: true })).toContainText('Hello from Docker');
    await expect(a.getByLabel('Standard error', { exact: true })).toContainText('stderr is visible');
    await expect(a.getByRole('textbox', { name: 'Code editor' })).toHaveValue(source);
    await a.screenshot({ path: testInfo.outputPath('docker-output-desktop.png'), fullPage: true });
    await a.setViewportSize({ width: 390, height: 844 }); await a.screenshot({ path: testInfo.outputPath('docker-output-mobile.png'), fullPage: true });
    expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const b = await member.newPage(); await b.goto(`/?room=${id}`); await expect(b.getByTestId('run-status')).toHaveText('succeeded');
    await expect(b.getByRole('button', { name: 'Run file', exact: true })).toBeDisabled(); await b.getByRole('button', { name: 'Show output', exact: true }).click();
    await expect(b.getByLabel('Standard output', { exact: true })).toContainText('Hello from Docker');
    expect((await member.request.post(`${route}/run`, { headers, data: { fileId: 'main', requestId: crypto.randomUUID() } })).status()).toBe(404);
    expect((await outsider.request.get(`${route}/run`, { headers })).status()).toBe(404);
    expect((await owner.request.get(`${route}/run`, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
    expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.id } })).status()).toBe(200);
    expect((await member.request.get(`${route}/run`, { headers })).status()).toBe(404);
    const anonymous = await browser.newContext();
    try { expect((await anonymous.request.get(`${route}/run`, { headers })).status()).toBe(401); } finally { await anonymous.close(); }
    await a.reload(); await expect(a.getByTestId('run-status')).toHaveText('succeeded');
    await a.getByRole('button', { name: 'Show output', exact: true }).click();
    a.once('dialog', dialog => void dialog.accept());
    await a.getByRole('button', { name: 'Clear run history', exact: true }).click();
    await expect(a.getByTestId('run-status')).toHaveText('Ready');
    await expect(a.getByRole('textbox', { name: 'Code editor' })).toHaveValue(source);
  } finally { await owner.close(); await member.close(); await outsider.close(); }
});

test('stop and timeout finish the owned run, and retrying a request never launches a second container', async ({ context, page }) => {
  await register(context); const id = await room(context, 'console.log("Started"); setInterval(() => {}, 1000);');
  await page.goto(`/?room=${id}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await page.getByRole('button', { name: 'Run file', exact: true }).click();
  await expect(page.getByLabel('Standard output', { exact: true })).toContainText('Started', { timeout: 10000 });
  await page.getByRole('button', { name: 'Stop run', exact: true }).click(); await expect(page.getByTestId('run-status')).toHaveText('cancelled', { timeout: 10000 });
  await page.getByRole('textbox', { name: 'Code editor' }).fill('while (true) {}'); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await page.getByRole('button', { name: 'Run file', exact: true }).click(); await expect(page.getByTestId('run-status')).toHaveText('timed out', { timeout: 15000 });
  const requestId = crypto.randomUUID(); const route = `${api}/api/workspaces/${id}/run`;
  const first = await context.request.post(route, { headers, data: { fileId: 'main', requestId } }); expect(first.status()).toBe(202); const run = (await first.json()).run;
  const retry = await context.request.post(route, { headers, data: { fileId: 'main', requestId } }); expect((await retry.json()).run.id).toBe(run.id);
  expect((await context.request.post(route, { headers, data: { fileId: 'main', requestId: crypto.randomUUID() } })).status()).toBe(409);
  expect((await context.request.post(`${route}/stop`, { headers, data: { runId: run.id } })).status()).toBe(200);
  await expect(page.getByTestId('run-status')).toHaveText('cancelled', { timeout: 10000 });
});

test('signing out cancels an active run and blocks access from that session', async ({ browser }) => {
  const owner = await browser.newContext(); const member = await browser.newContext();
  try {
    await register(owner); const person = await register(member); const id = await room(owner, 'console.log("Active"); setInterval(() => {}, 1000);'); const base = `${api}/api/workspaces/${id}`;
    await owner.request.post(`${base}/members`, { headers, data: { email: person.email } });
    const page = await owner.newPage(); await page.goto(`/?room=${id}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button', { name: 'Run file', exact: true }).click(); await expect(page.getByLabel('Standard output', { exact: true })).toContainText('Active', { timeout: 10000 });
    expect((await owner.request.post(`${api}/api/auth/logout`, { headers, data: {} })).status()).toBe(200);
    await expect.poll(async () => (await (await member.request.get(`${base}/run`, { headers })).json()).run.status).toBe('cancelled');
    expect((await owner.request.get(`${base}/run`, { headers })).status()).toBe(401);
  } finally { await owner.close(); await member.close(); }
});

test('owners run nested Python projects and members share Unicode output without execution rights', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(), member = await browser.newContext(), outsider = await browser.newContext();
  try {
    await register(owner); const person = await register(member); await register(outsider);
    const folder = crypto.randomUUID(), helper = crypto.randomUUID();
    const source = 'import sys\nfrom helper import value\nprint("नमस्ते 🌍", value)\nprint("Python stderr", file=sys.stderr)\n';
    const response = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: [
      { id: folder, name: 'src', parentId: null, kind: 'folder', deleted: false },
      { id: 'main', name: 'main.py', parentId: folder, kind: 'file', deleted: false },
      { id: helper, name: 'helper.py', parentId: folder, kind: 'file', deleted: false },
    ], contents: { main: source, [helper]: 'value = 42\n' } } });
    expect(response.status()).toBe(201); const id = (await response.json()).room, route = `${api}/api/workspaces/${id}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const a = await owner.newPage(); await a.goto(`/?room=${id}`); await expect(a.getByTestId('connection-status')).toHaveText('Synced to local server');
    await expect(a.getByRole('button', { name: 'Run file', exact: true })).toHaveAttribute('title', /Python 3.14/);
    await a.getByRole('button', { name: 'Run file', exact: true }).click(); await expect(a.getByTestId('run-status')).toHaveText('succeeded', { timeout: 15000 });
    await expect(a.getByLabel('Standard output', { exact: true })).toContainText('नमस्ते 🌍 42'); await expect(a.getByLabel('Standard error', { exact: true })).toContainText('Python stderr');
    await expect(a.getByRole('textbox', { name: 'Code editor' })).toHaveValue(source);
    await a.screenshot({ path: testInfo.outputPath('python-output-desktop.png'), fullPage: true }); await a.setViewportSize({ width: 390, height: 844 });
    await a.screenshot({ path: testInfo.outputPath('python-output-mobile.png'), fullPage: true }); expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const b = await member.newPage(); await b.goto(`/?room=${id}`); await expect(b.getByTestId('run-status')).toHaveText('succeeded');
    await expect(b.getByRole('button', { name: 'Run file', exact: true })).toBeDisabled(); await b.getByRole('button', { name: 'Show output', exact: true }).click(); await expect(b.getByLabel('Standard output', { exact: true })).toContainText('नमस्ते 🌍 42');
    expect((await member.request.post(`${route}/run`, { headers, data: { fileId: 'main', requestId: crypto.randomUUID() } })).status()).toBe(404);
    expect((await outsider.request.get(`${route}/run`, { headers })).status()).toBe(404);
    await a.setViewportSize({ width: 1280, height: 720 });
    await a.getByRole('textbox', { name: 'Code editor' }).fill('def broken(:\n    pass'); await expect(a.getByTestId('connection-status')).toHaveText('Synced to local server');
    await a.getByRole('button', { name: 'Run file', exact: true }).click(); await expect(a.getByTestId('run-status')).toHaveText('failed', { timeout: 15000 }); await expect(a.getByLabel('Standard error', { exact: true })).toContainText('SyntaxError');
    await a.reload(); await expect(a.getByTestId('run-status')).toHaveText('failed'); await a.getByRole('button', { name: 'Show output', exact: true }).click(); await expect(a.getByLabel('Standard error', { exact: true })).toContainText('SyntaxError');
    expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.id } })).status()).toBe(200);
    expect((await member.request.get(`${route}/run`, { headers })).status()).toBe(404);
  } finally { await owner.close(); await member.close(); await outsider.close(); }
});

test('Python prints before completion and logout cancels its owned process', async ({ browser }) => {
  const owner = await browser.newContext(), member = await browser.newContext();
  try {
    await register(owner); const person = await register(member);
    const id = await room(owner, 'import time\nprint("Live Python")\ntime.sleep(60)\n', 'main.py'), base = `${api}/api/workspaces/${id}`;
    expect((await owner.request.post(`${base}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const page = await owner.newPage(); await page.goto(`/?room=${id}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button', { name: 'Run file', exact: true }).click(); await expect(page.getByLabel('Standard output', { exact: true })).toContainText('Live Python', { timeout: 10000 });
    await expect(page.getByTestId('run-status')).toHaveText('running');
    expect((await owner.request.post(`${api}/api/auth/logout`, { headers, data: {} })).status()).toBe(200);
    await expect.poll(async () => (await (await member.request.get(`${base}/run`, { headers })).json()).run.status).toBe('cancelled');
    expect((await owner.request.get(`${base}/run`, { headers })).status()).toBe(401);
  } finally { await owner.close(); await member.close(); }
});

test('owner supplies bounded input, uncertain retries keep the payload, and members cannot read raw input', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(); const member = await browser.newContext();
  try {
    await register(owner); const person = await register(member);
    const source = 'import sys\nprint(input() + "|" + input())\nprint(repr(sys.stdin.read()))';
    const id = await room(owner, source, 'main.py'); const route = `${api}/api/workspaces/${id}`;
    await owner.request.post(`${route}/members`, { headers, data: { email: person.email } });
    const page = await owner.newPage(); await page.goto(`/?room=${id}`);
    const input = page.getByRole('textbox', { name: 'Standard input', exact: true });
    await input.fill('é'.repeat(1025)); await page.getByRole('button', { name: 'Run file', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('2048 UTF-8 bytes'); await expect(input).toBeEnabled();
    await input.fill('héllo\nworld');
    const payloads: unknown[] = []; let lose = true;
    await page.route(`${route}/run`, async intercepted => {
      if (intercepted.request().method() !== 'POST') { await intercepted.continue(); return; }
      payloads.push(intercepted.request().postDataJSON());
      const response = await intercepted.fetch();
      if (lose) { lose = false; await intercepted.abort('failed'); } else await intercepted.fulfill({ response });
    });
    await page.getByRole('button', { name: 'Run file', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Retry run', exact: true })).toBeVisible(); await expect(input).toBeDisabled();
    await expect(page.getByTestId('run-status')).toHaveText('succeeded', { timeout: 15000 });
    await page.getByRole('button', { name: 'Retry run', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Run file', exact: true })).toBeEnabled();
    expect(payloads).toHaveLength(2); expect(payloads[1]).toEqual(payloads[0]);
    await expect(page.getByLabel('Standard output', { exact: true })).toHaveText("héllo|world\n''\n");
    await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue(source);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await input.scrollIntoViewIfNeeded(); await expect(input).toBeInViewport();
    await page.getByRole('button', { name: 'Clear run history', exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByLabel('Standard output', { exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('standard-input-mobile.png'), fullPage: true });
    const peer = await member.newPage(); await peer.goto(`/?room=${id}`);
    await expect(peer.getByTestId('run-status')).toHaveText('succeeded');
    await expect(peer.getByRole('textbox', { name: 'Standard input', exact: true })).toHaveCount(0);
    const result = await member.request.get(`${route}/run`, { headers }); expect((await result.json()).run).not.toHaveProperty('stdin');
    expect((await member.request.post(`${route}/run`, { headers, data: { fileId: 'main', requestId: crypto.randomUUID(), stdin: 'attack' } })).status()).toBe(404);
    for (const stdin of [null, 12, 'é'.repeat(1025)]) expect((await owner.request.post(`${route}/run`, { headers, data: { fileId: 'main', requestId: crypto.randomUUID(), stdin } })).status()).toBe(400);
    expect((await owner.request.post(`${route}/run`, { headers, data: { fileId: 'main', requestId: crypto.randomUUID(), stdin: 'x'.repeat(17000) } })).status()).toBe(413);
    // JSON escapes can require six wire bytes for one accepted input byte.
    const escaped = await owner.request.post(`${route}/run`, { headers, data: { fileId: 'main', requestId: crypto.randomUUID(), stdin: '\0'.repeat(2048) } }); expect(escaped.status()).toBe(202);
  } finally { await owner.close(); await member.close(); }
});
