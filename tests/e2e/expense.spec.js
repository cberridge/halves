import { addExpense, balance, deleteExpense, entryRow, expect, openApp, test, uniqueDescription } from './fixtures.js';

test('add a 50/50 expense, see the balance change, then delete it', async ({ page, demo, tab }) => {
  const description = uniqueDescription('groceries');
  await openApp(page, { demo });
  const before = await balance(page);
  if (!demo) expect(before, 'the test Tab should start at zero').toBe(0);

  await addExpense(page, { description, amount: '12.50' });
  await expect(entryRow(page, description)).toContainText('You paid £12.50');
  await expect(entryRow(page, description)).toContainText('£6.25');
  await expect.poll(() => balance(page)).toBe(before + 625);
  if (tab) await expect.poll(tab.descriptions).toContain(description);

  await deleteExpense(page, description);
  await expect(entryRow(page, description)).toHaveCount(0);
  await expect.poll(() => balance(page)).toBe(before);
  if (tab) await expect.poll(tab.descriptions).toEqual([]);
});

test('an expense appears for the other person without a refresh', async ({ page, browser, demo }) => {
  test.skip(demo, 'the demo has only one person');
  const description = uniqueDescription('cinema');
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await openApp(page, { demo });
  await openApp(other, { demo, as: 'TEST_USER_B' });

  await addExpense(page, { description, amount: '20' });
  await expect(entryRow(other, description)).toContainText('you borrowed');
  await expect.poll(() => balance(other)).toBe(-1000);

  await deleteExpense(page, description);
  await expect(entryRow(other, description)).toHaveCount(0);
  await expect.poll(() => balance(other)).toBe(0);
  await otherContext.close();
});
