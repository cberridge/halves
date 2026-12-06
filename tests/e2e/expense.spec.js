import { addExpense, authFile, balance, chooseSplit, deleteExpense, entryRow, expect, expectOnServer, openApp, test, uniqueDescription } from './fixtures.js';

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

test('an expense appears for the other person without a refresh', { tag: '@smoke' }, async ({ page, browser, demo }) => {
  test.skip(demo, 'the demo has only one person');
  const description = uniqueDescription('cinema');
  const otherContext = await browser.newContext({ storageState: authFile('TEST_USER_B') });
  const other = await otherContext.newPage();
  await openApp(page, { demo });
  await openApp(other, { demo });

  await addExpense(page, { description, amount: '20' });
  await expect(entryRow(other, description)).toContainText('you borrowed');
  await expect.poll(() => balance(other)).toBe(-1000);

  await deleteExpense(page, description);
  await expect(entryRow(other, description)).toHaveCount(0);
  await expect.poll(() => balance(other)).toBe(0);
  await otherContext.close();
});

test('split an expense by %', async ({ page, demo, tab }) => {
  const description = uniqueDescription('electricity');
  await openApp(page, { demo });
  const before = await balance(page);

  // 33% of £10.01 isn't a whole number of pence, so the shares have to be rounded.
  await addExpense(page, { description, amount: '10.01', split: 'By %', share: '33' });
  await expect(entryRow(page, description)).toContainText('You paid £10.01 · you £3.30');
  await expect(entryRow(page, description)).toContainText('you lent£6.71');
  await expect.poll(() => balance(page)).toBe(before + 671);
  await expectOnServer(tab, [description]);

  await deleteExpense(page, description);
  await expect.poll(() => balance(page)).toBe(before);
  await expectOnServer(tab, []);
});

test('split an expense the other person paid by exact £', async ({ page, demo, tab }) => {
  const description = uniqueDescription('takeaway');
  await openApp(page, { demo });
  const before = await balance(page);

  await addExpense(page, { description, amount: '20', split: 'Exact £', share: '7.35', paidByPartner: true });
  await expect(entryRow(page, description)).toContainText('paid £20.00 · you £7.35');
  await expect(entryRow(page, description)).toContainText('you borrowed£7.35');
  await expect.poll(() => balance(page)).toBe(before - 735);
  await expectOnServer(tab, [description]);

  await deleteExpense(page, description);
  await expect.poll(() => balance(page)).toBe(before);
  await expectOnServer(tab, []);
});

test('edit an expense', async ({ page, demo, tab }) => {
  const original = uniqueDescription('train');
  const edited = uniqueDescription('taxi');
  const sheet = page.locator('#entry-sheet');
  await openApp(page, { demo });
  const before = await balance(page);
  await addExpense(page, { description: original, amount: '12.50' });
  await expectOnServer(tab, [original]);

  await entryRow(page, original).click();
  await expect(sheet.getByRole('heading', { name: 'Edit expense' })).toBeVisible();
  await expect(sheet.getByLabel('What for?')).toHaveValue(original);
  await expect(sheet.getByLabel('Amount')).toHaveValue('12.50');
  await sheet.getByLabel('What for?').fill(edited);
  await sheet.getByLabel('Amount').fill('30');
  await chooseSplit(sheet, 'Exact £', '10');
  await expect(sheet.locator('#split-preview')).toContainText('You £10.00');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();

  await expect(entryRow(page, original)).toHaveCount(0);
  await expect(entryRow(page, edited)).toContainText('You paid £30.00 · you £10.00');
  await expect.poll(() => balance(page)).toBe(before + 2000);
  await expectOnServer(tab, [edited]);

  // The split is still there when it's opened again.
  await entryRow(page, edited).click();
  await expect(sheet.getByRole('radio', { name: 'Exact £' })).toBeChecked();
  await expect(sheet.getByLabel('Your share')).toHaveValue('10.00');
  await sheet.getByRole('button', { name: 'Cancel' }).click();

  await deleteExpense(page, edited);
  await expect.poll(() => balance(page)).toBe(before);
  await expectOnServer(tab, []);
});

test('an amount over £100,000 is refused before saving', async ({ page, demo, tab }) => {
  const description = uniqueDescription('too much');
  await openApp(page, { demo });
  await page.getByRole('button', { name: 'Add expense' }).click();
  const sheet = page.locator('#entry-sheet');
  await expect(sheet.getByLabel('What for?')).toBeFocused();
  await sheet.getByLabel('What for?').fill(description);
  await sheet.getByLabel('Amount').fill('100000.01');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Amounts can be up to £100,000.00.');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(entryRow(page, description)).toHaveCount(0);
  await expectOnServer(tab, []);
});
