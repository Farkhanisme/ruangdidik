#include <stdio.h>
#include <string.h>

#include "app_util.h"
#include "config_store.h"
#include "esp_log.h"
#include "esp_system.h"
#include "event_queue.h"
#include "feedback.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lcd_i2c.h"
#include "nvs_flash.h"
#include "qr_camera.h"
#include "sync_manager.h"
#include "time_service.h"
#include "token_cache.h"
#include "wifi_manager.h"

static const char *TAG = "main";

static esp_err_t init_nvs(void) {
  esp_err_t err = nvs_flash_init();
  if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
    ESP_ERROR_CHECK(nvs_flash_erase());
    err = nvs_flash_init();
  }
  return err;
}

void app_main(void) {
  esp_err_t nvs_err = init_nvs();
  if (nvs_err != ESP_OK) {
    ESP_LOGE(TAG, "NVS gagal: %s", esp_err_to_name(nvs_err));
    return;
  }

  bool lcd_ok = lcd_init() == ESP_OK;
  feedback_init();
  if (lcd_ok) {
    lcd_show("SIMOS ABSENSI", "LCD 20x4 OK", "1234567890ABCDEFGHIJ", "Tes tampilan LCD");
    vTaskDelay(pdMS_TO_TICKS(10000));
  }

  bool queue_ok = event_queue_init() == ESP_OK;
  app_config_t config;
  if (config_load(&config) != ESP_OK) {
    config_clear(&config);
  }

  if (!config_complete(&config)) {
    char ap_ssid[32] = {0};
    if (!wifi_start_portal(&config, ap_ssid, sizeof(ap_ssid))) {
      ESP_LOGE(TAG, "portal SoftAP gagal dimulai");
      if (lcd_ok) lcd_show("GAGAL SETUP", "Portal WiFi gagal", "Restart perangkat", "");
      while (true) vTaskDelay(pdMS_TO_TICKS(1000));
    }
    char line2[LCD_COLS + 1];
    snprintf(line2, sizeof(line2), "AP: %.16s", ap_ssid);
    if (lcd_ok) lcd_show("SETUP WIFI", line2, "Buka 192.168.4.1", "Menunggu setup");
    if (qr_camera_init() == ESP_OK) {
      ESP_LOGI(TAG, "kamera siap saat mode setup");
    } else {
      ESP_LOGW(TAG, "kamera belum terdeteksi saat mode setup");
    }
    ESP_LOGI(TAG, "menunggu provisioning lewat portal %s", ap_ssid);
    while (true) vTaskDelay(pdMS_TO_TICKS(1000));
  }

  if (!wifi_start_station(config.wifi_ssid, config.wifi_password)) {
    ESP_LOGE(TAG, "gagal memulai WiFi station");
    if (lcd_ok) lcd_show("WIFI GAGAL", "Periksa konfigurasi", "Restart perangkat", "");
    while (true) vTaskDelay(pdMS_TO_TICKS(1000));
  }

  sync_manager_start(&config);

  bool camera_ready = false;
  char last_message[LCD_COLS + 1] = "MENUNGGU WIFI";
  char last_token[APP_SECRET_MAX + 1] = "";
  char last_display[LCD_COLS + 1] = "Arahkan kartu QR";
  TickType_t last_token_at = 0;
  TickType_t last_lcd_at = 0;
  TickType_t last_lcd_retry_at = 0;

  if (lcd_ok) lcd_show(config.device_serial, "Menghubungkan", "WiFi...", "");

  while (true) {
    wifi_manager_tick();
    if (!lcd_ok) {
      TickType_t retry_now = xTaskGetTickCount();
      if (last_lcd_retry_at == 0 || (retry_now - last_lcd_retry_at) >= pdMS_TO_TICKS(2000)) {
        last_lcd_retry_at = retry_now;
        lcd_ok = lcd_init() == ESP_OK;
      }
    }
    bool online = wifi_is_connected();
    bool synced = time_service_is_synced();
    feedback_set_online(online);

    if (online && !synced) {
      snprintf(last_message, sizeof(last_message), "SINKRON NTP");
      if (time_service_sync(3000)) {
        snprintf(last_message, sizeof(last_message), "SIAP SCAN");
        ESP_LOGI(TAG, "waktu NTP tersinkron");
      }
      synced = time_service_is_synced();
    } else if (online && synced && strcmp(last_message, "MENUNGGU WIFI") == 0) {
      snprintf(last_message, sizeof(last_message), "SIAP SCAN");
    } else if (!online && !synced) {
      snprintf(last_message, sizeof(last_message), "MENUNGGU WIFI");
    }

    if (online && !camera_ready) {
      if (qr_camera_init() == ESP_OK) {
        camera_ready = true;
      } else {
        snprintf(last_message, sizeof(last_message), "KAMERA GAGAL");
        vTaskDelay(pdMS_TO_TICKS(2000));
      }
    }

    if (camera_ready && synced) {
      char token[APP_SECRET_MAX + 1];
      if (qr_camera_scan(token, sizeof(token))) {
        TickType_t now = xTaskGetTickCount();
        bool duplicate = strcmp(token, last_token) == 0 &&
                         (now - last_token_at) < pdMS_TO_TICKS(3000);
        if (!duplicate) {
          snprintf(last_token, sizeof(last_token), "%s", token);
          last_token_at = now;
          if (!app_token_safe(token, APP_SECRET_MAX)) {
            snprintf(last_display, sizeof(last_display), "QR TIDAK VALID");
            snprintf(last_message, sizeof(last_message), "QR TIDAK VALID");
            feedback_scan_error();
          } else {
            char cached_name[101];
            if (token_cache_lookup(token, cached_name, sizeof(cached_name))) {
              snprintf(last_display, sizeof(last_display), "%.20s", cached_name);
            } else {
              snprintf(last_display, sizeof(last_display), "QR %.12s", token);
            }
            if (!queue_ok) {
              snprintf(last_message, sizeof(last_message), "FS GAGAL");
              feedback_scan_error();
            } else if (event_queue_full()) {
              snprintf(last_message, sizeof(last_message), "ANTREAN PENUH");
              feedback_scan_error();
            } else {
              char captured_at[21];
              char event_uuid[37];
              time_service_now_iso(captured_at);
              app_uuid_v4(event_uuid);
              esp_err_t err = event_queue_push(token, captured_at, event_uuid);
              if (err == ESP_OK) {
                snprintf(last_message, sizeof(last_message), "TERSIMPAN");
                feedback_scan_ok();
                sync_manager_notify();
                ESP_LOGI(TAG, "QR tersimpan: %s", event_uuid);
              } else {
                snprintf(last_message, sizeof(last_message), "GAGAL SIMPAN");
                feedback_scan_error();
              }
            }
          }
        }
      } else {
        vTaskDelay(pdMS_TO_TICKS(30));
      }
    } else {
      vTaskDelay(pdMS_TO_TICKS(150));
    }

    TickType_t now = xTaskGetTickCount();
    if (lcd_ok && (now - last_lcd_at) >= pdMS_TO_TICKS(200)) {
      last_lcd_at = now;
      char line2[LCD_COLS + 1];
      snprintf(line2, sizeof(line2), "%-8s Q:%03d", online ? "ONLINE" : "OFFLINE", event_queue_count());
      const char *status_message = last_message;
      sync_state_t sync_state = sync_manager_state();
      if (sync_state == SYNC_SENDING) {
        status_message = "MENGIRIM...";
      } else if (sync_state == SYNC_SUCCESS) {
        status_message = "TERKIRIM";
      } else if (sync_state == SYNC_ERROR) {
        status_message = "GAGAL SINKRON";
      } else if (sync_state == SYNC_WAIT_TIME) {
        status_message = "MENUNGGU NTP";
      }
      lcd_show(config.device_serial, line2, status_message, last_display);
    }
  }
}
