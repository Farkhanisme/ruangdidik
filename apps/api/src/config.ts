import { z } from 'zod';

const schema = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  // Runtime konek sebagai app_rw, bukan owner, supaya RLS berlaku.
  // Hanya karakter aman-URL: '#' atau '%' pada password akan memotong connection string.
  APP_RW_PASSWORD: z
    .string()
    .regex(/^[A-Za-z0-9_-]{16,}$/, 'APP_RW_PASSWORD minimal 16 karakter [A-Za-z0-9_-]'),
  REDIS_URL: z.string().min(1),
});

export const env = schema.parse(process.env);
