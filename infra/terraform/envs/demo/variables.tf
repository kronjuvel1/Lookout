variable "region" {
  description = "AWS region. Singapore is closest to Manila."
  type        = string
  default     = "ap-southeast-1"
}

variable "environment" {
  description = "Environment name, used in resource names and tags."
  type        = string
  default     = "demo"
}

variable "owner" {
  description = "Owner tag."
  type        = string
  default     = "kronjuvel1"
}

variable "vpc_cidr" {
  description = "VPC CIDR. Must not overlap the office network if you later connect them by VPN."
  type        = string
  default     = "10.40.0.0/16"
}

variable "kubernetes_version" {
  description = "EKS Kubernetes version. Check what is in standard support: aws eks describe-cluster-versions"
  type        = string
  default     = "1.35"
}

variable "api_allowed_cidrs" {
  description = "Your public IP as x.x.x.x/32, so only you can reach the Kubernetes API."
  type        = list(string)
}

variable "admin_principal_arns" {
  description = "IAM roles or users that get cluster-admin (for example your SSO admin role)."
  type        = list(string)
}

variable "node_capacity_type" {
  description = "SPOT for a cheap demo, ON_DEMAND for anything that must stay up."
  type        = string
  default     = "SPOT"
}

variable "node_instance_types" {
  description = "Node instance types."
  type        = list(string)
  default     = ["t3.medium", "t3a.medium"]
}

variable "github_repository" {
  description = "Repository whose CI may run terraform plan."
  type        = string
  default     = "kronjuvel1/eyefori"
}

variable "create_github_oidc_provider" {
  description = "Create the GitHub OIDC provider (only one per account is allowed)."
  type        = bool
  default     = true
}

variable "state_bucket_arn" {
  description = "From the bootstrap output state_bucket_arn."
  type        = string
}

variable "state_kms_key_arn" {
  description = "From the bootstrap output state_kms_key_arn."
  type        = string
}

variable "monthly_budget_usd" {
  description = "Monthly budget for everything tagged project=lookout."
  type        = number
  default     = 50
}

variable "budget_email" {
  description = "Where budget alerts go."
  type        = string
}
