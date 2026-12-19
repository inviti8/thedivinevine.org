# thedivinevine.org

Herbal remedy storefront (teas, tinctures, salves) with consultation booking.
Astro 5 + Svelte 5 + Tailwind v4, served by one Node server on Fly.io with a SQLite database.

- **New here / running it locally?** Start with [`docs/RUNBOOK.md`](docs/RUNBOOK.md).
- Design and decisions: [`docs/DESIGN.md`](docs/DESIGN.md).
- Build plan and progress: [`docs/PLAN.md`](docs/PLAN.md).
- Owner editor app: design in [`docs/EDITOR.md`](docs/EDITOR.md), code and how to run it in [`editor/`](editor/README.md).
- Running the live site (health, backups, restore): [`docs/OPERATIONS.md`](docs/OPERATIONS.md).

## Run

```bash
npm install
cp .env.example .env   # optional: local secrets (Stripe test key, Forward Email, …)
npm run dev        # http://localhost:4321 (creates and updates the local database by itself)
npm test           # unit tests (vitest)
npm run check      # type-check (astro check)
npm run build      # pages and the server, to dist/
npm run preview    # build, then run the production server locally
```

## Where things live

| What | Where |
|---|---|
| Products (one file each) | `src/content/products/*.mdx` |
| Categories | `src/content/categories/*.mdx` (teas, tinctures, salves) |
| Journal posts | `src/content/journal/*.mdx` |
| Booking hours, consultation types, meeting link | `src/data/booking.json` |
| Shipping rates, free-shipping threshold | `src/data/shop.json` |
| Colors and fonts | `src/styles/global.css` (`@theme`) |
| Product photos | `public/images/products/` |
| Database schema | `migrations/*.sql` (add a new numbered file; never edit an applied one). Applied when the server starts. |
| Database driver | `src/lib/db.ts` (SQLite; the local file is `.data/thedivinevine.db`) |
| Deployment | `Dockerfile`, `fly.toml`, `.github/workflows/deploy.yml` |
| Server helpers (settings, signed links, email) | `src/lib/env.ts`, `tokens.ts`, `email.ts` |

The JSON config files are validated at build time (`src/lib/site-config.ts`), so a typo fails the build.

### Adding a product

Copy an existing file in `src/content/products/`. The file name becomes the URL (`/shop/<file-name>`).
`category` must match a file name in `src/content/categories/`. `cautions` is required.

## Status

See [`docs/PLAN.md`](docs/PLAN.md).
