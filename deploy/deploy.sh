#!/bin/sh
# Build and (re)start Matteo on the server, from the repository checkout this script lives in. As root:
#   sh deploy/deploy.sh
# Pulls main, builds the app image, applies new migrations, creates the database roles, starts the app, waits for its
# health check and then Caddy, and finally tries https://$SITE_ADDRESS/api/health from the outside. deploy/.env must exist.
#
# Rollback. Before building, the running image is kept as matteo-app:previous (never pruned). If a step fails after the
# build, this script puts that image back and starts the app again. By hand, the same thing:
#   docker tag matteo-app:previous matteo-app && docker compose -f /opt/matteo/deploy/compose.yml up -d app
# Migrations are NOT rolled back. A migration must therefore work for the previous app version as well as the new one:
# add columns and tables first, remove them in a later deploy once nothing reads them.
set -eu

cd "$(dirname "$0")"
env_file="${COMPOSE_ENV_FILES:-.env}"
image="${APP_IMAGE:-matteo-app}"
log_file="${DEPLOY_LOG:-/var/log/matteo-deploy.log}"
lock_file="${DEPLOY_LOCK:-/run/lock/matteo-deploy.lock}"

die() { echo "deploy: $*" >&2; exit 1; }
env_value() { sed -n "s/^$1=//p" "$env_file" | tail -n 1; }

# One deploy at a time; the lock lives outside the checkout and is released when this script exits.
exec 9>"$lock_file"
flock -n 9 || die "another deploy is running"

[ -f "$env_file" ] || die "$env_file is missing; see deploy/README.md"
[ -n "$(env_value APP_DB_PASSWORD)" ] || die "APP_DB_PASSWORD is missing in $env_file (openssl rand -hex 24)"
site="$(env_value SITE_ADDRESS)"
[ -n "$site" ] || die "SITE_ADDRESS is missing in $env_file"

# Whatever is in the checkout ends up in the image and runs as root's deploy: refuse unknown files (a database dump
# among them) and local edits.
[ -z "$(git -C .. status --porcelain)" ] || die "the checkout has untracked or changed files; clean it first:
$(git -C .. status --porcelain)"
[ "${DEPLOY_NO_PULL:-}" = 1 ] || git -C .. pull --ff-only
[ -z "$(git -C .. status --porcelain)" ] || die "the checkout is not clean after pulling"
commit="$(git -C .. rev-parse --short HEAD)"

# Only the proxy may publish ports (Docker publishes past ufw).
docker compose config | awk '
  /^  [a-z_-]+:$/ { service = $1 }
  /^    ports:/ && service != "caddy:" { bad = bad " " service }
  END { if (bad != "") { print "deploy: only caddy may publish ports, found in:" bad > "/dev/stderr"; exit 1 } }'

changed=0
finished=0
record() { printf '%s %s commit=%s image=%s\n' "$(date -u +%FT%TZ)" "$1" "$commit" \
  "$(docker image inspect -f '{{.Id}}' "$image" 2>/dev/null || echo none)" >> "$log_file" || true; }

on_exit() {
  status=$?
  trap - EXIT
  [ "$finished" = 1 ] && return 0
  echo "deploy: FAILED (exit $status)" >&2
  if [ "$changed" = 1 ] && docker image inspect "$image:previous" >/dev/null 2>&1; then
    echo "deploy: putting the previous image back; migrations are not rolled back" >&2
    docker tag "$image:previous" "$image"
    docker compose up -d --no-build --wait --wait-timeout 120 app caddy >&2 \
      && echo "deploy: the previous version is running again" >&2 \
      || echo "deploy: the previous version did not start either; look at: docker compose logs app" >&2
  elif [ "$changed" = 1 ]; then
    echo "deploy: no previous image to go back to; look at: docker compose logs app" >&2
  else
    echo "deploy: stopped before anything was changed" >&2
  fi
  record "FAILED"
  exit 1
}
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

# Neither the database nor the app may be reachable from outside.
for service in db app; do
  published="$(docker inspect -f '{{range $port, $bindings := .NetworkSettings.Ports}}{{if $bindings}}{{$port}} {{end}}{{end}}' \
    "$(docker compose ps -q "$service")")"
  [ -z "$published" ] || die "$service publishes ports ($published)"
done

# The way a student gets in: DNS, the certificate, Caddy, the app and the database.
probe_url="${DEPLOY_PROBE_URL:-https://$site/api/health}"
tries=0
until curl -fsS -m 10 ${DEPLOY_PROBE_CURL_OPTS:-} -o /dev/null "$probe_url"; do
  tries=$((tries + 1))
  [ "$tries" -lt 12 ] || die "$probe_url does not answer"
  sleep 5
done

finished=1
record "OK"
docker compose ps

# Housekeeping, after success and never fatal: dangling images (matteo-app:previous is tagged, so it stays) and old
# build cache, so the disk does not fill up.
docker image prune -f >/dev/null || true
docker builder prune -f --filter until=168h --keep-storage 4gb >/dev/null || true
echo "deploy: $commit is running"
