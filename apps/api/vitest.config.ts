import { defineConfig } from 'vitest/config';

export default defineConfig({
  // `dist/` berisi salinan tes hasil build; jangan dijalankan dua kali.
  test: { exclude: ['**/node_modules/**', '**/dist/**'] },
});
