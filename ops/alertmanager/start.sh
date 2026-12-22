#!/bin/sh
# Start Alertmanager for the office setup (compose.office.yml) with the notification settings from .env.
#
# alertmanager.yml in git has no addresses, servers or passwords. This script copies it to
# /alertmanager/generated/ (inside the container only), fills in its "# @lookout" lines from these
# settings, checks the result with amtool, and starts Alertmanager with it:
#
#   SMTP_HOST, SMTP_PORT (587), SMTP_FROM, ALERT_EMAIL_TO (comma-separated),
#   SMTP_USER, SMTP_PASSWORD, SMTP_REQUIRE_TLS (true), SMTP_TLS_SKIP_VERIFY (false)
#   HEARTBEAT_URL   optional: an outside check's address, called every minute (docs/email-alerts.md)
#   LOOKOUT_HOSTNAME  links in the emails open https://LOOKOUT_HOSTNAME
#
# Leave SMTP_HOST or ALERT_EMAIL_TO empty and Alertmanager runs exactly as before: alerts are shown,
# nobody is emailed. If the filled-in file is not valid, it says why in its log and starts without email,
# so a typing mistake in .env never stops alerting altogether.
# Runs under BusyBox sh in the prom/alertmanager image.
set -eu

src=/etc/alertmanager/alertmanager.yml
dir=/alertmanager/generated
mkdir -p "$dir"
chmod 700 "$dir"
umask 077

say() { echo "lookout start.sh: $*" >&2; }
# A YAML double-quoted string: no line breaks, backslashes and quotes escaped.
q() { printf '"%s"' "$(printf '%s' "$1" | tr -d '\r\n' | sed 's/\\/\\\\/g; s/"/\\"/g')"; }
trim() { printf '%s' "$1" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//'; }
is_true() { case "$(printf '%s' "$1" | tr 'A-Z' 'a-z')" in 1|true|yes|on) return 0;; *) return 1;; esac; }

host=$(trim "${SMTP_HOST:-}")
port=$(trim "${SMTP_PORT:-}")
from=$(trim "${SMTP_FROM:-}")
to=$(trim "${ALERT_EMAIL_TO:-}" | tr ';' ',')
user=$(trim "${SMTP_USER:-}")
heartbeat=$(trim "${HEARTBEAT_URL:-}")
[ -n "$port" ] || port=587

: > "$dir/email-true"
: > "$dir/email-false"
: > "$dir/heartbeat"

if [ -n "$host" ] && [ -n "$to" ]; then
  if [ -z "$from" ]; then
    say "SMTP_FROM is empty, so no email can be sent. Set it in .env to the sender address IT gave you."
  else
    if [ -n "${SMTP_PASSWORD:-}" ]; then printf '%s' "$SMTP_PASSWORD" > "$dir/smtp_password"; else rm -f "$dir/smtp_password"; fi
    for resolved in true false; do
      {
        echo "    email_configs:"
        echo "      - to: $(q "$to")"
        echo "        from: $(q "$from")"
        echo "        smarthost: $(q "$host:$port")"
        echo "        hello: $(q "${LOOKOUT_HOSTNAME:-lookout}")"
        if is_true "${SMTP_REQUIRE_TLS:-true}"; then echo "        require_tls: true"; else echo "        require_tls: false"; fi
        if is_true "${SMTP_TLS_SKIP_VERIFY:-false}"; then
          echo "        tls_config: { insecure_skip_verify: true }"
        fi
        if [ -n "$user" ]; then
          echo "        auth_username: $(q "$user")"
          [ -f "$dir/smtp_password" ] && echo "        auth_password_file: $dir/smtp_password"
        fi
        echo "        send_resolved: $resolved"
        echo "        headers:"
        echo "          Subject: '{{ template \"lookout.email.subject\" . }}'"
        echo "        html: '{{ template \"lookout.email.html\" . }}'"
        echo "        text: '{{ template \"lookout.email.text\" . }}'"
      } > "$dir/email-$resolved"
    done
    say "email on: alerts go to $to through $host:$port"
  fi
elif [ -n "$host" ] || [ -n "$to" ]; then
  say "email off: set both SMTP_HOST and ALERT_EMAIL_TO in .env to send alert emails"
else
  say "email off: no SMTP_HOST set (see docs/email-alerts.md)"
fi

if [ -n "$heartbeat" ]; then
  {
    echo "    webhook_configs:"
    echo "      - url: $(q "$heartbeat")"
    echo "        send_resolved: false"
  } > "$dir/heartbeat"
  say "heartbeat on: an outside check is called every minute"
fi

# Fill in the "# @lookout" lines.
fill() {
  awk -v e1="$dir/email-true" -v e2="$dir/email-false" -v hb="$dir/heartbeat" '
    function put(f,  l) { while ((getline l < f) > 0) print l; close(f) }
    /# @lookout email send_resolved=true/  { put(e1); next }
    /# @lookout email send_resolved=false/ { put(e2); next }
    /# @lookout heartbeat/                 { put(hb); next }
    { print }' "$src" > "$dir/alertmanager.yml"
}
fill
# CI: check the filled-in file and stop (LOOKOUT_CHECK_ONLY=1).
if [ -n "${LOOKOUT_CHECK_ONLY:-}" ]; then amtool check-config "$dir/alertmanager.yml"; exit $?; fi
valid() { amtool check-config "$dir/alertmanager.yml" >"$dir/check.log" 2>&1; }
if ! valid; then
  if [ -s "$dir/heartbeat" ]; then
    say "HEARTBEAT_URL in .env is not usable, so Alertmanager starts WITHOUT the heartbeat:"
    cat "$dir/check.log" >&2
    : > "$dir/heartbeat"; fill
  fi
  if ! valid; then
    say "the email settings in .env do not make a valid configuration, so Alertmanager starts WITHOUT email:"
    cat "$dir/check.log" >&2
    : > "$dir/email-true"; : > "$dir/email-false"; fill
  fi
fi

# Links in emails point at Lookout for i, which is what people can open. Alertmanager's own pages
# stay at 127.0.0.1:9093 on the server; this setting does not move them.
url="https://${LOOKOUT_HOSTNAME:-localhost}"
exec /bin/alertmanager --config.file="$dir/alertmanager.yml" --storage.path=/alertmanager --web.external-url="$url" "$@"
