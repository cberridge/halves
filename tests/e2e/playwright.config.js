import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import { authFile } from './test-tab.js';

const root = fileURLToPath(new URL('../..', import.meta.url));

// BASE_URL can be a preview address, http://localhost:8000/?demo, or …/?emulator (see below).
const baseURL = process.env.BASE_URL || 'https://halves-27d51.web.app/';
const { hostname, port, searchParams } = new URL(baseURL);
const local = ['localhost', '127.0.0.1'].includes(hostname);
// The demo has no sign-in, so it needs no saved sessions.
const demo = searchParams.has('demo');
// ?emulator runs everything against the Firebase emulators (`npm run test:e2e:emulator`), with
// throwaway test users that emulator-setup.js creates.
const emulator = searchParams.has('emulator');

if (emulator) {
  for (const key of ['TEST_USER_A', 'TEST_USER_B']) {
    process.env[`${key}_EMAIL`] = `${key.toLowerCase()}@example.com`;
    process.env[`${key}_PASSWORD`] = 'emulator-only-password';
  }
} else if (existsSync(`${root}.env.test`)) {
  // Otherwise the test users' credentials come from .env.test (see `npm run seed:test`).
  // Variables that are already set win, which is how GitHub Actions passes its secrets.
  process.loadEnvFile(`${root}.env.test`);
}

export default defineConfig({
  testDir: '.',
  globalSetup: emulator ? './emulator-setup.js' : undefined,
  outputDir: `${root}test-results`,
  // Every test shares one test Tab, so they can't run at the same time.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    viewport: { width: 390, height: 844 },
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    screenshot: 'only-on-failure',
    // A trace would record the test users' passwords.
    trace: 'off',
    demo,
  },
  // Signing in through the form once per run, not per test, keeps under Firebase's limit on
  // checking passwords (#38). Every page then starts signed in as TEST_USER_A.
  // WEBKIT=1 also runs the demo in WebKit, Safari's engine, as CI does. It needs
  // `npx playwright install --with-deps webkit` first.
  projects: demo ? [{ name: 'app' }, ...(process.env.WEBKIT ? [{ name: 'webkit', use: { browserName: 'webkit' } }] : [])] : [
    { name: 'sign-in', testMatch: /\.setup\.js$/ },
    { name: 'app', dependencies: ['sign-in'], use: { storageState: authFile('TEST_USER_A') } },
  ],
  webServer: local ? {
    command: 'npm run serve',
    cwd: root,
    env: { PORT: port || '80' },
    url: new URL('/', baseURL).href,
    // A server that's already there could be serving another worktree's code, so fail instead.
    reuseExistingServer: false,
    stderr: 'ignore',
  } : undefined,
});
