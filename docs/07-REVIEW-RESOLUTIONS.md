# 07 — Resolusi Review Arsitektur (Builder Check)

Reviewer independen membaca seluruh dokumen sebagai calon pelaksana dan mengangkat 19 isu. **Semua sudah diputuskan** di dokumen (tidak ada yang perlu ditanyakan ke pemilik produk kecuali dua yang ditandai ⚠️ dan tetap saya putuskan secara konservatif — silakan koreksi jika kebijakannya berbeda).

## Ringkasan Resolusi

| # | Temuan | Resolusi | Dokumen yang diperbarui |
|---|---|---|---|
| 1 | Login/onboarding tidak bisa lewat RLS karena `school_id` belum diketahui; policy memakai string kosong yang gagal di-cast | Fungsi `SECURITY DEFINER` sempit (`auth_lookup`, `auth_lookup_session`, `provision_school`); konteks tanpa tenant = setting tidak diset (NULL), semua cast `nullif(...,'')::uuid`; platform tidak diberi akses tabel domain. **Implementasi akhir berbeda:** hanya `auth_school_by_code()` + `withTenant()` (lihat 02 §5.2b) | 02 §5.2b, §5.3 |
| 2 | Beberapa tabel anak/global tanpa `school_id` berisiko bocor (kunci jawaban, refresh token) | `question_options`, `exam_questions`, `exam_classes`, `sessions`, `device_tokens` diberi `school_id` + RLS; tabel NULL milik platform hanya terlihat di konteks platform/worker; worker hanya boleh `outbox_events` | 03 §5, §8, §9 |
| 3 | Jendela unduh paket tidak dibatasi → kebocoran soal sebelum ujian | Unduh hanya per peserta dalam jendela `start−30m … end+10m`; paket dienkripsi envelope per peserta; watermark; ekstraksi tetap mungkin di BYOD — G1 mengandalkan kontrol akses + audit, bukan DRM | 02 §4.2, §6.2 |
| 4 | "Mulai wajib online" bertentangan dengan skenario listrik/WiFi mati | Pengawas memakai `bulk-start` dari satu perangkat online; jika server tak terjangkau, ujian **ditunda**, bukan ditebak. Deadline = `min(start+durasi, scheduled_end)`; perpanjangan maks +120 menit | 02 §6.2 |
| 5 | Race antara submit dan batch jawaban → jawaban hilang/skor salah | `/submit` membawa snapshot jawaban lokal penuh dan meng-upsert sebelum skoring dalam satu transaksi; jawaban pasca-submit disimpan `late` dan **tidak** dinilai tanpa `rescore` resmi | 04 P1.3 |
| 6 | Skor membaca soal live, bukan snapshot; skor historis bisa berubah | `exam_package_versions.answer_key` menyimpan kunci + bobot; skoring hanya dari snapshot; paket klien tidak memuat kunci | 03 §5, 04 P1.2/P1.4 |
| 7 | Sub-role global, padahal izin seharusnya per kelas/mapel/dana | Setiap permission punya *scope resolver* (wali kelas → kelasnya, guru → teaching assignment, waka → dana yang di-assign); assignment level sekolah memenuhi resource anak; deny anak menang atas grant induk | 01 §3.1 |
| 8 | Dana dipakai sebagai dimensi **dan** akun (`DANA_*`) → kontradiksi | Dana **hanya dimensi** (`fund_component_id`); tidak ada akun `DANA_*`; satu akun `PENDAPATAN_DANA`; trigger memaksa dana pada baris revenue/expense/equity dan melarangnya pada asset/liability | 03 §7.1–7.3, 04 P3.1 |
| 9 | "Saldo dana + laba berjalan" menghitung beban dua kali | Saldo dana = pendapatan − beban − pinjaman keluar + pinjaman masuk (cash basis, tanpa akun penutup). Neraca: aset = liabilitas (kredit siswa) + Σ saldo dana | 04 P3.7 |
| 10 | Kelebihan bayar dikirim ke "dana", padahal itu liabilitas | `student_credits` + akun `LIAB_KREDIT_SISWA`; pemakaian: `Dr liabilitas / Cr PENDAPATAN_DANA`; refund: `Dr liabilitas / Cr KAS`; void membalik keduanya | 03 §7.2, 04 P3.3 |
| 11 | `Idempotency-Key` tidak punya penyimpanan durable; void tidak lengkap | Tabel `idempotency_keys` (unique per sekolah+key+endpoint, response tersimpan 24 jam); payload berbeda → 409; void = jurnal balik + payment void + alokasi dibatalkan + status invoice dihitung ulang + kredit dibalik + audit | 02 §6.3, 03 §3 |
| 12 | Pengeluaran tidak menentukan akun kas pembayar | `expense_requests.cash_account_id` dipilih saat `paid` (default kustodian komponen); cek saldo dana **dan** saldo kas; satu akun kas boleh memuat banyak dana | 03 §7.2, 04 P3.5 |
| 13 | Immutability hanya di level entri; baris bisa diubah/ditambah | Entri dibuat `draft`, diposting setelah baris lengkap & balance; trigger `trg_journal_lines_lock` mengunci INSERT/UPDATE/DELETE baris saat parent `posted`; balance dicek constraint trigger deferred | 03 §7.3 |
| 14 | Tanggal absensi ambigu; scan setelah `absent_after` tidak menimpa absen otomatis | Tanggal bisnis dari `captured_at` → zona sekolah (bukan `received_at`); event > 7 hari ditolak; prioritas **manual > qr/face > system**; baris `system` dinaikkan oleh scan; enum `attendance_source` ditambah `system` | 03 §6, 04 P2.2/P2.4 |
| 15 | HMAC perangkat tidak bisa diverifikasi dari hash | Secret perangkat disimpan **terenkripsi** (`secret_ciphertext`, AES-GCM, `key_version`), bukan hash; HMAC atas `serial|timestamp|body`; rotasi kunci | 03 §7.2, 02 §4.4 |
| 16 | Tidak ada penanda rilis hasil; aturan `expired` dan `after_window` tidak jelas | `exams.results_released_at/by`; `after_window` memakai deadline terakhir seluruh peserta + 10 menit; non-starter `expired` pada `start+30m`; job terjadwal | 03 §5, 04 P1.4 |
| L1 | Unique enrollment per tahun menghalangi pindah kelas | Unique parsial `where status='active'`; riwayat tetap | 03 §4 |
| L2 | Access token 15 menit tetap berlaku setelah reset/suspend | Diterima sebagai risiko sadar; status sekolah & pengguna dicek per request (cache ≤ 30 dtk); endpoint sensitif (ujian, keuangan) memeriksa `sessions.revoked_at`; refresh dicabut seketika | 02 §7 |
| L3 | Tidak ada fitur saldo awal saat cutover | Jurnal `source_type='opening'` pada tanggal cutover: `Dr KAS_*` / `Cr PENDAPATAN_DANA` per komponen, wajib balance | 04 P3.7 |

## ✅ Dua Keputusan Kebijakan — Sudah Dikonfirmasi Pemilik Produk

1. **Scan setelah jam absen:** scan **selalu menaikkan** absen otomatis menjadi `late`, dengan catatan. (Disetujui.)
2. **Batas unduh paket:** 30 menit sebelum ujian sampai 10 menit setelah jendela. (Disetujui.)

## Isu yang Sengaja Tidak Diselesaikan di Sini

- **Anti-spoofing biometrik**: tidak dijanjikan; hanya deteksi sederhana dan fallback QR.
- **Pencegahan ekstraksi soal di perangkat siswa**: tidak mungkin di BYOD; yang dijaga adalah kontrol akses, enkripsi, watermark, dan audit.
- **Rapor/kurikulum penuh**: di luar cakupan tahun pertama.
