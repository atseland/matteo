#!/bin/sh
# Replace the knowledge tables on the server with an export from deploy/export-knowledge.sh:
#   sh deploy/load-knowledge.sh deploy/knowledge.sql.gz
#
# - The gz file is copied once to a private temporary file; the checksum (knowledge.sql.gz.sha256 next to the original)
#   and gzip -t are checked on that copy, and that same copy is what gets decompressed. Nothing reaches the database
#   before these pass.
# - It runs as the narrow role matteo_kg (NOSUPERUSER, no password, over the local socket inside the db container; see
#   deploy/db-roles.sql), which may only SELECT, INSERT and TRUNCATE the eight knowledge tables. Not as the admin role.
# - The SQL is one transaction in one psql session with ON_ERROR_STOP. It ends with a row-count check per table and a
#   nearest-neighbour vector query that RAISE EXCEPTION on failure, so a truncated or wrong file changes nothing.
# - The file is SQL run with that role: only load files you exported yourself. psql meta-commands in it (\! would run a
#   shell in the db container) are rejected before the import, and psql runs it in restricted mode as well.
#
# Overrides (defaults are the production Compose in deploy/):
#   LOAD_DB_USER  database role to run as (default matteo_kg)
#   LOAD_DB_NAME  database name (default matteo)
#   LOAD_PSQL     the whole psql command, reading SQL on stdin (replaces the two above)
set -eu
umask 077

[ $# -eq 1 ] || { echo "usage: sh deploy/load-knowledge.sh <knowledge.sql.gz>" >&2; exit 2; }
case "$1" in /*) FILE=$1 ;; *) FILE=$PWD/$1 ;; esac
[ -f "$FILE" ] || { echo "no such file: $FILE" >&2; exit 1; }
[ -f "$FILE.sha256" ] || { echo "missing checksum file: $FILE.sha256" >&2; exit 1; }

cd "$(dirname "$0")"
DB_USER=${LOAD_DB_USER:-matteo_kg}
DB_NAME=${LOAD_DB_NAME:-matteo}
PSQL=${LOAD_PSQL:-docker compose exec -T db psql -U $DB_USER -d $DB_NAME}

# SHA-256 hex digest of a file; the hash command's exit status is checked and an empty digest is an error.
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    line=$(sha256sum "$1") || return 1
  else
    line=$(shasum -a 256 "$1") || return 1
  fi
  digest=${line%% *}
  case "$digest" in
    "" | *[!0-9a-f]*) echo "bad SHA-256 digest for $1" >&2; return 1 ;;
  esac
  [ ${#digest} -eq 64 ] || { echo "bad SHA-256 digest for $1" >&2; return 1; }
  echo "$digest"
}

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp "$FILE" "$WORK/knowledge.sql.gz"

WANT=$(cut -d' ' -f1 "$FILE.sha256")
case "$WANT" in "" | *[!0-9a-f]*) echo "bad checksum file: $FILE.sha256" >&2; exit 1 ;; esac
GOT=$(sha256 "$WORK/knowledge.sql.gz")
if [ "$WANT" != "$GOT" ]; then
  echo "checksum mismatch for $FILE (expected $WANT, got $GOT); nothing was loaded" >&2
  exit 1
fi
gzip -t "$WORK/knowledge.sql.gz" || { echo "$FILE is not a valid gzip file; nothing was loaded" >&2; exit 1; }
gzip -dc "$WORK/knowledge.sql.gz" > "$WORK/knowledge.sql"
grep -q '^COMMIT;$' "$WORK/knowledge.sql" || { echo "no COMMIT in $FILE; nothing was loaded" >&2; exit 1; }

# psql meta-commands in the archive would run outside the database role (\! runs a shell in the db container). Outside
# COPY blocks (from `COPY ... FROM stdin;` to `\.`, where anything is data) no line may start with a backslash. The
# \restrict and \unrestrict lines of newer pg_dump versions are dropped. Then, as a second wall, the SQL is run in psql's
# restricted mode with a random key the archive cannot know, where meta-commands are refused whatever a parser here
# believes about the file.
awk '
  in_copy { if ($0 == "\\.") in_copy = 0; print; next }
  /^COPY .* FROM stdin;$/ { in_copy = 1; print; next }
  /^\\(un)?restrict [A-Za-z0-9]+$/ { next }
  /^[ \t]*\\/ { printf "line %d starts with a backslash: %s\n", NR, $0 > "/dev/stderr"; bad = 1 }
  { print }
  END { exit (bad || in_copy) }
' "$WORK/knowledge.sql" > "$WORK/checked.sql" \
  || { echo "$FILE has psql meta-commands outside COPY data, or an unterminated COPY block; nothing was loaded" >&2; exit 1; }
KEY=$(LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 32)
[ ${#KEY} -eq 32 ] || { echo "could not make a random key" >&2; exit 1; }
{ printf '\\restrict %s\n' "$KEY"; cat "$WORK/checked.sql"; } > "$WORK/run.sql" || { echo "could not prepare the SQL" >&2; exit 1; }

# shellcheck disable=SC2086
$PSQL -q -o /dev/null -v ON_ERROR_STOP=1 < "$WORK/run.sql" || { echo "import failed; the transaction was rolled back" >&2; exit 1; }

# Summary only: the checks that decide success ran inside the transaction.
# shellcheck disable=SC2086
$PSQL -q -tA -v ON_ERROR_STOP=1 -c "SELECT 'content units: ' || (SELECT count(*) FROM content_units) || E'\nunit embeddings: ' || (SELECT count(*) FROM unit_embeddings) || E'\nnode embeddings: ' || (SELECT count(*) FROM node_embeddings)" || { echo "could not read back counts" >&2; exit 1; }
echo "knowledge import ok (row counts and vector search verified in the import transaction)"
