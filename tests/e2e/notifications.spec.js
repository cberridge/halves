import { expect, openApp, test } from './fixtures.js';

// The demo pretends to turn notifications on: a real browser would ask for permission, which a test can't
// answer. The tests against the real backend skip this, so they never save a token in the shared test Tab.
test('Settings turns notifications from the partner on and off', async ({ page, demo }) => {
  test.skip(!demo, 'Needs the demo: a real browser asks for permission first');
  await openApp(page, { demo });
  const menu = page.locator('#menu-sheet');
  await page.getByRole('button', { name: 'Settings' }).click();
  const toggle = menu.getByRole('switch', { name: /^Notify me when Sam adds something/ });
  await expect(toggle).not.toBeChecked();

  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.locator('#toast')).toHaveText('You’ll be notified when Sam adds something');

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

test('the Tab offers to turn notifications on, once', async ({ page, demo }) => {
  test.skip(!demo, 'Needs the demo: a real browser asks for permission first');
  await openApp(page, { demo });
  const prompt = page.locator('.notify-prompt');
  await expect(prompt).toContainText('Get a notification when Sam adds something?');
  await prompt.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.locator('#toast')).toHaveText('You’ll be notified when Sam adds something');
  await expect(prompt).toBeHidden();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.locator('#menu-sheet').getByRole('switch')).toBeChecked();
});

test('“Not now” hides the offer for good', async ({ page, demo }) => {
  test.skip(!demo, 'Needs the demo: a real browser asks for permission first');
  await openApp(page, { demo });
  const prompt = page.locator('.notify-prompt');
  await prompt.getByRole('button', { name: 'Not now' }).click();
  await expect(prompt).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Add expense' })).toBeVisible();
  await expect(prompt).toBeHidden();
  // Settings still has the switch.
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.locator('#menu-sheet').getByRole('switch')).not.toBeChecked();
});

test('turning notifications off in Settings stops the offer', async ({ page, demo }) => {
  test.skip(!demo, 'Needs the demo: a real browser asks for permission first');
  await openApp(page, { demo });
  await page.locator('.notify-prompt').getByRole('button', { name: 'Turn on' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('#menu-sheet').getByRole('switch').click();
  await page.locator('#menu-sheet').getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.notify-prompt')).toBeHidden();
});
