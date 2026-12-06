import { fileURLToPath } from 'node:url';
import { authFile, expect, openApp, test } from './fixtures.js';

// Any image will do: the app shrinks and converts it to JPEG before uploading.
const PHOTO = fileURLToPath(new URL('../../public/icons/icon-192.png', import.meta.url));

const hero = (page) => page.locator('header.hero');
const photo = (page) => hero(page).locator('img.hero-photo');

/** Waits until the photo has actually loaded, not just been put on the page. */
async function expectPhotoShown(page) {
  await expect(photo(page)).toBeVisible();
  await expect.poll(() => photo(page).evaluate((img) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
}

test('the title is both first names, and either person can set and remove the header photo', { tag: '@smoke' }, async ({ page, browser, demo, tab }) => {
  const menu = page.locator('#menu-sheet');
  await openApp(page, { demo });
  await expect(hero(page).getByRole('heading', { level: 1 })).toHaveText(/^\S+ & \S+$/);
  await expect(photo(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Settings' }).click();
  const choosing = page.waitForEvent('filechooser');
  await menu.getByRole('button', { name: 'Add header photo' }).click();
  await (await choosing).setFiles(PHOTO);
  await expect(menu).toBeHidden(); // the upload doesn't hold the sheet open
  await expectPhotoShown(page);
  if (tab) await expect.poll(() => tab.headerPhoto()).toMatch(/^tabs\/[^/]+\/header-\d+\.jpg$/);

  if (!demo) {
    const otherContext = await browser.newContext({ storageState: authFile('TEST_USER_B') });
    const other = await otherContext.newPage();
    await openApp(other, { demo });
    await expectPhotoShown(other);
    await otherContext.close();
  }

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(menu.getByRole('button', { name: 'Change photo' })).toBeVisible();
  await menu.getByRole('button', { name: 'Remove photo' }).click(); // openApp accepts the confirm
  await expect(menu).toBeHidden();
  await expect(photo(page)).toHaveCount(0);
  if (tab) await expect.poll(() => tab.headerPhoto()).toBeNull();
});

test('the header photo can’t be changed offline', async ({ page, context, demo }) => {
  const menu = page.locator('#menu-sheet');
  await openApp(page, { demo });
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Settings' }).click();
  let chooserOpened = false;
  page.on('filechooser', () => { chooserOpened = true; });
  await menu.getByRole('button', { name: 'Add header photo' }).click();
  await expect(page.locator('#toast')).toHaveText('Connect to the internet to change the header photo');
  expect(chooserOpened).toBe(false);
  await context.setOffline(false);
});
