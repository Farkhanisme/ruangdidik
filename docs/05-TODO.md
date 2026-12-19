# 05 — Rencana Eksekusi & TODO untuk Vibe Coding

## 0. Protokol Setiap Sesi (wajib)

1. **Pilih satu task** dari daftar. Jangan gabungkan dua task.
2. **Baca hanya** dokumen terkait (tercantum di task) + file yang akan diubah.
3. **Tulis tes lebih dulu** untuk logika bisnis (kredensial, skor, jurnal, dedupe).
4. **Diff kecil**: target < 400 baris berubah. Jika melebihi, pecah task.
5. **Jalankan verifikasi** yang tercantum. Tempel output di ringkasan sesi.
6. **Perbarui checkbox** di file ini + catat keputusan baru di `00-README.md` §3.
7. **Jangan** mengedit migrasi lama, jangan menambah dependency tanpa alasan di task.
8. Selesai satu milestone → jalankan **gate** sebelum lanjut.

Perintah standar (dibuat di M0):

```bash
pnpm lint && pnpm typecheck && pnpm test        # cepat
pnpm test:integration                            # butuh docker
pnpm db:migrate && pnpm db:seed
pnpm --filter web build
cd apps/mobile && flutter analyze && flutter test
```

Format commit: `feat(exam): publish exam package` / `fix(finance): balance trigger`.

---

## M0 — Scaffolding (Minggu 1, 2–3 hari)

- [x] **T0.1** Inisialisasi monorepo pnpm: `apps/api`, `apps/web`, `apps/mobile`, `services/*`, `packages/*`, `db/`, `firmware/`.
  - Verifikasi: `pnpm -r exec echo ok`, `pnpm lint`.  → `pnpm -r exec echo ok` = 3× ok (lint menyusul di T0.3/T0.4)
- [x] **T0.2** `compose.yml`: Postgres 16, Redis 7, Caddy; `.env.example`. (MinIO → filesystem, lihat D15.)
  - Verifikasi: `docker compose up -d && pg_isready`. → 3 container healthy; `pg_isready` OK; port 5432/6379/8080 hanya `127.0.0.1`; `shared_buffers=2GB`, `work_mem=16MB`.
- [x] **T0.3** API skeleton: Fastify, Zod, pino, `/health`, error format standar, `requestId`.
  - Verifikasi: `curl localhost:3000/health`. → `{"status":"ok","checks":{"db":"ok","redis":"ok"}}`; sama lewat Caddy & publik; `x-request-id` diteruskan; 7 unit test hijau; `pnpm typecheck` bersih.
- [x] **T0.4** Web skeleton: Vite + React 19 + TypeScript; routing lewat `pathname` (`/` tenant, `/platform`), data lewat `fetch` + state.
  - Verifikasi: `pnpm --filter @simos/web build`; `pnpm typecheck` mencakup web.
  - UI: Tailwind v4 (`@tailwindcss/vite`) + shadcn/ui untuk seluruh halaman (tenant dan platform). `styles.css` kini hanya token tema (terang + gelap) + base body; Preflight aktif; tema mengikuti sistem dengan pilihan Terang/Gelap/Sistem dan anti-kedip. Komponen bersama: PageHeader, FormField, EmptyState, RowActions, StatusBadge, toast (sonner). Navigasi memakai sidebar yang bisa ditutup/dibuka: tombol ada di dalam sidebar (rail ikon 56px saat tertutup, 240px saat terbuka), pilihan tersimpan di `localStorage.simos.sidebar`, otomatis tertutup di layar < 768px. Header memuat slot logo `/logo.svg` + nama aplikasi. Dialog/AlertDialog menggantikan `window.prompt/confirm`, termasuk tambah admin dan aktif/nonaktif sekolah di platform.
  - Keputusan: router dan TanStack Query belum dipakai — dua pintu, data `fetch` + state masih cukup.
- [x] **T0.5** Migration runner (`node-pg-migrate`) + `0001_extensions.sql` (`pgcrypto`, `citext`, `pg_trgm`).
  - Verifikasi: `pnpm db:migrate` di DB kosong. → `node-pg-migrate` 9.0.1, migrasi `0001_extensions` jalan; `db:migrate` idempoten ("No migrations to run!"). `vector` sengaja ditunda sampai image `pgvector/pgvector:pg16` dipakai di P2.
- [x] **T0.6** CI: lint, typecheck, unit, integration (Postgres service).
  - Verifikasi: run pertama https://github.com/Farkhanisme/ruangdidik/actions/runs/48222958466 — job `check` dan `integration` **hijau**.
  - Status: `.github/workflows/ci.yml` — `check` (install, lint, format:check, typecheck, unit) dan `integration` (postgres:16 + redis:7, `pnpm db:migrate` dari DB kosong, isi password role `app_rw`, `pnpm test:integration`). `db:migrate` memakai `--env-file-if-exists` agar jalan tanpa `.env`.
- [x] **T0.7** `AGENTS.md` disalin ke root repo.
  - Status: `AGENTS.md` di root dan ter-track; versi panjang/rujukan ada di `docs/06-AGENTS.md`.
- [x] **T0.8** Infrastruktur server (lihat `08-DEPLOYMENT.md`): Docker, `ufw` (deny incoming, 22 hanya LAN), sysctl, Postgres params, compose + Caddyfile bind `127.0.0.1`.
  - Verifikasi: `ss -tulpn` hanya loopback untuk 5432/6379/8080; `sudo ufw status`. → Docker 29.1.3, ufw aktif (22 dari LAN saja), sysctl terpasang, Caddy hanya `127.0.0.1:8080`. 5432/6379/8080 terverifikasi di T0.2.
- [x] **T0.9** Cloudflare Tunnel: `cloudflared tunnel create simos`, 2 connector systemd, `CNAME ruangdidik` proxied, backup harian + WAL ke R2, healthcheck timer.
  - Verifikasi: `cloudflared tunnel info simos` = 2 connector; `https://ruangdidik.mtsmaariftieng.sch.id/health` 200; `dig A mtsmaariftieng.sch.id` tetap `101.50.1.84`.
  - Status: selesai. Tunnel + 2 connector aktif, CNAME proxied, backup harian + WAL archiving + healthcheck + uji restore terpasang. Offsite R2 **aktif** — backup `2026-12-08T18:04:45Z` tercatat `offsite=r2:simos-backup/db`.

**Gate M0:** `pnpm lint typecheck test` hijau dari repo bersih.

---

## M1 — Tenant, Auth, RLS (Minggu 1–2)

- [x] **T1.1** Migrasi `0002_tenancy.sql`: `schools`, `users`, `sessions`, `audit_logs`, `outbox_events`.
  - Status: `0002_tenancy.sql` (`schools`, `users`) + `0004_auth_audit_outbox.sql` (`sessions`, `audit_logs`, `outbox_events`) — semua RLS `force` + policy tenant/platform. `audit_logs` append-only untuk `app_rw` (`revoke update, delete`). Tes integrasi 7 hijau.
- [x] **T1.2** `withTenant()` + role DB `app_rw`; RLS + policy untuk tabel M1.
  - Verifikasi: tes dua tenant (baca/tulis silang ditolak). → `withTenant()` di `apps/api/src/db.ts`, role `app_rw` (`0003_app_role.sql`, tanpa `BYPASSRLS`), API konek sebagai `app_rw`, `pnpm test:integration` hijau. `app_ro`/`migrator` sengaja ditunda sampai konsumennya ada (lihat backlog).
- [x] **T1.3** Auth: `POST /v1/auth/login`, `POST /v1/auth/refresh`, `POST /v1/auth/logout`, `GET /v1/me`; Argon2id; rotasi refresh; cabut sesi.
  - Status: selesai. Argon2id 19 MiB/t=2 **di luar transaksi** (koneksi DB tidak tertahan saat hashing); rate limit login 5/menit per IP+sekolah+username + 300/menit per IP, refresh 120/menit per IP (Redis, fail closed); lockout 5 gagal → 15 menit + audit `auth.lockout` (kegagalan biasa hanya ke log, tidak ke `audit_logs`); access JWT HS256 15 menit; refresh opaque (SHA-256 di `sessions`, rotasi tiap pakai, reuse → cabut semua sesi + audit `auth.refresh_reused`); `me`/`logout` memeriksa `sessions.revoked_at` ke DB sehingga logout langsung berlaku; hash umpan menutup enumerasi akun lewat waktu respons. Tes: 28 unit + 21 integrasi; alur login→me→refresh→logout terbukti lewat Caddy. Login `platform_admin` (school_id NULL) menyusul di T1.5.
- [x] **T1.4** Middleware: verifikasi JWT, cek status sekolah, set konteks, `requestId`.
  - Status: selesai. `requireAuth` di `apps/api/src/auth/guard.ts`: verifikasi HS256 + baca `sessions`/`users`/`schools` dalam `withTenant` (revoked/expired/user nonaktif → 401, sekolah nonaktif → `SCHOOL_SUSPENDED` 403), lalu mengisi `request.auth` lewat augmentasi tipe Fastify. `logout` dan `/v1/me` memakai guard yang sama; tidak ada lagi lookup sesi per-route. `requestId` sudah dari `app.ts`. Tes: 28 unit + 22 integrasi (termasuk suspend → 403 → pulih → 200).
- [x] **T1.5** `platform_admin` seed + endpoint `POST /platform/schools`, `PATCH /platform/schools/:id/status`.
  - Status: selesai. Seed `pnpm db:seed:platform` (`apps/api/src/platform/seed.ts`) memakai `app_rw` + konteks platform, idempoten, membaca `PLATFORM_ADMIN_USERNAME` dan password dari `PLATFORM_ADMIN_PASSWORD_FILE` (wajib `chmod 600`, hapus setelah seed). Login `POST /v1/auth/platform/login` (tanpa kode sekolah) memakai sesi `school_id NULL`; refresh token berprefix `platform.`; logout `POST /v1/auth/platform/logout`. `requirePlatformAuth` menolak token tenant dan `requireAuth` menolak token platform. **Rute platform fail closed**: tidak didaftarkan bila `CF_ACCESS_TEAM_DOMAIN`/`CF_ACCESS_AUD` kosong, dan setiap request wajib JWT `Cf-Access-Jwt-Assertion` yang diverifikasi di origin. Access sudah aktif di produksi: satu application `SIMOS platform admin` menutup `/api/v1/auth/platform*` + `/api/v1/platform*` (policy Allow email admin; `/api/v1/auth/login` tetap terbuka), dan admin platform sudah di-seed. `POST /v1/platform/schools` (kode unik → 409 `SCHOOL_CODE_TAKEN`, zona waktu divalidasi, audit `school.created`) dan `PATCH /v1/platform/schools/:id/status` (audit `school.status_changed`, status nonaktif mencabut semua sesi sekolah). Konteks platform tidak bisa membaca users/sessions tenant (dites). Tes: unit + integrasi platform; login→refresh→logout platform terbukti. Onboarding admin sekolah pertama sudah ada: `POST /v1/platform/schools` menerima `admin` (opsional) dan otomatis mengisi 5 `credential_sequences` + akun `school_admin` pertama; `POST /v1/platform/schools/:id/admin` menambah admin berikutnya (username berurutan, password sementara hanya di respons). Belum: daftar sekolah (`GET /v1/platform/schools`) dan ganti/Nonaktifkan admin.
- [x] **T1.6** Audit helper + ESLint rule melarang `pool.query` di modul domain.
  - Verifikasi: `pnpm lint` menolak contoh pelanggaran. → aturan `no-restricted-syntax` menolak `pool.query`/`pool.connect` di `apps/api/src/**` kecuali `db.ts` (diuji dengan file pelanggaran sementara). `writeAudit(client, entry)` di `apps/api/src/audit.ts`; tes unit menutup pemetaan NULL/JSON, tes integrasi membuktikan insert berjalan di konteks tenant dan **ditolak** bila `school_id` tidak cocok. Batas: aturan lint hanya mendeteksi variabel bernama `pool`.

**Gate M1:** tes RLS 2 tenant hijau; login/logout/refresh jalan; sekolah suspended ditolak.

---

## M2 — Kredensial & RBAC (Minggu 3)

- [x] **T2.1** Migrasi `0006_identity.sql`: roles, sub-roles, permissions, assignments, credential sequences/issuances; sekaligus `schools.short_name`, `username_prefix`, `brand_seed` (dibutuhkan tema per sekolah).
  - Status: selesai. Tabel `user_roles`, `sub_role_catalog`, `user_sub_roles`, `permissions`, `role_permissions`, `sub_role_permissions`, `assignments`, `credential_sequences`, `credential_issuances`; semua tabel ber-`school_id` memakai RLS `force` + `tenant_isolation`. `user_roles` punya policy platform untuk baris `school_id NULL` dan constraint `ck_user_roles_scope` (platform_admin ⇔ tanpa sekolah). Katalog global (`permissions`, `role_permissions`, `sub_role_catalog`, `sub_role_permissions`) hanya bisa dibaca `app_rw`. `schools` mendapat `short_name`, `username_prefix`, `brand_seed` + validasi format. Tes integrasi: 5 tes dua tenant (baca/tulis silang ditolak, konteks platform tidak membuka identitas tenant, cakupan role, katalog read-only).
  - Belum: generator username/password (`T2.2`), `can()` (`T2.3`), endpoint & UI (`T2.4`/`T2.5`).
- [x] **T2.2** Generator username + password + Argon2; `POST /users`, `POST /users/:id/reset-password`, `POST /auth/change-password`.
  - Verifikasi: 50 pembuatan paralel → username unik berurutan tanpa duplikat.
  - Status: selesai. `apps/api/src/identity/credentials.ts` (pola `{prefix}-{ROLE}-{NNNNN}`, password 12 karakter tanpa huruf mirip, Argon2id) + `identity/routes.ts`. Nomor urut atomik dari `credential_sequences` (`insert … on conflict do update … returning`). `POST /v1/users` (khusus `school_admin`, mencatat `user_roles`, sub-role, `credential_issuances`, audit `user.created`, password plaintext hanya di respons), reset password (mencabut semua sesi, `must_change_password=true`), ganti password sendiri (verifikasi password lama, menolak password = username, mencabut sesi lain). Tes: 7 unit generator + 8 integrasi termasuk 50 pembuatan paralel (nomor 1–50 unik) dan isolasi dua tenant.
  - Tambahan: `GET /v1/users` (filter `role`/`status`/`q`, paginasi `limit`/`offset`, butuh `user.read`, tanpa hash password).
  - Belum: penegakan `must_change_password` di guard (lihat backlog), pembuatan admin sekolah pertama dari platform (F.1 lanjutan).
- [x] **T2.3** `can(actor, permission, resource)` + cache 60 dtk + invalidasi; middleware route.
  - Verifikasi: tes deny > grant; assignment kedaluwarsa.
  - Status: selesai. `rbac/decide.ts` (fungsi murni: deny menang, assignment `school` memenuhi resource anak, resource anak tidak memenuhi level sekolah, masa berlaku dihormati) + `rbac/can.ts` (loader RLS per tenant, cache lokal per proses 60 dtk dengan `invalidate(userId)`). `POST /v1/users` dan reset password memakai `user.create`/`user.reset_password`, bukan cek peran. Migrasi `0007_rbac_seed.sql` mengisi katalog awal (`user.*`) + grant `school_admin`/`principal`. Tes: 8 unit + 5 integrasi (isolasi tenant, deny, kedaluwarsa, cache).
  - Catatan: cache masih per proses (satu instance API); sub-role belum punya scope resolver (butuh tabel akademik).
- [x] **T2.4** Endpoint sub-role & assignment + katalog permission.
  - Status: selesai. `GET /v1/permissions` (katalog, cukup terautentikasi), `GET /v1/users/:id/permissions` (dirinya sendiri tanpa izin tambahan, pengguna lain butuh `user.read`), `POST`/`DELETE /v1/users/:id/sub-roles`, `POST /v1/assignments`, `DELETE /v1/assignments/:id`. Semua tulis butuh `role.manage` (migrasi `0008_rbac_manage.sql`, diberikan ke `school_admin`), menulis audit (`user.sub_role_*`, `assignment.*`), dan memanggil `can.invalidate(userId)` sehingga perubahan langsung berlaku. Validasi: sub-role harus cocok `applies_to`, permission harus ada di katalog, `resourceId` wajib untuk resource non-sekolah. Tes integrasi 7: katalog, tambah/hapus sub-role + invalidasi cache, deny menang, isolasi tenant.
- [x] **T2.5** Web: halaman login, daftar pengguna, buat pengguna, tampilkan kredensial **sekali**, reset password, kelola sub-role.
  - Tambahan: `GET /v1/platform/schools` + halaman `/platform` (login platform, daftar sekolah, buat sekolah + admin pertama, tambah admin, aktif/nonaktif). `/platform*` wajib ditambahkan sebagai destination Access.
  - Status: selesai (React 19 + Vite). Login kode sekolah, pulihkan sesi dari refresh token, ganti password (termasuk peringatan password sementara), daftar pengguna dengan cari/filter peran, buat pengguna (kredensial ditampilkan sekali + tombol salin), reset password, panel sub-role (katalog dari `GET /v1/sub-roles`). Caddy menyajikan `apps/web/dist` (`pnpm --filter @simos/web build`). Tes: 8 integrasi endpoint pendukung; UI belum punya tes otomatis.
  - Lanjutan akses: guard menolak `403 PASSWORD_CHANGE_REQUIRED` untuk semua rute selain `/v1/me`, ganti password, logout, dan refresh selama `must_change_password` aktif (platform punya allowlist sendiri: `/v1/auth/platform/me`, change-password, logout, refresh). `GET /v1/me` mengembalikan `roles` + `permissions`, UI tenant hanya menampilkan daftar pengguna bila punya `user.read` (selain itu kartu "Akun saya"), dan `/platform` memaksa ganti password lebih dulu. UI tenant juga memakai layar penuh (bukan daftar pengguna) selama flag aktif, jadi perilakunya sama dengan platform. Tes integrasi 67.
- [x] **T2.6** Tes: `waka_pengembangan` hanya boleh `finance.expense.record` pada dana yang di-assign.
  - Status: selesai. Tes integrasi `finance-expenses.integration.test.ts`: pengguna `teacher_staff` dengan sub-role `waka_pengembangan` dan assignment `finance.expense.record` pada dana INFAQ bisa membuat/mengajukan pengeluaran INFAQ, ditolak 403 untuk dana PENGEMBANGAN dan approve, melihat hanya pengeluaran dana INFAQ, dan form hanya memuat dana INFAQ. `GET /v1/me` memuat permission assignment aktif; `POST /v1/assignments` memvalidasi resource milik tenant (`RESOURCE_NOT_FOUND`).
- [x] **T2.7** RBAC hybrid: sub-role global platform + sub-role kustom sekolah, mapping izin, dan assignment umum.
  - Status: selesai. Migrasi `0021_hybrid_rbac.sql` memindahkan katalog ke `sub_roles` (global/tenant) + `sub_role_permissions`/`user_sub_roles` berbasis `sub_role_id`, dengan RLS global/tenant. API tenant CRUD sub-role sekolah, platform CRUD sub-role global, assignment berbasis ID (`subRoleId`/`code`), matriks peran read-only (`GET /v1/roles`, `GET /v1/platform/roles`), validasi rentang assignment (`VALIDATION_ERROR`), invalidasi cache `can`, dan audit. Web tenant: tab **Peran & Izin** (daftar sub-role global/sekolah, matriks peran read-only, modal tambah/edit dengan pemilih izin per modul, konfirmasi hapus dengan error di dialog). Web platform: tab **Sekolah** dan **Peran & Izin** (CRUD sub-role global + matriks peran read-only), memakai form sub-role bersama. Modal Pengguna: badge cakupan sub-role, assignment per ID, dan form assignment umum (izin, `grant`/`deny`, resource sekolah/dana/kelas/mapel, masa berlaku) beserta daftar/hapus assignment; akses dana cepat waka tetap ada. Tes integrasi hybrid 5 + seluruh suite 191 hijau.

**Gate M2:** onboarding sekolah + admin pertama dari UI, tanpa SQL manual.

---

## M3 — Akademik & Pendaftaran Siswa (Minggu 4–5)

- [x] **T3.1** Migrasi `0009_academic.sql`: academic years, terms, classes, subjects, teaching_assignments, calendar_days.
  - Status: selesai. `student_enrollments` sengaja dipindah ke T3.3/T3.4 karena bergantung pada `students` (belum ada). Semua tabel ber-`school_id` + RLS `force` + policy `tenant_isolation`; satu tahun aktif per sekolah lewat partial unique; unique menyertakan `school_id`; trigger `updated_at` untuk tabel yang bisa diubah. Tes integrasi 6: isolasi baca/tulis silang, satu tahun aktif, nama unik per sekolah (boleh sama antar sekolah), tanggal terbalik, jenjang 1–12, hari kalender & penugasan unik.
- [x] **T3.2** CRUD tahun ajaran/semester/kelas/mapel; hanya satu tahun ajaran aktif per sekolah.
  - Status: selesai (API saja, tanpa UI). `GET/POST/PATCH /v1/academic-years` (mengaktifkan satu tahun menonaktifkan yang lain), `/v1/terms` (rentang wajib di dalam tahun ajaran), `/v1/subjects` (kode unik), `/v1/classes` (wali kelas harus pengguna sekolah ini; `null` untuk melepas). Izin `academic.read`/`academic.manage` (migrasi `0010`, `school_admin` kelola, `principal`/`teacher_staff` baca) + katalog 8 sub-role PRD §3.2. Duplikat → 409 `DUPLICATE`. Tanpa DELETE: data akademik tidak dihapus, cukup dinonaktifkan. Tes integrasi 11 (peran, isolasi tenant, aktivasi, tanggal, duplikat, guru lintas sekolah). UI tab **Akademik** (tahun ajaran + aktivasi, semester, kelas, mapel) ditambahkan bersama T3.7; tanpa UI untuk wali kelas/kapasitas dan tanpa nonaktifkan mapel.
- [x] **T3.3** Migrasi `0011_students.sql`: students, guardians, guardian_students, student_enrollments.
  - Status: selesai. `students` (unik `user_id`, NISN per sekolah, `qr_token` unik per sekolah, gender L/P, status active/inactive/graduated, indeks trigram nama), `guardians` (satu akun per wali), `guardian_students` (relasi ayah/ibu/wali, unik pasangan), `student_enrollments` (satu aktif per siswa+tahun, riwayat pindah tersimpan). Semua RLS `force` + `tenant_isolation`. `photo_media_id` ditunda sampai `media_files` (M4). Tes integrasi 4 di dua tenant.
- [x] **T3.4** `POST /students` (dengan wali baru/tautan), QR token, akun otomatis.
  - Status: selesai. `POST /v1/students` membuat akun siswa berurutan (`-SIS-`), `qr_token` acak 32 byte base64url, wali baru (`-WAL-`) atau tautkan wali lama via `guardianId` tanpa akun baru, dan enrollment aktif bila `classId` diisi (tahun diambil dari kelas). Password sementara hanya muncul di respons sekali. NISN ganda → 409, kelas/wali sekolah lain → 404. Izin `student.read`/`student.manage` (migrasi `0012`). Foto ditunda sampai `media_files`. Tes integrasi 4.
- [x] **T3.5** Import CSV: validasi per baris, laporan hasil, tidak menggagalkan seluruh file.
  - Status: selesai. `POST /v1/students/import` dengan body `{ csv }` (maks 2 MB), header `nama` wajib, kolom lain opsional (`nisn`, `nis`, `gender`, `tanggal_lahir` ISO, `tempat_lahir`, `alamat`, `kelas`, `wali_nama`, `wali_telepon`, `wali_relasi`). Maks **200 baris per unggahan** (Argon2 per akun + timeout proxy 100 dtk; lihat backlog), setiap baris satu transaksi sehingga kegagalan baris tidak membatalkan yang lain, laporan per baris berisi kredensial sekali. Kelas hanya dicari di tahun ajaran aktif. Parser CSV mendukung kutip, koma, dan baris baru di dalam kutip. Tes unit 4 + integrasi 2.
- [x] **T3.6** `GET /students/:id/qr-card.pdf` (kartu QR siap cetak).
  - Status: selesai. Kartu 85×54 mm berisi nama sekolah, nama siswa, NISN, kelas, dan QR berisi `qr_token` (bukan NISN). `pdf-lib` + `qrcode` (dependency baru, keduanya JS murni, tanpa build native). Izin `student.read`; karakter di luar WinAnsi disanitasi agar PDF tidak gagal; siswa sekolah lain → 404. Tes unit 2 + integrasi 2.
- [ ] **T3.7** Web: daftar siswa, form pendaftaran, import, unduh kredensial sekali, cetak kartu QR.
  - Status: selesai. Tab **Siswa** (daftar + cari nama/NISN/username), form pendaftaran dengan kelas (label tahun ajaran) & wali opsional, kredensial siswa + wali tampil sekali + salin, tombol **Kartu QR** (unduh PDF via blob), dan panel **Import CSV** (pilih file, laporan per baris, unduh kredensial CSV sekali). Didukung `GET /v1/students` (filter q/classId/status + paginasi), `POST /v1/students/import`, dan `academic_year_name` di `GET /v1/classes`.
- [x] **T3.8** Tes: satu wali 2 anak; NISN duplikat; pindah kelas.
  - Status: selesai. Wali 2 anak dan NISN duplikat sudah teruji (T3.4/T3.5); ditambah `POST /v1/students/:id/transfer` — enrollment aktif lama jadi `transferred`, kelas tujuan baru `active`, idempoten bila sudah di kelas itu. Tes: pindah kelas, pindah ulang, kelas sekolah lain, peran siswa. Sisa gate M3 hanya uji nyata 30 siswa via CSV.

**Gate M3:** 1 kelas nyata (≥ 30 siswa) terdaftar dari CSV, akun & kartu QR siap.
  - Verifikasi teknis 2026-12-09 (skrip sementara, data uji dihapus setelahnya): sekolah uji + tahun ajaran aktif + kelas VII A, impor 30 siswa lewat `POST /v1/students/import` → 30 dibuat, 0 gagal (672 ms), daftar siswa 30 baris, kartu QR PDF valid (6.770 byte), login siswa → `mustChangePassword: true`, akses daftar pengguna → 403 `PASSWORD_CHANGE_REQUIRED`. Sisa: masukkan ≥30 siswa asli sekolah pilot lewat UI (gate "nyata").

---

## M4 — Bank Soal & Penjadwalan Ujian (Minggu 6–7)

- [x] **T4.1** Migrasi `0013_exams.sql`: question groups, questions, options, exams, exam_classes, exam_questions, package versions, participants, answers (`is_flagged` untuk "ragu"), events.
  - Status: selesai. Enum `question_status`, `exam_status`, `release_policy`, `participant_status`, `submit_reason`, `exam_event_type`; 11 tabel semuanya `school_id` + RLS `force` + `tenant_isolation`. Unique menyertakan `school_id`; FK komposit `exam_answers(question_id, selected_option_id)` dan `exam_participants(exam_id, package_version_id)` mencegah opsi/paket dari soal/ujian lain; partial unique satu opsi benar per soal; `exam_deadline_extensions` ikut dibuat. Kolom `*_media_id` ditunda sampai `media_files` (T4.2). `answer_key` hanya dilindungi RLS tenant — pemisahan akses peserta dijaga di API. Tes integrasi 5 (isolasi, kunci ganda, pasangan opsi/soal, paket lintas ujian, idempotensi jawaban & event).
- [x] **T4.2** Sanitizer rich text + dukungan `direction`; upload gambar ke `/data/media` (maks 2 MB, disajikan Caddy `/media/*`).
  - Status: selesai. Migrasi `0014_media.sql`: `media_files` (RLS force) + kolom `students.photo_media_id`, `question_groups.stimulus_media_id`, `questions.stem_media_id`, `question_options.content_media_id`; opsi boleh teks atau gambar. `POST /v1/media` menerima PNG/JPEG/WebP mentah (maks 2 MB), memeriksa magic bytes, menyimpan SHA-256, audit, dan menulis ke `MEDIA_ROOT` (`/data/media` di-mount ke kontainer API). Izin baru `media.upload` (admin, guru). `sanitizeRichText` memakai whitelist, `dir`, dan hanya mengizinkan `<img src="/media/...">`. Error handler kini meneruskan 4xx Fastify (mis. 413 body terlalu besar) alih-alih menjadikannya 500. Tes unit 2 + integrasi 3. Caddy `/media/*` diperbaiki memakai `handle_path` (sebelumnya mencari `/srv/media/media/...` sehingga 404); sudah diverifikasi 200 lokal dan publik.
- [x] **T4.3** CRUD bank soal + validasi tepat satu kunci + optimistic concurrency.
  - Status: selesai. Migrasi `0015`: izin `exam.read`/`exam.manage` (admin kelola; kepala sekolah & guru baca) + `questions.version`. Endpoint: `GET/POST /v1/question-groups`, `GET/POST /v1/questions`, `GET/PATCH /v1/questions/:id`. Opsi dikirim bersama soal (2–5), wajib tepat satu benar, label unik, teks disanitasi (`sanitizeRichText`), media harus milik sekolah, `direction` ltr/rtl. `PATCH` wajib menyertakan `version`; versi basi → `409 VERSION_CONFLICT`, opsi diganti seluruhnya. Audit `question_group.created`, `question.created/updated`. Tes integrasi 4.
- [x] **T4.4** Builder ujian: pilih soal, kelas, durasi, jadwal, pengaturan acak.
  - Status: selesai (API). `GET/POST /v1/exams`, `GET/PATCH /v1/exams/:id`, `PUT /v1/exams/:id/questions`, `PUT /v1/exams/:id/classes`. Hanya `draft` yang bisa diubah (`409 EXAM_NOT_DRAFT`); semester harus milik tahun ajaran; rentang jadwal ≥ durasi; soal wajib mapel sama dan tidak arsip; kelas wajib dari tahun ajaran ujian. Detail memuat mapel/tahun/semester, daftar kelas, dan soal berurutan. Audit `exam.created/updated/questions_set/classes_set`. Tes integrasi 4.
- [x] **T4.5** Publish: snapshot paket + `answer_key` (kunci & bobot) + checksum + signature; pembuatan participants; idempoten.
  - Status: selesai. Migrasi `0016`: izin `exam.publish` (hanya admin) + kolom `signature`. `POST /v1/exams/:id/publish` memvalidasi soal/kelas/siswa aktif, menyusun snapshot paket (disimpan di `answer_key` JSONB, `storage_key` berupa penanda `db://...` yang tidak disajikan publik), checksum SHA-256 dan signature HMAC-SHA256 (`AUTH_SECRET`), membuat peserta dari enrollment aktif kelas terpilih dengan `shuffle_seed`, `on conflict do nothing`, lalu status `published`. Publish ulang → `200` idempoten tanpa versi/peserta baru. Tes unit 2 (checksum/signature) + integrasi 2.
  - Verifikasi: publish 2× → satu versi; edit soal setelah publish → 409.
- [x] **T4.6** Import `.docx`/`.doc` → draft soal + review manual.
  - Status: selesai (API). `POST /v1/questions/import?subjectId=&groupId=`: `.docx` via mammoth, `.doc` legacy via word-extractor; heuristik nomor soal (`1.`/`1)`), opsi (`A.`/`A)`), `Kunci:`/`Jawaban:`, arah RTL otomatis dari huruf Arab, maks 10 MB / 200 soal. Soal disimpan sebagai draft; kunci hilang dihitung `needsKey` dan dilaporkan sebagai warning; kunci ganda hanya yang pertama dipakai. Audit `question.imported`. Dependency baru: mammoth, word-extractor (+types), docx (dev, untuk tes). Tes unit 4 + integrasi 2. Parser memakai struktur HTML Word (daftar bernomor tanpa label A/B) dan fallback teks; diuji pada tiga dokumen ASAS nyata di `samples/`: B. Arab 22 soal (semua RTL), Informatika 47 soal, B. Inggris 39 soal — sisanya masuk `warnings` untuk ditinjau. Batasan: gambar/format kaya tidak diimpor; `.doc` legacy belum diuji dengan berkas nyata.
- [ ] **T4.7** Web: editor soal (pratinjau Arab RTL), daftar soal, builder ujian, halaman publish.
  - Status: selesai. Tab **Bank Soal** (daftar + filter, editor dialog RTL/LTR, 2–5 opsi tepat satu benar, status draft/tinjau/approved, impor Word `.docx/.doc` + ringkasan peringatan). Tab **Ujian**: daftar/filter, buat draft (mapel, tahun, semester, durasi, jadwal, acak, kebijakan rilis), kelola soal & kelas dalam dialog, dan tombol **Terbitkan** (khusus `exam.publish`) dengan konfirmasi + ringkasan versi/peserta/checksum. Guru/kepala sekolah hanya melihat (tombol simpan/terbit disembunyikan). Tidak ada pratinjau PDF; CSS editor memakai teks polos (format kaya dari Word tidak dipertahankan).
- [x] **T4.8** Tes: soal RTL, stimulus grup, gambar, opsi panjang.
  - Status: selesai. Paket publish kini membawa `groupId` + `stimulus` (teks tersanitasi & arah) per soal. Tes menambah: soal RTL via API, opsi bergambar (media milik sekolah), teks opsi 2000 karakter diterima / 2001 ditolak, stimulus grup tersanitasi dan muncul di `answer_key` paket. Unit fixture paket diperbarui.

**Gate M4:** satu paket ujian 50 soal dari file contoh berhasil dibuat & dipublikasikan.
  - Verifikasi teknis 2026-12-09 (data uji dihapus): impor `samples/SOAL_ASAS_INFORMATIKA_7_GANJIL_2025-2026.docx` → 47 soal (kunci belum ada di file), +3 soal via API = 50 soal; ujian kelas VII A dengan 2 siswa; publish → `201`, versi 1, 50 soal, checksum + signature, 2 peserta dibuat. Publish kini menolak soal tanpa tepat satu kunci (`QUESTION_WITHOUT_KEY`). Sisa gate "nyata": 50 soal dengan kunci dari guru dan publikasi di sekolah pilot.

---

## M5 — Aplikasi Ujian Flutter (Minggu 7–9)

- [x] **T5.1** Scaffold Flutter: auth, penyimpanan token aman, routing per peran, tema.
  - Status: selesai. Flutter 3.50 (`material_ui`), `apps/mobile` dengan login kode sekolah, sesi dipulihkan lewat refresh token di `flutter_secure_storage`, auto-refresh 401, gate ganti password, tema Material 3 light/Deep Pine Slate mengikuti sistem dengan font lokal Plus Jakarta Sans + Noto Naskh Arabic, halaman beranda menampilkan peran. Base URL bisa dioverride `--dart-define=API_BASE_URL`. Android INTERNET + label "Ruang Didik"; iOS display name. CI menambah job `mobile` (dart format, analyze, test). 3 tes widget/unit hijau.
- [ ] **T5.2** Daftar ujian + unduh paket + verifikasi checksum + cache gambar.
  - API peserta siap (T5.2a): `GET /v1/participant/exams` (hanya ujian terbit), `GET /v1/participant/exams/:id/package` (paket tanpa kunci jawaban + checksum/signature + seed acak + `serverNow`), `POST .../session` (token 32 byte hanya dikembalikan sekali, hash disimpan, deadline dijepit durasi & jadwal selesai). Hanya akun siswa (`NOT_STUDENT`), peserta void/expired ditolak, submitted → 409. Sisi Flutter (T5.2b): layar daftar ujian, unduh paket via `raw` + `contentChecksum` (SHA-256 diverifikasi sebelum disimpan), penyimpanan di direktori aplikasi, tombol unduh ulang, status "Siap offline". Sisa: cache gambar (paket masih memakai `contentMediaId`, butuh URL media dari server) dan mulai sesi (T5.3).
- [x] **T5.3** Mulai sesi: token, `serverDeadlineAt`, offset waktu, `shuffleSeed`.
  - Status: selesai. Setelah paket "Siap offline", tombol **Mulai** memanggil `POST /participant/exams/:id/session`; token sesi disimpan di memori, offset jam dihitung dari `serverNow` + midpoint latensi, layar sesi menampilkan hitung mundur berdasarkan `serverDeadlineAt` (bukan jam perangkat). `shuffleSeed` diterima untuk dipakai di T5.4. Tes unit offset & format sisa waktu.
- [x] **T5.4** UI ujian: satu soal/layar, navigasi nomor, indikator terjawab, RTL, zoom gambar.
  - Status: selesai. Urutan soal/opsi deterministik dari `shuffleSeed` (Fisher-Yates ber-seed, sama di semua perangkat), satu soal per layar, stimulus grup, arah RTL/LTR, pilih opsi, navigasi Sebelum/Berikut + lembar nomor (warna terjawab/aktif), timer server. Paket kini membawa `shuffleQuestions/Options`, `stemMediaUrl`, `contentMediaUrl`; gambar dapat di-zoom (`InteractiveViewer`). Jawaban masih di memori; persist/outbox menyusul T5.5.
- [x] **T5.5** SQLite lokal: jawaban, outbox, status sesi; autosave tiap perubahan.
  - Status: selesai (sqflite). Tabel `answers` (opsi, `is_flagged`, revisi) dan `outbox` satu baris per soal; setiap pilih opsi/tandai ragu langsung disimpan lokal, indikator awan "tersimpan" vs "N menunggu sinkronisasi", jawaban dipulihkan saat sesi dibuka lagi. Tes DB: revisi naik, dedupe outbox, isolasi per ujian. Token sesi masih di memori (resume T5.7); sinkronisasi ke server menunggu endpoint submit T6.1.
- [ ] **T5.6** Event integritas + `FLAG_SECURE` (Android) + deteksi screenshot (iOS).
  - Sebagian selesai. API: `POST /v1/participant/exams/:id/events` (batch ≤50, idempoten per `event_uuid`, tipe enum, hanya peserta). Flutter: outbox event SQLite, kirim saat sesi dibuka/resume, event `app_background/app_foreground` dari lifecycle, `clock_tamper` via pembanding Stopwatch monoton (ambang 60 dtk), kanal `simos/integrity` untuk screenshot. Android `FLAG_SECURE` aktif (screenshot & rekaman layar diblokir). **Belum**: pemicu screenshot native iOS (UIApplication.userDidTakeScreenshotNotification) — perlu kode Swift dan build Xcode; belum bisa diverifikasi di server ini.
- [x] **T5.7** Submit manual/otomatis + resume setelah app mati + `pending_submit`.
  - Status: selesai. Resume lewat penanda sesi di secure storage (token ikut disimpan); beranda menampilkan "Ujian belum selesai". Tombol **Kirim** (ikon) dengan konfirmasi, auto-submit saat waktu habis (reason `timeout`), dan bila gagal/offline penanda menjadi `pendingSubmit` + token dipertahankan; beranda menampilkan **"Jawaban belum terkirim" → Kirim jawaban** untuk mencoba lagi. Setelah sukses: marker, jawaban, outbox, dan event dibersihkan, skor ditampilkan. Token berputar saat resume; submit memakai token terakhir.
- [ ] **T5.8** Tes integrasi: offline 15 menit, kill app, jam diubah, dua perangkat.
  - Sebagian otomatis: payload submit (revisi/flag), jawaban bertahan setelah database ditutup–dibuka, checksum paket, offset jam + format, shuffle deterministik, serta sisi server (submit idempoten, token salah, late). Sisa manual di perangkat: 15 menit offline lalu kirim, aplikasi dibunuh saat sesi lalu resume, jam perangkat diubah (event clock_tamper), dua perangkat memakai sesi yang sama (token lama harus ditolak).
- [ ] **T5.9** Kunci layar saat ujian (mode ujian) + panduan siswa 1 halaman.

**Gate M5:** ujian percobaan 1 kelas di lab sekolah; tidak ada jawaban hilang.

---

## M6 — Skoring, Hasil, Monitor (Minggu 9–10)

- [x] **T6.1** Endpoint submit (snapshot jawaban penuh) + skoring dari `answer_key` snapshot + idempoten; jawaban late tidak dinilai tanpa `rescore`.
  - Status: selesai. `POST /v1/participant/exams/:id/submit` wajib menyertakan token sesi (dicocokkan dengan hash), snapshot jawaban di-upsert (revisi `greatest`, `is_late`), skor berbobot 0–100 dari `answer_key` paket, status jadi `submitted`, token sesi dihapus, audit `participant.submitted`. Submit ulang → `200` idempoten dengan skor tersimpan. Lewat deadline → semua jawaban `is_late` dan skor 0 (rescore menyusul). Tes unit skoring 2 + integrasi 2 (token salah, idempoten, late).
- [x] **T6.2** Kebijakan rilis hasil (`immediate|after_window|manual`) + `POST /exams/:id/release-results`.
  - Status: selesai. Helper `isResultReleased` (unit test). `GET /v1/participant/exams/:id/result` → `released`, kebijakan, waktu rilis; skor hanya dikirim bila sudah rilis (`NOT_SUBMITTED` 409). Respons submit kini **menyembunyikan skor** sampai hasil dirilis. `POST /v1/exams/:id/release-results` (admin, `exam.publish`) idempoten, menolak ujian non-terbit, audit `exam.results_released`; daftar peserta memuat `resultRelease/resultsReleasedAt/resultReleased`. UI app menampilkan "menunggu rilis" bila skor belum tersedia.
- [x] **T6.3** Rekap hasil JSON + ekspor XLSX/PDF (worker Python atau Node).
  - Status: selesai. `GET /v1/exams/:id/results?format=json|xlsx|pdf` (`exam.read`) mengembalikan ringkasan (peserta, selesai, rata-rata, tertinggi/terendah, jumlah lulus bila KKM diisi, total flag) dan baris per siswa (nama, NISN, kelas aktif, status, skor, benar/total, waktu kirim, flag). XLSX via `exceljs`, PDF via `pdf-lib` (potret tabel, multi-halaman); ekspor diaudit `exam.results_exported`. Sekaligus memperbaiki filter status daftar ujian yang masih memakai enum status soal. Dependency baru: `exceljs`. Tes integrasi (JSON/XLSX/PDF, izin, isolasi tenant).
- [x] **T6.4** Monitor pengawas: status peserta, progress, flag, perpanjang waktu, submit paksa.
  - Status: selesai (API). `GET /v1/exams/:id/monitor` (`exam.read`): ringkasan total/diundang/mengerjakan/selesai/flag dan per peserta (kelas, waktu mulai/kirim, deadline, skor, jumlah terjawab, ragu, flag integritas dari event screenshot/clock/duplicate). `POST …/participants/:pid/extend` (`exam.manage`, 1–120 menit + alasan, menulis `exam_deadline_extensions`, audit). `POST …/participants/:pid/force-submit` menilai jawaban tersimpan saat itu, idempoten, audit. Tes integrasi 3.
- [x] **T6.5** Web: halaman hasil + unduh rekap; halaman monitor.
  - Status: selesai. Dialog **Hasil & Monitor** dari daftar ujian: tab Hasil (ringkasan, tabel per siswa, unduh XLSX/PDF, tombol **Rilis hasil** untuk `exam.publish`) dan tab Monitor (ringkasan status/flag, tabel progress/ragu/flag/batas waktu, tombol **Perpanjang** dengan alasan dan **Submit paksa** dengan konfirmasi). Tombol aksi hanya tampil sesuai izin; data di-refresh manual.
- [x] **T6.6** Tes: skor 100 jawaban cocok dengan kunci; submit ganda tidak menggandakan.
  - Status: selesai. Unit `gradeAnswers` menambah kasus 100 soal benar → skor 100; integrasi submit ganda mengembalikan skor tersimpan tanpa baris jawaban ganda (unique peserta+soal, `alreadySubmitted`). Force-submit juga idempoten.

**Gate M6:** hasil ujian percobaan diekspor & diverifikasi manual oleh guru.

---

## M7 — Hardening + Ujian Nyata (Minggu 10–12)

- [x] **T7.1** Load test 500 siswa submit bersamaan (k6); perbaiki bottleneck.
  - Status: selesai. Seed `apps/api/scripts/loadtest-seed.ts` (sekolah `LOADTEST` sementara: 500 peserta, 50 soal, sesi + access token siap) dan skrip k6 `deploy/loadtest/submit.js` (500 VU, satu submit per peserta). **Baseline:** 500 submit selesai 3,2 dtk, p95 3,0 dtk, 157 req/dtk, 0 gagal. **Setelah perbaikan:** upsert jawaban digabung dari 50 query menjadi satu `insert … select unnest(...)` per submit → selesai 2,0 dtk, p95 1,8 dtk, 255 req/dtk, 0 gagal. Data uji dihapus setelah pengukuran. Tidak diuji: login Argon2 massal dan submit lewat Cloudflare (pengukuran langsung ke API loopback).
- [x] **T7.2** Suite keamanan: IDOR antar-siswa, RLS antar-sekolah, rate limit, token.
  - Status: selesai. `security.integration.test.ts`: token kosong/rusak/tanda tangan salah/kedaluwarsa/`alg:none` → 401; IDOR siswa (paket, hasil, dan daftar ujian siswa lain → 404/tidak tampil; token sesi peserta lain ditolak 401); batas tenant lewat API (monitor, results, QR per siswa/kelas, export kredensial, pembuatan siswa, daftar siswa/ujian) → 404 atau tidak memuat data sekolah lain. Rate limit login/refresh, pencabutan sesi, dan token platform sudah dicakup `auth.integration.test.ts` + `platform.integration.test.ts`; RLS level DB di `tenant-isolation.integration.test.ts`.
- [x] **T7.3** Observability: log, metrik, alert outbox/error; dashboard dasar.
  - Status: selesai. Log terstruktur pino sudah ada (request id, IP klien, error 5xx). `GET /metrics` (loopback saja) menyajikan total/kelas status + jendela 5 menit (request, 5xx, error rate, p95, rata-rata, RSS, uptime). `GET /v1/platform/metrics` (admin platform + Access) menambah metrik DB lewat fungsi `platform_metrics()` (migrasi `0017`): sekolah/siswa/pengguna/ujian, sesi aktif, outbox pending + umur. Dashboard **Kesehatan sistem** di panel platform. `healthcheck.sh` kini memicu alert error 5xx ≥ 2% (min 50 request), p95 ≥ 2 dtk, outbox > 1.000 atau > 30 menit.
- [x] **T7.4** Backup + uji restore; runbook kejadian (WiFi mati, server down).
  - Status: selesai. Drill restore (`deploy/ops/restore-drill.sh`) dijalankan pada dump `simos-20261210-180329.dump`: 37 tabel, **13 tabel inti dicocokkan jumlah barisnya** (bukan hanya jumlah tabel) dan lolos. Runbook insiden ditambahkan di `docs/08-DEPLOYMENT.md` §10A: server mati, restore dari dump (termasuk urutan `set-app-role.sh` sebelum `pg_restore`), WiFi mati, dan ISP/tunnel putus. Catatan: drill memulihkan ke cluster yang sama (role `app_rw` sudah ada) dan belum menguji skenario cluster baru; dump terbaru tetap harian + WAL.
- [ ] **T7.5** Import data nyata: kelas, siswa, akun, kartu QR.
  - Status: sebagian. Script ops `apps/api/scripts/import-students.ts` membaca ROMBEL (kelas), VALID dan NISN/TTL (data pribadi), mencetak laporan dry-run, lalu `--apply` membuat kelas `7A/7B/8A/8B/9` + 130 siswa + akun di MTSTIENG (rerun aman, kredensial ke file mode 600 di luar repo). 103 siswa ber-NISN, 27 tanpa NISN di sumber. Script `scripts/import-exams.ts` mengimpor 48 ujian draft ASAS (16 mapel × kelas 7/8/9, 2.086 soal, 2.030 berkunci) dengan jadwal placeholder 23 Nov 2026 10:00, kelas sesuai tingkat. Web: tombol **Unduh kredensial** per kelas (`POST /v1/students/credentials/export`, izin `user.reset_password`) mereset password seluruh siswa aktif di kelas, mencabut sesi, mencatat audit, dan mengunduh CSV sekali; kartu kredensial satu pengguna dan admin sekolah platform juga punya unduh CSV. Kartu QR massal per kelas tersedia (satu PDF A4, 8 kartu/halaman) dan belum dicetak. **Gambar soal docx** ikut diimpor (82 berkas media, 63 soal bergambar: stem/opsi via `stem_media_id`/`content_media_id`); re-import memakai `--replace` (hanya exam draft tanpa peserta). Total menjadi 2.206 soal, 2.139 berkunci, **282 stimulus/grup** menaungi 866 soal (heuristik blok tanpa nomor; guru tetap perlu memeriksa batas grup). PDF-only belum; **cache gambar offline** sudah: gambar paket diunduh saat "Unduh paket" dan dibaca dari berkas lokal saat ujian.
- [ ] **T7.6** **Dry run** ujian penuh di sekolah (50 soal, 90 menit, perangkat nyata).
  - Persiapan selesai: checklist + skenario + kriteria lolos + log ada di `docs/09-RUNBOOK-UJIAN.md` §1. Jadwal massal draft tersedia (`POST /v1/exams/reschedule`, tombol **Jadwal massal**); 48 ujian sudah dijadwalkan ulang ke placeholder 1 Mar 2027 08:00 WIB (90 menit). Daftar ujian menampilkan **jumlah soal tanpa kunci** agar guru tahu ujian mana yang belum bisa diterbitkan. Eksekusi menunggu pengguna (perangkat, guru, siswa).
- [ ] **T7.7** Perbaikan temuan dry run; *freeze* kode 2 hari sebelum ujian.
  - Sebagian (preventif, sebelum dry run): gambar paket di-cache ke disk saat unduh (uji offline bergambar); autosave jawaban ke server tiap 10 detik (`POST /v1/participant/exams/:id/answers`, token sesi, idempoten, `last_seen_at`), outbox mobile di-ack per baris, monitor pengawas auto-refresh 10 detik + kolom **terakhir terlihat**. **Bulk-start** per kelas (`POST /v1/exams/:id/bulk-start`) menetapkan satu deadline untuk semua peserta; sesi siswa yang telat membuka aplikasi memakai deadline itu, bukan diperpanjang. Tombol **Mulai kelas** ada di tab Monitor. Sisa temuan menunggu dry run.
- [ ] **T7.8** Ujian nyata + tim siaga.
  - Runbook H-1/H-0 dan cabang kegagalan ada di `docs/08-DEPLOYMENT.md` §10; checklist dry run di `docs/09-RUNBOOK-UJIAN.md`.
- [ ] **T7.9** **Drill failover** (`08-DEPLOYMENT.md` §10): matikan tunnel, putus kabel ISP → tethering, simulasi listrik putus; catat waktu pemulihan.
  - Persiapan selesai: `deploy/ops/failover-drill.sh` (mode `check` sudah dijalankan: 2 connector, health, DNS, metrik OK; mode `tunnel --yes` mengukur downtime otomatis; `isp`/`power` mencetak langkah manual) + tabel pencatatan di `docs/09-RUNBOOK-UJIAN.md` §2. Eksekusi fisik menunggu pengguna.

**GATE G1 (wajib sebelum P2):**
- [ ] 100% peserta submit; 0 jawaban hilang.
- [ ] Skor cocok dengan kunci (sampel 30 siswa).
- [ ] Tidak ada soal bocor sebelum ujian (audit akses).
- [ ] Retrospektif ditulis; temuan masuk backlog.
  - Template retrospektif + tabel bukti G1 ada di `docs/09-RUNBOOK-UJIAN.md` §3.

---

## M8 — P2 Absensi Harian IoT (April–Juni)

- [x] **T8.1** Migrasi `0018_attendance.sql`: devices, settings, events, daily, corrections, consents, enrollments.
  - Status: selesai. Enum `attendance_status/source/result`, `device_mode/status`; tabel `attendance_devices` (secret AES-GCM + key_version), `attendance_settings`, `attendance_events`, `attendance_daily`, `attendance_corrections`, `biometric_consents` (calendar_days sudah ada di 0009). RLS + policy tenant di semua tabel; permission `attendance.read/correct/manage` + `device.manage` untuk school_admin (read juga principal/guru). Tes isolasi 2 tenant (baca + tolak tulis lintas tenant). `face_enrollments` ditunda sampai image pgvector (T8.11).
- [x] **T8.2** CRUD perangkat + secret hash + rotasi kunci + status.
  - Status: selesai. `GET/POST /v1/devices`, `PATCH /v1/devices/:id` (nama, lokasi, mode), `PATCH /v1/devices/:id/status` (active/inactive/retired), `POST /v1/devices/:id/rotate-key`; semua butuh `device.manage`. Secret perangkat 32 byte acak (base64url) dienkripsi AES-256-GCM dengan `ATTENDANCE_SECRET_KEY` (32 byte hex/base64), disimpan sebagai envelope `v1:iv:tag:ciphertext`; plaintext hanya dikembalikan sekali saat create/rotate. `key_version` naik saat rotasi. Serial unik global (409 `DEVICE_SERIAL_TAKEN`), isolasi tenant lewat `withTenant` + RLS (device tenant lain 404), audit `attendance.device.created/updated/status_changed/key_rotated` tanpa secret/ciphertext. Tes unit crypto 3 + integrasi dua tenant 3; `.env.example` dan `config.ts` mewajibkan `ATTENDANCE_SECRET_KEY`.
- [x] **T8.3** `POST /iot/attendance/batch`: verifikasi device key (secret terenkripsi), dedupe `event_uuid`, tanggal dari `captured_at`, mapping QR, prioritas manual>qr>system, `ON CONFLICT` upgrade baris `system`.
  - Status: selesai. Endpoint `POST /v1/iot/attendance/batch` memakai HMAC-SHA256 (`X-Device-Key` atas `deviceSerial|timestamp|rawBody`) + `X-Device-Timestamp` epoch detik dengan toleransi 5 menit; secret didekripsi per perangkat dalam konteks tenant. Lookup sekolah sebelum konteks tenant memakai fungsi SECURITY DEFINER `attendance_school_by_device` (migrasi `0022`). Batch maks 50 event; respons per `eventUuid` (`accepted|duplicate|unknown|rejected`, alasan, status hadir/terlambat). Tanggal bisnis dihitung dari `captured_at` + zona waktu sekolah; event >7 hari, hari libur, QR tidak dikenal, siswa nonaktif, `source` non-QR, dan absensi terkunci ditolak. Prioritas `manual > qr/face > system`: baris `system` di-upgrade, baris QR/manual tidak ditimpa dan event baru dicatat `duplicate`. Outbox `attendance.recorded` hanya saat baris dibuat/di-upgrade; `last_seen_at` dan `firmware_version` diperbarui. Tes unit protokol 5 + integrasi IoT 4.
- [x] **T8.4** Kalender sekolah + zona waktu + job `absent` harian.
  - Status: selesai. API `GET/PATCH /v1/attendance/settings` (izin baca `attendance.read`, ubah `attendance.manage`) menyimpan `check_in_open`, `late_after`, `absent_after`, `face_threshold`, serta memperbarui `schools.timezone`; validasi urutan waktu dan IANA timezone. API kalender `GET /v1/attendance/calendar?from=&to=`, `PUT/DELETE /v1/attendance/calendar/:day` (`school_day|holiday|event`) dengan audit. Service `runAbsentJobForSchool` / `runAbsentJob` menandai siswa aktif tanpa `attendance_daily` sebagai `absent`/`system` setelah `absent_after` menurut zona waktu sekolah, melewati hari `holiday`, serta Sabtu/Minggu tanpa penanda `school_day`, menulis outbox `attendance.recorded` (`origin: absent_job`), dan idempoten saat diulang. `server.ts` menjalankan job saat startup lalu tiap 5 menit (timer dihentikan saat shutdown). Tes integrasi pengaturan, kalender, dan job 3.
- [x] **T8.5** Koreksi absensi + audit + kunci bulanan.
  - Status: selesai. Migrasi `0023_attendance_month_locks.sql` menambah kunci bulanan per sekolah dengan RLS. API `POST /v1/attendance/corrections` (`attendance.correct`) memperbarui atau membuat `attendance_daily` manual, mencatat `attendance_corrections` before/after + alasan + pelaku, menulis outbox `attendance.recorded` (`origin: correction`), dan audit `attendance.corrected`; koreksi mengikuti `attendance_daily.locked` dan bulan terkunci (`409 ATTENDANCE_LOCKED`). API `GET /v1/attendance/month-locks` (`attendance.read`), `POST/DELETE /v1/attendance/month-locks/:month` (`attendance.manage`) mengunci/membuka bulan dan memperbarui flag `locked` harian dengan audit `attendance.month_locked/unlocked`; idempoten saat kunci ulang. Job `absent` melewati bulan terkunci (`MONTH_LOCKED`). Tes integrasi koreksi, isolasi tenant, dan kunci bulan 3.
- [x] **T8.6** Rekap harian/bulanan + ekspor XLSX.
  - Status: selesai. API `GET /v1/attendance/reports/daily?date=&classId=&format=json|xlsx` dan `GET /v1/attendance/reports/monthly?month=&classId=&format=json|xlsx` (izin `attendance.read`). Rekap harian memuat ringkasan per kelas (`present/late/absent/excused/sick/notRecorded`) dan detail per siswa; rekap bulanan memuat jumlah per status per siswa berdasarkan enrollment aktif terbaru. Filter kelas dibatasi RLS tenant. Ekspor XLSX memakai ExcelJS: harian punya sheet `Rekap Harian` + `Rekap Kelas`, bulanan punya `Rekap Bulanan`; audit `attendance.report_exported`. Tes unit ringkasan 1 + integrasi laporan 3 (JSON, filter, isolasi tenant, XLSX, audit).
- [x] **T8.7** Firmware: WiFi provisioning, NTP, QR decode (quirc), **LCD karakter 20×4 I2C (layout 4 baris)**, buzzer, antrean LittleFS.
  - Status: selesai (build + bring-up hardware). Proyek `firmware/attendance` (ESP-IDF v5.5.7, ESP32-S3 N16R8, flash 16MB, PSRAM octal 8MB) memuat portal SoftAP `SIMOS-2369` dengan form NVS untuk WiFi/API URL/serial/secret, station reconnect, NTP `pool.ntp.org`, kamera OV5640 + decode QR `quirc`, LCD 2004 I2C di GPIO1/2 (auto alamat `0x27/0x3F`), antrean LittleFS `/littlefs/queue` maks 1000 event (write tmp + `fsync` + rename), serta driver buzzer/LED opsional yang nonaktif karena hardware tidak terpasang. Build Docker `espressif/idf:v5.5.7` sukses (app 915 KB, sisa partisi 78%); flash ke `/dev/ttyACM0` berhasil; log boot memverifikasi LCD `0x27`, LittleFS, SoftAP `SIMOS-2369`, dan kamera `OV5640` (PID `0x5640`, SCCB `0x3c`). Belum diuji scan QR nyata dan provisioning WiFi end-to-end; dilanjutkan bersama T8.8/T8.10.
- [x] **T8.8** Firmware: batch sync + backoff + cache token siswa + indikator status.
  - Status: selesai (build + flash; sinkronisasi end-to-end menunggu provisioning WiFi). `sync_manager.c` membaca antrean LittleFS FIFO maks 50 event, menyusun JSON batch, menandatangani HMAC-SHA256 `deviceSerial|timestamp|rawBody`, mengirim HTTPS ke `/api/v1/iot/attendance/batch` dengan certificate bundle, lalu menghapus event hanya jika respons memuat status final (`accepted/duplicate/unknown/rejected`). Backoff eksponensial 1–60 detik + jitter; notifikasi task saat scan baru. Respons server kini menyertakan `studentName`; firmware menyimpannya ke cache `/littlefs/tokens.tsv` dan menampilkan nama di LCD saat scan berikutnya. LCD menampilkan status `MENGIRIM...`, `TERKIRIM`, `GAGAL SINKRON`, atau `MENUNGGU NTP`. Build ESP-IDF sukses (app 1,09 MB) dan flash ke board berhasil; boot tetap mendeteksi LCD, LittleFS, SoftAP, dan OV5640. Belum diuji pengiriman HTTP nyata karena belum ada kredensial WiFi/device secret.
- [x] **T8.9** Web: monitor perangkat, rekap, koreksi.
  - Status: selesai. Tab sidebar **Absensi** (`attendance.read`) memiliki sub-tab **Rekap & Koreksi** dan **Perangkat** (`device.manage`). Rekap mendukung mode harian/bulanan, filter kelas, ringkasan kelas, detail siswa, unduh XLSX, koreksi status + alasan lewat modal (`attendance.correct`), badge/buka-kunci bulan (`attendance.manage`). Perangkat menampilkan daftar dengan filter status/pencarian, status aktif/nonaktif, terakhir terlihat, firmware, daftar/edit perangkat, dan rotasi kunci dengan modal serial + secret sekali tampil. Belum ada UI untuk pengaturan ambang/zona waktu dan kalender absensi.
- [ ] **T8.10** Uji lapangan: 1 gerbang, 1 minggu, offline 1 jam/hari.
- [ ] **T8.11** (Opsional) Face enrollment + match Python + consent; hanya setelah QR stabil.

**GATE G2:**
- [ ] 2 minggu tanpa duplikat; offline 1 jam tersinkron.
- [ ] Rekap cocok dengan koreksi manual.
- [ ] Tidak ada event hilang (audit antrean).

---

## M9 — P3 Keuangan (Juli–September)

- [x] **T9.1** Migrasi `0011_finance.sql`: funds, accounts, periods, sequences, journal, invoices, payments, student_credits, custody, expenses, loans, `idempotency_keys`; semua kolom nominal `numeric(18,2)` + CHECK nilai bulat (`value = trunc(value)`).
  - Status: selesai sebagai `0019_finance.sql`. Enum akun/jurnal/tagihan/pembayaran/periode; tabel komponen dana, akun, periode fiskal, sequence dokumen, jurnal+baris, tagihan+skema, pembayaran+alokasi, kredit siswa, kustodian, pengeluaran, pinjaman+angsuran, pengaturan (ambang principal Rp 1.000.000), idempotency. RLS + policy tenant di semua tabel; permission finance.*. Nominal `numeric(18,2)` + CHECK sisi debit/kredit.
- [x] **T9.2** Trigger: balance deferred, one-side line, immutability, period-open, `next_document_no`.
  - Status: selesai. Trigger balance deferred (`JOURNAL_NOT_BALANCED`), entri/baris posted immutable, dimensi dana wajib untuk revenue/expense/equity dan terlarang untuk asset/liability, posting ditolak di periode tertutup, `next_document_no` atomik. Tes integrasi 6 (balance, immutability, dimensi, periode, nomor, RLS 2 tenant).
- [x] **T9.3** Bagan akun standar saat onboarding + CRUD (tanpa hapus akun bersaldo).
  - Status: selesai (API). `POST /v1/finance/setup` idempoten membuat 9 akun standar (kas TU, bank, pendapatan, ekuitas, kredit siswa, 4 beban), 4 komponen dana (`INFAQ/PENGEMBANGAN/DIKTAT/KESISWAAN`), pengaturan default, dan periode bulan berjalan. CRUD akun/komponen + pengaturan (ambang principal) + periode; hapus akun sistem/akun bertransaksi ditolak. MTSTIENG sudah di-setup (periode Des 2026). UI menyusul T9.11. Tes integrasi 5.
- [x] **T9.4** Skema tagihan + generator idempoten + status + job overdue.
  - Status: selesai (API). CRUD `invoice_schedules` (komponen, tahun/semester, kelas/tingkat, nominal, jatuh tempo, bulanan/sekali). `POST /v1/finance/invoices/generate` idempoten per `(student, komponen, period_key)`; target siswa aktif per kelas/tingkat. Daftar tagihan dengan paid/outstanding + filter status/kelas/pencarian; statement siswa (termasuk saldo kredit); `POST /invoices/mark-overdue` memperbarui tagihan lewat jatuh tempo. Tes integrasi 5.
- [x] **T9.5** Pembayaran + alokasi + kuitansi PDF + void (jurnal balik) + Idempotency-Key.
  - Status: selesai (API). `POST /v1/finance/payments` wajib `Idempotency-Key`, memvalidasi siswa/akun kas/alokasi (tidak melebihi sisa tagihan), membuat jurnal posted (Dr kas; Cr pendapatan per dana; Cr liabilitas kredit bila lebih bayar), kuitansi bernomor atomik, kredit siswa, dan status tagihan partial/paid. `GET /payments/:id/receipt.pdf`; `POST /payments/:id/void` membuat jurnal balik, menghapus alokasi, memulihkan status tagihan, membatalkan kredit, dan menolak periode tertutup. Tes integrasi 8.
- [x] **T9.6** Serah-terima kas + saldo kustodian.
  - Status: selesai (API). `POST/GET /v1/finance/custody-transfers` (cek saldo kas sumber, penerima aktif, jurnal aset antar-akun kas tanpa mengubah saldo dana); `GET /v1/finance/custody-balances` menghitung saldo per komponen dana × kustodian (saldo awal di kustodian KAS_TU, dipindah oleh transfer). Tes integrasi (transfer, saldo kustodian, saldo kurang). UI menyusul.
- [x] **T9.7** Pengeluaran: draft→submit→approve→paid + otorisasi assignment.
  - Status: selesai. API `POST/PATCH/GET /v1/finance/expenses` memakai cakupan dana `finance.expense.record`: pengguna dengan `finance.read` melihat semua, pengguna dengan assignment dana hanya melihat/mengubah pengeluaran dana yang di-assign; `GET /v1/finance/expense-context` mengembalikan dana yang boleh diakses, akun kas/bank aktif, dan ambang persetujuan. `GET /expenses` menyertakan `receipt_url`. Web: pengguna waka hanya melihat tab **Pengeluaran**; dialog pengeluaran mendukung unggah bukti PNG/JPEG/WebP maks 2 MB lewat `/v1/media`, tabel menampilkan **Lihat bukti** atau **Tanpa bukti**, dan `/v1/me` memuat permission assignment agar menu Keuangan muncul. Panel **Sub-role** di halaman Pengguna memiliki bagian **Akses dana pengeluaran** untuk memberi/melepas assignment `finance.expense.record` per komponen dana. Tes integrasi 5 (termasuk scoping dana dan receipt URL) + tes assignment resource tenant.
- [x] **T9.8** Pinjaman: propose→approve→disburse→repay + rekonsiliasi outstanding.
  - Status: selesai (API). `POST/GET /v1/finance/loans`: propose, approve principal (cek saldo dana pemberi; jurnal Dr/Cr EKUITAS_DANA dengan dimensi dana; angsuran tunggal default), `POST /loans/:id/repay` (jurnal balik ekuitas, alokasi ke angsuran, outstanding berkurang, status paid saat lunas, tolak overpay). Tes integrasi (approval, pencairan, cicilan, pelunasan, saldo kurang). UI Pinjaman selesai: tab Pinjaman di Keuangan mencakup pengajuan, persetujuan/pencairan, dan pembayaran angsuran. Rekonsiliasi job harian menyusul.
- [x] **T9.9** Laporan: buku kas, saldo dana, rekap, tunggakan, pinjaman, neraca sederhana, audit trail.
  - Status: selesai. `GET /v1/finance/reports/cash-book`, `fund-balances`, `outstanding`, `payments`, `loans`, `balance-sheet` (aset kas = liabilitas + ekuitas dana, selisih dilaporkan), `audit-trail` (aksi `finance.%` dengan rentang tanggal dan limit), dan `GET /v1/finance/reports/export` (XLSX 7 sheet: Buku Kas, Saldo Dana, Tunggakan, Rekap Pembayaran, Pinjaman, Neraca, Audit Trail; audit `finance.reports.exported`). UI tab **Laporan** menampilkan pinjaman, neraca, audit trail, serta tombol unduh XLSX. Tes integrasi 3 dua tenant.
- [x] **T9.10** Tutup buku + buka kembali (beralasan) + penyesuaian kas.
  - Status: selesai. Migrasi `0020_finance_period_close.sql`: kolom alasan tutup/buka kembali + izin `finance.period.close` untuk `school_admin` dan `principal`. API `POST /v1/finance/periods/:id/close` dan `/reopen` (alasan wajib, audit, menolak status ganda), `GET /v1/finance/cash-balances`, dan `POST /v1/finance/cash-adjustments` (saldo fisik vs buku, jurnal kas vs `EKUITAS_DANA` per komponen dana, menolak selisih nol dan periode tutup). UI tab **Tutup Buku**: saldo kas/bank, daftar periode, dialog tutup/buka kembali beralasan, dan penyesuaian kas. Tes integrasi 3 dua tenant.
- [x] **T9.11** Web: dashboard TU, pembayaran, pengeluaran, pinjaman, laporan.
  - Status: selesai. Menu **Keuangan**: Ringkasan (kas, tunggakan, pembayaran bulan ini, saldo per dana, ambang principal), Tagihan (filter, skema tagihan, generate per periode), Pembayaran (pilih siswa → tagihan terbuka → catat bayar → kuitansi; riwayat pembayaran), Pengeluaran, Pinjaman (pengajuan, persetujuan/pencairan, pembayaran angsuran), Tutup Buku (saldo kas/bank, periode fiskal, tutup/buka kembali beralasan, penyesuaian kas), dan Laporan (buku kas per bulan, tunggakan, rekap pembayaran). Siapkan keuangan untuk sekolah baru.
- [x] **T9.12** Uji rekonsiliasi 1 bulan data sintetis (Python).
  - Status: selesai. `services/reconciliation/month_simulation.py` (stdlib Python) menjalankan 58 jurnal sintetis 30 hari: saldo awal, pembayaran siswa, kredit siswa, pengeluaran, pinjaman dan angsuran, penyesuaian kas, lalu tutup buku. Memeriksa debit = kredit per jurnal dan periode, kas sistem = kas fisik setelah penyesuaian, aset = liabilitas + ekuitas, outstanding pinjaman cocok dengan jurnal, dan posting setelah tutup buku ditolak. Output: debit = kredit Rp 32.745.000; aset Rp 27.995.000 = liabilitas Rp 100.000 + ekuitas Rp 27.895.000; outstanding pinjaman Rp 1.500.000.
- [x] **T9.13** Saldo awal cutover (`source_type='opening'`) + validasi balance + uji restore.
  - Status: selesai. `GET/POST /v1/finance/opening` (`finance.read`/`finance.manage`): sekali posting per sekolah (advisory lock + cek `OPENING_ALREADY_POSTED`), debit saldo kas per akun kas, kredit `PENDAPATAN_DANA` per komponen dana, menolak total tidak sama/nol/akun non-kas/periode tutup, audit `finance.opening.posted`. UI tab **Tutup Buku** punya kartu status dan dialog saldo awal dengan validasi debit = kredit. `deploy/ops/restore-drill.sh` mencakup 22 tabel inti termasuk tabel keuangan; drill pada dump segar ke database scratch: 60 tabel dan 22 tabel inti cocok.

**GATE G3:**
- [ ] Σdebit = Σkredit setiap entri & periode.
- [ ] Saldo dana & kas cocok dengan kas fisik (setelah penyesuaian).
- [ ] 100 pembayaran paralel tanpa duplikat kuitansi.
- [ ] Semua pinjaman punya jejak lengkap.

---

## M10 — P4 Dashboard Wali (Oktober–November)

- [ ] **T10.1** Endpoint `GET /guardian/children` + validasi relasi + tes IDOR.
- [ ] **T10.2** Irisan kehadiran: kalender bulanan + ringkasan (dari P2).
- [ ] **T10.3** Irisan nilai: daftar hasil rilis (dari P1).
- [ ] **T10.4** Irisan tagihan: outstanding, riwayat, kuitansi (dari P3).
- [ ] **T10.5** Notifikasi FCM: check-in, tagihan, pembayaran + preferensi.
- [ ] **T10.6** Cache offline + label "data per".
- [ ] **T10.7** UAT wali 2 anak; perbaikan UX.

**GATE G4:**
- [ ] Data tidak tercampur antar-anak; IDOR 403.
- [ ] Angka konsisten dengan modul sumber (uji silang).
- [ ] UAT selesai; runbook & pelatihan pengguna.

---

## Ringkasan Beban per Minggu (P1)

| Minggu | Fokus | Risiko utama |
|---|---|---|
| 1–2 | Scaffold + tenancy + auth | RLS salah desain |
| 3 | Kredensial + RBAC | race condition penomoran |
| 4–5 | Akademik + siswa | kualitas data impor |
| 6–7 | Bank soal + publish | RTL/gambar, snapshot |
| 7–9 | Flutter ujian | timer & offline sync |
| 9–10 | Skoring + hasil | ekspor PDF/XLSX |
| 10–12 | Hardening + ujian nyata | listrik/WiFi, SDM |

**Aturan pemotongan saat terlambat (berurutan):** impor DOCX → hasil PDF (pertahankan XLSX) → monitor realtime (polling tetap) → UI polish. **Jangan pernah** memotong: RLS, idempotensi, autosave, timer server.

## Backlog Setelah Rilis (tidak masuk gate)

- **Cache izin lintas proses** — `can()` menyimpan keputusan di memori proses (60 dtk); pindah ke Redis bila API dijalankan lebih dari satu instance.
- **Scope resolver sub-role** — `waka_pengembangan` untuk pengeluaran per dana sudah memakai assignment resource `fund_component`; resolver umum untuk `wali_kelas` dan guru mapel masih menunggu penegakan scope akademik.
- **Penegakan `must_change_password`** — ✅ selesai (T2.5 lanjutan): guard menolak rute lain, UI memaksa ganti password di tenant dan platform.
- **Import CSV >200 baris & pencocokan wali** — batas 200 baris/request karena Argon2; untuk 2.000 baris perlu job latar + unduhan kredensial sekali. Wali dicocokkan lewat `guardianId`, belum otomatis lewat nomor telepon (docs/04 F.4).
- **Service token Access** — dibuat saat ada skrip/CI yang perlu memanggil endpoint platform; `curl` biasa tidak bisa menembus Access, perlu policy Service Auth + header `CF-Access-Client-Id`/`CF-Access-Client-Secret`.
- **Role `app_ro`/`migrator`** — dibuat saat service Python read-only dan runner migrasi terpisah benar-benar dipakai; saat ini API memakai `app_rw` dan migrasi memakai owner.
- **Aturan lint berbasis tipe** — larangan `pool.query` hanya mendeteksi variabel bernama `pool`; `const p = new Pool(); p.query(...)` lolos. Naikkan ke `typescript-eslint` type-aware saat modul domain nyata ada.
- **Drill restore hanya membandingkan jumlah tabel**, bukan jumlah baris.
- **Tinjau soal ASAS impor** — 56 soal tanpa kunci: SKI 7 seluruhnya (kunci hanya berupa gambar di RTF), plus beberapa nomor di Fikih 8, IPA 7, Bahasa Inggris 7/9, Bahasa Arab 7/9, IPS 9, Pancasila 8/9, SKI 9. Teks Arab hasil ekstraksi PDF perlu dibaca ulang.
- Esai & koreksi manual, rapor, jadwal pelajaran, payment gateway, portal pendaftaran mandiri, anti-spoof biometrik, analitik lanjutan, aplikasi guru native.
