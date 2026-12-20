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

## House rules

These hold for every change to the shop, whoever makes it.

- **No disease claims.** Product and journal text must not say or imply that a product diagnoses, treats,
  cures, prevents or heals a disease or condition. Say what a blend is traditionally used for and how it
  is taken, not what it fixes. The editor app warns on words such as "cures", "treats", "prevents",
  "heals", "antibiotic", "anti-inflammatory" and "disease". The warning does not block saving, so it is
  on the writer to reword.
- **Every product lists its cautions**: pregnancy and nursing, interactions with medication, allergens.
  The field is required; a product without it does not publish.
- **Consultations are educational, not medical advice.** Don't word a consultation type, a reply or a
  reminder as if it were.
- **The disclaimer stays.** The line beginning "These statements have not been evaluated by the Food and
  Drug Administration" is on every page and is not to be removed or reworded.
- **Say what will change before publishing.** A publish goes live within minutes and customers see it.
  Read the change back to the owner first; for prices, read back the number.
- **Never put a secret in a chat, a file in the repository, or an email.** Secrets live in Fly's settings
  (and in GitHub's, for the deploy token) and are only ever referred to by name.
- **Refunds are made by the owner in Stripe.** Nothing on the site refunds anyone.

## When something is wrong

Each entry lists what to check, in order. Start with the health check below; it rules out the most.
Entries marked *(not rehearsed)* were written from how the site is built and have not been tried
against a real failure.

### The site is down

1. Open `/api/health`. An answer with `"ok": true` means the server is up and the problem is with one
   page or one feature; go to the entry for that feature.
2. No answer: `fly status`. One machine should be listed as `started` with its check `passing`.
   - `stopped`: `fly machine start`, or `fly apps restart thedivinevine`.
   - `started` but the check is failing: `fly logs`. A line beginning `ConfigError` means a setting is
     wrong or missing (for example `SIGNING_SECRET` shorter than 32 characters); fix it with
     `fly secrets set` and the server restarts by itself.
3. Did it stop working right after a publish? The server may be failing to start on the new version.
   `fly releases` lists versions; going back to the previous one is `fly deploy --image <the previous
   release's image>`. *(not rehearsed)*
4. If Fly itself is having trouble, `fly status` or the commands above will fail or hang. Check
   Fly's status page and wait; nothing on our side fixes that.

The database is on the machine's volume and survives restarts and deploys. Do not destroy the machine
or the volume to "start fresh".

### A publish failed

A publish is a push to the repository; GitHub then runs "Check and deploy". The site keeps showing the
previous version until that succeeds.

1. In the editor app, "Check setup" shows the last publish and which step stopped. Or on GitHub: the
   repository's Actions tab, the most recent "Check and deploy" run.
2. The **check** job failed:
   - at `npm run check` or `npm run build`, naming a file under `src/content` or `src/data`: a piece of
     content breaks a rule (a missing required field, a category that doesn't exist, a price that isn't a
     number). Fix it in the app and publish again, or use "Undo last change".
   - at `npm test`: a code problem, not a content one. It needs the developer or Claude Code.
3. The **deploy** job was skipped: publishing to Fly is switched off for this repository. The variable
   `FLY_DEPLOY` must be `true` (repository Settings, then Secrets and variables, then Actions, then
   Variables).
4. The **deploy** job failed: usually the secret `FLY_API_TOKEN` is missing or has expired. A new one
   comes from `fly tokens create deploy` and is saved under the same name in the repository's secrets.
   *(not rehearsed)*
5. No run appears at all: Actions may be switched off for the repository. On a fork, the Actions tab
   shows a button to switch them on.

### Checkout fails

1. Where does it fail?
   - **Before Stripe's payment page opens**: the site could not create the payment.
     - The message is "Checkout is temporarily unavailable": `STRIPE_SECRET_KEY` is not set. Check
       `fly secrets list`.
     - Otherwise `fly logs` shows `creating Checkout Session failed` with Stripe's reason, most often a
       key that was replaced or is for the wrong mode (a test key takes no real cards).
   - **On Stripe's page**: the card was declined or Stripe has a problem. Nothing on the site is wrong.
     The customer can try another card.
   - **After paying, the order never shows as paid**: see the next entry.
2. A product says it is unavailable when it shouldn't be: it is marked out of stock, or its price was
   changed while it was in someone's basket. The site always charges the price in the shop's files, never
   the one the browser sends.
3. One customer only: ask them to reload and try again; a basket saved before a product was renamed or
   removed can hold an item that no longer exists.

### An order was paid but no email arrived

The site learns of a payment from Stripe calling `/api/webhook`. The emails are sent when that call arrives.

1. Find the payment in the Stripe dashboard. If it isn't there, the customer wasn't charged.
2. In Stripe: Developers, then Webhooks, then the site's endpoint. Look at the delivery for that payment.
   - **Failed with 400**: `fly logs` shows `[webhook] signature verification failed`. The secret
     `STRIPE_WEBHOOK_SECRET` on Fly doesn't match this endpoint's signing secret in Stripe. Set it again
     from the Stripe page, then press "Resend" on the delivery.
   - **Failed with 500 or no response**: the site was down or hit an error. Stripe retries on its own for
     up to three days (less in a sandbox); "Resend" does it now. Handling a delivery twice is safe.
   - **Succeeded**: the order was recorded and the problem is the email. `fly logs` shows
     `[order …] paid, but sending emails failed` with the reason. Go to "Emails bounce or don't arrive".
3. There is no button to send an order's emails again. Until there is, the owner writes to the customer
   herself; the order's contents are on the payment in Stripe.
4. `OWNER_EMAIL is not set; no owner notification sent` in the logs means exactly that: set it with
   `fly secrets set OWNER_EMAIL=…`.

### Emails bounce or don't arrive

All mail is sent through Forward Email, from the address in `EMAIL_FROM`.

1. `fly logs` around the time. A failed send prints Forward Email's reason. Common ones:
   - **authentication failed**: `FORWARD_EMAIL_PASSWORD` is wrong or was regenerated. It is the generated
     password of the sending mailbox, not the Forward Email account password.
   - **sender not allowed**: `EMAIL_FROM` must be an address on the shop's own domain that exists in
     Forward Email.
   - **limit reached**: Forward Email's daily sending limit. It resets the next day. *(not rehearsed)*
2. No error in the logs, but the customer has nothing: ask them to look in spam. If mail lands in spam for
   many people, the domain's mail records (SPF, DKIM, DMARC) need checking in Forward Email's domain page,
   which lists each record as passing or not.
3. A newsletter sign-up that never gets its confirmation: same checks. People who don't confirm are not
   on the list, by design.
4. Mail **to** the shop not arriving is a different thing: it is Forward Email's forwarding, set up in its
   dashboard, and nothing to do with the server.

### The booking calendar is wrong

See also "Booking" below for how times are worked out.

- **No times are offered at all.** In order: the shop's weekly hours are empty (Booking screen in the app; there is one set of hours for
  every kind of session), or the session is longer than any open stretch, so it never fits; the days are inside the minimum notice or beyond the booking horizon; the owner's
  calendar has all-day events on them; a setting is missing (`SIGNING_SECRET`; for paid sessions `STRIPE_SECRET_KEY`;
  for free ones `OWNER_EMAIL`), in which case times do show but asking for one answers "temporarily unavailable".
- **A time is offered when the owner is busy.** `/api/health` shows `calendar`. `not set`: no calendar
  is connected, so only the weekly hours and existing bookings count. `failing`: the calendar can't be
  read (see "Booking"). `ok`: the event isn't in the calendar the site reads, is marked "free" rather
  than "busy", or was added less than five minutes ago.
- **Times are an hour off.** Times are shown in the visitor's own time zone, named under the calendar. The
  owner's hours are in the shop's time zone, the `timezone` value in `src/data/booking.json`; the app keeps
  that value as it is and does not show it. Check both before anything else.
- **A time shows as taken but nobody booked it.** Someone started paying and hasn't finished: the time is
  held for 30 minutes and then released by itself. A request the owner hasn't answered also holds its time.
- **Someone paid but has no booking.** They paid after their hold ran out and another person had taken the
  time. Both the client and the owner get an email saying so; the owner refunds in Stripe or agrees
  another time by hand.

## Secrets

The site needs a handful of secret values to take payments and send email. This section says what each
one is, exactly where it comes from, and how to replace it. It is written so that Claude can walk the
owner through it one click at a time.

**Rules for Claude.** Never ask the owner to paste a secret into the chat, and never repeat one. Tell her
where to click, and have her copy the value straight from the provider's page into the place that stores
it (see "Putting a new value on the site"). To check a secret, check that it is *set* and that the thing
it is for *works*; never look at its value.

Button and menu names below were taken from each provider's documentation in December 2026. Providers
rename things. If a name isn't on the screen, look for the nearest match and say so, rather than guessing.

### The list

| Name on the site | What it is | Comes from | Replace it when |
|---|---|---|---|
| `STRIPE_SECRET_KEY` | Lets the site create payment pages | Stripe, API keys page | It may have leaked; Stripe says it is expiring |
| `STRIPE_WEBHOOK_SECRET` | Proves a "payment succeeded" message really came from Stripe | Stripe, Webhooks page | It may have leaked; the webhook was deleted and made again |
| `FORWARD_EMAIL_PASSWORD` | Lets the site send email as the shop's sending mailbox | Forward Email, the mailbox's "Generate Password" | It may have leaked; email stops with "authentication failed" |
| `EMAIL_FROM` | The address email is sent from (not secret) | Chosen; must be a mailbox that exists in Forward Email | The sending address changes |
| `OWNER_EMAIL` | Where order and booking notices go (not secret) | Chosen | The owner wants them elsewhere |
| `SIGNING_SECRET` | A long random value that makes booking and newsletter links tamper-proof | Made up; nobody needs to know it | Only if it may have leaked |
| `OWNER_ICS_URL` | The private address of the owner's "busy" calendar | iCloud, calendar sharing | The calendar is shared afresh |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_ENDPOINT_URL_S3`, `BUCKET_NAME` | Where database backups are stored | Created by Fly (`fly storage create`) | See "Backups" |

One more lives somewhere else: `FLY_API_TOKEN`, which lets GitHub publish the site. It is stored in the
shop's repository on GitHub, not on the site. See "A publish failed".

### Stripe: the secret key (`STRIPE_SECRET_KEY`)

1. Sign in at `dashboard.stripe.com` and open `dashboard.stripe.com/apikeys`.
2. **Check the mode first.** The page shows either sandbox keys or live keys, with a toggle between
   "sandbox mode" and "live mode". The real shop uses **live**. A live secret key starts with
   `sk_live_` (or `rk_live_`); one starting `sk_test_` takes no real money.
3. To replace the key the site uses:
   1. Find it in the list (its name and the note on it should say it is the shop's site).
   2. Open the "⋯" menu on that row and choose **Rotate key**.
   3. Under **Expiration**, pick a time about an hour ahead, not "Now". The old key keeps working until
      then, so the shop doesn't stop taking payments while the new one is put in place.
   4. Click **Rotate API key**. The new key is shown **once**; in live mode it can never be shown again.
      Click it to copy it.
   5. Put it on the site straight away (see "Putting a new value on the site").
   6. Back in Stripe, in **Add a note**, write where it now lives ("The Divine Vine site on Fly"), and
      click **Rotate**.
4. If the new key is lost before it is stored, nothing is broken: rotate again.
5. Afterwards, place a test order (see "Checking a replacement worked").

Things that confuse people here:

- The **publishable key** (`pk_…`) on the same page is not needed. The site doesn't use it.
- "Create secret key" makes an *additional* key. That is only needed if the site's key was deleted
  outright; then choose full access, name it for the site, and store it the same way.
- Stripe recommends keys limited to what is needed ("restricted keys"). The site only creates and reads
  Checkout Sessions, so a key limited to that should work. *(not tried with this site; use a full-access
  key unless someone has tested it)*

### Stripe: the webhook secret (`STRIPE_WEBHOOK_SECRET`)

Stripe tells the site about each payment by calling `https://<site address>/api/webhook`. The secret is
how the site knows the call is genuine. It belongs to that one webhook, and **live and sandbox have
different ones**.

1. Open `dashboard.stripe.com/webhooks` (the "Webhooks" tab of what Stripe calls Workbench). Check the
   mode, as above.
2. Click the destination whose address ends in `/api/webhook`.
3. **To see the current secret**: click to reveal the signing secret. It starts with `whsec_`.
4. **To replace it**: open the "⋯" menu and choose **Roll secret**. Choose to keep the old one valid for
   a while (up to 7 days is offered; a day is plenty) rather than expiring it at once. Copy the new
   secret and put it on the site.
5. **If the webhook doesn't exist** (deleted, or the site moved to a new address), make it:
   1. Click **Create an event destination** (it may read "Create new destination" or "Add destination").
   2. Events from **your account**. If asked for a payload format, choose **Snapshot**.
   3. Select exactly these four events: `checkout.session.completed`,
      `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
      `checkout.session.expired`.
   4. Destination type **Webhook endpoint**; **Endpoint URL** `https://<site address>/api/webhook`.
   5. Create it, reveal the signing secret, and put it on the site.
6. To check: on the destination's **Event deliveries** tab, recent deliveries should show success. A
   failed one can be sent again with **Resend**. `[webhook] signature verification failed` in the site's
   logs means the secret on the site is not this destination's secret.

### Forward Email: the sending password (`FORWARD_EMAIL_PASSWORD`)

The site sends mail by signing in as one mailbox: the address in `EMAIL_FROM`. The secret is that
mailbox's *generated* password. It is **not** the password for signing in to forwardemail.net, and it is
not the account's API key.

1. Sign in at `forwardemail.net`. Go to **My Account**, then **Domains**, choose the shop's domain, then
   **Aliases** (it may read "Mailboxes").
2. Find the alias that matches `EMAIL_FROM` (at launch: `orders@` the shop's domain).
3. Click **Generate Password** next to it. The password is shown once. Copy it and put it on the site.
4. Assume the old password stops working the moment a new one is generated. Any email the site tries to
   send between then and the new value reaching the site is lost, not queued. Do this at a quiet time and
   don't pause between the two steps.
5. If that mailbox is also set up in a mail app on a phone or computer, the app needs the new password too.

If email fails with "sender not allowed" or similar, the password is not the problem: under **My Account**,
**Domains**, the domain's **Settings**, **Outbound SMTP Configuration** must show sending as approved and
the DNS records as verified.

### The signing secret (`SIGNING_SECRET`)

It comes from nowhere: it is any random text of at least 32 characters. Changing it makes **every link
already sent stop working**: "manage your booking" links in confirmation emails, the owner's
confirm-or-decline links, and newsletter confirm and unsubscribe links. Bookings themselves are not
affected. So change it only if it has leaked, and afterwards tell anyone with an upcoming booking to
write in if they need to change it.

A new one: `openssl rand -base64 48`.

### The calendar address (`OWNER_ICS_URL`)

On an iPhone or Mac, in Calendar: the "Unavailable" calendar's share settings, **Public Calendar** on,
then copy the link. Anyone with the link can read that calendar, which is why it holds only "busy" blocks
and why it is treated as a secret. Turning Public Calendar off and on again makes a new link and kills
the old one. *(the wording in Apple's Calendar app was not checked while writing this)*

### Putting a new value on the site

**In the editor app:** the **Connections** button at the top. The first time, it offers to install Fly's
tool and to sign in to Fly (a browser page opens; sign in there and approve). Then each setting is listed
as "Set" or "Not set" with the date it last changed. **Replace…** shows where to get the new value, a
field to paste it into, and what will happen; **Save and restart the site** stores it, waits for the site
to come back, and says whether it did. The value goes from the field to Fly and nowhere else: it is not
shown again, not written to the shop's files, and not put in the app's record (`actions.log` in the app's
folder, which notes what was changed and when, never the value).

Claude's part is to say which setting to open and to read the steps with her; the pasting is hers.

**Without the app**, the same thing is done with Fly's command-line tool by someone signed in to the Fly
account that owns the app:

```bash
fly secrets set STRIPE_SECRET_KEY=the-new-value -a thedivinevine
```

The site restarts by itself with the new value, which takes under a minute. Several values can be set in
one command, separated by spaces. `fly secrets list -a thedivinevine` shows the names and when each was
last changed, never the values.

### Checking a replacement worked

- Any secret: `/api/health` answers with `"ok": true` once the site has restarted.
- `STRIPE_SECRET_KEY`: put something in the basket and press Checkout. Stripe's payment page opening is
  the proof; there is no need to pay.
- `STRIPE_WEBHOOK_SECRET`: in Stripe, the destination's **Event deliveries** show success for the next
  real payment, or for an older event after **Resend**.
- `FORWARD_EMAIL_PASSWORD`: send a message through the site's contact form; it should arrive at the
  owner's address.
- `SIGNING_SECRET`: sign up to the newsletter with your own address; the confirm link in the email
  should work.

## Checking the site

Open `https://<site address>/api/health`. A healthy site answers:

```json
{ "ok": true, "migrations": 3, "lastBackup": "2026-12-19", "calendar": "ok" }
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
  blocked could be booked while the calendar is unreadable. Decided 2026-12-19: keep it this way.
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

