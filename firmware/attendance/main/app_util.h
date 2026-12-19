#pragma once

#include <stdbool.h>
#include <stddef.h>

void app_uuid_v4(char out[37]);
bool app_token_safe(const char *token, size_t max_len);
