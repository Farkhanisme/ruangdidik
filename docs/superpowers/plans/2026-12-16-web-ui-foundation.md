# Web UI Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membangun fondasi UI web Ruang Didik dengan token emerald/slate, shadcn yang diselaraskan, shell baru, layar login, dan halaman Pengguna sebagai percontohan.

**Architecture:** Token semantik di `styles.css` dipetakan ke utilitas Tailwind/shadcn; komponen dasar dan komponen bersama memakai token itu. `AppShell` memakai sidebar desktop dan `Sheet` mobile. Halaman Pengguna memakai pola baru tanpa mengubah API atau alur data.

**Tech Stack:** React 19, Vite, Tailwind CSS v4, shadcn/ui (`new-york`), `radix-ui`, lucide-react, Plus Jakarta Sans, Noto Naskh Arabic.

**Spec:** `docs/superpowers/specs/2026-12-16-web-ui-foundation-design.md`

## Global Constraints

- Semua warna memakai token semantik; tidak ada hex/kelas warna hardcoded di komponen.
- Status selalu ikon + label + warna; jangan hanya warna.
- Light/dark setara; kontras teks minimal 4.5:1 dan kontrol minimal 3:1.
- Fokus keyboard terlihat; `prefers-reduced-motion` dihormati.
- Tidak mengubah API, izin, nama field, atau perilaku simpan/hapus.
- Dependency baru hanya `@fontsource-variable/noto-naskh-arabic`; pakai `radix-ui` yang sudah ada untuk `Select`, `Sheet`, `Tooltip`.
- Web belum punya test runner; verifikasi tiap task memakai typecheck/build dan checklist perilaku. Jangan menambah test runner untuk task UI ini.

## Review Focus

- Mobile 375px: `Sheet` menutup saat navigasi dipilih, fokus kembali ke pemicu, dan konten tidak melebar horizontal.
- Rail desktop: ikon tetap punya nama aksesibel dan tooltip saat diciutkan.
- Teks panjang: nama pengguna, username, dan peran tidak merusak toolbar/tabel di desktop maupun mobile.
- Tema: pasangan warna light/dark tetap terbaca, termasuk tombol destruktif dan badge status.
- Regresi halaman lain: halaman yang belum dimigrasikan tetap tampil wajar setelah token berubah.

---

### Task 1: Token, tipografi, dan base style

**Files:**
- Modify: `apps/web/package.json`
- Modify: `apps/web/src/main.tsx`
- Modify: `apps/web/src/styles.css`

**Interfaces:**
- Produces: token CSS `--bg`, `--panel`, `--surface-2`, `--line`, `--line-strong`, `--text`, `--muted`, `--accent`, `--accent-hover`, `--accent-fg`, `--danger`, `--danger-fg`, `--warn`, `--success`, `--ring`, `--sidebar`, `--sidebar-fg`, `--sidebar-muted`, `--sidebar-active`, `--sidebar-line`, `--elevation-card`.
- Produces: utilitas Tailwind `bg-sidebar`, `text-sidebar-fg`, `text-sidebar-muted`, `bg-sidebar-active`, `border-sidebar-line`, `shadow-card`, `bg-primary-hover`.

- [ ] **Step 1: Tambahkan font Arab**

Jalankan `pnpm --filter @simos/web add @fontsource-variable/noto-naskh-arabic`, lalu impor `@fontsource-variable/noto-naskh-arabic` di `apps/web/src/main.tsx` setelah impor Plus Jakarta Sans.

- [ ] **Step 2: Ganti token di `styles.css`**

Light:
```css
--bg: #f8fafc; --panel: #ffffff; --surface-2: #f1f5f9;
--line: #e2e8f0; --line-strong: #cbd5e1;
--text: #0f172a; --muted: #475569;
--accent: #047857; --accent-hover: #065f46; --accent-fg: #ffffff;
--danger: #b91c1c; --danger-fg: #ffffff; --warn: #92400e; --success: #166534;
--ring: #059669;
--sidebar: #064e3b; --sidebar-fg: #ecfdf5; --sidebar-muted: #a7f3d0;
--sidebar-active: rgba(255, 255, 255, 0.14); --sidebar-line: #065f46;
--elevation-card: 0 1px 2px rgb(15 23 42 / 0.04), 0 8px 24px -16px rgb(15 23 42 / 0.18);
```

Dark:
```css
--bg: #0b1220; --panel: #111a2e; --surface-2: #1f2a40;
--line: #26324a; --line-strong: #334155;
--text: #f1f5f9; --muted: #94a3b8;
--accent: #34d399; --accent-hover: #6ee7b7; --accent-fg: #0b1220;
--danger: #fca5a5; --danger-fg: #0b1220; --warn: #fcd34d; --success: #86efac;
--ring: #6ee7b7;
--sidebar: #081c17; --sidebar-fg: #ecfdf5; --sidebar-muted: #a7f3d0;
--sidebar-active: rgba(52, 211, 153, 0.16); --sidebar-line: #134e3f;
--elevation-card: 0 1px 2px rgb(0 0 0 / 0.24), 0 12px 28px -18px rgb(0 0 0 / 0.6);
```

Petakan di `@theme inline`: `--color-primary-hover`, `--color-primary-foreground: var(--accent-fg)`, `--color-destructive-foreground: var(--danger-fg)`, `--color-ring: var(--ring)`, dan token sidebar di atas; `--shadow-card: var(--elevation-card)`. Set radius `--radius-sm: 4px`, `--radius-md: 8px`, `--radius-lg: 12px`, `--radius-xl: 16px`.

- [ ] **Step 3: Tambahkan aturan dasar**

Di `@layer base`:
- `[dir='rtl'] { font-family: 'Noto Naskh Arabic Variable', var(--font-sans); }`
- Blok `@media (prefers-reduced-motion: reduce)` yang mematikan durasi animasi/transisi dan `scroll-behavior`.
- Pertahankan `body` memakai `var(--bg)`, `var(--text)`, dan font sans.

- [ ] **Step 4: Verifikasi**

Run: `pnpm --filter @simos/web typecheck && pnpm --filter @simos/web build`
Expected: keduanya sukses tanpa error.

- [ ] **Step 5: Commit**

```bash
git add apps/web/package.json pnpm-lock.yaml apps/web/src/main.tsx apps/web/src/styles.css
git commit -m "feat(web): fondasi token emerald dan tipografi"
```

---

### Task 2: Komponen shadcn dan komponen bersama

**Files:**
- Create: `apps/web/src/components/ui/select.tsx`
- Create: `apps/web/src/components/ui/sheet.tsx`
- Create: `apps/web/src/components/ui/tooltip.tsx`
- Create: `apps/web/src/components/common/stat-card.tsx`
- Modify: `apps/web/src/components/ui/button.tsx`
- Modify: `apps/web/src/components/ui/card.tsx`
- Modify: `apps/web/src/components/ui/input.tsx`
- Modify: `apps/web/src/components/ui/textarea.tsx`
- Modify: `apps/web/src/components/ui/table.tsx`
- Modify: `apps/web/src/components/ui/badge.tsx`
- Modify: `apps/web/src/components/common/form-field.tsx`
- Modify: `apps/web/src/components/common/status-badge.tsx`
- Modify: `apps/web/src/components/common/empty-state.tsx`
- Modify: `apps/web/src/components/common/page-header.tsx`

**Interfaces:**
- Consumes: token Task 1.
- Produces: `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem` dari `select.tsx`; `Sheet`, `SheetContent`, `SheetHeader`, `SheetTitle` dari `sheet.tsx`; `Tooltip`, `TooltipTrigger`, `TooltipContent` dari `tooltip.tsx`. Semua memakai primitive dari paket `radix-ui`.
- Produces: `FormField({ label, htmlFor, hint, error, children })`, `StatusBadge({ tone, icon: LucideIcon, children })`.
- Produces: `StatCard({ label, value, icon, hint })` dengan `value: React.ReactNode`, `icon?: LucideIcon`, `hint?: string`.

- [ ] **Step 1: Buat tiga komponen shadcn**

Buat `select.tsx`, `sheet.tsx`, dan `tooltip.tsx` mengikuti gaya shadcn `new-york` yang sudah ada (gunakan `cn`, `data-slot`, `lucide-react`, dan primitive `radix-ui`). `SheetContent` mendukung `side="left"`; `Tooltip` mengekspor `TooltipProvider`.

- [ ] **Step 2: Setel ulang komponen dasar**

- `button.tsx`: `hover:bg-primary-hover` untuk default; varian destructive memakai `text-destructive-foreground`; tambah `duration-150 active:scale-[0.98]`; default `h-10`, `sm` `h-9`, `icon` `size-10`.
- `card.tsx`: `rounded-xl border-border/80 bg-card py-5 shadow-card`; header/content/footer `px-5`; gap `gap-5`.
- `input.tsx`: tinggi `h-10`, latar `bg-card`, teks `text-sm`, pertahankan focus ring. `textarea.tsx`: `min-h-24 bg-card text-sm`.
- `table.tsx`: header `bg-muted/60 text-xs font-semibold text-muted-foreground`; sel `px-3 py-2.5`.
- `badge.tsx`: varian destructive memakai `text-destructive-foreground`; padding `px-2.5 py-0.5`.
- `page-header.tsx`: judul `text-2xl font-bold tracking-tight md:text-[26px]`; deskripsi `mt-1.5 text-sm`.
- `empty-state.tsx`: ikon dalam wadah `size-11 rounded-2xl bg-muted`, judul `font-semibold`, deskripsi `text-sm max-w-sm`.
- `form-field.tsx`: tambah `error?: string`, render `<p role="alert" className="text-xs text-destructive">`; `hint` tetap tampil.
- `status-badge.tsx`: tambah `icon?: LucideIcon`; bila ada render ikon `size-3` `aria-hidden`, bila tidak ada pertahankan titik lama.
- `stat-card.tsx`: kartu ringkas dengan label `text-xs font-medium text-muted-foreground`, nilai `text-2xl font-bold tabular-nums`, ikon dalam wadah `size-9 rounded-lg bg-primary/10 text-primary`.

- [ ] **Step 3: Verifikasi**

Run: `pnpm --filter @simos/web typecheck && pnpm --filter @simos/web build`
Expected: sukses; tidak ada import yang saling melingkar.

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/components
git commit -m "feat(web): komponen shadcn dan pola UI bersama"
```

---

### Task 3: AppShell baru dan navigasi mobile

**Files:**
- Modify: `apps/web/src/AppShell.tsx`

**Interfaces:**
- Consumes: `Sheet*`, `Tooltip*`, `Button`, `ThemeToggle`; props `AppShell` tetap `{ user, items, current, onSelect, onLogout, children }`.
- Produces: shell dengan sidebar desktop dapat diciutkan (key lokal `simos.sidebar`), Sheet mobile, topbar dengan label halaman aktif, dan menu akun.

- [ ] **Step 1: Ganti struktur shell**

Di desktop (`md:`), buat layout `flex min-h-screen`: sidebar sticky `h-screen w-60` (atau `w-16` saat ciut) berlatar `bg-sidebar text-sidebar-fg`, lalu kolom konten fleksibel dengan topbar sticky `h-14` berlatar `bg-background/90 backdrop-blur border-b`.

Sidebar berisi area brand (logo + “Ruang Didik” saat terbuka), tombol ciut/lebar `aria-expanded`, dan daftar nav. Item aktif memakai `bg-sidebar-active text-sidebar-fg`; item lain `text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-fg`. Saat ciut, setiap item dibungkus `Tooltip` dengan label di sisi kanan dan tetap punya `aria-label`.

Di mobile (`< md`), jangan tampilkan sidebar; tampilkan tombol menu di topbar yang membuka `Sheet side="left"` selebar `w-72` dengan latar sidebar. Sertakan `SheetTitle` berkelas `sr-only` (“Navigasi utama”). Saat item dipilih, panggil `onSelect` lalu tutup sheet.

- [ ] **Step 2: Topbar dan menu akun**

Topbar berisi tombol menu mobile, label halaman aktif (dari `items`), spacer, `ThemeToggle`, dan menu akun. Menu akun memakai `DropdownMenu`: pemicu menampilkan ikon `UserRound` + nama pengguna pada layar `sm+` dan hanya ikon di mobile, `aria-label="Menu akun"`. Isi menu: label pengguna, separator, item “Keluar” bergaya destruktif yang memanggil `onLogout`. Bungkus isi shell dengan `TooltipProvider`.

- [ ] **Step 3: Verifikasi**

Run: `pnpm --filter @simos/web typecheck && pnpm --filter @simos/web build`
Expected: sukses. Checklist manual: ciutkan/lebarkan sidebar, reload mempertahankan state, buka/tutup Sheet dengan Escape dan pilih menu, Tab mencapai semua kontrol, mode terang/gelap terbaca.

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/AppShell.tsx
git commit -m "feat(web): shell dengan sidebar emerald dan navigasi mobile"
```

---

### Task 4: Layar login dan gerbang password

**Files:**
- Create: `apps/web/src/components/common/auth-layout.tsx`
- Modify: `apps/web/src/App.tsx` (LoginPage, PasswordGate)

**Interfaces:**
- Produces: `AuthLayout({ title, description, children })` dengan panel brand emerald di `lg+` dan header brand ringkas di mobile; `children` dirender di sisi form.
- Consumes: `AuthLayout`, `Card`, `Button`, `Input`, `Label`, `Alert`.

- [ ] **Step 1: Buat `AuthLayout`**

Panel brand memakai `bg-sidebar text-sidebar-fg` dengan aksen radial halus; berisi logo, judul “Ruang Didik”, dan satu kalimat nilai singkat. Sisi form memakai latar `bg-background`, padding `p-5 md:p-8`, dan kontainer `w-full max-w-sm`. Di bawah `lg`, tampilkan logo + nama aplikasi di atas form.

- [ ] **Step 2: Terapkan ke LoginPage dan PasswordGate**

Bungkus form login dengan `AuthLayout` berjudul “Masuk ke Ruang Didik” dan deskripsi singkat. Tambahkan `autoComplete="organization"` pada kode sekolah, `autoComplete="username"` pada username, dan `autoComplete="current-password"` pada password. Jangan ubah validasi atau pemanggilan `login`.

`PasswordGate` memakai `AuthLayout` berjudul “Ganti password sementara” dengan deskripsi nama pengguna; pesan peringatan password sementara tetap tampil di dalam kartu. Jangan ubah alur `ChangePassword`/`logout`.

- [ ] **Step 3: Verifikasi**

Run: `pnpm --filter @simos/web typecheck && pnpm --filter @simos/web build`
Expected: sukses. Checklist manual: login pada 375px dan 1280px, error alert terbaca di kedua tema, Tab/fokus masuk akal, tombol disabled saat proses.

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/components/common/auth-layout.tsx apps/web/src/App.tsx
git commit -m "feat(web): layar login dengan panel brand"
```

---

### Task 5: Halaman Pengguna sebagai percontohan

**Files:**
- Modify: `apps/web/src/App.tsx` (CredentialCard, CreateUser, UsersPage, SubRolePanel sesuai kebutuhan)

**Interfaces:**
- Consumes: `Select*`, `StatCard`, `StatusBadge` dengan `icon`, `FormField`, `EmptyState`, `PageHeader`.
- Produces: halaman Pengguna dengan ringkasan, toolbar filter, tabel, form, dialog, dan status baru; state/API tetap sama. Nilai filter peran kosong memakai sentinel `'all'` dan tidak dikirim ke query API.

- [ ] **Step 1: Ringkasan dan toolbar**

Di atas kartu tabel, tampilkan tiga `StatCard`: “Pengguna ditampilkan” (`rows.length`), “Aktif” (baris `status === 'active'`), dan “Wajib ganti password” (baris `must_change_password`), dengan hint “Sesuai filter saat ini”. Ganti input pencarian menjadi input berikon `Search` di kiri dengan `aria-label="Cari pengguna"`. Ganti `<select>` filter peran dengan `Select` shadcn, opsi pertama `value="all"` label “Semua peran”; kirim `role` ke API hanya bila bukan `'all'`. Tombol “Muat ulang” memakai ikon `RefreshCw`.

- [ ] **Step 2: Tabel dan status**

Pertahankan kolom dan data. Gunakan `StatusBadge` dengan ikon: aktif `CircleCheck`, terkunci `Lock`, nonaktif `CircleMinus`; pertahankan tone lama (aktif `success`, lainnya `outline`). Pastikan nama/username panjang terpotong atau membungkus tanpa merusak lebar tabel. Dialog reset tetap memakai ringkasan yang ada.

- [ ] **Step 3: Form buat pengguna dan panel lain**

Ganti `<select>` peran di `CreateUser` dengan `Select` shadcn, nilai awal `teacher_staff`. Tambahkan deskripsi singkat di header kartu. Rapikan `CredentialCard` dengan ikon `KeyRound` dan susunan tombol yang membungkus di mobile. Pertahankan semua handler, toast, dan pemanggilan API. Rapikan `SubRolePanel` dan `ProfileCard` hanya pada kelas tampilan tanpa mengubah perilaku.

- [ ] **Step 4: Verifikasi**

Run: `pnpm --filter @simos/web typecheck && pnpm --filter @simos/web build`
Expected: sukses. Checklist manual dengan akun yang punya izin `user.read`: cari, filter peran, muat ulang, buat pengguna, salin/unduh kredensial, buka sub-role, reset password (dialog dan aksi). Cek juga empty state (filter tanpa hasil) dan 375px/1280px di terang/gelap.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/App.tsx
git commit -m "feat(web): percontohan halaman pengguna dengan pola UI baru"
```

---

### Task 6: Dokumentasi dan verifikasi akhir

**Files:**
- Modify: `docs/Design System Manajemen & Operasional Sekolah Multi-Tenant.md`

**Interfaces:**
- Consumes: semua task sebelumnya.

- [ ] **Step 1: Selaraskan dokumen design system**

Ganti rujukan font Latin dari Inter menjadi Plus Jakarta Sans dan catat Noto Naskh Arabic untuk teks `dir="rtl"`. Tambahkan token sidebar dan `shadow-card` yang dipakai web. Jangan mengubah aturan uang, status, atau jurnal.

- [ ] **Step 2: Jalankan verifikasi proyek**

Run:
```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm --filter @simos/web build
```
Expected: semua sukses.

- [ ] **Step 3: Smoke check manual**

Jalankan `pnpm --filter @simos/web dev`, lalu cek:
- Login, shell, dan halaman Pengguna pada 375px, 768px, 1280px.
- Mode terang dan gelap; status, tombol destruktif, dan focus ring terbaca.
- Keyboard: Tab, Escape pada Sheet/Dropdown/Dialog, panah pada Select.
- Reduced motion aktif di OS: tidak ada animasi panjang.
- Halaman lain (Akademik, Bank Soal, Ujian, Siswa, Keuangan, Platform) tetap terbuka dan terbaca di kedua tema.

- [ ] **Step 4: Commit**

```bash
git add docs/'Design System Manajemen & Operasional Sekolah Multi-Tenant.md'
git commit -m "docs(design): selaraskan token dan tipografi web"
```
