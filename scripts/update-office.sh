#!/usr/bin/env bash
# Update the office deployment (compose.office.yml) to the latest Lookout for i, and make the
# monitoring stack use the new configuration too.
#
#   scripts/update-office.sh          pull, rebuild Lookout for i, restart what needs it
#   scripts/update-office.sh --all    the same, and restart Caddy, Prometheus, Alertmanager and Grafana anyway
#
# Why this is needed: "docker compose up -d" recreates a container only when its own definition in
# compose.office.yml changes. Caddy, Prometheus and Alertmanager read their files under ops/ once,
# when they start, so new alert rules or a new Caddyfile pulled from git were ignored until someone
# restarted them by hand. Single files mounted into a container (prometheus.yml, the Caddyfile) are
# worse: git replaces the file, and the container keeps seeing the old one until it restarts.
# Grafana reloads its dashboards by itself; its data sources need a restart like the others.
set -euo pipefail

cd "$(dirname "$0")/.."
compose=(docker compose -f compose.office.yml)
all=false
[[ "${1:-}" == "--all" ]] && all=true

before=$(git rev-parse HEAD)
git pull --ff-only
after=$(git rev-parse HEAD)

"${compose[@]}" up -d --build --remove-orphans

# Which services read a file that changed in this update.
changed=$(git diff --name-only "$before" "$after" -- ops/)
restart=()
needs() { $all || grep -q "^$1" <<<"$changed"; }
needs ops/caddy/ && restart+=(caddy)
needs ops/prometheus/ && restart+=(prometheus)
needs ops/alertmanager/ && restart+=(alertmanager)
needs ops/grafana/provisioning/ && restart+=(grafana)

if ((${#restart[@]})); then
  echo "Restarting ${restart[*]} to load the new configuration"
  "${compose[@]}" restart "${restart[@]}"
else
  echo "No monitoring configuration changed"
fi

if [[ "$before" == "$after" ]]; then echo "Already up to date ($(git rev-parse --short HEAD))"
else echo "Updated $(git rev-parse --short "$before") -> $(git rev-parse --short "$after")"; fi
echo "Open dashboards switch to the new version by themselves."
