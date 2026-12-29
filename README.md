# Smart chair MVP

Senses how you sit, compares it with your own reference, and reminds you. No camera, no motors.

## Run it

Open a terminal in the `app` folder and run:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open http://localhost:8000 in Chrome or Edge. It starts with simulated data. Settings, your reference and readings stay in your browser. The page's font comes from Google; without internet it uses a system font.

## Parts for the first chair

| Part | Qty | Why |
|---|---|---|
| ESP32 DevKit (original ESP32) | 1 | Reads the sensors, sends them over USB |
| Large square force pads (FSR 406 or similar) | 4 | Weight left/right and front/rear |
| 1 kΩ resistors | 4 | One per pad |
| VL53L0X distance sensor boards | 2 | Gap behind lower and upper back |
| Small 3.3 V active buzzer | 1 | Optional reminder without looking at a screen |

A vibration motor needs a transistor and a diode; never drive it straight from a pin.

## Wiring

| Sensor | ESP32 |
|---|---|
| Pads: front left, front right, rear left, rear right | GPIO 32, 33, 34, 35 |
| Each pad | 3.3V to pad, pad to GPIO, 1 kΩ from GPIO to GND |
| Both distance sensors: VIN, GND, SDA, SCL | 3.3V, GND, GPIO 21, GPIO 22 |
| Lower back XSHUT, upper back XSHUT | GPIO 26, 27 |
| Buzzer | GPIO 25 and GND |

- Put the pads under the seat cushion, not on top of it. If the app says a pad is maxed out, use a smaller resistor (470 Ω) or more foam.
- Set the distance sensors about 40 mm behind the surface your back touches, looking through an opening. They are unreliable closer than about 30 mm, and most fabrics and mesh would block or confuse them.
- Install "VL53L0X" by Pololu in the Arduino IDE, then upload `firmware/smart_chair/smart_chair.ino`.

## How it decides

1. Seat pads give left/right and front/rear balance. Distance sensors give the lower and upper back gaps.
2. Eight seconds of sitting well becomes your reference.
3. Lower gap only = slouching. Upper gap = leaning forward. Both gaps with weight forward = perched. Uneven sides = leaning.
4. Off reference for 3 minutes, or sitting for 30, sends a reminder. At most one every 10 minutes.

The limits in `app/engine.js` (`LIMITS`) are starting guesses. Record labelled data from real people and tune them. This is a comfort and habit tool; it does not measure the spine or diagnose anything.

## Files

- `app/engine.js` posture and reminder logic, no screen code
- `app/sim.js` simulated sitter
- `app/app.js`, `app/index.html` dashboard and USB connection
- `test/` run `node --test test/*.test.js`; `node test/ui.js` needs Playwright
