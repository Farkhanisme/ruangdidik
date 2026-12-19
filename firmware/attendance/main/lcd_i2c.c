#include "lcd_i2c.h"

#include <string.h>

#include "driver/i2c_master.h"
#include "esp_log.h"
#include "esp_rom_sys.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static const char *TAG = "lcd_i2c";

#define LCD_I2C_PORT I2C_NUM_0
#define LCD_BACKLIGHT 0x08
#define LCD_ENABLE 0x04
#define LCD_RS 0x01

static i2c_master_bus_handle_t s_bus = NULL;
static i2c_master_dev_handle_t s_dev = NULL;
static bool s_ready = false;
static char s_shadow[LCD_ROWS][LCD_COLS + 1];
static bool s_shadow_valid = false;
static unsigned int s_errors = 0;

static esp_err_t pcf_write(uint8_t value) {
  if (!s_dev) return ESP_ERR_INVALID_STATE;
  esp_err_t err = i2c_master_transmit(s_dev, &value, 1, 50);
  if (err != ESP_OK) {
    if (s_errors++ % 25 == 0) {
      ESP_LOGW(TAG, "tulis I2C gagal: %s", esp_err_to_name(err));
    }
  }
  return err;
}

static void pulse_enable(uint8_t value) {
  pcf_write((uint8_t)(value | LCD_ENABLE));
  esp_rom_delay_us(2);
  pcf_write((uint8_t)(value & ~LCD_ENABLE));
  esp_rom_delay_us(60);
}

static void send_nibble(uint8_t nibble, bool rs) {
  uint8_t value = (uint8_t)(((nibble & 0x0f) << 4) | LCD_BACKLIGHT | (rs ? LCD_RS : 0));
  pulse_enable(value);
}

static void send_byte(uint8_t value, bool rs) {
  send_nibble((uint8_t)(value >> 4), rs);
  send_nibble((uint8_t)(value & 0x0f), rs);
}

static void send_command(uint8_t command, bool slow) {
  send_byte(command, false);
  if (slow) vTaskDelay(pdMS_TO_TICKS(5));
}

esp_err_t lcd_init(void) {
  if (s_ready) return ESP_OK;

  i2c_master_bus_config_t bus_config = {
    .i2c_port = LCD_I2C_PORT,
    .sda_io_num = LCD_I2C_SDA_GPIO,
    .scl_io_num = LCD_I2C_SCL_GPIO,
    .clk_source = I2C_CLK_SRC_DEFAULT,
    .glitch_ignore_cnt = 7,
    .flags.enable_internal_pullup = true,
  };
  esp_err_t err = i2c_new_master_bus(&bus_config, &s_bus);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "gagal init I2C: %s", esp_err_to_name(err));
    return err;
  }

  uint8_t address = 0;
  const uint8_t candidates[] = { 0x27, 0x3f };
  for (int attempt = 0; attempt < 5 && address == 0; attempt++) {
    for (size_t i = 0; i < sizeof(candidates); i++) {
      if (i2c_master_probe(s_bus, candidates[i], 100) == ESP_OK) {
        address = candidates[i];
        break;
      }
    }
    if (address == 0) vTaskDelay(pdMS_TO_TICKS(100));
  }
  if (address == 0) {
    ESP_LOGE(TAG, "LCD I2C tidak ditemukan di 0x27/0x3f");
    i2c_del_master_bus(s_bus);
    s_bus = NULL;
    return ESP_ERR_NOT_FOUND;
  }

  i2c_device_config_t dev_config = {
    .dev_addr_length = I2C_ADDR_BIT_LEN_7,
    .device_address = address,
    .scl_speed_hz = 50000,
  };
  err = i2c_master_bus_add_device(s_bus, &dev_config, &s_dev);
  if (err != ESP_OK) {
    i2c_del_master_bus(s_bus);
    s_bus = NULL;
    return err;
  }

  vTaskDelay(pdMS_TO_TICKS(100));
  pcf_write(LCD_BACKLIGHT);
  for (int i = 0; i < 3; i++) {
    send_nibble(0x03, false);
    vTaskDelay(pdMS_TO_TICKS(10));
  }
  send_nibble(0x02, false);
  vTaskDelay(pdMS_TO_TICKS(5));
  send_command(0x28, true); // 4-bit, 2 baris
  send_command(0x08, true); // display off
  send_command(0x01, true); // clear
  send_command(0x06, true); // increment, no shift
  send_command(0x0c, true); // display on, cursor off
  s_shadow_valid = false;
  s_ready = true;
  ESP_LOGI(TAG, "LCD siap di alamat 0x%02x", address);
  return ESP_OK;
}

bool lcd_is_ready(void) {
  return s_ready;
}

void lcd_clear(void) {
  if (!s_ready) return;
  send_command(0x01, true);
  s_shadow_valid = false;
}

static void set_cursor(uint8_t col, uint8_t row) {
  static const uint8_t offsets[LCD_ROWS] = { 0x00, 0x40, 0x14, 0x54 };
  send_command((uint8_t)(0x80 | (offsets[row % LCD_ROWS] + (col % LCD_COLS))), false);
}

static void copy_line(char out[LCD_COLS + 1], const char *in) {
  for (int i = 0; i < LCD_COLS; i++) {
    char c = (in != NULL) ? in[i] : '\0';
    if (c == '\0') {
      for (int j = i; j < LCD_COLS; j++) out[j] = ' ';
      break;
    }
    out[i] = (c >= 0x20 && c <= 0x7e) ? c : '?';
  }
  out[LCD_COLS] = '\0';
}

void lcd_show(const char *line1, const char *line2, const char *line3, const char *line4) {
  if (!s_ready) return;
  const char *lines[LCD_ROWS] = { line1, line2, line3, line4 };
  char row[LCD_COLS + 1];
  for (uint8_t r = 0; r < LCD_ROWS; r++) {
    copy_line(row, lines[r]);
    if (s_shadow_valid && strcmp(row, s_shadow[r]) == 0) continue;
    set_cursor(0, r);
    for (int i = 0; i < LCD_COLS; i++) send_byte((uint8_t)row[i], true);
    memcpy(s_shadow[r], row, sizeof(s_shadow[r]));
  }
  s_shadow_valid = true;
}
