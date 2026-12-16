# Design System: Manajemen & Operasional Sekolah Multi-Tenant

Dec 8, 2026 · @Farkhan · rev. 2 (diselaraskan dengan implementasi M1)

Satu set token semantik dipakai bersama oleh React (web back-office) dan Flutter (mobile): hijau emerald sebagai warna aksi, netral slate, status yang selalu berupa **ikon + label + warna**, dan angka tabular.

## Prinsip dan asumsi

| Prinsip | Aturan praktis |
| --- | --- |
| Pindai dulu, baca kemudian | Satu aksi primer per layar. Status dan nominal berada di posisi tetap. |
| Angka adalah data utama | Nominal, saldo, nilai, dan timer memakai tabular-nums. Kolom angka rata kanan. |
| Status tidak bergantung warna | Setiap badge memuat ikon dan teks. |
| Aksi uang dan ujian harus tegas | Konfirmasi menampilkan ringkasan: siapa, berapa, dari mana, ke mana. |
| Jujur soal sinkronisasi | "Tersimpan di perangkat" dan "Terkirim ke server" adalah dua status berbeda. |
| Tenang saat ujian | Tanpa dekorasi, notifikasi promosi, atau animasi yang berulang. |
| Uang tidak pernah pecahan | Rupiah tidak punya sen. Nominal ditolak bila bukan integer, bukan dibulatkan diam-diam. |

Asumsi yang dipakai, ubah bila berbeda:

- Bahasa antarmuka Indonesia (`id-ID`). Rupiah selalu **bilangan bulat** (tanpa sen): input, API, dan tampilan memakai integer. DB mengikuti aturan proyek `numeric(18,2)`, tetapi semua nilai wajib bulat (`.00`).
- Waktu mengikuti zona sekolah (WIB, WITA, atau WIT) dan labelnya ditampilkan pada jadwal ujian.
- Waktu ujian ditentukan server. Timer di perangkat hanya tampilan.
- Web memakai Tailwind CSS + Radix UI, Flutter memakai Material 3 dengan `ThemeExtension`.
- Font Plus Jakarta Sans untuk teks Latin dan **Noto Naskh Arabic** untuk teks Arab, keduanya dibundel agar tetap tampil saat offline. Arab tidak boleh dirender dengan Plus Jakarta Sans (tidak punya glyph Arab).

## 1. Warna

Komponen hanya boleh memakai token semantik. Token primitive hanya dirujuk oleh file tema.

### 1.1 Primitive

| Skala | 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| emerald (brand default) | #ECFDF5 | #D1FAE5 | #A7F3D0 | #6EE7B7 | #34D399 | #10B981 | #059669 | #047857 | #065F46 | #064E3B |
| slate (netral) | #F8FAFC | #F1F5F9 | #E2E8F0 | #CBD5E1 | #94A3B8 | #64748B | #475569 | #334155 | #1E293B | #0F172A |

### 1.2 Semantic: permukaan, teks, aksi

| Token | Light | Dark | Pemakaian |
| --- | --- | --- | --- |
| `bg.canvas` | #F8FAFC | #081417 | Latar halaman |
| `bg.surface` | #FFFFFF | #0F1C20 | Kartu, tabel |
| `bg.raised` | #FFFFFF | #0F1C20 | Modal, menu, popover |
| `bg.subtle` | #F1F5F9 | #16262B | Header tabel, hover |
| `bg.disabled` | #E2E8F0 | #16262B | Latar kontrol nonaktif |
| `skeleton.base` | #E2E8F0 | #16262B | Kerangka saat memuat |
| `skeleton.highlight` | #F1F5F9 | #24363C | Kilau skeleton |
| `overlay.scrim` | #0F172A99 | #00000099 | Latar modal, sheet, lightbox |
| `selection.bg` | #D1FAE5 | #064E3B | Teks terpilih |
| `text.primary` | #0F172A | #EFF5F4 | Isi utama |
| `text.secondary` | #475569 | #9DB0AD | Label, metadata |
| `text.muted` | #64748B | #9DB0AD | Hint. Di light, jangan di atas `bg.subtle` |
| `text.danger` | #B91C1C | #FCA5A5 | Pesan error form, teks destruktif |
| `text.disabled` | #94A3B8 | #64748B | Teks kontrol nonaktif |
| `border.default` | #E2E8F0 | #24363C | Pemisah dekoratif |
| `border.control` | #7C8AA0 | #7C9298 | Tepi input, checkbox, radio |
| `border.danger` | #DC2626 | #FCA5A5 | Tepi input tidak valid |
| `border.disabled` | #CBD5E1 | #33474F | Tepi kontrol nonaktif |
| `action.primary` | #047857 | #10B981 | Tombol utama, tautan |
| `action.primaryHover` | #065F46 | #34D399 | Hover |
| `action.primaryPressed` | #064E3B | #059669 | Sedang ditekan |
| `action.onPrimary` | #FFFFFF | #04120E | Teks di atas aksi primer |
| `action.danger` | #B91C1C | #DC2626 | Latar tombol destruktif |
| `action.dangerHover` | #991B1B | #B91C1C | Hover tombol destruktif |
| `action.onDanger` | #FFFFFF | #FFFFFF | Teks di atas tombol destruktif |
| `focus.ring` | #059669 | #34D399 | Cincin fokus |
| `sidebar.bg` | #064E3B | #06110F | Latar sidebar dan panel brand |
| `sidebar.fg` | #ECFDF5 | #ECFDF5 | Teks utama sidebar |
| `sidebar.muted` | #A7F3D0 | #A7F3D0 | Teks sekunder sidebar |
| `sidebar.active` | #FFFFFF24 | #34D39929 | Latar item navigasi aktif |
| `sidebar.line` | #065F46 | #123029 | Pemisah sidebar |

Nilai 8 digit ditulis sebagai CSS `#RRGGBBAA`; di Flutter menjadi `0xAARRGGBB` (mis. `overlay.scrim` light = `0x990F172A`).

### 1.3 Semantic: tone status

Setiap tone punya `bg` (latar badge) dan `fg` (teks dan ikon).

| Tone | Light bg / fg | Dark bg / fg | Arti |
| --- | --- | --- | --- |
| `success` | #DCFCE7 / #166534 | #10301F / #86EFAC | Selesai, aman |
| `warning` | #FEF3C7 / #92400E | #35270A / #FCD34D | Menunggu tindakan |
| `danger` | #FEE2E2 / #991B1B | #3B1518 / #FCA5A5 | Gagal, terlambat, tidak hadir |
| `info` | #E0F2FE / #075985 | #0C2A3F / #7DD3FC | Sedang berjalan |
| `violet` | #EDE9FE / #5B21B6 | #251C45 / #C4B5FD | Pinjaman internal, izin |
| `teal` | #CCFBF1 / #115E59 | #0B2E2C / #5EEAD4 | Dana dipegang atau diserahkan |
| `neutral` | #F1F5F9 / #334155 | #1F2A40 / #CBD5E1 | Draf, belum dimulai, batal |

Pasangan teks yang diuji memenuhi minimal 4,5:1 (badge 6,3:1 ke atas). `border.control` memenuhi 3:1 terhadap permukaan.

**Brand hijau dan status sukses.** Keduanya sama-sama hijau, jadi dibedakan lewat bentuk. `action.primary` dipakai untuk tombol solid, tautan, dan navigasi aktif. `success` hanya muncul sebagai badge, banner, atau toast berlatar muda dengan ikon dan label. Badge tidak boleh terlihat seperti tombol, dan teks hijau polos tidak dipakai untuk menandakan sukses.

### 1.4 Status domain

Kode status di bawah adalah usulan. Samakan dengan enum backend, lalu petakan di satu file `statusMap`.

| Domain | Kode | Label | Tone | Ikon (Lucide) |
| --- | --- | --- | --- | --- |
| Tagihan | `unpaid` | Belum dibayar | warning | circle-dashed |
| Tagihan | `partial` | Dibayar sebagian | info | circle-dot |
| Tagihan | `paid` | Lunas | success | circle-check |
| Tagihan | `overdue` | Jatuh tempo | danger | alarm-clock |
| Tagihan | `void` | Dibatalkan | neutral | ban |
| Dana TU | `pending_handover` | Menunggu serah-terima | warning | hourglass |
| Dana TU | `held_by_tu` | Dipegang TU | teal | wallet |
| Dana TU | `handed_over` | Sudah diserahkan | success | hand-coins |
| Dana TU | `rejected` | Ditolak penerima | danger | circle-x |
| Pinjaman | `active` | Pinjaman aktif | violet | arrow-left-right |
| Pinjaman | `partially_repaid` | Dicicil | info | circle-dot |
| Pinjaman | `settled` | Lunas | success | circle-check |
| Absensi | `present` | Hadir | success | check |
| Absensi | `late` | Terlambat | warning | clock |
| Absensi | `sick` | Sakit | info | thermometer |
| Absensi | `excused` | Izin | violet | file-text |
| Absensi | `absent` | Alpa | danger | x |
| Absensi | `unrecorded` | Belum diisi | neutral | minus |
| Sinkron ujian | `saving` | Menyimpan… | info | loader |
| Sinkron ujian | `saved_local` | Tersimpan di perangkat | warning | hard-drive |
| Sinkron ujian | `queued_offline` | Offline, antre kirim | warning | cloud-off |
| Sinkron ujian | `synced` | Terkirim ke server | success | cloud-check |
| Sinkron ujian | `sync_failed` | Gagal kirim | danger | triangle-alert |
| Sekolah | `active` | Aktif | success | circle-check |
| Sekolah | `suspended` | Ditangguhkan | danger | pause |
| Sekolah | `archived` | Diarsipkan | neutral | archive |
| Langganan | `trial` | Uji coba | info | flask-conical |
| Langganan | `past_due` | Tagihan tertunggak | warning | alarm-clock |

Catatan: enum `schools.status` di DB hanya `active`, `suspended`, `archived`. `trial` dan `past_due` **bukan** nilai enum; keduanya diturunkan dari `plan` dan `subscription_end` (mis. `trial` bila `plan = 'trial'`, `past_due` bila `subscription_end < hari ini`). API cukup mengirim status turunan itu sebagai badge langganan, bukan mengubah `status` sekolah.

### 1.5 Palet data (grafik dashboard)

| Token | Light | Dark |
| --- | --- | --- |
| `chart.1` | #047857 | #34D399 |
| `chart.2` | #0369A1 | #7DD3FC |
| `chart.3` | #B45309 | #FCD34D |
| `chart.4` | #6D28D9 | #C4B5FD |
| `chart.5` | #BE123C | #FDA4AF |
| `chart.6` | #475569 | #CBD5E1 |

- Seri wajib punya label langsung atau legenda; warna tidak boleh menjadi satu-satunya pembeda.
- Tone status tidak dipakai sebagai warna seri grafik agar status dan data tidak tertukar.

## 2. Tipografi, spacing, dan elevation

### 2.1 Skala tipografi

Ukuran dalam px (web, ditulis sebagai rem) dan sp (Flutter), format ukuran/line-height.

| Token | Web | Mobile | Weight | Pemakaian |
| --- | --- | --- | --- | --- |
| `display` | 32/40 | 32/40 | 700 | Skor, angka ringkasan utama |
| `h1` | 24/32 | 22/28 | 700 | Judul halaman |
| `h2` | 20/28 | 18/26 | 600 | Judul seksi |
| `h3` | 16/24 | 16/24 | 600 | Judul kartu |
| `bodyLg` | 16/24 | 18/28 | 400 | Teks soal ujian |
| `body` | 14/20 | 16/24 | 400 | Isi default |
| `label` | 13/16 | 14/20 | 500 | Label form, tombol |
| `caption` | 12/16 | 12/16 | 400 | Metadata, hint |
| `timer` | 20/24 | 24/28 | 700 | Countdown |
| `mono` | 13/20 | 14/20 | 500 | Password sementara, nomor kuitansi, kode pengumpulan |

Weight yang dibundel hanya 400, 500, 600, 700. `mono` memakai JetBrains Mono (dibundel); jangan memakai font sistem yang berbeda antara web dan Flutter. `timer` juga memakai `tabular-nums`.

### 2.2 Aturan angka dan tanggal

| Data | Format | Perataan |
| --- | --- | --- |
| Nominal (integer) | `Rp1.250.000`, negatif `−Rp50.000` (tanda minus, bukan kurung); tanpa desimal | Kanan |
| Mutasi jurnal | Kolom Debit dan Kredit terpisah, sel kosong diisi `–` | Kanan |
| Saldo pinjaman | Sisa ditebalkan, pokok sebagai teks sekunder | Kanan |
| Nilai ujian | `87,50` dengan desimal tetap | Kanan di tabel |
| Countdown | `MM:SS`, atau `H:MM:SS` bila 1 jam atau lebih | Lebar tetap |
| Tanggal | Tabel `08 Des 2026`, detail `Selasa, 8 Desember 2026` | Kiri |
| Waktu | `07:30 WIB` (24 jam) | Kiri |

- Web: `font-variant-numeric: tabular-nums` (kelas `tabular-nums`).
- Flutter: `fontFeatures: [FontFeature.tabularFigures()]`.
- Nominal tidak boleh dipotong dengan elipsis atau disingkat di tabel, jurnal, dan kuitansi. Singkatan `Rp1,2 jt` hanya untuk grafik.
- **Rupiah selalu bulat.** Tidak ada sen di domain, API, maupun UI. DB memakai `numeric(18,2)` sesuai aturan proyek, tetapi semua nilai wajib berakhiran `.00`; API mengirim integer dan menolak nilai pecahan (`400 VALIDATION_ERROR`), tidak membulatkannya. Formatter melempar error bila menerima bukan integer.
- Jangan mengalikan atau membagi nominal dengan float di klien. Aritmetika uang terjadi di server.

### 2.3 Spacing

Basis 4 px: `space.1` 4, `2` 8, `3` 12, `4` 16, `5` 20, `6` 24, `8` 32, `10` 40, `12` 48, `16` 64.

| Konteks | Nilai |
| --- | --- |
| Ikon ke label | 8 |
| Antar field form | 16 |
| Padding kartu | 16 mobile, 20 web |
| Antar seksi | 24 sampai 32 |
| Padding halaman | 16 mobile, 24 tablet, 32 desktop |
| Tinggi baris tabel | 44 nyaman, 36 padat |
| Tinggi kontrol | 40 web, 48 mobile |

### 2.4 Radius, border, elevation

| Radius | px | Pemakaian |
| --- | --- | --- |
| `sm` | 4 | Checkbox, tag kecil |
| `md` | 8 | Input, tombol |
| `lg` | 12 | Kartu, tabel |
| `xl` | 16 | Modal, bottom sheet |
| `full` | 999 | Badge, avatar, chip |

| Elevation | Web box-shadow | Flutter | Pemakaian |
| --- | --- | --- | --- |
| `e0` | none, border 1 px | 0 | Kartu dan tabel |
| `e1` | `0 1px 2px rgb(15 23 42 / .08)` | 1 | Header lengket |
| `e2` | `0 4px 12px rgb(15 23 42 / .12)` | 3 | Dropdown, toast |
| `e3` | `0 16px 40px rgb(15 23 42 / .20)` | 6 | Modal, sheet |
| `card` (web) | `0 1px 2px rgb(15 23 42 / .04), 0 8px 24px -16px rgb(15 23 42 / .18)` | 1 | Kartu dan panel ringkasan; di dark memakai bayangan lebih dalam |

Di dark mode, kedalaman ditunjukkan oleh `bg.raised` dan border, bukan bayangan. Web memakai `shadow-card` tipis untuk memisahkan kartu dari canvas.

### 2.5 Breakpoint, ikon, motion

| Nama | Lebar | Layout web |
| --- | --- | --- |
| `sm` | di bawah 768 | Tidak diprioritaskan: satu kolom, navigasi drawer |
| `md` (tablet) | 768–1023 | Sidebar ikon 64 px, tabel gulir horizontal dengan kolom nama beku |
| `lg` | 1024–1439 | Sidebar 240 px, grid 12 kolom |
| `xl` | 1440 ke atas | Konten maksimum 1440, panel detail di samping |

- Flutter mengikuti kelas lebar: compact di bawah 600, medium 600–839, expanded 840 ke atas. Pada medium ke atas, navigator soal menjadi panel samping.
- Ikon: Lucide (`lucide-react`, `lucide_icons_flutter`), ukuran 16, 20, 24. Pastikan nama ikon tersedia di versi paket yang dipasang.
- Durasi: `fast` 120 ms, `base` 200 ms, `slow` 300 ms, easing ease-out. Hormati `prefers-reduced-motion` dan `MediaQuery.disableAnimations`.

### 2.6 Teks Arab dan arah baca

Soal, stimulus, dan opsi bisa berbahasa Arab. Ini bukan kasus tepi — harus diuji sejak komponen pertama.

- Setiap blok teks soal memakai arah otomatis: web `dir="auto"`, Flutter mendeteksi arah per blok (bukan memaksa LTR satu halaman) dan meratakan ke `start`.
- Font Arab memakai Noto Naskh Arabic; jangan memaksa Plus Jakarta Sans pada teks Arab. Campur Latin/Arab memakai fallback berurutan, bukan font tunggal.
- Label opsi `A.`–`D.`, angka, dan istilah Latin tetap LTR di dalam kalimat Arab; jangan membalik tanda baca atau urutan opsi.
- Teks Arab tidak boleh dipotong dengan elipsis di dalam soal; biarkan membungkus. Untuk pratinjau di tabel, potong per kata dengan tanda baca yang benar.
- Uji render dengan soal campuran Arab–Latin di web dan Flutter sebelum T4.7 (editor soal).

## 3. Komponen inti dan pola UI

### 3.1 Dasar

| Komponen | Varian | Aturan |
| --- | --- | --- |
| Button | primary, secondary, ghost, danger; sm 32 (web saja), md 40, lg 48 | Label berupa kata kerja ("Catat Pembayaran"). Saat loading, tombol terkunci dan lebarnya tetap. |
| StatusBadge | `domain` + `code` | Warna, label, ikon diambil dari `statusMap`. Tidak menerima warna bebas. |
| Card | default, interactive | e0, radius lg. Kartu interaktif punya satu target klik. |
| AppShell | web, mobile | Web: sidebar per role, topbar berisi logo sekolah dan role aktif. Mobile: bottom navigation 3–5 item. |

Semua kontrol punya state: default, hover (web), focus, pressed, disabled, loading, error.

### 3.2 Form dan input

Pola field: label di atas, kontrol, lalu hint atau pesan error. Tandai field opsional dengan "(opsional)". Validasi saat blur dan saat submit, lalu fokus ke error pertama.

| Komponen | React | Flutter | Perilaku wajib |
| --- | --- | --- | --- |
| Teks | `TextField` | `AppTextField` | Error berupa ikon + kalimat yang menyebut cara memperbaiki. |
| Angka dan uang | `MoneyInput` | `MoneyField` | Prefix Rp, pemisah ribuan otomatis, rata kanan, keyboard numerik. Nilai yang dikirim integer. |
| Select | `Select` | `AppSelect` (bottom sheet) | Untuk 7 opsi atau kurang. |
| Combobox cari | `Combobox` | `SearchSheet` | Debounce 300 ms, hasil menampilkan nama + NIS + kelas, ada state kosong dan gagal. |
| Multi-select sub-role | `SubRolePicker` | tidak dipakai | Daftar checkbox berkelompok, chip pilihan di atas, ringkasan dampak izin sebelum simpan. |
| Assignment matrix | `AssignmentMatrix` | tidak dipakai | Lihat 3.3. |
| Tanggal dan waktu | `DatePicker`, `TimeRange` | picker Material | Bisa diketik `dd/mm/yyyy`. Jadwal ujian menampilkan zona dan durasi terhitung. |
| Kredensial sekali tampil | `CredentialCard` | tidak dipakai | Lihat 3.4. |

### 3.3 Assignment matrix per komponen dana

- Baris adalah komponen dana (SPP, Kegiatan, Pembangunan). Kolom adalah penanggung jawab atau sub-role.
- Isi sel adalah hak: `pegang dana`, `catat pengeluaran`, `setujui`. Gunakan chip yang bisa dipilih lebih dari satu.
- Header baris dan kolom lengket. Sediakan filter nama dan aksi massal per kolom.
- Perubahan ditandai titik dan dikumpulkan. Bar bawah menampilkan "4 perubahan · Batalkan · Simpan".
- Komponen tanpa pemegang menampilkan badge `Dipegang TU`.
- Keyboard: panah berpindah sel, Spasi memilih, Enter membuka daftar hak.

### 3.4 Kartu kredensial sekali tampil

Dipakai setelah onboarding siswa atau wali murid.

- Isi: nama, peran, **kode sekolah**, username ber-prefix (contoh `smpn1-s-240117`), password sementara dalam font `mono`, nama dan logo sekolah, serta URL aplikasi atau QR ke halaman login.
- Kode sekolah wajib ada: login memerlukan `school` + `username` + password, jadi kartu tanpa kode sekolah tidak bisa dipakai.
- Hindari karakter mirip (`0 O 1 l I`) pada password yang dibuat otomatis.
- Aksi: Salin username, Salin password, Salin keduanya, Cetak (satu kartu atau massal per A4).
- Peringatan tetap: "Password hanya ditampilkan sekali. Salin atau cetak sebelum menutup."
- Menutup dialog memerlukan centang "Sudah saya simpan". Escape dan klik luar dinonaktifkan.
- Password tidak disimpan di `localStorage`, URL, log, atau analytics. Bila hilang, jalurnya adalah reset.
- Ekspor massal berisi password diberi peringatan dan dicatat di audit log.

### 3.5 Tabel data (web)

`DataTable` memuat toolbar (cari, filter chip, ekspor), header lengket, sortir, paginasi server, pilihan baris, dan menu aksi per baris. Kolom pertama adalah identitas, angka rata kanan, status di dekat aksi.

| Tabel | Kolom | Catatan |
| --- | --- | --- |
| Jurnal keuangan | Tanggal, No. bukti, Komponen, Uraian, Debit, Kredit, Saldo, Petugas | Baris total lengket. Koreksi lewat entri pembalik, bukan hapus. |
| Pinjaman antar-komponen | Dari, Ke, Tanggal, Pokok, Dikembalikan, Sisa, Status | Expand baris untuk riwayat pengembalian. |
| Tagihan | Siswa, Kelas, Komponen, Jatuh tempo, Nominal, Terbayar, Sisa, Status | Aksi utama "Terima Pembayaran". |
| Siswa dan wali | Nama, NIS, Kelas, Wali, Username, Status akun | Tidak pernah menampilkan password. |
| Absensi harian | Siswa, segmented control status, catatan | Default `Belum diisi`. "Tandai semua hadir" bisa di-undo. |
| Ujian | Judul, Mapel, Kelas, Jadwal, Durasi, Peserta, Status | Pengawas melihat status sinkron per siswa. |
| Sekolah (`platform_admin`) | Sekolah, Prefix, Paket, Berlaku sampai, Status, Admin awal | Menangguhkan sekolah butuh ketik ulang nama sekolah. |

Di mobile, tabel menjadi daftar `ListTile`: judul dan subjudul di kiri, nominal dan badge di kanan.

### 3.6 Status dan umpan balik

| Komponen | Kapan dipakai | Aturan |
| --- | --- | --- |
| Toast / SnackBar | Hasil aksi ringan | Sukses hilang dalam 4 detik. Error bertahan sampai ditutup. Maksimal 3 bertumpuk. |
| Banner | Kondisi yang masih berlangsung | Offline, antrean sinkron, langganan tertunggak. Tidak menutupi timer. |
| ConfirmDialog | Aksi penting atau sulit dibatalkan | Judul berupa pertanyaan, ringkasan data, tombol berlabel kata kerja. Fokus awal pada Batal. |
| EmptyState | Data kosong | Bedakan "belum ada data", "filter tanpa hasil", dan "tidak punya akses". Satu aksi lanjutan. |
| Skeleton | Muat lebih dari 300 ms | Bentuk meniru tata letak akhir. Nominal tidak pernah tampil `Rp0` saat memuat. |
| ErrorState | Gagal memuat | Pesan jelas, tombol Coba lagi, kode referensi. |

Isi wajib dialog keuangan:

| Aksi | Ringkasan yang ditampilkan |
| --- | --- |
| Terima pembayaran | Siswa, tagihan, nominal, metode, sisa setelah bayar |
| Serah-terima | Dari, ke, komponen, nominal, tanggal; status awal `Menunggu serah-terima` |
| Pengeluaran | Komponen, penanggung jawab, nominal, saldo sebelum dan sesudah, bukti |
| Pinjaman antar-komponen | Komponen asal dan tujuan, nominal, saldo keduanya sesudah transaksi, alasan |

Tombol konfirmasi menyebut nominal, contoh "Catat Pinjaman Rp2.000.000". Kirim dengan idempotency key agar klik ganda tidak mencatat dua kali.

### 3.7 Layar autentikasi

Login memakai tiga field: **kode sekolah** (3–8 alfanumerik), **username**, dan **password**. Jangan menebak sekolah dari subdomain — satu aplikasi melayani banyak sekolah.

| Kondisi | Tampilan |
| --- | --- |
| `401 INVALID_CREDENTIALS` | "Kode sekolah, username, atau password salah." Jangan membedakan mana yang salah. |
| `429 TOO_MANY_REQUESTS` | "Terlalu banyak percobaan. Coba lagi dalam 1 menit." Tombol nonaktif sementara. |
| `403 SCHOOL_SUSPENDED` | "Sekolah sedang ditangguhkan. Hubungi admin sekolah." |
| `mustChangePassword = true` | Setelah login, paksa layar ganti password sebelum AppShell; tidak bisa dilewati. |
| Offline | "Butuh koneksi untuk masuk." Jangan mengizinkan login offline. |

- Password memakai show/hide, `autocomplete="current-password"` (login) dan `new-password` (ganti password); jangan memblokir paste.
- Ganti password: password baru minimal 12 karakter, konfirmasi, indikator kekuatan sederhana; setelah sukses semua sesi lain dicabut.
- Fokus otomatis ke field pertama yang kosong; error validasi di bawah field memakai `text.danger` + ikon.
- Setelah login, simpan token di penyimpanan aman (Flutter `flutter_secure_storage`), bukan `localStorage`; refresh token tidak pernah ditampilkan di UI.

## 4. Pola khusus Flutter

### 4.1 Ujian siswa (prioritas 1)

Alur: Daftar ujian → Instruksi dan cek kesiapan → Pengerjaan → Tinjau → Konfirmasi → Bukti terkumpul.

```
┌──────────────────────────────┐
│ Matematika          ⏱ 42:15 │  ExamHeader (lengket)
│ ☁ Terkirim ke server         │  SyncIndicator
├──────────────────────────────┤
│ Soal 7 dari 40     ⚑ Ragu    │
│                              │
│ Teks soal (bodyLg)           │  QuestionCard (gulir)
│ [gambar, bisa diperbesar]    │
│                              │
│ ( ) A. …                     │
│ (•) B. …                     │
│ ( ) C. …                     │
│ ( ) D. …                     │
├──────────────────────────────┤
│ ‹ Sebelumnya  ▦ 7/40  Lanjut ›│  ExamBottomBar
└──────────────────────────────┘
```

| Komponen | Spesifikasi |
| --- | --- |
| `ExamListCard` | Mapel, jadwal + zona, durasi, jumlah soal, status: Akan datang, Bisa dimulai, Sedang dikerjakan, Terkumpul, Terlewat. |
| `ExamHeader` | Timer netral; `warning` pada 5 menit; `danger` pada 1 menit. Disertai ikon dan pengumuman screen reader di ambang itu saja. |
| `QuestionNavigator` | Bottom sheet grid, sel 48 dp. Terjawab = terisi; kosong = garis tepi; ragu = ikon bendera; aktif = cincin tebal. Ada legenda dan jumlah. |
| `ChoiceOption` | Seluruh baris bisa diketuk, tinggi minimal 56 dp, terpilih = border 2 dp + radio terisi. Mendukung teks panjang, gambar, dan teks Arab RTL. |
| `QuestionImage` | Ketuk untuk lightbox: pinch/zoom, pan, tombol tutup 48 dp, alt text dari soal. Gambar di-cache offline; tampilkan skeleton selama memuat. |
| `FlagButton` | Tombol "Ragu" per soal. Status disimpan di SQLite lokal dan ikut disinkronkan (`exam_answers.is_flagged`); menandai ragu tidak mengubah jawaban. |
| `SyncIndicator` | Selalu terlihat, ikon + teks + waktu terakhir terkirim. |
| `OfflineBanner` | "Offline. Jawaban aman di perangkat dan akan dikirim saat tersambung." Hanya tampil bila penyimpanan lokal memang berhasil. |

Urutan status simpan:

| Dari | Ke | Syarat |
| --- | --- | --- |
| `saving` | `saved_local` | SQLite lokal sudah commit |
| `saved_local` | `queued_offline` | perangkat tidak online; jawaban masuk antrean |
| `saved_local` / `queued_offline` | `synced` | server mengonfirmasi revisi yang sama |
| `queued_offline` | `sync_failed` | kiriman gagal setelah backoff; tetap di antrean |
| `sync_failed` | `synced` | percobaan berikutnya berhasil |

`saving` tidak pernah menjadi status akhir. `synced` hanya boleh tampil setelah server mengonfirmasi, bukan setelah request dikirim.

Panah dari perangkat ke server hanya dianggap selesai setelah server mengonfirmasi. Setiap jawaban membawa nomor revisi agar kiriman lama tidak menimpa yang baru.

**Keluar aplikasi.** Pantau `AppLifecycleState` (`inactive`, `hidden`, `paused`). Simpan segera, catat kejadian dan durasinya untuk pengawas, dan saat kembali tampilkan dialog "Kamu keluar dari ujian selama 12 detik. Kejadian ini dicatat." Timer tetap berjalan. Aplikasi biasa tidak bisa mencegah semua cara keluar, jadi jangan menjanjikan "terkunci" di antarmuka. `inactive` juga muncul karena panggilan atau panel notifikasi, sehingga jangan otomatis dianggap pelanggaran.

**Konfirmasi pengumpulan** (`SubmitExamDialog`):

- Ringkasan: terjawab 37, kosong 3, ragu 2, sisa waktu 08:12.
- Tombol "Periksa lagi" (fokus awal) dan "Kumpulkan". Soal kosong bisa diketuk untuk langsung dibuka.
- Bila offline: "Kumpulkan" membuat status `Menunggu dikirim`, bukan `Terkumpul`. Minta siswa tidak menghapus aplikasi dan lapor pengawas.
- Waktu habis: jawaban dikunci dan dikirim otomatis. Aturan penerimaan kiriman terlambat ditentukan server.
- Bukti terkumpul menampilkan waktu server dan kode pengumpulan.

**Riwayat nilai dan kehadiran siswa** memakai komponen yang sama dengan dashboard wali, tanpa child switcher.

### 4.2 Dashboard wali murid (prioritas 4)

| Komponen | Spesifikasi |
| --- | --- |
| `ChildSwitcher` | Di app bar: avatar, nama, kelas, sekolah, ikon buka. Mengetuk membuka bottom sheet berisi semua anak. Dengan 2–4 anak boleh memakai chip horizontal. Pilihan diingat. |
| `ChildCard` | Nama, kelas, kehadiran hari ini, jumlah tagihan terbuka. |
| `AttendanceSummaryCard` | Status hari ini (besar) + rekap bulan: Hadir, Terlambat, Sakit, Izin, Alpa. |
| `GradeSummaryCard` | Rata-rata, 3 nilai terbaru, tautan ke rekap per mapel. |
| `BillingSummaryCard` | Total sisa tagihan, jatuh tempo terdekat, badge status. |
| `AttendanceHistory` | Kalender bulanan dengan ikon per hari + daftar di bawahnya. |
| `BillDetail` | Komponen, nominal, potongan, terbayar, sisa, jatuh tempo, riwayat cicilan. |
| `ReceiptView` | Nomor kuitansi, sekolah, siswa, rincian, petugas TU, tanggal; unduh dan bagikan PDF. |

Saat anak diganti, kosongkan data lama dan tampilkan skeleton supaya data dua anak tidak tercampur. Simpan cache per `tenantId` + `studentId`. Data offline diberi label "Terakhir diperbarui 08 Des, 07:10". Pembayaran dilakukan lewat TU, jadi layar tagihan menampilkan petunjuk bayar di TU, bukan tombol "Bayar".

### 4.3 Perangkat absensi (LCD 20×4)

LCD karakter tidak menampilkan grafik, warna, atau Arab. Aturan konten:

- Maksimum 20 karakter per baris, 4 baris; ASCII saja (tanpa aksen/emoji). Nama panjang dipotong dengan elipsis di akhir.
- Baris 1 status (`SCAN KARTU`, `HADIR`, `TERLAMBAT`, `TIDAK DIKENAL`), baris 2 nama (maks 20), baris 3 kelas + jam server, baris 4 pesan atau aksi.
- Jangan mengandalkan warna LED saja; status juga ditulis sebagai teks.
- Pesan galat jaringan: `OFFLINE - TERSIMPAN` dan jumlah antrean, bukan kode internal.
- Jam di LCD memakai waktu server (zona sekolah), bukan jam perangkat.

## 5. Aksesibilitas dan multi-tenant

### 5.1 Aksesibilitas (target WCAG 2.2 AA)

| Area | Aturan |
| --- | --- |
| Kontras | Teks 4,5:1; teks besar, ikon bermakna, dan tepi kontrol 3:1. |
| Target sentuh | Mobile minimal 48×48 dp, jarak antar target 8 dp. Web minimal 32×32 px, 44×44 di tablet. |
| Fokus keyboard | `:focus-visible` outline 2 px `focus.ring`, offset 2 px. Jangan menghapus outline tanpa pengganti. |
| Navigasi web | Skip link, urutan tab logis, modal memerangkap fokus lalu mengembalikannya ke pemicu. |
| Screen reader | Label pada tombol ikon; toast `role=status`, error `role=alert`; Flutter memakai `Semantics`. |
| Skala teks | Tata letak tetap utuh pada 200%. Jangan mematikan `textScaler`. |
| Timer | Tidak diumumkan tiap detik. Siswa dengan tambahan waktu diatur di server. |
| Gerak | Tanpa kedip. Hormati pengaturan kurangi animasi. |

### 5.2 Dark mode

Pilihan: Terang (default), Gelap, Ikuti sistem. Gunakan token dark di bagian 1, bukan inversi otomatis. Logo sekolah mendapat alas putih bila tidak punya versi gelap. Cetakan kuitansi dan kartu kredensial selalu memakai tema terang. Tema tidak boleh berganti otomatis di tengah ujian.

### 5.3 Branding per sekolah

| Boleh diubah sekolah | Terkunci |
| --- | --- |
| Nama, nama pendek, logo, satu warna brand, kop kuitansi | Warna status, netral, tipografi, spacing, radius, fokus, tata letak |

Sekolah hanya memasukkan satu warna (`brandSeed`). Sistem menurunkan token aksi:

1. Light: pakai seed bila kontrasnya terhadap `bg.surface`, `bg.canvas`, dan teks putih minimal 4,5:1. Jika tidak, gelapkan bertahap sampai lolos.
2. Dark: terangkan seed sampai minimal 4,5:1 terhadap `bg.surface` dan `bg.raised`, dengan `onPrimary` gelap.
3. `primaryHover`: satu tingkat lebih gelap (light) atau lebih terang (dark).
4. Hitung di backend saat disimpan, tampilkan pratinjau, kirim hasil jadi ke React dan Flutter agar keduanya identik.

- Seed yang mirip merah atau hijau tetap boleh, tetapi tombol destruktif selalu memakai `action.danger`, ikon, dan label eksplisit.
- Data tema:

```json
{
  "tenantId": "sch_001",
  "name": "SMP Negeri 1 Contoh",
  "shortName": "SMPN 1",
  "usernamePrefix": "smpn1",
  "logoUrl": "https://cdn.example.com/sch_001/logo.png",
  "brandSeed": "#0F766E",
  "tokens": {
    "light": { "primary": "#0F766E", "primaryHover": "#115E59", "onPrimary": "#FFFFFF" },
    "dark":  { "primary": "#2DD4BF", "primaryHover": "#5EEAD4", "onPrimary": "#0B1220" }
  },
  "timezone": "Asia/Jakarta"
}
```

- Pemetaan ke skema: `tenantId` → `schools.id`, `name` → `name`, `shortName` → `short_name` (**belum ada**), `usernamePrefix` → `username_prefix` (**belum ada**), `logoUrl` → `/media/<file>` dari `logo_media_id`, `brandSeed` → `brand_seed` (**belum ada**), `timezone` → `timezone`. Tiga kolom baru ditambahkan pada migrasi T2.1; sebelum itu tema per sekolah belum bisa disimpan, jadi jangan membangun UI yang mengasumsikannya sudah ada.
- Logo: SVG atau PNG transparan, diperiksa dan disanitasi saat unggah. Fallback berupa inisial.
- Isolasi: nama sekolah selalu terlihat di shell; cache, penyimpanan lokal, dan antrean offline diberi kunci per `tenantId`; ganti tenant atau logout membersihkan tema dan data.
- Antrean jawaban ujian yang belum terkirim tidak boleh ikut terhapus saat logout. Peringatkan dan tahan logout.

### 5.4 Cetak

Kuitansi dan kartu kredensial selalu memakai tema terang, juga saat aplikasi dark mode.

- A4, margin 12 mm; konten tidak boleh terpotong saat "print to PDF".
- Hitam di atas putih; jangan mengandalkan warna status. Sertakan label teks dan ikon.
- QR minimal 20×20 mm dan tetap terbaca setelah difotokopi.
- Kartu kredensial massal: 2×4 per A4, garis potong tipis, password dalam `mono` minimal 10 pt.
- Uji cetak grayscale sebelum rilis; jangan mencetak password ke log atau analytics.

## 6. Panduan implementasi

### 6.1 Satu sumber token

Simpan token di `design-tokens/tokens.json`, lalu hasilkan CSS dan Dart lewat skrip (misalnya Style Dictionary). File hasil generate tidak diedit manual.

```
design-tokens/
  tokens.json            # primitive, semantic light/dark, space, radius, type
  status-map.json        # domain + code -> label, tone, icon
  build.mjs              # -> tokens.css, app_tokens.g.dart, statusMap
```

### 6.2 Struktur React

```
web/src/
  app/                   # router, providers, guard per role
  styles/                # tokens.css (generated), globals.css
  theme/                 # ThemeProvider, TenantThemeProvider
  components/
    ui/                  # Button, TextField, Select, Dialog, Toast, Badge
    form/                # MoneyInput, Combobox, DatePicker, SubRolePicker
    data/                # DataTable, FilterBar, Pagination, EmptyState, Skeleton
    domain/              # StatusBadge, CredentialCard, AssignmentMatrix, FinanceConfirmDialog
    layout/              # AppShell, Sidebar, Topbar, PageHeader
  features/
    platform/  roles/  onboarding/  exams/  attendance/  finance/
  lib/                   # format.ts, statusMap.ts, permissions.ts
```

### 6.3 Struktur Flutter

```
mobile/lib/
  app/                   # router, bootstrap, tenant session
  design/
    tokens/              # app_tokens.g.dart
    theme/               # app_theme.dart, status_colors.dart, tenant_theme.dart
    widgets/             # app_button, app_text_field, status_badge, app_dialog,
                         # empty_state, skeleton, sync_banner
  core/                  # format/, storage/, sync/, network/
  features/
    exam/
      data/              # local db, sync queue, repository
      presentation/      # screens/, widgets/ (exam_header, question_navigator, ...)
    guardian/            # child_switcher, summary cards, billing, receipt
    history/             # attendance, grades
```

Aturan arah impor: `features` boleh memakai `components`/`design`, tidak sebaliknya, dan antar-fitur tidak saling impor.

### 6.4 Kode awal React

```css
/* styles/tokens.css (potongan) */
:root {
  --bg-canvas:#F8FAFC; --bg-surface:#FFFFFF; --bg-subtle:#F1F5F9;
  --text-primary:#0F172A; --text-secondary:#475569;
  --border-default:#E2E8F0; --border-control:#7C8AA0;
  --primary:#047857; --on-primary:#FFFFFF; --focus:#059669;
  --success-bg:#DCFCE7; --success-fg:#166534;
  --radius-md:8px; --radius-lg:12px;
}
[data-theme="dark"] {
  --bg-canvas:#081417; --bg-surface:#0F1C20; --bg-subtle:#16262B;
  --text-primary:#EFF5F4; --text-secondary:#9DB0AD;
  --border-default:#24363C; --border-control:#7C9298;
  --primary:#10B981; --on-primary:#04120E; --focus:#34D399;
  --danger-solid:#DC2626; --on-danger:#FFFFFF;
  --success-bg:#10301F; --success-fg:#86EFAC;
}
:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
```

```ts
// lib/format.ts — nominal selalu integer rupiah
const rupiah = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

export function formatRupiah(value: number): string {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError('nominal harus integer rupiah');
  }
  return `${value < 0 ? '−' : ''}Rp${rupiah.format(Math.abs(value))}`;
}
```

### 6.5 Kode awal Flutter

```dart
// design/theme/app_theme.dart
import 'package:flutter/material.dart';

ThemeData buildTheme({
  required Brightness brightness,
  required Color primary,
  required Color onPrimary,
}) {
  final dark = brightness == Brightness.dark;
  final scheme = ColorScheme.fromSeed(seedColor: primary, brightness: brightness)
      .copyWith(
        primary: primary,
        onPrimary: onPrimary,
        surface: Color(dark ? 0xFF111A2E : 0xFFFFFFFF),
        onSurface: Color(dark ? 0xFFF1F5F9 : 0xFF0F172A),
        error: Color(dark ? 0xFFF87171 : 0xFFB91C1C),
      );

  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    fontFamily: 'Plus Jakarta Sans',
    scaffoldBackgroundColor: Color(dark ? 0xFF0B1220 : 0xFFF8FAFC),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(48, 48),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
    ),
  );
}

const moneyStyle = TextStyle(
  fontFeatures: [FontFeature.tabularFigures()],
  fontWeight: FontWeight.w600,
);
```

Warna status tidak masuk `ColorScheme`, jadi dibawa lewat `ThemeExtension`. Daftarkan di `ThemeData(extensions: [...])` dan buat satu instance untuk light, satu untuk dark.

```dart
// design/theme/status_colors.dart
import 'package:flutter/material.dart';

typedef Tone = ({Color bg, Color fg});

@immutable
class StatusColors extends ThemeExtension<StatusColors> {
  const StatusColors({required this.tones});
  final Map<String, Tone> tones; // success, warning, danger, ...

  static const light = StatusColors(tones: {
    'success': (bg: Color(0xFFDCFCE7), fg: Color(0xFF166534)),
    'warning': (bg: Color(0xFFFEF3C7), fg: Color(0xFF92400E)),
    // lengkapi dari tabel 1.3
  });

  @override
  StatusColors copyWith({Map<String, Tone>? tones}) =>
      StatusColors(tones: tones ?? this.tones);

  @override
  StatusColors lerp(StatusColors? other, double t) =>
      t < 0.5 || other == null ? this : other;
}
```

### 6.6 Urutan pengerjaan

Kerjakan satu tahap per sesi dan lanjut hanya bila kriterianya lolos.

| Tahap | Isi | Selesai bila |
| --- | --- | --- |
| 1 | Token, tema light/dark, format angka | Halaman contoh sama di React dan Flutter |
| 2 | Komponen dasar dan StatusBadge | Semua state ada di Storybook / Widgetbook |
| 3 | Ujian Flutter | Lolos uji mode pesawat, app ditutup paksa, dan waktu habis saat offline |
| 4 | Auth, AppShell, tenant theme | Ganti sekolah tidak menyisakan data atau warna lama |
| 5 | Onboarding, role, assignment matrix | Alur kredensial sekali tampil teruji |
| 6 | Absensi dan keuangan | Klik ganda tidak menghasilkan transaksi ganda |
| 7 | Dashboard wali murid | Pergantian anak tidak mencampur data |

Urutan ini mendahulukan ujian siswa (prioritas 1). Geser tahap 4 ke depan bila ujian sudah membutuhkan login.

### 6.7 Prompt template untuk vibe coding

```
Buat komponen <Nama> untuk <React | Flutter>.
Ikuti design system: hanya token semantik, tanpa hex atau ukuran lepas.
State wajib: default, focus, disabled, loading, error, empty.
Status memakai StatusBadge dari statusMap (ikon + label).
Angka memakai format.ts / formatter Dart dan tabular figures.
Aksesibilitas: label, keyboard atau target 48 dp, dark mode.
Sertakan story/widgetbook dan satu tes perilaku.
Jangan mengubah file di luar folder <path>.
```

Simpan aturan ini juga di file instruksi repo (misalnya `CLAUDE.md`) agar berlaku di setiap sesi.

## 7. Catatan revisi (8 Des 2026)

Revisi 2 diselaraskan dengan implementasi M1 dan keputusan proyek:

- Rupiah selalu bilangan bulat; DB `numeric(18,2)` hanya bentuk skema. Formatter menolak non-integer.
- `EssayAnswer` dihapus — ujian MCQ-only; "Ragu" membutuhkan `exam_answers.is_flagged`.
- Status sekolah memakai enum nyata; `trial`/`past_due` ditandai sebagai status turunan langganan.
- Ditambahkan: token disabled/scrim/skeleton/danger/selection/pressed, palet grafik, font mono, aturan Arab RTL, layar auth, kode sekolah di kartu kredensial, lightbox gambar, spesifikasi cetak, dan aturan LCD 20×4.
- Diagram status simpan jawaban yang hilang saat ekspor diganti tabel transisi.
