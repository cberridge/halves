import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstName, fitWithin, tabTitle } from '../public/js/tab.js';

const members = ['me', 'them'];

test('the title is both first names, yours first', () => {
  assert.equal(tabTitle({ me: 'Chris', them: 'Catherine' }, members, 'me'), 'Chris & Catherine');
  assert.equal(tabTitle({ me: 'Chris', them: 'Catherine' }, members, 'them'), 'Catherine & Chris');
});

test('only the first word of each name is used', () => {
  assert.equal(tabTitle({ me: '  Chris Berridge ', them: 'Mary Ann Smith' }, members, 'me'), 'Chris & Mary');
});

test('a missing name leaves just the other one', () => {
  assert.equal(tabTitle({ me: 'Chris' }, ['me'], 'me'), 'Chris'); // the partner hasn't joined yet
  assert.equal(tabTitle({ me: '', them: 'Catherine' }, members, 'me'), 'Catherine');
  assert.equal(tabTitle({ me: 'Chris', them: '   ' }, members, 'me'), 'Chris');
});

test('with no names at all, the title is Halves', () => {
  assert.equal(tabTitle({}, members, 'me'), 'Halves');
  assert.equal(tabTitle(undefined, members, 'me'), 'Halves');
});

test('firstName copes with missing names', () => {
  assert.equal(firstName(undefined), '');
  assert.equal(firstName(null), '');
  assert.equal(firstName('Sam'), 'Sam');
});

test('photos shrink so the longer side fits, keeping their shape', () => {
  assert.deepEqual(fitWithin(4032, 3024, 1200), { width: 1200, height: 900 });
  assert.deepEqual(fitWithin(3024, 4032, 1200), { width: 900, height: 1200 });
  assert.deepEqual(fitWithin(800, 600, 1200), { width: 800, height: 600 }); // never enlarged
});
