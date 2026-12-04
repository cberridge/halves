import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const root = fileURLToPath(new URL('../..', import.meta.url));

// Locally the test users' credentials come from .env.test (see `npm run seed:test`).
// Variables that are already set win, which is how GitHub Actions passes its secrets.
if (existsSync(`${root}.env.test`)) process.loadEnvFile(`${root}.env.test`);

// BASE_URL can be a preview address or http://localhost:8000/?demo.
const baseURL = process.env.BASE_URL || 'https://halves-27d51.web.app/';
const { hostname, port } = new URL(baseURL);
const local = ['localhost', '127.0.0.1'].includes(hostname);

export default defineConfig({
  testDir: '.',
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
  },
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
