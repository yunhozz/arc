# ARC 절차 안내 보강 구현 계획

**목표:** 절차 오류 20건의 재발을 막도록 정본 문서, Planner 프로필, 런타임 hold의 `reason` 문장을 고친다.

**설계:** `docs/superpowers/specs/2026-12-10-arc-procedure-guidance-design.md` (sha256 `c9380e0f8b2db618c869d74278cb9a115150ecb8a942e520d3084b4c08fa1819`. 사용자가 2026-12-10에 승인한 설계에 계획 단계에서 확인한 사실 정정을 반영한 판이며, 이 계획과 함께 승인받는다)

**대상:** 현재 checkout, 브랜치 `fix/arc-procedure-guidance`, 기준 HEAD `dfcb5d1b2cd53d59ff7d244534524f26d3189f6d`

**최종 결과물:** task별 커밋과 오류별 조치 내역 표. 표는 아래 "오류 추적표"에 커밋 OID와 판정을 채워 완료 보고에 싣는다.

## 전역 제약

- **G1** 런타임은 hold/deny의 `reason`만 바꾼다. ruleId, 출력 키 이름, 저장 형식, `cooperative-9` 라벨, allow/hold 판정 조건은 그대로 둔다. `cooperative.mjs:53·67`에 `reason`을 붙이는 것은 범위 안이다.
- **G2** 범위 밖: `superseded` 상태, intent 시각 필드와 시각 비교, 새 런타임 hold, 설치본 갱신, 배포, push.
- **G3** 정본만 손으로 고친다. `shared/skill/runtime/`, golden, `MANIFEST.sha256`은 명령으로 만든다.
- **G4** 기존 테스트는 단언을 추가하고 고정값(해시, 파일 목록, pin 문구)을 갱신하는 것만 허용한다. 기존 단언을 지우거나 느슨하게 하지 않는다.
- **G5** 영문 reference와 fragment에는 한글을 넣지 않는다. `project suite`라는 표현도 쓰지 않는다(`test-scope-contract.test.mjs:656`).
- **G6** 문서는 가능하면 기존 문장을 그대로 두고 뒤에 새 문장을 붙인다. 기존 문장 다수가 `rule-pins.json`에 고정되어 있기 때문이다. pin 문구를 바꾸면 해당 pin ID와 이유를 보고한다.
- **G7** `rule-pins.json`의 문구를 다른 테스트 파일에 옮겨 적지 않는다(`rule-pins.test.mjs:129`).
- **G8** 커밋마다 `npm run check:manifest`가 통과해야 한다. 커밋은 Orchestrator만 한다.

## 순서

T1 → T2 → T3 → T4 → T5. T2의 hold 표는 T1의 문장을 인용하고, 두 task가 golden과 `MANIFEST.sha256`을 함께 고친다. T2는 T1의 수용과 커밋이 끝난 뒤 시작한다.

---

### T1: 런타임 hold의 reason 문장 보강

**목표:** B1, B2, B4–B7의 hold가 원인과 다음 행동을 알려주게 한다.
**선행:** 설계·계획 승인과 문서 커밋.

**파일 (bridge `allowedPaths`)**
- 정본 수정: `lib/runtime/verification.mjs`, `lib/runtime/assignment.mjs`, `lib/runtime/acceptance.mjs`, `lib/runtime/cooperative.mjs`
- 생성: `shared/skill/runtime/verification.mjs`, `shared/skill/runtime/assignment.mjs`, `shared/skill/runtime/acceptance.mjs`, `shared/skill/runtime/cooperative.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`
- 테스트: `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-assignment.test.mjs`, `tests/node/runtime-acceptance.test.mjs`, `tests/node/runtime-cooperative.test.mjs`, `tests/node/runtime-versions.test.mjs`

**확정 문장** (`<...>`는 실제 값. 목록은 `, `로, 원인이 여럿이면 `; `로 잇는다.)

| 위치 | 조건 | reason |
|---|---|---|
| V:198 | revision 불일치 | `Stale verification request; resend with expectedRevision <rev>` |
| V:199 | `actor.role` 없음 | `Orchestrator statement required; actor.role is missing, set actor.role to "orchestrator"` |
| V:199 | 다른 role | `Orchestrator statement required; actor.role must be "orchestrator"` |
| V:208 | ① `operation`이 `check` | `Final scope is review-only; record final-mode Tester results in the plan-level progress record and the canonical handoff record, not as a cooperative check` |
| V:208 | ② `taskId`가 있음 | `Final review takes no taskId` |
| V:208 | ③ 그 밖 | `Final review follows accepted tasks and required task checks; not accepted: <ids>` |
| V:218 | 진행 중 intent 있음 | `Reconcile the existing verification intent <intentId> (status <status>) with result or reconcile before preparing another` |
| A:207 | revision 불일치 | `Stale assignment request; resend with expectedRevision <rev>` |
| A:232 | ① 미등록 | `Task <id> is not registered; record acceptance-evidence with data.kind "task" before assign-agent prepare` |
| A:232 | ② task 밖 경로 | `Assignment must stay inside approved task and recorded scope; paths outside task <id>: <paths>` |
| A:232 | ③ scope 밖 경로 | `Assignment must stay inside approved task and recorded scope; paths outside recorded scope version <n>: <paths>` |
| ACC:60 | 아래 원인 | `Current pending approved task and Orchestrator acceptance required; <원인>` |
| ACC:61 | 결과 없는 check intent 있음 | `Exact criteria, current required Tester checks and closed findings required; unrecorded check intents: <ids>` |
| CO:53 | `cooperative.unresolved` | `Unresolved: <항목>` |
| CO:67 | revision 불일치 | `Stale request; resend with expectedRevision <rev>` |

약칭: V=`verification.mjs`, A=`assignment.mjs`, ACC=`acceptance.mjs`, CO=`cooperative.mjs`. 줄 번호는 기준 HEAD 기준이다.

세부 규칙:
- **V:198의 `<rev>`**: 보통 `state.revision`이다. `request.operation`이 `verification-result`이면 `state.revision+1`이다. `result`/`reconcile`의 hold는 저장되면서 revision이 1 오르므로(`cooperative.mjs:282`), 응답을 받은 쪽이 다시 보낼 값은 +1이다.
- **V:208 ③**: 기존 조건을 통과하지 못한 task ID를 나열한다. 등록된 task가 없으면 `; not accepted: ...`를 붙이지 않는다.
- **A:232**: ①②③ 순서로 처음 해당하는 것 하나만 쓴다.
- **ACC:60 원인** (해당하는 것을 이 순서로 모두):
  - `expectedRevision must be <rev>`
  - `actor.role must be "orchestrator"`
  - `task <id> is not registered` (이때 아래 원인은 생략)
  - `task <id> has no current approval`
  - `task <id> status is <status>` (`pending`이 아닐 때)
  - `existing acceptance <acceptanceId>`
  - `task <id> is already committed`
- **ACC:61**: 같은 task의 `operation: "check"`, `scope: "task"`, `status: "prepared"`, stale이 아닌 intent의 `requestId`를 나열한다. 없으면 기존 문장 그대로 둔다.
- **CO:53 항목**: 해당하는 것만 아래 순서로 `; `로 잇는다. 첫 항목의 intent 대상은 기존 `unresolved` 판정식과 같다(stale인 check/review 제외).
  - `<intentId> (<operation>, <status>), ...`
  - `pending planner stages: <stage ids>`
  - `unresolved entries: <n>`
  - `pending revisions: <n>`

**단계**
- [x] 1. 실패 테스트를 먼저 쓴다. 각 테스트는 `decision`, `ruleIds`, `reason` 전체 문자열을 함께 단언한다.
  - `runtime-verification`: V:198 두 경우(일반 요청, `verification-result`), V:199 두 경우, V:208 세 경우, V:218
  - `runtime-assignment`: A:207, A:232 세 경우
  - `runtime-acceptance`: ACC:60 일곱 원인(표 형식 subtest), ACC:61에서 intent가 있을 때와 없을 때
  - `runtime-cooperative`: CO:67(`prepare`와 `record`), CO:53(intent, pending revision, unresolved 항목, stale check 제외), CLI `result`를 낡은 revision으로 보냈을 때 reason의 값이 응답 `revision`과 같은지
- [x] 2. 새 단언이 `reason` 때문에 실패하는지 확인하고 실패 목록을 보고한다.
- [x] 3. 정본 4개를 고친다. 기존 조건식은 유지하고 hold를 만드는 문장만 바꾼다.
- [x] 4. `node scripts/update-runtime-assets.mjs`로 생성 사본을 만든다.
- [x] 5. `runtime-versions.test.mjs`를 고친다. `previousRuntimeHash`에 현재 `baselineHash` 값(`sha256:0d8d56c90d6afbb8da4a70c41971d00c67e1a50cb399e7b8e04b61642d6bcc99`)을 옮기고, `baselineHash`에 새 해시를 넣는다. `historicalRuntimeHash`는 그대로 둔다.
- [x] 6. `node scripts/update-manifest.mjs`를 실행한다.
- [x] 7. `node tests/node/fixtures/installed-layout.mjs --diff`로 golden 차이가 런타임 파일 4개뿐인지 확인한 뒤 `--write`로 갱신한다.
- [x] 8. 필수 확인을 모두 통과시킨다.

**기준**

| ID | 기준 | 근거 |
|---|---|---|
| T1-C1 | A:232가 미등록, task 밖, scope 밖을 구분하고 ID·경로·scope 버전을 보여준다 | B1 |
| T1-C2 | V:198·199, A:207, ACC:60, CO:67이 확정 문장대로 나온다. revision 값은 다시 보내면 통과하는 값이다 | B2, 설계 결정 2 |
| T1-C3 | ACC:61이 결과 없는 check intent ID를 보여주고, 없으면 기존 문장이다 | B4 |
| T1-C4 | CO:53이 미결 intent, planner stage, unresolved 수, pending revision 수를 보여준다 | B5 |
| T1-C5 | V:218이 intent ID와 status를 보여준다 | B6 |
| T1-C6 | V:208이 세 원인을 구분한다 | B7 |
| T1-C7 | G1을 지킨다 | 설계 "호환성" |
| T1-C8 | 생성 사본, runtimeHash 고정값, golden, manifest가 정본과 일치한다 | 설계 "검증" |

**필수 확인 (Tester, `mode: task`)**

| ID | 명령 | 관련 이유 |
|---|---|---|
| T1-V1 | `node --test --test-reporter=tap tests/node/runtime-verification.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-cooperative.test.mjs` | 바뀐 모듈을 직접 실행 |
| T1-V2 | `node --test --test-reporter=tap tests/node/runtime-git.integration.test.mjs tests/node/runtime-evaluate.test.mjs` | 이 hold들의 ruleId를 고정(T1-C7) |
| T1-V3 | `node --test --test-reporter=tap tests/node/runtime-versions.test.mjs tests/node/installed-layout-golden.test.mjs` | 런타임 바이트와 설치 산출물 해시를 고정 |
| T1-V4 | `node scripts/update-runtime-assets.mjs --check` | 생성 사본 일치 |
| T1-V5 | `npm run check:manifest` (내부 명령 `node scripts/update-manifest.mjs --check`) | manifest 일치 |

**변경을 고정하는 소비자:** `runtime-versions.test.mjs:9-11`(해시), golden(설치 파일 해시), `MANIFEST.sha256`, 위 ruleId 테스트. `instruction-contracts.json`의 `protected` 해시에는 이 네 모듈이 없다. reason 원문을 인용한 다른 문서도 없다(`docs/harness-operation*.md` 포함).

**보류 조건:** golden 차이에 런타임 4개 외의 파일이 나오거나, `build/native`가 없어 golden을 계산할 수 없거나, ruleId 테스트가 깨지면 멈추고 보고한다.

**커밋 제목 예:** `fix(runtime): hold 메시지에 원인과 다음 행동 표시`

---

### T2: 절차 문서, cooperative CLI 안내, Planner 프로필 보강

**목표:** 작업 순서와 예시, Orchestrator 체크리스트, Planner 규칙의 누락을 채운다.
**선행:** T1 수용과 커밋.

**파일 (bridge `allowedPaths`)**
- 생성: `shared/skill/references/cooperative-cli.md`, `tests/node/cooperative-cli-examples.test.mjs`
- 수정: `shared/skill/references/planning-common.md`, `shared/skill/references/coordination-common.md`, `shared/skill/references/verification-common.md`, `shared/skill/references/handoff-common.md`, `shared/skill/references/limits-common.md`, `claude/skill/references/limits.md`, `lib/prompts/agent-fragments.json`, `tests/node/instruction-language.test.mjs`
- 필요할 때만 수정: `tests/node/fixtures/rule-pins.json`
- 명령으로 갱신: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**새 문서 `cooperative-cli.md` (영문)의 구성**
1. 정상 순서: register task → `assign-agent` prepare → Implementer → review the result → stage target paths → check prepare → Tester → `result` → accept → commit prepare → `git commit` → `reconcile`
2. 명령별 최소 예시 JSON: task 등록 record, check prepare(descriptor 포함), check `result`(`data` 포함), accept, commit prepare, reconcile
3. 계획 개정 순서와 예시 JSON: 아래 "계획 개정 순서"
4. hold별 다음 행동 표: T1의 문장을 그대로 인용한다. stale revision 행에는 "저장된 hold 뒤에는 새 `requestId`로 다시 보낸다"를 넣는다.
5. change fingerprint는 index 상태를 포함하므로 check prepare 전에 staging한다(D1).

예시 JSON 블록의 여는 줄은 명령 이름을 붙여 `json record`, `json prepare`, `json result`, `json reconcile` 형태로 쓴다. 블록 내용은 stdin에 넣는 JSON 그대로다. `handoff-record save-revision` 예시는 cooperative 명령이 아니므로 `json handoff-record`로 쓰고, 입력은 `lib/runtime/command.mjs:10-30`에 맞춘다.

**계획 개정 순서 (B3 확정 내용)**
1. 사용자 승인 뒤 문서를 고친다. 미결 commit intent가 있거나, 개정 문서를 소유한 `accepted` task가 영향 목록에 없으면 먼저 정리한다(`verification.mjs:115-121`).
2. `handoff-record save-revision`으로 사본을 저장한다.
3. approval을 **한 번에** 기록한다. 새 `messageRef`, 더 높은 `approvalVersion`·`documentVersion`, `affectedTaskIds`, `documentRevision`을 넣는다. `documents`는 원래 문서 묶음이며 `contentHash`와 `commit`은 원본 값을 유지하고 **각 `documents[].approvalRef`만 새 `messageRef`로 바꾼다**(`assignment.mjs:121`). 새 문서 해시는 `documentRevision.documents[].contentHash`에만 넣는다.
4. 영향받은 task를 의존 순서로 다시 등록한다. task의 `approvalRef`, `approvalVersion`, `documentVersion`은 새 approval과 같아야 한다(`verification.mjs:83`).
5. 새 Implementer가 필요하면 이전 Implementer가 멈춘 것을 확인하고 `assignment-end`를 기록한다(C2).
6. 새 `assign-agent` prepare의 `documents`, `approvalRef`와 두 버전도 3의 값과 같아야 한다(`assignment.mjs:238`).

**문서별 변경**

| 파일·위치 | 변경 | 오류 |
|---|---|---|
| `planning-common.md:186` | task 필수 확인에는 관련 테스트와 정적 검사만 넣는다. 전체 회귀는 task 확인이 아니며, 기록된 전체 회귀 결정이 승인일 때 final mode에서만 실행한다. :191의 규칙(명령을 적지 않고 사용자에게 묻는다)은 그대로 둔다 | A1 |
| `planning-common.md:53` | 체크리스트 문장 뒤에 추가: task 필수 확인이 위 규칙을 지키는가, 예시 값(날짜·요일·수치)이 사실인가 | A1, A7 |
| `planning-common.md:53`, `coordination-common.md:79` | 예산을 넘긴 완성 초안도 근거가 경로·줄로 검증되면 수용하고, 초과 횟수·이유·수용 근거를 handoff record에 남긴다. 예산에서 멈추고 Scouter를 요청한 반환은 지금처럼 input hold다 | C3 |
| `coordination-common.md:61` | Criteria 형식: 승인 문서 원문을 절대 경로·줄 범위와 함께 인용하고, Orchestrator가 덧붙인 기준은 출처를 표시한다 | A6 |
| `coordination-common.md:64` | Evidence 형식: 절대 경로 + 줄 범위 | A8 |
| `coordination-common.md:69` | 문단 끝에 발송 전 점검 추가: (1) 기준끼리 충돌하지 않는가 (2) 계획의 전역 제약(기존 테스트 수정 허용 범위 포함)과 맞는가 (3) 기준이 승인 문서보다 넓지 않은가 (4) 지시가 대상 역할의 도구 안에 있는가 (5) Reviewer에게 diff 파일이나 변경 파일 목록을 주는가 (6) 첫 Implementer 배정 전 canonical handoff record가 있는가. 쓰기가 막히면 기존 inline record로 충족한다 | A2, A5, A6, A8 |
| `verification-common.md` 시험 범위 절 | "Tester brief slots" 문단 신설: mode, 로그의 임시 경로, JUnit(또는 동등한 per-test 결과) 경로, 명령별 관련 이유. `**Command execution:**` 문단 뒤에 둔다 | A3 |
| `verification-common.md:131` | fingerprint가 index 상태를 포함하므로 check prepare 전에 staging한다 | D1 |
| `verification-common.md:133` 부근 | 재검증 순서: 이전 intent 결과 기록 → staging → 새 prepare → Tester resume | B6 |
| `verification-common.md:137` | final 기록 경로를 유지하고, final-mode Tester와 final Reviewer의 `prepare-dispatch`는 `taskId: "final"`을 쓴다고 추가. 동시에 도는 shard Tester는 `final-<shard id>`를 쓴다. cooperative `review`에는 `taskId`를 넣지 않는다 | B7 |
| `verification-common.md:143` | 계획 개정 시 영향받은 task의 check intent와 final review intent는 stale이 되고, `status`의 미결 판정과 새 prepare를 막지 않는다 | B5 |
| `verification-common.md:150`, `handoff-common.md:137` | 순서: 결과 검토 → 대상 staging → check prepare → Tester. 진행 기록을 Tester 통과 뒤 staging하는 기존 규칙은 유지한다 | A4 |
| `handoff-common.md:152` (1단계) | 첫 Implementer 배정 전 handoff record 점검을 참조한다 | A5 |
| `handoff-common.md:161` | 위 "계획 개정 순서"를 번호 목록으로 다시 쓴다. "승인만으로는 배정이 끝나지 않는다"는 규칙은 유지한다 | B3, C2 |
| `verification-common.md` cooperative lifecycle 절, `handoff-common.md` initial assignment 절 | `cooperative-cli.md` 상대 링크 | D2 |
| `limits-common.md:14` 뒤 | 같은 인스턴스에 후속 질문을 할 때 새 예약이나 lease가 필요 없다. bridge `resume`의 기존 용량 검사는 그대로다 | C1 |
| `claude/skill/references/limits.md` Counting 절 | Claude에서는 SendMessage로 같은 agent에 후속 질문을 보낸다 | C1 |
| `agent-fragments.json` `planner.task-shape` 끝 | `planning-common.md:186`과 같은 규칙 | A1 |

**단계**
- [x] 1. `cooperative-cli-examples.test.mjs`를 쓴다. 새 문서의 `json <command>` 블록을 모두 읽어 `validateCooperativeCommand({command, input})`을 통과하는지 확인한다. 블록이 없으면 실패하고, 아래 예시가 하나 이상 있는지도 확인한다: task 등록(`acceptance-evidence`), `documentRevision` approval, `prepare`의 `check`·`accept`·`commit`, `result`, `reconcile`.
- [x] 2. `instruction-language.test.mjs`의 목록에 새 문서를 넣는다.
- [x] 3. 두 테스트가 파일이 없어 실패하는지 확인한다.
- [x] 4. 새 문서를 쓰고, 표의 문서와 fragment를 고친다.
- [x] 5. `rule-pins`와 `test-scope-contract`를 실행한다. 실패하면 먼저 새 문장의 위치나 표현을 조정하고, 승인된 변경 때문에 피할 수 없을 때만 pin을 고친다.
- [x] 6. `node scripts/update-manifest.mjs`를 실행한다.
- [x] 7. `node tests/node/fixtures/installed-layout.mjs --diff`로 차이를 확인한 뒤 `--write`로 갱신한다. 예상 차이: 새 reference 추가(16개 조합), common 문서 5개, Claude `limits.md`, `write` 조합의 arc-planner 프로필.
- [x] 8. 필수 확인을 모두 통과시킨다.

`*/agents/arc-planner.md`는 고치지 않는다. 이 파일들은 자리표시자만 담고, 본문은 설치할 때 렌더링된다.

**기준**

| ID | 기준 | 근거 |
|---|---|---|
| T2-C1 | 세 곳(`planning-common.md:186`, `:53`, `planner.task-shape`)에 A1 규칙이 있고 :191의 전체 회귀 규칙을 약화하지 않는다 | A1 |
| T2-C2 | 발송 전 점검에 기준 충돌과 전역 제약 항목이 있다 | A2 |
| T2-C3 | Tester brief 필수 슬롯 네 개가 있다 | A3 |
| T2-C4 | 두 문서가 결과 검토 → staging → check prepare → Tester 순서를 명시한다 | A4 |
| T2-C5 | handoff record 점검이 발송 전 점검과 initial assignment 1단계에 있다 | A5 |
| T2-C6 | Criteria 형식이 원문 인용과 출처 표시를 요구하고, 범위 점검 항목이 있다 | A6 |
| T2-C7 | 계획 체크리스트에 예시 값 사실 확인이 있다 | A7 |
| T2-C8 | Evidence 형식이 절대 경로 + 줄 범위이고, 역할 도구와 Reviewer diff 점검이 있다 | A8 |
| T2-C9 | 개정 순서가 번호 목록이고 위 "계획 개정 순서"와 일치한다 | B3, C2 |
| T2-C10 | stale 처리, 재검증 순서, final 기록 경로와 `taskId` 규칙이 있다 | B5, B6, B7 |
| T2-C11 | 후속 질문 규칙이 공통 문서에, SendMessage 문장이 Claude 문서에만 있다 | C1 |
| T2-C12 | 예산 초과 초안의 수용 조건과 기록 항목이 두 문서에 있다 | C3 |
| T2-C13 | `cooperative-cli.md`가 구성 1–5를 담고 두 절에서 링크된다. hold 표의 문장은 T1의 런타임 문장과 같다 | D1, D2, B1 |
| T2-C14 | 예시 JSON이 모두 cooperative 스키마 검증을 통과한다 | 설계 "검증", 결정 5 |
| T2-C15 | golden, manifest, 고정값이 정본과 일치한다 | 설계 "검증" |

**필수 확인 (Tester, `mode: task`)**

| ID | 명령 | 관련 이유 |
|---|---|---|
| T2-V1 | `node --test --test-reporter=tap tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs` | 새 문서를 직접 읽음 |
| T2-V2 | `node --test --test-reporter=tap tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs` | 바뀐 문서의 문구와 구조를 고정 |
| T2-V3 | `node --test --test-reporter=tap tests/node/agent-fragments.test.mjs tests/node/installed-layout-golden.test.mjs` | fragment 렌더 결과와 설치 산출물을 고정 |
| T2-V4 | `python3 -B -m unittest discover -s tests -p test_harness_contract.py` | shared reference 전체의 링크·앵커를 검사(`:750`) |
| T2-V5 | `python3 -B -m unittest discover -s tests -p test_arc_policy.py` | `*-common.md`의 문구를 검사 |
| T2-V6 | `npm run check:manifest` (내부 명령 `node scripts/update-manifest.mjs --check`) | manifest 일치 |

T2-C1–C13은 Tester가 diff와 문서를 읽어 기준별로 판정한다. 통과한 테스트만으로 판정하지 않는다.

**변경을 고정하는 소비자:** `rule-pins.json`(특히 `:7136`·`:7151` planner 문구, `:8439` final 기록 문장, `:8684` 계획 체크리스트, `:9700` initial assignment 1단계, `:12437` 발송 전 점검, `:12844` limits 14행), `test-scope-contract.test.mjs`(시험 범위 문단의 끝과 profile 규칙의 1회 등장), golden, `MANIFEST.sha256`, 위 Python 테스트.

**보류 조건:** 승인된 문구가 기존 계약 테스트와 충돌해 단언 자체를 바꿔야 하거나, golden 차이에 예상 밖 파일이 나오면 멈추고 보고한다.

**커밋 제목 예:** `docs(skill): ARC 절차 안내와 cooperative CLI 문서 보강`

---

### T3: 전체 회귀 실패 수정

**목표:** 전체 회귀(현재 커밋과 기준 커밋)에서 실패한 테스트 15개를 모두 통과하게 한다. 제품 코드는 바꾸지 않는다.
**선행:** T1, T2의 커밋.

**파일 (bridge `allowedPaths`)**
- `tests/node/plan.test.mjs`
- `tests/node/tui-terminal-pty.test.mjs`
- `tests/node/role-bridge-resume.test.mjs`
- `tests/node/tui-app.test.mjs`

**원인과 수정**

| 실패 | 원인 | 수정 |
|---|---|---|
| `plan.test.mjs`의 `preserves public rendering baseline` 8개 | T2가 `planner.task-shape`에 추가한 문장이 렌더 결과에 들어간다 | 기준 커밋과의 차이가 그 문장뿐인지 확인하고 `renderingBaseline` 해시 8개를 갱신한다 |
| `tui-terminal-pty.test.mjs`의 `real PTY restores terminal after ...` 5개 | `TERM=dumb`이면 제품은 의도대로 마우스 모드를 켜지 않는다(`lib/tui/terminal.mjs:56`) | PTY 드라이버를 띄울 때 `TERM`을 `xterm-256color`로 지정한다 |
| `role-bridge-resume.test.mjs`의 `cancel of TERM-ignoring child escalates to SIGKILL after grace` | 자식이 SIGTERM 처리기를 등록하기 전에 cancel하거나, 100ms 대기가 200ms 유예를 넘길 수 있다 | 자식이 처리기를 등록한 뒤 쓰는 rollout 파일이 생길 때까지 기다리고, 유예를 2000ms로 늘려 같은 값으로 하한을 단언한다 |
| `tui-app.test.mjs`의 `home ticks repaint with increasing frames and one pending read` | 65ms 안에 3번 갱신된다고 가정한다 | 3번 갱신될 때까지 상한 5초로 기다린다 |

뒤의 두 원인은 재현되지 않아 코드를 읽고 판단했다. 모든 기존 단언은 유지한다.

**단계**
- [x] 1. 기준 커밋과 HEAD의 렌더 결과를 비교해 차이를 확인하고 해시를 갱신한다.
- [x] 2. `TERM=dumb`에서 PTY 실패를 확인하고 고친다.
- [x] 3. 시간에 민감한 두 테스트를 고친다.
- [x] 4. 필수 확인을 모두 통과시킨다.

**기준**

| ID | 기준 | 근거 |
|---|---|---|
| T3-C1 | 해시가 바뀐 원인이 `planner.task-shape` 문장뿐이고, 해시 8개의 테스트가 통과한다 | 사용자 요청(전체 회귀 실패 조치) |
| T3-C2 | PTY 테스트가 `TERM=dumb`과 `TERM=xterm-256color`에서 모두 통과한다 | 같음 |
| T3-C3 | 시간에 민감한 두 테스트가 CPU 부하 상태에서 10회 연속 통과한다 | 같음 |
| T3-C4 | 네 테스트 파일만 바뀌고, 기존 단언을 지우거나 느슨하게 하지 않는다 | 같음, G4 |

**필수 확인 (Tester, `mode: task`)**

| ID | 명령 | 관련 이유 |
|---|---|---|
| T3-V1 | `node --test --test-reporter=tap tests/node/plan.test.mjs tests/node/tui-terminal-pty.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/tui-app.test.mjs` | 바뀐 테스트 파일 |
| T3-V2 | `TERM=dumb node --test --test-reporter=tap tests/node/tui-terminal-pty.test.mjs` | 실패를 재현한 환경 |

T3-C3은 Tester가 부하를 거는 foreground 명령 하나로 확인한다.

**보류 조건:** 렌더 차이에 다른 내용이 있거나, 고치려면 제품 코드를 바꿔야 하면 멈추고 보고한다.

**커밋 제목 예:** `test: 전체 회귀에서 실패한 테스트 수정`

---

### T4: 파일 감시 자원 부족으로 실패한 테스트 수정

**목표:** T3 뒤 전체 회귀에서 새로 실패한 테스트 1개를 안정적으로 통과하게 한다. 제품 코드는 바꾸지 않는다.
**선행:** T3의 커밋.

**파일 (bridge `allowedPaths`)**
- `tests/node/visual-companion.test.mjs`

**원인과 수정**

| 실패 | 원인 | 수정 |
|---|---|---|
| `flat original helper highlights B and the same original server session persists its click` | 병렬 실행 중 테스트의 `fs.watch(state, ...)`가 `EMFILE`을 내고, 감시 객체에 오류 처리가 없어 테스트가 실패한다. 서버의 감시는 오류를 기록만 한다(`shared/skill/references/scripts/server.cjs:614`) | `state/events` 확인을 `fs.watch` 대신 짧은 간격의 직접 읽기로 바꾼다. 제한 시간 5초와 기존 단언은 유지한다 |

**단계**
- [x] 1. 테스트의 파일 감시를 직접 읽기로 바꾼다.
- [x] 2. 필수 확인을 모두 통과시킨다.

**기준**

| ID | 기준 | 근거 |
|---|---|---|
| T4-C1 | 테스트가 `fs.watch`를 쓰지 않고, 제한 시간 5초와 기존 단언을 그대로 둔다 | 사용자 요청(전체 회귀 실패 조치), G4 |
| T4-C2 | 테스트 파일이 CPU 부하 상태에서 10회 연속 통과한다 | 같음 |
| T4-C3 | `tests/node/visual-companion.test.mjs`만 바뀐다 | 같음 |

**필수 확인 (Tester, `mode: task`)**

| ID | 명령 | 관련 이유 |
|---|---|---|
| T4-V1 | `node --test --test-reporter=tap tests/node/visual-companion.test.mjs` | 바뀐 테스트 파일 |

T4-C2는 Tester가 부하를 거는 foreground 명령 하나로 확인한다.

**보류 조건:** 고치려면 제품 코드를 바꿔야 하면 멈추고 보고한다.

**커밋 제목 예:** `test: visual companion 테스트의 파일 감시 제거`

---

### T5: 최종 Reviewer finding 수정 (follow-up)

**목표:** 최종 Reviewer finding F1을 고친다. `cooperative-cli.md`의 task 등록 예시가 새 workflow의 초기값(0)과 다른 `scopeVersion: 1`을 써서, 그대로 따르면 등록이 hold된다.
**선행:** T4의 커밋.

**파일 (bridge `allowedPaths`)**
- `shared/skill/references/cooperative-cli.md`
- `MANIFEST.sha256`
- `tests/node/fixtures/installed-layout-golden.json`

**단계**
- [x] 1. 예시의 `scopeVersion`을 0으로 바꾸고, `scopeVersion`과 `targetVersion`은 `status`의 값을 쓴다는 안내를 붙인다.
- [x] 2. 두 해시 파일을 다시 생성한다. 위 문서의 해시 항목만 바뀐다.

**기준:** `F1-fixed`. 필수 확인은 Tester 대신 최종 Reviewer recheck이다(follow-up task).

**커밋 제목 예:** `docs(skill): cooperative CLI 예시의 scopeVersion 정정`

---

## 최종 확인

모든 task의 수용과 커밋 뒤, 새 Tester 한 명이 `mode: final`로 검증된 HEAD에서 실행한다.

**전체 회귀:** 사용자가 요청하지 않았으므로 명령을 적지 않는다. final-mode Tester 배정 전에 Orchestrator가 사용자에게 전체 회귀 여부를 한 번 묻고 답을 기록한다.

**전체 회귀 결과(개정 v2):** 사용자가 2026-12-10에 승인해 `4dbf27f1`에서 실행했고 8개가 실패했다. 사용자 승인에 따라 T3 커밋 뒤 최종 recheck에서 전체 회귀를 한 번 더 실행한다. 이는 작업당 한 번이라는 기본 규칙의 명시적 예외다. recheck는 F3도 다시 확인한다(`status`는 `--input` 없이 실행한다).

**재실행 결과(개정 v3):** `468c6e83`의 recheck에서 앞선 실패 15개는 모두 통과했고 F3도 확인됐다. 새로 1개(`visual-companion.test.mjs`)가 실패해 T4로 고친다. T4 뒤 recheck는 고친 테스트, 관련 테스트, 병렬 Node 실행만 한다. 전체 회귀는 다시 실행하지 않는다.

**합친 관련 테스트**

| 출처 | 테스트 |
|---|---|
| T1 | `runtime-verification`, `runtime-assignment`, `runtime-acceptance`, `runtime-cooperative`, `runtime-git.integration`, `runtime-evaluate`, `runtime-versions` |
| T2 | `cooperative-cli-examples`, `instruction-language`, `rule-pins`, `test-scope-contract`, `instruction-layout`, `composite-instructions`, `agent-fragments`, `test_harness_contract.py`, `test_arc_policy.py` |
| T1·T2 | `installed-layout-golden` |

Node 테스트는 `tests/node/<이름>.test.mjs`다.

**계약 테스트:** 위 목록에 `global-config`, `role-policy`, `manifest`, `runtime-assets`, `package`, `tests/test_claude_payload.py`를 더한다. Orchestrator가 배정 전에 `tests/` 목록과 대조해 확정한다.

**검사 스크립트:** `npm run check:manifest`, `npm run check:role-policy`, `node scripts/update-runtime-assets.mjs --check`

**다시 볼 수 있는 겹침 파일:** `installed-layout-golden.json`, `MANIFEST.sha256`. T2가 T1 커밋 뒤에 다시 고친다.

**트리거 잠정 판정**

| 트리거 | 판정 | 대체 확인 |
|---|---|---|
| (1) 공유 모듈 | 해당. 런타임 모듈, fragment, skill reference는 여러 역할과 플랫폼이 읽는다 | 네 런타임 모듈(사본 포함), fragment, 바뀐 reference의 역의존성을 따라가 닿는 테스트 실행. 먼저 볼 후보: `lib/runtime/command.mjs`·`evaluate.mjs`를 거치는 runtime 테스트, 설치 테스트 `all-targets`·`consumer`·`grok-install` |
| (2) 외부 변경 통합 | 해당 없음. 통합 계획이 없다 | 생기면 다시 판정 |
| (3) 의존성·빌드 설정 | 해당 없음 | — |
| (4) 공개 인터페이스 | 해당 없음. ruleId, 키, 서명, 파일 이름이 그대로다 | — |

**최종 동작 확인 (CLI)**

도구: `node <checkout>/lib/runtime/cli.mjs`. 임시 HOME과 임시 Git 저장소에서만 실행하고 설치본은 쓰지 않는다. 증거는 JSON 출력 로그다. 게이트는 없는 것으로 가정하며, Tester 환경에서 막히면 unverified로 보고한다.

| ID | 확인 | 기준 |
|---|---|---|
| F1 | `init` 뒤 틀린 `expectedRevision`으로 `prepare` → reason의 값이 응답 `revision`과 같다 | T1-C2 |
| F2 | `actor.role` 없이 task 등록 `record` → `cooperative.verification-actor`와 누락 안내 | T1-C2 |
| F3 | `scope` record로 미결 항목을 만든 뒤 `status` → `Unresolved: unresolved entries: 1` | T1-C4 |

문서 변경에는 사용자가 관찰할 화면이 없으므로 동작 확인이 없다.

**최종 Reviewer:** 공유 런타임과 역할 계약을 바꾸는 중요 변경이므로, final-mode Tester 작업이 끝난 뒤 독립 Reviewer 한 명이 전체 변경을 한 번 검토한다. Reviewer는 Read·Grep·Glob만 쓰므로 Orchestrator가 diff 파일을 만들어 준다.

## 오류 추적표

| 오류 | 처리 | 기준 |
|---|---|---|
| A1 | T2 | T2-C1 |
| A2 | T2 | T2-C2 |
| A3 | T2 | T2-C3 |
| A4 | T2 | T2-C4 |
| A5 | T2 | T2-C5 |
| A6 | T2 | T2-C6 |
| A7 | T2 | T2-C7 |
| A8 | T2 | T2-C8 |
| B1 | T1, T2 | T1-C1, T2-C13 |
| B2 | T1 | T1-C2 |
| B3 | T2 | T2-C9 |
| B4 | T1 | T1-C3 |
| B5 | T1, T2 | T1-C4, T2-C10 |
| B6 | T1, T2 | T1-C5, T2-C10 |
| B7 | T1, T2 | T1-C6, T2-C10 |
| C1 | T2 | T2-C11 |
| C2 | 해당 없음 (이미 해결) | T2-C9에서 순서의 한 단계로만 포함 |
| C3 | T2 | T2-C12 |
| D1 | T2 | T2-C13 |
| D2 | T2 | T2-C13, T2-C14 |

## 변경하지 않는 파일

| 대상 | 이유 |
|---|---|
| `*/agents/arc-planner.md` | 자리표시자만 담는다. 실제 변경은 설치 시 렌더 결과에 나타난다 |
| `shared/skill/references/writing-plans.md`, 4개 플랫폼 `SKILL.md`, `lib/policy/role-policy.json` | 설계에서 제외 |
| `bootstrap.mjs`, `cooperative-schema.mjs`, `command.mjs`, `role-routing.mjs` | 라벨, 스키마, 명령이 그대로다 |
| `tests/test_*.py`, `tests/node/fixtures/instruction-contracts.json` | 고정 대상이 이번 변경에 없거나 실행만 한다 |
| `docs/harness-operation*.md` | 바뀌는 reason을 인용하지 않는다 |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| J1 | task를 2개로 나눈다 | Planner 프로필 변경은 문장 하나이고 A1이 세 곳에 같은 규칙을 요구한다 |
| J2 | V:198은 `verification-result`일 때 `state.revision+1`을 안내한다 | 저장된 hold가 revision을 올린다 |
| J3 | ACC:61은 `prepared` intent만 나열한다 | `unknown`·`mismatch`는 결과가 이미 기록된 상태라 "unrecorded"가 아니다 |
| J4 | 동시에 도는 shard Tester는 `final-<shard id>`를 쓴다 | 같은 workflow·task·role의 동시 배정은 `duplicate_dispatch`로 거절된다 |
| J5 | 예시 JSON 블록에 명령 이름을 붙인다 | 테스트가 명령을 추측하지 않는다 |

## 진행 기록

- [x] T1
- [x] T2
- [x] T3
- [x] T4
- [x] T5
- [ ] 최종 확인
- [ ] 최종 Reviewer

## 개정 이력

| 버전 | 승인 | 내용 |
|---|---|---|
| v1 | 2026-12-10 사용자 승인 | 최초 계획 |
| v2 | 2026-12-10 사용자 승인 | T3(전체 회귀 실패 수정)와 전체 회귀 재실행 추가 |
| v3 | 2026-12-10 사용자 승인 | T4(파일 감시 자원 부족으로 실패한 테스트 수정) 추가 |
| v4 | 2026-12-10 사용자 승인 | T5(최종 Reviewer finding 수정) 추가 |
