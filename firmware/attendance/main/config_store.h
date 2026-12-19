#pragma once

#include <stdbool.h>

#include "esp_err.h"

#define APP_SSID_MAX 33
#define APP_WIFI_PASS_MAX 65
#define APP_API_URL_MAX 160
#define APP_SERIAL_MAX 101
#define APP_SECRET_MAX 128

typedef struct {
  char wifi_ssid[APP_SSID_MAX];
  char wifi_password[APP_WIFI_PASS_MAX];
  char api_base_url[APP_API_URL_MAX];
  char device_serial[APP_SERIAL_MAX];
  char device_secret[APP_SECRET_MAX];
} app_config_t;

void config_clear(app_config_t *config);
esp_err_t config_load(app_config_t *config);
esp_err_t config_save(const app_config_t *config);
bool config_complete(const app_config_t *config);
