#pragma once

#include <stdbool.h>

void feedback_init(void);
void feedback_scan_ok(void);
void feedback_scan_error(void);
void feedback_set_online(bool online);
