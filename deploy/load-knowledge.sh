#!/bin/sh
# Replace the knowledge tables on the server with an export from deploy/export-knowledge.sh:
#   sh deploy/load-knowledge.sh deploy/knowledge.sql.gz
# Run it as the database admin role (matteo on the server). Nothing is sent to the database before the checksum
# (knowledge.sql.gz.sha256 next to the file) and gzip -t pass. The SQL runs as one transaction with ON_ERROR_STOP and
# ends with a row-count check per table, so a truncated or wrong file changes nothing. Afterwards a nearest-neighbour
# vector query confirms the embeddings work.
# The file is trusted SQL run with the admin role: only load files you exported yourself.
#
# Overrides (defaults are the production Compose in deploy/):
#   LOAD_PSQL  command that runs psql against the target database, reading SQL on stdin
set -eu

[ $# -eq 1 ] || { echo "usage: sh deploy/load-knowledge.sh <knowledge.sql.gz>" >&2; exit 2; }
case "$1" in /*) FILE=$1 ;; *) FILE=$PWD/$1 ;; esac
[ -f "$FILE" ] || { echo "no such file: $FILE" >&2; exit 1; }
[ -f "$FILE.sha256" ] || { echo "missing checksum file: $FILE.sha256" >&2; exit 1; }

cd "$(dirname "$0")"
PSQL=${LOAD_PSQL:-docker compose exec -T db psql -U matteo -d matteo}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

WANT=$(cut -d' ' -f1 "$FILE.sha256")
GOT=$(sha256 "$FILE")
if [ -z "$WANT" ] || [ "$WANT" != "$GOT" ]; then
  echo "checksum mismatch for $FILE (expected $WANT, got $GOT); nothing was loaded" >&2
  exit 1
fi
gzip -t "$FILE" || { echo "$FILE is not a valid gzip file; nothing was loaded" >&2; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
gzip -dc "$FILE" > "$WORK/knowledge.sql"
grep -q '^COMMIT;$' "$WORK/knowledge.sql" || { echo "no COMMIT in $FILE; nothing was loaded" >&2; exit 1; }

# shellcheck disable=SC2086
$PSQL -q -o /dev/null -v ON_ERROR_STOP=1 < "$WORK/knowledge.sql" || { echo "import failed; the transaction was rolled back" >&2; exit 1; }

# Known vector query: the five nearest neighbours of an existing embedding (same model); the nearest must be itself.
# shellcheck disable=SC2086
$PSQL -q -v ON_ERROR_STOP=1 -tA <<'SQL' > "$WORK/check.txt" || { echo "post-import check failed" >&2; exit 1; }
WITH q AS (SELECT model, embedding FROM unit_embeddings LIMIT 1),
nn AS (
  SELECT e.embedding <=> q.embedding AS dist
  FROM unit_embeddings e, q WHERE e.model = q.model
  ORDER BY e.embedding <=> q.embedding LIMIT 5
)
SELECT 'content units: ' || (SELECT count(*) FROM content_units)
  || E'\nunit embeddings: ' || (SELECT count(*) FROM unit_embeddings)
  || E'\nnode embeddings: ' || (SELECT count(*) FROM node_embeddings)
  || E'\nvector search: ' || count(*) || ' nearest found, best distance ' || coalesce(round(min(dist)::numeric, 6)::text, 'none')
FROM nn;
SQL
cat "$WORK/check.txt"
grep -q '^vector search: [1-9][0-9]* nearest found, best distance 0\.000000$' "$WORK/check.txt" \
  || { echo "vector search check did not behave as expected" >&2; exit 1; }
echo "knowledge import ok"
