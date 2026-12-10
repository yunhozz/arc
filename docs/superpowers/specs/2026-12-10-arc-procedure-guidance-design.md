# ARC 절차 안내 보강 설계

- 날짜: 2026-12-10
- 경로: Planned (짧은 설계 → 계획)
- 대상 브랜치: `fix/arc-procedure-guidance` (base `master` @ `dfcb5d1b`)
- 입력: nanet-menu-bot 작업(workflow `nanet-http-resilience`, Mixed routing, Planned, T1–T6 + final)에서 발생한 ARC 절차 오류 20건과, 현재 소스와 대조한 Scouter 조사 결과

## 목적

20건의 원인은 세 가지로 묶인다.

- 문서에 작업 순서와 예시가 없었다.
- Orchestrator 체크리스트에 필요한 항목이 빠져 있었다.
- 런타임 hold 메시지가 원인과 다음 행동을 알려주지 않았다.

이 세 가지를 정본(source)에서 고쳐, 같은 오류가 다시 나지 않게 한다.

## 범위

**하는 것**

- 공유 reference 문서와 체크리스트를 보강한다.
- 새 reference `cooperative-cli.md`를 추가한다.
- Planner 프로필 fragment를 수정한다.
- 런타임 hold의 `reason` 문장을 수정한다.

**하지 않는 것**

- `superseded` 상태 추가, intent 시각 필드 추가, prepare 시각과 Tester 실행 시각의 비교
- 런타임 hold 게이트 추가(A5)
- ruleId, 출력 키 이름, 저장 형식, `cooperative-9` 라벨 변경

## 접근

채택안은 하나다. 문서와 체크리스트를 보강하고, 런타임은 `reason` 문장만 바꾼다.

다른 안은 아래 이유로 제외했다.

- 저장 형식을 바꾸는 안: 사용자가 범위 밖으로 정했다.
- 문서만 바꾸는 안: B1·B2·B4–B7의 메시지 요구를 채우지 못한다.

## 변경 단위

1. **새 reference `shared/skill/references/cooperative-cli.md` (영문)**
   - 정상 순서도: task 등록 → assign-agent prepare → Implementer → 결과 검토 → 대상 staging → check prepare → Tester → result → accept → commit prepare → `git commit` → reconcile
   - 명령별 최소 예시 JSON: task 등록 record, check descriptor, check result `data`, accept, commit prepare, reconcile
   - 계획 개정 예시 JSON
   - hold 이유별 다음 행동 표
   - 연결: `verification-common.md`의 cooperative lifecycle 절과 `handoff-common.md`의 initial assignment 절에서 상대 링크로 연결한다.
2. **common 문서 수정**: `planning-common.md`, `coordination-common.md`, `verification-common.md`, `handoff-common.md`, `limits-common.md`
3. **플랫폼 문서**: `claude/skill/references/limits.md`에 SendMessage 후속 문장을 추가한다.
4. **Planner 프로필**: `lib/prompts/agent-fragments.json`의 `planner.task-shape`를 수정한다. 4개 플랫폼의 `agents/arc-planner.md`는 자리표시자만 담으므로 그대로이고, 본문은 설치할 때 렌더링된다.
5. **런타임 reason 문장**: 정본 `lib/runtime/*.mjs`를 고치고, `shared/skill/runtime/`을 다시 생성한다.

## 런타임 메시지 초안 (ruleId 유지)

| 위치 | 새 reason |
|---|---|
| `verification.mjs:198` | `Stale verification request; resend with expectedRevision <rev>`<br>`result`/`reconcile`의 hold는 저장되면서 revision이 1 오르므로(`cooperative.mjs:282`), 이 경로의 `<rev>`는 저장 뒤의 값이다. |
| `verification.mjs:199` | role이 없을 때: `Orchestrator statement required; actor.role is missing, set actor.role to "orchestrator"`<br>값이 다를 때: `...; actor.role must be "orchestrator"` |
| `verification.mjs:208` | 원인별로 나눈다.<br>check 요청: `Final scope is review-only; record final-mode Tester results in the plan-level progress record and the canonical handoff record, not as a cooperative check`<br>taskId가 있을 때: `Final review takes no taskId`<br>그 밖: `Final review follows accepted tasks and required task checks; not accepted: <ids>` |
| `verification.mjs:218` | `Reconcile the existing verification intent <intentId> (status <status>) with result or reconcile before preparing another` |
| `assignment.mjs:207` | `Stale assignment request; resend with expectedRevision <rev>` |
| `assignment.mjs:232` | 미등록일 때: `Task <id> is not registered; record acceptance-evidence with data.kind "task" before assign-agent prepare`<br>경로가 task 밖일 때: `...; paths outside task <id>: <paths>`<br>경로가 기록된 scope 밖일 때: `...; paths outside recorded scope version <n>: <paths>` |
| `acceptance.mjs:60` | 원문 뒤에 원인을 붙인다. 대상: revision(현재 값), actor.role, 미등록, 승인 없음, status, 기존 acceptance ID, 커밋 완료 |
| `acceptance.mjs:61` | 원문 뒤에 `; unrecorded check intents: <ids>`를 붙인다. |
| `cooperative.mjs:53` (status) | `Unresolved: <intentId> (<operation>, <status>), ...`<br>미결 planner stage, unresolved 항목 수, pending revision 수도 함께 쓴다. |
| `cooperative.mjs:67` | `Stale request; resend with expectedRevision <rev>` |

## 오류별 조치 매핑

분류: a=문서 누락·모호, b=런타임 동작·메시지, c=Orchestrator 지침·체크리스트

| ID | 분류 | 변경 위치와 내용 |
|---|---|---|
| A1 | c | 아래 세 곳에 같은 규칙을 명시한다. 규칙: task 필수 확인은 관련 테스트와 정적 검사만 넣고, 전체 회귀는 사용자가 승인한 경우에만 final mode에서 실행한다.<br>- 계획 작업 형식(계획 템플릿 역할): `planning-common.md:186`<br>- Planner 프로필: `planner.task-shape`<br>- Orchestrator 계획 검토 체크리스트: `planning-common.md:53` |
| A2 | c | 발송 전 점검(`coordination-common.md:69`)에 두 항목을 추가한다.<br>- 기준끼리 충돌하지 않는가<br>- 계획 전역 제약(기존 테스트 수정 허용 범위)과 맞는가 |
| A3 | c | `verification-common.md`의 시험 범위 절에 Tester brief 필수 슬롯을 신설한다. 슬롯: mode, scratch 로그 경로, junit 경로, 명령별 관련 사유 |
| A4 | a | `handoff-common.md:137`과 `verification-common.md:150`에 순서를 명시한다: 결과 검토 → 대상 staging → check prepare → Tester. 순서도는 새 파일에 둔다. |
| A5 | c | 발송 전 점검에 "첫 Implementer 배정 전 canonical handoff record 존재 확인"을 추가한다. `handoff-common.md` initial assignment 1단계에서 이 항목을 참조한다. |
| A6 | c | `coordination-common.md:61`의 Criteria 형식을 바꾼다. 승인 문서 원문을 절대 경로·줄 범위와 함께 인용하고, Orchestrator가 덧붙인 기준은 출처를 표시한다. 발송 전 점검에 "기준이 승인 문서보다 넓은가"를 추가한다. |
| A7 | c | `planning-common.md:53` 고정 체크리스트에 예시 값(날짜·요일·수치) 사실 확인을 추가한다. |
| A8 | c | `coordination-common.md:64`의 Evidence 형식을 "절대 경로 + 줄 범위"로 정한다. 발송 전 점검에 두 항목을 추가한다.<br>- 지시가 대상 역할의 도구 목록 안에 있는가<br>- Reviewer에게 diff 파일이나 변경 파일 목록을 주는가 |
| B1 | b | `assignment.mjs:232` 메시지를 원인별로 나눈다. 다음 행동 표에도 넣는다. |
| B2 | b | `verification.mjs:198·199`, `assignment.mjs:207`, `acceptance.mjs:60`, `cooperative.mjs:67`의 메시지를 고친다. 현재 revision 값은 이미 응답의 `revision` 필드로 반환된다(`bootstrap.mjs:15`). 이번에는 reason 문장에도 그 값을 넣는다. |
| B3 | a | `handoff-common.md:161`을 번호 순서로 다시 쓴다: save-revision → approval record → task 재등록 → (필요 시) assignment-end. 새 `messageRef`를 가리키는 `documents[].approvalRef`와 `affectedTaskIds`는 approval record 안에 함께 넣는다(`assignment.mjs:121`). 재등록 task의 `approvalRef`도 같은 값이다(`verification.mjs:83`). 예시 JSON은 새 파일에 둔다. |
| B4 | b | `acceptance.mjs:61` 메시지를 고친다. |
| B5 | a+b | 계획 개정 시 미결 intent가 stale로 바뀌는 처리를 `verification-common.md:143`에 문서화한다. 이 처리는 이미 있다(`verification.mjs:139`). status 메시지에 미결 intent 목록을 넣는다(`cooperative.mjs:53`). |
| B6 | a+b | `verification-common.md`에 재검증 순서를 쓴다: 이전 intent 결과 기록 → staging → 새 prepare → Tester resume. `verification.mjs:218` 메시지에 intent ID를 넣는다. |
| B7 | a+b | `verification-common.md:137`에 final 기록 경로와 final 디스패치 `taskId` 규칙(`final`)을 쓴다. `verification.mjs:208` 메시지를 원인별로 나눈다. |
| C1 | a | `limits-common.md:14`에 일반 문장을 넣는다: 같은 인스턴스에 후속 질문을 할 때는 새 예약이나 lease가 필요 없다. `claude/skill/references/limits.md`에는 SendMessage 사용 문장을 넣는다. |
| C2 | 해당 없음 | 이미 해결되어 있다(`handoff-common.md:161`, `assignment.mjs:140-157`). B3 순서의 마지막 단계로 포함한다. |
| C3 | c | `planning-common.md:53` 4항과 `coordination-common.md:79`에 규칙을 추가한다. 예산을 넘긴 완성 초안이라도 근거가 경로·줄로 검증되면 수용한다. 이때 초과 횟수, 이유, 수용 근거를 handoff record에 기록한다. |
| D1 | a | `verification-common.md:131`과 새 파일에 쓴다: change fingerprint는 index 상태를 포함하므로 check prepare 전에 staging한다. |
| D2 | a | 새 파일 `cooperative-cli.md`에 둔다. |

## 호환성

- **ruleId와 출력 키**: 바꾸지 않는다. `cooperative.mjs:53·67`의 hold에는 기존에 없던 `reason`이 붙는다. 같은 키가 다른 hold에서 이미 쓰이므로, 이 변경은 "메시지만" 범위로 해석한다.
- **runtimeHash**: 바뀐다. `tests/node/runtime-versions.test.mjs`의 `baselineHash`를 다시 고정하고, 이전 값은 `previousRuntimeHash`로 옮긴다.
- **진행 중인 워크플로**: 업데이트 후 `cooperative.versions` hold가 나면 사용자 승인을 받아 `version-transition`을 기록해야 한다. 그러면 미커밋 task의 check와 final review를 다시 해야 한다. 업데이트는 진행 중인 워크플로가 없을 때 하기를 권한다.
- **라벨**: `cooperative-9`를 유지한다. 근거는 `handoff-common.md:165`와 선례 `b9d23340`이다.

## 검증

- 런타임: 새 reason 문장에 ID와 현재 revision이 들어 있는지 단언을 추가한다. 대상은 runtime-verification, acceptance, cooperative, assignment 테스트다.
- 예시 JSON: 새 문서의 예시 JSON이 cooperative 스키마 검증을 통과하는지 확인하는 테스트를 추가한다.
- 고정값과 생성물:
  - `runtime-versions.test.mjs`
  - `installed-layout-golden`
  - `instruction-language`
  - `instruction-layout`
  - `rule-pins`
  - `agent-fragments`
  - `node scripts/update-runtime-assets.mjs --check`
  - `npm run check:manifest`
- 실행 범위: task 단계에서는 관련 테스트만 실행한다. 전체 회귀는 사용자가 승인한 경우에만 final mode에서 실행한다.

## 파일별 변경 여부

**변경**

- 새 파일: `shared/skill/references/cooperative-cli.md`
- common 문서 5개: `planning-common.md`, `coordination-common.md`, `verification-common.md`, `handoff-common.md`, `limits-common.md`
- `claude/skill/references/limits.md`
- `lib/prompts/agent-fragments.json`
- `lib/runtime/{verification,assignment,acceptance,cooperative}.mjs`와 생성 사본
- 고정값: runtime-versions, installed-layout golden, rule-pins(필요 시), instruction-language, `MANIFEST.sha256`
- 런타임 테스트와 예시 JSON 테스트
- 이 설계 문서와 계획 문서

**변경 없음**

| 대상 | 이유 |
|---|---|
| `shared/skill/references/writing-plans.md` | 업스트림 원본이고 provenance 해시로 검증된다. 계획 템플릿 역할은 `planning-common.md:186`이 맡는다. |
| 4개 플랫폼 `SKILL.md` | 새 문서는 verification·handoff 절을 거쳐 도달한다. SKILL 크기 상한도 고려했다. |
| 그 밖의 플랫폼 reference | Shared text가 그대로 적용된다. |
| `lib/policy/role-policy.json` | 정책 문장은 바꾸지 않는다. |
| `bootstrap.mjs` | 라벨을 유지한다. |
| `cooperative-schema.mjs`, `command.mjs`, `role-routing.mjs`, 저장 형식 | 이번 변경은 메시지만 다룬다. |
| Tester·Reviewer·drafting fragment | 슬롯과 점검은 Orchestrator brief의 책임이다. Reviewer는 이미 산출물을 읽도록 되어 있다. |
| `scripts/check-installer-parity.mjs` | 레거시 테스트 목록만 다룬다. |

## 결정 목록

**사용자 결정**

- 런타임은 메시지만 바꾼다.
- 범위 밖: superseded 상태, 시각 필드, 시각 비교
- A5는 체크리스트로 처리한다.
- 브랜치는 `fix/arc-procedure-guidance`로 한다.
- 경로는 Planned로 한다.

**작성자 판단**

1. 새 파일 이름은 `cooperative-cli.md`로 하고, SKILL 표에 행을 추가하지 않는다.
2. revision 불일치 reason에 현재 revision을 넣는다.
3. final 디스패치의 `taskId`는 `final`로 한다. 동시에 도는 shard Tester만 `final-<shard id>`를 쓴다.
4. C3: 근거가 검증된 예산 초과 초안은 수용하고 근거를 기록한다.
5. 예시 JSON 스키마 테스트를 추가한다.
6. SendMessage 문장은 Claude 문서에만 넣는다.
7. `cooperative.mjs:53·67`에 `reason`을 붙이는 것은 메시지 범위로 해석한다.
8. 라벨을 유지한다.
