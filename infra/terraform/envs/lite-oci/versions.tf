terraform {
  required_version = ">= 1.10"
  required_providers {
    oci = {
      source  = "oracle/oci"
      version = ">= 7.0, < 10.0"
    }
  }
  # Local state by default: this environment has no secrets in state and one owner.
  # To keep state in OCI Object Storage instead, see docs/lite.md.
}

# Credentials come from ~/.oci/config (oci setup config), never from this repository.
provider "oci" {
  region              = var.region
  config_file_profile = var.oci_profile
}
