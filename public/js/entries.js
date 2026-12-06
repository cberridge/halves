// Pure logic for lists of entries. No DOM, no Firebase.

/**
 * Sorts entries oldest first: by date, then by when they were added.
 * `createdAt` is the server's time, { seconds, nanoseconds }. A new entry doesn't have one until it
 * syncs, so it counts as the newest for its date. `addedAt`, this phone's time, orders those.
 */
export function compareEntries(a, b) {
  return a.date.localeCompare(b.date)
    || Number(!a.createdAt) - Number(!b.createdAt)
    || compareTimes(a.createdAt ?? a.addedAt, b.createdAt ?? b.addedAt);
}

const compareTimes = (a, b) =>
  (a?.seconds ?? 0) - (b?.seconds ?? 0) || (a?.nanoseconds ?? 0) - (b?.nanoseconds ?? 0);

/**
 * What an expense means for `me`: if they paid, how much they lent the other person (the other's
 * share); if not, how much they borrowed (their own share). { lent: boolean, pence: number }
 */
export function lentOrBorrowed(entry, me) {
  const lent = entry.paidBy === me;
  const pence = lent
    ? Object.entries(entry.shares).filter(([uid]) => uid !== me).reduce((sum, [, share]) => sum + share, 0)
    : entry.shares[me] || 0;
  return { lent, pence };
}
