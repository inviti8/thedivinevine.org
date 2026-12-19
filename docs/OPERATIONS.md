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

## Booking

### How it works

- Open times are worked out on each request from `src/data/booking.json` (weekly hours, notice, how far
  ahead), the bookings in the database, and the owner's "Unavailable" calendar.
- **The owner's calendar** is a published iCloud calendar whose link is the secret `OWNER_ICS_URL`
  (several links, separated by commas, are allowed). The server reads it at most every 5 minutes. Any event
  in it blocks that time; an all-day event blocks the day.
- A paid booking holds its time for 30 minutes while the client is on Stripe's page. A request holds its
  time until the owner answers, or until the time passes.
- A job inside the server runs every 10 minutes: it lets go of unpaid holds and sends the reminder a day
  before each session.
- Everything the owner does with a booking happens from the emails she gets: each has a button to that
  booking's page.

### Checking it

`/api/health` includes `"calendar"`:

| Value | Meaning |
|---|---|
| `not set` | `OWNER_ICS_URL` has no value. Only the weekly hours and existing bookings limit what is offered. |
| `ok` | The calendar was read the last time it was needed. |
| `failing` | The last attempt to read it failed. The server keeps using its last good copy for up to 24 hours; after that the calendar's events stop blocking times until it can be read again. The copy is kept in memory only, so **a restart or a deploy loses it**: if the calendar can't be read straight after one, its events stop blocking times at once. Look for `[booking] the owner calendar feed could not be read` in `fly logs`. The usual cause is that the calendar was un-shared or its link changed: share it again and set the new link with `fly secrets set OWNER_ICS_URL=…`. |

### Things that need a person

- **Refunds.** Cancelling a paid session does not refund it. The owner's cancellation email links to the
  payment in Stripe.
- **"Action needed: paid booking … has no time slot".** Someone paid after their 30-minute hold ran out and
  the time had been taken. They have no booking. Arrange a new time by email or refund them.
- **Bookings stay open when the calendar can't be read.** This is a choice, not an accident: the
  alternative is to stop taking bookings whenever iCloud is slow. The cost is that a time the owner has
  blocked could be booked while the calendar is unreadable. **[OPEN]** for the owner: keep it this way, or
  pause paid bookings while `calendar` is `failing`.
- **Blocking a day without the calendar.** Add a row to the `blocked_dates` table (date as `YYYY-MM-DD`
  in the booking time zone). There is no screen for this yet.

## Site updates (the owner's copy)

The owner's shop is her own copy (fork) of the developer's repository. Her copy owns the content; the
developer's repository is where the site's code is improved. See [EDITOR.md](EDITOR.md) §6.

### How an update is installed

- The editor app looks at the developer's repository each time it starts. If there is something new it
  shows "A site update is available" with the list of changes.
- **Install update** merges those changes into her copy and publishes. Everything under
  `src/content`, `src/data` and `public/images` stays exactly as it is in her copy, whatever the update
  did to those folders.
- The update then goes through the same checks as any publish. If the checks fail, the site keeps
  showing the previous version.
- Database changes apply themselves when the new version starts.
- "Undo last change" does not undo a site update.

### "This update changes files that were also changed in this shop's copy"

The update was **not** installed and nothing changed. It means a file outside the content folders was
edited in her copy as well as by the developer (for example, a code fix made directly on her copy).

1. The message lists the files. Nothing needs doing straight away: the shop keeps working without the update.
2. Fixing it means deciding, file by file, which side's change to keep. That is a job for the developer,
   or for Claude Code working on her copy: merge the developer's `main` by hand, keep her content, run
   `npm run check`, `npm test` and `npm run build`, and push.

### After an update, the publish fails

Her content is checked against the updated site's rules. If an update tightens a rule (say, a new
required field on products), content that was fine before can fail the check. The site stays on the
previous version. "Check setup" in the app shows which step stopped; the fix is to bring the content in
line with the new rule in the app and publish again, or to go back by reverting the update's merge commit.

### Not built yet

- A database backup taken automatically before an update (EDITOR.md §8). Until then, the nightly backup
  is the fallback.
- A way for an update to say that it needs a new secret before it is installed.

