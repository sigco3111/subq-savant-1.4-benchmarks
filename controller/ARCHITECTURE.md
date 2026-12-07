# USB OBS 촬영 컨트롤러 · 아키텍처

## 시스템 구성

```
┌────────────────────────────┐   USB (CDC 시리얼, 115200)   ┌──────────────┐   obs-websocket v5   ┌─────────────┐
│ 컨트롤러 하드웨어            │ ──────────────────────────► │ bridge.py    │ ───────────────────► │ OBS Studio  │
│  Raspberry Pi Pico (RP2040)  │   줄 단위 ASCII 프로토콜     │ (컴퓨터)      │   JSON over WebSocket │ (컴퓨터)    │
│  · REC/STOP/장면 ± 버튼 4개   │ ◄────────────────────────── │              │ ◄─────────────────── │             │
│  · SSD1306 OLED 128×64       │                              └──────────────┘                      └─────────────┘
│  · REC·LINK LED 2개         │
└────────────────────────────┘
```

책임 분리가 핵심이다. Pico는 **버튼·LED·화면·디바운스·링크 타임아웃**만 담당하고,
OBS와의 통신·장면 목록·인증은 컴퓨터의 브리지가 담당한다. 덕분에 펌웨어의 상태 머신은
Arduino 헤더 없이 PC에서 단위 테스트할 수 있다.

## 직렬 프로토콜 (줄 단위 ASCII)

기기 → 호스트: `HELLO v1 USB-OBS-CONTROLLER` · `BTN REC` · `BTN STOP` · `BTN SCENE_NEXT` · `BTN SCENE_PREV` · `PONG`
호스트 → 기기: `STATE LINK 0|1` · `STATE REC` · `STATE IDLE` · `STATE SCENE <name>` · `PING`

- 기기는 `HELLO v1 USB-OBS-CONTROLLER`로 시작한다. 브리지는 포트를 Raspberry Pi USB VID(0x2E8A)로 자동 탐색한다.
- 재연결 시 브리지는 HELLO를 받으면 현재 상태 전체를 다시 보낸다.
- 2초마다 브리지가 `PING`을 보내고 기기는 `PONG`으로 답한다. 5초 동안 유효한 줄이 없으면
  기기는 스스로 `LINK LOST`를 표시한다 (OBS가 아니라 직렬 링크 기준).

## 펌웨어 (`firmware/`)

| 파일 | 역할 |
| --- | --- |
| `src/controller_core.h/.cpp` | 플랫폼 독립 상태 머신 (C++17, Arduino 헤더 없음) |
| `src/main.ino` | Pico 글루: 핀 설정, OLED 그리기, 시리얼 파싱, LED 출력 |
| `test/test_core.cpp` | 호스트에서 코어를 실행하는 46개 검사 (assert 기반, 외부 의존성 없음) |
| `platformio.ini` | 재현 가능한 빌드 설정 (`env:pico`, earlephilhower 아두이노 코어) |

코어 상태 머신:

- **디바운스** — 원시 샘플이 30ms 동안 유지될 때만 눌림 에지 이벤트를 큐에 넣는다.
- **이벤트 큐** — 8개 슬롯, 호스트가 늦게 읽어도 버튼 입력을 잃지 않는다.
- **링크 감시** — `lastHostMs_` 이후 5초가 지나면 `linked_ = false`.
- **표시** — `oledLine(0..3)`은 항상 NUL 종료 문자열. REC 줄은 경과 시간(`${mmss}`)을 포함.
- **LED** — 링크 LED는 링크가 있을 때만 켜지고, REC LED는 녹화 중이면 항상 켜지고
  OBS 확인을 기다리는 구간(1.5초)에는 깜빡인다 (`recLedOn()`).

## 호스트 브리지 (`host/bridge.py`)

| 클래스 | 책임 |
| --- | --- |
| `ObsSession` | obs-websocket v5 최소 클라이언트: Hello(0) → Identify(1, SHA-256 인증) → 요청(6)/응답(7), 이벤트(5) 디스패치 |
| `ObsCommands` | OBS 동작(녹화 토글/중지, 장면 이동) + 장면 목록·현재 장면 캐시, 웹소켓 접근은 `threading.Lock`으로 직렬화 |
| `Bridge` | 기기 줄 → OBS 명령, OBS 이벤트 → 기기 상태 `STATE ...`, 250ms 중복 명령 제거 |
| `LineReader` | 부분 줄을 보관하는 증분 줄 분리기 |

런타임은 스레드 2개다.

- `serial_loop`: 포트를 열고(지정하지 않으면 Raspberry Pi USB VID `0x2E8A`로 자동 탐색) 읽어서 `Bridge.on_device_line()`으로 전달. 포트가 죽으면 1초 후 재시도.
- `obs_loop`: 웹소켓 연결·재연결, `pump()`로 이벤트 수신, 2초마다 `PING` 전송.

인증정보는 파일에 저장하지 않는다. `--password` 인자 또는 `OBS_WS_PASSWORD` 환경변수만 사용한다.

## 상태 동기화

1. OBS에서 녹화가 시작되면 `RecordStateChanged` 이벤트가 온다.
2. 브리지가 `obs.recording`을 갱신하고 `STATE REC`(또는 `STATE IDLE`)를 기기에 보낸다.
3. 코어가 OLED `REC` 줄과 빨간 LED를 실제 상태에 맞춘다.
4. 버튼을 누르면 기기는 즉시 "대기" 표시(깜빡임)를 하고, OBS의 확인 이벤트가 오면 확정 표시로 바뀐다.
   OBS가 응답하지 않으면 깜빡임이 끝나고 이전 상태로 돌아간다.

같은 방식으로 `CurrentProgramSceneChanged` → `STATE SCENE <name>` → OLED 장면 줄이 갱신된다.

## 전원 예산

USB 버스 전원 5V → Pico 내부 3.3V 레귤레이터 → OLED·LED·버튼 풀업에 공급.

| 항목 | 전형 | 최대 | 근거 |
| --- | --- | --- | --- |
| RP2040 + 플래시 (133MHz, USB 동작) | 약 30 mA | 약 50 mA | RP2040 데이터시트의 동작 전류 범위 |
| SSD1306 OLED (전체 표시) | 약 12 mA | 약 20 mA | SSD1306 데이터시트 (표시 소비전류, 최대 I_SEG ~ 100µA×세그먼트 수 기준 모듈) |
| REC LED (3mm, 220Ω, 3.3V) | 약 6 mA | 약 10 mA | (3.3V − 2.0V) / 220Ω ≈ 6mA |
| LINK LED (3mm, 220Ω) | 약 6 mA | 약 10 mA | 위와 같음 |
| 버튼 풀업 (내부, 4개, 최악 전부 눌림) | 약 0.3 mA | 약 0.6 mA | 3.3V / 50kΩ × 4 |
| 합계 | 약 55 mA | 약 90 mA | |

- **USB 전류 요구**: 버스 전원, 기본 설정(bMaxPower 없이도)인 USB 2.0 100mA 예산 안에 들어간다.
  별도 전원 어댑터가 필요 없다. 외부 5V 기기는 Pico의 VBUS/VSYS로만 연결한다.
- 정확한 소비 전류는 실물에서 측정해야 한다 (`VERIFICATION.md`의 인수 테스트 AC-9).

## 인클로저 (`enclosure/`)

- `case.scad` — 편집 가능한 파라메트릭 CAD 원본 (OpenSCAD 문법).
- `generate_stl.py` — CAD 커널 없이 같은 치수로 STL을 생성하고 닫힌 셸·외향 노멀·부피를 검사한다.
- `case_bottom.stl`, `case_top.stl`은 `generate_stl.py`가 실제로 만든 결과물이다.
- 상판: OLED 창 24×12mm, 버튼 구멍 4개, 나사 구멍 4개. 하판: USB 컷아웃(뒷벽 12×8mm),
  리셋 컷아웃(오른쪽 벽), 나사 보스 4개, Pico 스탠드오프 4개.
- 한계: STL 생성기는 직사각형 프리미티브만 쓴다. 버튼 구멍과 나사 구멍은 정사각형 근사다.
  둥근 모서리(R3)는 `case.scad`에만 있고 STL은 직각이다. `VERIFICATION.md` 참조.

## 프리뷰 (`preview/index.html`)

three.js 한 파일(CDN importmap). 케이스 조립/분해, 기판·버튼·OLED 배치, 버튼 눌림과
OLED 표시를 14초 타임라인으로 보여준다. 슬라이더로 아무 시점을 볼 수 있고,
`window.__bench` 훅(parts / seek / stateAt / press / oledText)으로 자동 검사한다.
**실제 기기 시뮬레이션이며 하드웨어 동작을 증명하지 않는다** (화면에 명시).
