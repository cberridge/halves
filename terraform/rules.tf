import {
  to = google_firebaserules_ruleset.firestore
  id = "projects/${local.project_id}/rulesets/3d098774-bafb-4051-9de1-e0451ae0721a"
}

# Rulesets can't be edited, so a change to firestore.rules uploads a new one.
# Uploading compiles the rules, so broken ones fail here, before they go live.
resource "google_firebaserules_ruleset" "firestore" {
  project = google_project.halves.project_id

  source {
    files {
      name    = "firestore.rules"
      content = file("${path.module}/../firestore.rules")
    }
  }

  # The old ruleset has to stay until the new one is live.
  lifecycle {
    create_before_destroy = true
  }

  depends_on = [google_project_service.enabled]
}

import {
  to = google_firebaserules_release.firestore
  id = "projects/${local.project_id}/releases/cloud.firestore"
}

# The release says which ruleset is live. The provider can only change that by
# deleting the release and creating another, and it doesn't wait for the new
# ruleset first, so broken rules could lock everyone out. Instead, the release is
# never replaced, and the resource below repoints it.
resource "google_firebaserules_release" "firestore" {
  project      = google_project.halves.project_id
  name         = "cloud.firestore"
  ruleset_name = google_firebaserules_ruleset.firestore.id

  lifecycle {
    ignore_changes  = [ruleset_name]
    prevent_destroy = true
  }
}

# Ephemeral, so the token is never saved in the state or a plan.
ephemeral "google_client_config" "current" {}

# Makes the ruleset live in a single API call, so there's no gap.
resource "terraform_data" "live_firestore_rules" {
  triggers_replace = google_firebaserules_ruleset.firestore.id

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
      RELEASE = google_firebaserules_release.firestore.id
      RULESET = google_firebaserules_ruleset.firestore.id
      TOKEN   = ephemeral.google_client_config.current.access_token
    }
  }
}
