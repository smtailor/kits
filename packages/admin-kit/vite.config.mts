import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Panel jest serwowany pod dowolną ścieżką (np. /admin), więc adresy plików są względne,
// a serveAdmin() dopisuje <base href> do index.html.
export default defineConfig({
  root: fileURLToPath(new URL('./src/panel', import.meta.url)),
  base: './',
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('./dist/panel', import.meta.url)),
    emptyOutDir: true,
    assetsDir: 'assets',
    sourcemap: false,
    target: 'es2022',
  },
  server: {
    // `npm run dev`: panel na :5173, API przykładowej aplikacji na :5001.
    proxy: { '/smtailor': 'http://localhost:5001' },
  },
});
