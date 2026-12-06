import { addExpense, balance, entryRow, expect, expectOnServer, openApp, paymentRow, settleUp, test, uniqueDescription } from './fixtures.js';

test('Settings deletes every expense and payment, but only once it’s confirmed', async ({ page, demo, tab }) => {
  const description = uniqueDescription('takeaway');
  const menu = page.locator('#menu-sheet');
  const confirmSheet = page.locator('#clear-sheet');
  await openApp(page, { demo });
  const owed = (await balance(page)) + 1000;
  await addExpense(page, { description, amount: '20' });
  await settleUp(page, { suggests: (owed / 100).toFixed(2) });
  await expect(paymentRow(page)).toBeVisible();
  await expectOnServer(tab, [description, 'Payment']);
  const count = await page.locator('.entry').count();

  // Cancelling deletes nothing.
  await page.getByRole('button', { name: 'Settings' }).click();
  await menu.getByRole('button', { name: 'Delete all entries' }).click();
  await expect(menu).toBeHidden();
  await expect(confirmSheet).toContainText('You can’t undo it');
  await expect(confirmSheet.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirmSheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmSheet).toBeHidden();
  await expect(page.locator('.entry')).toHaveCount(count);
  await expectOnServer(tab, [description, 'Payment']);

  // Confirming deletes the lot.
  await page.getByRole('button', { name: 'Settings' }).click();
  await menu.getByRole('button', { name: 'Delete all entries' }).click();
  await confirmSheet.getByRole('button', { name: 'Delete all entries' }).click();
  await expect(confirmSheet).toBeHidden();
  await expect(entryRow(page, description)).toHaveCount(0);
  await expect(page.locator('.entry')).toHaveCount(0);
  await expect(page.locator('.balance')).toContainText("You're all settled up");
  await expect(page.getByText('No expenses yet.')).toBeVisible();
  await expectOnServer(tab, []);

  // With nothing left, Settings doesn't offer it.
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(menu.getByRole('button', { name: 'Delete all entries' })).toHaveCount(0);
});

test('deleting all entries offline shows them as not synced until it syncs', async ({ page, context, demo, tab }) => {
  const description = uniqueDescription('cinema');
  const row = entryRow(page, description);
  await openApp(page, { demo });
  await addExpense(page, { description, amount: '18' });
  await expectOnServer(tab, [description]);

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('#menu-sheet').getByRole('button', { name: 'Delete all entries' }).click();
  await page.locator('#clear-sheet').getByRole('button', { name: 'Delete all entries' }).click();
  await expect(page.locator('#toast')).toHaveText('Saved on this phone. Will sync when you’re back online');
  await expect(row).toContainText('Not synced');
  await expect(row).toBeDisabled();
  await expect(page.locator('.balance')).toContainText("You're all settled up");
  await expectOnServer(tab, [description]);

  await context.setOffline(false);
  await expect(page.locator('.entry')).toHaveCount(0);
  await expectOnServer(tab, []);
});
