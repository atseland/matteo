#!/bin/sh
# Nightly database backup on the server. Kept 14 days in /var/backups/matteo (root only).
#
# This file is the SOURCE of the root-owned script. It must NOT run from the git checkout (whoever can change the
# checkout would then run code as root). Install a copy that root owns, and review diffs before reinstalling:
#   install -o root -g root -m 0700 deploy/backup.sh /usr/local/sbin/matteo-backup
# Cron (root):
#   15 3 * * * /usr/local/sbin/matteo-backup >>/var/log/matteo-backup.log 2>&1
#
# It needs only Docker and the running db container; no repo path, no compose file. The dump is written to a
# temporary file, checked with pg_restore --list, and moved into place atomically. $DIR/last-success is written
# only after a verified dump, so monitoring can alert when it gets old.
#
# Before dumping it requires free space in $DIR of at least max(2 x the previous dump, MATTEO_BACKUP_MIN_FREE_BYTES,
# default 5 GiB). The dump is verified by reading the whole archive with pg_restore (not just its table of contents).
#
# Overrides (for testing; the defaults are production): MATTEO_COMPOSE_PROJECT, MATTEO_DB_SERVICE, MATTEO_DB_USER,
# MATTEO_DB_NAME, MATTEO_BACKUP_DIR, MATTEO_BACKUP_KEEP_DAYS, MATTEO_BACKUP_PREFIX, MATTEO_BACKUP_MIN_FREE_BYTES,
# MATTEO_OFFSITE_ENV, MATTEO_SETTINGS_DIR.
#
# Off-site copy: when $MATTEO_OFFSITE_ENV (default /etc/matteo/offsite.env, root, 0600, with RESTIC_REPOSITORY and
# RESTIC_PASSWORD) exists, the new dump and the server's settings (deploy/.env and deploy/db.env, which hold the
# encryption key the stored AI credentials need) are sent to the restic repository on hermes (deploy/hermes), and
# $DIR/offsite-last-success is updated. If that fails, the local dump stays and the run exits with an error.
set -eu
umask 077

PROJECT=${MATTEO_COMPOSE_PROJECT:-matteo}
SERVICE=${MATTEO_DB_SERVICE:-db}
DB_USER=${MATTEO_DB_USER:-matteo}
DB_NAME=${MATTEO_DB_NAME:-matteo}
DIR=${MATTEO_BACKUP_DIR:-/var/backups/matteo}
KEEP_DAYS=${MATTEO_BACKUP_KEEP_DAYS:-14}
PREFIX=${MATTEO_BACKUP_PREFIX:-matteo}
MIN_FREE=${MATTEO_BACKUP_MIN_FREE_BYTES:-5368709120}
OFFSITE_ENV=${MATTEO_OFFSITE_ENV:-/etc/matteo/offsite.env}
SETTINGS_DIR=${MATTEO_SETTINGS_DIR:-/opt/matteo/deploy}

mkdir -p "$DIR"
chmod 700 "$DIR"

DB=$(docker ps -q \
  --filter "label=com.docker.compose.project=$PROJECT" \
  --filter "label=com.docker.compose.service=$SERVICE")
[ -n "$DB" ] || { echo "$PROJECT db container is not running" >&2; exit 1; }
case "$DB" in
  *[!0-9a-f]*) echo "expected exactly one $PROJECT db container, got: $DB" >&2; exit 1 ;;
esac

# Free space: at least twice the previous dump, and never below the minimum reserve.
NEED=$MIN_FREE
PREV=$(ls -t "$DIR/$PREFIX"-*.dump 2>/dev/null | head -n 1 || true)
if [ -n "$PREV" ]; then
  PREV_BYTES=$(wc -c < "$PREV")
  [ $((PREV_BYTES * 2)) -gt "$NEED" ] && NEED=$((PREV_BYTES * 2))
fi
FREE=$(df -Pk "$DIR" | awk 'NR == 2 { print $4 * 1024 }')
if [ -z "$FREE" ] || [ "$FREE" -lt "$NEED" ]; then
  echo "not enough free space in $DIR: ${FREE:-unknown} bytes free, $NEED needed" >&2
  exit 1
fi

OUT="$DIR/$PREFIX-$(date +%F).dump"
TMP=$(mktemp "$DIR/.$PREFIX.partial.XXXXXX")
trap 'rm -f "$TMP"' EXIT

docker exec "$DB" pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom > "$TMP"
[ -s "$TMP" ] || { echo "pg_dump produced an empty file" >&2; exit 1; }
# Read the whole archive (every data block), not just the table of contents.
docker exec -i "$DB" pg_restore -f /dev/null < "$TMP"

mv -f "$TMP" "$OUT"
trap - EXIT
date -u +%FT%TZ > "$DIR/last-success"
find "$DIR" -name "$PREFIX-*.dump" -mtime +"$KEEP_DAYS" -delete
echo "backup ok: $OUT ($(wc -c < "$OUT") bytes)"

if [ -f "$OFFSITE_ENV" ]; then
  # Host networking, so the container reaches hermes over the server's Tailscale interface.
  docker run --rm --network host --env-file "$OFFSITE_ENV" \
    -v "$DIR:/backups:ro" -v "$SETTINGS_DIR:/settings:ro" \
    restic/restic:0.18.1 backup --quiet --host matteo-vps --tag nightly \
    "/backups/$(basename "$OUT")" /settings/.env /settings/db.env
  date -u +%FT%TZ > "$DIR/offsite-last-success"
  echo "off-site copy ok"
fi
