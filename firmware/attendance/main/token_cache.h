#pragma once

#include <stdbool.h>
#include <stddef.h>

void token_cache_put(const char *token, const char *name);
bool token_cache_lookup(const char *token, char *name, size_t name_size);
