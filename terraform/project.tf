# The project, Firebase link, web app and database were created in the console
# and imported. prevent_destroy makes a plan fail if it would recreate them.

import {
  to = google_project.halves
  id = local.project_id
}

resource "google_project" "halves" {
  project_id      = local.project_id
  name            = "halves"
  billing_account = var.billing_account

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_project_service" "enabled" {
  for_each = toset([
    "billingbudgets.googleapis.com",
    "cloudbilling.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "firebase.googleapis.com",
    "firebasehosting.googleapis.com",
    "firebasestorage.googleapis.com",
    "firebaserules.googleapis.com",
    "firestore.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "serviceusage.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ])

  project            = google_project.halves.project_id
  service            = each.value
  disable_on_destroy = false
}

import {
  to = google_firebase_project.halves
  id = "projects/${local.project_id}"
}

resource "google_firebase_project" "halves" {
  provider = google-beta
  project  = google_project.halves.project_id

  lifecycle {
    prevent_destroy = true
  }
}

import {
  to = google_firebase_web_app.halves
  id = "projects/${local.project_id}/webApps/${local.web_app_id}"
}

resource "google_firebase_web_app" "halves" {
  provider     = google-beta
  project      = google_firebase_project.halves.project
  display_name = "halves"

  lifecycle {
    prevent_destroy = true
  }
}

import {
  to = google_firestore_database.default
  id = "projects/${local.project_id}/databases/(default)"
}

resource "google_firestore_database" "default" {
  project     = google_project.halves.project_id
  name        = "(default)"
  location_id = "eur3" # Europe multi-region; can't be changed
  type        = "FIRESTORE_NATIVE"

  # prevent_destroy only stops Terraform. This stops the console and CLI too.
  delete_protection_state = "DELETE_PROTECTION_ENABLED"

  # Keeps every version of the data for 7 days, so it can be read or restored as it
  # was at any minute in that time. See "Backups" in the README.
  point_in_time_recovery_enablement = "POINT_IN_TIME_RECOVERY_ENABLED"

  lifecycle {
    prevent_destroy = true
  }
}

# Backups don't include sign-in accounts. See "Backups" in the README.
resource "google_firestore_backup_schedule" "daily" {
  project   = google_project.halves.project_id
  database  = google_firestore_database.default.name
  retention = "8467200s" # 14 weeks, the maximum

  daily_recurrence {}
}
