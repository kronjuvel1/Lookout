variable "name" {
  description = "Name prefix."
  type        = string
}

variable "region" {
  description = "AWS region (for the kms:ViaService condition)."
  type        = string
}

variable "secrets" {
  description = "Secrets Manager secrets to create: name => description. Names must match the ExternalSecrets in deploy/."
  type        = map(string)
}

variable "kms_key_arn" {
  description = "KMS key that encrypts the secret."
  type        = string
}

variable "oidc_provider_arn" {
  description = "EKS IAM OIDC provider ARN."
  type        = string
}

variable "oidc_issuer_url" {
  description = "EKS OIDC issuer URL."
  type        = string
}

variable "eso_namespace" {
  description = "Namespace the External Secrets Operator runs in."
  type        = string
  default     = "external-secrets"
}

variable "eso_service_account" {
  description = "Service account of the External Secrets Operator."
  type        = string
  default     = "external-secrets"
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
