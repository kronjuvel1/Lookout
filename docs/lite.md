# The free live demo ("lite" environment)

One small VM runs the same stack as the EKS environment, minus the managed cluster: k3s (a single-node Kubernetes), Argo CD, cert-manager with Let's Encrypt, kube-prometheus-stack and Lookout for i on demo data. It gives you two public links:

| | URL | Access |
|---|---|---|
| Lookout for i | `https://<ip-with-dashes>.sslip.io` | Public, simulated IBM i data |
| Grafana | `https://grafana.<ip-with-dashes>.sslip.io` | Public read-only (anonymous Viewer); admin login for edits |

[sslip.io](https://sslip.io) is a free DNS service: `203-0-113-10.sslip.io` resolves to `203.0.113.10`, so you need no domain to get a name and a real certificate. To use your own domain, point an A record at the server and set `domain` in Terraform.

## How it is built

```mermaid
flowchart LR
  tf["terraform apply<br/>(lite-oci or lite-aws)"] --> vm["VM + cloud-init"]
  vm --> bs["deploy/lite/bootstrap.sh<br/>(from Git, pinned revision)"]
  bs --> k3s["k3s"] --> argo["Argo CD"]
  argo -- "deploy/environments/lite<br/>(app of apps, rendered with the domain)" --> apps
  subgraph apps["Installed from Git"]
    cm["cert-manager<br/>Let's Encrypt"]
    mon["Prometheus, Alertmanager,<br/>Grafana (public viewer)"]
    lk["Lookout for i (demo data)"]
  end
  users["Recruiters"] -- "HTTPS 443" --> traefik["Traefik (k3s ingress)"] --> lk & mon
```

The server is disposable: everything on it comes from Git, so `terraform destroy && terraform apply` rebuilds it. The only state that matters is Prometheus history and the TLS certificate, and both are recreated.

CI proves the bootstrap works: the **Boot the lite environment on k3s** job runs `bootstrap.sh` on a GitHub runner for every push, waits for Argo CD to report everything healthy, and checks Lookout for i, Grafana's anonymous dashboard, the Prometheus scrape and the alert rules.

## Option 1: Oracle Cloud Always Free (stays free)

Oracle's Always Free tier includes Arm (Ampere A1) compute that does not expire. In June 2026 Oracle halved the allowance for free-tier accounts to **2 OCPUs and 12 GB of memory** in total; that is what `lite-oci` uses by default, and it is plenty for this stack. Check the current limit on Oracle's [Always Free resources](https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm) page before you change `ocpus` or `memory_gb`: going over it on a free account disables the instances.

Things to know:

- **Do not upgrade to Pay As You Go** unless you mean to; on a free-tier account nothing can be billed.
- **"Out of capacity"** for A1 in your region is common. Try another availability domain (`availability_domain_index = 1` or `2`) or try again later.
- **Arm:** the image is built for arm64, but IBM publishes the IBM i Access ODBC driver only for amd64 and ppc64le, so Lookout for i runs on demo data here. That is what a public demo should show anyway.
- **Idle reclamation:** Oracle may reclaim Always Free compute it considers idle. Prometheus and Lookout for i keep the VM busy, but check your email for notices.

Steps:

```bash
# 1. Sign up at cloud.oracle.com/free and pick a home region near you (ap-singapore-1).
# 2. Install the OCI CLI and create an API key:  oci setup config
#    (uploads a public key to your user; Terraform reads ~/.oci/config)
cd infra/terraform/envs/lite-oci
cp terraform.tfvars.example terraform.tfvars    # tenancy OCID, SSH key, your IP
terraform init
terraform apply
terraform output lookout_url                    # ready about 10 minutes after apply
```

Watch the first boot: `ssh ubuntu@<ip>` then `sudo tail -f /var/log/lookout-bootstrap.log`, and `sudo k3s kubectl -n argocd get applications`.

## Option 2: AWS on the free plan (free while credits last)

On accounts created after 15 July 2025, `m7i-flex.large` (2 vCPU, 8 GB) is a free-tier-eligible instance type, paid from your Free Tier credits; the free plan ends after 6 months or when the credits run out. There is no EKS fee and no NAT gateway. Shell access is through SSM Session Manager, so no SSH port is open.

```bash
cd infra/terraform/envs/lite-aws
cp terraform.tfvars.example terraform.tfvars    # your IP, an email for the budget alert
terraform init
terraform apply
terraform output lookout_url
$(terraform output -raw shell)                  # then: sudo tail -f /var/log/lookout-bootstrap.log
```

The budget alert ignores credits on purpose (`include_credit = false`), so you see what the server really costs before the credits hide it.

## Option 3: any VM you already have

```bash
curl -fsSL https://raw.githubusercontent.com/kronjuvel1/lookout/main/deploy/lite/bootstrap.sh -o bootstrap.sh
less bootstrap.sh                     # read it before running anything as root
sudo ./bootstrap.sh                   # needs ports 80 and 443 open, about 4 GB of memory
```

## Updating

Argo CD follows the Git revision the server was created with (`git_revision`, default `main`). Merge a change, and the server picks it up within a few minutes. With `GITOPS_PROMOTE=true`, each merge also pins the new image tag in `deploy/environments/lite/values.yaml`.

Before the `platform` branch is merged, create the server with `git_revision = "platform"`.

## Before you put the link on your resume

- Make the container image public: GitHub, your profile, **Packages**, `lookout`, **Package settings**, **Change visibility**, Public. The server pulls it without credentials.
- Open both links from your phone (not on your home network) and check the padlock.
- Let's Encrypt limits how many certificates it issues per domain each week. Rebuilding the server many times in a day can hit the limit; use `tls = "none"` while experimenting.
