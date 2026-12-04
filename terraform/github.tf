# GitHub Actions signs in with a short-lived token through Workload Identity
# Federation, so no service-account key exists.
#
# There are two identities, because a pull request can edit the workflow it
# runs: any branch can use the read-only one, and only main can use the one
# that changes things.

resource "google_iam_workload_identity_pool" "github" {
  project                   = google_project.halves.project_id
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.enabled]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = google_project.halves.project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  display_name                       = "GitHub Actions"

  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.repository_id" = "assertion.repository_id"
    "attribute.ref"           = "assertion.ref"
  }

  attribute_condition = "assertion.repository_id == '${local.github_repository_id}'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

# Read-only: terraform plan on pull requests.

resource "google_service_account" "plan" {
  project      = google_project.halves.project_id
  account_id   = "terraform-plan"
  display_name = "Terraform plan (pull requests)"

  depends_on = [google_project_service.enabled]
}

resource "google_service_account_iam_member" "plan_from_repo" {
  service_account_id = google_service_account.plan.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository_id/${local.github_repository_id}"
}

resource "google_project_iam_member" "plan" {
  for_each = toset([
    "roles/viewer",
    "roles/firebaserules.viewer",
    "roles/iam.securityReviewer",
    "roles/serviceusage.serviceUsageConsumer",
  ])

  project = google_project.halves.project_id
  role    = each.value
  member  = google_service_account.plan.member
}

# Read-write: terraform apply on main.

resource "google_service_account" "apply" {
  project      = google_project.halves.project_id
  account_id   = "terraform-apply"
  display_name = "Terraform apply (main)"

  depends_on = [google_project_service.enabled]
}

resource "google_service_account_iam_member" "apply_from_main" {
  service_account_id = google_service_account.apply.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.ref/refs/heads/main"
}

# Terraform manages the project's own IAM, so a narrower role could grant
# itself owner anyway.
resource "google_project_iam_member" "apply" {
  project = google_project.halves.project_id
  role    = "roles/owner"
  member  = google_service_account.apply.member
}

# The budget and these grants live on the billing account, outside the project.
# CI can read the grants but not change them: that needs a local apply by a
# billing admin.

resource "google_billing_account_iam_member" "viewer" {
  for_each = {
    plan  = google_service_account.plan.member
    apply = google_service_account.apply.member
  }

  billing_account_id = var.billing_account
  role               = "roles/billing.viewer"
  member             = each.value
}

resource "google_billing_account_iam_member" "apply_manages_budget" {
  billing_account_id = var.billing_account
  role               = "roles/billing.costsManager"
  member             = google_service_account.apply.member
}
