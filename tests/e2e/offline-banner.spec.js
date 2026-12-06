import { expect, openApp, test } from './fixtures.js';

const banner = (page) => page.getByText('You’re offline. Changes are saved on this phone and will sync when you reconnect.');

test('the offline banner shows only while there is no connection', async ({ page, context, demo }) => {
  await openApp(page, { demo });
  await expect(banner(page)).toBeHidden();

  await context.setOffline(true);
  await expect(banner(page)).toBeVisible();

  // It doesn't get in the way of adding an expense.
  await page.getByRole('button', { name: 'Add expense' }).click();
  await page.locator('#entry-sheet').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#entry-sheet')).toBeHidden();

  await context.setOffline(false);
  await expect(banner(page)).toBeHidden();
});

test('the offline banner shows when the app is opened offline', { tag: '@smoke' }, async ({ page, context, demo }) => {
  test.skip(demo, 'the demo has no service worker, so it can’t open offline');
  await page.goto('');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await expect(banner(page)).toBeVisible();
  await context.setOffline(false);
  await expect(banner(page)).toBeHidden();
});
