#!/usr/bin/env bash
# Install Argo CD into the current kubectl context and hand the cluster over to Git.
# After this, every change goes through a commit: Argo CD syncs deploy/argocd/apps.
#
#   aws eks update-kubeconfig --region ap-southeast-1 --name lookout-demo
#   deploy/scripts/bootstrap-argocd.sh
set -euo pipefail

ARGOCD_VERSION="${ARGOCD_VERSION:-v3.6.3}"
here="$(cd "$(dirname "$0")" && pwd)"

echo "Context: $(kubectl config current-context)"
read -r -p "Install Argo CD ${ARGOCD_VERSION} here? [y/N] " ok
[[ "$ok" =~ ^[Yy]$ ]] || exit 1

kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -n argocd --server-side --force-conflicts \
  -f "https://raw.githubusercontent.com/argoproj/argo-cd/${ARGOCD_VERSION}/manifests/install.yaml"
kubectl -n argocd rollout status deploy/argocd-server --timeout=5m
kubectl -n argocd rollout status deploy/argocd-repo-server --timeout=5m

kubectl apply -n argocd -f "$here/../argocd/root.yaml"

cat <<MSG

Argo CD is syncing deploy/argocd/apps. Watch it with:
  kubectl -n argocd get applications -w

Argo CD UI:
  kubectl -n argocd port-forward svc/argocd-server 8443:443
  user admin, password:
  kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d; echo
MSG
