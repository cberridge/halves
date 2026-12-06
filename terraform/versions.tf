terraform {
  required_version = "~> 1.17"

  # The first local run uses a local backend instead, through
  # backend_override.tf. See "Infrastructure" in the README.
  backend "gcs" {
    bucket = "halves-27d51-tfstate"
    prefix = "halves"
  }

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
    # Firebase resources only exist in the beta provider.
    google-beta = {
      source  = "hashicorp/google-beta"
      version = "~> 8.12"
    }
    # Zips functions/ for upload.
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }
}

# The Firebase and budget APIs reject a person's own gcloud login unless
# requests are billed to a project, hence the override.
provider "google" {
  project               = local.project_id
  region                = local.region
  billing_project       = local.project_id
  user_project_override = true
}

provider "google-beta" {
  project               = local.project_id
  region                = local.region
  billing_project       = local.project_id
  user_project_override = true
}
