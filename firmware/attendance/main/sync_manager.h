#pragma once

#include "config_store.h"

typedef enum {
  SYNC_WAIT_WIFI,
  SYNC_WAIT_TIME,
  SYNC_IDLE,
  SYNC_SENDING,
  SYNC_SUCCESS,
  SYNC_ERROR,
} sync_state_t;

void sync_manager_start(const app_config_t *config);
void sync_manager_notify(void);
sync_state_t sync_manager_state(void);
