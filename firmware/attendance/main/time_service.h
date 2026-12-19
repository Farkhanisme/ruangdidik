#pragma once

#include <stdbool.h>
#include <stdint.h>

bool time_service_start(void);
bool time_service_sync(uint32_t timeout_ms);
bool time_service_is_synced(void);
void time_service_now_iso(char out[21]);
