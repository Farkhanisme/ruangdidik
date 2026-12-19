# SIMOS Attendance Firmware (T8.7)

Firmware ESP-IDF untuk perangkat absensi ESP32-S3 WROOM N16R8 dengan kamera OV5640 dan LCD karakter I2C 20x4.

## Wiring

- LCD I2C 2004 (`PCF8574`): `SDA = GPIO 1`, `SCL = GPIO 2`. Alamat I2C dideteksi otomatis `0x27` atau `0x3F`.
- Kamera OV5640 memakai mapping default board ESP32-S3-CAM/Freenove di `main/camera_pins.h`:

| Sinyal | GPIO |
|---|---:|
| XCLK | 15 |
| SIOD (SDA SCCB) | 4 |
| SIOC (SCL SCCB) | 5 |
| VSYNC | 6 |
| HREF | 7 |
| PCLK | 13 |
| D0 | 11 |
| D1 | 9 |
| D2 | 8 |
| D3 | 10 |
| D4 | 12 |
| D5 | 18 |
| D6 | 17 |
| D7 | 16 |
| PWDN / RESET | tidak dipakai |

Jika wiring kamera board berbeda, ubah `main/camera_pins.h` sebelum build.
Buzzer dan LED belum terpasang; driver opsional tersedia dengan `CONFIG_SIMOS_BUZZER_GPIO=-1` dan `CONFIG_SIMOS_LED_GPIO=-1`.

## Fitur T8.7

- Provisioning lewat portal SoftAP:
  - jika NVS belum berisi konfigurasi, perangkat membuka hotspot `SIMOS-XXXX`;
  - buka `http://192.168.4.1` dari ponsel/laptop;
  - isi SSID WiFi, password, API base URL, serial perangkat, dan device secret;
  - perangkat restart dan menyimpan konfigurasi di NVS.
- Koneksi WiFi station dengan reconnect berkala.
- Sinkronisasi waktu NTP (`pool.ntp.org`) dan timestamp UTC ISO-8601.
- Kamera OV5640 + decode QR dengan `quirc`.
- LCD 20x4 I2C format 4 baris:
  - baris 1: serial perangkat;
  - baris 2: status `ONLINE/OFFLINE` dan jumlah antrean;
  - baris 3: status hasil scan/portal;
  - baris 4: prefix token QR terakhir.
- Antrean event durable di LittleFS (`/littlefs/queue/NNNNNNNNNN.json`, maksimal 1000 event, FIFO), disimpan dengan write sementara + `fsync` + rename.
- Sinkronisasi batch T8.8:
  - mengirim maksimal 50 event FIFO ke `POST {api_base_url}/api/v1/iot/attendance/batch`;
  - header `X-Device-Timestamp` dan `X-Device-Key` (HMAC-SHA256);
  - HTTPS dengan certificate bundle ESP-IDF;
  - event dihapus dari antrean hanya setelah respons berisi status final;
  - backoff eksponensial 1–60 detik + jitter;
  - cache nama siswa di `/littlefs/tokens.tsv` dari respons `studentName` dan ditampilkan di LCD;
  - indikator LCD: `MENGIRIM...`, `TERKIRIM`, `GAGAL SINKRON`, `MENUNGGU NTP`, serta jumlah antrean.
- Kamera dan LCD tidak memakai buzzer/LED; feedback suara/cahaya opsional.

Pengujian end-to-end pengiriman batch dan provisioning WiFi dilakukan pada T8.10 setelah perangkat diberi kredensial server.

## Build

Menggunakan Docker image ESP-IDF v5.5.7 tanpa instalasi toolchain di host:

```bash
docker run --rm -v "$PWD":/project -w /project/firmware/attendance espressif/idf:v5.5.7 idf.py set-target esp32s3
docker run --rm -v "$PWD":/project -w /project/firmware/attendance espressif/idf:v5.5.7 idf.py build
```

Untuk build dan flash dari host yang memiliki ESP-IDF:

```bash
idf.py set-target esp32s3
idf.py build
idf.py -p /dev/ttyACM0 flash monitor
```

Gunakan `esptool` atau `idf.py` hanya saat flashing awal; setelah firmware berjalan, perangkat cukup terhubung ke WiFi.

## Provisioning

1. Setelah flash, LCD menampilkan `SETUP WIFI` dan SSID `SIMOS-XXXX`.
2. Sambungkan ponsel ke hotspot tersebut.
3. Buka `http://192.168.4.1`.
4. Masukkan kredensial WiFi, URL server (mis. `https://ruangdidik.mtsmaariftieng.sch.id`), serial perangkat, dan secret yang didapat saat membuat perangkat di server.
5. Simpan; perangkat restart dan masuk mode station.

Jika kamera gagal inisialisasi, LCD menampilkan `KAMERA GAGAL` dan mencoba ulang setiap 2 detik. Jika LCD tidak terdeteksi di `0x27/0x3F`, firmware tetap berjalan dan log tersedia di serial monitor.

## Verifikasi bring-up

- Board terdeteksi sebagai ESP32-S3 QFN56 rev v0.2, 16 MB flash, 8 MB PSRAM octal.
- Build ESP-IDF v5.5.7 berhasil; firmware flashed via `/dev/ttyACM0`.
- Log boot: LCD 2004 terdeteksi di alamat I2C `0x27`, LittleFS terpasang, SoftAP `SIMOS-2369` aktif, kamera `OV5640` terdeteksi pada SCCB `0x3c` (PID `0x5640`) dengan mapping pin default.
- Provisioning WiFi, pengiriman batch HTTP, dan scan QR nyata belum diuji sampai kredensial WiFi dan device secret dimasukkan lewat portal.
