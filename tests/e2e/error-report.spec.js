// Error reports (#149). Only the live site sends them (it's the only one with App Check), so these check that
// errors elsewhere don't break the page and send nothing. Never on the live site: a deliberate error there would
// be reported for real, and email an alert.
import { usingEmulators } from '../../scripts/firebase-rest.js';
import { expect, openApp, test } from './fixtures.js';

test('an unexpected error doesn’t break the app, and away from the live site nothing is sent', async ({ page, demo }) => {
  test.skip(!demo && !usingEmulators, 'would send a real report from the live site');
  const reports = [];
  page.on('request', (req) => { if (req.url().includes('/report-error')) reports.push(req.url()); });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await openApp(page, { demo });

  await page.evaluate(() => {
    setTimeout(() => { throw new Error('E2E deliberate error'); });
    Promise.reject(new Error('E2E deliberate rejection'));
  });
  await expect.poll(() => errors).toContain('E2E deliberate error');

  // The app carries on.
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.locator('#menu-sheet')).toBeVisible();
  await page.locator('#menu-sheet').getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Add expense' })).toBeVisible();
  expect(reports).toEqual([]);
});
