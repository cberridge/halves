#!/usr/bin/env node
// Copies the Firebase SDK files the app uses into public/vendor/firebasejs/<FB_VERSION>/, so the site serves
// them itself instead of loading them from Google's CDN. Run it after changing FB_VERSION in
// public/js/firebase-backend.js, and commit what it writes: it's not a build step. `npm run vendor:firebase`
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';

// Every SDK file firebase-backend.js imports. firebase-app.js must be one: the others import it.
export const FILES = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js', 'firebase-storage.js', 'firebase-messaging.js',
  'firebase-app-check.js'];

const root = new URL('../public/', import.meta.url);
const backend = await readFile(new URL('js/firebase-backend.js', root), 'utf8');
const version = backend.match(/^const FB_VERSION = '([\d.]+)';$/m)?.[1];
if (!version) throw new Error('No FB_VERSION in public/js/firebase-backend.js');

const cdn = `https://www.gstatic.com/firebasejs/${version}/`;
const vendor = new URL('vendor/firebasejs/', root);
const dir = new URL(`${version}/`, vendor);

// Other versions are no longer used.
for (const old of await readdir(vendor).catch(() => [])) {
  if (old !== version) await rm(new URL(old, vendor), { recursive: true });
}
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });

for (const file of FILES) {
  const res = await fetch(cdn + file);
  if (!res.ok) throw new Error(`${cdn}${file}: ${res.status}`);
  const code = (await res.text())
    // The files import each other by their CDN address. Point those imports at the copies beside them.
    .replaceAll(/(\bfrom\s*|\bimport\s*\(\s*)(["'])https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/([\w-]+\.js)\2/g, '$1$2./$3$2')
    // There are no source maps here, and asking for one would only 404.
    .replace(/\n\/\/# sourceMappingURL=\S+\s*$/, '\n');
  const left = code.match(/(?:\bfrom\s*|\bimport\s*\(\s*)["']https?:[^"']+["']/);
  if (left) throw new Error(`${file} still imports ${left[0]}`);
  await writeFile(new URL(file, dir), code);
  console.log(`public/vendor/firebasejs/${version}/${file}`);
}
