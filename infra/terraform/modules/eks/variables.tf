variable "name" {
  description = "Cluster name."
  type        = string
}

variable "kubernetes_version" {
  description = "EKS Kubernetes version. List the supported ones with: aws eks describe-cluster-versions"
  type        = string
}

variable "subnet_ids" {
  description = "Private subnets for the control plane ENIs and the nodes."
  type        = list(string)
}

variable "kms_key_arn" {
  description = "KMS key for Secrets encryption, logs and node volumes."
  type        = string
}

variable "endpoint_public_access" {
  description = "Reach the Kubernetes API from the internet (limited to endpoint_public_cidrs)."
  type        = bool
  default     = true
}

variable "endpoint_public_cidrs" {
  description = "Addresses allowed to reach the public API endpoint. Set this to your own IP."
  type        = list(string)
  default     = []
  validation {
    condition     = !contains(var.endpoint_public_cidrs, "0.0.0.0/0")
    error_message = "Do not open the Kubernetes API to the whole internet; list your own addresses."
  }
}

variable "admin_principal_arns" {
  description = "IAM roles or users that get cluster-admin through access entries."
  type        = list(string)
  default     = []
}

variable "viewer_principal_arns" {
  description = "IAM roles or users that get read-only access (for example the CI plan role)."
  type        = list(string)
  default     = []
}

variable "node_instance_types" {
  description = "Instance types for the node group. Several types make Spot capacity easier to get."
  type        = list(string)
  default     = ["t3.medium", "t3a.medium"]
}

variable "node_capacity_type" {
  description = "ON_DEMAND or SPOT."
  type        = string
  default     = "SPOT"
  validation {
    condition     = contains(["ON_DEMAND", "SPOT"], var.node_capacity_type)
    error_message = "node_capacity_type must be ON_DEMAND or SPOT."
  }
}

variable "node_min" {
  description = "Minimum nodes."
  type        = number
  default     = 1
}

variable "node_desired" {
  description = "Nodes to start with."
  type        = number
  default     = 2
}

variable "node_max" {
  description = "Maximum nodes."
  type        = number
  default     = 3
}

variable "node_disk_gb" {
  description = "Root volume size per node."
  type        = number
  default     = 30
}

variable "log_retention_days" {
  description = "How long to keep control-plane logs."
  type        = number
  default     = 30
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
