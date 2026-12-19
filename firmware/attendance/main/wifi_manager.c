#include "wifi_manager.h"

#include <ctype.h>
#include <stdio.h>
#include <string.h>

#include "esp_event.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_system.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lwip/inet.h"
#include "lwip/sockets.h"
#include "sdkconfig.h"

static const char *TAG = "wifi_manager";
static volatile bool s_connected = false;
static bool s_station_mode = false;
static TickType_t s_last_connect = 0;
static app_config_t s_portal_config;
static httpd_handle_t s_httpd = NULL;

static bool ensure_netif(void) {
  static bool initialized = false;
  if (initialized) return true;
  esp_err_t err = esp_netif_init();
  if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) return false;
  err = esp_event_loop_create_default();
  if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) return false;
  initialized = true;
  return true;
}

static void wifi_event_handler(void *arg, esp_event_base_t base, int32_t id, void *data) {
  (void)arg;
  (void)data;
  if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
    s_connected = false;
    ESP_LOGW(TAG, "WiFi terputus");
  } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
    s_connected = true;
    ESP_LOGI(TAG, "WiFi terhubung");
  }
}

static void copy_str(char *dst, size_t size, const char *src) {
  if (size == 0) return;
  if (!src) src = "";
  strncpy(dst, src, size - 1);
  dst[size - 1] = '\0';
}

static int hex_value(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static void url_decode(char *value) {
  char *read = value;
  char *write = value;
  while (*read) {
    if (*read == '+') {
      *write++ = ' ';
      read++;
    } else if (*read == '%' && isxdigit((unsigned char)read[1]) && isxdigit((unsigned char)read[2])) {
      int hi = hex_value(read[1]);
      int lo = hex_value(read[2]);
      *write++ = (char)((hi << 4) | lo);
      read += 3;
    } else {
      *write++ = *read++;
    }
  }
  *write = '\0';
}

static bool parse_form(char *body, app_config_t *config) {
  bool has_ssid = false;
  bool has_url = false;
  bool has_serial = false;
  bool has_secret = false;
  char *p = body;
  while (p && *p) {
    char *pair = p;
    char *amp = strchr(p, '&');
    if (amp) {
      *amp = '\0';
      p = amp + 1;
    } else {
      p = NULL;
    }
    char *eq = strchr(pair, '=');
    if (!eq) continue;
    *eq = '\0';
    char *key = pair;
    char *value = eq + 1;
    url_decode(key);
    url_decode(value);
    if (strcmp(key, "ssid") == 0) {
      copy_str(config->wifi_ssid, sizeof(config->wifi_ssid), value);
      has_ssid = config->wifi_ssid[0] != '\0';
    } else if (strcmp(key, "password") == 0) {
      copy_str(config->wifi_password, sizeof(config->wifi_password), value);
    } else if (strcmp(key, "api_url") == 0) {
      copy_str(config->api_base_url, sizeof(config->api_base_url), value);
      has_url = config->api_base_url[0] != '\0';
    } else if (strcmp(key, "serial") == 0) {
      copy_str(config->device_serial, sizeof(config->device_serial), value);
      has_serial = config->device_serial[0] != '\0';
    } else if (strcmp(key, "secret") == 0) {
      copy_str(config->device_secret, sizeof(config->device_secret), value);
      has_secret = config->device_secret[0] != '\0';
    }
  }
  return has_ssid && has_url && has_serial && has_secret;
}

static esp_err_t send_chunk(httpd_req_t *req, const char *text) {
  return httpd_resp_send_chunk(req, text, HTTPD_RESP_USE_STRLEN);
}

static void send_escaped(httpd_req_t *req, const char *value) {
  char buffer[128];
  size_t used = 0;
  for (const char *p = value ? value : ""; *p; p++) {
    const char *replacement = NULL;
    switch (*p) {
      case '&': replacement = "&amp;"; break;
      case '<': replacement = "&lt;"; break;
      case '>': replacement = "&gt;"; break;
      case '"': replacement = "&quot;"; break;
      case '\'': replacement = "&#39;"; break;
      default: break;
    }
    if (replacement) {
      size_t len = strlen(replacement);
      if (used + len >= sizeof(buffer)) {
        httpd_resp_send_chunk(req, buffer, used);
        used = 0;
      }
      memcpy(buffer + used, replacement, len);
      used += len;
    } else {
      if (used + 1 >= sizeof(buffer)) {
        httpd_resp_send_chunk(req, buffer, used);
        used = 0;
      }
      buffer[used++] = *p;
    }
  }
  if (used > 0) httpd_resp_send_chunk(req, buffer, used);
}

static esp_err_t portal_page(httpd_req_t *req) {
  httpd_resp_set_type(req, "text/html; charset=utf-8");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  send_chunk(req,
    "<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\">"
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
    "<title>Setup SIMOS</title><style>"
    "body{font-family:system-ui,sans-serif;background:#081417;color:#eff5f4;margin:0;padding:24px}"
    "main{max-width:520px;margin:auto}label{display:block;margin:14px 0 4px}"
    "input{box-sizing:border-box;width:100%;padding:10px;border-radius:8px;border:1px solid #33474f;"
    "background:#0f1c20;color:#eff5f4}button{margin-top:18px;width:100%;padding:12px;border:0;"
    "border-radius:8px;background:#10b981;color:#04120e;font-weight:700}p{color:#9db0ad;font-size:13px}"
    "</style></head><body><main><h1>Setup Perangkat Absensi</h1>"
    "<p>Isi WiFi, URL server, serial, dan secret perangkat. Perangkat akan restart setelah disimpan.</p>"
    "<form method=\"post\" action=\"/save\">"
    "<label>SSID WiFi</label><input name=\"ssid\" maxlength=\"32\" required value=\"");
  send_escaped(req, s_portal_config.wifi_ssid);
  send_chunk(req, "\"><label>Password WiFi</label><input name=\"password\" type=\"password\" maxlength=\"64\" value=\"");
  send_escaped(req, s_portal_config.wifi_password);
  send_chunk(req, "\"><label>API Base URL</label><input name=\"api_url\" maxlength=\"159\" required value=\"");
  send_escaped(req, s_portal_config.api_base_url);
  send_chunk(req, "\"><label>Serial perangkat</label><input name=\"serial\" maxlength=\"100\" required value=\"");
  send_escaped(req, s_portal_config.device_serial);
  send_chunk(req, "\"><label>Device secret</label><input name=\"secret\" maxlength=\"127\" required value=\"");
  send_escaped(req, s_portal_config.device_secret);
  send_chunk(req,
    "\"><button type=\"submit\">Simpan dan restart</button></form></main></body></html>");
  return httpd_resp_send_chunk(req, NULL, 0);
}

static esp_err_t portal_save(httpd_req_t *req) {
  if (req->content_len <= 0 || req->content_len >= 1024) {
    httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Data formulir tidak valid");
    return ESP_FAIL;
  }
  char body[1024];
  size_t received = 0;
  while (received < req->content_len) {
    int r = httpd_req_recv(req, body + received, req->content_len - received);
    if (r == HTTPD_SOCK_ERR_TIMEOUT) continue;
    if (r <= 0) {
      httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Gagal membaca formulir");
      return ESP_FAIL;
    }
    received += (size_t)r;
  }
  body[received] = '\0';

  app_config_t next = s_portal_config;
  if (!parse_form(body, &next)) {
    httpd_resp_set_status(req, "400 Bad Request");
    httpd_resp_set_type(req, "text/plain; charset=utf-8");
    httpd_resp_sendstr(req, "Data tidak lengkap: SSID, API URL, serial, dan secret wajib diisi.");
    return ESP_OK;
  }
  if (strncmp(next.api_base_url, "http://", 7) != 0 &&
      strncmp(next.api_base_url, "https://", 8) != 0) {
    httpd_resp_set_status(req, "400 Bad Request");
    httpd_resp_set_type(req, "text/plain; charset=utf-8");
    httpd_resp_sendstr(req, "API Base URL harus diawali http:// atau https://");
    return ESP_OK;
  }
  esp_err_t err = config_save(&next);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "gagal menyimpan konfigurasi: %s", esp_err_to_name(err));
    httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "Gagal menyimpan konfigurasi");
    return ESP_FAIL;
  }
  ESP_LOGI(TAG, "konfigurasi portal disimpan, restart");
  httpd_resp_set_type(req, "text/html; charset=utf-8");
  httpd_resp_set_hdr(req, "Connection", "close");
  httpd_resp_sendstr(
    req,
    "<!doctype html><html lang=\"id\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
    "<body style=\"font-family:sans-serif;padding:24px\"><h2>Konfigurasi tersimpan</h2>"
    "<p>Perangkat akan restart dan mencoba terhubung ke WiFi.</p></body></html>");
  vTaskDelay(pdMS_TO_TICKS(800));
  esp_restart();
  return ESP_OK;
}

static void dns_server_task(void *arg) {
  (void)arg;
  int sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_IP);
  if (sock < 0) {
    ESP_LOGE(TAG, "gagal membuat socket DNS");
    vTaskDelete(NULL);
    return;
  }
  struct sockaddr_in address = {
    .sin_family = AF_INET,
    .sin_port = htons(53),
    .sin_addr.s_addr = htonl(INADDR_ANY),
  };
  if (bind(sock, (struct sockaddr *)&address, sizeof(address)) < 0) {
    ESP_LOGE(TAG, "gagal bind DNS");
    close(sock);
    vTaskDelete(NULL);
    return;
  }
  uint8_t packet[512];
  while (true) {
    struct sockaddr_in source;
    socklen_t source_len = sizeof(source);
    int len = recvfrom(sock, packet, sizeof(packet), 0, (struct sockaddr *)&source, &source_len);
    if (len < 12) continue;
    int pos = 12;
    while (pos < len && packet[pos] != 0) {
      int label_len = packet[pos];
      if (label_len <= 0 || pos + 1 + label_len > len) break;
      pos += 1 + label_len;
    }
    pos += 1;
    if (pos + 4 > len) continue;
    int question_end = pos + 4;
    if (question_end + 16 > (int)sizeof(packet)) continue;

    uint8_t reply[512];
    memcpy(reply, packet, (size_t)question_end);
    reply[2] = 0x81;
    reply[3] = 0x80;
    reply[6] = 0x00;
    reply[7] = 0x01;
    reply[8] = 0x00;
    reply[9] = 0x00;
    reply[10] = 0x00;
    reply[11] = 0x00;
    int out = question_end;
    reply[out++] = 0xc0;
    reply[out++] = 0x0c;
    reply[out++] = 0x00;
    reply[out++] = 0x01;
    reply[out++] = 0x00;
    reply[out++] = 0x01;
    reply[out++] = 0x00;
    reply[out++] = 0x00;
    reply[out++] = 0x00;
    reply[out++] = 60;
    reply[out++] = 0x00;
    reply[out++] = 0x04;
    reply[out++] = 192;
    reply[out++] = 168;
    reply[out++] = 4;
    reply[out++] = 1;
    sendto(sock, reply, (size_t)out, 0, (struct sockaddr *)&source, source_len);
  }
}

bool wifi_start_portal(const app_config_t *current, char *ap_ssid, size_t ap_ssid_size) {
  if (!ensure_netif()) return false;
  s_portal_config = *current;
  if (s_portal_config.api_base_url[0] == '\0') {
    copy_str(s_portal_config.api_base_url, sizeof(s_portal_config.api_base_url), CONFIG_SIMOS_API_BASE_URL);
  }

  uint8_t mac[6] = {0};
  esp_read_mac(mac, ESP_MAC_WIFI_SOFTAP);
  snprintf(ap_ssid, ap_ssid_size, "SIMOS-%02X%02X", mac[4], mac[5]);

  esp_netif_create_default_wifi_ap();
  wifi_init_config_t init_config = WIFI_INIT_CONFIG_DEFAULT();
  if (esp_wifi_init(&init_config) != ESP_OK) return false;

  wifi_config_t ap_config = {0};
  copy_str((char *)ap_config.ap.ssid, sizeof(ap_config.ap.ssid), ap_ssid);
  ap_config.ap.ssid_len = (uint8_t)strlen(ap_ssid);
  ap_config.ap.channel = 1;
  ap_config.ap.max_connection = 4;
  ap_config.ap.authmode = WIFI_AUTH_OPEN;

  if (esp_wifi_set_mode(WIFI_MODE_AP) != ESP_OK) return false;
  if (esp_wifi_set_config(WIFI_IF_AP, &ap_config) != ESP_OK) return false;
  if (esp_wifi_start() != ESP_OK) return false;

  httpd_config_t http_config = HTTPD_DEFAULT_CONFIG();
  http_config.stack_size = 8192;
  http_config.lru_purge_enable = true;
  http_config.max_uri_handlers = 8;
  if (httpd_start(&s_httpd, &http_config) != ESP_OK) return false;

  httpd_uri_t root = {
    .uri = "/",
    .method = HTTP_GET,
    .handler = portal_page,
    .user_ctx = NULL,
  };
  httpd_uri_t save = {
    .uri = "/save",
    .method = HTTP_POST,
    .handler = portal_save,
    .user_ctx = NULL,
  };
  httpd_register_uri_handler(s_httpd, &root);
  httpd_register_uri_handler(s_httpd, &save);
  xTaskCreate(dns_server_task, "dns_portal", 4096, NULL, 4, NULL);
  ESP_LOGI(TAG, "portal SoftAP aktif: %s", ap_ssid);
  return true;
}

bool wifi_start_station(const char *ssid, const char *password) {
  if (!ensure_netif()) return false;
  esp_netif_create_default_wifi_sta();
  wifi_init_config_t init_config = WIFI_INIT_CONFIG_DEFAULT();
  esp_err_t err = esp_wifi_init(&init_config);
  if (err != ESP_OK) return false;

  esp_event_handler_instance_register(WIFI_EVENT, ESP_EVENT_ANY_ID, wifi_event_handler, NULL, NULL);
  esp_event_handler_instance_register(IP_EVENT, IP_EVENT_STA_GOT_IP, wifi_event_handler, NULL, NULL);

  wifi_config_t station = {0};
  copy_str((char *)station.sta.ssid, sizeof(station.sta.ssid), ssid);
  copy_str((char *)station.sta.password, sizeof(station.sta.password), password);
  station.sta.threshold.authmode = password && password[0] ? WIFI_AUTH_WPA2_PSK : WIFI_AUTH_OPEN;

  if (esp_wifi_set_mode(WIFI_MODE_STA) != ESP_OK) return false;
  if (esp_wifi_set_config(WIFI_IF_STA, &station) != ESP_OK) return false;
  if (esp_wifi_start() != ESP_OK) return false;
  s_station_mode = true;
  s_last_connect = xTaskGetTickCount();
  esp_wifi_connect();
  ESP_LOGI(TAG, "mode station aktif untuk SSID %s", ssid);
  return true;
}

void wifi_manager_tick(void) {
  if (!s_station_mode || s_connected) return;
  TickType_t now = xTaskGetTickCount();
  if ((now - s_last_connect) >= pdMS_TO_TICKS(5000)) {
    s_last_connect = now;
    esp_wifi_connect();
  }
}

bool wifi_is_connected(void) {
  return s_connected;
}
