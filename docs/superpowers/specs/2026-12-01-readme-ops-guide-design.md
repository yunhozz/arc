# README 난이도 섹션과 운영 문서 Guide·Reference 재작성 설계

- 날짜: 2026-12-01
- 상태: 설계 승인됨(Supervised, 사용자 "승인")
- 경로·깊이: L5 Planned, short design 1개 + plan 1개
- 작업 위치: `/Users/ma-24-007/Desktop/workspace/arc`, 현재 체크아웃 `chore/task-boundary-gate`, base HEAD `219f92b40697f82294cad6e9d2541f133420e738`(사용자 명시 선택)
- 짝 plan: `docs/superpowers/plans/2026-12-01-readme-ops-guide.md`
- 작성: Architect(초안), Orchestrator(저장)

## 1. 범위와 목표

- `README.md`에 7단계 난이도 섹션(표와 그림)을 추가하고 `## Upgrade` 섹션을 삭제한다. Upgrade 섹션의 안내 문구와 링크 2개(`#upgrade-and-downgrade`, `#legacy-migration`)는 Manage ARC 표의 Status 행으로 옮긴다.
- `docs/harness-operation.md`는 상단 목차(Contents)를 먼저 두고 Guide(처음 읽는 사람용)와 Reference(운영자 참조용)로 나눠 다시 쓴다. 운영 규칙은 빼거나 바꾸지 않고 표현을 줄이고 위치만 옮긴다. 기존 섹션 제목 텍스트(앵커)는 모두 유지한다.
- 새 그림 2개를 추가한다.
- 저장소 문서 문구는 영어로 쓰고, 플랫폼 중립으로 서술한다.

## 2. 확정 목차 (`docs/harness-operation.md`)

| 수준 | 섹션 (앵커) | 목적 | 표·그림 |
|---|---|---|---|
| H2 | Contents (`#contents`, 신규) | H2·H3 링크 목록 | 목록 |
| H2 | Guide (`#guide`, 신규) | 처음 읽는 사람이 위에서부터 읽는 부분 | — |
| H3 | Overview (`#overview`, 신규) | 문서 범위, Guide·Reference 읽는 법, 규칙의 원천(skill) | — |
| H3 | What ARC installs | 플랫폼 home 구성 | 기존 `install-layout.svg`, 구성 표 |
| H3 | Install, update, remove | 설치, Apply, 업데이트 | 작업·확인 표 |
| H4 | Upgrade and downgrade · Legacy migration · Uninstall | 업그레이드 복구, 옛 설치 이전, 제거 범위 | 업그레이드는 "상황 / 조치" 표, 제거는 기존 표 |
| H3 | Status and authentication | 상태값, 인증 확인 | 상태 표, 플랫폼 표 |
| H3 | Routing modes | Standalone/Mixed/Unverified | 모드 표, Mixed routing 링크 |
| H4 | Bridge dispatch lifecycle | lease 상태, native/bridge 경로 | 기존 `bridge-dispatch.svg` |
| H3 | Execution support | 환경별 경로 요약, 호스트 승인, 환경 선언 | 범례 기호 행렬, 호스트 표, Bridge contracts 링크 |
| H3 | Working alongside a running bridge | 실행 중 피할 것 | "허용 / 피할 것" 표 |
| H3 | Watch | 사용법, 범위, 한계 | 기존 표, 화면 예시 2개 |
| H4 | Event kinds | 이벤트 종류 | 묶음별 표(KIND 23개 모두 유지) |
| H3 | Workflow contracts | 역할 소유권, 난이도, 승인, 검증, 커밋 | 새 `workflow-gates.svg`, L0–L6 표 |
| H2 | Reference (`#reference`, 신규) | 운영자가 찾아보는 세부 | — |
| H3 | Mixed routing | 참여자, anchor, 파일, 활성화 | 기존 계약 표 |
| H3 | Bridge contracts (`#bridge-contracts`, 신규) | G1·G3·G4·GG1·GK1 등 bridge 계약 | 기존 계약 표, bridge target rules 링크 |
| H3 | Post-run detection limits | 실행 후 검사의 한계 | 기존 표 |
| H3 | Bridge tool access | 최소 권한 원칙 | — |
| H4 | Platform defaults · Tool categories · Access mechanisms · How to evaluate access · Request contract · Gates and measurement evidence · Operational limits and findings | 권한 세부 전체 | M1–M7은 "Mechanism / Grants / Key limits" 표, 기존 `tool-access.svg`, 게이트 표 |
| H3 | Maintenance and source map | 재설치, Updater, 소스 위치 | 기존 표 2개 |

Guide 섹션은 "1–2줄 요약 → 표나 그림 → 필요하면 Reference 링크" 형식을 따른다. Reference는 촘촘한 표를 쓰고 측정 ID는 마지막 열에 모은다.

## 3. README 변경

How ARC works 아래, Routing modes 그림 다음에 새 섹션을 두고 현재 39줄의 난이도 한 문장을 대체한다. 초안:

```
### Difficulty levels
Before work starts, the Orchestrator classifies each request into one of
seven levels and briefs the level and its basis.
![Difficulty levels](docs/images/difficulty-levels.svg)
| Level | Fits when | Flow |
| L0 Lookup | A question or research, with no file edits | Answer directly or route to a Scouter |
| L1 Spike | A feasibility or behavior probe with a definable question and method; no product changes kept | Approve the question and method → probe → report; reclassify any follow-up implementation |
| L2 Direct | One small, low-risk change that passes the direct-path checks | The Orchestrator edits directly |
| L3 Small | One change unit and one verification path, with no open decisions, dependent stages, shared state or ordering concerns. Excludes security, permissions, public interfaces and data loss or migration | Briefing agreement approves scope → fresh Implementer with TDD → fresh Tester; Reviewer if risk requires |
| L4 Scoped | Only open decisions, or Small's excluded security, permissions or data-loss concerns, rule out Small | Architect drafts a short design → design approval → Implementer |
| L5 Planned | Dependent stages, cross-component integration or shared state, lifecycle or integration-order concerns, or several verification paths | Short design → plan → plan approval |
| L6 Architectural | Several tasks must share a new contract, or the work changes a stored data format, a migration or a public interface | Confirm the start → spec → plan → approve the spec and plan together |
When no level's conditions all hold, the level is L5 Planned. See workflow
contracts for entry conditions and approval, handoff, and verification rules.
```

- `## Upgrade` 섹션을 삭제한다.
- Status 행: "Check installed platforms, settings, diagnostics, and version. Select Upgrade to update and reapply the current configuration. See upgrade and downgrade · legacy migration." (두 링크 포함)
- "Models and language" 제목은 운영 문서가 링크하므로 유지한다.

## 4. 새 그림 2개

기존 그림과 같은 팔레트(글자 `#203442`, 선 `#526675`, 카드 테두리 `#b1c0c8`, 바탕 `#f4f6f5`), Arial, `role="img"`, `<title>`/`<desc>`, 자체 밝은 바탕 rect(다크 테마 가독성).

- `docs/images/difficulty-levels.svg` (README): L0–L6 카드 7개 가로 배치, 각 카드에 단계별 칩, 승인 지점 ◆.
  ```
  [L0 Lookup: answer] [L1 Spike: ◆question+method → report] [L2 Direct: Orchestrator edit]
  [L3 Small: ◆scope → Implementer → Tester] [L4 Scoped: ◆short design]
  [L5 Planned: short design → ◆plan] [L6 Architectural: start → ◆spec+plan]
  ◆ = approval
  ```
- `docs/images/workflow-gates.svg` (운영 문서 Workflow contracts):
  ```
  Request → Orchestrator classifies → ◆documents for the level
  → fresh Implementer per task → fresh Tester (ordinary/significant work)
  → Reviewer (significant work) → accept + focused commit
  ↺ dashed loop: verification fails → hold, inspect, resolve, revalidate
  ```

## 5. 압축 원칙

- 줄이는 것: README와 겹치는 설치 안내, 두 번 나오는 정의, 행렬의 반복 칸, 표가 이미 말하는 내용을 되풀이하는 산문. 긴 단락(M1–M7, Upgrade, Host service recovery, 환경 선언)은 표나 목록으로 바꾼다.
- 반드시 유지: 모든 운영 규칙, 상태·오류 코드 리터럴, 게이트와 측정 ID(Reference 마지막 열), 경로, 명령, 수치 한도, skill 문서 링크, 기존 섹션 제목 텍스트.
- 하지 않는 것: 새 규칙 추가, 의미 변경, 기존 제목 텍스트 변경.

## 6. 접근안과 결정

| ID | 결정 | 선택 | 기각한 대안과 이유 |
|---|---|---|---|
| UD1 | 운영 문서 독자 | 둘 다(참조와 학습) | 한쪽만 고려하면 다른 독자의 탐색 비용이 커짐 |
| UD2 | 문서 구성 | B: 한 파일, 앞은 Guide · 뒤는 Reference | A(한 흐름): 처음 읽는 사람이 bridge 권한 세부 120줄을 통과해야 함. C(두 파일): 새 파일과 README 링크 이동으로 범위 확대 |
| UD3 | 흐름 그림 추가 | 추가(AJ10, 반대 없음) | — |

작성자 판단:
- AJ1: README 섹션은 `### Difficulty levels`, 39줄 대체.
- AJ2: 표 열은 Level/Fits when/Flow. U/F/A 조건 ID와 `Bounded`는 넣지 않고 원천 Flow 문구에 가깝게 쓴다.
- AJ3: SVG 스타일은 4절과 같다.
- AJ4: 기존 제목 텍스트 전부 유지. 신규 앵커는 `#contents`, `#guide`, `#overview`, `#reference`, `#bridge-contracts`뿐이다.
- AJ5: Upgrade 섹션의 문구와 링크 2개를 Status 행으로 옮긴다.
- AJ6: 실행 행렬은 범례 기호 표로 압축하고 SVG는 만들지 않는다.
- AJ7: 섹션 배치는 2절과 같다. Mixed routing(현 35–47줄), bridge 계약 표(145–155줄, 신규 Bridge contracts로), Post-run detection limits(159–172줄), Bridge tool access(174–293줄), Maintenance는 Reference로, Working alongside a running bridge(295–299줄)는 Guide로 옮긴다.
- AJ8: README "Models and language" 제목 유지(`docs/harness-operation.md:416` 역방향 링크).
- AJ10: `workflow-gates.svg` 추가.
- AJ11: Guide 섹션 형식은 2절 끝과 같다.
- AJ12: Bridge dispatch lifecycle은 Guide의 Routing modes 아래 H4.
- AJ13: Contents에는 H2와 H3만 넣는다.
- AJ14: 줄 수 목표는 두지 않고 변경 전후 줄 수만 보고한다.
- AJ15: 운영 문서의 L0–L6 표는 조건 ID를 포함한 원천에 가까운 형태로 유지한다.
- AJ16: Event kinds는 묶음별 표, KIND 23개와 CMD·SKILL 주석 유지.
- AJ17: 계약 표를 Reference로 옮기고 Execution support에 Bridge contracts 링크를 둔다.
- AJ18: "단계가 높을수록 문서와 승인이 늘어난다"는 문장과 화살표는 넣지 않는다(L1에는 승인이 있고 L2에는 없음).

## 7. 파일별 change / no change

| 파일 | 변경 |
|---|---|
| `README.md` | change |
| `docs/harness-operation.md` | change |
| `docs/images/difficulty-levels.svg` | change(신규) |
| `docs/images/workflow-gates.svg` | change(신규) |
| 기존 SVG 5개(`bridge-dispatch`, `install-layout`, `mode-mixed`, `mode-standalone`, `tool-access`) | no change(재사용, 정확성은 구현 시 확인) |
| `MANIFEST.sha256`, `package.json` | no change(`docs`와 README 미등재) |
| `tests/**` | no change(두 문서 내용을 단언하는 테스트 없음) |
| `shared/skill/references/planning-common.md`, 링크된 skill references | no change(원천) |

## 8. 검증

1. 앵커 보존: base와 변경 후 문서의 제목에서 GitHub slug를 계산한다. 기존 slug는 모두 남고, 추가는 AJ4의 5개뿐이다.
2. 링크 해석: README와 운영 문서의 상대 링크마다 파일 존재와 fragment(대상 slug)를 확인한다. 대상: README → 운영 문서 7개, 운영 문서 → README `#models-and-language`, `coordination-common.md#composite-platform-role-dispatch`, 4개 플랫폼 `planning.md#full-auto-run-mode`, 4개 플랫폼 `coordination.md#bridge-target-rules`. 검사 스크립트는 일회성이며 커밋하지 않는다.
3. SVG: XML 파싱 성공, `qlmanage -t -s 1600` 썸네일로 글자 잘림·겹침 육안 확인, title/desc 존재.
4. 규칙 누락 대조: base 문서의 백틱 토큰, 게이트·측정 ID(`G\d`, `GG\d`, `GK\d`, `B\d+`, `SX\d`, `SC\d`, `MI-\w+`, `R-\d`, `N1`, `C\d+`, `M\d`, `D-\w`), 단위가 붙은 수치, KIND 이름을 뽑아 새 문서와의 집합 차이가 0이어야 한다. Reviewer는 섹션별 이동표(옛 위치 → 새 위치)로 의미 왜곡 여부를 대조한다.
5. README 난이도 표: Reviewer가 `shared/skill/references/planning-common.md`의 L0–L6 표와 기본 L5 규칙과 의미가 같은지 확인한다.
6. 언어·중립성: 두 문서와 새 SVG에 한글 0건, README 난이도 섹션에 특정 호스트 가정 없음.
7. 테스트: manifest·release-artifact 관련 Node 테스트와 `tests/test_harness_contract.py` focused 실행(정확한 명령은 plan에서 정한다).
