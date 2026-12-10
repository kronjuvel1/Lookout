# Failure tests (game day)

Experiments to run against the demo cluster to check that the design behaves as the ADRs claim. Write down what actually happened in the Result column; if it differs from the expectation, that is a finding (and possibly a postmortem).

| # | Experiment | How | Expected | Result |
|---|---|---|---|---|
| 1 | Lookout for i pod dies | `kubectl -n lookout delete pod -l app.kubernetes.io/name=lookout` | New pod ready in under a minute; `LookoutNotScraped` does not fire (it waits 2 min); short gap in Grafana | |
| 2 | Node dies | Terminate the node running Lookout for i in the EC2 console | Pod rescheduled on the other node; Prometheus PVC re-attaches if it was on that node (same AZ only, see note) | |
| 3 | IBM i unreachable | Remove the IBM i CIDR from `networkPolicy.ibmiCidrs` and commit | `IBMiDown` fires after 30 s, other IBM i alerts are inhibited, the dashboard stays reachable (ADR 0002) | |
| 4 | Slow IBM i | Set `QUERY_TIMEOUT_MS` low through `extraEnv` | Collections fail by timeout, speed SLO burns, `LookoutErrorBudgetFastBurn` fires | |
| 5 | Drift | `kubectl -n lookout scale deploy/lookout --replicas=0` | Argo CD puts it back to 1 within its sync interval (`selfHeal`) | |
| 6 | Bad release | Promote an image tag that does not exist | New pod stays in `ImagePullBackOff`; with `Recreate` the old pod is already gone, so the dashboard is down until `git revert` of the promotion commit | |
| 7 | Secret change | Update `lookout/demo/ibmi` in Secrets Manager and restart the pod | New value in use after the ExternalSecret refresh | |

Note on experiment 2: EBS volumes live in one AZ. If the only node left is in the other AZ, the Prometheus pod cannot start until a node exists in the volume's AZ. That is a real limitation of single-replica Prometheus on EBS; the fix is a node in each AZ (`node_min = 2`) or remote storage.

Note on experiment 6: this is the cost of the `Recreate` strategy chosen in ADR 0001. It is acceptable because promotions are one commit and reverting is one commit, but it is worth seeing once.
