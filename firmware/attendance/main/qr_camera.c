#include "qr_camera.h"

#include <string.h>

#include "camera_pins.h"
#include "esp_camera.h"
#include "esp_log.h"
#include "quirc.h"

static const char *TAG = "qr_camera";
static struct quirc *s_quirc = NULL;
static int s_width = 0;
static int s_height = 0;

esp_err_t qr_camera_init(void) {
  camera_config_t config = {
    .pin_pwdn = CAM_PIN_PWDN,
    .pin_reset = CAM_PIN_RESET,
    .pin_xclk = CAM_PIN_XCLK,
    .pin_sccb_sda = CAM_PIN_SIOD,
    .pin_sccb_scl = CAM_PIN_SIOC,
    .pin_d7 = CAM_PIN_D7,
    .pin_d6 = CAM_PIN_D6,
    .pin_d5 = CAM_PIN_D5,
    .pin_d4 = CAM_PIN_D4,
    .pin_d3 = CAM_PIN_D3,
    .pin_d2 = CAM_PIN_D2,
    .pin_d1 = CAM_PIN_D1,
    .pin_d0 = CAM_PIN_D0,
    .pin_vsync = CAM_PIN_VSYNC,
    .pin_href = CAM_PIN_HREF,
    .pin_pclk = CAM_PIN_PCLK,
    .xclk_freq_hz = 20000000,
    .ledc_timer = LEDC_TIMER_0,
    .ledc_channel = LEDC_CHANNEL_0,
    .pixel_format = PIXFORMAT_RGB565,
    .frame_size = FRAMESIZE_QVGA,
    .jpeg_quality = 12,
    .fb_count = 2,
    .fb_location = CAMERA_FB_IN_PSRAM,
    .grab_mode = CAMERA_GRAB_LATEST,
    .sccb_i2c_port = 0,
  };

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "gagal init kamera: %s", esp_err_to_name(err));
    return err;
  }
  sensor_t *sensor = esp_camera_sensor_get();
  if (sensor) {
    sensor->set_framesize(sensor, FRAMESIZE_QVGA);
  }
  if (!s_quirc) s_quirc = quirc_new();
  if (!s_quirc) {
    ESP_LOGE(TAG, "gagal alokasi quirc");
    esp_camera_deinit();
    return ESP_ERR_NO_MEM;
  }
  s_width = 0;
  s_height = 0;
  ESP_LOGI(TAG, "kamera siap");
  return ESP_OK;
}

int qr_camera_scan(char *payload, size_t max_len) {
  if (!s_quirc || max_len < 2) return 0;
  camera_fb_t *fb = esp_camera_fb_get();
  if (!fb) return 0;
  if (fb->format != PIXFORMAT_RGB565) {
    esp_camera_fb_return(fb);
    return 0;
  }

  if (s_width != (int)fb->width || s_height != (int)fb->height) {
    if (quirc_resize(s_quirc, (int)fb->width, (int)fb->height) != 0) {
      esp_camera_fb_return(fb);
      return 0;
    }
    s_width = (int)fb->width;
    s_height = (int)fb->height;
  }

  int qw = 0;
  int qh = 0;
  uint8_t *gray = quirc_begin(s_quirc, &qw, &qh);
  int pixels = qw * qh;
  if (pixels <= 0 || (size_t)pixels > fb->len / 2) {
    quirc_end(s_quirc);
    esp_camera_fb_return(fb);
    return 0;
  }
  const uint16_t *rgb = (const uint16_t *)fb->buf;
  for (int i = 0; i < pixels; i++) {
    uint16_t v = rgb[i];
    uint8_t r = (uint8_t)((v >> 11) & 0x1f);
    uint8_t g = (uint8_t)((v >> 5) & 0x3f);
    uint8_t b = (uint8_t)(v & 0x1f);
    r = (uint8_t)((r << 3) | (r >> 2));
    g = (uint8_t)((g << 2) | (g >> 4));
    b = (uint8_t)((b << 3) | (b >> 2));
    gray[i] = (uint8_t)((r * 77 + g * 150 + b * 29) >> 8);
  }
  quirc_end(s_quirc);
  esp_camera_fb_return(fb);

  int count = quirc_count(s_quirc);
  for (int i = 0; i < count; i++) {
    struct quirc_code code;
    struct quirc_data data;
    quirc_extract(s_quirc, i, &code);
    quirc_decode_error_t err = quirc_decode(&code, &data);
    if (err != QUIRC_SUCCESS) continue;
    size_t len = data.payload_len;
    if (len >= max_len) len = max_len - 1;
    memcpy(payload, data.payload, len);
    payload[len] = '\0';
    return 1;
  }
  return 0;
}
