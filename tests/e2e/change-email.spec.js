// Changing the email you sign in with (#138). The real change signs up someone new, so it only runs on the
// emulators: on the real project it would leave an account behind, or change the test users'.
import { emulators } from '../../public/js/config.js';
import { auth, usingEmulators } from '../../scripts/firebase-rest.js';
import { expect, openApp, test } from './fixtures.js';

test('Settings sends a link to confirm a new email, after checking it', async ({ page, demo }) => {
  test.skip(!demo, 'changes the signed-in person’s email; the emulator test below covers the real backend');
  const sheet = page.locator('#email-sheet');
  await openApp(page, { demo });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('#menu-sheet').getByRole('button', { name: 'Change email' }).click();
  await expect(sheet.getByLabel('New email')).toBeFocused();

  const save = sheet.getByRole('button', { name: 'Save' });
  await sheet.getByLabel('New email').fill('not an email');
  await save.click();
  await expect(sheet.getByRole('alert')).toHaveText('That email address doesn’t look right.');
  await sheet.getByLabel('New email').fill('ALEX@example.com');
  await save.click();
  await expect(sheet.getByRole('alert')).toHaveText('That’s already your email.');
  await sheet.getByLabel('New email').fill('alex.new@example.com');
  await save.click();
  await expect(sheet.getByRole('alert')).toHaveText('Enter your current password.');

  await sheet.getByLabel('Current password').fill('secret');
  await save.click();
  await expect(sheet.locator('#email-sent')).toHaveText(
    'Check alex.new@example.com for a link to confirm the change. Until you click it, sign in with alex@example.com.');
  await expect(sheet.getByLabel('New email')).toBeHidden();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
});

test('offline, Settings says changing your email needs a connection', async ({ page, context, demo }) => {
  test.skip(!demo, 'the emulator test below covers the real backend');
  await openApp(page, { demo });
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('#menu-sheet').getByRole('button', { name: 'Change email' }).click();
  await expect(page.locator('#toast')).toHaveText('You need to be online to change your email');
  await expect(page.locator('#email-sheet')).toBeHidden();
});

/** The emails the Auth emulator would have sent, as { email, newEmail, requestType, oobLink }. */
async function sentEmails() {
  const res = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${emulators.projectId}/oobCodes`);
  return (await res.json()).oobCodes;
}

test('a new email works for signing in once its link is clicked', async ({ browser, demo }) => {
  test.skip(demo || !usingEmulators, 'signs up someone new, so only on the emulators');
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const stamp = Date.now();
  const [email, newEmail, password] = [`e2e-email-${stamp}@example.com`, `e2e-email-new-${stamp}@example.com`, 'change-email-test'];
  await page.goto('');
  await page.getByRole('button', { name: 'Create an account' }).click();
  const form = page.locator('#auth-form');
  await form.getByLabel('Your first name').fill('Robin');
  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill(password);
  await form.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText('Waiting for your partner to join')).toBeVisible();

  const sheet = page.locator('#email-sheet');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('#menu-sheet').getByRole('button', { name: 'Change email' }).click();
  await sheet.getByLabel('New email').fill(newEmail);
  await sheet.getByLabel('Current password').fill('not-the-password');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('That password isn’t right.');

  await sheet.getByLabel('Current password').fill(password);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.locator('#email-sent')).toContainText(`Check ${newEmail}`);

  // Until the link is clicked, the old email still signs in.
  const signIn = (address) => auth('signInWithPassword', { email: address, password, returnSecureToken: true });
  await expect(signIn(email)).resolves.toBeTruthy();
  const sent = (await sentEmails()).find((m) => m.newEmail === newEmail && m.requestType === 'VERIFY_AND_CHANGE_EMAIL');
  expect(sent).toBeTruthy();
  const clicked = await fetch(sent.oobLink);
  expect(clicked.ok).toBe(true);

  await expect(signIn(newEmail)).resolves.toBeTruthy();
  await expect(signIn(email)).rejects.toThrow();
  await context.close();
});
