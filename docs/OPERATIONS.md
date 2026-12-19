# Running the site

How to keep the live site healthy and what to do when something goes wrong. Written to be followed
step by step, by the owner's Claude or by a person. It grows with the site: every part that is built
adds its entry here (see [EDITOR.md](EDITOR.md) §8).

Commands use the Fly command-line tool (`fly`) and need a signed-in Fly account with access to the app.

## What runs where

| Part | Where |
|---|---|
| The site and its server | Fly.io app `thedivinevine`, one machine, region `sjc` |
| The database | One SQLite file, `/data/thedivinevine.db`, on that machine's volume |
| Database backups | A storage bucket on Fly (Tigris), written nightly |
| Payments | Stripe |
| Email, in and out | Forward Email |

## Checking the site

Open `https://<site address>/api/health`. A healthy site answers:

```json
{ "ok": true, "migrations": 2, "lastBackup": "2026-12-19" }
```

- No answer, or an error page: the server is down. See `fly status` and `fly logs`.
- `lastBackup` is `null`, or more than two days old: backups have stopped. See "Backups" below.

## Backups

### How they work

- Shortly after the server starts, and then once an hour, it checks whether a backup has been taken
  today (UTC). If not, it takes a consistent copy of the database, compresses it, and uploads it.
- Two files are written each time, and each replaces the previous file of the same name:
  - `daily/DD.db.gz`, by day of the month, so there is about a month of daily copies;
  - `monthly/YYYY-MM.db.gz`, so the last copy of every month is kept for good.
- Every upload is recorded in the database, which is where `lastBackup` comes from.
- A copy can be up to a day old. Stripe keeps its own record of every payment, so orders placed after
  the last copy can be rebuilt from the Stripe dashboard.

### Setting them up (once)

```bash
fly storage create        # accept the suggested name; this saves the bucket's settings on the app
fly secrets sync          # needed: without it the restart below does not hand the new settings to the server
fly secrets deploy        # restarts the server with them
```

Within a minute of the server starting, `fly logs` shows `[backup] uploaded daily/…` and the health
check shows today's date.

### Backups have stopped

1. `fly logs` and look for lines starting `[backup]`. A failure prints the reason.
2. `fly secrets list` must include `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
   `AWS_ENDPOINT_URL_S3` and `BUCKET_NAME`. If any is missing, backups are switched off; run the
   set-up above again. If they are all listed and there are still no `[backup]` lines at all, the
   server was started without them (this happened on first set-up, 2026-12-19, even though the list
   said "Deployed"): run `fly secrets sync`, then `fly secrets deploy`.
3. To force a backup on a day that has none yet, restart the server: `fly apps restart thedivinevine`.

### Restoring from a backup

Do this only when the database is lost or damaged. It replaces everything stored since that copy.

1. Open the bucket: `fly storage dashboard`. Download the most recent file under `daily/`
   (or the right month under `monthly/`).
2. Uncompress it. On a Mac: `gunzip 19.db.gz`, which leaves `19.db`.
3. Upload it next to the live database:
   ```bash
   fly ssh sftp shell
   put 19.db /data/restore.db
   ```
4. Swap it in and restart:
   ```bash
   fly ssh console -C "sh -c 'mv /data/thedivinevine.db /data/broken.db; rm -f /data/thedivinevine.db-wal /data/thedivinevine.db-shm; mv /data/restore.db /data/thedivinevine.db'"
   fly apps restart thedivinevine
   ```
5. Check `/api/health`, then compare recent payments in the Stripe dashboard with the orders the
   owner has been emailed, and re-enter anything missing.
6. Once the site is confirmed working, delete `/data/broken.db`.

**Not yet rehearsed**: these restore steps have not been run against the live server. Rehearse them
once before launch (EDITOR.md §11, handoff).
