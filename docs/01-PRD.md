# 01 — PRD: SIMOS (Multi-Tenant School Operations Platform)

## 1. Visi & Masalah

**Visi.** Satu platform yang menyatukan administrasi, ujian, kehadiran, dan keuangan lintas madrasah/sekolah, dengan data tiap sekolah terisolasi penuh, akun dibuat otomatis, dan operasi harian tetap berjalan saat jaringan buruk.

**Masalah yang diselesaikan (berurutan sesuai prioritas):**

| # | Masalah | Dampak jika tidak diselesaikan | Modul |
|---|---|---|---|
| M1 | Ujian masih kertas; pengawasan & rekap nilai manual; risiko kebocoran soal | Musim ujian=Maret tidak bisa dilayani | P1 |
| M2 | Absensi harian manual; rekap lambat; sulit dipantau wali | Data kehadiran tidak real-time | P2 |
| M3 | Pembayaran & pengeluaran tersebar di buku/Excel; pinjaman antar-pos tidak terlacak | Uang tidak balance, tidak auditable | P3 |
| M4 | Wali murid tidak punya kanal tunggal untuk kehadiran, nilai, tagihan | Pertanyaan berulang ke TU | P4 |

**Non-goals (eksplisit):**
- Bukan sistem rapor/kurikulum penuh di tahun pertama.
- Bukan LMS (materi, tugas harian, forum).
- Bukan payment gateway otomatis di P3 (pembayaran dicatat TU; integrasi gateway menyusul).
- Bukan sistem penggajian (payroll).
- Bukan anti-cheat yang menjamin; integritas bersifat deteksi.

**Anti-goals (kegagalan meski fitur "jalan"):**
- Ada satu pun kebocoran data antar-sekolah.
- Saldo jurnal tidak balance setelah sebulan operasi.
- Ujian gagal di tengah karena jaringan, tanpa jawaban tersimpan.
- Kredensial awal tidak bisa diberikan ke pengguna dengan aman.

## 2. Persona

| Persona | Kebutuhan utama | Frekuensi pakai | Platform |
|---|---|---|---|
| **Admin Platform** | Daftarkan sekolah, atur langganan/status, buat Admin Sekolah awal | Mingguan | Web |
| **Admin Sekolah / TU** | Kelola akun, siswa, wali, jadwal ujian, pembayaran | Harian | Web |
| **Kepala Sekolah (`principal`)** | Lihat ringkasan, setujui, pantau | Mingguan | Web |
| **Guru/Staf (`teacher_staff`)** | Bank soal, koreksi, absensi, pengeluaran sesuai penugasan | Harian | Web |
| **Siswa** | Ikut ujian, lihat nilai & kehadiran | Musiman/harian | Flutter |
| **Wali Murid** | Pantau anak (bisa >1), tagihan, pembayaran | Harian | Flutter |
| **Petugas TU (`kepala_tu`, `asisten_tu`)** | Terima pembayaran, serah-terima kas, catat pengeluaran | Harian | Web |
| **Perangkat IoT** (aktor non-manusia) | Kirim event absensi, antre saat offline | Kontinu | Firmware |

## 3. Role, Sub-Role, dan Assignment yang Dapat Dikonfigurasi

### 3.1 Model otorisasi (3 lapis)

```
Hak efektif = (grant role) ∪ (grant sub-role) ∪ (grant assignment)
              − (deny assignment, menang atas grant)
```

- **Role** (`user_roles.role`): `platform_admin`, `school_admin`, `principal`, `teacher_staff`, `student`, `guardian`.
- **Sub-role** (`user_sub_roles`): banyak sekaligus, hanya berlaku untuk `teacher_staff` (dan dapat diperluas).
- **Assignment** (`assignments`): grant/deny atas **satu permission** pada **satu resource** (mis. komponen dana tertentu), dengan masa berlaku.
  - Contoh: `waka_pengembangan` diberi `finance.expense.record` pada `fund_component=DANA_PENGEMBANGAN`, tanpa `finance.income.record`.
  - Contoh: `kepala_tu` diberi semua permission keuangan untuk `school` (resource_type=`school`).
- **Deny selalu menang** pada level resource mana pun. Assignment kedaluwarsa otomatis tidak dihitung.
- **Scope sub-role** tidak global. Setiap permission sub-role memiliki *scope resolver*:
  - `wali_kelas` → kelas yang `homeroom_teacher_id = user`;
  - guru mapel → baris `teaching_assignments` miliknya;
  - `waka_pengembangan` → komponen dana yang di-assign (default: tidak ada).
  Sub-role tanpa resolver yang cocok = tidak berlaku (bukan "semua").
- **Assignment level `school`** memenuhi pemeriksaan pada resource anak (`class`, `subject`, `fund_component`). Sebaliknya, assignment pada satu resource **tidak** memenuhi pemeriksaan level sekolah.
- **Deny pada resource anak menang** atas grant pada resource induk.
- Semua pemeriksaan lewat satu fungsi `can(actor, permission, resource)`; tidak boleh ada `if (role === ...)` tersebar di kode.

### 3.2 Katalog sub-role

| Sub-role | Fokus | Default permission (contoh) |
|---|---|---|
| `kepala_tu` | Pimpinan TU | Semua `finance.*` di sekolah; approve pengeluaran |
| `asisten_tu` | Operasional TU | `finance.payment.record`, `finance.custody.transfer`, baca laporan |
| `bendahara` | Pencatatan dana | `finance.*.record`, `finance.report.read` |
| `waka_kesiswaan` | Kesiswaan | `attendance.read`, `attendance.correct.request`, `exam.monitor` |
| `waka_kurikulum` | Akademik | `exam.*` (kecuali publish), `question.*`, `grade.read` |
| `waka_pengembangan` | Dana pengembangan | `finance.expense.record` pada komponen yang ditugaskan saja |
| `wali_kelas` | Perwalian | `attendance.read/correct` untuk kelasnya, `grade.read` kelasnya |
| `pengawas_ujian` | Pengawasan ujian | `exam.monitor`, `exam.event.read`, `exam.participant.force_submit` |

### 3.3 Matriks role × modul (ringkas)

| Modul / Aksi | platform_admin | school_admin | principal | teacher_staff | student | guardian |
|---|---|---|---|---|---|---|
| Kelola sekolah & langganan | ✅ | – | – | – | – | – |
| Inisialisasi Admin Sekolah | ✅ | – | – | – | – | – |
| Kelola akun & reset password | – | ✅ | – | – | – | – |
| Kelola siswa/wali & enrollment | – | ✅ | 👁 | – | – | – |
| Bank soal (buat/edit) | – | – | – | ✅ (mapel sendiri) | – | – |
| Publikasikan ujian | – | ✅ | ✅ | – | – | – |
| Ikut ujian | – | – | – | – | ✅ | – |
| Monitor ujian | – | ✅ | ✅ | ✅ (pengawas) | – | – |
| Lihat hasil ujian | – | ✅ | ✅ | ✅ (kelas/mapel) | ✅ (sendiri) | ✅ (anak) |
| Absensi harian | – | ✅ | 👁 | ✅ (wali kelas) | 👁 (sendiri) | 👁 (anak) |
| Koreksi absensi | – | ✅ | – | ✅ (kelas) | – | – |
| Catat pembayaran | – | ✅ | – | ✅ (TU/bendahara) | – | – |
| Catat pengeluaran | – | ✅ | – | ✅ (sesuai assignment) | – | – |
| Serah-terima kas | – | ✅ | – | ✅ (TU) | – | – |
| Pinjaman antar-komponen | – | ✅ | ✅ (approve) | – | – | – |
| Lihat tagihan & riwayat bayar | – | ✅ | 👁 | – | 👁 (sendiri) | 👁 (anak) |

Legenda: ✅ penuh, 👁 baca saja, – tidak ada.

## 4. Aturan Auto-Generate Username & Password

### 4.1 Format username

```
{KODE_SEKOLAH}-{KODE_PERAN}-{NNNNN}
```

| Peran | Kode | Contoh (sekolah `MTSWSB`) |
|---|---|---|
| `school_admin` | `ADM` | `MTSWSB-ADM-00001` |
| `principal` | `KEP` | `MTSWSB-KEP-00001` |
| `teacher_staff` | `GRU` | `MTSWSB-GRU-00042` |
| `student` | `SIS` | `MTSWSB-SIS-00123` |
| `guardian` | `WAL` | `MTSWSB-WAL-00010` |

- `platform_admin` **tidak** memakai prefix sekolah (dibuat manual oleh operator, di luar tenant).
- `KODE_SEKOLAH` unik global, 3–8 karakter alfanumerik uppercase, dibuat saat onboarding.
- Nomor urut **per sekolah per peran**, 5 digit, zero-padded, **atomik** (lihat §4.3), tidak pernah dipakai ulang meski akun dihapus.
- Username **imutabel** setelah dibuat; unik case-insensitive.

### 4.2 Password

- Dibuat sistem: 12 karakter, alfabet tanpa karakter ambigu (`23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz`), minimal 1 huruf besar, 1 kecil, 1 angka.
- Disimpan **hanya sebagai hash** (Argon2id; fallback bcrypt cost ≥ 12).
- Ditampilkan **sekali** setelah pembuatan (dialog/salin/unduh CSV satu kali) — tidak bisa dilihat lagi.
- `must_change_password = true` pada login pertama.
- Reset oleh Admin Sekolah menghasilkan password sementara baru (sekali tampil) + mencabut semua sesi + audit log.
- Tidak ada password default yang sama untuk banyak akun.

### 4.3 Penomoran atomik

```sql
-- dalam transaksi pembuatan akun
UPDATE credential_sequences
   SET last_value = last_value + 1, updated_at = now()
 WHERE school_id = $1 AND role_key = $2
RETURNING last_value;
```

Baris dikunci (`FOR UPDATE` implisit) sampai transaksi selesai ⇒ aman terhadap race condition. Jika baris belum ada, `INSERT ... ON CONFLICT DO NOTHING` lalu ulangi `UPDATE`. Nomor yang gagal karena rollback tidak menghasilkan celah yang bermasalah (boleh ada celah, tidak boleh duplikat).

### 4.4 Edge case kredensial

| Kasus | Perilaku |
|---|---|
| Dua admin membuat akun bersamaan | Nomor berbeda; tidak ada duplikat (unique constraint + row lock) |
| Sekolah ganti kode | Ditolak setelah ada akun; kode bersifat permanen |
| Nama siswa sama / tanpa NISN | Username tetap unik (nomor urut), bukan dari nama |
| Akun dinonaktifkan | Username tidak dipakai ulang |
| Password lupa | Reset oleh admin sekolah (bukan email self-service di P1) |
| Wali dengan 2 anak | Satu akun wali, dihubungkan ke 2 siswa (bukan 2 akun) |

## 5. User Stories per Prioritas

Format: **US-{fase}-{nn}** — *Sebagai … saya ingin … agar …*
Setiap US punya acceptance criteria di §6.

### F0 — Fondasi Multi-Tenant

| ID | Story |
|---|---|
| US-F0-01 | Sebagai Admin Platform, saya ingin mendaftarkan sekolah baru beserta kode unik, agar sekolah bisa langsung dipakai tanpa menyentuh DB. |
| US-F0-02 | Sebagai Admin Platform, saya ingin menangguhkan sekolah, agar sekolah nonaktif tidak bisa login. |
| US-F0-03 | Sebagai pengguna, saya ingin data saya tidak pernah terlihat oleh sekolah lain. |
| US-F0-04 | Sebagai operator, saya ingin setiap akses DB otomatis terikat ke satu sekolah. |

### F1 — Onboarding & Admin Sekolah

| ID | Story |
|---|---|
| US-F1-01 | Sebagai Admin Platform, saya ingin membuat akun Admin Sekolah awal, agar sekolah punya pemilik akun pertama. |
| US-F1-02 | Sebagai Admin Sekolah, saya ingin mengelola staf dan perannya. |
| US-F1-03 | Sebagai Admin Sekolah, saya ingin memberi lebih dari satu sub-role ke satu staf. |

### F2 — RBAC + Assignment

| ID | Story |
|---|---|
| US-F2-01 | Sebagai Admin Sekolah, saya ingin menugaskan `waka_pengembangan` hanya ke komponen dana tertentu. |
| US-F2-02 | Sebagai Kepala Sekolah, saya ingin melihat siapa punya akses apa. |
| US-F2-03 | Sebagai sistem, saya ingin menolak akses yang tidak di-grant, termasuk bila role default mengizinkan tetapi ada deny. |

### F3 — Pendaftaran Siswa & Wali

| ID | Story |
|---|---|
| US-F3-01 | Sebagai TU, saya ingin mendaftarkan siswa dan langsung menghasilkan akun siswa + QR. |
| US-F3-02 | Sebagai TU, saya ingin menautkan satu wali ke beberapa anak. |
| US-F3-03 | Sebagai TU, saya ingin mengimpor siswa dari CSV dan melihat baris yang gagal. |
| US-F3-04 | Sebagai TU, saya ingin menempatkan siswa ke kelas pada tahun ajaran aktif. |

### P1 — Aplikasi Ujian (Maret 2027)

| ID | Story |
|---|---|
| US-P1-01 | Sebagai guru, saya ingin membuat soal PG dengan stimulus teks/gambar dan opsi A–D. |
| US-P1-02 | Sebagai guru, saya ingin soal berbahasa Arab tampil RTL dengan harakat yang benar. |
| US-P1-03 | Sebagai waka kurikulum, saya ingin menyusun ujian: mapel, kelas, jumlah soal, durasi, jadwal. |
| US-P1-04 | Sebagai admin, saya ingin mempublikasikan ujian sehingga soal terkunci dan dibagikan ke peserta. |
| US-P1-05 | Sebagai siswa, saya ingin mengunduh paket ujian sebelum mulai dan mengerjakan meski jaringan terputus. |
| US-P1-06 | Sebagai siswa, saya ingin jawaban tersimpan otomatis dan bisa lanjut setelah aplikasi tertutup. |
| US-P1-07 | Sebagai siswa, saya ingin waktu ujian mengikuti server, bukan jam HP saya. |
| US-P1-08 | Sebagai pengawas, saya ingin melihat daftar peserta, status, dan flag integritas. |
| US-P1-09 | Sebagai pengawas, saya ingin menghentikan/men-submit paksa peserta. |
| US-P1-10 | Sebagai guru, saya ingin melihat skor dan mengunduh rekap. |
| US-P1-11 | Sebagai siswa, saya ingin melihat nilai setelah ujian dirilis. |

### P2 — Absensi Harian IoT

| ID | Story |
|---|---|
| US-P2-01 | Sebagai siswa, saya ingin memindai QR saya di gerbang dan tercatat hadir sekali per hari. |
| US-P2-02 | Sebagai petugas, saya ingin perangkat tetap mencatat saat WiFi mati lalu sinkron otomatis. |
| US-P2-03 | Sebagai wali kelas, saya ingin mengoreksi status absensi dengan alasan. |
| US-P2-04 | Sebagai kepala sekolah, saya ingin melihat rekap harian/bulanan. |
| US-P2-05 | Sebagai admin, saya ingin mendaftarkan perangkat dan mencabut kuncinya. |
| US-P2-06 | Sebagai sekolah, saya ingin face recognition opsional dengan consent wali. |

### P3 — Keuangan

| ID | Story |
|---|---|
| US-P3-01 | Sebagai kepala TU, saya ingin mendefinisikan komponen dana sekolah. |
| US-P3-02 | Sebagai TU, saya ingin membuat tagihan per siswa/kelas dan melihat tunggakan. |
| US-P3-03 | Sebagai TU, saya ingin mencatat pembayaran (tunai/transfer) dan mencetak kuitansi. |
| US-P3-04 | Sebagai TU, saya ingin menyerahkan kas ke pemegang dana dan melacak siapa memegang berapa. |
| US-P3-05 | Sebagai waka pengembangan, saya ingin mencatat pengeluaran dana yang ditugaskan ke saya. |
| US-P3-06 | Sebagai kepala TU, saya ingin mencatat pinjaman antar-komponen beserta cicilan. |
| US-P3-07 | Sebagai kepala sekolah, saya ingin melihat laporan saldo per dana dan neraca sederhana. |
| US-P3-08 | Sebagai auditor, saya ingin semua perubahan tercatat dan jurnal tidak bisa dihapus. |

### P4 — Dashboard Wali Murid

| ID | Story |
|---|---|
| US-P4-01 | Sebagai wali, saya ingin memilih anak dan melihat kehadiran bulan ini. |
| US-P4-02 | Sebagai wali, saya ingin melihat nilai ujian anak. |
| US-P4-03 | Sebagai wali, saya ingin melihat tagihan, status, dan riwayat pembayaran. |
| US-P4-04 | Sebagai wali, saya ingin notifikasi saat anak hadir, tagihan baru, atau pembayaran diterima. |

## 6. Acceptance Criteria (ringkas, dapat diuji)

**AC-F0 (isolasi tenant)**
- Diberikan dua sekolah A dan B, pengguna A tidak dapat membaca/menulis baris milik B pada **semua** endpoint dan **semua** tabel domain, termasuk dengan ID yang ditebak.
- Query tanpa konteks sekolah gagal keras (error), bukan mengembalikan semua baris.
- Uji otomatis: matriks endpoint × tenant.

**AC-F2 (otorisasi)**
- `waka_pengembangan` dapat `POST /finance/expenses` untuk dana yang ditugaskan, mendapat 403 untuk dana lain.
- Menghapus assignment langsung mencabut akses pada request berikutnya (tanpa cache > 60 detik).

**AC-P1 (ujian)**
- Paket ujian diunduh dan diverifikasi checksum; soal tidak bisa diubah setelah publish (versi baru hanya untuk ujian berikutnya).
- Dengan jaringan dimatikan 15 menit, siswa dapat menjawab; setelah jaringan kembali, semua jawaban tersinkron tepat sekali (idempoten).
- Menutup aplikasi dan membukanya kembali memulihkan jawaban dan sisa waktu yang benar.
- Jam HP dimajukan/dimundurkan tidak mengubah deadline; submit otomatis terjadi pada deadline server.
- Dua perangkat login akun yang sama: sesi lama ditandai dan event `duplicate_session` tercatat.
- Skor = jumlah benar × bobot / total bobot × 100; cocok dengan kunci pada uji 100 jawaban.
- Rekap hasil dapat diekspor XLSX dan PDF.

**AC-P2 (absensi)**
- Scan ganda dalam 1 hari menghasilkan **satu** baris `attendance_daily`; scan kedua tercatat sebagai `duplicate` di event.
- Event dengan UUID sama dikirim 3× hanya diterima sekali.
- Perangkat offline 1 jam menyimpan event dan mengirim ulang berurutan setelah online.
- Koreksi absensi menyimpan nilai lama, nilai baru, alasan, dan pelaku.
- QR tidak dikenal ditolak tanpa membuat baris absensi.

**AC-P3 (keuangan)**
- Setiap jurnal posted balance (Σdebit = Σkredit); pelanggaran ditolak trigger.
- Jurnal posted tidak dapat diubah/dihapus; koreksi membuat jurnal balik.
- Total pembayaran = total alokasi ke tagihan; kelebihan bayar tercatat sebagai kredit siswa.
- Saldo per dana = Σ(kredit−debit) akun dana; laporan cocok dengan kas fisik setelah uji rekonsiliasi.
- Pinjaman mengurangi saldo dana pemberi dan menambah saldo dana penerima; outstanding = pokok − cicilan.
- Periode tertutup menolak posting baru; pembukaan kembali hanya oleh `kepala_tu`/`principal` dengan alasan.

**AC-P4 (wali)**
- Wali dengan 2 anak dapat berpindah anak tanpa logout; data tidak tercampur.
- Endpoint wali hanya mengembalikan anak yang tertaut; ID anak lain → 403/404.
- Tagihan dan pembayaran konsisten dengan modul P3 (sumber data sama).

## 7. Edge Cases Lintas Modul

| Area | Kasus | Keputusan |
|---|---|---|
| Tenant | ID sekolah tidak ada di token | Tolak 401/403; tidak pernah fallback ke sekolah mana pun |
| Tenant | Sekolah ditangguhkan | Login ditolak, sesi dicabut, data tetap ada |
| Kredensial | Admin membuat 2 akun untuk orang sama | Diizinkan sistem; UI memperingatkan duplikat nama, bukan memblokir |
| Kredensial | Reset password saat user login | Semua sesi user dicabut |
| Akademik | Siswa pindah kelas di tengah tahun | Enrollment baru + status lama `transferred`; nilai historis tetap |
| Ujian | Siswa tidak punya perangkat | Disediakan skema pinjam perangkat; ujian tetap 1 sesi per akun |
| Ujian | Listrik/WiFi mati massal | Paket offline; jawaban lokal; submit otomatis; pengawas dapat memperpanjang lewat kebijakan `extend_deadline` (dicatat) |
| Ujian | Siswa membuka app lain | Event tercatat; tidak memaksa keluar (BYOD) |
| Ujian | Soal bergambar besar | Gambar dikompres & di-cache; batas ukuran per paket |
| Ujian | Jawaban dikirim setelah deadline | Diterima hanya jika `server_received_at <= deadline + grace 60s`, selain itu ditandai `late` |
| Absensi | Hari libur | Tidak membuat baris absen; rekap menandai libur |
| Absensi | Siswa sakit | Status `sick`/`excused` dengan bukti opsional |
| Absensi | QR difoto orang lain | Risiko diterima + opsi foto di perangkat/kebijakan; bukan jaminan |
| Absensi | Jam perangkat salah | Event memakai waktu server saat diterima; `captured_at` disimpan untuk audit |
| Keuangan | Bayar lebih | Simpan sebagai saldo kredit; alokasi otomatis ke tagihan berikutnya (opsional) |
| Keuangan | Pembatalan pembayaran | Jurnal balik + kuitansi void; tidak menghapus |
| Keuangan | Pinjaman melebihi saldo dana | Ditolak kecuali override `principal` dengan alasan |
| Keuangan | Dua TU mencatat pembayaran bersamaan | Nomor kuitansi atomik; tidak ada duplikat |
| Keuangan | Tutup buku saat ada draft | Draft harus dibatalkan/diposting dulu |
| Wali | Wali bercerai / wali baru | Relasi `guardian_students` dapat ditambah; akses lama dicabut manual |
| Privasi | Wali minta hapus data biometrik | Consent dicabut, embedding dihapus, absensi lama tetap (data operasional) |
