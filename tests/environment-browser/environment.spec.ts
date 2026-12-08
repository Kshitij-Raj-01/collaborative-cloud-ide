import { test, expect, type BrowserContext } from '@playwright/test';
const api = 'http://127.0.0.1:23144'; const headers = { Origin: 'http://127.0.0.1:5184' };
async function register(context: BrowserContext) { const email = `environment-${crypto.randomUUID()}@example.test`, password = `Test-only-${crypto.randomUUID()}`; const response = await context.request.post(`${api}/api/auth/register`, { headers, data: { email, password } }); expect(response.status()).toBe(200); return { ...(await response.json()).user, password }; }
async function workspace(context: BrowserContext, empty = false) { const response = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: empty ? [] : [{ id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false }], contents: empty ? {} : { main: 'console.log("first");' } } }); expect(response.status()).toBe(201); return (await response.json()).room as string; }
async function read(context: BrowserContext, room: string) { return (await (await context.request.get(`${api}/api/workspaces/${room}/environment`, { headers })).json()).environment; }
async function finished(context: BrowserContext, room: string, status: string) { await expect.poll(async () => (await read(context, room))?.status, { timeout: 25000 }).toBe(status); return read(context, room); }
async function cleanup(context: BrowserContext, room: string) { try { const value = await read(context, room); if (value && ['starting', 'ready', 'stopping'].includes(value.status)) { await context.request.post(`${api}/api/workspaces/${room}/environment/stop`, { headers, data: { generation: value.generation, requestId: crypto.randomUUID() } }); await finished(context, room, 'stopped'); } } catch { /* Server shutdown also reconciles owned environments. */ } }

test('five warm environment launches record time to health', async ({ browser }, testInfo) => {
  test.skip(process.env.CODEROOM_MEASURE_WARM_START !== '1', 'Run explicitly with CODEROOM_MEASURE_WARM_START=1 for the release measurement.');
  test.setTimeout(4 * 60 * 1000);
  const owner = await browser.newContext(); let room = '';
  const samples: number[] = [];
  try {
    await register(owner); room = await workspace(owner, true);
    const route = `${api}/api/workspaces/${room}/environment`;
    for (let index = 0; index < 5; index++) {
      const started = performance.now();
      const response = await owner.request.post(`${route}/start`, { headers, data: { requestId: crypto.randomUUID(), runtime: 'node' } });
      expect(response.status()).toBe(202);
      const environment = await finished(owner, room, 'ready');
      samples.push(Math.round(performance.now() - started));
      const audit = await owner.request.get(`${api}/api/workspaces/${room}/audit`, { headers });
      expect(audit.status()).toBe(200);
      expect((await audit.json()).events[0].action).toBe('environment.start_requested');
      const stop = await owner.request.post(`${route}/stop`, { headers, data: { generation: environment.generation, requestId: crypto.randomUUID() } });
      expect(stop.status()).toBe(202);
      await finished(owner, room, 'stopped');
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const metrics = { launches: samples.length, measuredMs: samples, medianMs: sorted[2], maxMs: sorted[4], allBelow15Seconds: samples.every(value => value <= 15000), measurement: 'POST start request to health-verified ready for a warm Node image on this local host; excludes image setup/download.' };
    await testInfo.attach('warm-launches.json', { body: Buffer.from(JSON.stringify(metrics, null, 2)), contentType: 'application/json' });
    console.log(`Warm launches: ${JSON.stringify(metrics)}`);
  } finally { if (room) await cleanup(owner, room); await owner.close(); }
});

test('owner starts and stops a healthy environment, members see status, and restarting captures saved edits', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext(); const anonymous = await browser.newContext(); let room = '';
  try {
    await register(owner); const person = await register(member); await register(outsider); room = await workspace(owner); const route = `${api}/api/workspaces/${room}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const page = await owner.newPage(); await page.goto(`/?room=${room}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button', { name: 'Runtime', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await expect(dialog.getByTestId('environment-status')).toHaveText('stopped'); await dialog.getByRole('button', { name: 'Start environment', exact: true }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 25000 }); const first = await read(owner, room);
    await page.screenshot({ path: testInfo.outputPath('environment-desktop.png'), fullPage: true }); await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: testInfo.outputPath('environment-mobile.png'), fullPage: true }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const other = await member.newPage(); await other.goto(`/?room=${room}`); await other.getByRole('button', { name: 'Runtime', exact: true }).click(); const view = other.getByRole('dialog', { name: 'Workspace runtime' });
    await expect(view.getByTestId('environment-status')).toHaveText('ready'); await expect(view.getByRole('button', { name: 'Start environment', exact: true })).toHaveCount(0);
    expect((await member.request.post(`${route}/environment/start`, { headers, data: { requestId: crypto.randomUUID() } })).status()).toBe(404);
    expect((await member.request.post(`${route}/environment/stop`, { headers, data: { generation: first.generation, requestId: crypto.randomUUID() } })).status()).toBe(404);
    expect((await outsider.request.get(`${route}/environment`, { headers })).status()).toBe(404); expect((await anonymous.request.get(`${route}/environment`, { headers })).status()).toBe(401);
    expect((await owner.request.get(`${route}/environment`, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
    await dialog.getByRole('button', { name: 'Close runtime', exact: true }).click(); await page.getByRole('textbox', { name: 'Code editor' }).fill('console.log("second");'); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    expect((await read(owner, room)).sourceHash).toBe(first.sourceHash);
    await page.getByRole('button', { name: 'Runtime', exact: true }).click(); await dialog.getByRole('button', { name: 'Stop environment', exact: true }).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('stopped', { timeout: 15000 });
    await dialog.getByRole('button', { name: 'Start environment', exact: true }).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 25000 }); expect((await read(owner, room)).sourceHash).not.toBe(first.sourceHash);
    await dialog.getByRole('button', { name: 'Stop environment', exact: true }).click(); await expect(view.getByTestId('environment-status')).toHaveText('stopped', { timeout: 15000 });
    await dialog.getByRole('button', { name: 'Close runtime', exact: true }).click(); await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('console.log("second");'); await page.reload();
    await page.getByRole('button', { name: 'Runtime', exact: true }).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('stopped');
  } finally { if (room) await cleanup(owner, room); await owner.close(); await member.close(); await outsider.close(); await anonymous.close(); }
});

test('an empty workspace supports idempotent starts and stale stop retries cannot stop a new generation', async ({ browser }) => {
  const owner = await browser.newContext(); let room = '';
  try {
    await register(owner); room = await workspace(owner, true); const route = `${api}/api/workspaces/${room}/environment`; const requestId = crypto.randomUUID();
    const results = await Promise.all([owner.request.post(`${route}/start`, { headers, data: { requestId } }), owner.request.post(`${route}/start`, { headers, data: { requestId } })]);
    expect(results.map(result => result.status())).toEqual([202, 202]); const first = (await results[0].json()).environment; expect((await results[1].json()).environment.generation).toBe(first.generation); await finished(owner, room, 'ready');
    const page = await owner.newPage(); await page.goto(`/?room=${room}`); await expect(page.getByRole('heading', { name: 'No file open' })).toBeVisible(); await page.getByRole('button', { name: 'Runtime', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Workspace runtime' }); await expect(dialog.getByTestId('environment-status')).toHaveText('ready'); expect(first.fileCount).toBe(0);
    const stopId = crypto.randomUUID(); expect((await owner.request.post(`${route}/stop`, { headers, data: { requestId: stopId, generation: first.generation } })).status()).toBe(202); await finished(owner, room, 'stopped');
    expect((await owner.request.post(`${route}/start`, { headers, data: { requestId } })).status()).toBe(202); expect((await read(owner, room)).status).toBe('stopped');
    const second = (await (await owner.request.post(`${route}/start`, { headers, data: { requestId: crypto.randomUUID() } })).json()).environment; await finished(owner, room, 'ready'); expect(second.generation).not.toBe(first.generation);
    expect((await owner.request.post(`${route}/stop`, { headers, data: { requestId: stopId, generation: first.generation } })).status()).toBe(202);
    expect((await owner.request.post(`${route}/stop`, { headers, data: { requestId: crypto.randomUUID(), generation: first.generation } })).status()).toBe(409); expect((await read(owner, room)).status).toBe('ready');
    expect((await owner.request.post(route, { headers, data: {} })).status()).toBe(405); expect((await owner.request.post(`${route}/start`, { headers, data: { requestId: 'bad' } })).status()).toBe(400);
  } finally { if (room) await cleanup(owner, room); await owner.close(); }
});

test('failed requests retry their ID, connection recovery restores controls, member removal blocks status and logout stops the environment', async ({ browser }) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const observer = await browser.newContext(); let room = '';
  try {
    const account = await register(owner); expect((await observer.request.post(`${api}/api/auth/login`, { headers, data: { email: account.email, password: account.password } })).status()).toBe(200); const person = await register(member); room = await workspace(owner); const route = `${api}/api/workspaces/${room}`; expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const page = await owner.newPage(); await page.goto(`/?room=${room}`); await page.getByRole('button', { name: 'Runtime', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Workspace runtime' }); await expect(dialog.getByTestId('environment-status')).toHaveText('stopped');
    const ids: string[] = []; let first = true;
    await page.route('**/environment/start', async route => { ids.push(route.request().postDataJSON().requestId); if (first) { first = false; await route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:5184', 'Access-Control-Allow-Credentials': 'true', 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Temporary runtime setup failure' }) }); } else await route.continue(); });
    await dialog.getByRole('button', { name: 'Start environment', exact: true }).click(); await expect(dialog.getByRole('alert')).toContainText('Temporary runtime setup failure'); await dialog.getByRole('button', { name: 'Retry runtime request', exact: true }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 25000 }); expect(ids).toHaveLength(2); expect(ids[0]).toBe(ids[1]);
    await page.route('**/environment', route => route.abort('failed')); await expect(dialog.getByTestId('environment-status')).toHaveText('connecting'); await expect(dialog.getByRole('button', { name: 'Start environment', exact: true })).toHaveCount(0);
    await page.unroute('**/environment'); await expect(dialog.getByTestId('environment-status')).toHaveText('ready');
    const memberPage = await member.newPage(); await memberPage.goto(`/?room=${room}`); await memberPage.getByRole('button', { name: 'Runtime', exact: true }).click();
    const memberDialog = memberPage.getByRole('dialog', { name: 'Workspace runtime' }); await expect(memberDialog.getByTestId('environment-status')).toHaveText('ready');
    expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.id } })).status()).toBe(200); expect((await member.request.get(`${route}/environment`, { headers })).status()).toBe(404);
    await expect(memberDialog.locator('dl')).toHaveCount(0); await expect(memberDialog.getByRole('alert')).toContainText('access denied');
    expect((await owner.request.post(`${api}/api/auth/logout`, { headers, data: {} })).status()).toBe(200); await expect(dialog.getByRole('button', { name: 'Start environment', exact: true })).toHaveCount(0);
    expect((await owner.request.get(`${route}/environment`, { headers })).status()).toBe(401);
    await finished(observer, room, 'stopped');
    const raw = await page.context().cookies(); expect(raw.filter(cookie => cookie.name === 'coderoom_session')).toHaveLength(0);
  } finally { if (room) await cleanup(observer, room); await owner.close(); await member.close(); await observer.close(); }
});

test('owner selects Python, retries retain its profile, members review commands and profile changes require stop', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(), member = await browser.newContext(); let room = '';
  try {
    await register(owner); const person = await register(member);
    const created = await owner.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', parentId: null, name: 'main.py', kind: 'file', deleted: false }], contents: { main: 'print("Python workspace 🌍")' } } });
    expect(created.status()).toBe(201); room = (await created.json()).room; const base = `${api}/api/workspaces/${room}`;
    await owner.request.post(`${base}/members`, { headers, data: { email: person.email } });
    for (const runtime of [null, 'ruby', { image: 'python' }]) expect((await owner.request.post(`${base}/environment/start`, { headers, data: { requestId: crypto.randomUUID(), runtime } })).status()).toBe(400);
    const page = await owner.newPage(); await page.goto(`/?room=${room}`); await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace runtime' }); const select = dialog.getByRole('combobox', { name: 'Environment runtime', exact: true });
    await select.selectOption('python'); const payloads: { runtime: string; requestId: string }[] = []; let lose = true;
    await page.route(`${base}/environment/start`, async route => { payloads.push(route.request().postDataJSON()); const response = await route.fetch(); if (lose) { lose = false; await route.abort('failed'); } else await route.fulfill({ response }); });
    await dialog.getByRole('button', { name: 'Start environment', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Retry runtime request', exact: true })).toBeVisible(); await expect(select).toBeDisabled();
    await dialog.getByRole('button', { name: 'Retry runtime request', exact: true }).click();
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 25000 }); expect(payloads).toHaveLength(2); expect(payloads[1]).toEqual(payloads[0]); expect(payloads[0].runtime).toBe('python'); await expect(select).toHaveValue('python');
    const first = await read(owner, room); expect(first.runtime).toBe('python');
    expect((await owner.request.post(`${base}/environment/start`, { headers, data: { requestId: crypto.randomUUID(), runtime: 'node' } })).status()).toBe(409);
    const command = dialog.getByRole('textbox', { name: 'Workspace command', exact: true }); await expect(command).toHaveAttribute('placeholder', 'python -E -s -B -u main.py');
    await command.fill('python -E -s -B -u main.py'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click();
    await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0', { timeout: 15000 });
    await expect(dialog.getByLabel('Command standard output')).toContainText('Python workspace 🌍');
    const peer = await member.newPage(); await peer.goto(`/?room=${room}`); await peer.getByRole('button', { name: 'Runtime', exact: true }).click(); const peerDialog = peer.getByRole('dialog', { name: 'Workspace runtime' });
    await expect(peerDialog.getByTestId('environment-status')).toHaveText('ready'); await expect(peerDialog.getByRole('combobox', { name: 'Environment runtime', exact: true })).toHaveCount(0);
    await expect(peerDialog.getByLabel('Command standard output')).toContainText('Python workspace 🌍');
    expect((await member.request.post(`${base}/environment/start`, { headers, data: { requestId: crypto.randomUUID(), runtime: 'python' } })).status()).toBe(404);
    await dialog.getByText('Environment details and limits', { exact: true }).click(); await expect(dialog.locator('dl')).toContainText('Python 3.14');
    await page.setViewportSize({ width: 390, height: 844 }); await select.scrollIntoViewIfNeeded(); await expect(select).toBeInViewport(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.screenshot({ path: testInfo.outputPath('python-environment-mobile.png'), fullPage: true });
    await dialog.getByRole('button', { name: 'Stop environment', exact: true }).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('stopped', { timeout: 15000 });
    await select.selectOption('node'); await dialog.getByRole('button', { name: 'Start environment', exact: true }).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 25000 });
    const next = await read(owner, room); expect(next.runtime).toBe('node'); expect(next.generation).not.toBe(first.generation); expect(next.sourceHash).toBe(first.sourceHash);
    await dialog.getByRole('button', { name: 'Stop environment', exact: true }).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('stopped', { timeout: 15000 });
    await select.selectOption('python'); await dialog.getByRole('button', { name: 'Start environment', exact: true }).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 25000 });
    expect((await owner.request.post(`${api}/api/auth/logout`, { headers, data: {} })).status()).toBe(200); await finished(member, room, 'stopped');
  } finally { if (room) await cleanup(member, room); await owner.close(); await member.close(); }
});

async function runtimeCommand(context: BrowserContext, room: string, command: string) {
  const environment = await read(context,room); const base = `${api}/api/workspaces/${room}/commands`;
  const response = await context.request.post(base,{headers,data:{generation:environment.generation,requestId:crypto.randomUUID(),command}}); expect(response.status()).toBe(202);
  await expect.poll(async()=> (await (await context.request.get(base,{headers})).json()).command?.status,{timeout:15000}).toBe('succeeded');
}
test('writable commands import reviewed files into both editors and preserve local undo and later starts', async ({browser},testInfo)=>{
  const owner=await browser.newContext(), member=await browser.newContext(); let room='';
  try {
    await register(owner); const person=await register(member); room=await workspace(owner); const base=`${api}/api/workspaces/${room}`;
    await owner.request.post(`${base}/members`,{headers,data:{email:person.email}});
    const page=await owner.newPage(), peer=await member.newPage(); await Promise.all([page.goto(`/?room=${room}`),peer.goto(`/?room=${room}`)]);
    const editor=page.getByRole('textbox',{name:'Code editor',exact:true}), peerEditor=peer.getByRole('textbox',{name:'Code editor',exact:true});
    await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server'); await editor.fill('alpha\nbeta'); await expect(peerEditor).toHaveValue('alpha\nbeta');
    await page.getByRole('button',{name:'Save draft',exact:true}).click(); await page.reload(); await expect(editor).toHaveValue('alpha\nbeta');
    await editor.evaluate((el:HTMLTextAreaElement)=>{el.focus();el.setSelectionRange(0,1);}); await editor.pressSequentially('A'); await expect(peerEditor).toHaveValue('Alpha\nbeta');
    await page.getByRole('button',{name:'Runtime',exact:true}).click(); const dialog=page.getByRole('dialog',{name:'Workspace runtime'});
    await dialog.getByRole('checkbox',{name:'Writable runtime files',exact:true}).check(); await dialog.getByRole('button',{name:'Start environment',exact:true}).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('ready',{timeout:25000});
    await runtimeCommand(owner,room,`printf 'Alpha\\nbeta!' > main.ts; mkdir generated; printf 'new file 🌍' > generated/new.txt`);
    await expect(peerEditor).toHaveValue('Alpha\nbeta');
    await dialog.getByRole('button',{name:'Stop environment',exact:true}).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('stopped',{timeout:15000});
    await expect(dialog.getByRole('button',{name:'Start environment',exact:true})).toBeDisabled();
    await dialog.getByRole('button',{name:'Review runtime changes',exact:true}).click(); await expect(dialog.getByRole('region',{name:'Runtime file changes'})).toContainText('generated/new.txt');
    expect((await (await owner.request.get(`${base}/commands`,{headers})).json()).command.writable).toBe(true);
    await page.setViewportSize({width:390,height:844}); await dialog.getByRole('button',{name:'Import reviewed changes',exact:true}).scrollIntoViewIfNeeded(); await expect(dialog.getByRole('button',{name:'Import reviewed changes',exact:true})).toBeInViewport(); await page.screenshot({path:testInfo.outputPath('runtime-review-mobile.png'),fullPage:true}); expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true); await page.setViewportSize({width:1280,height:900});
    for(const path of ['changes','download']) expect((await member.request.get(`${base}/environment/${path}`,{headers})).status()).toBe(404);
    expect((await member.request.post(`${base}/environment/import`,{headers,data:{}})).status()).toBe(404);
    await dialog.getByRole('button',{name:'Import reviewed changes',exact:true}).click(); await expect(dialog.getByRole('region',{name:'Runtime file changes'})).toHaveCount(0);
    await expect(peerEditor).toHaveValue('Alpha\nbeta!'); await dialog.getByRole('button',{name:'Close runtime',exact:true}).click(); await expect(editor).toHaveValue('Alpha\nbeta!');
    await page.getByRole('button',{name:'Undo',exact:true}).click(); await expect(peerEditor).toHaveValue('alpha\nbeta!'); await page.getByRole('button',{name:'Redo',exact:true}).click(); await expect(peerEditor).toHaveValue('Alpha\nbeta!');
    await page.getByRole('button',{name:'Command palette',exact:true}).click(); const palette=page.getByRole('dialog',{name:'Command palette',exact:true}); await palette.getByRole('combobox',{name:'Find a command'}).fill('Go to file'); await palette.getByRole('option',{name:'Go to file',exact:true}).click();
    const quick=page.getByRole('dialog',{name:'Quick open file',exact:true}); await quick.getByRole('combobox',{name:'File name or path'}).fill('new.txt'); await quick.getByRole('option').first().click(); await expect(editor).toHaveValue('new file 🌍');
    await page.getByRole('button',{name:'Runtime',exact:true}).click(); await dialog.getByRole('button',{name:'Start environment',exact:true}).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('ready',{timeout:25000});
    await runtimeCommand(owner,room,'cat generated/new.txt');
    await page.setViewportSize({width:390,height:844}); await page.screenshot({path:testInfo.outputPath('writable-runtime-mobile.png'),fullPage:true}); expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  } finally {if(room) await cleanup(owner,room);await owner.close();await member.close();}
});
test('stale review and same-file peer edits block import while runtime ZIP and editor text remain available',async({browser})=>{
  const owner=await browser.newContext(),member=await browser.newContext();let room='';
  try {
    await register(owner);const person=await register(member);room=await workspace(owner);const base=`${api}/api/workspaces/${room}`;
    await owner.request.post(`${base}/members`,{headers,data:{email:person.email}});
    const page=await owner.newPage(),peer=await member.newPage();await Promise.all([page.goto(`/?room=${room}`),peer.goto(`/?room=${room}`)]);
    const editor=peer.getByRole('textbox',{name:'Code editor',exact:true}); await expect(peer.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button',{name:'Runtime',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Workspace runtime'});
    await dialog.getByRole('checkbox',{name:'Writable runtime files',exact:true}).check();await dialog.getByRole('button',{name:'Start environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('ready',{timeout:25000});
    await runtimeCommand(owner,room,`printf 'runtime version' > main.ts`);await dialog.getByRole('button',{name:'Stop environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('stopped',{timeout:15000});
    await dialog.getByRole('button',{name:'Review runtime changes',exact:true}).click(); await expect(dialog.getByRole('button',{name:'Import reviewed changes',exact:true})).toBeEnabled();
    await editor.fill('peer version');await expect(peer.getByTestId('connection-status')).toHaveText('Synced to local server');
    const response=page.waitForResponse(`${base}/environment/import`);await dialog.getByRole('button',{name:'Import reviewed changes',exact:true}).click();expect((await response).status()).toBe(409);
    await expect(editor).toHaveValue('peer version');await expect(dialog.getByRole('alert')).toContainText('changed since review');
    await dialog.getByRole('button',{name:'Refresh file review',exact:true}).click();await expect(dialog.getByRole('region',{name:'Runtime file changes'})).toContainText('Conflict:');await expect(dialog.getByRole('button',{name:'Import reviewed changes',exact:true})).toBeDisabled();
    const download=page.waitForEvent('download');await dialog.getByRole('button',{name:'Download runtime ZIP',exact:true}).click();expect((await download).suggestedFilename()).toBe('runtime-workspace.zip');
    const generation=(await read(owner,room)).generation; const review=await(await owner.request.get(`${base}/environment/changes`,{headers})).json();expect((await owner.request.post(`${base}/environment/import`,{headers,data:{generation,revision:review.revision}})).status()).toBe(409);
    page.once('dialog',d=>void d.accept());await dialog.getByRole('button',{name:'Discard runtime changes',exact:true}).click();await expect(dialog.getByRole('region',{name:'Runtime file changes'})).toHaveCount(0);await expect(editor).toHaveValue('peer version');
  } finally {if(room)await cleanup(owner,room);await owner.close();await member.close();}
});

test('owner compares conflicts and explicitly mixes editor/runtime versions in one atomic import',async({browser},testInfo)=>{
  const owner=await browser.newContext(),member=await browser.newContext();let room='';
  try {
    await register(owner);const person=await register(member);const other=crypto.randomUUID();
    const created=await owner.request.post(`${api}/api/workspaces`,{headers,data:{entries:[{id:'main',parentId:null,name:'main.ts',kind:'file',deleted:false},{id:other,parentId:null,name:'other.txt',kind:'file',deleted:false}],contents:{main:'main base',[other]:'other base'}}});expect(created.status()).toBe(201);room=(await created.json()).room;const base=`${api}/api/workspaces/${room}`;
    await owner.request.post(`${base}/members`,{headers,data:{email:person.email}});
    const page=await owner.newPage(),peer=await member.newPage();await Promise.all([page.goto(`/?room=${room}`),peer.goto(`/?room=${room}`)]);
    const editor=peer.getByRole('textbox',{name:'Code editor',exact:true});await expect(peer.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button',{name:'Runtime',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Workspace runtime'});
    await dialog.getByRole('checkbox',{name:'Writable runtime files',exact:true}).check();await dialog.getByRole('button',{name:'Start environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('ready',{timeout:25000});
    await runtimeCommand(owner,room,`printf 'main runtime' > main.ts; printf 'other runtime' > other.txt; printf created > safe.txt`);
    await editor.fill('main editor');await peer.getByRole('button',{name:'Open other.txt',exact:true}).click();await editor.fill('other editor');await expect(peer.getByTestId('connection-status')).toHaveText('Synced to local server');
    await dialog.getByRole('button',{name:'Stop environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('stopped',{timeout:15000});await dialog.getByRole('button',{name:'Review runtime changes',exact:true}).click();
    await expect(dialog.getByRole('button',{name:'Import reviewed changes',exact:true})).toBeDisabled();
    await dialog.getByRole('button',{name:'Compare main.ts',exact:true}).click();const compare=dialog.getByRole('region',{name:'Runtime version comparison'});
    await expect(compare.getByLabel('baseline version')).toHaveText('main base');await expect(compare.getByLabel('editor version')).toHaveText('main editor');await expect(compare.getByLabel('runtime version')).toHaveText('main runtime');
    const review=await(await owner.request.get(`${base}/environment/changes`,{headers})).json();const query=new URLSearchParams({generation:review.generation,revision:review.revision,path:'main.ts'});
    expect((await member.request.get(`${base}/environment/file?${query}`,{headers})).status()).toBe(404);
    expect((await owner.request.get(`${base}/environment/file?${new URLSearchParams({generation:review.generation,revision:'stale',path:'main.ts'})}`,{headers})).status()).toBe(409);
    for(const choices of [[{path:'unknown',version:'runtime'}],[{path:'main.ts',version:'force'}],[{path:'main.ts',version:'editor'},{path:'main.ts',version:'runtime'}]]) expect((await owner.request.post(`${base}/environment/import`,{headers,data:{generation:review.generation,revision:review.revision,choices}})).status()).toBe(400);
    await dialog.getByRole('combobox',{name:'Version for main.ts',exact:true}).selectOption('editor');await dialog.getByRole('combobox',{name:'Version for other.txt',exact:true}).selectOption('runtime');
    await dialog.getByRole('button',{name:'Refresh file review',exact:true}).click();await expect(dialog.getByRole('combobox',{name:'Version for main.ts',exact:true})).toHaveValue('');await expect(dialog.getByRole('button',{name:'Import reviewed changes',exact:true})).toBeDisabled();
    await dialog.getByRole('combobox',{name:'Version for main.ts',exact:true}).selectOption('editor');await dialog.getByRole('combobox',{name:'Version for other.txt',exact:true}).selectOption('runtime');
    await page.setViewportSize({width:390,height:844});await dialog.getByRole('button',{name:'Compare other.txt',exact:true}).click();await expect(compare.getByLabel('runtime version')).toHaveText('other runtime');await compare.scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('runtime-conflict-choice-mobile.png'),fullPage:true});
    page.once('dialog',d=>void d.dismiss());await dialog.getByRole('button',{name:'Import reviewed changes',exact:true}).click();await expect(editor).toHaveValue('other editor');
    page.once('dialog',d=>void d.accept());await dialog.getByRole('button',{name:'Import reviewed changes',exact:true}).click();await expect(dialog.getByRole('region',{name:'Runtime file changes'})).toHaveCount(0);await expect(editor).toHaveValue('other runtime');
    await peer.getByRole('tab',{name:'main.ts',exact:true}).click();await expect(editor).toHaveValue('main editor');await expect(peer.getByRole('button',{name:'Open safe.txt',exact:true})).toBeVisible();
    const snapshot=await(await owner.request.get(`${base}/export`,{headers})).body();expect(snapshot.length).toBeGreaterThan(0);
  }finally{if(room)await cleanup(owner,room);await owner.close();await member.close();}
});

test('owner resumes captured files without importing, retries once and keeps peer edits in later conflict review',async({browser},testInfo)=>{
  const owner=await browser.newContext(),member=await browser.newContext();let room='';try{
    await register(owner);const person=await register(member);const created=await owner.request.post(`${api}/api/workspaces`,{headers,data:{entries:[{id:'main',parentId:null,name:'main.txt',kind:'file',deleted:false}],contents:{main:'base'}}});expect(created.status()).toBe(201);room=(await created.json()).room;const base=`${api}/api/workspaces/${room}`;await owner.request.post(`${base}/members`,{headers,data:{email:person.email}});
    const page=await owner.newPage(),peer=await member.newPage();await Promise.all([page.goto(`/?room=${room}`),peer.goto(`/?room=${room}`)]);const peerEditor=peer.getByRole('textbox',{name:'Code editor',exact:true});await expect(peerEditor).toHaveValue('base');
    await page.getByRole('button',{name:'Runtime',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Workspace runtime'});await dialog.getByRole('checkbox',{name:'Writable runtime files',exact:true}).check();await dialog.getByRole('button',{name:'Start environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('ready',{timeout:25000});
    const first=await read(owner,room);await runtimeCommand(owner,room,'printf runtime-one > main.txt; printf generated > new.txt');await dialog.getByRole('button',{name:'Stop environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('stopped',{timeout:15000});
    expect((await member.request.post(`${base}/environment/resume`,{headers,data:{generation:first.generation,requestId:crypto.randomUUID()}})).status()).toBe(404);
    expect((await owner.request.post(`${base}/environment/resume`,{headers,data:{generation:crypto.randomUUID(),requestId:crypto.randomUUID()}})).status()).toBe(409);
    await peerEditor.fill('peer edit');await expect(peer.getByTestId('connection-status')).toHaveText('Synced to local server');await page.reload();await page.getByRole('button',{name:'Runtime',exact:true}).click();await expect(dialog.getByRole('button',{name:'Resume captured runtime',exact:true})).toBeEnabled();
    const payloads:unknown[]=[];let lose=true;await page.route(`${base}/environment/resume`,async route=>{payloads.push(route.request().postDataJSON());const response=await route.fetch();if(lose){lose=false;await route.abort('failed');}else await route.fulfill({response});});
    await page.setViewportSize({width:390,height:844});await dialog.getByRole('button',{name:'Resume captured runtime',exact:true}).scrollIntoViewIfNeeded();await expect(dialog.getByRole('button',{name:'Resume captured runtime',exact:true})).toBeInViewport();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('resume-runtime-mobile.png'),fullPage:true});
    await dialog.getByRole('button',{name:'Resume captured runtime',exact:true}).click();await expect(dialog.getByRole('button',{name:'Retry runtime request',exact:true})).toBeVisible();await dialog.getByRole('button',{name:'Retry runtime request',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('ready',{timeout:25000});expect(payloads).toHaveLength(2);expect(payloads[1]).toEqual(payloads[0]);const next=await read(owner,room);expect(next.resumedFrom).toBe(first.generation);expect(next.generation).not.toBe(first.generation);expect(next.writable).toBe(true);expect(next.pendingChanges).toBe(false);
    await runtimeCommand(owner,room,'cat main.txt; cat new.txt');await expect(dialog.getByLabel('Command standard output',{exact:true})).toHaveText('runtime-onegenerated');await expect(peerEditor).toHaveValue('peer edit');await runtimeCommand(owner,room,'printf runtime-two > main.txt');
    await dialog.getByRole('button',{name:'Stop environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('stopped',{timeout:15000});await dialog.getByRole('button',{name:'Review runtime changes',exact:true}).click();await dialog.getByRole('button',{name:'Compare main.txt',exact:true}).click();const comparison=dialog.getByRole('region',{name:'Runtime version comparison'});await expect(comparison.getByLabel('baseline version')).toHaveText('base');await expect(comparison.getByLabel('editor version')).toHaveText('peer edit');await expect(comparison.getByLabel('runtime version')).toHaveText('runtime-two');await expect(dialog.getByRole('button',{name:'Import reviewed changes',exact:true})).toBeDisabled();
    expect((await owner.request.post(`${base}/environment/resume`,{headers,data:payloads[0]})).status()).toBe(202);expect((await read(owner,room)).status).toBe('stopped');expect((await owner.request.post(`${base}/environment/resume`,{headers,data:{generation:first.generation,requestId:crypto.randomUUID()}})).status()).toBe(409);
  }finally{if(room)await cleanup(owner,room);await owner.close();await member.close();}
});

test('owner drafts merged text, rejects invalid and stale imports, then publishes to both users',async({browser},testInfo)=>{
  const owner=await browser.newContext(),member=await browser.newContext();let room='';try{
    await register(owner);const person=await register(member);room=await workspace(owner);const base=`${api}/api/workspaces/${room}`;
    await owner.request.post(`${base}/members`,{headers,data:{email:person.email}});
    const page=await owner.newPage(),peer=await member.newPage();await Promise.all([page.goto(`/?room=${room}`),peer.goto(`/?room=${room}`)]);
    const peerEditor=peer.getByRole('textbox',{name:'Code editor',exact:true});await expect(peerEditor).toHaveValue('console.log("first");');
    await page.getByRole('button',{name:'Runtime',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Workspace runtime'});
    await dialog.getByRole('checkbox',{name:'Writable runtime files',exact:true}).check();await dialog.getByRole('button',{name:'Start environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('ready',{timeout:25000});
    await runtimeCommand(owner,room,'printf runtime > main.ts');await peerEditor.fill('editor');await expect(page.getByRole('textbox',{name:'Code editor',exact:true})).toHaveValue('editor');
    await dialog.getByRole('button',{name:'Stop environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('stopped',{timeout:15000});await dialog.getByRole('button',{name:'Review runtime changes',exact:true}).click();
    const select=dialog.getByRole('combobox',{name:'Version for main.ts',exact:true}),draft=dialog.getByRole('textbox',{name:'Merged text for main.ts',exact:true});
    await select.selectOption('merged');await dialog.getByRole('button',{name:'Compare main.ts',exact:true}).click();await dialog.getByRole('button',{name:'Copy editor to merged draft',exact:true}).click();await expect(draft).toHaveValue('editor');await dialog.getByRole('button',{name:'Copy runtime to merged draft',exact:true}).click();await expect(draft).toHaveValue('runtime');
    const review=await(await owner.request.get(`${base}/environment/changes`,{headers})).json();
    for(const text of [null,1,'bad\0text','🌍'.repeat(25601)])expect((await owner.request.post(`${base}/environment/import`,{headers,data:{generation:review.generation,revision:review.revision,choices:[{path:'main.ts',version:'merged',text}]}})).status()).toBe(400);
    expect((await member.request.post(`${base}/environment/import`,{headers,data:{generation:review.generation,revision:review.revision,choices:[{path:'main.ts',version:'merged',text:'unauthorized'}]}})).status()).toBe(404);
    await draft.fill('x'.repeat(102401));await dialog.getByRole('button',{name:'Import reviewed changes',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('100 KiB');await expect(peerEditor).toHaveValue('editor');
    const downloadButton=dialog.getByRole('button',{name:'Download merged draft for main.ts',exact:true});
    await downloadButton.click();await expect(dialog.getByRole('alert')).toContainText('100 KiB');
    const downloadedText=async()=>{const pending=page.waitForEvent('download');await downloadButton.click();const download=await pending;expect(download.suggestedFilename()).toBe('main.ts.merged.txt');const stream=await download.createReadStream();const chunks:Buffer[]=[];for await(const chunk of stream!)chunks.push(Buffer.from(chunk));return Buffer.concat(chunks).toString('utf8');};
    await draft.fill('');expect(await downloadedText()).toBe('');await expect(peerEditor).toHaveValue('editor');await expect(draft).toHaveValue('');
    await draft.fill('combined');await peerEditor.fill('newer editor');await expect(page.getByRole('textbox',{name:'Code editor',exact:true})).toHaveValue('newer editor');
    page.once('dialog',d=>void d.accept());const response=page.waitForResponse(`${base}/environment/import`);await dialog.getByRole('button',{name:'Import reviewed changes',exact:true}).click();expect((await response).status()).toBe(409);await expect(draft).toHaveValue('combined');await expect(peerEditor).toHaveValue('newer editor');const savedDraft=await downloadedText();expect(savedDraft).toBe('combined');await expect(dialog.getByRole('region',{name:'Runtime file changes'})).toContainText('Draft download started for main.ts');
    await dialog.getByRole('button',{name:'Refresh file review',exact:true}).click();await expect(select).toHaveValue('');await select.selectOption('merged');await expect(draft).toHaveValue('');
    const loader=dialog.getByLabel('Load merged draft for main.ts',{exact:true});
    for(const [name,buffer,message] of [['invalid.txt',Buffer.from([0xff]),'UTF-8'],['binary.txt',Buffer.from('a\0b'),'NUL'],['large.txt',Buffer.alloc(102401,120),'100 KiB']] as const){await loader.setInputFiles({name,mimeType:'text/plain',buffer});await expect(dialog.getByRole('alert')).toContainText(message);await expect(draft).toHaveValue('');}
    await loader.setInputFiles({name:'main.ts.merged.txt',mimeType:'text/plain',buffer:Buffer.from(savedDraft)});await expect(draft).toHaveValue(savedDraft);await expect(peerEditor).toHaveValue('newer editor');
    page.once('dialog',d=>void d.dismiss());await loader.setInputFiles({name:'replacement.txt',mimeType:'text/plain',buffer:Buffer.from('replacement')});await expect(draft).toHaveValue(savedDraft);
    page.once('dialog',d=>void d.accept());await loader.setInputFiles({name:'empty.txt',mimeType:'text/plain',buffer:Buffer.alloc(0)});await expect(draft).toHaveValue('');
    await page.evaluate(()=>{const original=FileReader.prototype.readAsArrayBuffer;FileReader.prototype.readAsArrayBuffer=function(file:Blob){const reader=this;(window as unknown as {releaseDraft:()=>Promise<void>}).releaseDraft=()=>new Promise(resolve=>{FileReader.prototype.readAsArrayBuffer=original;reader.addEventListener('loadend',()=>resolve(),{once:true});original.call(reader,file);});};});
    await loader.setInputFiles({name:'late.txt',mimeType:'text/plain',buffer:Buffer.from('late draft')});await expect(dialog.getByText('Reading draft file...', {exact:true})).toBeVisible();
    await dialog.getByRole('button',{name:'Refresh file review',exact:true}).click();await expect(select).toHaveValue('');await select.selectOption('merged');await expect(draft).toHaveValue('');
    await page.evaluate(()=>(window as unknown as {releaseDraft:()=>Promise<void>}).releaseDraft());await expect(draft).toHaveValue('');
    await loader.setInputFiles({name:'unicode.txt',mimeType:'text/plain',buffer:Buffer.from('\ufeffrestored 🌍\r\nline\r')});await expect(draft).toHaveValue('\ufeffrestored 🌍\nline\n');await expect(peerEditor).toHaveValue('newer editor');
    const combined='newer editor + runtime 🌍\n<img src=x onerror=alert(1)>\n';await draft.fill(combined);expect(await downloadedText()).toBe(combined);await expect(draft).toHaveValue(combined);await expect(peerEditor).toHaveValue('newer editor');
    await page.setViewportSize({width:390,height:844});await draft.scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('manual-merge-mobile.png'),fullPage:true});
    page.once('dialog',d=>void d.dismiss());await dialog.getByRole('button',{name:'Import reviewed changes',exact:true}).click();await expect(peerEditor).toHaveValue('newer editor');await expect(draft).toHaveValue(combined);
    page.once('dialog',d=>void d.accept());await dialog.getByRole('button',{name:'Import reviewed changes',exact:true}).click();await expect(dialog.getByRole('region',{name:'Runtime file changes'})).toHaveCount(0);await expect(peerEditor).toHaveValue(combined);await dialog.getByRole('button',{name:'Close runtime',exact:true}).click();await expect(page.getByRole('textbox',{name:'Code editor',exact:true})).toHaveValue(combined);await page.reload();await expect(page.getByRole('textbox',{name:'Code editor',exact:true})).toHaveValue(combined);
  }finally{if(room)await cleanup(owner,room);await owner.close();await member.close();}
});

test('line comparisons show numbered editor/runtime changes as text and leave collaboration untouched',async({browser},testInfo)=>{
  const owner=await browser.newContext(),member=await browser.newContext();let room='';try{
    await register(owner);const person=await register(member);room=await workspace(owner);await owner.request.post(`${api}/api/workspaces/${room}/members`,{headers,data:{email:person.email}});
    const page=await owner.newPage(),peer=await member.newPage();await Promise.all([page.goto(`/?room=${room}`),peer.goto(`/?room=${room}`)]);
    const editor=page.getByRole('textbox',{name:'Code editor',exact:true}),peerEditor=peer.getByRole('textbox',{name:'Code editor',exact:true});
    await editor.fill('start\nkeep\noriginal\nend\n');await expect(peerEditor).toHaveValue('start\nkeep\noriginal\nend\n');
    await page.getByRole('button',{name:'Runtime',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Workspace runtime'});await dialog.getByRole('checkbox',{name:'Writable runtime files',exact:true}).check();await dialog.getByRole('button',{name:'Start environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('ready',{timeout:25000});
    await runtimeCommand(owner,room,`printf 'start\\nkeep\\nruntime <img src=x onerror=alert(1)>\\nend\\n' > main.ts`);
    await peerEditor.fill('start\nkeep\neditor 🌍\nend\n');await expect(editor).toHaveValue('start\nkeep\neditor 🌍\nend\n');await dialog.getByRole('button',{name:'Stop environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('stopped',{timeout:15000});await dialog.getByRole('button',{name:'Review runtime changes',exact:true}).click();await dialog.getByRole('button',{name:'Compare main.ts',exact:true}).click();
    const toggle=dialog.getByRole('button',{name:'Show line differences',exact:true});await toggle.click();
    const editorDiff=dialog.getByRole('region',{name:'Original to editor differences',exact:true}),runtimeDiff=dialog.getByRole('region',{name:'Original to runtime differences',exact:true});
    await expect(editorDiff.locator('.diff-removed code')).toHaveText('original');await expect(editorDiff.locator('.diff-added code')).toHaveText('editor 🌍');await expect(editorDiff.locator('.diff-added .diff-location')).toHaveText('— / 3');
    await expect(runtimeDiff.locator('.diff-added code')).toHaveText('runtime <img src=x onerror=alert(1)>');await expect(runtimeDiff.locator('img')).toHaveCount(0);await expect(dialog.getByRole('button',{name:'Import reviewed changes',exact:true})).toBeDisabled();
    await page.setViewportSize({width:390,height:844});await runtimeDiff.scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('runtime-line-diff-mobile.png'),fullPage:true});
    await dialog.getByRole('button',{name:'Hide line differences',exact:true}).click();await expect(runtimeDiff).toHaveCount(0);await expect(peerEditor).toHaveValue('start\nkeep\neditor 🌍\nend\n');await expect(dialog.getByRole('combobox',{name:'Version for main.ts',exact:true})).toHaveValue('');
    await dialog.getByRole('button',{name:'Refresh file review',exact:true}).click();await dialog.getByRole('button',{name:'Compare main.ts',exact:true}).click();await expect(dialog.getByRole('button',{name:'Show line differences',exact:true})).toHaveAttribute('aria-expanded','false');
  }finally{if(room)await cleanup(owner,room);await owner.close();await member.close();}
});

test('large line comparisons expand context, page every change and reset on path changes',async({browser},testInfo)=>{
  const owner=await browser.newContext();let room='';try{
    await register(owner);room=await workspace(owner);const page=await owner.newPage();await page.goto(`/?room=${room}`);const editor=page.getByRole('textbox',{name:'Code editor',exact:true});
    const original=Array.from({length:600},(_,i)=>`original ${i}`).join('\n');await editor.fill(original);await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await page.getByRole('button',{name:'Runtime',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Workspace runtime'});await dialog.getByRole('checkbox',{name:'Writable runtime files',exact:true}).check();await dialog.getByRole('button',{name:'Start environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('ready',{timeout:25000});
    await runtimeCommand(owner,room,`node -e 'require("fs").writeFileSync("main.ts",Array.from({length:600},(_,i)=>i<10?"original "+i:"runtime "+i).join("\\n"));require("fs").writeFileSync("created.txt","new file")'`);
    await dialog.getByRole('button',{name:'Stop environment',exact:true}).click();await expect(dialog.getByTestId('environment-status')).toHaveText('stopped',{timeout:15000});await dialog.getByRole('button',{name:'Review runtime changes',exact:true}).click();await dialog.getByRole('button',{name:'Compare main.ts',exact:true}).click();await dialog.getByRole('button',{name:'Show line differences',exact:true}).click();
    const runtimeDiff=dialog.getByRole('region',{name:'Original to runtime differences',exact:true});await expect(runtimeDiff).toContainText('Large changed block');await expect(runtimeDiff).toContainText('Page 1 of 3');await expect(runtimeDiff.locator('li')).toHaveCount(400);await expect(dialog.getByRole('region',{name:'Original to editor differences',exact:true})).toContainText('No text changes.');
    const next=runtimeDiff.getByRole('button',{name:'Next difference page',exact:true}),previous=runtimeDiff.getByRole('button',{name:'Previous difference page',exact:true});
    await expect(previous).toBeDisabled();await next.click();await expect(runtimeDiff).toContainText('Page 2 of 3');await next.click();await expect(runtimeDiff).toContainText('Page 3 of 3');await expect(next).toBeDisabled();await expect(runtimeDiff.locator('code').last()).toHaveText('runtime 599');
    await runtimeDiff.getByRole('button',{name:'Show all unchanged lines',exact:true}).click();await expect(runtimeDiff).toContainText('Page 1 of 3');await expect(previous).toBeDisabled();await expect(runtimeDiff.locator('.diff-context code').nth(3)).toHaveText('original 3');await expect(runtimeDiff.locator('.diff-gap')).toHaveCount(0);await expect(runtimeDiff.locator('li')).toHaveCount(400);
    await next.click();await previous.click();await expect(runtimeDiff).toContainText('Page 1 of 3');
    await runtimeDiff.getByRole('button',{name:'Collapse unchanged lines',exact:true}).click();await expect(runtimeDiff.locator('.diff-gap')).toContainText('4 unchanged lines');
    await page.setViewportSize({width:390,height:844});await runtimeDiff.getByRole('navigation').scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('runtime-diff-navigation-mobile.png'),fullPage:true});
    await next.click();await runtimeDiff.getByRole('button',{name:'Show all unchanged lines',exact:true}).click();await next.click();
    await dialog.getByRole('button',{name:'Compare created.txt',exact:true}).click();await expect(runtimeDiff.locator('.diff-added code')).toHaveText('new file');await expect(runtimeDiff.getByRole('navigation')).toHaveCount(0);await expect(runtimeDiff.getByRole('button',{name:'Show all unchanged lines',exact:true})).toHaveAttribute('aria-pressed','false');
    await dialog.getByRole('button',{name:'Compare main.ts',exact:true}).click();await expect(runtimeDiff).toContainText('Page 1 of 3');await expect(runtimeDiff.getByRole('button',{name:'Show all unchanged lines',exact:true})).toHaveAttribute('aria-pressed','false');
    await dialog.getByRole('button',{name:'Compare created.txt',exact:true}).click();await expect(runtimeDiff.locator('.diff-added code')).toHaveText('new file');await expect(runtimeDiff).toContainText('Original path absent.');await expect(runtimeDiff).not.toContainText('Large changed block');await expect(editor).toHaveValue(original);
  }finally{if(room)await cleanup(owner,room);await owner.close();}
});
