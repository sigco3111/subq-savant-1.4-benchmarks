# USB OBS 촬영 컨트롤러 · 요구사항

책상 위에 놓는 작은 USB 촬영 컨트롤러. 물리 버튼으로 OBS Studio의 녹화 시작/중지, 장면 전환을 제어하고,
작은 OLED에 촬영 경과 시간과 연결 상태를 표시한다. 표시등은 "버튼이 눌렸다"가 아니라 OBS의 실제 상태를 반영한다.

## 기능 요구사항

| ID | 요구사항 | 구현 | 검증 상태 |
| --- | --- | --- | --- |
| FR-1 | 녹화 시작/중지 버튼 (REC 버튼은 토글) | `firmware/src/controller_core.cpp`, `host/bridge.py` (`ToggleRecord`) | 코어 단위 테스트·브리지 단위 테스트 통과, OBS 실연동 미검증 |
| FR-2 | 녹화 중 빨간 표시등 — OBS의 실제 녹화 상태를 반영 | OBS `RecordStateChanged` 이벤트 → `STATE REC/IDLE` → LED | 단위 테스트 통과, 실물 미검증 |
| FR-3 | 작은 화면에 촬영 경과 시간·연결 상태·현재 장면 표시 | SSD1306 128×64, `oledLine()` 4줄 | 코어 테스트 46개 통과, OLED 실물 미검증 |
| FR-4 | 장면 전환 버튼 (다음/이전) | `BTN SCENE_NEXT/PREV` → `SetCurrentProgramScene` | 단위 테스트 통과(wrap-around 포함), 실연동 미검증 |
| FR-5 | USB 연결 기본, OBS 제어는 현실적인 방식 | Pico USB CDC ↔ `bridge.py` ↔ obs-websocket v5 | 프로토콜 계층 단위 테스트, 실연동 미검증 |
| FR-6 | 통신이 끊기면 상태를 명시 | 5초 무응답 시 `LINK LOST` OLED 표시 + 링크 LED 소등 | 코어 단위 테스트 통과 |
| FR-7 | 버튼 디바운스 | 30ms 안정화 (`CoreConfig.debounceMs`) | 단위 테스트 통과 |
| FR-8 | 중복 명령 제거 | 호스트 250ms 디듀프 윈도(`DEDUPE_WINDOW_S`) | 단위 테스트 통과 |
| FR-9 | 연결·재연결 처리 | 시리얼/웹소켓 각각 재시도 루프, 재연결 시 상태 푸시 | 단위 테스트(상태 푸시) 통과, 실연동 미검증 |
| FR-10 | OBS 녹화 상태 동기화 | `push_state()`: LINK/REC/IDLE/SCENE | 단위 테스트 통과 |
| FR-11 | 컴퓨터 쪽 브리지 앱 | `host/bridge.py` (Python 3) | 15개 unittest 통과 |
| FR-12 | 인증정보를 파일에 넣지 않음 | `--password` 인자 또는 `OBS_WS_PASSWORD` 환경변수만 사용 | 코드 확인 |

## 비기능 요구사항

| ID | 요구사항 | 내용 |
| --- | --- | --- |
| NR-1 | USB 저전압 기기 | USB 버스 전원(5V)만 사용, 기기 전체 소비 전류는 USB 2.0 기본 예산 100mA 이내로 설계 (근거: `ARCHITECTURE.md`의 전원 예산) |
| NR-2 | 무선·배터리·상용전원 회로 제외 | 무선 모듈 없음(Pico 비-W), 배터리 없음, AC 어댑터 없음 |
| NR-3 | 조립 가능한 프로토타입 | 기성 모듈만 사용, 납땜 외 제조 없음 |
| NR-4 | 정확한 변형 고정 | Raspberry Pi Pico (RP2040, 무선 없음) + SSD1306 128×64 I2C 0.96인치 모듈(주소 0x3C) |
| NR-5 | 하드웨어 없이 확인 가능한 것과 불가능한 것 구분 | `VERIFICATION.md` |
| NR-6 | 미리보기는 시뮬레이션임을 명시 | `preview/index.html` 상단에 "시뮬레이션 · SIMULATION" 표시 |

## 범위 밖

- 무선 연결, 배터리, 상용전원 회로
- PCB 설계·제조 (브레드보드/점퍼 배선 프로토타입이면 충분)
- OBS 플러그인 설치 없이 동작해야 함 (obs-websocket v5는 OBS 28+에 내장)
- 구매·발주·배포·커밋은 하지 않는다

## 치수 가정 (제조사 문서 근거)

| 대상 | 값 | 근거 |
| --- | --- | --- |
| Pico 기판 | 51 × 21 mm, 두께 약 1.6 mm | Raspberry Pi Pico 데이터시트 |
| OLED 모듈 | 27 × 27 mm PCB, 표시 영역 24 × 12 mm (128×64, 픽셀 0.15 mm 피치 가정) | 일반 SSD1306 0.96" 모듈, 정확한 모듈 기판 치수는 구매처마다 다를 수 있음 |
| 택트 버튼 | 6 × 6 mm, 높이 5 mm | 일반 6mm 택트 스위치 |
| 케이스 외형 | 104 × 68 × 24 mm | 설계값 (`enclosure/case.scad`, `generate_stl.py`와 동일) |
| M2 자기탭 나사 | 보스 6 mm, 파일럿 구멍 2.2 mm | 설계값 |
