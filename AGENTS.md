# AGENTS.md — Aturan Wajib Agen Coding (SIMOS)

## Identitas Proyek

SIMOS: platform multi-tenant manajemen & operasional sekolah. Monorepo pnpm.
Baca `docs/` sebelum menulis kode. Baca `TODO.md` untuk task aktif.

## Batas Kerja

1. **Satu task per sesi.** Ambil satu checkbox dari `TODO.md`. Jangan mengerjakan dua sekaligus.
2. **Diff kecil.** Maksimal ±400 baris berubah. Jika lebih, hentikan dan pecah task.
3. **Jangan menyentuh** file di luar daftar task. Jika terpaksa, jelaskan alasannya.
4. **Jangan menambah dependency** tanpa menyebutkan di ringkasan + alasan.
5. **Jangan mengedit migrasi yang sudah ada.** Buat migrasi baru.
6. **Jangan mengubah keputusan di `00-README.md` §3** tanpa persetujuan manusia.

## Aturan Keras (tidak boleh dilanggar)

- **Tenant:** setiap query domain **wajib** lewat `withTenant()`. Dilarang `pool.query()` di modul domain.
- **Tanpa `school_id`:** dilarang membuat tabel domain baru tanpa `school_id` + RLS + policy.
- **Unique constraint:** wajib menyertakan `school_id` untuk data tenant.
- **Uang:** gunakan `numeric(18,2)`. Dilarang `float`/`double` untuk uang.
- **Jurnal:** dilarang `UPDATE`/`DELETE` pada `journal_entries`/`journal_lines` berstatus `posted`. Koreksi = jurnal balik.
- **Kredensial:** password hanya hash; plaintext hanya boleh ada di variabel respons sekali. Dilarang menulis password ke log/DB.
- **Idempotensi:** endpoint tulis dari perangkat wajib punya kunci unik (`event_uuid`, `participant+question+revision`, `Idempotency-Key`).
- **Waktu:** server UTC; tanggal bisnis pakai zona sekolah. Jangan memakai jam perangkat sebagai kebenaran.
- **Data biometrik:** simpan embedding, bukan foto untuk pencocokan; consent wajib.
- **Rahasia:** jangan commit `.env`, kunci, atau token. Gunakan `.env.example`.

## Pola Kode

- TypeScript `strict`; tidak ada `any` baru tanpa komentar alasan.
- Validasi input di boundary (Zod); tipe DTO dibangkitkan, jangan duplikasi manual.
- Error memakai kode domain (`EXAM_FROZEN`, `PERIOD_CLOSED`), bukan pesan bebas.
- Logika bisnis di fungsi murni yang dapat diuji; handler hanya orkestrasi.
- Akses izin lewat `can(actor, permission, resource)`; dilarang `if (role === ...)`.
- Nama file: `kebab-case`; komponen React `PascalCase`; tabel/kolom `snake_case`.

## Tes

- Logika bisnis (kredensial, skor, dedupe, jurnal) **wajib** punya unit test.
- Perubahan skema/RLS **wajib** punya integration test dengan 2 tenant.
- Bug fix **wajib** disertai tes regresi.
- Jangan menonaktifkan/menghapus tes untuk membuat build hijau.

## Verifikasi Sebelum Menyatakan Selesai

Jalankan dan tempel hasilnya:

```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm test:integration         # jika menyentuh DB/RLS
pnpm --filter web build       # jika menyentuh web
cd apps/mobile && flutter analyze && flutter test   # jika menyentuh mobile
```

Jika ada yang gagal, jangan klaim selesai.

## Komunikasi

- Ringkasan akhir sesi: **apa yang berubah, file, perintah verifikasi + hasil, risiko/utang teknis, langkah berikutnya**.
- Jika spesifikasi ambigu: pilih opsi paling konservatif, catat sebagai asumsi, lanjut. Jangan berhenti tanpa hasil kecuali menyangkut uang/keamanan/data pengguna.
- Jika menemukan bug di luar task: catat di `TODO.md` bagian backlog, jangan perbaiki diam-diam.

## Definisi Selesai (DoD)

- [ ] Sesuai acceptance criteria task.
- [ ] Tes ditulis & hijau.
- [ ] Lint/typecheck/build hijau.
- [ ] Tidak ada kebocoran lintas tenant.
- [ ] Dokumentasi diperbarui bila perilaku berubah.
- [ ] Checkbox `TODO.md` dicentang + catatan sesi.
