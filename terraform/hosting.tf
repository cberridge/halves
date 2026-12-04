# Terraform owns the Hosting site and the identity that deploys to it. The site's
# files are uploaded by the Firebase CLI in GitHub Actions.

import {
  to = google_firebase_hosting_site.halves
  id = "projects/${local.project_id}/sites/${local.project_id}"
}

resource "google_firebase_hosting_site" "halves" {
  provider = google-beta
  project  = google_firebase_project.halves.project
  site_id  = local.project_id

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.enabled]
}

# Any branch in this repo can use this identity, because pull requests deploy
# previews. Hosting permissions can't be limited to previews, so it could also
# deploy to live, but it can't touch data, rules or the rest of the project.
resource "google_service_account" "hosting_deploy" {
  project      = google_project.halves.project_id
  account_id   = "hosting-deploy"
  display_name = "Hosting deploys (pull requests and main)"

  depends_on = [google_project_service.enabled]
}

resource "google_service_account_iam_member" "hosting_deploy_from_repo" {
  service_account_id = google_service_account.hosting_deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository_id/${local.github_repository_id}"
}

resource "google_project_iam_member" "hosting_deploy" {
  for_each = toset([
    "roles/firebasehosting.admin",
    # The Firebase CLI checks that the Hosting API is on.
    "roles/serviceusage.serviceUsageConsumer",
  ])

  project = google_project.halves.project_id
  role    = each.value
  member  = google_service_account.hosting_deploy.member
}
