# Tells you when something's wrong (#101): the live site is down, the notify
# function is failing, or Firestore is far busier than two people (and the
# browser tests) make it. Every alert emails var.alert_email.
#
# The thresholds come from the busiest hour of a week that included many test
# runs: 19,802 reads, 439 writes and 8 refused requests. They're set well above
# that, so a normal day never sets one off.

resource "google_project_service" "monitoring" {
  for_each = toset([
    "logging.googleapis.com",
    "monitoring.googleapis.com",
  ])

  project            = google_project.halves.project_id
  service            = each.value
  disable_on_destroy = false
}

resource "google_monitoring_notification_channel" "email" {
  project      = google_project.halves.project_id
  display_name = "Halves alerts"
  type         = "email"

  labels = {
    email_address = var.alert_email
  }

  depends_on = [google_project_service.monitoring]
}

locals {
  alert_channels = [google_monitoring_notification_channel.email.id]
}

# ---------- The live site ----------

resource "google_monitoring_uptime_check_config" "live" {
  project      = google_project.halves.project_id
  display_name = "Live site"
  timeout      = "10s"
  period       = "300s"

  http_check {
    path         = "/"
    port         = 443
    use_ssl      = true
    validate_ssl = true

    accepted_response_status_codes {
      status_class = "STATUS_CLASS_2XX"
    }
  }

  # The page always has this, so a blank or wrong page fails too.
  content_matchers {
    content = "Halves"
    matcher = "CONTAINS_STRING"
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = local.project_id
      host       = "${local.project_id}.web.app"
    }
  }

  depends_on = [google_project_service.monitoring]
}

resource "google_monitoring_alert_policy" "site_down" {
  project               = google_project.halves.project_id
  display_name          = "Live site is down"
  combiner              = "OR"
  notification_channels = local.alert_channels

  conditions {
    display_name = "Uptime check failing from more than one region"

    condition_threshold {
      filter          = "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND resource.type=\"uptime_url\" AND metric.label.check_id=\"${google_monitoring_uptime_check_config.live.uptime_check_id}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 1
      duration        = "600s"

      aggregations {
        alignment_period     = "1200s"
        per_series_aligner   = "ALIGN_NEXT_OLDER"
        cross_series_reducer = "REDUCE_COUNT_FALSE"
        group_by_fields      = ["resource.label.host"]
      }
    }
  }

  documentation {
    content = "https://${local.project_id}.web.app isn't answering. See \"Rolling back\" in the README if a release caused it."
  }
}

# ---------- The notify-partner function ----------

resource "google_monitoring_alert_policy" "notify_errors" {
  project               = google_project.halves.project_id
  display_name          = "notify-partner is logging errors"
  combiner              = "OR"
  notification_channels = local.alert_channels

  conditions {
    display_name = "An error from notify-partner"

    condition_matched_log {
      filter = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${google_cloudfunctions2_function.notify_partner.name}\" AND severity>=ERROR"
    }
  }

  # At most one email every 6 hours, however many errors there are.
  alert_strategy {
    notification_rate_limit {
      period = "21600s"
    }
    auto_close = "86400s"
  }

  documentation {
    content = "Notifications may not be reaching phones. Its logs: Cloud Run → notify-partner → Logs."
  }

  depends_on = [google_project_service.monitoring]
}

# ---------- Errors on people's phones ----------

resource "google_monitoring_alert_policy" "app_errors" {
  project               = google_project.halves.project_id
  display_name          = "The app reported an error"
  combiner              = "OR"
  notification_channels = local.alert_channels

  conditions {
    display_name = "An error report from a phone"

    condition_matched_log {
      # Only accepted reports: refusals are logged at WARNING.
      filter = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${google_cloudfunctions2_function.report_error.name}\" AND severity>=ERROR"
    }
  }

  # At most one email every 6 hours, however many errors there are.
  alert_strategy {
    notification_rate_limit {
      period = "21600s"
    }
    auto_close = "86400s"
  }

  documentation {
    content = "Someone's phone hit an error. See Error Reporting in the Google Cloud console, or Cloud Run → report-error → Logs."
  }

  depends_on = [google_project_service.monitoring]
}

# ---------- Unusual Firestore activity ----------

locals {
  firestore_alerts = {
    reads = {
      name      = "Firestore reads are unusually high"
      metric    = "firestore.googleapis.com/document/read_ops_count"
      filter    = ""
      threshold = 100000
    }
    writes = {
      name      = "Firestore writes are unusually high"
      metric    = "firestore.googleapis.com/document/write_ops_count"
      filter    = ""
      threshold = 5000
    }
    # Refused by the rules: someone probing, or a release the rules don't fit.
    denials = {
      name      = "Firestore rules are refusing many requests"
      metric    = "firestore.googleapis.com/rules/evaluation_count"
      filter    = " AND metric.label.result=\"DENY\""
      threshold = 100
    }
  }
}

resource "google_monitoring_alert_policy" "firestore" {
  for_each = local.firestore_alerts

  project               = google_project.halves.project_id
  display_name          = each.value.name
  combiner              = "OR"
  notification_channels = local.alert_channels

  conditions {
    display_name = "More than ${each.value.threshold} in an hour"

    condition_threshold {
      filter          = "metric.type=\"${each.value.metric}\" AND resource.type=\"firestore.googleapis.com/Database\"${each.value.filter}"
      comparison      = "COMPARISON_GT"
      threshold_value = each.value.threshold
      duration        = "0s"

      aggregations {
        alignment_period     = "3600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    content = "Far more than two people and the browser tests use. Check whether a release is looping, or someone is calling Firebase directly (see App Check, #94)."
  }

  depends_on = [google_project_service.monitoring]
}
