#!/bin/sh
# Continuous deployment, pulled by the server: every five minutes (deploy/matteo-cd.timer) it looks at origin/main, and
# when there is a newer commit whose CI workflow (.github/workflows/ci.yml, run for the push to main) has passed, it
# deploys exactly that commit with deploy.sh, which rolls back by itself if the new version doesn't answer. Nothing
# outside can reach the server or start a deploy, and GitHub holds no key to it: the server only reads the public
# repository and its public CI results.
#
# Installed outside the checkout, like the backup, and run by systemd as root:
#   install -o root -g root -m 0700 deploy/cd.sh /usr/local/sbin/matteo-cd
#   install -o root -g root -m 0644 deploy/matteo-cd.service deploy/matteo-cd.timer /etc/systemd/system/
#   systemctl daemon-reload && systemctl enable --now matteo-cd.timer
# Pause it with `systemctl stop matteo-cd.timer` (and `disable` to keep it off after a reboot).
#
# It mails a short summary of each deploy, and of a CI run that failed, to MAIL_FROM's mailbox through SMTP_URL from
# deploy/.env; the full deploy output goes to /var/log/matteo-deploy-output.log (root only), never into the mail. A
# commit is deployed at most once: after a failed deploy it waits for a newer commit (or a deploy by hand).
set -eu

CHECKOUT="${MATTEO_CHECKOUT:-/opt/matteo}"
STATE_DIR=/var/lib/matteo
LOCK_FILE=/run/lock/matteo-deploy.lock    # the same lock deploy.sh takes
OUTPUT_LOG=/var/log/matteo-deploy-output.log
REPO=atseland/matteo
WORKFLOW=ci.yml

log() { echo "$(date -u +%FT%TZ) $*"; }

# Mail the owner: the subject as an argument, the body on stdin. Never fatal.
NOTIFY_PY='
import email.message, smtplib, ssl, sys, urllib.parse
def main():
  env = {}
  for line in open(sys.argv[1]).read().splitlines():
      if "=" in line and not line.lstrip().startswith("#"):
          k, v = line.split("=", 1)
          env[k.strip()] = v.strip().strip("\"")
  if not env.get("SMTP_URL") or not env.get("MAIL_FROM"):
      sys.exit("no SMTP_URL or MAIL_FROM in deploy/.env")
  u = urllib.parse.urlsplit(env["SMTP_URL"])
  sender = env["MAIL_FROM"]
  msg = email.message.EmailMessage()
  msg["From"], msg["To"], msg["Subject"] = sender, sender.split("<")[-1].rstrip(">").strip(), "Matteo: " + sys.argv[2]
  msg.set_content(sys.stdin.read())
  tls = ssl.create_default_context()
  if u.scheme == "smtps":
      s = smtplib.SMTP_SSL(u.hostname, u.port or 465, timeout=30, context=tls)
  else:
      s = smtplib.SMTP(u.hostname, u.port or 587, timeout=30)
      s.starttls(context=tls)
  with s:
      s.login(urllib.parse.unquote(u.username), urllib.parse.unquote(u.password))
      s.send_message(msg)
try:
  main()
except SystemExit:
  raise
except Exception as e:
  sys.exit("mail failed: " + type(e).__name__)
'
notify() {
  python3 -I -c "$NOTIFY_PY" "$CHECKOUT/deploy/.env" "$1" || { log "could not send mail"; return 1; }
}

# The CI workflow's result for a commit, from its run for the push to main: "success <run>", "failure <run>", or
# "pending" (not finished, not started, or GitHub could not be asked).
ci_result() {
  json="$(curl -fsS -m 20 -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$REPO/actions/workflows/$WORKFLOW/runs?head_sha=$1&event=push&branch=main&per_page=5")" \
    || { echo pending; return; }
  printf '%s' "$json" | python3 -I -c '
import json, sys
runs = json.load(sys.stdin).get("workflow_runs", [])
if not runs:
    print("pending"); sys.exit()
run = max(runs, key=lambda r: (r["run_number"], r["run_attempt"]))
key = "%s.%s" % (run["id"], run["run_attempt"])
if run["status"] != "completed":
    print("pending")
elif run["conclusion"] == "success":
    print("success " + key)
else:
    print("failure " + key)
' 2>/dev/null || echo pending
}

# Whether the job "check" itself passed in that run and attempt (the workflow could one day succeed without it).
check_job_passed() {
  json="$(curl -fsS -m 20 -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$REPO/actions/runs/${1%.*}/attempts/${1#*.}/jobs")" || return 1
  printf '%s' "$json" | python3 -I -c '
import json, sys
jobs = [j for j in json.load(sys.stdin).get("jobs", []) if j["name"] == "check"]
sys.exit(0 if jobs and all(j["status"] == "completed" and j["conclusion"] == "success" for j in jobs) else 1)
' 2>/dev/null
}

# One deploy at a time, shared with deploy.sh run by hand; if one is running, try again next time.
exec 9>"$LOCK_FILE"
flock -n 9 || exit 0

[ -f "$STATE_DIR/deployed" ] || { log "no $STATE_DIR/deployed: deploy once by hand first"; exit 0; }
deployed="$(sed -n 's/^commit=//p' "$STATE_DIR/deployed")"

timeout 120 git -C "$CHECKOUT" fetch -q origin main
target="$(git -C "$CHECKOUT" rev-parse origin/main)"
[ "$target" != "$deployed" ] || exit 0
[ "$(cat "$STATE_DIR/cd-last-tried" 2>/dev/null || true)" != "$target" ] || exit 0
short="$(echo "$target" | cut -c1-7)"

# Only forward: a rewritten main is for a person to look at (reported once).
if ! git -C "$CHECKOUT" merge-base --is-ancestor "$deployed" "$target"; then
  echo "$target" > "$STATE_DIR/cd-last-tried"
  log "origin/main ($short) does not build on the deployed commit; not deploying"
  printf 'origin/main (%s) bygger ikke videre på versjonen som kjører (%s), så den ble ikke rullet ut automatisk.\nSe på det og deploy for hånd: sh deploy/deploy.sh\n' "$target" "$deployed" \
    | notify "main er skrevet om, ingen automatisk deploy"
  exit 0
fi

result="$(ci_result "$target")"
case "$result" in
  "success "*) check_job_passed "${result#success }" || exit 0 ;;
  "failure "*)
    # Reported once per CI run; a rerun that passes is deployed on a later round.
    run="${result#failure }"
    if [ "$(cat "$STATE_DIR/cd-ci-notified" 2>/dev/null || true)" != "$run" ]; then
      log "CI failed for $short; not deploying"
      printf 'CI feilet for %s, så den ble ikke rullet ut. Versjonen som kjører, er uendret (%s).\nhttps://github.com/%s/actions/runs/%s\n' \
        "$target" "$deployed" "$REPO" "${run%.*}" | notify "CI feilet for $short, ikke rullet ut" \
        && echo "$run" > "$STATE_DIR/cd-ci-notified"
    fi
    exit 0
    ;;
  *) exit 0 ;;
esac

# Deploy exactly the commit CI passed: move the checkout there (it must end up on that very commit; ignored files such
# as deploy/.env are never overwritten), and let deploy.sh run under this lock without pulling something newer. A
# checkout that can't be moved is reported once and tried again every round, so it deploys once it is cleaned up.
if ! git -C "$CHECKOUT" merge -q --ff-only --no-overwrite-ignore "$target" \
  || [ "$(git -C "$CHECKOUT" rev-parse HEAD)" != "$target" ]; then
  log "could not move the checkout to $short; not deploying"
  if [ "$(cat "$STATE_DIR/cd-ff-notified" 2>/dev/null || true)" != "$target" ]; then
    printf 'Utsjekken i %s kunne ikke flyttes til %s (lokale endringer?), så den ble ikke rullet ut. Rydd den, så prøver jeg igjen om fem minutter.\n' "$CHECKOUT" "$target" \
      | notify "deploy av $short venter på utsjekken" && echo "$target" > "$STATE_DIR/cd-ff-notified"
  fi
  exit 1
fi
echo "$target" > "$STATE_DIR/cd-last-tried"
log "deploying $short"

umask 077
status=0
{ echo "=== $(date -u +%FT%TZ) $target"; DEPLOY_LOCK_HELD=1 DEPLOY_NO_PULL=1 sh "$CHECKOUT/deploy/deploy.sh" 2>&1; } \
  >> "$OUTPUT_LOG" || status=$?
# Mail only deploy.sh's own lines (they start with "deploy:"), never Compose's output.
summary="$(sed -n '/^=== .* '"$target"'$/,$p' "$OUTPUT_LOG" | grep '^deploy:' | tail -n 15 || true)"
if [ "$status" -eq 0 ]; then
  log "deployed $short"
  printf '%s er ute på https://matteo.lektorseland.no\n\n%s\n' "$(git -C "$CHECKOUT" log -1 --format='%h %s' "$target")" "$summary" \
    | notify "$short er rullet ut"
else
  log "deploy of $short failed (exit $status)"
  printf 'Deploy av %s feilet (exit %s).\n\n%s\n\nHele utskriften: %s på serveren.\n' "$target" "$status" "$summary" "$OUTPUT_LOG" \
    | notify "deploy av $short feilet"
fi
exit "$status"
