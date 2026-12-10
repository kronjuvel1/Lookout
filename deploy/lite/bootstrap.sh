#!/usr/bin/env bash
# Turn one fresh Linux server into the Lookout for i "lite" environment:
#   k3s (single-node Kubernetes) -> Argo CD -> everything else from Git.
#
# Cloud-init runs this on first boot (see infra/terraform/envs/lite-*), CI runs it
# on a GitHub runner, and you can run it by hand on any Ubuntu or RHEL-family VM:
#
#   sudo DOMAIN=lookout.example.com ./bootstrap.sh
#
# Settings (environment variables):
#   DOMAIN         Public name for Lookout for i. Default: <public-ip>.sslip.io, a free DNS
#                  name that resolves to the IP inside it. Grafana is grafana.<DOMAIN>.
#   TLS            letsencrypt (default) or none.
#   GIT_REVISION   Branch, tag or commit Argo CD follows. Default: main.
#   REPO_URL       Git repository. Default: this repository.
#   LOOKOUT_IMAGE_REPOSITORY, LOOKOUT_IMAGE_TAG, LOOKOUT_IMAGE_PULL_POLICY
#                  Override the Lookout for i image (CI uses a locally built one).
# It is safe to run again: each step checks what is already there.
set -euo pipefail

K3S_VERSION="${K3S_VERSION:-v1.36.6+k3s1}"
ARGOCD_VERSION="${ARGOCD_VERSION:-v3.6.3}"
REPO_URL="${REPO_URL:-https://github.com/kronjuvel1/lookout.git}"
GIT_REVISION="${GIT_REVISION:-main}"
TLS="${TLS:-letsencrypt}"
DOMAIN="${DOMAIN:-}"

log() { printf '\n==> %s\n' "$*"; }
[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)." >&2; exit 1; }
[[ "$TLS" == letsencrypt || "$TLS" == none ]] || { echo "TLS must be letsencrypt or none" >&2; exit 1; }

public_ip() {
  local token ip
  # AWS: instance metadata (IMDSv2)
  if token=$(curl -fsS -m 2 -X PUT http://169.254.169.254/latest/api/token \
      -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' 2>/dev/null); then
    ip=$(curl -fsS -m 2 -H "X-aws-ec2-metadata-token: $token" \
      http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || true)
    [[ -n "$ip" ]] && { echo "$ip"; return; }
  fi
  # Anywhere else (OCI has no public IP in its metadata): ask an echo service.
  curl -fsS -m 5 https://checkip.amazonaws.com || curl -fsS -m 5 https://ifconfig.me
}

IP="$(public_ip | tr -d '[:space:]')"
[[ -n "$DOMAIN" ]] || DOMAIN="${IP//./-}.sslip.io"
log "Domain: $DOMAIN (public IP ${IP:-unknown}), TLS: $TLS, Git: $REPO_URL @ $GIT_REVISION"

# ---------- k3s ----------
if ! command -v k3s >/dev/null; then
  log "Installing k3s $K3S_VERSION"
  # The installer checks the k3s binary against its published SHA-256.
  curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION="$K3S_VERSION" sh -s - server \
    --write-kubeconfig-mode 0600 \
    --secrets-encryption \
    ${IP:+--tls-san "$IP"} \
    --tls-san "$DOMAIN"
fi
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
kubectl() { k3s kubectl "$@"; }

log "Waiting for the node"
for _ in $(seq 60); do kubectl get nodes 2>/dev/null | grep -q ' Ready' && break; sleep 5; done
kubectl wait --for=condition=Ready node --all --timeout=5m

# ---------- Argo CD ----------
log "Installing Argo CD $ARGOCD_VERSION"
kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -n argocd --server-side --force-conflicts \
  -f "https://raw.githubusercontent.com/argoproj/argo-cd/${ARGOCD_VERSION}/manifests/install.yaml" >/dev/null
kubectl -n argocd rollout status deploy/argocd-repo-server --timeout=5m
kubectl -n argocd rollout status statefulset/argocd-application-controller --timeout=5m

# ---------- secrets that must not be in Git ----------
kubectl create namespace monitoring --dry-run=client -o yaml | kubectl apply -f -
if ! kubectl -n monitoring get secret grafana-admin >/dev/null 2>&1; then
  log "Creating a random Grafana admin password"
  kubectl -n monitoring create secret generic grafana-admin \
    --from-literal=admin-user=admin \
    --from-literal=admin-password="$(head -c 24 /dev/urandom | base64 | tr -d '/+=')"
fi

# ---------- hand over to Git ----------
log "Creating the root application"
tls_enabled=false; [[ "$TLS" == letsencrypt ]] && tls_enabled=true
image_values=""
[[ -n "${LOOKOUT_IMAGE_REPOSITORY:-}" ]] && image_values+="
        lookoutImage:
          repository: ${LOOKOUT_IMAGE_REPOSITORY}
          tag: \"${LOOKOUT_IMAGE_TAG:-latest}\"
          pullPolicy: ${LOOKOUT_IMAGE_PULL_POLICY:-IfNotPresent}"

kubectl apply -f - <<EOF
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: lookout-lite
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io
spec:
  project: default
  source:
    repoURL: ${REPO_URL}
    targetRevision: ${GIT_REVISION}
    path: deploy/environments/lite
    helm:
      valuesObject:
        domain: ${DOMAIN}
        repoURL: ${REPO_URL}
        targetRevision: ${GIT_REVISION}
        tls:
          enabled: ${tls_enabled}${image_values}
  destination:
    server: https://kubernetes.default.svc
    namespace: argocd
  syncPolicy:
    automated:
      prune: true
      selfHeal: true
    retry:
      limit: 20
      backoff: { duration: 15s, factor: 2, maxDuration: 5m }
EOF

scheme=https; [[ "$TLS" == none ]] && scheme=http
cat <<MSG

Done. Argo CD is now installing cert-manager, monitoring and Lookout for i from Git.
That takes a few minutes; watch it with:
  sudo k3s kubectl -n argocd get applications -w

Lookout for i:  ${scheme}://${DOMAIN}
Grafana:  ${scheme}://grafana.${DOMAIN}   (anonymous read-only; admin password:
          sudo k3s kubectl -n monitoring get secret grafana-admin -o jsonpath='{.data.admin-password}' | base64 -d)
MSG
