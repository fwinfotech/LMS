import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Dev server. `/v1` is proxied to the API (default :3200, override via API_PROXY_TARGET) so the
// browser talks to the backend same-origin — no CORS needed. Leave VITE_API_URL unset in dev to
// use this proxy; set it for cross-origin deployments.
const API_TARGET = process.env['API_PROXY_TARGET'] ?? 'http://localhost:3200';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/v1': { target: API_TARGET, changeOrigin: true } },
  },
});
