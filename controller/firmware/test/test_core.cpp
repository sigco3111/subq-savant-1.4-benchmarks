// test_core.cpp - host-side unit tests for the controller state machine.
// Build & run:  c++ -std=c++17 -I ../src test_core.cpp ../src/controller_core.cpp -o test_core && ./test_core
#include <cstdio>
#include <cstring>

#include "controller_core.h"

using namespace shoot;

static int g_failures = 0;
static int g_checks = 0;

#define CHECK(cond)                                                          \
  do {                                                                       \
    ++g_checks;                                                              \
    if (!(cond)) {                                                           \
      ++g_failures;                                                          \
      std::printf("FAIL %s:%d  %s\n", __FILE__, __LINE__, #cond);            \
    }                                                                        \
  } while (0)

static bool popIs(ControllerCore& c, const char* expected) {
  char buf[24];
  if (!c.popEvent(buf, sizeof(buf))) return false;
  return std::strcmp(buf, expected) == 0;
}

static void press(ControllerCore& c, Button b, uint32_t at, uint32_t debounce = 30) {
  c.onButtonSample(b, true, at);            // raw press
  c.onButtonSample(b, true, at + 5);        // still bouncing
  c.onButtonSample(b, true, at + debounce); // stable long enough -> event
}

int main() {
  // 1. link + record state drives the LEDs and the OLED
  {
    ControllerCore c;
    c.begin(0);
    CHECK(!c.isLinked());
    CHECK(!c.linkLedOn());
    CHECK(!c.recLedOn());
    CHECK(std::strcmp(c.oledLine(2), "LINK LOST") == 0);
    CHECK(c.onHostLine("STATE LINK 1", 10));
    CHECK(c.isLinked());
    CHECK(c.linkLedOn());
    CHECK(c.onHostLine("STATE REC", 20));
    CHECK(c.isRecording());
    CHECK(c.recLedOn());
    CHECK(std::strncmp(c.oledLine(0), "REC", 3) == 0);
    CHECK(c.onHostLine("STATE IDLE", 30));
    CHECK(!c.isRecording());
    CHECK(!c.recLedOn());
  }

  // 2. link timeout after 5 s without host lines
  {
    ControllerCore c;
    c.begin(0);
    CHECK(c.onHostLine("STATE LINK 1", 100));
    c.tick(2000);
    CHECK(c.isLinked());
    c.tick(5000);
    CHECK(c.isLinked());  // 4.9 s
    c.tick(5200);
    CHECK(!c.isLinked());
    CHECK(!c.linkLedOn());
    CHECK(std::strcmp(c.oledLine(2), "LINK LOST") == 0);
  }

  // 3. PING -> PONG, unknown lines rejected
  {
    ControllerCore c;
    c.begin(0);
    CHECK(c.onHostLine("PING", 10));
    CHECK(popIs(c, "PONG"));
    CHECK(!c.popEvent(nullptr, 0));
    char buf[8];
    CHECK(!c.popEvent(buf, sizeof(buf)));
    CHECK(!c.onHostLine("STATE WHAT", 20));
    CHECK(!c.onHostLine("", 20));
  }

  // 4. button debounce: bounce shorter than 30 ms emits nothing, a stable press emits once
  {
    ControllerCore c;
    c.begin(0);
    c.onButtonSample(BTN_REC, true, 0);
    c.onButtonSample(BTN_REC, false, 10);   // bounce
    c.onButtonSample(BTN_REC, true, 15);
    c.onButtonSample(BTN_REC, false, 25);   // bounce
    char buf[24];
    CHECK(!c.popEvent(buf, sizeof(buf)));
    press(c, BTN_REC, 100);
    CHECK(popIs(c, "BTN REC"));
    // holding the button must not repeat
    for (uint32_t t = 130; t < 3000; t += 10) c.onButtonSample(BTN_REC, true, t);
    CHECK(!c.popEvent(buf, sizeof(buf)));
    // release, then a new press emits again
    c.onButtonSample(BTN_REC, false, 3000);
    c.onButtonSample(BTN_REC, false, 3100);
    press(c, BTN_REC, 3200);
    CHECK(popIs(c, "BTN REC"));
  }

  // 5. every button maps to its own event name
  {
    ControllerCore c;
    c.begin(0);
    const char* expect[BTN_COUNT] = {"BTN REC", "BTN STOP", "BTN SCENE_NEXT", "BTN SCENE_PREV"};
    uint32_t t = 0;
    for (int b = 0; b < BTN_COUNT; ++b) {
      press(c, static_cast<Button>(b), t);
      t += 100;
      CHECK(popIs(c, expect[b]));
    }
  }

  // 6. scene name is copied and clamped to the OLED buffer
  {
    ControllerCore c;
    c.begin(0);
    CHECK(c.onHostLine("STATE SCENE Wide Shot", 10));
    CHECK(std::strcmp(c.oledLine(1), "SCENE Wide Shot") == 0);
    CHECK(c.onHostLine("STATE SCENE ThisNameIsFarTooLongForTheOled", 20));
    CHECK(std::strlen(c.oledLine(1)) <= 23);
  }

  // 7. pending blink while waiting for OBS, solid once confirmed
  {
    ControllerCore c;
    c.begin(0);
    c.onHostLine("STATE LINK 1", 0);
    c.onHostLine("STATE IDLE", 0);
    press(c, BTN_REC, 10);
    bool sawOn = false, sawOff = false;
    for (uint32_t t = 40; t < 600; t += 20) {
      c.tick(t);
      if (c.recLedOn()) sawOn = true; else sawOff = true;
    }
    CHECK(sawOn && sawOff);    // blinking while pending
    c.onHostLine("STATE REC", 600);  // OBS confirmed
    c.tick(620);
    CHECK(c.recLedOn());        // solid
    c.tick(1000);
    CHECK(c.recLedOn());
  }

  // 8. elapsed time is formatted as mm:ss and grows
  {
    ControllerCore c;
    c.begin(0);
    c.onHostLine("STATE LINK 1", 0);
    c.onHostLine("STATE REC", 0);
    char buf[12];
    c.formatElapsed(65000, buf, sizeof(buf));
    CHECK(std::strcmp(buf, "01:05") == 0);
    c.formatElapsed(3723000, buf, sizeof(buf));
    CHECK(std::strcmp(buf, "1:02:03") == 0);
  }

  // 9. losing the link clears recording
  {
    ControllerCore c;
    c.begin(0);
    c.onHostLine("STATE LINK 1", 0);
    c.onHostLine("STATE REC", 0);
    c.tick(6000);
    CHECK(!c.isLinked());
    CHECK(!c.isRecording());
  }

  // 10. the event queue is bounded and keeps the newest events
  {
    ControllerCore c;
    c.begin(0);
    uint32_t t = 0;
    for (int k = 0; k < 12; ++k) {
      press(c, BTN_REC, t);
      t += 60;
      c.onButtonSample(BTN_REC, false, t);      // release, debounced below
      c.onButtonSample(BTN_REC, false, t + 40);
      t += 100;
    }
    int count = 0;
    char buf[24];
    while (c.popEvent(buf, sizeof(buf))) ++count;
    CHECK(count == 8);
  }

  std::printf("%d checks, %d failures\n", g_checks, g_failures);
  return g_failures == 0 ? 0 : 1;
}
