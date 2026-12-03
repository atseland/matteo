#!/bin/sh
# Build and (re)start Matteo on the server, from the repository checkout this script lives in. As root:
#   sh deploy/deploy.sh
# Pulls main, builds the app image, applies new migrations, creates the database roles, starts the app, waits for its
# health check and then Caddy, and finally asks https://$SITE_ADDRESS/api/health from the outside (it must answer 200
# {"ok":true}). Needs deploy/.env (the app's settings) and deploy/db.env (POSTGRES_PASSWORD and PGPASSWORD), and python3.
#
# This builds from the checkout as root: whoever can push to main decides what runs here. A deploy of an image built and
# tested in CI, identified by its digest, would remove that; it is a decision for the owner. The nightly backup is not
# part of the checkout either: /usr/local/sbin/matteo-backup.
#
# Rollback. Before building, the running image is kept as matteo-app:previous (never pruned), and so is the commit the
# checkout was at. If a step fails after the build, this script resets the checkout to that commit (so compose.yml and
# the image belong together), puts the image back, starts the app and Caddy again and tries HTTPS. By hand:
#   cd /opt/matteo && git reset --hard <commit> && docker tag matteo-app:previous matteo-app && docker compose -f deploy/compose.yml up -d app
# If the checkout was already pulled before running this script (the first rollout to a new compose.yml), give the commit
# the running version came from: DEPLOY_ROLLBACK_COMMIT=<sha> sh deploy/deploy.sh
# Migrations are NOT rolled back. A migration must therefore work for the previous app version as well as the new one:
# add columns and tables first, remove them in a later deploy once nothing reads them.
set -eu

cd "$(dirname "$0")"
image="${APP_IMAGE:-matteo-app}"
log_file="${DEPLOY_LOG:-/var/log/matteo-deploy.log}"
lock_file="${DEPLOY_LOCK:-/run/lock/matteo-deploy.lock}"

die() { echo "deploy: $*" >&2; exit 1; }

# Everything below is inside main(), so that the whole script is read before `git pull` replaces this very file.
main() {
  # One deploy at a time; the lock lives outside the checkout and is released when this script exits.
  exec 9>"$lock_file"
  flock -n 9 || die "another deploy is running"

  command -v python3 >/dev/null || die "python3 is needed to read the resolved Compose settings"
  [ -f .env ] || die "deploy/.env is missing; see deploy/README.md"
  [ -f db.env ] || die "deploy/db.env is missing: it holds POSTGRES_PASSWORD and PGPASSWORD (the same value), root-only (chmod 600), moved out of .env"
  [ -z "$(find .env db.env -perm /077)" ] || die "deploy/.env and deploy/db.env must be readable by root only (chmod 600)"

  # Whatever is in the checkout ends up in the image and is run by root: refuse unknown files (a database dump among
  # them) and local edits.
  [ -z "$(git -C .. status --porcelain)" ] || die "the checkout has untracked or changed files; clean it first:
$(git -C .. status --porcelain)"
  rollback_commit="${DEPLOY_ROLLBACK_COMMIT:-$(git -C .. rev-parse HEAD)}"
  [ "${DEPLOY_NO_PULL:-}" = 1 ] || git -C .. pull --ff-only
  [ -z "$(git -C .. status --porcelain)" ] || die "the checkout is not clean after pulling"
  commit="$(git -C .. rev-parse --short HEAD)"
  # Compose's own resolved settings: what the containers will actually get. Checked after the pull (the new compose.yml is what will run) and before anything is touched.
  cfg="$(docker compose config --format json)" || die "docker compose config failed (see the message above)"
  settings="$(printf '%s' "$cfg" | python3 -c '
import json, sys, urllib.parse
c = json.load(sys.stdin)
s = c["services"]
bad = []
for name, svc in s.items():
    if svc.get("network_mode") == "host":
        bad.append(name + " uses network_mode host")
    if name != "caddy" and svc.get("ports"):
        bad.append(name + " publishes ports")
if bad:
    sys.exit("only caddy may publish ports, and nothing may use the host network: " + ", ".join(bad))
app_env = s["app"].get("environment", {})
if "POSTGRES_PASSWORD" in app_env or "PGPASSWORD" in app_env:
    sys.exit("deploy/.env still has POSTGRES_PASSWORD (or PGPASSWORD): move it to deploy/db.env, the app must not get the database admin password")
admin = s["db"].get("environment", {})
if not admin.get("POSTGRES_PASSWORD") or admin.get("POSTGRES_PASSWORD") != admin.get("PGPASSWORD"):
    sys.exit("deploy/db.env needs POSTGRES_PASSWORD and PGPASSWORD with the same non-empty value")
site = s["caddy"]["environment"].get("SITE_ADDRESS")
app_password = urllib.parse.urlsplit(app_env.get("DATABASE_URL", "")).password
if not site or not app_password:
    sys.exit("SITE_ADDRESS and APP_DB_PASSWORD must be set in deploy/.env")
print(site)
print(app_password)
')" || die "the Compose settings are not acceptable (see above)"
  site="$(printf '%s\n' "$settings" | sed -n 1p)"
  APP_DB_PASSWORD="$(printf '%s\n' "$settings" | sed -n 2p)"
  export APP_DB_PASSWORD
  unset cfg settings

  changed=0
  finished=0
  trap on_exit EXIT

  # Keep the running image for rollback, unless it is itself a broken version (a failed deploy that was rolled back
  # leaves the good image running, and a later deploy of a bad build must not replace the good one with it).
  if docker image inspect "$image" >/dev/null 2>&1; then
    health="$(docker compose ps --format '{{.Health}}' app 2>/dev/null || true)"
    if [ "$health" = healthy ] || ! docker image inspect "$image:previous" >/dev/null 2>&1; then
      docker tag "$image" "$image:previous"
    fi
  fi

  changed=1
  docker compose build app
  docker compose up -d --wait --wait-timeout 120 db
  docker compose run --rm migrate
  sh ./db-roles.sh
  docker compose up -d --wait --wait-timeout 120 app
  docker compose up -d --wait --wait-timeout 60 caddy

  # The way a student gets in: DNS, the certificate, Caddy, the app and the database.
  probe "${DEPLOY_PROBE_URL:-https://$site/api/health}"

  finished=1
  record "OK"
  docker compose ps

  # Housekeeping, after success and never fatal: dangling images (matteo-app:previous is tagged, so it stays) and old
  # build cache, so the disk does not fill up.
  docker image prune -f >/dev/null || true
  docker builder prune -f --filter until=168h --keep-storage 4gb >/dev/null || true
  echo "deploy: $commit is running"
}

# Ask the site from outside: HTTP 200 and exactly {"ok":true}, without following a redirect (a 301 to some other page
# is not "healthy").
probe() {
  url="$1"
  body_file="$(mktemp)"
  tries=0
  while :; do
    code="$(curl -sS -m 10 ${DEPLOY_PROBE_CURL_OPTS:-} -o "$body_file" -w '%{http_code}' "$url" || true)"
    if [ "$code" = 200 ] && [ "$(cat "$body_file")" = '{"ok":true}' ]; then
      rm -f "$body_file"
      return 0
    fi
    tries=$((tries + 1))
    if [ "$tries" -ge 12 ]; then
      rm -f "$body_file"
      die "$url did not answer 200 {\"ok\":true} (last status: ${code:-none})"
    fi
    sleep 5
  done
}

record() {
  printf '%s %s commit=%s image=%s\n' "$(date -u +%FT%TZ)" "$1" "${commit:-unknown}" \
    "$(docker image inspect -f '{{.Id}}' "$image" 2>/dev/null || echo none)" >> "$log_file" || true
}

on_exit() {
  status=$?
  trap - EXIT
  [ "${finished:-0}" = 1 ] && return 0
  echo "deploy: FAILED (exit $status)" >&2
  if [ "${changed:-0}" = 1 ] && docker image inspect "$image:previous" >/dev/null 2>&1; then
    echo "deploy: going back to ${rollback_commit}; migrations are not rolled back" >&2
    # The old compose.yml with the old image. It may still want POSTGRES_PASSWORD from .env, so db.env is read too.
    git -C .. reset --hard "$rollback_commit" >&2 || echo "deploy: could not reset the checkout" >&2
    docker tag "$image:previous" "$image"
    if COMPOSE_ENV_FILES=.env,db.env docker compose up -d --no-build --wait --wait-timeout 120 app caddy >&2; then
      echo "deploy: the previous version is running again" >&2
      if probe_ok_after_rollback; then
        echo "deploy: and answers over HTTPS" >&2
      else
        echo "deploy: but https does not answer yet; look at: docker compose logs caddy app" >&2
      fi
    else
      echo "deploy: the previous version did not start either; look at: docker compose logs app" >&2
    fi
  elif [ "${changed:-0}" = 1 ]; then
    echo "deploy: no previous image to go back to; look at: docker compose logs app" >&2
  else
    echo "deploy: stopped before anything was changed" >&2
  fi
  record "FAILED"
  exit 1
}

# After a rollback the old version may not have /api/health, so any answer that is not an error will do.
probe_ok_after_rollback() {
  url="${DEPLOY_PROBE_URL_ROLLBACK:-https://$site/login}"
  n=0
  while [ "$n" -lt 6 ]; do
    curl -sS -m 10 ${DEPLOY_PROBE_CURL_OPTS:-} -o /dev/null "$url" 2>/dev/null && return 0
    n=$((n + 1))
    sleep 5
  done
  return 1
}

main "$@"
exit $?
