// Run with: node --test tests/
// firebase-backend.js and demo-backend.js are two versions of one interface: app.js uses
// whichever is loaded, so they must export the same names. They're read as text, not imported,
// because one loads Firebase from a CDN and the other needs a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** The names a module exports with `export function|const|let|class`, or `export { … }`. */
function exportNames(source) {
  const names = new Set();
  for (const [, name] of source.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(name);
  for (const [, list] of source.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of list.split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) names.add(name);
    }
  }
  return [...names].sort();
}

const exportsOf = (file) => exportNames(readFileSync(new URL(`../public/js/${file}`, import.meta.url), 'utf8'));

test('exportNames finds every kind of export', () => {
  const source = 'export function a() {}\nexport async function b() {}\nexport const c = 1;\nexport { d, e as f };\nconst g = 1;';
  assert.deepEqual(exportNames(source), ['a', 'b', 'c', 'd', 'f']);
});

test('the Firebase and demo backends export the same functions', () => {
  const firebase = exportsOf('firebase-backend.js');
  const demo = exportsOf('demo-backend.js');
  assert.ok(firebase.length > 10, 'expected to find the backend’s exports');
  assert.deepEqual(
    { onlyInFirebase: firebase.filter((n) => !demo.includes(n)), onlyInDemo: demo.filter((n) => !firebase.includes(n)) },
    { onlyInFirebase: [], onlyInDemo: [] },
  );
});
