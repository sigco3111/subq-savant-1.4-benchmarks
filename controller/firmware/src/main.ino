// main.ino - Raspberry Pi Pico glue for the USB OBS shoot controller.
// All decisions live in controller_core.cpp (unit tested on a PC, see ../test).
// Build: platformio run   (see platformio.ini)   Flash: platformio run -t upload
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Arduino.h>
#include <Wire.h>

#include "controller_core.h"

namespace {
constexpr uint8_t kPinBtnRec = 14;
constexpr uint8_t kPinBtnStop = 15;
constexpr uint8_t kPinBtnNext = 16;
constexpr uint8_t kPinBtnPrev = 17;
constexpr uint8_t kPinLedRec = 11;
constexpr uint8_t kPinLedLink = 12;
constexpr uint8_t kPinI2cSda = 4;
constexpr uint8_t kPinI2cScl = 5;
constexpr uint8_t kOledAddr = 0x3C;
constexpr uint32_t kSerialBaud = 115200;

const shoot::Button kButtons[] = {shoot::BTN_REC, shoot::BTN_STOP, shoot::BTN_SCENE_NEXT, shoot::BTN_SCENE_PREV};
const uint8_t kButtonPins[] = {kPinBtnRec, kPinBtnStop, kPinBtnNext, kPinBtnPrev};

Adafruit_SSD1306 display(128, 64, &Wire, -1);
shoot::ControllerCore core;
char lineBuf[40];
uint8_t lineLen = 0;
uint32_t lastDraw = 0;
char lastLines[4][24] = {{0}};

void drawOled() {
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  char elapsed[10];
  core.formatElapsed(millis(), elapsed, sizeof(elapsed));
  display.setCursor(0, 0);
  display.printf("%s %s", core.isRecording() ? "REC" : "READY", elapsed);
  display.setCursor(0, 16);
  display.print(core.oledLine(1));
  display.setCursor(0, 32);
  display.print(core.oledLine(2));
  display.setCursor(0, 48);
  display.print(core.oledLine(3));
  display.display();
}

void applyOutputs() {
  digitalWrite(kPinLedRec, core.recLedOn() ? HIGH : LOW);
  digitalWrite(kPinLedLink, core.linkLedOn() ? HIGH : LOW);
  bool changed = false;
  for (int i = 0; i < 4; ++i) {
    if (strcmp(lastLines[i], core.oledLine(i)) != 0) changed = true;
  }
  if (changed || millis() - lastDraw > 250) {
    for (int i = 0; i < 4; ++i) strncpy(lastLines[i], core.oledLine(i), sizeof(lastLines[i]) - 1);
    lastDraw = millis();
    drawOled();
  }
}
}  // namespace

void setup() {
  pinMode(kPinLedRec, OUTPUT);
  pinMode(kPinLedLink, OUTPUT);
  for (uint8_t pin : kButtonPins) pinMode(pin, INPUT_PULLUP);
  Serial.begin(kSerialBaud);  // USB CDC
  Wire.setSDA(kPinI2cSda);
  Wire.setSCL(kPinI2cScl);
  Wire.begin();
  if (!display.begin(SSD1306_SWITCHCAPVCC, kOledAddr)) {
    // Without a display the controller still works: the LEDs carry the state.
    Serial.println("OLED FAIL");
  }
  display.clearDisplay();
  display.display();
  core.begin(millis());
  Serial.println("HELLO v1 USB-OBS-CONTROLLER");
}

void loop() {
  const uint32_t now = millis();

  for (uint8_t i = 0; i < 4; ++i) {
    // Active low: pressed == LOW.
    core.onButtonSample(kButtons[i], digitalRead(kButtonPins[i]) == LOW, now);
  }

  while (Serial.available() > 0) {
    const char ch = static_cast<char>(Serial.read());
    if (ch == '\n' || ch == '\r') {
      if (lineLen > 0) {
        lineBuf[lineLen] = '\0';
        core.onHostLine(lineBuf, now);
        lineLen = 0;
      }
    } else if (lineLen + 1 < sizeof(lineBuf)) {
      lineBuf[lineLen++] = ch;
    }
  }

  core.tick(now);

  char event[24];
  while (core.popEvent(event, sizeof(event))) {
    Serial.println(event);
  }

  applyOutputs();
  delay(2);
}
