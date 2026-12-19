#include "config_store.h"

#include <string.h>

#include "nvs.h"

#define CONFIG_NAMESPACE "simos_cfg"

void config_clear(app_config_t *config) {
  memset(config, 0, sizeof(*config));
}

static void load_key(nvs_handle_t handle, const char *key, char *out, size_t out_size) {
  size_t len = out_size;
  if (nvs_get_str(handle, key, out, &len) != ESP_OK) {
    out[0] = '\0';
  }
}

esp_err_t config_load(app_config_t *config) {
  config_clear(config);
  nvs_handle_t handle;
  esp_err_t err = nvs_open(CONFIG_NAMESPACE, NVS_READONLY, &handle);
  if (err == ESP_ERR_NVS_NOT_FOUND) return ESP_OK;
  if (err != ESP_OK) return err;

  load_key(handle, "wifi_ssid", config->wifi_ssid, sizeof(config->wifi_ssid));
  load_key(handle, "wifi_pass", config->wifi_password, sizeof(config->wifi_password));
  load_key(handle, "api_url", config->api_base_url, sizeof(config->api_base_url));
  load_key(handle, "serial", config->device_serial, sizeof(config->device_serial));
  load_key(handle, "secret", config->device_secret, sizeof(config->device_secret));
  nvs_close(handle);
  return ESP_OK;
}

esp_err_t config_save(const app_config_t *config) {
  nvs_handle_t handle;
  esp_err_t err = nvs_open(CONFIG_NAMESPACE, NVS_READWRITE, &handle);
  if (err != ESP_OK) return err;

  err = nvs_set_str(handle, "wifi_ssid", config->wifi_ssid);
  if (err == ESP_OK) err = nvs_set_str(handle, "wifi_pass", config->wifi_password);
  if (err == ESP_OK) err = nvs_set_str(handle, "api_url", config->api_base_url);
  if (err == ESP_OK) err = nvs_set_str(handle, "serial", config->device_serial);
  if (err == ESP_OK) err = nvs_set_str(handle, "secret", config->device_secret);
  if (err == ESP_OK) err = nvs_commit(handle);
  nvs_close(handle);
  return err;
}

bool config_complete(const app_config_t *config) {
  return config->wifi_ssid[0] != '\0' &&
         config->api_base_url[0] != '\0' &&
         config->device_serial[0] != '\0' &&
         config->device_secret[0] != '\0';
}
