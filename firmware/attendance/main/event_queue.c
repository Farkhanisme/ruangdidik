#include "event_queue.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "esp_littlefs.h"
#include "esp_log.h"

static const char *TAG = "event_queue";
#define QUEUE_ROOT "/littlefs"
#define QUEUE_DIR "/littlefs/queue"

static int s_count = 0;
static unsigned int s_last_seq = 0;

esp_err_t event_queue_init(void) {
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

  s_count = 0;
  s_last_seq = 0;
  DIR *dir = opendir(QUEUE_DIR);
  if (!dir) return ESP_FAIL;
  struct dirent *entry;
  while ((entry = readdir(dir)) != NULL) {
    size_t name_len = strlen(entry->d_name);
    if (name_len != 15 || strcmp(entry->d_name + 10, ".json") != 0) continue;
    char digits[11];
    memcpy(digits, entry->d_name, 10);
    digits[10] = '\0';
    char *end = NULL;
    unsigned long seq = strtoul(digits, &end, 10);
    if (end == digits || *end != '\0') continue;
    s_count++;
    if ((unsigned int)seq > s_last_seq) s_last_seq = (unsigned int)seq;
  }
  closedir(dir);
  ESP_LOGI(TAG, "antrean LittleFS siap: %d event", s_count);
  return ESP_OK;
}

int event_queue_count(void) {
  return s_count;
}

bool event_queue_full(void) {
  return s_count >= EVENT_QUEUE_MAX;
}

esp_err_t event_queue_push(const char *qr_token, const char *captured_at, const char *event_uuid) {
  if (s_count >= EVENT_QUEUE_MAX) return ESP_ERR_INVALID_STATE;
  unsigned int seq = s_last_seq + 1;
  char tmp_path[64];
  char final_path[64];
  snprintf(tmp_path, sizeof(tmp_path), QUEUE_DIR "/%010u.tmp", seq);
  snprintf(final_path, sizeof(final_path), QUEUE_DIR "/%010u.json", seq);

  char payload[512];
  int len = snprintf(
    payload,
    sizeof(payload),
    "{\"eventUuid\":\"%s\",\"qrToken\":\"%s\",\"capturedAt\":\"%s\",\"source\":\"qr\",\"matchScore\":null}",
    event_uuid,
    qr_token,
    captured_at);
  if (len <= 0 || len >= (int)sizeof(payload)) return ESP_ERR_INVALID_SIZE;

  int fd = open(tmp_path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
  if (fd < 0) {
    ESP_LOGE(TAG, "gagal membuka file antrean: errno=%d", errno);
    return ESP_FAIL;
  }
  int written = 0;
  while (written < len) {
    int n = write(fd, payload + written, (size_t)(len - written));
    if (n <= 0) {
      close(fd);
      unlink(tmp_path);
      return ESP_FAIL;
    }
    written += n;
  }
  fsync(fd);
  close(fd);
  if (rename(tmp_path, final_path) != 0) {
    ESP_LOGE(TAG, "gagal memindahkan file antrean: errno=%d", errno);
    unlink(tmp_path);
    return ESP_FAIL;
  }
  s_last_seq = seq;
  s_count++;
  return ESP_OK;
}
