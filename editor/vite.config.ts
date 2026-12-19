import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [svelte()],
  resolve: {
    // The content rules shared with the site (../src/schema).
    alias: { $schema: fileURLToPath(new URL('../src/schema', import.meta.url)) },
  },
  // Tauri expects this exact port and shows Rust errors in the same terminal.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
    fs: { allow: ['..'] },
    watch: { ignored: ['**/src-tauri/**'] },
  },
  test: { include: ['src/**/*.test.ts'] },
});
