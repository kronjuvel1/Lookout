# Eye for i "demo" environment: a small, cheap EKS cluster that runs Eye for i, its
# monitoring stack and Argo CD. Bring it up for demos, tear it down after:
#   terraform apply   ...   terraform destroy
# See docs/cloud.md for the full walkthrough and docs/cost.md for what it costs.

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  name = "lookout-${var.environment}"
  tags = {
    project     = "lookout"
    environment = var.environment
    managed-by  = "terraform"
    owner       = var.owner
    # Cost allocation: activate these tags in the Billing console to split the bill.
    cost-center = "portfolio"
  }
}

# ---------- encryption ----------
# One customer-managed key for this environment: EKS Secrets, logs, node volumes
# and Secrets Manager.
data "aws_iam_policy_document" "kms" {
  #checkov:skip=CKV_AWS_111:This is a KMS key policy: "*" as resource means "this key", the standard form.
  #checkov:skip=CKV_AWS_356:This is a KMS key policy: "*" as resource means "this key", the standard form.
  #checkov:skip=CKV_AWS_109:This is a KMS key policy: the account-root statement is AWS's default and keeps the key manageable through IAM.
  statement {
    sid       = "AccountAdmin"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }
  statement {
    sid = "CloudWatchLogs"
    actions = [
      "kms:Encrypt*", "kms:Decrypt*", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:Describe*",
    ]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["logs.${data.aws_region.current.region}.amazonaws.com"]
    }
    condition {
      test     = "ArnLike"
      variable = "kms:EncryptionContext:aws:logs:arn"
      values   = ["arn:aws:logs:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:*"]
    }
  }
  # EC2 Auto Scaling launches the encrypted node volumes.
  statement {
    sid = "AutoScalingVolumes"
    actions = [
      "kms:Encrypt", "kms:Decrypt", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:DescribeKey",
    ]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/aws-service-role/autoscaling.amazonaws.com/AWSServiceRoleForAutoScaling"]
    }
  }
  statement {
    sid       = "AutoScalingGrants"
    actions   = ["kms:CreateGrant"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/aws-service-role/autoscaling.amazonaws.com/AWSServiceRoleForAutoScaling"]
    }
    condition {
      test     = "Bool"
      variable = "kms:GrantIsForAWSResource"
      values   = ["true"]
    }
  }
}

resource "aws_kms_key" "platform" {
  description             = "${local.name} platform key"
  enable_key_rotation     = true
  deletion_window_in_days = 7
  policy                  = data.aws_iam_policy_document.kms.json
}

resource "aws_kms_alias" "platform" {
  name          = "alias/${local.name}"
  target_key_id = aws_kms_key.platform.key_id
}

# ---------- network ----------
module "network" {
  source             = "../../modules/network"
  name               = local.name
  cluster_name       = local.name
  cidr               = var.vpc_cidr
  az_count           = 2
  single_nat_gateway = true
  log_kms_key_arn    = aws_kms_key.platform.arn
  tags               = local.tags
}

# ---------- Kubernetes ----------
module "eks" {
  source                 = "../../modules/eks"
  name                   = local.name
  kubernetes_version     = var.kubernetes_version
  subnet_ids             = module.network.private_subnet_ids
  kms_key_arn            = aws_kms_key.platform.arn
  endpoint_public_access = true
  endpoint_public_cidrs  = var.api_allowed_cidrs
  admin_principal_arns   = var.admin_principal_arns
  viewer_principal_arns  = [module.github_oidc.plan_role_arn]
  node_capacity_type     = var.node_capacity_type
  node_instance_types    = var.node_instance_types
  node_min               = 1
  node_desired           = 2
  node_max               = 3
  tags                   = local.tags
}

# ---------- secrets ----------
module "lookout_secrets" {
  source = "../../modules/lookout-secrets"
  name   = local.name
  region = data.aws_region.current.region
  secrets = {
    "lookout/${var.environment}/ibmi"    = "Eye for i: IBMI_HOST, IBMI_USER, IBMI_PASSWORD, LOOKOUT_USERS, SESSION_SECRET"
    "lookout/${var.environment}/grafana" = "Grafana admin: admin-user, admin-password"
  }
  kms_key_arn       = aws_kms_key.platform.arn
  oidc_provider_arn = module.eks.oidc_provider_arn
  oidc_issuer_url   = module.eks.oidc_issuer_url
  tags              = local.tags
}

# ---------- CI ----------
module "github_oidc" {
  source            = "../../modules/github-oidc"
  name              = local.name
  repository        = var.github_repository
  create_provider   = var.create_github_oidc_provider
  state_bucket_arn  = var.state_bucket_arn
  state_kms_key_arn = var.state_kms_key_arn
  tags              = local.tags
}

# ---------- cost guardrail ----------
resource "aws_budgets_budget" "monthly" {
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "TagKeyValue"
    values = ["user:project$lookout"]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 50
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.budget_email]
  }
}
