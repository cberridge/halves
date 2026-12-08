# The Cloud Function that sends a push notification to a partner when someone
# adds an expense or a payment (#88, #123). Its code is in functions/.
#
# Terraform zips functions/, uploads it under a name made from its contents,
# and points the function at it, so a code change rebuilds the function.

resource "google_project_service" "functions" {
  for_each = toset([
    "artifactregistry.googleapis.com",
    "cloudbuild.googleapis.com",
    "cloudfunctions.googleapis.com",
    "eventarc.googleapis.com",
    "pubsub.googleapis.com",
    "run.googleapis.com",
    # Sending, and the app registering a browser for notifications.
    "fcm.googleapis.com",
    "fcmregistrations.googleapis.com",
    "firebaseinstallations.googleapis.com",
    # Groups the errors that report-error logs.
    "clouderrorreporting.googleapis.com",
  ])

  project            = google_project.halves.project_id
  service            = each.value
  disable_on_destroy = false
}

# Google creates these service agents lazily. Creating them up front means the
# first deploy doesn't fail while they don't exist yet.
resource "google_project_service_identity" "functions" {
  provider = google-beta
  for_each = toset(["eventarc.googleapis.com", "pubsub.googleapis.com"])

  project = google_project.halves.project_id
  service = each.value

  depends_on = [google_project_service.functions]
}

locals {
  # Firestore is in eur3 (Belgium and the Netherlands), so the function runs
  # in Belgium and the trigger listens in eur3.
  functions_region = "europe-west1"
}

resource "google_storage_bucket" "functions_source" {
  project                     = google_project.halves.project_id
  name                        = "${local.project_id}-functions-source"
  location                    = local.functions_region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # Each version of the code is uploaded under a new name. Cloud Build has
  # copied it by the time it's a week old.
  lifecycle_rule {
    condition {
      age = 7
    }
    action {
      type = "Delete"
    }
  }

  depends_on = [google_project_service.enabled]
}

data "archive_file" "functions" {
  type        = "zip"
  source_dir  = "${path.module}/../functions"
  output_path = "${path.module}/.build/functions.zip"
  excludes    = ["node_modules"]
}

# A new name for each version, so a change replaces this object: expected, and
# the plan check in terraform.yml allows it.
resource "google_storage_bucket_object" "functions" {
  bucket = google_storage_bucket.functions_source.name
  name   = "functions-${data.archive_file.functions.output_sha256}.zip"
  source = data.archive_file.functions.output_path
}

# What the function runs as: it reads the Tab, its entries and devices,
# deletes devices FCM no longer knows, and sends through FCM. Eventarc also
# uses it to call the function.
resource "google_service_account" "notify" {
  project      = google_project.halves.project_id
  account_id   = "notify-partner"
  display_name = "Cloud Function: notify a partner"

  depends_on = [google_project_service.enabled]
}

resource "google_project_iam_member" "notify" {
  for_each = toset([
    "roles/datastore.user",
    "roles/firebasecloudmessaging.admin",
    "roles/eventarc.eventReceiver",
    "roles/run.invoker",
  ])

  project = google_project.halves.project_id
  role    = each.value
  member  = google_service_account.notify.member
}

# What Cloud Build runs as when it builds the function.
resource "google_service_account" "functions_build" {
  project      = google_project.halves.project_id
  account_id   = "functions-build"
  display_name = "Cloud Build: builds the Cloud Functions"

  depends_on = [google_project_service.enabled]
}

resource "google_project_iam_member" "functions_build" {
  for_each = toset([
    "roles/cloudbuild.builds.builder",
    "roles/logging.logWriter",
    "roles/artifactregistry.writer",
    "roles/storage.objectViewer",
  ])

  project = google_project.halves.project_id
  role    = each.value
  member  = google_service_account.functions_build.member
}

resource "google_cloudfunctions2_function" "notify_partner" {
  project     = google_project.halves.project_id
  name        = "notify-partner"
  location    = local.functions_region
  description = "Notifies the other person in a Tab of a new expense over £20"

  build_config {
    runtime         = "nodejs22"
    entry_point     = "notifyPartner"
    service_account = google_service_account.functions_build.id

    source {
      storage_source {
        bucket = google_storage_bucket.functions_source.name
        object = google_storage_bucket_object.functions.name
      }
    }
  }

  service_config {
    # Two people: one instance is plenty, and caps the cost.
    min_instance_count    = 0
    max_instance_count    = 1
    available_memory      = "256M"
    timeout_seconds       = 60
    ingress_settings      = "ALLOW_INTERNAL_ONLY"
    service_account_email = google_service_account.notify.email
  }

  event_trigger {
    trigger_region        = "eur3"
    event_type            = "google.cloud.firestore.document.v1.created"
    retry_policy          = "RETRY_POLICY_DO_NOT_RETRY"
    service_account_email = google_service_account.notify.email

    event_filters {
      attribute = "database"
      value     = "(default)"
    }

    event_filters {
      attribute = "document"
      value     = "households/{hid}/entries/{eid}"
      operator  = "match-path-pattern"
    }
  }

  depends_on = [
    google_project_service.functions,
    google_project_service_identity.functions,
    google_project_iam_member.notify,
    google_project_iam_member.functions_build,
  ]
}

# ---------- report-error ----------
# Takes error reports from the app and logs them, where Error Reporting groups them (#102, #148). Its code
# is functions/report.js. It's public, so the browser can call it, and accepts only requests that carry a
# valid App Check token: only the live site gets those.

# What it runs as. It needs no roles: Cloud Run logs whatever it prints.
resource "google_service_account" "report_error" {
  project      = google_project.halves.project_id
  account_id   = "report-error"
  display_name = "Cloud Function: log the app's errors"

  depends_on = [google_project_service.enabled]
}

resource "google_cloudfunctions2_function" "report_error" {
  project     = google_project.halves.project_id
  name        = "report-error"
  location    = local.functions_region
  description = "Logs error reports from the app for Error Reporting"

  build_config {
    runtime         = "nodejs22"
    entry_point     = "reportError"
    service_account = google_service_account.functions_build.id

    source {
      storage_source {
        bucket = google_storage_bucket.functions_source.name
        object = google_storage_bucket_object.functions.name
      }
    }
  }

  service_config {
    # One instance caps the cost, whatever anyone sends it.
    min_instance_count    = 0
    max_instance_count    = 1
    available_memory      = "256M"
    timeout_seconds       = 10
    ingress_settings      = "ALLOW_ALL"
    service_account_email = google_service_account.report_error.email

    environment_variables = {
      # What a valid App Check token names: see validAppCheckToken in functions/report.js.
      PROJECT_NUMBER = google_project.halves.number
      WEB_APP_ID     = google_firebase_web_app.halves.app_id
    }
  }

  depends_on = [
    google_project_service.functions,
    google_project_iam_member.functions_build,
  ]
}

# Anyone may call it; the function itself refuses requests without a valid App Check token.
resource "google_cloud_run_v2_service_iam_member" "report_error_public" {
  project  = google_project.halves.project_id
  location = local.functions_region
  name     = google_cloudfunctions2_function.report_error.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

output "report_error_url" {
  description = "Where the app sends its error reports"
  value       = google_cloudfunctions2_function.report_error.url
}
