# 0004. Deploy with GitOps (Argo CD)

**Status:** Accepted

## Context

Options for getting a new version into the cluster:

1. CI runs `helm upgrade` with cluster credentials (push model).
2. A controller in the cluster watches Git and applies what is there (pull model, GitOps).

## Decision

Pull model with Argo CD. The cluster's desired state is `deploy/argocd/apps` plus the values in `deploy/environments/<env>/`. CI builds and scans the image, then (when `GITOPS_PROMOTE=true`) commits the new `sha-<commit>` tag to the environment's values file. Argo CD notices the commit and syncs it.

## Why

- CI never holds credentials that can change the cluster; a leaked CI token cannot deploy.
- Every change to what runs is a Git commit: reviewable, attributable, and revertible with `git revert`.
- `selfHeal` puts back anything changed by hand with `kubectl`, so the cluster cannot drift from Git.
- Sync waves order the platform: External Secrets (-5), platform manifests (-3), monitoring (-1), Lookout for i (0).

## Consequences

- Argo CD itself is installed once by `deploy/scripts/bootstrap-argocd.sh` (the bootstrap problem: something has to install the thing that installs everything else).
- Image tags in Git are immutable `sha-` tags. `latest` appears only before the first promotion.
- Rolling back is a revert of the promotion commit.
