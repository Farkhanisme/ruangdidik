#pragma once

#include <stdbool.h>

#include "esp_err.h"

#define EVENT_QUEUE_MAX 1000

esp_err_t event_queue_init(void);
int event_queue_count(void);
bool event_queue_full(void);
esp_err_t event_queue_push(const char *qr_token, const char *captured_at, const char *event_uuid);
