# Running Matteo on a server

Matteo runs live at **<https://matteo.lektorseland.no>**, on a Hostinger VPS (Ubuntu 24.04, 2 vCPU, 8 GB, Docker) in
`/opt/matteo`, a checkout of this repository. Three containers from [`compose.yml`](compose.yml):

| Service | Image | Networks | Notes |
|---|---|---|---|
| `caddy` | `caddy` (pinned) | `frontend` | The only one with published ports (80, 443). HTTPS from Let's Encrypt, HSTS, body-size limits, access log without cookies, tokens or query strings |
| `app` | built from [`Dockerfile`](../Dockerfile) | `frontend`, `backend` | Runs as `node` with a read-only root filesystem, no capabilities, and memory/CPU/process limits. Healthcheck: `/api/health` |
| `db` | `pgvector/pgvector` (pinned, PG 18) | `backend` (internal, no route out) | Volume `db-data` |

Docker publishes ports past ufw, so `db` and `app` must never get a `ports:` entry; `deploy.sh` refuses to deploy if
they do. Root logs in only over Tailscale (ufw allows SSH on `tailscale0` only).

## Settings

Two root-only files (`chmod 600`), never committed. Secrets are generated on the server with `openssl rand` and never
printed.

**`deploy/db.env`**, only for `db` and the `migrate` tool:

| Variable | |
|---|---|
| `POSTGRES_PASSWORD`, `PGPASSWORD` | The same value: the password of `matteo`, the database owner (superuser). Never given to the app |

**`deploy/.env`**, the app's settings (the app gets the whole file) and the values Compose fills in:

| Variable | |
|---|---|
| `SITE_ADDRESS` | The host name Caddy serves and gets a certificate for: `matteo.lektorseland.no` |
| `BETTER_AUTH_URL` | `https://` + the same host name |
| `APP_DB_PASSWORD` | Password of `matteo_app`, the app's own database role. `openssl rand -hex 24` (letters and digits only; it goes into a URL) |
| `BETTER_AUTH_SECRET`, `CREDENTIALS_ENCRYPTION_KEY` | `openssl rand -base64 32` each. Losing the encryption key makes the students' stored AI credentials unreadable; keep a copy outside the server, separate from the backups |
| `OPPER_API_KEY` | The server's Opper key, for embeddings and the demo tutor |
| `TUTOR_DEMO` | `1` turns on the demo tutor for students without an AI account |
| `SMTP_URL`, `MAIL_FROM` | Outgoing e-mail, through the mailbox `matteo@lektorseland.no` at one.com: `smtps://<address>:<password>@send.one.com:465`, both URL-encoded, and `MAIL_FROM` the same address. Without `SMTP_URL` no mail is sent (password reset and e-mail confirmation don't work) |

Optional limits, with their defaults. An invalid number stops the app at start instead of switching the limit off.

| Variable | Default | |
|---|---|---|
| `TUTOR_DEMO_DAILY_LIMIT`, `TUTOR_DEMO_TOTAL_DAILY_LIMIT` | 40, 400 | Demo answers per student per day, and for everyone per day |
| `TUTOR_DEMO_MAX_ROUNDS`, `TUTOR_DEMO_MAX_OUTPUT_TOKENS`, `TUTOR_DEMO_MAX_COST_MICRO_USD` | 4, 6000, 60000 | Ceiling per demo answer (60000 = USD 0.06) |
| `TUTOR_MAX_ROUNDS`, `TUTOR_MAX_OUTPUT_TOKENS` | 8, 16000 | Ceiling per answer on the student's own model |
| `OPPER_SUPPORT_DAILY_LIMIT` | 3000 | Paid embedding/rerank calls per day for everyone; after that, search falls back to text search |
| `TUTOR_ANSWER_TIMEOUT_MS` | 240000 | Deadline for one answer, from the moment it is admitted |
| `TUTOR_MAX_ACTIVE_ANSWERS`, `TUTOR_MAX_ACTIVE_ANSWERS_PER_USER` | 8, 2 | Answers being written at once |
| `CHAT_RATE_LIMIT`, `IMAGE_RATE_LIMIT` | 60, 20 | Messages and image uploads per student per hour |
| `IMAGE_USER_QUOTA_MB`, `IMAGE_TOTAL_QUOTA_MB` | 200, 4000 | Stored images per student and in all. Fourteen nightly dumps of the images share the disk |
| `IMAGE_MIN_FREE_DISK_MB`, `IMAGE_MAX_CONCURRENT_UPLOADS` | 5120, 2 | Uploads stop below this much free disk; uploads processed at once |
| `CAS_MAX_QUEUE` | 8 | Giac calls waiting or running; more are turned away at once |
| `SIGNUP_DAILY_LIMIT` | 200 | New accounts per day |
| `REQUIRE_EMAIL_VERIFICATION` | off | `1` requires a confirmed e-mail address. Needs working SMTP. On in production |
| `CSP_MODE` | `enforce` | `report-only` sends the Content-Security-Policy as a report only; reports are logged by `/api/csp-report` |
| `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS`, `CREDENTIALS_FORMAT` | none, `v1` | Changing the encryption key, below |
| `DATABASE_POOL_MAX` | 10 | Database connections per app process |

## Database roles

| Role | Used by | Rights |
|---|---|---|
| `matteo` | migrations (`migrate`), backups | Owner and superuser. Its password is only in `db.env` |
| `matteo_app` | the app | No superuser, no `CREATE`. Reads and writes the user tables; only reads the knowledge tables and `schema_migrations` |
| `matteo_kg` | `load-knowledge.sh` | Reads, inserts and truncates the eight knowledge tables, nothing else. No password: it can only log in on the socket inside the `db` container |

[`db-roles.sh`](db-roles.sh) ([`db-roles.sql`](db-roles.sql)) creates and updates them; `deploy.sh` runs it after the
migrations, so a new table from a migration is writable by the app without changes here. CI runs the tests as
`matteo_app` to show the app needs nothing more.

## Deploying

```sh
sh deploy/deploy.sh      # on the server, as root
```

It locks against a second deploy, refuses an unclean checkout (an untracked file could end up in the image), pulls
`main`, checks that only Caddy publishes ports, validates the Caddyfile, builds the image, runs the migrations as
`matteo`, updates the roles, starts the app and waits for `/api/health`, starts Caddy (recreated when the Caddyfile
changed), and finally requires
`{"ok":true}` from `https://$SITE_ADDRESS/api/health`. The deployed commit and image ID are recorded in
`/var/lib/matteo/deployed`, and each run is logged to `/var/log/matteo-deploy.log`.

If any step after the build fails, it rolls back by itself: the checkout goes back to the recorded commit, the
recorded image is started again, and the HTTPS check is repeated. Migrations are not rolled back, so **a migration
must work with the previous version of the app still running** (add columns and tables; drop them in a later release).

Without `/var/lib/matteo/deployed` (a new server, or the first deploy with this script) it needs to be told which
commit the running version came from, and refuses to start otherwise: note `git rev-parse HEAD` before pulling, then
`DEPLOY_ROLLBACK_COMMIT=<sha> sh deploy/deploy.sh`. It needs `python3` on the server (Ubuntu has it).

Rolling back by hand: `docker tag <image id from /var/lib/matteo/deployed> matteo-app`, `git reset --hard <commit>`,
then `docker compose -f deploy/compose.yml up -d app caddy`. The recorded image is also tagged `matteo-app:previous`.

Deploying builds the image from the checkout as root, so whoever can push to `main` can change what runs on the
server. Building in CI and deploying an image by digest would remove that; it is not set up.

## Knowledge graph and content

The server never runs `npm run kg:load`; it gets the knowledge tables as an export from a machine where it has run:

```sh
sh deploy/export-knowledge.sh       # locally: deploy/knowledge.sql.gz and deploy/knowledge.sql.gz.sha256
scp deploy/knowledge.sql.gz deploy/knowledge.sql.gz.sha256 vps:/opt/matteo/deploy/
ssh vps 'sh /opt/matteo/deploy/load-knowledge.sh /opt/matteo/deploy/knowledge.sql.gz'
```

The export holds only the knowledge tables, with a check of each table's row count and a vector search inside the
transaction. The import checks the checksum and the gzip, refuses psql commands outside the data, runs as
`matteo_kg`, and either replaces all the knowledge tables or nothing. Load only exports you made yourself. Remove the
two files from the checkout afterwards, or `deploy.sh` will refuse the unclean checkout.

## Backups

A root cron job runs [`backup.sh`](backup.sh) at 03:15, installed outside the checkout so a change in the repository
never runs as root by itself:

```sh
install -o root -g root -m 0700 deploy/backup.sh /usr/local/sbin/matteo-backup   # after reviewing the diff
# crontab -l (root):
15 3 * * * /usr/local/sbin/matteo-backup >>/var/log/matteo-backup.log 2>&1
```

It writes `/var/backups/matteo/matteo-YYYY-MM-DD.dump` (0600, kept 14 days), checks free space first, reads the whole
archive back before keeping it, and only then updates `/var/backups/matteo/last-success`. Unused student images older
than a day are cleaned up by the app itself; `docker exec matteo-app-1 npm run -s images:cleanup` does the same by hand.

Hostinger also backs up the whole VPS weekly. **There is no copy outside the VPS yet**; until there is, losing the
VPS or the Hostinger account loses the data.

**Restoring** (tested 3 December 2026: the newest dump restored into an empty, isolated container in 7 seconds with
the same row counts as production). Restore into an empty database, never over the live one:

```sh
docker run -d --rm --name restore-test --network none -e POSTGRES_USER=matteo -e POSTGRES_DB=matteo \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" pgvector/pgvector:0.8.7-pg18-bookworm
docker exec -i restore-test pg_restore --exit-on-error -U matteo -d matteo < /var/backups/matteo/matteo-DATE.dump
docker exec restore-test psql -U matteo -d matteo -c 'select count(*) from "user"'   # compare with production
docker stop restore-test
```

To bring a lost server back: a new VPS with Docker, this checkout, `deploy/.env` and `deploy/db.env` with the **same**
`CREDENTIALS_ENCRYPTION_KEY` (without it the students must reconnect their AI accounts), `docker compose up -d db`,
restore the dump into it as above, then `sh deploy/deploy.sh`.

## Changing the credentials encryption key

1. Take a backup. Keep the old key as long as any backup needs it.
2. In `deploy/.env`: `CREDENTIALS_ENCRYPTION_KEY=<new>` and `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS=<old>`. Deploy.
3. `docker exec matteo-app-1 npx tsx scripts/rotate-credentials-key.ts`: re-encrypts every stored credential with the
   new key, in one transaction, and stops without changing anything if a row can't be read. Run it again: it should
   find nothing left.
4. Remove `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS` and deploy.

A credential that can't be decrypted shows as «Må kobles til på nytt» for the student; the tutor never falls back to
the demo for them. If a key may have leaked, also revoke the students' keys at the providers.

## Health and logs

- `https://matteo.lektorseland.no/api/health` answers `{"ok":true}` when the database answers and the newest
  migration is applied, and 503 otherwise. No external monitoring calls it yet.
- `docker compose -f deploy/compose.yml logs app` and `… logs caddy` (JSON access log). Docker rotates them at
  10 MB × 3 per container.
- `/var/log/matteo-backup.log`, `/var/log/matteo-deploy.log`, `/var/backups/matteo/last-success`.

## Updates

Ubuntu installs security updates by itself (unattended-upgrades). The images are pinned to exact versions in the
`Dockerfile` and `compose.yml`; update them deliberately in a commit, let CI build it, and deploy. A new major version
of Postgres needs a dump and restore into a **new** volume (or a tested `pg_upgrade`), keeping the old volume until
the students' data and the vector search have been checked.

## Changing the domain

Point the domain's A and AAAA records at the VPS, set `SITE_ADDRESS`, `BETTER_AUTH_URL` and `MAIL_FROM` in
`deploy/.env`, and run `sh deploy/deploy.sh`. Caddy gets the new certificate itself.
