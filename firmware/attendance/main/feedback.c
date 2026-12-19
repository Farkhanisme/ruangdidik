#include "feedback.h"

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sdkconfig.h"

#if CONFIG_SIMOS_BUZZER_GPIO >= 0 || CONFIG_SIMOS_LED_GPIO >= 0
#include "driver/gpio.h"
#endif

void feedback_init(void) {
#if CONFIG_SIMOS_BUZZER_GPIO >= 0
  gpio_config_t buzzer = {
    .pin_bit_mask = 1ULL << CONFIG_SIMOS_BUZZER_GPIO,
    .mode = GPIO_MODE_OUTPUT,
    .pull_up_en = GPIO_PULLUP_DISABLE,
    .pull_down_en = GPIO_PULLDOWN_ENABLE,
    .intr_type = GPIO_INTR_DISABLE,
  };
  gpio_config(&buzzer);
  gpio_set_level(CONFIG_SIMOS_BUZZER_GPIO, 0);
#endif
#if CONFIG_SIMOS_LED_GPIO >= 0
  gpio_config_t led = {
    .pin_bit_mask = 1ULL << CONFIG_SIMOS_LED_GPIO,
    .mode = GPIO_MODE_OUTPUT,
    .pull_up_en = GPIO_PULLUP_DISABLE,
    .pull_down_en = GPIO_PULLDOWN_DISABLE,
    .intr_type = GPIO_INTR_DISABLE,
  };
  gpio_config(&led);
  gpio_set_level(CONFIG_SIMOS_LED_GPIO, 0);
#endif
}

static void beep(int ms) {
#if CONFIG_SIMOS_BUZZER_GPIO >= 0
  gpio_set_level(CONFIG_SIMOS_BUZZER_GPIO, 1);
  vTaskDelay(pdMS_TO_TICKS(ms));
  gpio_set_level(CONFIG_SIMOS_BUZZER_GPIO, 0);
#else
  (void)ms;
#endif
}

void feedback_scan_ok(void) {
  beep(70);
}

void feedback_scan_error(void) {
  beep(70);
  vTaskDelay(pdMS_TO_TICKS(70));
  beep(70);
}

void feedback_set_online(bool online) {
#if CONFIG_SIMOS_LED_GPIO >= 0
  gpio_set_level(CONFIG_SIMOS_LED_GPIO, online ? 1 : 0);
#else
  (void)online;
#endif
}
