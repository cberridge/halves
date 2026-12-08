// Deleting a Tab (#140). Never against the real backend: there it would delete the shared test Tab. So these run
// on ?demo, or sign up new people on the emulators.
import { DB, auth, getDocument, usingEmulators } from '../../scripts/firebase-rest.js';
import { addExpense, expect, openApp, test, uniqueDescription } from './fixtures.js';

test('the administrator can delete the Tab, but only once it’s confirmed and online', async ({ page, context, demo }) => {
  test.skip(!demo, 'would delete the shared test Tab; the emulator test below covers the real backend');
  const menu = page.locator('#menu-sheet');
  const sheet = page.locator('#delete-tab-sheet');
  await openApp(page, { demo });
  const entries = await page.locator('.entry').count();

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(menu).toContainText('You started this Tab, so you’re its administrator.');

  // Cancelling deletes nothing.
  await menu.getByRole('button', { name: 'Delete this Tab' }).click();
  await expect(menu).toBeHidden();
  await expect(sheet).toContainText('You’ll both keep your accounts. You can’t undo it.');
  await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('.entry')).toHaveCount(entries);

  // Offline, it refuses.
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Settings' }).click();
  await menu.getByRole('button', { name: 'Delete this Tab' }).click();
  await sheet.getByRole('button', { name: 'Delete this Tab' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('You need to be online to delete the Tab.');
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.entry')).toHaveCount(entries);
  await context.setOffline(false);

  // Confirming deletes it, and you can start a new one.
  await page.getByRole('button', { name: 'Settings' }).click();
  await menu.getByRole('button', { name: 'Delete this Tab' }).click();
  await expect(page.locator('#delete-tab-error')).toBeEmpty();
  await sheet.getByRole('button', { name: 'Delete this Tab' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('#toast')).toHaveText('Tab deleted');
  await expect(page.getByRole('heading', { name: 'Hi Alex' })).toBeVisible();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText('Waiting for your partner to join')).toBeVisible();
  await expect(page.locator('.entry')).toHaveCount(0);
});

async function signUp(browser, name) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const person = { name, page, context, email: `e2e-${name.toLowerCase()}-${Date.now()}@example.com`, password: 'delete-tab-test' };
  await page.goto('');
  await page.getByRole('button', { name: 'Create an account' }).click();
  const form = page.locator('#auth-form');
  await form.getByLabel('Your first name').fill(name);
  await form.getByLabel('Email').fill(person.email);
  await form.getByLabel('Password').fill(person.password);
  await form.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: `Hi ${name}` })).toBeVisible();
  const session = await auth('signInWithPassword', { email: person.email, password: person.password, returnSecureToken: true });
  person.uid = session.localId;
  return person;
}

// The emulators let `owner` read anything, past the rules.
const OWNER = { idToken: 'owner' };
const exists = (path) => getDocument(`${DB}/${path}`, OWNER).then(() => true, (err) => {
  if (err.status === 404) return false;
  throw err;
});

test('deleting a Tab deletes everything in it, and takes both people back to the start', async ({ browser, demo }) => {
  test.skip(demo || !usingEmulators, 'signs up new people and deletes a Tab, so only on the emulators');
  const alex = await signUp(browser, 'Alex');
  await alex.page.getByRole('button', { name: 'Start' }).click();
  await expect(alex.page.getByText('Waiting for your partner to join')).toBeVisible();
  let hid;
  await expect.poll(async () => {
    hid = (await getDocument(`${DB}/users/${alex.uid}`, OWNER).catch(() => null))?.fields.household.stringValue;
    return hid;
  }).toBeTruthy();

  const sam = await signUp(browser, 'Sam');
  await sam.page.getByLabel('Invite code').fill(hid);
  await sam.page.getByRole('button', { name: 'Join' }).click();
  await expect(sam.page.getByRole('button', { name: 'Add expense' })).toBeVisible();
  await expect(alex.page.getByRole('button', { name: 'Add expense' })).toBeVisible();
  const description = uniqueDescription('weekly shop');
  await addExpense(alex.page, { description, amount: '30' });
  await expect(sam.page.locator('.entry', { hasText: description })).toBeVisible();

  // Only the administrator can delete it.
  await sam.page.getByRole('button', { name: 'Settings' }).click();
  const samMenu = sam.page.locator('#menu-sheet');
  await expect(samMenu).toContainText('Alex started this Tab, so only they can delete it.');
  await expect(samMenu.getByRole('button', { name: 'Delete this Tab' })).toHaveCount(0);
  await samMenu.getByRole('button', { name: 'Done' }).click();

  await alex.page.getByRole('button', { name: 'Settings' }).click();
  await alex.page.locator('#menu-sheet').getByRole('button', { name: 'Delete this Tab' }).click();
  await alex.page.locator('#delete-tab-sheet').getByRole('button', { name: 'Delete this Tab' }).click();
  await expect(alex.page.locator('#toast')).toHaveText('Tab deleted');
  await expect(alex.page.getByRole('heading', { name: 'Hi Alex' })).toBeVisible();
  // Sam's phone follows without a reload.
  await expect(sam.page.getByRole('heading', { name: 'Hi Sam' })).toBeVisible();
  await expect(sam.page.locator('#toast')).not.toContainText('permission');

  for (const path of [`households/${hid}`, `users/${alex.uid}`, `users/${sam.uid}`]) expect(await exists(path), path).toBe(false);
  const left = await getDocument(`${DB}/households/${hid}/entries`, OWNER);
  expect(left.documents ?? []).toHaveLength(0);

  await alex.context.close();
  await sam.context.close();
});
