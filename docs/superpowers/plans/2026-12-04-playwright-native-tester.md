# Playwright 브라우저 검증의 native Tester 확장 구현 계획

> **에이전트 작업자용:** 필수 하위 스킬: superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans. 단계는 체크박스(`- [ ]`)로 추적한다. 실제 배정, 수용, 커밋은 ARC 규칙을 따른다.

**목표:** Claude와 Codex 호스트의 native Tester가 격리된 Playwright Chromium 서버로 localhost UI를 검증하게 한다. 서비스 보류 원인을 결과에 드러내고, live ①②③으로 Codex 호스트 경로를 마무리한다.

**구조:**
- 공유 계약은 `host-service.mjs`에 먼저 고정한다. 대상은 preflight 반환 형식, `persist`·launcher, `client`다.
- native 허용 판정은 `tool-access.mjs`에 둔다.
- 시작·정지·기록 디렉터리는 새 모듈 `native-host-service.mjs`에 모은다.
- terminal 경로 연결은 마지막 runtime task에서 한다.
- bridge 수명 관리와 lease 형식은 바꾸지 않는다.

**기술 스택:** Node ESM, `node:test`, Markdown 참조 문서, JSON fixture, macOS `sandbox-exec`, Playwright 1.65.x

**Spec:**
- 경로: `docs/superpowers/specs/2026-12-04-playwright-native-tester-design.md`
- SHA-256: `75ba103ee92691bed3b607c5292a02c861b971392ba283d0750a8f7567b747e1`
- 승인: 사용자 2026-12-04 "승인"
- 실행자는 spec과 plan을 함께 읽는다. 조건 문구, problem 값, 키 집합은 spec 원문을 그대로 쓴다.

**경로·깊이:** Architectural(A2), 위험 높음

**실행 대상:**
- 경로: `/Users/yunho/Desktop/project/arc`
- 브랜치: `feat/playwright-chromium-service` (PR #98에 추가)
- 시작 HEAD: `a1a0cd2021c1de5a26a6651f2e3b17870c4ef42f`
- 새 브랜치와 worktree는 만들지 않는다. 줄 번호는 이 HEAD 기준이다.

## 전역 제약

- 변경 파일은 spec 7장과 이 plan의 P-J3, P-J5, P-J6이 전부다. 벗어나야 하면 멈추고 Orchestrator에 보고한다.
- 런타임은 `lib/runtime/`만 편집한다. `shared/skill/runtime/`은 생성한다.
- 런타임 바이트를 바꾸는 task(T1–T5)는 같은 task에서 `tests/node/runtime-versions.test.mjs:11` `baselineHash`를 갱신한다.
- 다음은 바꾸지 않는다.
  - lease v4 형식, `validateLease` 키 집합
  - `role-dispatch-policy.mjs`의 reason 코드와 `RELEASE_CONDITIONS`
  - gate 값
  - `role-bridge-args.mjs`
  - bridge `record.json` 형식
  - `finishToolAccess`
  - Tester 프로필(J12)
  - Python 테스트 파일
- 새 reason 코드를 만들지 않는다(J13). 보류 상세는 `toolAccess.unavailable`에만 담는다(J4).
- 출력에 경로, 입력값, 비밀값, 버전 문자열을 넣지 않는다. 예외는 spec 6.3 `allow` 출력의 정해진 경로 4개, `hostServices[].endpoint`, `client`다.
- 새 영어 문장은 호스트 중립이다. 예외는 spec이 고정한 `NATIVE_CLIENT_CONDITION`이다.
- 실제 분 단위 수명을 기다리는 테스트를 만들지 않는다. 짧은 `maxLifetimeMs`나 주입한 io를 쓴다.
- top-level task 1개가 focused commit 1개다. 순서는 T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8이다. 앞 task를 수용하고 커밋한 뒤 다음 task를 시작한다. amend는 금지다.
- 역할은 Git 상태를 바꾸지 않는다. stage와 commit은 Orchestrator가 한다.
- push, PR 변경, 설치본 갱신, Configure는 이 plan 안에서도 각각 사용자 승인을 따로 받는다.
- 커밋 메시지 형식은 `type(scope): 한국어 설명`이다.

### 라우팅과 실행자

| 역할 | 경로 | 비고 |
|---|---|---|
| Implementer | Codex bridge (`gpt-6.2-sol`) | task마다 새로 배정한다. `allowedPaths`는 각 task의 "allowedPaths" 목록을 그대로 쓴다. 비어 있으면 안 되고 `.`, `.git`, `.claude`, `.codex`는 금지다. 겹치는 `allowedPaths`는 동시에 실행하지 않는다. |
| Tester | Codex bridge | task마다 새 Tester(`mode: task`), 마지막에 `mode: final` |
| Reviewer | Claude native | 최종 1회 |
| Orchestrator | Claude 호스트 | 호스트 전용 작업(H, HS, F1, L) |

### 명령당 제한

| 실행자 | 명령당 제한 | 근거 |
|---|---|---|
| Claude Code Bash | 600000ms | 확인된 기본 최대값 |
| Codex bridge | 숫자를 적지 않음 | 명령당 상한 미확인 |

- 명령이 제한으로 끊기면 통과로 보지 않고 `unverified`로 보고한다.
- `--test-timeout=300000`은 테스트 제한이다. 명령당 제한이 아니다.

### 호스트 전용 테스트 규칙

Codex bridge Tester의 sandbox에서는 다음이 막힐 수 있다.
- `ps` 표본: 선례 `REAL_PS_SKIP`
- 실제 `sandbox-exec`
- loopback connect
- `process.kill(-pgid)`

이런 테스트가 skip, EPERM, 판정 불가로 끝나면 다음 순서를 따른다.
1. Tester는 해당 테스트 이름과 출력을 `unverified (sandbox)`로 보고한다.
2. Orchestrator가 같은 descriptor를 호스트에서 실행한다(H-run).
3. H-run 출력을 Tester 판정에 붙인다.
4. H-run이 끝날 때까지 해당 task의 수용을 보류한다.

### 공통 절차 GEN (T1–T5, T7)

1. 런타임을 바꾼 task(T1–T5)는 `node --test tests/node/runtime-versions.test.mjs`를 실행한다. 실패 출력의 실제 해시로 `baselineHash` 값만 바꾼다. 다른 단언이 실패하면 멈춘다. T4는 같은 파일 `:24`의 모듈 목록도 함께 바꾼다(P-J3).
2. T1–T5는 `node scripts/update-runtime-assets.mjs`를 실행한다.
3. `node tests/node/fixtures/installed-layout.mjs --diff`를 실행한다.
   - 차이가 그 task의 변경 파일에서 나온 해시뿐이면 `node tests/node/fixtures/installed-layout.mjs --write`를 실행한다.
   - T4는 새 모듈 항목 2개(`lib/runtime/`, `shared/skill/runtime/`)의 추가도 허용한다.
   - 다른 차이가 있으면 멈추고 보고한다.
4. `node scripts/update-manifest.mjs`
5. `node scripts/update-runtime-assets.mjs --check`와 `node scripts/update-manifest.mjs --check`가 exit 0이어야 한다.
6. `tests/node/instruction-layout.test.mjs`가 이 task가 바꾼 런타임 파일의 보호 해시 때문에 실패하면, `tests/node/fixtures/instruction-contracts.json`에서 해당 파일 해시만 현재 SHA-256으로 바꾼다. 다른 원인이면 멈춘다.

### 공통 검사 묶음

**RT-CORE**

```text
node --test --test-timeout=300000
  tests/node/host-service.test.mjs tests/node/tool-access.test.mjs tests/node/tool-access-scratch.test.mjs
  tests/node/role-dispatch-policy.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/role-dispatch-cleanup.test.mjs
  tests/node/role-bridge-resume.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-bridge-observe-wait.test.mjs
  tests/node/role-bridge-support.test.mjs tests/node/role-observe.test.mjs tests/node/dispatch-lease-v2.test.mjs
  tests/node/role-supervisor-descendants.test.mjs tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs
  tests/node/host-gemini-grok.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-versions.test.mjs
  tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs
  tests/node/instruction-layout.test.mjs
```

T4부터는 끝에 `tests/node/native-host-service.test.mjs`를 더한다.

**RT-SERIAL**

```text
node --test --test-timeout=300000 --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs
```

**GEN-CHECK**

```text
node scripts/update-runtime-assets.mjs --check
node scripts/update-manifest.mjs --check
```

**CYCLE** (T4, T5)

세 명령을 각각 새 프로세스로 실행하고, 모두 exit 0이어야 한다.

```text
node --input-type=module -e "await import('./lib/runtime/native-host-service.mjs')"
node --input-type=module -e "await import('./lib/runtime/role-supervisor.mjs')"
node --input-type=module -e "await import('./lib/runtime/command.mjs')"
```

### requiredChecks

- 각 task의 "Tester 검사" 명령마다 descriptor를 하나씩 등록한다.
  - 형식: `{executable:<H0에서 기록한 node 또는 python3 절대 경로>, args:[...], cwd:'/Users/yunho/Desktop/project/arc', env:{}, outputs:[]}`
  - 줄바꿈은 문서 표기용이다. `args`에는 파일 경로를 펼쳐 넣는다.
- `allowedPaths`에는 이 plan과 spec을 넣지 않는다. plan 진행 기록은 Orchestrator가 갱신한다.

## Review Focus

| 순위 | 입력·상태 | 기대 동작 | 고정 테스트 |
|---|---|---|---|
| 1 | terminal `observe`나 `cancel` 뒤에 같은 dispatch로 `start-host-service`를 호출 | lock 안 상태 검사로 `deny`(`invalid_state`). 서버를 띄우지 않음 | T4 `start-host-service denies a terminal or already started dispatch` |
| 2 | `start-host-service`가 기록 디렉터리를 만든 뒤, 스냅샷을 쓰기 전에 실패 | 만든 scratch와 hostDir를 지우고 `record.json`에 `cleanup`을 남김. 재호출은 deny | T4 `start failure before the snapshot removes created directories` |
| 3 | 보류·거부 출력에 홈 경로나 Playwright 버전이 섞임 | `unavailable`, `invalidFields`, `reasons`에 `/`, userHome, `1.6` 문자열이 없음 | T1 `preflight reports one closed problem per unavailable service`, T4 `start-host-service output keys are exact for every decision` |
| 4 | 서비스 없이 실행된 일반 native Tester의 terminal event | 결과, lease, 디렉터리가 이전과 같음. `toolAccess` 키 없음 | T5 `native terminal event without services keeps the previous result` |
| 5 | bridge가 수명 인자 없이 launcher를 실행 | 수명 제한 없이 SIGTERM까지 동작. spawn 인자가 이전과 같음 | T2 `launcher without a lifetime argument runs until SIGTERM` |

## 파일 구조와 겹침

| 단위 | 책임 | task |
|---|---|---|
| `host-service.mjs` | preflight 상세, `persist`, launcher, `client`, `services.json` | T1, T2 |
| `tool-access.mjs` | preflight 전달, native 허용 판정, `NATIVE_CLIENT_CONDITION`, native scratch, 보호 경로 겹침 helper | T1, T3 |
| `role-routing.mjs` | prepare 보류 상세, native preflight, `classify` export, cleanup·autoCancel 주입 | T1, T3, T4, T5 |
| `role-supervisor.mjs` | preflight 호출부, 스냅샷·회수 공통 함수 | T1, T4 |
| `native-host-service.mjs` (신규) | `start-host-service` 처리, native 정지, 기록 디렉터리 | T4 |
| `command.mjs` | 명령 등록, 키 표, 출력 형태 | T4 |
| `role-bridge.mjs` | native event, cancel, resume의 정지 호출 | T5 |
| `role-dispatch-store.mjs` | `beforeCancel` | T5 |

- 겹치는 런타임 파일: `host-service.mjs`(T1, T2), `tool-access.mjs`(T1, T3), `role-routing.mjs`(T1, T3–T5), `role-supervisor.mjs`(T1, T4)
- 겹치는 테스트: `role-routing-dispatch.test.mjs`(T1, T3–T5), `role-bridge-run.test.mjs`(T2, T5, T6), `host-service.test.mjs`(T1, T2)
- 겹치는 생성물: `baselineHash`·복제본(T1–T5), golden·`MANIFEST.sha256`(T1–T5, T7)
- 모두 순차로 구현하고 최종 검증에서 다시 실행한다.

---

### H0 (Orchestrator, 호스트 전용): 승인 문서 커밋과 실행 준비

**선행:** 이 plan의 사용자 승인

- [x] **1:** workspace, 브랜치, HEAD(`a1a0cd20`)가 실행 대상과 같은지 확인한다. 변경이 spec 파일(untracked)과 이 plan뿐인지 확인한다. 다르면 멈춘다.
- [x] **2:** spec과 plan만 한 커밋으로 만든다: `docs(plan): Playwright native Tester 확장 설계와 계획`
- [x] **3:** `node`와 `python3`의 절대 경로를 기록하고 requiredChecks에 쓴다.
- [x] **4:** 전역 Playwright를 확인하고 출력을 기록한다. 없거나 버전이 다르면 HS와 L 단계를 보류한다. 설치는 사용자 승인으로만 한다.
  - `npm ls -g playwright --depth=0`: `playwright@1.65.x`
  - `ls ~/Library/Caches/ms-playwright`: `chromium_headless_shell-1255`
- [x] **5:** 시작 HEAD에서 Python 기준 결과를 모듈별로 측정하고 기준 실패의 이름과 원인을 기록한다. 선례상 기준 실패 후보는 `test_arc_policy`의 `.DS_Store`, `test_claude_payload`의 `yield` 2건이다.

  ```text
  python3 -B -m unittest tests.test_harness_contract tests.test_arc_policy tests.test_claude_payload tests.test_codex_models
  ```

- [ ] **6:** 설치본 runtime의 cooperative 워크플로에 승인과 T1–T8 계약을 등록한다. 설치본은 갱신하지 않는다.

**보류 조건:** 문서 해시나 승인 근거가 다르면 Implementer를 시작하지 않는다.

---

### T1: 서비스 preflight 보류 상세 (공유 계약 ①)

**목표·범위:** spec 6.2. bridge 경로의 AC2. native 경로는 T3에서 다룬다.

**선행:** H0

**allowedPaths:**
- `lib/runtime/host-service.mjs` (`:60-87`)
- `lib/runtime/tool-access.mjs` (`:209-211`, `:296-302`)
- `lib/runtime/role-routing.mjs` (`:453-455`)
- `lib/runtime/role-supervisor.mjs` (`:466-467`)
- `shared/skill/runtime/` 아래의 같은 이름 4개 파일(생성)
- `tests/node/host-service.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`
- `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/instruction-contracts.json`, `MANIFEST.sha256`

**변경 없음:**
- `role-dispatch-policy.mjs`
- `reason()`
- 보류 시 bridge `run-dispatch` 결과 형식: supervisor는 reason만 쓴다(P-J7).

**인터페이스 (Produces):**

```js
// host-service.mjs
export const PREFLIGHT_PROBLEMS = Object.freeze(['playwright_missing', 'playwright_version_mismatch',
  'sandbox_exec_missing', 'user_home_unverified', 'browser_missing', 'service_unmeasured']);
export async function hostServicePreflight({services, userHome, io = {}})
// -> null | {reason: 'permission_scope_unverified', unavailable: Array<{mechanism: `service.${id}`, problem}>}
// 서비스마다 첫 problem 1개를 요청 순서대로 담는다(P-J8).

// tool-access.mjs
export async function toolAccessPreflight(context, options)
// -> null | {reason: string, unavailable: Array<{mechanism, problem}>}
// 문자열을 반환하는 기존 검사는 {reason, unavailable: []}로 감싼다. 첫 실패에서 멈춘다.
```

**problem 판정 순서:**
- playwright 종류: `browser !== 'chromium'` → `service_unmeasured` → `playwright_missing` → `playwright_version_mismatch` → `sandbox_exec_missing` → `user_home_unverified` → `browser_missing`
- cdp: `CHROME_EXECUTABLE`가 없으면 `browser_missing`, 그다음 `sandbox_exec_missing`
- 알 수 없는 id: `service_unmeasured`

**단계:**

- [x] **1 (RED, host-service):** `host-service.test.mjs:34-100`의 문자열 `hold` 단언을 객체 단언으로 바꾼다. 새 테스트 `preflight reports one closed problem per unavailable service`를 추가한다. 표의 각 경우를 `assert.deepEqual(result, {reason:'permission_scope_unverified', unavailable:[{mechanism:'service.'+id, problem}]})`로 확인한다.
  - resolve가 `null`: `playwright_missing`
  - `{version:'1.66.0'}`: `playwright_version_mismatch`
  - `SANDBOX_EXEC` access 거부: `sandbox_exec_missing`
  - userHome `'relative'`: `user_home_unverified`
  - bundle 실행 파일 access 거부: `browser_missing`
  - cdp에서 Chrome 거부: `browser_missing`
  - cdp에서 sandbox 거부: `sandbox_exec_missing`
  - firefox, webkit, 알 수 없는 id: `service_unmeasured`
  - 실패한 서비스 2개: 항목 2개가 요청 순서대로 들어감
  - 모두 통과: `null`
  - 모든 결과의 `JSON.stringify`: userHome, `'/'`, `'1.6'`을 포함하지 않음
- [x] **2 (RED, tool-access):** `tool-access.test.mjs:116,145,150,156,180`의 `[]`는 `null`로, `['permission_scope_unverified']`는 `{reason:'permission_scope_unverified', unavailable:[]}`로 바꾼다. 새 테스트 `toolAccessPreflight passes host service details unchanged`를 추가한다. io로 서비스 실패를 주입하고 unavailable 항목이 그대로 오는지 확인한다.
- [x] **3 (RED, prepare):** `role-routing-dispatch.test.mjs`에 `bridge prepare-dispatch service hold reports toolAccess.unavailable`를 추가한다. Tester+chromium 요청이고 `context.userHome`은 빈 임시 디렉터리다. 확인 항목은 다음과 같다.
  - `decision === 'hold'`
  - `reasons`가 `[reason('permission_scope_unverified')]`와 deepEqual
  - `toolAccess.conditions`가 `[]`
  - `unavailable.length === 1`, mechanism이 `service.browser-playwright-chromium`
  - problem이 `PREFLIGHT_PROBLEMS`에 있고 `user_home_unverified`가 아님
  - `JSON.stringify(result.toolAccess)`에 `'/'`가 없음

  prepare가 `io: fs`를 쓰므로 problem 값은 호스트 상태에 따라 달라진다. 값 6종 고정은 단계 1에서 한다(P-J9).
- [x] **4:** `node --test tests/node/host-service.test.mjs tests/node/tool-access.test.mjs`와 RT-SERIAL을 실행한다. 새 단언이 FAIL인지 확인한다.
- [x] **5 (GREEN):** 인터페이스대로 구현한다.
  - `checkHostServices`는 반환값을 그대로 넘긴다.
  - `role-routing.mjs:453-455`: preflight가 실패하면 `result.reasons=[reason(p.reason)]`로 둔다. `p.unavailable.length`가 0보다 클 때만 `result.toolAccess={conditions:[], unavailable:p.unavailable}`를 둔다. 성공하면 지금처럼 `{conditions}`다.
  - `role-supervisor.mjs:466-467`은 `if (preflight) throw fail(preflight.reason, 'Tool access preflight failed')`로 바꾼다.
- [x] **6:** GEN 1–6
- [x] **7:** Implementer가 Tester 검사를 먼저 실행해 PASS를 확인한다.
- [x] **8:** fresh Tester(`mode: task`)가 AC2(bridge)를 판정한다.
- [x] **9:** Orchestrator가 수용하고 커밋한다: `feat(runtime): 서비스 preflight 보류 상세 반환`

**수용 기준:**
- AC2(bridge): `reasons`, `decision`, exit code, lease 형식이 이전과 같다.
- 성공한 prepare의 `toolAccess`는 `{conditions}` 그대로다.
- GEN-CHECK가 통과한다.

**Tester 검사:** RT-CORE, RT-SERIAL, GEN-CHECK

**관련 테스트와 이유:**
- `host-service`, `tool-access`, `routing-dispatch`: 직접 증거다.
- `role-bridge-run`, `gemini`/`grok` bridge, `host-gemini-grok`: supervisor preflight 호출부의 소비자다.
- 생성물 테스트 4개: 복제본과 해시를 확인한다.

**고정 소비자:**
- 직접 고정: `host-service.test.mjs:40,41,53,58,77`, `tool-access.test.mjs:116-180`, `baselineHash`, golden, MANIFEST
- `toolAccessPreflight`의 런타임 호출부는 `role-routing.mjs:453`과 `role-supervisor.mjs:466` 두 곳이다(grep 근거).

**보류 조건:**
- 기존 허용 요청이 보류되면 수용하지 않는다.
- reason 코드가 바뀌면 수용하지 않는다.
- 보류 결과에 경로나 버전이 나타나면 수용하지 않는다.

---

### T2: 서비스 분리 실행, launcher 수명, `client` (공유 계약 ②)

**목표·범위:** spec 6.4, 6.5. AC4(단위), AC5, AC7.

**선행:** T1 수용·커밋. 같은 파일을 쓰기 때문이다.

**allowedPaths:**
- `lib/runtime/host-service.mjs` (`:20-35`, `:160-197`, `:199-285`)
- `shared/skill/runtime/host-service.mjs`(생성)
- `tests/node/host-service.test.mjs`, `tests/node/role-bridge-run.test.mjs`
- `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/instruction-contracts.json`, `MANIFEST.sha256`

**변경 없음:**
- `role-supervisor.mjs`: `:567`이 이미 `{id, started, endpoint, cleanup}`만 기록한다.
- bridge spawn 인자(P-J10)
- cdp 시작 경로

**인터페이스 (Produces):**

```js
export async function startHostService({id, dispatchId, userHome, timeoutMs = PROBE_TIMEOUT_MS, onSpawn, persist = null, io = {}})
// persist: null | {maxLifetimeMs: positive safe integer}. cdp와 함께 쓰면 mkdir·spawn 전에 startFailed()
// playwright 반환: {id, started:true, endpoint:{wsEndpoint, version}, client:{packageJson: path.join(root, name, 'package.json'), name}, stop}
// cdp 반환: 변경 없음
// persist가 있으면 spawn 인자 끝에 String(persist.maxLifetimeMs)를 붙인다. null이면 인자가 이전과 같다.
export async function writeServicesFile(scratch, records)
// {[id]: record.client ? {...record.endpoint, client: record.client} : record.endpoint}
```

**endpoint를 받은 뒤 `persist`가 있을 때 할 일 (순서 고정):**
1. `waitForPlaywrightEndpoint`가 settle할 때 자기 리스너와 타이머를 해제한다(이 동작을 보장).
2. `child.stdout.destroy()`
3. `child.off('exit', markExited)`, `child.off('error', markExited)`
4. `child.unref()`

**launcher 소스 계약:**
- 인자: `const [root, name, browser, dir, lifetime = "0"] = process.argv.slice(2)`
- browser 검사 뒤, `launchServer` 전에 `/^\d{1,10}$/`를 검사한다. 맞지 않으면 `process.exit(2)`.
- endpoint를 쓰기 전에 `process.stdout.on("error", () => {})`를 등록한다. 첫 줄 뒤에는 stdout에 쓰지 않는다.
- `Number(lifetime) > 0`이면 unref하지 않은 `setTimeout(close, ms)`를 건다.
- `close`에는 재진입 방지 플래그를 둔다. SIGTERM과 SIGINT도 `close`를 부른다.
- 기존 import 제한(`:456` 테스트: node builtin과 전역 패키지만)을 유지한다.

**단계:**

- [x] **1 (RED, host-service 가짜 spawn):** 새 테스트를 추가한다.
  - `persist detaches the playwright child after the endpoint`: 다음을 단언한다.
    - `stdout.destroy` 1회 호출
    - `unref` 1회 호출
    - `child.listenerCount('exit') === 0`, `child.listenerCount('error') === 0`
    - spawn 인자 마지막이 `'1200000'`(`persist:{maxLifetimeMs:1200000}`)
  - `without persist the playwright spawn arguments and listeners are unchanged`: `:348`의 인자 배열과 같고 `unref`를 호출하지 않는다.
  - `persist is refused for cdp without spawning`: spawn 호출 0회, reject.
  - `playwright start returns the client package path and name`: `client`가 `{packageJson: path.join(root,'playwright','package.json'), name:'playwright'}`와 deepEqual.
  - `services file adds client only to playwright entries`: cdp 항목은 `{port,url}` 그대로다. chromium 항목은 `{wsEndpoint, version, client}`다.
- [x] **2 (RED, launcher 실제 node 실행):** `host-service.test.mjs`에 테스트를 추가한다.
  - 준비: 임시 root에 가짜 `playwright/package.json`(`version:'1.65.2'`)과 `index.js`를 만든다. `index.js`의 `chromium.launchServer`는 `{wsEndpoint(){return 'ws://127.0.0.1:1/x'}, close}`를 반환한다. `close`는 환경 변수로 받은 파일에 `c`를 덧붙이고 200ms 기다린다.
  - 실행: `PLAYWRIGHT_LAUNCHER_SOURCE`를 임시 파일로 쓰고 `process.execPath`로 실행한다.
  - 테스트 목록:
    - `launcher exits 0 after maxLifetimeMs`: 인자 `200`. 5초 안에 exit 0이고 close 파일 내용이 `'c'`다.
    - `launcher rejects a malformed lifetime with exit 2`: `'-1'`, `'1.5'`, `'12345678901'`, `'abc'` 각각 exit 2이고 close 파일이 없다.
    - `launcher survives a closed stdout pipe`: 첫 줄을 읽고 stdout을 destroy한다. 300ms 뒤 `exitCode === null`이다. SIGTERM 뒤 exit 0이다.
    - `launcher closes once when the timer and a signal overlap`: 인자 `100`이고 120ms에 SIGTERM을 보낸다. close 파일이 `'c'`이고 exit 0이다.
    - `launcher without a lifetime argument runs until SIGTERM`: 500ms 뒤 살아 있고, SIGTERM 뒤 exit 0이다.
- [x] **3 (RED, bridge 불변):** `role-bridge-run.test.mjs`의 기존 chromium 케이스(`:1268` 부근 `startHostService` 래퍼)에 `bridge chromium services.json carries client while record.json hostServices keep their keys`를 추가한다. 단언은 두 가지다.
  - `services.json` 항목에 `client`가 있다.
  - `record.json`의 `toolAccess.hostServices[0]` 키가 정확히 `['cleanup','endpoint','id','started']`다.
- [x] **4:** `node --test tests/node/host-service.test.mjs`와 RT-SERIAL에서 새 테스트가 FAIL인지 확인한다.
- [x] **5 (GREEN):** 인터페이스와 launcher 계약대로 구현한다.
- [x] **6:** GEN 1–6
- [x] **7:** Implementer가 Tester 검사를 먼저 실행해 PASS를 확인한다.
- [x] **8:** fresh Tester(`mode: task`)가 AC4(단위), AC5, AC7을 판정한다.
- [x] **9 (HS, Orchestrator 호스트 전용, 필수):** 실제 chromium으로 분리 실행을 확인한다. scratchpad 스크립트로 한다.
  1. 프로세스 A가 임시 `dispatchId`의 `hostDirFor(id)`를 `0700`으로 만든다.
  2. A가 `startHostService({id:'browser-playwright-chromium', dispatchId, userHome: os.homedir(), persist:{maxLifetimeMs:120000}, onSpawn: pid => 기록})`을 호출한다. endpoint, client, pid를 출력하고 종료한다.
  3. 프로세스 B가 `createRequire(client.packageJson)(client.name).chromium.connect(wsEndpoint)`를 호출한다. `browser.version()`을 얻고 `about:blank`를 연 뒤 닫는다.
  4. `kill -TERM -<pgid>`로 정리한다.
  5. `pgrep -f chrome-headless-shell`이 0건인지 확인하고 hostDir를 지운다.

  증거로 다음을 plan 진행 기록에 남긴다: A의 exit 0, B의 connect 성공과 버전, A가 종료된 뒤 B까지의 간격, 잔여 프로세스 0.
- [x] **10:** Orchestrator가 수용하고 커밋한다: `feat(runtime): Playwright 서비스 분리 실행과 client 기록`

**수용 기준:**
- AC4(단위 + HS), AC5, AC7이 충족된다.
- `persist` 없는 경로의 spawn 인자와 결과가 이전과 같다.

**Tester 검사:** RT-CORE, RT-SERIAL, GEN-CHECK

**관련 테스트와 이유:**
- `host-service`: 계약과 launcher를 직접 확인한다.
- `role-bridge-run`: bridge 불변과 `services.json` `client`를 확인한다.
- 나머지: `host-service.mjs`의 import 소비자와 생성물이다.

**고정 소비자:**
- `host-service.test.mjs:337-352`(spawn 인자, 불변), `:456`(launcher import 제한)
- `role-bridge-run.test.mjs:1268`
- `baselineHash`, golden, MANIFEST

**보류 조건:**
- HS가 실패하면 수용하지 않는다(EPIPE나 SIGHUP으로 종료, connect 실패, 잔여 프로세스). Orchestrator에 보고한다.
- 전역 Playwright가 없으면 HS를 보류하고 사용자 승인을 기다린다.

---

### T3: native prepare의 chromium 서비스 허용

**목표·범위:** spec 6.1과 native preflight(6.2). AC1, AC2(native).

**선행:** T1 수용·커밋. `toolAccessPreflight` 반환 형식을 쓴다.

**allowedPaths:**
- `lib/runtime/tool-access.mjs` (`:281-302`, `:317-327`)
- `lib/runtime/role-routing.mjs` (`:447-455`)
- `shared/skill/runtime/` 아래의 같은 이름 2개 파일(생성)
- `tests/node/tool-access.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`
- `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/instruction-contracts.json`, `MANIFEST.sha256`

**변경 없음:**
- gate 값과 adapter `conditions`
- `effectiveGrants`
- lease 형식(`toolAccess` 정규화 값을 기존 `:509`에서 그대로 기록)

**인터페이스 (Produces):**

```js
// tool-access.mjs
export const NATIVE_CLIENT_CONDITION = 'only the browser process is isolated; the native Tester client runs outside any ARC sandbox (Claude: host Bash; Codex: each browser command needs escalation approval, otherwise report an environment constraint (host only))';
export const NATIVE_HOST_SERVICE_ACCESS = deepFreeze({network: null, domains: [], unixSockets: [], paths: [], services: ['browser-playwright-chromium'], envPresets: []});
export const nativeScratchFor = dispatchId => `/private/tmp/arc-native-${dispatchId.replaceAll('-', '').slice(0, 8)}`;
export function protectedWriteOverlap(forbidden, directory)   // -> boolean. buildToolContext :324와 같은 양방향 containsPath
export function toolAccessReasons({platform, role, route, toolAccess, policy})
// native: 정규화 값이 NATIVE_HOST_SERVICE_ACCESS와 isDeepStrictEqual이 아니면 {reasons:['permission_scope_unverified'], conditions:[]}
//   같으면 mechanism ['service.browser-playwright-chromium']만 기존 gate 규칙으로 평가하고, 끝에 {mechanism:'route.native', condition: NATIVE_CLIENT_CONDITION}을 붙인다.
export async function toolAccessPreflight(context, options)
// context.route === 'native'이면 checkHostServices만 실행한다.
```

**단계:**

- [x] **1 (RED, tool-access):** 다음 테스트를 추가한다.
  - `native toolAccessReasons allows only the exact chromium request`
    - claude와 codex: conditions가 `[{mechanism:'service.browser-playwright-chromium', condition: TOOL_ACCESS_CONDITIONS['service.browser-playwright-chromium'][platform]}, {mechanism:'route.native', condition: NATIVE_CLIENT_CONDITION}]`와 deepEqual
    - grok와 gemini: `permission_scope_unverified`
  - `native toolAccessReasons rejects every other request`: 아래 각 경우가 `permission_scope_unverified`다. 유효하지 않은 값은 지금처럼 `invalid_request`다.
    - `network:'loopback'` + chromium
    - services `[]`
    - chromium + `envPresets:['ci']`
    - `browser-cdp`
    - `browser-playwright-firefox`
    - chromium + cdp
    - `network:'domains'`
  - `native toolAccessPreflight runs only checkHostServices`: `codexUserProfileConflict`나 `claudeAllowWriteDirsExist`가 실패할 context라도 서비스 io가 통과하면 `null`이다.
  - `nativeScratchFor and protectedWriteOverlap`
    - `nativeScratchFor('12345678-abcd-…')`가 `/private/tmp/arc-native-12345678`
    - 겹침은 양방향으로 true
    - `buildToolContext`의 기존 예외는 그대로 유지
- [x] **2 (RED, prepare):** `role-routing-dispatch.test.mjs`에 다음 테스트를 추가한다.
  - `native prepare-dispatch allows exactly the chromium service request`
    - Tester의 route가 native인 구성
    - `decision:'allow'`, `result.toolAccess.conditions`의 끝이 `route.native`
    - lease의 `toolAccess`가 정규화 값과 같음
    - preflight 환경은 이 파일의 기존 bridge chromium 허용 케이스와 같은 방식으로 구성한다. 그런 방식이 없으면 멈추고 보고한다.
  - `native prepare-dispatch rejects other toolAccess`: 위 표의 대표 3건
  - `native prepare-dispatch service hold reports toolAccess.unavailable`: T1 단계 3과 같은 단언을 native 구성에서 한다(AC2 native).
- [x] **3:** FAIL을 확인한다.
- [x] **4 (GREEN):** 인터페이스대로 구현한다. `role-routing.mjs`는 다음과 같이 바꾼다.
  - `grants = route === 'native' ? toolAccess : effectiveGrants(...)`
  - `toolAccessPreflight({platform, role, route, grants, …})`
  - `buildToolContext`는 `protectedWriteOverlap`을 쓰도록 리팩터링하고 동작은 같게 둔다.
- [x] **5:** GEN 1–6
- [x] **6:** Implementer가 Tester 검사를 먼저 실행해 PASS를 확인한다.
- [x] **7:** fresh Tester(`mode: task`)가 AC1, AC2(native)를 판정한다.
- [x] **8:** Orchestrator가 수용하고 커밋한다: `feat(runtime): native Tester의 chromium 서비스 요청 허용`

**수용 기준:**
- AC1과 AC2(native)가 충족된다.
- bridge의 `toolAccessReasons` 결과가 이전과 같다.

**Tester 검사:** RT-CORE, RT-SERIAL, GEN-CHECK

**관련 테스트와 이유:**
- `tool-access`, `routing-dispatch`: 직접 증거다.
- `tool-access-scratch`: `buildToolContext` 리팩터링을 확인한다.
- bridge·플랫폼 테스트: `toolAccessReasons`의 bridge 불변을 확인한다.

**고정 소비자:**
- `tool-access.test.mjs`의 native `permission_scope_unverified` 기존 단언(있으면 새 계약으로 교체)
- `baselineHash`, golden, MANIFEST

**보류 조건:**
- 정확한 요청 밖의 native 요청이 허용되면 수용하지 않는다.
- bridge conditions가 바뀌면 수용하지 않는다.

---

### T4: `start-host-service` 명령과 native 정지 함수

**목표·범위:** spec 6.3, 6.6 함수부, 6.4 수명 값. AC3, AC6(함수 순서·멱등·warning).

**선행:** T2, T3 수용·커밋. `persist`, `client`, `NATIVE_CLIENT_CONDITION`, `nativeScratchFor`, `protectedWriteOverlap`을 쓴다.

**allowedPaths:**
- `lib/runtime/native-host-service.mjs`(신규)
- `lib/runtime/role-supervisor.mjs` (`:280-414`)
- `lib/runtime/role-routing.mjs` (`:258` `classify` export만)
- `lib/runtime/command.mjs` (`:46-78`, `:85-150`)
- `lib/runtime/bootstrap.mjs` (`:11`)
- `lib/installer/runtime-assets.mjs` (`:23` 뒤 한 줄)
- `shared/skill/runtime/` 아래의 같은 이름 5개 파일(생성)
- `tests/node/native-host-service.test.mjs`(신규), `tests/node/role-routing-dispatch.test.mjs` (`:1263` 루프), `tests/node/runtime-assets.test.mjs` (`:12-13`), `tests/node/runtime-versions.test.mjs` (`:11`, `:24`)
- `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/instruction-contracts.json`, `MANIFEST.sha256`

**변경 없음:**
- `lib/installer/manifest.mjs`(P-J4)
- bridge의 `reapRecordedHostServices` 서명과 반환(`'ok'|'warning'`)
- `role-bridge.mjs:131`

**인터페이스 (Consumes):** T2의 `startHostService({…, persist})`와 `client`. T3의 `NATIVE_CLIENT_CONDITION`, `nativeScratchFor`, `protectedWriteOverlap`, `toolAccessReasons`.

**인터페이스 (Produces):**

```js
// role-supervisor.mjs
export function writeHostServicesSnapshot(artifactDir, snapshot)          // 기존 함수를 export
export async function reapHostServicesAt({artifactDir, lease, scratch, scratchParent, anchorHome, graceMs})
// -> {cleanup: 'ok'|'warning', evidence: {copied, skipped, truncated} | null}
// :364-413 본체. evidence는 collectEvidence 결과이고, 수집 전에 끝나면 null이다.
export async function reapRecordedHostServices(artifactDir, lease, {anchorHome, graceMs})
// 서명·반환 불변. adapter scratchRoot/scratchParent를 계산해 reapHostServicesAt(...).cleanup을 반환한다.

// role-routing.mjs
export {classify as classifyRoutingError};

// native-host-service.mjs
export const NATIVE_RECORD_ROOT = 'arc-role-dispatch-native';
export const nativeRecordDirectory = (anchorHome, dispatchId) => path.join(anchorHome, NATIVE_RECORD_ROOT, dispatchId);
export const START_HOST_SERVICE_KEYS = Object.freeze(['workflowId','decision','hostPlatform','executionEnvironment','dispatchId',
  'hostServices','servicesFile','scratch','evidenceDir','artifactDir','maxLifetimeMs','toolAccess','reasons']);
export function shapeStartHostServiceResult(base)
// 정확히 START_HOST_SERVICE_KEYS를 가진 결과를 만든다. invalidFields는 deny일 때만, cleanup은 4–8단계 실패일 때만 남긴다.
// 나머지 키(message 등)는 버린다. 기본값: hostServices [], 경로 4개와 maxLifetimeMs null, toolAccess {conditions:[], unavailable:[]}.
export async function startNativeHostServices({context, dispatchId, now = Date.now(), policy = DEFAULT_POLICY, io = {}})
// io 주입: preflight, start(startHostService), createScratch, processStartTime, uid
export async function stopNativeHostServices(anchorHome, lease, {graceMs = DEFAULT_POLICY.cancelGraceMs, io = {}} = {})
// -> null | {hostServices:[{id, started, cleanup}], evidence, artifactDir, hostServiceRecovery?:'warning'}
// io.reap 기본값은 reapHostServicesAt. record.json은 반환값의 hostServices 각 항목에 endpoint를 더해 'wx' 0600으로 쓴다.
```

**`start-host-service` 판정 표** (spec 6.3, lock 안에서 순서대로):

| 조건 | 결과 |
|---|---|
| `dispatchId` 형식 오류 | deny, `{field:'dispatchId', problem:'invalid_value', expected:'dispatch ID'}` |
| lease 없음, 또는 workflow나 host 불일치 | deny, `{field:'dispatchId', problem:'not_matched', expected:'dispatch of this workflow and host'}` |
| route가 native가 아님, 상태가 reserved·running이 아님, services가 `['browser-playwright-chromium']`이 아님, 기록 디렉터리 존재 | deny, `{field:'dispatchId', problem:'invalid_state', expected:'native dispatch with requested host services and no started services'}` |
| preflight 실패 | hold, `permission_scope_unverified`, `toolAccess.unavailable` |
| scratch나 hostDir가 보호 경로와 겹침 | hold, `permission_scope_unverified`, unavailable `[]` |
| 기록 디렉터리 생성 실패, 잠금·anchor 오류 | hold, `classifyRoutingError(error)` |
| 4–8단계 실패 | hold, `execution_failed`, `cleanup` |
| 성공 | allow (spec 6.3 값) |

- `maxLifetimeMs = lease.timeoutMinutes * 60000`
- allow의 `toolAccess.conditions`는 `toolAccessReasons({platform: lease.targetPlatform, role: lease.role, route:'native', toolAccess: lease.toolAccess, policy}).conditions`이고, `unavailable`은 `[]`이다.
- 스냅샷 쓰기 전(4–5단계)에 실패하면 만든 디렉터리만 identity를 대조해 지운다. 그 뒤 `record.json`을 `{hostServices:[], evidence:null, artifactDir, hostServiceRecovery?}` 형식으로 쓴다(P-J11).
- 6단계 이후 실패는 `stopNativeHostServices`로 정리한다.
- exit code: allow 0, deny 2, hold 3, 예외 1(기존 규칙)

**command.mjs 변경:**
- `:85` 배열에 `'start-host-service'`를 추가한다.
- `:114` 표에 `'start-host-service':[['hostPlatform','executionEnvironment','dispatchId'],[]]`를 추가한다.
- `:137-142` 분기에서 `startNativeHostServices`를 호출한다.
- 이 명령의 모든 출력 경로는 `shapeStartHostServiceResult`를 거친다(P-J12). 대상: `:75-78` 옵션 deny, `:88` bridge child deny, `:127-135` 키 deny, `:147-149` 예외.

**단계:**

- [x] **1 (RED, 정지 함수):** `tests/node/native-host-service.test.mjs`를 만들고 다음 테스트를 추가한다. io로 호출 순서를 기록한다.
  - `stop runs reap, collect, remove, record.json in order`: 순서 배열과 `record.json` 내용이 반환값에 endpoint를 더한 것과 같다.
  - `stop returns null without a record directory or with record.json`
  - `stop warning still writes record.json with hostServiceRecovery`
  - `stop reaps a real detached group`: 실제 `sleep` 그룹과 `processStartTime`을 쓴다. `{skip: psAvailable() ? false : REAL_PS_SKIP}` 패턴이며 호스트 전용 후보다.
- [x] **2 (RED, 명령):** 같은 파일에 다음 테스트를 추가한다. anchor home·lease fixture는 `role-dispatch-cleanup.test.mjs`의 기존 방식을 재사용한다. `runWorkflowCommand`에 `io.input`, `io.output`, `io.env`를 준다.
  - `start-host-service accepts exactly hostPlatform, executionEnvironment and dispatchId`: 누락 키와 추가 키는 deny이고 출력 키 집합이 정확하다.
  - `start-host-service denies every precondition failure`: 판정 표의 deny 행마다 1건
  - `start-host-service denies a terminal or already started dispatch`: 성공 뒤 재호출, cancelled lease
  - `start-host-service allow writes the native record, scratch, evidence and services.json`
    - 출력 키 13개, `servicesFile === nativeScratchFor(id)+'/services.json'`, `evidenceDir`
    - `artifactDir === nativeRecordDirectory(anchorHome,id)`, `maxLifetimeMs === timeoutMinutes*60000`
    - `hostServices[0]`의 키가 `id`, `endpoint`, `client`
    - `services.json`에 `client`
    - 디렉터리 모드 `0700`
    - lease `updatedAt` 갱신, 상태 불변
    - io start에 `persist:{maxLifetimeMs}`가 전달됨
  - `start-host-service preflight hold lists unavailable without paths`
  - `start failure before the snapshot removes created directories`: `cleanup:'ok'`이고 재호출은 deny다.
  - `start failure after spawn stops through stopNativeHostServices`: `execution_failed`, `cleanup`
  - `start-host-service reports host_sandbox_blocked when the anchor home is not writable`: `{skip: process.getuid?.() === 0}`
  - `start-host-service output keys are exact for every decision`: allow, deny, hold, bridge child, 옵션 오류, 예외 경로를 모두 `Object.keys(...).sort()`로 비교한다. deny에만 `invalidFields`, 실패에만 `cleanup`이 있다. 모든 비허용 출력의 JSON에 userHome이 없다.
- [x] **3 (RED, 기존 테스트):** 세 곳을 고친다. 아직 GREEN 전이므로 FAIL이 나야 한다.
  - `role-routing-dispatch.test.mjs:1263` 루프에 `'start-host-service'`를 추가한다(`ARC_BRIDGE_CHILD` 거부).
  - `runtime-assets.test.mjs:12-13` 목록에 `lib/runtime/native-host-service.mjs`를 알파벳 순서로 넣는다.
  - `runtime-versions.test.mjs:24`에 `'native-host-service.mjs'`를 넣는다(P-J3, `bootstrap.mjs:11`과 같은 위치).
- [x] **4:** RT-CORE(+ `native-host-service`)와 RT-SERIAL에서 FAIL을 확인한다.
- [x] **5 (GREEN):** supervisor 공통 함수를 분리한다. bridge 테스트는 그대로 PASS해야 한다.
- [x] **6 (GREEN):** 모듈, 명령, `RUNTIME_MODULE_PATHS`, `COOPERATIVE_RUNTIME_MODULES`를 구현한다(`bootstrap.mjs:11` 끝에 `'native-host-service.mjs'`).
- [x] **7:** CYCLE을 실행한다. 세 명령이 모두 exit 0이어야 한다. native 모듈은 `role-routing`과 `role-supervisor`를 import한다. 이 import는 함수 안에서만 써야 한다(P-J13).
- [x] **8:** GEN 1–6. golden 차이는 바뀐 파일 해시와 새 모듈 항목뿐이어야 한다.
- [x] **9:** Implementer가 Tester 검사를 먼저 실행해 PASS를 확인한다.
- [x] **10:** fresh Tester(`mode: task`)가 AC3, AC6(함수부)을 판정한다. 호스트 전용 후보(`stop reaps a real detached group`)는 H-run 규칙을 따른다.
- [x] **11:** Orchestrator가 수용하고 커밋한다: `feat(runtime): start-host-service 명령과 native 서비스 정지 추가`

**수용 기준:**
- AC3(단위). Codex 승격 문서 부분은 T7에서 다룬다.
- AC6 함수 순서, `record.json` 멱등, warning 기록이 충족된다.
- bridge 회수 테스트가 불변이다.
- CYCLE과 GEN-CHECK가 통과한다.

**Tester 검사:** RT-CORE(+ `tests/node/native-host-service.test.mjs`), RT-SERIAL, GEN-CHECK, CYCLE

**관련 테스트와 이유:**
- `native-host-service`: 새 계약을 확인한다.
- `role-bridge-run`, `role-supervisor-descendants`, `role-bridge-resume`: 공통 회수 분리 뒤 bridge 불변을 확인한다.
- `runtime-cli`, `routing-dispatch`: 명령 진입부를 확인한다.
- `runtime-versions`, `runtime-assets`, golden, `manifest`: 새 모듈 배포를 확인한다.

**고정 소비자:**
- `runtime-assets.test.mjs:12-13`, `runtime-versions.test.mjs:11,24`, `bootstrap.mjs:11`
- golden, `MANIFEST.sha256`
- `role-routing-dispatch.test.mjs:1263`
- `role-bridge.mjs:131`(서명 불변)

**보류 조건:**
- bridge 회수 결과가 바뀌면 수용하지 않는다.
- 출력 키가 spec과 다르면 수용하지 않는다.
- 재호출이 허용되면 수용하지 않는다.
- CYCLE이 실패하면 수용하지 않는다.
- fixture로 anchor home을 만들 수 없으면 멈추고 보고한다.

---

### T5: native terminal 경로의 서비스 회수 연결

**목표·범위:** spec 6.6 호출 지점과 observe 결과. AC6(네 경로 + P-J5).

**선행:** T4 수용·커밋

**allowedPaths:**
- `lib/runtime/role-bridge.mjs` (`:193-211`, `:275`, `:342-346`)
- `lib/runtime/role-routing.mjs` (`:306-320`, `:464`)
- `lib/runtime/role-dispatch-store.mjs` (`:143-161`)
- `shared/skill/runtime/` 아래의 같은 이름 3개 파일(생성)
- `tests/node/role-dispatch-cleanup.test.mjs`, `tests/node/role-dispatch-store.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`
- `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/instruction-contracts.json`, `MANIFEST.sha256`

**변경 없음:**
- `validateLease`, lease 키
- `cleanupEligibleLease`
- `pruneTerminalLeases`: 기록 디렉터리를 지우지 않는다.
- `cancel` 결과 형식(P-J14)

**인터페이스:**

```js
// role-dispatch-store.mjs
export async function autoCancelStaleReserved(codexHome, {now, staleMs, runtimePlatforms, beforeCancel = null})
// 각 stale lease에 대해 terminal을 쓰기 직전에 await beforeCancel?.(lease)를 호출한다.
// 반환값은 무시하고, 예외가 나도 cancelled로 기록한다. store는 native 모듈을 import하지 않는다.
```

호출 지점. 모두 lock 안에서, terminal `writeLease` 직전에 `stopNativeHostServices(anchorHome, lease, {graceMs: policy.cancelGraceMs})`를 호출한다.
1. `recordNativeEvent`: `completed`, `failed`, `cancelled`일 때. 결과는 `stop ? {...view(next), toolAccess: stop} : view(next)`
2. `cancelRoleDispatch`: native reserved 분기
3. `cleanupDispatches`: native lease에 cancelled를 쓰기 직전
4. `role-routing.mjs:464`, `role-bridge.mjs:275`: `beforeCancel: lease => lease.route === 'native' ? stopNativeHostServices(anchorHome, lease, {graceMs: policy.cancelGraceMs}) : null`

**단계:**

- [ ] **1 (RED):** 테스트를 추가한다.
  - 공통 준비: native lease와 기록 디렉터리를 둔다. 스냅샷은 `services:[]`, `pending:null`이다. 그러면 공통 회수가 ps 없이 `warning`으로 끝나 sandbox에서도 실행된다.
  - `role-bridge-run.test.mjs`
    - `native terminal observe stops host services and returns toolAccess`: `completed`, `failed`, `cancelled` 각각에서 `record.json`이 생긴다. lease는 terminal이다. 결과의 `toolAccess.hostServiceRecovery === 'warning'`이다.
    - `native terminal event without services keeps the previous result`: `toolAccess` 키가 없고, 기록 디렉터리가 생기지 않는다.
  - `role-dispatch-cleanup.test.mjs`
    - `native cancel of a reserved dispatch stops host services`
    - `cleanup-dispatches stops native host services before cancelling`
    - `cleanup-dispatches recovers a native lease left after a lost stop`: 기록 디렉터리는 있고 `record.json`은 없으며 lease는 non-terminal이다. 실행 뒤 `record.json`이 생기고 lease는 cancelled다.
    - `a second terminal path does not stop again when record.json exists`: `record.json`의 mtime과 내용이 불변이다.
  - `role-dispatch-store.test.mjs`
    - `autoCancelStaleReserved calls beforeCancel before writing cancelled`: 호출 시점에 lease가 아직 reserved다.
    - `autoCancelStaleReserved records cancelled when beforeCancel throws`
  - `role-routing-dispatch.test.mjs`
    - `prepare-dispatch auto-cancel stops stale native host services`
  - `resume` 경로의 auto-cancel(P-J5)
    - `resume auto-cancel stops stale native host services`: `role-bridge-run.test.mjs`
- [ ] **2:** FAIL을 확인한다.
- [ ] **3 (GREEN):** 인터페이스대로 연결한다.
- [ ] **4:** CYCLE, GEN 1–6
- [ ] **5:** Implementer가 Tester 검사를 먼저 실행해 PASS를 확인한다.
- [ ] **6:** fresh Tester(`mode: task`)가 AC6 전체를 판정한다.
- [ ] **7:** Orchestrator가 수용하고 커밋한다: `feat(runtime): native 종료 경로에서 호스트 서비스 회수`

**수용 기준:**
- AC6: 모든 경로에서 회수 → 수집 → 삭제 → `record.json` → lease 순서를 지킨다. warning이어도 terminal로 쓴다. `record.json`이 있으면 다시 정리하지 않는다.
- 서비스가 없는 native lease와 bridge lease의 결과는 불변이다.

**Tester 검사:** RT-CORE(+ `native-host-service`), RT-SERIAL, GEN-CHECK, CYCLE

**관련 테스트와 이유:**
- `role-dispatch-cleanup`, `role-dispatch-store`, `role-bridge-run`, `routing-dispatch`: 다섯 호출 지점을 확인한다.
- `role-bridge-resume`: resume 경로를 확인한다.
- `dispatch-lease-v2`: lease 형식 불변을 확인한다.

**고정 소비자:**
- `role-dispatch-store.test.mjs:150`(`autoCancelStaleReserved` 서명)
- native observe·cancel 기존 단언
- `baselineHash`, golden, MANIFEST

**보류 조건:**
- 서비스가 없는 native 결과가 바뀌면 수용하지 않는다.
- lock 밖에서 정지하면 수용하지 않는다.
- lease 키가 늘어나면 수용하지 않는다.

---

### T6: Claude 대상 Tester+chromium bridge 테스트

**목표·범위:** spec 8장 J7. AC8. 테스트만 바꾼다.

**선행:** T5 수용·커밋. 같은 테스트 파일을 순차로 편집하기 위해서다.

**allowedPaths:** `tests/node/role-bridge-args.test.mjs` (`:195` 근처), `tests/node/role-bridge-run.test.mjs` (`:1158-1190` 근처)

**변경 없음:** `lib/runtime/`, 생성물, `baselineHash`

**단계:**

- [ ] **1:** `role-bridge-args.test.mjs`에 `claude tester chromium args enable sandbox network and the scratch socket without denyRead`를 추가한다. `buildToolContext({platform:'claude', role:'arc_tester', toolAccess:{services:['browser-playwright-chromium'], …}})`로 만든 인자를 확인한다.
  - settings의 `sandbox.enabled`, `failIfUnavailable`, `allowUnsandboxedCommands:false`
  - `network.allowedDomains`가 `['localhost','127.0.0.1']`
  - `allowLocalBinding`
  - `allowUnixSockets`가 `[<scratch>/sock]`
  - denyRead 항목 없음

  기대값은 spec 4장 M1의 설정 목록이다.
- [ ] **2:** `role-bridge-run.test.mjs`에 `claude target tester with chromium runs and writes services.json`을 추가한다. 기존 codex chromium 케이스를 Claude 대상으로 복제하고 가짜 서비스를 쓴다. 확인 항목은 다음과 같다.
  - `services.json`에 `client`가 있다.
  - `ARC_HOST_SERVICES_FILE`과 `ARC_EVIDENCE_DIR`가 전달된다.
  - `record.json` `hostServices` 키가 불변이다.
- [ ] **3:** 두 테스트가 처음부터 PASS할 수 있다. 이 task는 회귀 고정이 목적이다. 런타임을 바꿔야 PASS하면 멈추고 보고한다.
- [ ] **4:** fresh Tester(`mode: task`)가 AC8을 판정한다.
- [ ] **5:** Orchestrator가 수용하고 커밋한다: `test(runtime): Claude 대상 Tester chromium bridge 케이스 추가`

**수용 기준:** AC8. 런타임 diff가 0이다.

**Tester 검사:**

```text
node --test --test-timeout=300000 tests/node/role-bridge-args.test.mjs
node --test --test-timeout=300000 --test-concurrency=1 tests/node/role-bridge-run.test.mjs
```

**관련 테스트와 이유:** 두 파일이 AC8의 직접 증거다.

**고정 소비자:** 없음(새 단언만)

**보류 조건:** 런타임 변경이 필요해지면 멈추고 Orchestrator에 보고한다(spec 범위 밖 가능성).

---

### T7: 참조 문서와 규칙 고정

**목표·범위:** spec 6.8 참조 문서. AC10 일부, AC3 문서부, AC9 일부.

**선행:** T5 수용·커밋. 문서가 실제 동작을 설명해야 한다.

**allowedPaths:**
- `shared/skill/references/coordination-common.md` (`:104`, `:132`, `:201`, `:203`)
- `shared/skill/references/limits-common.md`
- `shared/skill/references/verification-common.md` (`:102-105`)
- `tests/node/fixtures/rule-pins.json`
- `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`(생성)

**변경 없음:**
- 기존 pin 3개의 문장(`:7319`, `:7337`, `:7420`)
- 역할 프로필
- 플랫폼별 `skill/`
- `lib/runtime/`

**문구 (영어, 호스트 중립, 작성자 초안):** Orchestrator가 수용 전에 다듬을 수 있다. 확정한 문장을 pin한다.

- **N1 (`:104` 문단 끝에 추가):** "When a native dispatch has services started with `start-host-service`, its terminal `observe` event (`completed`, `failed` or `cancelled`) first stops them and returns `toolAccess` with `hostServices`, `evidence`, `artifactDir` and, if recovery was incomplete, `hostServiceRecovery: \"warning\"`; the lease is recorded as terminal either way."
- **N2 (`:132` 불릿 끝에 추가, P-J6):** "`start-host-service` needs the same approval each time it runs."
- **N3 (`:201` 안의 native 거부 문장을 교체):** "A native route may request only the `toolAccess` `{\"network\": null, \"domains\": [], \"unixSockets\": [], \"paths\": [], \"services\": [\"browser-playwright-chromium\"], \"envPresets\": []}`; any other native request is `permission_scope_unverified`. After an `allow`, start the service with `start-host-service` (stdin `hostPlatform`, `executionEnvironment`, `dispatchId`) before creating the native Tester. A second call for the same dispatch is denied; close a failed dispatch with `cancel` or an `observe` `failed` event and prepare a new one."
- **N4 (`:203` 끝에 추가):** "Load the client from the `services.json` entry with `createRequire(client.packageJson)(client.name)` and call `chromium.connect(wsEndpoint)`. On a native route only the browser process is isolated and the Tester client runs on the host. If the host sandbox blocks the connection, the Tester asks for escalation approval for each browser command; if it cannot ask or approval is refused, it reports the blocked checks and unverified scope as an environment constraint (host only), and the Orchestrator performs the host verification."
- **N5 (`limits-common.md`, 관련 문단 끝):** "A native host service ends no later than its dispatch's role time limit (`timeoutMinutes`)."
- **N6 (`verification-common.md:102-105` 문단 끝):** "For `browser-playwright-chromium` checks, load the client and write evidence as described in [Bridge tool access](coordination.md#coordination-bridge-tool-access)."

**단계:**

- [ ] **1 (RED):** `rule-pins.json`의 현재 최대 RP 번호 다음부터 N1–N6을 추가한다.
  - `doc`: `coordination`, `coordination`, `coordination`, `coordination`, `limits`, `verification`. 실제 doc 키는 파일 안의 기존 항목에서 확인한다.
  - `category`: 기존 같은 문단 pin의 값
  - `platforms`: `["claude","codex","gemini","grok"]`
  - `origin`: `["docs/superpowers/specs/2026-12-04-playwright-native-tester-design.md (6.8)"]`
  - N3이 교체하는 문장이 이미 pin되어 있으면 그 pin의 `text`만 새 문장으로 바꾸고 `origin`은 유지한다.
- [ ] **2:** `node --test tests/node/rule-pins.test.mjs`를 실행해 새 문장이 없어서 FAIL인지 확인한다.
- [ ] **3 (GREEN):** N1–N6을 적용한다.
- [ ] **4:** GEN 3–5. golden 차이는 세 참조 문서에서 나온 플랫폼별 해시뿐이어야 한다.
- [ ] **5:** Implementer가 Tester 검사를 먼저 실행해 PASS를 확인한다.
- [ ] **6:** fresh Tester(`mode: task`)가 spec 6.8 항목과 diff를 문장별로 대조한다.
- [ ] **7:** Orchestrator가 수용하고 커밋한다: `docs(references): native Playwright 서비스 사용 안내와 규칙 고정`

**수용 기준:**
- 6.8의 참조 문서 4개 항목이 모두 반영됐다.
- 기존 pin 3개가 그대로 PASS한다.
- 새 pin이 다른 테스트 파일에 복사되지 않았다.

**Tester 검사:**

```text
node --test --test-timeout=300000
  tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/test-scope-contract.test.mjs
  tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/skill-sources.test.mjs
  tests/node/hardcoding-residual.test.mjs tests/node/package-references.test.mjs
  tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/runtime-assets.test.mjs
python3 -B -m unittest tests.test_harness_contract
node scripts/update-manifest.mjs --check
```

**관련 테스트와 이유:**
- `rule-pins`: 네 플랫폼 고정 문장을 확인한다.
- `composite-instructions`: `:98,116,195,200`이 `:132` 문단을 참조한다.
- `hardcoding-residual`: 호스트 중립을 확인한다.
- 나머지: 문서 조합과 생성물을 확인한다.

**고정 소비자:** `rule-pins.json`(`:7319`, `:7337`, `:7420` 포함), `composite-instructions.test.mjs`, golden, MANIFEST

**보류 조건:**
- `composite-instructions`가 `:132` 불릿의 정확한 끝을 고정하고 있으면 N2 위치를 Orchestrator와 다시 정한다.
- 호스트 이름이 들어간 새 문장이 `hardcoding-residual`에 걸리면 멈춘다.

---

### T8: 운영 문서 (두 언어)

**목표·범위:** spec 6.8 운영 문서. AC10.

**선행:** T7 수용·커밋

**allowedPaths:** `docs/harness-operation.md`, `docs/harness-operation-ko.md`

**변경 없음:** README, 이전 spec·plan, MANIFEST(운영 문서는 배포 목록 밖. `manifest --check`로 확인)

**내용 (두 언어가 같은 의미):**
1. gate 표 `:453`: `browser-playwright-chromium` 행에 native 주석을 단다. "native: services만, `start-host-service`, 브라우저 프로세스만 격리"
2. `:466-468`: native 사용 절차를 쓴다. 순서는 `prepare-dispatch` → `start-host-service` → native Tester 생성 → `observe started` → 검증 → terminal `observe`다. brief에 `servicesFile`, `client`, `evidenceDir`, URL을 넣는다.
3. 설치 절차: `npm install --global playwright@1.65.2`, `npx playwright install chromium`
4. 보류 `problem` 6종의 의미 표 (spec 6.2 표)
5. Codex 호스트 절차: runtime 명령마다 승격 승인, Tester의 브라우저 명령마다 승인, 승인할 수 없을 때의 host-only 경로
6. live ①②③ 절차와 증거 기준 (spec 9장)

**단계:**

- [ ] **1 (RED):** 아래 `DOC` 명령이 FAIL인지 확인한다.

  ```text
  node --input-type=module -e "import fs from 'node:fs';import assert from 'node:assert/strict';for(const f of ['docs/harness-operation.md','docs/harness-operation-ko.md']){const t=fs.readFileSync(f,'utf8');for(const w of ['start-host-service','playwright@1.65.2','npx playwright install chromium','playwright_missing','playwright_version_mismatch','sandbox_exec_missing','user_home_unverified','browser_missing','service_unmeasured','servicesFile','evidenceDir','client.packageJson'])assert.ok(t.includes(w),f+': '+w);}"
  ```

- [ ] **2 (GREEN):** 1–6을 두 언어에 적용한다.
- [ ] **3:** `DOC`, `node --test --test-timeout=300000 tests/node/manifest.test.mjs`, `node scripts/update-manifest.mjs --check`를 실행해 PASS를 확인한다.
- [ ] **4:** fresh Tester(`mode: task`)가 `git diff`로 두 언어의 단락별 대응을 확인한다.
- [ ] **5:** Orchestrator가 수용하고 커밋한다: `docs(harness): native Playwright 서비스 설치·사용과 live 절차 반영`

**수용 기준:** AC10(운영 문서). 두 언어의 항목 수와 순서가 같다.

**Tester 검사:** `DOC`, `node --test --test-timeout=300000 tests/node/manifest.test.mjs`, `node scripts/update-manifest.mjs --check`

**관련 테스트와 이유:** 운영 문서를 고정하는 테스트는 확인되지 않았다. `DOC`이 필수 항목을 확인한다.

**고정 소비자:** 없음

**보류 조건:** 운영 문서의 다른 절이나 승인 기록을 바꿔야 하면 멈춘다.

---

## 최종 검증 (T1–T8 수용·커밋 뒤)

- [ ] **F1 (Orchestrator, 호스트):** 아래를 호스트에서 실행하고 출력과 종료 코드를 F2 Tester에 전달한다.
  - 전체 회귀
  - Git 통합 테스트
  - T4의 `stop reaps a real detached group`처럼 Tester sandbox에서 skip된 테스트의 결과
  - `git status --short`로 임시 저장소만 썼는지 확인한다.

  ```text
  npm test
  ARC_RUN_GIT_INTEGRATION=1 node --test --test-timeout=300000 tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-git.integration.test.mjs tests/node/runtime-target-preparation.integration.test.mjs
  ```

- [ ] **F2 (fresh Tester, `mode: final`):** F2-A–F2-F를 실행하고 AC1–AC10, AC14를 판정한다. AC11–AC13은 L 단계 결과로 판정한다.

**F2-A 전체 회귀와 Python**

```text
npm test
python3 -B -m unittest tests.test_harness_contract tests.test_arc_policy tests.test_claude_payload tests.test_codex_models
```

H0 단계 5의 기준 실패와 같은 이름·같은 원인만 기준 실패로 본다.

**F2-B 모든 계약 테스트**

```text
node --test --test-timeout=300000
  tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/test-scope-contract.test.mjs
  tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/skill-sources.test.mjs
  tests/node/hardcoding-residual.test.mjs tests/node/package-references.test.mjs tests/node/package.test.mjs
  tests/node/profile-render.test.mjs tests/node/platform-registry.test.mjs tests/node/capability-surfaces.test.mjs
  tests/node/status-labels.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs
  tests/node/runtime-assets.test.mjs tests/node/runtime-versions.test.mjs
```

**F2-C 검사 스크립트 전체:** 각각 exit 0이어야 한다. `--diff`는 차이 0이어야 한다.

```text
node scripts/update-runtime-assets.mjs --check
node scripts/update-manifest.mjs --check
npm run check:role-policy
node tests/node/fixtures/installed-layout.mjs --diff
node scripts/check-installer-parity.mjs
```

**F2-D trigger (1)·(4) 대체 검사:** RT-CORE(+ `native-host-service`), RT-SERIAL, CYCLE. 설치 소비자도 실행한다.

```text
node --test --test-timeout=300000
  tests/node/role-routing-install.test.mjs tests/node/upgrade-reapply.test.mjs tests/node/upgrade-harness.test.mjs
  tests/node/management-operations.test.mjs tests/node/consumer.test.mjs tests/node/tui-package-consumer.test.mjs
  tests/node/release-artifact.test.mjs tests/node/release-artifact-process.test.mjs
```

**F2-E 범위:** `git diff --stat <H0 문서 커밋>..HEAD`와 전체 diff로 다음을 확인한다.
- 변경 파일이 spec 7장 + P-J3/P-J5/P-J6에 맞는다.
- lease 형식, `role-dispatch-policy.mjs`, `role-bridge-args.mjs`, Tester 프로필이 불변이다.
- 이전 spec·plan이 불변이다.

**F2-F 문서:** T8 `DOC`를 다시 실행한다. T7 문장과 spec 6.8을 대조한다.

### 잠정 trigger 판단

| trigger | 판단 | 대체 검사와 이유 |
|---|---|---|
| (1) 공유 코드 | 해당 | 런타임 8개 파일과 새 모듈이 모든 플랫폼의 라우팅과 설치본에 쓰인다. F2-A, F2-B, F2-D, F1로 import, 저장 상태, 네 플랫폼, 설치 소비자를 확인한다. |
| (4) 공개 입력·출력 | 해당 | 새 명령, `toolAccess.unavailable`, native `observe` `toolAccess`가 생긴다. F2-D의 `native-host-service`, `runtime-cli`, RT-SERIAL로 키 집합과 exit code를 확인한다. |
| 전체 회귀 | 실행 | AC14와 요청에 따라 F1(호스트)과 F2-A에서 `npm test`를 실행한다. sandbox로 막힌 항목은 F1 출력으로 판정한다. |

### 겹치는 파일의 재검증

| 파일 | task | 재검증 |
|---|---|---|
| `host-service.mjs` | T1, T2 | F2-D, F1 |
| `tool-access.mjs` | T1, T3 | F2-D |
| `role-routing.mjs` | T1, T3, T4, T5 | F2-D(RT-SERIAL), CYCLE |
| `role-supervisor.mjs` | T1, T4 | F2-D(`role-bridge-run`, `role-supervisor-descendants`), F1 |
| `role-bridge-run.test.mjs` | T2, T5, T6 | RT-SERIAL |
| `role-routing-dispatch.test.mjs` | T1, T3, T4, T5 | RT-SERIAL |
| `baselineHash`, 복제본 | T1–T5 | F2-B, F2-C |
| golden, MANIFEST | T1–T5, T7 | F2-B, F2-C |

- [ ] **F3 (Implementer → Tester, 필요할 때):** F1·F2의 새 실패는 L 단계와 최종 Reviewer 전에 해결한다. Implementer가 고치고 Tester가 재확인한다. 다음을 모두 처리한다: 기준 실패와 새 실패 구분, 간헐 실패 후보, 판정 불가 범위.

## live 확인 (F3 완료 뒤, 최종 Reviewer 전)

모든 L 단계에서 증거는 spec 9장 기준을 따른다. 각 1회다.
- dispatchId, 호스트와 대상 CLI 버전, Playwright 버전
- localhost 페이지 스크린샷 1개 이상
  - native: `<anchorHome>/arc-role-dispatch-native/<id>/evidence/`
  - bridge: segment 디렉터리의 `evidence/`
- 서비스 `cleanup:'ok'`, scratch와 hostDir 삭제
- 정리 뒤 `pgrep -fl 'chrome-headless-shell|launch.mjs'` 0건

결과는 plan 진행 기록에 한 줄씩 남긴다.

- [ ] **L0 (Orchestrator):** 활성 bridge dispatch가 없는지 `routing-status`로 확인한다. 각 호스트에 전역 `playwright@1.65.x`와 chromium 번들이 있는지 확인한다. Codex 호스트가 별도 머신이면 사용자에게 확인을 요청한다.
- [ ] **L1 (Orchestrator, 별도 사용자 승인):** 설치본을 이 브랜치 빌드로 갱신하고 Configure를 적용한다.
  - 진행 중인 워크플로는 `version-transition` 절차로 이어 간다.
  - 프로필이 바뀌었으면 새 세션을 쓴다.
  - `routing-status`의 revision과 runtime 일치를 기록한다.
  - 승인이 없으면 L 단계 전체와 최종 수용을 보류한다.
- [ ] **L2 (사용자 Codex 세션, 현재 구성 rev `db95891d`, `arc_tester`=codex): live ②.** Orchestrator가 명령 순서, stdin JSON, Tester brief 틀을 사용자에게 준다.
  - 순서: `prepare-dispatch`(services만) → `start-host-service` → native Tester → `observe started` → 검증 → `observe completed`
  - runtime 명령마다 승격 승인을 받는다.
  - 기록: Tester가 브라우저 명령마다 승인을 요청할 수 있었는지. 요청할 수 없었다면 host-only 보고와 Orchestrator 호스트 검증의 스크린샷·정리 증거를 남긴다.
  - AC12 판정 근거다.
- [ ] **L3 (Orchestrator, 별도 사용자 승인):** 활성 bridge dispatch가 없을 때 Configure로 `arc_tester`를 `claude`로 바꾼다.
  - 새 revision으로 `routing-status`를 확인한다.
  - native 프로필 revision tag가 다르면 새 세션에서 진행한다.
- [ ] **L4 (Orchestrator, Claude 호스트): live ①.**
  - 순서: `prepare-dispatch` → `start-host-service`(CLI가 종료된 뒤 서비스가 살아 있는지 AC4 확인) → native Tester 생성(brief에 `servicesFile`, `client`, `evidenceDir`, localhost URL) → `observe started` → connect, goto, 스크린샷 → `observe completed`
  - 반환된 `toolAccess.hostServices[].cleanup`과 잔여 프로세스를 기록한다.
  - AC4(live), AC11 판정 근거다.
- [ ] **L5 (사용자 Codex 세션, `arc_tester`=claude): live ③.**
  - 순서: `prepare-dispatch`(승격, services) → `run-dispatch` → `observe`
  - 보류되면 `toolAccess.unavailable`을 기록한다.
  - Q2 결론을 기록한다: 재현 여부, 후보 4(`claudeProjectSettingsWidenScope`)인지 5(승격 누락이나 sandbox 중첩)인지, 둘 다 아닌지.
  - AC13 판정 근거다.
- [ ] **L6 (Orchestrator):** 원래 구성(`arc_tester`=codex)으로 되돌릴지 사용자에게 확인한다. 승인되면 되돌리고 `routing-status`의 revision을 기록한다. 거부되면 현재 구성을 기록한다.

**L 보류 조건:**
- live가 실패해 코드 수정이 필요하면 F3 경로(Implementer → Tester)로 고친다. 설치본을 다시 갱신(L1 재승인)하고 실패한 live를 다시 한다.
- 사용자 세션 결과가 없으면 AC12와 AC13을 미충족으로 두고 수용을 보류한다.

## 최종 리뷰와 수용

- [ ] **F4 (Claude native Reviewer, 1회):** F2·F3·L이 끝난 뒤 H0 문서 커밋 이후의 전체 변경과 L 증거를 독립 검토한다. 중점은 다음과 같다.
  - native 서비스가 terminal 이후 남는 경로, lock 밖 정지
  - `start-host-service` 재호출과 부분 실패
  - 보류·거부 출력의 경로와 버전 노출
  - bridge 동작 불변
  - 모듈 cycle
  - 문서의 비격리 명시
- [ ] **F5 (필요할 때):** Reviewer 발견은 Implementer → Reviewer 재확인으로 해결하고 Tester를 다시 배정하지 않는다. 수정은 재확인까지 커밋하지 않고, 해결 뒤 후속 커밋 1개로 만든다. 수정이 `lib/runtime/` 바이트를 바꾸면 L 재실행 범위(최소 L4)를 Orchestrator가 사용자와 정한다.
- [ ] **F6 (Orchestrator):** plan 진행 기록을 갱신하고 커밋한다: `docs(plan): Playwright native Tester 진행 기록`. 전체 수용을 판단한다. 보고 항목은 다음과 같다.
  - push와 PR 갱신을 하지 않았다는 점(별도 승인 필요)
  - 라우팅 구성의 최종 상태
  - spec 13장의 남은 미확인: EPIPE 실경로, J14 지연

**최종 보류 조건:** 다음 중 하나라도 해결되지 않으면 완료로 보고하지 않는다: 필수 검사, Tester 새 실패, live ①②③, Reviewer 발견.

## 요구와 수용 기준 대응

| AC | task | 최종 확인 |
|---|---|---|
| AC1 | T3 | F2-D |
| AC2 | T1(bridge), T3(native) | F2-D |
| AC3 | T4(단위), T7(Codex 승격 문서) | F2-D, F2-F |
| AC4 | T2(단위 + HS) | L4 |
| AC5 | T2 | F2-D |
| AC6 | T4(함수), T5(경로) | F2-D, F1 |
| AC7 | T2 | F2-D |
| AC8 | T6 | F2-D |
| AC9 | T1–T5, T7(GEN) | F2-B, F2-C |
| AC10 | T7, T8 | F2-F, F4 |
| AC11 | L4 | F6 |
| AC12 | L2 | F6 |
| AC13 | L5 | F6 |
| AC14 | — | F1, F2-A |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P-J1 | 공유 계약을 T1(preflight 형식)과 T2(`persist`·launcher·`client`)로 먼저 나누고, native 판정(T3), 명령·정지(T4), 연결(T5) 순서로 둔다. | 뒤 task가 쓰는 반환 형식을 먼저 고정한다. 각 task를 따로 거부할 수 있다. |
| P-J2 | 시작과 정지 함수, 명령 등록을 T4 한 task에 둔다. | 시작 실패 정리가 정지 함수를 쓰므로 떼어 놓을 수 없다. |
| P-J3 | `COOPERATIVE_RUNTIME_MODULES`와 `runtime-versions.test.mjs:24`에 새 모듈을 추가한다. | 설치본 일치 검사(`role-routing.mjs:106`)가 이 목록만 해시한다. spec 3장의 activation 전제 때문이다. spec 표에는 빠져 있다. |
| P-J4 | `lib/installer/manifest.mjs`는 바꾸지 않는다. | `:60`이 `RUNTIME_MODULE_PATHS`에서 목록을 만든다. |
| P-J5 | `role-bridge.mjs:275`(`resume`)의 auto-cancel에도 `beforeCancel`을 준다. | spec 6.6 "모든 runtime 경로". 빠지면 고아 서비스가 생긴다. |
| P-J6 | `:132`는 문장을 덧붙인다. | 기존 pin 불변과 명령 추가를 함께 만족한다(pin은 부분 문자열 검사). |
| P-J7 | bridge `run-dispatch` 보류에는 `unavailable`을 붙이지 않는다. | spec 6.2는 prepare 결과만 정한다. |
| P-J8 | `unavailable`에는 서비스마다 첫 problem 1개를 요청 순서대로 담는다. | 닫힌 집합과 결정적 출력을 위해서다. |
| P-J9 | problem 6종은 `hostServicePreflight` 단위에서 고정하고, prepare 테스트는 전달과 비노출을 확인한다. | prepare는 `io: fs`를 써서 호스트 상태에 따라 값이 달라진다. |
| P-J10 | bridge는 수명 인자를 생략한다. | `host-service.test.mjs:348`의 인자가 불변으로 남아 bridge 불변의 증거가 된다. |
| P-J11 | 스냅샷 쓰기 전 실패는 만든 디렉터리를 직접 지우고 `evidence:null`로 `record.json`을 쓴다. | 공통 회수는 스냅샷이 없으면 warning만 반환해 디렉터리가 남는다. |
| P-J12 | `start-host-service`의 모든 출력 경로를 `shapeStartHostServiceResult`로 맞춘다. | spec 6.3 "모든 decision 공통 키 집합" |
| P-J13 | native 모듈이 `role-routing`·`role-supervisor`를 정적 import하는 cycle을 허용하되, 최상위 평가에서 쓰지 않고 CYCLE로 확인한다. | spec이 `role-routing`에서 정지 함수를 주입하도록 요구한다. `classify`와 lock을 중복하지 않는다. |
| P-J14 | native `cancel` 결과에는 `toolAccess`를 붙이지 않는다. | spec 6.6은 `observe` 결과만 정한다. 정지 결과는 `record.json`에 남는다. |
| P-J15 | live는 final Tester 뒤, 최종 Reviewer 전에 한다. | Reviewer가 live 증거와 그로 인한 수정까지 본다. |
| P-J16 | 출력 형태의 `invalidFields` 문구는 observe의 기존 `not_matched` 문구와 spec 예시를 재사용한다. | 새 문구를 최소화한다. |

## 미결 결정

- 사용자 결정: 없음
- Orchestrator 확인 권고(비차단): P-J3, P-J4, P-J5, P-J6은 spec 7장 표와 문자 그대로 맞지 않는다. 표를 맞추는 spec mechanical 개정이 필요한지 판단한다. spec 리뷰에서 빠진 이유는 이렇다: 이전 plan이 `COOPERATIVE_RUNTIME_MODULES` 불변을 전역 제약으로 두었고, `resume` 경로의 auto-cancel과 pin 부분 문자열 규칙은 spec 작성 시 조회되지 않았다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | (승인 대기) | 최초 | 전체 | 최초 초안 |

---

