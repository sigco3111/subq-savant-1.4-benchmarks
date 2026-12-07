# USB OBS 촬영 컨트롤러

책상 위에 놓는 작은 USB 촬영 컨트롤러. 물리 버튼으로 OBS Studio의 녹화 시작/중지와 장면 전환을 제어하고,
OLED에 촬영 경과 시간·연결 상태·현재 장면을 표시하며, 표시등은 OBS의 실제 상태를 반영한다.

- 기판: Raspberry Pi Pico (RP2040, 무선 없음)
- 표시: SSD1306 OLED 128×64 (I2C 0x3C)
- 입력: 택트 버튼 4개 (REC · STOP · SCENE + · SCENE −)
- 연결: USB (Pico USB CDC ↔ 컴퓨터의 `host/bridge.py` ↔ obs-websocket v5 ↔ OBS Studio)

문서: [REQUIREMENTS](REQUIREMENTS.md) · [ARCHITECTURE](ARCHITECTURE.md) · [BOM](BOM.csv) ·
[WIRING](WIRING.md) · [VERIFICATION](VERIFICATION.md)

## 폴더 구조

```
controller/
  firmware/            Pico 펌웨어 (PlatformIO)
    src/controller_core.h/.cpp   플랫폼 독립 상태 머신
    src/main.ino                Pico 글루 (핀, OLED, 시리얼)
    test/test_core.cpp          호스트 단위 테스트
    platformio.ini              빌드 설정
  host/                컴퓨터 브리지 (Python 3)
    bridge.py                   시리얼 ↔ obs-websocket v5
    test_bridge.py              unittest
  enclosure/           파라메트릭 CAD + STL
    case.scad                   편집 가능한 원본 (OpenSCAD)
    generate_stl.py             STL 생성·기하 검사
    case_bottom.stl, case_top.stl
  preview/index.html   3D 프리뷰 (조립/분해, 버튼·OLED 동작) — 시뮬레이션
  wiring.svg           배선도
```

## 부품과 조립

부품 목록은 [BOM.csv](BOM.csv), 배선은 [WIRING.md](WIRING.md) 참조.

1. 케이스: `enclosure/case_bottom.stl`, `case_top.stl`을 3D 프린트한다.
2. Pico를 하판 스탠드오프에 올리고, OLED와 버튼·LED를 상판에 붙여 배선한다.
3. 상판을 M2 나사 4개로 닫는다.

## 플래시 (펌웨어)

PlatformIO가 설치된 환경에서:

```bash
cd controller/firmware
pio run                 # 빌드
pio run -t upload       # Pico를 BOOTSEL로 연결한 뒤 업로드
pio device monitor      # 115200 시리얼 로그
```

> 이 머신에는 PlatformIO 툴체인이 없어 타깃 빌드를 실행하지 못했다. 검증 범위는
> [VERIFICATION.md](VERIFICATION.md) 참조. 코어 로직은 PC에서 46개 검사를 통과했다.

## 실행 (브리지)

의존성: Python 3, `pyserial`, `websocket-client`.

```bash
pip install pyserial websocket-client
cd controller/host
python3 bridge.py --obs ws://127.0.0.1:4455 --password '<obs-websocket 비밀번호>'
#   --serial /dev/cu.usbmodem1101 로 포트를 직접 지정할 수도 있고,
#   생략하면 Raspberry Pi USB VID(0x2E8A)로 자동 탐색한다.
```

OBS: 도구 → WebSocket 서버 설정에서 서버를 켜고 비밀번호를 정한다 (OBS 28+ 기본 포트 4455).
인증정보는 파일에 저장하지 않는다. `OBS_WS_PASSWORD` 환경변수도 쓸 수 있다.

## 프리뷰

`controller/preview/index.html`을 브라우저에서 연다. 케이스 조립/분해, 기판 배치, 버튼과 OLED 동작을
14초 타임라인으로 보여준다. 슬라이더로 아무 시점을 볼 수 있다. **실제 하드웨어 시뮬레이션이며
기기 동작을 증명하지 않는다** (화면에 표시됨).

## 테스트

```bash
# 펌웨어 코어 (호스트)
cd controller/firmware && mkdir -p build
clang++ -std=c++17 -Wall -Wextra -Werror -Isrc -o build/test_core test/test_core.cpp src/controller_core.cpp
./build/test_core            # 46 checks, 0 failures

# 브리지
cd controller/host && python3 -m unittest -v test_bridge   # 15 tests OK

# 인클로저 STL 재생성
cd controller/enclosure && python3 generate_stl.py
```
