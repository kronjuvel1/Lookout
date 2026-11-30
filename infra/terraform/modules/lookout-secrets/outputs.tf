output "secret_arns" {
  description = "Secret name => ARN."
  value       = { for k, s in aws_secretsmanager_secret.this : k => s.arn }
}

output "eso_role_arn" {
  description = "IAM role for the External Secrets Operator service account."
  value       = module.eso_irsa.role_arn
}
