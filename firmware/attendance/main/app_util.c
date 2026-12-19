#include "app_util.h"

#include <ctype.h>
#include <stdio.h>
#include <string.h>

#include "esp_random.h"

void app_uuid_v4(char out[37]) {
  uint8_t b[16];
  esp_fill_random(b, sizeof(b));
  b[6] = (uint8_t)((b[6] & 0x0f) | 0x40);
  b[8] = (uint8_t)((b[8] & 0x3f) | 0x80);
  snprintf(
    out,
    37,
    "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
    b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
    b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
}

bool app_token_safe(const char *token, size_t max_len) {
  if (token == NULL) return false;
  size_t len = strlen(token);
  if (len == 0 || len > max_len) return false;
  for (size_t i = 0; i < len; i++) {
    unsigned char c = (unsigned char)token[i];
    if (!(isalnum(c) || c == '-' || c == '_')) return false;
  }
  return true;
}
