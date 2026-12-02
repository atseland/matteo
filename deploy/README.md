# Running Matteo on a server

Matteo runs as three containers from [`compose.yml`](compose.yml): the app, Postgres with pgvector, and Caddy, which
gets a certificate from Let's Encrypt and is the only one with open ports (80 and 443). The demo is hosted on a
Hostinger VPS (Ubuntu with Docker) in `/opt/matteo`, a checkout of this repository.

## Settings: `deploy/.env`

Root-only (`chmod 600`), never committed. Secrets are generated on the server with `openssl rand`.

| Variable | |
|---|---|
| `SITE_ADDRESS` | The host name Caddy serves and gets a certificate for |
| `BETTER_AUTH_URL` | `https://` + the same host name |
| `POSTGRES_PASSWORD` | `openssl rand -hex 24` |
| `BETTER_AUTH_SECRET`, `CREDENTIALS_ENCRYPTION_KEY` | `openssl rand -base64 32` each. Losing the encryption key makes the students' stored AI credentials unreadable. |
| `OPPER_API_KEY` | The server's Opper key, for embeddings and the demo tutor |
| `TUTOR_DEMO`, `TUTOR_DEMO_DAILY_LIMIT`, `TUTOR_DEMO_TOTAL_DAILY_LIMIT` | The demo tutor for students without an AI account: on, answers per student per day, answers for everyone per day |
| `SMTP_URL`, `MAIL_FROM` | Outgoing e-mail for password reset. Without `SMTP_URL`, resetting a password doesn't work. |

## Deploying

```sh
sh deploy/deploy.sh      # on the server: pull main, build, migrate, restart
```

The first time, load the knowledge graph and the content, exported from a machine where `npm run kg:load` has run (so
the server needs neither NDLA's files nor new embeddings):

```sh
sh deploy/export-knowledge.sh                                   # locally: deploy/knowledge.sql.gz
scp deploy/knowledge.sql.gz vps:/opt/matteo/deploy/
ssh vps 'sh /opt/matteo/deploy/load-knowledge.sh /opt/matteo/deploy/knowledge.sql.gz'
```

Run the same after changing the ontology or the content. It replaces only the knowledge tables, never user data.

## Backups

`backup.sh` dumps the database nightly from root's crontab to `/opt/matteo/backups`, kept for 14 days; Hostinger also
backs up the whole VPS weekly. Restore with `pg_restore --clean -U matteo -d matteo` inside the `db` container.

## Moving to a domain

Point the domain's A and AAAA records at the VPS, set `SITE_ADDRESS` and `BETTER_AUTH_URL` in `deploy/.env`, and run
`docker compose -f deploy/compose.yml up -d` so the app and Caddy pick them up. Caddy gets the new certificate itself.
