# Security controls

This maps what the repository actually does to the SOC 2 Trust Services Criteria (common criteria, CC). It is **SOC 2-aligned design, not a SOC 2 report**: no auditor has tested these controls, and organisational controls (HR, vendor management, policies) are out of scope for a code repository.

| Area | Criteria | What is in place | Where |
|---|---|---|---|
| Logical access | CC6.1, CC6.2 | Kubernetes API through EKS access entries for named IAM principals only; public API endpoint limited to listed addresses (a validation refuses `0.0.0.0/0`); Eye for i sign-in with scrypt-hashed passwords, signed HttpOnly cookies and a lockout after 10 failures | `infra/terraform/modules/eks`, `server/auth.js` |
| Least privilege | CC6.3 | One IRSA role per workload, trust pinned to namespace and service account; CI role is read-only and explicitly denied secret values; the IBM i profile needs `*JOBCTL` and `*USE` on QSYSOPR, not `*ALLOBJ` | `modules/irsa`, `modules/github-oidc`, README |
| Credentials | CC6.1 | No long-lived AWS keys in CI (OIDC, 1-hour sessions); secrets only in Secrets Manager or Ansible Vault, never in Git or Terraform state | ADR 0005, ADR 0007 |
| Encryption | CC6.1, CC6.7 | KMS on Kubernetes Secrets, EBS volumes, CloudWatch log groups, Secrets Manager and Terraform state; TLS-only policy on the state bucket; HTTPS through Caddy for the office deployment | `envs/demo/main.tf`, `bootstrap/main.tf` |
| Network | CC6.6 | Nodes in private subnets; default security group emptied; NetworkPolicy limits Eye for i to DNS, the IBM i host-server ports and Alertmanager; `/metrics` refused through the ingress | `modules/network`, chart `networkpolicy.yaml` |
| Workload hardening | CC6.8 | Non-root, read-only root filesystem, all capabilities dropped, seccomp `RuntimeDefault`, no service account token; IMDSv2 with hop limit 1 so pods cannot use the node's role; no SSH (SSM instead) | chart `values.yaml`, `modules/eks` |
| Browser security | CC6.6, CC6.7 | A hash-locked Content-Security-Policy (no `unsafe-inline` or `unsafe-eval` for scripts), a Permissions-Policy denying unused browser features, COOP and CORP set to same-origin, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY` with `frame-ancestors 'none'` — sent on every response | `server/server.js` (`SECURITY`, `CSP`) |
| Vulnerability management | CC7.1 | Trivy scans every image build and fails on fixable critical CVEs; checkov scans Terraform; Dependabot; actions pinned to commit SHAs | `.github/workflows/platform.yml` |
| Monitoring and logging | CC7.2 | EKS audit, API and authenticator logs; VPC flow logs; Eye for i logs every sign-in and failure as structured JSON; alerting through Alertmanager | `modules/eks`, `modules/network`, `server/log.js` |
| Change management | CC8.1 | Every change goes through Git: CI validates, Terraform plans on pull requests, Argo CD deploys only what is committed and reverts drift (`selfHeal`) | ADR 0004 |
| Incident response | CC7.3–CC7.5 | Runbook for every alert (README); postmortem template | `docs/postmortems/TEMPLATE.md` |
| Availability | A1.1, A1.2 | SLOs with error-budget burn alerts; multi-AZ nodes; versioned state bucket | README, `ops/prometheus/rules` |

## Known gaps

- No WAF or TLS on a public endpoint yet: the demo is reached with `kubectl port-forward`. Exposing it needs an ingress controller, an ACM certificate and Route 53, plus `auth.required=true` (already set in the demo values).
- No centralised log retention beyond 30 days, and no CloudTrail configuration in this repository (assumed at the account or organisation level).
- Secret rotation is manual (ADR 0005).
- Branch protection and required reviews are GitHub settings, not code; turn them on for `main`.
- The CSP pins each inline bootstrap script in `app.html`, `login.html` and `index.html` by SHA-256 hash. If you edit one of those inline scripts, regenerate its hash (`openssl dgst -sha256 -binary | openssl base64`, over the script's exact contents) and update `CSP` in `server/server.js`; CI's metrics-format step loads the app and would surface a broken policy.
