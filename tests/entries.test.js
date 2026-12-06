import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareEntries, lentOrBorrowed } from '../public/js/entries.js';

const at = (seconds, nanoseconds = 0) => ({ seconds, nanoseconds });
const sorted = (entries) => [...entries].sort(compareEntries).map((e) => e.id);

test('entries sort by date, then by when they were added', () => {
  assert.deepEqual(sorted([
    { id: 'third', date: '2026-12-02', createdAt: at(300) },
    { id: 'first', date: '2026-12-01', createdAt: at(900) }, // added last, but dated earlier
    { id: 'fourth', date: '2026-12-02', createdAt: at(300, 5) }, // the same second
    { id: 'second', date: '2026-12-02', createdAt: at(200, 7) },
  ]), ['first', 'second', 'third', 'fourth']);
});

test('an entry with no createdAt is the newest for its date, but not for later dates', () => {
  assert.deepEqual(sorted([
    { id: 'unsynced 2', date: '2026-12-02', createdAt: null, addedAt: at(60) },
    { id: 'next day', date: '2026-12-03', createdAt: at(50) },
    { id: 'unsynced 1', date: '2026-12-02', addedAt: at(40) },
    { id: 'synced', date: '2026-12-02', createdAt: at(999) }, // the phone's clock can be behind
  ]), ['synced', 'unsynced 1', 'unsynced 2', 'next day']);
});

test('newest first is the exact reverse of oldest first', () => {
  const entries = [3, 1, 4, 2].map((n) => ({ id: n, date: '2026-12-02', createdAt: at(n) }));
  assert.deepEqual([...entries].sort((a, b) => compareEntries(b, a)).map((e) => e.id), sorted(entries).reverse());
});

test('lentOrBorrowed: if you paid, you lent the other person their share', () => {
  const e = { paidBy: 'me', shares: { me: 600, them: 400 } };
  assert.deepEqual(lentOrBorrowed(e, 'me'), { lent: true, pence: 400 });
});

test('lentOrBorrowed: if they paid, you borrowed your own share', () => {
  const e = { paidBy: 'them', shares: { me: 600, them: 400 } };
  assert.deepEqual(lentOrBorrowed(e, 'me'), { lent: false, pence: 600 });
});

test('lentOrBorrowed: nothing either way when the payer covers it all', () => {
  assert.deepEqual(lentOrBorrowed({ paidBy: 'me', shares: { me: 1000, them: 0 } }, 'me'), { lent: true, pence: 0 });
  assert.deepEqual(lentOrBorrowed({ paidBy: 'them', shares: { them: 1000 } }, 'me'), { lent: false, pence: 0 });
});
