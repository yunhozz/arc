# 최종 Reviewer 후속 커밋 경로, Supervised 전체 회귀 요청 인정, Tester loopback 기본 부여 설계

- 작성: Architect 초안, Orchestrator 저장
- 상태: v1 승인(2026-12-06). 이번 workflow의 모든 bridge Tester 디스패치에는 loopback `toolAccess`를 명시 요청(사용자 결정)
- 깊이: Planned
- 기준: worktree `/Users/yunho/Desktop/project/arc/.claude/worktrees/configure-diagram-tiers`, 브랜치 `feat/configure-diagram-tiers`, HEAD `e57ad204a8935eb4969e65fcc09e511fae13f944`
- 선행 문서: `docs/superpowers/specs/2026-12-06-full-regression-once-design.md`(v3), `docs/superpowers/plans/2026-12-06-full-regression-once.md`(진행 기록의 후속 작업 항목)

## 1. 배경

이 설계는 직전 workflow(full-regression-once)의 후속 작업 세 가지를 다룹니다.

### 1.1 항목 2: Supervised에서 원래 요청의 전체 회귀 요청

- `verification-common.md`의 **Approved full regression**에는 관련 문장이 세 개 있습니다.
  - RP-869는 "An approval given before final mode starts"를 워크플로의 결정으로 봅니다.
  - RP-978은 "a recorded explicit approval or refusal is not asked again"을 규정합니다.
  - RP-981은 원래 요청의 명시적 요청을 승인으로 인정하는데, 이것은 Full Auto에만 적용됩니다.
- 그 결과 Supervised에서는 원래 요청에 이미 전체 회귀 요청이 있어도, final-mode Tester 배정 전에 다시 묻는다고 해석될 여지가 있습니다.

### 1.2 항목 3: 최종 Reviewer correction loop 수정의 수락과 커밋

규칙은 다음과 같습니다.

- **Final plan Reviewer correction loop:** "follow Implementer → Reviewer without Tester reassignment until resolved"
- **`commit-common.md:25`:** "define follow-up task … repeat Implementer → Reviewer without Tester reassignment until resolved, then accept and create one focused follow-up commit"
- **`commit-common.md:32`:** 대기 중인 개정이 "final Reviewer follow-up commit"에 실린다고 규정합니다.

런타임은 이 규칙을 따를 수 없습니다.

- `lib/runtime/acceptance.mjs` `checkEvidence`(:25-32)는 모든 task 수락에 현재 Tester check를 요구하고, finding마다 Tester recheck를 요구합니다.
- `lib/runtime/verification.mjs:148`은 task 등록 시 `requiredChecks`가 1개 이상이어야 합니다.
- 같은 파일 :175는 모든 task가 accepted 또는 committed일 때만 final review를 허용합니다.

계기가 된 사례는 `docs/superpowers/plans/2026-12-06-full-regression-once.md` 진행 기록 :578, :587-593에 있습니다.

- 최종 Reviewer F2를 고치기 위해 새 task T3를 만들었습니다. 새 Implementer `e29aa01e`와 task Tester `d931d0df`(loopback 권한)를 배정했고, 커밋 `091b718b`는 Reviewer recheck `d2908b41`보다 먼저 만들어졌습니다. 그래서 규칙과 실제 진행이 어긋났습니다.
- 설계·계획 개정을 먼저 단독으로 커밋하자 런타임 target 추적이 끊겼습니다(`Observed target changed`). soft reset으로 되돌린 뒤 T3 커밋에 포함했습니다.
- 스테이징 전에 check intent를 만들어 지문이 어긋났습니다.

### 1.3 항목 4: bridge Tester의 loopback

- `coordination-common.md:201`에는 "NEVER enable additional access by default for Tester."가 있습니다.
- 직전 workflow의 전체 회귀에서 실패 10건은 모두 bridge 샌드박스의 127.0.0.1 바인딩 차단 때문이었습니다(`listen EPERM` 9건, visual-companion `server event timeout` 1건). `toolAccess` `{network: 'loopback'}`을 준 Tester로 다시 실행하자 모두 통과했습니다.
- T1과 T2의 task Tester도 같은 실패를 겪었습니다. Orchestrator가 호스트에서 재실행해 통과시켰고, 그 재실행에는 샌드박스가 전혀 없었습니다.
- 플랫폼별 메커니즘
  - Codex: loopback이 `codexProfile`(gate `conditional`)을 거쳐 `network.allow_local_binding=true`로 적용됩니다(`role-bridge-args.mjs:272-278`).
  - Claude: `allowedDomains: ['localhost','127.0.0.1']`과 `allowLocalBinding: true`로 적용됩니다(:205-211).
- `network.loopback` gate 값: claude와 codex는 `pass`, gemini는 `held`, grok은 `unmeasured`입니다.
- native 경로는 Chromium 서비스 요청만 허용합니다(`tool-access.mjs:293`).

## 2. 사용자 결정

| ID | 결정 | 내용 |
|---|---|---|
| U1 | 항목 2, 3, 4 진행 | 직전 workflow의 후속 작업 중 이 세 항목을 이번에 진행합니다. |
| U2 | 후속 커밋 시점 | 기존 규칙 "keep corrections uncommitted through rechecks"를 따릅니다. 후속 커밋은 Reviewer recheck가 끝난 뒤에 만듭니다. |
| Q-A | loopback 기본 부여 범위 | 3번 선택. 모든 bridge Tester mode(`task`, `final`, `baseline`)에 적용합니다. |
| J11 | 기본값을 적용할 수 없을 때 | gate가 `held`/`unmeasured`이거나, native 경로이거나, preflight가 실패하면 디스패치를 막지 않습니다. 대신 `toolAccessDefault.applied: false`와 reason을 보고합니다. |

## 3. 설계

### 3.1 항목 2: Supervised에서 원래 요청을 승인으로 인정

**정책 변경**

`shared/skill/references/verification-common.md:46`의 RP-869 문장("An approval given before final mode starts, …; Orchestrator records that HEAD with the approval.") 바로 뒤에 아래 문장을 넣습니다. 새 pin(다음 빈 번호, category `approval`, 4개 플랫폼)으로 고정합니다.

> In every run mode, an explicit user request for full regression in the original request, meaning a request that names full regression or the project's whole test suite for this work, is such an approval, and an explicit refusal there is the workflow's decision not to run it; a request only to test thoroughly is neither, and approving a spec or plan that mentions full regression is not such an approval unless the approval message itself approves full regression. Orchestrator records the quoted request with the decision.

**효과**

- 이 문장은 RP-978("a recorded explicit approval or refusal is not asked again")과 맞물립니다. 그래서 Supervised에서도 원래 요청의 결정이 있으면 다시 묻지 않습니다.
- 원래 요청이 승인이면 **Full regression baseline**의 "approval comes before execution" 분기가 그대로 적용됩니다. baseline은 첫 Implementer와 함께 디스패치됩니다.
- Full Auto 동작은 바뀌지 않습니다.

**바꾸지 않는 것**

RP-869, RP-978, RP-981, 그리고 `{claude,codex,gemini,grok}/skill/references/planning.md`의 Full Auto 행은 그대로 둡니다. 새 문장과 이미 일관됩니다.

### 3.2 항목 3: 최종 Reviewer 후속 커밋을 Tester check 없이 수락

**흐름**

1. 초기 final review가 finding을 냅니다(`origin: 'final-review'`, `scope: 'final'`).
2. 사용자가 "지금 수정"을 결정합니다.
3. Orchestrator가 final Reviewer follow-up task를 등록합니다. 필드는 `followUp: {findingIds}`, `requiredChecks: []`, 승인된 범위 안의 `paths`입니다.
4. Orchestrator가 그 task에 Implementer를 배정합니다.
5. Implementer가 끝나면 Orchestrator가 다음을 스테이징합니다.
   - 수정분
   - 대기 중인 승인 spec/plan 개정
   - 이 시점에 이미 확정된 plan-level progress records
6. Orchestrator가 `finding` `resolve`를 기록합니다. actor는 follow-up task에 배정된 Implementer이고, 지문은 현재 final 지문입니다.
7. Reviewer가 recheck합니다(`operation: 'review'`, `scope: 'final'`, `findingIds`). 통과하면 finding이 closed가 됩니다.
8. Orchestrator가 follow-up task를 수락합니다. Tester check는 필요 없습니다.
9. Orchestrator가 하나의 집중된 후속 커밋을 만듭니다.

recheck 뒤에 바이트나 스테이징이 바뀌면 resolve와 recheck를 다시 해야 합니다. 해당 round의 recheck 판정처럼 recheck 뒤에야 확정되는 기록은 이 커밋에 싣지 않습니다. canonical handoff record에 두었다가 다음 커밋이 있으면 거기에 실립니다.

**런타임 변경**

| ID | 위치 | 동작 |
|---|---|---|
| R3a | `lib/runtime/verification.mjs` `record` task 분기(:148) | 선택 필드 `followUp: {findingIds}`를 허용합니다. 이 필드가 있으면 다음을 모두 요구합니다. (1) `findingIds`는 비어 있지 않은 고유 목록입니다. (2) 각 finding은 `scope: 'final'`, `origin: 'final-review'`이고 closed가 아닙니다. (3) `requiredChecks`는 `[]`입니다. (4) follow-up이 아닌 task는 모두 `committed`입니다. 이 필드가 없으면 기존 규칙(`requiredChecks` 1개 이상)을 유지합니다. |
| R3b | 같은 파일 :175 | `finalCorrection` 요청(:176)에서는 `pending` follow-up task를 허용합니다. 초기 final review는 기존처럼 follow-up이 아닌 모든 task가 accepted 또는 committed여야 합니다. |
| R3c | 같은 파일 :174 | follow-up task 대상 `check` 요청은 명시적 hold reason(예: `Final Reviewer follow-up task has no Tester check`)으로 거부합니다. |
| R3d | 같은 파일 resolve(:157-160) | follow-up task가 지목한 finding은 그 follow-up task에 배정된 Implementer만 resolve할 수 있습니다. 다른 finding은 기존 규칙을 따릅니다. |
| R3e | `lib/runtime/acceptance.mjs` `checkEvidence` | task에 `followUp`이 있을 때의 분기를 추가합니다. `a.checkIds`는 `[]`입니다. `a.findingIds`는 `task.followUp.findingIds`와 정확히 같습니다. 각 finding은 다음을 모두 만족합니다: `status: 'closed'`, `resolutionRef`와 `recheckRef`가 있음, `resolutionActor.role`이 `implementer`, `recheckActor`의 canonical role이 `reviewer`, `changeFingerprint`가 현재 `changes.final`과 같음. task 지문 비교(`a.changeFingerprint === changes.tasks[task.id]`)는 유지합니다. |
| R3f | 같은 파일 `evaluateCooperativeAcceptance`, `prepareCooperativeCommit`, `reconcileCooperativeCommit`(:88) | follow-up acceptance에 `finalFingerprint`를 저장합니다. commit prepare는 이 값을 현재 `changes.final`과 비교하고, reconcile은 저장값을 씁니다. reconcile에는 task 지문만 전달되기 때문입니다. |
| R3g | cooperative 상태 검증기(`validateCooperativeState` 정의 파일) | task의 `followUp`과 acceptance의 `finalFingerprint`를 허용합니다. 두 필드가 없는 기존 상태 파일도 계속 유효합니다. |

**문서 개정 탑승**

`acceptance.mjs:49-62`의 기존 로직이 그대로 적용됩니다.

- 대기 중인 승인 개정과, progress records가 실릴 경우의 plan 문서는 follow-up task `paths`에 들어 있어야 합니다.
- 이 문서들은 모두 함께 스테이징해야 합니다. 그렇지 않으면 hold됩니다.
- `copyValid`와 `progressOnly` 검사는 바꾸지 않습니다.

이렇게 하면 직전 사례처럼 단독 커밋 때문에 target 추적이 끊기는 일이 생기지 않습니다.

**정책 변경**

`verification-common.md:130` 끝의 두 문장을 아래로 바꿉니다.

> `requiredChecks` MUST contain at least one descriptor, and each descriptor is a check that the plan assigns to the task's Tester, except in a final Reviewer follow-up task below. A documentation-only task registers a light check, such as a document-structure or generated-output check; outside a final Reviewer follow-up task the CLI has no acceptance path without a Tester check.

`verification-common.md:139` 뒤에 새 문단을 넣습니다.

> A final Reviewer follow-up task carries a correction for final-review findings after every plan task is committed: Orchestrator registers it with `followUp: {findingIds}` naming those findings, `requiredChecks: []` and paths inside the approved scope that cover the correction, every pending approved spec or plan revision and the plan document when plan-level progress records ride the commit. Only an Implementer assigned to that task resolves those findings. Orchestrator stages the correction, the pending revisions and the progress records that are already final before recording the resolution, and the Reviewer recheck runs at that fingerprint. Acceptance requires each named finding closed by that recheck at the current fingerprint and no Tester check; the commit that follows is the one focused follow-up commit. A record that becomes final only after the recheck, such as that round's verdict, stays in the canonical handoff record until a later commit carries it. A change after the recheck needs a new resolution and recheck. Final Tester failures keep Implementer → Tester and never use a follow-up task.

`commit-common.md`는 바꾸지 않습니다. :25와 :32-36이 이미 follow-up task 정의, recheck 전 미커밋 유지, 후속 커밋 탑승을 규정하고 있고, 이번 변경은 그 규정을 런타임에서 구현할 뿐입니다.

### 3.3 항목 4: 모든 bridge Tester mode에 loopback 기본 부여

**런타임 변경**

| ID | 위치 | 동작 |
|---|---|---|
| R4a | `lib/runtime/tool-access.mjs` | 상수 `DEFAULT_TESTER_ACCESS`(freeze)를 추가합니다. 값은 `{network: 'loopback', domains: [], unixSockets: [], paths: [], services: [], envPresets: []}`입니다. 함께 helper `defaultTesterAccess({role, route})`도 추가합니다. `role === 'arc_tester'`이고 `route === 'bridge'`이면 상수를 돌려주고, 아니면 reason(`role_excluded` 또는 `route_native`)을 돌려줍니다. 기본값은 `task`, `final`, `baseline` mode 모두에 적용됩니다. |
| R4b | `lib/runtime/role-routing.mjs` `prepareRoleDispatch`(:466-479) | 아래 처리 순서를 따릅니다. |
| R4c | `lib/runtime/command.mjs` | prepare 결과 필드를 whitelist나 스키마로 제한하는 경우에만 `toolAccessDefault`를 추가합니다. |

R4b의 처리 순서:

1. `assignment.toolAccess === undefined`이고 helper가 접근값을 돌려주면, 그 값을 기존 `toolAccessReasons`와 `toolAccessPreflight`로 평가합니다.
2. 둘 다 통과하면 그 값을 lease의 `toolAccess`로 저장하고 `result.toolAccess = {conditions}`를 채웁니다. Codex는 `codexProfile` condition을 포함합니다.
3. 어느 하나라도 통과하지 못하면 `toolAccess`를 `undefined`로 두고 디스패치를 계속합니다. hold하지 않습니다(J11).
4. `arc_tester`이면 항상 `result.toolAccessDefault`를 보고합니다. 형식은 `{applied: boolean, access?: object, reason?: 'explicit_request' | 'route_native' | <gate·preflight reason code>}`입니다.

**바꾸지 않는 것**

- `role-bridge-args.mjs`: 기존 grants 소비 경로를 그대로 씁니다.
- `role-supervisor.mjs`: :471-482에서 `lease.toolAccess`를 다시 검증합니다.
- `role-dispatch-store.mjs`: lease에 새 키를 추가하지 않습니다. 값의 출처(기본값인지 명시 요청인지)는 prepare 결과와 canonical record에만 남깁니다.
- tool access gate 측정값.
- `native-host-service.mjs`.

**플랫폼별 동작**

| 경로와 플랫폼 | 결과 |
|---|---|
| claude bridge | 적용, conditions `[]` |
| codex bridge | 적용, `codexProfile` condition 보고. 기존 condition 확인 규칙이 적용됩니다. |
| codex bridge, 사용자 config 충돌 (`permissions`와 `arc_bridge`) | 미적용, reason `permission_scope_unverified`, 디스패치 허용 |
| gemini (`held`), grok (`unmeasured`) | 미적용, reason `permission_scope_unverified`, 디스패치 허용 |
| native | 미적용, reason `route_native`. host 샌드박스에서 막히면 기존 환경 제약 규칙을 따릅니다. |
| 명시적 `toolAccess` (`network: null` 포함) | 기본값 대신 명시값 적용, reason `explicit_request` |
| `arc_implementer` | 기본값 없음 |

**보안 경계**

- 기본값이 허용하는 것은 loopback 바인딩과 접속, 그리고 scratch unix socket뿐입니다.
- 외부 도메인, full network, 서비스, 등록 경로, 등록 socket은 기본값에 들어가지 않습니다.
- 남는 노출은 호스트 loopback에서 열려 있는 서비스입니다. 로컬 DB, 개발 서버, 동시에 실행 중인 디스패치의 인증 없는 CDP 포트(R-1)가 여기에 해당합니다.
- 완화 수단은 세 가지입니다: 명시적 opt-out, Tester 접속 대상 제한 문장, conditions 보고.

**정책 변경**

`shared/skill/references/coordination-common.md:201`의 "NEVER enable additional access by default for Tester."를 아래로 바꿉니다. 옛 문장은 `retiredPhrases`에 넣습니다.

> `prepare-dispatch` grants a bridge `arc_tester` dispatch the loopback access `{"network": "loopback", "domains": [], "unixSockets": [], "paths": [], "services": [], "envPresets": []}` by default when its assignment has no `toolAccess` and the platform gates and preflight allow that grant, and reports the result in `toolAccessDefault`; when the default cannot apply, the dispatch proceeds without it. NEVER enable any other additional access by default for Tester, and NEVER enable additional access by default for a native route or another role. An explicit `toolAccess`, including one whose `network` is `null`, replaces the default. When `toolAccessDefault.applied` is `false`, the Tester brief states that loopback is unavailable with its reason, and Tester reports a failure to bind or connect to loopback as an environment constraint. Tester connects over loopback only to servers that its assigned commands start.

## 4. 파일별 변경

| 파일 | 표기 | 내용과 이유 |
|---|---|---|
| `shared/skill/references/verification-common.md` | 변경 | :46 항목 2 문장 추가, :130 문장 교체, :139 뒤 문단 추가 |
| `shared/skill/references/coordination-common.md` | 변경 | :201 문장 교체 |
| `shared/skill/references/commit-common.md` | 변경 없음 | 후속 task와 후속 커밋 규정이 이미 있습니다. 이번 변경은 그 구현입니다. |
| `{claude,codex,gemini,grok}/skill/references/planning.md` | 변경 없음 | Full Auto 행이 새 문장과 일관됩니다. |
| `lib/runtime/verification.mjs` | 변경 | R3a, R3b, R3c, R3d |
| `lib/runtime/acceptance.mjs` | 변경 | R3e, R3f |
| cooperative 상태 검증기 파일 | 변경 | R3g. 파일 위치는 Planner가 확인합니다. |
| `lib/runtime/tool-access.mjs` | 변경 | R4a |
| `lib/runtime/role-routing.mjs` | 변경 | R4b |
| `lib/runtime/command.mjs` | 조건부 변경 | R4c. prepare 결과 필드 제한이 있을 때만 바꿉니다. |
| `lib/runtime/role-bridge-args.mjs`, `role-supervisor.mjs`, `role-dispatch-store.mjs`, `native-host-service.mjs` | 변경 없음 | 기존 경로가 lease의 `toolAccess`를 그대로 소비합니다. 스키마도 바뀌지 않습니다. |
| `lib/policy/role-policy.json` | 변경 없음 | 바뀌는 문장 중 role 계약에 들어 있는 것이 없습니다. grep 결과 해당 문장은 shared references, rule-pins, 과거 spec에만 있습니다. |
| `tests/node/fixtures/rule-pins.json` | 변경 | 항목 2 새 pin, :130과 :139 관련 pin 갱신·추가, :201 pin 교체(현재 :10986 부근), `retiredPhrases` 추가 |
| `tests/node/composite-instructions.test.mjs` | 변경 | :98과 :116이 옛 문장을 참조합니다. |
| `tests/node/test-scope-contract.test.mjs` | 확인 후 변경 | 수정한 verification 문구를 단언하는 경우에만 바꿉니다. |
| cooperative acceptance/verification, role-routing prepare, tool-access 관련 runtime 테스트 | 변경 | 5절의 테스트 사례를 추가합니다. |
| manifest, golden, renderingBaseline | 재생성 | shared references가 바뀌어 생성 출력이 바뀝니다. |
| `docs/superpowers/plans/2026-12-06-full-regression-once.md` | 변경 없음 | 과거 기록이므로 손대지 않습니다. |

## 5. 테스트

**항목 2**

- 새 pin이 4개 플랫폼의 생성 verification 문서에 있는지 확인합니다.

**항목 3**

- follow-up 등록
  - 허용: 열린 final-review finding을 지목하고 `requiredChecks: []`인 경우
  - hold: `followUp` 없이 `requiredChecks: []`인 경우
  - hold: final-review가 아닌 finding을 지목한 경우
  - hold: closed finding을 지목한 경우
  - hold: 커밋되지 않은 일반 task가 있는 경우
- final review
  - 허용: pending follow-up이 있는 상태의 correction recheck(resolved finding 포함)
  - hold: pending follow-up이 있는 상태의 초기 review
- follow-up task 대상 `check` 요청은 hold됩니다.
- follow-up에 배정되지 않은 Implementer의 resolve는 hold됩니다.
- follow-up 수락
  - 허용: closed finding이고 reviewer recheck 지문이 현재 `changes.final`과 같은 경우
  - hold: finding이 resolved 상태이지만 closed가 아닌 경우
  - hold: recheck 뒤 바이트나 스테이징이 바뀐 경우
  - hold: `checkIds`가 비어 있지 않은 경우
  - hold: 대기 중인 승인 개정이 함께 스테이징되지 않은 경우
- follow-up의 commit prepare와 reconcile이 성공합니다. reconcile은 저장된 `finalFingerprint`를 씁니다.
- 일반 task 수락과 커밋을 다루는 기존 테스트가 모두 통과합니다.

**항목 4**

- claude bridge, `mode` `task`·`final`·`baseline` 각각: 기본값이 적용되고 lease에 loopback이 저장됩니다.
- codex bridge: 기본값이 적용되고 `codexProfile` condition이 보고됩니다. 생성된 bridge args에 `allow_local_binding=true`가 들어갑니다.
- codex config 충돌, gemini, grok, native: 기본값이 적용되지 않고 `decision: 'allow'`이며 reason이 보고됩니다.
- 명시적 `network: null`: 기본값이 적용되지 않고 reason은 `explicit_request`입니다.
- `arc_implementer`: 기본값이 없습니다.

**최종 동작 확인 (CLI 표면)**

임시 HOME과 fixture 저장소에서 다음을 확인합니다. 구체적인 진입점은 Planner가 정합니다.

- cooperative CLI로 follow-up 흐름 하나: 등록, resolve, recheck, 수락, commit
- `prepare-dispatch` 결과의 `toolAccessDefault`

## 6. 수락 기준

| ID | 기준 |
|---|---|
| AC-1 | 4개 플랫폼 생성 결과에 다음 문장이 있습니다: 모든 run mode에서 원래 요청의 명시적 전체 회귀 요청이나 거부가 워크플로의 결정이 되고, final-mode 배정 전에 다시 묻지 않으며, spec이나 plan 승인만으로는 승인이 아니라는 문장. |
| AC-2 | final-review finding 수정이 follow-up task로 Tester check 없이 수락되고 커밋됩니다. 단, 배정된 Implementer의 resolve와 Reviewer recheck를 거쳐 현재 지문에서 closed가 된 뒤에만 가능합니다. |
| AC-3 | 일반 task, final Tester 실패, task check finding은 계속 Tester check를 요구합니다. follow-up task에는 Tester check를 등록할 수 없습니다. |
| AC-4 | 대기 중인 승인 spec/plan 개정은 follow-up 커밋에 함께 실리고, 빠지면 hold됩니다. |
| AC-5 | gate와 preflight가 허용하는 모든 bridge Tester(`task`, `final`, `baseline`)는 명시 요청 없이 loopback만 받고, 그 밖의 추가 권한은 받지 않습니다. |
| AC-6 | gate가 `held`/`unmeasured`이거나 native 경로이거나 preflight가 실패하면, 디스패치는 막히지 않고 `toolAccessDefault.applied: false`와 reason이 보고됩니다. |
| AC-7 | 명시적 `toolAccess`가 있으면 기본값을 대체합니다. `arc_implementer`는 기본값을 받지 않습니다. |
| AC-8 | manifest, golden, renderingBaseline, rule-pins가 일치하고, `retiredPhrases`에 옛 문장이 있습니다. |

## 7. 위험

| ID | 위험 | 완화 |
|---|---|---|
| R1 | loopback 기본값 때문에 Tester 샌드박스에서 호스트 loopback 서비스(로컬 DB, 개발 서버, R-1 CDP 포트)에 접속할 수 있습니다. | 외부 네트워크는 열리지 않습니다. 명시적 opt-out, Tester 접속 대상 제한 문장, conditions 보고로 완화합니다. 또한 우회 수단이던 호스트 재실행(샌드박스 없음)이 줄어듭니다. |
| R2 | CLI 기록은 Orchestrator가 attest한 것이라, Tester가 필요한 수정에 follow-up task가 오용될 수 있습니다. | final-review finding 출처 검사, follow-up 대상 `check` 거부, 정책 문장 "Final Tester failures keep Implementer → Tester"로 완화합니다. |
| R3 | recheck 뒤에 스테이징하면 지문이 어긋나 수락이 hold됩니다. | 흐름에 스테이징 순서를 명시하고 hold reason 문구를 분명히 합니다. |
| R4 | 새 필드가 기존 상태 파일과 호환되지 않을 수 있습니다. | 두 필드를 선택 필드로 두고, 필드가 없는 상태의 검증 테스트를 둡니다. |
| R5 | 생성 산출물이 drift할 수 있습니다. golden 재생성에는 `build/native`가 필요합니다. | 직전 plan의 생성 절차를 재사용하고 계약 테스트로 확인합니다. |
| R6 | 기본값이 적용되지 않으면 보고로만 드러나므로, Tester가 loopback 실패를 코드 결함으로 오분류할 수 있습니다. | Tester brief에 loopback 불가 사실과 reason을 적도록 정책 문장으로 강제합니다. |

## 8. 설치 영향

- 설치된 런타임과 skill(`~/.claude/skills/arc` 등)은 재설치 전까지 바뀌지 않습니다.
- 그래서 이 workflow를 실행하는 동안에는 새 경로를 쓸 수 없습니다.
  - 이번 최종 Reviewer가 finding을 내면, 기존 우회 방식(task Tester를 두는 수정 task)을 다시 써야 할 수 있습니다.
  - 이번 task, final, baseline Tester가 loopback이 필요하면, 현재 규칙대로 Orchestrator가 `toolAccess`를 명시적으로 요청해야 합니다. 이 저장소의 test suite에는 loopback 테스트가 들어 있으므로 Tester 배정 전에 미리 요청하기를 권합니다.
- 기존 cooperative 상태 파일은 새 필드 없이도 유효합니다. 재설치 후 진행 중인 workflow는 runtimeHash drift 규칙(version-transition)을 따릅니다.

## 9. 결정 기록

| ID | 결정 | 선택 | 기각한 대안과 이유 | 결과 |
|---|---|---|---|---|
| U1 | 진행 범위 | 항목 2, 3, 4 | 없음(사용자 요청) | 직전 workflow의 F1은 이번 범위에 들어가지 않습니다. |
| U2 | 후속 커밋 시점 | Reviewer recheck 뒤 | recheck 전 커밋(직전 사례): 기존 규칙 위반 | 수정분은 recheck가 끝날 때까지 미커밋(스테이징) 상태로 남습니다. |
| Q-A | loopback 기본 범위 | 모든 bridge Tester mode | final만: task Tester도 같은 실패를 겪었습니다. final과 baseline만: 같은 이유입니다. | task, final, baseline에 적용됩니다. |
| J11 | 기본값을 적용할 수 없을 때 | 디스패치 허용과 보고 | hold: gemini/grok Tester를 쓸 수 없게 되는 회귀가 생깁니다. | `toolAccessDefault.applied: false`와 reason을 보고하고, brief에 이를 적어야 합니다. |
| J1 | 원래 요청의 명시적 거부 | 결정으로 인정 | 승인만 인정: RP-978과 비대칭이고 불필요한 질문이 남습니다. | 거부도 다시 묻지 않습니다. |
| J2 | spec/plan 승인 | 전체 회귀 승인이 아님(승인 메시지가 직접 승인한 경우만 인정) | 계획에 적혀 있으면 승인으로 인정: Baseline mode와 RP-981의 계획 승인 배제와 어긋납니다. | 계획 승인으로 전체 회귀가 암묵적으로 실행되는 일이 없습니다. |
| J3 | "명시적 요청"의 범위 | 전체 회귀나 프로젝트 전체 test suite를 지목한 요청 | 모든 테스트 관련 요청: 의도가 모호합니다. | 모호한 요청에는 질문이 유지됩니다. |
| J4 | RP-981과 planning.md Full Auto 행 | 유지 | 새 문장에 맞춰 다시 씀: 변경량만 늘고 의미 차이가 없습니다. | pin 연속성이 유지됩니다. |
| J5 | 후속 수정의 런타임 표현 | follow-up task 기록(`followUp.findingIds`, `requiredChecks: []`) | task 없는 별도 커밋 종류: taskId 없는 commit prepare/reconcile과 범위 도출 로직을 새로 만들어야 합니다. 정책 유지(가벼운 Tester check 등록): 규칙과 모순됩니다. | 기존 경로 범위 검사, 문서 개정 처리, commit 기계를 재사용합니다. |
| J6 | 스테이징 시점 | resolve와 recheck 전 | recheck 뒤 스테이징과 문서를 제외한 지문 projection 도입: 지문 구조가 바뀌어 복잡도가 높습니다. | recheck가 커밋될 내용 그대로를 검증합니다. |
| J7 | 승인 round 판정 기록 | canonical record에 보관하고 다음 커밋에 탑승 | 같은 커밋에 포함: recheck 뒤 변경이 되어 지문이 무효가 됩니다. | commit-common의 tick 규칙과 같은 원리입니다. |
| J8 | resolve 주체 | follow-up task에 배정된 Implementer만 | 아무 task의 Implementer: 범위 연결이 약합니다. | 수정자와 커밋 범위가 묶입니다. |
| J9 | :177 초기 리뷰 조건 | 유지 | 초기 이후 완화: correction recheck는 이미 `finalCorrection`으로 예외 처리됩니다. | 초기 final review gate가 약해지지 않습니다. |
| J10 | 기본값 적용 주체 | 런타임 `prepare-dispatch` 자동 적용 | Orchestrator가 규칙에 따라 요청: 준수에 의존하며, 직전 workflow에서 실제로 누락됐습니다. | 적용 여부가 결정적이고 보고됩니다. |
| J12 | opt-out | 명시적 `toolAccess`가 대체 | opt-out 없음: 격리가 필요한 테스트가 불가능해집니다. | `network: null`로 끌 수 있습니다. |
| J13 | 적용 대상 | bridge `arc_tester`만 | native와 Implementer 포함: native는 정책상 loopback 요청이 불가하고, Implementer는 요청 범위 밖입니다. | native 경로는 기존 환경 제약 규칙을 따릅니다. |
| J14 | 출처 기록 | prepare 결과와 canonical record | lease 새 키: dispatch store v4 스키마가 바뀝니다. | lease에는 실제 부여값만 남습니다. |
| J15 | loopback 접속 대상 | 자기 명령이 띄운 서버만 | 제한 없음: 호스트 서비스 노출이 큽니다. | prompt 수준의 완화입니다. 런타임에서 강제하지는 않습니다. |
| J16 | 난이도와 계획 깊이 | Planned, 전체 plan, task별 Tester와 최종 Reviewer | Architectural: 남은 구조적 결정이 없고 결정이 이 문서에 기록되어 있습니다. | 권장 task 분할은 T1 항목 2, T2 항목 3, T3 항목 4입니다. rule-pins와 생성 산출물을 공유하므로 직렬로 실행합니다. 공유 모듈 trigger (1)이 적용됩니다. |

## 10. Planner 확인 항목

- `validateCooperativeState`가 정의된 파일과, 새 필드를 허용하는 데 필요한 변경
- `lib/runtime/command.mjs`가 prepare 결과 필드를 제한하는지 여부(R4c)
- `tests/node/test-scope-contract.test.mjs`가 단언하는 verification 문구
- "NEVER enable additional access by default for Tester." pin의 ID(`rule-pins.json:10986` 부근)와 :130, :139 관련 기존 pin
- 항목 3과 4의 사례를 추가할 기존 runtime 테스트 파일
- 생성 명령(manifest, golden, renderingBaseline). `docs/superpowers/plans/2026-12-06-full-regression-once.md`의 절차를 재사용할 수 있는지 확인
- 이미 커밋된 task 범위에 Implementer를 배정할 때 `assignment.mjs`의 충돌 검사(:203-220)가 follow-up task에 영향을 주지 않는지
