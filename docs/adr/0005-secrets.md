# 0005. Secrets in AWS Secrets Manager, synced by External Secrets

**Status:** Accepted

## Context

Lookout for i needs the IBM i password, the sign-in user list and a session secret. Grafana needs an admin password. None of these may be in Git or in Terraform state.

## Options

| Option | Notes |
|---|---|
| Kubernetes Secrets created by hand | Not reproducible; lost with the cluster |
| Sealed Secrets (encrypted in Git) | Good, but the key lives in the cluster and rotation means a commit |
| SOPS + KMS in Git | Good, needs Argo CD plugins |
| **Secrets Manager + External Secrets Operator** | The cloud provider holds the secret, IAM decides who reads it, CloudTrail logs every read |

## Decision

Terraform creates the secrets **empty**. Their values are written with `aws secretsmanager put-secret-value`, so they never pass through Terraform state. The External Secrets Operator reads them with its own IRSA role, limited to these secrets and to decrypting through Secrets Manager (`kms:ViaService`), and writes ordinary Kubernetes Secrets that Lookout for i reads as environment variables. A `ClusterSecretStore` condition allows only the `lookout` and `monitoring` namespaces to use the store.

## Consequences

- Changing the IBM i password: change it on the IBM i (`CHGUSRPRF`), update the secret, and External Secrets syncs it within `refreshInterval` (1 h, or annotate the ExternalSecret to force it). Lookout for i reads env vars at start, so restart the pod afterwards.
- Automatic rotation is not set up, because the password is owned by the IBM i, not AWS.
