// The Firebase SDK is served from public/vendor (scripts/vendor-firebase.js). These check that the copies, the
// version the app imports and the files the service worker keeps for offline all agree.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';

const read = (path) => readFile(new URL(`../public/${path}`, import.meta.url), 'utf8');
const version = (await read('js/firebase-backend.js')).match(/^const FB_VERSION = '([\d.]+)';$/m)[1];
const shell = [...(await read('sw.js')).matchAll(/^\s*'(\.\/[^']+)',$/gm)].map((m) => m[1]);
const vendored = await readdir(new URL('../public/vendor/firebasejs/', import.meta.url));

test('only the version firebase-backend.js imports is vendored', () => {
  assert.deepEqual(vendored, [version]);
});

test('every SDK file firebase-backend.js imports is vendored, and imports only its neighbours', async () => {
  const backend = await read('js/firebase-backend.js');
  const imported = [...backend.matchAll(/\$\{SDK\}\/(firebase-[\w-]+\.js)/g)].map((m) => m[1]);
  assert.ok(imported.length >= 4);
  for (const file of imported) {
    const code = await read(`vendor/firebasejs/${version}/${file}`);
    assert.doesNotMatch(code, /(?:\bfrom\s*|\bimport\s*\(\s*)["']https?:/, `${file} imports from another site`);
  }
});

test('the service worker keeps the SDK files the app needs to start, at that version', async () => {
  const sdk = shell.filter((path) => path.startsWith('./vendor/'));
  assert.deepEqual(sdk.sort(), ['firebase-app-check.js', 'firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js']
    .map((file) => `./vendor/firebasejs/${version}/${file}`));
});

test('every file in SHELL exists', async () => {
  for (const path of shell.filter((p) => p !== './')) await read(path.slice(2));
});
