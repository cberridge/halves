# App Check (#94): Firebase checks that requests come from the real app on the
# live site, using a reCAPTCHA Enterprise score. Nothing is enforced yet:
# phones still running an older cached version send no App Check token, and
# would be locked out. Enforce once the App Check page in the Firebase console
# shows nearly every request as verified, by setting enforcement_mode below.
#
# apikeys.googleapis.com is turned on here so that the browser API key can be
# imported and narrowed in the next change: Terraform can't read the key
# before the API is on.

resource "google_project_service" "app_check" {
  for_each = toset([
    "apikeys.googleapis.com",
    "firebaseappcheck.googleapis.com",
    "recaptchaenterprise.googleapis.com",
  ])

  project            = google_project.halves.project_id
  service            = each.value
  disable_on_destroy = false
}

# Only the live site. Preview channels have addresses that can't be listed in
# advance, and allowing all of web.app would let any Firebase site get tokens
# for Halves. So the app only turns App Check on at the live address.
resource "google_recaptcha_enterprise_key" "web" {
  project      = google_project.halves.project_id
  display_name = "Halves web (App Check)"

  web_settings {
    integration_type  = "SCORE"
    allow_all_domains = false
    allowed_domains   = ["${local.project_id}.web.app"]
  }

  depends_on = [google_project_service.app_check]
}

resource "google_firebase_app_check_recaptcha_enterprise_config" "web" {
  project   = google_project.halves.project_id
  app_id    = local.web_app_id
  site_key  = google_recaptcha_enterprise_key.web.name
  token_ttl = "3600s"

  depends_on = [google_project_service.app_check]
}

resource "google_firebase_app_check_service_config" "services" {
  for_each = toset([
    "firestore.googleapis.com",
    "firebasestorage.googleapis.com",
    "identitytoolkit.googleapis.com",
  ])

  project          = google_project.halves.project_id
  service_id       = each.value
  enforcement_mode = "UNENFORCED"

  depends_on = [google_project_service.app_check]
}

# The site key is public: the app sends it to reCAPTCHA. It goes in public/js/config.js.
output "app_check_site_key" {
  value = google_recaptcha_enterprise_key.web.name
}
