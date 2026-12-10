import { test, expect, type BrowserContext } from '@playwright/test';
const api = 'http://127.0.0.1:23136';
const headers = { Origin: 'http://127.0.0.1:5176' };
async function register(context: BrowserContext) {
  const response = await context.request.post(`${api}/api/auth/register`, { headers, data: { email: `invite-${crypto.randomUUID()}@example.test`, password: `Test-only-${crypto.randomUUID()}` } });
  expect(response.status()).toBe(200); return (await response.json()).user;
}
async function room(context: BrowserContext) {
  const response = await context.request.post(`${api}/api/workspaces`, { headers, data: { entries: [{ id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false }], contents: { main: 'invite-only code' } } });
  expect(response.status()).toBe(201); return (await response.json()).room as string;
}
async function invitation(context: BrowserContext, id: string, maxUses = 1) {
  const response = await context.request.post(`${api}/api/workspaces/${id}/invitations`, { headers, data: { hours: 24, maxUses } });
  expect(response.status()).toBe(200); return await response.json() as { token: string; invitation: { id: string } };
}

test('owner creates an invite and an unregistered recipient signs up before explicitly accepting', async ({ browser }, testInfo) => {
  const owner = await browser.newContext(); const guest = await browser.newContext();
  try {
    await register(owner); const id = await room(owner);
    const page = await owner.newPage(); await page.goto(`/?room=${id}`);
    await page.getByRole('button', { name: 'Manage access', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace access' });
    await dialog.getByRole('button', { name: 'Invitations', exact: true }).click();
    await dialog.getByRole('button', { name: 'Create invitation link', exact: true }).click();
    const link = await dialog.getByRole('textbox', { name: 'Invitation link', exact: true }).inputValue();
    expect(link).toContain('/#invite=');
    await page.screenshot({ path: testInfo.outputPath('invitations-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: testInfo.outputPath('invitations-mobile.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const recipient = await guest.newPage(); await recipient.goto(link);
    await expect(recipient.getByLabel('Email', { exact: true })).toBeVisible();
    expect(new URL(recipient.url()).hash).toBe('');
    await recipient.getByRole('button', { name: 'Create an account', exact: true }).click();
    await recipient.getByLabel('Email', { exact: true }).fill(`new-invite-${crypto.randomUUID()}@example.test`);
    await recipient.getByLabel('Password', { exact: true }).fill(`Test-only-${crypto.randomUUID()}`);
    await recipient.getByLabel('Display name', { exact: true }).fill('Invited Developer');
    await recipient.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(recipient.getByRole('heading', { name: 'Join a workspace', exact: true })).toBeVisible();
    expect((await guest.request.get(`${api}/api/workspaces/${id}/files`, { headers })).status()).toBe(404);
    await recipient.screenshot({ path: testInfo.outputPath('accept-invitation.png'), fullPage: true });
    await recipient.getByRole('button', { name: 'Accept invitation', exact: true }).click();
    await expect(recipient).toHaveURL(new RegExp(`room=${id}$`));
    await expect(recipient.getByTestId('connection-status')).toHaveText('Synced to local server');
    await expect(recipient.getByRole('textbox', { name: 'Code editor' })).toHaveValue('invite-only code');
    const list = await (await owner.request.get(`${api}/api/workspaces/${id}/invitations`, { headers })).json();
    expect(list.invitations[0].useCount).toBe(1); expect(JSON.stringify(list)).not.toContain(link.split('=')[1]);
  } finally { await owner.close(); await guest.close(); }
});

test('one-use invitation admits exactly one of two concurrent accounts and repeat joins are idempotent', async ({ browser }) => {
  const owner = await browser.newContext(); const a = await browser.newContext(); const b = await browser.newContext();
  try {
    await register(owner); await register(a); await register(b); const id = await room(owner); const invite = await invitation(owner, id);
    const responses = await Promise.all([a, b].map(context => context.request.post(`${api}/api/invitations/redeem`, { headers, data: { token: invite.token } })));
    expect(responses.map(response => response.status()).sort()).toEqual([200, 410]);
    const winner = responses[0].ok() ? a : b; const loser = winner === a ? b : a;
    expect((await winner.request.get(`${api}/api/workspaces/${id}/files`, { headers })).status()).toBe(200);
    expect((await loser.request.get(`${api}/api/workspaces/${id}/files`, { headers })).status()).toBe(404);
    const again = await winner.request.post(`${api}/api/invitations/redeem`, { headers, data: { token: invite.token } });
    expect((await again.json()).alreadyMember).toBe(true);
    const list = await (await owner.request.get(`${api}/api/workspaces/${id}/invitations`, { headers })).json();
    expect(list.invitations[0].useCount).toBe(1);
    expect((await winner.request.post(`${api}/api/workspaces/${id}/invitations`, { headers, data: { hours: 24, maxUses: 1 } })).status()).toBe(404);
  } finally { await owner.close(); await a.close(); await b.close(); }
});

test('revoked and invalid invitations grant no access and an owner can revoke through the UI', async ({ browser }) => {
  const owner = await browser.newContext(); const guest = await browser.newContext();
  try {
    await register(owner); await register(guest); const id = await room(owner); const invite = await invitation(owner, id, 5);
    const page = await owner.newPage(); await page.goto(`/?room=${id}`);
    await page.getByRole('button', { name: 'Manage access', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Workspace access' }); await dialog.getByRole('button', { name: 'Invitations', exact: true }).click();
    await dialog.getByRole('button', { name: `Revoke invitation ${invite.invitation.id}`, exact: true }).click();
    await expect(dialog.getByText('Revoked', { exact: true })).toBeVisible();
    const recipient = await guest.newPage(); await recipient.goto(`/#invite=${invite.token}`);
    await recipient.getByRole('button', { name: 'Accept invitation', exact: true }).click();
    await expect(recipient.getByRole('alert')).toContainText('no longer available');
    expect((await guest.request.get(`${api}/api/workspaces/${id}/files`, { headers })).status()).toBe(404);
    const bad = await guest.request.post(`${api}/api/invitations/redeem`, { headers, data: { token: 'invalid' } }); expect(bad.status()).toBe(410);
    expect((await guest.request.get(`${api}/api/workspaces/${id}/invitations`, { headers })).status()).toBe(404);
    expect((await guest.request.post(`${api}/api/workspaces/${id}/invitations/${invite.invitation.id}/revoke`, { headers, data: {} })).status()).toBe(404);
  } finally { await owner.close(); await guest.close(); }
});

test('hash-only invitation navigation preserves saved drafts and cancel/reload never consumes a use', async ({ browser }) => {
  const owner = await browser.newContext(); const guest = await browser.newContext();
  try {
    await register(owner); await register(guest); const id = await room(owner); const invite = await invitation(owner, id);
    const page = await guest.newPage(); await page.goto('/');
    await page.getByRole('textbox', { name: 'Code editor' }).fill('saved recipient draft');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await page.goto(`/#invite=${invite.token}`);
    await expect(page.getByRole('button', { name: 'Accept invitation', exact: true })).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Reopen your invitation', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to editor', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('saved recipient draft');
    await page.goto(`/#invite=${invite.token}`);
    await page.getByRole('button', { name: 'Cancel invitation', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('saved recipient draft');
    expect((await guest.request.get(`${api}/api/workspaces/${id}/files`, { headers })).status()).toBe(404);
    const result = await (await owner.request.get(`${api}/api/workspaces/${id}/invitations`, { headers })).json();
    expect(result.invitations[0].useCount).toBe(0);
  } finally { await owner.close(); await guest.close(); }
});
