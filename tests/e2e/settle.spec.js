import { addExpense, balance, deleteExpense, expect, expectOnServer, openApp, paymentRow, settleUp, test, uniqueDescription } from './fixtures.js';

test('settle up, then edit and delete the payment', async ({ page, demo, tab }) => {
  const description = uniqueDescription('hotel');
  const sheet = page.locator('#settle-sheet');
  await openApp(page, { demo });
  const before = await balance(page);
  const owed = before + 1500;
  await addExpense(page, { description, amount: '30' });
  await expect.poll(() => balance(page)).toBe(owed);

  await settleUp(page, { suggests: (owed / 100).toFixed(2) });
  await expect(page.locator('.balance')).toContainText("You're all settled up");
  await expect(page.getByRole('button', { name: 'Settle up' })).toHaveCount(0);
  await expect(paymentRow(page)).toContainText('paid you');
  await expectOnServer(tab, [description, 'Payment']);

  await paymentRow(page).click();
  await expect(sheet.getByRole('heading', { name: 'Edit payment' })).toBeVisible();
  await sheet.getByLabel('Amount').fill('5');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(paymentRow(page)).toContainText('£5.00');
  await expect.poll(() => balance(page)).toBe(owed - 500);

  await paymentRow(page).click();
  await sheet.getByRole('button', { name: 'Delete payment' }).click();
  await expect(paymentRow(page)).toHaveCount(0);
  await expect.poll(() => balance(page)).toBe(owed);

  await deleteExpense(page, description);
  await expect.poll(() => balance(page)).toBe(before);
  await expectOnServer(tab, []);
});
