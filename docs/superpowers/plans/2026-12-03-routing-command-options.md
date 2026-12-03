# routing 명령 `--workflow` 선택화와 옵션 오류 정확화 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `routing-status`와 `cleanup-dispatches`가 `--workflow` 없이 동작하게 하고, routing 명령의 옵션·stdin 형식 오류를 `deny`/`invalid_request`, exit 2, `invalidFields`로 보고합니다.

**Architecture:**
- `lib/runtime/command.mjs`의 `runWorkflowCommand`에서 routing 명령의 옵션 해석을 바꿉니다. 지금은 문제를 만나면 예외를 던지지만, 앞으로는 문제를 목록으로 모읍니다.
- 문제가 하나라도 있으면 stdin을 읽기 전에 `invalidRoutingRequest({}, problems)`로 거부합니다. stdin 형식 오류도 같은 거부 경로를 씁니다.
- 실행 중 예외만 기존 `hold`/`activation_unverified`, exit 1 경로로 보냅니다.
- 비 routing 경로와 `handoff-record`는 바꾸지 않습니다.
- 생성 사본, `MANIFEST.sha256`, installed-layout golden은 각 task 안에서 다시 생성합니다.

**Tech Stack:** Node.js ESM, `node:test`, `node:assert/strict`, 저장소 생성 스크립트(`scripts/update-runtime-assets.mjs`, `scripts/update-manifest.mjs`, `tests/node/fixtures/installed-layout.mjs`)

**Spec:** `docs/superpowers/specs/2026-12-03-routing-command-options-design.md`
- 사용자가 2026-12-03에 SHA-256 `71e8044e21b3a96035392a7063f457ac915fb97dce3091467dbb2cd82bc5c5c3` 버전을 승인했습니다.
- plan 단계에서 개정 R1(installed-layout golden 추가)이 생겼고, 이 개정은 plan 승인 요청에 함께 붙여 승인받습니다.
- 실행 중 개정 R2(런타임 해시 고정 테스트 `runtime-versions.test.mjs` 추가, 후속 task T3)는 최종 Tester가 찾아냈고, 사용자가 2026-12-03에 승인했습니다.

**대상:** `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/playwright-chromium-service`, 기준 HEAD `ad4405f5`. 사용자가 "현재 checkout"을 명시적으로 선택했습니다.

## Global Constraints

- 비 routing 명령(`init`/`record`/`status`/`reconcile`/`prepare`/`result`)과 `handoff-record`는 다음을 모두 그대로 둡니다(spec J6, AC7).
  - 코드 경로
  - 오류 문구(`Invalid workflow option`, `Invalid workflow ID` 등)
  - `cooperative.error`와 exit 1
- `ARC_BRIDGE_CHILD` 차단은 지금 위치(`command.mjs:54`)와 응답 그대로 두고, 옵션 검사보다 먼저 실행합니다(spec A1).
- 다음 파일은 바꾸지 않습니다(spec 5절 무변경).
  - `lib/runtime/role-routing.mjs`
  - `lib/runtime/role-bridge.mjs`
  - `lib/runtime/scope.mjs`
  - `lib/runtime/cli.mjs`
  - `tests/node/plan.test.mjs`
- workflow ID 정규식은 `validateWorkflowId`(`scope.mjs:19`)를 그대로 씁니다.
- 실행 오류 메시지는 `'Verify the active configuration and installed markers.'`입니다(spec 4.2-8, S1).
- `coordination-common.md`의 pin 문장 두 개는 한 글자도 바꾸지 않습니다(spec 4.6, J8). `tests/node/fixtures/rule-pins.json`도 바꾸지 않습니다.
- 새 의존성, 새 테스트 파일, 새 런타임 모듈은 만들지 않습니다(spec S3, 5절).
- 설치본(`~/.claude/skills/arc` 등)은 갱신하지 않습니다(spec J7).

## Review Focus

1. **테스트 실행 환경에 `ARC_BRIDGE_CHILD`가 상속된 경우**
   - Codex bridge Tester 안에서 테스트를 돌리면 `process.env.ARC_BRIDGE_CHILD`가 설정되어 있을 수 있습니다.
   - 그래서 in-process 호출은 반드시 `io.env`를 명시해야 합니다. T1 helper는 기본값으로 `env: {}`를 씁니다.
   - bridge child이면서 옵션도 틀린 호출은 옵션 오류가 아니라 bridge child 거부를 받아야 합니다. T1 Step 1의 `bridge child check precedes option errors` 테스트가 이를 확인합니다.
2. **성공 응답에서 `workflowId` 키가 빠지는 경우**
   - 값이 `undefined`이면 `JSON.stringify`가 키를 지웁니다. `--workflow`를 생략했을 때는 키가 남아 있고 값이 `null`이어야 합니다.
   - AC1·AC2 테스트에 `Object.hasOwn(json, 'workflowId')`를 단언합니다.
3. **옵션처럼 보이는 값을 짝지어 읽는 경우**
   - `--cwd --input -`를 넣으면 `cwd`의 값이 `'--input'`이 되고, `-`는 모르는 옵션이 됩니다.
   - 이때도 결과가 항상 같아야 합니다. T1 AC4의 `paired option parsing stays deterministic` 테스트가 확인합니다.
4. **`--workflow`가 중복되면 첫 값만 유효함**
   - `--workflow wf-1 --workflow ../x`의 결과는 `workflow`/`invalid_value`/`specified once`이고, 응답의 `workflowId`는 `'wf-1'`입니다(spec 4.5 "첫 값").
   - T1에서 확인합니다.
5. **빈 stdin(파이프를 빠뜨린 경우)**
   - `''`는 JSON 파싱 실패입니다. 따라서 cleanup이 아닌 명령은 `input`/`invalid_value`/`one JSON object on stdin`을 보고해야 합니다.
   - T1 AC5 사례에 `''`를 추가합니다.

---

## 파일 구조와 task 분할 근거

| 파일 | 책임 | task |
|---|---|---|
| `lib/runtime/command.mjs` | routing 옵션 수집·검증, stdin 형식 거부, catch 범위와 메시지 | T1 |
| `shared/skill/runtime/command.mjs` | 생성 사본(`update-runtime-assets.mjs`) | T1 |
| `tests/node/role-routing-dispatch.test.mjs` | AC1, AC3(prepare-dispatch, 형식 오류), AC4(routing-status) | T1 |
| `tests/node/role-bridge-run.test.mjs` | AC3(run-dispatch/observe/resume/cancel), AC4, AC5, AC6, bridge child 우선 | T1 |
| `tests/node/role-dispatch-cleanup.test.mjs` | AC2, AC4(cleanup), AC5(cleanup JSON) | T1 |
| `shared/skill/references/coordination-common.md` | 94행 단락과 100행에 문장 추가 | T2 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 134행 문장 추가, 431행 예시와 문장 | T2 |
| `MANIFEST.sha256` | 해시 재생성 | T1(`command.mjs` 두 사본), T2(`coordination-common.md`) |
| `tests/node/fixtures/installed-layout-golden.json` | 설치 레이아웃 해시 golden(spec 개정 R1) | T1(`skills/arc/runtime/command.mjs`), T2(`skills/arc/references/coordination-common.md`) |

**분할 근거**

task는 두 개로 나눕니다.

- **T1: 런타임·테스트·생성물.** 런타임 동작과 그것을 고정하는 테스트, 생성 사본, MANIFEST, golden을 한 task에 둡니다. 하나라도 빠지면 다음 검사 중 하나가 실패해서 task를 독립적으로 수락할 수 없기 때문입니다.
  - `update-runtime-assets --check`
  - `check:manifest`
  - golden 테스트
- **T2: 문서.** 문서를 따로 떼는 이유는 세 가지입니다.
  - 검증 경로가 다릅니다. 문서는 rule-pins, instruction-language, golden으로 확인합니다.
  - Reviewer가 문구를 반려해도 런타임 변경은 수락할 수 있습니다.
  - T1을 커밋한 뒤에도 저장소 전체가 녹색입니다. 그 사이 문서는 옛 동작(`--workflow` 필수)을 설명하지만, 옛 호출도 계속 동작하므로 틀린 안내는 아닙니다.

**실행 순서:** T1과 T2는 `MANIFEST.sha256`과 golden을 함께 수정하므로 병렬로 돌릴 수 없습니다. T1 → T2 순서로 직렬 실행합니다.

**더 쪼개지 않는 이유:** 예를 들어 생성물만 별도 task로 떼면, 남은 task가 독립적으로 검사를 통과하지 못합니다.

---

### Task T1: routing 옵션 검증 분리와 `--workflow` 선택화 (런타임·테스트·생성물)

**목표와 범위:** spec 4.1–4.5와 4.7의 `command.mjs` 부분, golden 부분을 구현합니다. AC1–AC7을 테스트로 고정합니다.

**Files:**
- Modify: `lib/runtime/command.mjs:46-107`(`runWorkflowCommand`)
- Regenerate: `shared/skill/runtime/command.mjs`(`node scripts/update-runtime-assets.mjs`)
- Regenerate: `MANIFEST.sha256`(`node scripts/update-manifest.mjs`). 바뀌는 항목은 `lib/runtime/command.mjs`(158행)와 `shared/skill/runtime/command.mjs`(270행) 두 줄뿐입니다. golden 파일은 MANIFEST 대상이 아닙니다.
- Regenerate: `tests/node/fixtures/installed-layout-golden.json`. `node tests/node/fixtures/installed-layout.mjs --diff`로 바뀐 줄을 확인한 뒤 `--write`합니다.
- Test: `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-dispatch-cleanup.test.mjs`

**Implementer allowedPaths(worktree 기준 상대경로):**
`lib/runtime/command.mjs`, `shared/skill/runtime/command.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-dispatch-cleanup.test.mjs`

**선행 task:** 없음. 시작 전 조건은 다음과 같습니다.
- plan 승인(spec 개정 R1 포함)
- planning-document commit
- `node_modules/`와 `build/native/` 존재. 2026-12-03에 현재 checkout에서 확인했습니다.

**Interfaces:**
- Consumes(바꾸지 않고 재사용)
  - `invalidRoutingRequest(context, invalidFields=[])`(`role-routing.mjs:529`). `compactInvalidFields`를 거칩니다.
  - `heldRoutingResult(code, releaseCondition)`(`role-bridge.mjs:13`). 메시지는 `reasons[0].releaseCondition`에 들어갑니다.
  - `validateWorkflowId`(`scope.mjs`)
- Produces
  - `runWorkflowCommand(args, io)`의 공개 계약은 spec 4.1–4.5를 따릅니다.
  - `io.input`은 옵션 검사를 통과한 뒤에만 읽습니다.
  - 함수 분리 방식과 이름은 Implementer가 정합니다(spec 8절).
  - 단, 비 routing 경로의 기존 변수 `workflowId`(`options['--workflow']`의 원래 값)와 catch 응답은 그대로 유지해야 합니다. routing 응답의 `workflowId`(아래 W)는 따로 계산합니다.

**구현 시 고정할 값(spec 4.2·4.4·4.5)**
- **파싱:** 지금처럼 `i+=2`로 두 개씩 짝지어 읽습니다. 모르는 토큰은 다음 토큰을 값으로 가져갑니다. 같은 옵션이 중복되면 첫 값을 유지합니다.
- **문제 순서:** 인자 순서대로 모은 뒤, `cwd` → `workflow` → `input` 순서로 덧붙입니다. 각 항목 `{field, problem, expected}`의 문자열은 spec 4.4 표와 바이트 단위로 같아야 합니다.
- **옵션 단계 거부:** `output.write(JSON.stringify({workflowId: W, ...invalidRoutingRequest({}, problems)})+'\n')`를 쓰고 `return 2`합니다. stdin은 읽지 않습니다.
- **W:** `--workflow`의 첫 값이 `validateWorkflowId`를 통과하면 그 값이고, 그렇지 않으면 `null`입니다. 성공 응답, 거부 응답, catch 응답에 모두 같은 규칙을 씁니다.
- **stdin 형식 오류:** cleanup이 아닌 명령에서 stdin 파싱이 실패하거나 결과가 객체가 아니면(배열, 원시값, `null`) `[{field:'input', problem:'invalid_value', expected:'one JSON object on stdin'}]`로 거부하고 exit 2를 돌려줍니다. cleanup의 SyntaxError 처리는 바꾸지 않습니다.
- **routing catch:** `{workflowId: W, ...heldRoutingResult('activation_unverified', 'Verify the active configuration and installed markers.')}`, exit 1

- [x] **Step 1: 실패하는 테스트 작성**

**helper** (각 파일 안에 정의합니다. 공유 모듈은 만들지 않습니다.)
- `role-routing-dispatch.test.mjs`
  - `runCli`에 다섯 번째 매개변수 `options = ['--cwd', f.cwd, '--workflow', 'wf-1', '--input', '-']`를 추가합니다.
  - 기존 호출은 그대로 둡니다.
- `role-dispatch-cleanup.test.mjs`
  - `cleanup(f, request, env = {}, options = ['--cwd', f.cwd, '--workflow', 'wf-1', '--input', '-'])`로 바꿉니다.
- `role-bridge-run.test.mjs`
  - in-process helper `invokeRouting(args, {input = '{}', env = {}} = {})`를 추가합니다.
    - 반환값은 `{code, json, reads}`입니다.
    - `io`는 `{get input() { reads++; if (input instanceof Error) throw input; return input; }, output, env}`입니다.
  - 같은 파일에 `storeFiles = f => listFiles(f.storeDir).catch(e => e.code === 'ENOENT' ? [] : Promise.reject(e))`를 추가합니다.

**`role-routing-dispatch.test.mjs` 테스트**
- `routing-status runs without --workflow (AC1)`
  - 호출: `runCli(f, 'routing-status', base, {}, ['--cwd', f.cwd, '--input', '-'])`
  - 단언:
    - `code===0`, `json.decision==='allow'`
    - `Object.hasOwn(json,'workflowId')`이고 값이 `null`
    - `json.revision===f.revision`
    - `leaseCount(f)===0`
  - 기존 `installed cli.mjs maps allow/hold/deny` 테스트의 `workflowId==='wf-1'` 단언은 그대로 둡니다.
- `prepare-dispatch requires --workflow (AC3)`
  - 호출: `--workflow` 없이 `prepare-dispatch` 실행
  - 단언:
    - `code===2`
    - `codes(json)`가 `['invalid_request']`와 deepEqual
    - `invalidOf(json)`이 `[['workflow','missing','workflow ID']]`와 deepEqual
    - `json.workflowId===null`, `leaseCount(f)===0`
- `malformed --workflow is rejected for every routing command (AC3)`
  - 호출: routing 명령 7개에 각각 `--workflow ../x`
  - 단언: `code===2`, `[['workflow','invalid_value','workflow ID']]`, `workflowId===null`
- `routing-status option errors (AC4)`
  - 호출: spec AC4 표의 7가지 호출을 모두 `routing-status`로 실행
  - 각 사례마다 `code===2`, `codes===['invalid_request']`를 단언합니다.
  - 예상 `[field, problem, expected]`는 순서대로 다음과 같습니다.
    1. `cwd`/`invalid_value`/`absolute normalized path`
    2. `cwd`/`missing`/`absolute normalized path`
    3. `foo`/`not_allowed`/`option not accepted by this command`
    4. `<unrecognized option>`/`not_allowed`/`option not accepted by this command`
    5. `cwd`/`invalid_value`/`specified once`
    6. `input`/`missing`/`option value`
    7. `input`/`invalid_value`/`-`

**`role-bridge-run.test.mjs` 테스트**
- `run-dispatch/observe/resume/cancel require --workflow (AC3)`
  - 호출: 명령 4개 각각 `invokeRouting([cmd,'--cwd',f.cwd,'--input','-'])`
  - 단언:
    - `code===2`
    - `invalidOf`가 `[['workflow','missing','workflow ID']]`와 deepEqual. 이 파일에 `invalidOf`가 없으면 같은 정의로 추가합니다.
    - `json.workflowId===null`, `reads===0`
    - 실행 전후 `storeFiles(f)`가 같음
- `routing option errors are all reported without reading stdin (AC4)`
  - 호출: `cancel`에 args `['--foo','v','--cwd','rel','--input','file']`
  - 단언: `reads===0`, `invalidOf`가 다음과 deepEqual
    - `['foo','not_allowed','option not accepted by this command']`
    - `['cwd','invalid_value','absolute normalized path']`
    - `['workflow','missing','workflow ID']`
    - `['input','invalid_value','-']`
- `paired option parsing stays deterministic (AC4, Review Focus 3)`
  - 사례 1: `routing-status`에 `['--cwd','--input','-']`. `invalidOf`가 다음과 deepEqual
    - `['<unrecognized option>','not_allowed','option not accepted by this command']`
    - `['cwd','invalid_value','absolute normalized path']`
    - `['input','missing','-']`
  - 사례 2: `['--=x','v', ...유효 옵션]`. 정규식에 맞지 않으므로 `<unrecognized option>`이 나와야 합니다.
- `duplicate --workflow keeps the first valid value (Review Focus 4)`
  - 호출: `observe`에 `--workflow wf-1 --workflow ../x`
  - 단언: `[['workflow','invalid_value','specified once']]`, `json.workflowId==='wf-1'`
- `non-object stdin is invalid_request (AC5)`
  - 호출: `observe`에 유효한 옵션을 주고, stdin을 `'{'`, `'[]'`, `'1'`, `'null'`, `''`로 각각 바꿔 실행
  - 단언: `code===2`, `[['input','invalid_value','one JSON object on stdin']]`, `json.workflowId==='wf-1'`, `json.hostPlatform===null`
- `stdin read failure stays activation_unverified (AC6)`
  - 호출: `invokeRouting(['resume', ...유효 옵션], {input: new Error('boom')})`
  - 단언:
    - `code===1`, `json.decision==='hold'`
    - `json.reasons`가 `[{code:'activation_unverified', releaseCondition:'Verify the active configuration and installed markers.'}]`와 deepEqual
    - `json.workflowId==='wf-1'`
  - 같은 조건으로 `routing-status`를 `--workflow` 없이 실행하면 `json.workflowId===null`입니다.
- `bridge child check precedes option errors (AC7, Review Focus 1)`
  - 호출: `invokeRouting(['cancel','--cwd','rel'], {env:{ARC_BRIDGE_CHILD:'x'}})`
  - 단언:
    - `code===2`, `Object.hasOwn(json,'invalidFields')===false`, `reads===0`
    - 메시지가 기존 1682행 테스트가 단언하는 문구와 같음

**`role-dispatch-cleanup.test.mjs` 테스트**
- `cleanup without --workflow matches cleanup with it (AC2)`
  - 호출: 같은 seed와 입력으로 기본 options와 `['--cwd', f.cwd, '--input', '-']`를 각각 실행합니다. 각 실행 전에 같은 lease를 다시 seed합니다.
  - 단언: `code`, `decision`, `cleaned`, `skipped`가 deepEqual이고, `workflowId`는 각각 `'wf-1'`과 `null`입니다(`Object.hasOwn` 포함).
- `cleanup option errors (AC4)`
  - `--cwd rel` → `[['cwd','invalid_value','absolute normalized path']]`, exit 2
  - `--workflow ../x` → `[['workflow','invalid_value','workflow ID']]`
  - `--bogus v` → `[['bogus','not_allowed','option not accepted by this command']]`
- `cleanup JSON error keeps invalid_request without invalidFields (AC5)`
  - 호출: `runWorkflowCommand`를 직접 호출하고 `io.input='{'`
  - 단언: `code===2`, `codes===['invalid_request']`, `Object.hasOwn(json,'invalidFields')===false`

- [x] **Step 2: 실패 확인**

Run: `node --test tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs tests/node/role-dispatch-cleanup.test.mjs`

Expected:
- 새 테스트는 FAIL합니다. 대표적인 실패는 exit 1 대 2, `activation_unverified` 대 `invalid_request` 차이입니다.
- 기존 테스트는 PASS합니다.

- [x] **Step 3: `lib/runtime/command.mjs`의 `runWorkflowCommand` 구현**

- 위의 "구현 시 고정할 값"을 그대로 따릅니다.
- routing 분기 안의 키 검증과 명령 실행 코드(현재 70–101행)는 바꾸지 않습니다. 단, `workflowId` 대신 W를 씁니다.
- 69행의 `throw Error('Invalid routing input')`은 stdin 형식 거부로 바꿉니다.

- [x] **Step 4: 통과 확인**

Run: `node --test tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/runtime-cli.test.mjs tests/node/role-bridge-resume.test.mjs`

Expected:
- 모두 PASS합니다.
- `role-bridge-resume.test.mjs:294`는 키 오류이므로 exit 2가 그대로 유지되어야 합니다(AC7 회귀 확인).

BC2 처리: 옛 오분류를 단언하던 기존 테스트가 실패하면 새 계약에 맞게 고치고, 고친 파일과 행을 보고합니다. 그 테스트가 allowedPaths 밖에 있으면 고치지 말고 멈춘 뒤 보고합니다.

- [x] **Step 5: 생성물 재생성**

1. 생성 사본
   - `node scripts/update-runtime-assets.mjs`를 실행합니다.
   - 이어서 `node scripts/update-runtime-assets.mjs --check`를 실행하고 PASS를 확인합니다.
2. golden
   - `node tests/node/fixtures/installed-layout.mjs --diff`를 실행합니다.
   - 기대 결과는 `skills/arc/runtime/command.mjs` 항목만 바뀌는 것입니다(레이아웃 16개).
   - 다른 경로가 섞여 있으면 `--write`하지 말고 멈춘 뒤 원본 출력을 보고합니다.
   - 기대와 같으면 `--write`를 실행합니다.
3. MANIFEST
   - `node scripts/update-manifest.mjs`를 실행합니다.
   - 이어서 `npm run check:manifest`를 실행하고 PASS를 확인합니다.
   - MANIFEST diff는 `lib/runtime/command.mjs`와 `shared/skill/runtime/command.mjs` 두 줄이어야 합니다. 그 밖의 줄이 바뀌면 보고합니다.

- [x] **Step 6: task 검증**

Run:
- `node --test tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/runtime-cli.test.mjs tests/node/role-bridge-resume.test.mjs`
- `node --test --test-timeout=180000 tests/node/installed-layout-golden.test.mjs`
- `node scripts/update-runtime-assets.mjs --check`
- `npm run check:manifest`

Expected: 모두 PASS

- [x] **Step 7: Orchestrator 수락 후 커밋**

```
feat(runtime): routing 명령의 --workflow 선택화와 옵션 오류 invalid_request 보고
```

**수용 기준:** AC1–AC7. AC8 중 `update-runtime-assets --check`와 `check:manifest`도 포함합니다.

**수락 전 필수 검증**
- Implementer 보고에 다음을 포함합니다.
  - RED/GREEN 출력
  - golden `--diff` 원본 출력
  - MANIFEST diff 줄 목록
  - BC2 수정 목록(없으면 "없음")
- **Tester(mode: task)가 필수입니다.** 새 Codex bridge 세션으로 Step 6 명령을 다시 실행합니다.
  - 이유: 런타임 CLI 공통 경로와 오류 계약이 바뀌고, T2가 이 MANIFEST/golden 상태 위에 쌓이기 때문입니다.

**이 task의 변경을 고정하는 소비자**
- `MANIFEST.sha256` 158행과 270행
- `tests/node/fixtures/installed-layout-golden.json`의 `skills/arc/runtime/command.mjs` 16항목
- 생성 사본 `shared/skill/runtime/command.mjs`
- 세 routing 테스트 파일
- 무변경으로 회귀만 확인하는 소비자
  - `role-bridge-resume.test.mjs:294`
  - `runtime-cli.test.mjs`
  - `plan.test.mjs`. digest가 그대로임을 2026-12-03 실험으로 확인했습니다.
  - `lib/management/workflow.mjs`, `lib/tui/app.mjs`. 항상 `--workflow`를 넘깁니다.

---

### Task T2: 스킬 원본·운영 문서 정합 (문서·생성물)

**목표와 범위:** spec 4.6의 문구를 그대로 반영합니다. 4.7에서 `coordination-common.md`에 해당하는 MANIFEST 항목과 golden 항목을 다시 생성합니다.

**Files:**
- Modify: `shared/skill/references/coordination-common.md`
  - 94행: pin된 두 번째 문장("Every input is validated against an exact key set; …") 바로 뒤에 spec 4.6 인용문을 그대로 추가합니다.
  - 100행: "`routing-status` with `hostPlatform`, `executionEnvironment`." 뒤에 spec 4.6 원문을 그대로 추가합니다. 코드 표기 백틱도 원문대로 넣습니다.
- Modify: `docs/harness-operation.md`
  - 134행 끝에 문장을 추가합니다.
  - 431행의 명령 예시를 `cleanup-dispatches --cwd <worktree> --input -`로 바꾸고 문장을 추가합니다.
- Modify: `docs/harness-operation-ko.md`
  - 134행과 431행을 위와 같은 방식으로 바꿉니다. 문구는 spec 4.6의 한글 문구를 씁니다.
- Regenerate: `MANIFEST.sha256` 244행(`coordination-common.md`)
- Regenerate: `tests/node/fixtures/installed-layout-golden.json`의 `skills/arc/references/coordination-common.md` 16항목

**Implementer allowedPaths(worktree 기준 상대경로):**
`shared/skill/references/coordination-common.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`

**선행 task:** T1의 수락과 커밋을 확인한 뒤 시작합니다.
- 이유 1: 이 문서가 T1의 동작을 설명합니다.
- 이유 2: MANIFEST와 golden을 T1과 같이 수정하므로 직렬로 진행해야 합니다.

**Interfaces:** 코드 인터페이스는 없습니다. T1이 만든 CLI 계약(spec 4.1·4.3)을 문서로 설명합니다.

- [x] **Step 1: 실패 확인(문서 소비자 기준선)**

`coordination-common.md`만 편집한 상태에서 다음을 실행합니다.

Run: `npm run check:manifest`, `node --test --test-timeout=180000 tests/node/installed-layout-golden.test.mjs`

Expected: 둘 다 FAIL합니다. 원인은 `coordination-common.md` 해시 불일치입니다. 문서 task에서는 이 실패가 RED 단계입니다.

- [x] **Step 2: 문서 편집 완료**

spec 4.6의 여섯 위치를 모두 반영합니다. pin 문장 두 개는 바꾸지 않습니다.

- [x] **Step 3: 생성물 재생성**

1. golden
   - `node tests/node/fixtures/installed-layout.mjs --diff`를 실행합니다.
   - 기대 결과는 `skills/arc/references/coordination-common.md` 항목만 바뀌는 것입니다.
   - 다른 경로가 섞여 있으면 멈추고, 기대와 같으면 `--write`를 실행합니다.
2. MANIFEST
   - `node scripts/update-manifest.mjs`를 실행합니다.
   - MANIFEST diff는 `coordination-common.md` 한 줄이어야 합니다.

- [x] **Step 4: 통과 확인**

Run:
- `node --test tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/plan.test.mjs`
- `node --test --test-timeout=180000 tests/node/installed-layout-golden.test.mjs`
- `npm run check:manifest`
- `node scripts/update-runtime-assets.mjs --check`

Expected: 모두 PASS

추가 문구 확인:
`grep -n "Every input is validated against an exact key set; a missing or unknown key is denied with \`invalid_request\`." shared/skill/references/coordination-common.md`의 결과가 1건이어야 합니다.

- [x] **Step 5: Orchestrator 수락 후 커밋**

```
docs(references): routing 명령의 --workflow 선택과 옵션 오류 안내 반영
```

진행 기록(2026-12-03, Orchestrator 수락 판단): `harness-operation*.md` 431행의 기존 문장 "The workflow flag is required…"(한글판 "workflow 플래그는 필수이며…")은 새 동작과 모순되므로, spec 4.6 문장을 그 뒤에 덧붙이지 않고 그 자리에 넣었습니다. "workflow를 가리지 않고 정리한다"는 원래 의미는 새 문장에 남아 있습니다.

**수용 기준:** AC8 중 문서 일치(4.6)와 `check:manifest`, AC7 중 rule-pins 통과

**수락 전 필수 검증**
- Implementer 보고에 다음을 포함합니다.
  - 여섯 위치의 diff
  - golden `--diff` 원본 출력
  - MANIFEST diff 줄
  - Step 4 출력
- Task Tester는 두지 않습니다.
  - 이유: 문서와 생성물만 바뀌고 동작은 바뀌지 않습니다. 또 최종 Tester가 전체를 다시 확인합니다.
- Orchestrator가 Step 4 증거와 diff를 대조해서 수락합니다. 판단이 필요하면 Orchestrator가 Tester(mode: task)를 추가할 수 있습니다.

**이 task의 변경을 고정하는 소비자**
- `tests/node/fixtures/rule-pins.json`: pin 문장을 유지하므로 무변경입니다.
- `tests/node/instruction-language.test.mjs`: 무변경입니다. 추가하는 문장은 영어입니다.
- `MANIFEST.sha256` 244행
- installed-layout golden의 `coordination-common.md` 16항목
- `plan.test.mjs`: digest에 영향이 없음을 2026-12-03 실험으로 확인했습니다.
- 플랫폼별 `coordination.md`: 링크로 참조하므로 무변경입니다.
- `docs/harness-operation*.md`를 고정하는 테스트는 없습니다.

---

### Task T3: 런타임 해시 고정 테스트 갱신 (실행 중 개정 R2)

**목표와 범위:** spec 4.7의 R2 항목을 반영합니다. `tests/node/runtime-versions.test.mjs:11`의 `baselineHash`만 현재 런타임 해시로 바꿉니다.

**Files:**
- Modify: `tests/node/runtime-versions.test.mjs`(11행 한 줄)

**Implementer allowedPaths(worktree 기준 상대경로):** `tests/node/runtime-versions.test.mjs`

**선행 task:** T1, T2(둘 다 커밋 완료). 최종 Tester(mode: final) 첫 실행에서 나온 실패 3건을 해소하는 task입니다.

**고정할 값**
- 새 `baselineHash`는 `sha256:2df09f7c417ec517054df8047b0ca96383eed1f69a4ef286c6b287922a8267c8`입니다. 최종 Tester가 관찰한 실제 해시입니다.
- Implementer는 이 값을 테스트 자신의 계산 결과로 다시 확인합니다. 값이 다르면 바꾸지 말고 멈춘 뒤 보고합니다.
- `historicalRuntimeHash`, `previousRuntimeHash`, `'cooperative-9'`는 바꾸지 않습니다.

- [x] **Step 1: 실패 확인**

Run: `node --test tests/node/runtime-versions.test.mjs`

Expected: 다음 3건이 해시 불일치로 FAIL합니다.
- `lib/runtime/ freezes …`
- `shared/skill/runtime/ freezes …`
- `install-only inventory additions …`

- [x] **Step 2: 11행 수정**

- [x] **Step 3: 통과 확인**

Run: `node --test tests/node/runtime-versions.test.mjs`, `node scripts/update-manifest.mjs --check`

Expected: 모두 PASS. 이 테스트 파일은 `MANIFEST.sha256` 대상이 아닙니다.

- [x] **Step 4: Orchestrator 수락 후 커밋**

```
test(runtime): routing 옵션 변경에 맞춰 런타임 기준 해시 갱신
```

이 커밋에는 개정된 spec과 plan(R2)도 함께 들어갑니다.

**수용 기준:** AC8의 `npm test` 중 `runtime-versions` 부분

**수락 전 필수 검증:** Tester(mode: task)가 새 세션에서 Step 3 명령을 다시 실행합니다.

## 의존성과 준비 기록

| task | 선행 | 공유 자원 | 상태 |
|---|---|---|---|
| T1 | 없음 | `MANIFEST.sha256`, golden | plan 승인과 planning-document commit 뒤 ready |
| T2 | T1 수락·커밋 | `MANIFEST.sha256`, golden | T1 완료 전에는 held(생성물 공유, 설명할 동작이 T1에 있음) |
| T3 | T1·T2 커밋 | 없음 | R2 승인 뒤 ready |

- 처음 실행할 ready batch는 T1 하나입니다. 병렬 실행은 없습니다.
- 준비 확인: `node_modules/`와 `build/native/`가 현재 checkout에 있습니다(2026-12-03 확인). 추가 준비는 필요 없습니다.

## 커밋 경계

1. planning-document commit: spec과 이 plan을 plan 승인 뒤에 커밋합니다. 메시지는 `docs(plan): routing 명령 옵션 정확화 spec과 plan 추가`입니다.
2. T1 focused commit
3. T2 focused commit
4. T3 focused commit(개정된 spec·plan 포함)

각 task의 진행 기록은 그 task의 커밋에 함께 넣습니다.

## 최종 검증

**순서:** T1과 T2를 모두 수락하고 커밋한 뒤 진행합니다.
1. 최종 Tester(mode: final, Codex bridge, 새 세션)
2. Tester 결과 처리
3. 최종 Reviewer(Claude native)가 전체 변경을 한 번 검토

**최종 Tester가 실행할 명령(spec 7절)**
1. `node --test tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/runtime-cli.test.mjs tests/node/rule-pins.test.mjs`
2. `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`
3. `npm test`(`node tests/node/run-suites.mjs`). Tester는 이 suite에 다음 테스트가 포함되는지 확인합니다. 빠져 있으면 따로 실행합니다.
   - `installed-layout-golden`
   - `role-bridge-resume`
   - `instruction-language`
   - `plan`
4. 참고 확인(수용 기준 아님)
   - 명령: `echo '{"hostPlatform":"claude","executionEnvironment":"claude-cli"}' | node lib/runtime/cli.mjs routing-status --cwd "$PWD" --input -`
   - exit 1이 아니면 됩니다. 0이나 3은 통과입니다.

**task 간 파일 겹침:** `MANIFEST.sha256`과 golden은 T1과 T2가 모두 수정합니다. 최종 상태에서 `check:manifest`와 golden 테스트가 함께 통과해야 합니다.

**전체 회귀 실행**
- 전체 회귀 조건에 해당합니다. 런타임 CLI 공통 진입점이 바뀌고, AC8이 `npm test`를 요구하기 때문입니다.
- 기준선 캡처는 하지 않습니다.
- `npm test`에서 기존 실패가 나오면 Tester가 base(`ad4405f5`)에서도 재현되는지 분류합니다.

**최종 Reviewer**
- 시점: 모든 task를 수락하고 최종 Tester가 끝난 뒤, 전체 변경을 한 번 검토합니다.
- 중점
  - spec 4.4의 문자열과 순서
  - 비 routing 경로 무변경
  - catch 범위(실행 오류를 `invalid_request`로 숨기지 않는지)
  - 문서 문구가 spec 4.6과 일치하는지
- Reviewer 지적 처리
  - Implementer가 고치고 Reviewer가 다시 확인하는 순서로 진행합니다.
  - 수정은 해소될 때까지 커밋하지 않고 두었다가, follow-up commit 하나로 커밋합니다.

## 해소 기록 (Planner 열린 결정)

- **OD-1 (해소: spec 개정 R1):** `installed-layout-golden.json`이 바뀌는 두 파일을 각각 16항목씩 고정하고 있습니다. 그래서 spec 4.7과 5절에 이 파일을 추가했습니다. 이 개정은 plan 승인 요청에 함께 붙입니다.
- **OD-2 (해소: 무변경):** 저장소 사본에서 두 가지 변경을 각각 넣고 `plan.test.mjs`를 실행했습니다. 둘 다 71 pass였습니다(2026-12-03, Orchestrator). `renderingBaseline`은 바꾸지 않습니다.
  - `lib/runtime/command.mjs`와 생성 사본 변경
  - `coordination-common.md` 변경
- **R1 준비 (해소):** `node_modules/`와 `build/native/`가 있습니다.
- **A4 (해소):** golden 파일은 `MANIFEST.sha256` 대상이 아닙니다(grep 결과 0건).
