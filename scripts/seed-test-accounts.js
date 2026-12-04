// Sets up what the automated browser tests sign in with: two test users in the real
// Firebase project, paired into a test Tab, with their credentials in GitHub Actions secrets.
// Run it with `npm run seed:test`. Running it again skips anything that already exists.
//
// It uses the same public API and Firestore rules as the app, so it can only reach its own Tab.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { firebaseConfig } from '../js/config.js';

// GitHub secrets can't be read back, so this git-ignored file is the only readable copy.
const ENV_FILE = fileURLToPath(new URL('../.env.test', import.meta.url));
const PEOPLE = [
  { key: 'TEST_USER_A', name: 'Test Alex' },
  { key: 'TEST_USER_B', name: 'Test Blake' },
];
const SECRETS = PEOPLE.flatMap(({ key }) => [`${key}_EMAIL`, `${key}_PASSWORD`]);

const DB = `projects/${firebaseConfig.projectId}/databases/(default)/documents`;

// ---------- Credentials ----------
const gh = (args, input) => execFileSync('gh', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] });
const existingSecrets = () => JSON.parse(gh(['secret', 'list', '--json', 'name'])).map((s) => s.name);

function loadCredentials(onGitHub) {
  if (existsSync(ENV_FILE)) {
    const env = Object.fromEntries(readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i), line.slice(i + 1)];
    }));
    const missing = SECRETS.filter((name) => !env[name]);
    if (missing.length) throw new Error(`.env.test is missing ${missing.join(', ')}.`);
    return env;
  }
  if (SECRETS.some((name) => onGitHub.includes(name))) {
    throw new Error('The test accounts already exist, but .env.test isn’t on this machine. Copy it from the machine that '
      + 'has it. To start again with new accounts, delete the TEST_USER_* secrets with `gh secret delete` first.');
  }
  const env = {};
  for (const { key } of PEOPLE) {
    // example.com is reserved, so these addresses can never belong to anyone.
    env[`${key}_EMAIL`] = `halves-test-${randomBytes(6).toString('hex')}@example.com`;
    env[`${key}_PASSWORD`] = randomBytes(24).toString('base64url');
  }
  // Saved before the accounts are created, so a failure part-way can be rerun.
  writeFileSync(ENV_FILE, SECRETS.map((name) => `${name}=${env[name]}\n`).join(''), { mode: 0o600 });
  console.log('Created .env.test');
  return env;
}

// ---------- Firebase REST ----------
async function post(url, body, idToken) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(idToken && { Authorization: `Bearer ${idToken}` }) },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error((json.error ?? json[0]?.error)?.message ?? `HTTP ${res.status}`);
  return json;
}
const auth = (method, body) => post(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${firebaseConfig.apiKey}`, body);
const firestore = (method, body, user) => post(`https://firestore.googleapis.com/v1/${DB}:${method}`, body, user.idToken);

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

async function findTab(user) {
  const [{ document: doc }] = await firestore('runQuery', {
    structuredQuery: {
      from: [{ collectionId: 'households' }],
      where: { fieldFilter: { field: { fieldPath: 'members' }, op: 'ARRAY_CONTAINS', value: str(user.uid) } },
      limit: 1,
    },
  }, user);
  return doc && { path: doc.name, members: doc.fields.members.arrayValue.values.map((v) => v.stringValue) };
}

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

// ---------- Run ----------
const onGitHub = existingSecrets();
const env = loadCredentials(onGitHub);
const [a, b] = [await ensureUser(PEOPLE[0], env), await ensureUser(PEOPLE[1], env)];
await ensureTab(a, b);
for (const name of SECRETS) {
  if (onGitHub.includes(name)) console.log(`GitHub secret ${name}: already set`);
  else {
    gh(['secret', 'set', name], env[name]);
    console.log(`GitHub secret ${name}: set`);
  }
}
