output "cluster_name" {
  description = "EKS cluster name."
  value       = module.eks.cluster_name
}

output "kubeconfig_command" {
  description = "Run this to point kubectl at the cluster."
  value       = "aws eks update-kubeconfig --region ${var.region} --name ${module.eks.cluster_name}"
}

output "secret_names" {
  description = "Fill each with: aws secretsmanager put-secret-value --secret-id <name> --secret-string file://<file>.json"
  value       = keys(module.lookout_secrets.secret_arns)
}

output "external_secrets_role_arn" {
  description = "Put this in deploy/environments/demo/external-secrets-values.yaml."
  value       = module.lookout_secrets.eso_role_arn
}

output "terraform_plan_role_arn" {
  description = "Put this in the AWS_PLAN_ROLE_ARN repository variable on GitHub."
  value       = module.github_oidc.plan_role_arn
}
