# Build plan

The task-level plan for building what [`DESIGN.md`](DESIGN.md) describes. Milestones run in this order.
It differs from DESIGN.md §11: the art layer moves after commerce and booking, since no art exists yet
and checkout and booking are what make the site useful to the owner.

Last updated: 2026-10-30.

## Done

- [x] **Phase 1 — Scaffold** (2026-09-27): layout, mobile nav, view transitions, content collections and
  placeholder products, all pages, cart drawer, validated `booking.json` / `shop.json`, runbook.

## A. Server groundwork

- [x] Database (first on D1, since moved to SQLite — see H), and `migrations/0001_init.sql` with orders, Stripe event dedupe,
  bookings (one-active-per-slot index), blocked dates, subscribers and rate limits
- [x] Migrations apply by themselves when the server starts
- [x] `src/lib/env.ts`: typed runtime settings, with a guard that refuses non-`sk_test_` keys in dev/DEBUG
- [x] `src/lib/tokens.ts`: purpose-bound HMAC signed links with optional expiry (WebCrypto)
- [x] `src/lib/email.ts`: HTTP sender (reply-to, `.ics` attachments, DEBUG log bypass) + `esc()`; moved from
  Mailtrap to Forward Email on 2026-12-18
- [x] `GET /api/health` (server + settings + database)
- [x] Vitest unit tests (`npm test`)

## B. Checkout (DESIGN.md §6)

- [x] `stripe` SDK (v23); `src/lib/stripe.ts` session helper + `completeOrder` (shared with
  the thank-you fallback)
- [x] `POST /api/checkout`: `{ slug, quantity }[]` only → re-price from MDX, reject unknown/out-of-stock,
  cap quantity, pre-create the `awaiting_payment` order, shipping options from `shop.json` (free ≥ threshold)
- [x] `POST /api/webhook`: verify signature, dedupe, atomic `paid` transition, store shipping, dispatch by
  `metadata.kind`; `async_payment_succeeded/failed` and `expired` handled
- [x] Order emails: buyer confirmation + owner notification (with a Stripe Dashboard link)
- [x] `GET /api/order?session_id=` and a verified `/thank-you` summary; the cart clears only once paid
- [x] Cart drawer shows server messages; client cart capped at `maxQuantityPerItem`
- [x] Tests: pricing, shipping, order transitions (in-memory D1 over `node:sqlite`), webhook end to end
- [x] A real test purchase in the Stripe sandbox via `stripe listen` (RUNBOOK §9) — 2026-12-18

## C. Contact + newsletter (DESIGN.md §8)

- [x] Rate-limit helper over the `rate_limits` table (also applied to `/api/checkout`); honeypot + email validation
  helpers (`src/lib/forms.ts`)
- [x] `POST /api/contact` → owner email with reply-to = sender; form on `/contact`
- [x] Newsletter: subscribe (double opt-in email), confirm and unsubscribe via signed links, owner alert;
  landing-page form as a Svelte island; `/newsletter/confirmed`, `/unsubscribed`, `/expired` pages
- [x] Real email on the deployed site (2026-12-19, after Forward Email approved outbound): contact message,
  newsletter signup, and both order emails for a paid test order all arrived

## H. Move hosting to Fly.io (DESIGN.md §2 "Hosting") — do before D

Nothing is deployed yet, so this is a code change, not a migration of live data.

- [x] Swap `@astrojs/cloudflare` for `@astrojs/node` (standalone); remove `wrangler.toml` and `wrangler`
- [x] Database: a `node:sqlite` driver behind the interface the code already uses (`src/lib/db.ts`);
  WAL mode; migrations applied at server start; `DATABASE_PATH` setting
- [x] Settings from `process.env`; local secrets move from `.dev.vars` to `.env`; update `src/lib/env.ts`
- [x] Rate limits read `Fly-Client-IP`
- [x] `Dockerfile` and `fly.toml` (one always-on machine, 512 MB, 1 GB volume at `/data`, health check on
  `/api/health`); first deployed 2026-12-19 as a trial at `thedivinevine.fly.dev` (region `sjc`)
- [x] GitHub Actions workflow: check, test, build, then `fly deploy` on push to `main` where `FLY_DEPLOY`
  is `true` — written, not yet run
- [x] Database backups off the machine: nightly copy to a Fly storage bucket (`src/lib/backup.ts`,
  [`OPERATIONS.md`](OPERATIONS.md)); the health check reports the last backup day
- [x] Bucket created and the first backup uploaded from the live server (2026-12-19)
- [ ] Rehearse a restore once before launch
- [x] Update README, RUNBOOK and `.env.example`
- [x] All tests pass; checkout creates a Stripe session against the built Node server locally
- [x] A full paid test purchase on the deployed site (2026-12-19): Stripe webhook → order marked paid
- [x] Docker image builds and runs (on Fly: health check passing, pages served, volume attached)
- [x] Secrets set on Fly; a Stripe sandbox webhook points at `thedivinevine.fly.dev/api/webhook`

## D. Booking (DESIGN.md §7)

- [x] Availability engine (weekly hours − bookings − calendar busy times − blocked dates − notice/horizon ± gap),
  with unit tests across clock changes (`src/lib/availability.ts`, `tz.ts`)
- [x] Owner calendar feed: fetch, cache, repeating events (`ical.js`, `src/lib/calendar-feed.ts`)
- [x] `GET /api/booking/availability`, `POST /api/booking/hold` (slot-taken handling; a paid hold lasts as long
  as its Checkout page, 30 minutes)
- [x] Paid flow via Checkout (`kind='booking'`); request flow where the owner confirms or declines
- [x] Emails with calendar invites; `/booking/confirmed`, `/booking/requested`, `/booking/manage` (change the
  time, cancel, and the owner's confirm/decline)
- [x] Svelte month grid + time list + intake form, shown in the visitor's time zone
- [x] Background job in the server: expire unpaid holds, 24-hour reminders
- [x] Tests: the whole flow through the API routes (`src/test/booking.test.ts`); tried in a browser against the
  built server (request → confirm → move → cancel), emails logged not sent
- [ ] Deploy, then on the live site: one paid test booking and one free request with real emails; open the
  invite on the owner's iPhone
- [ ] `OWNER_ICS_URL` set on Fly once the owner has made her "Unavailable" calendar (until then nothing but
  the weekly hours and existing bookings limits what is offered)

## E. Art layer (DESIGN.md §5)

- [x] Persistent canvas host (`transition:persist`), `ArtAdapter` interface, `PlaceholderAdapter`
- [x] Per-view triggers on `astro:page-load`; `GltfAdapter` (written, not run with a real file); SkelForm stub
- [x] Reduced-motion / no-WebGL fallback, hidden-tab pause, DPR cap
- [ ] Performance check on a real phone (frame rate, battery, whether the stars get in the way of reading)
- [x] On/off switch: `enabled` in `src/art/scene.ts` for everyone; `?art=on` / `?art=off` for one browser
- [ ] First real art: a `.glb` exported from DragonBones by the exporter in another repository, to the
      requirements in DESIGN.md §5; try `GltfAdapter` with it and fix what doesn't fit

## F. Launch (DESIGN.md §11.6)

- [ ] Fly.io app, volume and first deploy; DNS A/AAAA records at the registrar; certificate issued
- [ ] Secrets set with `fly secrets`; deploy token saved as a GitHub Actions secret; Forward Email aliases and outbound approval (DKIM, Return-Path, DMARC)
- [ ] Stripe live account + webhook endpoint (`/api/webhook`, the four `checkout.session.*` events) and a
  restricted live key
- [ ] SEO/OG images, legal page review, real products and photos
- [ ] QA on the owner's iPhone

## G. Owner editor app ([`EDITOR.md`](EDITOR.md))

A desktop app (Tauri + Svelte, in `editor/`; Mac for the owner, Windows for development) so the owner can
manage content through forms. Build order is in EDITOR.md §11.

- [x] Shared schemas in `src/schema/` (site and editor use the same rules)
- [x] Git core: download, sync, save, undo; tested against a local repository
- [x] Products screen: list, edit, add, photo, hide, feature, remove; verified on Windows in test mode
- [ ] Run the build workflow (`.github/workflows/editor.yml`) and try the Mac build on a Mac
- [x] Remaining screens: categories, journal, shipping, booking; verified on Windows in test mode
- [ ] Second pass: sections described by a file per content folder instead of hand-built screens
- [x] Site updates: merge the developer's changes, keep her content; verified on Windows in test mode
- [x] First run (install the GitHub tool, guided sign-in, fork), "Check setup", following the deploy after a
  save — written; sign-in verified on Windows only as far as the one-time code
- [ ] The owner tries first run on her Mac: sign in, make her copy, publish one change
- [ ] MCP server tiers 1–3; signing; handoff

## Needed from the owner

| Item | Needed by |
|---|---|
| Stripe account (herbal products can get a restricted-business review, so apply early) | B (live), F |
| Real products: names, prices, sizes, cautions, photos | F |
| Shipping rates (current values are estimates) | F |
| Consultation hours, lengths, the $75 price, FaceTime link | D |
| iCloud "Divine Vine — Unavailable" published calendar link | D |
| Domain registrar access; a Fly.io account (whose, see EDITOR.md §7) | F |

## Notes

- **Upgraded 2026-12-19** to Astro 7, `@astrojs/node` 11, zod 4 and vitest 5 (site and editor), to clear the
  security advisories. **Node 22.23.4 or newer is now required** to build or run the site; Fly and GitHub
  use the newest Node 22 already. What `npm audit` still lists is one CSS parser used while building
  (inside Astro's SVG tooling), for which no fixed release exists yet.
- **zod is a direct dependency on purpose**, at the same major version Astro uses (4). When it was left to
  chance, the built server and development got different versions and `booking.json` failed in the build.
- **npm 8 bug**: a global npm 8.x crashes with `Cannot read properties of null (reading 'edgesOut')` when
  adding packages. Use npm 10+ (bundled with Node 22) or `npx npm@10 install …`.
- Newsletter tokens are signed links (`tokens.ts`), so `subscribers` has no stored `token` column
  (a change from DESIGN.md §8).
- The server prints `ExperimentalWarning: SQLite is an experimental feature` on Node 22. It is harmless.
