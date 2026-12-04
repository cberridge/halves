import { test as base, expect } from '@playwright/test';
import { credentials, openTestTab, PAYMENT_DATE, PREFIX } from './test-tab.js';

export { expect };

export const test = base.extend({
  /** True against ?demo, which has no sign-in, no server and some sample entries. */
  demo: async ({ baseURL }, use) => use(new URL(baseURL).searchParams.has('demo')),

  /** The test Tab on the server (null in the demo), cleared before and after each test. */
  tab: [async ({ demo }, use) => {
    const tab = demo ? null : await openTestTab();
    await tab?.clear();
    await use(tab);
    await tab?.clear();
  }, { auto: true }],
});

/** A description no other test uses, which clean-up recognises. */
export const uniqueDescription = (what) => `${PREFIX}${what} ${Date.now()}`;

/** Opens the app, signs in if it isn't the demo, and waits for the Tab. */
export async function openApp(page, { demo, as = 'TEST_USER_A' }) {
  page.on('dialog', (d) => d.accept()); // "Delete this expense?"
  // Not '/', which would drop ?demo from the address.
  await page.goto('');
  if (!demo) {
    const { email, password } = credentials(as);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(page.getByRole('button', { name: 'Add expense' })).toBeVisible();
  // The demo's sample entries arrive just after the first draw.
  if (demo) await expect(page.locator('.entry').first()).toBeVisible();
}

/** The balance card in pence: positive if the person signed in is owed money. */
export async function balance(page) {
  const card = page.locator('.balance');
  const label = await card.locator('.balance-label').innerText();
  if (/settled up/i.test(label)) return 0;
  const pence = Number((await card.locator('.balance-amount').innerText()).replace(/\D/g, ''));
  return /^you owe/i.test(label) ? -pence : pence;
}

/** Adds an expense. `split` is 'By %' or 'Exact £', with `share` as your share. Without it, it's 50 / 50. */
export async function addExpense(page, { description, amount, split, share, paidByPartner = false }) {
  await page.getByRole('button', { name: 'Add expense' }).click();
  const sheet = page.locator('#entry-sheet');
  // The app focuses this just after opening. Typing before then can end up in the wrong box.
  await expect(sheet.getByLabel('What for?')).toBeFocused();
  await sheet.getByLabel('What for?').fill(description);
  await sheet.getByLabel('Amount').fill(amount);
  if (paidByPartner) await sheet.locator('#paid-by').getByRole('radio').nth(1).check();
  if (split) await chooseSplit(sheet, split, share);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
}

export async function chooseSplit(sheet, split, share) {
  await sheet.getByRole('radio', { name: split }).check();
  await sheet.getByLabel('Your share').fill(share);
}

export const entryRow = (page, description) => page.locator('.entry', { hasText: description });

export async function deleteExpense(page, description) {
  await entryRow(page, description).click();
  await page.getByRole('button', { name: 'Delete expense' }).click();
  await expect(page.locator('#entry-sheet')).toBeHidden();
}

/** The payment a test recorded, found by its date. */
export const paymentRow = (page) => page.locator('h3.month', { hasText: 'January 2000' }).locator('+ ul .settlement');

/** Settles up for the amount the app suggests, dated so that clean-up recognises the payment. */
export async function settleUp(page, { suggests }) {
  await page.getByRole('button', { name: 'Settle up' }).click();
  const sheet = page.locator('#settle-sheet');
  await expect(sheet.getByRole('radio', { name: /paid you$/ })).toBeChecked();
  await expect(sheet.getByLabel('Amount')).toHaveValue(suggests);
  await sheet.getByLabel('Date').fill(PAYMENT_DATE);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
}

/** Waits for the server to have exactly these entries. Does nothing in the demo, which has no server. */
export async function expectOnServer(tab, descriptions) {
  if (tab) await expect.poll(async () => (await tab.descriptions()).sort()).toEqual([...descriptions].sort());
}
