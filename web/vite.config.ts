import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiTarget = process.env.NDG_API_TARGET ?? 'http://127.0.0.1:8787';

// The preview proxy reaches the dev server through a sandbox host name that
// changes between environments, so allow the whole domain rather than one host.
const allowedHosts: string[] = [];
if (process.env.BASE44_PREVIEW_MODE === '1') {
  const domain = process.env.BASE44_SANDBOX_HOST_DOMAIN;
  const suffix = process.env.BASE44_PUBLIC_HOST_SUFFIX;
  if (domain) allowedHosts.push(`.${domain}`);
  if (suffix) allowedHosts.push(`.${suffix}`);
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: allowedHosts.length ? allowedHosts : undefined,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      '/v1': { target: apiTarget, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith('/i18n/catalog.json')) return 'languages';
        },
      },
    },
  },
});
