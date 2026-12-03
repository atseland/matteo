#!/bin/sh
# Export the knowledge graph, the content units and their embeddings from the local development database, for the
# server:
#   sh deploy/export-knowledge.sh
# writes deploy/knowledge.sql.gz and deploy/knowledge.sql.gz.sha256. No user data: only the tables
# `npm run kg:load` fills. Loading it replaces those tables (deploy/load-knowledge.sh).
#
# The SQL is one transaction. Right before COMMIT it checks the row count of every table against the number of rows
# exported, so a truncated or wrong file rolls the whole import back. Every step goes through a temporary file and
# is checked (POSIX sh has no pipefail, so there are no pipes that could hide a failing pg_dump).
#
# Overrides (defaults are the local development Compose):
#   EXPORT_DUMP_CMD  command that runs pg_dump against the source database
set -eu
cd "$(dirname "$0")/.."

TABLES="kg_goals kg_nodes kg_edges content_units unit_nodes unit_refs unit_embeddings node_embeddings"
DUMP_CMD=${EXPORT_DUMP_CMD:-docker compose exec -T db pg_dump -U mattelaereren -d mattelaereren}
OUT=deploy/knowledge.sql.gz

WORK=$(mktemp -d deploy/.export.XXXXXX)
trap 'rm -rf "$WORK"' EXIT

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

ARGS=""
for t in $TABLES; do ARGS="$ARGS -t public.$t"; done

# 1. Data only. Foreign keys among these tables are respected by pg_dump's table order, so triggers stay enabled and
#    the import also checks foreign keys.
# shellcheck disable=SC2086
$DUMP_CMD --data-only --no-owner $ARGS > "$WORK/data.sql"

# 2. Rows per table, counted in the dump itself (COPY blocks have one line per row).
awk -v tables="$TABLES" '
  BEGIN { n = split(tables, t, " "); for (i = 1; i <= n; i++) count[t[i]] = 0 }
  /^COPY / { name = $2; sub(/^public\./, "", name); in_copy = 1; next }
  /^\\\.$/ { in_copy = 0; next }
  in_copy { count[name]++ }
  END { for (i = 1; i <= n; i++) print t[i], count[t[i]] }
' "$WORK/data.sql" > "$WORK/counts.txt"

if [ "$(wc -l < "$WORK/counts.txt")" -ne "$(echo "$TABLES" | wc -w)" ]; then
  echo "could not count rows for every table" >&2
  exit 1
fi
if ! grep -q '^unit_embeddings [1-9]' "$WORK/counts.txt" || ! grep -q '^content_units [1-9]' "$WORK/counts.txt"; then
  echo "the dump has no content units or embeddings; is the source database loaded (npm run kg:load)?" >&2
  cat "$WORK/counts.txt" >&2
  exit 1
fi

# 3. BEGIN, TRUNCATE (no CASCADE: if a table outside this list ever references these, the import must fail rather than
#    delete user data), the data, the count check, COMMIT.
{
  echo "BEGIN;"
  echo "TRUNCATE $(echo "$TABLES" | sed 's/ /, /g');"
  cat "$WORK/data.sql"
  echo "DO \$check\$"
  echo "DECLARE got bigint;"
  echo "BEGIN"
  while read -r table rows; do
    echo "  SELECT count(*) INTO got FROM public.$table;"
    echo "  IF got <> $rows THEN RAISE EXCEPTION 'knowledge import: $table has % rows, expected $rows', got; END IF;"
  done < "$WORK/counts.txt"
  echo "END"
  echo "\$check\$;"
  echo "COMMIT;"
} > "$WORK/knowledge.sql"

# 4. Compress, test, checksum, then move into place.
gzip -9 -c "$WORK/knowledge.sql" > "$WORK/knowledge.sql.gz"
gzip -t "$WORK/knowledge.sql.gz"
echo "$(sha256 "$WORK/knowledge.sql.gz")  knowledge.sql.gz" > "$WORK/knowledge.sql.gz.sha256"
mv -f "$WORK/knowledge.sql.gz" "$OUT"
mv -f "$WORK/knowledge.sql.gz.sha256" "$OUT.sha256"

cat "$WORK/counts.txt"
ls -lh "$OUT"
cat "$OUT.sha256"
