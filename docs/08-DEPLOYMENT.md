# 08 — Deployment, Jaringan & Operasi Server

Dokumen ini menggantikan asumsi "VPS + Postgres managed" di `02-ARCHITECTURE.md` §8. Server adalah komputer madrasah sendiri, diakses lewat **Cloudflare Tunnel** (tanpa IP publik, tanpa port terbuka).

## 0. Status per 8 Desember 2026

| Item | Kondisi |
|---|---|
| Domain | `mtsmaariftieng.sch.id` (registrar Jagoanhosting) |
| Nameserver | ✅ **`erin.ns.cloudflare.com` + `henry.ns.cloudflare.com`** (aktif, terverifikasi dari 1.1.1.1/9.9.9.9/8.8.8.8) |
| Record | ✅ 27 record, **semua DNS-only**; `A @` → `101.50.1.84` (website + mail Jagoan) |
| Hostname aplikasi | `ruangdidik.mtsmaariftieng.sch.id` — **CNAME proxied aktif**; tunnel `simos` = `68032d54-30bb-4df4-8e4c-17bcc72b2391`, **2 connector aktif** (`simos-tunnel@a`, `@b`) |
| Website & email | ✅ HTTP/HTTPS 200, SMTP 465 / IMAP 993 / webmail / cPanel 2083 normal |
| Server | Ubuntu 26.04, Xeon E3-1220 v6 (4C/4T), **15,7 GiB RAM**, SSD 116 GB (`/`), HDD 1 TB (`/data`) |
| Jaringan | USB-LAN 100 Mbps `enxec9a0c1626e2` @ `192.168.1.77`; `eno1` mati; path MTU 1492, interface **1492** (netplan persisten) |
| Docker / firewall | ✅ Docker 29.1.3 + Compose 2.40.3, cloudflared 2026.12.0; `ufw` aktif, 22 hanya LAN |
| Stack | ✅ `postgres:16` (healthy, `shared_buffers=2GB`), `redis:7` (healthy), `api` (Fastify, healthy), `caddy` — semua `127.0.0.1` |
| Media | `/data/media` via Caddy `/media/*` (MinIO tidak tersedia publik) |
| Backup | dump harian 01:00 WIB + WAL (`archive_mode=on`) + uji restore bulanan, alert ntfy; **offsite R2 belum aktif** |
| Aplikasi | ✅ `GET /health` (DB + Redis) → 200 lewat `https://ruangdidik…/health`; `/api/*` → `api:3000`; SPA placeholder di `/` |

**Jangan diubah tanpa alasan kuat:**

- Jangan aktifkan **Email Routing** di Cloudflare (menimpa MX Jagoan).
- Jangan proxy `A @` (MX + SPF `+a` menunjuk ke apex ⇒ email mati).
- Jangan hapus/re-add zona Cloudflare.
- Rollback DNS: kembalikan NS ke `best/great/one.jagoanhosting.com` (zona Jagoan sudah ditarik, jadi rollback butuh re-create zona di sisi Jagoan — hindari).

## 1. Topologi

```
Internet ──► Cloudflare edge (TLS, WAF, cache)
                 │ outbound-only dari server
                 ▼
        cloudflared A + B (systemd, 2 connector)
                 │ 127.0.0.1:8080
                 ▼
        caddy (container)  ── static SPA, /api, /media
          ├─ /        → dist web
          ├─ /api/*   → api:3000
          └─ /media/* → /data/media (filesystem)
                 │
   postgres:5432  redis:6379  worker
   (semua bind 127.0.0.1, tanpa port publik)
```

Prinsip: **tidak ada port masuk dari internet**. Tunnel adalah koneksi keluar. `cloudflared` di host, sisanya di Docker.

## 2. Server & anggaran memori

| Layanan | Target RSS | Catatan |
|---|---|---|
| OS + systemd | 700 MB | tanpa GUI |
| PostgreSQL | 4 GB | `shared_buffers=2GB`, `work_mem=16MB`, `max_connections=100` |
| API (1–2 instance) | 1 GB | `--max-old-space-size=512`; 2 instance saat ujian jika perlu |
| Worker | 400 MB | |
| Redis | 384 MB | `maxmemory 384mb`, `allkeys-lru` |
| Caddy | 100 MB | |
| cloudflared ×2 | 120 MB | |
| Monitoring | 300 MB | opsional |
| **Headroom** | **±8 GB** | untuk Python (P2) + page cache |

Penempatan: **PostgreSQL di SSD** (`/var/lib/simos/pg`), media & backup di HDD (`/data`), WAL arsip di `/data/wal`.

```bash
# sysctl minimal
sudo tee /etc/sysctl.d/99-simos.conf >/dev/null <<'EOF'
vm.swappiness = 10
net.core.somaxconn = 1024
EOF
sudo sysctl --system
sudo timedatectl set-timezone Asia/Jakarta   # log lokal; DB tetap UTC
```

Postgres (`postgresql.conf`):

```
shared_buffers = 2GB
effective_cache_size = 6GB
work_mem = 16MB
maintenance_work_mem = 256MB
max_connections = 100
wal_level = replica
archive_mode = on
archive_command = 'test ! -f /data/wal/%f && cp %p /data/wal/%f'
```

## 3. Hardening OS

Jalankan sekali: `sudo bash deploy/bootstrap.sh` (install paket, sysctl, direktori, cloudflared, grup docker, firewall). Isi setaranya:

```bash
sudo apt update && sudo apt install -y ufw unattended-upgrades smartmontools rclone
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow from 192.168.1.0/24 to any port 22 proto tcp   # SSH hanya dari LAN
sudo ufw enable
sudo systemctl enable --now unattended-upgrades smartd
```

- SSH: `PasswordAuthentication no`, `PermitRootLogin no`, key-only. **Jangan** buka 22 ke internet.
- `smartd` memantau HDD (`/data`) — disk tunggal tanpa RAID, kegagalan harus terdeteksi dini.
- Akses admin jarak jauh: `cloudflared access ssh` (lihat §5), bukan port forwarding.

> ⚠️ Jika SSH saat ini dipakai dari luar LAN, ubah aturan `ufw` **sebelum** `enable`, atau koneksi akan terputus.

## 4. Docker & layout service

```bash
sudo apt install -y docker.io docker-compose-v2
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"   # logout/login setelah ini
sudo mkdir -p /var/lib/simos/pg /data/media /data/backups/db /data/wal
```

`compose.yml` (root repo): **postgres**, **redis**, **api**, **caddy**. Semua port dipublikasikan ke `127.0.0.1` saja; `worker` ditambahkan saat ada job queue (M1).

`apps/api/Dockerfile` — multi-stage `node:24-alpine`, `pnpm install --filter @simos/api...`, lalu `pnpm deploy --prod /out`. Runtime berjalan sebagai user `node`. Di dalam compose, `DATABASE_URL`/`REDIS_URL` di-override memakai nama service (`postgres:5432`, `redis:6379`), bukan `127.0.0.1`.

> **MinIO tidak dipakai.** Image `minio/minio` tidak lagi tersedia publik (404 di Docker Hub, 401 di `quay.io`). Media disimpan di `/data/media` dan disajikan Caddy pada `/media/*`. Konsekuensi: API menulis langsung ke filesystem, tidak ada S3 SDK/multipart; backup cukup `rclone sync`. Kalau kelak butuh object storage, tambahkan S3-compatible lain (Garage/SeaweedFS) tanpa mengubah skema.

`deploy/Caddyfile`:

```
:8080 {
	encode zstd gzip
	request_body { max_size 20MB }

	handle /health {
		reverse_proxy api:3000
	}
	handle /api/* {
		# Publik /api/v1/... → internal /v1/... (sama dengan docs/02-ARCHITECTURE).
		uri strip_prefix /api
		reverse_proxy api:3000
	}
	handle /media/* {
		root * /srv/media
		file_server
	}
	handle {
		root * /srv/web
		try_files {path} /index.html
		file_server
	}

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
	}
}
```

API: `trustProxy` aktif, IP klien diambil dari `CF-Connecting-IP` (lihat catatan di bawah), cookie `Secure`, `SameSite=Lax`.

> **Jangan andalkan `X-Forwarded-For`.** Caddy 2.7+ membuang XFF dari peer yang tidak tepercaya, sehingga rantai berhenti di IP Docker (`172.18.0.1`) — terverifikasi di server ini. `CF-Connecting-IP` ditimpa Cloudflare di edge dan diteruskan apa adanya, jadi itulah sumber IP yang benar. Dipakai oleh `clientIp()` di `apps/api/src/app.ts`.

### Migrasi skema & role runtime

Migrasi memakai `DATABASE_URL` milik owner (`simos`) lewat `node-pg-migrate`; urutannya `db/migrations/NNNN_*.sql`, maju saja.

```bash
pnpm db:migrate                                  # apply migrasi yang belum jalan
pnpm exec node-pg-migrate -m db/migrations down   # batalkan SATU migrasi terakhir (hati-hati)
```

API **tidak boleh** memakai owner: pemilik tabel adalah superuser, dan superuser menembus RLS. Karena itu migrasi `0003_app_role.sql` membuat role `app_rw` (login, tanpa `BYPASSRLS`) dan memberi hak pada tabel yang ada maupun yang dibuat kemudian. `apps/api/src/server.ts` menurunkan URL koneksi ke `app_rw` dari `DATABASE_URL` + `APP_RW_PASSWORD`.

```bash
# setelah APP_RW_PASSWORD diisi/diubah di .env
sudo bash deploy/set-app-role.sh     # samakan password role di database
sudo docker compose up -d --build api
sudo docker compose exec -T postgres psql -U simos -d simos -tAc \
  "select usename, count(*) from pg_stat_activity where datname = 'simos' group by 1"
# harus muncul app_rw, bukan simos
```

Semua akses domain lewat `withTenant(pool, schoolId, fn)` (`apps/api/src/db.ts`): satu transaksi + `set_config('app.school_id', ..., true)`. Tanpa konteks itu, `app_rw` melihat **nol baris**, bukan semua baris.

### 4.1 Build web

Caddy menyajikan hasil build Vite dari `apps/web/dist` (mount read-only di `compose.yml`). Setelah menarik perubahan frontend:

```bash
pnpm --filter @simos/web build     # atau: pnpm build (semua paket)
sudo docker compose restart caddy  # cukup restart Caddy, API tidak perlu
```

`apps/web/dist` di-ignore git; clone baru wajib build sebelum Caddy bisa menyajikan UI.

> **Penjaga otomatis:** `eslint.config.mjs` menolak `pool.query`/`pool.connect` di `apps/api/src/**` (kecuali `db.ts`); hanya `client.query` di dalam `withTenant()` yang lolos. Batasnya: aturan ini mendeteksi variabel bernama `pool`, bukan tipe — `shortcut:` naikkan ke aturan berbasis tipe bila sudah ada modul domain nyata.

> **Uji isolasi wajib jalan sebelum menyentuh data nyata:** `pnpm test:integration` membuat 2 tenant sementara, lalu membuktikan baca/tulis lintas tenant ditolak. Tes ini butuh Postgres hidup + `.env`; `pnpm test` biasa melewatinya.


## 5. Cloudflare Tunnel

```bash
# 0) install cloudflared
sudo mkdir -p /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
  | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt update && sudo apt install -y cloudflared
sudo useradd --system --no-create-home --shell /usr/sbin/nologin cloudflared || true
sudo mkdir -p /etc/cloudflared /data/wal
# /data/wal harus bisa ditulis user postgres di dalam container (UID 999 pada image resmi)
sudo chown -R 999:999 /data/wal

# 1) login & buat tunnel (sekali) — jalankan sebagai user Anda, bukan sudo
cloudflared tunnel login
cloudflared tunnel create simos
cloudflared tunnel route dns simos ruangdidik.mtsmaariftieng.sch.id
sudo mv ~/.cloudflared/<TUNNEL-UUID>.json ~/.cloudflared/cert.pem /etc/cloudflared/
sudo chown -R cloudflared:cloudflared /etc/cloudflared
```

`/etc/cloudflared/config.yml`:

```yaml
tunnel: <TUNNEL-UUID>
credentials-file: /etc/cloudflared/<TUNNEL-UUID>.json
ingress:
  - hostname: ruangdidik.mtsmaariftieng.sch.id
    service: http://127.0.0.1:8080
    originRequest:
      connectTimeout: 10s
      httpHostHeader: ruangdidik.mtsmaariftieng.sch.id
  - service: http_status:404
```

Dua connector (HA) memakai satu template unit — `deploy/simos-tunnel@.service`:

```ini
[Unit]
Description=Cloudflare Tunnel SIMOS (%i)
After=network-online.target
Wants=network-online.target

[Service]
User=cloudflared
ExecStart=/usr/bin/cloudflared --no-autoupdate --config /etc/cloudflared/config.yml tunnel run
Restart=always
RestartSec=5
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

```bash
sudo bash deploy/install-tunnel.sh   # pasang config + credential + enable simos-tunnel@a dan @b
cloudflared tunnel info simos          # harus 2 connector
```

Akses SSH dari luar (tanpa membuka port):

```bash
# di klien
cloudflared access ssh --hostname ssh.mtsmaariftieng.sch.id
# butuh Access application + policy email di Cloudflare (gratis ≤50 user)
```

### 5.1 Cloudflare Access untuk rute platform

Rute platform **fail closed**: bila `CF_ACCESS_TEAM_DOMAIN`/`CF_ACCESS_AUD` kosong, rute tidak didaftarkan (404). Bila diisi, origin tetap memverifikasi JWT `Cf-Access-Jwt-Assertion` — Access di edge saja tidak cukup.

Status produksi: **aktif**. Satu Access application `SIMOS platform admin` (self-hosted, public DNS) memuat dua destination — jadi hanya ada satu AUD:

| Destination | Isi |
|---|---|
| `ruangdidik.mtsmaariftieng.sch.id/api/v1/auth/platform*` | login, refresh, logout platform |
| `ruangdidik.mtsmaariftieng.sch.id/api/v1/platform*` | kelola sekolah |
| `ruangdidik.mtsmaariftieng.sch.id/platform*` | halaman web admin platform (SPA) |

Halaman platform **wajib** ikut dilindungi Access: cookie `CF_Authorization` dari `/platform` yang membuat panggilan API platform lolos. Tanpa destination ketiga, UI platform akan tampil tetapi semua panggilan API ditolak Access.

Policy: Allow → Emails admin. `/api/v1/auth/login`, `/api/v1/auth/refresh`, dan `/api/*` lainnya **tidak** ikut terlindungi (Flutter dan login tenant harus tetap jalan).

Bila perlu membangun ulang dari nol: Zero Trust → Access controls → Applications → Create new application → Self-hosted and private → Public DNS, tambahkan dua destination di atas, lalu isi `.env`:

```bash
CF_ACCESS_TEAM_DOMAIN=https://ruangdidik.cloudflareaccess.com
CF_ACCESS_AUD=<aud-tag>
```

`CF_ACCESS_AUD` boleh berisi beberapa AUD dipisahkan koma bila memilih beberapa application. Setelah mengubah `.env`, jalankan ulang API (`docker compose up -d --force-recreate api`). Verifikasi:

```bash
# dari internet tanpa sesi Access: 302 ke halaman login Access
curl -i https://ruangdidik.mtsmaariftieng.sch.id/api/v1/platform/schools

# langsung ke origin tanpa header Access: harus 403 ACCESS_DENIED
curl -i -X POST -H 'Host: ruangdidik.mtsmaariftieng.sch.id' \
  http://127.0.0.1:8080/api/v1/platform/schools
```

Catatan: UI admin (T2.5) harus diakses lewat browser yang sudah melewati Access agar header JWT tersedia. Refresh platform memakai `/api/v1/auth/platform/refresh`; `/api/v1/auth/refresh` khusus tenant. Ganti team name setelah `.env` terisi akan menolak semua JWT (`iss` tidak cocok).

## 6. Setelan zona Cloudflare

| Setelan | Nilai | Alasan |
|---|---|---|
| SSL/TLS mode | **Full** | edge→cloudflared terenkripsi, origin loopback HTTP |
| Always Use HTTPS | ON | |
| Automatic HTTPS Rewrites | ON | |
| Rocket Loader | **OFF** | merusak React |
| Bot Fight Mode | **OFF** | memblokir klien Flutter/API |
| Brotli / HTTP/3 | ON | |
| Development Mode | OFF (kecuali saat debug) | |

Cache Rules (urutan penting):

| Path | Aksi |
|---|---|
| `/api/*` | **Bypass cache** |
| `/media/questions/*` | Cache 1 bulan, `immutable` (nama file UUID) |
| `/assets/*` | Cache 1 tahun, `immutable` |
| `/media/receipts/*`, dokumen consent | Bypass + `private, no-store` |

Batas Free plan yang harus diingat: **100 MB/request**, **timeout origin 100 detik**, R2 **10 GB**. Laporan berat (PDF/XLSX) = job async + polling, bukan request sinkron.

DNS: satu-satunya record proxied adalah `CNAME ruangdidik` → `<UUID>.cfargotunnel.com` (dibuat oleh `tunnel route dns`). Semua record lain tetap **DNS-only**.

## 7. Backup & restore

| Data | Metode | Frekuensi | Retensi |
|---|---|---|---|
| Database | `pg_dump -Fc` → `/data/backups/db/` | harian 01:00 WIB | 14 hari lokal |
| WAL | `archive_command` → `/data/wal/` | kontinu, `archive_timeout=300` | 3 hari (dipangkas `backup.sh`) |
| Offsite | `rclone copy` DB → `r2:simos-backup/db` (+ `delete --min-age 30d`) | tiap backup | 30 hari |
| Media | `rclone sync /data/media` | mingguan | 30 hari |
| Konfigurasi | `deploy/`, `compose.yml`, `.env.example` | tiap perubahan | git |

RPO 5 menit (WAL) / 24 jam (dump), RTO 4 jam.

```bash
sudo bash deploy/ops/install-ops.sh    # pasang 3 timer + topik ntfy
systemctl list-timers | grep simos
```

| Unit | Kapan | Isi |
|---|---|---|
| `simos-backup.timer` | 01:00 WIB | dump, verifikasi arsip (`pg_restore -l`), prune lokal 14 hari, `copy` ke R2, prune R2 30 hari |
| `simos-health.timer` | tiap 15 menit | container, disk 85%/92%, SMART `/dev/sdb`, 2 connector, `/health` publik, umur backup, `pg_stat_archiver.failed_count`, ukuran `pg_wal` |
| `simos-restore.timer` | tanggal 1, 03:00 WIB | pulihkan dump terbaru ke `simos_restore`, bandingkan jumlah tabel, lalu hapus |

Semua skrip di `deploy/ops/`. Kegagalan mengirim notifikasi ke **ntfy.sh** dengan topik acak di `/etc/simos/alert.env` (mode 600); berlangganan lewat aplikasi ntfy. Tidak ada kredensial, tidak ada data siswa yang dikirim — hanya ringkasan kegagalan.

`backup.sh` dan `restore-drill.sh` menunggu `pg_isready` (maks 60 dtk) sebelum bekerja, karena timer `Persistent=true` bisa menjalankan catch-up saat boot sebelum Postgres siap. `healthcheck.sh` tidak mengulang notifikasi dengan isi sama tiap 15 menit — notifikasi yang sama dikirim ulang maksimal tiap 6 jam sampai masalahnya hilang; status kembali bersih menghapus penanda di `/run/simos-health-alert`.

**Restore manual** (kalau drill otomatis perlu ditelusuri):

> **Urutan DR yang benar:** jalankan `sudo bash deploy/set-app-role.sh` **sebelum** `pg_restore`. `pg_dump` tidak menyertakan role (katalog `pg_authid` bersifat level cluster), padahal dump memuat `GRANT ... TO app_rw` yang gagal bila role belum ada. Drill otomatis memulihkan ke cluster yang sama, tempat role sudah ada, jadi drill **tidak** menguji langkah ini. Hal yang sama berlaku untuk `.env` yang dipulihkan dari backup: password `app_rw` diselaraskan ulang oleh skrip itu.

> **Kalau drill melaporkan `live=6 restore=0`,** itu bukan restore rusak: dump terbaru lebih tua daripada skema. Jalankan `sudo bash deploy/ops/backup.sh` lebih dulu, lalu drill lagi. Log drill memakai `mktemp`, jadi aman dijalankan manual maupun oleh systemd.

```bash
docker compose exec -T postgres createdb -U simos simos_restore
docker compose exec -T postgres pg_restore -U simos -d simos_restore /backup/db/simos-YYYYMMDD-HHMMSS.dump
docker compose exec -T postgres psql -U simos -d simos_restore -tAc "select count(*) from information_schema.tables where table_schema='public'"
docker compose exec -T postgres dropdb -U simos --force simos_restore
```

> Segmen WAL hanya diarsipkan saat ada tulisan baru; database yang menganggur bisa membuat `/data/wal` kosong berjam-jam. Itu normal — `archive_timeout` tidak memaksa segmen kosong. Uji dengan `select pg_switch_wal()` bila perlu memastikan jalur arsip hidup.

> **WAL tidak memberi perlindungan disk.** `archive_command` menyalin ke `/data/wal` di HDD yang sama; gunanya untuk PITR, bukan untuk bencana disk. Karena itu dump harian + R2 tetap jalur utama. `healthcheck.sh` memantau `pg_stat_archiver.failed_count` dan ukuran `pg_wal` supaya `archive_command` yang macet tidak mengisi disk sampai Postgres berhenti.

**Offsite R2 (belum aktif).** Selama remote `r2:` belum ada, `backup.sh` tetap berjalan dan mencatat `offsite=lokal saja` — backup tidak gagal, hanya belum keluar dari server. Untuk mengaktifkan:

```bash
# 1. Cloudflare dashboard → R2 → Create bucket: simos-backup
# 2. R2 → Manage API Tokens → Create token (Object Read & Write, bucket simos-backup)
# 3. Daftarkan di server (dijalankan sebagai root, karena timer berjalan sebagai root)
sudo rclone config create r2 s3 provider=Cloudflare \
  access_key_id=AKSES_KUNCI secret_access_key=KUNCI_RAHASIA \
  endpoint=https://ACCOUNT_ID.r2.cloudflarestorage.com
sudo rclone lsd r2:
sudo bash deploy/ops/backup.sh     # baris terakhir harus offsite=r2:simos-backup/db
```

Konfigurasi rclone ada di `/root/.config/rclone/rclone.conf` (mode 600). Kuota gratis R2 10 GB; dump saat ini < 1 MB.

> **Pakai `copy`, jangan `sync`.** `sync` menghapus objek di R2 yang tidak ada di lokal, sehingga retensi offsite ikut turun ke 14 hari mengikuti prune lokal. `backup.sh` memakai `copy` lalu `rclone delete --min-age 30d` agar retensi offsite berdiri sendiri.

> **rclone bawaan Ubuntu 26.04 (1.60.1) mencatat `NotImplemented 501` setiap upload ke R2** — itu bug versi, bukan config salah; upload tetap berhasil setelah retry. Ganti dengan rclone 1.76 dari `.deb` resmi (langkah di bawah). Selama masih 1.60.1, `sync` juga menolak menghapus apa pun karena dianggap ada IO error.

## 8. Monitoring minimal

Tidak ada Grafana/Prometheus. Satu timer `simos-health.timer` (15 menit) sudah mencakup: container sehat, disk 85% (peringatan) dan 92% (gagal), SMART HDD, jumlah connector tunnel, `/health` publik, umur backup lokal, keberadaan dump < 26 jam di R2, kegagalan `simos-backup.service`, arsip WAL, **error 5xx ≥ 2%** (minimal 50 request/5 menit), **latensi p95 ≥ 2 detik** (peringatan), dan **outbox** (gagal bila > 1.000 baris atau tertua > 30 menit; peringatan > 10 menit). Kegagalan juga terlihat di `systemctl --failed` dan `journalctl -u simos-health`.

Metrik proses dibaca dari `http://127.0.0.1:3000/metrics` (JSON, hanya loopback/jaringan Docker internal; port API tidak terbuka publik, jendela 5 menit: jumlah request, 5xx, p95, rata-rata, total per kelas status). Dashboard admin platform memakai `GET /v1/platform/metrics` (di balik Access): uptime, RSS, request 5xx/p95, sesi aktif, outbox, jumlah sekolah/siswa/pengguna/ujian. Fungsi `platform_metrics()` (migrasi `0017`) menghitung lintas tenant tanpa membuka RLS ke `app_rw`.

Alert yang **belum** tercakup dan masih mengandalkan manusia: suhu CPU, UPS (belum ada), status domain/NS, dan sertifikat apex Jagoan.

Sertifikat: `ruangdidik` memakai sertifikat edge Cloudflare (tidak perlu dikelola). Sertifikat Jagoan untuk apex berlaku s/d **15 Jan 2027** dan diperpanjang AutoSSL — pastikan tetap 200, karena apex DNS-only.

### Load test submit (T7.1)

```bash
pnpm --filter @simos/api exec tsx scripts/loadtest-seed.ts   # buat sekolah LOADTEST sementara
cp deploy/loadtest/submit.js /tmp/simos-loadtest/
docker run --rm --network host -v /tmp/simos-loadtest:/scripts \
  -e BASE_URL=http://127.0.0.1:3000 grafana/k6 run /scripts/submit.js
pnpm --filter @simos/api exec tsx scripts/loadtest-seed.ts --cleanup
```

Hasil acuan (4 core, pool API 20): 500 submit serentak selesai ±2 dtk, p95 1,8 dtk, 255 req/dtk, 0 gagal. Jalankan di luar jam ujian; seed menghapus sekolah `LOADTEST` lama lebih dulu.

## 9. UPS & genset

Spesifikasi UPS tidak diketahui dan tidak terdeteksi via USB. Lakukan sekali, catat hasilnya di `docs/`:

1. Cabut listrik → catat waktu sampai server mati (menit).
2. Ulangi dengan beban nyata (server + router + switch WiFi).
3. Tetapkan ambang shutdown otomatis ≈ 50% waktu tersebut.
4. Jika UPS punya port USB: pasang `nut`, konfigurasi `upsmon` untuk shutdown rapi. Jika tidak: prosedur manual tertulis di ruang server.

Genset menutup pemadaman panjang, tetapi transfer switch butuh 10–30 detik — UPS harus menutup celah itu.

## 10. Runbook hari ujian

> Checklist dry run, drill failover, dan template retrospektif G1 ada di `docs/09-RUNBOOK-UJIAN.md`.

**H-1**

- [ ] `systemctl status simos-tunnel@a simos-tunnel@b` → 2 connector aktif; `curl https://ruangdidik.…/health`
- [ ] Backup terakhir sukses + ukuran wajar; `df -h / /data` < 85%
- [ ] Uji UPS (indikator), cek genset, cek suhu ruang
- [ ] Paket soal sudah terunduh di perangkat siswa (jendela 30 menit sebelum mulai)
- [ ] Kode ujian + daftar peserta dicetak sebagai cadangan

**H-0 (30 menit sebelum)**

- [ ] Buka dashboard: jumlah siswa online, paket terunduh
- [ ] **Mulai kelas** dari tab Monitor (bukan semua kelas serentak) — pantau error rate. Deadline kelas sama; siswa yang telat masuk tidak diperpanjang.
- [ ] Satu pengawas memegang laptop dengan tethering 4G sebagai kanal cadangan

**Cabang kegagalan**

| Gejala | Tindakan |
|---|---|
| Tunnel mati | `systemctl restart simos-tunnel@a simos-tunnel@b`; cek `cloudflared tunnel info`; jika Cloudflare down, tunggu — paket sudah offline di perangkat |
| Internet ISP putus | Pindah router ke tethering 4G; siswa tetap bisa lanjut karena jawaban tersimpan lokal |
| Listrik putus | UPS menahan; genset menyala; jika > ambang, shutdown rapi dan lanjutkan setelah server hidup (jawaban lokal tetap ada) |
| Server hang | Reboot; siswa melanjutkan dari jawaban lokal; jangan `rescore` massal |
| Disk penuh | Hentikan upload media, hapus file sementara di `/data/tmp`, bukan backup |


## 10A. Insiden infrastruktur (runbook singkat)

**Server tidak merespons / reboot**
1. Cek listrik, UPS, dan indikator server; nyalakan ulang bila mati.
2. `docker compose ps` lalu `curl http://127.0.0.1:3000/health`. Container `restart: unless-stopped` biasanya pulih sendiri.
3. Jika layanan jalan tetapi data mencurigakan, lanjut ke prosedur restore — jangan menulis data baru dulu.

**Data hilang/korup — restore dari dump**
```bash
docker compose stop api                         # hentikan tulis
sudo bash deploy/ops/backup.sh                  # simpan kondisi sekarang untuk forensik (walau rusak)
sudo bash deploy/set-app-role.sh                # WAJIB sebelum restore; buat role app_rw
docker compose exec -T postgres pg_restore -U simos -d simos \
  --clean --if-exists /backup/db/simos-YYYYMMDD-HHMMSS.dump
docker compose start api
curl -fsS http://127.0.0.1:3000/health
```
- Pilih dump **sebelum** kejadian; cek dulu dengan `restore-drill.sh` (memulihkan ke `simos_restore`, tidak menyentuh produksi).
- `--clean` menghapus objek di database live. Setelah restore, login 1 admin + 1 siswa dan cocokkan jumlah siswa/ujian.
- Jangan memulihkan hanya sebagian tabel kecuali paham dependensinya.

**WiFi sekolah mati (server tetap hidup)**
1. Siswa **tetap lanjut**; aplikasi menyimpan jawaban lokal dan mengantre submit.
2. Pengawas mencatat waktu kejadian; jangan mengubah deadline atau `force-submit` massal.
3. Setelah WiFi pulih, siswa membuka aplikasi (resume) lalu submit; pantau monitor sampai status selesai.
4. Jika mati sampai jendela ujian habis, perpanjang waktu lewat monitor (alasan wajib) sesuai kebijakan sekolah.

**Internet/ISP mati (tunnel putus)**
1. Siswa di WiFi lokal tetap bisa lanjut karena paket sudah terunduh.
2. Pengawas beralih ke tethering 4G untuk memantau; jangan restart ujian.
3. Setelah pulih, verifikasi `/health` dan monitor; submit menyusul otomatis dari perangkat.

**Kontak**: admin sekolah + operator server (nomor di ruang server). Catat setiap insiden di log ujian.

## 11. Fallback LAN (belum diputuskan)

Saat internet mati, siswa di WiFi sekolah tetap bisa ujian jika ada jalur lokal. Rencana yang disiapkan (belum dikerjakan):

- Hostname `lan.ruangdidik.mtsmaariftieng.sch.id` → `192.168.1.77` via DNS lokal router (split-DNS).
- Sertifikat Let's Encrypt **DNS-01** (token API Cloudflare) agar TLS valid tanpa internet.
- Aplikasi mencoba `lan.` lebih dulu, lalu `ruangdidik.`.
- Konsekuensi: siswa **wajib** di WiFi sekolah saat ujian.

Keputusan ditunda; jangan dikerjakan sebelum M7. Jika tidak dipakai, jalur cadangan satu-satunya adalah tethering 4G — dan itu tidak realistis untuk 130 siswa.

## 12. Checklist verifikasi setelah tunnel aktif

```bash
cloudflared tunnel info simos                       # 2 connector
curl -sS -o /dev/null -w '%{http_code}\n' https://ruangdidik.mtsmaariftieng.sch.id/health
dig +short ruangdidik.mtsmaariftieng.sch.id          # IP Cloudflare (proxied)
dig +short A mtsmaariftieng.sch.id                   # 101.50.1.84 (DNS-only, bukan Cloudflare)
ss -tulpn | grep -E '5432|6379|9000'                 # hanya 127.0.0.1
sudo ufw status                                      # deny incoming, 22 hanya LAN
systemctl status simos-tunnel@a simos-tunnel@b caddy docker
```

## 13. Build APK Android (GitHub Actions)

APK release ditandatangani dibangun di GitHub Actions (`.github/workflows/mobile-release.yml`), karena server produksi tidak memiliki Android SDK.

**Sekali saja — buat keystore** (jangan di dalam repo):

```bash
cd ~ && mkdir -p keystore-ruangdidik && cd keystore-ruangdidik
sg docker -c "docker run --rm -it --user $(id -u):$(id -g) -e HOME=/tmp \
  -v \"$PWD\":/work -w /work eclipse-temurin:17-jdk \
  keytool -genkeypair -v -keystore ruangdidik-release.jks \
  -keyalg RSA -keysize 2048 -validity 10000 -alias ruangdidik \
  -dname 'CN=Ruang Didik, O=Ruang Didik, C=ID'"
base64 -w0 ruangdidik-release.jks > keystore.b64
```

Simpan `ruangdidik-release.jks` di tempat aman (di luar server). Tanpa file itu, APK berikutnya tidak bisa menimpa instalasi lama.

**Secrets repo** (Settings → Secrets and variables → Actions):

| Secret | Nilai |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | isi `keystore.b64` |
| `ANDROID_KEYSTORE_PASSWORD` | password keystore |
| `ANDROID_KEY_ALIAS` | `ruangdidik` |
| `ANDROID_KEY_PASSWORD` | password key |

**Menjalankan build**

- Manual: Actions → *Mobile release* → Run workflow.
- Rilis bertag: naikkan `version` di `apps/mobile/pubspec.yaml` (mis. `1.0.1+2`), lalu:

```bash
git tag v1.0.1 && git push origin v1.0.1
```

Workflow menulis `android/key.properties` dari Secrets, membangun APK universal ARM dengan
`flutter build apk --release --target-platform android-arm,android-arm64 --dart-define=API_BASE_URL=https://ruangdidik.mtsmaariftieng.sch.id`,
memverifikasi tanda tangan dengan `apksigner`, mengunggah artifact `ruangdidik-apk`, dan (untuk tag) melampirkan APK ke GitHub Release. Satu APK ini melayani HP ARM 32-bit dan 64-bit tanpa library emulator `x86_64`, sehingga pengguna tetap cukup mengunduh satu file.

**Memasang di HP pilot**: unduh APK, izinkan "instal dari sumber tidak dikenal", pasang. Setiap rilis harus memakai keystore dan `versionCode` yang naik.

Build lokal tanpa `android/key.properties` tetap memakai kunci debug (hanya untuk `flutter run --release`, bukan distribusi).
