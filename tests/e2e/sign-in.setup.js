// Signs each test user in through the form once per run and saves the session, so the other tests
// start signed in. Firebase limits how often a project can check passwords, and signing in for every
// test ran into that limit (#38). This is also the test of the sign-in form.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { test as setup, expect } from '@playwright/test';
import { authFile, credentials } from './test-tab.js';

// Firebase Auth keeps its session here. Firestore's offline cache is in IndexedDB too, but a saved
// copy of it would show each test the Tab as it was before the test started.
const AUTH_DB = 'firebaseLocalStorageDb';

for (const as of ['TEST_USER_A', 'TEST_USER_B']) {
  // @smoke: the smoke tests need the sessions this saves.
  setup(`${as} signs in`, { tag: '@smoke' }, async ({ page }) => {
    const { email, password } = credentials(as);
    await page.goto('');
    const form = page.locator('#auth-form');
    await form.getByLabel('Email').fill(email);
    await form.getByLabel('Password').fill(password);
    await form.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('button', { name: 'Add expense' })).toBeVisible();

    const state = await page.context().storageState({ indexedDB: true });
    for (const origin of state.origins) origin.indexedDB = origin.indexedDB?.filter((db) => db.name === AUTH_DB);
    expect(state.origins.some((o) => o.indexedDB?.length), 'Firebase Auth should have saved the session').toBe(true);
    await mkdir(dirname(authFile(as)), { recursive: true });
    await writeFile(authFile(as), JSON.stringify(state));
  });
}
