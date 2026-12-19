# 04 — Spesifikasi Detail per Fitur

Urutan pengerjaan: **Fondasi → P1 Ujian → P2 Absensi → P3 Keuangan → P4 Dashboard**.
Setiap modul ditulis dengan pola: **Input → Proses/Validasi → Output/API/Event → Edge case → Definition of Done**.

---

# BAGIAN F — FONDASI

## F.0 Multi-Tenant & Konteks Sekolah

**Input**
- Registrasi sekolah: kode, nama, jenjang, alamat, kontak, zona waktu.
- Setiap request terautentikasi: klaim `sub`, `school_id`, `role`, `sub_roles[]`.

**Proses/Validasi**
1. JWT diverifikasi; `school_id` wajib ada kecuali `platform_admin`.
2. Cek status sekolah: `active` (selain itu 403 `SCHOOL_SUSPENDED`).
3. Buka transaksi → `SET LOCAL app.school_id/user_id/role` → jalankan handler.
4. RLS menolak baris di luar tenant, termasuk pada `UPDATE`/`DELETE`.
5. Semua unique constraint memuat `school_id`.

**Output/API**
- `GET /v1/health`, `GET /v1/me` (profil + role + effective permissions).
- Header respons `X-Request-Id`.

**Edge case**
- Token tanpa `school_id` untuk role tenant → 401.
- Kode sekolah duplikat (case-insensitive) → 409.
- Sekolah ditangguhkan → semua sesi dicabut (`sessions.revoked_at`).
- Job lintas tenant (mis. tagihan massal) wajib loop per sekolah, bukan satu query global.

**DoD**
- Suite tes: 2 tenant × 20 endpoint; nol kebocoran.
- Query tanpa `app.school_id` menghasilkan 0 baris atau error.

## F.1 Admin Platform & Onboarding Sekolah

**Input**
- Form sekolah + paket langganan + masa aktif.
- Inisialisasi Admin Sekolah: nama, kontak, (username & password digenerate).

**Proses**
1. `platform_admin` membuat sekolah (transaksi khusus, policy `schools_platform`).
2. Sistem membuat `credential_sequences` untuk 5 peran + akun `school_admin` pertama.
3. Password sementara ditampilkan **sekali**; `must_change_password=true`.
4. Audit log `school.created`, event `school.created`.

**Output/API**
- `POST /v1/platform/schools`
- `PATCH /v1/platform/schools/:id/status`
- `POST /v1/platform/schools/:id/admin`
- `GET /v1/platform/schools?status=&q=`

**Edge case**
- Kode sekolah sudah dipakai → 409, tidak boleh menimpa.
- Ganti status ke `suspended` → cabut sesi + tolak login.
- Admin Platform tidak bisa membaca tabel domain sekolah (dites).

## F.2 Auto-Generate Kredensial

**Input**
- Jenis akun, nama, sekolah, peran.
- Opsional: NISN/NIS untuk siswa, relasi wali.

**Proses**
1. Ambil nomor atomik dari `credential_sequences` (`UPDATE ... RETURNING`).
2. Susun username `{KODE}-{ROLE}-{NNNNN}`.
3. Generate password 12 karakter; hash Argon2id.
4. Simpan `users` + `user_roles` (+ `user_sub_roles`).
5. Catat `credential_issuances`; kembalikan password plaintext **hanya di respons ini**.
6. Event `user.created` untuk notifikasi internal (tidak pernah memuat password).

**Output/API**
- `POST /v1/users` → `{ username, temporaryPassword, mustChangePassword: true }`
- `POST /v1/users/:id/reset-password`
- `POST /v1/auth/change-password`
- `POST /v1/auth/platform/change-password` (akun platform, `school_id NULL`; `/v1/auth/platform/me` untuk identitas)
- `GET /v1/users?role=&q=` (tanpa password)

**Validasi**
- Password tidak boleh sama dengan username.
- Panjang minimum 12 saat ganti sendiri.
- Username tidak dapat diubah.
- Reset mencabut semua `sessions` user.

**Edge case**
- Dua request bersamaan → nomor berbeda (uji dengan 50 request paralel).
- Transaksi gagal setelah nomor diambil → nomor bolong (diterima), tidak boleh duplikat.
- Sekolah tanpa `ADM` pertama → onboarding gagal dengan pesan jelas.

## F.3 RBAC + Assignment Dinamis

**Input**
- Sub-role global (dikelola platform) atau kustom sekolah + mapping izin sub-role.
- `user_sub_roles` (banyak), `assignments` (permission + resource + effect + masa berlaku).

**Proses**
1. `can(actor, permission, resource)`:
   - deny assignment aktif → false;
   - grant assignment aktif → true;
   - permission dari sub-role (global atau sekolah) → true;
   - permission dari role → true;
   - selain itu false.
2. Hasil di-cache ≤ 60 detik per `(userId, permission, resourceId)`, invalidasi saat assignment atau mapping izin sub-role berubah.
3. Middleware route mendeklarasikan permission yang dibutuhkan; tidak ada pengecekan role ad-hoc.

**Output/API**
- `GET /v1/users/:id/permissions` (efektif, untuk UI, termasuk detail sub-role).
- `GET /v1/roles`, `GET /v1/permissions` (matriks peran dasar + katalog izin, read-only).
- CRUD sub-role sekolah: `POST /v1/sub-roles`, `PATCH /v1/sub-roles/:id`, `DELETE /v1/sub-roles/:id`.
- CRUD sub-role global: `/v1/platform/sub-roles` (platform admin, termasuk mapping izin).
- `POST /v1/users/:id/sub-roles` (body `subRoleId` atau `code`), `DELETE /v1/users/:id/sub-roles/:code` (`:code` boleh ID sub-role).
- `POST /v1/assignments`, `DELETE /v1/assignments/:id`.

**Edge case**
- Assignment untuk resource yang bukan milik sekolah → 400.
- `deny` + `grant` pada permission sama → deny menang.
- Assignment kedaluwarsa → tidak dihitung (tes waktu).
- Perubahan mapping izin sub-role langsung berlaku pada request berikutnya.
- Kode sub-role unik di cakupannya (global atau per sekolah); tenant tidak boleh memakai kode yang sama dengan sub-role global.
- Tenant hanya bisa membaca sub-role global; ubah/hapus ditolak 403.
- Sub-role yang masih dipakai pengguna tidak dapat dihapus (409 `SUB_ROLE_IN_USE`).

## F.4 Pendaftaran Siswa & Wali

**Input**
- Data siswa: nama, NISN/NIS, gender, tanggal lahir, alamat, foto (opsional), kelas.
- Data wali: nama, telepon, relasi; opsi tautkan ke siswa yang sudah ada.
- Import CSV (maks 200 baris per unggahan; 2.000 baris butuh job latar).

**Proses**
1. Validasi NISN unik per sekolah (jika diisi).
2. Buat `users` siswa + `students` + `qr_token` acak (32 byte base64url).
3. Buat/tautkan `guardians` + `guardian_students` (satu wali banyak anak).
4. Buat `student_enrollments` pada tahun ajaran aktif.
5. Password sementara untuk siswa dan wali ditampilkan satu kali (CSV unduh sekali).
6. Event `student.enrolled`.

**Output/API**
- `POST /v1/students` (dengan `guardian` opsional/`guardianId`).
- `POST /v1/students/import` → laporan per baris (`ok|error`).
- `GET /v1/students/:id` (profil + wali + kelas + QR).
- `POST /v1/students/:id/guardians`
- `GET /v1/students/:id/qr-card.pdf`

**Edge case**
- NISN ganda dalam file → baris kedua ditolak, baris lain tetap diproses.
- Wali sudah ada (telepon sama) → tautkan, jangan buat akun baru.
- Siswa pindah kelas → enrollment baru, yang lama `transferred`.
- Foto gagal diunggah → siswa tetap dibuat, foto opsional.
- QR token tidak boleh berisi NISN (privasi).

## F.5 Inti Akademik

- CRUD tahun ajaran (hanya satu `is_active`), semester, kelas, mapel.
- Penugasan guru–mapel–kelas untuk tahun ajaran.
- Kalender hari sekolah/libur (`calendar_days`).
- **DoD:** guru hanya bisa membuat soal untuk mapel yang ditugaskan (`teaching_assignments`).

---

# BAGIAN P1 — APLIKASI UJIAN (Maret 2027)

## P1.1 Bank Soal

**Input**
- Soal PG: stem (rich text), gambar stem (opsional), 2–5 opsi, satu kunci, bobot.
- Stimulus: teks + gambar, dipakai bersama beberapa soal (grup).
- Arah teks per field: `ltr` / `rtl`.

**Editor (web)**
- Toolbar minimal: bold, italic, underline, sup, sub, daftar, sisip gambar.
- Tombol arah teks per blok; pratinjau Arab dengan font **Amiri** / **Noto Naskh Arabic**.
- Penyimpanan sebagai HTML tersanitasi (subset tag) + `direction`.
- Validasi: tepat satu opsi benar; opsi tidak kosong; stem tidak kosong.

**Impor dari DOCX/CSV (opsional, sangat disarankan untuk pilot)**
- Unggah `.docx` → parser mengusulkan soal (deteksi pola `1.` … `A.`/`أ.`).
- **Wajib review manual** sebelum masuk bank soal; parser tidak boleh auto-publish.
- Format CSV resmi: `subject_code,group_code,stem,option_a..option_d,correct,direction,image_path`.
- Laporan impor: jumlah berhasil/gagal + alasan.

**Output/API**
- `POST /v1/question-groups`, `POST /v1/questions`, `PATCH /v1/questions/:id`
- `POST /v1/questions/import`
- `GET /v1/questions?subjectId=&status=&q=`

**Edge case**
- Soal dengan gambar > 2 MB → ditolak dengan saran kompresi.
- Teks Arab tanpa `dir=rtl` → peringatan di editor (bukan blokir).
- Soal yang sudah dipakai paket ujian → tidak boleh dihapus; hanya `archived`.
- Dua guru mengedit soal sama → optimistic concurrency (`updated_at`), 409 bila bentrok.

## P1.2 Penjadwalan & Publikasi Ujian

**Input**
- Mapel, tahun ajaran, semester, judul, instruksi.
- Pilih soal (manual atau acak dari bank berdasarkan bobot/kesulitan), kelas peserta.
- Durasi (5–240 menit), jendela jadwal (`scheduled_start_at`..`scheduled_end_at`).
- Pengaturan: acak soal, acak opsi, rilis hasil, KKM.

**Proses**
1. Validasi: jumlah soal > 0, semua soal `approved`, setiap soal punya satu kunci.
2. Simpan `exam_questions` (posisi tetap).
3. **Publish** (atomik):
   - buat `exam_package_versions` (snapshot JSON + gambar ke object storage, checksum SHA-256);
   - simpan **`answer_key` (kunci + bobot) di server saja** pada versi paket; paket klien tidak pernah memuat kunci;
   - skoring **selalu** membaca `answer_key` versi paket, bukan tabel `questions`/`question_options` yang bisa berubah;
   - ubah status `published`;
   - buat `exam_participants` untuk semua siswa aktif di kelas terpilih;
   - event `exam.published`.
4. Setelah publish: soal & komposisi **beku**. Perubahan = ujian baru/versi baru (peserta lama tetap memakai versi lama).

**Output/API**
- `POST /v1/exams`, `PATCH /v1/exams/:id`, `POST /v1/exams/:id/publish`
- `GET /v1/exams/:id/participants`

**Edge case**
- Publish dua kali → idempoten (kembalikan versi yang sama).
- Kelas tanpa siswa → publish ditolak.
- Soal diedit setelah publish → 409 `EXAM_FROZEN`.
- Jadwal tumpang tindih untuk siswa yang sama → peringatan (boleh, tetapi ditandai).
- Siswa pindah kelas setelah publish → peserta tidak berubah (snapshot).

## P1.3 Aplikasi Ujian Flutter (BYOD)

### Alur siswa
```
Login → Daftar ujian → [Unduh paket] → [Mulai] → Kerjakan → [Submit]
                         (online)       (online)   (boleh offline)
```

**Input**
- Login username/password; pilih ujian; pilih jawaban; event integritas.

**Proses**
1. **Unduh paket** (wajib online): JSON + gambar; verifikasi checksum & signature; simpan di SQLite + cache file.
2. **Mulai** (wajib online): server membuat/mengaktifkan participant, mengembalikan `sessionToken`, `serverDeadlineAt`, `shuffleSeed`, `serverTime`.
3. **Kerjakan offline**: soal diacak deterministik dari seed; timer = `serverDeadlineAt − (deviceNow + offset)`.
4. **Autosave** tiap perubahan; outbox dikirim per 10 detik/batch.
5. **Resume**: app dibuka kembali → pulihkan jawaban + sisa waktu; bila sesi server `started`, lanjutkan; bila `submitted`, tampilkan selesai.
6. **Submit** membawa **snapshot jawaban lokal penuh**; server meng-upsert seluruh jawaban, memvalidasi, lalu menghitung skor dalam satu transaksi. Jawaban yang tiba setelah `submitted` disimpan `is_late=true` tetapi **tidak mengubah skor** (butuh `POST /exams/:id/rescore` oleh admin, tercatat). Submit paksa saat siswa offline menandai participant `submitted`; jawaban susulan tidak dinilai.

**Aturan UI**
- Satu soal per layar; navigasi nomor soal; indikator "terjawab/belum".
- Teks `rtl` dirender dengan `Directionality.rtl` + font Arab.
- Gambar: zoom sederhana, cache lokal.
- Tidak ada tombol "kembali" sistem yang keluar tanpa konfirmasi.
- Android: `FLAG_SECURE` (cegah screenshot); iOS: deteksi screenshot.

**Integritas (deteksi, bukan pencegahan)**
| Event | Kapan |
|---|---|
| `app_background` / `app_foreground` | lifecycle |
| `screen_off` | layar mati |
| `screenshot_attempt` | Android dicegah, iOS terdeteksi |
| `clock_tamper` | selisih jam > 2 menit dari offset |
| `duplicate_session` | login kedua saat sesi aktif |
| `network_lost/restored` | konektivitas |
| `device_changed` | device id berbeda |

Flag dihitung (`integrity_flag_count`) dan ditampilkan ke pengawas. **Tidak** menggugurkan otomatis.

**Output/API**
- Lihat §4.2 Architecture.
- Event `exam.submitted` saat submit.

**Edge case**
- Paket belum diunduh saat mulai → mulai ditolak dengan panduan.
- Storage penuh → blokir mulai, minta kosongkan.
- App dibunuh paksa → jawaban tersimpan; resume.
- Deadline lewat saat offline → auto-submit lokal; sinkron kemudian ditandai `late`.
- Jawaban ganda dengan revisi berbeda → revisi tertinggi menang.
- Waktu server dan HP berbeda 30 menit → timer mengikuti server.
- Listrik mati → sama seperti app dibunuh.
- Soal bergambar gagal dimuat → tampilkan placeholder + tombol unduh ulang (bila online).

## P1.4 Skoring, Hasil, Ekspor

**Proses**
- Skor = Σ(bobot soal benar) / Σ(bobot semua soal) × 100, dibulatkan 2 desimal, dihitung **hanya dari `exam_package_versions.answer_key`** (reproducible).
- `correct_count`, `total_count`, `score` disimpan di participant.
- Rilis hasil:
  - `immediate`: setelah submit;
  - `after_window`: otomatis setelah **deadline terakhir seluruh peserta** (termasuk perpanjangan) + 10 menit;
  - `manual`: setelah admin menekan rilis; `results_released_at` dicatat.
- Peserta yang tidak mulai sampai `scheduled_start_at + 30 menit` ditandai `expired` oleh job; tidak masuk rata-rata dan ditampilkan "tidak hadir".
- Ekspor XLSX/PDF: daftar nilai per kelas, rekap per soal (tingkat kesulitan), daftar flag integritas.

**Output/API**
- `POST /v1/exams/:id/release-results`
- `GET /v1/exams/:id/results?format=json|xlsx|pdf`
- `GET /v1/me/results`

**Edge case**
- Siswa tidak hadir → status `expired`, tidak masuk rata-rata (ditandai).
- Submit ganda → idempoten, skor tidak dihitung ulang.
- Soal tanpa kunci (data lama) → publish sudah mencegah; bila terjadi, laporan error.

## P1.5 Monitor Ujian (Pengawas)

- Daftar peserta realtime (polling 10 dtk; WebSocket opsional): status, progress, flag, last seen.
- Aksi: perpanjang waktu (+X menit, beralasan, tercatat), submit paksa, reset sesi perangkat.
- Ekspor daftar hadir ujian.

**DoD P1**
- 1 ujian percobaan penuh (50 soal, 90 menit, 1 kelas) selesai tanpa kehilangan jawaban.
- Uji jaringan putus 15 menit.
- Uji jam perangkat diubah.
- Uji dua perangkat akun sama.
- Hasil ekspor cocok dengan kunci.

---

# BAGIAN P2 — ABSENSI HARIAN IoT

## P2.1 Registrasi & Manajemen Perangkat

**Input**: serial, nama, lokasi, mode (`qr|face|hybrid`).
**Proses**: buat secret acak → enkripsi AES-256-GCM di DB (kunci master `ATTENDANCE_SECRET_KEY`, envelope `v1:iv:tag:ciphertext`, `key_version` naik saat rotasi); secret asli di-flash ke NVS; tampilkan sekali.
**Output/API**: `POST /v1/devices`, `POST /v1/devices/:id/rotate-key`, `PATCH /v1/devices/:id/status`, `GET /v1/devices`.
**Edge case**: serial duplikat global → 409; perangkat nonaktif → semua batch ditolak `DEVICE_INACTIVE`; rotasi kunci → perangkat harus menerima kunci baru (mekanisme pairing ulang).

## P2.2 Scan QR di Gerbang

**Input**: frame kamera OV5640 → decode QR di perangkat (quirc/ZBar port) → `qrToken`.
**Proses**
1. Perangkat mencari token di cache lokal (untuk nama di LCD).
2. Kirim event (batch) ke server.
3. Server:
   - verifikasi device key + timestamp (tolak selisih > 5 menit);
   - cari siswa by `(school_id, qr_token)`;
   - **tanggal bisnis diambil dari `captured_at` yang dikonversi ke zona waktu sekolah**, bukan `received_at`. Event yang terjadi sebelum tengah malam tetap masuk tanggal yang benar meski tersinkron setelahnya; event lebih tua dari 7 hari ditolak `rejected`;
   - cek `calendar_days` (libur → `rejected`/diabaikan);
   - `INSERT` `attendance_events` (unique per device+uuid);
   - upsert `attendance_daily` (unique siswa+tanggal) dengan aturan prioritas: **manual > qr/face > system**;
     - belum ada baris → buat `present`/`late` sesuai jam;
     - baris ada dengan `source='system'` (absen otomatis) → **naikkan** ke `late`/`present` dan catat koreksi otomatis;
     - baris ada dengan `source` qr/face/manual → `duplicate`, tidak mengubah apa pun;
   - event `attendance.recorded` (hanya jika baris dibuat/dinaikkan).
4. Respons per event: `accepted|duplicate|unknown|rejected`.

**Output/API**: `POST /v1/iot/attendance/batch`.

- Header wajib: `X-Device-Timestamp` (epoch detik) dan `X-Device-Key` (hex HMAC-SHA256 atas `deviceSerial|timestamp|rawBody`), toleransi selisih timestamp 5 menit.
- Body maks 50 event per batch; respons berisi `batchId` dan `results` per `eventUuid`: `accepted | duplicate | unknown | rejected` (dengan alasan, `studentName` bila QR dikenali, dan status kehadiran bila diterima).
- Pemrosesan menulis `attendance_events`, memperbarui `attendance_daily` sesuai prioritas, dan menambah outbox `attendance.recorded` hanya saat baris dibuat atau dinaikkan dari `system`.
**Edge case**
- QR tidak dikenal → `unknown`, LCD "Kartu tidak dikenal", tanpa baris absensi.
- Scan kedua hari sama → `duplicate`, tidak mengubah `check_in_at`.
- Datang setelah `late_after` → `late`.
- Datang setelah `absent_after` → `late` + catatan (kebijakan sekolah).
- Perangkat jam salah → `captured_at` audit, keputusan memakai waktu server.
- Batch berisi 50 event, 3 duplikat → yang lain tetap diproses (parsial OK).

**UX perangkat (LCD karakter 20×4)**

LCD hanya teks: 4 baris × 20 kolom, tanpa grafis/warna. Semua umpan balik harus muat dalam 20 karakter per baris.

```
+--------------------+
| MTSWSB  GERBANG 1  |  baris 1: kode sekolah + lokasi
| ONLINE   Q:003     |  baris 2: status jaringan + jumlah antrean
| HADIR    07:12     |  baris 3: hasil scan
| AHMAD FAUZI        |  baris 4: nama siswa (dipotong 20)
+--------------------+
```

- Nilai baris 3: `HADIR`, `TERLAMBAT`, `SUDAH ABSEN`, `TIDAK DIKENAL`, `OFFLINE-SIMPAN`, `COBA LAGI`.
- Tidak ada preview kamera di LCD; panduan arah kartu memakai LED + buzzer (1 beep sukses, 2 beep gagal).
- Nama > 20 karakter dipotong dengan `…`; karakter non-Latin (Arab) tidak didukung LCD → tampilkan `SISWA <kode>`.
- Saat offline: baris 2 `OFFLINE Q:NNN`, baris 3 `OFFLINE-SIMPAN`.

## P2.3 Sinkronisasi Offline

- Antrean LittleFS, maks 1.000 event, FIFO, retry backoff 1–60 dtk + jitter.
- Batch maks 50 event / request.
- Hapus dari antrean hanya setelah status final per UUID.
- Indikator LCD: `online/offline`, jumlah antrean, hasil scan terakhir.
- **DoD**: uji offline 1 jam dengan 100 scan; setelah online semua tersinkron, nol duplikat.
- Firmware T8.8 mengirim batch hingga 50 event ke `/api/v1/iot/attendance/batch` dengan header HMAC dan timestamp, menghapus event dari LittleFS hanya setelah status final, memakai backoff 1–60 detik + jitter, serta menyimpan nama siswa dari respons ke cache token lokal (`/littlefs/tokens.tsv`) untuk ditampilkan di LCD.

## P2.4 Rekap & Koreksi

- Rekap harian per kelas, bulanan per siswa; ekspor XLSX.
- Koreksi: `present/late/absent/excused/sick` + alasan; simpan `before/after`; butuh izin `attendance.correct`; `locked` setelah tutup bulan.
- Job harian menandai `absent` (`source='system'`) untuk siswa tanpa event setelah `absent_after` (kecuali libur). Baris `system` boleh dinaikkan oleh scan berikutnya (lihat P2.2).
- **Edge case**: koreksi saat siswa sudah punya event → mengubah status, bukan menambah baris; koreksi ganda → yang terakhir + audit.

**Output/API pengaturan, kalender, job**
- `GET/PATCH /v1/attendance/settings`: zona waktu sekolah (`schools.timezone`), `checkInOpen`, `lateAfter`, `absentAfter`, `faceThreshold`; GET butuh `attendance.read`, PATCH butuh `attendance.manage`. Urutan waktu wajib `checkInOpen < lateAfter < absentAfter`.
- `GET /v1/attendance/calendar?from=&to=`, `PUT /v1/attendance/calendar/:day` (`school_day|holiday|event`), `DELETE /v1/attendance/calendar/:day`; perubahan butuh `attendance.manage`.
- `POST /v1/attendance/corrections` `{studentId, date, status, reason}` butuh `attendance.correct`: menyimpan `attendance_corrections` (`old_status`, `new_status`, alasan, pelaku), memperbarui `attendance_daily` menjadi `source='manual'` (atau membuat baris manual bila belum ada), menulis outbox `attendance.recorded` (`origin: correction`), dan audit `attendance.corrected`.
- `GET /v1/attendance/month-locks` (`attendance.read`), `POST /v1/attendance/month-locks/:month`, `DELETE /v1/attendance/month-locks/:month` (`attendance.manage`): kunci/buka bulan `YYYY-MM`, menandai `attendance_daily.locked`; koreksi dan job `absent` menolak/melewati bulan terkunci (`409 ATTENDANCE_LOCKED` / skip `MONTH_LOCKED`).
- `GET /v1/attendance/reports/daily?date=&classId=&format=json|xlsx` (`attendance.read`): rekap per kelas dan per siswa untuk satu tanggal.
- `GET /v1/attendance/reports/monthly?month=&classId=&format=json|xlsx` (`attendance.read`): rekap bulanan per siswa (`present/late/absent/excused/sick` dan total tercatat); ekspor XLSX dicatat audit `attendance.report_exported`.
- Web: tab **Absensi** (`attendance.read`) berisi sub-tab **Rekap & Koreksi** (harian/bulanan, filter kelas, unduh XLSX, modal koreksi untuk `attendance.correct`, status/kunci bulan untuk `attendance.manage`) dan **Perangkat** (`device.manage`: daftar status/terakhir terlihat, daftar/edit perangkat, aktif/nonaktif, rotasi kunci, serial + secret sekali tampil).
- Job `absent` berjalan di API setiap 5 menit; memakai zona waktu sekolah, melewati hari `holiday`, serta Sabtu/Minggu tanpa penanda `school_day`; membuat `attendance_daily` `absent`/`system` untuk siswa aktif tanpa baris, dan menulis outbox `attendance.recorded` (origin `absent_job`). Idempoten saat dijalankan ulang.

## P2.5 Face Recognition (Opsional, setelah QR stabil)

- Enrollment: unggah 3 foto → Python menghasilkan 3 embedding → pilih kualitas terbaik → simpan 1 embedding aktif + consent.
- Matching: perangkat mengirim frame (bukan seluruh video) → Python `match` → skor ≥ threshold → event `face`.
- **Tanpa klaim anti-spoof.** Bila skor < threshold → minta scan QR.
- Retensi: foto enrollment disimpan terenkripsi; embedding dihapus saat consent dicabut.
- **DoD**: 50 siswa ter-enroll; akurasi uji terkontrol dilaporkan apa adanya (bukan klaim marketing).

---

# BAGIAN P3 — KEUANGAN (DOUBLE-ENTRY)

## P3.1 Komponen Dana & Bagan Akun

**Input**
- Komponen dana: kode, nama, jenis, restriksi, kustodian default.
- Akun: kode, nama, tipe, saldo normal, `is_cash`, kustodian.

**Proses**
- Onboarding sekolah membuat bagan akun standar:
  - Aset kas: `KAS_TU`, `BANK_UTAMA`, `KAS_<KUSTODIAN>` (dengan `custodian_user_id`)
  - Pendapatan: `PENDAPATAN_DANA` (satu akun; makna dibedakan oleh dimensi dana)
  - Ekuitas: `EKUITAS_DANA` (satu akun; dipakai untuk pinjaman antar-dana dan penyesuaian)
  - Beban: `BEBAN_<KATEGORI>`
  - Liabilitas: `LIAB_KREDIT_SISWA`
- **Dana adalah dimensi, bukan akun.** Tidak ada akun `DANA_<KOMPONEN>`; saldo komponen dihitung dari `v_fund_balances` (`fund_component_id` pada baris jurnal).
- **Konsistensi ditegakkan trigger**: baris akun `revenue/expense/equity` wajib ber-`fund_component_id`; baris `asset/liability` wajib tanpa dana.
- **Aturan**: menambah komponen dana tidak menambah akun; akun sistem tidak bisa dihapus.

**Output/API**
- `POST /v1/finance/funds`, `POST /v1/finance/accounts`
- `GET /v1/finance/accounts/tree`

**Edge case**
- Kode akun duplikat per sekolah → 409.
- Hapus komponen yang sudah punya transaksi → ditolak; nonaktifkan.
- Ganti kustodian default tidak memindahkan saldo historis.

## P3.2 Tagihan Siswa

**Input**
- Skema tagihan: komponen, tahun/semester, kelas/tingkat, nominal, jatuh tempo (tanggal), berulang bulanan/sekali.
- Atau tagihan manual per siswa.

**Proses**
1. Generator membuat `invoices` untuk siswa aktif; idempoten per `(student, komponen, periode)`.
2. Total = `amount − discount_amount`.
3. Status: `open` → `partial` → `paid`; `overdue` dihitung job harian.
4. Event `invoice.created` → notifikasi wali.

**Output/API**
- `POST /v1/finance/invoice-schedules`
- `POST /v1/finance/invoices/generate` (per periode)
- `GET /v1/finance/invoices?status=&classId=&q=`
- `GET /v1/finance/students/:id/statement`

**Edge case**
- Generate dua kali periode sama → tidak membuat duplikat (unique constraint).
- Siswa masuk tengah bulan → kebijakan prorata **tidak** otomatis; admin memilih nominal.
- Siswa pindah kelas → tagihan lama tetap.
- Diskon > nominal → ditolak.

## P3.3 Pembayaran via TU

**Input**
- Siswa, tanggal, metode, akun kas, nominal, alokasi ke satu/lebih tagihan.

**Proses (satu transaksi)**
1. Kunci & ambil `receipt_no` atomik.
2. Validasi Σalokasi = nominal (atau sisanya jadi kredit siswa).
3. Buat `journal_entries` (status `draft`) + baris:
   - `Dr KAS/BANK` (aset, tanpa dana)
   - `Cr PENDAPATAN_DANA` dengan `fund_component_id` untuk tiap alokasi
   - sisa lebih bayar: `Cr LIAB_KREDIT_SISWA` (tanpa dana) + baris `student_credits`
4. Posting entri setelah baris lengkap & balance; simpan `payments` + `payment_allocations`; update status invoice.
5. Event `payment.posted` → kuitansi PDF + notifikasi wali.

**Output/API**
- `POST /v1/finance/payments` (Idempotency-Key)
- `GET /v1/finance/payments/:id/receipt.pdf`
- `POST /v1/finance/payments/:id/void` (jurnal balik + alasan)

**Edge case**
- Bayar lebih → `student_credits` + `LIAB_KREDIT_SISWA`, tampil di statement; dapat dipakai ke tagihan berikutnya (`Dr LIAB_KREDIT_SISWA / Cr PENDAPATAN_DANA`) atau dikembalikan (`Dr LIAB_KREDIT_SISWA / Cr KAS`).
- Bayar tagihan yang sudah `paid` → 409.
- Double submit (tombol dobel) → Idempotency-Key mengembalikan respons sama.
- Void setelah periode tutup → ditolak; buka periode dulu.
- Pembayaran lintas komponen → satu entri, banyak baris kredit dana.

## P3.4 Serah-Terima Kas (Alokasi TU)

**Input**
- Komponen dana, dari akun kas (TU), ke kustodian/akun kas tujuan, nominal, tanggal, penerima.

**Proses**
1. Validasi saldo kas sumber ≥ nominal.
2. Jurnal: `Dr KAS_TUJUAN` / `Cr KAS_TU` (keduanya aset, tanpa dana).
3. Catat `custody_transfers` (komponen + kustodian) untuk pelacakan "dana siapa dipegang siapa".
4. Event `custody.transferred`.

**Output/API**
- `POST /v1/finance/custody-transfers`
- `GET /v1/finance/custody-balances` (per komponen × kustodian)

**Edge case**
- Serah-terima melebihi kas → ditolak.
- "Dipegang penuh TU" → tidak ada transfer; saldo tetap di `KAS_TU`.
- Kustodian nonaktif → transfer ditolak.
- Pengembalian kas ke TU → transfer arah sebaliknya.

## P3.5 Pengeluaran

**Input**
- Komponen dana, kategori, nominal, tanggal, deskripsi, bukti (opsional), pemohon.

**Proses**
1. `draft` → `submitted` → `approved` (principal/kepala_tu) → `paid`.
2. Saat `paid`: pilih `cash_account_id` (default: akun kas kustodian default komponen) dan cek **saldo dana ≥ nominal** serta **saldo kas akun ≥ nominal**. Satu akun kas boleh menampung banyak dana; yang membatasi adalah saldo dana dan saldo kas.
3. Jurnal: `Dr BEBAN_<KATEGORI>` (dengan dana) / `Cr KAS_<KUSTODIAN>` (akun terpilih, tanpa dana).
4. Event `expense.paid`.

**Otorisasi**
- `waka_pengembangan` hanya untuk dana yang di-assign, hanya `record` (tanpa approve).
- `asisten_tu` boleh mencatat, `kepala_tu` menyetujui.

**Edge case**
- Pengeluaran melebihi saldo dana → ditolak (boleh override principal dengan alasan + audit).
- Bukti hilang → boleh, ditandai `no_receipt` pada laporan.
- Void setelah posted → jurnal balik, bukan hapus.
- Dua approval bersamaan → optimistic lock.

## P3.6 Pinjaman Antar-Komponen

**Input**
- Dana pemberi, dana penerima, pokok, tanggal, jatuh tempo, tujuan.

**Proses**
1. `proposed` → `active` (approve principal).
2. Saat pencairan: jurnal `Dr EKUITAS_DANA` (dimensi dana pemberi) / `Cr EKUITAS_DANA` (dimensi dana penerima).
3. Catat `internal_loans` (outstanding = pokok) + jadwal cicilan.
4. Cicilan: jurnal sebaliknya (`Dr EKUITAS_DANA` penerima / `Cr EKUITAS_DANA` pemberi); kurangi outstanding.
5. Job rekonsiliasi harian: `outstanding` vs Σ(jurnal pinjaman − jurnal cicilan); selisih = alert.

**Output/API**
- `POST /v1/finance/loans`, `POST /v1/finance/loans/:id/approve`
- `POST /v1/finance/loans/:id/repay`
- `GET /v1/finance/loans?status=`

**Edge case**
- Pinjaman > saldo dana pemberi → ditolak (kecuali override beralasan).
- Cicilan melebihi outstanding → ditolak.
- Pinjaman ke dana yang sama → ditolak.
- Dana penerima dihapus/nonaktif → pinjaman tetap, tidak bisa dicairkan baru.

## P3.7 Tutup Buku, Laporan, Rekonsiliasi

**Tutup buku**
- `fiscal_periods` per bulan; tutup oleh `kepala_tu`/`principal` dengan alasan.
- Setelah tutup: tidak ada posting baru; koreksi via periode berikutnya atau buka kembali (audit).

**Laporan**
| Laporan | Isi |
|---|---|
| Buku kas | mutasi per akun kas + saldo |
| Saldo per dana | `v_fund_balances` + mutasi |
| Rekap pembayaran | per komponen/kelas/periode |
| Tunggakan | siswa × tagihan belum lunas |
| Pengeluaran | per kategori/dana |
| Pinjaman | pokok, outstanding, cicilan, jatuh tempo |
| Neraca sederhana | aset = Σ kas; liabilitas = kredit siswa; ekuitas = Σ saldo dana (pendapatan − beban, tanpa akun penutup); identitas: aset = liabilitas + ekuitas |
| Audit trail | jurnal + pelaku + waktu |

**Saldo awal (cutover)**
- Saat go-live, admin memasukkan saldo kas per akun dan saldo per komponen dana per tanggal cutover.
- Dibukukan sebagai satu jurnal `source_type='opening'`: `Dr KAS_*` untuk setiap akun kas, `Cr PENDAPATAN_DANA` (dengan dimensi dana) untuk setiap komponen. Σdebit harus = Σkredit; jika tidak → ditolak.
- Setelah diposting tidak dapat diubah; koreksi lewat jurnal penyesuaian.

**Rekonsiliasi kas TU**
- Hitung saldo sistem per akun kas vs fisik (input petugas).
- Selisih wajib beralasan; buat jurnal penyesuaian (bukan edit).

**DoD P3**
- Uji 1 bulan sintetis: Σdebit = Σkredit untuk setiap entri & periode.
- Uji rekonsiliasi: saldo sistem = kas fisik setelah penyesuaian.
- Uji 100 pembayaran paralel: tidak ada nomor kuitansi duplikat.
- Uji tutup buku: posting ke periode tertutup ditolak.

---

# BAGIAN P4 — DASHBOARD WALI MURID

## P4.1 Arsitektur irisan (bukan monolit)

| Irisan | Rilis | Sumber |
|---|---|---|
| P4a Kehadiran | setelah P2 | `attendance_daily` |
| P4b Tagihan & pembayaran | setelah P3 | `invoices`, `payments` |
| P4c Nilai ujian | setelah P1 | `v_exam_results` |

## P4.2 Multi-Anak

- Endpoint `GET /v1/guardian/children` → daftar anak + kelas + foto.
- Pemilih anak di header; state disimpan lokal; tidak perlu login ulang.
- Semua endpoint anak memvalidasi relasi `guardian_students` (bukan hanya `school_id`).

**Edge case**: wali tanpa anak → layar kosong dengan panduan hubungi TU; anak nonaktif → tetap terlihat dengan label; wali dicabut akses → 403 pada request berikutnya.

## P4.3 Kehadiran

- Kalender bulanan (hadir/terlambat/absen/sakit/izin/libur).
- Ringkasan persentase; detail per hari (jam masuk, sumber QR/manual/koreksi).
- **Edge case**: hari ini belum ada data → "belum tercatat", bukan "absen"; koreksi TU langsung terlihat.

## P4.4 Nilai

- Daftar ujian yang hasilnya sudah dirilis; skor, benar/total, status lulus (jika KKM diatur).
- Tidak menampilkan soal/jawaban (hanya nilai).
- **Edge case**: hasil `manual` belum dirilis → tidak muncul; ujian `expired` → ditandai tidak hadir.

## P4.5 Tagihan & Pembayaran

- Total outstanding, daftar tagihan (komponen, periode, jatuh tempo, status).
- Riwayat pembayaran + unduh kuitansi PDF.
- **Edge case**: pembayaran baru tercatat di TU → muncul setelah event `payment.posted`; tagihan `void` disembunyikan; pembayaran `void` ditandai batal.

## P4.6 Notifikasi

- Push (FCM): anak check-in, tagihan baru, pembayaran diterima.
- Preferensi per jenis; token perangkat didaftarkan saat login.
- **Edge case**: token kedaluwarsa → dihapus saat gagal kirim; notifikasi tidak memuat data sensitif di body.

## DoD P4
- Wali 2 anak: data tidak tercampur; uji IDOR (akses ID anak lain → 403).
- Semua angka konsisten dengan modul sumber (uji silang).
- Offline: tampilkan cache terakhir + label "data per …".
