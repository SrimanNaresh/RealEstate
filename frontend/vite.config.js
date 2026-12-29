import net from 'node:net';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const API = { host: '127.0.0.1', port: 5210 };
const API_WAIT_MS = 30_000;

const apiIsUp = () => new Promise(resolve => {
  const s = net.connect(API);
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});

function apiUnavailable(res) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(503, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { code: 'API_UNAVAILABLE', message: 'The server is starting or not running. Please try again in a few seconds.' } }));
}

// Dev only: hold /api requests while the API is (re)starting instead of failing them with a bare 500.
const waitForApi = {
  name: 'wait-for-api',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/api', async (req, res, next) => {
      const deadline = Date.now() + API_WAIT_MS;
      while (!(await apiIsUp())) {
        if (req.destroyed) return;
        if (Date.now() > deadline) { apiUnavailable(res); return; }
        await new Promise(r => setTimeout(r, 250));
      }
      next();
    });
  },
};

export default defineConfig({
  plugins: [
    waitForApi,
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icons/icon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'PromoterDesk - Real Estate Promoter Management',
        short_name: 'PromoterDesk',
        description: 'Projects, layouts, plots, CRM, bookings, collections and commissions for real estate promoters.',
        theme_color: '#1f4e79',
        background_color: '#f4f6f9',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // App shell only. Business data is never cached offline (multi-tenant, financial data).
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        runtimeCaching: [{ urlPattern: ({ url }) => url.pathname.startsWith('/api/'), handler: 'NetworkOnly' }],
      },
    }),
  ],
  server: { port: 5173, proxy: {
    '/api': {
      target: `http://${API.host}:${API.port}`,
      configure: proxy => proxy.on('error', (_err, _req, res) => { if (res?.writeHead) apiUnavailable(res); }),
    },
  } },
  build: { chunkSizeWarningLimit: 1500 },
});
