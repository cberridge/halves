# Halves

A small installable web app (PWA) for splitting bills between two people, along the lines of Monzo Split and Splitwise.

- Add an expense, choose who paid, and split it 50/50, by percentage or by an exact amount
- See a running balance ("Sam owes you £42.10") and settle up
- Edit or delete anything, and export everything to CSV
- Both phones stay in sync in real time (Firebase), and the app works offline
- Installs to the home screen on iPhone and Android
- No build step: plain HTML, CSS and JavaScript modules

Try it without any setup: run `npm run serve` and open <http://localhost:8000/?demo>.

---

## Setup (about 15 minutes, one-off)

### 1. Create the Firebase project
1. Go to <https://console.firebase.google.com> → **Add project**. Name it e.g. `halves`. You don't need Google Analytics.
2. **Build → Authentication → Get started → Sign-in method → Email/Password → Enable → Save.**
3. **Build → Firestore Database → Create database.** Pick a location in Europe, e.g. `europe-west2` (London). You can't change this later. Start in **production mode**.
4. Leave the Firestore **Rules** tab alone. Production mode blocks all access until Terraform publishes [`firestore.rules`](firestore.rules) (see [Infrastructure](#infrastructure)).
5. **Project settings** (the cog) → **Your apps** → click the **`</>`** (Web) icon → register an app called `halves`. You don't need Firebase Hosting.
   Copy the `firebaseConfig` values it shows into [`public/js/config.js`](public/js/config.js).

Two people splitting bills will use a tiny fraction of Firebase's free quota. The app itself runs on the free Spark plan. Managing it with Terraform (see [Infrastructure](#infrastructure)) needs the pay-as-you-go Blaze plan, with an expected cost of about £0.

### 2. Put it online
GitHub Actions deploys the app to [Firebase Hosting](https://firebase.google.com/docs/hosting). It needs the one-time [Terraform bootstrap](#one-time-bootstrap) first. After that, merging to `main` tests the site and deploys it to <https://halves-27d51.web.app>.

The Firebase config in the repo being public is fine: access is controlled by sign-in and the security rules.

### 3. Install on your phones
1. On your phone, open <https://halves-27d51.web.app>, **create an account**, and tap **Start**.
2. Tap **Share invite link** and send it to your partner. She opens it, creates her account, and the code is already filled in, so she just taps **Join**.
3. Install it on each phone:
   - **iPhone:** open it in Safari → Share → **Add to Home Screen**
   - **Android:** open it in Chrome → ⋮ menu → **Install app** (or tap the in-app banner)

## Deploying updates
1. Change the files. If you add one the app needs to start, add it to `SHELL` in `public/sw.js`. The deploy gives each release its own version, so installed apps pick it up.
2. Open a pull request. GitHub Actions posts a preview address on it, which lasts 7 days. **Previews use the real database**, so anything you add there is real. The [browser tests](#browser-tests) then run against the preview, and show up as the `browser-tests` check. The unit tests (`npm test`) run too, as the `unit-tests` check.
3. Merge it. GitHub Actions deploys `main` to a preview of its own, runs the browser tests against that, and makes the same build live only if they pass. If they fail, the live site stays as it was.
4. The app updates the next time it's opened. Sometimes it needs a second open, because the service worker serves the cached copy first.

## Infrastructure
The `halves-27d51` project is managed by Terraform, in [`terraform/`](terraform). [ADR 0001](docs/adr/0001-terraform-owns-all-infrastructure.md) explains why. To change it, open a pull request: GitHub Actions runs `terraform plan`, and merging to `main` runs `terraform apply`.

Terraform also deploys the Cloud Function in [`functions/`](functions): merging a change there rebuilds it.

This includes the security rules: merging a change to `firestore.rules` or `storage.rules` makes it live. Don't publish rules from the Firebase console or with `firebase deploy`.

Grants on the billing account are the exception. CI can read them but not change them, so apply those locally.

### Monitoring
[`terraform/monitoring.tf`](terraform/monitoring.tf) emails you if the live site stops answering, if the notify-partner function logs an error, or if Firestore is far busier than usual (reads, writes or requests the rules refuse). The address comes from the `ALERT_EMAIL` secret, since this repo is public:
```bash
gh secret set ALERT_EMAIL --body "you@example.com"
```
Running Terraform locally needs it too: `export TF_VAR_alert_email=you@example.com`.

### One-time bootstrap
CI can't sign in until Terraform has created its identity, so the first apply runs on your machine. Do this **before** merging `terraform/` to `main`. You need to be an owner of the project and an admin of the billing account.

1. Install [Terraform](https://developer.hashicorp.com/terraform/install) 1.17 and the [gcloud CLI](https://cloud.google.com/sdk/docs/install).
2. In the Firebase console, upgrade the project to the **Blaze** plan and link a billing account. The account must be in GBP, or the budget will be rejected.
3. Sign in and turn on the APIs Terraform needs:
   ```bash
   gcloud auth login
   gcloud config set project halves-27d51
   gcloud auth application-default login
   gcloud auth application-default set-quota-project halves-27d51
   gcloud services enable cloudresourcemanager.googleapis.com serviceusage.googleapis.com \
     cloudbilling.googleapis.com billingbudgets.googleapis.com iam.googleapis.com \
     iamcredentials.googleapis.com sts.googleapis.com storage.googleapis.com
   ```
4. Check that the real project matches the config:
   ```bash
   gcloud projects describe halves-27d51 --format='value(name)'                                  # halves
   gcloud firestore databases describe --database='(default)' --format='value(locationId,type)'  # eur3 FIRESTORE_NATIVE
   ```
   If not, change `terraform/project.tf`, never the project. The web app's display name in the Firebase console should be `halves` too.
5. Plan with local state, because the state bucket doesn't exist yet:
   ```bash
   cd terraform
   export TF_VAR_billing_account="$(gcloud billing projects describe halves-27d51 --format='value(billingAccountName)' | cut -d/ -f2)"
   export TF_VAR_alert_email=you@example.com  # where monitoring alerts go
   printf 'terraform {\n  backend "local" {}\n}\n' > backend_override.tf
   terraform init
   terraform plan -out=bootstrap.tfplan
   ```
   Expect only existing resources to be imported and **0 to destroy**, with the rest to add. Stop if it wants to destroy or replace anything, or change an imported resource in a way you don't expect.
6. Apply that plan, then move the state into the new bucket:
   ```bash
   terraform apply bootstrap.tfplan
   rm backend_override.tf
   terraform init -migrate-state   # answer yes
   terraform plan                  # must say "No changes"
   rm -f terraform.tfstate terraform.tfstate.backup bootstrap.tfplan
   ```
   If the apply fails because an API was only just enabled, wait a minute, then run `terraform plan -out=bootstrap.tfplan` and apply again.
7. Give GitHub Actions the billing account ID. It's a secret only so that it's masked in the public logs:
   ```bash
   gh secret set GCP_BILLING_ACCOUNT --body "$TF_VAR_billing_account"
   ```
8. Open the pull request, check that its plan says "No changes", and merge it.

## Backups
Firestore backs itself up every day and keeps each backup for 14 weeks. It also keeps every version of the data for the last 7 days (point-in-time recovery), so a mistake from earlier today can be undone to the minute. Terraform sets both up in [`terraform/project.tf`](terraform/project.tf). Delete protection also stops the live database being deleted by accident.

### Restoring
A backup can only be restored into a new database, so restoring never touches the live one. You need the [gcloud CLI](https://cloud.google.com/sdk/docs/install), signed in as an owner of the project.

For a mistake in the last 7 days, copy the database as it was just before it, to the minute (UTC), then carry on from step 3:
```bash
gcloud firestore databases clone --source-database='projects/halves-27d51/databases/(default)' \
  --snapshot-time=2026-12-07T10:20:00Z --destination-database=restored
```

For anything older, use a daily backup:

1. Find the backup you want, and copy its full name:
   ```bash
   gcloud config set project halves-27d51
   gcloud firestore backups list --format='table(name, snapshotTime, state)'
   ```
2. Restore it next to the live database:
   ```bash
   gcloud firestore databases restore --source-backup=<backup name> --destination-database=restored
   ```
3. Get the data back:
   - **A few entries:** open the `restored` database in the Firebase console, find them under `households/<id>/entries`, and add them again in the app. Amounts are in pence.
   - **Everything:** copy the whole backup over the live database. This **overwrites every entry that's in the backup**, undoing later edits and bringing back deleted entries, for every Tab. Entries added since the backup are kept.
     ```bash
     gcloud storage buckets create gs://halves-27d51-restore --location=eu \
       --uniform-bucket-level-access --public-access-prevention
     gcloud firestore export gs://halves-27d51-restore/copy --database=restored
     gcloud firestore import gs://halves-27d51-restore/copy --database='(default)'
     gcloud storage rm --recursive gs://halves-27d51-restore
     ```
4. Check the app, then delete the restored copy:
   ```bash
   gcloud firestore databases delete --database=restored
   ```

### What the backups don't cover
- **Sign-in accounts.** Tabs refer to people by user ID, so a restored Tab is no use if its accounts are gone. Save a copy now and then, and after anyone signs up:
  ```bash
  npx firebase-tools login
  npx firebase-tools auth:export ~/halves-users.json --project halves-27d51
  ```
  It contains emails and password hashes. Keep it somewhere private, **never in this repo, which is public**.
- **Losing the Google Cloud project or account.** The backups live in the same project. For a copy elsewhere, use **Export as CSV** in the app's menu. The app can't import it, but it has enough to work out the balance.

## Rolling back
The normal way to undo a change is to revert its pull request. Merging the revert goes through the same checks as any change, and Terraform and the deploy put things back. When something is broken right now and that's too slow, undo it by hand first, then revert anyway, so the repo matches what's live again. You need the [gcloud CLI](https://cloud.google.com/sdk/docs/install), signed in as an owner of the project.

### The site
Put the previous version back on live. Either:
- In the Firebase console, go to **Hosting → Release history**, open the menu of the release you want and choose **Rollback**.
- Or list the recent releases, newest first, and copy the version you want back to live:
  ```bash
  node scripts/rollback.js releases
  npx firebase-tools hosting:clone halves-27d51@<version> halves-27d51:live --project halves-27d51
  ```

Phones pick up the older version the same way they pick up a new one: its `sw.js` has a different `VERSION`, so the service worker installs it. The next merge to `main` deploys over it, so revert the bad change before anything else merges.

### Firestore or Storage rules
Rules go live as soon as their pull request merges, and a revert waits for the `human-approved` label. Terraform deletes each old ruleset once a newer one is live, so going back means uploading the old file again and making it live, as `terraform/rules.tf` does. The script does that from any commit:
```bash
node scripts/rollback.js rules <last good commit> firestore --dry-run   # only checks that it compiles
node scripts/rollback.js rules <last good commit> firestore             # or: storage
```
Then open the revert pull request. When it merges, Terraform uploads the reverted file and makes it live, which leaves things as they are, and Terraform's state matches again. The ruleset made by hand stays behind, unused; that does no harm.

### The notify-partner function
If it misbehaves, send its traffic back to the previous revision (a Cloud Function is a Cloud Run service underneath):
```bash
gcloud run revisions list --service notify-partner --region europe-west1
gcloud run services update-traffic notify-partner --region europe-west1 --to-revisions=<revision>=100
```
Nothing else depends on it: while it's broken, people just aren't notified. Once the revert has merged and Terraform has deployed it, send traffic to the newest revision again with `--to-latest`.

## Test accounts
The automated browser tests sign in as two test users, who share a test Tab in the real Firebase project. The Firestore rules stop any Tab from seeing another, so test data can't touch real Tabs.

To set them up, sign in to the [GitHub CLI](https://cli.github.com) (`gh auth login`) and run:
```bash
npm run seed:test
```

It creates the users and their Tab, then saves their emails and passwords in two places:
- **GitHub Actions secrets**, called `TEST_USER_A_EMAIL`, `TEST_USER_A_PASSWORD`, `TEST_USER_B_EMAIL` and `TEST_USER_B_PASSWORD`.
- **`.env.test`** on your machine. Git ignores it. **Keep it:** GitHub secrets can't be read back, so it's the only readable copy.

Running it again skips anything that already exists.

## Rules tests
[`tests/rules/`](tests/rules) tests `firestore.rules` and `storage.rules` on the Firebase emulators, which need Java 21 (`sudo apt install openjdk-21-jre-headless` or similar). Then:
```bash
npm run test:rules
```

GitHub Actions runs them on every pull request as the `rules-tests` check. They matter more than most tests here, because a rules change goes live as soon as it merges.

## Browser tests
[Playwright](https://playwright.dev) tests run the app in a phone-sized browser. Set them up once, with Node 24.12 or later (see `.nvmrc`):
```bash
npm install
npx playwright install --with-deps chromium   # asks for your password, to install system libraries
```

Then:
```bash
npm run test:e2e                                          # the live site
BASE_URL=https://<preview address> npm run test:e2e       # a pull request's preview
BASE_URL='http://localhost:8000/?demo' npm run test:e2e   # your working copy, with no Firebase
npm run test:e2e:emulator                                 # your working copy, on the Firebase emulators (needs Java 21)
```

A local run starts its own server, on the port in `BASE_URL`. If that port is in use, for example by `npm run serve`, it stops with an error rather than test whatever is there. Use another port, such as `http://localhost:8001/?demo`. To choose the port for `npm run serve`, use `PORT=8001 npm run serve`.

The emulator run starts Firebase's Auth, Firestore and Storage emulators with this repo's rules, creates throwaway test users in them, and serves your working copy with `?emulator`, which points the app at the emulators. It covers everything, including two people syncing, without touching the real project. Pull requests run it as `emulator-tests`, and their `browser-tests` run only the `@smoke` tests against the preview.

Tests against live and previews sign in as the test users, and delete what they add. They share one test Tab, so don't run two at once. Runs in GitHub Actions queue for each other, but they don't know about runs on your machine. Playwright is only for testing: the app itself still has no npm dependencies.

## Project layout
```
public/                  The site: Hosting deploys this folder and nothing else
  index.html             App shell plus the sheets for adding expenses and settling up
  css/styles.css         All styles (light and dark)
  js/app.js              UI: rendering, forms, events
  js/money.js            Pure money logic in integer pence (unit tested)
  js/entries.js          The order entries are listed in, and what each means for you (unit tested)
  js/expense-form.js     Turns the expense sheet's values into an entry (unit tested)
  js/csv.js              Export as CSV (unit tested)
  js/firebase-backend.js Auth and Firestore
  js/demo-backend.js     In-memory fake backend, used with ?demo
  js/config.js           Your Firebase config
  vendor/firebasejs/     The Firebase SDK, copied from Google's CDN by `npm run vendor:firebase` (only the version in FB_VERSION)
  sw.js                  Service worker (offline app shell)
  icons/, manifest.webmanifest
firestore.rules          Security rules, published by Terraform on merge
storage.rules            Storage security rules (header photos), published the same way
firebase.json            Hosting's folder (public/), and the headers it sends: caching and the CSP
terraform/               Google Cloud and Firebase setup, applied by GitHub Actions
functions/               Cloud Function that sends push notifications, deployed by Terraform
scripts/                 One-off scripts, such as setting up the test accounts
tests/e2e/               Browser tests: run with `npm run test:e2e`
tests/*.test.js          Unit tests: run with `npm test`
tests/rules/             Security rules tests on the emulators: `npm run test:rules`
docs/SPEC.md             Product spec and roadmap
CLAUDE.md                Guidance for Claude Code when working on this repo
```

## How the data works
- `households/{id}` contains `members: [uid, uid]` and `names: {uid: "Chris"}`. The household ID is also the invite code.
- `households/{id}/entries/{id}` contains `{ kind: "expense" | "settlement", description, amount, paidBy, shares, split, date }`.
  - `amount` and `shares` are **integer pence**. `shares` says how much of the amount is each person's responsibility, and the shares always add up to `amount`.
  - A settlement where A pays B £20 is stored as `paidBy: A, shares: { B: 2000 }`.
- `households/{id}/pushTokens/{token}` contains `{ uid, token, updatedAt }`: one per browser that has turned notifications on. When an expense or payment is added, the `notify-partner` Cloud Function ([`functions/`](functions)) sends a web push through Firebase Cloud Messaging to the other person's browsers.
- Balance per person = what they paid − their shares. A positive balance means they are owed money.
