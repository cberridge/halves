import { readFile } from 'node:fs/promises';
import { addExpense, deleteExpense, entryRow, expect, expectOnServer, openApp, test, uniqueDescription } from './fixtures.js';

test('the menu shows who is sharing, exports a CSV and signs out', async ({ page, demo, tab }) => {
  const description = uniqueDescription('books');
  const menu = page.locator('#menu-sheet');
  await openApp(page, { demo });
  await addExpense(page, { description, amount: '12.50' });
  await expect(entryRow(page, description)).toBeVisible();
  await expectOnServer(tab, [description]);

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(menu).toContainText('Signed in as');
  await expect(menu).toContainText('Sharing with');
  await expect(menu).not.toContainText('nobody yet');

  const downloading = page.waitForEvent('download');
  await menu.getByRole('button', { name: 'Export as CSV' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^halves-\d{4}-\d{2}-\d{2}\.csv$/);
  const row = (await readFile(await download.path(), 'utf8')).split('\n').find((line) => line.includes(description));
  expect(row).toContain(`"expense","${description}","12.50"`);
  expect(row).toMatch(/"6\.25","6\.25"$/);

  await menu.getByRole('button', { name: 'Done' }).click();
  await expect(menu).toBeHidden();
  await deleteExpense(page, description);
  await expect(entryRow(page, description)).toHaveCount(0);
  await expectOnServer(tab, []);

  await page.getByRole('button', { name: 'Settings' }).click();
  await menu.getByRole('button', { name: 'Sign out' }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});
