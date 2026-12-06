// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, entriesCsv } from '../public/js/csv.js';

test('cells are quoted, with quotes doubled', () => {
  assert.equal(csvCell('Pizza "night"'), '"Pizza ""night"""');
  assert.equal(csvCell(12), '"12"');
  assert.equal(csvCell(undefined), '""');
});

test('text that a spreadsheet would run as a formula is kept as text', () => {
  for (const text of ['=HYPERLINK("x")', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) {
    assert.ok(csvCell(text).startsWith(`"'`), text);
  }
  assert.equal(csvCell('2026-12-06'), '"2026-12-06"');
});

test('every entry not being deleted, oldest first, with each person’s share', () => {
  const entries = [
    { date: '2026-12-02', kind: 'expense', description: 'Pizza', amount: 3150, paidBy: 'them', shares: { me: 1575, them: 1575 } },
    { date: '2026-12-01', kind: 'expense', description: '=1+1', amount: 1001, paidBy: 'me', shares: { me: 501, them: 500 } },
    { date: '2026-12-03', kind: 'settlement', description: 'Payment', amount: 2000, paidBy: 'them', shares: { me: 2000 } },
    { date: '2026-12-04', kind: 'expense', description: 'Gone', amount: 100, paidBy: 'me', shares: { me: 50, them: 50 }, deleted: true },
  ];
  const csv = entriesCsv(entries, { me: 'me', partner: 'them', names: { me: 'Alex', them: 'Sam' }, myLabel: 'You', partnerLabel: 'Sam' });
  assert.equal(csv, [
    '"Date","Type","Description","Amount","Paid by","You share","Sam share"',
    '"2026-12-01","expense","\'=1+1","10.01","Alex","5.01","5.00"',
    '"2026-12-02","expense","Pizza","31.50","Sam","15.75","15.75"',
    '"2026-12-03","settlement","Payment","20.00","Sam","20.00","0.00"',
  ].join('\n'));
});
