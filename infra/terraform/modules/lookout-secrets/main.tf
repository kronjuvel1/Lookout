# Where Eye for i's secrets (IBM i, sign-in, Grafana admin) live, and the IAM role the External
# Secrets Operator uses to read them. Terraform creates the empty secrets; the value
# is put in with the AWS CLI, so the password never appears in Terraform state.
# See docs/adr/0005-secrets.md.

resource "aws_secretsmanager_secret" "this" {
  for_each = var.secrets
  #checkov:skip=CKV2_AWS_57:The IBM i password is changed on the IBM i (CHGUSRPRF), not by a Lambda; rotate both together. See docs/security-controls.md.
  name                    = each.key
  description             = each.value
  kms_key_id              = var.kms_key_arn
  recovery_window_in_days = 7
  tags                    = var.tags
}

data "aws_iam_policy_document" "read" {
  statement {
    actions   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
    resources = [for s in aws_secretsmanager_secret.this : s.arn]
  }
  statement {
    actions   = ["kms:Decrypt"]
    resources = [var.kms_key_arn]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["secretsmanager.${var.region}.amazonaws.com"]
    }
  }
}

module "eso_irsa" {
  source               = "../irsa"
  name                 = "${var.name}-external-secrets"
  oidc_provider_arn    = var.oidc_provider_arn
  oidc_issuer_url      = var.oidc_issuer_url
  namespace            = var.eso_namespace
  service_account      = var.eso_service_account
  attach_inline_policy = true
  inline_policy_json   = data.aws_iam_policy_document.read.json
  tags                 = var.tags
}
