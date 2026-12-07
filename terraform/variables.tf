variable "billing_account" {
  description = "Billing account ID, like 012345-6789AB-CDEF01. Comes from TF_VAR_billing_account: this repo is public, so don't commit it."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}$", var.billing_account))
    error_message = "Use the bare ID, like 012345-6789AB-CDEF01, without a billingAccounts/ prefix."
  }
}

variable "alert_email" {
  description = "Where monitoring alerts go (terraform/monitoring.tf). Comes from TF_VAR_alert_email: this repo is public, so don't commit it."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))
    error_message = "Use a plain email address."
  }
}

locals {
  project_id = "halves-27d51"
  region     = "europe-west2"
  web_app_id = "1:110183822196:web:2ae12934cce8bebd03f221"

  # cberridge/halves. The numeric ID survives a rename and can't be reused by
  # someone else's repo.
  github_repository_id = "1470061411"
}
