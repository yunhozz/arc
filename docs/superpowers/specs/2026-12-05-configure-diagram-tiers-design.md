# Configure 도식 3층 배치 설계

- 날짜: 2026-12-05
- 단계: Planned (짧은 설계, 사용자 승인됨: "승인, 별도 워크트리")
- 소스: `/Users/yunho/Desktop/project/arc`, `master`, HEAD `b29a37cc`
- 실행 대상: 새 관리 워크트리(브랜치 `feat/configure-diagram-tiers`, 경로 `.claude/worktrees/configure-diagram-tiers`). 준비는 Orchestrator가 맡습니다.
- 위험도: 낮음(표시와 탐색만 바꿈, 데이터·설정 저장 형식 변경 없음)

## 1. 목적과 배경

TUI `Configure` 화면의 역할 도식은 지금 위 3장(Scouter, Architect, Planner), 가운데 `✦ Orchestrator` 버스, 아래 3장(Implementer, Tester, Reviewer)으로 된 단순한 3x2 배치입니다. 사용자는 이 배치가 ARC 하네스의 동작을 드러내지 못한다고 보고, 동작을 최대한 반영한 배치를 요청했습니다.

도식이 반영할 ARC 동작은 다음과 같습니다.

- Orchestrator가 허브입니다. 모든 배정, 보고, 수락이 Orchestrator를 거치고, 전문 역할은 다른 역할에게 위임하지 않습니다.
- Scouter는 Orchestrator를 돕는 읽기 전용 조사 보조 경로입니다.
- 설계 단계: Architect(설계/spec) → Planner(plan)
- 실행 단계: Implementer(구현) → Tester(검증, 지적은 Implementer로 되돌아감) → Reviewer(최종 독립 검토) → Orchestrator 수락
- plan 승인 같은 단계 전환은 Orchestrator에서 일어납니다.

## 2. 접근 방식과 결정 이력

| 회차 | 제시안 | 사용자 결정 | 이유와 결과 |
|---|---|---|---|
| 1 | A 허브 링 배치 / B 현재 배치 + 흐름 화살표 / C 3층 계층 | C 방향 선택, ←/→ 이동 추가 요청 | C가 역할군 사이 흐름을 가장 잘 드러냄. A는 모양이 낯설고, B는 겉보기가 여전히 3x2 |
| 2 | C-1 납작 카드 3층(11줄) / C-2 상단 지휘선(10줄) | "TUI에 80x24 제한이 있나? 있으면 없애고 다시 설계" | 확인 결과 전역 80x24 제한은 없음(실제 터미널 크기 사용, 하한은 40x16 guard와 compact 전환뿐). 80x24에 맞추려고 C를 깎지 않고, 크기별 단계 설계로 전환 |
| 3 | 크기별 3층(위 허브: Orchestrator + Scouter, 가운데 설계층, 아래 실행층), 흐름 라벨, 범례 | "Orchestrator를 중간에 놓으면?" | 가운데 허브가 "설계 결과가 허브로 돌아오고, plan 승인 후 허브가 실행을 배정한다"는 동작을 더 정확히 보여 줌 |
| 4 | 가운데 허브(Scouter는 허브 옆), `assign · accept` 문구 | "Orchestrator가 위로 치우쳐 보임, `assign · accept` 삭제" | 위아래 연결 간격을 같게(k=2) 맞추고 문구 삭제 |
| 5 | 연결선 라벨을 `plan approved`/`execute`에서 역할별 한 단어로 교체 | "역할을 표시하면 너무 복잡해 보임, 다 빼줘" | 연결선 라벨을 모두 삭제. drop 열을 위층 joint의 가운데(=Tester joint 열)로 옮겨 대칭으로 다듬음 |
| 최종 | 라벨 없는 가운데 허브 3층(이 문서) | 승인 | — |

버린 대안과 이유:

- A(링): 역할 위치가 많이 바뀌고, 역할군 구분이 약합니다.
- B: 3x2라는 겉모습이 그대로라 요청의 핵심을 풀지 못합니다.
- 위 허브 배치: 허브가 단계 사이 전환점이라는 점이 드러나지 않습니다.
- 흐름/역할 라벨: 도식이 복잡해 보입니다.
- 원래 C(4줄 카드, 13줄): 80x24에서 도식을 보여 줄 수 없습니다. 보통 크기 화면을 위한 납작 카드 형태로 보완했습니다.

## 3. 최종 배치

픽스처 역할 값(아래 표)으로 그린 기준 목업입니다. 선택된 카드는 없고, 모든 문자는 `cellWidth` 기준 폭 1입니다.

| 역할 | platform | model | effort |
|---|---|---|---|
| Scouter | `codex` | `gpt-5.5` | `low` |
| Architect | `codex` | `gpt-6.2-sol` | `high` |
| Planner | `claude` | `opus` | `high` |
| Implementer | `codex` | `gpt-6.2-sol` | `medium` |
| Tester | `codex` | `gpt-6.2-sol` | `medium` |
| Reviewer | `claude` | `opus` | `high` |

### 3.1 Large (80x28, `footerRows`=8 기준, 15줄)

```
             ╭─ Architect ──────────╮  ╭─ Planner ────────────╮
             │ Codex                │─→│ Claude               │
             │ gpt-6.2-sol · high   │  │ opus · high          │
             ╰───────────────────┬──╯  ╰───────────────────┬──╯
╭─ Scouter ────────────╮         ╰────────────┬────────────╯
│ Codex                │                      │
│ gpt-5.5 · low        ├┄┄┄┄┄┄┄┄┄┄┄┄┄┄ ✦ Orchestrator
╰──────────────────────╯                      │
                    ╭─────────────────────────┼─────────────────────────╮
╭─ Implementer ─────┴──╮  ╭─ Tester ──────────┴──╮  ╭─ Reviewer ────────┴──╮
│ Codex                │─→│ Codex                │─→│ Claude               │
│ gpt-6.2-sol · medium │←─│ gpt-6.2-sol · medium │  │ opus · high          │
╰──────────────────────╯  ╰──────────────────────╯  ╰──────────────────────╯

→ next stage  ← fix loop  ┄ research  ✦ all handoffs via Orchestrator
```

### 3.2 Medium (80x24, `footerRows`=8 기준, 11줄)

```
             ╭─ Architect ──────────╮  ╭─ Planner ────────────╮
             │ gpt-6.2-sol · high   │─→│ opus · high          │
             ╰─ Codex ───────────┬──╯  ╰─ Claude ──────────┬──╯
                                 ╰────────────┬────────────╯
╭─ Scouter ────────────╮                      │
│ gpt-5.5 · low        ├┄┄┄┄┄┄┄┄┄┄┄┄┄┄ ✦ Orchestrator
╰─ Codex ──────────────╯                      │
                    ╭─────────────────────────┼─────────────────────────╮
╭─ Implementer ─────┴──╮  ╭─ Tester ──────────┴──╮  ╭─ Reviewer ────────┴──╮
│ gpt-6.2-sol · medium │─→│ gpt-6.2-sol · medium │─→│ opus · high          │
╰─ Codex ──────────────╯←─╰─ Codex ──────────────╯  ╰─ Claude ─────────────╯
```

### 3.3 Compact와 guard

- compact: 지금의 `compactDiagram` 표 출력을 그대로 씁니다.
- guard: 40x16 미만에서 지금의 `viewportGuard`를 그대로 씁니다.

### 3.4 층 구성과 의미

- 위층(설계): Architect → Planner
- 가운데(허브): Scouter ┄ `✦ Orchestrator`
- 아래층(실행): Implementer → Tester → Reviewer. Tester의 지적은 Implementer로 되돌아갑니다(←).
- 카드 사이 화살표 `─→`와 `←─`는 단계 순서와 수정 루프를 나타냅니다. 실제 전달은 모두 허브를 거칩니다.
- Reviewer → Implementer 수정 루프는 별도 선 없이 허브를 거치는 것으로 표현합니다.
- 연결선에는 글자 라벨이 없습니다. Scouter 연결선만 점선 `┄`이고, 나머지는 실선 `─`입니다.

## 4. 카드 형태

공통 규칙:

- 역할 이름(label)은 위 테두리에 둡니다. 선택 시 `> ` 접두를 붙이고 굵은 테두리 `┏┓┗┛━┃`를 씁니다. blocked이면 ` !` 접미와 warn 스타일을 씁니다. 이 규칙들은 현재와 같습니다.
- joint(연결점)는 모든 카드에서 local 열 `j = bw-4`에 둡니다.
  - 위층 카드: 아래 테두리. 일반 `┬`, 선택 `┯`
  - 아래층 카드: 위 테두리. 일반 `┴`, 선택 `┷`
  - Scouter: joint 없이 오른쪽 테두리의 허브 행에 `├`(선택 시 `┠`)
- 본문 칸 폭과 내용 정렬 규칙(`' '+text+pad+v`)은 현재와 같습니다.

Large 카드(4줄 기본):

- 본문: `[platform, ...modelLines(model, effortSuffix, w)]`
- 아래 테두리는 joint만 있는 실선입니다.

Medium 카드(납작, 3줄 기본):

- 본문: `modelLines(model, effortSuffix, w)`
- platform은 아래 테두리 `╰─ {platform} ───╯`에 둡니다.

테두리에 들어가는지 확인하는 조건(`bw`=24일 때 값):

| 테두리 | 조건 | `bw`=24 |
|---|---|---|
| joint가 있는 위 테두리(아래층) | `3+L+2 ≤ j` | label 표시 폭 L ≤ 15 (`> Implementer !` = 15) |
| joint가 없는 위 테두리 | `L ≤ bw-6` | L ≤ 18 |
| Medium 위층 아래 테두리(joint 있음) | `3+P+2 ≤ j` | platform P ≤ 15 |
| Medium Scouter/아래층 아래 테두리 | `P ≤ bw-6` | P ≤ 18 |

조건을 하나라도 넘으면 글자를 자르지 않고 한 단계 작은 형태로 바꿉니다(J5).

## 5. 좌표와 크기 식

### 5.1 열

- 기호: `w` = 본문 폭, `bw = w+4`, `g = 2`(카드 간격), `j = bw-4`
- 아래층 left: `[0, bw+g, 2(bw+g)]`. joint는 `left+j`이고, `bw`=24이면 20/46/72입니다.
- 위층 left: `o = floor((bw+2)/2)`로 두고 `[o, o+bw+g]`. `bw`=24이면 13/39이고, joint는 33/59입니다.
- Scouter: `0..bw-1`. `├`는 `bw-1`열(23)입니다.
- drop 열: `D = bw+g+j`(아래층 가운데 카드의 joint, `bw`=24이면 46)
  - 짝수 `bw`에서는 위층 두 joint의 정확한 가운데입니다.
  - 홀수 `bw`에서는 한 칸 치우침을 허용합니다.
- 허브 행 내용
  - Scouter 오른쪽 `bw..D-9`: `┄` 반복(24–37)
  - `D-8`: 공백
  - `D-7`: `✦`(39)
  - `D-6`: 공백
  - `D-5..D+6`: `Orchestrator`(41–52)
- 위 bus: `╰`(o+j) … `┬`(D) … `╯`(o+bw+g+j)
- 아래 bus: `╭`(j) … `┼`(D) … `╮`(2(bw+g)+j)
- 가장 긴 행은 `3bw+2g`(76)셀이고, `columns-3` 이하여야 합니다.

### 5.2 행

- `h` = 모든 카드 본문 줄 수의 최댓값
  - Large: `1 + modelLines 수`, 최소 2
  - Medium: `modelLines 수`, 최소 1
- Scouter 높이 `S = h+2`
- 위아래 간격 `k = max(2, ceil(S/2))`
- 위층: 행 `0..h+1`
- 위 bus 행: `h+2`(= `H-k`)
- 허브 행: `H = h+2+k`
- 세로선 `│`(열 D): 행 `H-k+1..H-1`과 `H+1..H+k-1`
- 아래 bus 행: `H+k`
- 아래층: 행 `H+k+1..H+k+h+2`
- Scouter
  - 위 테두리 행: `T = H-floor(S/2)`. 위 bus와 같은 행이 될 수 있습니다(열이 겹치지 않음).
  - 아래 테두리 행: `T+S-1 = H+ceil(S/2)-1 ≤ H+k-1`
  - 허브 행은 Scouter 본문의 `floor(S/2)-1`번째 줄입니다. Large에서는 두 번째 본문 줄, Medium에서는 유일한 본문 줄입니다.
- 기준값
  - Large(h=2): H=6, 위 bus 4, 아래 bus 8. 위층 하단(행 3)과 허브 사이 2줄, 허브와 아래층 상단(행 9) 사이 2줄
  - Medium(h=1): H=5, 위 bus 3, 아래 bus 7. 위층 하단(행 2)과 허브 사이 2줄, 허브와 아래층 상단(행 8) 사이 2줄
- 도식 줄 수
  - Large = `2(h+2)+2k+1+2`(빈 줄과 범례 포함). 기준 15줄
  - Medium = `2(h+2)+2k+1`. 기준 11줄

### 5.3 형태 선택

1. `columns<40` 또는 `rows<16`이면 `viewportGuard`(현재와 같음)를 씁니다.
2. `cap = floor((columns-3-4)/3)-4`가 20 미만이면(`columns<79`) compact를 씁니다(J6).
3. 그 외에는 Large를 시도합니다. `Large 줄 수 + footerRows + 5 ≤ rows`이고 테두리 조건을 모두 통과하면 Large를 씁니다.
4. 아니면 Medium을 같은 방식으로 시도합니다.
5. 둘 다 안 되면 compact를 씁니다.

`w`는 지금처럼 내용 기준으로 정하고, 20 이상 `cap` 이하입니다. 넓은 터미널에서도 늘리지 않고 왼쪽 정렬합니다(J8).

기준 하한(`footerRows`=8, 즉 notice 1줄):

| 형태 | 높이 | 너비 |
|---|---|---|
| Large | 28줄 이상 | 79칸 이상 |
| Medium | 24–27줄 | 79칸 이상 |

notice가 늘면 하한도 같은 만큼 올라갑니다(현재와 같은 성질).

### 5.4 스타일

- 범례(Large만, J10)와 화살표 `─→`/`←─`는 `diagramMuted`를 씁니다.
- 점선과 실선 연결은 지금의 bus 스타일 규칙을 따릅니다.
  - 선택된 카드가 있으면 허브에서 그 카드 joint까지 가는 갈래 구간을 정적으로 강조합니다: `defaultBold`, blocked이면 `warnStrong`. 지금의 bus 강조 규칙을 확장한 것입니다.
  - 허브 `✦ Orchestrator`는 지금처럼 `defaultBold`입니다.
- 새 16색 role은 추가하지 않습니다.

### 5.5 `selectedRow`

- 선택 카드의 label 테두리 행입니다: 위층 0, Scouter `T`, 아래층 `H+k+1`.
- setup.mjs가 쓰는 의미(스크롤 기준 행)는 그대로입니다.

## 6. 탐색 규칙

- ↑/↓: 현재와 같은 선형 순서입니다(J1). Scouter → Architect → Planner → Implementer → Tester → Reviewer → Hosts → Run mode → Language → Concurrent subagents → Apply → Back 순이고, 끝에서는 처음으로 순환합니다. 역할 index(0..5)는 바뀌지 않습니다.
- ←/→ 역할 행(index 0..5)
  - 같은 층의 이웃으로 이동합니다. 층 표는 `[[1,2],[0],[3,4,5]]`입니다.
  - 양 끝에서는 이동하지 않습니다(wrap 없음, J2). Scouter(0)에서는 이동하지 않습니다.
  - 표시 형태(Large/Medium/compact/guard)와 무관하게 같은 규칙을 적용합니다(J3).
- ←/→ 설정 행
  - Run mode, Language는 지금처럼 값을 순환합니다.
  - 그 밖의 행에서는 아무 일도 하지 않습니다.
- 안내 문구(hint)
  - 역할 행: `↑/↓ Select · ←/→ Move · Enter Continue · Esc Home`
  - 설정 행: `↑/↓ Select · ←/→ Change · Enter Continue · Esc Home`(현재 문구)

## 7. `lib/tui/interface.mjs` 계약 변경

- `menu`의 `onHorizontal` 반환값
  - `0 ≤ n < actions.length`인 정수 `n`을 반환하면 `selected = n`으로 둡니다.
  - 그 밖의 값(`undefined` 포함)은 무시합니다.
  - 기존 핸들러(`lib/tui/custom-preset.mjs`의 pager와 `onHorizontal`, setup의 순환 핸들러)는 모두 `undefined`를 반환하므로 동작이 바뀌지 않습니다.
- `renderBody` 결과의 `hint`가 문자열이면 `screen.hint`를 덮어씁니다. 없으면 지금처럼 `navigationHint(...)`를 씁니다.

## 8. 흐름 애니메이션

- `flowPhase`는 바뀌지 않습니다(3칸 전진, 4프레임 휴지, 주기 반복).
- spark: 허브 `✦`(행 H, 열 `D-7`)에서 처음 두 프레임 동안 켜집니다.
- 경로(`flowSteps(geometry, index)`, 선 문자 셀만 사용):
  - Scouter(0): 허브 행에서 `D-9`부터 `bw`까지 점선 셀을 따라 왼쪽으로 가고, 진입점 `├`(H, `bw-1`)에 도착한 뒤 테두리를 돕니다.
  - Architect/Planner(1, 2):
    1. (H-1..H-k+1, D)의 `│`를 따라 올라갑니다.
    2. (H-k, D)의 `┬`에서 위 bus를 따라 joint 열(33/59)까지 갑니다.
    3. 위층 joint 행 `h+1`의 joint로 들어간 뒤 테두리를 돕니다.
  - Implementer/Tester/Reviewer(3, 4, 5):
    1. (H+1..H+k-1, D)의 `│`를 따라 내려갑니다.
    2. (H+k, D)의 `┼`에서 아래 bus를 따라 joint 열(20/46/72)까지 갑니다. Tester는 가로 이동이 없습니다.
    3. 아래층 joint 행 `H+k+1`의 joint로 들어간 뒤 테두리를 돕니다.
- 테두리 돌기: 진입점(joint 또는 `├`)을 뺀 테두리 셀을 양방향 두 팔로 나눠 동시에 진행합니다. 두 팔이 만나면 멈추고, 각 셀은 정확히 한 번씩 덮입니다. 셀 수가 홀수이면 마지막 단계는 한 셀입니다. 지금의 `perimeterArm`을 중앙이 아닌 joint와 측면 진입까지 일반화합니다.
- `paintFlow`의 색칠 대상 규칙(U+2500–257F 선 문자, 허브 행의 `✦`)은 바뀌지 않습니다. 프레임 사이에 행 텍스트는 바뀌지 않습니다.

## 9. 영향 파일

| 파일 | 변경 | 내용과 이유 |
|---|---|---|
| `lib/tui/diagram.mjs` | 변경 | Large/Medium 레이아웃, 카드 두 형태, 형태 선택, `cardGeometry`/`flowSteps` 재작성, `selectedRow`, 갈래 강조, 범례. export 이름(`diagramRows`, `cardGeometry`, `flowSteps`, `flowPhase`)은 유지하고, 시그니처 확장 여부는 Planner가 정함 |
| `lib/tui/interface.mjs` | 변경 | 7절의 `onHorizontal` 정수 반환과 `body.hint` 덮어쓰기 |
| `lib/tui/setup.mjs` | 변경 | 역할 행 ←/→에서 층 이웃 index 반환, 설정 행은 기존 순환 유지, 행 종류별 hint |
| `lib/tui/render.mjs` | 변경 가능 | `navigationHint`에 Move 문구 옵션을 추가할 수 있음. hint를 setup에서 조립하면 변경 없음 |
| `lib/tui/terminal.mjs` | 변경 없음 | 좌/우 키는 이미 `left`/`right`로 전달됨 |
| `lib/tui/custom-preset.mjs` | 변경 없음 | 핸들러가 `undefined`를 반환해 새 계약의 영향이 없음 |
| `lib/color/palette.mjs` | 변경 없음 | 새 색 role 없음 |
| `tests/node/tui-render.test.mjs` | 변경 | 목업, box, blink, flow 경로 테스트 교체와 경계값 추가 |
| `tests/node/tui-setup.test.mjs` | 변경 | ←/→ 층 이동, 설정 행 순환 유지, hint 테스트 추가. 기존 도식 단언 확인 필요 |
| `tests/node/tui-app-pty.test.mjs` | 변경 가능 | 실제 키 입력으로 ←/→ 이동 확인. 기존 도식 단언 확인 필요 |
| interface 단위 테스트(위치 미확인) | 변경 | 정수 반환과 `undefined` 반환 동작 |
| `tests/node/fixtures/platforms/diagram.mjs` | 변경 없음(예상) | registry fixture로 보임. 확인 필요 |

## 10. 수락 기준

1. 픽스처 역할, 80x28, `footerRows` 6/7/8 중 Large가 들어가는 값(8이면 28줄 이상)에서 `diagramRows`의 `mode`는 `full`이고, 선택 카드가 없으면 행이 3.1 목업과 일치합니다.
2. 80x24, `footerRows`=8이면 행이 3.2 목업과 일치합니다.
3. 경계값
   - `footerRows`=8에서 rows 27은 Medium, 28은 Large입니다.
   - rows 23은 compact, 24는 Medium입니다.
   - rows 24에서 columns 78은 compact, 79는 Medium입니다.
4. 40x16 미만의 guard 출력과 compact 출력은 같은 입력에서 현재 구현과 같습니다.
5. 모든 도식 행의 `cellWidth` 합이 `columns-3` 이하입니다. 출력에 U+25B2–U+25C0(▶◀▲▼ 등)이 없습니다.
6. 도식 행(범례 제외)에 `research`, `design`, `plan`, `implement`, `test`, `review`, `plan approved`, `execute`, `assign · accept`가 없습니다.
7. 픽스처 기준으로 다음이 성립합니다.
   - 허브 행 위아래 간격이 같습니다: (위층 하단 ~ 허브 사이 행 수) = (허브 ~ 아래층 상단 사이 행 수) = k = 2.
   - `✦`는 39열, drop은 46열, 아래 bus의 `┼`는 46열입니다.
   - joint 열은 33/59와 20/46/72입니다.
8. 카드를 선택하면 해당 카드만 굵은 테두리와 `> ` 접두를 쓰고, 나머지 행 텍스트는 비선택 출력과 같습니다. 단, 선택 카드의 label 테두리, 테두리 문자, joint 문자는 바뀝니다.
9. blocked 역할은 ` !`와 warn 스타일을 씁니다. 테두리 조건을 넘으면 한 단계 작은 형태로 바뀝니다.
10. Configure 메뉴의 ←/→
    - 역할 행: 층 표 `[[1,2],[0],[3,4,5]]`대로 이동하고, 끝과 Scouter에서는 이동하지 않습니다.
    - ↑/↓ 순서는 현재와 같습니다.
    - Run mode, Language 값 순환은 현재와 같습니다.
    - 그 밖의 설정 행에서는 아무 일도 하지 않습니다.
11. hint는 역할 행에서 `↑/↓ Select · ←/→ Move · Enter Continue · Esc Home`, 설정 행에서 `↑/↓ Select · ←/→ Change · Enter Continue · Esc Home`입니다.
12. `menu`는 `onHorizontal`이 범위 안의 정수를 반환하면 선택을 옮기고, `undefined`나 범위 밖 값이면 선택을 유지합니다. custom-preset의 모델/effort pager 동작은 바뀌지 않습니다.
13. 애니메이션
    - 6개 역할 모두 경로가 8절의 갈래를 따릅니다.
    - 테두리 구간이 진입점을 뺀 선택 카드 테두리 셀을 정확히 한 번씩 덮습니다.
    - 프레임 사이에 행 텍스트가 바뀌지 않고, blink 규칙과 `flowPhase` 값은 현재와 같습니다.
14. 16색 모드에서 새 스타일 role이 없습니다. 범례와 화살표는 `diagramMuted`입니다.
15. 120x40 같은 넓은 화면에서는 Large를 쓰고, 카드 폭이 늘지 않으며 왼쪽 정렬입니다.
16. 모델 이름이 접혀 `h`가 커지면 5.2절의 식대로 줄 수와 k가 늘어납니다. 공간이 부족하면 Large → Medium → compact 순으로 바뀝니다.

## 11. 검증 경로

- 렌더 단위: `tests/node/tui-render.test.mjs`(목업, 경계값, 폭, 문자, 애니메이션 경로, 스타일)
- 탐색 단위: interface `menu` 계약 테스트와 `tests/node/tui-setup.test.mjs`(←/→, hint, 설정 행 순환)
- 통합: `tests/node/tui-app-pty.test.mjs`(실제 키 입력과 화면)
- 프로젝트의 기존 node 테스트 러너로 전체 테스트를 실행해 회귀를 확인합니다.

## 12. 작성자 판단 (최종)

| ID | 판단 | 이유 |
|---|---|---|
| J1 | ↑/↓는 선형 순서를 유지 | 사용자 요청은 ←/→ 추가. 승인으로 확정. Scouter(가운데)에서 Architect(위)로 거슬러 오르는 점은 알렸음 |
| J2 | 층 끝에서 ←/→ wrap 없음 | 공간적 직관 |
| J3 | 표시 형태와 무관하게 같은 층 이웃 규칙 | 상태를 따로 두지 않아 단순하고 해가 없음 |
| J4 | 카드 사이 화살표는 단계 순서. Reviewer → Implementer 루프는 허브를 거치는 것으로 표현 | 실제 전달은 모두 허브를 거침 |
| J5 | label/platform이 테두리에 안 들어가면 자르지 않고 한 단계 작은 형태로 | 정보 손실 방지 |
| J6 | 도식은 columns 79 이상 필요. 73–78칸의 회귀 수용 | 최악의 label(`> Implementer !`)이 joint 앞에 들어가야 함 |
| J7 | 범례와 화면 문자열은 영어 | TUI 문자열이 모두 영어 |
| J8 | 넓은 화면에서도 카드를 늘리지 않고 왼쪽 정렬 | 현재 동작 유지 |
| J10 | 범례는 Large에서만 한 줄 | 연결선 라벨이 없어 기호 뜻을 설명하는 유일한 곳. 도식 바깥에 있음 |
| J12 | drop 열 `D = bw+g+j`(46), `✦`는 `D-7`(39) | 위층 joint의 가운데이자 Tester joint 열이라 대칭 |
| J13 | 모든 카드의 joint를 local `bw-4`에 통일 | 레이아웃 코드 단일화, 최장 label 수용 |
| J14 | 위아래 간격 `k = max(2, ceil(S/2))` | 허브를 위아래 가운데에 두고 Scouter가 bus와 겹치지 않게 |
| J15 | Large에서 허브는 Scouter의 두 번째 본문 줄 | 카드 높이가 짝수라 완전한 중앙 정렬 불가 |
| J19 | 연결선 라벨 없음. Scouter만 점선 `┄` | 사용자 요청(복잡도 감소) |

삭제된 판단: J9(라벨 셀 건너뛰기, 라벨 삭제로 불필요), J11(`assign · accept`, 사용자 요청으로 삭제), J16·J17·J18(역할별 라벨, 사용자 요청으로 삭제).

## 13. Planner 확인 사항

- `platformLabel`의 최대 표시 폭: Medium 위층은 15, 그 밖은 18 이하여야 합니다. 넘는 플랫폼이 있으면 그 플랫폼에서는 Large만 쓰이거나 compact로 바뀝니다.
- `tests/node/tui-setup.test.mjs`, `tests/node/tui-app-pty.test.mjs` 등 기존 테스트가 도식 텍스트, 행 index, 카드 위치를 단언하는지 확인합니다.
- interface `menu` 테스트의 위치를 확인합니다.
- 문서나 README에 Configure 도식 설명이나 스크린샷이 있는지 확인합니다.
- Architectural 진입 조건(A1/A2)은 해당하지 않는 것으로 판단했습니다(단일 TUI 화면 범위).

## 14. 위험

- 흐름 경로 일반화(측면 진입, 중앙이 아닌 joint)로 기존 flow 테스트를 크게 다시 써야 합니다.
- 홀수 `bw`에서 drop 열이 한 칸 치우칩니다(허용).
- notice가 2줄 이상(예: Full Auto 안내)이면 80x24에서 compact로 바뀝니다(현재와 같은 성질).
- 목업은 셀 단위로 맞췄습니다. 구현 테스트의 기준 문자열은 이 문서의 목업을 그대로 씁니다.
