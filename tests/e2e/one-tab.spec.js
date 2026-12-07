// users/{uid} records which Tab each person is in (#97). These sign up new people, so they only run on the
// emulators: on the real project they'd leave accounts behind.
import { DB, auth, findTab, getDocument, usingEmulators } from '../../scripts/firebase-rest.js';
import { credentials } from './test-tab.js';
import { expect, openApp, test } from './fixtures.js';

/** Which Tab the server has recorded for this person, or null. */
async function recordedTab({ email, password }) {
  const session = await auth('signInWithPassword', { email, password, returnSecureToken: true });
  const user = { uid: session.localId, idToken: session.idToken };
  const doc = await getDocument(`${DB}/users/${user.uid}`, user).catch((err) => {
    if (err.status === 404) return null;
    throw err;
  });
  return { household: doc?.fields.household?.stringValue ?? null, tab: (await findTab(user))?.path.split('/').pop() ?? null };
}

async function signUp(browser, name) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const person = { page, context, email: `e2e-${name.toLowerCase()}-${Date.now()}@example.com`, password: 'one-tab-test' };
  await page.goto('');
  await page.getByRole('button', { name: 'Create an account' }).click();
  const form = page.locator('#auth-form');
  await form.getByLabel('Your first name').fill(name);
  await form.getByLabel('Email').fill(person.email);
  await form.getByLabel('Password').fill(person.password);
  await form.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: `Hi ${name}` })).toBeVisible();
  return person;
}

test('starting or joining a Tab records which Tab you’re in', async ({ browser, demo }) => {
  test.skip(demo || !usingEmulators, 'signs up new people, so only on the emulators');
  const alex = await signUp(browser, 'Alex');
  await alex.page.getByRole('button', { name: 'Start' }).click();
  await expect(alex.page.getByText('Waiting for your partner to join')).toBeVisible();
  await expect.poll(async () => (await recordedTab(alex)).household).not.toBeNull();
  const { household, tab } = await recordedTab(alex);
  expect(household).toBe(tab);

  const sam = await signUp(browser, 'Sam');
  await sam.page.getByLabel('Invite code').fill(household);
  await sam.page.getByRole('button', { name: 'Join' }).click();
  await expect(sam.page.getByRole('button', { name: 'Add expense' })).toBeVisible();
  await expect(alex.page.getByRole('button', { name: 'Add expense' })).toBeVisible();
  await expect.poll(async () => (await recordedTab(sam)).household).toBe(household);

  await alex.context.close();
  await sam.context.close();
});

test('someone already in a Tab has it recorded when the app opens', async ({ page, demo }) => {
  test.skip(demo || !usingEmulators, 'reads the server directly, so only on the emulators');
  await openApp(page, { demo });
  const testUser = credentials('TEST_USER_A');
  await expect.poll(async () => {
    const { household, tab } = await recordedTab(testUser);
    return household && household === tab;
  }).toBe(true);
});
