#pragma once

#include <stddef.h>

#include "esp_err.h"

esp_err_t qr_camera_init(void);
int qr_camera_scan(char *payload, size_t max_len);
