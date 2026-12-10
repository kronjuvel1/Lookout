# 0002. Readiness means "can serve", not "the IBM i is up"

**Status:** Accepted

## Context

Lookout for i has `/healthz` (the process is up) and `/readyz` (the last successful collection is less than three intervals old). Wiring `/readyz` to the Kubernetes readiness probe looks natural.

But a failing readiness probe removes the pod from its Service. If the IBM i goes down, `/readyz` fails, the pod leaves the Service, and the dashboard becomes unreachable at exactly the moment operators need it to show "IBM i is down". The dependency's failure would turn into Lookout for i's own outage.

## Decision

- Liveness and readiness both use `/healthz`. They answer "is this process able to serve requests?"
- IBM i reachability is a monitoring signal, not a scheduling signal: `ibmi_up`, the `IBMiDown` alert, and the error-budget burn alerts cover it.
- `/readyz` stays, for the Compose healthcheck, for `helm test`, and for anyone who wants "is data fresh?" as a single HTTP call. The probe paths are values in the chart (`probes.readinessPath`), so the choice can be changed per environment.

## Consequences

An Lookout for i pod that cannot reach the IBM i stays in the Service and shows the problem. An Lookout for i pod that is wedged (event loop stuck, HTTP not answering) is restarted by the liveness probe.
