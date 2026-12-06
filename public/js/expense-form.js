// Pure logic for the expense sheet: turns what was typed into an entry. No DOM, no Firebase.
import { amountProblem, computeShares, formatPence, parsePence } from './money.js';

/**
 * Reads the expense sheet's values into an entry, or says what's wrong.
 * @param {{description: string, amount: string, date: string, paidBy: string, splitType: string, splitValue: string}} values
 *   as typed. splitValue is your share: a percentage, or pounds.
 * @param {{me: string, members: string[]}} tab
 * @returns {{entry: object} | {error: string}}
 */
export function parseExpense(values, { me, members }) {
  const description = values.description.trim();
  const amount = parsePence(values.amount);
  if (!description) return { error: 'Add a description.' };
  const problem = amountProblem(amount);
  if (problem) return { error: problem };
  if (!values.date) return { error: 'Pick a date.' };

  let split = { type: 'equal' };
  if (values.splitType === 'percent') {
    const pct = Number(values.splitValue);
    if (values.splitValue === '' || !(pct >= 0 && pct <= 100)) return { error: 'Enter your share as a % between 0 and 100.' };
    split = { type: 'percent', percent: pct, uid: me };
  } else if (values.splitType === 'exact') {
    const pence = parsePence(values.splitValue);
    if (!(pence >= 0) || pence > amount) return { error: `Your share must be between £0 and ${formatPence(amount)}.` };
    split = { type: 'exact', pence, uid: me };
  }

  try {
    const shares = computeShares(amount, values.paidBy, members, split);
    // Don't store the redundant pence on exact splits; shares already hold it.
    if (split.type === 'exact') delete split.pence;
    return { entry: { kind: 'expense', description, amount, paidBy: values.paidBy, shares, split, date: values.date } };
  } catch (err) {
    return { error: err.message };
  }
}

/** Each person's share while the sheet is still being filled in, or null if it can't be worked out yet. */
export function previewShares(values, tab) {
  // The description and date don't affect the split, so stand-ins let the preview show early.
  const { entry } = parseExpense({ ...values, description: values.description.trim() || '-', date: values.date || '2000-01-01' }, tab);
  return entry?.shares ?? null;
}
