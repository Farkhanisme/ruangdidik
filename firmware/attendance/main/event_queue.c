#include "event_queue.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "cJSON.h"
#include "esp_littlefs.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"

static const char *TAG = "event_queue";
#define QUEUE_ROOT "/littlefs"
#define QUEUE_DIR "/littlefs/queue"

static SemaphoreHandle_t s_lock = NULL;
static int s_count = 0;
static unsigned int s_last_seq = 0;

static void lock_queue(void) {
  if (s_lock) xSemaphoreTake(s_lock, portMAX_DELAY);
}

static void unlock_queue(void) {
  if (s_lock) xSemaphoreGive(s_lock);
}

static bool parse_queue_name(const char *name, unsigned int *seq) {
  if (!name || strlen(name) != 15 || strcmp(name + 10, ".json") != 0) return false;
  char digits[11];
  memcpy(digits, name, 10);
  digits[10] = '\0';
  char *end = NULL;
  unsigned long value = strtoul(digits, &end, 10);
  if (end == digits || *end != '\0') return false;
  *seq = (unsigned int)value;
  return true;
}

static void queue_path(unsigned int seq, char *path, size_t path_size) {
  snprintf(path, path_size, QUEUE_DIR "/%010u.json", seq);
}

static bool json_string(const cJSON *object, const char *key, char *out, size_t out_size) {
  const cJSON *item = cJSON_GetObjectItemCaseSensitive(object, key);
  if (!cJSON_IsString(item) || !item->valuestring) return false;
  snprintf(out, out_size, "%s", item->valuestring);
  return true;
}

static bool read_event_file(unsigned int seq, queued_event_t *event) {
  char path[64];
  queue_path(seq, path, sizeof(path));
  FILE *file = fopen(path, "rb");
  if (!file) return false;
  char buffer[512];
  size_t len = fread(buffer, 1, sizeof(buffer) - 1, file);
  fclose(file);
  buffer[len] = '\0';

  cJSON *root = cJSON_Parse(buffer);
  if (!root) return false;
  bool ok = json_string(root, "eventUuid", event->event_uuid, sizeof(event->event_uuid)) &&
            json_string(root, "qrToken", event->qr_token, sizeof(event->qr_token)) &&
            json_string(root, "capturedAt", event->captured_at, sizeof(event->captured_at));
  if (ok && !json_string(root, "source", event->source, sizeof(event->source))) {
    snprintf(event->source, sizeof(event->source), "qr");
  }
  cJSON_Delete(root);
  if (!ok) return false;
  event->seq = seq;
  return true;
}

static int compare_seq(const void *left, const void *right) {
  unsigned int a = *(const unsigned int *)left;
  unsigned int b = *(const unsigned int *)right;
  return (a > b) - (a < b);
}

esp_err_t event_queue_init(void) {
  if (!s_lock) s_lock = xSemaphoreCreateMutex();
  if (!s_lock) return ESP_ERR_NO_MEM;

  esp_vfs_littlefs_conf_t conf = {
    .base_path = QUEUE_ROOT,
    .partition_label = "storage",
    .format_if_mount_failed = true,
    .dont_mount = false,
  };
  esp_err_t err = esp_vfs_littlefs_register(&conf);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "gagal mount LittleFS: %s", esp_err_to_name(err));
    return err;
  }
  if (mkdir(QUEUE_DIR, 0755) != 0 && errno != EEXIST) {
    ESP_LOGE(TAG, "gagal membuat direktori antrean: errno=%d", errno);
    return ESP_FAIL;
  }

  lock_queue();
  s_count = 0;
  s_last_seq = 0;
  DIR *dir = opendir(QUEUE_DIR);
  if (!dir) {
    unlock_queue();
    return ESP_FAIL;
  }
  struct dirent *entry;
  while ((entry = readdir(dir)) != NULL) {
    unsigned int seq = 0;
    if (!parse_queue_name(entry->d_name, &seq)) continue;
    s_count++;
    if (seq > s_last_seq) s_last_seq = seq;
  }
  closedir(dir);
  int count = s_count;
  unlock_queue();
  ESP_LOGI(TAG, "antrean LittleFS siap: %d event", count);
  return ESP_OK;
}

int event_queue_count(void) {
  lock_queue();
  int count = s_count;
  unlock_queue();
  return count;
}

bool event_queue_full(void) {
  return event_queue_count() >= EVENT_QUEUE_MAX;
}

esp_err_t event_queue_push(const char *qr_token, const char *captured_at, const char *event_uuid) {
  lock_queue();
  if (s_count >= EVENT_QUEUE_MAX) {
    unlock_queue();
    return ESP_ERR_INVALID_STATE;
  }
  unsigned int seq = s_last_seq + 1;
  char tmp_path[64];
  char final_path[64];
  snprintf(tmp_path, sizeof(tmp_path), QUEUE_DIR "/%010u.tmp", seq);
  queue_path(seq, final_path, sizeof(final_path));

  char payload[512];
  int len = snprintf(
    payload,
    sizeof(payload),
    "{\"eventUuid\":\"%s\",\"qrToken\":\"%s\",\"capturedAt\":\"%s\",\"source\":\"qr\",\"matchScore\":null}",
    event_uuid,
    qr_token,
    captured_at);
  if (len <= 0 || len >= (int)sizeof(payload)) {
    unlock_queue();
    return ESP_ERR_INVALID_SIZE;
  }

  int fd = open(tmp_path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
  if (fd < 0) {
    ESP_LOGE(TAG, "gagal membuka file antrean: errno=%d", errno);
    unlock_queue();
    return ESP_FAIL;
  }
  int written = 0;
  while (written < len) {
    int n = write(fd, payload + written, (size_t)(len - written));
    if (n <= 0) {
      close(fd);
      unlink(tmp_path);
      unlock_queue();
      return ESP_FAIL;
    }
    written += n;
  }
  fsync(fd);
  close(fd);
  if (rename(tmp_path, final_path) != 0) {
    ESP_LOGE(TAG, "gagal memindahkan file antrean: errno=%d", errno);
    unlink(tmp_path);
    unlock_queue();
    return ESP_FAIL;
  }
  s_last_seq = seq;
  s_count++;
  unlock_queue();
  return ESP_OK;
}

int event_queue_peek_batch(queued_event_t *out, int max_events) {
  if (!out || max_events <= 0) return 0;
  lock_queue();
  if (s_count == 0) {
    unlock_queue();
    return 0;
  }
  unsigned int *seqs = malloc(sizeof(unsigned int) * (size_t)s_count);
  if (!seqs) {
    unlock_queue();
    return 0;
  }
  int found = 0;
  DIR *dir = opendir(QUEUE_DIR);
  if (dir) {
    struct dirent *entry;
    while ((entry = readdir(dir)) != NULL && found < s_count) {
      unsigned int seq = 0;
      if (parse_queue_name(entry->d_name, &seq)) seqs[found++] = seq;
    }
    closedir(dir);
  }
  qsort(seqs, (size_t)found, sizeof(unsigned int), compare_seq);

  int batch = 0;
  for (int i = 0; i < found && batch < max_events; i++) {
    if (read_event_file(seqs[i], &out[batch])) {
      batch++;
    } else {
      char path[64];
      queue_path(seqs[i], path, sizeof(path));
      unlink(path);
      if (s_count > 0) s_count--;
      ESP_LOGW(TAG, "event rusak dihapus: seq=%u", seqs[i]);
    }
  }
  free(seqs);
  unlock_queue();
  return batch;
}

esp_err_t event_queue_ack(unsigned int seq) {
  lock_queue();
  char path[64];
  queue_path(seq, path, sizeof(path));
  esp_err_t result = unlink(path) == 0 ? ESP_OK : ESP_FAIL;
  if (result == ESP_OK && s_count > 0) s_count--;
  unlock_queue();
  return result;
}
