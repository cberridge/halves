import { addExpense, balance, deleteExpense, entryRow, expect, expectOnServer, openApp, paymentRow, settleUp, test, uniqueDescription } from './fixtures.js';

const TOAST = 'Saved on this phone. Will sync when you’re back online';
const note = (page) => page.locator('.balance').getByText(/not yet synced/);
const tags = (page) => page.getByText('Not synced', { exact: true });

async function expectAllSynced(page) {
  await expect(tags(page)).toHaveCount(0);
  await expect(note(page)).toHaveCount(0);
}

test('an expense added, edited or deleted offline shows as not synced until it syncs', async ({ page, context, demo, tab }) => {
  const description = uniqueDescription('petrol');
  const row = entryRow(page, description);
  await openApp(page, { demo });
  const before = await balance(page);

  await context.setOffline(true);
  await addExpense(page, { description, amount: '30' });
  await expect(page.locator('#toast')).toHaveText(TOAST);
  await expect(row).toContainText('Not synced');
  await expect(note(page)).toHaveText('includes 1 not yet synced');
  await expect.poll(() => balance(page)).toBe(before + 1500);
  await expectOnServer(tab, []);
  await context.setOffline(false);
  await expectAllSynced(page);
  await expect(row).toBeVisible();
  await expectOnServer(tab, [description]);

  await context.setOffline(true);
  await row.click();
  await page.locator('#entry-sheet').getByLabel('Amount').fill('40');
  await page.locator('#entry-sheet').getByRole('button', { name: 'Save' }).click();
  await expect(row).toContainText('£40.00');
  await expect(row).toContainText('Not synced');
  await context.setOffline(false);
  await expectAllSynced(page);

  await context.setOffline(true);
  await deleteExpense(page, description);
  await expect(row).toContainText('Not synced');
  await expect(row).toBeDisabled();
  await expect(note(page)).toHaveText('includes 1 not yet synced');
  await expect.poll(() => balance(page)).toBe(before);
  await expectOnServer(tab, [description]);
  await context.setOffline(false);
  await expect(row).toHaveCount(0);
  await expectAllSynced(page);
  await expectOnServer(tab, []);
});

test('a payment recorded offline shows as not synced until it syncs', async ({ page, context, demo, tab }) => {
  const description = uniqueDescription('flights');
  await openApp(page, { demo });
  const owed = (await balance(page)) + 1500;
  // Added offline because the tag clearing shows that the phone knows it's synced. The server having
  // it isn't enough: going offline before the phone hears back would leave it counted as unsynced.
  await context.setOffline(true);
  await addExpense(page, { description, amount: '30' });
  await expect(note(page)).toHaveText('includes 1 not yet synced');
  await context.setOffline(false);
  await expectAllSynced(page);
  await expect.poll(() => balance(page)).toBe(owed);

  await context.setOffline(true);
  await settleUp(page, { suggests: (owed / 100).toFixed(2) });
  await expect(page.locator('#toast')).toHaveText(TOAST);
  await expect(paymentRow(page)).toContainText('Not synced');
  await expect(page.locator('.balance')).toContainText("You're all settled up");
  await expect(note(page)).toHaveText('includes 1 not yet synced');
  await context.setOffline(false);
  await expectAllSynced(page);
  await expectOnServer(tab, [description, 'Payment']);

  await paymentRow(page).click();
  await page.getByRole('button', { name: 'Delete payment' }).click();
  await expect(page.locator('#toast')).toHaveText('Payment deleted');
  await expect(paymentRow(page)).toHaveCount(0);
  await deleteExpense(page, description);
  await expect(entryRow(page, description)).toHaveCount(0);
  await expectOnServer(tab, []);
});

test('an entry counts as synced once the server has it, even if live updates are held up', { tag: '@smoke' }, async ({ page, context, demo, tab }) => {
  test.skip(demo, 'the demo has no server');
  const description = uniqueDescription('tolls');
  await openApp(page, { demo });
  await context.setOffline(true);
  await addExpense(page, { description, amount: '4' });
  await expect(entryRow(page, description)).toContainText('Not synced');

  // After reconnecting, live updates can take half a minute to start again.
  await context.route('**/Listen/channel**', (route) => route.abort());
  await context.setOffline(false);
  await expectAllSynced(page);
  await expectOnServer(tab, [description]);
});

test('an offline delete is still shown after reopening the app offline', async ({ page, context, demo, tab }) => {
  test.skip(demo, 'the demo forgets everything when it closes');
  const description = uniqueDescription('parking');
  const row = entryRow(page, description);
  await openApp(page, { demo });
  await addExpense(page, { description, amount: '6' });
  await expectOnServer(tab, [description]);

  // The service worker only sees, and so caches, Firebase's files from the second visit.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(row).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const files = performance.getEntriesByType('resource').map((r) => r.name).filter((url) => url.includes('/firebasejs/'));
    return files.length > 0 && (await Promise.all(files.map((url) => caches.match(url)))).every(Boolean);
  })).toBe(true);

  await context.setOffline(true);
  await deleteExpense(page, description);
  await expect(row).toContainText('Not synced');
  await page.reload();
  await expect(row).toContainText('Not synced');
  await expect(row).toBeDisabled();
  await expect(note(page)).toHaveText('includes 1 not yet synced');
  await expectOnServer(tab, [description]);

  await context.setOffline(false);
  await expect(row).toHaveCount(0);
  await expectAllSynced(page);
  await expectOnServer(tab, []);
});
