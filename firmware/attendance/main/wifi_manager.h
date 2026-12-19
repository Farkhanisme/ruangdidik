#pragma once

#include <stdbool.h>
#include <stddef.h>

#include "config_store.h"

bool wifi_start_portal(const app_config_t *current, char *ap_ssid, size_t ap_ssid_size);
bool wifi_start_station(const char *ssid, const char *password);
void wifi_manager_tick(void);
bool wifi_is_connected(void);
