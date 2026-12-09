import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Caddy menyajikan /srv/web hasil build ini.
  build: { outDir: 'dist' },
  server: {
    // Caddy memotong prefix /api sebelum meneruskan ke API; dev meniru itu.
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', rewrite: (path) => path.replace(/^\/api/, '') },
    },
  },
});
