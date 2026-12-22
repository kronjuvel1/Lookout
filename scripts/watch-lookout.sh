#!/usr/bin/env bash
# Outside check for Lookout for i. Lookout cannot tell anyone that its own server has stopped,
# so run this on a DIFFERENT always-on Linux machine, every 5 minutes from cron. It sends one email
# when Lookout for i stops answering, a reminder every 6 hours while it stays down, and one email
# when it answers again. It talks only to Lookout for i and your own mail server.
#
#   1. Copy this file and watch-lookout.conf.example to that machine, for example /opt/lookout-watch/
#   2. cp watch-lookout.conf.example watch-lookout.conf; fill it in; chmod 600 watch-lookout.conf
#   3. Try it:   ./watch-lookout.sh --test     (sends a test email and checks Lookout once)
#   4. crontab -e, and add:
#        */5 * * * * /opt/lookout-watch/watch-lookout.sh
#
# Needs bash and curl (both are on RHEL). See docs/email-alerts.md.
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
conf=${WATCH_CONF:-$here/watch-lookout.conf}
# shellcheck source=/dev/null
[[ -f $conf ]] && . "$conf"

: "${LOOKOUT_URL:?Set LOOKOUT_URL in watch-lookout.conf, for example https://lookout.example.local}"
: "${SMTP_HOST:?Set SMTP_HOST in watch-lookout.conf}"
: "${SMTP_FROM:?Set SMTP_FROM in watch-lookout.conf}"
: "${ALERT_EMAIL_TO:?Set ALERT_EMAIL_TO in watch-lookout.conf}"
SMTP_PORT=${SMTP_PORT:-587}
SMTP_REQUIRE_TLS=${SMTP_REQUIRE_TLS:-true}
STATE_FILE=${STATE_FILE:-$here/watch-lookout.state}
FAILS_BEFORE_ALERT=${FAILS_BEFORE_ALERT:-2}   # 2 checks 5 minutes apart: about 10 minutes down
REMIND_HOURS=${REMIND_HOURS:-6}

tmp=$(mktemp -d) && trap 'rm -rf "$tmp"' EXIT
chmod 700 "$tmp"

# The certificate: CA_FILE (Caddy's root, see the README) or, if you must, INSECURE=1.
tls=()
[[ -n ${CA_FILE:-} ]] && tls+=(--cacert "$CA_FILE")
[[ ${INSECURE:-0} == 1 ]] && tls+=(--insecure)

send_mail() { # subject, body
  local subject=$1 body=$2 url args=() rcpt
  if [[ $SMTP_PORT == 465 ]]; then url="smtps://$SMTP_HOST:$SMTP_PORT"; else url="smtp://$SMTP_HOST:$SMTP_PORT"; fi
  [[ $SMTP_REQUIRE_TLS == true && $SMTP_PORT != 465 ]] && args+=(--ssl-reqd)
  [[ ${SMTP_TLS_SKIP_VERIFY:-false} == true ]] && args+=(--insecure)
  if [[ -n ${SMTP_USER:-} ]]; then
    # The password goes in a curl config file only this user can read, never on the command line.
    local cred="$SMTP_USER:${SMTP_PASSWORD:-}"; cred=${cred//\\/\\\\}; cred=${cred//\"/\\\"}
    printf 'user = "%s"\n' "$cred" > "$tmp/auth"
    args+=(--config "$tmp/auth")
  fi
  local from=${SMTP_FROM##*<}; from=${from%>}
  IFS=',;' read -ra list <<<"$ALERT_EMAIL_TO"
  for rcpt in "${list[@]}"; do rcpt=$(echo "$rcpt" | xargs); rcpt=${rcpt##*<}; [[ -n $rcpt ]] && args+=(--mail-rcpt "${rcpt%>}"); done
  {
    printf 'From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n' \
      "$SMTP_FROM" "$ALERT_EMAIL_TO" "$subject" "$(LC_ALL=C date -R)"
    printf '%s\r\n\r\n--\r\nSent by watch-lookout.sh on %s, the outside check for Lookout for i.\r\n' "$body" "$(hostname)"
  } > "$tmp/mail"
  curl -sS --max-time 60 --url "$url" "${args[@]}" --mail-from "$from" --upload-file "$tmp/mail"
}

check() { # prints a reason and fails when Lookout does not answer as it should
  local out code
  code=$(curl -sS --max-time 20 "${tls[@]}" -o "$tmp/body" -w '%{http_code}' "${LOOKOUT_URL%/}/healthz" 2>"$tmp/err") || { out=$(head -1 "$tmp/err"); echo "no answer: ${out#curl: }"; return 1; }
  [[ $code == 200 ]] || { echo "answered HTTP $code instead of 200"; return 1; }
  grep -q '"status":"ok"' "$tmp/body" || { echo "answered, but not as Lookout for i does"; return 1; }
}

if [[ ${1:-} == --test ]]; then
  if reason=$(check); then status="Lookout for i answers at $LOOKOUT_URL."; else status="Lookout for i does NOT answer at $LOOKOUT_URL: $reason"; fi
  echo "$status"
  send_mail "Test email from the Lookout for i outside check" "This is a test. $status" && echo "Test email accepted by $SMTP_HOST:$SMTP_PORT for $ALERT_EMAIL_TO."
  exit
fi

# State: "up" or "down <first failure epoch> <failures> <last email epoch>"
state=up
[[ -f $STATE_FILE ]] && read -r state since fails mailed < "$STATE_FILE"
now=$(date +%s)
when() { date -d "@$1" '+%a %-d %b %Y, %-I:%M %p (UTC%:z)'; }

if reason=$(check); then
  if [[ $state == down && ${mailed:-0} -gt 0 ]]; then
    send_mail "Resolved: Lookout for i answers again" "Lookout for i at $LOOKOUT_URL answers again.
It stopped answering at about $(when "$since") and was back at $(when "$now").
Alerts raised on the IBM i while it was down were not seen. Look at its Alerts and Trends pages for that time."
  fi
  echo up > "$STATE_FILE"
  exit 0
fi

if [[ $state != down ]]; then since=$now; fails=0; mailed=0; fi
fails=$((fails + 1))
if (( fails >= FAILS_BEFORE_ALERT )) && (( mailed == 0 || now - mailed >= REMIND_HOURS * 3600 )); then
  if send_mail "CRITICAL: Lookout for i is not answering" "Lookout for i at $LOOKOUT_URL is not answering: $reason
Since about $(when "$since").

While it is down, nobody is told about problems on the IBM i.

What to do:
1. Check that the Lookout for i server (the VM) is running and reachable.
2. On it, in the Lookout folder: docker compose -f compose.office.yml ps
3. Start what is stopped: docker compose -f compose.office.yml up -d
4. Read the log: docker compose -f compose.office.yml logs --tail 100 lookout"; then mailed=$now; fi
fi
echo "down $since $fails ${mailed:-0}" > "$STATE_FILE"
exit 1
