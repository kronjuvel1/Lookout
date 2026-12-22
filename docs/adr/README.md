# Architecture decision records

Each record explains one decision: the problem, the options weighed, what was chosen and what it costs. New decisions get the next number; a decision that changes is superseded by a new record, not edited.

| # | Decision | Status |
|---|---|---|
| [0001](0001-single-replica-collector.md) | Run Lookout for i as a single collector, not a replicated service | Accepted |
| [0002](0002-probes.md) | Readiness means "can serve", not "the IBM i is up" | Accepted |
| [0003](0003-eks.md) | EKS for the cloud environment | Accepted |
| [0004](0004-gitops-argocd.md) | Deploy with GitOps (Argo CD), CI never touches the cluster | Accepted |
| [0005](0005-secrets.md) | Secrets in AWS Secrets Manager, synced by External Secrets | Accepted |
| [0006](0006-single-nat-gateway.md) | One NAT gateway in the demo environment | Accepted |
| [0007](0007-github-oidc.md) | GitHub Actions reaches AWS through OIDC and can only plan | Accepted |
| [0008](0008-office-and-cloud.md) | Keep the Compose office deployment next to Kubernetes | Accepted |
| [0009](0009-lite-environment.md) | A single-node k3s "lite" environment for the free public demo | Accepted |
| [0010](0010-reports.md) | Reports: one dependency-free workbook writer, history from Prometheus | Accepted |
| [0011](0011-code-checks-without-a-build.md) | Plain ES modules, checked by ESLint and TypeScript, still with no build step | Accepted |
