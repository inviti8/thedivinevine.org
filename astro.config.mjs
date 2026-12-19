import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import svelte from '@astrojs/svelte';
import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';

// Static output by default; only src/pages/api/* opts into on-demand rendering
// (`export const prerender = false`). Do not set `output: 'server'` — Astro then
// ignores getStaticPaths on the [slug] pages.
export default defineConfig({
  site: 'https://thedivinevine.org',
  // One Node server on Fly.io serves the prerendered pages and runs /api/* (DESIGN.md §2 "Hosting").
  adapter: node({ mode: 'standalone' }),
  integrations: [mdx(), sitemap(), svelte()],
  vite: {
    plugins: [tailwindcss()],
  },
});
