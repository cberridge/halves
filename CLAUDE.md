# Halves: notes for Claude Code

Halves is a two-person bill-splitting PWA. It's plain HTML, CSS and ES modules with **no build step and no npm runtime dependencies**. It uses Firebase Auth (email/password) and Firestore, and is hosted on Firebase Hosting at <https://halves-27d51.web.app>. Merging to `main` deploys it if the browser tests pass, and every pull request gets a preview address that uses the real database.

## Commands
- `npm test`: unit tests for the pure modules in `public/js/` (Node's built-in test runner). CI runs them as the required `unit-tests` check.
- `npm run test:rules`: tests `firestore.rules` and `storage.rules` on the Firebase emulators (needs Java 21). CI runs them as the required `rules-tests` check.
- `npm run test:e2e:emulator`: the whole browser suite against the Firebase emulators (Auth, Firestore, Storage), with throwaway test users. Needs Java 21. CI runs it as the `emulator-tests` check.
- `npm run test:e2e`: browser tests in `tests/e2e`, against the live site unless `BASE_URL` is set
- `npm run serve`: serve on http://localhost:8000, or another port with `PORT=8001 npm run serve`. It sends the headers in `firebase.json`, as Hosting does.
- `http://localhost:8000/?demo`: run the UI against the in-memory `demo-backend.js`, with no Firebase needed. Use this for any UI work.

## Rules of the codebase
- **Money is always integer pence.** Parse user input with `parsePence`, display with `formatPence`, and never do float arithmetic on pounds. All split and balance maths lives in `public/js/money.js` as pure functions with tests. Add a test for every behaviour change there.
- **Shares must add up to the amount exactly.** `firestore.rules` enforces this server-side, so any new entry shape has to be reflected in `validEntry()` in the rules.
- **The backend interface is shared.** `firebase-backend.js` and `demo-backend.js` export the same functions. If you add one to one file, add it to the other (`tests/backends.test.js` checks). Entries from `watchEntries` carry `unsynced`, and `deleted` for a delete that hasn't synced yet, so skip `deleted` ones unless you're showing history. In the demo, going offline in dev tools creates unsynced entries.
- **Relative paths only** (`./sw.js`, `icons/…`), so the app works unchanged on the live site, on preview channels and on localhost.
- **Writes are fire-and-forget.** Firestore resolves writes only when the server acks them (never while offline). Don't `await` `saveEntry` or `deleteEntry` before closing a sheet. Use the `write()` helper in app.js.
- **Escape user text** with `esc()` whenever it's interpolated into HTML.
- **The Content-Security-Policy is in `firebase.json`.** No inline scripts, styles or event handlers. To load from or connect to a new origin, add it there. The browser tests fail on any CSP violation.
- **The site is `public/`.** Hosting deploys only that folder, so everything the browser loads lives there, and nothing else does.
- **Add new shell files to `SHELL` in `public/sw.js`.** Leave `VERSION` there alone: the deploy sets it from the commit, so every release reaches phones.
- The Firebase SDK is served from `public/vendor/firebasejs/<FB_VERSION>/`, never from Google's CDN. To upgrade, change `FB_VERSION` in `firebase-backend.js` and the `vendor/` paths in `SHELL` in `sw.js`, run `npm run vendor:firebase`, commit the result, and test sign-in, offline add, and sync.
- Keep the UI mobile-first: 48px minimum tap targets, 16px inputs (stops iOS zooming), and safe-area insets. Check light and dark mode.
- UK English in UI copy, GBP, `en-GB` dates.

## Changes a person must approve
Changes to `firestore.rules`, `storage.rules`, `terraform/` or `.github/` take effect without the browser tests in front of them, so the required `human-approval` check fails until a person adds the `human-approved` label. Never add that label yourself. Say in your summary that the pull request is waiting for it.

## Changing Firestore rules
Rules live in `firestore.rules` and `storage.rules`, and Terraform deploys them (`terraform/rules.tf`, `terraform/storage.tf`) when a pull request merges to `main`. Never publish them with `firebase deploy` or by pasting them into the console: Terraform wouldn't notice, and the live rules would stop matching the repo (ADR 0001).

**A rules change must keep working with the app that's live now.** Preview and live share one Firestore and one set of rules, and the rules go live as soon as the pull request merges. Phones can also still be running an older cached version. To tighten a rule, first ship the app change that stops relying on it.

Every rules change comes with tests in `tests/rules/`: what the change allows, and what it still refuses.

Mention it in your summary whenever the rules change.

## Verifying UI changes
1. Run the browser tests against your working copy: `BASE_URL='http://localhost:8000/?demo' npm run test:e2e`. It starts the server itself, on the port in `BASE_URL`, and fails if something is already using that port. Pick another port if so, e.g. `http://localhost:8001/?demo`. The demo has no sign-in or sync, so tests that need them are skipped. CI also runs this against `?demo` in Chromium and WebKit (the `demo-tests` check). To add WebKit locally, run `npx playwright install --with-deps webkit` once, then set `WEBKIT=1`.
2. For a change that touches sign-in, sync or photos, also run `npm run test:e2e:emulator`. It tests the real app code and rules without touching the real backend. GitHub Actions runs the whole suite against the emulators (the `emulator-tests` check), the `@smoke` tests against the pull request's preview (the `browser-tests` check), and the whole suite again against `main`'s preview before anything goes live. Tag a test `@smoke` only if it checks something the emulators can't, such as the real hosts, Hosting or the service worker on the real site. To run it yourself, use `BASE_URL=<preview address> npm run test:e2e`, or leave `BASE_URL` out for the live site.
3. The suite doesn't check how things look. Serve the app, open `?demo` at a 390×844 viewport, and look at the screens you changed in light and dark mode. Check there are no console errors.

Preview and live runs sign in as the test users, with credentials from `.env.test` (`npm run seed:test`). They share one test Tab, so don't run two at once, or while GitHub Actions is running them. Start every description a test creates with `uniqueDescription()`, and date every payment `PAYMENT_DATE` (`settleUp()` does), because clean-up only deletes those.

## Working in parallel
Agents working at the same time each use their own git worktree (`git worktree add ~/Code/halves-worktrees/<branch> -b <branch> main`), and run `npm ci` in it. Each also uses its own port. Test locally against `?demo` or the emulators, and leave the real backend to GitHub Actions: its runs queue for the one test Tab, but local runs don't, so they break each other. The emulators use fixed ports (9099, 8180, 9199), so only one worktree at a time can run `npm run test:e2e:emulator`.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `cberridge/halves`, managed with the `gh` CLI. See `~/Code/home/docs/agents/issue-tracker.md`.

Every change starts from an issue that describes it. Before writing code, find that issue, or create one and tell the user its number. Put `Closes #N` in the pull request description: the required `linked-issue` check fails without it. A pull request that only changes files in `docs/` needs no issue, and it isn't deployed or tested.

### Triage labels

The five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `~/Code/home/docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `~/Code/home/docs/agents/domain.md`.
