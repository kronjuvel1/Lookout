# Lookout for i on AWS

How the cloud environment is built, and how to bring it up and tear it down. The decisions behind it are in [docs/adr](adr/README.md); what it costs is in [cost.md](cost.md).

## Architecture

```mermaid
flowchart TB
  dev["Pull request"] --> ci
  subgraph gh["GitHub"]
    ci["Actions: test, lint, Helm, Terraform,<br/>Trivy, kind install, plan, Infracost"]
    reg["GHCR image<br/>sha-&lt;commit&gt;"]
    git["Git: deploy/argocd + deploy/environments"]
    ci -- "push image" --> reg
    ci -- "commit new tag<br/>(GITOPS_PROMOTE)" --> git
  end
  ci -. "OIDC, read-only<br/>terraform plan" .-> aws

  subgraph aws["AWS ap-southeast-1"]
    subgraph vpc["VPC 10.40.0.0/16, 2 AZs"]
      nat["NAT gateway<br/>(public subnet)"]
      subgraph eks["EKS (private subnets, Spot nodes)"]
        argo["Argo CD"]
        eso["External Secrets"]
        subgraph mon["monitoring"]
          prom["Prometheus"] --> am["Alertmanager"]
          graf["Grafana"]
        end
        lk["Lookout for i<br/>1 replica, read-only FS,<br/>NetworkPolicy"]
      end
    end
    sm["Secrets Manager<br/>lookout/demo/*"]
    kms["KMS key"]
    cw["CloudWatch Logs<br/>EKS audit, VPC flow"]
    budget["Budget alert"]
  end

  argo -- "pull and sync" --> git
  eso -- "IRSA" --> sm
  eso -- "Secret" --> lk
  prom -- "ServiceMonitor<br/>/metrics" --> lk
  lk -- "ODBC 449, 8470, 8471, 8476" --> ibmi["IBM i"]
  lk --> am
  sm -.-> kms
```

| Layer | Tool | In this repository |
|---|---|---|
| Infrastructure | Terraform (OpenTofu works too) | `infra/terraform` |
| Cluster add-ons and apps | Argo CD, app of apps | `deploy/argocd`, `deploy/environments/demo` |
| Lookout for i | Helm chart | `deploy/helm/lookout` |
| Office server | Ansible + Docker Compose | `ansible/`, `compose.office.yml` |
| CI | GitHub Actions | `.github/workflows/platform.yml`, `ci.yml` |

## What you need

- An AWS account you can sign in to with short-lived credentials (IAM Identity Center/SSO).
- Terraform 1.10 or later, the AWS CLI, kubectl and Helm.
- About an hour, and a plan to run `terraform destroy` afterwards.

## 1. State bucket (once per account)

```bash
cd infra/terraform/bootstrap
terraform init
terraform apply
terraform output     # state_bucket, state_bucket_arn, state_kms_key_arn
```

## 2. The demo environment

```bash
cd ../envs/demo
cp backend.hcl.example backend.hcl            # bucket from step 1
cp terraform.tfvars.example terraform.tfvars  # your IP, your admin role ARN, step 1 outputs, an email
terraform init -backend-config=backend.hcl
terraform plan -out demo.tfplan
terraform apply demo.tfplan                   # about 15 minutes, mostly EKS
```

## 3. Secrets

Terraform created the secrets empty. Put the values in from files that are not in Git:

```bash
# lookout-secret.json
# {"IBMI_HOST":"pub400.com","IBMI_USER":"...","IBMI_PASSWORD":"...",
#  "LOOKOUT_USERS":"roberto=s1....","SESSION_SECRET":"<openssl rand -hex 32>"}
aws secretsmanager put-secret-value --secret-id lookout/demo/ibmi --secret-string file://lookout-secret.json

# grafana-secret.json  {"admin-user":"admin","admin-password":"..."}
aws secretsmanager put-secret-value --secret-id lookout/demo/grafana --secret-string file://grafana-secret.json
rm lookout-secret.json grafana-secret.json
```

Leave out the `IBMI_*` keys to run on demo data. From AWS there is no route to an office IBM i; use [PUB400](https://pub400.com) with `COLLECT_INTERVAL_MS=60000`, and put its address in `networkPolicy.ibmiCidrs`.

## 4. Point the platform at this account

Put `terraform output external_secrets_role_arn` into `deploy/environments/demo/external-secrets-values.yaml`, commit and push. That is the only account-specific value in Git.

## 5. Hand the cluster to Argo CD

```bash
$(terraform output -raw kubeconfig_command)
deploy/scripts/bootstrap-argocd.sh
kubectl -n argocd get applications -w     # external-secrets, platform, monitoring, lookout
```

## 6. Look at it

```bash
kubectl -n lookout port-forward svc/lookout 8080:8080          # http://127.0.0.1:8080
kubectl -n monitoring port-forward svc/grafana 3000:80          # http://127.0.0.1:3000
kubectl -n monitoring port-forward svc/kps-prometheus 9090:9090
```

## 7. Turn on the CI integrations (optional)

| GitHub setting | Value | Turns on |
|---|---|---|
| Variable `AWS_PLAN_ROLE_ARN` | `terraform output terraform_plan_role_arn` | `terraform plan` on every pull request, through OIDC |
| Variable `TF_STATE_BUCKET` | the state bucket name | (needed by the plan job) |
| Variable `TF_DEMO_TFVARS` | the contents of your `terraform.tfvars` | (needed by the plan job; it holds no secrets) |
| Secret `INFRACOST_API_KEY` | from infracost.io | cost estimate comment on pull requests |
| Variable `GITOPS_PROMOTE` | `true` | each merge to `main` commits the new image tag, and Argo CD deploys it |

## 8. Tear down

See [cost.md](cost.md#tear-down).

## Next steps

Not built yet, in the order they would matter:

1. Public access: an ingress controller, an ACM certificate, a Route 53 record and a WAF, instead of `port-forward`.
2. VPC endpoints for ECR, S3, STS and Secrets Manager, to cut NAT traffic.
3. OpenTelemetry traces from the collector, to see which IBM i query is slow without reading logs.
4. A second environment (`envs/prod`) with on-demand nodes, one NAT per AZ and 365-day log retention, promoted from `demo` by pull request.
