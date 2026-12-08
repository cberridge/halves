// What the app tells the report-error function when something breaks (#102, #149). Pure, so it's tested in
// tests/error-report.test.js. A report never carries amounts, descriptions, names or emails: only the error,
// where it was caught, the app's version and the page's path.

/** Errors the app expects and already explains: no connection, the rules said no, or a sign-in mistake. */
const EXPECTED = /^(auth\/|unavailable$|permission-denied$|storage\/(retry-limit-exceeded|canceled|unauthorized)$|messaging\/permission-blocked$)/;
export const isExpected = (err) => EXPECTED.test(err?.code || '');

export const MAX_REPORTS = 5;

/**
 * A report for an error (or anything thrown).
 * @param {{ where: string, version?: string, path?: string }} ctx
 */
export function buildReport(err, { where, version, path }) {
  const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err?.message ?? err);
  return {
    message: message.slice(0, 500),
    ...(err?.stack && { stack: String(err.stack).slice(0, 4000) }),
    where,
    ...(version && { version }),
    // The path only: the query can hold an invite code (?join=).
    ...(path && { page: path.split(/[?#]/)[0].slice(0, 200) }),
  };
}

/**
 * Sends reports through `send`, at most MAX_REPORTS a page load and each message once.
 * @returns {(err: unknown, ctx: { where: string, version?: string, path?: string }) => boolean} whether it sent
 */
export function reporter(send, max = MAX_REPORTS) {
  const seen = new Set();
  return (err, ctx) => {
    if (isExpected(err)) return false;
    const report = buildReport(err, ctx);
    if (seen.has(report.message) || seen.size >= max) return false;
    seen.add(report.message);
    send(report);
    return true;
  };
}
