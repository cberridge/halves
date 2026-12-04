# Halves: notes for Claude Code

Halves is a two-person bill-splitting PWA. It's plain HTML, CSS and ES modules with **no build step and no npm runtime dependencies**. It uses Firebase Auth (email/password) and Firestore, and is hosted on Firebase Hosting at <https://halves-27d51.web.app>. Merging to `main` deploys it, and every pull request gets a preview address that uses the real database.

## Commands
- `npm test`: unit tests for `js/money.js` (Node's built-in test runner)
- `npm run serve`: serve on http://localhost:8000
- `http://localhost:8000/?demo`: run the UI against the in-memory `demo-backend.js`, with no Firebase needed. Use this for any UI work.

## Rules of the codebase
- **Money is always integer pence.** Parse user input with `parsePence`, display with `formatPence`, and never do float arithmetic on pounds. All split and balance maths lives in `js/money.js` as pure functions with tests. Add a test for every behaviour change there.
- **Shares must add up to the amount exactly.** `firestore.rules` enforces this server-side, so any new entry shape has to be reflected in `validEntry()` in the rules.
- **The backend interface is shared.** `firebase-backend.js` and `demo-backend.js` export the same functions. If you add one to one file, add it to the other.
- **Relative paths only** (`./sw.js`, `icons/…`), so the app works unchanged on the live site, on preview channels and on localhost.
- **Writes are fire-and-forget.** Firestore resolves writes only when the server acks them (never while offline). Don't `await` `saveEntry` or `deleteEntry` before closing a sheet. Use the `write()` helper in app.js.
- **Escape user text** with `esc()` whenever it's interpolated into HTML.
- When you change any file that's cached, **bump `VERSION` in `sw.js`**, and add new shell files to `SHELL`.
- Firebase SDK version is pinned in `firebase-backend.js` (`FB_VERSION`). Upgrade it deliberately and test sign-in, offline add, and sync.
- Keep the UI mobile-first: 48px minimum tap targets, 16px inputs (stops iOS zooming), and safe-area insets. Check light and dark mode.
- UK English in UI copy, GBP, `en-GB` dates.

## Changing Firestore rules
Rules live in `firestore.rules`, and Terraform deploys them (`terraform/rules.tf`) when a pull request merges to `main`. Never publish them with `firebase deploy` or by pasting them into the console: Terraform wouldn't notice, and the live rules would stop matching the repo (ADR 0001).

**A rules change must keep working with the app that's live now.** Preview and live share one Firestore and one set of rules, and the rules go live as soon as the pull request merges. Phones can also still be running an older cached version. To tighten a rule, first ship the app change that stops relying on it.

Mention it in your summary whenever the rules change.

## Verifying UI changes
Serve the app, open `?demo` at a 390×844 viewport, and click through: add expense (each split type), edit, delete, settle up, menu. Check there are no console errors.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `cberridge/halves`, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
