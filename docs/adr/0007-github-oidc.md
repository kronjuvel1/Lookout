# 0007. GitHub Actions reaches AWS through OIDC and can only plan

**Status:** Accepted

## Context

CI should show what a Terraform change will do before it is merged. That needs AWS credentials in CI.

## Decision

- No AWS access keys in GitHub. GitHub's OIDC provider is trusted by an IAM role whose trust policy accepts tokens only from `kronjuvel1/lookout`, for pull requests and the `main` branch. Credentials last at most one hour.
- That role has `ReadOnlyAccess`, plus what `terraform plan` needs on the state bucket: read state, write the lock file, use the state KMS key. An explicit deny on `secretsmanager:GetSecretValue` keeps secret values out of reach even if a read-only policy changes.
- `terraform apply` is run by a person with their own short-lived SSO credentials.

## Consequences

A compromised workflow can read the account's configuration but cannot change it. Applying stays a deliberate, human step, which is appropriate for one maintainer. With a team, the next step would be an apply role trusted only for a protected GitHub environment with required reviewers.
