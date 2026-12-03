#!/bin/sh
# Create or update the database roles from deploy/db-roles.sql: matteo_app (the app) and matteo_kg (loading knowledge).
# deploy.sh runs it after the migrations; it is safe to run again, and re-grants on every table that exists. Needs
# APP_DB_PASSWORD in deploy/.env (and python3).
# The password goes to psql on stdin, never on a command line, and is never printed.
set -eu
cd "$(dirname "$0")"

# deploy.sh passes APP_DB_PASSWORD from Compose's resolved settings; run on its own, this reads them the same way.
password="${APP_DB_PASSWORD:-}"
if [ -z "$password" ]; then
  password="$(docker compose config --format json | python3 -c '
import json, sys, urllib.parse
print(urllib.parse.urlsplit(json.load(sys.stdin)["services"]["app"]["environment"]["DATABASE_URL"]).password or "")
')" || password=""
fi
[ -n "$password" ] || { echo "APP_DB_PASSWORD is missing in deploy/.env (openssl rand -hex 24)" >&2; exit 1; }
# Safe inside a single-quoted psql value and inside the app's DATABASE_URL.
case "$password" in
  *[!A-Za-z0-9._~-]*) echo "APP_DB_PASSWORD may only contain letters, digits and . _ ~ - (it goes into a URL)" >&2; exit 1 ;;
esac

# The whole input is built in a private temporary file first (so no step's failure is hidden in a pipe), then sent.
umask 077
input="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 1; }
trap 'rm -f "$input"' EXIT
printf "\\\\set app_password '%s'\n" "$password" > "$input" || { echo "could not write the psql input" >&2; exit 1; }
cat db-roles.sql >> "$input" || { echo "could not read db-roles.sql" >&2; exit 1; }
docker compose exec -T db psql -q -U matteo -d matteo -X -v ON_ERROR_STOP=1 -f - < "$input" >/dev/null \
  || { echo "db-roles.sql failed" >&2; exit 1; }
echo "Database roles matteo_app and matteo_kg are up to date."
