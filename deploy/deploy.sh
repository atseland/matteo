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
# Rollback. After a successful deploy the commit and the image ID (sha256, which never changes, unlike a tag) are
# written to /var/lib/matteo/deployed, outside the checkout. If a later deploy fails after the build, this script resets
# the checkout to that commit (so compose.yml and the image belong together), tags that image as matteo-app, starts
# the app and Caddy again and asks HTTPS. The recorded image is also kept as matteo-app:previous, which is never pruned.
# By hand:
#   cd /opt/matteo && git reset --hard <commit> && docker tag <image-id> matteo-app && docker compose -f deploy/compose.yml up -d app
# Without that file (the first rollout to a new compose.yml) the commit the running version came from must be given,
# also when the checkout was already pulled: DEPLOY_ROLLBACK_COMMIT=<sha> sh deploy/deploy.sh. The running image is then
# the one to go back to. With neither, this script refuses to start, since a rollback to the freshly pulled HEAD is none.
# Migrations are NOT rolled back. A migration must therefore work for the previous app version as well as the new one:
# add columns and tables first, remove them in a later deploy once nothing reads them.
set -eu

cd "$(dirname "$0")"
image="${APP_IMAGE:-matteo-app}"
log_file="${DEPLOY_LOG:-/var/log/matteo-deploy.log}"
lock_file="${DEPLOY_LOCK:-/run/lock/matteo-deploy.lock}"
state_file="${DEPLOY_STATE:-/var/lib/matteo/deployed}"

die() { echo "deploy: $*" >&2; exit 1; }

# A settings file must be mode 0600 (or 0400) and ours. Read from `ls -ln`, which is the same on Linux and macOS, and
# closed on failure: if ls does not answer, the answer is no.
private_file() {
  listing="$(ls -ln "$1" 2>/dev/null)" || return 1
  # shellcheck disable=SC2086
  set -- $listing
  # macOS marks extended attributes with a trailing @; a trailing + (an ACL on Linux) is not accepted.
  case "$1" in -rw-------|-r--------|-rw-------@|-r--------@) ;; *) return 1 ;; esac
  [ "$3" = "$(id -u)" ]
}

# Everything below is inside main(), so that the whole script is read before `git pull` replaces this very file.
main() {
  # One deploy at a time; the lock lives outside the checkout and is released when this script exits.
  # deploy/cd.sh takes this lock itself before it moves the checkout, and says so with DEPLOY_LOCK_HELD=1.
  if [ "${DEPLOY_LOCK_HELD:-}" != 1 ]; then
    exec 9>"$lock_file"
    flock -n 9 || die "another deploy is running"
  fi

  command -v python3 >/dev/null || die "python3 is needed to read the resolved Compose settings"
  for f in .env db.env; do
    [ -f "$f" ] || die "deploy/$f is missing (.env: the app's settings; db.env: POSTGRES_PASSWORD and PGPASSWORD, the same value, moved out of .env)"
    private_file "$f" || die "deploy/$f must be owned by you and mode 600 (chmod 600 deploy/$f)"
  done

  # What to go back to if this deploy fails: the state recorded by the last good deploy, or, the first time, the commit
  # the running version came from (given by the operator) with the image that is running now.
  rollback_commit=""
  rollback_image=""
  if [ -f "$state_file" ]; then
    rollback_commit="$(sed -n 's/^commit=//p' "$state_file")"
    rollback_image="$(sed -n 's/^image=//p' "$state_file")"
    docker image inspect "$rollback_image" >/dev/null 2>&1 || die "$state_file names the image $rollback_image, which does not exist here; fix or remove the file"
  elif [ -n "${DEPLOY_ROLLBACK_COMMIT:-}" ]; then
    rollback_commit="$DEPLOY_ROLLBACK_COMMIT"
    rollback_image="$(docker image inspect -f '{{.Id}}' "$image" 2>/dev/null || true)"
    [ -n "$rollback_image" ] || echo "deploy: no running image to keep, so a failure cannot be rolled back to one" >&2
  else
    die "there is no record of what is running ($state_file) and DEPLOY_ROLLBACK_COMMIT is not set. Set it to the commit the running version was built from (git rev-parse HEAD before pulling), so that a failed deploy has something to go back to."
  fi
  case "$rollback_commit" in
    ""|*[!0-9a-f]*) die "the rollback commit '$rollback_commit' is not a commit hash" ;;
  esac
  git -C .. cat-file -e "$rollback_commit^{commit}" 2>/dev/null || die "the rollback commit $rollback_commit is unknown to this checkout"

  # Whatever is in the checkout ends up in the image and is run by root: refuse unknown files (a database dump among
  # them) and local edits.
  [ -z "$(git -C .. status --porcelain)" ] || die "the checkout has untracked or changed files; clean it first:
$(git -C .. status --porcelain)"
  [ "${DEPLOY_NO_PULL:-}" = 1 ] || git -C .. pull --ff-only
  [ -z "$(git -C .. status --porcelain)" ] || die "the checkout is not clean after pulling"
  commit="$(git -C .. rev-parse HEAD)"

  # Compose's own resolved settings: what the containers will actually get. Checked after the pull (the new compose.yml
  # is what will run) and before anything is touched.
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

  # The new Caddyfile must be valid before anything is started or stopped for it (a one-off container, same image).
  docker compose run --rm --no-deps -T caddy caddy validate --config /etc/caddy/Caddyfile >/dev/null \
    || die "the new Caddyfile does not validate (run: docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile)"

  changed=0
  finished=0
  trap on_exit EXIT
  # Ctrl-C or a stop from systemd ends in the same rollback (dash runs the EXIT trap only on a normal exit).
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP

  # Keep the image to go back to under a tag, so no prune can take it: the recorded one, or the running one.
  if [ -n "$rollback_image" ]; then
    docker tag "$rollback_image" "$image:previous"
  fi

  changed=1
  docker compose build app
  docker compose up -d --wait --wait-timeout 120 db
  docker compose run --rm migrate
  sh ./db-roles.sh
  docker compose up -d --wait --wait-timeout 120 app
  start_caddy docker compose

  # The way a student gets in: DNS, the certificate, Caddy, the app and the database.
  probe "${DEPLOY_PROBE_URL:-https://$site/api/health}" 12 ""

  # The state a rollback goes back to. Written only now that the site answers.
  mkdir -p "$(dirname "$state_file")" && chmod 700 "$(dirname "$state_file")"
  (
    umask 077
    printf 'commit=%s\nimage=%s\n' "$commit" "$(docker image inspect -f '{{.Id}}' "$image")" > "$state_file.new"
    mv -f "$state_file.new" "$state_file"
  ) || die "could not record the deployed state in $state_file"
  finished=1
  record "OK"
  docker compose ps

  # Housekeeping, after success and never fatal: dangling images (matteo-app:previous is tagged, so it stays) and old
  # build cache, so the disk does not fill up.
  docker image prune -f >/dev/null || true
  docker builder prune -f --filter until=168h --keep-storage 4gb >/dev/null || true
  echo "deploy: $commit is running"
}

# Start Caddy; recreate it when the Caddyfile on disk is not what the running container has. Git replaces a file with a
# new one, and a bind-mounted single file can then keep showing the old content, so the content is compared (and the
# container recreated on a difference), not assumed. The arguments are the docker compose command to use.
start_caddy() {
  if "$@" exec -T caddy cat /etc/caddy/Caddyfile 2>/dev/null | cmp -s - Caddyfile; then
    "$@" up -d --wait --wait-timeout 60 caddy
  else
    "$@" up -d --force-recreate --wait --wait-timeout 60 caddy
  fi
}

# One look at the site from outside: sets code and body (code is empty if nothing answered).
fetch() {
  body_file="$(mktemp)"
  code="$(curl -sS -m 10 ${DEPLOY_PROBE_CURL_OPTS:-} -o "$body_file" -w '%{http_code}' "$1" 2>/dev/null || true)"
  body="$(cat "$body_file")"
  rm -f "$body_file"
}

# The site must answer 200 and exactly {"ok":true}, and a redirect is not followed or accepted. With a fallback URL
# (rollback to a version that may not have /api/health yet) a 404 from the health URL lets a 200 from the fallback do.
# Arguments: health URL, tries, fallback URL.
probe() {
  tries=0
  while :; do
    fetch "$1"
    if [ "$code" = 200 ] && [ "$body" = '{"ok":true}' ]; then return 0; fi
    if [ "$code" = 404 ] && [ -n "$3" ]; then
      fetch "$3"
      [ "$code" = 200 ] && return 0
    fi
    tries=$((tries + 1))
    if [ "$tries" -ge "$2" ]; then
      echo "deploy: $1 did not answer 200 {\"ok\":true} (last status: ${code:-none})" >&2
      return 1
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
  # Interrupted after the new state was recorded: the deploy had succeeded, so there is nothing to roll back.
  if [ -n "${commit:-}" ] && [ -f "$state_file" ] && grep -qx "commit=$commit" "$state_file"; then return 0; fi
  echo "deploy: FAILED (exit $status)" >&2
  if [ "${changed:-0}" = 1 ] && [ -n "$rollback_image" ]; then
    echo "deploy: going back to $rollback_commit; migrations are not rolled back" >&2
    # The old compose.yml with the old image. It may still want POSTGRES_PASSWORD from .env, so db.env is read too.
    old="env COMPOSE_ENV_FILES=.env,db.env docker compose"
    git -C .. reset --hard "$rollback_commit" >&2 || echo "deploy: could not reset the checkout" >&2
    docker tag "$rollback_image" "$image"
    # shellcheck disable=SC2086
    if $old up -d --no-build --wait --wait-timeout 120 app >&2 && start_caddy $old >&2; then
      echo "deploy: the previous version is running again" >&2
      # The old version may have no /api/health (the first rollout to this compose.yml): then /login answering will do.
      if probe "${DEPLOY_PROBE_URL_ROLLBACK:-https://$site/api/health}" 6 "${DEPLOY_PROBE_FALLBACK_ROLLBACK:-https://$site/login}" >&2; then
        echo "deploy: and answers over HTTPS" >&2
      else
        echo "deploy: but https does not answer; look at: docker compose logs caddy app" >&2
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

main "$@"
exit $?
