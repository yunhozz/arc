# 최종 단계 수정 흐름과 실수 방지 설계

- 대상: worktree `/Users/yunho/Desktop/project/arc/.claude/worktrees/ui-skills`, branch `feat/ui-skills`, 기준 HEAD `7f558c25`
- 깊이: Architectural (저장 상태 형식과 여러 작업이 함께 쓰는 runtime 계약이 바뀐다)
- 근거: 사용자 요청 "실수가 다시는 나오지 않도록 보완해"와 두 흐름 지정, 시작 요약 승인(2026-12-20)
- 계획: `docs/superpowers/plans/2026-12-20-final-fix-loop-and-mistake-guards.md`(Planner가 따로 작성)

## 1. 목적과 범위

### 1.1 목적

1. 최종 단계의 수정 흐름을 다음 두 가지로 고정한다.
   - 최종 Tester 결함 → Implementer 수정 → 최종 Tester 재검증
   - 최종 Tester 통과 → Reviewer 결함 → Implementer 수정 → Reviewer 재검증
2. 직전 작업 `test-repair`에서 나온 실수 M1–M4가 되풀이되지 않게 한다.

두 흐름 모두 작업별(`mode: task`) Tester를 부르지 않는다.

| 실수 | 내용 |
|---|---|
| M1 | 바뀐 파일의 해시나 golden 값을 고정한 테스트를 Planner와 Tester가 빠뜨렸다 |
| M2 | Orchestrator가 승인된 전체 회귀를 Tester 대신 host에서 직접 실행했다 |
| M3 | brief에 필수 항목이 없거나, 확인하지 않은 값이나 이전 역할의 결과 없이 보냈다 |
| M4 | 기록 요청의 actor를 틀리게 쓰고, 같은 결과를 두 번 기록하고, agent ID 자리에 `pending`을 넣었다 |

### 1.2 하지 않는 것

- `test-repair`에 남은 `unmatched-result` 2건의 실제 정리(별도 승인)
- push, merge, 설치된 ARC(`~/.claude`, `~/.codex`, `~/.arc`) 수정
- bridge 환경에 `ps`를 추가하는 작업
- 계획 없는 작업의 흐름, 전체 회귀를 실행할지에 대한 규칙
- 사용자가 "fix now"로 고른 기존 실패의 처리. 지금처럼 Tester가 있는 일반 작업으로 한다

### 1.3 지금 동작

- Reviewer 흐름은 runtime에서 이미 요청대로 움직인다. follow-up task는 `requiredChecks: []`이고(`verification.mts:167`), task 검사는 막힌다(`:216`).
- 최종 Tester 흐름은 막혀 있다. 최종 범위 `check`를 거부하고(`:220`), follow-up은 `final-review` 결함만 받는다(`:173`). 그래서 수정을 일반 작업으로 등록했고 task Tester가 필요해졌다.
- 두 흐름 모두 follow-up task에 task Tester를 dispatch하는 것을 막지 않는다.

## 2. 최종 Tester 결과의 cooperative 기록

### 2.1 검사 준비

`arc_prepare` 입력이다. `taskId`는 넣지 않는다.

```json
{
  "requestId": "final-test-1",
  "expectedRevision": 20,
  "actor": {"id": "operator", "role": "orchestrator"},
  "operation": "check",
  "arguments": {
    "scope": "final",
    "actor": {"id": "final-tester-1", "role": "tester"},
    "descriptor": {"kind": "final-test", "finalScope": "initial"},
    "changeFingerprint": "<changeFingerprints.final>"
  }
}
```

재검증은 `finalScope`를 `recheck`로 바꾸고 `findingIds`에 닫히지 않은 결함을 모두 넣는다.

- `descriptorValid`(`verification.mts:88-91`)는 범위를 함께 받는다. 최종 범위 `check`는 `{kind, finalScope}`만 받고, task 범위 `check`는 지금 형식만 받는다.
- `initial`의 선행 조건은 최초 최종 검토와 같다. 모든 task가 수락 또는 커밋되고 필요한 task 검사 증거가 있어야 한다(`:222-228`).
- `recheck`에서는 아직 수락하지 않은 follow-up task를 허용한다. `finalCorrection`(`:218`)이 `review`에는 `final-review`, `check`에는 `final-test` 결함을 찾도록 넓힌다.
- shard 결과는 따로 기록하지 않는다. Orchestrator가 합친 뒤 현재 최종 Tester의 `initial` 결과 하나로 기록한다.

### 2.2 결과 기록과 결함

`arc_result`의 바깥 `actor`는 Orchestrator이고, Tester는 `result.data.actor`에만 쓴다. `data`에는 준비 때와 같은 `actor`, `descriptor`, `scope`, `changeFingerprint`와 `verdict`를 넣고 `taskId`는 뺀다.

| 최종 Tester 보고 | `status` / `verdict` | 결과 |
|---|---|---|
| 새 실패나 충족하지 못한 기준이 있음 | `failed` / `unmet` | 결함 `<intentId>:failure`가 `origin: "final-test"`로 열린다 |
| 모두 증명됨. 기존 실패와 무관한 실패는 별도 목록 | `succeeded` / `proven` | 통과. `findingIds`의 결함이 닫힌다 |
| 새 실패는 없지만 확인하지 못한 항목이 남음 | `succeeded` / `unverified` | 통과가 아니며 결함도 열리지 않는다. 남은 항목은 기존 "Undeterminable scope" 규칙을 따른다 |

새 실패 후보는 Orchestrator가 판정을 끝낸 뒤 기록한다. 결함을 나눠야 하면 기존 `finding` `open` 기록으로 같은 검사에 연결해 추가한다. `origin`은 `:188`과 `:253`에서 정한다. 최종 범위의 `review`는 `final-review`, 최종 범위의 `check`는 `final-test`, 나머지는 `check`이다.

### 2.3 수정부터 커밋까지

1. 최종 Tester 결과를 기록해 결함을 연다.
2. 모든 계획 task가 커밋된 상태에서 follow-up task를 `followUp: {findingIds}`, `requiredChecks: []`로 등록한다. 형식은 지금과 같다.
3. 그 task에 새 Implementer를 배정한다.
4. Orchestrator가 수정 내용을 stage하고 커밋하지 않는다. `changeFingerprints.final`을 읽어 Implementer의 해결을 기록한다. 형식은 기존 `{action: "resolve", id, actor: {id, role: "implementer"}, changeFingerprint}`이다.
5. 2.1절의 `recheck` 검사를 준비하고 새 최종 Tester를 `mode: final`, `finalScope: recheck`로 보낸다.
6. 같은 fingerprint에서 통과하면 결함이 닫힌다.
7. `checkIds: []`와 follow-up의 `findingIds`로 수락하고 커밋 하나를 만든다.
8. 최초 최종 검토를 시작한다.

재검증이 실패하면 새 결함이 열린다. 같은 follow-up task의 Implementer가 다시 고치고, 남은 결함 모두를 새 fingerprint에서 해결로 기록한 뒤 5번부터 반복한다. follow-up task를 새로 만들거나 다시 등록하지 않는다. 새 결함은 `followUp.findingIds`에 추가하지 않는다. 재검증은 닫히지 않은 최종 결함을 모두 요구하므로(`:234`), 새 결함을 남긴 채 원래 결함만 닫을 수 없다. 해결 권한은 `:191-193`, 닫힘은 `:254`의 기존 동작이다.

수락(`acceptance.mts:28-38`)은 결함의 `origin`에 따라 재검증한 역할을 확인한다. `final-review`는 `reviewer`, `final-test`는 `tester`이다. 나머지 조건은 그대로다.

### 2.4 깨끗한 작업 트리 조건

지금은 최종 Tester가 시작과 끝에 `git status --porcelain`이 비어 있어야 한다(`verification-common.md:12`). `finalScope: recheck`만 다음으로 바꾼다.

- brief가 stage된 경로를 하나씩 적는다.
- 출력은 그 경로들의 stage된 변경과 정확히 같아야 한다. unstaged나 untracked 변경이 하나라도 있으면 환경 차단으로 보고한다.

runtime에는 새 검사를 넣지 않는다. 검사와 수락의 fingerprint가 index를 포함하고(`verification.mts:270-294`), 수락은 범위 밖 변경을 막는다(`acceptance.mts:81-83`).

### 2.5 새 hold와 바뀌는 문구

rule ID는 앞에 `cooperative.`가 붙는다. 새 hold는 다음과 같다.

| 상황 | rule ID | `reason` |
|---|---|---|
| 최종 `check`의 descriptor가 틀림 | `verification-final` | `Final-mode Tester check requires descriptor {kind: "final-test", finalScope: "initial" or "recheck"}` |
| `finalScope`와 `findingIds`가 맞지 않음 | `verification-final` | `finalScope recheck requires findingIds of resolved final-test findings; initial takes no findingIds` |
| 최종 `check`에 `taskId`가 있음 | `verification-final` | `Final-mode Tester check takes no taskId` |
| 최초 최종 검토 때 `final-test` 결함이 닫히지 않았거나 stale이 아닌 `final-test` intent가 `prepared`, `unknown`, `mismatch`임 | `verification-final-test` | `Initial final review requires concluded final-mode Tester work; open findings: <ids or none>; unrecorded checks: <ids or none>` |
| stale이 아닌 최종 `review` intent가 생긴 뒤 최종 `check`를 준비하거나 `final-test` 결함을 새로 엶 | `verification-final-test` | `The final review has begun; correct final Reviewer findings through Implementer and a final Reviewer recheck` |
| follow-up task의 `findingIds`에 두 `origin`이 섞임 | `task-contract` | `A follow-up task takes findings of one origin; separate final-test and final-review findings` |

기존 문구는 다음과 같이 바꾼다.

| 위치 | 새 `reason` |
|---|---|
| `verification.mts:158` | `A task without followUp requires requiredChecks; register a correction of final findings as a follow-up task with followUp: {findingIds}` |
| `:167` | `A follow-up task requires requiredChecks: []; the final recheck of its findings replaces task Tester checks` |
| `:173` | `Finding <id> is not a final-test or final-review finding; record the final check or review and open the finding from it` |
| `:216` | `A follow-up task has no task Tester check; recheck its findings with the role that found them` |
| `:220` | 삭제. 위 새 hold로 대체 |
| `:230` | 세미콜론 뒤를 `final findings use a followUp task and a recheck by the role that found them`으로 |
| `:236` | `Implementer resolution and a recheck by the role that found the finding required` |

### 2.6 `status`

`evaluate.mts:162`의 검사 최신성 조건에서 `descriptor.kind`가 `final-test`인 검사를 뺀다. 후속 커밋이 생기면 최종 fingerprint가 바뀌어, 통과한 재검증이 계속 `verification-stale`로 보이기 때문이다. 열린 결함은 같은 줄의 결함 조건이 계속 hold로 알린다. 그 뒤의 코드 변경은 최종 검토의 fingerprint가 잡는다.

## 3. follow-up task의 task Tester dispatch 차단

`prepareRoleDispatch`(`role-routing.mts:571`)가 다음을 모두 만족하면 `hold`를 돌려주고 lease를 만들지 않는다.

- 역할이 `arc_tester`이고 `mode`가 `task`이다.
- 같은 workflow의 cooperative 상태를 읽을 수 있다. `hasPreparedCooperativeAssignment`(`:528-540`)와 같은 방법으로 읽는다.
- `taskId`가 같은 task에 `followUp`이 있다.

reason code는 `follow_up_task_tester`이고, `RELEASE_CONDITIONS`(`role-dispatch-policy.mts:92`)에 다음 문구를 추가한다.

```text
This task corrects final findings and takes no mode: task Tester. Recheck final-test findings with a fresh mode: final Tester with finalScope recheck, and final-review findings with the final Reviewer.
```

cooperative 상태가 없거나 읽을 수 없으면 막지 않는다. cooperative 기록을 쓰지 않는 정당한 작업이 있기 때문이다. 이름이 다른 `taskId`로 보낸 요청은 잡지 못한다(10절).

## 4. M4: 결과 기록 규칙

### 4.1 저장하지 않는 결과

`arc_result`와 `arc_reconcile`에 적용한다. 현재 target과 versions가 저장된 값과 같을 때만, 상태를 바꾸기 전에 판정한다. 해당하면 revision, `requests`, `audit`, `results`, `unresolved`를 모두 그대로 둔다. 저장 없이 돌려주는 선례는 `cooperative.mts:116`이다.

| ID | 상황 | `decision` / rule ID | `reason` |
|---|---|---|---|
| R1 | `intentId`에 맞는 intent가 없음 | `hold` / `cooperative.result-intent` | `No intent <intentId> in this workflow; use the requestId of its prepare request as intentId. Nothing was recorded` |
| R2 | `check` 또는 `review` intent인데 바깥 `actor.role`이 `orchestrator`가 아님 | `hold` / `cooperative.result-actor` | `A <operation> result must be submitted with actor.role "orchestrator"; put the Tester or Reviewer only in result.data.actor. Nothing was recorded` |
| R3 | `succeeded`나 `failed`로 끝난 `check` 또는 `review` intent에 같은 결과를 다시 보냄 | `allow` / `cooperative.result-recorded` | `Intent <intentId> already has this result; nothing was recorded` |

- R3은 `status`와 `data`를 키 순서와 관계없이 비교한다. `messageRef`만 다르면 같은 결과로 보고, 응답의 `recordedResult`에 처음 기록의 `recordRequestId`와 `messageRef`를 넣는다.
- 내용이 다른 결과는 지금처럼 `unmatched-result`로 남긴다.
- 그 intent를 가리키는 `unmatched-result` 항목이 `unresolved`에 하나라도 있으면(정리된 항목 포함) R3을 적용하지 않고 지금처럼 저장한다. 충돌로 저장된 결과와 같다는 이유로 "이미 기록됨"이라고 답하지 않게 하기 위해서다(최종 검토 M-2, v4).
- target이나 versions가 달라졌으면 지금처럼 모두 저장한다. 실제로 일어난 일을 잃지 않기 위해서다.
- `commit`, `assign-agent`, 외부 작업의 결과는 R2와 R3을 적용하지 않는다.

### 4.2 `arc_observe`의 agent ID

`started`의 `nativeAgentId`가 자리표시자이면 거부한다. 앞뒤 공백을 빼고 대소문자를 구분하지 않으며, 값 전체가 다음 중 하나일 때다.

- `pending`, `unknown`, `tbd`, `todo`, `placeholder`, `none`, `null`, `undefined`, `na`, `n/a`
- `-`, `?`, `.`만 반복한 값
- `<`로 시작해 `>`로 끝나는 값

`decision`은 `deny`, reason은 `invalid_request`이다. `invalidFields`는 `nativeAgentId`, `invalid_value`, `the agent ID returned by the spawn, not a placeholder; record started after the spawn returns it`이다. lease는 `reserved`로 남는다.

`completed`로 나중에 ID를 채우는 방법은 넣지 않는다. 기존 지침이 이미 "spawn이 ID를 돌려준 직후" 기록하라고 하므로(`coordination-common.md:214`), ID를 받은 뒤 `started`와 종료 이벤트를 차례로 기록하면 된다. 이미 `pending`으로 저장된 lease는 바꾸지 않고 그대로 종료할 수 있다.

## 5. 남은 `unmatched-result` 정리 기록

`unmatched-result`가 하나라도 남으면 ARC의 push와 merge가 막힌다(`external.mts:35`). 지금은 이를 정리할 방법이 없다. 사용자 승인을 근거로 해결 표시를 남기는 `arc_record` 종류를 추가한다.

```json
{
  "requestId": "dispose-1",
  "expectedRevision": 41,
  "actor": {"id": "operator", "role": "orchestrator"},
  "evidence": {
    "kind": "unresolved-disposition",
    "messageRef": "disposition-evidence-1",
    "data": {
      "approvalRef": "user-approval-disposition-1",
      "entries": [{"intentId": "check-t1", "revision": 12}]
    }
  }
}
```

`data`의 키는 위 두 개뿐이고 `entries`는 비어 있지 않으며 중복이 없다. `intentId`와 `revision`은 `unresolved` 항목의 `requestId`, `revision`과 맞춘다. 하나라도 조건에 맞지 않으면 전체를 hold하고 아무 항목도 정리하지 않는다. rule ID는 모두 `cooperative.unresolved-disposition`이다.

| 조건 | 어겼을 때 `reason` |
|---|---|
| Orchestrator가 기록한다 | `Orchestrator records the disposition` |
| 해결되지 않은 `unmatched-result`와 정확히 맞는다 | `No unresolved unmatched-result for intent <intentId> at revision <revision>` |
| 연결된 intent가 있고 `succeeded`, `failed`, `cancelled` 중 하나이다 | `Intent <intentId> is missing or not finished; record its actual result first` |
| `approvalRef`를 이전 정리 기록에서 쓰지 않았다 | `A new user approval is required for each disposition` |

- 효과: 각 항목에 `resolvedBy: <requestId>`와 `disposition: {approvalRef, messageRef}`를 넣는다. push와 merge 조건은 `resolvedBy`만 보므로 다른 막는 이유가 없으면 풀린다.
- 이력: `results`, `audit`, `unresolved`의 기존 내용은 지우거나 고치지 않는다.
- 다른 종류(`stale-result`, `target-changed` 등)는 정리할 수 없다.
- push와 merge에는 지금처럼 별도의 사용자 승인이 필요하다.
- 검증은 `cooperative-schema.mts`, 판정과 적용은 `verification.mts`, 연결은 `evaluate.mts:146` 부근과 `cooperative.mts:275` 부근에 둔다.

## 6. M1: 고정 테스트 찾기

### 6.1 `scripts/related-tests.mjs`

```text
node scripts/related-tests.mjs [--json] [--stdin] [<path>...]
```

- 입력: 저장소 기준 상대 경로. `--stdin`은 한 줄에 하나씩 읽는다. 지워진 파일의 경로도 받는다.
- 동작: 파일을 읽기만 한다. Git, 테스트, 생성 명령을 실행하지 않는다.
- `pinned`: registry의 `sources`에 맞는 항목
- `references`: `tests/`의 파일 중 바뀐 경로(`match: "path"`), 파일 이름(`"name"`), 상위 디렉터리 경로(`"directory"`)를 문자열로 담은 파일. 상위 디렉터리는 두 단계 이상이고 `tests/` 밖일 때만 찾는다. fixture가 걸리면 그 파일 이름을 담은 테스트도 함께 낸다.

기본 출력은 탭으로 나눈 줄이고, 정렬되어 있으며 중복이 없다.

```text
pinned	<test or check>	<registry id>	<changed path>	<update>
reference	<test or fixture>	<match>	<changed path>
```

`--json`은 `{"version": 1, "changed": [], "pinned": [{"id", "run", "files", "changed", "update"}], "references": [{"file", "match", "changed"}]}`이다.

| 종료 코드 | 뜻 |
|---|---|
| 0 | 완료. 결과가 없어도 0 |
| 1 | registry를 읽을 수 없거나 형식이 틀림 |
| 2 | 경로가 없거나, 절대 경로이거나, 저장소 밖이거나, 모르는 옵션 |

배포 패키지에는 넣지 않는다. `lib/installer/manifest.mjs:15-19`의 `SOURCE_ONLY_FILES`에 추가하고 `package.json`의 `files`에는 넣지 않는다.

### 6.2 registry `tests/node/fixtures/pinned-outputs.json`

```json
{
  "version": 1,
  "pins": [
    {
      "id": "runtime-hash",
      "kind": "hash",
      "run": "tests/node/runtime-versions.test.mjs",
      "files": ["tests/node/runtime-versions.test.mjs"],
      "sources": ["src/runtime/", "lib/runtime/", "shared/skill/runtime/"],
      "update": "Set baselineHash to the regenerated runtime hash"
    }
  ],
  "ignored": [{"file": "tests/node/runtime-cooperative.test.mjs", "reason": "Hashes of synthetic documents and historical versions"}]
}
```

`kind`는 `hash`, `golden`, `text` 중 하나이다. `run`은 테스트 파일이나 `npm run <name>`이다. `sources`에서 `/`로 끝나는 값은 디렉터리 전체를 뜻한다.

| 첫 항목 | `run` | 고정 값이 있는 파일 |
|---|---|---|
| `runtime-hash` | `runtime-versions.test.mjs` | 같은 파일의 `baselineHash` |
| `installed-layout` | `installed-layout-golden.test.mjs` | `fixtures/installed-layout-golden.json` |
| `rendering-baseline` | `plan.test.mjs` | 같은 파일의 `renderingBaseline` |
| `protected-files` | `instruction-layout.test.mjs` | `fixtures/instruction-contracts.json` |
| `rule-pins` | `rule-pins.test.mjs` | `fixtures/rule-pins.json` |
| `runtime-exports` | `runtime-ts-contract.test.mjs` | `fixtures/runtime-exports.json` |
| `bridge-args` | `bridge-args-golden.test.mjs` | `fixtures/bridge-args-golden.mjs` |
| `manifest` | `npm run check:manifest` | `MANIFEST.sha256` |

`ignored`의 첫 항목은 `runtime-cooperative.test.mjs`, `runtime-target-preparation.test.mjs`, `runtime-target-preparation.integration.test.mjs`(합성 문서 해시)와 `tests/installer-parity.json`(없어진 옛 테스트의 해시)이다.

### 6.3 완전성 테스트 `tests/node/related-tests.test.mjs`

다음 중 하나라도 어기면 실패한다.

1. `tests/`의 `.mjs`, `.json`, `.py` 파일에 64자리 16진수 문자열이 있으면 `pins[].files`나 `ignored`에 있어야 한다. 한 글자만 반복한 값은 뺀다.
2. 파일 이름에 `golden`, `snapshot`, `baseline`이 있으면 `pins`나 `ignored`에 있어야 한다.
3. registry의 모든 경로와 `npm run` 이름이 실제로 있어야 하고, `id`는 겹치지 않으며, `ignored`에는 이유가 있어야 한다.
4. `instruction-contracts.json`의 `protected` 경로가 모두 `protected-files`의 `sources`에 들어 있어야 한다.

이 테스트는 해시나 이름으로 드러나지 않는 고정 값은 찾지 못한다. 그 경우를 위해 `references` 검색과 지침(8.3절)을 함께 둔다.

## 7. M3: `prepare-dispatch`의 최종 brief 목록

`arc_tester`, `mode: final` 요청이 `allow`이면 결과에 `finalTesterBrief`를 넣는다. 알려 주기만 하고 막지 않는다. runtime은 native brief의 본문을 볼 수 없다.

```json
{
  "finalScope": "initial",
  "required": ["mode", "finalScope", "verifiedHead", "logDirectory", "perTestResults", "selectionReasons", "requiredTools", "combinedRelatedTests", "contractTests", "checkScripts", "rechangedFiles", "triggerJudgment", "fullRegressionDecision", "finalBehaviorChecks"],
  "behaviorCheckFields": ["criterion", "surface", "tool", "entryPoint", "interactions", "testData", "evidence", "gate"],
  "citations": ["references/verification.md#test-scope-and-result-comparison"]
}
```

모든 범위에 앞의 일곱 값이 들어간다. 뒤는 범위마다 다르다.

| `finalScope` | 일곱 값 뒤의 `required` | `behaviorCheckFields` |
|---|---|---|
| `initial` | 위 예시 | 여덟 값 |
| `recheck` | `stagedPaths`, `findingsBeingResolved`, `fixRelatedTests`, `rechangedFiles`, `finalBehaviorChecks` | 여덟 값 |
| `shard` | `shard`, `shardManifest` | 빈 배열 |

`uiSurfaces`가 `["none"]`이 아니면 `citations`에 `references/verification.md#ui-browser-acceptance-checks`를 더한다.

## 8. 지침 문장

문장은 코드 블록의 내용 그대로 넣는다. "교체"는 적힌 원래 문장만 바꾼다.

### 8.1 최종 흐름: `shared/skill/references/verification-common.md`

**I1** — `:12`, `Tester records`로 시작해 `holds final verification.`으로 끝나는 문장 교체 (RP-414)

```text
Tester records `git status --porcelain` at start and end; a state that is not clean is an environment block that holds final verification, except that a `finalScope: recheck` assignment for a follow-up task expects exactly the staged paths its brief lists, with no unstaged or untracked change.
```

**I2** — `:12`, `A new failure from final verification follows`로 시작하는 문장 교체 (RP-416)

```text
A new failure from final verification follows Implementer → final-mode Tester recheck without a task-mode Tester: Orchestrator registers the correction as a final follow-up task, its Implementer fixes it, Orchestrator stages it without committing, and a fresh `mode: final` Tester with `finalScope: recheck` verifies the failures being resolved, the related tests of files the fix changed and the re-changed files of the staged correction (`git diff --cached --name-only`), because `prepare-dispatch` holds the final Reviewer until a `mode: final` Tester created after the last Implementer finished has completed. After that recheck passes, Orchestrator accepts the follow-up task and creates one focused follow-up commit before the final Reviewer starts.
```

**I3** — `:12`, 구절 `every new failure is resolved through Implementer → Tester recheck` 교체 (RP-417)

```text
every new failure is resolved through Implementer → final-mode Tester recheck and its follow-up commit
```

**I4** — `:75`, `direct-check failures return to normal flow.` 뒤에 추가

```text
The role that found a finding rechecks its fix: the task Tester for task findings, a fresh final-mode Tester for final-mode findings and the final Reviewer for final Reviewer findings.
```

**I5** — `:85`, `Before it, risk checks`로 시작하는 문장 교체

```text
Before it, task Tester findings and unmet task criteria follow Implementer → task Tester, final-mode Tester findings follow Implementer → final-mode Tester recheck, and both conclude.
```

**I6** — `:136`, 구절 `final Reviewer follow-up task` 두 곳을 `final follow-up task`로 교체 (RP-1005)

**I7** — `:143`, `Prior Tester failures retain Implementer→Tester.` 교체

```text
A `check` finding needs a recheck by that task's Tester, a `final-test` finding a final-mode Tester recheck and a `final-review` finding a final Reviewer recheck.
```

**I8** — `:147`, 첫 문장 교체 (RP-580)

```text
Record each `initial` and `recheck` final-mode Tester result as a cooperative `check` with `scope: "final"`, `descriptor: {kind: "final-test", finalScope}` and no taskId, and also in the plan-level progress record and the canonical handoff record. Merge shard results into the current final-mode Tester's `initial` result. Use `failed` with `unmet` when a new failure or an unmet criterion remains; baseline and unrelated failures alone do not make the result failed.
```

**I9** — `:151`, `Separate unresolved Tester remains.` 교체

```text
An open `final-test` finding or an unrecorded final-mode Tester check holds the initial final review.
```

**I10** — `:153`, 문단 전체 교체 (RP-1006)

```text
A final follow-up task carries a correction for final findings after every plan task is committed: Orchestrator registers it with `followUp: {findingIds}` naming findings of one origin, either `final-test` or `final-review`, `requiredChecks: []` and paths inside the approved scope that cover the correction and include every approved spec and plan path for that task. Only an Implementer assigned to that task resolves those findings. NEVER assign a `mode: task` Tester to a follow-up task; `prepare-dispatch` holds that request with `follow_up_task_tester`. Orchestrator stages the correction, the pending revisions and the progress records that are already final before recording the resolution, and the recheck runs at that fingerprint: a fresh `mode: final` Tester with `finalScope: recheck` for `final-test` findings, the final Reviewer for `final-review` findings. Acceptance requires each named finding closed by that recheck at the current fingerprint and no task Tester check; the commit that follows is the one focused follow-up commit. When a recheck fails, the same follow-up task continues: its Implementer fixes again, Orchestrator records a new resolution for every finding that is not closed, and the next recheck names all of them. A record that becomes final only after the recheck, such as that round's verdict, rides the follow-up commit when staged after the recheck and before acceptance; approved document bytes are outside the final fingerprint, so the recheck stays current. A change after the recheck needs a new resolution and recheck. Order: record the final check or review, open each finding from it, register the follow-up task, let its assigned Implementer resolve the findings, run the recheck, then accept and commit. A hold reason names the failed condition.
```

### 8.2 최종 흐름: 다른 파일

**I11** — `shared/skill/references/commit-common.md`

- `:25` `Final Tester findings retain Implementer → Tester before a new commit.` 교체 (RP-293)

```text
Final-mode Tester findings use the same follow-up task order with Implementer → final-mode Tester recheck, without a task-mode Tester, and end in their own focused follow-up commit before the initial final review.
```

- 구절 `final Reviewer follow-up commit`을 `final follow-up commit`으로 교체한다. 최종 Tester 결함의 후속 커밋도 계획 문서 변경과 진행 기록을 담을 수 있어야 하기 때문이다. 원본의 위치는 다음이 전부이며, 관리 블록은 다시 만든다.
  - `commit-common.md:32`, `:34` (`rule-pins.json:4606`)
  - `planning-common.md:246`, `:254` (`rule-pins.json:4666`)
  - `handoff-prep-common.md:42`
  - `lib/policy/role-policy.json:143`, `:461`

**I12** — 네 플랫폼의 문서와 생성 원본

- `{claude,codex,gemini,grok}/skill/SKILL.md:24` `Tester findings remain Implementer → Tester; final-mode Tester work concludes before that review begins. Tester findings alone create no new task.` 교체

```text
Task Tester findings remain Implementer → task Tester. Before that review begins, final-mode Tester findings repeat Implementer → final-mode Tester recheck without a task-mode Tester until resolved. Task Tester findings alone create no new task; corrections of final findings use a final follow-up task.
```

- 네 플랫폼의 `skill/references/verification.md`(claude, gemini, grok `:56`, codex `:54`) `Final-mode Tester findings use Implementer → Tester and conclude before the initial final review.` 교체

```text
Final-mode Tester findings use Implementer → final-mode Tester recheck without a task-mode Tester and conclude, with their follow-up commit, before the initial final review.
```

- `lib/prompts/agent-fragments.json` `reviewer.final-plan-findings`(`:106`)의 마지막 문장 교체 (RP-584)

```text
Final-mode Tester work, including Implementer → final-mode Tester rechecks of its new failures, concludes before this final stage begins.
```

- `lib/policy/role-policy.json` `role.orchestrator-boundary`(`:223`)의 구절 교체

| 원래 구절 | 새 구절 |
|---|---|
| Tester findings alone do not create a new task | task Tester findings alone do not create a new task |
| separate Tester findings remain Implementer → Tester | before it, final-mode Tester findings repeat Implementer → final-mode Tester recheck without a task-mode Tester, and task Tester findings remain Implementer → task Tester |

- `lib/policy/role-policy.json` `review.final-plan-recheck`(`:437`)의 구절 교체 (RP-686, RP-785)

| 원래 구절 | 새 구절 |
|---|---|
| its new failures are resolved through Implementer → Tester recheck | its new failures are resolved through Implementer → final-mode Tester recheck without a task-mode Tester |
| Tester findings and new failures from final verification follow Implementer → Tester before that review begins. | Task Tester findings follow Implementer → task Tester, and new failures from final verification follow Implementer → final-mode Tester recheck, before that review begins. |

정책을 바꾼 뒤 `npm run update:role-policy`로 관리 블록을 다시 만든다. 관리 블록은 손으로 고치지 않는다.

### 8.3 M1과 M2

**I14** — `verification-common.md:10`, `reads that changed file as data.` 뒤에 추가

```text
To find such tests, search tests and fixtures for each changed path, its file name and its parent directory, and for each output generated, rendered or installed from it, and use the project's own command for this search when one exists, such as `scripts/related-tests.mjs`. Planner, task-mode Testers and final-mode Testers each run or repeat this search and report the paths searched, the pinning tests found and, when there are none, that result.
```

**I15** — `agent-fragments.json` `planner.task-shape`(`:58`) 끝에 추가

```text
For every task, search tests and fixtures for pinned hashes, snapshots, golden copies and baseline values of each changed path and its generated, rendered or installed outputs, following installed ARC `references/verification.md` Task mode; list each pinning test and fixture in that task's files and checks, or record that the search found none.
```

**I16** — `agent-fragments.json` `tester.verification-steps`(`:94`), 1번의 `reads that changed file as data.` 뒤에 추가

```text
In task and final mode, before running tests, search tests and fixtures for each changed path, its file name and parent directory and its generated, rendered or installed outputs, or run the project's own command for this search; run each pinning test found that the brief omits, with its reason, and report the search result even when it is empty. A `finalScope: shard` assignment skips this search.
```

**I24** (v4, 최종 검토 I-1) — `verification-common.md:52`의 ``final verification Tester uses `git diff --name-only <approved base> HEAD` ``를 교체한다. 재검증은 커밋 전 stage된 수정을 보므로, 수정이 만든 새 실패를 "무관한 실패"로 분류하지 않게 한다.

```text
final verification Tester uses `git diff --name-only <approved base> HEAD`, and with `finalScope: recheck` uses `git diff --cached --name-only <approved base>` so that the staged correction counts as changed
```

**I25** (v4, 최종 검토 M-1) — `agent-fragments.json` `tester.verification-steps`(`:94`)의 `the re-changed files of the fix commits`를 `the re-changed files of the staged correction`으로 교체한다. 재검증 시점에는 수정 커밋이 없다.

**I23** — `agent-fragments.json` `tester.verification-steps`(`:94`)의 1번과 `verification-common.md:10`에 있는 `In task mode, DO NOT search reverse dependencies.`를 각각 교체. 기존 금지 규칙과 I16이 충돌해 T5의 task Tester가 고정 테스트 검색을 멈췄다(2026-12-20 관찰).

```text
In task mode, DO NOT search reverse dependencies; the search for pinning tests in this step is required and is not a reverse dependency search.
```

Planner가 읽기 전용 환경이라 명령을 실행할 수 없으면 Grep으로 같은 검색을 하거나 Orchestrator에게 Scouter 조회를 요청한다. I14의 "run or repeat"가 이를 허용한다.

**I17** — `verification-common.md:14`, `the user chooses that run.` 뒤에 추가

```text
Before running any suite itself, Orchestrator records three facts: the Tester assigned to that suite, that Tester's environment-block report and the user's explicit choice of a host run. When any of them is missing, it assigns the suite to a Tester. Approval of full regression is not a choice of a host run.
```

**I18** — `verification-common.md:14`, `reported as an environment block.`로 끝나는 `When a needed tool may be missing` 문장 뒤에 추가

```text
The brief names every external tool the assigned tests need, such as `ps`. A test skipped because a tool is missing is unverified, not passed: Tester reports each such test and the missing tool as an environment block.
```

### 8.4 M3과 M4

**I13** — `shared/skill/references/coordination-common.md:98` 끝에 추가

```text
A newly created role has no memory of earlier conversations, including those of a previous instance of the same role. When its work depends on earlier role output, such as a start summary, the brief includes that output verbatim or cites the exact absolute path of an accessible file that holds it; a reference such as "as you wrote earlier" supplies no input.
```

**I19** — `verification-common.md:20` 끝에 추가

```text
Before sending a final-mode Tester brief, Orchestrator fills in every `finalTesterBrief.required` item, every `behaviorCheckFields` value of each check and every `citations` entry that `prepare-dispatch` returns; in standalone mode it uses the fields listed in this section. Entry points, key paths and test data come from code that Orchestrator or Scouter read, and the brief cites the file and line; NEVER guess them. Text to compare verbatim goes in a fenced code block; when the source is a table cell, remove only the one pair of backticks that wraps the whole cell.
```

**I20** — `coordination-common.md:209`, 문단 끝에 추가

```text
A `mode: task` Tester request for a task registered with `followUp` in the cooperative state is held with `follow_up_task_tester`. An allowed `mode: final` Tester request returns `finalTesterBrief` with the items its brief must contain.
```

**I21** — `coordination-common.md:214`, `is required with started`로 시작하는 규칙 문장 뒤에 추가. 원래 문장(`rule-pins.json:7487`)은 그대로 둔다

```text
NEVER pass a placeholder such as `pending`: it is denied. When the spawn returns the ID only after the child ends, record `started` with that ID and then the terminal event.
```

**I22** — `shared/skill/references/cooperative-cli.md`

- `### Record the check result`의 설명 뒤에 추가

```text
The outer `actor` is always Orchestrator; the Tester or Reviewer appears only in `result.data.actor`. Record each result once.
```

- `### Accept the task` 앞에 2.1절과 2.2절의 요청 예시를 담은 `### Record a final-mode Tester result` 절을 추가한다.
- `## Holds and next actions` 앞에 5절의 요청 예시와 조건을 담은 `### Dispose of an unmatched result` 절을 추가하고 다음 문장을 넣는다.

```text
Ask the user to approve the exact entries before recording this. It marks the entries resolved, keeps all history and authorizes no push or merge.
```

- `:362` 행을 지우고 2.5절, 4.1절, 5절의 `reason`마다 행을 하나씩 추가한다.

### 8.5 `rule-pins.json`

| 구분 | 항목 |
|---|---|
| 문장 교체 | RP-293, RP-414, RP-416, RP-417, RP-580, RP-584, RP-686, RP-785, RP-1005, RP-1006, `:4606`과 `:4666`의 규칙 |
| 추가 (RP-1085부터) | I4, I5, I7, I9, I11 첫 문장, I13–I21 |
| 변경 없음 | RP-406(task 실패 규칙), RP-936과 RP-944(원래 문장이 남음), RP-957(최종 재검증 추가 규칙이 그대로 맞음) |

`verification-common.md:120`은 현재 task의 결함, `:122`는 계획 없는 작업의 Reviewer 결함, `:145`는 task 재검증을 말하므로 바꾸지 않는다.

## 9. 버전과 진행 중인 workflow

- 표시 버전은 `cooperative-9`로 유지한다. 값이 바뀌면 `describeVersionChange`가 `incompatible-version`을 내고 새 workflow를 요구한다(`verification.mts:32`). 그러면 `test-repair`의 항목을 5절의 방법으로 정리할 수 없다.
- runtime 파일과 정책이 바뀌므로 `runtimeHash`와 `policyHash`는 달라진다. 진행 중인 workflow는 새 runtime에서 `cooperative.versions` hold가 된다.
- 계속하려면 기존 `version-transition` 기록을 사용자 승인으로 남긴다. 자동 변환은 만들지 않는다. 전환하면 커밋하지 않은 task의 수락과 검사, 모든 최종 검사가 stale이 된다(`:65-81`).
- 기존 상태는 그대로 읽는다. 추가되는 값은 결함 `origin: "final-test"`, descriptor `kind: "final-test"`, 기록 종류 `unresolved-disposition`, `unresolved[].disposition`이다. lease 형식은 version 5 그대로다.
- 설치된 ARC는 사용자가 업데이트할 때까지 이전 runtime을 쓴다. 이 작업의 실행에도 이전 규칙이 적용된다.

## 10. 파일, 기준, 위험

### 10.1 파일과 계약

| 파일 | 여부 |
|---|---|
| `src/runtime/verification.mts` | 변경: 2절, 5절의 판정과 적용 |
| `src/runtime/acceptance.mts` | 변경: `:28-38` |
| `src/runtime/cooperative.mts` | 변경: 4.1절(v4의 R3 제외 조건 포함), 5절 연결 |
| `src/runtime/cooperative-schema.mts` | 변경: 기록 종류와 `data` 검증(`:94-101`, `:138-143`) |
| `src/runtime/evaluate.mts` | 변경: 기록 연결(`:146` 부근), `:162` |
| `src/runtime/role-routing.mts` | 변경: 3절, 7절 |
| `src/runtime/role-dispatch-policy.mts` | 변경: `follow_up_task_tester` |
| `src/runtime/role-bridge.mts` | 변경: 4.2절(`:228`, `:290`) |
| `src/runtime/external.mts`, `assignment.mts`, `role-dispatch-store.mts` | 변경 없음: 막는 조건, 배정 폐기, lease 형식이 그대로다 |
| `src/runtime/bootstrap.mts` | 변경 없음: 표시 버전 유지 |
| `src/mcp/tools.mts` | 변경: `:218` 설명에 자리표시자를 거부한다는 내용 추가. 도구 수와 입력 키는 그대로 |
| `lib/runtime/**`, `lib/mcp/**`, `shared/skill/runtime/**` | 변경: 다시 생성 |
| `scripts/related-tests.mjs` | 새 파일 |
| `lib/installer/manifest.mjs` | 변경: `SOURCE_ONLY_FILES` |
| `package.json` | 변경 없음: 새 스크립트를 배포하지 않는다 |
| `verification-common.md`, `commit-common.md`, `coordination-common.md`, `cooperative-cli.md` | 변경: 8절 |
| 네 플랫폼의 `SKILL.md`, `references/verification.md` | 변경: I12 |
| `lib/prompts/agent-fragments.json` | 변경: I12, I15, I16, I23, I25 |
| `lib/policy/role-policy.json`과 관리 블록이 있는 파일 | 변경: I11, I12와 재생성 |
| `planning-common.md`, `handoff-prep-common.md` | 변경: I11의 구절만. M1 절차는 I14와 I15에 둔다 |
| `README*.md`, `docs/harness-operation*.md` | 변경 없음: 이 흐름을 설명하는 문장이 없다 |
| `tests/node/fixtures/pinned-outputs.json`, `tests/node/related-tests.test.mjs` | 새 파일 |
| `tests/node/fixtures/instruction-contracts.json` | 변경: `evaluate.mjs`(`:175`, `:179`)와 `role-policy.json`(`:190`, `:195`)의 해시만 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경: `node tests/node/fixtures/installed-layout.mjs --write` |
| `tests/node/fixtures/runtime-exports.json` | 변경: 새로 export하는 함수만 |
| `tests/node/fixtures/rule-pins.json` | 변경: 8.5절, I24, I25가 바꾼 문장 |
| `tests/node/runtime-versions.test.mjs` | 변경: `baselineHash`만 |
| `tests/node/plan.test.mjs` | 변경: `renderingBaseline` 8개 |
| `tests/node/runtime-verification.test.mjs` | 변경: `:194`, `:557`, `:579`, `:591`, `:593`, `:629`의 문구와 2절 테스트 |
| `tests/node/runtime-cooperative.test.mjs` | 변경: v4의 R3 제외 조건 테스트 추가. `:411-415`를 실제 intent를 쓰도록 수정. 4.1절과 5절 테스트 추가. `:406-410`은 그대로 |
| `tests/node/test-scope-contract.test.mjs` | 변경: `:608`의 이름과 새 문장 확인 |
| `runtime-acceptance`, `runtime-external`, `runtime-workflow.integration`, `role-routing-dispatch`, `role-dispatch-policy`, `role-bridge-run`, `mcp-tools`, `agent-fragments`, `manifest`, `package` 테스트 | 변경: 10.2절의 기준 |
| `MANIFEST.sha256` | 변경: 다시 생성 |

### 10.2 수용 기준

| ID | 기준 | 관련 테스트 |
|---|---|---|
| C-L1 | 최종 Tester의 실패 결과를 기록하면 `final-test` 결함이 열리고, 2.3절 순서가 task Tester 기록 없이 커밋 하나와 최초 최종 검토까지 이어진다 | `runtime-workflow.integration` |
| C-L2 | 재검증은 해결 기록과 fingerprint가 같고 actor가 `tester`일 때만 결함을 닫는다. 실패하면 같은 follow-up task에서 다시 고쳐 닫을 수 있다 | `runtime-verification` |
| C-L3 | follow-up 수락은 `final-test`에 `tester`, `final-review`에 `reviewer`의 재검증을 요구하고, 바뀐 경우 거부한다 | `runtime-acceptance` |
| C-L4 | 2.5절의 새 hold와 바뀐 문구가 정확히 나온다 | `runtime-verification` |
| C-L5 | Reviewer 결함 흐름은 Tester 기록 없이 끝난다 | `runtime-verification`, `runtime-workflow.integration` |
| C-L6 | `final-test` 후속 커밋 뒤 `status`가 그 검사 때문에 hold가 되지 않고, 결함이 열려 있으면 hold이다 | `runtime-cooperative` |
| C-G1 | follow-up task의 `mode: task` Tester 요청은 `follow_up_task_tester`로 hold되고 lease가 생기지 않는다. 일반 task, `final` Tester, cooperative 상태가 없는 workflow는 영향이 없다 | `role-routing-dispatch`, `role-dispatch-policy` |
| C-G2 | `finalTesterBrief`가 세 범위와 UI 유무에 따라 7절의 값과 정확히 같고, `decision`과 lease는 바뀌지 않는다 | `role-routing-dispatch` |
| C-R1 | R1–R3에서 상태 파일이 바이트 단위로 그대로이고 `unmatched-result`가 생기지 않는다 | `runtime-cooperative` |
| C-R2 | 내용이 다른 재기록과 HEAD가 바뀐 뒤의 결과는 지금처럼 저장된다 | `runtime-cooperative` |
| C-R3 | 4.2절의 자리표시자는 거부되고 lease는 `reserved`로 남는다. 실제 ID는 받아들인다 | `role-bridge-run`, `mcp-tools` |
| C-D1 | 5절의 조건을 모두 만족한 항목만 정리되고, 다른 막는 이유가 없으면 push 준비가 허용된다 | `runtime-cooperative`, `runtime-external` |
| C-D2 | 조건 하나라도 어기면 아무 항목도 바뀌지 않는다. 정리 뒤에도 `results`와 `unresolved`의 이력이 남는다 | `runtime-cooperative` |
| C-M1 | 직전에 빠졌던 세 테스트(`runtime-versions`, `installed-layout-golden`, `plan`)가 `src/runtime/verification.mts`와 `lib/prompts/agent-fragments.json` 입력에서 각각 해당하는 만큼 나온다 | `related-tests` |
| C-M2 | 6.1절의 출력 형식과 종료 코드 0, 1, 2가 맞다 | `related-tests` |
| C-M3 | 등록하지 않은 해시나 golden 파일이 있으면 완전성 테스트가 실패한다 | `related-tests` |
| C-I1 | 8절 문장이 네 플랫폼에 있고, 교체한 옛 문장은 없다 | `rule-pins`, `agent-fragments`, `test-scope-contract` |
| C-V1 | 표시 버전은 `cooperative-9`이고 두 runtime 사본의 해시가 같다. 이전 hash의 workflow는 승인된 전환 뒤 5절 기록을 쓸 수 있다 | `runtime-versions`, `runtime-cooperative` |
| C-S1 | `npm run check:manifest`, `npm run check:role-policy`, `node scripts/check-installer-parity.mjs`, `node scripts/build-mcp.mjs --check`가 통과한다 | 정적 검사 |
| C-F1 | (v4) I24와 I25가 네 플랫폼에 있고, 교체한 옛 구절은 없다 | `rule-pins`, `agent-fragments`, `installed-layout-golden` |
| C-F2 | (v4) `unmatched-result`가 있는 intent에 그 충돌 결과를 다시 보내면 `cooperative.result-recorded`가 나오지 않고 지금처럼 저장된다. 그런 항목이 없는 intent의 R3은 그대로다 | `runtime-cooperative` |
| C-S2 | 고정 값의 변경이 10.1절에 적은 항목뿐이다 | `instruction-layout`, `installed-layout-golden`, `plan`, `runtime-ts-contract`, `manifest`, `package` |

M2와 I13, I19의 실제 준수는 runtime이 관찰할 수 없다. 문장이 있다는 것만 확인한다.

### 10.3 위험

| 위험 | 대응 |
|---|---|
| 진행 중인 workflow가 새 runtime에서 멈춘다 | 9절의 전환 기록. 표시 버전을 유지해 전환할 수 있게 한다 |
| 재검증 때 stage된 변경에 다른 작업이 섞인다 | 경로 목록 일치, index를 포함한 fingerprint, 수락 검사(2.4절) |
| 다른 `taskId`로 task Tester를 보내면 막지 못한다 | I10 지침. cooperative 쪽 task 검사는 `:216`이 계속 막는다 |
| 최종 Tester 결과를 cooperative에 기록하지 않으면 runtime이 모른다 | 최종 Tester의 완료 자체는 `final_tester_required`가 확인한다. 기록 의무는 I8 |
| 정리 기록이 실제 문제를 가린다 | 끝난 intent만 허용, 항목별 사용자 승인, 이력 보존 |
| intent가 없는 옛 `unmatched-result`는 정리할 수 없다 | 새로 생기는 경로는 R1이 줄인다. 확인한 2건은 intent가 있는 유형이다 |
| registry의 `sources`가 좁아 테스트를 놓친다 | 문자열 검색을 함께 낸다. 완전성 테스트는 새 고정 파일만 잡는다 |
| 지침이 길어진다 | 문장을 한 곳에 두고 프로필에는 실행할 내용만 넣는다 |

## 11. 작업 제안과 검증 명령 (계획에서 확정)

runtime 파일과 생성물을 함께 쓰므로 T1–T3은 순서대로 한다.

| 작업 | 범위 | 검증 |
|---|---|---|
| T1 | 6절. 이후 작업이 이 스크립트를 쓴다 | `node --test tests/node/related-tests.test.mjs tests/node/manifest.test.mjs tests/node/package.test.mjs` |
| T2 | 2, 4.1, 5, 9절 | `node --test tests/node/runtime-verification.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-external.test.mjs tests/node/runtime-workflow.integration.test.mjs` |
| T3 | 3, 4.2, 7절 | `node --test tests/node/role-routing-dispatch.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/role-bridge-run.test.mjs tests/node/mcp-tools.test.mjs` |
| T4 | 8절 | `node --test tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/test-scope-contract.test.mjs tests/node/role-policy.test.mjs` |

각 작업은 `scripts/related-tests.mjs`가 낸 고정 테스트를 함께 실행한다. T2–T4는 `runtime-versions`, `instruction-layout`, `installed-layout-golden`, `plan`, `runtime-ts-contract` 중 해당하는 것과 C-S1의 정적 검사를 포함한다.

시작 요약에서 넘긴 확인은 다음과 같이 해결했다.

- C1: `evaluate.mts` 연결이 필요하다. 연결하지 않으면 새 기록 종류가 검사 없이 마지막 `allow`(`:163`)로 간다.
- C2: `renderingBaseline`은 바뀐다. 프로필과 skill 본문이 digest에 들어가므로(`plan.test.mjs:243`) 8개를 모두 다시 고정한다.
- C3: 공통 절차는 `verification-common.md`의 Task mode에, Planner가 할 일은 `planner.task-shape`에 둔다.

## 12. 열린 확인

사용자가 정할 일은 없다. 계획에서 확인할 것은 다음과 같다.

| ID | 내용 | 방법 |
|---|---|---|
| P1 | 8절에서 바꾸는 문장을 `rule-pins.json` 밖에서 확인하는 테스트 | T4 전에 원래 문장의 일부를 `tests/`에서 검색한다. `test-scope-contract.test.mjs:608`은 확인했다 |
| P2 | registry 각 항목의 `sources` 범위 | 각 테스트와 fixture가 읽는 경로를 보고 적는다 |
| F1 | (후속, v4) 최종 검토 M-3: stale이 된 미기록 최종 검사의 실패가 최초 최종 검토 시작 뒤 기록되면 그 `final-test` 결함을 재검증할 길이 없다(`verification.mts:242`, `:276`) | 2.5절의 "stale이 아닌" 조건을 다시 정하는 별도 작업 |
| F2 | (후속, v4) 실패로 끝난 외부 작업 intent의 `unmatched-result`도 5절로 정리할 수 있다 | 정리 대상에서 뺄지 사용자가 정한다 |
| F3 | (후속, v4) `finalScope: recheck`에서 고정 테스트 검색 범위가 수정한 파일만인지 | 지침 문장을 분명히 하는 별도 작업 |
| F4 | (기존, v4) 틀린 `expectedRevision`으로 보낸 `failed` 결과의 `stale-result`는 풀리지 않는다 | 이전 runtime부터 있던 동작. 별도 작업 |
| P3 | 생성 명령의 순서 | `scripts/build.mjs`, `update-runtime-assets.mjs`, `update-role-policy.mjs`, golden, `update-manifest.mjs`의 의존 관계를 확인한다 |

## 13. 결정 기록

### 사용자 결정

| ID | 결정 | 고른 것 | 버린 대안과 이유 | 결과 |
|---|---|---|---|---|
| U1 | 최종 단계의 흐름 | 결함을 찾은 역할이 재검증한다 | task Tester를 거치기: 사용자가 불필요하다고 판단했다 | 2절, 3절 |
| U2 | 작업 위치 | 현재 브랜치 `feat/ui-skills` | 새 worktree: 선택하지 않았다 | 변경이 이 브랜치에 쌓인다 |
| U3 | 범위 | M1–M4와 저장 형식 변경 포함 | 흐름만 바꾸기: 실수 방지도 요청했다 | 깊이 Architectural |
| U4 | M1의 방법 | 스크립트와 지침 | 지침만: 이미 있던 규칙을 세 역할이 모두 놓쳤다 | 6절, 8.3절 |
| U5 | 남은 `unmatched-result` | 승인 기록으로 정리하는 기능 추가 | ARC 밖에서 push: 기록이 끊긴다. 상태 파일 수정: 금지된다 | 5절. 실제 2건은 별도 승인 |
| U7 | 최종 검토 결함(2026-12-21) | I-1, M-1, M-2를 고친다(I24, I25, 4.1절 v4). M-3은 후속 작업으로 남긴다 | 모두 고치기: M-3은 드물고 잘못 통과하지 않으며 2.5절 설계를 다시 정해야 한다 | 12절의 후속 항목 |
| U6 | task mode 검색 규칙의 충돌 | 최종 검증 전에 기존 금지 문장에 예외를 명시 | 그대로 두기: Tester가 고정 테스트 검색을 건너뛸 수 있다 | I23 |

### 작성자 판단

| ID | 판단 | 고른 것 | 버린 대안과 이유 | 결과 |
|---|---|---|---|---|
| J1 | 결함을 기록하는 방법 | 최종 범위 `check`에서 연다 | 검사 없이 결함만 열기: 재검증과 연결할 증거가 없다 | 2.1절 |
| J2 | 두 흐름의 구분 | 결함의 `origin` | `followUp`에 필드 추가: 같은 정보를 두 번 저장한다 | `followUp` 형식 유지 |
| J3 | 재검증과 커밋의 순서 | stage, 재검증, 수락, 커밋 | 먼저 커밋: 실패할 때마다 커밋이 늘어난다 | 2.4절의 완화 |
| J4 | dispatch 차단 범위 | cooperative의 `followUp` task만 | 이름으로 추정: 정당한 요청을 막을 수 있다 | 3절 |
| J5 | M2의 방법 | 지침만 | runtime 차단: host에서 실행한 명령을 관찰할 수 없다 | I17, I18 |
| J6 | 최종 brief 목록 | 알려 주기만 한다 | 막기: runtime이 native brief를 볼 수 없다 | 7절 |
| J7 | 표시 버전 | `cooperative-9` 유지 | `cooperative-10`: 기존 workflow를 전환할 수 없어 U5의 목적이 사라진다 | 9절 |
| J8 | 최초 최종 검토의 조건 | 결함이 닫히고 준비된 검사가 기록됨 | 통과한 검사를 필수로: 사용자가 확인 불가 항목을 처리한 경우까지 막는다 | 2.5절 |
| J9 | `status` 최신성 | `final-test` 검사를 뺀다 | 커밋과 검사를 연결해 추적: 같은 정보를 결함과 최종 검토가 이미 확인한다 | 2.6절 |
| J10 | 검토 시작 뒤의 `final-test` 결함 | 막는다 | 허용: dispatch가 최종 Tester를 막아 닫을 수 없다 | 2.5절 |
| J11 | 저장하지 않는 결과의 범위 | target과 versions가 같을 때, R2와 R3은 검사와 검토만 | 항상 거부: 실제로 일어난 변경의 기록을 잃는다 | 4.1절, 기존 테스트 하나 수정 |
| J12 | `messageRef`만 다른 재기록 | 같은 결과로 본다 | 다른 결과로 보기: 이번 실수가 다시 push를 막는다 | R3 |
| J13 | agent ID 자리표시자 | `started`에서 거부 | `completed`에서 나중에 채우기: 실행 중 신원이 비고 이벤트 규칙이 바뀐다 | 4.2절 |
| J14 | shard 결과 | `initial` 결과 하나로 합친다 | shard마다 기록: 결함과 재검증의 연결이 여러 개로 나뉜다 | 2.1절 |
| J15 | `related-tests.mjs` 배포 | 저장소 전용 | 패키지에 포함: 사용자 프로젝트에는 이 registry가 없다 | 6.1절 |
| J16 | 한 글자 답변("승") | 변경 없음 | 새 규칙: "모호한 답은 승인이 아니다"라는 기존 지침이 이미 있다 | 없음 |
