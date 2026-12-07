// controller_core.h - platform independent state machine for the USB OBS shoot controller.
// Portable C++17: no Arduino headers. The firmware's .ino file wires it to hardware;
// the host test (firmware/test/test_core.cpp) compiles and exercises it on a PC.
#pragma once
#include <cstdint>
#include <cstddef>

namespace shoot {

enum Button : uint8_t { BTN_REC = 0, BTN_STOP = 1, BTN_SCENE_NEXT = 2, BTN_SCENE_PREV = 3, BTN_COUNT = 4 };

struct CoreConfig {
  uint32_t debounceMs = 30;      // contact must be stable this long
  uint32_t linkTimeoutMs = 5000; // no valid host line for this long => LINK LOST
  uint8_t maxQueuedEvents = 8;   // event queue depth
  uint32_t pendingMs = 1500;     // blink window while waiting for OBS confirmation
  uint8_t oledCols = 21;         // 128 px / 6 px glyph
};

// Result of feeding a button sample.
struct ButtonResult {
  bool event = false;   // a debounced press edge was emitted
  Button button = BTN_REC;
};

class ControllerCore {
 public:
  explicit ControllerCore(const CoreConfig& cfg = CoreConfig());

  void begin(uint32_t nowMs);

  // Feed one line from the host, without the trailing newline.
  // Returns true when the line was understood.
  bool onHostLine(const char* line, uint32_t nowMs);

  // Feed a raw button sample (pressed == electrical contact closed).
  ButtonResult onButtonSample(Button b, bool pressed, uint32_t nowMs);

  // Advance timers. Call regularly (e.g. every 5 ms).
  void tick(uint32_t nowMs);

  // ---- outputs -------------------------------------------------------
  bool isLinked() const { return linked_; }
  bool isRecording() const { return recording_; }
  bool linkLedOn() const { return linked_; }
  bool recLedOn() const;                       // solid while recording, blinking while pending
  const char* oledLine(uint8_t i) const;       // 4 lines, always NUL terminated
  bool popEvent(char* out, size_t cap);        // false when the queue is empty

  // For the firmware's OLED header.
  void formatElapsed(uint32_t nowMs, char* out, size_t cap) const;

 private:
  void pushEvent(const char* s);
  void rebuildOled();
  bool isPending(uint32_t nowMs) const { return pendingUntil_ > nowMs; }

  CoreConfig cfg_;
  uint32_t now_ = 0;
  uint32_t lastHostMs_ = 0;
  uint32_t recStartMs_ = 0;
  uint32_t pendingUntil_ = 0;
  uint32_t lastElapsedSec_ = 0xFFFFFFFF;
  bool linked_ = false;
  bool recording_ = false;

  char scene_[24] = "MAIN";
  char oled_[4][24] = {{0}};
  char events_[8][24] = {{0}};  // capacity fixed at 8 for a small RAM footprint
  uint8_t evHead_ = 0;
  uint8_t evCount_ = 0;
  struct BtnState {
    bool raw = false;
    bool stable = false;
    uint32_t changedMs = 0;
  } buttons_[BTN_COUNT];
};

}  // namespace shoot
