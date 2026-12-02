#!/bin/sh
# Export the knowledge graph, the content units and their embeddings from the local database, for the server:
#   sh deploy/export-knowledge.sh            -> deploy/knowledge.sql.gz
# No user data: only the tables `npm run kg:load` fills. Loading it replaces those tables (deploy/load-knowledge.sh).
set -e
cd "$(dirname "$0")/.."
TABLES="kg_goals kg_nodes kg_edges content_units unit_nodes unit_refs unit_embeddings node_embeddings"
ARGS=""
for t in $TABLES; do ARGS="$ARGS -t $t"; done
{
  echo "BEGIN;"
  echo "TRUNCATE $(echo $TABLES | sed 's/ /, /g') CASCADE;"
  docker compose exec -T db pg_dump -U mattelaereren -d mattelaereren --data-only --no-owner --disable-triggers $ARGS
  echo "COMMIT;"
} | gzip -9 > deploy/knowledge.sql.gz
ls -lh deploy/knowledge.sql.gz
