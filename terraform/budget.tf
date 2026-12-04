# Budgets only send emails (to the billing account's admins). They don't cap
# spending.
resource "google_billing_budget" "halves" {
  billing_account = var.billing_account
  display_name    = "Halves"

  budget_filter {
    projects = ["projects/${google_project.halves.number}"]
  }

  amount {
    specified_amount {
      # Must match the billing account's own currency.
      currency_code = "GBP"
      units         = "1"
    }
  }

  threshold_rules {
    threshold_percent = 0.5
  }

  threshold_rules {
    threshold_percent = 1.0
  }

  depends_on = [google_project_service.enabled]
}
