# 검증 기록 (Verification)

이 문서는 실제로 실행한 검증과 그 결과, 그리고 하드웨어가 없어서 할 수 없었던 검증을 구분한다.
여기에 적히지 않은 항목은 검증된 것으로 취급하지 않는다. 실물 제작·테스트는 하지 않았다.

## 검증한 것

| # | 항목 | 명령 | 결과 |
| --- | --- | --- | --- |
| V-1 | 펌웨어 코어 상태 머신 (호스트 PC) | `clang++ -std=c++17 -Wall -Wextra -Werror -Isrc -o build/test_core test/test_core.cpp src/controller_core.cpp && ./build/test_core` | **46 checks, 0 failures** (디바운스, 이벤트 큐, 링크 타임아웃, OLED 줄, REC 표시, 장면 이름) |
| V-2 | 호스트 브리지 프로토콜 로직 | `python3 -m unittest -v test_bridge` | **15 tests OK** (obs-websocket 인증 문자열, 장면 순환 wrap, 중복 명령 제거, 기기 줄 해석, 상태 푸시, 줄 분리기) |
| V-3 | 인클로저 STL 생성·기하 검사 | `python3 generate_stl.py` | `case_bottom.stl` 360 삼각형, 34,546.1 mm³, bbox [-52,-34,0]..[52,34,21.4] / `case_top.stl` 1,392 삼각형, 16,324.6 mm³, bbox [-52,-34,20.4]..[52,34,24.0]. 모든 프리미티브가 닫힌 셸(모든 에지가 정확히 두 삼각형에 공유)과 외향 노멀(양의 부피)을 통과 |
| V-4 | 3D 프리뷰 페이지 동작 | `node web-tests.mjs --only=controller-preview` | 6개 검사 통과: 페이지 오류 없음, `__bench` 훅 존재, 케이스 파트 수, 타임라인 시크, 시뮬레이션 표기, OLED 상호작용 |
| V-5 | 웹 과제 4종 (참고) | `node web-tests.mjs` | palace·hangang·intro·novel·controller-preview 검사 통과 (`web-checks.json`에 기록) |

빌드 산출물 `firmware/build/test_core`는 재생성 가능하므로 저장소에 넣지 않는다.

## 검증하지 못한 것

| 항목 | 이유 |
| --- | --- |
| Pico 타깃 펌웨어 빌드 | 이 머신에 PlatformIO/arduino-pico 툴체인이 없다. `platformio.ini`는 재현 가능한 설정일 뿐, 타깃 컴파일을 실행하지 않았다 |
| 실물 회로 동작 (버튼, LED, OLED) | 하드웨어 없음 |
| OBS Studio 실제 연동 | OBS와 obs-websocket 서버가 없다. 프로토콜 계층은 mock 웹소켓으로만 테스트했다 |
| USB 소비 전류 측정 | 전류계·실물 없음. `ARCHITECTURE.md`의 전원 예산은 부품 데이터시트의 전형값으로 계산한 추정치다 |
| 케이스 조립 공차·간섭 | 3D 프린트·실물 부품 없음. STL은 기하 검사만 통과했고 슬라이싱/출력은 하지 않았다 |
| 버튼 구멍 원형성 | STL 생성기가 직사각형 프리미티브만 써서 6.2mm 원형 구멍을 정사각형으로 근사했다 (`case.scad`에는 원형) |
| 둥근 모서리 | STL은 직각 상자 조합, `case.scad`의 R3 라운드는 STL에 반영되지 않았다 |
| OLED 모듈 정확한 치수 | 0.96인치 4핀 모듈은 구매처마다 기판 치수가 다르다. 27×27mm, 창 24×12mm는 가정이다 |
| Pico 스탠드오프 위치 | 마운팅 구멍 좌표는 가정값이다. 실제 기판에 맞추려면 출력 전에 치수를 확인해야 한다 |

## 실물 인수 테스트 목록 (아직 실행하지 않음)

| ID | 테스트 | 기대 결과 |
| --- | --- | --- |
| AC-1 | USB 연결 | 브리지 로그에 `serial connected`가 뜨고 기기에서 `HELLO v1 ...`이 보인다 |
| AC-2 | OLED 표시 | 4줄: `READY/REC`, 장면, `LINK OK`, 상태 |
| AC-3 | REC 버튼 | OBS 녹화 시작, REC LED 점등(대기 중 깜빡임 후 고정), OLED 경과 시간 증가 |
| AC-4 | REC 재입력 | OBS 녹화 중지, LED 소등, OLED `READY` |
| AC-5 | STOP 버튼 | 녹화 중이면 중지, 아니면 아무 변화 없음 |
| AC-6 | 장면 ± 버튼 | OBS 장면이 순환(wrap)하고 OLED 장면 이름이 갱신 |
| AC-7 | 링크 끊김 | 브리지를 끄면 5초 후 `LINK LOST`, LINK LED 소등 |
| AC-8 | 재연결 | 브리지를 다시 켜면 상태가 복원되고 OLED가 갱신 |
| AC-9 | 소비 전류 | USB 전류계로 전체 소비 ≤ 100mA 확인 (예산 예상 약 55mA) |
| AC-10 | 디바운스 | 버튼을 빠르게 여러 번 눌러도 한 번만 반응 |
| AC-11 | 중복 명령 | 250ms 안의 중복 `BTN REC`는 무시됨 |
| AC-12 | 케이스 조립 | 나사 4개 체결, 상판 리핑 없음, USB 케이블이 컷아웃에 맞음 |

## 재현 방법

```bash
# 펌웨어 코어 (호스트)
cd controller/firmware
mkdir -p build
clang++ -std=c++17 -Wall -Wextra -Werror -Isrc -o build/test_core test/test_core.cpp src/controller_core.cpp
./build/test_core

# 호스트 브리지
cd controller/host
python3 -m unittest -v test_bridge

# 인클로저
cd controller/enclosure
python3 generate_stl.py
```
