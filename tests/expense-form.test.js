// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseExpense, previewShares } from '../public/js/expense-form.js';

const tab = { me: 'me', members: ['me', 'them'] };
const typed = (overrides = {}) => ({
  description: ' Weekly shop ', amount: '12.50', date: '2026-12-06', paidBy: 'me', splitType: 'equal', splitValue: '', ...overrides,
});

test('a 50/50 expense', () => {
  assert.deepEqual(parseExpense(typed(), tab), {
    entry: {
      kind: 'expense', description: 'Weekly shop', amount: 1250, paidBy: 'me',
      shares: { me: 625, them: 625 }, split: { type: 'equal' }, date: '2026-12-06',
    },
  });
});

test('a split by your percentage', () => {
  const { entry } = parseExpense(typed({ amount: '100', splitType: 'percent', splitValue: '60' }), tab);
  assert.deepEqual(entry.shares, { me: 6000, them: 4000 });
  assert.deepEqual(entry.split, { type: 'percent', percent: 60, uid: 'me' });
});

test('a split by your exact share, which isn’t stored twice', () => {
  const { entry } = parseExpense(typed({ amount: '30', paidBy: 'them', splitType: 'exact', splitValue: '10.01' }), tab);
  assert.deepEqual(entry.shares, { me: 1001, them: 1999 });
  assert.deepEqual(entry.split, { type: 'exact', uid: 'me' });
});

test('what’s missing or wrong', () => {
  assert.deepEqual(parseExpense(typed({ description: '  ' }), tab), { error: 'Add a description.' });
  assert.deepEqual(parseExpense(typed({ amount: 'abc' }), tab), { error: 'Enter an amount, e.g. 12.50' });
  assert.deepEqual(parseExpense(typed({ amount: '100000.01' }), tab), { error: 'Amounts can be up to £100,000.00.' });
  assert.deepEqual(parseExpense(typed({ date: '' }), tab), { error: 'Pick a date.' });
  assert.deepEqual(parseExpense(typed({ splitType: 'percent', splitValue: '' }), tab), { error: 'Enter your share as a % between 0 and 100.' });
  assert.deepEqual(parseExpense(typed({ splitType: 'percent', splitValue: '101' }), tab), { error: 'Enter your share as a % between 0 and 100.' });
  assert.deepEqual(parseExpense(typed({ splitType: 'exact', splitValue: '12.51' }), tab), { error: 'Your share must be between £0 and £12.50.' });
});

test('the preview works before the description and date are filled in', () => {
  assert.deepEqual(previewShares(typed({ description: '', date: '', amount: '10' }), tab), { me: 500, them: 500 });
  assert.equal(previewShares(typed({ amount: '' }), tab), null);
});
