#include "time_service.h"

#include <stdio.h>
#include <time.h>

#include "esp_log.h"
#include "esp_netif_sntp.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static const char *TAG = "time_service";
static bool s_started = false;

bool time_service_start(void) {
  if (s_started) return true;
  esp_sntp_config_t config = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");
  esp_err_t err = esp_netif_sntp_init(&config);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "gagal memulai SNTP: %s", esp_err_to_name(err));
    return false;
  }
  s_started = true;
  return true;
}

bool time_service_is_synced(void) {
  return time(NULL) >= 1700000000;
}

bool time_service_sync(uint32_t timeout_ms) {
  if (!time_service_start()) return false;
  TickType_t start = xTaskGetTickCount();
  while (!time_service_is_synced()) {
    uint32_t elapsed = (uint32_t)((xTaskGetTickCount() - start) * portTICK_PERIOD_MS);
    if (elapsed >= timeout_ms) return false;
    vTaskDelay(pdMS_TO_TICKS(200));
  }
  return true;
}

void time_service_now_iso(char out[21]) {
  time_t now = time(NULL);
  struct tm tm;
  gmtime_r(&now, &tm);
  strftime(out, 21, "%Y-%m-%dT%H:%M:%SZ", &tm);
}
