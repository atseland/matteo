#!/bin/sh
# Build and (re)start Matteo on the server, from the repository checkout this script lives in:
#   sh deploy/deploy.sh
# Pulls main, builds the app image, applies new migrations and restarts the app and Caddy. deploy/.env must exist.
set -e
cd "$(dirname "$0")"
[ -f .env ] || { echo "deploy/.env is missing; see deploy/README.md" >&2; exit 1; }
git -C .. pull --ff-only
docker compose build app
docker compose up -d --wait db
docker compose run --rm --no-deps app npm run -s db:migrate
docker compose up -d app caddy
docker image prune -f >/dev/null
docker compose ps
