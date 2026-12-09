# 02 — Arsitektur Sistem & Integrasi

## 1. Prinsip Arsitektur

1. **Satu penulis per data.** Node.js satu-satunya yang menulis ke PostgreSQL. Python hanya membaca (role `app_ro`) dan mengembalikan hasil komputasi.
2. **Tenant adalah konteks transaksi**, bukan filter opsional. Setiap request membuka transaksi dan menetapkan `app.school_id` sebelum query pertama.
3. **Domain events di outbox**, bukan efek samping langsung. Notifikasi, analitik, dan WebSocket berlangganan event.
4. **Offline-first di tepi** (IoT dan aplikasi ujian). Server adalah sumber kebenaran, perangkat adalah antrean.
5. **Idempotensi di semua jalur tulis dari perangkat**: kunci unik per event/jawaban.

## 2. Diagram Komponen (teks)

```
                        ┌──────────────────────────────┐
   Web (React)  ──────► │  API Gateway / Caddy (TLS)   │
   Flutter app  ──────► │  rate limit, auth passthrough │
   ESP32 device ──────► └──────────────┬───────────────┘
                                      │ HTTPS
                        ┌─────────────▼────────────────┐
                        │  Node.js API (Fastify, TS)   │
                        │  modules: auth, tenancy,     │
                        │  academic, exam, attendance, │
                        │  finance, guardian, notify   │
                        │  ┌────────────────────────┐  │
                        │  │ withTenant() tx wrapper│  │
                        │  └───────────┬────────────┘  │
                        └──────┬───────┼───────┬───────┘
                               │       │       │
             ┌─────────────────▼──┐  ┌─▼────┐  ▼
             │ PostgreSQL 16      │  │Redis │  media (/data/media,
             │ RLS + ledger       │  │queue │  paket ujian)
             │ + pgvector         │  │+rate │
             └─────────▲──────────┘  └──┬───┘
                       │ read-only      │ jobs
             ┌─────────┴──────────┐  ┌──▼─────────────────┐
             │ Python FastAPI     │  │ Workers (BullMQ)   │
             │ face, analytics,   │  │ notif, rekap,      │
             │ report generator   │  │ absence job, ekspor│
             └─────────▲──────────┘  └────────────────────┘
                       │ HTTP internal (token)
             ┌─────────┴──────────┐
             │ ESP32-S3 gateway   │
             │ QR decode, queue   │
             │ LCD + buzzer       │
             └────────────────────┘
```

## 3. Tumpukan Teknologi & Batas Modul

### 3.1 Repo (monorepo pnpm)

```
repo/
  apps/
    api/            Node.js 22 + Fastify + TypeScript
    web/            React 19 + Vite + TS + TanStack Query + Tailwind
    mobile/         Flutter 3.x (satu app, shell per peran)
  services/
    vision/         Python 3.12 + FastAPI (face, decode fallback)
    analytics/      Python: rekap, laporan, ekspor berat
  firmware/
    attendance/     ESP-IDF (ESP32-S3) + driver OV5640 + LCD karakter 20×4 (I2C)
  packages/
    shared-types/   tipe DTO & enum (dibangkitkan dari skema Zod)
    api-client/     klien TS untuk web
  db/
    migrations/     0001_init.sql dst. (maju saja)
    seeds/          data demo 2 tenant
  docs/             dokumen ini
  AGENTS.md
  TODO.md
```

### 3.2 Keputusan library (agar diff konsisten)

| Lapisan | Pilihan | Alasan |
|---|---|---|
| HTTP | Fastify + Zod | Skema validasi = sumber tipe, ringan |
| SQL | Kysely | SQL eksplisit, aman untuk RLS & window function ledger |
| Migrasi | `node-pg-migrate` (SQL murni) | Bisa menulis constraint/trigger/Rollback jelas |
| Auth | JWT access (15 mnt) + refresh token rotasi | Sederhana, bisa dicabut |
| Queue | BullMQ + Redis | Retry, delayed jobs, sudah matang |
| Media | Filesystem `/data/media`, disajikan Caddy (`/media/*`) | Gambar soal, kuitansi, dokumen consent; MinIO tidak tersedia publik lagi |
| Testing API | Vitest + Testcontainers Postgres | Uji RLS & ledger nyata |
| Testing web | Playwright (alur kritis) | Ujian, bayar, absensi |
| Testing mobile | `flutter test` + integration_test | Timer, offline, resume |
| Observability | pino (JSON) + OpenTelemetry + Sentry | Trace request, error |
| PDF/XLSX | Python (WeasyPrint/openpyxl) | Generator laporan di satu tempat |

## 4. Kontrak Komunikasi Antar-Layanan

### 4.1 Format umum

- JSON, `snake_case` di DB, `camelCase` di API.
- Semua response sukses: `{ "data": ..., "meta": {...} }`.
- Semua error: `{ "error": { "code": "EXAM_ALREADY_SUBMITTED", "message": "...", "details": {...}, "requestId": "..." } }`.
- Semua endpoint tenant memerlukan header `Authorization: Bearer <jwt>`; `school_id` diambil dari klaim token, **bukan** dari body/query. Guard `requireAuth` memeriksa tanda tangan JWT **dan** baris `sessions` (belum dicabut, belum kedaluwarsa) serta status sekolah aktif pada tiap request — logout/rotasi/penangguhan berlaku seketika, bukan setelah 15 menit. Guard mengisi `request.auth = { userId, schoolId, sessionId, username, fullName, mustChangePassword }`; sekolah nonaktif → `403 SCHOOL_SUSPENDED`.
- `platform_admin` login lewat `POST /v1/auth/platform/login` (tanpa kode sekolah), memakai sesi `school_id NULL` dan konteks `app.role='platform_admin'`. Token platform ditolak `requireAuth`; token tenant ditolak `requirePlatformAuth`. Endpoint platform memakai prefix `/v1/platform/` dan **wajib** berada di balik Cloudflare Access: rute tidak didaftarkan bila `CF_ACCESS_TEAM_DOMAIN`/`CF_ACCESS_AUD` kosong, dan origin memverifikasi `Cf-Access-Jwt-Assertion`.
- Nominal uang dikirim sebagai **integer rupiah** (tanpa sen); nilai pecahan ditolak `400 VALIDATION_ERROR` (D17).

### 4.2 Node ↔ Flutter (ujian)

| Endpoint | Method | Fungsi |
|---|---|---|
| `/v1/auth/login` | POST | Login siswa/wali, kembalikan access+refresh |
| `/v1/me/exams` | GET | Daftar ujian terjadwal untuk siswa |
| `/v1/exams/{id}/package` | GET | URL unduhan paket (signed, 15 menit) + checksum + `serverTime` |
| `/v1/exams/{id}/start` | POST | Buat/aktifkan participant, kembalikan token sesi + `serverDeadlineAt` |
| `/v1/exams/{id}/answers` | POST | Batch jawaban (idempotent per `(participantId, questionId, revision)`) |
| `/v1/exams/{id}/events` | POST | Batch event integritas |
| `/v1/exams/{id}/submit` | POST | Submit final (manual/timeout), hitung skor |
| `/v1/me/results` | GET | Nilai yang sudah dirilis |

Contoh paket (snapshot, ditandatangani HMAC server):

```json
{
  "packageVersion": 3,
  "examId": "…",
  "durationMinutes": 90,
  "shuffleQuestions": true,
  "shuffleOptions": true,
  "questions": [
    {
      "id": "q1", "groupId": "g1", "direction": "rtl",
      "stem": "…", "stemImage": "media/…",
      "options": [
        { "id": "o1", "label": "A", "content": "…", "image": null }
      ]
    }
  ],
  "groups": [{ "id": "g1", "text": "…", "image": null, "direction": "ltr" }],
  "checksum": "sha256:…",
  "signature": "hmac-sha256:…"
}
```

Aturan: **jawaban benar tidak pernah dikirim ke klien.** Skoring hanya di server.

### 4.3 Node ↔ Python (vision & analitik)

| Endpoint | Arah | Payload | Catatan |
|---|---|---|---|
| `POST /internal/vision/embed` | Node → Python | `{ schoolId, studentId, imageRef }` | Kembalikan `embedding[512]`, `quality`, `modelVersion` |
| `POST /internal/vision/match` | Node → Python | `{ schoolId, embedding, candidates[] }` | Kembalikan `bestMatch`, `score`, `thresholdPassed` |
| `POST /internal/analytics/attendance` | Node → Python | `{ schoolId, from, to, classId? }` | Streaming hasil rekap |
| `POST /internal/reports/exam` | Node → Python | `{ schoolId, examId, format: xlsx|pdf }` | Kembalikan signed URL |
| `GET /health` | – | – | Liveness + model version |

- Autentikasi: header `X-Internal-Token` + mTLS di produksi; body selalu memuat `schoolId` dan diverifikasi ulang.
- Python **tidak** menerima kredensial DB tenant; hanya role `app_ro` dengan RLS aktif dan `SET app.school_id`.
- Timeout 5 detik untuk embed/match; fallback: tolak scan dengan pesan "coba lagi".

### 4.4 IoT ↔ Node

`POST /v1/iot/attendance/batch`

```json
{
  "deviceSerial": "ESP32-…",
  "batchId": "uuid",
  "events": [
    {
      "eventUuid": "uuid",
      "qrToken": "…",
      "capturedAt": "2027-04-01T07:12:03Z",
      "source": "qr",
      "matchScore": null
    }
  ]
}
```

- Header `X-Device-Key` (HMAC dari secret perangkat + timestamp) untuk mencegah replay.
- Response berisi status per `eventUuid`: `accepted | duplicate | unknown | rejected`.
- Perangkat **tidak** menghapus event dari antrean sampai menerima status final untuk UUID tersebut.

### 4.5 Domain events (outbox → BullMQ)

| Event | Produsen | Konsumen |
|---|---|---|
| `school.created` | tenancy | provisioning akun awal |
| `user.created` | auth | notifikasi kredensial (internal) |
| `student.enrolled` | academic | pembuatan tagihan (P3) |
| `exam.published` | exam | penyiapan paket, notifikasi siswa |
| `exam.submitted` | exam | skoring, notifikasi, read model |
| `attendance.recorded` | attendance | read model wali, notifikasi |
| `invoice.created` | finance | notifikasi wali |
| `payment.posted` | finance | kuitansi, notifikasi, read model |
| `loan.disbursed` | finance | notifikasi principal, read model |

Outbox ditulis **dalam transaksi yang sama** dengan perubahan domain; worker mengambil dan menandai terkirim. Minimal once, konsumen idempoten.

## 5. Isolasi Multi-Tenant

### 5.1 Lapisan pertahanan (berlapis)

1. **Token** memuat `school_id`; server menolak request tanpa konteks.
2. **Aplikasi**: semua akses lewat `withTenant(schoolId, userId, role, fn)`.
3. **Database**: RLS `USING (school_id = current_setting('app.school_id')::uuid)` pada semua tabel tenant; `WITH CHECK` sama untuk tulis.
4. **Constraint**: semua unique memuat `school_id` (mis. `UNIQUE (school_id, nisn)`).
5. **Tes**: suite otomatis dua tenant untuk setiap endpoint baru (wajib di PR).

### 5.2 Helper transaksi (wajib)

```ts
export async function withTenant<T>(
  ctx: { schoolId: string; userId: string; role: string },
  fn: (trx: Kysely<DB>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.school_id', ${ctx.schoolId}, true)`.execute(trx);
    await sql`select set_config('app.user_id', ${ctx.userId}, true)`.execute(trx);
    await sql`select set_config('app.role', ${ctx.role}, true)`.execute(trx);
    return fn(trx);
  });
}
```

- `set_config(..., true)` = berlaku lokal untuk transaksi (aman untuk connection pool).
- **Larangan**: `pool.query()` langsung di modul domain. Ditegakkan dengan ESLint rule kustom + review.
- Untuk `platform_admin`, konteks `app.school_id` kosong dan `app.role='platform_admin'`; policy hanya membuka tabel `schools` serta baris `users`/`sessions`/`audit_logs`/`outbox_events` dengan `school_id IS NULL`; **tidak ada** akses ke tabel domain.

### 5.2b Bootstrap & autentikasi tanpa konteks tenant

Login tenant terjadi **sebelum** `school_id` diketahui, sehingga RLS tidak boleh menjadi satu-satunya pintu. Satu-satunya fungsi `SECURITY DEFINER` saat ini:

| Fungsi | Dipanggil oleh | Mengembalikan | Grant |
|---|---|---|---|
| `auth_school_by_code(p_code citext)` | `app_rw` | `id` sekolah berstatus `active` | `execute` untuk `app_rw` |

- Setelah kode sekolah resolve, `withTenant(school_id)` dipakai untuk membaca `users` dan `sessions`; tidak ada lookup lintas tenant.
- Login `platform_admin` tidak memakai kode sekolah. `withPlatform()` menyetel `app.role='platform_admin'`, lalu policy `users_platform`/`sessions_platform` hanya membuka baris milik platform (`school_id IS NULL`).
- Rute platform fail closed: hanya didaftarkan bila `CF_ACCESS_TEAM_DOMAIN` dan `CF_ACCESS_AUD` diisi. Setiap request juga diverifikasi terhadap header `Cf-Access-Jwt-Assertion` di origin, bukan hanya mengandalkan edge Cloudflare Access.
- **Konteks tanpa tenant = `app.school_id` tidak diset (NULL)**, bukan string kosong. Semua cast memakai `nullif(current_setting('app.school_id', true), '')::uuid` agar tidak error.
- `platform_admin` **tidak** mendapat grant baca tabel domain. Statistik lintas sekolah nanti diekspos lewat fungsi agregat khusus.
- Role `app_ro` (Python read-only), `migrator`, dan `app_worker` **belum dibuat**; dibuat saat konsumennya benar-benar ada.
- Tidak ada `BYPASSRLS` pada role aplikasi mana pun.

### 5.3 Policy contoh

```sql
-- tabel domain
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE students FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON students
  USING (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  WITH CHECK (school_id = nullif(current_setting('app.school_id', true), '')::uuid);

-- schools: platform admin boleh semua, tenant hanya sekolahnya
ALTER TABLE schools ENABLE ROW LEVEL SECURITY;
CREATE POLICY schools_platform ON schools
  USING (current_setting('app.role', true) = 'platform_admin')
  WITH CHECK (current_setting('app.role', true) = 'platform_admin');
CREATE POLICY schools_tenant ON schools
  USING (id = nullif(current_setting('app.school_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.school_id', true), '')::uuid);
```

Role DB saat ini: `app_rw` (NOSUPERUSER, NOBYPASSRLS). `app_ro`/`migrator` direncanakan, belum dibuat.

## 6. Mekanisme Offline / Retry

### 6.1 IoT (ESP32-S3)

- **Antrean lokal** di LittleFS: file per batch, maksimum 1.000 event, FIFO.
- **Alur**: scan → validasi lokal (format token) → tulis event ke antrean → coba kirim → ack → hapus dari antrean.
- **Backoff**: 1s, 2s, 4s, … maks 60s + jitter. Indikator LCD + buzzer.
- **Idempotensi**: `eventUuid` dibuat di perangkat; server `UNIQUE (school_id, device_id, event_uuid)`.
- **Jam**: NTP saat online; saat offline simpan `captured_at` monotonic (uptime + offset terakhir) dan kirim `deviceUptimeMs` untuk koreksi.
- **Cache token siswa**: daftar `qr_token` aktif per sekolah diunduh berkala (terenkripsi, maks 5.000 entri) agar bisa menampilkan nama saat offline; keputusan akhir tetap di server.
- **Kapasitas**: 1.000 event × ~120 byte ≈ 120 KB, aman di LittleFS.
- **Keamanan**: secret unik per perangkat, disimpan di NVS; rotasi lewat dashboard; nonaktifkan perangkat = tolak semua event.

### 6.2 Flutter ujian (BYOD)

- **Unduh paket** sebelum mulai (saat masih online): JSON + gambar ke cache; verifikasi checksum + signature.
- **Jendela unduh paket**: hanya per peserta, dari `scheduled_start_at − 30 menit` sampai `scheduled_end_at + 10 menit` (atau setelah perpanjangan). Sebelum jendela → 403. Paket dienkripsi *envelope* dengan kunci per peserta (kunci dibungkus kunci server), sehingga ekstraksi dari cache tidak menghasilkan soal yang bisa dibuka di luar aplikasi. Ini menaikkan ambang, **bukan** DRM: perangkat adalah milik siswa.
- **Mulai** memerlukan online (ambil token sesi + `serverDeadlineAt`); setelah itu boleh offline.
- **Fallback saat jaringan mati di awal ujian**: pengawas memakai endpoint `POST /exams/:id/bulk-start` dari satu perangkat yang masih online (atau tethering) untuk mengaktifkan seluruh kelas; server mengembalikan token per peserta yang dibagikan lewat kode aktivasi singkat. Jika server benar-benar tidak terjangkau, ujian **ditunda** — bukan dimulai dengan deadline tebakan.
- **Rumus deadline**: `serverDeadlineAt = min(startedAt + duration, scheduled_end_at)`. Perpanjangan pengawas menambah `extra_minutes` dan boleh melewati `scheduled_end_at` maksimal 120 menit. Tidak ada deadline yang ditentukan klien.
- **Timer** = `serverDeadlineAt` (epoch ms), bukan jam lokal. Offset dihitung saat start: `offset = serverNow − deviceNow` (dikoreksi RTT/2). Jika jam perangkat berubah > 2 menit, catat `clock_tamper`.
- **Autosave** setiap perubahan ke SQLite lokal (tabel `answers(question_id, option_id, revision, updated_at)`).
- **Outbox** untuk jawaban & event; kirim batch setiap 10 detik saat online; idempoten per revision.
- **Submit otomatis** saat deadline; tetap dilakukan offline (status lokal `pending_submit`), lalu disinkronkan. Server menerima bila `server_received_at ≤ deadline + 60s`; selain itu `late` (masih disimpan, ditandai).
- **Resume**: buka app → baca sesi aktif dari server (atau lokal bila offline) → pulihkan jawaban + sisa waktu.
- **Integritas (deteksi)**: `app_background`, `app_foreground`, `screen_off`, `screenshot_attempt` (Android `FLAG_SECURE` mencegah; iOS mendeteksi), `duplicate_session`, `clock_tamper`, `network_lost/restored`, `device_changed`.
- **Batas**: tidak ada remote wipe; tidak ada jaminan anti-cheat. Flag ditampilkan ke pengawas.

### 6.3 Sinkronisasi & konflik

| Data | Kunci idempotensi | Aturan konflik |
|---|---|---|
| Jawaban | `(participant_id, question_id, revision)` | Revision tertinggi menang; ditolak bila participant sudah `submitted` |
| Event integritas | `(participant_id, event_uuid)` | Duplikat diabaikan |
| Absensi | `(school_id, device_id, event_uuid)` | Duplikat diabaikan; `attendance_daily` unik per siswa/tanggal |
| Pembayaran | `Idempotency-Key` per request | Response sama dikembalikan untuk kunci sama |

**Penyimpanan Idempotency-Key bersifat durable** di tabel `idempotency_keys` (bukan hanya Redis), ditulis dalam transaksi yang sama dengan efeknya. Replay dengan key sama mengembalikan respons tersimpan; payload berbeda dengan key sama → `409 IDEMPOTENCY_CONFLICT`; key kedaluwarsa 24 jam. Redis hanya cache baca, boleh hilang.

## 7. Keamanan

- Password Argon2id; token JWT HS256 (rotasi secret 90 hari) atau RS256 bila multi-service.
- Refresh token disimpan hash + device binding; rotasi setiap pemakaian; deteksi reuse → cabut semua.
- Rate limit (Redis, fixed window 1 menit, fail closed): login 5/menit per IP+sekolah+username **dan** 300/menit per IP (longgar karena satu sekolah bisa berbagi satu IP publik); refresh 120/menit per IP; IoT 60/menit per device; ujian answer 1/detik per participant.
- Validasi upload: MIME whitelist, ukuran maks (gambar soal 2 MB), scan antivirus opsional, nama file diacak.
- Sanitasi rich text: subset tag (`b,i,u,sup,sub,br,p,img`), atribut `dir`; tidak ada script/iframe.
- PII: log tidak memuat nama lengkap/NISN; hash untuk korelasi.
- Biometrik: embedding saja (bukan foto) untuk pencocokan; foto enrollment disimpan terenkripsi dengan retensi; consent wali wajib; penghapusan atas permintaan.
- Audit log append-only untuk aksi sensitif (kredensial, nilai, keuangan, izin).
- Backup harian + WAL archiving; uji restore bulanan; RPO 15 menit, RTO 4 jam.

## 8. Deployment & Lingkungan

| Lingkungan | Isi | Data |
|---|---|---|
| `local` | docker compose (Postgres, Redis, API, web; media = filesystem) | seed 2 tenant |
| `staging` | sama, domain terpisah | data sintetis, mirip produksi |
| `production` | Server madrasah (bare metal) + Cloudflare Tunnel + Postgres lokal | data nyata |

Detail topologi, tunnel, firewall, backup, dan runbook ada di **`08-DEPLOYMENT.md`**.

- Migrasi dijalankan sebagai langkah rilis terpisah (`npm run db:migrate`), bukan saat boot API.
- Healthcheck `/health` (DB+Redis), `/ready` (migrasi terakhir).
- Blue/green sederhana: 2 instance API di belakang Caddy, drain koneksi.
- Waktu server UTC; tampilan menggunakan zona `Asia/Jakarta`; tanggal absensi dihitung di zona sekolah (`schools.timezone`).

## 9. Observability

- Log JSON: `requestId`, `schoolId`, `userId`, `route`, `latencyMs`, `errorCode`.
- Metrik: latensi p95 per route, error rate, panjang outbox, umur antrean IoT, jumlah flag ujian, selisih saldo (job harian).
- Alert: error rate > 2%, outbox > 1.000, device offline > 30 menit saat jam sekolah, job rekonsiliasi gagal.

## 10. Strategi Pengujian

| Level | Cakupan | Alat |
|---|---|---|
| Unit | aturan bisnis (kredensial, skor, saldo) | Vitest |
| Integrasi DB | RLS dua tenant, trigger jurnal, constraint | Testcontainers |
| Kontrak | Zod schema ↔ Flutter model | tes snapshot |
| E2E web | onboarding → buat ujian → publish | Playwright |
| E2E mobile | unduh → offline → resume → submit | integration_test |
| Beban | 500 siswa submit bersamaan | k6 |
| Rekonsiliasi | 1 bulan transaksi sintetis | skrip Python |
