#!/bin/sh
# Nightly database backup on the server, kept for 14 days in /opt/matteo/backups (root only). From cron:
#   15 3 * * * sh /opt/matteo/deploy/backup.sh
set -e
cd "$(dirname "$0")"
DIR=/opt/matteo/backups
mkdir -p "$DIR" && chmod 700 "$DIR"
docker compose exec -T db pg_dump -U matteo -d matteo --format=custom > "$DIR/matteo-$(date +%F).dump"
find "$DIR" -name 'matteo-*.dump' -mtime +14 -delete
