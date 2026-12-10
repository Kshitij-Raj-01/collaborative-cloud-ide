import { test, expect, type BrowserContext, type Page } from '@playwright/test';
const api = 'http://127.0.0.1:23146'; const headers = { Origin: 'http://127.0.0.1:5186' };
async function register(context: BrowserContext) { const email = `commands-${crypto.randomUUID()}@example.test`, password = `Test-only-${crypto.randomUUID()}`; const response = await context.request.post(`${api}/api/auth/register`, { headers, data: { email, password } }); expect(response.status()).toBe(200); return { ...(await response.json()).user, password }; }
async function workspace(context: BrowserContext) { const response = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', name: 'main.ts', parentId: null, kind: 'file', deleted: false }], contents: { main: 'console.log("shared source");' } } }); expect(response.status()).toBe(201); return (await response.json()).room as string; }
async function open(page: Page, room: string) { await page.goto(`/?room=${room}`); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server'); await page.getByRole('button', { name: 'Runtime', exact: true }).click(); return page.getByRole('dialog', { name: 'Workspace runtime' }); }
async function ready(page: Page) { const dialog = page.getByRole('dialog', { name: 'Workspace runtime' }); await expect(dialog.getByTestId('environment-status')).toHaveText('stopped'); await dialog.getByRole('button', { name: 'Start environment', exact: true }).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 25000 }); }
async function read(context: BrowserContext, room: string) { return (await (await context.request.get(`${api}/api/workspaces/${room}/commands`, { headers })).json()).command; }
async function cleanup(context: BrowserContext, room: string) { try { const route = `${api}/api/workspaces/${room}/environment`; const current = (await (await context.request.get(route, { headers })).json()).environment; if (current && ['starting', 'ready', 'stopping'].includes(current.status)) { await context.request.post(`${route}/stop`, { headers, data: { generation: current.generation, requestId: crypto.randomUUID() } }); await expect.poll(async () => (await (await context.request.get(route, { headers })).json()).environment?.status, { timeout: 20000 }).toBe('stopped'); } } catch { /* The fixture server also drains commands and environments on shutdown. */ } }

test('owner executes commands with live shared output, verified nonzero exits and persistent scratch', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext(); const anonymous = await browser.newContext(); let room = '';
  try {
    await register(owner); const person = await register(member); await register(outsider); room = await workspace(owner); const route = `${api}/api/workspaces/${room}`; expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const page = await owner.newPage(); const dialog = await open(page, room); await ready(page);
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('printf started; sleep 2; node main.ts; printf problem >&2; exit 7'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click();
    await expect(dialog.getByLabel('Command standard output', { exact: true })).toContainText('started'); await expect(dialog.getByTestId('command-status')).toContainText('Exit 7', { timeout: 15000 }); await expect(dialog.getByLabel('Command standard error', { exact: true })).toContainText('problem');
    await expect(dialog.getByTestId('environment-status')).toHaveText('ready'); expect((await read(owner, room)).status).toBe('failed');
    const other = await member.newPage(); const view = await open(other, room); await expect(view.getByLabel('Command standard output', { exact: true })).toContainText('shared source'); await expect(view.getByRole('button', { name: 'Run command', exact: true })).toHaveCount(0);
    expect((await member.request.post(`${route}/commands`, { headers, data: { generation: (await read(owner, room)).generation, command: 'pwd', requestId: crypto.randomUUID() } })).status()).toBe(404);
    expect((await outsider.request.get(`${route}/commands`, { headers })).status()).toBe(404); expect((await anonymous.request.get(`${route}/commands`, { headers })).status()).toBe(401); expect((await owner.request.get(`${route}/commands`, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
    await dialog.getByLabel('Command standard output', { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('workspace-commands-desktop.png'), fullPage: true }); await page.setViewportSize({ width: 390, height: 844 }); await dialog.getByLabel('Command standard output', { exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: testInfo.outputPath('workspace-commands-mobile.png'), fullPage: true }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('printf kept > /tmp/shared-cli; cat /tmp/shared-cli'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0', { timeout: 10000 });
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('cat /tmp/shared-cli'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0'); await expect(dialog.getByLabel('Command standard output', { exact: true })).toHaveText('kept');
    await dialog.getByRole('button', { name: 'Close runtime', exact: true }).click(); await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('console.log("shared source");');
  } finally { if (room) await cleanup(owner, room); await owner.close(); await member.close(); await outsider.close(); await anonymous.close(); }
});

test('cancel stops the environment, a stale cancel cannot kill a later command, and active history cannot be cleared', async ({ browser }) => {
  const owner = await browser.newContext(); let room = '';
  try {
    await register(owner); room = await workspace(owner); const page = await owner.newPage(); const dialog = await open(page, room); await ready(page); const route = `${api}/api/workspaces/${room}`;
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('printf begin; sleep 30'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByLabel('Command standard output', { exact: true })).toHaveText('begin'); const old = await read(owner, room);
    expect((await owner.request.post(`${route}/commands`, { headers, data: { generation: old.generation, command: 'pwd', requestId: crypto.randomUUID() } })).status()).toBe(409); expect((await owner.request.post(`${route}/commands/clear`, { headers, data: {} })).status()).toBe(409);
    await dialog.getByRole('button', { name: 'Stop command & environment', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('cancelled', { timeout: 20000 }); await expect(dialog.getByTestId('environment-status')).toHaveText('stopped');
    await dialog.getByRole('button', { name: 'Start environment', exact: true }).click(); await expect(dialog.getByTestId('environment-status')).toHaveText('ready', { timeout: 25000 });
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('printf next; sleep 2'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByLabel('Command standard output', { exact: true })).toHaveText('next');
    expect((await owner.request.post(`${route}/commands/cancel`, { headers, data: { commandId: old.id } })).status()).toBe(202); await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0', { timeout: 10000 }); await expect(dialog.getByTestId('environment-status')).toHaveText('ready');
  } finally { if (room) await cleanup(owner, room); await owner.close(); }
});

test('uncertain retries execute once, output is text, and logout kills completed background work even after history clear', async ({ browser }) => {
  const owner = await browser.newContext(); const second = await browser.newContext(); const member = await browser.newContext(); let room = '';
  try {
    const account = await register(owner); expect((await second.request.post(`${api}/api/auth/login`, { headers, data: { email: account.email, password: account.password } })).status()).toBe(200); const person = await register(member); room = await workspace(owner); const route = `${api}/api/workspaces/${room}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200); const a = await owner.newPage(); const firstView = await open(a, room); await ready(a);
    const page = await second.newPage(); const dialog = await open(page, room); let dropped = false; const ids: string[] = []; const records: string[] = [];
    await page.route('**/commands', async route => { if (route.request().method() !== 'POST') { await route.continue(); return; } ids.push(route.request().postDataJSON().requestId); const response = await route.fetch(); expect(response.status()).toBe(202); records.push((await response.json()).command.id); if (!dropped) { dropped = true; await route.abort('failed'); } else await route.fulfill({ response }); });
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('echo x >> /tmp/once; sleep 30 >/dev/null 2>&1 & printf detached'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByRole('button', { name: 'Retry command', exact: true })).toBeEnabled(); await dialog.getByRole('button', { name: 'Retry command', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0', { timeout: 15000 });
    expect(ids).toHaveLength(2); expect(ids[0]).toBe(ids[1]); expect(records[0]).toBe(records[1]); await page.unroute('**/commands');
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill(`printf '<script>document.documentElement.dataset.commandAttack="yes"</script>\n'; wc -l < /tmp/once`); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByLabel('Command standard output', { exact: true })).toContainText('<script>'); await expect(dialog.getByLabel('Command standard output', { exact: true })).toContainText('1'); await expect(dialog.locator('.command-output script')).toHaveCount(0); expect(await page.locator('html').getAttribute('data-command-attack')).toBeNull(); await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0');
    const memberPage = await member.newPage(); const memberView = await open(memberPage, room); await expect(memberView.getByLabel('Command standard output', { exact: true })).toContainText('<script>'); expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.id } })).status()).toBe(200); await expect(memberView.getByLabel('Command standard output', { exact: true })).toHaveCount(0); expect((await member.request.get(`${route}/commands`, { headers })).status()).toBe(404);
    page.once('dialog', modal => void modal.accept()); await dialog.getByRole('button', { name: 'Clear command history', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('No command yet'); await expect(dialog.getByTestId('environment-status')).toHaveText('ready');
    expect((await second.request.post(`${api}/api/auth/logout`, { headers, data: {} })).status()).toBe(200); await expect(firstView.getByTestId('environment-status')).toHaveText('stopped', { timeout: 20000 }); expect((await second.request.get(`${route}/commands`, { headers })).status()).toBe(401);
  } finally { if (room) await cleanup(owner, room); await owner.close(); await second.close(); await member.close(); }
});


test('history survives reload, is shared with members, and recalls a command without executing it', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(); const member = await browser.newContext(); const outsider = await browser.newContext(); let room = '';
  try {
    await register(owner); const person = await register(member); await register(outsider); room = await workspace(owner); const route = `${api}/api/workspaces/${room}`;
    expect((await owner.request.post(`${route}/members`, { headers, data: { email: person.email } })).status()).toBe(200);
    const page = await owner.newPage(); let dialog = await open(page, room); await ready(page);
    const firstText = 'echo run >> /tmp/history-count; printf first-output';
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill(firstText); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0'); const first = await read(owner, room);
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('printf second-output; exit 7'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('failed · Exit 7'); const second = await read(owner, room);
    await page.reload(); await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server'); await page.getByRole('button', { name: 'Runtime', exact: true }).click(); dialog = page.getByRole('dialog', { name: 'Workspace runtime' });
    await expect(dialog.getByLabel('Command history', { exact: true }).locator('option')).toHaveCount(3); await dialog.getByLabel('Command history', { exact: true }).selectOption(first.id);
    await expect(dialog.getByTestId('command-review-status')).toHaveText('Earlier command · succeeded · Exit 0'); await expect(dialog.getByLabel('Command standard output', { exact: true })).toHaveText('first-output'); await expect(dialog.getByTestId('command-status')).toHaveText('failed · Exit 7');
    await dialog.getByRole('button', { name: 'Copy command to input', exact: true }).click(); await expect(dialog.getByRole('textbox', { name: 'Workspace command' })).toHaveValue(firstText); expect((await read(owner, room)).id).toBe(second.id);
    const other = await member.newPage(); const memberView = await open(other, room); await memberView.getByLabel('Command history', { exact: true }).selectOption(first.id); await expect(memberView.getByLabel('Command standard output', { exact: true })).toHaveText('first-output'); await expect(memberView.getByRole('button', { name: 'Copy command to input', exact: true })).toHaveCount(0);
    const alienRoom = await workspace(owner); expect((await owner.request.get(`${api}/api/workspaces/${alienRoom}/commands/${first.id}`, { headers })).status()).toBe(404); expect((await outsider.request.get(`${route}/commands/${first.id}`, { headers })).status()).toBe(404); expect((await owner.request.get(`${route}/commands/${first.id}`, { headers: { Origin: 'https://unrelated.example' } })).status()).toBe(403);
    await dialog.getByLabel('Command standard output', { exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: testInfo.outputPath('command-history-desktop.png'), fullPage: true }); await page.setViewportSize({ width: 390, height: 844 }); await dialog.getByLabel('Command history', { exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: testInfo.outputPath('command-history-mobile.png'), fullPage: true }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect.poll(async () => (await read(owner, room)).id).not.toBe(second.id); await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0'); await expect(dialog.getByLabel('Command history', { exact: true })).toHaveValue('');
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('wc -l < /tmp/history-count'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByLabel('Command standard output', { exact: true })).toHaveText('2'); await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0');
    expect((await owner.request.post(`${route}/members/remove`, { headers, data: { userId: person.id } })).status()).toBe(200); await expect(memberView.getByLabel('Command history', { exact: true })).toHaveCount(0); await expect(memberView.getByLabel('Command standard output', { exact: true })).toHaveCount(0); expect((await member.request.get(`${route}/commands/${first.id}`, { headers })).status()).toBe(404);
  } finally { if (room) await cleanup(owner, room); await owner.close(); await member.close(); await outsider.close(); }
});

test('review cannot redirect cancellation and late history responses cannot restore cleared output', async ({ browser }) => {
  const owner = await browser.newContext(); let room = ''; let release: (() => void) | undefined;
  try {
    await register(owner); room = await workspace(owner); const page = await owner.newPage(); const dialog = await open(page, room); await ready(page); const route = `${api}/api/workspaces/${room}/commands`;
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('printf old-output'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0'); const first = await read(owner, room);
    await dialog.getByRole('textbox', { name: 'Workspace command' }).fill('printf live-output; sleep 30'); await dialog.getByRole('button', { name: 'Run command', exact: true }).click(); await expect(dialog.getByLabel('Command standard output', { exact: true })).toHaveText('live-output'); await dialog.getByLabel('Command history', { exact: true }).selectOption(first.id); await expect(dialog.getByLabel('Command standard output', { exact: true })).toHaveText('old-output');
    await dialog.getByRole('button', { name: 'Stop command & environment', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('cancelled', { timeout: 20000 }); await expect(dialog.getByTestId('environment-status')).toHaveText('stopped'); await expect(dialog.getByLabel('Command standard output', { exact: true })).toHaveText('old-output');
    await dialog.getByLabel('Command history', { exact: true }).selectOption('');
    const gate = new Promise<void>(resolve => { release = resolve; }); let intercepted = false;
    await page.route(`**/commands/${first.id}`, async request => { const response = await request.fetch(); intercepted = true; await gate; await request.fulfill({ response }).catch(() => {}); });
    await dialog.getByLabel('Command history', { exact: true }).selectOption(first.id); await expect.poll(() => intercepted).toBe(true); await expect(dialog.getByTestId('command-review-status')).toHaveText('Loading earlier command...');
    page.once('dialog', modal => void modal.accept()); await dialog.getByRole('button', { name: 'Clear command history', exact: true }).click(); await expect(dialog.getByTestId('command-status')).toHaveText('No command yet'); release?.();
    await expect(dialog.getByLabel('Command history', { exact: true })).toHaveCount(0); await expect(dialog.getByLabel('Command standard output', { exact: true })).toHaveCount(0); expect((await owner.request.get(`${route}/${first.id}`, { headers })).status()).toBe(404);
    expect((await owner.request.post(`${route}/${first.id}`, { headers, data: {} })).status()).toBe(405);
  } finally { release?.(); if (room) await cleanup(owner, room); await owner.close(); }
});

test('owner supplies private finite command input and lost-response retries retain command, generation and input',async({browser},testInfo)=>{
  const owner=await browser.newContext(),member=await browser.newContext();let room='';
  try {
    await register(owner);const person=await register(member);room=await workspace(owner);const base=`${api}/api/workspaces/${room}`;await owner.request.post(`${base}/members`,{headers,data:{email:person.email}});
    const page=await owner.newPage(),dialog=await open(page,room);await ready(page);
    const command=dialog.getByRole('textbox',{name:'Workspace command',exact:true}),input=dialog.getByRole('textbox',{name:'Command standard input',exact:true});
    await command.fill('cat; printf problem >&2');await input.fill('é'.repeat(1025));await dialog.getByRole('button',{name:'Run command',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('2048 UTF-8 bytes');await expect(input).toBeEnabled();
    await input.fill('héllo\nworld');const payloads:unknown[]=[];let first=true;
    await page.route(`${base}/commands`,async route=>{if(route.request().method()!=='POST'){await route.continue();return;}payloads.push(route.request().postDataJSON());const response=await route.fetch();if(first){first=false;await route.abort('failed');}else await route.fulfill({response});});
    await dialog.getByRole('button',{name:'Run command',exact:true}).click();await expect(dialog.getByRole('button',{name:'Retry command',exact:true})).toBeVisible();await expect(input).toBeDisabled();await expect(command).toBeDisabled();
    await dialog.getByRole('button',{name:'Retry command',exact:true}).click();await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0',{timeout:15000});expect(payloads).toHaveLength(2);expect(payloads[1]).toEqual(payloads[0]);
    await expect(dialog.getByLabel('Command standard output',{exact:true})).toHaveText('héllo\nworld');await expect(dialog.getByLabel('Command standard error',{exact:true})).toHaveText('problem');
    const accepted=await read(owner,room);const state=await(await member.request.get(`${base}/commands`,{headers})).json();expect(state.command).not.toHaveProperty('stdin');for(const item of state.history)expect(item).not.toHaveProperty('stdin');expect((await(await member.request.get(`${base}/commands/${accepted.id}`,{headers})).json()).command).not.toHaveProperty('stdin');
    const peer=await member.newPage(),peerDialog=await open(peer,room);await expect(peerDialog.getByRole('textbox',{name:'Command standard input',exact:true})).toHaveCount(0);await expect(peerDialog.getByLabel('Command standard output',{exact:true})).toHaveText('héllo\nworld');
    expect((await member.request.post(`${base}/commands`,{headers,data:{generation:accepted.generation,command:'cat',requestId:crypto.randomUUID(),stdin:'attack'}})).status()).toBe(404);
    for(const stdin of [null,12,'é'.repeat(1025)])expect((await owner.request.post(`${base}/commands`,{headers,data:{generation:accepted.generation,command:'cat',requestId:crypto.randomUUID(),stdin}})).status()).toBe(400);
    expect((await owner.request.post(`${base}/commands`,{headers,data:{generation:accepted.generation,command:'cat',requestId:crypto.randomUUID(),stdin:'x'.repeat(33000)}})).status()).toBe(413);
    // Valid escaped input can use six wire bytes for one decoded input byte.
    expect((await owner.request.post(`${base}/commands`,{headers,data:{generation:accepted.generation,command:'exit 0',requestId:crypto.randomUUID(),stdin:'\0'.repeat(2048)}})).status()).toBe(202);
    await expect.poll(async()=>(await read(owner,room)).status).toBe('succeeded');
    await page.setViewportSize({width:390,height:844});await input.scrollIntoViewIfNeeded();await expect(input).toBeInViewport();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('workspace-command-input-mobile.png'),fullPage:true});
    await page.reload();await page.getByRole('button',{name:'Runtime',exact:true}).click();await expect(dialog.getByRole('textbox',{name:'Command standard input',exact:true})).toHaveValue('');
  }finally{if(room)await cleanup(owner,room);await owner.close();await member.close();}
});

test('interactive Python terminal supports live input, retry-safe keystrokes, read-only peers, resize and EOF',async({browser},testInfo)=>{
  const owner=await browser.newContext(),member=await browser.newContext(),observer=await browser.newContext();let room='';
  try{
    const account=await register(owner),person=await register(member);await observer.request.post(`${api}/api/auth/login`,{headers,data:{email:account.email,password:account.password}});room=await workspace(owner);const base=`${api}/api/workspaces/${room}`;
    await owner.request.post(`${base}/members`,{headers,data:{email:person.email}});
    const page=await owner.newPage(),dialog=await open(page,room);await dialog.getByRole('combobox',{name:'Environment runtime',exact:true}).selectOption('python');await ready(page);
    await dialog.getByRole('textbox',{name:'Workspace command',exact:true}).fill(`python -I -u -c 'import sys; print("READY",flush=True); print("NAME:"+input()); print("TAIL:"+sys.stdin.read())'`);
    await dialog.getByRole('checkbox',{name:'Interactive terminal mode',exact:true}).check();await dialog.getByRole('button',{name:'Run command',exact:true}).click();
    await expect(dialog.getByTestId('terminal-input-status')).toContainText('Input connected',{timeout:15000});await expect(dialog.getByLabel('Command standard output',{exact:true})).toContainText('READY');
    const job=await read(owner,room);expect(job.interactive).toBe(true);
    expect((await member.request.post(`${base}/commands/input`,{headers,data:{commandId:job.id,messageId:crypto.randomUUID(),data:'bad'}})).status()).toBe(404);
    expect((await observer.request.post(`${base}/commands/input`,{headers,data:{commandId:job.id,messageId:crypto.randomUUID(),data:'bad'}})).status()).toBe(403);
    expect((await observer.request.post(`${base}/commands/resize`,{headers,data:{commandId:job.id,columns:100,rows:30}})).status()).toBe(403);
    const peer=await member.newPage(),peerDialog=await open(peer,room);await expect(peerDialog.getByTestId('terminal-input-status')).toContainText('Read-only');
    const receipts:unknown[]=[];let lose=true;
    await page.route(`${base}/commands/input`,async route=>{receipts.push(route.request().postDataJSON());const response=await route.fetch();if(lose){lose=false;await route.abort('failed');}else await route.fulfill({response});});
    const terminal=dialog.locator('.terminal-display');await terminal.click();await expect(dialog.getByRole('textbox',{name:'Terminal input',exact:true})).toBeFocused();await page.keyboard.type('héllo');await page.keyboard.press('Enter');
    await expect(dialog.getByRole('button',{name:'Retry terminal input',exact:true})).toBeVisible();await dialog.getByRole('button',{name:'Retry terminal input',exact:true}).click();
    await expect(dialog.getByLabel('Command standard output',{exact:true})).toContainText('NAME:héllo');expect(receipts.length).toBeGreaterThanOrEqual(2);expect(receipts[1]).toEqual(receipts[0]);
    await expect(peerDialog.getByLabel('Command standard output',{exact:true})).toContainText('NAME:héllo');
    await page.setViewportSize({width:390,height:844});await terminal.scrollIntoViewIfNeeded();await expect(terminal).toBeInViewport();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await expect.poll(async()=>(await read(owner,room)).columns).toBeLessThan(80);
    await page.screenshot({path:testInfo.outputPath('interactive-terminal-mobile.png'),fullPage:true});
    await dialog.getByRole('button',{name:'Send EOF (Ctrl+D)',exact:true}).click();await expect(dialog.getByTestId('command-status')).toHaveText('succeeded · Exit 0',{timeout:15000});await expect(dialog.getByLabel('Command standard output',{exact:true})).toContainText('TAIL:');
    expect((await owner.request.get(`${base}/commands`,{headers}).then(r=>r.json())).inputReady).toBe(false);expect((await read(owner,room))).not.toHaveProperty('inputs');
  }finally{if(room)await cleanup(owner,room);await owner.close();await member.close();await observer.close();}
});
test('interactive shell retains its working directory and Ctrl+C interrupts a foreground process without ending the shell',async({context,page})=>{
  await register(context);const room=await workspace(context);try{
    const dialog=await open(page,room);await ready(page);await dialog.getByRole('textbox',{name:'Workspace command',exact:true}).fill('/bin/sh -i');await dialog.getByRole('checkbox',{name:'Interactive terminal mode',exact:true}).check();await dialog.getByRole('button',{name:'Run command',exact:true}).click();
    await expect(dialog.getByTestId('terminal-input-status')).toContainText('Input connected',{timeout:15000});const terminal=dialog.locator('.terminal-display');await terminal.click();await expect(dialog.getByRole('textbox',{name:'Terminal input',exact:true})).toBeFocused();await page.keyboard.type('cd /tmp; pwd');await page.keyboard.press('Enter');await expect(dialog.getByLabel('Command standard output',{exact:true})).toContainText('/tmp');
    await page.keyboard.type('sleep 30');await page.keyboard.press('Enter');await expect(dialog.getByLabel('Command standard output',{exact:true})).toContainText('sleep 30');await dialog.getByRole('button',{name:'Interrupt (Ctrl+C)',exact:true}).click();
    await terminal.click();await page.keyboard.type('printf SHELL_ALIVE');await page.keyboard.press('Enter');await expect(dialog.getByLabel('Command standard output',{exact:true})).toContainText('SHELL_ALIVE');await expect(dialog.getByTestId('command-status')).toHaveText('running');
    await page.keyboard.type('exit');await page.keyboard.press('Enter');await expect(dialog.getByTestId('command-status')).toContainText('Exit',{timeout:15000});await expect(dialog.getByTestId('environment-status')).toHaveText('ready');
  }finally{await cleanup(context,room);}
});

test('logout revokes live terminal control and stops the generation for remaining members',async({browser})=>{
  const owner=await browser.newContext(),member=await browser.newContext();let room='';try{
    await register(owner);const person=await register(member);room=await workspace(owner);const base=`${api}/api/workspaces/${room}`;await owner.request.post(`${base}/members`,{headers,data:{email:person.email}});
    const page=await owner.newPage(),dialog=await open(page,room);await ready(page);await dialog.getByRole('textbox',{name:'Workspace command',exact:true}).fill('cat');await dialog.getByRole('checkbox',{name:'Interactive terminal mode',exact:true}).check();await dialog.getByRole('button',{name:'Run command',exact:true}).click();await expect(dialog.getByTestId('terminal-input-status')).toContainText('Input connected',{timeout:15000});const job=await read(owner,room);
    expect((await owner.request.post(`${api}/api/auth/logout`,{headers,data:{}})).status()).toBe(200);
    expect((await owner.request.post(`${base}/commands/input`,{headers,data:{commandId:job.id,messageId:crypto.randomUUID(),data:'after logout'}})).status()).toBe(401);
    await expect.poll(async()=>(await read(member,room)).status,{timeout:15000}).toBe('cancelled');expect((await member.request.get(`${base}/commands`,{headers}).then(r=>r.json())).inputReady).toBe(false);
  }finally{if(room)await cleanup(member,room);await owner.close();await member.close();}
});
