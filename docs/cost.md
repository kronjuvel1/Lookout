# Cost

The demo environment is built to be **created for a demo and destroyed after it**. Everything is in Terraform, so `terraform destroy` removes all of it and the next `terraform apply` brings it back the same.

## What costs money

| Item | How it is charged | Choice in the demo |
|---|---|---|
| EKS control plane | Per cluster-hour: $0.10 in standard version support, $0.60 in extended support ([AWS pricing](https://aws.amazon.com/eks/pricing/)) | One cluster, `upgrade_policy = STANDARD` so it cannot slide into extended support unnoticed |
| Worker nodes | EC2 per instance-hour | Spot `t3.medium`/`t3a.medium`, 1–3 nodes. Two instance types make Spot capacity easier to get |
| NAT gateway | Per hour plus per GB processed | One shared gateway (ADR 0006) |
| EBS volumes | Per GB-month | gp3 (cheaper than gp2): 20 GiB Prometheus, 2 GiB Grafana, node root disks |
| Network load balancer | None created by default | Reach Lookout for i with `kubectl port-forward` |
| CloudWatch Logs | Per GB ingested and stored | 30-day retention on control-plane and VPC flow logs. The `audit` log is the largest; turn some log types off if cost matters more than the audit trail |
| KMS | Per key-month plus requests | One key for the environment, one for Terraform state |
| Secrets Manager | Per secret-month | Two secrets |

The fixed floor is the control plane and the NAT gateway: they cost money whether or not anything runs. That is why this environment is meant to be torn down between demos.

## Guardrails

- **Budget:** `aws_budgets_budget` emails at 50% of actual and 100% of forecast monthly spend for everything tagged `project=lookout` (default $50, `monthly_budget_usd`). Activate the `project` cost allocation tag in the Billing console for the filter to work.
- **Tags:** every resource gets `project`, `environment`, `owner`, `cost-center` and `managed-by` through the provider's `default_tags`, so Cost Explorer can split the bill.
- **Estimates before merge:** with an `INFRACOST_API_KEY` repository secret, every pull request that touches Terraform gets an Infracost comment showing the monthly cost change.
- **Requests and limits:** every pod in the values files has CPU and memory requests, so the scheduler packs two small nodes instead of asking for a third.

## Tear down

```bash
# Let Argo CD remove what it created (PVCs and load balancers belong to Kubernetes, not Terraform)
kubectl -n argocd delete application lookout-root
kubectl get pvc -A                    # wait until the Prometheus and Grafana volumes are gone
cd infra/terraform/envs/demo && terraform destroy
```

The state bucket from `bootstrap/` is kept (`prevent_destroy`); it costs cents a month.
