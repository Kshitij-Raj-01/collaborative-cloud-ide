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
    const audit = (await (await owner.request.get(`${route}/audit`, { headers })).json()).events;
    expect(audit.some((event: { action: string }) => event.action === 'file_run.start_requested')).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(source);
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

test('run history shares original Node and Python results without exposing private inputs or changing the editor', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext();
  try {
    await register(owner); const person = await register(member); await register(outsider);
    const pythonId = crypto.randomUUID();
    const source = 'console.log("first Node result"); console.error("first stderr");';
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: [
      { id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false },
      { id: pythonId, parentId: null, name: 'later.py', kind: 'file', deleted: false }
    ], contents: { main: source, [pythonId]: 'print("second Python result")\nraise ValueError("expected history failure")' } } });
    expect(created.status()).toBe(201); const id = (await created.json()).room; const base = `${api}/api/workspaces/${id}`;
    await owner.request.post(`${base}/members`, { headers, data: { email: person.email } });
    const launch = async (fileId: string) => { const response = await owner.request.post(`${base}/run`, { headers, data: { fileId, requestId: crypto.randomUUID(), stdin: 'private captured input' } }); expect(response.status()).toBe(202); const run = (await response.json()).run; await expect.poll(async () => (await (await owner.request.get(`${base}/run/${run.id}`, { headers })).json()).run.finishedAt, { timeout: 15000 }).not.toBeNull(); return run.id as string; };
    const first = await launch('main'); const second = await launch(pythonId);
    const state = await (await member.request.get(`${base}/run`, { headers })).json();
    expect(state.history.map((r: { id: string }) => r.id)).toEqual([second, first]);
    for (const item of state.history) for (const key of ['stdout', 'stderr', 'error', 'stdin', 'requestId', 'sequence']) expect(item).not.toHaveProperty(key);
    const detail = await (await member.request.get(`${base}/run/${first}`, { headers })).json(); expect(detail.run.stdout).toContain('first Node result'); expect(detail.run).not.toHaveProperty('stdin');
    expect((await outsider.request.get(`${base}/run/${first}`, { headers })).status()).toBe(404);
    const other = await room(owner, 'console.log("other room")');
    expect((await owner.request.get(`${api}/api/workspaces/${other}/run/${first}`, { headers })).status()).toBe(404);
    expect((await owner.request.post(`${base}/run/${first}`, { headers, data: {} })).status()).toBe(405);
    expect((await member.request.post(`${base}/run/clear`, { headers, data: {} })).status()).toBe(404);
    const page = await owner.newPage(); await page.goto(`/?room=${id}`); await page.getByRole('button', { name: 'Show output', exact: true }).click();
    await expect(page.getByLabel('Standard output', { exact: true })).toContainText('second Python result');
    await page.getByRole('textbox', { name: 'Standard input', exact: true }).fill('keep current input');
    await page.getByRole('combobox', { name: 'Run history', exact: true }).selectOption(first);
    await expect(page.getByLabel('Standard output', { exact: true })).toContainText('first Node result');
    await expect(page.getByLabel('Standard error', { exact: true })).toContainText('first stderr');
    await expect(page.getByTestId('run-review-status')).toContainText('Earlier run · succeeded');
    await expect(page.getByTestId('run-status')).toHaveText('failed');
    await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue(source);
    await expect(page.getByRole('textbox', { name: 'Standard input', exact: true })).toHaveValue('keep current input');
    await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('combobox', { name: 'Run history', exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('combobox', { name: 'Run history', exact: true })).toBeInViewport(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('run-history-mobile.png'), fullPage: true });
    await page.reload(); await page.getByRole('button', { name: 'Show output', exact: true }).click();
    await expect(page.getByLabel('Standard output', { exact: true })).toContainText('second Python result');
    const peer = await member.newPage(); await peer.goto(`/?room=${id}`); await peer.getByRole('button', { name: 'Show output', exact: true }).click();
    await peer.getByRole('combobox', { name: 'Run history', exact: true }).selectOption(first);
    await expect(peer.getByLabel('Standard output', { exact: true })).toContainText('first Node result'); await expect(peer.getByRole('button', { name: 'Clear run history', exact: true })).toHaveCount(0);
    await owner.request.post(`${base}/members/remove`, { headers, data: { userId: person.id } });
    await expect(peer.getByRole('combobox', { name: 'Run history', exact: true })).toHaveCount(0);
    await expect(peer.getByLabel('Standard output', { exact: true })).toHaveCount(0);
    expect((await member.request.get(`${base}/run/${first}`, { headers })).status()).toBe(404);
    page.once('dialog', dialog => void dialog.accept()); await page.getByRole('button', { name: 'Clear run history', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Run history', exact: true })).toHaveCount(0);
    expect((await owner.request.get(`${base}/run/${first}`, { headers })).status()).toBe(404);
  } finally { await owner.close(); await member.close(); await outsider.close(); }
});

test('review selection ignores late responses and stop still targets the latest running job', async ({ context, page }) => {
  await register(context); const source = 'console.log("still running"); setInterval(() => {}, 1000);'; const id = await room(context, source); const base = `${api}/api/workspaces/${id}/run`;
  await page.goto(`/?room=${id}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  const editor = page.getByRole('textbox', { name: 'Code editor' }); await editor.fill('console.log("older result")'); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await page.getByRole('button', { name: 'Run file', exact: true }).click(); await expect(page.getByTestId('run-status')).toHaveText('succeeded', { timeout: 15000 });
  const first = (await (await context.request.get(base, { headers })).json()).run.id;
  await editor.fill(source); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
  await page.getByRole('button', { name: 'Run file', exact: true }).click(); await expect(page.getByTestId('run-status')).toHaveText('running');
  await expect(page.getByLabel('Standard output', { exact: true })).toContainText('still running', { timeout: 10000 });
  await page.getByRole('combobox', { name: 'Run history', exact: true }).selectOption(first);
  await expect(page.getByLabel('Standard output', { exact: true })).toContainText('older result');
  expect((await context.request.post(`${base}/clear`, { headers, data: {} })).status()).toBe(409);
  await page.getByRole('button', { name: 'Stop run', exact: true }).click(); await expect(page.getByTestId('run-status')).toHaveText('cancelled', { timeout: 10000 });
  await expect(page.getByLabel('Standard output', { exact: true })).toContainText('older result');
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.getByRole('combobox', { name: 'Run history', exact: true }).selectOption('');
  const captured = page.waitForRequest(`${base}/${first}`);
  let finish!: () => void; const settled = new Promise<void>(resolve => { finish = resolve; });
  await page.route(`${base}/${first}`, async route => { try { const response = await route.fetch(); await gate; await route.fulfill({ response }).catch(() => {}); } finally { finish(); } });
  await page.getByRole('combobox', { name: 'Run history', exact: true }).selectOption(first); await captured;
  await page.getByRole('combobox', { name: 'Run history', exact: true }).selectOption(''); release(); await settled;
  await expect(page.getByLabel('Standard output', { exact: true })).toContainText('still running');
  await expect(page.getByTestId('run-review-status')).toHaveCount(0);
  await expect(editor).toHaveValue(source);
  await page.unroute(`${base}/${first}`);
  const latest = (await (await context.request.get(base, { headers })).json()).run;
  await page.route(`${base}/${first}`, route => route.fulfill({ json: { run: latest } }));
  await page.getByRole('combobox', { name: 'Run history', exact: true }).selectOption(first);
  await expect(page.getByTestId('run-review-status')).toHaveText('Run response does not match the selection.');
  await expect(page.getByLabel('Standard output', { exact: true })).toHaveCount(0);
  await page.unroute(`${base}/${first}`);
  await page.getByRole('combobox', { name: 'Run history', exact: true }).selectOption('');
  await page.getByRole('combobox', { name: 'Run history', exact: true }).selectOption(first);
  await expect(page.getByLabel('Standard output', { exact: true })).toContainText('older result');
  await page.route(base, route => route.fulfill({ status: 503, json: { error: 'Test connection unavailable' } }));
  await expect(page.getByRole('combobox', { name: 'Run history', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Standard output', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Test connection unavailable');
  await page.unroute(base);
  await expect(page.getByRole('combobox', { name: 'Run history', exact: true })).toBeVisible();
  await expect(page.getByLabel('Standard output', { exact: true })).toContainText('older result');
});
