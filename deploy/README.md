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

The same Caddy also serves two static sites, outside this checkout. It shares Caddy only because one container holds
ports 80 and 443; neither reaches the app, and both move to a shared Caddy when the portal and the account service
arrive.

- **<https://cas.lektorseland.no>** (Setika, the owner's CAS, in public beta) from `/srv/setika`. The whole site is
  cross-origin isolated (the web app needs it, also in a frame on the start page), and `/app/` has the app's CSP. The
  start page (the portal repository's `setika/`, built with `pnpm build:setika`) is published with
  `sh deploy/publish-setika.sh --start`, which checks the same CSP and leaves `app` and `releases` alone. The web app is published from the Mac with `sh deploy/publish-setika.sh`
  (default: `~/ATSeland/SkoleCAS/ui/dist-web`, built with `pnpm -C ui build:web`): each build becomes
  `/srv/setika/releases/<time>-<commit>`, `/srv/setika/app` is switched to it in one rename, and the script checks
  from the outside (isolation headers, the engine's checksum) and switches back if the check fails. Three releases are
  kept; `sh deploy/publish-setika.sh --rollback` goes back one.
- **<https://lektorseland.no>** (a placeholder until the portal is built) from `/srv/lektorseland`, placed by hand
  from the portal repository's `plassholder/`. `www.lektorseland.no` redirects there.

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
| `TUTOR_DEMO` | `1` turns on the demo tutor for students without an AI account, and «Prøv uten konto» (guests, below) |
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
| `PHONE_LINK_DAILY_LIMIT` | 100 | «Send lenken til e-posten min» mails per day for everyone (5 per student per hour), so confirmation and password mail keeps room in the mailbox. 0 turns them off |
| `TUTOR_GUEST_DAILY_LIMIT` | 15 | Demo answers per guest per day. `TUTOR_DEMO_TOTAL_DAILY_LIMIT` applies to guests and students together |
| `TUTOR_GUEST_TOTAL_DAILY_LIMIT` | 200 | Demo answers per day for all guests together, so they can't use up the students' share of the total |
| `GUEST_PER_IP_DAILY_LIMIT`, `GUEST_DAILY_LIMIT` | 5, 100 | New guests per client address and in all per day. `GUEST_DAILY_LIMIT=0` turns guests off |
| `GUEST_MAX_AGE_DAYS` | 7 | Guests older than this are deleted with all their data |
| `IMAGE_GUEST_QUOTA_MB`, `IMAGE_GUEST_TOTAL_QUOTA_MB` | 20, 1000 | Stored images per guest and for all guests together, within the two limits above |
| `REQUIRE_EMAIL_VERIFICATION` | off | `1` requires a confirmed e-mail address. Needs working SMTP. On in production |
| `CSP_MODE` | `enforce` | `report-only` sends the Content-Security-Policy as a report only; reports are logged by `/api/csp-report` |
| `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS`, `CREDENTIALS_FORMAT` | none, `v1` | Changing the encryption key, below |
| `DATABASE_POOL_MAX` | 10 | Database connections per app process |

## Guests

With the demo tutor on, anyone can try the app without an account («Prøv uten konto»). A guest is a user row with
`"isAnonymous"` (Better Auth's anonymous plugin), starts with the example conversations in
[`data/showcase/`](../data/showcase) (copied in; no model is called), answers through the demo tutor, and can't store
AI credentials or set an e-mail address or password. Guests stay guests: signing up or logging in gives an ordinary
account with none of the guest's conversations.

The limit per client address relies on Caddy: it replaces any `X-Forwarded-For` a client sends with the address it
sees, and only Caddy can reach the app. Don't add `trusted_proxies` to the [`Caddyfile`](Caddyfile), and if something
is ever put in front of Caddy, revisit this. The address is stored only as a keyed hash in the counter (Better Auth
also keeps it on the session, as for everyone).

The 7 days (`GUEST_MAX_AGE_DAYS`), which the guest banner mentions, applies to the app: the nightly
[backups](#backups) keep copies for up to their retention period (14 days locally; off-site on [hermes](hermes/) up to
12 months, as 14 daily, 8 weekly and 12 monthly snapshots).

Creating a guest deletes some expired ones. To delete them also on days without new guests, add to root's crontab:

```sh
30 3 * * * docker exec matteo-app-1 npm run -s guests:cleanup >>/var/log/matteo-guests.log 2>&1
```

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

Rolling back by hand (stop continuous deployment first: `systemctl stop matteo-cd.timer`, and wait for a running
`matteo-cd` to finish): `docker tag <image id from /var/lib/matteo/deployed> matteo-app`, `git reset --hard <commit>`,
then `docker compose -f deploy/compose.yml up -d app caddy`. The recorded image is also tagged `matteo-app:previous`.

Deploying builds the image from the checkout as root, so whoever can push to `main` can change what runs on the
server, and with continuous deployment (below) that happens within minutes of CI passing. Building in CI and deploying an image by digest would remove that; it is not set up.

### Continuous deployment

The server deploys new versions itself. Every five minutes a systemd timer runs [`cd.sh`](cd.sh) (installed as
`/usr/local/sbin/matteo-cd`): when `origin/main` has a newer commit than the one recorded in
`/var/lib/matteo/deployed`, and the `check` job in CI has passed for exactly that commit, it moves the checkout to it
and runs `deploy.sh` without pulling again, so nothing CI hasn't checked is deployed. A failed CI run, a failed deploy
(which `deploy.sh` has rolled back) and a successful one are mailed to `matteo@lektorseland.no`. A commit is tried
once; push a fix, or deploy by hand. Only fast-forwards are deployed: a rewritten `main` is reported and left alone.

Nothing outside can reach the server or start a deploy: it only reads the public repository and its public CI
results, and GitHub holds no key to it. Install and control it as root:

```sh
install -o root -g root -m 0700 deploy/cd.sh /usr/local/sbin/matteo-cd
install -o root -g root -m 0644 deploy/matteo-cd.service deploy/matteo-cd.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now matteo-cd.timer
journalctl -u matteo-cd -n 50          # what it did
systemctl stop matteo-cd.timer         # pause (disable to keep it off after a reboot)
```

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

Hostinger also backs up the whole VPS weekly.

### Off-site copy and monitoring on hermes

The same job sends each new dump, together with `deploy/.env` and `deploy/db.env` (they hold the encryption key the
students' AI credentials need), to a restic repository on **hermes**, the owner's Linux machine at home, over
Tailscale. It is set up from [`hermes/`](hermes/) in a checkout on hermes (`~/ATSeland/matteo`), and costs nothing:

| On hermes | |
|---|---|
| `restic/rest-server` | Append-only, with a password: the VPS can add snapshots but not delete them (tested: 403) |
| Uptime Kuma | Watches `/api/health` (and the certificate) every two minutes, and the off-site backup's heartbeat; alerts by e-mail through `matteo@lektorseland.no` |
| `~/.local/bin/matteo-backup-maintenance` | Hourly: a heartbeat to Kuma when the newest snapshot is under 26 hours old. Sundays: keep 14 daily, 8 weekly, 12 monthly, and check a tenth of the data |

Both services listen on 127.0.0.1 and are reachable only in the tailnet, through `tailscale serve --bg --tcp 8000
tcp://127.0.0.1:8000` (and 3001 for Kuma). The tailnet policy (`maskin/tailscale/policy.hujson`) lets the VPS reach
port 8000 on hermes and nothing else. The VPS's side is `/etc/matteo/offsite.env` (root, 0600: `RESTIC_REPOSITORY`,
`RESTIC_PASSWORD`); hermes has the repository password in `~/.config/matteo-backup/restic-password`. A copy is in the Mac mini's
keychain (`security find-generic-password -a "$USER" -s matteo-restic -w`): without the password the off-site copies
can't be read.

When hermes is off or offline, the off-site step fails (the local backup is unaffected) and Kuma sends an alert.

**Restoring** (tested 3 December 2026, both from the VPS's own dump and from the off-site copy on hermes: an empty,
isolated container restored in 7–8 seconds with the same row counts as production, and vector search works). Restore
into an empty database, never over the live one. The dump grants rights to `matteo_app` and `matteo_kg`, which a new
database doesn't have, so restore without privileges and let `db-roles.sh` grant them afterwards:

```sh
docker run -d --rm --name restore-test --network none -e POSTGRES_USER=matteo -e POSTGRES_DB=matteo \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" pgvector/pgvector:0.8.7-pg18-bookworm
docker exec -i restore-test pg_restore --exit-on-error --no-privileges -U matteo -d matteo < matteo-DATE.dump
docker exec restore-test psql -U matteo -d matteo -c 'select count(*) from "user"'   # compare with production
docker stop restore-test
```

From hermes, get the files out first (they are restored as root, mode 0600):

```sh
docker run --rm -v matteo-hermes_restic-data:/data:ro -v ~/.config/matteo-backup/restic-password:/password:ro \
  -v "$PWD/restore:/restore" restic/restic:0.18.1 -r /data/matteo --password-file /password --no-lock \
  restore latest --target /restore      # restore/backups/matteo-DATE.dump, restore/settings/.env and db.env
```

To bring a lost server back: a new VPS with Docker and this checkout; `deploy/.env` and `deploy/db.env` from the
off-site copy (the **same** `CREDENTIALS_ENCRYPTION_KEY`, or the students must reconnect their AI accounts);
`docker compose up -d db`; restore the dump into it as above; then `sh deploy/deploy.sh`, which also creates the roles
and grants their rights.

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
