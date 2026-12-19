# Stripe integration — remaining steps

The site uses hosted Stripe Checkout: the customer is redirected to a Stripe-hosted payment page and returns
to `/thank-you`. The Checkout Session is created in one place,
[src/lib/stripe.ts](src/lib/stripe.ts) (`createOrderCheckout`).

## Values to Replace

None. `mode`, `success_url`, `cancel_url` and `line_items` already hold real values:

| Field | Current Value | Notes |
|-------|---------------|-------|
| mode | `payment` | One-time purchases. |
| success_url | `${siteUrl}/thank-you?session_id={CHECKOUT_SESSION_ID}` | Built from `PUBLIC_SITE_URL`. |
| cancel_url | `${siteUrl}/shop` | Built from `PUBLIC_SITE_URL`. |
| line_items | `price_data` built per cart line | Prices come from `src/content/products/*.mdx`, so no Stripe Price IDs are needed. |

## Configured Parameters

These parameters were configured in Checkout Studio and are already set.

**Files containing these parameters:**
- [src/lib/stripe.ts](src/lib/stripe.ts)

| Parameter | Value |
|-----------|-------|
| ui_mode | `hosted_page` (Stripe SDK 23, so not the older `hosted`) |
| billing_address_collection | `auto` |
| phone_number_collection | `{ enabled: false }` |
| automatic_tax | `{ enabled: false }` |
| allow_promotion_codes | `false` |
| submit_type | `auto` |
| integration_identifier | `hosted_web_0001` |
| origin_context | `web` |

`payment_method_collection` is not set: it applies only to `subscription` mode.

## Decisions to confirm

- **Shipping address collection was kept.** It is not set in Checkout Studio, but the shop ships physical
  goods, and the order record and emails depend on the address. To keep Studio and the code in agreement,
  turn on shipping address collection in Studio. `shipping_options` (rates from `src/data/shop.json`) was
  kept as well.
- **Promotion codes are now off** (they were on). Turn them on in Studio and set
  `allow_promotion_codes: true` if discount codes are wanted.
- **Billing address is now `auto`** (it was `required`), so Stripe asks for it only when needed.
- [docs/DESIGN.md](docs/DESIGN.md) §6 still describes the two previous values.

## Setup

1. Copy `.dev.vars.example` to `.dev.vars`.
2. Set `STRIPE_SECRET_KEY` to the sandbox key (`sk_test_…`, or a restricted `rk_test_…` key with
   Checkout Sessions: Write). Local dev refuses live keys.
3. In a second terminal run `stripe listen --events "checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired" --forward-to localhost:4321/api/webhook`, and put the
   `whsec_…` it prints in `.dev.vars` as `STRIPE_WEBHOOK_SECRET`.
4. Run `npm run dev`.

No publishable key is needed, because the browser never talks to Stripe directly. No new files or
dependencies were added. Full steps are in [docs/RUNBOOK.md](docs/RUNBOOK.md) §9.

## How it works

1. The cart posts `{ slug, quantity }` items to `POST /api/checkout`.
2. The server re-prices them from the product files, records an `awaiting_payment` order in D1, and
   creates the Checkout Session.
3. The customer pays on Stripe's page.
4. `POST /api/webhook` verifies the signature, marks the order paid, and emails the buyer and owner.
5. `/thank-you` verifies the session and shows the order summary.

## Testing

- Card that succeeds: `4242 4242 4242 4242`, any future date, any CVC, any ZIP.
- Card that is declined: `4000 0000 0000 0002`.
- Card that requires authentication: `4000 0025 0000 3155`.
- Emails are logged as `[email:debug]` lines locally instead of being sent.

## Next steps

- Make one real test purchase in the sandbox (the open item in [docs/PLAN.md](docs/PLAN.md) §B).
- For production: add a webhook endpoint for `https://<site>/api/webhook` in the Stripe Dashboard and set
  `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` as Cloudflare Pages secrets.
- Paid bookings will reuse this checkout path (PLAN.md §D).

## Resources

- https://support.stripe.com
- https://docs.stripe.com/mcp
