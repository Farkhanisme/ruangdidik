import { z } from 'zod';

const schema = z
  .object({
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    // Runtime konek sebagai app_rw, bukan owner, supaya RLS berlaku.
    // Hanya karakter aman-URL: '#' atau '%' pada password akan memotong connection string.
    APP_RW_PASSWORD: z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,}$/, 'APP_RW_PASSWORD minimal 16 karakter [A-Za-z0-9_-]'),
    // HS256 untuk access token. Rotasi = ganti nilai ini; token lama mati dalam 15 menit.
    AUTH_SECRET: z.string().min(32),
    REDIS_URL: z.string().min(1),
    // Direktori media (gambar soal, foto). Disajikan Caddy lewat /media/*.
    MEDIA_ROOT: z.string().min(1).default('/data/media'),
    // Cloudflare Access untuk rute platform. Kosong = rute platform tidak didaftarkan.
    CF_ACCESS_TEAM_DOMAIN: z.string().url().optional(),
    CF_ACCESS_AUD: z
      .string()
      .min(1)
      .refine((value) => value.split(',').some((aud) => aud.trim().length > 0), 'AUD kosong')
      .optional(),
  })
  .refine(
    (value) => Boolean(value.CF_ACCESS_TEAM_DOMAIN) === Boolean(value.CF_ACCESS_AUD),
    'CF_ACCESS_TEAM_DOMAIN dan CF_ACCESS_AUD harus diisi bersama',
  );

export const env = schema.parse(process.env);
