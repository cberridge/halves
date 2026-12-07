import { addExpense, entryRow, expect, expectOnServer, openApp, test, uniqueDescription } from './fixtures.js';

/** Everything this page's origin keeps in IndexedDB and localStorage, as one string. */
const storedOnPhone = (page) => page.evaluate(async () => {
  const dump = [JSON.stringify(localStorage)];
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((done, fail) => {
      const req = indexedDB.open(name);
      req.onsuccess = () => done(req.result);
      req.onerror = () => fail(req.error);
    });
    for (const store of db.objectStoreNames) {
      const rows = await new Promise((done, fail) => {
        const req = db.transaction(store).objectStore(store).getAll();
        req.onsuccess = () => done(req.result);
        req.onerror = () => fail(req.error);
      });
      dump.push(JSON.stringify(rows));
    }
    db.close();
  }
  return dump.join('\n');
});

async function signOut(page) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('#menu-sheet').getByRole('button', { name: 'Sign out' }).click();
}

test('signing out clears this phone’s copy of the Tab', async ({ page, demo, tab }) => {
  test.skip(demo, 'the demo keeps nothing on the phone');
  const description = uniqueDescription('keys');
  await openApp(page, { demo });
  await addExpense(page, { description, amount: '3' });
  await expect(entryRow(page, description)).toBeVisible();
  await expectOnServer(tab, [description]);
  await page.evaluate(() => localStorage.setItem('headerPhotoUrl:tabs/x/header-1.jpg', 'https://example.invalid/photo'));
  await expect.poll(() => storedOnPhone(page)).toContain(description);

  // Sign-out clears the phone, then reloads. "Sign in" can show before that, so wait for the reload.
  const reloaded = page.waitForEvent('load');
  await signOut(page);
  await reloaded;
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  const left = await storedOnPhone(page);
  expect(left).not.toContain(description);
  expect(left).not.toContain('headerPhotoUrl:');
  // The fixture deletes the expense from the test Tab.
});

test('signing out with changes that haven’t synced asks first', async ({ page, context, demo, tab }) => {
  const description = uniqueDescription('unsynced sign-out');
  await openApp(page, { demo });
  await context.setOffline(true);
  await addExpense(page, { description, amount: '4' });
  await expect(entryRow(page, description)).toContainText('Not synced');

  page.removeAllListeners('dialog');
  const asked = new Promise((done) => page.once('dialog', (d) => { done(d.message()); d.dismiss(); }));
  await signOut(page);
  expect(await asked).toBe('1 change hasn’t synced yet. If you sign out now, it’s lost. Sign out anyway?');
  // Said no, so still signed in, with the change still waiting.
  await expect(page.locator('#menu-sheet')).toBeVisible();
  await page.locator('#menu-sheet').getByRole('button', { name: 'Done' }).click();
  await expect(entryRow(page, description)).toContainText('Not synced');

  await context.setOffline(false);
  await expect(entryRow(page, description)).not.toContainText('Not synced');
  if (!demo) await expectOnServer(tab, [description]);
});
