// Creates the two test users and pairs them into a test Tab, through the same public API and rules
// as the app. Used by seed-test-accounts.js (the real project) and the emulator browser tests.
// Running it again skips anything that already exists.
import { randomBytes } from 'node:crypto';
import { DB, auth, findTab, firestore } from './firebase-rest.js';

export const PEOPLE = [
  { key: 'TEST_USER_A', name: 'Test Alex' },
  { key: 'TEST_USER_B', name: 'Test Blake' },
];

// ---------- Test users ----------
async function ensureUser({ key, name }, env) {
  const login = { email: env[`${key}_EMAIL`], password: env[`${key}_PASSWORD`], returnSecureToken: true };
  let session;
  try {
    session = await auth('signInWithPassword', login);
    console.log(`${name}: already exists`);
  } catch (err) {
    // Firebase gives the same error for an unknown email and a wrong password.
    // If it's the password, signing up fails with EMAIL_EXISTS.
    if (!/INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND/.test(err.message)) throw err;
    session = await auth('signUp', login);
    console.log(`${name}: created`);
  }
  if (session.displayName !== name) {
    await auth('update', { idToken: session.idToken, displayName: name });
    console.log(`${name}: display name set`);
  }
  return { uid: session.localId, idToken: session.idToken, name };
}

// ---------- Test Tab ----------
const str = (stringValue) => ({ stringValue });
const list = (uids) => ({ arrayValue: { values: uids.map(str) } });
const names = (user) => ({ mapValue: { fields: { [user.uid]: str(user.name) } } });

// The same writes as createHousehold and joinHousehold in js/firebase-backend.js.
async function createTab(user) {
  // The ID is also the invite code, so it has to be unguessable.
  const path = `${DB}/households/${randomBytes(15).toString('hex')}`;
  await firestore('commit', {
    writes: [{
      update: { name: path, fields: { members: list([user.uid]), names: names(user) } },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: { exists: false },
    }],
  }, user);
  return { path, members: [user.uid] };
}

async function joinTab(tab, user) {
  await firestore('commit', {
    writes: [{
      update: { name: tab.path, fields: { members: list([...tab.members, user.uid]), names: names(user) } },
      updateMask: { fieldPaths: ['members', `names.\`${user.uid}\``] },
      currentDocument: { exists: true },
    }],
  }, user);
}

async function ensureTab(a, b) {
  let tab = await findTab(a);
  const other = await findTab(b);
  if (tab && tab.path === other?.path) return console.log('Test Tab: already exists');
  if (other || tab?.members.length > 1) throw new Error('A test user is already in a different Tab.');
  tab ??= await createTab(a);
  await joinTab(tab, b);
  console.log('Test Tab: created, with both test users in it');
}

/** Makes sure both test users exist and share a test Tab. `env` holds their TEST_USER_*_EMAIL and _PASSWORD. */
export async function ensureTestAccounts(env) {
  const [a, b] = [await ensureUser(PEOPLE[0], env), await ensureUser(PEOPLE[1], env)];
  await ensureTab(a, b);
}
