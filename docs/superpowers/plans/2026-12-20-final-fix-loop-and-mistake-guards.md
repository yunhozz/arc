# 최종 단계 수정 흐름과 실수 방지 구현 계획

> **For agentic workers:** 작업별로 새 Implementer와 새 Tester를 쓴다. 체크박스는 진행 표시이며 커밋 단위가 아니다.

**Goal:** 최종 단계의 결함을 찾은 역할이 재검증하게 하고, 직전 작업의 실수 M1–M4가 되풀이되지 않게 한다.

**Architecture:** 서로 다른 파일을 고치는 T1–T4를 동시에 구현한다. build 산출물은 한 번에 만들고 Tester 4개를 동시에 실행한다. 모든 변경에서 계산되는 해시와 golden은 T5 하나가 갱신한다.

**Tech Stack:** Node 22 이상 ESM, TypeScript(`src/**/*.mts` → `lib/**/*.mjs`), `node:test`, Python 3 `unittest`.

**Spec:** `docs/superpowers/specs/2026-12-20-final-fix-loop-and-mistake-guards-design.md`, sha256 `42f63309796a2d8e6117f7293dd256fbc3d34d45088772a258b41fd5e5cb6b10`, 2026-12-20 사용자 승인(5절 포함)

**Spec 개정:** I23과 결정 U6 추가, 2026-12-20 사용자 승인. T6에 적용한다.

**Spec 개정(v4):** 4.1절 R3 제외 조건, I24, I25, C-F1, C-F2, 결정 U7, 후속 항목 F1–F4 추가, 2026-12-21 사용자 승인(최종 검토 결함 1–3번 수정). FU1에 적용한다.

**실행 위치:** `/Users/yunho/Desktop/project/arc/.claude/worktrees/ui-skills`, branch `feat/ui-skills`, 계획 작성 시 HEAD `7f558c25`

## 전역 제약

- spec의 문장, `reason`, rule ID를 글자 그대로 쓴다. I1–I22의 원문은 spec 8절의 코드 블록이다.
- 표시 버전 `cooperative-9`, lease version 5, 도구 수, 입력 키, `package.json`을 바꾸지 않는다.
- 관리 블록(`[ARC role policy: contract begin]`부터 `end`까지)은 손으로 고치지 않는다.
- `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`은 Git이 무시한다(`.gitignore:6-8`). 커밋하지 않고 손으로 고치지 않는다.
- push, merge, 설치된 ARC 수정, 실제 `unmatched-result` 2건의 정리는 하지 않는다.
- 이 실행에는 설치된 이전 ARC 규칙이 적용된다(spec 9절). 이 실행에서 최종 Tester가 새 실패를 찾으면 수정은 일반 작업으로 등록하고, task Tester, 커밋, `recheck` 최종 Tester 순서로 처리한다. 최종 Reviewer는 최종 Tester 뒤에 시작한다.
- Orchestrator는 구현, 설정, 테스트 파일을 고치지 않는다. Git 변경과 ARC MCP 호출은 Orchestrator만 한다.
- **필요한 외부 도구:** `node`, `npm`, `git`, `python3`, `tar`, `mkfifo`(manifest 테스트), `ps`와 `pkill`(role-bridge 테스트). 도구가 없어 건너뛴 테스트는 통과가 아니라 환경 차단으로 보고한다.

## Review Focus

1. 최초 최종 검토가 열린 `final-test` 결함이나 미기록 검사를 지나칠 수 있는가
2. `followUp` 수락에서 결함의 `origin`과 재검증 역할이 정확히 짝을 이루는가
3. R1–R3이 실제로 일어난 변경의 기록을 버리지 않는가
4. 정리 기록이 조건을 어긴 항목을 하나라도 바꾸는가
5. 옛 흐름(Implementer → task Tester)을 지시하는 문장이 최종 단계에 남았는가

## 병렬 실행

| 단계 | 동시에 하는 일 | 기다리는 것 | 동시 subagent |
|---|---|---|---|
| W1 | T1, T2, T3, T4 Implementer | 계획 승인과 문서 커밋 | 4 |
| G | T2 Implementer가 build | T1–T4 Implementer의 종료 기록 | 1 |
| W2 | T1, T2, T3, T4 Tester | G | 4 |
| 커밋 | T1 → T2 → T3 → T4 순서로 수락과 커밋 | W2의 결과를 모두 기록 | 0 |
| W3 | T5 Implementer, 이어서 T5 Tester | T1–T4 커밋 | 1 |
| 최종 | 최종 Tester, 이어서 최종 Reviewer | T5 커밋 | 1 |

기본 한도 `max_concurrent_subagents` 5를 넘지 않는다. 끝난 역할의 종료 이벤트를 기록해야 자리가 빈다.

**임계 경로:** T2·T3·T4 중 가장 긴 Implementer → G → 가장 긴 Tester → 커밋 4회 → T5 → 최종 Tester → Reviewer

**순서를 지키는 이유**

| 순서 | 이유 |
|---|---|
| 작업 공간의 build는 W1 뒤 한 번 | `build-mcp.mjs`는 프로젝트 전체를 컴파일하고 산출물을 덮어쓴다. 동시 build나 다른 작업의 미완성 코드와 충돌한다. `role-policy.json`도 복사하므로 T4도 끝나야 한다 |
| 커밋은 결과를 모두 기록한 뒤 | 검사 결과는 준비 때와 HEAD가 같아야 현재 증거가 된다(`verification.mts:249`) |
| T5는 마지막 | `runtimeHash`, golden, `MANIFEST.sha256`은 T1–T4를 합친 상태에서 계산된다 |

T1–T4 커밋과 T5 커밋 사이에는 고정 값이 실제 파일과 맞지 않는다. T1–T4의 필수 검사는 여기에 의존하지 않게 골랐다. 고정 값은 합친 상태에서 정해지고 T5의 검사로 따로 확인할 수 있으므로 별도 작업으로 나눈다.

### 임시 사본 (T2, T3 Implementer)

작업 공간의 원본을 고치고, build와 테스트는 worktree 밖의 사본에서 한다. `COPY`는 역할이 자기 `$TMPDIR` 아래에 새로 만든다. bridge 역할은 worktree와 자기 임시 디렉터리에만 쓸 수 있기 때문이다.

```bash
COPY="$(mktemp -d "${TMPDIR:-/tmp}/arc-copy.XXXXXX")"
git archive HEAD | tar -x -C "$COPY"
ln -s "$PWD/node_modules" "$COPY/node_modules"
(cd "$COPY" && node scripts/build.mjs && node --test tests/node/runtime-ts-contract.test.mjs)
```

마지막 줄은 사본이 동작하는지 확인한다. 실패하면 멈추고 Orchestrator에 보고한다. 이때 T2와 T3은 작업 공간에서 build하면서 순서대로 진행하고, T1과 T4는 그대로 동시에 진행한다.

그 뒤에는 자기 작업의 파일만 같은 상대 경로로 복사하고 사본에서 `node scripts/build.mjs`와 테스트를 실행한다. 다른 작업의 파일은 복사하지 않는다. 종료할 때 자기가 만든 사본을 지운다.

### Orchestrator 절차

1. cooperative에 T1–T5를 등록한다. T1–T4의 `dependencies`는 `[]`, T5는 `["T1","T2","T3","T4"]`이다. 모든 task의 `paths`에 spec과 이 계획을 넣는다. `assign-agent`의 `paths`와 dispatch의 `allowedPaths`에는 두 문서를 넣지 않는다. 동시에 열린 배정의 경로가 겹치면 막히기 때문이다(`assignment.mts:221`). descriptor의 `executable`은 절대 경로, `cwd`는 작업 공간이다.
2. W1의 cooperative 배정 4개와 `prepare-dispatch` 4개를 모두 준비한 뒤 한꺼번에 spawn한다. 각 spawn 직후 `started`, 각 종료 직후 종료 이벤트를 기록한다. W2도 같다.
3. W1은 네 역할 모두 native이거나 모두 bridge여야 한다. native Implementer가 쓰는 worktree에서는 bridge dispatch를 실행하지 않는다. bridge가 실행 중이면 커밋하지 않는다.
4. G는 T2 Implementer를 이어서 맡긴다. 이어갈 수 없으면 T2에 새 Implementer를 배정한다. 컴파일 오류는 그 파일을 소유한 작업의 Implementer가 고친다.
5. T1–T4의 경로를 모두 stage하고 fingerprint를 읽어 모든 검사를 준비한 뒤 Tester를 시작한다. **실행 중에는 작업 공간을 바꾸거나 커밋하지 않는다.**
6. 네 Tester의 결과를 모두 기록한 다음 작업마다 아래를 반복한다.
   - `git restore --staged -- <아직 커밋하지 않은 다른 작업의 경로>`로 index에 이 작업만 남긴다. Orchestrator가 5번에서 직접 stage한 경로에만 쓰며 작업 트리는 바뀌지 않는다.
   - task fingerprint가 검사 때와 같은지 확인하고 수락, 커밋, 커밋 기록을 한다.
   - 다음 작업의 경로를 `git add -- <경로>`로 다시 stage한다.
7. 한 작업이 실패하면 나머지 통과한 작업은 커밋한다. 실패한 작업은 Implementer가 고치고, T2나 T3이면 다른 Tester가 없을 때 다시 build한 뒤, 새 fingerprint로 검사를 준비해 같은 Tester가 재검증한다.

예상하지 않은 stage나 사용자 변경이 보이면 unstage하지 말고 멈춘다.

## 검색한 고정 값

`tests/`에서 64자리 16진수와 `golden`, `snapshot`, `baseline` 파일 이름을, 그리고 바뀌는 문장의 일부를 검색했다.

| 바뀌는 것 | 고정한 테스트 또는 파일 | 작업 |
|---|---|---|
| runtime `.mts`와 생성물 | `runtime-versions.test.mjs:11` `baselineHash` | T5 |
| `evaluate.mjs`, `role-policy.json` | `fixtures/instruction-contracts.json:175,179,190,195` | T5 |
| 지침, 프로필, 정책 | `fixtures/installed-layout-golden.json`, `plan.test.mjs:227-236` | T5 |
| 보호 파일 전체 | `MANIFEST.sha256`, 이를 읽는 `mcp-tools.test.mjs:65`, `test_arc_policy.py:688-692`, `test_claude_payload.py:548-551` | T5 |
| 새 export | `fixtures/runtime-exports.json:607-620` | T2 |
| `reason` 문구 | `runtime-verification.test.mjs:194,557,579,591,593,629` | T2 |
| 없는 intent의 결과 | `runtime-cooperative.test.mjs:411-415`, `runtime-workflow.integration.test.mjs:173-174` | T2 |
| `cooperative-cli.md` 예시 | `cooperative-cli-examples.test.mjs` | T2 |
| `tools.mts:218` 설명 | `mcp-tools.test.mjs:1226` | T3 |
| 지침 문장 | `fixtures/rule-pins.json`, `test-scope-contract.test.mjs:445,454,608`, `tests/test_harness_contract.py:70,95,102` | T4 |
| `SKILL.md` 크기 | `instruction-layout.test.mjs:82-83` | T4 |
| `SOURCE_ONLY_FILES` | `manifest.test.mjs:10`, `package.test.mjs:23-24`(목록 변경 없음) | T1 |
| `role-bridge-args.mts` | `bridge-args-golden` 변경 없음: 이 파일과 인자 값을 바꾸지 않는다 | 없음 |

---

### Task T1: 고정 테스트 찾기

**목표:** 바뀐 경로에서 고정 테스트를 찾는 명령과, 등록 누락을 잡는 테스트를 만든다(spec 6절).

**Files**
- Create: `scripts/related-tests.mjs`, `tests/node/fixtures/pinned-outputs.json`, `tests/node/related-tests.test.mjs`
- Modify: `lib/installer/manifest.mjs:15-19`, `tests/node/manifest.test.mjs`
- 변경 없음: `package.json`, `tests/node/package.test.mjs`(배포 목록이 그대로다)

**선행 작업:** 없음. **기준:** C-M1, C-M2, C-M3

**Interfaces — Produces**
```js
// scripts/related-tests.mjs. CLI로 직접 실행될 때만 main을 호출한다.
export function loadRegistry(root)            // 형식이 틀리면 Error
export function findRelatedTests({root, changed}) // spec 6.1의 --json 객체
export function registryProblems(root)        // 완전성 규칙 1–4의 위반 문자열 배열
```

- [ ] **1. 실패하는 테스트를 쓴다.** 임시 root를 쓰는 테스트에는 작은 registry와 `tests/` 파일을 만든다.
  - `pinned maps runtime sources and agent fragments`: `src/runtime/verification.mts` → `runtime-versions.test.mjs`. `lib/prompts/agent-fragments.json` → `installed-layout-golden.test.mjs`와 `plan.test.mjs`
  - `text and json output follow the contract`: 탭 구분, 정렬, 중복 없음, JSON 키
  - `exit codes`: 결과 없음 0, 깨진 registry 1, 경로 없음·절대 경로·`../x`·모르는 옵션 2
  - `stdin and deleted paths are accepted`
  - `fixture matches add the tests that name the fixture`
  - `registry covers every pinned output`: `registryProblems(저장소 root)`가 `[]`
  - `unregistered hash or golden file is reported`: 임시 root에 등록하지 않은 해시 파일과 `x-golden.json`을 두면 각각 보고한다. 테스트 안의 해시는 `createHash`로 만들어 64자리 문자열을 소스에 적지 않는다
- [ ] **2. 실패를 확인한다.** `node --test tests/node/related-tests.test.mjs`
- [ ] **3. 스크립트를 구현한다.**
  - 인자는 `--json`, `--stdin`, 경로만 받는다. 경로는 `/` 구분으로 정규화한다.
  - `sources` 비교는 `source.endsWith('/') ? changed.startsWith(source) : changed === source`이다.
  - `references`는 `tests/` 아래 일반 파일의 UTF-8 본문을 검색한다. `directory`는 바로 위 디렉터리만 쓰며, 두 단계 이상이고 `tests/` 밖일 때만 찾는다.
  - `name` 비교는 앞뒤 문자가 `[A-Za-z0-9_.-]`가 아닐 때만 맞는 것으로 본다.
  - `tests/node/fixtures/`의 파일이 걸리면 그 파일 이름을 담은 `*.test.mjs`와 `test_*.py`를 같은 `match` 값으로 추가한다.
  - 해시 규칙은 `/(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/gi`이며 `/^(.)\1*$/`에 맞는 값은 뺀다.
- [ ] **4. registry를 쓴다.** `run`과 `files`는 spec 6.2의 표를 따른다. `sources`는 다음과 같다.

| id | `kind` | `sources` |
|---|---|---|
| `runtime-hash` | `hash` | `src/runtime/`, `lib/runtime/`, `shared/skill/runtime/` |
| `installed-layout` | `golden` | `lib/installer/`, `lib/models/`, `lib/platforms/`, `lib/policy/`, `lib/prompts/`, `shared/skill/`, `codex/`, `claude/`, `gemini/`, `grok/` |
| `rendering-baseline` | `hash` | `lib/installer/`, `lib/models/`, `lib/platforms/`, `lib/policy/`, `lib/prompts/`, `codex/skill/`, `codex/agents/`, `claude/skill/`, `claude/agents/`, `shared/skill/references/`, `src/runtime/git-query.mts`, `lib/runtime/git-query.mjs`, `shared/skill/runtime/git-query.mjs` |
| `protected-files` | `hash` | `instruction-contracts.json`의 `protected` 키 전부와, 그중 `lib/runtime/<name>.mjs`마다 대응하는 `src/runtime/<name>.mts` |
| `rule-pins` | `text` | `codex/`, `claude/`, `gemini/`, `grok/`, `shared/skill/references/`, `lib/prompts/`, `lib/policy/`, `lib/installer/global-config.mjs` |
| `runtime-exports` | `golden` | `src/runtime/`, `lib/runtime/`, `lib/installer/runtime-assets.mjs` |
| `bridge-args` | `golden` | `.mts`와 `.mjs` 양쪽의 `role-bridge-args`, `grok-stream`, `gemini-stream`, `role-dispatch-policy`, `tool-access` |
| `manifest` | `hash` | `install.command`, `package.json`, `bin/`, `lib/`, `native/binding.c`, `native/binding.gyp`, `scripts/`, `vendor/`, `prebuilds/`, `shared/skill/`, `codex/`, `claude/`, `gemini/`, `grok/`, `src/runtime/`, `src/mcp/` |

  - `bridge-args`의 `files`에는 `fixtures/bridge-args-golden.mjs`, `fixtures/bridge-args-golden.json`, `bridge-args-golden.test.mjs`를 넣는다. 다른 항목도 `run` 파일 이름에 `golden`, `snapshot`, `baseline`이 있으면 `files`에 넣는다.
  - `update`에는 고정 값을 갱신하는 명령이나 방법을 한 문장으로 쓴다. `installed-layout`은 `Run node tests/node/fixtures/installed-layout.mjs --write`, `manifest`는 `Run node scripts/update-manifest.mjs`이다.
  - `ignored`는 spec 6.2의 네 파일과 `tests/node/upgrade-snapshot-scope.test.mjs`(이유: `Snapshot names an upgrade scope, not a pinned value`)이다.
- [ ] **5. `SOURCE_ONLY_FILES`에 추가한다.** `['scripts/related-tests.mjs','Related test finder']`. `manifest.test.mjs`에는 이 파일이 생성된 manifest에 없고 package payload에서 거부되는지 확인하는 테스트를 추가한다.
- [ ] **6. 검사를 실행한다.** `manifest.test.mjs`는 T4가 정책을 고치는 중이면 실패할 수 있다. 그때는 실패 내용을 보고하고, 판정은 W2의 Tester가 한다.

**필수 Tester 검사**
- `T1-A`: `node --test tests/node/related-tests.test.mjs tests/node/manifest.test.mjs tests/node/package.test.mjs`

관련 이유: 새 기능의 직접 테스트, 바꾼 모듈을 import하는 테스트, 배포 목록이 그대로인지 보는 테스트이다.

**커밋:** `feat(scripts): 바뀐 파일의 고정 테스트를 찾는 명령 추가`

---

### Task T2: cooperative 최종 검사, 결과 기록, 정리 기록

**목표:** spec 2절, 4.1절, 5절과 I22를 구현한다.

**Files**
- Modify: `src/runtime/verification.mts`, `acceptance.mts`, `cooperative.mts`, `cooperative-schema.mts`, `evaluate.mts`
- Modify: `shared/skill/references/cooperative-cli.md`
- Test: `tests/node/runtime-verification.test.mjs`, `runtime-acceptance.test.mjs`, `runtime-cooperative.test.mjs`, `runtime-external.test.mjs`, `runtime-workflow.integration.test.mjs`, `cooperative-cli-examples.test.mjs`, `fixtures/runtime-exports.json`
- 변경 없음: `external.mts`(`resolvedBy`만 본다), `assignment.mts`, `bootstrap.mts`(표시 버전 유지)

**선행 작업:** 없음. **기준:** C-L1–C-L6, C-R1, C-R2, C-D1, C-D2, C-V1의 전환 부분

**Interfaces — Produces** (`verification.mjs`의 새 export는 이 두 개뿐이다)
```ts
export function evaluateUnresolvedDisposition({state,request}:{state:JsonInput;request:JsonInput})
// allow이면 proposedTransition: {unresolvedDisposition: {requestId, messageRef, approvalRef, entries}}
export function applyUnresolvedDisposition({state,disposition}:{state:JsonInput;disposition:JsonInput}) // 새 state
```

- [ ] **1. 실패하는 테스트를 쓴다.** 기존 `fixture`, `followUpFixture`, `gate`, `prepared`, `result`를 쓴다. 새 테스트에 반복되지 않는 64자리 16진수 문자열을 넣지 않는다(T1의 완전성 테스트).

`runtime-verification.test.mjs`
  - spec 2.5의 바뀐 문구로 `:194`, `:557`, `:579`, `:591`, `:593`, `:629`를 고친다. `:185` 테스트는 `final check requires the final-test descriptor`로 바꾼다.
  - 새 hold 6개의 rule ID와 `reason` 전체
  - 최종 `check`의 `initial` 준비가 허용되고, 수락하지 않은 task나 빠진 Tester 증거가 있으면 hold
  - `failed`/`unmet`은 `origin: "final-test"` 결함을 열고, `succeeded`/`unverified`는 결함 없이 통과하지 않음
  - 재검증은 fingerprint와 해결 기록이 맞고 actor가 `tester`일 때만 결함을 닫음
  - 재검증 실패 → 같은 follow-up의 Implementer가 두 결함을 다시 해결 → 다음 재검증이 모두 닫음

`runtime-acceptance.test.mjs`: `final-test`+`tester`와 `final-review`+`reviewer`는 허용, 서로 바꾼 두 조합은 hold

`runtime-cooperative.test.mjs`
  - R1, R2, R3마다 `state.json`의 바이트가 같고 응답의 rule ID와 `reason`이 정확함. `result`와 `reconcile` 모두 확인
  - R3은 `data`의 키 순서와 `messageRef`가 달라도 적용되고 `recordedResult`가 `{recordRequestId, messageRef}`임. `expectedRevision`이 낡아도 저장하지 않음
  - 내용이 다른 재기록은 `unmatched-result`로, HEAD가 바뀐 결과는 저장됨. `commit`과 `assign-agent` 결과에는 R2와 R3을 적용하지 않음
  - `:411-415`는 `prepared` 상태의 실제 intent를 상태 파일에 넣어 같은 내용을 확인함
  - 정리 기록의 성공, 네 hold, 여러 항목 중 하나만 틀린 경우 전체 무변경, 이력 보존, 잘못된 `data` 키와 빈·중복 `entries` 거부
  - 정리 기록이 있는 저장 상태를 다시 읽을 수 있음. `version-transition` 뒤에도 정리 기록이 허용됨
  - `final-test` 후속 커밋 뒤 최종 fingerprint가 달라져도 `status`는 `allow`, 결함이 열려 있으면 hold

`runtime-external.test.mjs`: 정리 전에는 push 준비가 hold이고 정리 뒤에는 허용된다.

`runtime-workflow.integration.test.mjs`
  - `two actual focused commits`(`:153`)와 같은 실제 Git 방식으로, 최종 검사 실패 → follow-up → stage → 해결 → 재검증 → 수락 → 커밋 하나 → 최초 최종 검토를 잇는다. task Tester 기록이 추가되지 않음을 확인한다. Reviewer 결함의 흐름도 같은 방식으로 확인한다.
  - `:173-174`의 `unrelated` 경우: `wrong-intent`의 응답이 `cooperative.result-intent`이고 파일이 그대로인지 확인한다. 뒤의 단정이 쓰는 `unmatched-result`는 `:107`처럼 상태 파일에 직접 넣는다.

- [ ] **2. 사본에서 실패를 확인한다.** 새 테스트가 기능이 없어서 실패하는지 본다.

- [ ] **3. `verification.mts`를 고친다.**

```ts
const FINAL_SCOPES=['initial','recheck'];
const findingOrigin=(scope:JsonInput,operation:JsonInput)=>scope!=='final'?'check':operation==='review'?'final-review':'final-test';
function descriptorValid(state:JsonInput,d:JsonInput,operation:JsonInput,scope:JsonInput){
 if(operation==='check'&&scope==='final')return fields(d,['kind','finalScope'])&&d.kind==='final-test'&&FINAL_SCOPES.includes(d.finalScope);
 // 나머지는 기존 두 줄 그대로
}
const finalReviewBegun=(state:JsonInput)=>state.intents.some((i:JsonInput)=>i.operation==='review'&&i.scope==='final'&&!i.stale);
```

| 위치 | 변경 |
|---|---|
| `:156` | `descriptorValid(state,c,'check','task')` |
| `:158`, `:167`, `:173` | spec 2.5의 문구. `:173`은 `final-test`와 `final-review`를 모두 받는다 |
| `:179` 뒤 | 찾은 결함의 `origin`이 두 종류이면 섞임 문구를 `reasons` 끝에 추가 |
| `:186-188` | `origin`은 `findingOrigin(check.scope,check.operation)`. 값이 `final-test`이고 `finalReviewBegun`이면 `verification-final-test` hold |
| `:215` | 최종 `check`의 descriptor 오류를 이 조건에서 뺀다. 나머지 조건과 문구는 그대로 |
| `:216` | spec 2.5의 문구 |
| `:218` | 찾는 `origin`을 `findingOrigin('final',request.operation)`으로 |
| `:220` | 삭제하고 최종 `check`에 대해 차례로 검사: `taskId` 없음 → descriptor → `finalScope`와 `findingIds` → `finalReviewBegun` |
| `:221` 뒤 | 최초 최종 검토(`review`이고 `finalCorrection`이 아님)의 결함과 미기록 검사 hold |
| `:230`, `:236` | spec 2.5의 문구. `:236`의 짝은 `f.origin!==findingOrigin(a.scope,request.operation)`이면 hold |
| `:253` | `origin:findingOrigin(intent.scope,intent.operation)` |

  - `recheck`는 `findingIds`가 비어 있지 않고 모두 `origin: "final-test"`, `status: "resolved"`여야 한다. `initial`은 `findingIds`가 없거나 빈 배열이어야 한다.
  - 미기록 검사는 `operation: "check"`, `scope: "final"`, stale 아님, 상태가 `prepared`, `unknown`, `mismatch`인 intent이다. 목록은 `, `로 잇고 비었으면 `none`이다.
  - `:222-228`의 선행 조건은 최종 `check`에도 그대로 적용된다.

- [ ] **4. 정리 기록을 추가한다.** `evaluateUnresolvedDisposition`은 spec 5절 표의 순서로 검사한다. 항목은 `kind: "unmatched-result"`, `resolvedBy` 없음, `requestId === intentId`, 같은 `revision`으로 찾는다. `approvalRef` 재사용은 `state.records`의 이전 `unresolved-disposition`에서 찾는다. `applyUnresolvedDisposition`은 상태를 복사해 맞는 항목에 `resolvedBy`와 `disposition: {approvalRef, messageRef}`만 넣는다.
  - `cooperative-schema.mts`: `:101`의 목록에 종류를 추가한다. `validateUnresolvedDisposition(data)`는 키가 정확히 `approvalRef`, `entries`인지, 각 항목의 키가 정확히 `intentId`, `revision`인지, 비어 있지 않고 중복이 없는지 본다. `:94-99`와 `:138-143` 양쪽에서 호출한다.
  - `evaluate.mts`: `:146` 다음 줄에서 이 종류를 `evaluateUnresolvedDisposition`으로 보낸다.
  - `cooperative.mts`: `:275` 다음 줄에서 `unresolvedDisposition` 전환을 적용한다.

- [ ] **5. 나머지를 고친다.**
  - `acceptance.mts:34-37`: `const recheckRole=({'final-review':'reviewer','final-test':'tester'} as Record<string,string>)[finding?.origin]`가 있고 `finding.recheckActor`의 역할과 같아야 한다.
  - `evaluate.mts:162`: 검사 최신성 조건에 `c.descriptor?.kind!=='final-test'&&`를 추가한다. 결함 조건은 그대로 둔다.
  - `cooperative.mts:82` 바로 뒤, 상태를 바꾸기 전:

```ts
if(['reconcile','result'].includes(command)&&input.result&&same(currentTarget,state.target)&&same(versions,state.versions)){
 const unrecorded=unrecordedResult(state,input);
 if(unrecorded)return result(state,unrecorded);
}
```

  - `unrecordedResult`는 R1, R2, R3 순서로 판정해 `{decision,ruleIds,reason}`을 돌려준다. R3은 `recordedResult`를 더한다.
  - R3은 intent의 상태가 `succeeded`나 `failed`이고 보낸 `status`와 같을 때, `state.results`에서 `requestId`가 intent와 같고 `fingerprintRequest({status,data})`가 같은 첫 항목을 찾는다. 이 파일의 `same`(`:19`)은 키 순서에 의존하므로 R3에 쓰지 않는다.
  - `runtime-exports.json`의 `verification.mjs`에 새 함수 두 개를 정렬 순서대로 추가한다.

- [ ] **6. `cooperative-cli.md`에 I22를 적용한다.** 예시 블록은 ` ```json prepare`, ` ```json result`, ` ```json record` 표시를 쓴다. 해시는 한 글자를 반복한 값으로 쓴다. `cooperative-cli-examples.test.mjs`에는 최종 검사 예시와 정리 기록 예시가 있는지 확인하는 단정을 추가한다.
- [ ] **7. 사본에서 아래 검사를 통과시킨다.**
- [ ] **8. G 단계에서 작업 공간의 `node scripts/build.mjs`를 실행한다.** Orchestrator가 알린 뒤에만 한다. 종료 코드와 `git status --porcelain`에 생성물이 나타나지 않음을 보고한다.

**필수 Tester 검사** (환경 변수 `ARC_RUN_GIT_INTEGRATION=1`)
- `T2-A`: `node --test tests/node/runtime-verification.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-external.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/runtime-ts-contract.test.mjs`
- `T2-B`: `node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-store.test.mjs tests/node/runtime-legacy-plan-amend.test.mjs tests/node/runtime-version-transition.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-target-preparation.integration.test.mjs`

관련 이유: A는 기준의 직접 테스트와 계약 테스트, B는 바꾼 모듈을 직접 실행하는 테스트이다.

**커밋:** `feat(runtime): 최종 Tester 재검증 흐름과 결과 기록 규칙 추가`

---

### Task T3: dispatch 차단, 최종 brief 목록, agent ID 검사

**목표:** spec 3절, 4.2절, 7절을 구현한다.

**Files**
- Modify: `src/runtime/role-routing.mts`, `role-dispatch-policy.mts`, `role-bridge.mts`, `src/mcp/tools.mts:218`
- Test: `tests/node/role-routing-dispatch.test.mjs`, `role-dispatch-policy.test.mjs`, `role-bridge-run.test.mjs`, `mcp-tools.test.mjs`
- 변경 없음: `role-dispatch-store.mts`(lease 형식 유지), `runtime-exports.json`(새 export를 만들지 않는다), `tools.mts`의 다른 설명(spec이 `:218`만 바꾼다)

**선행 작업:** 없음. **기준:** C-G1, C-G2, C-R3

- [ ] **1. 실패하는 테스트를 쓴다.**
  - `role-dispatch-policy`: `RELEASE_CONDITIONS.follow_up_task_tester`가 spec 3절의 문구와 같음
  - `role-routing-dispatch`: `planFixture`와 `fixtures/cooperative-assignment.mjs`로 cooperative 상태를 만들고 task에 `followUp: {findingIds: ['F1']}`를 넣는다. `mode: task` Tester는 hold이고 lease 수가 그대로다. 일반 task, `final` Tester, 다른 `taskId`, 상태 파일 없음, 깨진 상태 파일은 이 코드가 나오지 않는다
  - `role-routing-dispatch`: `initial`, `recheck`, `shard`의 `finalTesterBrief` 전체를 `deepEqual`로 비교한다. UI 표면이 있을 때의 `citations`, `task` Tester와 다른 역할과 hold 응답에는 키가 없음도 확인한다. 하나는 `runRequest`로 실제 프로세스를 거친다
  - `role-bridge-run`: spec 4.2의 값, 대소문자와 앞뒤 공백 변형, `---`, `???`, `...`, `<agent-id>`가 거부되고 `invalidFields`가 정확하며 lease가 `reserved`임. `agent-1`과 `pending-review-1`은 허용됨. 이미 `pending`으로 저장된 `running` lease는 `completed`로 끝낼 수 있음
  - `mcp-tools:1226`: 새 설명 문구
- [ ] **2. 사본에서 실패를 확인한다.**
- [ ] **3. 차단을 구현한다.** `hasPreparedCooperativeAssignment`의 읽기 부분을 `readCooperativeState(target,workflowId)`로 나눈다. 읽기나 검증에 실패하거나 `workflowId`가 다르면 `null`을 돌려준다. 새 함수 `isFollowUpTask(target,workflowId,taskId)`는 target이나 상태가 없으면 `false`이다. `:713`의 최종 Tester 분기 옆에서 `role==='arc_tester'&&assignment.mode==='task'`이고 follow-up이면 `codes.add('follow_up_task_tester')`를 한다. lock 안에서 파일을 새로 읽지 않도록 판정은 lock 전에 한다.
- [ ] **4. 최종 brief 목록을 구현한다.** `:806` 근처에서 `result.decision==='allow'`, `role==='arc_tester'`, `assignment.mode==='final'`이면 넣는다. 앞의 일곱 값은 상수 하나로 두고 범위별 값을 잇는다. `behaviorCheckFields`는 `shard`이면 `[]`이다. 이 함수는 export하지 않는다.
- [ ] **5. 자리표시자 검사를 구현한다.** `role-bridge.mts`에 export하지 않는 함수를 둔다.

```ts
const PLACEHOLDER_AGENT_IDS=new Set(['pending','unknown','tbd','todo','placeholder','none','null','undefined','na','n/a']);
const placeholderAgentId=(value:string)=>{
 const id=value.trim().toLowerCase();
 return PLACEHOLDER_AGENT_IDS.has(id)||/^[-?.]+$/.test(id)||id.startsWith('<')&&id.endsWith('>');
};
```

  `:228`에서는 기존 형식 검사를 통과한 값에만 적용하고, `:290` 뒤에 `event==='started'`일 때 `deny()`를 추가한다. 두 곳 모두 `started`에만 적용한다.
- [ ] **6. `tools.mts:218`의 설명을 바꾼다.** `Required with event started only. Use the agent ID returned by the spawn; a placeholder such as pending is denied.`
- [ ] **7. 사본에서 아래 검사를 통과시킨다.**

**필수 Tester 검사**
- `T3-A`: `node --test tests/node/role-dispatch-policy.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-bridge-observe-wait.test.mjs tests/node/role-observe.test.mjs tests/node/role-routing-anchor.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/status-labels.test.mjs tests/node/runtime-ts-contract.test.mjs`
- `T3-B`: `node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs`(`run-suites.mjs:5`의 직렬 파일)
- `T3-C`: `node --test --test-name-pattern="schemas drop dash properties|tools/list advertises the runtime input guides|routing guides match runtime key checks|routing guide values match runtime checks" tests/node/mcp-tools.test.mjs`. 이 네 테스트는 저장소 `MANIFEST.sha256`을 읽지 않는다. 전체 파일은 T5가 실행한다

관련 이유: 바꾼 모듈을 직접 import하거나 설명 문구를 고정한 테스트이다.

**커밋:** `feat(runtime): follow-up task의 task Tester 차단과 최종 brief 목록 추가`

---

### Task T4: 지침, 프로필, 정책 문장

**목표:** I22를 뺀 spec 8절 전체를 적용하고 문장 고정을 갱신한다.

**Files**
- Modify: `shared/skill/references/` 아래 `verification-common.md`, `commit-common.md`, `coordination-common.md`, `planning-common.md`, `handoff-prep-common.md`
- Modify: `{claude,codex,gemini,grok}/skill/SKILL.md`, `{claude,codex,gemini,grok}/skill/references/verification.md`
- Modify: `lib/prompts/agent-fragments.json`, `lib/policy/role-policy.json`
- 재생성: 네 플랫폼의 `SKILL.md`, 다섯 역할의 `agents/arc-*.md`, `references/{coordination,planning,handoff,handoff-prep,commit,verification}.md`의 관리 블록
- Test: `tests/node/fixtures/rule-pins.json`, `tests/node/rule-pins.test.mjs`, `tests/node/agent-fragments.test.mjs`, `tests/node/test-scope-contract.test.mjs`, `tests/test_harness_contract.py`
- 변경 없음: `README*.md`, `docs/harness-operation*.md`(이 흐름을 설명하지 않는다), `verification-common.md:120,122,145`(spec 8.5절)

**선행 작업:** 없음. **기준:** C-I1

- [ ] **1. 테스트와 고정 문장을 먼저 바꾼다.**
  - `rule-pins.json`: spec 8.5절의 12개 항목의 `text`를 새 문장으로 바꾼다. RP-416은 I2 전체, RP-580은 I8 전체를 쓴다. 기존 `id`, `doc`, `platforms`, `category`는 유지한다.
  - 새 항목은 아래 표대로 네 플랫폼 모두에 추가한다. `category`는 I17과 I21은 `prohibition`, 나머지는 `role-boundary`이다. `origin`은 spec 경로와 절이다.

| ID | 문장 | `doc` |
|---|---|---|
| RP-1085–1088 | I4, I5, I7, I9 | `verification` |
| RP-1089 | I11 첫 문장 | `commit` |
| RP-1090 | I13 | `coordination` |
| RP-1091 | I14 | `verification` |
| RP-1092 | I15 | `agent:planner` |
| RP-1093 | I16 | `agent:tester` |
| RP-1094–1096 | I17, I18, I19 | `verification` |
| RP-1097–1098 | I20, I21 | `coordination` |

  - `rule-pins.test.mjs:75`의 사라진 문장 테스트에 옛 문장을 추가한다.
    - `verification`: `A new failure from final verification follows Implementer → Tester;`, `every new failure is resolved through Implementer → Tester recheck`, `Final-mode Tester results are not cooperative checks`, `Prior Tester failures retain Implementer→Tester.`, `Separate unresolved Tester remains.`, `Before it, risk checks/final-mode Tester work`, `Final-mode Tester findings use Implementer → Tester`, `Tester findings and new failures from final verification follow Implementer → Tester before`
    - `core`: `Tester findings remain Implementer → Tester;`
    - `commit`: `Final Tester findings retain Implementer → Tester`
    - `agent:reviewer`: `including Implementer → Tester rechecks of its new failures`
    - `verification`, `commit`, `planning`, `handoff-prep`: `final Reviewer follow-up`
  - `test-scope-contract.test.mjs`: `:445`를 `final-mode results are recorded as cooperative checks`로 바꾸고 RP-580을 확인한다. `:454`의 제목은 `routes final verification failures to the final-mode Tester`, `:608`의 제목은 `cooperative lifecycle states the final follow-up task`로 바꾼다. 네 플랫폼에서 I12의 두 문장을 일부 구절로 확인한다.
  - `agent-fragments.test.mjs`: RP-1093이 Tester 1번 단계에서 RP-944 뒤에 있고, RP-1092가 Planner 프로필에 있는지 확인한다.
  - 새 문장 전체를 다른 테스트 파일에 옮기지 않는다. `pinText(id)`나 일부 구절을 쓴다(`rule-pins.test.mjs:136`).
  - `tests/test_harness_contract.py:70,95,102`에서 `final reviewer follow-up commit`만 `final follow-up commit`으로 바꾼다.
- [ ] **2. 실패를 확인한다.** `node --test tests/node/rule-pins.test.mjs`
- [ ] **3. 공통 문서에 I1–I11, I13, I14, I17–I21을 적용한다.** 교체는 spec이 적은 문장이나 구절만 바꾼다. `**Final mode**` 문단의 마지막 문장 순서(RP-415, 416, 1003, 1016, 417, 418)를 유지한다(`test-scope-contract.test.mjs:563-571`).
- [ ] **4. 플랫폼 문서, fragment, 정책에 I12, I15, I16과 I11의 정책 구절을 적용한다.**
- [ ] **5. `npm run update:role-policy`를 실행한다.** 관리 블록 밖의 변경이 spec에 적힌 것뿐인지 diff로 확인한다.
- [ ] **6. 아래 검사를 통과시킨다.** 작업 공간에서 실행한다. build는 하지 않는다.

**필수 Tester 검사**
- `T4-A`: `node --test tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/test-scope-contract.test.mjs tests/node/role-policy.test.mjs tests/node/plan-level-records-contract.test.mjs tests/node/run-mode-contract.test.mjs tests/node/composite-instructions.test.mjs tests/node/instruction-language.test.mjs`
- `T4-B`: `node --test --test-name-pattern="contracts have explicit destinations" tests/node/instruction-layout.test.mjs`(`SKILL.md` 크기. 이 파일의 해시 테스트는 T5에서 실행)
- `T4-C`: `node scripts/update-role-policy.mjs --check`
- `T4-D`: `python3 -B -m unittest tests.test_harness_contract`

관련 이유: 바뀐 문서와 정책을 데이터로 읽는 테스트와 정책 생성 검사이다. `SKILL.md`가 크기 한도를 넘으면 문장을 줄이지 말고 Orchestrator에 보고한다.

**커밋:** `docs(skill): 최종 단계 수정 흐름과 실수 방지 지침 반영`

---

### Task T5: 해시, golden, manifest 갱신

**목표:** 합친 상태의 고정 값을 한 번에 갱신하고, 바뀐 값이 예상한 것뿐임을 확인한다.

**Files**
- Modify: `tests/node/runtime-versions.test.mjs:11`, `tests/node/plan.test.mjs:227-236`, `tests/node/fixtures/instruction-contracts.json:175,179,190,195`
- 재생성: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**선행 작업:** T1, T2, T3, T4의 커밋. **기준:** C-V1의 해시 부분, C-S1, C-S2

- [ ] **1.** `node scripts/update-role-policy.mjs --check`가 통과하는지 본다.
- [ ] **2.** `node scripts/build.mjs`를 실행한다. 항상 정책 다음이다.
- [ ] **3.** `node --test tests/node/runtime-versions.test.mjs tests/node/instruction-layout.test.mjs tests/node/plan.test.mjs`의 실패를 확인한다. 실패한 항목은 `baselineHash`, 보호 해시 4개, `renderingBaseline`이어야 한다. 다른 실패가 있으면 멈추고 보고한다.
- [ ] **4.** 실제 값으로 그 항목만 고친다.
- [ ] **5.** `node tests/node/fixtures/installed-layout.mjs --diff`로 바뀐 파일을 확인한다. T2와 T4가 바꾼 지침, 프로필, 정책에서 나온 항목만 있어야 하고, 추가되거나 사라진 파일이 없어야 한다. 그 뒤 `--write`를 실행한다.
- [ ] **6.** `node scripts/update-manifest.mjs`를 마지막에 실행한다. diff에 `scripts/related-tests.mjs`가 없어야 한다.
- [ ] **7.** 아래 검사를 통과시킨다.

**필수 Tester 검사**
- `T5-A`: `node --test tests/node/runtime-versions.test.mjs tests/node/instruction-layout.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/manifest.test.mjs tests/node/package.test.mjs tests/node/related-tests.test.mjs tests/node/mcp-tools.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-core.test.mjs`
- `T5-B`: `node scripts/update-manifest.mjs --check`
- `T5-C`: `node scripts/update-role-policy.mjs --check`
- `T5-D`: `node scripts/check-installer-parity.mjs`
- `T5-E`: `node scripts/build-mcp.mjs --check`
- `T5-F`: `node scripts/build.mjs --check`
- `T5-G`: `python3 -B -m unittest tests.test_harness_contract tests.test_claude_payload tests.test_arc_policy`

Tester는 `node scripts/related-tests.mjs --stdin`에 T1–T4 커밋의 변경 파일을 넣어 빠진 고정 테스트가 없는지도 확인한다.

**커밋:** `test: 최종 흐름 변경에 맞춰 기준 해시와 설치 golden 갱신`

---

### Task T6: task mode 검색 규칙의 충돌 해소

**목표:** Tester 프로필과 공통 검증 지침의 "역의존성 검색 금지"와 "고정 테스트 검색"(I16)이 충돌하지 않게 한다.

**Files**
- Modify: `lib/prompts/agent-fragments.json:94`와 `shared/skill/references/verification-common.md:10`(spec I23), `tests/node/fixtures/rule-pins.json`(바뀐 문장이 든 항목만), `tests/node/plan.test.mjs`(`renderingBaseline` 8개)
- 재생성: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**선행 작업:** T5의 커밋. **기준:** C-I1의 I23, C-S1, C-S2

- [ ] **1.** `rule-pins.json`에서 바뀐 문장이 든 항목의 `text`를 새 문장으로 고치고 `rule-pins` 테스트가 실패하는지 본다.
- [ ] **2.** `agent-fragments.json`과 `verification-common.md`에 I23을 적용한다. 다른 문장은 바꾸지 않는다.
- [ ] **3.** `renderingBaseline`, golden(`--diff` 확인 뒤 `--write`), `MANIFEST.sha256` 순서로 갱신한다. golden에서는 Tester 프로필과 `verification-common.md`만 바뀌어야 한다.

**필수 Tester 검사**
- `T6-A`: `node --test tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/test-scope-contract.test.mjs tests/node/composite-instructions.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs tests/node/related-tests.test.mjs tests/node/role-policy.test.mjs`
- `T6-B`: `node scripts/update-manifest.mjs --check`
- `T6-C`: `node scripts/update-role-policy.mjs --check`
- `T6-D`: `python3 -B -m unittest tests.test_harness_contract tests.test_claude_payload tests.test_arc_policy`

**커밋:** `fix(prompts): task Tester의 고정 테스트 검색을 막던 규칙 충돌 해소`. 이 계획과 spec의 개정도 함께 담는다.

---

### Task FU1: 최종 검토 결함 I-1, M-1, M-2 수정 (follow-up)

**근거:** 최종 Reviewer `271df467`의 결과(`final-review-1:failure`)와 사용자 결정 U7.

**흐름:** 최종 검토가 시작된 뒤 Reviewer가 찾은 결함이므로 Implementer → Reviewer 재검증 순서로 고친다. task Tester와 최종 Tester는 배정하지 않는다. Implementer가 아래 관련 테스트를 직접 실행하고 결과를 보고한다.

**Files**
- Modify: `shared/skill/references/verification-common.md:52`(I24), `lib/prompts/agent-fragments.json:94`(I25), `src/runtime/cooperative.mts`의 `unrecordedResult`(4.1절 v4), `tests/node/runtime-cooperative.test.mjs`(C-F2), `tests/node/fixtures/rule-pins.json`(바뀐 문장이 든 항목만), `tests/node/plan.test.mjs`(`renderingBaseline`), `tests/node/runtime-versions.test.mjs`(`baselineHash`)
- 재생성: build 산출물(`node scripts/build.mjs`), `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**기준:** C-F1, C-F2, C-R1, C-R2, C-S1, C-S2

- [ ] **1.** C-F2 테스트를 먼저 추가하고 실패하는지 확인한다. `rule-pins.json`에서 해당 항목을 고친다.
- [ ] **2.** I24, I25, 4.1절 v4를 적용한다. 다른 문장은 바꾸지 않는다.
- [ ] **3.** build, `renderingBaseline`, `baselineHash`, golden(`--diff`로 확인한 뒤 `--write`), `MANIFEST.sha256` 순서로 갱신한다.

**Implementer가 실행할 검사**
- `FU1-A`: `node --test tests/node/runtime-cooperative.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/test-scope-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs tests/node/related-tests.test.mjs tests/node/cooperative-cli-examples.test.mjs`
- `FU1-B`: `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-workflow.integration.test.mjs`
- `FU1-C`: `node scripts/update-manifest.mjs --check`, `node scripts/update-role-policy.mjs --check`, `node scripts/build-mcp.mjs --check`, `node scripts/check-installer-parity.mjs`
- `FU1-D`: `python3 -B -m unittest tests.test_harness_contract tests.test_claude_payload tests.test_arc_policy`

**커밋:** `fix(runtime): 최종 검토 결함 수정과 재검증 기준 보완`. 이 계획과 spec의 개정도 같은 커밋에 넣는다. Reviewer는 stage된 상태에서 재검증한다.

---

## 추적표

### spec 10.1

| spec의 파일 | 작업 |
|---|---|
| `verification.mts`, `acceptance.mts`, `cooperative.mts`, `cooperative-schema.mts`, `evaluate.mts` | T2 |
| `role-routing.mts`, `role-dispatch-policy.mts`, `role-bridge.mts`, `src/mcp/tools.mts` | T3 |
| `external.mts`, `assignment.mts`, `role-dispatch-store.mts`, `bootstrap.mts` | 변경 없음 |
| `lib/runtime/**`, `lib/mcp/**`, `shared/skill/runtime/**` | G에서 생성, T5에서 다시 확인 |
| `scripts/related-tests.mjs`, `lib/installer/manifest.mjs` | T1 |
| `package.json` | 변경 없음 |
| `cooperative-cli.md` | T2(I22의 예시가 새 schema를 쓴다) |
| `verification-common.md`, `commit-common.md`, `coordination-common.md`, `planning-common.md`, `handoff-prep-common.md` | T4 |
| 네 플랫폼의 `SKILL.md`, `references/verification.md`, `agent-fragments.json`, `role-policy.json`, 관리 블록 | T4 |
| `README*.md`, `docs/harness-operation*.md` | 변경 없음 |
| `pinned-outputs.json`, `related-tests.test.mjs`, `manifest` 테스트 | T1 |
| `package` 테스트 | 변경 없음: 배포 목록이 그대로임을 기존 테스트가 확인한다 |
| `instruction-contracts.json`, `installed-layout-golden.json`, `runtime-versions`, `plan`, `MANIFEST.sha256` | T5 |
| `runtime-exports.json`, `runtime-verification`, `runtime-cooperative`, `runtime-acceptance`, `runtime-external`, `runtime-workflow.integration` | T2 |
| `role-routing-dispatch`, `role-dispatch-policy`, `role-bridge-run`, `mcp-tools` 테스트 | T3 |
| `rule-pins.json`, `test-scope-contract`, `agent-fragments` 테스트 | T4 |
| 표에 없던 파일: `tests/test_harness_contract.py`, `rule-pins.test.mjs` | T4 |
| 표에 없던 파일: `cooperative-cli-examples.test.mjs` | T2 |

### spec 10.2

| 기준 | 작업과 검사 |
|---|---|
| C-L1, C-L2, C-L3, C-L4, C-L5, C-L6 | T2-A |
| C-G1, C-G2 | T3-A, T3-B |
| C-R1, C-R2 | T2-A |
| C-R3 | T3-B, T3-C |
| C-D1, C-D2 | T2-A |
| C-M1, C-M2, C-M3 | T1-A |
| C-I1 | T4-A, T4-D |
| C-V1 | T2-A(전환), T5-A(표시 버전과 해시) |
| C-S1 | T5-B–T5-E |
| C-S2 | T5-A와 T5의 3·5·6단계 diff, FU1-A |
| C-F1, C-F2 | FU1-A, Reviewer 재검증 |

## 최종 검증

T5 커밋 뒤 깨끗한 HEAD에서 최종 Tester 1명이 `mode: final`, `finalScope: initial`, `uiSurfaces: ["none"]`으로 실행한다.

1. **계약 테스트:** `test-scope-contract`, `plan-level-records-contract`, `run-mode-contract`, `runtime-ts-contract`, `rule-pins`, `instruction-layout`, `tests/test_harness_contract.py`
2. **검사 스크립트:** T5-B–T5-F
3. **합친 관련 테스트:** T1-A, T2-A, T2-B, T3-A, T3-B, T4-A, T5-A, T5-G의 합집합에서 중복을 뺀다. T3-C와 T4-B는 T5-A의 전체 파일 실행에 포함된다. `role-bridge-run`과 `role-routing-dispatch`는 `--test-concurrency=1`의 별도 명령으로 실행한다. `ARC_RUN_GIT_INTEGRATION=1`, `ARC_MCP_SYSTEM=off`를 쓴다.
4. **다시 바뀐 파일:** T1–T4 Tester가 실행한 `manifest`, `package`, `runtime-ts-contract`, `instruction-layout`, `mcp-tools` 테스트는 T5가 바꾼 고정 값이나 다른 작업의 커밋에 영향을 받는다. 모두 3번에 들어 있다. 작업 사이에 함께 수정하는 파일은 없다.
5. **trigger 잠정 판단**

| trigger | 판단 | 대체 검사 |
|---|---|---|
| (1) 공유 모듈 | 해당. runtime, 정책, `manifest.mjs`를 여러 경로가 쓴다 | `gemini-bridge`, `grok-bridge`, `gemini-composite`, `grok-composite`, `host-gemini-grok`, `role-bridge-support`, `role-bridge-args`, `bridge-args-golden`, `role-dispatch-cleanup`, `role-supervisor-descendants`, `role-routing-install`, `native-host-service`, `anchor-flip`, `anchor-migration`, `capability-surfaces`, `platform-registry`, `install-mode-n-platform`, `upgrade-reapply`, `mcp-env`, `mcp-auth`, `mcp-management`, `mcp-server-process`, `runtime-cli`, `package-references`, `ui-skills` 테스트 |
| (2) 외부 변경 통합 | 해당 없음. 합친 커밋이 없다 | 없음 |
| (3) 의존성과 설정 | 해당 없음. `package.json`과 설정이 그대로다 | 없음 |
| (4) 공개 인터페이스 변경 | 해당 없음. 기존 export와 입력 키를 없애거나 바꾸지 않는다 | 없음 |

6. **최종 동작 확인** (도구: shell의 `node`. 앱이나 브라우저는 쓰지 않으며 gate가 필요 없다)

| 기준 | 진입점 | 입력과 범위 | 증거 |
|---|---|---|---|
| C-M1, C-M2 | `node scripts/related-tests.mjs` | `src/runtime/verification.mts lib/prompts/agent-fragments.json`, 같은 입력의 `--json`, 인자 없음, 절대 경로. 읽기만 한다 | 출력과 종료 코드 |
| C-L1, C-R1, C-D1 | `lib/runtime/command.mjs`의 `executeWorkflowRequest({command,cwd,workflowId,input})`. 사용 예: `runtime-git.integration.test.mjs:205-266` | scratch의 driver와 임시 Git 저장소. 최종 검사 실패부터 최초 최종 검토까지 실행하고, 없는 intent의 결과와 정리 기록을 보낸다. 사용자 HOME과 이 worktree에는 쓰지 않는다 | 요청과 응답의 JSON 로그, 임시 저장소의 커밋 목록 |

지침 변경은 화면이나 명령으로 확인할 동작이 없으므로 테스트로만 확인한다.

**전체 회귀:** 사용자가 승인하지 않았으므로 필수 검사가 아니다. Orchestrator는 최종 Tester를 배정하기 직전에 실행 여부를 사용자에게 묻는다(2026-12-20 사용자 지시). 권장은 실행하지 않는 것이다. 실행하기로 하면 Tester에게 맡긴다. 바꾼 모듈의 직접 소비자를 위 목록이 다루고, 완료를 늦추지 않기 때문이다. 다만 목록 밖의 간접 영향은 확인하지 못한 채 남는다.

**개정(v2):** 사용자가 전체 회귀 실행을 승인했다. 최종 Tester는 T6 커밋 뒤의 HEAD에서 실행한다. `ps`가 필요해 건너뛴 테스트 4개는 사용자 선택에 따라 Orchestrator가 host에서 실행한다.

**최종 Reviewer:** 최종 Tester 작업이 끝난 뒤 base..HEAD 전체를 한 번 검토한다. 결함은 Implementer → Reviewer 순서로 고친다.

**개정(v4):** 최종 Tester는 통과했다. 최종 Reviewer가 결함 4건을 찾았고, 사용자 결정 U7에 따라 3건을 FU1에서 고친다. Tester 환경에서 건너뛴 테스트 12개(`ps` 11개, Unix socket 1개)는 사용자 선택에 따라 FU1 커밋 뒤 Orchestrator가 host에서 실행한다.

## 남은 위험

| 위험 | 대응 |
|---|---|
| 임시 사본에서 build나 테스트가 안 될 수 있다 | 시작할 때 확인하고, 안 되면 T2와 T3만 순서대로 진행한다 |
| T2와 T3을 합쳤을 때만 나는 오류를 사본에서 볼 수 없다 | G의 전체 컴파일과 W2의 작업 공간 테스트에서 확인한다 |
| 동시 실행의 부하로 시간에 민감한 T3-B가 실패할 수 있다 | 다른 Tester가 끝난 뒤 실패한 파일만 따로 한 번 실행해 구분하고, 두 결과를 모두 보고한다 |
| Python 테스트의 현재 통과 여부를 확인하지 않았다 | 실패하면 Tester가 이 변경 때문인지 기존 실패인지 구분해 보고한다 |
| T1–T4 커밋만으로는 설치 payload 검증이 통과하지 않는다 | T5까지 한 묶음으로 본다. 중간 커밋에서 배포하지 않는다 |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | 고정 값 갱신을 T5로 분리 | 여러 작업이 같은 파일을 쓰지 않게 하고, 값은 합친 상태에서만 정해진다 |
| PJ2 | I22를 T2에 배치 | 예시 테스트가 새 schema로 검증한다 |
| PJ3 | `tests/test_harness_contract.py`를 T4에 추가 | 승인된 I11의 구절을 고정하고 있어 함께 바꿔야 한다. 새 제품 결정은 아니다 |
| PJ4 | `runtime-workflow.integration:173-174`를 R1에 맞춰 수정 | 승인된 R1의 직접 결과이다. 다른 unresolved 항목이 hold를 유지한다는 원래 목적은 남긴다 |
| PJ5 | `bridge-args-golden.json`을 등록하고 `upgrade-snapshot-scope`를 `ignored`에 추가 | spec 6.3의 규칙 2를 만족해야 한다 |
| PJ6 | `directory` 검색은 바로 위 디렉터리만 | 더 위까지 찾으면 관계없는 결과가 많아진다 |
| PJ7 | `finalScope: initial`에서 빈 `findingIds`는 허용 | 결함을 지정하지 않은 것과 뜻이 같다 |
| PJ8 | `-`, `?`, `.`를 섞은 값도 자리표시자로 거부 | 실제 agent ID가 될 수 없다 |
| PJ9 | `verification.mts` 입력에서는 세 테스트 중 `runtime-versions`만 요구 | 설치 golden과 `plan` 테스트는 이 모듈의 내용을 담지 않는다. spec의 "각각 해당하는 만큼"을 따른다 |

열린 결정은 없다.

## 개정 이력

| 버전 | 시각 | 구분 | 영향 작업 | 이유 |
|---|---|---|---|---|
| v1 | 2026-12-20 22:01 KST | 최초 계획 | T1–T5 | 최초 작성, 사용자 승인 |
| v2 | 2026-12-20 22:36 KST | 계약 변경 | T6, 최종 검증 | T5 검증에서 찾은 지침 충돌을 고치고 전체 회귀 결정을 반영, 사용자 승인 |
| v4 | 2026-12-21 | 계약 변경 | FU1, 최종 검증 | 최종 검토 결함 I-1, M-1, M-2 수정, 사용자 승인 |
| v3 | 2026-12-20 22:39 KST | 계약 변경 | T6 | 같은 금지 문장이 `verification-common.md:10`에도 있어 T6의 파일에 추가. 사용자가 승인한 문장은 그대로다 |
