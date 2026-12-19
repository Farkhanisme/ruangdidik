#pragma once

#include <stdbool.h>

#include "esp_err.h"

#define LCD_I2C_SDA_GPIO 1
#define LCD_I2C_SCL_GPIO 2
#define LCD_COLS 20
#define LCD_ROWS 4

esp_err_t lcd_init(void);
bool lcd_is_ready(void);
void lcd_clear(void);
void lcd_show(const char *line1, const char *line2, const char *line3, const char *line4);
