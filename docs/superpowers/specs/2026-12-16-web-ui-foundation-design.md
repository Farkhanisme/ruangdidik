# Web UI Foundation Design

Tanggal: 2026-12-16
Status: disetujui
Arah: A — Rapi, premium, tetap tenang

## Intent

Menjadikan web app Ruang Didik terasa rapi, premium, dan punya karakter tanpa mengorbankan kepercayaan untuk data akademik, ujian, dan keuangan. Hasilnya adalah fondasi token, shell, dan pola komponen yang dipakai ulang oleh semua halaman berikutnya.

## Goals

- Menghilangkan kesan polos lewat hierarki, permukaan berlapis, tipografi, dan detail interaksi.
- Menyatukan warna, radius, bayangan, dan tipografi ke satu sumber token semantik yang terhubung ke shadcn.
- Menyediakan shell dan komponen pola halaman yang konsisten untuk pengembangan berikutnya.
- Menjaga light/dark, fokus keyboard, kontras, reduced-motion, dan tampilan mobile.

## Non-goals

- Mengubah alur, data, izin, atau API.
- Mendesain ulang aplikasi mobile.
- Menambah fitur baru atau grafik dashboard.
- Mengubah konsol Platform selain pewarisan token dan komponen dasar.

## Anti-goals

- Gradien atau glassmorphism di kartu data.
- Animasi berulang atau dekorasi ramai di halaman ujian.
- Status yang hanya dibedakan lewat warna.
- Dua sumber kebenaran untuk token warna/tipografi.

## Constraints

- Stack tetap React + Vite + Tailwind CSS v4 + shadcn/ui.
- Bahasa antarmuka Indonesia; nominal dan angka mengikuti aturan angka tabular.
- Hijau emerald sebagai warna aksi, netral slate, status selalu ikon + label + warna.
- Tidak menambah dependency selain font Arab yang dibutuhkan.

## Approaches

- **A — Rapi, premium, tetap tenang (dipilih):** emerald + slate, permukaan berlapis, bayangan tipis, tipografi tegas, animasi singkat. Paling cocok untuk data padat dan jangka panjang.
- **B — Hangat dan khas sekolah:** emerald + krem, heading serif, ilustrasi. Lebih berkarakter tetapi kurang netral untuk keuangan dan lebih mahal dirawat.
- **C — Ekspresif ala SaaS modern:** gradien, glass, bento, animasi banyak. Paling langsung menarik tetapi ramai dan berisiko pada kontras serta fokus ujian.

## Keputusan desain

- **Warna:** memakai token emerald + slate dari dokumen design system. Biru saat ini diganti; pasangan light/dark disetel ulang termasuk `onPrimary` dan `onDanger`.
- **Tipografi:** Plus Jakarta Sans tetap untuk UI; Noto Naskh Arabic ditambahkan untuk teks `dir="rtl"`. Dokumen design system diperbarui agar tidak lagi menyebut Inter.
- **Bentuk:** radius 4/8/12/16 untuk sm/md/lg/xl; kartu memakai border halus dan `shadow-card`; elevasi kuat hanya untuk overlay.
- **Shell:** sidebar emerald gelap full-height di desktop, rail dapat diciutkan dengan tooltip, `Sheet` untuk navigasi mobile, topbar tipis dengan konteks halaman, toggle tema, dan menu akun.
- **Login:** panel brand emerald di desktop, form di sisi kanan; versi mobile menumpuk dengan brand ringkas.
- **Status:** `StatusBadge` menerima ikon opsional; pemakaian baru wajib menyertakan ikon. Pemakaian lama tetap berfungsi dengan titik warna sampai dimigrasikan.
- **Interaksi:** transisi 150–200ms, `active:scale`, focus ring terlihat, dan aturan global `prefers-reduced-motion`.

## Cakupan fase 1

1. Token, tipografi, dan base style.
2. Komponen shadcn prasyarat: `Select`, `Sheet`, `Tooltip`, plus penyesuaian `Button`, `Card`, `Input`, `Table`, `Badge`.
3. Komponen bersama: `PageHeader`, `FormField`, `StatusBadge`, `EmptyState`, `StatCard`.
4. Shell dan layar autentikasi admin sekolah.
5. Halaman **Pengguna** sebagai percontohan: ringkasan, toolbar filter, tabel, form, dialog, dan status.
6. Pembaruan dokumen design system dan verifikasi akhir.

Halaman lain (Akademik, Bank Soal, Ujian, Siswa, Keuangan, Platform) dimigrasikan bertahap setelah pola percontohan disetujui.

## Risiko

Perubahan token menyentuh semua halaman sekaligus. Mitigasi: semua halaman yang ada sudah memakai token semantik, lalu dilakukan smoke check halaman lain pada mode terang dan gelap. Halaman yang belum dimigrasikan tetap memakai pola lama sampai gilirannya.
