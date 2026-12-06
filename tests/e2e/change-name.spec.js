import { expect, openApp, test } from './fixtures.js';

/** Changes the name through Settings → Change name. */
async function changeName(page, name) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('#menu-sheet').getByRole('button', { name: 'Change name' }).click();
  const sheet = page.locator('#name-sheet');
  await sheet.getByLabel('Your first name').fill(name);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
}

test('each person can change the name their partner sees', async ({ page, demo }) => {
  await openApp(page, { demo });
  const menu = page.locator('#menu-sheet');
  await page.getByRole('button', { name: 'Settings' }).click();
  const original = await menu.locator('p', { hasText: 'Signed in as' }).locator('strong').innerText();
  await menu.getByRole('button', { name: 'Done' }).click();

  // Against the real backend this is a test user shared with other runs, so always put the name back.
  const name = `Testname${Date.now() % 100000}`;
  try {
    await changeName(page, name);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(name);
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(menu).toContainText(`Signed in as ${name}`);
    await menu.getByRole('button', { name: 'Done' }).click();

    // An empty name isn't allowed.
    await page.getByRole('button', { name: 'Settings' }).click();
    await menu.getByRole('button', { name: 'Change name' }).click();
    const sheet = page.locator('#name-sheet');
    await sheet.getByLabel('Your first name').fill('   ');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet.getByRole('alert')).toHaveText('Enter your first name.');
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await expect(sheet).toBeHidden();

    // The sign-in profile has it too, so it's still there after a reload.
    if (!demo) {
      await page.reload();
      await page.getByRole('button', { name: 'Settings' }).click();
      await expect(menu).toContainText(`Signed in as ${name}`);
      await menu.getByRole('button', { name: 'Done' }).click();
    }
  } finally {
    await changeName(page, original);
  }
  await expect(page.getByRole('heading', { level: 1 })).not.toContainText(name);
});
