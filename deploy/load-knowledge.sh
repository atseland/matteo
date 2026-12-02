#!/bin/sh
# Replace the knowledge tables on the server with an export from deploy/export-knowledge.sh:
#   sh deploy/load-knowledge.sh deploy/knowledge.sql.gz
set -e
cd "$(dirname "$0")"
gunzip -c "$(cd "$OLDPWD" && realpath "$1")" | docker compose exec -T db psql -q -v ON_ERROR_STOP=1 -U matteo -d matteo
docker compose exec -T db psql -U matteo -d matteo -tAc \
  "select 'content units: ' || count(*) from content_units union all select 'embeddings: ' || count(*) from unit_embeddings"
