# Configure 도식 화면 기준 상하 이동 설계

- 작성: Architect 초안(dispatch `97bd7225`), Orchestrator 저장
- 상태: 사용자 승인(2026-12-06, Q1 = A)
- 깊이: Planned(공용 `menu` 계약 변경 + setup 적용, 검증 경로 여러 개)
- 위험도: 낮음–중간(화면 이동만 바꿈, 저장 형식 변경 없음, 공용 메뉴 계약 변경)
- 대체 관계: 이전 설계 `2026-12-05-configure-diagram-tiers-design.md` §6의 ↑/↓ 항목과 J1(선형 유지)을 대체합니다. ←/→ 규칙(J2, J3)과 나머지 항목은 그대로입니다.

## 1. 목적

지금 Configure 도식의 ↑/↓는 예전 목록 순서를 따릅니다. 그래서 Scouter에서 ↓를 누르면 위층 Architect로 올라가고, Planner에서 ↓를 누르면 Implementer로 건너뜁니다. 사용자가 고른 "화면 기준 상하좌우"에 맞춰 ↑/↓는 층 사이를, ←/→는 층 안을 움직이게 바꿉니다. 층을 바꿀 때는 가로 위치가 가장 가까운 카드로 갑니다.

## 2. 카드 가로 중심 (Large, Medium 공통)

카드는 `left..left+bw-1`칸을 차지하고 중심은 `left+(bw-1)/2`입니다. 기준 `bw`=24에서 Large와 Medium의 열 배치는 같습니다.

| 층 | 카드(index) | left | 중심 |
|---|---|---|---|
| 위 | Architect(1) / Planner(2) | 13 / 39 | 24.5 / 50.5 |
| 가운데 | Scouter(0) (✦ Orchestrator는 선택할 수 없음) | 0 | 11.5 |
| 아래 | Implementer(3) / Tester(4) / Reviewer(5) | 0 / 26 / 52 | 11.5 / 37.5 / 63.5 |

- Scouter에서 위층까지 거리는 Architect 13, Planner 39라 Architect로 갑니다.
- Scouter에서 아래층까지 거리는 Implementer 0, Tester 26, Reviewer 52라 Implementer로 갑니다.
- 가운데 층에는 Scouter만 있으므로 위층이나 아래층의 모든 카드는 Scouter로 층을 옮깁니다.
- `bw`가 달라져도 결과는 같습니다. Scouter와 Implementer의 중심은 항상 같고, Architect는 `o=floor((bw+2)/2)`만큼 떨어져 Planner보다 항상 가깝습니다.
- 동점이면 왼쪽 카드가 이깁니다(지금 배치에서는 생기지 않음).
- 설정 행의 선택 표시는 0열에서 시작하므로 Hosts에서 ↑는 Implementer, Back에서 ↓(순환)는 Architect입니다.

## 3. ↑/↓ 이웃 표 (Large, Medium)

| 현재 행 | ↑ | ↓ |
|---|---|---|
| Architect(1) | Back(11), 순환 | Scouter(0) |
| Planner(2) | Back(11), 순환 | Scouter(0) |
| Scouter(0) | Architect(1) | Implementer(3) |
| Implementer(3) | Scouter(0) | Hosts(6) |
| Tester(4) | Scouter(0) | Hosts(6) |
| Reviewer(5) | Scouter(0) | Hosts(6) |
| Hosts(6) | Implementer(3) | Run mode(7) |
| Run mode(7) … Apply(10) | 바로 위 행 | 바로 아래 행 |
| Back(11) | Apply(10) | Architect(1), 순환 |

- Planner에서 ↓, Tester와 Reviewer에서 ↑는 모두 Scouter로 갑니다("한 번에 한 층" 규칙).
- Hosts에서 ↑는 항상 Implementer입니다(사용자 결정 Q1 = A). 마지막 아래층 카드를 기억하지 않습니다.
- ←/→는 바꾸지 않습니다. 층 안 이웃으로 움직이고, 양 끝과 Scouter에서는 움직이지 않으며, 순환하지 않습니다.

## 4. Compact와 guard

- compact는 역할을 index 순서로 한 줄씩 나열하므로 지금의 선형 ↑/↓를 그대로 씁니다.
- guard는 도식도 선택도 없으므로 선형을 그대로 씁니다.
- ←/→ 층 이동은 지금처럼 모든 형태에 적용합니다(J3 유지).

## 5. 안내 문구

바뀌지 않습니다. 역할 행은 `↑/↓ Select · ←/→ Move · Enter Continue · Esc Home`, 설정 행은 `↑/↓ Select · ←/→ Change · Enter Continue · Esc Home`입니다.

## 6. `menu` 계약 변경 (`lib/tui/interface.mjs`)

- 새 선택 옵션 `onVertical({direction:'up'|'down',selected,...viewport})`를 추가합니다.
  - 반환값이 `0 ≤ n < actions.length`인 정수이면 `selected = n`입니다.
  - 그 밖의 값(`undefined` 포함)이면 지금의 선형 순환 이동을 합니다.
  - `onHorizontal`은 `undefined`면 선택을 유지하지만 `onVertical`은 `undefined`면 기본 이동을 합니다. 이 차이를 계약에 적습니다.
- `onVertical`을 넘기지 않는 호출자(custom-preset, watch 등)는 동작이 바뀌지 않습니다. `navigationHint`, `pulse` 계산, `onHorizontal`도 바뀌지 않습니다.

## 7. setup.mjs 변경

- 역할 행 이웃 표 `roleVertical`(§3의 역할 6행)을 상수로 둡니다.
- `onVertical`은 마지막으로 그린 도식 형태가 Large나 Medium일 때만 역할 행이면 표의 값, Hosts에서 ↑이면 3, Back에서 ↓이면 1을 돌려주고, 그 밖에는 `undefined`를 돌려줍니다. compact나 guard이면 항상 `undefined`입니다.
- 도식 형태는 `renderBody`가 그릴 때 클로저 변수에 기록합니다. `menu`는 키를 받기 전에 항상 먼저 그리므로 기록된 값이 현재 형태와 같습니다. 리사이즈가 재렌더를 일으키는지는 Planner가 확인합니다.

## 8. 수락 기준

1. Large와 Medium에서 역할 6행의 ↑/↓가 §3 표와 같습니다.
2. Large와 Medium에서 Implementer, Tester, Reviewer 어디서든 ↓는 Hosts로, Hosts에서 ↑는 Implementer로 갑니다.
3. Large와 Medium에서 Architect와 Planner의 ↑는 Back, Back의 ↓는 Architect입니다. Hosts부터 Back까지 설정 행 사이의 ↑/↓는 선형입니다.
4. compact(예: 40x16)와 guard의 ↑/↓는 지금과 같은 선형 순환입니다.
5. ←/→ 동작과 두 hint 문구는 바뀌지 않습니다.
6. `menu`의 `onVertical` 계약: 범위 안 정수면 그 행으로 이동하고, `undefined`·범위 밖·정수가 아닌 값이면 선형 이동하며, `onVertical`이 없으면 지금과 같습니다. custom-preset pager와 다른 `menu` 호출자의 동작은 바뀌지 않습니다.
7. PTY(120x40, Large) 실제 키: Configure 진입 시 `┏━ > Scouter`에서 시작해 ↑ → `┏━ > Architect`, ↓ → `┏━ > Scouter`, ↓ → `┏━ > Implementer`, → → `┏━ > Tester`, ↑ → `┏━ > Scouter`, ↓ → `┏━ > Implementer`, ↓ → `> Hosts`, ↑ → `┏━ > Implementer`.
8. 기존 PTY와 단위 테스트가 새 이동 경로에 맞춰 수정된 상태로 모두 통과합니다.

## 9. 영향 파일

| 파일 | 변경 | 내용 |
|---|---|---|
| `lib/tui/interface.mjs` | 변경 | `onVertical` 옵션(§6) |
| `lib/tui/setup.mjs` | 변경 | `roleVertical`, `onVertical`, 형태 기록(§7) |
| `tests/node/tui-setup.test.mjs` | 변경 | 80x24 Medium에서 down/up 경로 테스트(약 497행)를 새 경로로 바꾸고, §3 표와 compact 선형 테스트를 추가. compact 단언(513·628·640행 부근)은 유지 예상 |
| `tests/node/tui-app-pty.test.mjs` | 변경 | `moves(n)`로 설정 행까지 가는 경로(32, 56, 65, 103, 126, 147행 부근), 122·131행 단언 수정, 기준 7 테스트 추가 |
| `menu` 계약 테스트 파일(`tests/node/tui-app.test.mjs` 예상) | 변경 | 기준 6 |
| `MANIFEST.sha256` | 변경 | lib 변경에 따라 기존 명령으로 재생성 |
| `lib/tui/diagram.mjs`, `render.mjs`, `custom-preset.mjs` | 변경 없음 | |

## 10. 위험

- PTY 테스트 상당수가 down 횟수로 설정 행에 갑니다. 영향받는 테스트를 모두 찾아야 합니다.
- Reviewer에서 ↑를 누르면 왼쪽 끝 Scouter로 크게 이동합니다. 규칙대로 동작한 결과입니다(D2).
- 형태 기록은 마지막 렌더 시점 값입니다.

## 11. 결정 기록

| ID | 결정 | 근거 |
|---|---|---|
| D1 | 화면 기준 상하좌우 | 사용자 선택 |
| D2 | 엄격하게 한 층씩 이동(가운데 층 건너뛰기 기각) | 건너뛰면 Tester 위쪽에서 Architect·Planner가 동점이 되고, 사용자가 말한 "층 사이 이동"과 다름 |
| D3 | 위층에서 ↑는 Back으로 순환 | ARC의 모든 menu가 순환하고, 예전 Scouter↑도 Back |
| D4 | compact·guard는 선형 유지 | 목록 순서가 곧 화면 순서 |
| Q1 | Hosts ↑ → 항상 Implementer | 사용자 결정(A) |
