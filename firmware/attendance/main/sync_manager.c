#include "sync_manager.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "app_util.h"
#include "cJSON.h"
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_random.h"
#include "event_queue.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "mbedtls/md.h"
#include "time_service.h"
#include "token_cache.h"
#include "wifi_manager.h"

static const char *TAG = "event_sync";
#define FIRMWARE_VERSION "0.1.0-t8.8"
#define RESPONSE_BUFFER_SIZE 8192

typedef struct {
  char *buffer;
  size_t capacity;
  size_t length;
} http_response_t;

static app_config_t s_config;
static TaskHandle_t s_task = NULL;
static volatile sync_state_t s_state = SYNC_WAIT_WIFI;

static void hmac_sha256_hex(const char *secret, const char *message, char out[65]) {
  unsigned char digest[32] = {0};
  const mbedtls_md_info_t *info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  mbedtls_md_hmac(
    info,
    (const unsigned char *)secret,
    strlen(secret),
    (const unsigned char *)message,
    strlen(message),
    digest);
  static const char HEX[] = "0123456789abcdef";
  for (int i = 0; i < 32; i++) {
    out[i * 2] = HEX[(digest[i] >> 4) & 0x0f];
    out[i * 2 + 1] = HEX[digest[i] & 0x0f];
  }
  out[64] = '\0';
}

static esp_err_t http_event_handler(esp_http_client_event_t *event) {
  if (event->event_id != HTTP_EVENT_ON_DATA || !event->user_data || !event->data) return ESP_OK;
  http_response_t *response = (http_response_t *)event->user_data;
  if (response->length + 1 >= response->capacity) return ESP_OK;
  size_t available = response->capacity - response->length - 1;
  size_t copy = (size_t)event->data_len < available ? (size_t)event->data_len : available;
  memcpy(response->buffer + response->length, event->data, copy);
  response->length += copy;
  response->buffer[response->length] = '\0';
  return ESP_OK;
}

static const char *json_string(const cJSON *object, const char *key) {
  const cJSON *item = cJSON_GetObjectItemCaseSensitive(object, key);
  return cJSON_IsString(item) ? item->valuestring : NULL;
}

static int handle_response(const char *response_text, queued_event_t *batch, int batch_count) {
  cJSON *root = cJSON_Parse(response_text);
  if (!root) return 0;
  const cJSON *data = cJSON_GetObjectItemCaseSensitive(root, "data");
  const cJSON *results = cJSON_GetObjectItemCaseSensitive(data, "results");
  int handled = 0;
  if (cJSON_IsArray(results)) {
    const cJSON *item = NULL;
    cJSON_ArrayForEach(item, results) {
      const char *event_uuid = json_string(item, "eventUuid");
      const char *result = json_string(item, "result");
      if (!event_uuid || !result) continue;
      bool final = strcmp(result, "accepted") == 0 || strcmp(result, "duplicate") == 0 ||
                   strcmp(result, "unknown") == 0 || strcmp(result, "rejected") == 0;
      if (!final) continue;
      for (int i = 0; i < batch_count; i++) {
        if (strcmp(batch[i].event_uuid, event_uuid) != 0) continue;
        if (event_queue_ack(batch[i].seq) == ESP_OK) {
          handled++;
          const char *student_name = json_string(item, "studentName");
          if (student_name &&
              (strcmp(result, "accepted") == 0 || strcmp(result, "duplicate") == 0)) {
            token_cache_put(batch[i].qr_token, student_name);
          }
          ESP_LOGI(TAG, "event %s: %s", event_uuid, result);
        }
        break;
      }
    }
  }
  cJSON_Delete(root);
  return handled;
}

static bool send_batch(queued_event_t *batch, int batch_count) {
  cJSON *root = cJSON_CreateObject();
  if (!root) return false;
  cJSON_AddStringToObject(root, "deviceSerial", s_config.device_serial);
  char batch_id[37];
  app_uuid_v4(batch_id);
  cJSON_AddStringToObject(root, "batchId", batch_id);
  cJSON_AddStringToObject(root, "firmwareVersion", FIRMWARE_VERSION);
  cJSON *events = cJSON_AddArrayToObject(root, "events");
  if (!events) {
    cJSON_Delete(root);
    return false;
  }
  for (int i = 0; i < batch_count; i++) {
    cJSON *event = cJSON_CreateObject();
    if (!event) {
      cJSON_Delete(root);
      return false;
    }
    cJSON_AddStringToObject(event, "eventUuid", batch[i].event_uuid);
    cJSON_AddStringToObject(event, "qrToken", batch[i].qr_token);
    cJSON_AddStringToObject(event, "capturedAt", batch[i].captured_at);
    cJSON_AddStringToObject(event, "source", batch[i].source);
    cJSON_AddNullToObject(event, "matchScore");
    cJSON_AddItemToArray(events, event);
  }
  char *body = cJSON_PrintUnformatted(root);
  cJSON_Delete(root);
  if (!body) return false;

  char timestamp[16];
  snprintf(timestamp, sizeof(timestamp), "%lld", (long long)time(NULL));
  size_t message_size = strlen(s_config.device_serial) + strlen(timestamp) + strlen(body) + 3;
  char *message = malloc(message_size);
  if (!message) {
    free(body);
    return false;
  }
  snprintf(message, message_size, "%s|%s|%s", s_config.device_serial, timestamp, body);
  char signature[65];
  hmac_sha256_hex(s_config.device_secret, message, signature);
  free(message);

  size_t base_len = strlen(s_config.api_base_url);
  while (base_len > 0 && s_config.api_base_url[base_len - 1] == '/') base_len--;
  char url[256];
  snprintf(url, sizeof(url), "%.*s/api/v1/iot/attendance/batch", (int)base_len, s_config.api_base_url);

  char *response_buffer = calloc(1, RESPONSE_BUFFER_SIZE);
  if (!response_buffer) {
    free(body);
    return false;
  }
  http_response_t response = {
    .buffer = response_buffer,
    .capacity = RESPONSE_BUFFER_SIZE,
    .length = 0,
  };
  esp_http_client_config_t http_config = {
    .url = url,
    .method = HTTP_METHOD_POST,
    .timeout_ms = 15000,
    .crt_bundle_attach = esp_crt_bundle_attach,
    .event_handler = http_event_handler,
    .user_data = &response,
  };
  esp_http_client_handle_t client = esp_http_client_init(&http_config);
  if (!client) {
    free(response_buffer);
    free(body);
    ESP_LOGE(TAG, "gagal membuat HTTP client");
    return false;
  }
  esp_http_client_set_header(client, "Content-Type", "application/json");
  esp_http_client_set_header(client, "X-Device-Key", signature);
  esp_http_client_set_header(client, "X-Device-Timestamp", timestamp);
  esp_http_client_set_post_field(client, body, (int)strlen(body));

  esp_err_t err = esp_http_client_perform(client);
  int status = esp_http_client_get_status_code(client);
  bool success = false;
  if (err == ESP_OK && status == 200) {
    int handled = handle_response(response_buffer, batch, batch_count);
    success = handled > 0;
    if (!success) ESP_LOGW(TAG, "respons batch tidak memuat event final");
  } else {
    ESP_LOGW(TAG, "HTTP batch gagal: err=%s status=%d", esp_err_to_name(err), status);
  }
  esp_http_client_cleanup(client);
  free(response_buffer);
  free(body);
  return success;
}

static void sync_task(void *arg) {
  (void)arg;
  queued_event_t *batch = heap_caps_calloc(
    EVENT_BATCH_MAX, sizeof(queued_event_t), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (!batch) batch = calloc(EVENT_BATCH_MAX, sizeof(queued_event_t));
  if (!batch) {
    ESP_LOGE(TAG, "gagal alokasi buffer batch");
    vTaskDelete(NULL);
    return;
  }

  uint32_t backoff_ms = 1000;
  while (true) {
    if (!wifi_is_connected()) {
      s_state = SYNC_WAIT_WIFI;
      ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(1000));
      continue;
    }
    if (!time_service_is_synced()) {
      s_state = SYNC_WAIT_TIME;
      ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(1000));
      continue;
    }

    int batch_count = event_queue_peek_batch(batch, EVENT_BATCH_MAX);
    if (batch_count == 0) {
      s_state = SYNC_IDLE;
      ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(5000));
      continue;
    }

    s_state = SYNC_SENDING;
    if (send_batch(batch, batch_count)) {
      backoff_ms = 1000;
      s_state = SYNC_SUCCESS;
      vTaskDelay(pdMS_TO_TICKS(50));
    } else {
      s_state = SYNC_ERROR;
      uint32_t jitter = esp_random() % 500;
      uint32_t delay_ms = backoff_ms + jitter;
      ESP_LOGW(TAG, "sinkron gagal, backoff %lu ms", (unsigned long)delay_ms);
      if (backoff_ms < 60000) {
        backoff_ms *= 2;
        if (backoff_ms > 60000) backoff_ms = 60000;
      }
      ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(delay_ms));
    }
  }
}

void sync_manager_start(const app_config_t *config) {
  if (s_task) return;
  s_config = *config;
  if (xTaskCreate(sync_task, "event_sync", 12288, NULL, 3, &s_task) != pdPASS) {
    s_task = NULL;
    ESP_LOGE(TAG, "gagal membuat task sinkronisasi");
  }
}

void sync_manager_notify(void) {
  if (s_task) xTaskNotifyGive(s_task);
}

sync_state_t sync_manager_state(void) {
  return s_state;
}
