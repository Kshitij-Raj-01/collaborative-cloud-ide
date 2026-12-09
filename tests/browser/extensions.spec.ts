import { test, expect } from '@playwright/test';

test('opt-in extension command edits the document and participates in local undo', async ({ page }) => {
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.fill('answer');
  await page.getByRole('button', { name: 'Extensions', exact: true }).click();
  const manager = page.getByRole('dialog', { name: 'CodeRoom extensions' });
  await manager.getByRole('checkbox', { name: 'JavaScript tools' }).check();
  await manager.getByRole('button', { name: 'Close extensions' }).click();
  await editor.focus(); await editor.press('Control+a');
  await editor.press('Control+Shift+p');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox', { name: 'Find a command' }).fill('Wrap selection in console.log');
  await palette.getByRole('option', { name: 'JavaScript tools: Wrap selection in console.log' }).click();
  await expect(editor).toHaveValue('console.log(answer);');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(editor).toHaveValue('answer');
  await page.reload();
  await page.getByRole('button', { name: 'Extensions', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'CodeRoom extensions' }).getByRole('checkbox', { name: 'JavaScript tools' })).toBeChecked();
});
