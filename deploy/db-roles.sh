#!/bin/sh
# Create or update the database roles from deploy/db-roles.sql: matteo_app (the app) and matteo_kg (loading knowledge).
# deploy.sh runs it after the migrations; it is safe to run again, and re-grants on every table that exists. Needs
# APP_DB_PASSWORD in deploy/.env.
# The password goes to psql on stdin, never on a command line, and is never printed.
set -eu
cd "$(dirname "$0")"

env_file="${COMPOSE_ENV_FILES:-.env}"
password="${APP_DB_PASSWORD:-}"
if [ -z "$password" ] && [ -f "$env_file" ]; then
  password="$(sed -n 's/^APP_DB_PASSWORD=//p' "$env_file" | tail -n 1)"
fi
[ -n "$password" ] || { echo "APP_DB_PASSWORD is missing in deploy/.env (openssl rand -hex 24)" >&2; exit 1; }
# Safe inside a single-quoted psql value and inside the app's DATABASE_URL.
case "$password" in
  *[!A-Za-z0-9._~-]*) echo "APP_DB_PASSWORD may only contain letters, digits and . _ ~ - (it goes into a URL)" >&2; exit 1 ;;
esac

{
  printf "\\\\set app_password '%s'\n" "$password"
  cat db-roles.sql
} | docker compose exec -T db psql -q -U matteo -d matteo -X -v ON_ERROR_STOP=1 -f - >/dev/null
echo "Database roles matteo_app and matteo_kg are up to date."
