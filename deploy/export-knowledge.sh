#!/bin/sh
# Export the knowledge graph, the content units and their embeddings from the local development database, for the
# server:
#   sh deploy/export-knowledge.sh
# writes deploy/knowledge.sql.gz and deploy/knowledge.sql.gz.sha256. No user data: only the tables
# `npm run kg:load` fills. Loading it replaces those tables (deploy/load-knowledge.sh).
#
# The SQL is one transaction. Right before COMMIT it checks the row count of every table against the number of rows
# exported, and runs a nearest-neighbour vector query that must find an embedding's own nearest neighbour. A truncated
# or wrong file therefore rolls the whole import back. Every step goes through a temporary file and is checked (POSIX
# sh has no pipefail, so there are no pipes that could hide a failing pg_dump).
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

# SHA-256 hex digest of a file. The hash command's own exit status is checked (no pipe), and an empty or malformed
# digest is an error.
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

ARGS=""
for t in $TABLES; do ARGS="$ARGS -t public.$t"; done

# 1. Data only. Foreign keys among these tables are respected by pg_dump's table order, so triggers stay enabled and
#    the import also checks foreign keys. --strict-names fails if a table does not exist.
# shellcheck disable=SC2086
$DUMP_CMD --data-only --no-owner --strict-names $ARGS > "$WORK/data.sql"

# 2. Rows per table, counted in the dump itself (COPY blocks have one line per row). Every table must have exactly one
#    complete COPY block, empty tables too.
awk -v tables="$TABLES" '
  BEGIN {
    n = split(tables, t, " ")
    for (i = 1; i <= n; i++) { rows[t[i]] = 0; opened[t[i]] = 0; closed[t[i]] = 0 }
  }
  /^COPY / {
    if (in_copy) bad = 1
    name = $2; sub(/^public\./, "", name)
    if (!(name in rows)) bad = 1
    opened[name]++; in_copy = 1; next
  }
  /^\\\.$/ { if (!in_copy) bad = 1; closed[name]++; in_copy = 0; next }
  in_copy { rows[name]++ }
  END {
    if (in_copy) bad = 1
    for (i = 1; i <= n; i++) {
      if (opened[t[i]] != 1 || closed[t[i]] != 1) {
        print "table " t[i] ": " opened[t[i]] " COPY blocks, " closed[t[i]] " complete" > "/dev/stderr"
        bad = 1
      }
      print t[i], rows[t[i]]
    }
    exit bad
  }
' "$WORK/data.sql" > "$WORK/counts.txt" || { echo "the dump does not have exactly one complete COPY block per table" >&2; exit 1; }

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
#    delete user data), the data, the checks, COMMIT.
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
  # Known vector query inside the transaction: an existing embedding must be its own nearest neighbour.
  # pg_dump empties search_path, so set it for the operator lookup; SET LOCAL ends with the transaction.
  echo "SET LOCAL search_path = public, pg_catalog;"
  echo "DO \$vector\$"
  echo "DECLARE n int; best double precision;"
  echo "BEGIN"
  echo "  SELECT count(*), min(dist) INTO n, best FROM ("
  echo "    SELECT e.embedding <=> q.embedding AS dist"
  echo "    FROM public.unit_embeddings e, (SELECT model, embedding FROM public.unit_embeddings LIMIT 1) q"
  echo "    WHERE e.model = q.model ORDER BY e.embedding <=> q.embedding LIMIT 5) nn;"
  echo "  IF n = 0 OR best IS NULL OR best > 0.000001 THEN"
  echo "    RAISE EXCEPTION 'knowledge import: vector search failed (% found, best distance %)', n, best;"
  echo "  END IF;"
  echo "END"
  echo "\$vector\$;"
  echo "COMMIT;"
} > "$WORK/knowledge.sql"

# 4. Compress, test, checksum, then move into place.
gzip -9 -c "$WORK/knowledge.sql" > "$WORK/knowledge.sql.gz"
gzip -t "$WORK/knowledge.sql.gz"
DIGEST=$(sha256 "$WORK/knowledge.sql.gz")
echo "$DIGEST  knowledge.sql.gz" > "$WORK/knowledge.sql.gz.sha256"
mv -f "$WORK/knowledge.sql.gz" "$OUT"
mv -f "$WORK/knowledge.sql.gz.sha256" "$OUT.sha256"

cat "$WORK/counts.txt"
ls -lh "$OUT"
cat "$OUT.sha256"
