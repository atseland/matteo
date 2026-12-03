#!/bin/sh
# Looks after the off-site restic repository on hermes (deploy/hermes/compose.yml). Install a copy outside the
# checkout and run it from the crontab of the user that runs the compose project:
#   install -m 0700 deploy/hermes/backup-maintenance.sh ~/.local/bin/matteo-backup-maintenance
#   7 * * * *  ~/.local/bin/matteo-backup-maintenance check >>~/.local/state/matteo-backup.log 2>&1
#   30 5 * * 0 ~/.local/bin/matteo-backup-maintenance prune >>~/.local/state/matteo-backup.log 2>&1
#
#   check  If the newest snapshot is younger than 26 hours, send Uptime Kuma's push monitor a heartbeat. Kuma alerts
#          when the heartbeats stop, so a VPS that stops sending, or a broken repository, is noticed.
#   prune  Keep 14 daily, 8 weekly and 12 monthly snapshots, remove the rest, and check a tenth of the data.
#
# Reads from ~/.config/matteo-backup/ (directory 0700): restic-password (the repository password, the same as on the
# VPS) and kuma-push-url (the push monitor's URL from Kuma, http://127.0.0.1:3001/api/push/...).
set -eu

CONFIG="${MATTEO_BACKUP_CONFIG:-$HOME/.config/matteo-backup}"
VOLUME="${MATTEO_BACKUP_VOLUME:-matteo-hermes_restic-data}"
IMAGE=restic/restic:0.18.1
MAX_AGE_HOURS=26

[ -f "$CONFIG/restic-password" ] || { echo "missing $CONFIG/restic-password" >&2; exit 1; }

# restic in a container with the repository volume. The repository lives at /data/matteo in the volume.
restic() {
  docker run --rm -i -v "$VOLUME:/data$RO" -v "$CONFIG/restic-password:/password:ro" \
    "$IMAGE" -r /data/matteo --password-file /password "$@"
}

case "${1:-}" in
  check)
    RO=":ro"
    newest="$(restic snapshots --no-lock --latest 1 --json | python3 -c '
import json, sys
snaps = json.load(sys.stdin)
print(max(s["time"] for s in snaps)[:19] if snaps else "")
')"
    [ -n "$newest" ] || { echo "$(date -u +%FT%TZ) no snapshots" >&2; exit 1; }
    age_hours=$(( ($(date -u +%s) - $(date -u -d "$newest" +%s)) / 3600 ))
    if [ "$age_hours" -lt "$MAX_AGE_HOURS" ]; then
      [ -f "$CONFIG/kuma-push-url" ] || { echo "missing $CONFIG/kuma-push-url" >&2; exit 1; }
      curl -fsS -m 10 -o /dev/null "$(cat "$CONFIG/kuma-push-url")?status=up&msg=newest+snapshot+${age_hours}h+old"
    else
      echo "$(date -u +%FT%TZ) newest snapshot is ${age_hours}h old" >&2
      exit 1
    fi
    ;;
  prune)
    RO=""
    restic forget --host matteo-vps --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune
    restic check --read-data-subset 10%
    echo "$(date -u +%FT%TZ) prune ok"
    ;;
  *)
    echo "usage: $0 check|prune" >&2
    exit 2
    ;;
esac
