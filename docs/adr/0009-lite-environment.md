# 0009. A single-node "lite" environment for the public demo

**Status:** Accepted

## Context

The EKS environment (ADR 0003) costs money every hour, so it is created for demos and destroyed after. A link on a resume has to stay up for months, for free.

## Options

| Option | For | Against |
|---|---|---|
| Keep EKS running | Real managed Kubernetes | Control-plane and NAT fees every hour |
| Static demo (Vercel) | Free, already exists | Shows the UI only: no Prometheus, Grafana, alerts or GitOps |
| **k3s on one VM** | Same Helm chart, same Argo CD pattern, real Prometheus and Grafana; fits free compute (Oracle Always Free Arm, AWS free plan) | One node: no high availability; Arm on Oracle |

## Decision

k3s on one VM, installed by one idempotent script (`deploy/lite/bootstrap.sh`) that cloud-init runs on first boot. The script installs only k3s and Argo CD; everything else comes from `deploy/environments/lite`, an app-of-apps Helm chart rendered with the server's domain. The same script runs in CI on every push.

Public names come from sslip.io and certificates from Let's Encrypt (cert-manager, HTTP-01 through Traefik), so a working HTTPS link needs no domain purchase.

## Consequences

- Single node: a reboot or VM failure means minutes of downtime. Acceptable for a demo; the EKS environment is where availability is designed for.
- The server holds no state worth backing up. Rebuilding it is `terraform apply`.
- Grafana is public read-only. Anonymous viewers cannot use Explore or edit, and Lookout for i shows simulated data only, so nothing sensitive is exposed.
- Lookout for i's image is built for arm64 as well as amd64. The IBM i ODBC driver does not exist for arm64, so on Oracle Arm it can only run on demo data.
