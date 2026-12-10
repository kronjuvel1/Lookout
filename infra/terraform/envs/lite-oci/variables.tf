variable "tenancy_ocid" {
  description = "Your tenancy OCID (Profile > Tenancy in the OCI console)."
  type        = string
}

variable "compartment_ocid" {
  description = "Compartment to create everything in. The tenancy OCID works for the root compartment."
  type        = string
}

variable "region" {
  description = "Your home region; Always Free compute must be created there."
  type        = string
  default     = "ap-singapore-1"
}

variable "oci_profile" {
  description = "Profile in ~/.oci/config."
  type        = string
  default     = "DEFAULT"
}

variable "availability_domain_index" {
  description = "Which availability domain to use (0, 1 or 2). Try another if A1 capacity is out."
  type        = number
  default     = 0
}

variable "ocpus" {
  description = "Arm OCPUs. Keep the total of all your A1 instances within the Always Free limit."
  type        = number
  default     = 2
}

variable "memory_gb" {
  description = "Memory in GB. Keep the total within the Always Free limit."
  type        = number
  default     = 12
}

variable "ssh_public_key" {
  description = "Your SSH public key, for break-glass access."
  type        = string
}

variable "admin_cidrs" {
  description = "Your public IP as x.x.x.x/32: may use SSH and the Kubernetes API."
  type        = list(string)
  validation {
    condition     = length(var.admin_cidrs) > 0 && !contains(var.admin_cidrs, "0.0.0.0/0")
    error_message = "List your own addresses; do not open SSH and the API to the internet."
  }
}

variable "domain" {
  description = "Public name. Empty = <public-ip>.sslip.io (free, no setup)."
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
  default     = "kronjuvel1/eyefori"
}

variable "git_revision" {
  description = "Branch, tag or commit to install and follow."
  type        = string
  default     = "main"
}
