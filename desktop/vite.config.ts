import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Renderer build. The Node host (server/) is bundled separately by scripts/build-server.mjs
// and serves this dist/ folder, so the app is same-origin: one port, no CORS.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
  server: {
    port: 17879,
    strictPort: false,
    // The dev host runs on its own port and serves the RPC; see scripts/dev.mjs.
    proxy: {
      '/rpc': 'http://127.0.0.1:17880',
      '/events': 'http://127.0.0.1:17880',
      '/media': 'http://127.0.0.1:17880',
      '/healthz': 'http://127.0.0.1:17880',
    },
  },
  test: {
    include: ['core/**/*.test.ts', 'server/**/*.test.ts', 'src/**/*.test.ts', 'plugin/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20000,
  },
});
