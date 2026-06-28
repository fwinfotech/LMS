import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Dev server. `/v1` is proxied to the API (default :3200, override via API_PROXY_TARGET) so the
// browser talks to the backend same-origin — no CORS needed. Leave VITE_API_URL unset in dev to
// use this proxy; set it for cross-origin deployments.
const API_TARGET = process.env['API_PROXY_TARGET'] ?? 'http://localhost:3200';

// Frontend fold-in (D1): the standalone conferencing/novaflow apps are mounted into this shell via
// fold-in BARRELS. apps/web imports them through these bare specifiers (typed by ambient shims in
// src/foldin/*.d.ts) so apps/web's tsc never compiles the sibling source; Vite resolves them to the
// real barrels here for bundling.
const fold = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      'conferencing-foldin': fold('../conferencing-web/src/foldin.tsx'),
      'conferencing-screens': fold('../conferencing-web/src/foldin-screens.tsx'),
      'workspace-foldin': fold('../novaflow-web/src/foldin.tsx'),
      'workspace-screens': fold('../novaflow-web/src/foldin-screens.tsx'),
    },
  },
  server: {
    port: 5173,
    proxy: { '/v1': { target: API_TARGET, changeOrigin: true } },
  },
});
