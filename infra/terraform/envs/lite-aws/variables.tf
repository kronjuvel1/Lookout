variable "region" {
  description = "AWS region. Singapore is closest to Manila."
  type        = string
  default     = "ap-southeast-1"
}

variable "instance_type" {
  description = "Free-tier eligible types on new accounts include m7i-flex.large (8 GB) and c7i-flex.large (4 GB). k3s plus monitoring needs about 4 GB."
  type        = string
  default     = "m7i-flex.large"
}

variable "arch" {
  description = "amd64 for m7i-flex/c7i-flex/t3, arm64 for t4g."
  type        = string
  default     = "amd64"
  validation {
    condition     = contains(["amd64", "arm64"], var.arch)
    error_message = "arch must be amd64 or arm64."
  }
}

variable "admin_cidrs" {
  description = "Your public IP as x.x.x.x/32: may use the Kubernetes API."
  type        = list(string)
  validation {
    condition     = length(var.admin_cidrs) > 0 && !contains(var.admin_cidrs, "0.0.0.0/0")
    error_message = "List your own addresses; do not open the API to the internet."
  }
}

variable "domain" {
  description = "Public name. Empty = <elastic-ip>.sslip.io."
  type        = string
  default     = ""
}

variable "tls" {
  description = "letsencrypt or none."
  type        = string
  default     = "letsencrypt"
  validation {
    condition     = contains(["letsencrypt", "none"], var.tls)
    error_message = "tls must be letsencrypt or none."
  }
}

variable "github_repository" {
  description = "Repository the server installs from, as owner/name."
  type        = string
  default     = "kronjuvel1/lookout"
}

variable "git_revision" {
  description = "Branch, tag or commit to install and follow."
  type        = string
  default     = "main"
}

variable "monthly_budget_usd" {
  description = "Alert when forecast usage (before credits) passes 80% of this."
  type        = number
  default     = 10
}

variable "budget_email" {
  description = "Where the budget alert goes."
  type        = string
}
