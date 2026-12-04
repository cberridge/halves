# Halves: product spec

## Purpose
Two people in a relationship share costs: shopping, bills, meals out, trips. Halves keeps one running tab between them so neither has to remember who paid for what, and settling up is a single number.

## v1 (built)
| Area | Behaviour |
|---|---|
| Accounts | Email/password sign-up and sign-in, plus password reset by email |
| Pairing | One person creates a shared tab and sends an invite link (`?join=<code>`). The second person signs up and joins. Exactly two members. |
| Add expense | Description, amount (£), date, who paid, and a split: 50/50, by % (your share), or exact £ (your share). Shows a live preview of each person's share. |
| Rounding | For a 50/50 split of an odd amount, the payer absorbs the extra penny. Percentage splits round to the nearest penny, and the other person gets the remainder. |
| Balance | A headline card: "Sam owes you £x", "You owe Sam £x" or "All settled up" |
| Settle up | Records a payment made outside the app. The amount and direction are pre-filled from the balance and can be edited. |
| History | Grouped by month, newest first. Each row shows what you lent or borrowed on that entry. Tap a row to edit or delete it. |
| Export | CSV of every entry |
| PWA | Installable, offline app shell. Firestore's offline cache means expenses can be added offline and sync later. Light and dark mode. |

## v2
v1 was never used for real, so there are no users to migrate. Work in this order, since each step depends on the one before.

1. **All infrastructure is code, and hosting moves to Firebase.** See [ADR 0001](adr/0001-terraform-owns-all-infrastructure.md).
   - **Terraform owns everything except the site files**, imported from the existing `halves-27d51` project:
     - the project, the Firebase link and the web app
     - Identity Platform: email/password sign-in and authorised domains
     - the Firestore database, rules and indexes
     - the Hosting site
     - Workload Identity Federation, so GitHub Actions can sign in without a stored key
     - a £1 budget alert
     - a versioned GCS bucket for Terraform state
   - **The project moves to the Blaze plan.** The first `terraform apply` runs locally with your own `gcloud` login; CI runs it after that.
   - **Firestore rules deploy only through Terraform**, never through `firebase deploy`.
   - **The Firebase CLI only uploads the site files.**
   - **The site lives at `halves-27d51.web.app`**, and GitHub Pages is turned off at the same time, with no transition period.
   - **`firebase.json` sends the service worker, `index.html` and the other core app files with no-cache headers**, so a new version never installs stale files.
   - **Relative paths stay**, because they also work on preview channels.
2. **Automated web testing on the deployed app**, using a Playwright suite (a dev-only dependency) at a 390×844 viewport. It covers:
   - sign in
   - adding an expense with each split type
   - edit and delete
   - settle up
   - the menu
   - the unsynced-entry flow (item 3)

   **Every test deletes what it created**, so the test Tab ends with a zero balance.

   **The suite runs as test accounts.** A rerunnable seed script creates two test users through Firebase's REST sign-up endpoint and pairs them into a test Tab in the same project. Their credentials are stored as GitHub Actions secrets.

   **Releases are gated on the suite.** Each push to `main` deploys to a preview channel, runs the suite against it, and promotes to live only if it passes. Every pull request gets its own preview channel, and the suite runs against it.

   **Claude can run the suite on request.** It targets the live site by default, with a flag to point it at a preview channel or a local `?demo`.
3. **Unsynced entries are visible.** An unsynced entry is one saved on this phone that hasn't reached the server yet.
   - **Offline banner:** while there's no connection, a banner reads "You're offline. Changes are saved on this phone and will sync when you reconnect."
   - **"Not synced" tag:** any history row whose write hasn't reached the server shows the tag. This includes edits and deletes made offline.
   - **Toast wording:** when a save hasn't synced, the toast says "Saved on this phone. Will sync when you're back online" instead of "Expense added".
   - **Balance:** the balance card includes unsynced entries, with a note such as "includes 2 not yet synced".
4. **Photo background.** One fixed photo, which you provide, fills the background of every screen: sign-in, the main Tab view and behind sheets.
   - It's compressed to WebP at about 200 KB or less and cached with the app.
   - Cards stay solid on top, so amounts stay readable.
   - In dark mode, a dark tint goes over it.

## Roadmap: suggested Claude Code prompts
Work through these one at a time in Claude Code from the repo root. Each one is a self-contained change.

1. **Categories**: "Add an optional category to expenses (Groceries, Bills, Eating out, Transport, Home, Travel, Other) with an emoji each. Show it in the history row, let me filter the history by category, and add it to the CSV export. Update the Firestore rules and the demo data."
2. **Monthly summary**: "Add a Summary view showing total spending per month and per category for the two of us, and how much each of us paid. Keep the maths in a pure, tested function in money.js."
3. **Recurring bills**: "Add recurring expenses (monthly on a given day) for rent, utilities and subscriptions. Store templates in `households/{id}/recurring` and create any due entries when the app opens, idempotently, so both phones opening at once never creates duplicates (use a deterministic document ID per template + month). Add rules and tests."
4. **Receipt photos**: "Let me attach a receipt photo to an expense using Firebase Storage. Compress it client-side to max 1600px JPEG first. Only household members can read or write it. Add Storage rules."
5. **Search**: "Add a search box above the history that filters by description and amount."
6. **Notifications**: "Notify my partner when I add an expense over £20, using Firebase Cloud Messaging web push. (Note: on iPhone this only works when the app is installed to the home screen.)"
7. **Monzo/bank payment link**: "On Settle up, add a 'Pay with Monzo' button that opens a monzo.me link for the amount. Store each person's monzo.me username in the household `names` map."
8. **Name changes**: "Let each person change their display name from Settings, updating both their Auth profile and `households/{id}.names`."

## Non-goals (for now)
- More than two people per tab, or multiple tabs per person
- Multiple currencies
- Bank account syncing
