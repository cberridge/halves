// Sets up what the automated browser tests sign in with: two test users in the real
// Firebase project, paired into a test Tab, with their credentials in GitHub Actions secrets.
// Run it with `npm run seed:test`. Running it again skips anything that already exists.
//
// It uses the same public API and Firestore rules as the app, so it can only reach its own Tab.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PEOPLE, ensureTestAccounts } from './test-accounts.js';

// GitHub secrets can't be read back, so this git-ignored file is the only readable copy.
const ENV_FILE = fileURLToPath(new URL('../.env.test', import.meta.url));
const SECRETS = PEOPLE.flatMap(({ key }) => [`${key}_EMAIL`, `${key}_PASSWORD`]);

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

// ---------- Run ----------
const onGitHub = existingSecrets();
const env = loadCredentials(onGitHub);
await ensureTestAccounts(env);
for (const name of SECRETS) {
  if (onGitHub.includes(name)) console.log(`GitHub secret ${name}: already set`);
  else {
    gh(['secret', 'set', name], env[name]);
    console.log(`GitHub secret ${name}: set`);
  }
}
