# Halves: product spec

## Purpose
Two people in a relationship share costs: shopping, bills, meals out, trips. Halves keeps one running tab between them so neither has to remember who paid for what, and settling up is a single number.

## v1 (built)
| Area | Behaviour |
|---|---|
| Accounts | Email/password sign-up (first name, email, password of at least 6 characters) and sign-in, plus password reset by email |
| Pairing | One person starts a shared Tab and shares an invite link (`?join=<code>`). Opening the link goes straight to sign-up, then to a Join screen with the code filled in. The code can also be pasted in by hand. Exactly two members. |
| Add expense | Description, amount (£), date, who paid, and a split: 50/50, by % (your share), or exact £ (your share). Shows a live preview of each person's share. |
| Rounding | For a 50/50 split of an odd amount, the payer absorbs the extra penny. Percentage splits round to the nearest penny, and the other person gets the remainder. |
| Balance | A headline card: "Sam owes you £x", "You owe Sam £x" or "You're all settled up". Until the partner joins it says "Waiting for your partner to join". |
| Settle up | Records a payment made outside the app. The amount and direction are pre-filled from the balance and can be edited. Payments can be edited or deleted like expenses. |
| History | Grouped by month, newest first. Entries on the same day are listed newest added first. Each row shows what you lent or borrowed on that entry. Tap a row to edit or delete it. |
| Live updates | Each phone sees the other's changes straight away, without refreshing |
| Menu | Who you're signed in as and sharing with, the invite link (until the partner joins), Export as CSV, and Sign out |
| Export | CSV of every entry, oldest first, with each person's share |
| PWA | Installable, offline app shell, with an install hint. Firestore's offline cache means expenses can be added offline and sync later. Light and dark mode. |

## v2 (built)
v1 was never used for real, so there were no users to migrate. Items 1 to 3 were built in order, since each depends on the one before.

1. **All infrastructure is code, and hosting has moved to Firebase.** See [ADR 0001](adr/0001-terraform-owns-all-infrastructure.md).
   - **Terraform owns everything except the site files and the sign-in settings**, imported from the existing `halves-27d51` project:
     - the project, the services it uses, the Firebase link and the web app
     - the Firestore database and its rules. Delete protection is on, and a daily backup is kept for 14 weeks. The app needs no custom indexes.
     - the Storage bucket for Tabs' header photos (`halves-27d51-photos`) and its rules, `storage.rules`. It's a named bucket because Terraform can no longer create a project's default Firebase bucket. Storage rules read the household from Firestore, so Firebase Storage's service agent may read Firestore.
     - the Hosting site
     - Workload Identity Federation, so GitHub Actions signs in without a stored key. Pull requests get a service account that can only run `terraform plan`. Only `main` can apply, and a third account can only deploy Hosting.
     - a £1 budget, which emails at 50% and 100%. It doesn't cap spending.
     - a versioned GCS bucket for Terraform state
   - **Sign-in settings stay out of Terraform.** Managing them needs the upgrade to Identity Platform, which can't be undone and adds nothing Halves needs (#3). Email/password is the only sign-in method, and email enumeration protection is on. Changes made in the Firebase console aren't tracked.
   - **The project is on the Blaze plan.** The first `terraform apply` ran locally with your own `gcloud` login. Now every pull request shows a plan, and merging to `main` applies it.
   - **Firestore and Storage rules deploy only through Terraform**, never through `firebase deploy`. They go live when the pull request merges, without waiting for the browser tests, so a rules change must keep working with the app that's already live.
   - **The Firebase CLI only uploads the site files.**
   - **The site lives at `halves-27d51.web.app`.** GitHub Pages is turned off.
   - **`firebase.json` sends every file with a no-cache header**, so phones always check for a newer version and a new release never installs stale files.
   - **Relative paths stay**, because they also work on preview channels.
2. **Automated web testing on the deployed app**, using a Playwright suite (a dev-only dependency) at a 390×844 viewport. It covers:
   - signing in, which every test does
   - adding an expense with each split type, and the other person seeing it without a refresh
   - edit and delete
   - settle up, and editing and deleting a payment
   - the menu and the CSV export, including the order of entries
   - the offline banner and unsynced entries (item 3)

   **Tests clean up after themselves.** Before and after each test, clean-up deletes the test Tab's test entries on the server, even if the test failed. It only deletes expenses whose description starts `E2E ` and payments dated 1 January 2000, so the test Tab ends with a zero balance.

   **The suite runs as test accounts.** A rerunnable seed script (`npm run seed:test`) creates two test users through Firebase's REST sign-up endpoint and pairs them into a test Tab in the same project. Their credentials are stored as GitHub Actions secrets and in `.env.test`, which git ignores.

   **Releases are gated on the suite.** Every pull request, and every push to `main`, deploys to its own preview channel, and the suite runs against it. A push to `main` reaches live only if the suite passes, and live gets exactly the version that was tested. All runs share one test Tab, so they queue for it. Terraform changes and Firestore rules aren't gated (item 1).

   **Claude can run the suite on request.** `npm run test:e2e` tests the live site by default. `BASE_URL` points it at a preview channel or a local `?demo`. The demo has no sign-in or server, so the tests that need them are skipped there.
3. **Unsynced entries are visible.** An unsynced entry is one saved on this phone that hasn't reached the server yet. Online, a save usually reaches the server within a second, so none of these appear unless it takes longer than that. Offline, they appear straight away.
   - **Offline banner:** while there's no connection, including when the app is opened offline, a banner reads "You're offline. Changes are saved on this phone and will sync when you reconnect."
   - **"Not synced" tag:** any history row whose write hasn't reached the server shows the tag. This includes edits and deletes made offline. A deleted entry stays in the history, struck through and tagged, until the delete syncs, even if the app is closed and reopened offline.
   - **Toast wording:** when a save hasn't synced, the toast says "Saved on this phone. Will sync when you're back online" instead of "Expense added".
   - **Balance:** the balance card includes unsynced entries, with a note such as "includes 2 not yet synced".
4. **Several agents can work on the code at once.** This doesn't depend on item 3. Each agent has its own git worktree, branch and pull request, and works on one issue.
   - **Local servers don't clash.** Each worktree can serve the app on its own port, and the browser tests only ever test the worktree they're run from.
   - **Each release gets its own service worker version.** The deploy sets it from the commit, so nobody bumps it by hand and two pull requests can't choose the same one.
   - **Only CI tests against the real backend while agents work in parallel.** There's one test Tab and CI queues for it, so agents test against `?demo` locally.
   - **`main` only accepts tested pull requests.** The `browser-tests` check must pass before a pull request merges. This is a GitHub setting, not code. Branches don't have to be up to date with `main` first: with only a few pull requests at a time, testing again after every merge would cost more than it catches.
   - **Agents merge their own pull requests once `browser-tests` passes.** Merging deploys to live, so the check is what protects it. A pull request that the ticket says a person must approve, such as one that can't be undone, waits for that approval. So does any change to the security rules, Terraform or GitHub Actions, which take effect without the browser tests: the `human-approval` check fails until a person adds the `human-approved` label.

## v3 (built)
**Notifications**: "Notify my partner when I add an expense over £20, using Firebase Cloud Messaging web push. (Note: on iPhone this only works when the app is installed to the home screen.)"
**Name changes**: "Let each person change their display name from Settings, updating both their Auth profile and `households/{id}.names`."

Later (#123), notifications became one on/off for every transaction, on by default:
- **Every expense and every payment notifies** the other person, whatever the amount. For example, "Sam paid you £40.00".
- **Settings has one switch:** "Notify me when Sam adds something".
- **The Tab asks once.** A browser can't show notifications until the person allows them from a tap. So once a partner has joined, the Tab shows "Get a notification when Sam adds something?" with **Turn on** and **Not now**.
  - "Not now", or turning the switch off, hides the offer for good on that phone.
  - The offer isn't shown where notifications are on already, are blocked, or can't work, such as on an iPhone before Halves is added to the Home Screen.

## v4 (built)
**Change email** (#138): Settings has **Change email**, which asks for the new email and the current password. Firebase then emails a link to the new address, and the sign-in email changes only once that link is clicked. Until then, the old email still works. Firebase also emails the old address a way to undo the change. The sheet checks the address looks right, isn't the one you have already, and that you're online. It doesn't say whether the new address has an account, because email enumeration protection is on.

**The administrator can delete the Tab** (#137):
- **The administrator is whoever started the Tab.** Settings tells them so. Their partner sees "Alex started this Tab, so only they can delete it."
- **Delete this Tab** is at the end of the administrator's Settings, apart from everything else. It asks first ("You can't undo it"), with Cancel focused.
- **It deletes everything in the Tab:** every expense and payment, the header photo, both people's devices for notifications, and the records of which Tab each person is in. **Both people keep their accounts.** Both phones go back to the screen for starting or joining a Tab, the partner's without a refresh. Either person can then start or join another Tab.
- **It needs a connection.** Offline, it says "You need to be online to delete the Tab" and deletes nothing. If it fails part-way, trying again finishes the job.

## Non-goals (for now)
- More than two people per tab, or multiple tabs per person
- Multiple currencies
- Bank account syncing
