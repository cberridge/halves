# Terraform owns all infrastructure except the site files

Halves is a tiny two-person PWA, but every piece of its Google Cloud and Firebase setup is defined in Terraform and imported from the existing `halves-27d51` project. That covers the project, the Firebase link and web app, Identity Platform (email/password sign-in and authorised domains), the Firestore database, rules and indexes, the Hosting site, the Workload Identity Federation that lets GitHub Actions sign in, the budget alert, and the Terraform state bucket. The only exception is the site's files: Terraform can't upload them, so the Firebase CLI deploys them to a preview channel and then to live. We chose this so that nothing about the setup exists only in the Firebase console and the whole project can be rebuilt from the repo.

## Consequences

- **The project is on the Blaze (pay-as-you-go) plan, with a £1 budget alert.** Managing Auth through Terraform needs Identity Platform, which likely needs billing. Blaze is also needed for Storage, Cloud Functions and the state bucket. Expected cost at this scale is £0, but budgets only alert; they don't cap spending.
- **The Identity Platform upgrade is treated as one-way.** No supported route back to plain Firebase Auth was found.
- **Firestore rules deploy through Terraform, never through `firebase deploy`.** Two tools publishing rules would drift from each other.
- **The preview and live sites share one Firestore and one set of rules.** A rules change goes live before the preview tests run, so it must keep working with the current live app.
- **Firebase support in Terraform is labelled "preview" by Google.** We accepted that because the blast radius is one hobby project.

## Considered options

- **Firebase CLI only** (`firebase.json` for hosting and rules), with the project and Auth set up by hand. Simpler, but the setup that matters most (Auth, the project itself) would live only in the console.
- **Terraform for config only**, leaving the project and Auth manual. This avoids Blaze and Identity Platform, but "all infrastructure is code" was an explicit v2 goal.
