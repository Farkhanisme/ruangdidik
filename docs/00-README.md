# SIMOS — Sistem Manajemen & Operasional Sekolah Terintegrasi (Multi-Tenant)

> Dokumen induk. Baca ini dulu, lalu ikuti urutan file di bawah.
> Status: **DRAFT untuk persetujuan** — belum ada kode yang ditulis.

## 1. Isi Paket Dokumen

| File | Isi | Dipakai kapan |
|---|---|---|
| `00-README.md` | Ringkasan, keputusan yang sudah dikunci, peta jalan, glosarium | Sekarang |
| `01-PRD.md` | Visi, persona, matriks hak akses, aturan kredensial, user story, edge case, acceptance criteria | Sebelum coding |
| `02-ARCHITECTURE.md` | Komponen, kontrak antar-layanan, isolasi tenant + RLS, offline/retry, deployment | Sebelum coding |
| `03-DATABASE.md` | Skema PostgreSQL lengkap per fase, constraint, indeks, trigger, view | Setiap kali menulis migrasi |
| `04-FEATURES.md` | Spesifikasi input → proses → output/API → edge case per modul | Setiap kali mengerjakan fitur |
| `05-TODO.md` | Milestone, checklist task, batas diff, perintah verifikasi | Setiap sesi vibe coding |
| `06-AGENTS.md` | Aturan wajib untuk agen coding (isi repo) | Ditempel ke root repo |
| `07-REVIEW-RESOLUTIONS.md` | Resolusi 19 temuan review arsitektur + dua keputusan kebijakan (sudah dikonfirmasi) | Sebelum mulai coding |
| `08-DEPLOYMENT.md` | Topologi server, Cloudflare Tunnel, firewall, backup R2, UPS, runbook hari ujian | Saat menyiapkan server & deploy |

> Dokumen ini sudah melewati **builder check** independen. Semua kontradiksi yang ditemukan sudah diputuskan dan dituliskan di `07-REVIEW-RESOLUTIONS.md`; dua item kebijakan sekolah sudah dikonfirmasi pemilik produk.

## 2. Konteks yang Sudah Terverifikasi

- **Repo saat ini kosong** (greenfield). Tidak ada kode lama yang perlu dipertahankan.
- **Sekolah pilot:** MTs di Kabupaten Wonosobo (dokumen soal dari KKKM/FKKM MTs Kab. Wonosobo). Artinya: level madrasah, mapel termasuk Bahasa Arab, Informatika, Akidah Akhlak, Bahasa Inggris.
- **Ujian nyata:** Maret 2027 (≈12 minggu dari 7 Des 2026, efektif 9–10 minggu karena libur akhir tahun dan bulan Ramadhan/Idul Fitri).
- **Contoh soal yang diberikan:** 4 file `.docx`, semuanya **pilihan ganda A–D**, 50 soal, durasi 90 menit, dengan:
  - **teks stimulus bersama** ("The text is for number 1–3"),
  - **gambar pada stem/opsi** (1–8 gambar per file),
  - **teks Arab RTL berharakat** (file Bahasa Arab),
  - opsi berupa kalimat panjang (soal *rearrange*),
  - header: madrasah, mapel, kelas, semester, tahun pelajaran, waktu.
- **Perangkat absensi sudah tersedia:** ESP32-S3 N16R8 (16 MB flash, 8 MB PSRAM) + kamera OV5640 + **LCD karakter I2C 20×4** (teks saja, tanpa grafis). **Tidak ada modul laser barcode** → pemindaian dilakukan lewat kamera (QR).
- **Siswa memakai perangkat sendiri (BYOD).**

## 3. Keputusan yang Sudah Dikunci (Decision Log)

| # | Keputusan | Alasan singkat | Konsekuensi |
|---|---|---|---|
| D1 | Multi-tenant ketat: `school_id` di semua entitas domain + RLS + konteks transaksi aplikasi | Satu query lupa filter = kebocoran antar-sekolah | Semua akses DB lewat satu helper `withTenant()` |
| D2 | Keuangan **double-entry append-only** (jurnal + saldo turunan), pinjaman = perpindahan saldo dana + kontrak pinjaman | Salah catat uang tidak bisa di-*undo* | Tidak ada `UPDATE`/`DELETE` pada jurnal terposting; koreksi = jurnal balik |
| D3 | Urutan fitur: **Ujian → Keuangan → Absensi → Dashboard**, dengan **dashboard diiris per fitur** (direvisi 14 Des 2026 atas persetujuan pemilik: hardware absensi belum dirakit) | Ujian punya tenggat Maret; keuangan tidak bergantung hardware; dashboard adalah agregator | Gate keras antar-fase; dashboard tidak dibangun monolitik di akhir |
| D4 | Inti akademik **minimal** (opsi A): tahun ajaran, semester, kelas, mapel, enrollment, penugasan guru | Cukup untuk ujian; rapor/jadwal menyusul | Tidak ada modul rapor/jadwal di P1 |
| D5 | Ujian **hanya pilihan ganda**, mendukung stimulus bersama, gambar, dan RTL Arab | Sesuai 4 file soal yang diberikan | Tidak ada esai/uraian di Maret; skoring otomatis |
| D6 | Siswa **BYOD**, integritas bersifat **deteksi**, bukan pencegahan | Realistis untuk sekolah pilot | `FLAG_SECURE`, event lifecycle, sesi tunggal, flag untuk pengawas |
| D7 | **Satu aplikasi Flutter** dengan shell per peran (siswa, wali murid) | Distribusi & auth lebih sederhana | Satu rilis, routing berbasis peran |
| D8 | **Monorepo** pnpm workspace | Diff kecil, tipe kontrak dipakai bersama, satu `AGENTS.md`/`TODO.md` | Semua app di satu repo |
| D9 | **Node.js satu-satunya penulis** ke PostgreSQL; Python read-only + komputasi | Menghindari dua penulis pada ledger & RLS | Python pakai role DB `app_ro` atau API internal |
| D10 | Absensi utama = **QR via kamera OV5640**; face recognition opsional sisi server (Python), tanpa klaim anti-spoof | Tidak ada scanner laser; ESP32 tidak realistis untuk embedding | Kartu QR siswa harus dicetak sebelum P2 |
| D11 | Kredensial dibuat sistem: username ber-prefix + nomor atomik; password hash, ditampilkan sekali, wajib ganti | Aman & konsisten | Tabel sequence per sekolah/per peran |
| D12 | Gate keras: fase berikutnya tidak mulai sebelum kriteria lulus fase sebelumnya terpenuhi | Mencegah 4 fitur setengah jadi | Lihat §6 |
| D13 | Pilot: 1 madrasah dulu, tetapi arsitektur multi-tenant sejak hari pertama | Menghindari migrasi ulang | Tidak ada "mode single school" |
| D14 | Produksi = **server madrasah sendiri** + **Cloudflare Tunnel** (tanpa IP publik); Postgres lokal, media di HDD, backup offsite R2 | Tidak ada biaya VPS; akses publik tanpa membuka port | Semua service bind `127.0.0.1`; tunnel & ISP jadi jalur kritis saat ujian (`08-DEPLOYMENT.md`) |
| D15 | Media di **filesystem `/data/media`**, bukan S3/MinIO | Image `minio/minio` tidak lagi tersedia publik (404 Docker Hub, 401 quay.io) | API menulis file langsung; disajikan Caddy `/media/*`; backup `rclone`; bisa pindah ke S3-compatible lain tanpa ubah skema |
| D16 | Login menyertakan **kode sekolah** di body (`school`, 3–8 alfanumerik) | `username` unik per sekolah, jadi tanpa kode sekolah user tidak bisa diidentifikasi | Resolusi kode lewat fungsi `SECURITY DEFINER` `auth_school_by_code` yang hanya mengembalikan id sekolah **aktif**; login `platform_admin` (school_id NULL) ditunda ke T1.5 |
| D17 | **Rupiah selalu bilangan bulat** (tanpa sen). DB tetap `numeric(18,2)` (aturan proyek) tetapi nilai wajib `.00`; API dan UI memakai integer | Rupiah tidak dipakai dalam sen; mencegah pembulatan diam-diam dan bug float | Validasi `Number.isSafeInteger` di boundary; nilai pecahan → `400 VALIDATION_ERROR`; CHECK integer ditambahkan di migrasi keuangan (T9.1) |

## 4. Peta Jalan & Kalender

```
Des 2026 ─────────────────────────────────────────────── Mar 2027
  W1–W5  F0–F3 Fondasi + inti akademik
  W6–W7  P1a Bank soal + penjadwalan + paket ujian
  W8–W9  P1b Aplikasi ujian Flutter (BYOD)
  W10    P1c Skoring, hasil, ekspor
  W11    P1d Hardening + simulasi ujian (dry run) di sekolah
  W12    P1e UJIAN NYATA  ──► GATE G1

Apr–Jun 2027   P2 Absensi harian IoT (ESP32-S3 + QR, opsional face)
Jul–Sep 2027   P3 Keuangan double-entry (TU, alokasi, pengeluaran, pinjaman)
Okt–Nov 2027   P4 Dashboard wali murid (diiris: kehadiran → tagihan → nilai)
```

Catatan kalender: Maret 2027 berdekatan dengan Ramadhan/Idul Fitri. **Tanggal ujian harus dikonfirmasi ulang**; kalau bergeser maju, buffer W11 yang dikorbankan lebih dulu, bukan kualitas data.

## 5. Prinsip Vibe Coding yang Dipakai

1. **Satu sesi = satu task = satu diff kecil** (target < 400 baris berubah, kecuali migrasi).
2. **Tes dan build dijalankan setiap sesi**, bukan di akhir. Task tanpa perintah verifikasi dianggap belum selesai.
3. **Konteks dibatasi**: agen hanya membaca file yang tercantum di task + dokumen terkait.
4. **Migrasi selalu maju** (`0001_...sql`), tidak pernah mengedit migrasi lama.
5. **Gate, bukan tanggal**, yang menentukan boleh lanjut atau tidak.

## 6. Gate Antar-Fase

| Gate | Syarat lulus |
|---|---|
| **G0 → F** | Skema F0–F3 migrasi bersih di DB kosong; tes RLS dua tenant lulus |
| **G1 → P2** | Satu ujian nyata selesai; 100% jawaban tersinkron; skor cocok dengan kunci; tidak ada kebocoran soal sebelum ujian |
| **G2 → P3** | 2 minggu absensi harian tanpa duplikat; device offline ≥ 1 jam tetap tersinkron; laporan harian cocok dengan koreksi manual |
| **G3 → P4** | Uji rekonsiliasi: total debit = kredit per periode; saldo per dana cocok dengan kas fisik TU; semua pinjaman punya jejak |
| **G4 → rilis** | UAT wali murid multi-anak; tidak ada akses lintas-sekolah pada uji penetrasi dasar |

## 7. Glosarium

| Istilah | Arti di sistem ini |
|---|---|
| **Tenant / sekolah** | Satu madrasah/sekolah; unit isolasi data |
| **Komponen dana** | Pos dana sekolah (SPP, Dana Pengembangan, Ujian, pemasukan lain) |
| **Kustodian** | Pihak yang memegang kas secara fisik (TU, bendahara, waka) |
| **Serah-terima** | Perpindahan kas antar-kustodian tanpa mengubah pemilik dana |
| **Pinjaman antar-komponen** | Perpindahan saldo dana + kontrak piutang/utang internal |
| **Paket ujian** | Snapshot soal yang dibekukan saat ujian dipublikasikan |
| **Stimulus** | Teks/gambar bersama yang dipakai beberapa soal |
| **Flag integritas** | Kejadian mencurigakan saat ujian (keluar app, ganti perangkat, dll.) |
| **Event UUID** | Kunci idempotensi per kejadian IoT untuk mencegah duplikat |
