# 최종 Reviewer 후속 커밋 경로, Supervised 전체 회귀 요청 인정, Tester loopback 기본 부여 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- 모든 run mode에서, 원래 요청에 있는 명시적 전체 회귀 요청이나 거부를 워크플로의 결정으로 인정합니다(항목 2).
- 최종 Reviewer finding 수정을 final Reviewer follow-up task로 Tester check 없이 수락하고, 하나의 후속 커밋으로 만듭니다(항목 3).
- bridge `arc_tester` 디스패치에 loopback 접근을 기본으로 부여하고, 그 결과를 `toolAccessDefault`로 보고합니다(항목 4).

**Architecture:**
- T1은 정책 문장만 바꿉니다.
- T2는 다음 두 부분을 함께 바꿉니다.
  - cooperative 런타임: `verification.mjs`, `acceptance.mjs`, `cooperative-schema.mjs`
  - 정책: `verification-common.md`의 lifecycle 절
- T3는 다음 두 부분을 함께 바꿉니다.
  - routing 런타임: `tool-access.mjs`, `role-routing.mjs`
  - 정책: `coordination-common.md`
- 각 task는 원문, 핀, 테스트, 생성 출력(manifest, golden, `renderingBaseline`)을 함께 갱신합니다.
- 세 task는 `rule-pins.json`과 생성 출력을 공유하므로 직렬로 실행합니다.

**Tech Stack:** Node ESM 런타임, `node:test`, Python `unittest`, Markdown reference, JSON fixture

**Spec:** `docs/superpowers/specs/2026-12-06-final-followup-loopback-design.md` v1(사용자 승인 2026-12-06)

**작성:** Planner 초안, Orchestrator 저장

## 실행 대상과 기준

- 워크트리: `/Users/yunho/Desktop/project/arc/.claude/worktrees/configure-diagram-tiers`
- 브랜치와 기준 HEAD: `feat/configure-diagram-tiers`, `e57ad204a8935eb4969e65fcc09e511fae13f944`
- 시작 시 작업 트리: 추적되지 않은 설계 문서 1개 외에는 깨끗합니다.
- 수준과 위험도: Planned, 위험도 높음
  - 공유 검증·조정 계약 문장을 바꿉니다.
  - cooperative 수락·커밋 gate를 바꿉니다.
  - 모든 bridge Tester 디스패치의 샌드박스 권한 기본값을 바꿉니다.
- 동시 작업: 확인된 것이 없습니다. 같은 워크트리에서 `MANIFEST.sha256`이나 golden을 바꾸는 다른 workflow가 있으면, Orchestrator가 재생성 단계를 그 작업과 직렬화합니다.

## Global Constraints

- 영어 규칙 문장은 아래 "정확한 문장" 절의 내용을 바이트 그대로 씁니다. 이 계획이 지정하지 않은 핀 문장은 바꾸지 않습니다.
- 다음 파일은 변경하지 않습니다(설계 4절).
  - `lib/policy/role-policy.json`, `shared/skill/runtime/role-policy.json`
  - `shared/skill/references/commit-common.md`
  - `{claude,codex,gemini,grok}/skill/references/planning.md`
  - `lib/runtime/role-bridge-args.mjs`, `role-supervisor.mjs`, `role-dispatch-store.mjs`, `native-host-service.mjs`, `assignment.mjs`, `command.mjs`(P7, P8)
  - tool access gate 측정값(`TOOL_ACCESS_ADAPTERS.*.gates`)
  - `docs/superpowers/plans/2026-12-06-full-regression-once.md`
  - 설치본 `~/.claude/skills/arc`
- 테스트 파일에는 핀 문장을 리터럴로 쓰지 않고 `pinText('RP-xxx')`로 참조합니다. `rule-pins.test.mjs`의 "rule pin texts appear in no other test file" 검사 때문입니다. 퇴역 문구는 부분 문자열 리터럴로 씁니다.
- 새 핀 ID는 RP-1004, RP-1005, RP-1006입니다. RP-1003이 현재 마지막 핀입니다(`rule-pins.json:14528`).
  - 새 핀의 `origin`: `["docs/superpowers/plans/2026-12-06-final-followup-loopback.md S<번호>"]`
  - 교체하는 핀(RP-761): 기존 `origin`을 유지하고 같은 형식의 항목을 하나 덧붙입니다.
- **timeout 옵션 금지:** 여러 테스트 파일을 실행하는 명령에는 `--test-timeout`이나 다른 per-test·per-file timeout 옵션을 넣지 않습니다(RP-1001). 단일 파일을 격리해 재실행할 때만 넣을 수 있습니다.
- 명령은 저장소 루트에서 실행합니다.
- `tests/node/run-suites.mjs`의 SERIAL 목록에 있는 `role-bridge-run.test.mjs`와 `role-routing-dispatch.test.mjs`는 별도 명령 `node --test --test-concurrency=1 <files>`로 실행합니다. 나머지는 한 번의 병렬 `node --test` 명령으로 실행합니다.
- **Tester 권한(사용자 결정):** 이 workflow의 모든 bridge Tester 디스패치(task, final, baseline)에는 Orchestrator가 `toolAccess` `{"network": "loopback", "domains": [], "unixSockets": [], "paths": [], "services": [], "envPresets": []}`를 명시적으로 요청합니다. 설치된 런타임은 재설치 전까지 바뀌지 않기 때문입니다(설계 8절).
- `listen EPERM`처럼 sandbox에서만 생기는 실패는 환경 제약으로 보고합니다. 코드 결함으로 분류하지 않습니다.

## 근거 (Planner 조사, HEAD `e57ad204`)

### E1. 설계 10절 확인 결과

| 항목 | 결과 |
|---|---|
| `validateCooperativeState` 위치 | `lib/runtime/cooperative-schema.mjs:111`. task는 `id`, `paths`, `criteria`, `requiredChecks`, `dependencies`의 존재만 검사합니다(:124-125). acceptance는 `documentEvidence`만 검사합니다(:131). 따라서 `followUp`과 `finalFingerprint`는 지금도 거부되지 않습니다. 필드 형식 검증만 추가합니다(P6). 명령 검증(`validateCooperativeCommand` :92-102)은 task 필드를 제한하지 않습니다. 필드 화이트리스트는 `verification.mjs:148`의 `fields(t,[...])`에 있습니다. |
| `command.mjs`의 prepare 결과 제한(R4c) | 없습니다. `shape`는 native start 외에는 항등 함수입니다(:84). prepare 결과는 `{workflowId,...result}`로 그대로 출력됩니다(:149-151). 입력 키 화이트리스트(:118)는 입력에만 적용됩니다. **변경 없음.** |
| `test-scope-contract.test.mjs`가 단언하는 verification 문구 | lifecycle 절(:130, :139)의 문장은 단언하지 않습니다. 핀도 없습니다(rule-pins에 `MUST contain at least one descriptor`, `Plan-final findings repeat`가 없음). Approved full regression 단락은 `:384-405`에서 `decisionRules` `['RP-565','RP-869','RP-904','RP-978','RP-979','RP-1000','RP-980','RP-981']`로 단언합니다. `retiredPhrases`(:29-69)는 `verification.md`, `handoff-prep.md`, `planning.md`, fragment registry, 렌더된 profile만 검사하고 **coordination 문서는 검사하지 않습니다**(:663-685). |
| RP-761과 :130, :139 관련 pin | `NEVER enable additional access by default for Tester.`는 **RP-761**(`rule-pins.json:10977-10991`)입니다. category `role-boundary`, doc `coordination`, 4개 플랫폼입니다. `coordination-common.md:201`에서 RP-760 바로 뒤, `Check the dispatch's \`toolAccess.conditions\`…` 앞에 있습니다. :130과 :139에는 pin이 없습니다. RP-869는 `:12563`에 있습니다. |
| `composite-instructions.test.mjs` :98, :116 | 옛 문장을 리터럴로 단언하지 않습니다. RP-760과 RP-761의 `origin`이 이 줄을 이력으로 가리킬 뿐입니다. 설계 4절의 "변경"은 coordination 퇴역 검사를 추가하는 용도로만 씁니다(P2). |
| runtime 테스트 파일 | 항목 3: `tests/node/runtime-verification.test.mjs`(fixture `fixture(scope,operation)`, `gate`, `prepared`, `result`), `tests/node/runtime-acceptance.test.mjs`(`fixture`, `accept`, `accepted`, `prepare`, `prepared`, `reconcile`, `revisedAcceptanceFixture`), `tests/node/runtime-cooperative.test.mjs`. 항목 4: `tests/node/tool-access.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`(`prepare`, `request`, `toolAccessRequest`, `readLease`, `runCli`), `tests/node/role-bridge-args.test.mjs`(:195-227 claude loopback, :310 codex `allow_local_binding`). |
| 생성 명령 | 직전 계획의 절차를 그대로 쓸 수 있습니다. `node scripts/update-manifest.mjs [--check]`, `node tests/node/fixtures/installed-layout.mjs --diff/--write`(`build/native` 필요), `tests/node/plan.test.mjs` `renderingBaseline` 8개 해시. `installed-layout-golden.json`에는 런타임 경로도 들어 있으므로(grep), T2와 T3에서는 런타임 파일 줄도 `~`로 나타날 수 있습니다. |
| `assignment.mjs:203-220` 충돌 검사 | follow-up task에는 영향이 없습니다. 이미 커밋된 task의 성공한 assign 의도는 `completed`이므로 `paths` 원인에서 빠집니다(:207, :211). `task` 원인은 같은 taskId에만 적용됩니다(:210). 새 correlation만 쓰면 충돌이 없습니다. **변경 없음**(P8). |

### E2. 런타임 현재 동작 (설계 R3·R4 근거)

- `verification.mjs:148`: task 등록 시 `requiredChecks.length`가 1 이상이어야 하고, 허용 필드는 11개입니다.
- `:158-159`: final finding의 resolve는 어떤 task에든 배정된 Implementer가 할 수 있습니다.
- `:174`: task check가 등록된 descriptor와 같아야 합니다.
- `:175`: final review는 모든 task가 `accepted` 또는 `committed`여야 합니다. `finalCorrection` 판정(:176)이 :175보다 뒤에 있습니다.
- `acceptance.mjs:25-32` `checkEvidence`: task Tester check와 task 범위 finding을 요구합니다.
  - `:88` reconcile은 `{tasks:{[id]:a.changeFingerprint}}`만 넘깁니다. 그래서 final 지문 비교에는 저장값이 필요합니다(R3f).
- `readCooperativeChanges`(:228)의 `final` 지문은 target(head 포함), index 전체, 추적·미추적 파일 전체 바이트로 계산합니다.
- `role-routing.mjs:466-479`: 명시적 `toolAccess`만 평가합니다. lease에는 `toolAccess:toolAccess??null`로 저장합니다(:533).
- `tool-access.mjs`:
  - `toolAccessReasons`(:288): gate가 `pass`나 `conditional`이 아니면 `permission_scope_unverified`를 돌려줍니다.
  - codex `extraMechanisms`(:184)는 network가 있으면 `codexProfile`을 추가합니다.
  - codex preflight `codexUserProfileConflict`(:132)는 사용자 config에 `permissions`와 `arc_bridge`가 있으면 `permission_scope_unverified`를 돌려줍니다.

### E3. 기본값 도입으로 깨질 수 있는 기존 단언

- `role-routing-dispatch.test.mjs:1567-1582`의 `prepare without toolAccess writes v4 toolAccess null`은 codex bridge Tester를 명시 요청 없이 prepare하고 다음을 단언합니다.
  - `Object.hasOwn(result,'toolAccess')===false`
  - `stored.toolAccess===null`
- 기본값을 도입하면 이 테스트는 실패합니다(P9).
- Tester를 bridge로 prepare하는 다른 테스트 파일(grep `prepareRoleDispatch|'prepare-dispatch'|prepare(f, request('arc_tester'`) 목록:
  - `anchor-flip`, `anchor-migration`, `capability-surfaces`, `composite-instructions`, `composite-live`, `dispatch-lease-v2`
  - `gemini-bridge`, `gemini-composite`, `grok-bridge`, `grok-composite`, `host-gemini-grok`
  - `role-bridge-observe-wait`, `role-bridge-resume`, `role-bridge-run`, `role-routing-anchor`, `role-supervisor-descendants`
- 이 파일들의 실행 인자나 lease 단언이 기본값 때문에 바뀔 수 있습니다(P10).

## 작성자 판단 (Planner)

| ID | 판단 | 이유 |
|---|---|---|
| P1 | 새 핀은 RP-1004(S1), RP-1005(S2), RP-1006(S3)입니다. S4는 RP-761의 `text`를 교체하고 ID와 category(`role-boundary`)를 유지합니다. 새 핀 category: RP-1004 `approval`, RP-1005·RP-1006 `role-boundary` | RP-1003 다음 빈 번호입니다. RP-869와 RP-978의 관례(`approval`)를 따릅니다. RP-1005와 RP-1006은 역할별 수락·resolve 경계입니다. RP-761 교체는 설계 "pin 교체"를 따르고, 같은 위치·같은 주제라 ID 연속성을 유지합니다. |
| P2 | 옛 RP-761 문장을 `test-scope-contract.test.mjs` `retiredPhrases`에 추가합니다(설계, AC-8). 또 `composite-instructions.test.mjs`에 coordination 전용 검사를 추가합니다: 새 RP-761이 4개 플랫폼 coordination 문서에 정확히 1회 있고, 옛 문장은 없는지 확인합니다. | 기존 `retiredPhrases` 검사는 coordination 문서를 읽지 않습니다(E1). 설계 4절이 이 파일을 변경 대상으로 지목했고, 이미 `coordination(platform)` helper가 있습니다. |
| P3 | `followUp` 형식은 정확히 `{findingIds}`입니다. 한 finding은 다른 task(같은 id 재등록 제외)의 `followUp`에 이미 지목되어 있으면 hold합니다. | 설계 J8(수정자와 커밋 범위 결합)에 따라 resolve 주체를 하나로 정하려면 지목하는 task가 하나여야 합니다. |
| P4 | `finalFingerprint`는 요청 인자로 받지 않습니다. 런타임이 수락 시점의 `evidence.changes.final`로 채웁니다. | `accept` 인자 스키마(`acceptance.mjs:43`)를 바꾸지 않습니다. Orchestrator 입력 실수로 생기는 불일치도 막습니다. |
| P5 | follow-up 대상 check의 hold는 `ruleIds:['cooperative.verification-follow-up']`, reason `Final Reviewer follow-up task has no Tester check`입니다. 초기 final review에 pending follow-up이 있을 때는 기존 `verification-final` 규칙과 reason을 그대로 씁니다. | 설계 R3c의 예시 문구를 그대로 씁니다. 기존 hold reason은 바꾸지 않습니다. |
| P6 | `cooperative-schema.mjs`에 선택 필드 형식 검증을 추가합니다. `t.followUp`이 있으면 `{findingIds}`이고 비어 있지 않은 고유 문자열 목록이어야 합니다. `a.finalFingerprint`가 있으면 `sha256:` 해시여야 합니다. | 현재 검증기는 두 필드를 이미 통과시킵니다(E1). R3g의 "허용"은 형식 검증으로 구체화합니다. 두 필드가 없는 기존 상태는 그대로 유효합니다(R4). |
| P7 | `lib/runtime/command.mjs`는 바꾸지 않습니다. | prepare 결과를 제한하지 않습니다(E1). R4c의 조건이 성립하지 않습니다. |
| P8 | `lib/runtime/assignment.mjs`는 바꾸지 않습니다. | 충돌 검사가 커밋된 task의 경로를 제외합니다(E1). |
| P9 | `role-routing-dispatch.test.mjs:1567` 테스트를 다음처럼 고칩니다. 이름은 `prepare without toolAccess writes v4 toolAccess null when the default cannot apply`로 바꿉니다. codex 사용자 config에 `[permissions.arc_bridge]` 충돌을 만든 뒤 다음을 단언합니다. `decision:'allow'`, `toolAccessDefault` `{applied:false, reason:'permission_scope_unverified'}`, `stored.toolAccess===null`, lease 키 순서 유지. 기본값이 적용되는 codex 사례는 새 테스트로 분리합니다. | 이 테스트의 의도(v4 lease의 null 저장과 키 순서)를 보존하면서 새 기본값과 모순되지 않게 합니다. |
| P10 | E3의 다른 테스트가 기본값 때문에 실패하고, 그 테스트의 목적이 tool access와 무관하면, 해당 prepare 요청에 명시적 opt-out `toolAccess: toolAccessRequest()`(`network: null`)나 같은 값의 리터럴을 추가합니다. 기대 인자는 바꾸지 않습니다. 목적이 기본 권한 자체를 단언하는 것이면 Implementer는 멈추고 보고합니다. | 테스트 의도를 보존합니다. 기존 기대값을 기본값에 맞춰 바꾸면 검사 대상이 조용히 바뀝니다. |
| P11 | 기본값은 `role-routing.mjs:466`의 명시값 평가와 같은 자리에서 평가합니다. `arc_tester`가 그 지점에 도달하면, 이후 다른 이유로 hold되어도 `result.toolAccessDefault`를 채웁니다. | 설계 R4b 4번 "항상 보고"를 따릅니다. 그보다 앞선 deny(입력 오류, legacy role)와 activation 실패에는 보고하지 않습니다. 그 시점에는 route가 정해지지 않기 때문입니다. |
| P12 | helper 반환 형식은 `defaultTesterAccess({role, route})` → `{access: DEFAULT_TESTER_ACCESS}` 또는 `{reason: 'role_excluded' \| 'route_native'}`입니다. | 설계 R4a의 "상수 또는 reason 반환"을 한 객체 형식으로 정합니다. |
| P13 | 최종 동작 확인의 follow-up 흐름에서는 대기 중인 개정 승인 record를 `affectedTaskIds:[<follow-up id>]`로 follow-up task 등록 전에 기록합니다. | `affectedTaskIds`가 없는 approval은 모든 task를 무효화합니다(`cooperative.mjs:248`, `verification.mjs:121-139`). 커밋된 task를 지목하면 `evaluateCommittedImpact`가 hold합니다. 설계 흐름 3단계의 기존 규칙(`verification-common.md:141`)을 적용하는 것입니다. 이 판단은 정책 문장을 추가하지 않습니다. |

열린 결정은 없습니다(문서 끝 참조).

---

## 정확한 문장 (영어 원문, 바이트 그대로)

### T1 문장

**S1. RP-1004 추가** (`shared/skill/references/verification-common.md` **Approved full regression** 단락, RP-869 바로 뒤·RP-904 앞, 공백 하나로 구분)

```
In every run mode, an explicit user request for full regression in the original request, meaning a request that names full regression or the project's whole test suite for this work, is such an approval, and an explicit refusal there is the workflow's decision not to run it; a request only to test thoroughly is neither, and approving a spec or plan that mentions full regression is not such an approval unless the approval message itself approves full regression. Orchestrator records the quoted request with the decision.
```

### T2 문장

**S2. RP-1005** (`verification-common.md:130`, 1번 항목 끝의 두 문장을 교체)

```
`requiredChecks` MUST contain at least one descriptor, and each descriptor is a check that the plan assigns to the task's Tester, except in a final Reviewer follow-up task below. A documentation-only task registers a light check, such as a document-structure or generated-output check; outside a final Reviewer follow-up task the CLI has no acceptance path without a Tester check.
```

**S3. RP-1006** (`verification-common.md:139` 단락 바로 뒤에 새 단락. 앞뒤를 빈 줄로 구분하고 :141 Scope/document 단락 앞에 둡니다)

```
A final Reviewer follow-up task carries a correction for final-review findings after every plan task is committed: Orchestrator registers it with `followUp: {findingIds}` naming those findings, `requiredChecks: []` and paths inside the approved scope that cover the correction, every pending approved spec or plan revision and the plan document when plan-level progress records ride the commit. Only an Implementer assigned to that task resolves those findings. Orchestrator stages the correction, the pending revisions and the progress records that are already final before recording the resolution, and the Reviewer recheck runs at that fingerprint. Acceptance requires each named finding closed by that recheck at the current fingerprint and no Tester check; the commit that follows is the one focused follow-up commit. A record that becomes final only after the recheck, such as that round's verdict, stays in the canonical handoff record until a later commit carries it. A change after the recheck needs a new resolution and recheck. Final Tester failures keep Implementer → Tester and never use a follow-up task.
```

### T3 문장

**S4. RP-761 교체** (`shared/skill/references/coordination-common.md:201`, RP-760 뒤·`Check the dispatch's \`toolAccess.conditions\`…` 앞, 같은 위치)

```
`prepare-dispatch` grants a bridge `arc_tester` dispatch the loopback access `{"network": "loopback", "domains": [], "unixSockets": [], "paths": [], "services": [], "envPresets": []}` by default when its assignment has no `toolAccess` and the platform gates and preflight allow that grant, and reports the result in `toolAccessDefault`; when the default cannot apply, the dispatch proceeds without it. NEVER enable any other additional access by default for Tester, and NEVER enable additional access by default for a native route or another role. An explicit `toolAccess`, including one whose `network` is `null`, replaces the default. When `toolAccessDefault.applied` is `false`, the Tester brief states that loopback is unavailable with its reason, and Tester reports a failure to bind or connect to loopback as an environment constraint. Tester connects over loopback only to servers that its assigned commands start.
```

### 폐기 문구 (`test-scope-contract.test.mjs` `retiredPhrases` 추가)

- T1: 없음(추가만 함)
- T2:
  - `assigns to the task's Tester. A documentation-only`
  - `check; the CLI has no acceptance path`
- T3:
  - `NEVER enable additional access by default for Tester.`(P2: `composite-instructions.test.mjs`에서 coordination 문서 부재도 검사)

Planner가 대조한 결과, S1~S4에는 기존 `retiredPhrases`(`:29-69`)와 위 문구가 하나도 들어 있지 않습니다. 겹칠 수 있는 쌍은 다음과 같고, 모두 겹치지 않습니다.
- S3의 `the one focused follow-up commit`와 기존 `as its follow-up`, `runs it as a follow-up`, `the follow-up adds none`
- S4의 `NEVER enable any other additional access by default for Tester,`와 T3 폐기 문구(`any other`가 끼어 있고 마침표가 없음)

---

### Task 1: 원래 요청의 전체 회귀 요청·거부를 모든 run mode의 결정으로 인정 (항목 2, AC-1)

**Files / allowedPaths:**
- `shared/skill/references/verification-common.md`(Approved full regression 단락, S1 삽입만)
- `tests/node/fixtures/rule-pins.json`(RP-1004 추가만)
- `tests/node/test-scope-contract.test.mjs`(`:384-405` test만)
- `MANIFEST.sha256`
- `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만)
- `tests/node/plan.test.mjs`(`renderingBaseline` 값만)

**Predecessors:** 없음

**Consumers:**
- `rule-pins.json`(새 핀의 대상 문서 연속성)
- `test-scope-contract.test.mjs:384-405`(`decisionRules`), `:407-` 인접 단언(RP-979, RP-1000, RP-980 연속: 영향 없음)
- 4개 플랫폼 effective `verification.md`
- `MANIFEST.sha256`(`verification-common.md` 항목)
- golden(설치된 verification reference)
- `renderingBaseline` 8개
- Python `tests.test_arc_policy`, `tests.test_harness_contract`, `tests.test_claude_payload`(reference, rule-pins, manifest를 데이터로 읽음)

**Related tests(POLICY_SET, Tester brief에 그대로 인용):**

| 테스트 | 이유 |
|---|---|
| `test-scope-contract` | Approved full regression 단락 순서와 폐기 문구를 직접 단언 |
| `rule-pins` | 핀 스키마와 대상 문서 연속성 |
| `agent-fragments`, `role-policy`, `global-config`, `run-mode-contract` | 렌더된 profile이 reference 변경에 영향받지 않음을 확인 |
| `instruction-layout`, `instruction-language`, `language` | 렌더된 reference 배치·언어 검사 |
| `profile-render`, `package-references` | reference 바이트와 manifest 읽기 |
| `plan-level-records-contract` | 플랫폼 reference를 데이터로 읽음 |
| `manifest`, `installed-layout-golden`, `plan`, `upgrade-harness`, `management-status`, `tui-package-consumer`, `legacy-parity`, `package` | manifest, golden, 렌더 기준 해시 소비자 |
| Python 3개 모듈 | 위 Consumers |

POLICY_SET 명령(이하 이 이름으로 참조합니다):
```
node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/role-policy.test.mjs tests/node/global-config.test.mjs tests/node/run-mode-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/language.test.mjs tests/node/profile-render.test.mjs tests/node/package-references.test.mjs tests/node/plan-level-records-contract.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/upgrade-harness.test.mjs tests/node/management-status.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/legacy-parity.test.mjs tests/node/package.test.mjs
python3 -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload
node scripts/update-role-policy.mjs --check
node scripts/update-manifest.mjs --check
node scripts/update-runtime-assets.mjs --check
```

- [ ] **Step 1: 핀과 테스트 먼저 바꾸기**
  - `rule-pins.json`: 파일 끝에 RP-1004를 추가합니다.
    - `category: "approval"`, `doc: "verification"`
    - `platforms`: 4개
    - `text`: S1
    - `origin`: `["docs/superpowers/plans/2026-12-06-final-followup-loopback.md S1"]`
  - `test-scope-contract.test.mjs` `approved full regression runs within final mode`:
    - `decisionRules`를 `['RP-565', 'RP-869', 'RP-1004', 'RP-904', 'RP-978', 'RP-979', 'RP-1000', 'RP-980', 'RP-981']`로 바꿉니다.
    - 플랫폼마다 `assertPhrases(paragraph, [[pinText('RP-869'), pinText('RP-1004')].join(' ')], platform)`와 `assertOccursOnce(verification(platform), pinText('RP-1004'))`를 추가합니다(AC-1).
- [ ] **Step 2 (RED):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs`
  - Expected: FAIL. RP-1004가 대상 문서에 없습니다.
- [ ] **Step 3: 원문 적용.** S1을 `verification-common.md` Approved full regression 단락의 RP-869 바로 뒤에 공백 하나로 넣습니다. RP-869, RP-978, RP-981은 바꾸지 않습니다.
- [ ] **Step 4: 생성 출력 재생성**
  - `node scripts/update-manifest.mjs`: diff는 `verification-common.md` 항목으로 한정합니다. 다른 항목이 나오면 멈추고 보고합니다.
  - `node tests/node/fixtures/installed-layout.mjs --diff`: `~` 줄은 설치된 verification reference로 한정합니다. diff를 증거로 보관한 뒤 `--write`를 실행합니다. `build/native`가 없으면 environment block으로 보고합니다.
  - `renderingBaseline`: 기준 `e57ad204`와 현재 작업본의 렌더 결과를 키별로 비교합니다. 비교용 임시 스크립트는 저장소 밖에 둡니다. 차이가 verification reference로 한정되면 8개 해시 값만 바꿉니다.
- [ ] **Step 5 (GREEN):** POLICY_SET 명령 전체(timeout 옵션 없음) → PASS
- [ ] **Step 6: Commit**(Orchestrator 수락 후): `docs(policy): 원래 요청의 명시적 전체 회귀 요청과 거부를 모든 run mode의 결정으로 인정`

**Acceptance:** AC-1, AC-8 중 T1 부분(manifest, golden, `renderingBaseline`, rule-pins 일치)

**Tester(fresh, `mode: task`, loopback 명시 요청):**
- POLICY_SET을 다시 실행합니다.
- S1이 바이트 그대로이고 RP-869 → RP-1004 → RP-904 순서인지 4개 플랫폼에서 확인합니다.
- RP-869, RP-978, RP-981과 `planning.md` 4개 파일에 diff가 없는지 확인합니다.
- manifest, golden, `renderingBaseline` diff 범위를 독립적으로 다시 확인합니다.

---

### Task 2: 최종 Reviewer follow-up task 수락·커밋 경로 (항목 3, AC-2~AC-4)

**Files / allowedPaths:**
- `lib/runtime/verification.mjs`(`record` task·resolve 분기, `evaluateCooperativeVerification` :173-177만)
- `lib/runtime/acceptance.mjs`(`checkEvidence`, `freshAcceptance`, `evaluateCooperativeAcceptance`, `reconcileCooperativeCommit`만)
- `lib/runtime/cooperative-schema.mjs`(`validateCooperativeState` :124-131 부근 두 줄 추가만)
- `shared/skill/references/verification-common.md`(:130 두 문장 교체, :139 뒤 새 단락만)
- `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-acceptance.test.mjs`, `tests/node/runtime-cooperative.test.mjs`(테스트 추가만)
- `tests/node/fixtures/rule-pins.json`(RP-1005, RP-1006 추가만)
- `tests/node/test-scope-contract.test.mjs`(`retiredPhrases` 추가와 새 test 하나)
- `MANIFEST.sha256`
- `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만)
- `tests/node/plan.test.mjs`(`renderingBaseline` 값만, 차이가 있을 때만)
- (v2) `shared/skill/runtime/verification.mjs`, `shared/skill/runtime/acceptance.mjs`, `shared/skill/runtime/cooperative-schema.mjs`(`node scripts/update-runtime-assets.mjs`로만 생성)

**Predecessors:** T1(`rule-pins.json`, `test-scope-contract.test.mjs`, `verification-common.md`, 생성 출력 공유)

**Interfaces(Produces):**
- task record 선택 필드 `followUp: {findingIds: string[]}`
- acceptance 필드 `finalFingerprint: 'sha256:…'`(follow-up task일 때만, 런타임이 채움)
- hold `ruleIds:['cooperative.verification-follow-up']`, reason `Final Reviewer follow-up task has no Tester check`

**Consumers:**
- `fixtures/cooperative-assignment.mjs`, 그리고 cooperative 런타임 모듈을 import하는 runtime 테스트(grep: `runtime/(acceptance|verification|cooperative-schema|cooperative)\.mjs`)
- `gate.mjs`와 `evaluate.mjs`의 레거시 `requiredChecks` 경로: 별도 함수라 영향이 없습니다. 테스트로 확인합니다.
- `MANIFEST.sha256`(런타임 3개 파일, `verification-common.md`)
- golden(설치된 런타임 3개 파일과 verification reference)
- `renderingBaseline`(verification reference)

**Related tests:** POLICY_SET 전체, 그리고 COOP_SET:

| 테스트 | 이유 |
|---|---|
| `runtime-verification`, `runtime-acceptance`, `runtime-cooperative` | 바뀐 gate와 검증기를 직접 다룸(새 사례 위치) |
| `runtime-schema`, `runtime-store`, `runtime-evaluate`, `runtime-assignment`, `runtime-legacy-plan-amend` | 같은 모듈을 import하거나 상태 스키마와 레거시 경로를 다룸 |
| `runtime-workflow.integration`, `runtime-target-preparation`, `runtime-target-preparation.integration` | cooperative CLI 전체 흐름과 target 추적 |
| `runtime-assets`, `upgrade-reapply` | 런타임 파일 바이트와 설치 재적용 |

COOP_SET 명령:
```
node --test tests/node/runtime-verification.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-store.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-legacy-plan-amend.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-target-preparation.integration.test.mjs tests/node/runtime-assets.test.mjs tests/node/upgrade-reapply.test.mjs
```

- [ ] **Step 1: 실패하는 테스트 작성**

  `runtime-verification.test.mjs`에 helper `followUpFixture()`를 추가합니다. 구성:
  - T1: `committed`, local-git commit과 성공한 commit 의도
  - final-review finding `F1`: `origin:'final-review'`, `scope:'final'`, `status:'open'`
  - 현재 approval
  - 등록 요청: `{kind:'task', task:{id:'FU1', followUp:{findingIds:['F1']}, requiredChecks:[], …}}`

  아래 test를 추가합니다.
  - `follow-up task registers with open final-review findings and no checks`: allow이고, `proposedTransition.task.followUp`이 `{findingIds:['F1']}`입니다.
  - `task without followUp still requires a check`: `followUp` 없이 `requiredChecks:[]`이면 hold, `ruleIds:['cooperative.task-contract']`(AC-3)
  - `follow-up holds for check-origin, closed, unknown, empty or already-named findings`: 각 경우 hold(P3)
  - `follow-up requires empty requiredChecks`: descriptor가 하나라도 있으면 hold
  - `follow-up holds while a non-follow-up task is not committed`: T1이 `accepted`이면 hold
  - `final correction recheck allows a pending follow-up task`: F1이 resolved이고, `findingIds:['F1']`인 review 요청 → allow
  - `initial final review holds with a pending follow-up task`: `findingIds` 없는 review → hold, `cooperative.verification-final`
  - `check on a follow-up task holds with the follow-up reason`: task scope check → hold, `ruleIds:['cooperative.verification-follow-up']`, reason은 P5 문구(AC-3)
  - `only the follow-up Implementer resolves its findings`: 다른 task의 Implementer가 resolve하면 hold(`finding-resolution`), FU1에 배정된 Implementer는 allow

  `runtime-acceptance.test.mjs`에 helper `followUpAcceptanceFixture()`를 추가합니다. 구성:
  - FU1: pending, `requiredChecks:[]`
  - F1: closed. `resolutionActor.role:'implementer'`, `recheckActor:{role:'reviewer'}`, `changeFingerprint === evidence.changes.final`
  - 인자: `checkIds:[]`, `findingIds:['F1']`

  아래 test를 추가합니다.
  - `follow-up acceptance needs findings closed by a Reviewer recheck at the current final fingerprint`: allow이고, `acceptance.finalFingerprint === evidence.changes.final`(AC-2)
  - `follow-up acceptance holds for resolved findings, changed final fingerprint, non-empty checkIds, mismatched findingIds or a Tester recheck`: 각각 hold
  - `follow-up acceptance holds when pending approved revisions are not staged together`: `revisedAcceptanceFixture` 방식으로 hold, reason `Pending approved document revisions must be committed together`(AC-4)
  - `follow-up commit prepare compares finalFingerprint and reconcile uses the stored value`:
    - 수락 후 `evidence.changes.final`을 바꾸면 prepare가 hold합니다.
    - 원래 값이면 prepare가 allow합니다.
    - reconcile은 `final`이 없는 evidence로도 allow하고, `commit.fingerprint`는 task 지문입니다.

  `runtime-cooperative.test.mjs`(`validateCooperativeState` import):
  - `state with follow-up task and finalFingerprint acceptance validates`
  - `malformed followUp or finalFingerprint fails`: `followUp:{findingIds:[]}`, 추가 키, `finalFingerprint:'x'`는 모두 throw합니다.
  - `state without follow-up fields still validates`(R4)

  핀과 테스트 계약:
  - `rule-pins.json`: RP-1005(S2), RP-1006(S3)을 추가합니다. `category:"role-boundary"`, `doc:"verification"`, 4개 플랫폼, origin `… S2`·`… S3`
  - `test-scope-contract.test.mjs`:
    - `retiredPhrases`에 T2 문구 2개를 추가합니다.
    - 새 test `cooperative lifecycle states the final Reviewer follow-up task`를 추가합니다. 플랫폼마다 `assertOccursOnce(verification(platform), pinText('RP-1005'))`, `assertOccursOnce(verification(platform), pinText('RP-1006'))`
- [ ] **Step 2 (RED):** `node --test tests/node/runtime-verification.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs`
  - Expected: FAIL. follow-up 사례, 형식 검증, RP-1005·RP-1006 부재 때문입니다.
- [ ] **Step 3: 런타임 구현**
  - `verification.mjs`의 `record` task 분기(:148)(R3a, P3):
    - `fields` 목록에 `'followUp'`을 추가합니다.
    - `t.followUp !== undefined`이면 기존 `!t.requiredChecks.length` 조건 대신 다음을 모두 요구합니다. 하나라도 어기면 `task-contract` hold입니다.
      - `fields(t.followUp,['findingIds'])`이고 `list(findingIds)`이며 길이가 1 이상
      - 각 id의 finding이 존재하고 `scope==='final'`, `origin==='final-review'`, `status!=='closed'`
      - 같은 id가 아닌 다른 task의 `followUp.findingIds`에 들어 있지 않음
      - `t.requiredChecks.length===0`
      - `state.tasks.filter(x=>!x.followUp&&x.id!==t.id).every(x=>x.status==='committed')`
    - `followUp`이 없으면 기존 조건을 그대로 둡니다.
  - resolve(:157-159)(R3d): `const owner=state.tasks.find(t=>t.followUp?.findingIds.includes(finding?.id))`. owner가 있으면 `affected=[owner.id]`, 없으면 기존 식을 씁니다.
  - `evaluateCooperativeVerification`:
    - :174 앞에 R3c를 넣습니다: `a.scope==='task'&&t?.followUp`이면 P5 hold.
    - `finalCorrection` 계산을 :175 앞으로 옮깁니다.
    - :175 조건의 상태 검사를 `!(['accepted','committed'].includes(t.status)||finalCorrection&&t.followUp&&t.status==='pending')`로 바꿉니다(R3b).
    - 다른 조건과 :177은 바꾸지 않습니다(J9).
  - `acceptance.mjs`:
    - `checkEvidence(state,task,a,changes)` 맨 앞에 `task.followUp` 분기를 둡니다(R3e). 공통 조건은 다음과 같습니다.
      - `same(a.criteria,task.criteria)`
      - `Array.isArray(a.checkIds)&&a.checkIds.length===0`
      - `exact(a.findingIds,task.followUp.findingIds)`
      - `a.changeFingerprint===changes?.tasks?.[task.id]`
      - 문자열 `changes?.final`
    - 각 finding의 조건은 다음과 같습니다.
      - `scope==='final'`, `origin==='final-review'`, `status==='closed'`
      - `text(resolutionRef)`, `text(recheckRef)`
      - `resolutionActor?.role==='implementer'`
      - `canonicalCooperativeRole(recheckActor?.role)==='reviewer'`
      - `changeFingerprint===changes.final`
    - 기존 분기는 그대로 둡니다.
    - `evaluateCooperativeAcceptance`: `task.followUp`이면 `acceptance.finalFingerprint=evidence.changes.final`(P4). 문서 개정 처리(:48-62)는 바꾸지 않습니다.
    - `freshAcceptance`: `(!task.followUp||acceptance.finalFingerprint===changes?.final)`를 추가합니다(R3f).
    - `reconcileCooperativeCommit`(:88): `checkEvidence`의 세 번째 인자를 `{tasks:{[task.id]:a.changeFingerprint},final:a.finalFingerprint}`로 바꿉니다.
  - `cooperative-schema.mjs`(R3g, P6): :125 다음과 :131 다음에 각각 형식 검사를 추가합니다. 실패 메시지는 `task contracts`와 `acceptance final fingerprint`입니다.
- [ ] **Step 4: 정책 원문 적용**
  - `verification-common.md:130` 끝의 두 문장을 S2로 바꿉니다.
  - :139 단락 뒤에 S3 단락을 넣습니다.
  - :135와 :139의 기존 문장은 바꾸지 않습니다.
- [ ] **Step 5: 생성 출력 재생성.** T1 Step 4와 같은 절차를 따릅니다.
  - manifest diff는 `verification.mjs`, `acceptance.mjs`, `cooperative-schema.mjs`, `verification-common.md`로 한정합니다.
  - (v2) 먼저 `node scripts/update-runtime-assets.mjs`로 설치용 런타임 사본을 생성합니다. drift는 `shared/skill/runtime/verification.mjs`, `shared/skill/runtime/acceptance.mjs`, `shared/skill/runtime/cooperative-schema.mjs`로 한정합니다. 그다음 manifest diff에는 이 세 사본도 포함될 수 있습니다.
  - golden `~` 줄은 이 네 파일의 설치본으로 한정합니다.
  - `renderingBaseline`은 T1 커밋 대비 차이가 있을 때만 바꾸고, 차이는 verification reference로 한정합니다.
- [ ] **Step 6 (GREEN):** POLICY_SET 전체와 COOP_SET 명령(timeout 옵션 없음) → PASS
- [ ] **Step 7: Commit**(Orchestrator 수락 후): `feat(runtime): 최종 Reviewer follow-up task를 Tester check 없이 수락하고 커밋하는 경로 추가`

**Acceptance:**
- AC-2, AC-3, AC-4
- AC-8 중 T2 부분
- 기존 일반 task 수락·커밋 테스트가 모두 통과

**Tester(fresh, `mode: task`, loopback 명시 요청):**
- POLICY_SET과 COOP_SET을 다시 실행합니다.
- 다음 경로가 바뀌지 않았는지 코드로 확인합니다.
  - `followUp`이 없는 task의 등록, check, 수락, 커밋 경로
  - task finding의 Tester recheck 요구(`:181`, `checkEvidence` 기존 분기)
- S2와 S3이 바이트 그대로인지 확인합니다.
- diff가 allowedPaths 안에 있고 `assignment.mjs`, `command.mjs`, `commit-common.md`에 diff가 없는지 확인합니다.
- manifest, golden, `renderingBaseline` diff 범위를 확인합니다.

---

### Task 3: bridge Tester loopback 기본 부여 (항목 4, AC-5~AC-7)

**Files / allowedPaths:**
- `lib/runtime/tool-access.mjs`(상수와 helper 추가만)
- `lib/runtime/role-routing.mjs`(`prepareRoleDispatch` :466-479와 :533 lease `toolAccess` 인자만)
- `shared/skill/references/coordination-common.md`(:201 RP-761 문장만)
- `tests/node/tool-access.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-args.test.mjs`(테스트 추가, 그리고 P9의 :1567 수정)
- `tests/node/composite-instructions.test.mjs`(P2 test 추가만)
- E3 목록의 테스트 파일(P10의 명시적 opt-out 추가만, 실패한 경우에 한함)
- `tests/node/fixtures/rule-pins.json`(RP-761 `text`와 `origin`만)
- `tests/node/test-scope-contract.test.mjs`(`retiredPhrases` 추가만)
- `MANIFEST.sha256`
- `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만)
- `tests/node/plan.test.mjs`(`renderingBaseline` 값만, 차이가 있을 때만)
- (v2) `shared/skill/runtime/tool-access.mjs`, `shared/skill/runtime/role-routing.mjs`(`node scripts/update-runtime-assets.mjs`로만 생성)

**Predecessors:** T2(`rule-pins.json`, `test-scope-contract.test.mjs`, 생성 출력 공유)

**Interfaces(Produces):**
- `export const DEFAULT_TESTER_ACCESS`(deep freeze): `{network:'loopback', domains:[], unixSockets:[], paths:[], services:[], envPresets:[]}`
- `export function defaultTesterAccess({role, route})` → `{access: DEFAULT_TESTER_ACCESS}` | `{reason: 'role_excluded' | 'route_native'}`(P12)
- prepare 결과 `toolAccessDefault: {applied: boolean, access?: object, reason?: 'explicit_request' | 'route_native' | <gate·preflight reason code>}`. `arc_tester`일 때만 보고합니다.

**Consumers:**
- E3 목록의 bridge·routing 테스트
- `role-dispatch-store`(lease v4 스키마: 키 추가 없음)
- `bridge-args-golden`(명시 grants 기반이라 영향 없음. 실행으로 확인)
- `MANIFEST.sha256`(런타임 2개 파일, `coordination-common.md`)
- golden(설치된 런타임 2개 파일과 coordination reference)
- `renderingBaseline`(coordination reference)

**Related tests:** POLICY_SET 전체, 그리고 ROUTING_SET과 SERIAL_SET:

| 테스트 | 이유 |
|---|---|
| `tool-access`, `tool-access-scratch`, `host-service`, `native-host-service` | 상수, helper, gate, preflight, native 경로 |
| `role-bridge-args`, `bridge-args-golden` | 기본 grants가 만드는 codex·claude 인자 |
| `role-routing-anchor`, `role-routing-install`, `role-dispatch-store`, `role-dispatch-cleanup`, `dispatch-lease-v2`, `capability-surfaces`, `platform-registry`, `install-mode-n-platform` | prepare 결과와 lease 소비자 |
| `role-bridge-resume`, `role-bridge-observe-wait`, `role-supervisor-descendants`, `anchor-flip`, `anchor-migration` | Tester bridge prepare 사용(E3) |
| `gemini-bridge`, `gemini-composite`, `grok-bridge`, `grok-composite`, `host-gemini-grok` | 기본값 미적용 플랫폼의 디스패치 허용(J11) |
| `composite-instructions`, `composite-live` | coordination 문서 검사(P2)와 prepare 사용 |
| `role-routing-dispatch`, `role-bridge-run`(SERIAL) | prepare 사례 추가 위치와 bridge 실행 |

ROUTING_SET 명령:
```
node --test tests/node/tool-access.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/host-service.test.mjs tests/node/native-host-service.test.mjs tests/node/role-bridge-args.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/role-routing-anchor.test.mjs tests/node/role-routing-install.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/capability-surfaces.test.mjs tests/node/platform-registry.test.mjs tests/node/install-mode-n-platform.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-bridge-observe-wait.test.mjs tests/node/role-supervisor-descendants.test.mjs tests/node/anchor-flip.test.mjs tests/node/anchor-migration.test.mjs tests/node/gemini-bridge.test.mjs tests/node/gemini-composite.test.mjs tests/node/grok-bridge.test.mjs tests/node/grok-composite.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/composite-instructions.test.mjs tests/node/composite-live.test.mjs
```

SERIAL_SET 명령:
```
node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs
```

- [ ] **Step 1: 실패하는 테스트 작성**
  - `tool-access.test.mjs`:
    - `DEFAULT_TESTER_ACCESS is a frozen loopback-only grant`:
      - 위 값과 deepEqual
      - `Object.isFrozen`
      - `validateToolAccess('arc_tester', DEFAULT_TESTER_ACCESS)`가 같은 값
    - `defaultTesterAccess applies only to bridge arc_tester`:
      - bridge `arc_tester` → `{access}`
      - native → `{reason:'route_native'}`
      - `arc_implementer` → `{reason:'role_excluded'}`
    - `default tester access gates by platform`(`toolAccessReasons`):
      - claude → `{reasons:[], conditions:[]}`
      - codex → conditions에 `mechanism:'codexProfile'` 포함
      - gemini와 grok → `reasons:['permission_scope_unverified']`
  - `role-routing-dispatch.test.mjs`(fixture 관례: claude bridge는 host codex, codex bridge는 host claude):
    - `bridge Tester gets the loopback default in task, final and baseline modes`(claude bridge):
      - mode마다 `decision:'allow'`
      - `toolAccessDefault` `{applied:true, access:DEFAULT_TESTER_ACCESS}`
      - `result.toolAccess` `{conditions:[]}`
      - lease `toolAccess`가 DEFAULT와 deepEqual(AC-5)
    - `codex bridge Tester default reports the codexProfile condition`: applied true이고 conditions에 `codexProfile`이 있습니다.
    - `default that cannot apply proceeds and reports the reason`(AC-6), 각 경우 lease `toolAccess===null`이고 `decision`은 fixture 기준선(allow)입니다.
      - codex `[permissions.arc_bridge]` 사용자 config 충돌 → `{applied:false, reason:'permission_scope_unverified'}`
      - gemini, grok → `{applied:false, reason:'permission_scope_unverified'}`
      - native → `{applied:false, reason:'route_native'}`
    - `explicit toolAccess replaces the default`(AC-7): `toolAccessRequest()`(`network:null`) → `{applied:false, reason:'explicit_request'}`, lease는 명시값입니다.
    - `implementer gets no default`(AC-7): `Object.hasOwn(result,'toolAccessDefault')===false`, lease `toolAccess===null`
    - `:1567` 테스트를 P9대로 고칩니다.
  - `role-bridge-args.test.mjs`: `default tester access yields loopback binding arguments`. `buildToolContext`에 `toolAccess: DEFAULT_TESTER_ACCESS`를 넣고, 기존 :195-227과 :310 fixture를 재사용합니다.
    - codex args에 `'permissions.arc_bridge.network.allow_local_binding=true'`가 있습니다.
    - claude sandbox에 `network.allowLocalBinding===true`가 있습니다.
  - `composite-instructions.test.mjs`(P2): `coordination references grant Tester only the loopback default`. 플랫폼마다 `pinText('RP-761')`이 1회 있고 `'NEVER enable additional access by default for Tester.'`는 없습니다. rule-pins JSON import를 추가합니다.
  - `rule-pins.json`: RP-761 `text`를 S4로 바꾸고 `origin`에 `"docs/superpowers/plans/2026-12-06-final-followup-loopback.md S4"`를 덧붙입니다.
  - `test-scope-contract.test.mjs`: `retiredPhrases`에 T3 문구를 추가합니다.
- [ ] **Step 2 (RED):**
  - `node --test tests/node/tool-access.test.mjs tests/node/role-bridge-args.test.mjs tests/node/composite-instructions.test.mjs tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs`
  - `node --test --test-concurrency=1 tests/node/role-routing-dispatch.test.mjs`
  - Expected: FAIL. export, `toolAccessDefault`, RP-761 새 문장이 아직 없습니다.
- [ ] **Step 3: 런타임 구현**
  - `tool-access.mjs`: `DEFAULT_TESTER_ACCESS`와 `defaultTesterAccess`를 추가합니다. 기존 gates, adapters, `validateToolAccess`는 바꾸지 않습니다.
  - `role-routing.mjs` `prepareRoleDispatch` :466-479를 다음 순서로 바꿉니다.
    1. 명시값 경로: `assignment.toolAccess!==undefined`이면 기존 평가를 그대로 씁니다. hold 처리도 그대로입니다. `arc_tester`이면 `result.toolAccessDefault={applied:false, reason:'explicit_request'}`입니다.
    2. 그 밖의 `arc_tester`는 `defaultTesterAccess({role,route})`를 호출합니다. reason이 있으면 `{applied:false, reason}`입니다.
    3. access가 있으면 `toolAccessReasons`를 평가합니다. 그다음 bridge에는 `effectiveGrants`, 그리고 `toolAccessPreflight`를 평가합니다.
       - 둘 다 통과하면 `granted=access`, `result.toolAccess={conditions}`, `toolAccessDefault={applied:true, access}`입니다.
       - 실패하면 `granted=undefined`, `toolAccessDefault={applied:false, reason:<첫 reason 또는 preflight.reason>}`이고 **return하지 않습니다**(J11).
    4. :533 lease 인자는 `toolAccess:(toolAccess??granted)??null`입니다.
  - `role-bridge-args.mjs`, `role-supervisor.mjs`, `role-dispatch-store.mjs`, `native-host-service.mjs`, `command.mjs`는 바꾸지 않습니다.
- [ ] **Step 4: 정책 원문과 기존 테스트 정리**
  - S4로 `coordination-common.md:201`의 RP-761 문장을 교체합니다. RP-760과 다음 문장 `Check the dispatch's \`toolAccess.conditions\`…`는 바꾸지 않습니다.
  - ROUTING_SET과 SERIAL_SET을 실행합니다. E3 파일 중 기본값 때문에 실패한 테스트는 P10에 따라 명시적 opt-out만 추가합니다. 테스트 이름과 수정 줄을 보고에 남깁니다. 기본 권한 자체를 단언하는 실패는 멈추고 보고합니다.
- [ ] **Step 5: 생성 출력 재생성.** T1 Step 4와 같은 절차를 따릅니다.
  - manifest diff는 `tool-access.mjs`, `role-routing.mjs`, `coordination-common.md`로 한정합니다.
  - (v2) 먼저 `node scripts/update-runtime-assets.mjs`로 설치용 런타임 사본을 생성합니다. drift는 `shared/skill/runtime/tool-access.mjs`, `shared/skill/runtime/role-routing.mjs`로 한정합니다. 그다음 manifest diff에는 이 두 사본도 포함될 수 있습니다.
  - golden `~` 줄은 이 세 파일의 설치본으로 한정합니다.
  - `renderingBaseline`은 T2 커밋 대비 차이가 있을 때만 바꾸고, 차이는 coordination reference로 한정합니다.
- [ ] **Step 6 (GREEN):** POLICY_SET 전체, ROUTING_SET, SERIAL_SET(timeout 옵션 없음) → PASS
- [ ] **Step 7: Commit**(Orchestrator 수락 후): `feat(runtime): bridge Tester 디스패치에 loopback 접근을 기본 부여하고 toolAccessDefault로 보고`

**Acceptance:** AC-5, AC-6, AC-7, AC-8 중 T3 부분(RP-761 교체, `retiredPhrases`, 생성 출력)

**Tester(fresh, `mode: task`, loopback 명시 요청):**
- POLICY_SET, ROUTING_SET, SERIAL_SET을 다시 실행합니다.
- 기본값이 loopback 외의 키(domains, services, paths, unixSockets, envPresets)를 비워 두는지 코드와 lease로 확인합니다(AC-5).
- native와 `arc_implementer` 경로에 기본값이 없는지 확인합니다.
- P10으로 추가한 opt-out이 각 테스트의 원래 의도를 바꾸지 않았는지 확인합니다.
- S4가 바이트 그대로인지, 옛 문장이 4개 플랫폼 coordination 문서와 렌더 결과에 없는지 확인합니다.
- manifest, golden, `renderingBaseline` diff 범위를 확인합니다.

### Task 4: cooperative 런타임 해시 pin 갱신 (v3, final Tester 실패 수정)

**배경:** final-mode Tester의 전체 회귀(dispatch `ab4d5209`, HEAD `2c923625`)에서 `tests/node/runtime-versions.test.mjs` 3개가 실패했습니다. 이 테스트는 `COOPERATIVE_RUNTIME_MODULES` 바이트의 해시를 `baselineHash`로 고정합니다. T2(`verification.mjs`, `acceptance.mjs`, `cooperative-schema.mjs`)와 T3(`role-routing.mjs`, `tool-access.mjs`)가 해시 입력 모듈을 바꿨는데, 계획의 T2·T3 관련 테스트 목록에 이 파일이 없어 pin이 갱신되지 않았습니다. 이전 런타임 변경 커밋(`0c443eac` 등)도 같은 pin을 함께 갱신했습니다.

**Files:** Modify `tests/node/runtime-versions.test.mjs` 한 줄만 바꿉니다.

- [ ] **Step 1:** `baselineHash`를 `sha256:b1de73c07f76c776e7cb05b7b11cc893274d5ec9d020c66da0c69833d01302df`로 바꿉니다. 이 값은 HEAD `2c923625`의 `lib/runtime/`와 `shared/skill/runtime/`에서 관찰한 값입니다. `historicalRuntimeHash`, `previousRuntimeHash`, `cooperative-9`, 모듈 목록은 바꾸지 않습니다. 런타임 소스, manifest, golden도 바꾸지 않습니다.
- [ ] **Step 2 (GREEN):** `node --test --test-reporter=tap tests/node/runtime-versions.test.mjs` → PASS
- [ ] **Step 3: Commit**(Orchestrator 수락 후, 계획 v3 동반): `test(runtime): T2·T3 런타임 변경에 맞춰 cooperative 런타임 해시 pin 갱신`

**Acceptance:** `runtime-versions.test.mjs` 전체 통과, diff가 `baselineHash` 한 줄로 한정됨

**Tester(fresh, `mode: task`, loopback 명시 요청):** `runtime-versions.test.mjs`를 실행하고, 기대 해시가 두 런타임 디렉터리의 실제 해시와 같은지와 diff 범위를 확인합니다.

**final 재확인:** T4 커밋 뒤 fresh `mode: final` Tester가 실패했던 `runtime-versions.test.mjs`를 다시 실행합니다. 전체 회귀의 나머지 결과(실패 3개 외 전부 통과)는 T4가 테스트 파일 한 줄만 바꾸므로 그대로 유지합니다.

### Task 5: follow-up 수락에서 resolve 주체가 그 task의 Implementer인지 확인 (v4, 최종 Reviewer F1 수정)

**배경:** 최종 Reviewer(dispatch `38530387`, 판정 passed)의 비차단 F1입니다. follow-up task 등록 전에 다른 task에 배정된 Implementer가 final-review finding을 먼저 resolve할 수 있습니다(`verification.mjs` resolve 시점에 owner가 없으면 모든 task가 affected). 그 뒤 follow-up 등록, recheck, 수락이 모두 allow됩니다. `acceptance.mjs` `checkEvidence`의 follow-up 분기는 `resolutionActor.role==='implementer'`만 확인합니다. 이 경로는 RP-1006 "Only an Implementer assigned to that task resolves those findings"와 AC-2를 우회합니다. 사용자는 지금 고치기로 결정했습니다.

**Files**
- Modify `lib/runtime/acceptance.mjs`: follow-up 분기의 finding 조건에 다음을 추가합니다. `state.assignments`에 `taskId===task.id`, `agentId===finding.resolutionActor.id`, `status`가 `'active'` 또는 `'ended'`인 항목이 있어야 합니다. 다른 분기, 등록 규칙(`verification.mjs`), resolve 규칙은 바꾸지 않습니다. 등록 시 `open`만 허용하는 방식은 P3의 같은 id 재등록과 충돌하므로 쓰지 않습니다.
- Generate `shared/skill/runtime/acceptance.mjs`: `node scripts/update-runtime-assets.mjs`로 생성합니다.
- Modify `tests/node/runtime-acceptance.test.mjs`: 다음 단언을 추가합니다.
  - resolve 주체가 다른 task(T1)에 배정된 Implementer이면 수락이 hold됩니다.
  - resolve 주체에 해당 task 배정이 없거나 배정이 `discarded`이면 hold됩니다.
  - resolve 주체가 그 follow-up task에 배정된 Implementer이면 `active`와 `ended` 모두 allow됩니다.
  - 기존 follow-up fixture는 필요하면 배정 agentId를 resolutionActor와 맞춥니다. 기존 단언의 의도는 바꾸지 않습니다.
- Regenerate `MANIFEST.sha256`(`node scripts/update-manifest.mjs`), `tests/node/fixtures/installed-layout-golden.json`(`node tests/node/fixtures/installed-layout.mjs --write`, 런타임 `acceptance.mjs` 해시 행만).
- Modify `tests/node/runtime-versions.test.mjs`: `baselineHash`를 새 관찰값으로 바꿉니다(T4와 같은 방식, 한 줄).

**Steps:** RED(새 단언 실패 확인) → 수정 → 생성 → GREEN. 커밋은 최종 Reviewer recheck가 끝날 때까지 하지 않습니다.

**Acceptance:** F1 시나리오가 hold되고, 정상 follow-up 경로와 기존 task 경로는 그대로입니다. diff는 위 파일로 한정됩니다.

**Tester(fresh, `mode: task`, loopback 명시 요청):**
- COOP_SET, `runtime-versions.test.mjs`, POLICY_SET 중 `manifest`, `installed-layout-golden`, `plan`, `package` 테스트를 실행합니다.
- `update-runtime-assets.mjs --check`와 `update-manifest.mjs --check`를 실행하고, `installed-layout.mjs --diff`가 빈 출력인지 확인합니다.
- 이 Tester가 T5의 final 재확인을 겸합니다. 전체 회귀의 나머지 결과는 유지합니다. T5는 follow-up 수락 분기 한 곳과 해당 생성물만 바꿉니다.

**최종 Reviewer recheck:** F1 해소와 새 회귀가 없는지 확인합니다. 통과하면 T5를 수락하고, 계획 v4와 함께 커밋합니다.

---

## Review Focus

- 수락과 Reviewer recheck 사이에 작업 트리가 바뀌는 경우(미추적 파일 포함): `final` 지문은 저장소 전체 바이트로 계산하므로 수락은 hold되어야 합니다. T2 `changed final fingerprint` 사례가 확인합니다.
- 같은 finding을 두 follow-up task가 지목하는 경우: hold되어야 합니다(P3). T2 `already-named` 사례가 확인합니다.
- follow-up task에 Tester check를 우회 등록하는 경우: `requiredChecks` 비어 있지 않음과 task scope check 모두 hold되어야 합니다. T2 사례가 확인합니다.
- codex 사용자 config 충돌 때 기본값이 조용히 hold로 바뀌는 회귀: 디스패치가 allow되고 reason이 보고되어야 합니다. T3 사례가 확인합니다.
- 기본 grants 때문에 기존 bridge 실행 테스트의 인자 기대가 바뀌는 경우: P10 opt-out으로 의도를 보존하고, Tester가 확인합니다.

## 최종 검증

모든 task가 수락·커밋된 뒤, 검증된 HEAD에서 fresh `mode: final` Tester 한 명이 실행합니다. Orchestrator는 이 Tester에게 loopback `toolAccess`를 명시적으로 요청합니다(사용자 결정). 모든 다중 파일 명령에는 timeout 옵션을 넣지 않습니다.

**1. 통합 관련 테스트**
- POLICY_SET 전체(Node 병렬 1회, Python, check 스크립트 2개): 출처 T1, T2, T3
- COOP_SET(병렬): 출처 T2
- ROUTING_SET(병렬): 출처 T3
- SERIAL_SET(`--test-concurrency=1`): 출처 T3
- Orchestrator는 task Tester 보고에 실제로 실행된 항목이 더 있으면 출처 task와 함께 합칩니다.

**2. 모든 계약 테스트:** Orchestrator가 read-only glob으로 inventory를 만들고, 1과 겹치는 항목은 뺍니다.
- `tests/node/*contract*.test.mjs`
- `tests/node/rule-pins.test.mjs`
- `tests/test_harness_contract.py`

**3. check 스크립트:** `node scripts/update-role-policy.mjs --check`(변경 없음), `node scripts/update-manifest.mjs --check`, `node scripts/update-runtime-assets.mjs --check`(v2)

**4. 여러 task가 함께 고치는 파일(재확인 대상)**
- `shared/skill/references/verification-common.md`(T1, T2)
- `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs`(T1, T2, T3)
- 이 파일들의 관련 테스트는 1에 모두 들어 있습니다.
- 기준 `e57ad204` 이후 task Tester가 검증하지 않은 비문서 커밋이 있으면 Orchestrator가 목록을 계산해 추가합니다.

**5. 잠정 trigger 판단과 대체 검사**
- (1) 공유 모듈: **해당**. `verification.mjs`, `acceptance.mjs`, `cooperative-schema.mjs`는 모든 cooperative 명령이 씁니다. `tool-access.mjs`와 `role-routing.mjs`는 모든 디스패치가 씁니다. 공유 reference와 `rule-pins.json`도 여기에 해당합니다.
  - 대체 검사: 위 5개 모듈의 export를 import하는 테스트를 역의존으로 추적해 1에 없는 파일만 추가합니다(grep `lib/runtime/<module>.mjs`).
- (2) 통합 변경: 해당 없음(잠정). merge, rebase, cherry-pick이 없습니다.
- (3) 의존성·빌드·테스트 설정: 해당 없음. `package.json`과 runner 설정이 바뀌지 않습니다.
- (4) 공개 인터페이스: **해당**. 다음이 바뀝니다.
  - `prepare-dispatch` 출력에 `toolAccessDefault` 추가
  - bridge Tester lease의 기본 `toolAccess` 값
  - task record의 `followUp`
  - acceptance의 `finalFingerprint`
  - `tool-access.mjs`의 새 export 2개
  - 대체 검사: CLI 출력 소비자(`tests/node/*` 중 `prepare-dispatch` 결과를 파싱하는 파일, E3 목록)와 `runtime-workflow.integration`을 1에 포함했습니다. 1 밖의 소비자가 grep으로 발견되면 추가합니다.

**6. Final behavior checks(CLI 표면, 이 워크트리의 런타임)**
- 대상은 저장소의 `lib/runtime/cli.mjs`(또는 `runtime-workflow.integration.test.mjs`가 쓰는 같은 진입점)입니다. 설치된 런타임은 바뀌지 않았기 때문입니다.
- 환경: 임시 HOME(`HOME`, `CODEX_HOME`), 임시 fixture git 저장소. 네트워크와 실제 HOME은 쓰지 않습니다.
- 확인 A, cooperative follow-up 흐름 하나:
  1. init, approval, task T1 등록
  2. T1 Tester check, 수락, commit
  3. 초기 final review 실패 → finding open(`final-review`)
  4. (선택) 개정 approval을 `affectedTaskIds:['FU1']`로 기록(P13)
  5. FU1 등록(`followUp`, `requiredChecks: []`)
  6. Implementer 배정과 수정, 스테이징
  7. resolve, Reviewer recheck(passed → closed)
  8. 수락(`checkIds: []`), commit prepare, 실제 `git commit`, reconcile
  - 기대: 각 단계가 allow이고, acceptance에 `finalFingerprint`가 있습니다.
  - 음성 검사: recheck 뒤 파일 하나를 바꾸면 수락이 hold됩니다.
- 확인 B, `prepare-dispatch`의 `toolAccessDefault`:
  - 임시 HOME에 routing activation fixture를 둡니다(`role-routing-dispatch` fixture 방식).
  - 기대값:
    - claude bridge Tester → `applied:true`
    - native Tester → `applied:false, reason:'route_native'`
    - 명시적 `network:null` → `reason:'explicit_request'`
  - 인증과 CLI 버전 검사가 실제 CLI를 요구하면 fixture의 가짜 CLI를 씁니다. 그래도 불가능하면 그 항목은 사유와 함께 unverified로 둡니다.
- 실제 에이전트의 규칙 준수와 실제 bridge 샌드박스의 loopback 동작은 증명하지 않습니다.

**7. 전체 회귀:** 계획에 넣지 않습니다. Orchestrator가 final-mode Tester를 배정하기 전에 전체 회귀를 실행할지 사용자에게 한 번 묻습니다. 실행할 명령은 이 계획에 적지 않습니다.

**최종 Reviewer(1회, 전체 변경, 높은 위험)**
- 모든 task가 수락되고 final-mode Tester 작업이 끝난 뒤 한 번 리뷰합니다.
- 범위:
  - 설계 U1, U2, Q-A, J1~J16, AC-1~AC-8과 일치하는지
  - S1과 RP-869, RP-978, RP-981, Full Auto 행의 정합성
  - S2, S3과 `commit-common.md:25`, `:32-36`, :135, :139, role-policy `review.final-plan-recheck`의 정합성
  - follow-up gate가 일반 task와 task finding 경로를 약화하지 않는지(AC-3, R2)
  - `final` 지문과 스테이징 순서(R3), 그리고 canonical handoff record 위치 가정
  - 기본 권한 범위와 J11 미적용 경로, 그리고 S4와 R-1 노출(R1)
  - P9와 P10 테스트 수정이 기존 의도를 보존하는지
  - 퇴역 문구 부재, 4개 플랫폼 parity, 핀 추가와 교체의 정확성
  - manifest, golden, `renderingBaseline` diff 범위
  - 금지 경로에 diff가 없는지
- 설치된 런타임은 재설치 전까지 바뀌지 않습니다. 그래서 이 Reviewer의 finding 수정은 이번 workflow에서 새 follow-up 경로를 쓸 수 없고, 설계 8절의 기존 우회 방식을 따릅니다.

## 의존 관계, 위험, 가정

- **순서:** T1 → T2 → T3 → 최종 검증 → 최종 Reviewer
- **위험**
  - R1(loopback 노출): S4의 접속 대상 제한 문장과 conditions 보고로 완화합니다. 런타임에서 강제하지는 않습니다.
  - R3(지문 어긋남): `final` 지문은 저장소 전체(미추적 포함)와 head를 포함합니다. recheck와 수락 사이에 작업 트리의 어떤 파일이라도 바뀌면 hold됩니다.
  - R4(상태 호환): P6 테스트로 확인합니다.
  - R5(생성 drift): golden 재생성에는 `build/native`가 필요합니다.
  - 기본 grants 때문에 bridge 실행 테스트가 scratch와 unix socket을 만들게 되어 sandbox에서 실패할 수 있습니다. 이런 실패는 환경 제약으로 보고하고, P10 opt-out은 의도 보존 목적에만 씁니다.
  - 공유 파일 때문에 세 task는 병렬로 실행할 수 없습니다.
- **가정**
  - cooperative 상태 파일과 canonical handoff record는 `readCooperativeChanges`의 인벤토리(추적 파일과 ignore되지 않은 미추적 파일)에 포함되지 않습니다. 포함된다면 recheck 뒤 기록 때문에 수락이 hold됩니다. 이 경우 Implementer나 Tester가 발견하는 즉시 멈추고 보고합니다.
  - `verification-common.md`의 lifecycle 절(:126-141)은 4개 플랫폼 effective `verification.md`에 모두 들어 있습니다. 그렇지 않으면 `rule-pins` 검사가 잡고, Implementer가 멈추고 보고합니다.
  - claude·codex bridge Tester와 gemini·grok bridge Tester를 allow까지 만드는 fixture 관례가 기존 테스트에 있습니다(E3 파일).
  - `python3`와 `build/native`가 있습니다. RP-1004~RP-1006은 아직 쓰이지 않았습니다.
- **보류:** 없음

## 진행 기록

(Orchestrator가 task를 수락하고 커밋할 때마다 기록합니다.)

| Task | 커밋 | Implementer | Tester | 결과 |
|---|---|---|---|---|
| T1 | | | | |
| T2 | | | | |
| T3 | | | | |
| T4 | | | | |
| T5 | | | | |

## 개정 이력

| 버전 | 날짜 | 분류 | 내용 | 승인 |
|---|---|---|---|---|
| v1 | 2026-12-06 | — | 최초 작성(Planner 초안). Orchestrator 검토: 설계 4절의 `composite-instructions.test.mjs`는 coordination 퇴역 검사 추가 용도로만 변경(P2), `command.mjs`는 변경 없음(P7), `test-scope-contract.test.mjs`는 변경으로 확정 | 사용자 승인 2026-12-06 |
| v2 | 2026-12-06 | 기계적 범위 보완(T2 Implementer 보고) | `lib/runtime` 변경 시 설치용 사본 `shared/skill/runtime/*.mjs`를 `node scripts/update-runtime-assets.mjs`로 생성해야 함(`publishCompositeFiles` 해시 검사). T2·T3 allowedPaths와 Step 5에 생성 사본 추가, POLICY_SET과 최종 검증 3에 `update-runtime-assets.mjs --check` 추가. 산출물 의미 변경 없음 | 사용자 승인 2026-12-06 |
| v3 | 2026-12-06 | final Tester 실패 수정 | 전체 회귀에서 `runtime-versions.test.mjs` 해시 pin 실패 3개(T2·T3 관련 테스트 목록 누락). Task 4(`baselineHash` 한 줄 갱신)와 final 재확인 추가. 동작 확인 B는 사용자 선택에 따라 Orchestrator가 호스트에서 실행 | 사용자 승인 2026-12-06 |
| v4 | 2026-12-06 | 최종 Reviewer F1 수정 | Task 5 추가: follow-up 수락 분기가 resolve 주체를 그 task에 배정된 Implementer로 한정하고, 생성물과 `baselineHash`를 갱신합니다. F2(Full Auto 거부 기록 문구)는 사용자 결정에 따라 후속 작업으로 둡니다 | 사용자 승인 2026-12-06 |
