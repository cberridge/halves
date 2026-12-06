// Pure logic for Export as CSV. No DOM, no Firebase.
import { compareEntries } from './entries.js';

/**
 * One CSV cell, quoted. Text that starts like a formula (=, +, -, @, tab or return) gets a leading
 * apostrophe, so a spreadsheet shows it as text instead of running it.
 */
export function csvCell(value) {
  const text = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

const pounds = (pence) => ((pence || 0) / 100).toFixed(2);

/**
 * Every entry that isn't being deleted, oldest first, with each person's share.
 * @param {object[]} entries
 * @param {{me: string, partner: string, names: Record<string, string>, myLabel: string, partnerLabel: string}} tab
 *   the labels head the two share columns.
 */
export function entriesCsv(entries, { me, partner, names, myLabel, partnerLabel }) {
  const rows = [['Date', 'Type', 'Description', 'Amount', 'Paid by', `${myLabel} share`, `${partnerLabel} share`]];
  for (const e of entries.filter((entry) => !entry.deleted).sort(compareEntries)) {
    rows.push([e.date, e.kind, e.description, pounds(e.amount), names[e.paidBy] || '', pounds(e.shares[me]), pounds(e.shares[partner])]);
  }
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}
