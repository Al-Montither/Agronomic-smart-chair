// Smart chair sensor board. Reads 4 seat pads + 2 back distance sensors, 10 times a second,
// and prints them over USB. All posture logic lives in the app.
//
// Board:   ESP32 DevKit (original ESP32)
// Library: "VL53L0X" by Pololu (Arduino Library Manager)
// Output:  P,ms,frontLeft,frontRight,rearLeft,rearRight,lowerMm,upperMm   (-1 mm = sensor fault)
// Input:   B  -> short buzz
#include <Wire.h>
#include <VL53L0X.h>

// Each pad: 3.3V -- pad -- PIN -- 1k resistor -- GND
const int PADS[4]   = {32, 33, 34, 35};   // front left, front right, rear left, rear right
const int XSHUT[2]  = {26, 27};           // lower back, upper back
const int BUZZER    = 25;                 // through a transistor if it is a motor
const unsigned long PERIOD = 100, BUZZ_MS = 400;

VL53L0X back[2];
bool backOk[2] = {false, false};
unsigned long nextRead = 0, buzzStart = 0;
bool buzzing = false;

// Both distance sensors power up at the same address, so wake them one at a time and rename them.
void startBack() {
  for (int i = 0; i < 2; i++) { pinMode(XSHUT[i], OUTPUT); digitalWrite(XSHUT[i], LOW); }
  delay(10);
  for (int i = 0; i < 2; i++) {
    pinMode(XSHUT[i], INPUT);             // let the sensor board pull it up to its own voltage
    delay(10);
    back[i].setTimeout(80);
    backOk[i] = back[i].init();
    if (backOk[i]) { back[i].setAddress(0x30 + i); back[i].startContinuous(); }
    else { pinMode(XSHUT[i], OUTPUT); digitalWrite(XSHUT[i], LOW); }  // keep it off the bus
  }
}

int readPad(int pin) {
  long mv = 0;
  for (int i = 0; i < 8; i++) mv += analogReadMilliVolts(pin);
  return constrain((int)(mv / 8 * 4095 / 3300), 0, 4095);
}

int readBack(int i) {
  if (!backOk[i]) return -1;
  int mm = back[i].readRangeContinuousMillimeters();
  if (back[i].timeoutOccurred()) return -1;
  return mm;                              // about 8190 when nothing is in range
}

void setup() {
  Serial.begin(115200);
  pinMode(BUZZER, OUTPUT); digitalWrite(BUZZER, LOW);
  Wire.begin(21, 22);
  startBack();
}

void loop() {
  unsigned long now = millis();
  while (Serial.available()) if (Serial.read() == 'B') { buzzing = true; buzzStart = now; digitalWrite(BUZZER, HIGH); }
  if (buzzing && now - buzzStart >= BUZZ_MS) { buzzing = false; digitalWrite(BUZZER, LOW); }

  if ((long)(now - nextRead) < 0) return;
  nextRead = now + PERIOD;
  int p[4]; for (int i = 0; i < 4; i++) p[i] = readPad(PADS[i]);
  int lower = readBack(0), upper = readBack(1);
  Serial.printf("P,%lu,%d,%d,%d,%d,%d,%d\n", now, p[0], p[1], p[2], p[3], lower, upper);
}
