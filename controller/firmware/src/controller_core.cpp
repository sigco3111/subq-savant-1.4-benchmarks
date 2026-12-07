// controller_core.cpp - see controller_core.h
#include "controller_core.h"

#include <cstdio>
#include <cstring>

namespace shoot {
namespace {
const char* kButtonNames[BTN_COUNT] = {"BTN REC", "BTN STOP", "BTN SCENE_NEXT", "BTN SCENE_PREV"};

void copyClamped(char* dst, size_t cap, const char* src) {
  if (cap == 0) return;
  size_t n = 0;
  while (src[n] != '\0' && n + 1 < cap) { dst[n] = src[n]; ++n; }
  dst[n] = '\0';
}

bool startsWith(const char* s, const char* prefix) {
  return std::strncmp(s, prefix, std::strlen(prefix)) == 0;
}
}  // namespace

ControllerCore::ControllerCore(const CoreConfig& cfg) : cfg_(cfg) {}

void ControllerCore::begin(uint32_t nowMs) {
  now_ = nowMs;
  lastHostMs_ = nowMs;
  linked_ = false;
  recording_ = false;
  evHead_ = 0;
  evCount_ = 0;
  for (auto& b : buttons_) { b = BtnState{}; }
  copyClamped(scene_, sizeof(scene_), "MAIN");
  rebuildOled();
}

bool ControllerCore::onHostLine(const char* line, uint32_t nowMs) {
  if (line == nullptr) return false;
  now_ = nowMs;
  bool ok = true;
  if (startsWith(line, "PING")) {
    pushEvent("PONG");
  } else if (startsWith(line, "STATE LINK ")) {
    linked_ = line[11] == '1';
    if (!linked_) recording_ = false;
  } else if (startsWith(line, "STATE REC")) {
    if (!recording_) recStartMs_ = nowMs;
    recording_ = true;
    pendingUntil_ = 0;
  } else if (startsWith(line, "STATE IDLE")) {
    recording_ = false;
    pendingUntil_ = 0;
  } else if (startsWith(line, "STATE SCENE ")) {
    copyClamped(scene_, sizeof(scene_), line + 12);
  } else {
    ok = false;
  }
  if (ok) {
    lastHostMs_ = nowMs;
    if (line[0] == 'S') linked_ = true;  // any STATE line proves the link
    rebuildOled();
  }
  return ok;
}

ButtonResult ControllerCore::onButtonSample(Button b, bool pressed, uint32_t nowMs) {
  now_ = nowMs;
  ButtonResult res;
  if (b >= BTN_COUNT) return res;
  BtnState& st = buttons_[b];
  if (pressed != st.raw) {
    st.raw = pressed;
    st.changedMs = nowMs;
    return res;
  }
  if (st.raw != st.stable && nowMs - st.changedMs >= cfg_.debounceMs) {
    st.stable = st.raw;
    if (st.stable) {  // emit on the debounced press edge only
      pushEvent(kButtonNames[b]);
      pendingUntil_ = nowMs + cfg_.pendingMs;
      res.event = true;
      res.button = b;
    }
  }
  return res;
}

void ControllerCore::tick(uint32_t nowMs) {
  now_ = nowMs;
  if (linked_ && nowMs - lastHostMs_ > cfg_.linkTimeoutMs) {
    linked_ = false;
    recording_ = false;
    rebuildOled();
    return;
  }
  if (recording_) {
    const uint32_t sec = (nowMs - recStartMs_) / 1000;
    if (sec != lastElapsedSec_) { lastElapsedSec_ = sec; rebuildOled(); }
  }
}

bool ControllerCore::recLedOn() const {
  if (!linked_) return false;
  if (isPending(now_)) return ((now_ / 120) % 2) == 0;  // fast blink while waiting for OBS
  return recording_;
}

const char* ControllerCore::oledLine(uint8_t i) const {
  return i < 4 ? oled_[i] : "";
}

bool ControllerCore::popEvent(char* out, size_t cap) {
  if (evCount_ == 0) return false;
  copyClamped(out, cap, events_[evHead_]);
  evHead_ = (evHead_ + 1) % 8;
  --evCount_;
  return true;
}

void ControllerCore::formatElapsed(uint32_t nowMs, char* out, size_t cap) const {
  if (!recording_) { copyClamped(out, cap, "--:--"); return; }
  const uint32_t s = (nowMs >= recStartMs_ ? nowMs - recStartMs_ : 0) / 1000;
  if (s >= 3600) {
    std::snprintf(out, cap, "%u:%02u:%02u", s / 3600, (s / 60) % 60, s % 60);
  } else {
    std::snprintf(out, cap, "%02u:%02u", s / 60, s % 60);
  }
}

void ControllerCore::pushEvent(const char* s) {
  if (evCount_ >= 8) {  // drop the oldest so a stuck host cannot block the buttons
    evHead_ = (evHead_ + 1) % 8;
    --evCount_;
  }
  copyClamped(events_[(evHead_ + evCount_) % 8], sizeof(events_[0]), s);
  ++evCount_;
}

void ControllerCore::rebuildOled() {
  char elapsed[10];
  formatElapsed(now_, elapsed, sizeof(elapsed));
  std::snprintf(oled_[0], sizeof(oled_[0]), "%s %s", recording_ ? "REC" : "READY", elapsed);
  std::snprintf(oled_[1], sizeof(oled_[1]), "SCENE %s", scene_);
  copyClamped(oled_[2], sizeof(oled_[2]), linked_ ? "LINK OK" : "LINK LOST");
  copyClamped(oled_[3], sizeof(oled_[3]), "SUBQ SHOOT");
}

}  // namespace shoot
