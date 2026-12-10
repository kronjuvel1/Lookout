# 0001. Run Lookout for i as a single collector

**Status:** Accepted

## Context

The usual way to make a web service highly available is to run several replicas behind a load balancer. Lookout for i is not a typical web service. Each instance:

- opens its own ODBC connection to the IBM i and runs about ten SQL queries every 15 seconds,
- keeps alert state (pending, firing) and up to 24 hours of history in memory,
- exports metrics that Prometheus scrapes.

Two replicas would double the load on the IBM i, export the same series twice, and give two different answers about which alerts are firing, depending on which pod the browser reached.

## Options

1. **Several replicas, each polling.** Simple, but doubles IBM i load and duplicates data. Rejected.
2. **Leader election** (a Kubernetes Lease): all replicas serve the UI, only the leader collects, and followers read state from the leader or from shared storage. This is the right answer for a product, but it needs shared state (Redis or a database) and more code than the rest of Lookout for i.
3. **One replica that restarts fast**, with Prometheus as the durable store. Kubernetes reschedules the pod within seconds if it or its node dies; history older than the pod is in Prometheus and Grafana.

## Decision

Option 3. The Deployment has `replicas: 1` and the `Recreate` strategy, so a rollout never runs two collectors side by side. No PodDisruptionBudget: with one replica, `minAvailable: 1` would block node drains forever.

## Consequences

- A pod restart loses the dashboard's in-memory history and resets pending alerts. Prometheus sees a gap of a few scrape intervals while the new pod starts; the dashboard's Trends view starts empty after a restart.
- Availability of the dashboard is bounded by how fast Kubernetes reschedules a pod (usually under a minute). The SLOs in the README measure collections, not the UI, and are unaffected by a planned rollout.
- If Lookout for i ever watches many partitions, option 2 (or sharding partitions across replicas) becomes worth its complexity. That is the trigger to revisit this.
