/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    /** Set only by tests, to supply settings and an in-memory database (see src/lib/env.ts). */
    runtime?: { env: import('./lib/env').RuntimeEnv };
  }
}
