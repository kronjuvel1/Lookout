# Alert emails and the outside check

Lookout for i emails people when an alert starts, reminds them while it lasts, and tells them when it clears. Alertmanager, which already runs in the office setup, sends the emails through your company's mail server. Until a mail server is set, nobody is emailed. The Alerts page says so, and Collector health shows Email as Off.

- [What to ask IT for](#what-to-ask-it-for)
- [Turn on email on the Lookout for i server](#turn-on-email-on-the-lookout-for-i-server)
- [Send a test email](#send-a-test-email)
- [What the emails look like, and how often they come](#what-the-emails-look-like-and-how-often-they-come)
- [The outside check: when the server itself stops](#the-outside-check-when-the-server-itself-stops)
- [When something goes wrong](#when-something-goes-wrong)

## What to ask IT for

1. **The mail server's name and port.** The port is usually 587. Port 465 is encrypted from the start, and port 25 is used by internal relays.
2. **A sender address** for the emails, for example `lookout@yourcompany.com`.
3. **How Lookout may send.** There are two ways:
   - **With an account:** a user name and password that may send email by SMTP.
   - **Without an account:** IT lets the Lookout for i server's IP address send through a relay. Leave the user and password empty.
4. **The addresses that get the alerts.** A shared mailbox or distribution list is easiest to keep up to date.
5. **Permission to send to those addresses.** This matters when an address is outside your company, for example a client's.

**If your company uses Microsoft 365 (Exchange Online):** Microsoft is turning off password sign-in for SMTP ("SMTP AUTH Basic authentication"). It is off by default for existing tenants from the end of December 2026. Microsoft will announce the date it is removed completely in the second half of 2027 ([Microsoft's announcement](https://techcommunity.microsoft.com/blog/Exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835)). Alertmanager can only sign in with a user name and password. So ask IT for one of these:
- a **relay without an account**, such as an Exchange Online connector that accepts mail from the office's fixed public IP address, or an on-premises relay
- **SMTP AUTH turned back on** for one mailbox, for as long as Microsoft allows it

Don't paste the password into a chat or a ticket. You type it straight into the file on the server, as shown below.

## Turn on email on the Lookout for i server

The settings live in `.env` in the Lookout folder, next to `compose.office.yml`. Git ignores `.env`, so an update never overwrites it and the password never goes to GitHub.

1. Sign in to the Lookout for i server (the VM) and go to the Lookout folder:
   ```bash
   cd /path/to/lookout        # the folder with compose.office.yml
   ```
2. Open `.env` in an editor, for example `nano .env` or `vi .env`.
3. Add these lines at the end, with the values from IT:
   ```bash
   SMTP_HOST=smtp.yourcompany.com
   SMTP_PORT=587
   SMTP_FROM='Lookout for i <lookout@yourcompany.com>'
   ALERT_EMAIL_TO='ibmi-ops@yourcompany.com, it-manager@yourcompany.com'
   SMTP_USER=lookout@yourcompany.com
   SMTP_PASSWORD='the password IT gave you'
   ```
   - Put a value in **single quotes** if it contains spaces, `$`, `#`, `"` or `\`. A password with a single quote (`'`) in it can't be used. Ask IT for another one.
   - For a relay that needs no account, leave out `SMTP_USER` and `SMTP_PASSWORD`.
   - If IT says the mail server has no encryption (some internal relays on port 25), add `SMTP_REQUIRE_TLS=false`.
   - If the mail server uses IT's own internal certificate and the test reports that the certificate isn't trusted, add `SMTP_TLS_SKIP_VERIFY=true`.
4. Save the file. Then make sure only its owner can read it:
   ```bash
   chmod 600 .env
   ```
5. Apply it. This restarts Alertmanager and Lookout for i with the new settings:
   ```bash
   docker compose -f compose.office.yml up -d
   ```
6. Check that Alertmanager took the settings:
   ```bash
   docker compose -f compose.office.yml logs alertmanager | grep start.sh
   ```
   It should say `email on: alerts go to ... through ...`. If it says `email off` or `starts WITHOUT email`, the next lines say why.

**With Ansible:** set `lookout_smtp_host`, `lookout_smtp_port`, `lookout_smtp_from`, `lookout_alert_email_to` (a list) and `lookout_smtp_user` in `group_vars/lookout/vars.yml`. Put the password in the vault as `vault_lookout_smtp_password`, and set `lookout_smtp_password: "{{ vault_lookout_smtp_password }}"`. Then run the playbook.

To turn email off again, empty `SMTP_HOST` and run step 5.

## Send a test email

Open **Alerts** in Lookout for i. The **Email notifications** card at the top shows where alerts go. An administrator can press **Send test email**.

The test takes the same path as a real alert: Lookout for i hands Alertmanager a test alert, and Alertmanager sends it to your mail server. Lookout for i then watches Alertmanager's own counters, so within a few seconds the card tells you one of these:

- **Test email accepted.** The mail server took the message for delivery. If it doesn't arrive, look in the junk folder, then ask IT whether a mail filter held it. Lookout can't see past the mail server.
- **Test email failed,** with the reason. Lookout for i then contacts the mail server itself, the same way Alertmanager does but without sending anything, and lists each step: connect, encryption, sign-in, sender and each recipient. It shows which step failed and what the mail server answered, for example "refused the user name or password".

Every test is recorded in the Audit log.

## What the emails look like, and how often they come

Each email is readable without knowing Lookout for i:

- **Subject:** how serious it is, the system, and what is wrong, for example `CRITICAL on S784C92X: Subsystem down`, or `Resolved on S784C92X: Subsystem down`
- **What is wrong:** one line for each affected item, such as a job, subsystem or disk unit
- **Since when:** in the server's time zone
- **What to do:** the same steps the dashboard shows for that alert
- **Open in Lookout for i:** a link to the Alerts page, plus a link to the longer explanation in the README

How often (set in `ops/alertmanager/alertmanager.yml`):

| | |
|---|---|
| Grouping | One email for each kind of problem on each system. Two jobs stuck in message wait arrive in one email. Alerts that start within the same minute arrive together. |
| Changes | If an open problem gets another item, or an item clears, an update is sent at most every 5 minutes. |
| Reminders | Every 4 hours for a critical alert that is still firing, every 12 hours for a warning. |
| Resolved | One email when everything in the group has cleared. |
| IBM i unreachable | While Lookout for i can't read the IBM i, the other IBM i alerts are held back, because their data is stale. You get the "IBM i unreachable" email only. |

If Alertmanager itself can't send emails (for example, the password changed), a **"Alert emails failing"** alert appears on the Alerts page, because that email probably won't arrive either.

## The outside check: when the server itself stops

Lookout for i, Prometheus and Alertmanager all run on the same server. If that server stops, nothing on it can send an email. Only something running somewhere else can notice that. None of the options below is turned on yet. Pick the one that fits.

**A. A script on another always-on Linux machine (no outside service).** `scripts/watch-lookout.sh` checks Lookout for i every 5 minutes from cron. It emails through the same mail server when Lookout stops answering for about 10 minutes, reminds every 6 hours, and emails again when it's back. It needs `bash` and `curl`, which RHEL has. The steps are at the top of the script, and its settings are in `scripts/watch-lookout.conf.example`. Run `./watch-lookout.sh --test` once to send a test email.
   *Good:* nothing leaves your network. *Catch:* you need a second machine that is always on, and if it stops, nobody notices.

**B. Your company's existing monitoring.** If IT already watches servers (with PRTG, Zabbix, Nagios, SolarWinds or similar), ask them to add an HTTP check of `https://LOOKOUT_HOSTNAME/healthz`. It should expect status 200 with `"status":"ok"`.
   *Good:* IT is already alerted by that system, and nothing new has to be run. *Catch:* it depends on IT.

**C. A heartbeat (a "dead man's switch").** Set `HEARTBEAT_URL` in `.env` and run `docker compose -f compose.office.yml up -d`. Alertmanager then POSTs to that address every minute. A service that expects those calls, such as a [Healthchecks](https://github.com/healthchecks/healthchecks) server, alerts you when they stop. This covers more than A and B: it also notices when Prometheus or Alertmanager stops, while Lookout for i itself still answers.
   *Good:* it checks the whole alerting chain. *Catch:* you need a service to receive the heartbeat. The open-source Healthchecks server can run on another machine of yours. With a hosted service, every call sends the always-firing "Watchdog" alert to that service (an alert name, no IBM i data), and you would have to sign up for it.

You can combine them. If there is another always-on Linux machine, A is quickest. If IT already monitors servers, B is the most reliable.

## When something goes wrong

| What you see | What to do |
|---|---|
| The card says **Alertmanager has not loaded the email settings** | Run `docker compose -f compose.office.yml up -d alertmanager`, then read `docker compose -f compose.office.yml logs alertmanager`. A setting that makes an invalid configuration is reported there, and Alertmanager starts without email so that alerting keeps working. |
| **refused the user name or password** | Check `SMTP_USER` and `SMTP_PASSWORD`. On Microsoft 365, see [the note above](#what-to-ask-it-for). |
| **did not answer within 10 seconds** | A firewall between the server and the mail server is blocking it. Ask IT to allow the server to reach the mail server on that port. |
| **does not offer encryption** | Ask IT for the encrypted port. Set `SMTP_REQUIRE_TLS=false` only if IT confirms that this server is meant to be used without encryption. |
| **will not deliver to ...** | The mail server won't send to that address, often because it's outside the company. Ask IT to allow it. |
| Accepted, but nothing arrives | Look in the junk folder, then ask IT to search the mail server's log for the sender address. |
| Email times are in UTC | The server's own time zone is UTC. Set it with `sudo timedatectl set-timezone Asia/Manila`, then run `docker compose -f compose.office.yml up -d --force-recreate alertmanager`. |
