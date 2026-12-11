# 09 — Runbook Ujian: Dry Run, Failover, dan Gate G1

Dokumen ini dipakai untuk T7.6 (dry run), T7.7 (perbaikan temuan), T7.8 (ujian nyata), dan T7.9 (drill failover). Isi hasil di kolom yang disediakan, lalu simpan salinannya di `/data/backups/ujian/`.

## 1. Dry run (T7.6)

**Tujuan:** satu kelas nyata, 50 soal, 90 menit, perangkat siswa, WiFi sekolah — menguji alur penuh tanpa memakai nilai ujian sebenarnya.

**Prasyarat**

- [ ] Ujian khusus **DRY RUN** (bukan ASAS sebenarnya) sudah dibuat, kunci lengkap, **dipublish pagi hari**; `result_release = manual`.
- [ ] Kredensial siswa sudah dibagikan; kartu QR tercetak bila dipakai.
- [ ] APK release terpasang di semua perangkat. Catat versi/commit: ________
- [ ] Backup terakhir < 24 jam; `/health` 200; 2 connector tunnel aktif (`deploy/ops/failover-drill.sh check`).
- [ ] Pengawas punya akun dengan izin monitor (`exam.read`) dan `exam.manage` untuk bulk-start.
- [ ] Satu laptop pengawas memakai tethering 4G sebagai cadangan.

**Skenario wajib**

1. **Mulai kelas** dari tab Monitor (bukan per siswa); catat jam mulai dan deadline yang muncul.
2. Semua siswa login → unduh paket → mulai. Monitor harus menampilkan progress bertambah tiap ≤ 30 detik (autosave).
3. **Kill app** di 1 perangkat saat ujian; buka lagi → jawaban dan sisa waktu harus kembali.
4. **Airplane mode 10 menit** di 1 perangkat; jawab beberapa soal; nyalakan jaringan → outbox terkirim, progress monitor naik.
5. **Ubah jam perangkat** (manual) di 1 perangkat → muncul flag `clock_tamper` di monitor.
6. **Screenshot** di Android → flag `screenshot_attempt`.
7. Perpanjang waktu 1 siswa dari monitor (alasan wajib) → deadline perangkat ikut berubah.
8. Submit serentak; catat jam submit terakhir.
9. Rilis hasil manual; unduh XLSX; cocokkan **10 siswa sampel** dengan kunci.

**Kriteria lolos**

| Kriteria | Target | Hasil |
|---|---|---|
| Peserta submit | 100% | ____ |
| Jawaban hilang | 0 | ____ |
| Skor sampel cocok kunci | 10/10 | ____ |
| Autosave terlihat di monitor | ≤ 30 dtk | ____ |
| Resume setelah kill app | berhasil | ____ |
| Offline 10 menit lalu sync | berhasil | ____ |
| Flag integritas muncul | ya | ____ |
| Kebocoran antar siswa/tenant | tidak ada | ____ |

**Log kejadian** (salin baris sebanyak perlu)

| Waktu (WIB) | Siswa/perangkat | Kejadian | Durasi | Tindakan | Hasil |
|---|---|---|---|---|---|
| | | | | | |

**Setelah dry run**

- Ekspor hasil + rekap, simpan di `/data/backups/ujian/dry-run-YYYYMMDD/`.
- Tandai ujian dry run `archived` (jangan hapus jawaban).
- Pindahkan temuan ke T7.7 dengan prioritas: **P0** data hilang/tidak bisa submit, **P1** salah skor/keamanan, **P2** kenyamanan.

## 2. Drill failover (T7.9)

Jalankan di luar jam ujian, dengan persetujuan operator. Skrip: `deploy/ops/failover-drill.sh`.

```bash
bash deploy/ops/failover-drill.sh check         # aman: cek 2 connector, health, DNS, metrik
sudo bash deploy/ops/failover-drill.sh tunnel --yes   # putuskan kedua connector, ukur, pulihkan
bash deploy/ops/failover-drill.sh isp           # instruksi manual ISP/tethering
bash deploy/ops/failover-drill.sh power         # instruksi manual listrik/UPS
```

| Skenario | Target pemulihan | Waktu putus | Waktu pulih | Dampak | Catatan |
|---|---|---|---|---|---|
| Tunnel mati (2 connector) | ≤ 5 menit | | | | |
| ISP mati → tethering | ≤ 10 menit | | | | |
| Listrik putus (UPS) | server tetap hidup | | | | |
| Listrik putus (tanpa UPS) | boot + health ≤ 10 menit | | | | |

- Mode `tunnel` **memutus akses publik**; jangan dijalankan saat ada pengguna aktif.
- Jika health tidak pulih dalam 180 detik, skrip berhenti dan menyalakan connector kembali lewat `trap`.

## 3. Template retrospektif G1

Salin ke `/data/backups/ujian/g1-YYYYMMDD.md`.

```markdown
# Retrospektif G1 — Ujian Nyata

- Tanggal/waktu:
- Sekolah/kelas/mapel:
- Jumlah peserta:
- Commit API / versi APK:
- Penguji:

## Hasil gate

| Kriteria G1 | Target | Aktual | Lulus |
|---|---|---|---|
| Peserta submit | 100% | | |
| Jawaban hilang | 0 | | |
| Skor sampel cocok kunci | 30 siswa | | |
| Kebocoran soal sebelum ujian | tidak ada | | |
| Insiden P0 | 0 | | |

## Timeline insiden

| Waktu | Gejala | Tindakan | Pemulihan | Dampak |
|---|---|---|---|---|

## Temuan dan tindak lanjut

| # | Severity | Temuan | Bukti | Perbaikan | Status |
|---|---|---|---|---|---|

## Keputusan

- [ ] Go untuk P2 (ujian berikutnya)
- [ ] Go dengan syarat: ______
- [ ] Tunda: ______

Tanda tangan penguji: ______  Tanggal: ______
```

## 4. Setelah M7

- Perbarui `docs/05-TODO.md`: centang T7.6/T7.8/T7.9 dan G1 hanya setelah dokumen ini terisi.
- Temuan P0/P1 wajib masuk backlog sebelum *freeze* kode 2 hari sebelum ujian.
