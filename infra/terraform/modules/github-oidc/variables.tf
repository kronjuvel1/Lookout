variable "name" {
  description = "Name prefix."
  type        = string
}

variable "repository" {
  description = "GitHub repository allowed to assume the role, as owner/name."
  type        = string
}

variable "create_provider" {
  description = "Create the GitHub OIDC provider. Set false if the account already has one."
  type        = bool
  default     = true
}

variable "state_bucket_arn" {
  description = "ARN of the S3 bucket that holds Terraform state."
  type        = string
}

variable "state_kms_key_arn" {
  description = "KMS key that encrypts the state bucket."
  type        = string
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
