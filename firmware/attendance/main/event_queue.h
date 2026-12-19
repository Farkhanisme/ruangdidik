#pragma once

#include <stdbool.h>

#include "esp_err.h"

#define EVENT_QUEUE_MAX 1000
#define EVENT_BATCH_MAX 50

typedef struct {
  unsigned int seq;
  char event_uuid[37];
  char qr_token[129];
  char captured_at[21];
  char source[8];
} queued_event_t;

esp_err_t event_queue_init(void);
int event_queue_count(void);
bool event_queue_full(void);
esp_err_t event_queue_push(const char *qr_token, const char *captured_at, const char *event_uuid);
int event_queue_peek_batch(queued_event_t *out, int max_events);
esp_err_t event_queue_ack(unsigned int seq);
