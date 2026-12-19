#include "token_cache.h"

#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include "app_util.h"

#define TOKEN_CACHE_PATH "/littlefs/tokens.tsv"

static void sanitize_field(char *text) {
  for (char *p = text; *p; p++) {
    if (*p == '\t' || *p == '\r' || *p == '\n') *p = ' ';
  }
}

void token_cache_put(const char *token, const char *name) {
  if (!app_token_safe(token, 128) || !name || !name[0]) return;
  char clean[101];
  snprintf(clean, sizeof(clean), "%.100s", name);
  sanitize_field(clean);

  int fd = open(TOKEN_CACHE_PATH, O_WRONLY | O_CREAT | O_APPEND, 0644);
  if (fd < 0) return;
  char line[256];
  int len = snprintf(line, sizeof(line), "%s\t%s\n", token, clean);
  if (len > 0 && len < (int)sizeof(line)) {
    int written = 0;
    while (written < len) {
      int n = write(fd, line + written, (size_t)(len - written));
      if (n <= 0) break;
      written += n;
    }
    fsync(fd);
  }
  close(fd);
}

bool token_cache_lookup(const char *token, char *name, size_t name_size) {
  if (!token || !name || name_size == 0) return false;
  FILE *file = fopen(TOKEN_CACHE_PATH, "r");
  if (!file) return false;
  bool found = false;
  char line[256];
  while (fgets(line, sizeof(line), file)) {
    char *tab = strchr(line, '\t');
    if (!tab) continue;
    *tab = '\0';
    if (strcmp(line, token) != 0) continue;
    char *value = tab + 1;
    size_t len = strcspn(value, "\r\n");
    if (len >= name_size) len = name_size - 1;
    memcpy(name, value, len);
    name[len] = '\0';
    found = len > 0;
  }
  fclose(file);
  return found;
}
