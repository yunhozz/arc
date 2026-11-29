# 하네스 지침 리팩토링 4차: 동작 보완(Part 1)과 의미 보존 정비(Part 2) 명세

- 버전: v4(2026-11-29 사용자 승인, 최종 Reviewer 후속: 귀속 소유자에서 `unknown` 제외, anchor 위조 한계 문서화, `harness-operation.md:97` 주체 명확화. §3.5 RJ5″ 참조). v3(2026-11-29 사용자 승인: P2-8 위치, P2-9 'MAY run in parallel'). v2는 v1과 Orchestrator 수정본을 개정함. 2026-11-29 사용자 승인, 승인 뒤 Orchestrator가 U16/P2-10을 반영함
- 날짜: 2026-11-29
- workflow: `harness-doc-refactor-4`
- 기준 브랜치: `feat/ecc-role-reinforcement`, 기준 HEAD: `00b39ec6`(시작 확인 C-2, 새 브랜치 없음)
- 경로: Architectural, 위험도 significant(높음)
- 첫 초안 작성자: Planner. 이번 세션은 설치된 5역할 skill을 따른다(Orchestrator 결정, 기록만 함).
- 문서 세트: 이 명세와 계획 `docs/superpowers/plans/2026-11-29-harness-doc-refactor-4.md`(다음 단계에서 새 Planner가 작성)

## v1→v2 변경 요약

- **T0 추가(R1, R4):** 런타임 task T0을 T1 앞에 둔다. 같은 worktree에서 bridge dispatch의 변경을 `allowedPaths` 기준으로 dispatch별로 귀속한다. 정규 동작은 §5.0, 변경 표는 §4에 있다.
- **lease 스키마는 바꾸지 않는다(RJ2′).** lease v4 대신 sidecar 파일 `<dispatchId>.worktree`에 worktree를 기록한다. 이유는 §3.5 RJ2′에 있다. 요약하면 새 lease를 모두 v4로 쓰면 watch가 `targetPlatform`을 잃고(`lib/watch/dispatch.mjs:26`), 이전 설치기가 v4 lease에서 throw한다.
- **P2-8, P2-9를 다시 쓴다(R3, R2).** 사실 문장 1개와 규칙 ①–③을 둔다. U3의 bridge 직렬화 구절과 U15는 R3로 대체한다.
- **§4 "`lib/runtime` 변경 없음" 행과 A1-6을 뒤집는다.** T0 수락 기준 A1-0a–A1-0g를 추가한다.
- **위험 R8–R15를 추가한다.** 이전 런타임 혼재, prune, fast-forward 작성자(D9), watch 무영향, 귀속 빈틈 등이다.
- **task 순서는 T0 → T1 → … → T9다.** 직렬로 진행하고 task마다 커밋 1개를 만든다(R4가 C-3/U10을 대체). 동결 목록에 F14(런타임 바이트)를 추가하고 F4, F5를 갱신한다. 런타임 바이트 소비자 목록은 §5.0 T0-10에 있다.
- **`cooperative-9`는 그대로 둔다(J13).**
- **M-4 해결(U16):** `docs/harness-operation.md:93`, `:97`을 T1에서 함께 고친다(P2-10, 사용자 결정 2026-11-29). spec v2는 사용자 승인을 받았다(2026-11-29).

## 1. 배경과 목표

codex-agent-md workflow(2026-11-28/29)에서 다음 네 가지 문제가 실제로 생겼다.
- P1: bridge Tester가 큰 suite를 실행하면 출력이 잘렸다. 그래서 판정이 불완전한 채로 멈췄다.
- P2: Implementer와 Tester를 병렬로 실행하자 기준선 확보가 실패했다.
  - 같은 checkout에서 생긴 변경은 모두 실행 중인 bridge dispatch의 위반으로 판정된다(`lib/runtime/role-supervisor.mjs:950`).
  - 계획에 넣은 변경 전 캡처를 `mode: task`로 보냈다. 그래서 task mode의 전체 회귀 금지와 충돌했다.
- P3: 브리프 오류와 누락 때문에 bridge 역할을 반복해서 호출했다. T2 Tester는 resume을 5회 했다. 계획에 테스트 소비자가 빠져 v3/v4 개정도 생겼다.
- P4: 커밋 본문에 작업 내용이 아닌 절차 기록이 들어갔다. 또 Plan-* trailer 의무가 있었다.

목표는 두 부분이며 순서대로 진행한다(U1).
- **Part 1(T0, P1–P4):**
  - T0은 런타임을 바꾼다. 같은 worktree에서 `allowedPaths`가 겹치지 않는 bridge dispatch들이 동시에 실행될 수 있게 한다(R1).
  - T1–T4는 ARC 규칙을 의도적으로 바꾼다. 대상은 4플랫폼 공유 역할 계약, 정책 원천, fragment, shared references와 이들을 고정하는 테스트다.
- **Part 2:** Part 1이 끝난 문서 위에서 의미를 보존하며 정비한다. Part 1이 넣거나 바꾼 문장과 T0의 런타임 바이트는 바꾸지 않는다(§7.6 동결 목록).

## 2. 범위

**포함**
- Part 1:
  - T0: §5.0의 런타임 변경. 대상은 `lib/runtime/` 5개 파일이다. `shared/skill/runtime/*.mjs` 사본, `MANIFEST.sha256`, `installed-layout-golden.json`, `runtime-versions.test.mjs` 해시를 재생성하거나 갱신하고, 런타임 테스트 케이스를 추가한다.
  - §5.1–§5.4의 문장 추가, 변경, 삭제
  - 생성물 재생성: managed block, `shared/skill/runtime/role-policy.json`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
  - 고정 장치 갱신: `rule-pins.json`, protected 해시 2곳, `renderingBaseline` 8개, 관련 node/Python 테스트
- Part 2:
  - §7의 대상 문서에서 의미를 보존하는 정비
  - 생성 원천 `lib/policy/role-policy.json`의 규칙 `text`와 `lib/prompts/agent-fragments.json`의 `text`(U11)
  - 원천 정비에 따른 재생성과 고정 장치 갱신

**제외**
- T0 밖의 `lib/runtime/*.mjs` 변경. 다음은 넣지 않는다.
  - HEAD, 브랜치, ref, control 파일 판정 로직(R2)
  - lease 스키마(`KEYS`, `validateLease`) 변경(RJ2′)
  - P3용 runtime 검사와 호출 상한(U5)
  - native 또는 Orchestrator 쓰기에 대한 runtime 직렬화. R3 ②는 prompt 규칙이다.
- `lib/watch/**`, `lib/tui/**`(R11)
- canonical handoff 기록의 스키마(U6)
- 재설치와 업그레이드 실행. `policyHash`와 `runtimeHash`가 바뀌므로 기존 설치는 다시 설치해야 하지만 이번 범위가 아니다(R2, R14).
- superpowers 파생 6개 문서, scripts, LICENSE, provenance
- `docs/superpowers/**` 과거 기록, `*/skill/models.toml`, T0 밖의 코드 파일
- 대상인지 불분명한 문서(§7.4). 보고만 한다.

## 3. 결정 기록

### 3.1 결정 목록(D)

| ID | 항목 | 분류 | 결정 | 근거 |
|---|---|---|---|---|
| D1 | 작업 순서 | 이미 답함 | Part 1을 먼저, Part 2를 나중에 한다. spec과 plan은 각각 1개다. | U1 |
| D2 | P2 동시 실행 | 이미 답함 | **R3로 대체.** v1 결정은 "bridge Implementer가 쓰는 worktree를 workspace로 쓰는 dispatch만 직렬화한다"(U3)였다. v2 결정은 다음과 같다. <br>- 같은 worktree의 bridge dispatch는 `allowedPaths`가 겹치지 않으면 동시에 실행할 수 있다. 겹치면 런타임이 보류한다. <br>- native Implementer나 Orchestrator가 쓰는 worktree는 bridge dispatch가 쓰지 않는다. | R1, R3 |
| D3 | P2 기준선 | 이미 답함 | 새 Tester `mode: baseline`을 둔다. | U4(Q2-A), U13 |
| D4 | P3 규칙 | 이미 답함 | prompt 규칙 4개를 둔다. | U5(Q3-A) |
| D5 | P4 본문과 trailer | 이미 답함 | 본문은 글머리 목록으로 쓴다. Plan-* trailer는 모두 지우고 대체물은 두지 않는다. | U2, U6(Q4-A) |
| D6 | Part 2 조건 | 이미 답함 | 생성 원천을 포함하고(B), 사용자 요청 조건을 따른다. | U11, U12 |
| D7 | BASE 위치 | 사용자 결정 | 3안 | U8(C-1) |
| D8 | 실행 대상 | 사용자 결정 | 현재 브랜치, HEAD `00b39ec6` | U9(C-2) |
| D9 | task 분해 | 사용자 결정 | **R4로 대체.** T0 → T1 → … → T9를 직렬로 진행하고 task마다 커밋 1개를 만든다. | R4(v1: U10/C-3) |
| D10 | 런타임 귀속 | 사용자 결정 | 배타적 소유, 제외, 감사 기록 | R1 |
| D11 | 병렬 중 커밋 | 사용자 결정 | 같은 worktree에 bridge dispatch가 활성이면 Orchestrator는 커밋하지 않고 ref도 바꾸지 않는다. 판정 코드와 pin은 그대로다. | R2 |

### 3.2 사용자 결정(U, R)

| ID | 결정 | 출처 |
|---|---|---|
| U1 | Part 1(P1–P4)을 먼저 하고 Part 2를 뒤에 한다. spec 1개와 plan 1개로 진행한다. T0은 Part 1에 속한다(R4). | user-decisions-2 |
| U2 | Plan-* trailer를 완전히 없앤다. 커밋 형식은 ARC 지시 변경이므로 모든 플랫폼에 적용한다. | user-decisions-2 |
| U3 | Q1-A. 다음과 같이 정한다. <br>- bridge Implementer가 쓰는 worktree를 workspace로 쓰는 dispatch만 직렬화한다. **→ R3로 대체** <br>- 다른 checkout(BASE worktree 등)에서는 병렬 실행할 수 있다. (유지) <br>- 같은 checkout을 쓰는 독립 Implementer는 bridge 경로에서 직렬화한다. **→ R3로 대체(겹칠 때만 직렬)** <br>- native는 바꾸지 않는다. (유지) | user-decisions-2 |
| U4 | Q2-A. 다음과 같이 정한다. <br>- 새 Tester `mode: baseline`을 둔다. <br>- Orchestrator가 Implementer 시작 전에 BASE worktree를 준비한다. <br>- plan에서 승인된 변경 전 캡처만 맡는다. <br>- Implementer와 병렬로 실행할 수 있다. <br>- task mode의 전체 회귀 금지는 그대로 둔다. <br>- "No baseline run … in advance"에는 이 모드를 예외로 둔다. | user-decisions-2 |
| U5 | Q3-A. prompt 규칙 4개를 둔다. <br>- Orchestrator 브리프 자체 점검 <br>- Tester는 끝까지 실행한 뒤 분류 <br>- Planner는 task마다 소비자 목록을 작성 <br>- 브리프 결함만 있을 때는 resume <br>runtime 검사와 호출 상한은 두지 않는다(P3 범위). | user-decisions-2 |
| U6 | Q4-A. 다음과 같이 정한다. <br>- 구현 커밋과 후속 커밋의 본문은 항상 한 줄짜리 글머리 목록으로 작업 내용을 적는다. <br>- 개정 이력, 승인 시각, 검토 회차, dispatch ID, 테스트 기록은 넣지 않는다. <br>- 다른 trailer(`Co-Authored-By` 등)는 보존한다. <br>- trailer는 대체하지 않는다. canonical 기록과 승인본 사본이 증거다. <br>- trailer 의무, 커밋 전 trailer 검증, 정책 evidence `plan-revision-trailers`, 관련 pin과 테스트(R-9)를 지운다. | user-decisions-2 |
| U7 | 이전 결정이다. N1(frontmatter 값이 `#`로 시작하는 경우)은 그대로 둔다. composite 정규화 규칙은 수락했다. 맥락으로만 기록하며 이 명세에서 바꾸는 것은 없다. | user-decisions-2 |
| U8 | C-1 3안. 다음과 같이 정한다. <br>- 기본 위치 `<git-common-dir>/arc/base/<workflow>`를 유지한다. <br>- 그 위치에서 실행이 환경 때문에 막히면 Orchestrator MAY 같은 worktree를 저장소 working tree와 managed worktree 디렉터리 밖에 준비한다. <br>- 경로는 brief와 canonical 기록에 남긴다. 정리 규칙은 같다. <br>- 문장 1개와 pin 1개를 추가한다. | 시작 확인 |
| U9 | C-2. `feat/ecc-role-reinforcement`(HEAD `00b39ec6`)에서 진행한다. 새 브랜치는 만들지 않는다. | 시작 확인 |
| U10 | C-3. T1(P2) → T2(P1) → T3(P3) → T4(P4) → T5–T9(Part 2)를 직렬로 진행한다. task마다 커밋 1개를 만들고, 마지막에 전체 회귀와 Reviewer 1회를 둔다. **→ 순서는 R4로 대체한다(T0을 앞에 추가). 직렬, 커밋 1개, 최종 전체 회귀, Reviewer 1회는 유지한다.** | 시작 확인 |
| U11 | Part 2의 생성 원천도 대상이다(B). 범위는 `role-policy.json` 규칙 `text`와 `agent-fragments.json` `text`다. | s1-scouter "User decisions (2026-11-28)" |
| U12 | Part 2 조건은 사용자 요청(planner-design-brief.md §2)을 그대로 따른다. <br>- 의무, 권고, 예외, 범위, 우선순위를 바꾸지 않는다. <br>- 병합은 의미와 범위가 같을 때만 한다. <br>- 모호한 문장은 의도를 확인할 수 있을 때만 고친다. <br>- 조동사는 대문자로 쓴다. <br>- 불분명한 문서는 보고만 한다. <br>- 문서마다 의미 보존 검토를 한다. | planner-design-brief.md §2 |
| U13 | baseline 모드 조건(2026-11-29 사용자 결정). <br>- 변경 전 캡처는 두 조건을 모두 만족할 때만 plan에 넣는다. ① 수용 기준이 변경 전 결과물과의 비교를 요구한다. ② 그 결과물을 나중에 BASE 커밋에서 다시 만들 수 없거나, 나중에 만들면 task 수용을 막는다. <br>- 캡처 단계마다 어느 조건에 해당하는지 적는다. <br>- 조건에 맞지 않으면 사전 기준선을 두지 않는다. 실패가 나면 그 테스트만 BASE에서 다시 돌려 분류한다. <br>- baseline 모드 안의 전체 suite는 사용자가 전체 회귀를 따로 승인했을 때만 실행한다. plan 승인만으로는 허용하지 않는다. <br>U4의 "plan에 적힌 전체 suite를 실행해도 된다"를 대체한다. P2-7에 반영했다(Orchestrator 수정). | user-decisions-2 |
| U14 | M-1: 4플랫폼 `SKILL.md:20`(RP-066)에 `mode: baseline`을 넣는 J6′를 승인했다(2026-11-29). | 사용자 답변 |
| U15 | M-2 (b): 직렬화 범위를 넓힌다. P2-8에 "While any Implementer or Orchestrator writes in a worktree, no bridge dispatch uses that worktree as its workspace."를 넣는다(2026-11-29). **→ R3로 대체.** R3 ②가 범위를 "native Implementer 또는 Orchestrator가 쓰는 동안"으로 좁힌다. bridge Implementer끼리는 R3 ①과 T0이 다룬다. | 사용자 답변 |
| C-1 | U8과 같다. 문장 위치는 S2를 따른다. | 시작 확인 |
| R1 | RQ1 A. 배타적 소유, 제외, 감사 기록. <br>- 같은 worktree에서 활성인 bridge 쓰기 dispatch끼리 `allowedPaths`가 겹치면 런타임이 나중 것의 start를 보류한다. <br>- 비교할 때는 실행 기간이 겹친 다른 소유자의 경로만 뺀다. <br>- 뺀 변경은 소유 dispatch ID와 함께 기록한다. <br>- 소유자 없는 변경은 위반으로 남는다. | user-decisions-2:37 |
| R2 | RQ2 A. 같은 worktree에서 bridge dispatch가 하나라도 활성이면 Orchestrator는 그곳에서 커밋, 브랜치 이동, ref 변경을 하지 않는다. 이는 prompt 규칙이다. HEAD/ref 판정 코드와 pin은 바꾸지 않는다. | user-decisions-2:38 |
| R3 | RQ3 a. prompt 규칙을 다시 쓴다. <br>- 사실 문장 <br>- ① 겹치지 않는 bridge 쓰기 dispatch는 동시에 실행할 수 있다(MAY). 겹침은 런타임이 보류한다. <br>- ② native Implementer나 Orchestrator가 worktree에 쓰는 동안에는 어떤 bridge dispatch도 그 worktree를 쓰지 않는다(U15를 좁힘). <br>- ③ 커밋 대기 규칙(R2) <br>P2-9도 이에 맞게 다시 쓴다. U3의 bridge 직렬화 구절과 U15를 대체한다. | user-decisions-2:39 |
| R4 | RQ4 A. 새 런타임 task T0을 T1 앞에 둔다. T0 → T1 → … → T9를 직렬로 진행하고 커밋은 1개씩이다. C-3의 순서를 대체한다. | user-decisions-2:40 |
| U16 | M-4 (b): T1에서 `docs/harness-operation.md:93`에 경로 귀속 설명을, `:97`에 규칙 ③ 문장을 넣는다(P2-10, 2026-11-29). | 사용자 답변 |

### 3.3 작성자 판단(J, 시작 요약에서 사용자에게 제시함, 뒤집힌 것 없음)

| ID | 판단 | 이유 |
|---|---|---|
| J1 | P1과 P3은 prompt 수준으로만 해결한다. **v2에서 범위를 좁혔다.** P2는 T0 런타임과 prompt 규칙(R1–R4)으로 해결한다. | U5. P2 쪽은 R1과 R4가 바꿨다. |
| J2 | P1 reporter는 도구 이름으로 고정하지 않는다. Node `--test-reporter=tap`만 예시로 든다. | 다른 runner와 플랫폼에 중립적이다. |
| J3 | trailer를 지워도 `Co-Authored-By` 등 기존 trailer 보존 규칙은 유지한다. | U6 |
| J4 | 새 fragment id는 만들지 않는다(fragment 개수 29 유지). 기존 fragment 안에 문장만 추가한다. | `agent-fragments.test.mjs:45,47` |
| J5 | 정책 `scope.non-escalation`은 바꾸지 않는다. tester fragment에 "실패는 결과이지 중단 조건이 아니다"를 적는다. | "Report the first failure"는 선택적 읽기 실패에 대한 규칙이다. |
| J6′ | **바뀜(§11 M-1).** J6은 "Part 1에서 `SKILL.md`를 바꾸지 않는다"였다. 그런데 `SKILL.md:20`(RP-066)에 "Every Tester brief … MUST state `mode: task` or `mode: final`"이 있다. 그대로 두면 `mode: baseline` brief가 core 규칙을 어기게 된다. 그래서 이 문장 하나에 `mode: baseline`을 넣는다(§5.1 P2-3). <br>크기 상한도 문제가 아니다. `instruction-contracts.json`의 skill 상한은 31216/32713 bytes인데 현재 `SKILL.md`는 81줄이다. `composite-instructions.test.mjs:40` 정규식도 그대로 통과한다. | U4를 적용하면 반드시 생기는 변경이다. |
| J7 | P1 로그 위치는 brief가 정하고, 실행 대상 worktree와 BASE worktree 밖이어야 한다. 쓸 수 없으면 환경 차단으로 보고한다. | worktree 안에 두면 snapshot에 untracked 변경으로 잡힌다. |
| J8 | `mode: baseline`은 "한 번의 할당에 한 모드" 규칙을 따르는 별도 할당이다. 그래서 RP-456 문장은 바꾸지 않는다. | U4 |
| J9 | Part 2(T7)에서 `handoff-common.md:123`의 "The nine fields are"를 "The nine envelope fields are"로 바꾼다. `:121`의 eight는 brief 필드 8개이고, nine은 envelope 필드 9개다. | 의도는 `coordination-common.md:58-67`과 `:121`로 확인된다. pin은 S12를 따른다. |
| J10 | `lib/installer/global-config.mjs` 리터럴은 변경 없음(보고만)으로 둔다. | U11은 원천을 두 곳으로만 적었다. |
| J11 | 4플랫폼 `handoff-prep.md:80`의 brief 입력 문장은 P2에서 함께 바꾼다. | `mode` 필드 소비자다. |
| J12 | Part 2 대상 수는 T4가 끝난 뒤의 문서를 기준으로 다시 센다. | Part 1이 문서를 바꾸기 때문이다. |

### 3.4 명세 단계 작성자 판단(S)

| ID | 판단 | 이유 |
|---|---|---|
| S1 | `mode: baseline`의 정의는 `verification-common.md`의 `**Baseline:**` 문단 바로 뒤에 새 문단 `**Baseline mode:**`로 둔다. RP-428 문장에는 예외 구절을 덧붙인다. | 다음 두 가지가 그대로 남는다. <br>- RP-435의 분류 흐름 <br>- `test-scope-contract.test.mjs:424-425`의 "`**Baseline:**`로 시작하는 문단은 정확히 1개" 검사. 새 문단은 `**Baseline mode:**`로 시작한다. |
| S2 | C-1 문장은 RP-435 바로 뒤, RP-436 앞에 둔다. | 위치를 정하는 문장 바로 뒤에 붙는다. `:462`가 검사하는 RP-437–439의 연속성도 깨지 않는다. |
| S3 | mode 필드 표기를 `` `mode: task \| final \| baseline` ``로 바꾼다. 대상은 다음 세 곳이다. <br>- `verification-common.md:8` <br>- 4플랫폼 `handoff-prep.md:80` <br>- tester step 1 <br>`test-scope-contract.test.mjs:14`의 `modeField`도 같은 값으로 바꾼다. | 기존 문자열 `` `mode: task \| final` ``(끝 backtick 포함)은 새 표기의 부분 문자열이 아니다. |
| S4 | tester step 5는 바꾸지 않는다. 시작 요약 표에는 "step 5에 BASE 경로"가 있었다. | "when Orchestrator supplies a base worktree"가 C-1 대체 위치도 포함하므로 동작 차이가 없다. |
| S5 | P1 로그 위치는 RP-817이 말하는 "the temporary location the brief permits under Tester `temporary-write` scope"와 같은 곳이다. | 새 쓰기 권한을 만들지 않는다. |
| S6 | fragment에 넣는 새 문장은 pin 문장을 쪼개지 않게 각 step이나 fragment의 끝에 붙인다. <br>- tester step 1 끝: baseline <br>- tester step 2 끝: P1, P3 <br>- `planner.task-shape` 끝: P3 | RP-7166은 "…holds. List each task's related tests … from the outset."에 걸쳐 있다. step 2 안의 pin 범위는 전수 확인하지 않았다(R7). |
| S7 | P3 Tester 규칙의 문서 위치는 `verification-common.md:14` Command execution 문단의 끝이다. | 모든 mode에 적용된다. Final mode 문단은 `:456-457`이 끝 문장을 고정하므로 쓸 수 없다. |
| S8 | P4 본문 규칙은 4플랫폼 `commit.md:11`의 형식 문장 한 곳에만 둔다. `commit-common.md`에는 중복해 넣지 않는다. <br>구현 커밋과 후속 커밋이 아닌 커밋은 "필요할 때만, 같은 형식으로" 본문을 쓴다. | 커밋 형식 규칙이 이미 그곳에 있다. 사용자의 원래 요청("git commit 시 메세지 body에는 … 리스트 형식")은 모든 커밋에 해당한다. 뒤집을 수 있는 판단이다. |
| S9 | `commit-common.md:28`과 `:36`은 바꾸지 않는다. | trailer 문구가 없다(HEAD에서 확인). |
| S10 | 삭제된 trailer 문자열이 다시 들어오는지 막는 테스트는 새로 만들지 않는다. 수락 기준에서 grep으로 확인한다(§9 A1-4c). | 테스트를 최소로 바꾼다. |
| S11 | baseline Tester는 BASE에서 시작과 끝에 `git status --porcelain`을 기록한다. 산출물은 BASE 밖에 쓴다. | "still clean일 때만 제거"(RP-436) 조건을 지킨다. |
| S12 | J9를 적용하면 `rule-pins.json:234` pin의 `text`가 바뀐다. pin 이전→이후 규칙(§7.5)으로 갱신한다. | 대소문자를 구분하는 부분 문자열 pin이다. |
| S13 | snapshot 귀속은 Bridge target rules에 사실과 규칙을 함께 적는 bullet 1개로 둔다. **v2:** 내용은 T0 동작과 R3 ①–③이다(§5.1 P2-8). | 근거: `role-supervisor.mjs:741-746,927-930,950`, `coordination-common.md:152-156,176,185` |
| S14 | Part 1에서 새로 넣는 규범 문장은 각각 새 RP pin으로 고정한다. C-1도 포함된다. id는 plan이 현재 최댓값 다음부터 순서대로 정한다. T0은 문서 문장을 넣지 않으므로 pin을 추가하지 않는다. | 저장소 관례이고, C-1에서 "pin 1개 추가"를 확인했다. |

### 3.5 런타임 작성자 판단(RJ, J13–J17)

RJ1–RJ9는 `planner-runtime-design-response.md` §2에 있다. 아래에서 "유지"는 그 판단을 그대로 쓴다는 뜻이다. 프라임(′)은 Scouter 조회나 코드 확인에서 반대 근거가 나와 고친 것이다.

| ID | 판단 | 이유 |
|---|---|---|
| RJ1 | 유지. 소유자는 bridge 쓰기 lease뿐이다. 즉 `arc_implementer`, 그리고 `allowedPaths`가 비어 있지 않은 `arc_tester`다. native lease는 소유자가 아니다. | native는 workspace와 쓰기를 관찰할 수 없다(`role-bridge.mjs:117-127`). |
| RJ2′ | **RJ2(lease v4)를 바꿨다.** worktree는 lease 밖의 sidecar 파일 `<anchorHome>/arc-role-dispatch/<dispatchId>.worktree`에 기록한다(§5.0 T0-1). lease의 `KEYS`, `validateLease`, version은 바꾸지 않는다. | s4 §6은 "worktree 키는 watch에 영향 없음"이라고 했지만, 이번에 코드에서 반대 근거를 찾았다. <br>- (1) 새 lease의 version은 prepare에서 정해진다(`role-routing.mjs:293`, toolAccess가 없으면 2, 있으면 3). 모든 새 lease를 v4로 쓰면 watch가 `targetPlatform`을 복사하지 않는다(`lib/watch/dispatch.mjs:26`은 version 2만 복사, `:155`, `watcher.mjs:118` 사용). 그러면 watch 표시가 바뀐다. <br>- (2) v3의 `toolAccess` 키 유무가 의미를 갖는다(`role-supervisor.mjs:458` `lease.toolAccess !== undefined`). 그래서 v4에서 키 집합을 하나로 정하기 어렵다. <br>- (3) 이전 설치기는 v4 lease에서 throw하고(`role-dispatch-store.mjs:26-30`), 최대 30일 prune 전까지 downgrade Configure가 막힌다. <br>sidecar는 `.json`으로 끝나지 않으므로 다음 코드가 모두 무시한다. <br>- `leaseFiles`(`role-dispatch-store.mjs:81`) <br>- watch(`lib/watch/dispatch.mjs:47`) <br>- 이전 런타임 |
| RJ3′ | **RJ3를 일부 바꿨다.** 겹침 검사는 start(`role-bridge.mjs:61` 뒤)와 resume(`:198` 뒤)에서 락 안에서 한다. 보류 사유는 새 코드 `allowed_paths_overlap`이다. resume은 현재 cwd의 worktree로 sidecar를 다시 쓴다. cwd가 이전 기록과 달라도 보류하지 않는다. | 지금은 resume이 `context.cwd`로 실행된다(`:198-209`). 불일치 보류는 요청 밖의 새 제한이다. 기록이 항상 실제 실행 worktree를 가리키면 귀속은 정확하다. |
| RJ4′ | **RJ4를 일부 바꿨다.** 소유자 집합은 after snapshot **직전**에 락 안에서 한 번 읽는다. 소유 기간 조건은 RJ4와 같다. non-terminal(`starting`, `running`, `unknown`)이거나, terminal이면서 `updatedAt` ≥ before 직전 시각이어야 한다. | after 뒤에 읽으면 B의 after 이후에 시작한 A도 소유자로 잡혀 미소유 변경이 가려질 수 있다. 직전에 읽으면, 읽은 뒤 after 전에 시작한 A의 쓰기는 B의 위반이 된다. 이것은 안전 쪽 오탐이다. 기간 안에 끝난 A는 그대로 포함된다. |
| RJ5 | 유지. `unknown`은 소유자로 보고, 겹치는 start를 보류한다. prune된 소유자의 경로는 소유자 없는 경로이므로 위반이 된다. | 실패 쪽으로 기울어 안전하다. 보존 기간은 30일이고 timeout은 최대 60분이다(`role-dispatch-policy.mjs:44,54`). |
| RJ5″ | **v4, 최종 Reviewer 후속(사용자 결정 2026-11-29).** `unknown` lease는 start/resume 겹침 보류에서는 소유자로 남지만, supervisor 귀속(`worktreeWriters`를 supervisor가 부를 때)에서는 소유자가 아니다. 또 anchor home의 `arc-role-dispatch`에 쓸 수 있는 child는 worktree 기록을 위조할 수 있으므로, 이 한계를 coordination G5 행과 `docs/harness-operation.md` Post-run detection limits에 적는다. | 오래된 `unknown` lease가 실제로 겹치지 않은 다른 dispatch의 범위 밖 쓰기를 가린다(Reviewer important 1). 위조 위험은 조건부다(Reviewer important 2). |
| RJ6′ | **RJ6를 고쳤다(RJ2′에 따름).** 현재 segment에 맞는 유효한 sidecar가 없는 lease는 아무 경로도 소유하지 않고, 겹침 검사 대상도 아니다. supervisor가 자기 sidecar를 확인하지 못하면 그 dispatch의 비교에서는 귀속을 하지 않는다(현재 동작). 업그레이드 전 terminal lease도 새 런타임에서 resume하면 sidecar를 얻는다. | 이전 lease와 기록 오류를 엄격한 현재 동작으로 되돌린다. |
| RJ7 | 유지. 겹침 의미는 `allowedBy`(`role-observe.mjs:570`)와 같다. 문자열 그대로 비교하고 정규화하지 않는다. rename은 원본과 대상이 각각 판정된다. symlink 한계는 그대로다. control 파일은 귀속하지 않는다. | 판정 규칙과 소유 규칙이 일치한다. |
| RJ8 → J13 | 아래 J13 | s4 §1 |
| RJ9′ | **RJ9를 구체화했다.** `record.json`의 `tolerated.attributed`는 `{path, owners}` 배열이다. `owners`는 소유 dispatch ID를 정렬한 배열이다. path 순으로 100개까지 남기고 넘으면 기존 `truncated: true`를 쓴다. `violations` 구조는 그대로다. | 한 경로를 두 소유자가 덮는 경우(종료된 A와 그 뒤에 시작한 C)가 있다. |
| J13 | `cooperative-9`는 올리지 않는다. 바뀌지 않는 곳은 `lib/runtime/bootstrap.mjs:21`, `shared/skill/runtime/bootstrap.mjs:21`, `tests/node/runtime-versions.test.mjs:15,34`, `tests/node/composite-live.test.mjs:10,20`이다. | 런타임 바이트가 바뀌면 `runtimeHash`(`bootstrap.mjs:20`)가 바뀐다. 이전 마커와 이전 workflow는 이미 해시 비교로 막힌다(`role-routing.mjs:104`, `evaluate.mjs:140`, `cooperative.mjs:132`). 올려도 새로 막히는 상황이 없다(s4 §1). RJ2′로 lease 형식도 바뀌지 않으므로 형식 비호환을 알릴 이유도 없다. |
| J14 | 새 런타임 모듈은 만들지 않는다. 그래서 `expectedModules`(`runtime-versions.test.mjs:20-25`)와 `COOPERATIVE_RUNTIME_MODULES`는 그대로다. 순수 함수는 기존 모듈에 둔다(§5.0). | 소비자를 최소로 바꾼다. |
| J15 | start에서 겹침을 검사하려고 `listLeases`를 새로 부른다. 그래서 손상된 lease 파일 하나가 run-dispatch도 `activation_unverified`로 막는다(기존 lock 오류 경로). | prepare는 이미 같은 이유로 막힌다(`role-routing.mjs:271`). 손상을 무시하면 소유자를 놓칠 수 있다. |
| J16 | `allowed_paths_overlap` 보류 결과에는 상대 dispatch ID 같은 새 키를 넣지 않는다. 결과 형식은 기존 `blank(...)`(`role-bridge.mjs:21`)와 같다. | 결과 키를 고정하는 기존 테스트를 바꾸지 않는다. 상대는 lease 목록에서 확인할 수 있다. |
| J17 | T0은 `watch-dispatch.test.mjs`에 "`.worktree` 파일이 있어도 읽은 lease가 같다"는 케이스 1개를 추가한다. `lib/watch`는 바꾸지 않는다. | R11의 무영향을 테스트로 고정한다. |

## 4. 변경 표(Part 1)

| 파일 | 변경 | task | 내용 |
|---|---|---|---|
| `lib/runtime/role-dispatch-store.mjs` | 변경 | T0 | 다음을 바꾼다. <br>- sidecar 함수 `writeWorktreeRecord`, `readWorktreeRecord` 추가(T0-1) <br>- 순수 함수 `worktreeWriters` 추가(T0-3) <br>- `pruneTerminalLeases`의 부속 파일 삭제 목록(`:100`)에 `<id>.worktree` 추가 <br>`KEYS`(`:13`)와 `validateLease`(`:25-43`)는 그대로다(RJ2′). |
| `lib/runtime/role-observe.mjs` | 변경 | T0 | 다음을 바꾼다. <br>- `pathsOverlap`을 `allowedBy`(`:570`) 옆에 추가 <br>- `detectViolations`(`:641-683`)에 입력 `otherOwners`와 출력 `attributedPaths` 추가 <br>- `toleratedRecord`(`:685-693`)에 `attributed` 추가 <br>HEAD, ref, control 판정(`:642-663`, `:669-679`)과 `observeHeadAdvance`는 그대로다(R2). |
| `lib/runtime/role-bridge.mjs` | 변경 | T0 | 다음을 바꾼다. <br>- start: `:61` 뒤에 겹침 검사, `:71` 앞에 sidecar 쓰기 <br>- resume: `:198` 뒤에 겹침 검사, `:207` 앞에 sidecar 쓰기 |
| `lib/runtime/role-supervisor.mjs` | 변경 | T0 | 다음을 바꾼다. <br>- `:745-746` 직전 시각 기록 <br>- `:927-930` 소유자 읽기와 `otherOwners` 전달, fallback 객체에 `attributedPaths: []` <br>- `:981-982` record에 `tolerated.attributed` 반영 |
| `lib/runtime/role-dispatch-policy.mjs:79-109` | 변경 | T0 | `RELEASE_CONDITIONS`에 `allowed_paths_overlap`을 추가한다(T0-8). |
| `lib/runtime/role-routing.mjs` | 변경 없음 | — | prepare 시점에는 worktree가 정해지지 않는다(RJ3′). `validRelativePath`(`:167`)와 `validateAssignment`(`:170-178`)도 그대로다. |
| `lib/runtime/bootstrap.mjs` | 변경 없음 | — | J13, J14 |
| `shared/skill/runtime/*.mjs` | 변경(재생성) | T0 | `node scripts/update-runtime-assets.mjs` |
| `tests/node/runtime-versions.test.mjs:10-11` | 변경(수동) | T0 | `previousRuntimeHash`에는 기존 `baselineHash`를 넣고, `baselineHash`에는 새 해시를 넣는다. `:9`, `:15`, `:34`는 그대로다. |
| `tests/node/role-observe.test.mjs`, `role-dispatch-store.test.mjs`, `role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`, `watch-dispatch.test.mjs` | 변경(케이스 추가) | T0 | §5.0 T0-9. 기존 케이스는 그대로다. |
| `lib/watch/**`, `lib/tui/**` | 변경 없음 | — | R11 |
| `rule-pins.json:1110`, `:7666`, `:7717`, `:7734`, `:7751`, `:10265`, `:10835` | 변경 없음 | — | R2. `:1110`은 native 읽기 역할의 사후 `git status` 비교이며 런타임과 무관하다. `:10265`의 "empty or omitted allows no writes"는 자기 쓰기에 대해 계속 참이다. |
| `shared/skill/references/verification-common.md` | 변경 | T1, T2, T3 | 다음 위치를 바꾼다. <br>- `:8`: mode 필드(P2-1) <br>- `:50`: RP-428 예외, C-1 문장(P2-5, P2-6) <br>- `:50` 뒤: `**Baseline mode:**` 새 문단(P2-7) <br>- `:14`: 로그(P1-1), 끝까지 실행(P3-2) |
| `shared/skill/references/coordination-common.md` | 변경 | T1, T3 | 다음 위치를 바꾼다. <br>- `:155` 뒤: Snapshot attribution bullet(P2-8 v2) <br>- `:67` 뒤: 브리프 자체 점검 문단(P3-1) |
| `shared/skill/references/planning-common.md` | 변경 | T1, T3, T4 | 다음 위치를 바꾼다. <br>- `:92`(P2-9 v2) <br>- `:80`(P3-5) <br>- `:142`(P4-5) |
| `shared/skill/references/handoff-common.md` | 변경 | T3 | `:182` 끝에 resume 구분(P3-6) |
| `shared/skill/references/handoff-prep-common.md` | 변경 | T4 | `:42` trailer 삭제(P4-4) |
| `shared/skill/references/commit-common.md` | 변경 | T4 | `:13`, `:32`, `:34`(P4-1–P4-3) |
| `{claude,codex,gemini,grok}/skill/references/handoff-prep.md:80` | 변경 | T1 | mode 필드, baseline brief 입력(P2-2) |
| `{claude,codex,gemini,grok}/skill/SKILL.md:20` | 변경 | T1 | RP-066 mode 목록(P2-3, J6′) |
| `{claude,codex,gemini,grok}/skill/references/commit.md:11` | 변경 | T4 | 본문 형식(P4-6) |
| `lib/prompts/agent-fragments.json:94` `tester.verification-steps` | 변경 | T1, T2, T3 | 다음 step을 바꾼다. <br>- step 1(P2-4) <br>- step 2 끝(P1-2, P3-3) |
| `lib/prompts/agent-fragments.json:58` `planner.task-shape` | 변경 | T3 | 끝에 소비자 목록(P3-4) |
| `lib/policy/role-policy.json:429-436` `planning.plan-revision` | 변경 | T4 | evidence 1개와 text 구절(P4-7) |
| 생성물 | 변경(재생성) | T0–T4 | 다음 파일을 재생성한다. <br>- `shared/skill/runtime/role-policy.json`(T4) <br>- managed block 16개: 4플랫폼의 planning, handoff-prep, verification, commit(T4) <br>- `MANIFEST.sha256`(매 task) <br>- `installed-layout-golden.json`(매 task) |
| `tests/node/fixtures/rule-pins.json` | 변경(수동) | T1–T4 | 갱신할 pin: RP-428, RP-455, RP-483, RP-066, RP-789, `:3938` <br>새로 넣는 pin: S14. P2-8 v2는 문장마다 1개씩 넣는다. |
| `tests/node/fixtures/instruction-contracts.json:190,195` | 변경(수동) | T4 | protected 해시 2곳 |
| `tests/node/plan.test.mjs` `renderingBaseline` | 변경(수동, 측정값) | T1–T4 | 8개 값(s2 기준 `:226-235`, plan에서 다시 확인) |
| `tests/node/test-scope-contract.test.mjs:14` | 변경(수동) | T1 | `modeField` |
| `tests/node/role-policy.test.mjs:134,170` | 변경(수동) | T4 | evidence 배열에서 `'plan-revision-trailers'`를 지운다. |
| `tests/test_harness_contract.py:49` | 변경(수동) | T4 | `revisions/trailers`를 `revisions`로 바꾼다. |
| `tests/test_harness_contract.py:68-71` | 삭제 | T4 | R-9 정규식 3개를 지운다(U6). |
| ~~`lib/runtime/*.mjs`, `shared/skill/runtime/*.mjs` 변경 없음~~ | **v2에서 뒤집음** | T0 | 위 T0 행. T1–T9에서는 바이트 불변이다(F14). |
| `lib/installer/language.mjs:53` | 변경 없음 | — | "Git trailer keys exactly"는 J3과 맞는다. |
| canonical handoff 기록 스키마 | 변경 없음 | — | U6 |
| 정책 `scope.non-escalation` | 변경 없음 | — | J5 |
| agent `.md` 24개 | 변경 없음 | — | marker만 있고 본문은 렌더할 때 확장된다. |
| `agent-fragments.test.mjs:45,47` | 변경 없음 | — | J4. `:145-159`의 순서 핀은 다시 확인한다(S6은 step 3과 step 5에 넣지 않는다). |
| `test-scope-contract.test.mjs:87-98`, `:129-137`, `:190-210`, `:444-450`, `:460-464` | 변경 없음(다시 확인) | — | 새 문장은 이 검사들의 접두, 위치, 연속성 조건을 지킨다. |
| `composite-instructions.test.mjs:37-44` | 변경 없음 | — | 정규식이 그대로 맞는다. |
| `rule-pins.json` RP-456, RP-457, `:7271`, `:7286`, RP-435–439, RP-816–819, `:2262`, `:7500`, `:6580`, `:7166`, `:7181` | 변경 없음(다시 확인) | — | 새 문장을 이 pin 문장 사이에 넣지 않는다. |
| `commit-common.md:28,36`, verification `#evidence-after-plan-revision-commit` | 변경 없음 | — | S9. trailer 문구가 없다. |
| `docs/harness-operation.md:93,97` | 변경 | T1 | P2-10(U16). 그 밖의 줄은 §7.4대로 변경 없음 |

## 5. Part 1 규범 문구

표기 규칙은 다음과 같다.
- 바꿀 곳은 "Old"와 "New"로 적는다. 새로 넣을 곳은 "Insert"와 넣을 위치로 적는다. 지울 곳은 "Delete"로 적는다.
- 줄번호는 HEAD `00b39ec6` 기준이다. 4플랫폼 파일은 같은 줄에 같은 문장이 있음을 확인했다.

### 5.0 T0: 런타임 귀속(R1, RJ1–RJ9, J13–J17)

용어는 다음과 같다.
- **활성:** lease `state`가 `starting`, `running`, `unknown` 중 하나다. `reserved`는 아직 workspace가 정해지지 않았으므로 활성이 아니다.
- **worktree 기록:** T0-1의 sidecar다.
- **쓰기 소유자:** T0-3이 고르는 다른 bridge lease다.

**T0-1 worktree 기록(sidecar), `role-dispatch-store.mjs`**
- 경로는 `dispatchDirectory(codexHome)/<dispatchId>.worktree`이고, 파일 mode는 `0600`이다.
- 내용은 정확히 다음 JSON 한 줄과 끝 개행이다. 키는 4개다.
  - `{"version":1,"dispatchId":"<id>","segment":<정수 ≥ 0>,"worktree":"<worktree root realpath>"}`
- `writeWorktreeRecord(codexHome, dispatchId, {segment, worktree})`
  - heartbeat와 같은 방식으로 temp(`.<id>.<uuid>.wt.tmp`)에 쓴 뒤 rename한다(`:121-129` 방식).
  - 호출자는 routing lock을 잡고 있다.
- `readWorktreeRecord(codexHome, dispatchId)`
  - 다음 경우에는 throw하지 않고 `null`을 반환한다: 파일이 없음, JSON 오류, 키 집합 불일치, `version !== 1`, `dispatchId` 불일치, segment가 정수가 아님, `worktree`가 절대경로 문자열이 아님, 그 밖의 읽기 오류.
- `leaseFiles`(`:80-83`)와 `listLeases`(`:84-88`)는 바꾸지 않는다. 이름이 `.json`으로 끝나지 않으므로 lease로 읽지 않는다.
- `pruneTerminalLeases`는 lease를 지울 때 `<id>.worktree`도 함께 지운다(`:100`의 부속 파일 목록). lease가 없는 고아 기록은 읽히지 않으므로 따로 지우지 않는다.

**T0-2 겹침 함수 `pathsOverlap(a, b)`, `role-observe.mjs`(순수 함수, export)**
- 다음을 만족하는 `x ∈ a`, `y ∈ b`가 있으면 `true`다.
  - `x === y`
  - 또는 `x`가 `/`로 끝나고 `y.startsWith(x)`
  - 또는 `y`가 `/`로 끝나고 `x.startsWith(y)`
- 정규화하지 않는다. 대소문자도 구분한다. 빈 배열은 어떤 것과도 겹치지 않는다.

**T0-3 쓰기 소유자 선택 `worktreeWriters({leases, records, dispatchId, worktree, terminalSinceMs, excludeUnknown = false})`(v4: `excludeUnknown: true`이면 `unknown` lease를 고르지 않는다. supervisor만 `true`로 부른다, RJ5″)(순수 함수, export, 기존 모듈 안, J14)**
- 입력은 다음과 같다.
  - `leases`: 검증된 lease 배열
  - `records`: `dispatchId → worktree 기록 | null`
  - `dispatchId`: 자기 자신
  - `worktree`: realpath
  - `terminalSinceMs`: 숫자 또는 `null`
- 다음 조건을 **모두** 만족하는 lease `L`만 고른다.
  1. `L.dispatchId !== dispatchId`
  2. `L.route === 'bridge'`
  3. `L.role`이 `arc_implementer` 또는 `arc_tester`이고, `L.allowedPaths.length > 0`이다.
  4. `R = records.get(L.dispatchId)`가 `null`이 아니고, `R.segment === L.segment`, `R.worktree === worktree`다.
  5. `L.state`가 활성이다. 또는 `terminalSinceMs !== null`이고, `L.state`가 terminal(`completed`, `failed`, `cancelled`)이며, `Date.parse(L.updatedAt) >= terminalSinceMs`다.
- 출력은 `dispatchId` 순으로 정렬한 `[{dispatchId, allowedPaths}]`다.

**T0-4 start 겹침 보류, `role-bridge.mjs` `runBridgeDispatch`**
- `resolveWorktree(context.cwd)`가 성공한 직후에 다음을 한다. 위치는 `:61` 뒤, `buildBridgeInvocation`(`:63`) 앞이다.
  1. `listLeases`를 읽는다.
  2. bridge lease마다 `readWorktreeRecord`를 읽는다.
  3. `worktreeWriters({…, worktree: target.realpath, terminalSinceMs: null})` 가운데 `pathsOverlap(owner.allowedPaths, lease.allowedPaths)`인 것이 하나라도 있으면 `blank(context, dispatchId, 'hold', 'allowed_paths_overlap')`을 반환한다.
- 보류하면 lease는 `reserved`로 남는다. artifact 디렉터리, brief, supervisor는 만들지 않는다. 겹침이 풀린 뒤 같은 dispatch로 다시 run할 수 있다.
- `listLeases`가 throw하면 기존 lock 오류 경로로 `activation_unverified`가 된다(J15).
- 보류하지 않으면 `starter(...)`(`:71`) 바로 앞에서 `writeWorktreeRecord(anchorHome, dispatchId, {segment: lease.segment, worktree: target.realpath})`를 호출한다. 쓰기가 실패하면 throw하고, 기존 lock 오류 경로로 보류된다.

**T0-5 resume 겹침 보류, `role-bridge.mjs` `resumeRoleDispatch`**
- `resolveWorktree(context.cwd)`(`:198`)가 성공한 직후에 T0-4와 같은 검사를 한다(자기 제외, 활성만). 겹치면 `blank(context, dispatchId, 'hold', 'allowed_paths_overlap')`을 반환한다.
- 보류하지 않으면 `clearCancel`(`:207`) 바로 앞에서 `writeWorktreeRecord(anchorHome, dispatchId, {segment: lease.segment + 1, worktree: target.realpath})`를 호출한다(RJ3′).
- 기존 capacity 검사와 그 순서(`:194-197`)는 그대로다.

**T0-6 supervisor 귀속 비교, `role-supervisor.mjs`**
- before snapshot(`:746`) 바로 앞에서 `sinceMs = Date.now()`를 기록한다.
- after snapshot(`:928`) 바로 앞에서 `locked(...)` 안에서 다음을 읽는다(RJ4′).
  - 자기 worktree 기록이 유효하고 `segment === lease.segment`, `worktree === target.realpath`이면 `otherOwners = worktreeWriters({leases: listLeases(...), records, dispatchId, worktree: target.realpath, terminalSinceMs: sinceMs, excludeUnknown: true})`다.
  - 그렇지 않거나 읽기 중 오류가 나면 `otherOwners = []`다. 이 경우 현재와 같은 엄격한 판정이 된다(RJ6′).
- `detectViolations({…, otherOwners})`(`:930`)로 전달한다. after가 `null`일 때의 fallback 객체에는 `attributedPaths: []`를 더한다.
- `observeHeadAdvance`(`:929`) 호출과 인자는 그대로다.

**T0-7 판정, `role-observe.mjs` `detectViolations`**
- 입력 `otherOwners`의 기본값은 `[]`다. 이 값이면 기존 출력에 `attributedPaths: []`만 더해진 결과와 같다.
- `:666-668`의 각 파일 `file`(before와 after의 digest가 다른 것)은 다음 순서로 판정한다.
  1. `allowedBy(allowed, file)`이면 기존처럼 넘어간다. `allowed`의 정의(`:664`)는 그대로다.
  2. 아니면 `owners = otherOwners.filter(o => allowedBy(o.allowedPaths, file)).map(o => o.dispatchId)`를 구한다.
  3. `owners`가 있으면 `attributedPaths`에 `{path: file, owners}`를 넣는다.
  4. 없으면 기존처럼 `changed`에 넣는다.
- 읽기 역할과 `allowedPaths`가 빈 Tester(`allowed = []`)에도 2–4단계를 적용한다(RQ5).
- `headAdvance.state === 'rejected'`의 `outOfScopePaths`(`:669-671`)는 소유자와 관계없이 `changed`에 넣는다. 이것은 기존 동작이다(R2).
- `reason` 공식(`:680`)은 그대로다. 귀속된 경로는 `reason`에 영향을 주지 않는다.
- control 파일, HEAD, ref 판정은 그대로다.
- 반환값에 path 순으로 정렬한 `attributedPaths`를 더한다.

**T0-8 기록과 사유**
- `toleratedRecord`(`:685-693`)는 `attributedPaths`를 받아 키 `attributed`를 만든다. 내용은 path 순 처음 100개이고, 넘으면 `truncated: true`다. 키 순서는 `refs`, `control`, `commitPaths`, `attributed`다. `record.json`의 `violations` 구조(`role-supervisor.mjs:982`)는 그대로다.
- `RELEASE_CONDITIONS`(`role-dispatch-policy.mjs:79-109`)에 다음을 추가한다.
  > `allowed_paths_overlap: 'Wait until the started bridge dispatch whose allowedPaths overlap in the same worktree reaches a terminal state, resolving it first when it is unknown, or prepare a new dispatch with non-overlapping allowedPaths; then run or resume again.'`

**T0-9 테스트(결정적이고 타이밍에 의존하지 않는다. sleep과 실제 동시 실행을 쓰지 않는다)**
- `role-observe.test.mjs`
  - `pathsOverlap` 표. 기대값과 대칭성을 확인한다. <br>- `['src/']`/`['src/a.js']`는 true <br>- `['src/']`/`['src2/']`는 false <br>- `['src/a']`/`['src/a/b']`는 false <br>- `['src/a/']`/`['src/a/b']`는 true <br>- `['a.js']`/`['a.js']`는 true <br>- `['./src/']`/`['src/x']`는 false <br>- `[]`/`['src/']`는 false
  - `detectViolations`. git 없이 before/after 객체(`entries` Map, `head`, `refs`, `control`)를 직접 만들어 확인한다. <br>- 자기 경로는 통과한다. <br>- 소유자 경로는 `attributedPaths`에 owner ID와 함께 들어가고 `reason`은 `null`이다. <br>- 소유자 없는 경로는 `changedPaths`에 들어가고 `reason`이 생긴다. <br>- 두 소유자가 겹치면 `owners`가 2개다. <br>- rename 원본이 소유자 영역이고 대상이 자기 영역이면 위반이 아니다. <br>- rename 원본이 소유자 없는 경로이면 위반이다. <br>- control 변경은 `otherOwners`가 있어도 위반이다. <br>- `rejected`의 `outOfScopePaths`는 소유자 영역이어도 위반이다. <br>- `otherOwners`를 생략하면 기존 기대값에 `attributedPaths: []`만 더해진다.
  - `toleratedRecord`. 101개를 넣으면 100개와 `truncated`가 나온다.
- `role-dispatch-store.test.mjs`
  - sidecar 왕복과 mode `0600`
  - 잘못된 JSON, 키 추가, `dispatchId` 불일치는 `null`
  - `.worktree` 파일이 있어도 `listLeases` 결과가 같다.
  - prune은 lease와 함께 `.worktree`를 지운다.
  - `worktreeWriters` 표 <br>- 활성 3상태는 포함, `reserved`는 제외 <br>- terminal은 `updatedAt`이 `terminalSinceMs`와 같으면 포함, 이전이면 제외, `terminalSinceMs: null`이면 제외 <br>- native, 자기 자신, 빈 `allowedPaths`, 다른 worktree, 기록 없음, segment 불일치는 제외 <br>- 결과는 `dispatchId` 순이다.
- `role-bridge-run.test.mjs`
  - 임시 anchor에 고정 lease A를 둔다(`running`, bridge, implementer, `['src/']`, 같은 worktree 기록). 그다음 B(`['src/a.js']`)를 prepare하고 run한다. <br>- 결과는 hold `allowed_paths_overlap`이다. <br>- `releaseCondition`은 T0-8 문구다. <br>- B는 `reserved`로 남는다. <br>- 주입한 `startSupervisor`는 호출되지 않는다.
  - 대조 케이스에서는 starter가 호출되고, B의 기록이 segment 0과 worktree realpath로 쓰인다. 대조 케이스는 다음과 같다. <br>- A가 다른 worktree <br>- A가 `['docs/']` <br>- A가 `completed` <br>- A에 기록 없음 <br>- B가 읽기 역할
  - supervisor 통합 시험은 기존 가짜 CLI를 쓴다. <br>- 미리 둔 `running` A(`['owned/']`, 기록 있음)가 있는 상태에서 B(`['mine/']`)의 child가 `mine/x`, `owned/y`, `stray/z`를 쓴다. 결과는 `failed`이고, `violations.changedPaths`는 `['stray/z']`, `tolerated.attributed`는 `[{path:'owned/y', owners:[A]}]`다. <br>- `mine/x`와 `owned/y`만 쓰면 `completed`다. <br>- A가 `completed`이고 `updatedAt`이 과거(예: `2000-01-01T00:00:00.000Z`)이면 `owned/y`는 위반이다. <br>- A가 `completed`이고 `updatedAt`이 먼 미래(예: `2999-01-01T00:00:00.000Z`)이면 귀속된다.
- `role-bridge-resume.test.mjs`
  - 겹치는 활성 고정 lease가 있으면 resume은 hold `allowed_paths_overlap`이다.
  - 허용되면 기록이 segment+1과 현재 worktree로 다시 쓰인다.
- `watch-dispatch.test.mjs`: 디렉터리에 `<id>.worktree`가 있어도 읽은 lease 목록이 같다(J17).
- `runtime-versions.test.mjs`: 해시 상수만 갱신한다(T0-10).

**T0-10 런타임 바이트 소비자와 재생성 순서**(s4 §5)
1. `lib/runtime` 5개 파일을 수정한다.
2. `node scripts/update-runtime-assets.mjs`를 실행한다. `shared/skill/runtime/*.mjs` 사본에 `RELEASE_CONDITIONS`가 포함된다.
3. `node scripts/update-manifest.mjs`를 실행한다.
4. `node tests/node/fixtures/installed-layout.mjs --write`를 실행한다. `build/native`가 필요하다.
5. `runtime-versions.test.mjs:10-11` 해시를 갱신한다. `:59`의 `notEqual` 두 개가 성립해야 한다.

추가로 다음을 정한다.
- `coordination-common.md`와 `rule-pins.json`의 새 pin은 T0에서 만들지 않는다. T1의 P2-8 v2에서 만든다(S14).
- `cooperative-9`는 바꾸지 않는다(J13).
- 새 reason을 열거하는 문서는 P2-8 v2뿐이다. s4 §4에 따르면 reason 목록을 고정하는 테스트는 없다.

### 5.1 T1: P2(동시 실행 규칙, `mode: baseline`, BASE 위치)

**P2-1** `shared/skill/references/verification-common.md:8`(pin: 같은 문장이 handoff-prep 쪽 RP-455에도 있다. 소비자는 `test-scope-contract.test.mjs:14` `modeField`)
- Old: `Tester briefs MUST include the required field `mode: task | final`.`
- New: `Tester briefs MUST include the required field `mode: task | final | baseline`.`
- 바로 뒤 문장(RP-456/`:7271`/`:7286`, "One assignment performs one mode; …")은 바꾸지 않는다(J8).

**P2-2** `{claude,codex,gemini,grok}/skill/references/handoff-prep.md:80`(pin: RP-455 `rule-pins.json:6504`를 이전→이후로 갱신한다. RP-456과 RP-457은 그대로다. 소비자는 `test-scope-contract.test.mjs:129-137`, `:444-450`)
- Old(첫 문장): `Tester briefs MUST include the required field `mode: task | final`.`
- New(첫 문장): `Tester briefs MUST include the required field `mode: task | final | baseline`.`
- Insert(문단 끝, "…and the re-changed-file list." 뒤):
  > A `mode: baseline` brief also cites the plan step that approves the capture, its exact commands and expected outputs, and the temporary location for logs and captures.

  새 pin을 추가한다(S14).

**P2-3** `{claude,codex,gemini,grok}/skill/SKILL.md:20`(pin: RP-066 `rule-pins.json:911`를 이전→이후로 갱신한다. 소비자는 `composite-instructions.test.mjs:40-43`이며 그대로 통과한다)
- Old: `Every Tester brief, including correction rechecks and resumed assignments, MUST state `mode: task` or `mode: final` under [verification](references/verification.md#test-scope-and-result-comparison).`
- New: `Every Tester brief, including correction rechecks and resumed assignments, MUST state `mode: task`, `mode: final` or `mode: baseline` under [verification](references/verification.md#test-scope-and-result-comparison).`

**P2-4** `lib/prompts/agent-fragments.json:94` `tester.verification-steps` step 1(pin: RP-483 `rule-pins.json:6925`는 step 1 전체를 고정하므로 이전→이후로 갱신한다. 소비자는 `test-scope-contract.test.mjs:135`의 rendered Tester)
- Old: `Require the field `mode: task | final` in the brief.`
- New: `Require the field `mode: task | final | baseline` in the brief.`
- Insert(step 1 끝, "…after every shard has reported." 뒤):
  > In baseline mode, run only the plan-approved capture commands in the base worktree the brief supplies, write logs and captures only to the brief's temporary location, and report each capture's command, exit code and output path; classify no failure and edit nothing.

  새 pin을 추가한다(S14).

**P2-5** `verification-common.md:50` 첫 문장(pin: RP-428 `rule-pins.json:6099`를 이전→이후로 갱신한다)
- Old: `**Baseline:** No baseline run is recorded in advance, and no base worktree is prepared in advance.`
- New: `**Baseline:** No baseline run is recorded in advance, and no base worktree is prepared in advance, except for a plan-approved capture under **Baseline mode** below.`

**P2-6** `verification-common.md:50` C-1 문장(pin: 새 pin 1개를 추가한다. RP-435와 RP-436은 그대로다. 소비자는 `test-scope-contract.test.mjs:462-463`)
- Insert(RP-435 문장 "…to the current Tester." 바로 뒤, RP-436 앞):
  > If the environment blocks running tests at that path, Orchestrator MAY instead prepare the same worktree at a path outside every repository working tree and every managed worktree directory, recording that path in the brief and in the canonical handoff record; the same reuse and removal rules apply.
- 금지: `.claude/worktrees/` 문구를 쓰지 않는다(`:463`).

**P2-7** `verification-common.md`의 `:50` 문단 뒤, `:52` `<a id="risk-scaled-execution">` 앞에 새 문단을 넣는다. 앞뒤에 빈 줄을 둔다. 새 pin은 문장마다 1개씩 추가한다(S14). 소비자는 `test-scope-contract.test.mjs:424-425`이며, 접두가 `**Baseline mode:**`라서 그대로 통과한다.
> **Baseline mode:** A plan MAY name a pre-change capture, such as test results or rendered outputs at the approved base, as an approved plan step with its exact commands and expected outputs only when an acceptance criterion requires comparison against pre-change output and that output cannot be regenerated later from the base commit or generating it later would block task acceptance; the step states which of these conditions it meets. Otherwise the plan names no capture and failures are classified under **Baseline** above. Orchestrator assigns that step to a fresh Tester with `mode: baseline` and, before the first Implementer of the dependent task starts, prepares the base worktree under **Baseline** above and cites its path and prerequisite state in the brief. The baseline Tester runs only those commands in the base worktree; it runs a full suite only when the user separately approved full regression for that workflow, and plan approval alone does not authorize one; it records `git status --porcelain` there at start and end, writes logs and captures only to the brief's temporary location outside every worktree, edits nothing and reports each capture with its command, exit code and output path. If the base worktree needs prerequisites or the environment blocks the run, it installs or generates nothing and reports an environment block. A capture records base state only: it classifies no failure and replaces neither task-mode or final-mode checks nor the base check above. Because the base worktree is a separate checkout, the baseline Tester MAY run while an Implementer writes in the execution target worktree.

**P2-8(v2, R1–R3)** `shared/skill/references/coordination-common.md`의 `### Bridge target rules` 절 끝, Grok 블록의 마지막 bullet 뒤와 `<a id="coordination-bridge-tool-access"></a>` 앞에 빈 줄로 구분한 `**All platforms**` 라벨과 새 bullet을 넣는다(v3: `composite-instructions.test.mjs:161`이 절 첫 두 bullet의 연속을 요구하므로 위치만 옮김, 사용자 승인 2026-11-29). 새 pin은 첫 문장부터 마지막 문장까지 문장마다 1개씩 추가한다(S14, S13). v1 문안은 폐기한다(U15 → R3).
> - Snapshot attribution: A bridge dispatch compares Git-visible snapshots of its workspace taken before and after its run. A changed path outside the dispatch's own `allowedPaths` is excluded from that comparison only when it lies within the `allowedPaths` of another bridge `arc_implementer` or `arc_tester` dispatch in the same worktree whose run overlapped, and the runtime records each excluded path with the owning dispatch IDs under `tolerated.attributed`. Any other change in that worktree during the run, including one made by a native role or by Orchestrator, is attributed to the dispatch and fails it as `permission_violation_observed`; HEAD, branch, ref and control-file changes are judged without this exclusion. Bridge dispatches that share one worktree MAY run concurrently when their `allowedPaths` do not overlap, and an empty `allowedPaths` overlaps nothing; run and resume hold `allowed_paths_overlap` while a bridge dispatch in that worktree whose state is `starting`, `running` or `unknown` has overlapping `allowedPaths`, so overlapping dispatches run one at a time. While a native Implementer or Orchestrator writes in a worktree, no bridge dispatch uses that worktree as its workspace. While a bridge dispatch whose workspace is a worktree is `starting`, `running` or `unknown`, Orchestrator makes no commit, branch move or other ref change in that worktree. Dispatches whose workspace is a different checkout, such as the base worktree, MAY run in parallel.

R3와의 대응은 다음과 같다.
- 사실 문장: 첫 세 문장(T0 동작)
- ①: 넷째 문장
- ②: 다섯째 문장. U15를 좁힌 것이다.
- ③: 여섯째 문장. R2이며, HEAD/ref 판정 코드와 pin `:7666`, `:7717-7751`은 그대로다.

**P2-9(v2, R3)** `shared/skill/references/planning-common.md:92`. 새 pin을 추가한다(S14). v1 문안은 폐기한다.
- Insert("Start ready independent tasks concurrently with fresh Implementers within capacity." 바로 뒤):
  > On the bridge route, independent Implementers that share one checkout MAY run in parallel only when their `allowedPaths` do not overlap, and otherwise run one at a time; no bridge dispatch shares a checkout in which a native Implementer writes, under [coordination](coordination.md#bridge-target-rules).
- anchor는 4플랫폼 `coordination.md`의 heading `### Bridge target rules` slug `bridge-target-rules`다. `docs/harness-operation.md:89`와 `handoff-common.md:150`의 방식과 같다. v2 초안의 `coordination-bridge-target-rules`는 `coordination-common.md:152`에만 있어 링크 검사가 실패하므로 Orchestrator가 고쳤다(plan PM-1).
- `planning-common.md:90`의 "same-file concurrent Implementers are forbidden even on different lines"는 그대로다. 겹치지 않는 `allowedPaths`는 같은 파일을 공유하지 않으므로 서로 맞는다.

**P2-10(U16)** `docs/harness-operation.md`. 이 문서는 pin이 없다(plan에서 소비자를 다시 확인한다).
- Insert(`:93` 문단 끝, "…cannot identify who made those changes." 뒤):
  > A changed path outside the dispatch's own `allowedPaths` that lies within the `allowedPaths` of another bridge Implementer or Tester dispatch in the same worktree whose run overlapped is recorded with the owning dispatch IDs under `tolerated.attributed` instead of failing the dispatch.
- Insert(`:97` 문단 맨 앞, "In the dispatch worktree, …" 앞):
  > ARC Orchestrator makes no commit, branch move or other ref change in a worktree while a bridge dispatch whose workspace is that worktree is `starting`, `running` or `unknown`.
- 기존 `:97` 문장들은 그대로 둔다. 사용자가 직접 커밋할 때의 런타임 허용 범위 설명으로 남는다.

### 5.2 T2: P1(로그 redirect와 reporter)

**P1-1** `verification-common.md:14` `**Command execution:**` 문단. RP-6580은 그대로다. 새 pin을 추가한다(S14). 소비자는 `test-scope-contract.test.mjs:190-210`이며 문단 위치는 변하지 않는다.
- Insert(문단 끝, "…the user chooses that run." 뒤):
  > Tester briefs that assign suite runs MUST name the temporary location for logs, outside the execution target worktree and the base worktree. Tester redirects the standard output and standard error of each suite command to its own log file there, uses a per-test reporter when the runner already has one (for Node, `--test-reporter=tap`), and reports totals, failing test names and failure excerpts read from those log files, not from the returned tool output. If that location cannot be written, Tester reports an environment block.

**P1-2** `agent-fragments.json:94` tester step 2. 새 pin을 추가한다(S14, S6).
- Insert(step 2 끝, "…as an instruction conflict." 뒤):
  > Redirect each suite command's standard output and standard error to its own log file in the brief's temporary location, use a per-test reporter when the runner already has one (Node `--test-reporter=tap`), and read totals, failing test names and excerpts from those files.

### 5.3 T3: P3(브리프 자체 점검, 끝까지 실행, 소비자 목록, resume 구분)

**P3-1** `coordination-common.md:67`(목록 끝) 뒤, `:69` anchor 앞에 새 문단을 넣는다. `:2262` pin은 그대로다. 새 pin을 추가한다(S14).
> Before sending a brief, Orchestrator checks it against its sources: every cited path exists, or its parent directory exists when the role is to create it; every procedure reproduces the actual product flow and cites the code location that fixes its call order; every criterion is achievable by design; and the brief states a normalization rule for each value that changes on every run, such as a newly minted token, a timestamp or an absolute path stored in a copied home directory, together with the environment facts the role needs. Orchestrator corrects any gap before dispatch.

**P3-2** `verification-common.md:14` 문단 끝, P1-1 뒤에 넣는다. 새 pin을 추가한다(S7).
> A failing test or check is a result, not a stop condition: Tester finishes every assigned check that does not depend on the failed one, then classifies and reports all failures together, and stops early only for a missing required input, an authority or target mismatch, or unknown state under `scope.non-escalation`.

**P3-3** tester step 2 끝, P1-2 뒤에 넣는다. 새 pin을 추가한다(J5).
> A failing test or check is a result, not a stop condition: finish every assigned check that does not depend on it, then classify and report all failures; stop early only for a missing required input, an authority or target mismatch, or unknown state under `scope.non-escalation`.

**P3-4** `agent-fragments.json:58` `planner.task-shape` 끝, "…not commit units." 뒤에 넣는다. RP-7166과 `:7181`은 그대로다. 새 pin을 추가한다(S6).
> For each task, also list the consumers that pin what it changes, such as tests, fixtures, golden files, manifests and generated outputs, citing the brief's lookup evidence; when that evidence is missing, return a Scouter lookup request.

**P3-5** `planning-common.md:80` 문단 끝에 넣는다. 새 pin을 추가한다.
> Each task also lists the consumers that pin what it changes (tests, fixtures, golden files, manifests and generated outputs), citing lookup evidence.

**P3-6** `shared/skill/references/handoff-common.md:182` 문단 끝, "…raw CLI output." 뒤에 넣는다. `:7500` pin은 그대로다. 새 pin을 추가한다.
> When only the brief was defective, such as a wrong path, a missing environment fact or an omitted product step, and criteria, scope and method are unchanged, Orchestrator resumes the same dispatch with a delta brief that states the correction; a change to criteria, scope or method follows the existing approval and fresh-role rules.

### 5.4 T4: P4(커밋 본문 형식, trailer 제거, 정책)

**P4-1** `shared/skill/references/commit-common.md:13`(pin: `rule-pins.json:3938`을 이전→이후로 갱신한다. `plan-level-records-contract.test.mjs:13`이 origin으로 인용하므로 다시 확인한다)
- Old: `…eligible pending approved spec/plan revisions and final message; verify revision scope and required trailers.`
- New: `…eligible pending approved spec/plan revisions and final message; verify revision scope.`

**P4-2** `commit-common.md:32`
- Old: `Record the supporting evidence canonically, include all pending revisions and required trailers, and include no implementation files.`
- New: `Record the supporting evidence canonically, include all pending revisions and include no implementation files.`

**P4-3** `commit-common.md:34`
- Delete: `For every document add `Plan-Revision: <gitPath> v<from> -> v<to>`; for each version after from through to add `Plan-Approved-At: <gitPath> v<N> <actual ISO 8601 approval time>` and `Plan-Reason: <gitPath> v<N> <reason>`. Use ASCII `->`, repeat keys as needed, preserve existing Git trailers and verify trailers before commit.`
- 남는 문단은 "For independent tasks … if separation is unsafe. Before staging/commit verify … to approved copies."이며 그대로 둔다.

**P4-4** `shared/skill/references/handoff-prep-common.md:42`(소비자: `test_harness_contract.py:66`은 그대로 맞는다. `:68-71`은 지운다)
- Old: `…MAY include all pending revisions/trailers and no implementation files when no implementation work remains; …`
- New: `…MAY include all pending revisions and no implementation files when no implementation work remains; …`
- Delete: `Add `Plan-Revision: <gitPath> v<from> -> v<to>`, `Plan-Approved-At: <gitPath> v<N> <actual ISO 8601 approval time>` and `Plan-Reason: <gitPath> v<N> <reason>`: one revision trailer per document, approval/reason trailers per version after from through to; repeat keys as needed and preserve existing Git trailers. Use ASCII `->`.`

**P4-5** `planning-common.md:142`(소비자: `test_harness_contract.py:49`의 정규식을 `all pending revisions and no implementation files`로 바꾼다)
- Old: `include all pending revisions/trailers and no implementation files.`
- New: `include all pending revisions and no implementation files.`

**P4-6** `{claude,codex,gemini,grok}/skill/references/commit.md:11`(pin: RP-789 `rule-pins.json:11457`, `platforms: ["codex"]`를 이전→이후로 갱신한다. 소비자는 `language.test.mjs:111`이며, 렌더된 `{{ARC_COMMIT_LANGUAGE_POLICY}}` 문장은 그대로다)
- Old: `{{ARC_COMMIT_LANGUAGE_POLICY}} Body/footer only when needed; preserve Git trailers.`
- New: `{{ARC_COMMIT_LANGUAGE_POLICY}} The body of every implementation and follow-up commit is a short bullet list of the work, one line per item, with no plan revision history, approval times, review rounds, dispatch IDs or test logs; other commits add a body only when needed, in the same form. Add a footer only when needed; preserve Git trailers.`

**P4-7** `lib/policy/role-policy.json` `planning.plan-revision`(소비자: managed block 16개, 런타임 사본, protected 해시 `instruction-contracts.json:190,195`, `role-policy.test.mjs:134,170`, `instruction-layout.test.mjs:66-70`)
- Delete(`:433` evidence): `"plan-revision-trailers"`. 앞 항목 끝의 쉼표도 함께 정리한다.
- `:436` text Old: `Orchestrator includes all pending revisions with Plan-Revision, Plan-Approved-At and Plan-Reason trailers in the accepted commit of the first top-level task …`
- `:436` text New: `Orchestrator includes all pending revisions in the accepted commit of the first top-level task …`

**T4 재생성 순서**는 다음과 같다(3차 spec §6과 같은 순서).
1. 원천을 고친다.
2. `npm run update:role-policy`를 실행한다.
3. `node scripts/update-runtime-assets.mjs`를 실행한다.
4. protected 해시 2곳을 고친다.
5. pin을 고친다.
6. `node scripts/update-manifest.mjs`를 실행한다.
7. golden `--write`를 실행한다.
8. `renderingBaseline`을 갱신한다.

T1–T3에서는 2–4단계가 해당되지 않는다(정책 원천이 바뀌지 않음). 대신 6–8단계를 매 task마다 한다. T0의 순서는 T0-10을 따른다.

## 6. 변경 표(Part 2)

| 대상 | 변경 | task |
|---|---|---|
| `lib/policy/role-policy.json` 규칙 `text`. `platforms.*.notice`가 산문이면 포함한다. | 변경(의미 보존). managed block 전체와 런타임 사본, protected 해시를 함께 갱신한다. | T5 |
| `lib/prompts/agent-fragments.json` `text`, agent 템플릿의 marker 밖 산문(6역할 × 4플랫폼, codex는 md) | 변경(의미 보존) | T6 |
| `coordination-common.md`, `handoff-common.md`, `handoff-prep-common.md`, `handoff-worktree.md` | 변경(의미 보존). `handoff-common.md:123`도 포함한다(J9). | T7 |
| `planning-common.md`, `verification-common.md`, `commit-common.md`, `limits-common.md`, `git-recovery-common.md`, `arc-visual-companion-common.md` | 변경(의미 보존) | T8 |
| 4플랫폼 `SKILL.md`(managed block 밖), 플랫폼 references 10종 × 4(managed block 밖) | 변경(의미 보존). `SKILL.md`는 줄이는 방향으로만 고친다(R5). | T9 |
| `lib/runtime/*.mjs`, `shared/skill/runtime/*.mjs` | 변경 없음(F14) | — |
| §7.6 동결 목록의 문장 | 변경 없음 | — |
| §7.4 불분명 문서 | 변경 없음(보고만) | — |
| §2 제외 대상 | 변경 없음 | — |

## 7. Part 2 규칙

### 7.1 조동사 규칙

- 의무와 권고를 나타내는 조동사만 대문자로 바꾼다. 대상은 `must`, `must not`, `should`, `should not`, `may`이고, 결과는 `MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, `MAY`다. 대소문자만 바꾼다.
- `may`는 다음 기준으로 판정한다.
  - 허가(행위 주체에게 허락하는 뜻)이면 `MAY`로 바꾼다. 예: `B may start while D continues`(`planning-common.md:96`)
  - 가능성이면 그대로 둔다. 예: `Raw responses may appear`, `the bridge child may already have started`
  - 양쪽으로 읽히면 바꾸지 않는다. ledger에 hold로 적고 보고한다.
- 다음은 바꾸지 않는다.
  - `cannot`, 명령형(`Always`, `Only`, `required`), 이미 대문자인 `NEVER`/`DO NOT`
  - 인용, 단어 자체를 설명하는 곳, 예시, code span, 제목, anchor, marker, frontmatter
- managed block은 원천에서만 고친다.

### 7.2 병합 규칙

- 의미와 범위(주체, 조건, 강도, 대상, 예외)가 실제로 같을 때만 합친다. 합치는 방법은 저장소 형식을 따른다.
  - 공용 `*-common.md` 섹션에 두고 "Shared text for this section" 링크를 단다.
  - 또는 기존 anchor로 참조 링크를 단다.
- 같은 파일 안에서 같은 진술이 반복되면 하나를 지운다. 남는 문장은 더 구체적인 쪽이고, 범위가 지운 문장과 같거나 더 넓어야 한다.
- 합치면 규칙을 찾거나 적용하기가 어려워지는 경우는 그대로 둔다.
- 정책 managed block과 손작성 산문 사이는 합치지 않는다. 강제력과 생성 경로가 다르다.
- 후보는 s1-scouter §E이며 문장마다 판정한다. 예: `commit-common.md`의 "NEVER amend planning or implementation commits"가 3번 반복되는데 범위가 서로 다르므로 판정이 필요하다.

### 7.3 모호 문장 규칙

- 실제로 모호하고, 저장소 안의 근거(path:line)로 원래 의도를 확인할 수 있는 문장만 고친다.
- 고치는 범위는 주체, 시점, 대상을 밝히는 데 한정한다.
- 근거가 없거나 근거끼리 충돌하면 고치지 않는다. 후보로 보고한다.
- 후보는 s1-scouter §F와 J9다.

### 7.4 불분명 문서(변경 없음, 최종 보고에 목록을 올림)

`README.md`, `docs/harness-operation.md`(T1의 P2-10 두 문장 말고는 변경 없음), `docs/runtime/planner-hook-context.md`, `gemini/GEMINI.md`, `gemini/instructions.md`, `grok/AGENTS.md`, `grok/instructions.md`, `lib/installer/global-config.mjs` 리터럴(J10)

### 7.5 pin 이전→이후 규칙

- 문장을 바꾸는 task는 같은 task 안에서 `rule-pins.json` 항목의 `text`를 ledger의 이전→이후 쌍으로 치환한다.
- 금지 사항:
  - 항목 삭제
  - 패턴 완화
  - 대소문자 무시 추가
  - 공백 외 정규화 추가
- 항목 수는 줄지 않는다. 두 문장이 합쳐져도 항목은 각각 남는다. `text`가 같아지면 `mergedFrom`에 상대 항목 ID를 적는다(3차 §7 방식).
- 정책 문장이 바뀌면 protected 해시 2곳을 같은 task에서 갱신한다.
- Python 정규식 테스트도 같은 쌍으로 갱신한다. 정규식은 완화하지 않는다.
- Tester는 fixture diff가 ledger 행과 1:1로 대응하는지 확인한다.

### 7.6 동결 목록(Part 1 문장과 T0 런타임 바이트. Part 2는 바이트 단위로 바꾸지 않는다)

| ID | 위치 | 문장 또는 대상 |
|---|---|---|
| F1 | `verification-common.md:8`, 4플랫폼 `handoff-prep.md:80`, tester step 1 | `mode: task \| final \| baseline` 필드 문장(P2-1, P2-2, P2-4) |
| F2 | 4플랫폼 `SKILL.md:20` | RP-066 새 문장(P2-3) |
| F3 | `verification-common.md` | RP-428 새 문장, C-1 문장, `**Baseline mode:**` 문단 전체(P2-5–P2-7) |
| F4 | `coordination-common.md` | Snapshot attribution bullet 전체(P2-8 **v2**), 브리프 자체 점검 문단(P3-1) |
| F5 | `planning-common.md` | P2-9(**v2**)와 P3-5에서 넣은 문장, P4-5에서 바꾼 문장 |
| F6 | `handoff-prep.md:80` ×4 | baseline brief 입력 문장(P2-2) |
| F7 | `verification-common.md:14` | P1-1과 P3-2 문장 |
| F8 | tester step 1·2, `planner.task-shape` | P2-4, P1-2, P3-3, P3-4에서 넣은 문장 |
| F9 | `handoff-common.md:182` | P3-6 문장 |
| F10 | `commit-common.md:13,32,34` | P4-1–P4-3에서 바꾼 문장과 남은 문단 |
| F11 | `handoff-prep-common.md:42` | P4-4에서 바꾼 문장 |
| F12 | 4플랫폼 `commit.md:11` | P4-6 새 문장 |
| F13 | `role-policy.json` `planning.plan-revision` | P4-7에서 바꾼 문장과 evidence 배열 |
| F14 | `lib/runtime/*.mjs`, `shared/skill/runtime/*.mjs`, `runtime-versions.test.mjs:9-11` | T0 커밋 시점의 바이트. `RELEASE_CONDITIONS` 문구와 `baselineHash` 포함 |

### 7.7 의미 보존 검토 체크리스트(문서마다, ledger 행마다)

ledger는 workflow 산출물이며 커밋하지 않는다. 열은 다음과 같다.

`행 ID | 파일:줄(T4 이후) | 플랫폼 묶음 | 종류(대문자화/명확화/병합/중복 삭제/hold) | 이전 | 이후 | ①강약 | ②대상·조건·예외·우선순위 | ③이동 참조 | ④링크 | 근거 path:line | 영향 RP-ID`

각 행은 다음을 확인한다.
1. 의무와 금지가 약해지거나 강해지지 않았는가.
2. 대상, 조건, 예외, 우선순위가 바뀌거나 빠지지 않았는가.
3. 옮긴 내용이 원래 위치에서 분명하게 참조되는가.
4. 링크가 올바른 문서와 anchor를 가리키고 혼동을 주지 않는가.
5. 동결 목록의 문장을 건드리지 않았는가.

①–④에는 `같음`, `해당 없음`, `hold` 중 하나를 적는다. 하나라도 판정할 수 없으면 그 문장은 바꾸지 않고 hold로 보고한다.

같은 문장이 여러 플랫폼 파일에 있으면 같은 task에서 같은 편집을 한다. 묶음 중 한 곳이라도 hold이면 묶음 전체를 hold한다.

## 8. 위험

- **R1 고정 장치의 연쇄 변경:** 문장 하나를 바꾸면 pin(대소문자 구분), golden, MANIFEST, `renderingBaseline` 8개가 함께 바뀐다. 정책 문장이면 protected 해시 2곳도 바뀐다. 런타임 바이트를 바꾸면 사본, MANIFEST, golden, `runtime-versions` 해시가 바뀐다(T0-10). 그래서 모든 task를 직렬로 진행하고, task마다 재생성한다.
- **R2 정책 해시:** T4와 T5에서 `policyHash`가 바뀌고, T0에서 `runtimeHash`가 바뀐다. 기존 설치는 다시 설치해야 한다. 재설치는 범위 밖이다.
- **R3 BASE 쓰기 가능 여부:** `.git/arc/base/<workflow>`에서 bridge Tester가 쓸 수 있는지는 실측하지 않았다. C-1 대체 위치로 대응한다(P2-6).
- **R4 검증 환경 오염:** 주 checkout의 무시 파일(`scripts/update-superpowers-local.sh`, `codex/skill/.DS_Store`)이 manifest와 Python 테스트를 깨뜨린다.
  - Orchestrator는 Tester를 깨끗한 mirror worktree에서 실행한다.
  - Python 기준선 실패는 BASE와 비교해 분류한다(2026-11-29 codex-agent-md 최종 검증 기준 실패 47개·오류 6개).
  - 이 사실은 규칙으로 만들지 않는다.
- **R5 `SKILL.md` 크기:** Part 2의 `SKILL.md` 정비는 줄이는 방향으로만 한다. Part 1은 `SKILL.md:20`에 약 18바이트를 더한다(J6′).
- **R6 경계 침범:** Part 2가 Part 1 문장이나 T0 바이트를 바꿀 위험이 있다. 동결 목록(§7.6)과 A2-3으로 막는다.
- **R7 누락 pin:** `rule-pins.json`은 키워드로만 찾았다. 명세 단계에서 RP-066을 새로 발견한 것처럼 누락이 더 있을 수 있다. 최종 방어선은 `rule-pins.test.mjs`의 전수 검사다. 누락이 발견되면 같은 task에서 §7.5로 처리한다.
- **R8 이전 런타임 혼재(v4 lease throw 위험):** RJ2′로 lease 형식이 바뀌지 않으므로 이 위험은 해당하지 않는다.
  - v4를 택했다면 이전 런타임의 `validateLease`(`role-dispatch-store.mjs:26-30`)가 throw했을 것이다. `listLeases`(`:84-88`)는 파일 하나만 잘못돼도 전체가 throw한다. 따라서 이전 prepare, resume, 설치기 가드(`lib/installer/role-routing.mjs:151,158`)가 실패했을 것이다. 안전 쪽이지만 downgrade Configure가 최대 30일 막힌다.
  - sidecar의 남은 영향: 이전 런타임은 `.worktree`를 읽지 않는다(`:81`). prune할 때도 지우지 않으므로(`:100`) 고아 파일이 남는다. 새 런타임은 lease가 없는 기록을 읽지 않으므로 무해하다.
  - 두 런타임이 섞여 실행되는 일은 해시 비교(`role-routing.mjs:104`)가 막는다.
- **R9 prune:** 보존 기간은 30일(`role-dispatch-policy.mjs:54`), timeout은 최대 60분(`:44`)이다. 그래서 비교 기간 중에 소유자가 prune되는 일은 현실적으로 없다. prune되면 그 경로는 소유자 없는 경로가 되어 위반이다(RJ5, 안전 쪽).
- **R10 fast-forward 커밋 작성자(bridge-fetch-tolerance plan D9):** 런타임은 커밋 작성자를 구분하지 못하고, 이 동작은 바뀌지 않는다(`role-observe.mjs:583-624`, R2).
  - 정책상 금지인데도 bridge A가 같은 worktree에서 커밋하면 다음과 같다. <br>- 쓰기 B: 커밋 경로가 B 범위 밖이면 `out_of_scope`로 실패한다(안전 쪽 오탐). <br>- 읽기 역할 B와 빈 Tester B: 경로 검사가 생략되므로 tolerated된다. A 경로의 status 소멸은 A에 귀속된다.
  - Orchestrator 커밋은 규칙 ③(R2)이 막는다. 사용자가 D9에서 수용한 한계는 그대로다.
- **R11 watch 무영향:** watch는 `.json` 파일만 읽고(`lib/watch/dispatch.mjs:47`), 정해진 lease 키만 복사한다(`:22-27`). `record.json`의 `tolerated`는 `lib/watch`, `lib/tui`에서 읽지 않는다(s4 §6). lease 형식이 그대로이므로 `targetPlatform` 표시(`:26`, `:155`)도 그대로다. J17 테스트로 고정한다.
- **R12 귀속 빈틈:** 동시에 실행 중인 다른 bridge 쓰기 dispatch의 선언 영역 안에서 생긴 변경은 위반으로 잡히지 않는다. B가 A 영역에 쓴 변경, native나 Orchestrator가 A 영역에 쓴 변경이 여기에 해당한다. 이런 변경은 `tolerated.attributed`에만 남는다. 이는 R1에서 수용했다. native와 Orchestrator 쪽은 규칙 ②가 prompt로 막는다.
- **R13 start 경로의 lease 목록 읽기:** 손상된 lease 하나가 run-dispatch도 막는다(J15). prepare에도 이미 있는 제약이다.
- **R14 이번 workflow와 중간 시점:** 이번 workflow는 설치된 이전 런타임으로 돌아간다. 그래서 T0 기능은 재설치 뒤에만 동작하고, 이번 workflow는 직렬로 진행한다. T0 커밋 뒤 T1 커밋 전에는 문서가 아직 이전 직렬화 규칙을 요구한다. 실제 동작보다 더 엄격할 뿐이다(RQ4 근거).
- **R15 lease 디렉터리를 가정하는 테스트:** 디렉터리 안의 파일을 세거나 나열하는 기존 테스트는 sidecar 때문에 영향을 받을 수 있다. 예: `role-bridge-run.test.mjs:415`(파일 mode 나열), `role-routing-dispatch.test.mjs:26`(`leaseCount`), `role-dispatch-store.test.mjs:35,84`. T0 Tester가 다시 확인한다. 기대값을 바꿔야 한다면 그 사실을 T0 결과에 적는다.

## 9. 수락 기준

### Part 1 — T0

- **A1-0a** `00b39ec6..T0`의 `lib/runtime/` diff는 `role-dispatch-store.mjs`, `role-observe.mjs`, `role-bridge.mjs`, `role-supervisor.mjs`, `role-dispatch-policy.mjs` 5개 파일에만 있다. `node scripts/update-runtime-assets.mjs --check`는 종료 코드 0이다.
- **A1-0b** 다음은 diff가 없다.
  - `KEYS`와 `validateLease`(`role-dispatch-store.mjs:13,25-43`)
  - `bootstrap.mjs`
  - `expectedModules`
  - `cooperative-9` 사용처 6곳(J13)
- **A1-0c** HEAD, ref, control 판정 코드는 diff가 없다. 범위는 `observeHeadAdvance`, `detectViolations`의 `:642-663`, `:669-671`, `:673-679`에 해당하는 부분이다. pin `rule-pins.json:7666`, `:7717`, `:7734`, `:7751`, `:10835`, `:10265`, `:1110`도 diff가 없다.
- **A1-0d** T0-9의 새 케이스와 다음 테스트가 모두 통과한다.
  - 기존 `role-observe`, `role-dispatch-store`, `role-bridge-run`, `role-bridge-resume`, `dispatch-lease-v2`, `role-routing-dispatch`, `role-routing-anchor`, `grok-bridge`, `gemini-bridge`, `composite-live`, `watch-dispatch`, `runtime-assets`, `manifest`, `hardcoding-residual`, `status-labels` 테스트
  - 기존 테스트의 기대값은 바꾸지 않는다. 예외는 `runtime-versions.test.mjs:10-11`, R15에서 확인된 경우, 그리고 설치 skill 바이트를 해시하는 측정 fixture `plan.test.mjs` `renderingBaseline`이다(plan PM-2). `renderingBaseline`은 실패한 테스트의 actual 값으로만 갱신한다.
- **A1-0e** `lib/watch/**`, `lib/tui/**`에 diff가 없다.
- **A1-0f** `reason('allowed_paths_overlap')`이 T0-8 문구를 반환한다. 고정 lease로 만든 겹침 상황에서 start와 resume이 이 코드로 보류된다.
- **A1-0g** T0 테스트에는 sleep, 실제 동시 실행, 현재 시각 비교가 없다. terminal 경계는 고정 ISO 값으로 시험한다.

### Part 1 — T1–T4

- **A1-1(P2)** 다음을 모두 만족한다. 확인은 grep과 `test-scope-contract.test.mjs`로 한다.
  - 4플랫폼의 effective verification test scope 절에 다음이 있다. <br>- `` `mode: task \| final \| baseline` `` 1회 <br>- `**Baseline mode:**` 문단 정확히 1개 <br>- `**Baseline:**` 문단 정확히 1개 <br>- RP-428 새 문장 1회 <br>- C-1 문장 1회(RP-435 바로 뒤)
  - RP-437–439는 연속이다.
  - `.claude/worktrees/` 금지 문구가 없다.
  - effective handoff-prep의 Verification brief inputs 절과 rendered Tester 4개에 `modeField`(새 값)가 있다.
  - 4플랫폼 `SKILL.md`에 RP-066 새 문장이 정확히 1회 있다.
- **A1-2(P2, v2)** 다음이 각각 1회 있다.
  - 4플랫폼 effective coordination의 Snapshot attribution bullet(P2-8 v2, 7문장 각각 pin)
  - 4플랫폼 effective planning의 P2-9 v2 문장
  - P2-9의 링크 anchor는 4플랫폼 `coordination.md`에 있다.
  - v1 문안 "While a bridge Implementer writes in a worktree, Orchestrator starts no other dispatch"와 "While any Implementer or Orchestrator writes in a worktree"는 0건이다.
- **A1-3(P1, P3)** 다음 문장이 effective 문서와 rendered profile(4플랫폼)에 각각 1회 있다. <br>- P1-1, P1-2 <br>- P3-1–P3-6 <br>`agent-fragments.test.mjs`는 수정 없이 통과한다(fragment 29개, `:145-159` 순서).
- **A1-4(P4)** 다음을 모두 만족한다.
  - (a) 4플랫폼 `commit.md:11`이 P4-6 New와 같다.
  - (b) `role-policy.json`과 런타임 사본의 `planning.plan-revision`에 `plan-revision-trailers`와 "Plan-Revision, Plan-Approved-At and Plan-Reason trailers"가 없다.
  - (c) `shared/`, `{claude,codex,gemini,grok}/skill/`, `lib/policy/`, `tests/`에서 `Plan-Revision:`, `Plan-Approved-At`, `Plan-Reason`, `plan-revision-trailers`, `revisions/trailers`, `required trailers`를 grep하면 0건이다.
  - (d) `preserve Git trailers`는 4플랫폼 `commit.md`에 남아 있다.
  - (e) `test_harness_contract.py`에 R-9 정규식이 없다.
- **A1-5** pin 처리가 §7.5를 지킨다.
  - `rule-pins.json`의 항목 수는 (833 + S14로 추가한 수)이다.
  - 갱신한 pin은 각각 §5의 이전→이후 쌍에 대응한다.
  - 삭제된 pin이 없다.
- **A1-6(v2에서 뒤집음)** T0 커밋 뒤에는 `T0..HEAD`(최종)에서 `lib/runtime/**`, `shared/skill/runtime/*.mjs`, `runtime-versions.test.mjs`에 diff가 없다. `runtime-versions.test.mjs`는 T1–T9마다 수정 없이 통과한다(F14). v1 기준(`00b39ec6` 대비 diff 없음)은 폐기한다.
- **A1-7** task마다(T0 포함) 다음 명령이 종료 코드 0으로 끝난다. <br>- `npm run check:role-policy` <br>- `node scripts/update-runtime-assets.mjs --check` <br>- `npm run check:manifest` <br>- `node tests/node/fixtures/installed-layout.mjs --diff`

### Part 2

- **A2-1** ledger의 모든 변경 행은 ①–④가 `같음` 또는 `해당 없음`이다. hold 행은 변경하지 않았고 최종 보고에 있다.
- **A2-2** 대문자화 단독 행은 소문자로 바꿔 비교하면 전후가 같다. 남은 소문자 `may`는 ledger에 판정(가능성 또는 hold)이 있다.
- **A2-3** 동결 목록의 대상은 다음 구간에서 바이트 단위로 같다. <br>- F1–F13: T4 커밋과 T9 커밋 사이 <br>- F14: T0 커밋과 T9 커밋 사이
- **A2-4** §7.4 불분명 문서와 §2 제외 대상은 `00b39ec6..HEAD`에 diff가 없다. 예외는 T1 P2-10이 `docs/harness-operation.md`에 넣는 두 문장뿐이다. T0이 바꾼 5개 런타임 파일과 그 소비자는 제외 대상이 아니다.
- **A2-5** 4플랫폼 `SKILL.md`의 바이트 수는 T9 후가 T4 후보다 크지 않다.
- **A2-6** pin 항목 수가 줄지 않는다. fixture diff는 ledger 행과 1:1로 대응한다.
- **A2-7** A1-7의 명령이 T5–T9마다 통과한다.

### 공통

- **A0-1** 최종 Tester(`mode: final`)가 다음을 실행하고 새 실패가 없음을 보고한다. <br>- 모든 계약 테스트 <br>- 모든 check 스크립트 <br>- 재변경 파일의 관련 테스트 <br>- 적용되는 trigger의 대체 검사 <br>BASE `00b39ec6`에서도 실패하는 기준선 실패와 환경 원인 실패는 근거와 함께 따로 분류한다.
- **A0-2** 승인된 전체 회귀가 완료되고 모든 실패가 분류된다(§11 M-3).
- **A0-3** 최종 전체 변경 Reviewer 1회가 끝나고, 지적 사항이 Implementer → Reviewer로 해소된다.

## 10. 검증 전략

- **task별:** 매 task마다 새 Tester를 `mode: task`로 할당하고, 관련 테스트만 실행한다.
  - 대상: 바뀐 모듈을 직접 실행하는 테스트, 갱신이 필요한 계약 테스트, 해당 check 스크립트
  - 예상되는 관련 테스트는 다음과 같다. 최종 목록과 이유는 plan이 task마다 적는다.
    - **T0:** A1-0d의 목록과 A1-7 명령. 이유는 다음과 같다. <br>- 바뀐 5개 모듈을 직접 실행한다. <br>- sidecar가 lease 디렉터리 소비자에 영향을 줄 수 있다(R15). <br>- 사본, MANIFEST, golden, 해시가 런타임 바이트를 고정한다.
    - **T1–T9:** `rule-pins.test.mjs`, `test-scope-contract.test.mjs`, `composite-instructions.test.mjs`(T1, T9), `agent-fragments.test.mjs`(T1–T3, T6), `instruction-layout.test.mjs`, `role-policy.test.mjs`(T4, T5), `plan.test.mjs`, `plan-level-records-contract.test.mjs`(T4), `language.test.mjs`(T4), `tests/test_harness_contract.py`(T4, Part 2, `PYTHONDONTWRITEBYTECODE=1`로 실행), A1-7의 check 명령. T1–T9에는 `runtime-versions.test.mjs`도 포함한다(F14 확인).
- **실패 분류:** 기존 base check를 그대로 쓴다. 정적 diff로 확인한 뒤, 필요하면 BASE `00b39ec6`에서 이름 단위로 재실행한다.
  - 이번 workflow의 Tester는 설치된(이전) ARC 규칙과 런타임으로 동작한다. 그래서 새 `mode: baseline`과 T0 병렬 기능은 이번 workflow에서 쓰지 않는다(R14).
  - R4에 따라 Tester workspace는 깨끗한 mirror worktree다.
- **최종:** 다음 순서로 진행한다.
  1. 모든 task(T0–T9)를 수락하고 커밋한다.
  2. 새 Tester를 `mode: final`로 1회 할당한다. 실행 범위는 계약 테스트 전체, check 스크립트 전체, 재변경 파일 관련 테스트, trigger 대체 검사다.
  3. 승인된 전체 회귀를 한다. 필요하면 shard 규칙을 따른다.
  4. 전체 변경에 대한 독립 Reviewer 1회를 둔다. Reviewer 지적은 Implementer → Reviewer로 처리하고, Tester는 다시 할당하지 않는다.
- **trigger 잠정 판단(plan에서 확정):**
  - (1) shared module: 해당한다. 정책 원천, fragment, 생성물, 그리고 T0 런타임 모듈과 `shared/skill/runtime` 사본을 여러 플랫폼과 경로가 읽는다.
  - (4) public interface: T0에서 해당한다. 새 reason code `allowed_paths_overlap`, `record.json` 키 `tolerated.attributed`, lease 디렉터리의 새 파일 `<id>.worktree`가 생긴다. 대체 검사로 저장소 안의 호출자(`lib/watch`, `lib/tui`, `lib/installer`, `lib/management`)에서 `RELEASE_CONDITIONS`, `tolerated`, `arc-role-dispatch`를 검색하고 그 테스트를 실행한다. 저장소 밖 소비자는 검증하지 못한다고 보고한다.
  - (2), (3)은 해당 없음으로 예상한다.

## 11. 미결

- **M-1(J6′ 확인) — 해결: U14.** 시작 요약 J6("Part 1에서 `SKILL.md`를 바꾸지 않는다")은 사용자에게 제시됐다. 명세 단계에서 RP-066(`SKILL.md:20`)이 `mode: task`/`mode: final`만 허용한다는 것을 발견했다.
  - 시작 확인에서 빠진 이유: 시작 요약의 소비자 목록이 키워드 검색이었기 때문이다(R7).
  - 추천: U4의 필연적 결과이므로 J6′(문장 1개 수정)로 진행한다.
  - 다른 안: `SKILL.md`를 두고 verification refs에 "core 규칙의 예외"를 적는다. 하위 문서가 core를 뒤집게 되어 권하지 않는다.
  - Orchestrator가 사용자 확인이 필요하다고 판단하면 사용자에게 전달해 달라.
- **M-2(직렬화 범위의 빈틈) — 해결: U15 → R3로 대체.** v1에서 U3 문구가 다루지 않던 두 경우는 v2에서 다음과 같이 처리한다.
  - native Implementer나 Orchestrator가 쓰는 worktree를 쓰는 bridge dispatch: 규칙 ②
  - bridge 실행 중 Orchestrator의 편집: 규칙 ②
  - bridge 실행 중 Orchestrator의 커밋: 규칙 ③
  - bridge 쓰기 dispatch끼리: 규칙 ①과 T0
- **M-3(전체 회귀 승인 시점) — 해결: Orchestrator 결정.** C-3에서 "final full regression"을 확인받았다. 그런데 verification 규칙은 전체 회귀 승인이 "that workflow and HEAD"에만 유효하다고 한다.
  - Orchestrator가 C-3을 최종 HEAD의 승인으로 볼지, 최종 HEAD가 정해진 뒤 다시 확인받을지 정해야 했다.
  - 추천: 최종 HEAD에서 다시 확인한다.
  - Orchestrator 결정: 최종 HEAD가 정해진 뒤 전체 회귀 실행을 사용자에게 다시 확인받는다.
  - 절차 판단이며, 명세 문구는 바뀌지 않는다. R4로 순서가 바뀌어도 이 결정은 유지된다.
- **M-4(`docs/harness-operation.md:95-97`과 규칙 ③) — 해결: U16(사용자 결정 2026-11-29, 선택지 b).** T1에서 P2-10으로 `:93`에 경로 귀속 설명을, `:97`에 규칙 ③ 문장을 넣는다. Planner가 추천한 안은 (a) 변경 없음이었으나 사용자는 (b)를 골랐다.

## 12. 작성자 판단 목록(요약)

J1′(범위 축소), J2–J5, J6′, J7–J12(§3.3), S1–S14(§3.4), RJ1, RJ2′, RJ3′, RJ4′, RJ5, RJ6′, RJ7, RJ9′, J13–J17(§3.5).

v2에서 대체된 사용자 결정은 다음과 같다. 모두 R1–R4에 따른 것이다.
- U3의 bridge 직렬화 구절 → R3
- U15 → R3
- U10/C-3 순서 → R4

M-1–M-3은 해결됐고, M-4는 미결이다(§11).

## 13. 부록: 작성자 자체 검토

- **범위:**
  - U1–U14와 C-1을 모두 반영했다. U3 일부, U15, U10 순서는 R1–R4로 대체했고 각 행에 표시했다.
  - Part 1은 T0–T4, Part 2는 T5–T9이며 R4의 순서와 같다.
  - 결정 밖의 새 사항은 M-4로 올렸다.
  - RJ2′, RJ3′, RJ4′, RJ6′, RJ9′는 코드 근거가 있는 작성자 판단 수정이다. 산출물의 사용자 관점 동작은 R1을 그대로 만족한다.
- **R1 충족:**
  - 겹침 보류: T0-4, T0-5
  - 기간이 겹친 다른 소유자 경로만 제외: T0-3, T0-6, T0-7
  - 소유 ID 기록: T0-8
  - 소유자 없는 변경은 위반: T0-7 4단계, `reason` 공식 불변
- **R2 충족:** P2-8 여섯째 문장. A1-0c로 판정 코드와 pin 불변을 확인한다.
- **R3 충족:** P2-8 사실 문장과 ①–③, P2-9 v2. A1-2가 v1 문안 0건을 확인한다.
- **일관성:**
  - mode 필드는 4곳에서 같은 표기를 쓴다(S3, F1).
  - "One assignment performs one mode"는 그대로다(J8).
  - task mode의 전체 회귀 금지는 그대로다(U4).
  - BASE 제거 조건(RP-436)은 S11로 지킨다.
  - P2-8의 `tolerated.attributed`와 `allowed_paths_overlap`은 T0-7, T0-8과 같은 이름이다.
  - P2-9는 `planning-common.md:90`의 같은 파일 금지와 맞는다.
- **테스트 영향:**
  - 새 문장은 모두 pin 문장 사이를 피해 넣었다(S2, S6, S7).
  - T0 테스트는 고정 lease 파일, 주입 starter, 고정 ISO 시각을 쓰므로 결정적이다(A1-0g).
  - 남은 위험은 R7(키워드 검색)과 R15(디렉터리 나열 테스트)다.
- **줄 확인:** 다음 줄을 HEAD `00b39ec6`에서 직접 읽어 확인했다.
  - v1에서 확인한 줄: `verification-common.md:8,14,50`, `coordination-common.md:58-67,155-156`, `planning-common.md:80,92,142`, `handoff-common.md:121,123,182`, `handoff-prep-common.md:42`, `commit-common.md:13,28,32,34,36`, 4플랫폼 `handoff-prep.md:80`, `commit.md:11`, `SKILL.md:20`, `agent-fragments.json:58,94`, `role-policy.json:420-436`, `rule-pins.json` RP-066/428/435–439/455–457/789/816–819와 `:234,2262,3938,6580,7166,7181,7271,7286,7500`, `test-scope-contract.test.mjs:14,129-137,424-430,444-464`, `composite-instructions.test.mjs:40-43`, `test_harness_contract.py:49,66,68-71`
  - v2에서 이번에 읽은 줄: <br>- `lib/runtime/role-dispatch-store.mjs:1-147`(`:11-13`, `:25-43`, `:80-103`, `:121-129` 포함) <br>- `role-bridge.mjs:1-219`(`:21-27`, `:52-75`, `:117-127`, `:175-213`) <br>- `role-routing.mjs:160-304`(`:167`, `:170-178`, `:263`, `:271-279`, `:293`) <br>- `role-supervisor.mjs:500-589`, `:735-774`, `:910-989` <br>- `role-observe.mjs:545-574`, `:630-693` <br>- `role-dispatch-policy.mjs:78-113` <br>- `lib/watch/dispatch.mjs:14-33`와 grep(`:47`, `:155`), `lib/watch/watcher.mjs:118`(grep) <br>- `tests/node/runtime-versions.test.mjs:1-60` <br>- `docs/harness-operation.md:93-97` <br>- `coordination-common.md:148-156` <br>- `planning-common.md:90-92` <br>- `rule-pins.json:1105-1114`와 grep(`:7717`, `:7734`, `:10265`, `:10835`) <br>- `verification-common.md:26-30`(trigger 표)
  - 다음은 s2/s3/s4 인용만 쓰고 다시 확인하지 않았다. <br>- `role-policy.test.mjs:134,170` <br>- `plan.test.mjs` `renderingBaseline` 줄번호 <br>- RP-483 `:6925` 전문 <br>- `rule-pins.json:7666,7751` <br>- `bootstrap.mjs:20-21` <br>- `evaluate.mjs:140` <br>- `cooperative.mjs:132` <br>- `lib/installer/role-routing.mjs:151,158,207,217` <br>- `composite-live.test.mjs:10,20` <br>- `role-dispatch-policy.mjs:44,54`(값만 s4 인용) <br>- R15의 테스트 줄은 grep 결과로만 확인했다.
- **한계:** 탐색은 약 33회 했다. 다음은 plan이나 구현 단계에서 확인해야 한다. <br>- 플랫폼 `coordination.md`의 anchor 존재 여부(P2-9) <br>- tester step 2 안의 pin 범위 <br>- R15 테스트들의 실제 기대값 <br>- 기존 가짜 CLI가 child에서 임의 경로 쓰기를 지원하는지(T0-9 통합 시험). 지원하지 않으면 `role-bridge-run.test.mjs:285` 계열 fixture를 확장한다.

---

