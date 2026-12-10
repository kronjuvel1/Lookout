# 0008. Keep the Compose office deployment next to Kubernetes

**Status:** Accepted

## Context

Lookout for i's first users run IBM i on premises. Their monitoring host is usually one RHEL VM or LPAR on the same network as the IBM i, with no Kubernetes and no route from the cloud to the IBM i.

## Decision

Two supported deployments from the same image:

| | Office | Cloud |
|---|---|---|
| Runs on | One RHEL server | EKS (or any Kubernetes) |
| Defined by | `compose.office.yml` | `deploy/helm/lookout` + `deploy/argocd` |
| Provisioned by | Ansible (`ansible/`) | Terraform (`infra/terraform`) |
| Secrets | Ansible Vault, written to `.env` (mode 0600) | Secrets Manager + External Secrets |
| Reaches the IBM i | Directly on the LAN | Needs a VPN or a public IBM i (PUB400) |

## Consequences

Two deployment paths to keep working. CI covers both: `docker compose config` and `ansible-lint` for the office path, Helm, kubeconform and a kind install for the cluster path.
