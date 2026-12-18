import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'samples/**', 'mockups/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { process: 'readonly', console: 'readonly' },
    },
  },
  {
    // Pool mentah menembus RLS karena koneksinya membawa school_id dari transaksi lain.
    // Satu-satunya jalan yang sah: withTenant() di db.ts. `deps.db` di health.ts tidak
    // terdeteksi karena itu member expression, bukan variabel bernama `pool`.
    files: ['apps/api/src/**/*.ts'],
    ignores: ['apps/api/src/db.ts', 'apps/api/src/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.object.name='pool'][callee.property.name=/^(query|connect)$/]",
          message:
            'Akses DB domain wajib lewat withTenant(pool, schoolId, fn) dan client.query di dalamnya.',
        },
      ],
    },
  },
);
