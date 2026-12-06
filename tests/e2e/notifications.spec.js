import { expect, openApp, test } from './fixtures.js';

// The demo pretends to turn notifications on: a real browser would ask for permission, which a test can't
// answer. The tests against the real backend skip this, so they never save a token in the shared test Tab.
test('Settings turns notifications from the partner on and off', async ({ page, demo }) => {
  test.skip(!demo, 'Needs the demo: a real browser asks for permission first');
  await openApp(page, { demo });
  const menu = page.locator('#menu-sheet');
  await page.getByRole('button', { name: 'Settings' }).click();
  const toggle = menu.getByRole('switch', { name: /^Notify me when Sam adds an expense over £20/ });
  await expect(toggle).not.toBeChecked();

  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.locator('#toast')).toHaveText('You’ll be notified when Sam adds an expense over £20');

  // It's remembered when Settings opens again.
  await menu.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(toggle).toBeChecked();

  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(page.locator('#toast')).toHaveText('Notifications off');
});

test('notifications can’t be turned on offline', async ({ page, context, demo }) => {
  test.skip(!demo, 'Needs the demo: a real browser asks for permission first');
  await openApp(page, { demo });
  await page.getByRole('button', { name: 'Settings' }).click();
  await context.setOffline(true);
  const toggle = page.locator('#menu-sheet').getByRole('switch');
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(page.locator('#toast')).toHaveText('Connect to the internet to turn on notifications');
  await context.setOffline(false);
});
