# 배선표 (Wiring)

![배선도](wiring.svg)

- **MCU**: Raspberry Pi Pico (RP2040, 무선 없음). GPIO 번호는 Pico의 `GPn` 실크 표기, `pin`은 물리 핀 번호다.
- **OLED**: SSD1306 128×64, I2C 주소 `0x3C`, 3.3V 전원.
- **버튼**: 내부 풀업 사용 (`INPUT_PULLUP`), 눌리면 GND로 당겨진다 (액티브 로우). 외부 저항 없음.
- **LED**: 3.3V → 220Ω → LED 애노드, 캐소드 → GND.

## 연결 표

| Pico GPIO | 물리 핀 | 펌웨어 상수 | 연결 대상 | 방향 |
| --- | --- | --- | --- | --- |
| GP4 | 6 | `kPinI2cSda` | OLED SDA | I2C 데이터 |
| GP5 | 7 | `kPinI2cScl` | OLED SCL | I2C 클럭 |
| GP11 | 15 | `kPinLedRec` | R1(220Ω) → REC LED(적) → GND | 디지털 출력 |
| GP12 | 16 | `kPinLedLink` | R2(220Ω) → LINK LED(녹) → GND | 디지털 출력 |
| GP14 | 19 | `kPinBtnRec` | REC 택트 → GND | 디지털 입력 (풀업) |
| GP15 | 20 | `kPinBtnStop` | STOP 택트 → GND | 디지털 입력 (풀업) |
| GP16 | 21 | `kPinBtnNext` | SCENE + 택트 → GND | 디지털 입력 (풀업) |
| GP17 | 22 | `kPinBtnPrev` | SCENE − 택트 → GND | 디지털 입력 (풀업) |
| 3V3(OUT) | 36 | — | OLED VCC | 3.3V 전원 |
| GND | 38 (그 외 3, 8, 13, 18, 23, 28, 33) | — | OLED GND, 버튼 공통, LED 캐소드 | 그라운드 |

## 전원

| 레일 | 출처 | 소비 |
| --- | --- | --- |
| 5V (VBUS) | USB 케이블 | Pico 내부 레귤레이터 입력 |
| 3.3V | Pico 3V3(OUT) | OLED 약 12mA, LED 2개 약 12mA, 버튼 풀업 약 0.3mA |
| GND | Pico GND | 공통 |

USB 호스트는 5V/최대 100mA(기본 예산)를 공급한다. 전체 소비는 약 55mA 전형, 약 90mA 최악으로
예산 안에 들어간다 (상세 근거: `ARCHITECTURE.md`의 전원 예산). 배터리·무선·외부 전원은 없다.

## 조립 순서

1. Pico를 케이스 하판 스탠드오프에 올리고, OLED 모듈을 상판 창 아래에 붙인다.
2. 버튼 4개를 상판 구멍에 끼우고 각 버튼 한 다리를 GP14–GP17, 다른 다리를 공통 GND에 배선한다.
3. OLED: VCC→3V3(36), GND→GND(38), SDA→GP4(6), SCL→GP5(7).
4. LED 2개를 220Ω 저항과 함께 GP11/GP12와 GND 사이에 배선한다 (긴 다리 = 애노드 = 저항 쪽).
5. 상판을 M2 나사 4개로 닫기 전에, USB 케이블이 뒷벽 컷아웃과 맞는지 확인한다.
6. 전원을 넣기 전에 멀티미터로 3V3–GND 단락이 없는지 확인한다.

> 이 문서의 그림은 가독성용 배선도이며 전기 CAD 파일이 아니다. 핀 번호는 Pico 데이터시트의 핀아웃을 따른다.
