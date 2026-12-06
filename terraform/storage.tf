# Cloud Storage for Firebase holds each Tab's header photo (#42).
#
# Since October 2024, Terraform can't create a project's *default* Firebase
# bucket, so this is a named bucket linked to Firebase. The app names it in
# js/config.js (storageBucket).

resource "google_storage_bucket" "photos" {
  project                     = google_project.halves.project_id
  name                        = "${local.project_id}-photos"
  location                    = local.region
  uniform_bucket_level_access = true
  # Firebase serves files through its own API, never to allUsers.
  public_access_prevention = "enforced"

  # Lets the app load a photo as a CORS request, so the service worker can tell
  # a photo from an error and cache only photos. Download URLs carry their own
  # token, and the rules guard everything else, so any origin is fine.
  cors {
    origin          = ["*"]
    method          = ["GET"]
    response_header = ["Content-Type"]
    max_age_seconds = 3600
  }

  depends_on = [google_project_service.enabled]
}

resource "google_firebase_storage_bucket" "photos" {
  provider  = google-beta
  project   = google_firebase_project.halves.project
  bucket_id = google_storage_bucket.photos.name
}

# Storage rules read the household from Firestore to check who's in a Tab.
# That needs Firebase Storage's service agent to be able to read Firestore,
# which the console or CLI would otherwise grant when asked.
resource "google_project_service_identity" "firebase_storage" {
  provider = google-beta
  project  = google_project.halves.project_id
  service  = "firebasestorage.googleapis.com"

  depends_on = [google_project_service.enabled]
}

resource "google_project_iam_member" "storage_rules_read_firestore" {
  project = google_project.halves.project_id
  role    = "roles/firebaserules.firestoreServiceAgent"
  member  = google_project_service_identity.firebase_storage.member
}

# The same pattern as the Firestore rules in rules.tf: a new ruleset per change,
# made live by repointing the release in one API call.
resource "google_firebaserules_ruleset" "storage" {
  project = google_project.halves.project_id

  source {
    files {
      name    = "storage.rules"
      content = file("${path.module}/../storage.rules")
    }
  }

  lifecycle {
    create_before_destroy = true
  }

  depends_on = [google_firebase_storage_bucket.photos, google_project_iam_member.storage_rules_read_firestore]
}

resource "google_firebaserules_release" "storage" {
  project      = google_project.halves.project_id
  name         = "firebase.storage/${google_storage_bucket.photos.name}"
  ruleset_name = google_firebaserules_ruleset.storage.id

  lifecycle {
    ignore_changes  = [ruleset_name]
    prevent_destroy = true
  }
}

resource "terraform_data" "live_storage_rules" {
  triggers_replace = google_firebaserules_ruleset.storage.id

  provisioner "local-exec" {
    command = <<-EOT
      curl --silent --show-error --fail-with-body --retry 3 \
        --request PATCH "https://firebaserules.googleapis.com/v1/$RELEASE" \
        --header "Authorization: Bearer $TOKEN" \
        --header "x-goog-user-project: $PROJECT" \
        --header "Content-Type: application/json" \
        --data "{\"release\": {\"name\": \"$RELEASE\", \"rulesetName\": \"$RULESET\"}, \"updateMask\": \"ruleset_name\"}"
    EOT

    environment = {
      PROJECT = local.project_id
      RELEASE = google_firebaserules_release.storage.id
      RULESET = google_firebaserules_ruleset.storage.id
      TOKEN   = ephemeral.google_client_config.current.access_token
    }
  }
}
