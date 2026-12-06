import { expect, openApp, test } from './fixtures.js';

/** Pretends the browser has offered to install the app, and records whether the prompt was shown. */
async function offerInstall(page) {
  await page.evaluate(() => {
    const ev = new Event('beforeinstallprompt', { cancelable: true });
    ev.prompt = () => { window.installPrompted = true; };
    ev.userChoice = Promise.resolve({ outcome: 'dismissed' });
    window.dispatchEvent(ev);
  });
}

test('Settings still offers to install after the hint is dismissed', async ({ page, demo }) => {
  const menu = page.locator('#menu-sheet');
  await openApp(page, { demo });
  await offerInstall(page);

  const hint = page.locator('aside.hint');
  await expect(hint).toContainText('Install Halves');
  await hint.getByRole('button', { name: 'Dismiss' }).click();
  await expect(hint).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Add expense' })).toBeVisible();
  await offerInstall(page);
  await expect(hint).toHaveCount(0);

  await page.getByRole('button', { name: 'Settings' }).click();
  await menu.getByRole('button', { name: 'Install Halves' }).click();
  expect(await page.evaluate(() => window.installPrompted)).toBe(true);
  // A prompt can be shown only once, so the button gives way to instructions.
  await expect(menu.getByRole('button', { name: 'Install Halves' })).toHaveCount(0);
  await expect(menu).toContainText('To install Halves');
});

test('Settings explains how to install when the browser has not offered to', async ({ page, demo }) => {
  await openApp(page, { demo });
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.locator('#menu-sheet')).toContainText('To install Halves, open your browser’s menu');
});
