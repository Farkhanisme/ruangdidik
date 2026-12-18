# SIMOS Mobile

Aplikasi peserta ujian SIMOS (Flutter Material 3). Tema terang dan Deep Pine Slate gelap memakai token dari `docs/Design System Manajemen & Operasional Sekolah Multi-Tenant.md`.

Font Plus Jakarta Sans dan Noto Naskh Arabic dibundel di `assets/fonts/` (lisensi OFL disertakan) agar soal tetap terbaca offline. Logo Ruang Didik dibundel di `assets/images/`.

## Verifikasi

```bash
cd apps/mobile
flutter pub get
flutter analyze
flutter test
```
