import { test, expect } from '@playwright/test';

test('creates a React starter without replacing local work and shares its files', async ({ page }) => {
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'Code editor', exact: true });
  await editor.fill('my existing draft');
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
  await dialog.getByRole('textbox', { name: 'Project folder' }).fill('react-demo');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(editor).toHaveValue('my existing draft');
  await page.getByRole('button', { name: 'Open react-demo/src/App.tsx', exact: true }).click();
  await expect(editor).toHaveValue(/Hello from CodeRoom!/);
  await page.getByRole('button', { name: 'Share this workspace', exact: true }).click();
  await expect(page).toHaveURL(/\?room=/);
  await page.getByRole('button', { name: 'Folder react-demo', exact: true }).click();
  await page.getByRole('button', { name: 'Folder react-demo/src', exact: true }).click();
  await page.getByRole('button', { name: 'Open react-demo/package.json', exact: true }).click();
  await expect(editor).toHaveValue(/"react"/);
});
