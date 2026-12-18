# Mockup Mobile UI - Ruang Didik

Mockup HTML statis untuk memverifikasi arah tampilan aplikasi Flutter sebelum implementasi. Tidak ada dependency, build, atau koneksi API. Setiap kali CSS atau JS berubah, naikkan angka `?v=` pada tautan di `index.html` agar cache Cloudflare tidak memakai aset lama.

## Buka

Langsung buka `index.html` di browser, atau jalankan server statis:

```bash
python3 -m http.server 4174 --directory mockups/mobile-ui
```

Lalu buka `http://localhost:4174`.

## Isi

- Layar: Login, Ganti password, Home, Daftar ujian, Sesi ujian.
- Tema: Terang dan Gelap (Deep Pine Slate).
- Logo asli `logo-ruang-didik-v4.svg` dipakai di Login dan app bar Home.
- Semua layar utama memakai keluarga masthead emerald yang sama: ornamen lengkungan pintu berlapis, glow kuning lembut, dan logo asli Ruang Didik.
- Home memakai masthead besar, kartu sesi aktif berhias, dan ilustrasi lembar ujian.
- Login, Ganti password, Daftar ujian, dan Sesi ujian memakai masthead ringkas yang selaras. Kartu soal dan pilihan jawaban tetap bersih agar fokus ujian terjaga.
- State daftar ujian: data contoh, memuat, kosong, gagal memuat, dan semua siap offline.
- Font Plus Jakarta Sans dan Noto Naskh Arabic dibundel lokal.
- Semua data adalah data contoh untuk pratinjau.

## Alur uji

1. Isi form login lalu tekan Masuk.
2. Dari Home, buka Ganti password, lalu Daftar ujian.
3. Di Daftar ujian, ubah state melalui panel pratinjau di atas.
4. Tekan Mulai pada ujian yang siap offline untuk melihat sesi ujian.
5. Uji tombol Ragu-ragu, Sebelumnya, dan Berikutnya.

Mockup ini bukan aplikasi final. Interaksi hanya simulasi untuk verifikasi visual.
