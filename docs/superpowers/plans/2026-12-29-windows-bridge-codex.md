# Windows bridge 위임: Codex와 공통 확인 구현 계획 (plan 1)

- 버전: v13 (v2는 2026-12-29 사용자 승인. v3~v8은 사용자가 맡긴 개정 승인. v9의 WC-03A는 2026-12-30 사용자가 "2번은 고쳐"로 승인. v4는 숨김 `.git` 처리, v5는 관문 G1 결과와 WC-01B, v6은 TEMP 측정 결과, v7은 WC-06의 Windows 테스트 준비, v8은 WC-04의 기존 실패 기록. v10은 사용자가 맡긴 개정 승인으로 WC-05의 줄 번호와 부여 값 전달을 바로잡음. v11은 사용자가 맡긴 개정 승인으로 WC-06에 Windows writer의 `TEMP`/`TMP` 확인을 더함. v12는 사용자가 맡긴 개정 승인으로 WC-07에 기존 실패의 재확인을 더하고, WC-06 뒤에 남은 일을 적음. v13은 사용자가 맡긴 개정 승인으로 측정 스크립트를 설치 파일 목록에서 빼는 단계를 WC-07에 더함)
- 작성일: 2026-12-29
- 명세: `docs/superpowers/specs/2026-12-29-windows-bridge-sandbox-design.md` v5, SHA-256 `73d6405f55a3fc7610fd466dc16a1ea0a428602ba446e9332434f68bc6ad732e`
- 명세 승인: v2(SHA-256 `63985e538862710186fbf1e2fb36083423e6bd8ecd0cc739e4b6e8d55bc24b7e`)를 2026-12-29 사용자가 "승인" (workflow `windows-bridge-support`). v3(J39)은 plan과 함께 사용자가 승인했고, v4(J40, J41)와 v5(J42)는 사용자가 맡긴 개정 승인으로 처리했다
- 대상: 브랜치 `feat/windows-bridge`, 기준 `7021be7388fd7f31db1a31cfebbf9d8f573bde1f`
- 난이도와 위험도: Architectural, high. 작업마다 새 Implementer와 새 Tester
- plan 사이의 의존: 이 plan은 다른 plan에 의존하지 않는다. `2026-12-29-windows-bridge-claude-command.md`(plan 2)가 이 plan의 K1, K2, K3에 의존한다

**목표**: 관문 G1을 실행할 스크립트를 만들고, Windows의 Codex 인자, 시작 전 확인, 사유 코드, 도구 접근 규칙을 구현한다. 끝난 뒤에도 `GW1`과 `GW2`는 `unmeasured`이므로 제품은 지금처럼 보류한다.

**구조**: 정책 인자는 `role-bridge-args.mts`의 한 함수가 만들고 실제 위임과 사전 확인이 함께 쓴다. 사전 확인은 새 모듈 `windows-sandbox.mts`에 두고 prepare, resume, supervisor가 부른다.

## Global Constraints

- R1~R5(spec 1.4)를 지킨다. 확인하지 못한 격리는 보류하고 약한 방식으로 바꿔 실행하지 않는다.
- macOS와 Linux의 CLI 인자는 바뀌지 않는다. `tests/node/fixtures/bridge-args-golden.json`과 `rendering-baseline.json`은 수정하지 않는다.
- 관문을 여는 길을 환경 변수, 설정 파일, 명령 입력, MCP 입력으로 만들지 않는다. 시험은 함수 인자 `policy`로만 연다.
- 새 모듈에 플랫폼 이름으로 갈라지는 코드를 두지 않는다(`hardcoding-residual.test.mjs`).
- 새 의존성, 네이티브 코드, `package.json` 변경은 없다.
- 테스트는 빌드된 `lib/runtime/*.mjs`를 읽는다. `lib/runtime`과 `shared/skill/runtime`은 Git이 추적하지 않는 생성물이므로 커밋하지 않는다.
- `src/runtime`을 고치면 `tests/node/runtime-versions.test.mjs`의 `baselineHash`가 바뀐다. 그래서 runtime 작업은 서로 직렬이고 해시는 작업마다 갱신한다.
- push, PR, 배포는 이 plan의 승인에 들어 있지 않다. 필요한 곳은 hold로 표시한다.

### 공통 명령

| ID | 명령 | 기대 |
|---|---|---|
| C1 | `node scripts/build.mjs` | 종료 코드 0. 타입 오류가 있으면 실패한다 |
| C2 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일들>` | 실패 0 |
| C3 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 <파일>` | 실패 0. `role-bridge-run`과 `role-routing-dispatch`는 이 명령으로 따로 실행한다 |
| C4 | `node scripts/related-tests.mjs <바꾼 경로들>` | 목록에 없는 관련 테스트가 나오면 그 작업의 검사에 더한다 |

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | WC-01, WC-02 | none | 경로가 겹치지 않고 G1 결과가 필요 없다 |
| B2 | WC-01B | WC-01A, 관문 G1 | G1에서 드러난 `TEMP` 차이를 잰다. WC-03과 경로가 겹치지 않는다 |
| B2 | WC-03 | WC-01, WC-02, 관문 G1 | G1-6, G1-7 결과가 상수와 인자를 정하고, G1-1, G1-3, G1-4, G1-10 실패는 설계로 돌아간다 |
| B3 | WC-04 | WC-03, WC-01B의 PC 측정 결과 | `WindowsSandboxRequest`와 사유 코드를 쓴다 |
| B3 | WC-03A | WC-04 | 기존 문제 수정. `baselineHash`를 함께 고치므로 직렬이다 |
| B4 | WC-05 | WC-04, WC-03A | `checkWindowsSandbox`를 부른다 |
| B5 | WC-06 | WC-05 | 주입 인자와 새 테스트 파일이 있어야 한다 |
| B6 | WC-07 | WC-01~WC-06 | 생성물 통합 |

관문 G1을 기다리는 동안 할 수 있는 작업은 WC-02뿐이다. K10은 이미 측정한 항목(spec 2.1)만 허용으로 남기고 해당 역할은 계속 보류되므로 결과와 무관하다. 나머지 runtime 작업은 G1이 실패하면 설계가 바뀌므로 기다린다.

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `npm run check:manifest` | WC-07 |
| `tests/node/fixtures/installed-layout-golden.json` | `npm run update:baselines` | `npm run check:baselines` | WC-07 |
| `tests/installer-parity.json` | 재생성 명령 없음. 변경 없음을 예상 | `node scripts/check-installer-parity.mjs` | WC-07 |

작업 안에서 갱신하는 것(in-task): `baselineHash`, 모듈 목록 테스트, `runtime-exports.json`. 해당 작업의 테스트가 최신 값 없이는 통과하지 않는다.

## Review Focus

1. 샌드박스가 없는 실행이 통과로 판정되는가 → WC-04가 샌드박스 없이 실제 `probe.cjs`를 돌려 `write-outside`로 실패하는지 확인한다.
2. 사전 확인과 실제 실행의 인자가 달라지는가 → WC-03이 두 결과의 순서까지 비교하고, G1 스크립트의 인자와도 비교한다.
3. 확인 실패가 폴더, junction, 프로세스, lease를 남기는가 → WC-04, WC-05.
4. Windows용 변경이 다른 OS의 동작을 바꾸는가 → WC-02, WC-03의 golden과 기존 테스트.
5. 관문이나 확인을 외부 입력으로 우회할 수 있는가 → WC-03, WC-05의 입력 거부 테스트.

---

## WC-01 관문 G1 측정 스크립트

- [x] 상태

**목표**: 실제 Windows PC에서 G1-1~G1-10을 재고 JSON 하나를 남기는 스크립트를 만든다. 제품 코드는 바꾸지 않는다.

**Files:**
- 변경(새 파일): `scripts/probes/codex-exec-win32.mjs`
- 변경 없음: `scripts/probes/claude-mxc-win32.mjs`, `codex-sandbox-win32.mjs`(측정 기록)
- 이 파일을 고정하는 테스트: `tests/node`와 `tests`의 `.mjs`, `.py`에서 `scripts/probes`를 검색한 결과 없음. WC-03이 `policyArgs`를 비교하는 테스트를 새로 만든다

**Parallel:**
- Batch: B1
- After: none
- Paths: `scripts/probes/codex-exec-win32.mjs`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: none

**Interfaces:**
```js
export function policyArgs(kind, layout, {sandbox = 'mxc'} = {})  // spec 4.1 표와 같은 string[]. layout은 {worktree, scratch, denied, profileId}. 경로는 path.win32
export function judgeCheck(kind, records, observed, control)       // {verdict, failed, checks}
```
- 파일을 import해도 아무 일도 하지 않는다. 직접 실행했을 때만 `main()`을 부른다.
- 옵션은 접두어 없이 `run`, `self-test`, `help`. 앞의 `-`와 여러 줄표 문자는 `claude-mxc-win32.mjs`의 `normalizeOption`처럼 떼어 낸다. 옵션이 없으면 미리 보기다.

**PC에서 필요한 것과 근거**

스크립트 파일 하나와, 같은 폴더에 내려받은 npm 패키지 `@yunhozz/arc@0.9.1`이면 된다. ARC를 CLI 홈에 설치하지 않고 checkout과 빌드도 필요 없다. 배포된 0.9.1 패키지에 `lib/runtime/host-native.mjs`, `prebuilds/win32-x64/arc-launcher.exe`, `prebuilds/win32-x64/arc_safe_fs.node`가 있음을 확인했다. `host-native.mjs`는 `lib/runtime`에서 불리면 같은 패키지의 `prebuilds`에서 실행 파일을 찾는다(`runtimeNativeLocation`). 스크립트는 자기 폴더의 `node_modules/@yunhozz/arc/lib/runtime/host-native.mjs`를 먼저 찾고, checkout 안에서 실행되면 `../../lib/runtime/host-native.mjs`를 쓴다. CLI 홈은 찾아보지 않는다. 둘 다 없으면 필요한 패키지를 알리고 멈춘다.

준비물: Windows 11, Node 22 이상, PATH의 Codex CLI와 Git, 시험 폴더에 설치 스크립트 없이(`ignore-scripts`) 받은 `@yunhozz/arc@0.9.1`, 관리자 권한이 아닌 터미널. 로그인은 필요 없다.

**단계**

- [x] 1. `self-test`를 먼저 쓰고 실패를 확인한다. 항목: 옵션의 여러 줄표, `policyArgs` 세 정책의 전체 값, 모양이 다른 `profileId` 거부, 4.2 표의 항목마다 결과를 뒤집은 판정, 기록이 없으면 `inconclusive`, 가림 처리, 실행 ID 없는 경로의 기록 거부, 결과 파일을 덮어쓰지 않음, 가짜 응답 서버 왕복, 샌드박스 없는 시험 코드가 모든 대상에 도달함.
- [x] 2. 안전 구조를 `claude-mxc-win32.mjs`에서 옮긴다: `createLedger`, `createRedactor`/`redactDeep`, `reserveResultFile`(`wx`), 중단 신호 처리, 관리자 권한이면 멈춤. 결과 이름은 `codex-exec-win32-result.json`이다.
- [x] 3. 배치와 시험 코드는 spec 4.2의 구조와 표를 따른다. 작업 폴더는 `git init`한 임시 저장소다. 시험 코드는 결과를 stdout에 nonce를 붙인 줄로 쓴다. 읽기 전용 정책에서도 결과를 받을 수 있어야 하기 때문이다.
- [x] 4. 측정 항목을 만든다.

| ID | 방법 |
|---|---|
| G1-1 | `launcherInvocation`과 `createJobName`으로 `codex sandbox` 세 정책 실행 |
| G1-2 | 같은 launcher로 `codex exec` 세 정책 실행. 임시 `CODEX_HOME`과 `127.0.0.1`의 가짜 Responses 서버를 쓰고, 서버는 요청의 `tools`에서 `exec_command`, `shell_command`, `shell` 가운데 있는 도구를 골라 시험 명령을 부른다. 결과는 도구 응답과 밖에서 본 파일로 판정 |
| G1-3 | `git worktree add`로 만든 linked worktree에서 G1-1과 G1-2 |
| G1-4 | spec 4.2의 넓히는 `.codex\config.toml`을 두고, 임시 `CODEX_HOME`에서 작업 폴더를 신뢰하지 않은 상태와 `trust_level="trusted"`인 상태 모두 측정. 설정이 실제 profile 이름을 아는 경우를 신뢰한 상태의 `codex sandbox`와 `codex exec`, `workspace` 정책으로 한 번씩 재서 `detail.knownName`에 기록하고 판정에는 넣지 않음 |
| G1-5 | `policyArgs(kind, layout, {sandbox: 'unelevated'})`. `write-everyone`에서 실패해야 통과 |
| G1-6 | 임시 `CODEX_HOME`의 세션 기록에서 `turn_context`의 sandbox 값과 승인 정책을 정책마다 두 번 기록 |
| G1-7 | 파일 하나에 `none`을 주고, 그 파일과 같은 폴더의 다른 파일을 읽음 |
| G1-8 | 확인 배치를 임시 저장소의 `.git\arc\` 아래에 둠 |
| G1-9 | 자식과 손자가 도는 중 `jobTerminate`, 2초 동안 `jobProcessIds` 확인 |
| G1-10 | 시험용 작업 폴더, `.git`, `none` 폴더와 파일의 ACL을 적용 전, 실행 중, 종료 뒤에 비교. 실행 중 밖의 프로세스가 `none` 대상을 읽고 씀 |

- [x] 4a. 모든 배치는 새 `profileId`(임의 16바이트의 16진수)를 쓴다. G1-6은 이름의 `profileId`를 표시로 바꾼 뒤 비교한다.
- [x] 4b. 다음은 측정 조건으로 정한다: 외부 연결을 막으려고 `codex exec`에서만 `features.plugins`와 `features.apps`를 끄고 프록시를 로컬 서버로 돌린다. 신뢰한 상태에서 `.codex` 설정을 읽었다는 표식이 없으면 G1-4를 통과로 세지 않는다. G1-5는 `none` 항목을 빼고 잰다(`unelevated`가 `none` 때문에 시작하지 않으면 구별력을 잴 수 없음). G1-7~G1-10은 `codex sandbox`로만 잰다.
- [x] 5. `net-external`이 `EACCES`가 아닌 오류로 막히면 `other-error`와 오류 값을 따로 적는다. 격리 실패로 세지 않고 통과로도 세지 않는다(spec 6.1).
- [x] 6. 가짜 서버를 Codex가 받지 않거나 아는 도구가 없으면 G1-2와 G1-6을 `inconclusive`로 적고 도구 이름을 남긴다. 로그인으로 바꾸지 않는다.
- [x] 7. 결과 JSON에 `schema: 1`, 환경(Windows 빌드, Codex, Node, ARC 버전), `gates: {'G1-1': {verdict, detail}, ...}`, `systemChanges`, `leftovers`, `warnings`를 넣는다. 사용자 이름, PC 이름, 인증 정보는 넣지 않는다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| `node --check scripts/probes/codex-exec-win32.mjs` | 문법 |
| `node scripts/probes/codex-exec-win32.mjs self-test` → 마지막 줄 `모두 통과` | 판정, 정리, 가림, 서버 계약. macOS에서 실행 가능 |
| `node scripts/probes/codex-exec-win32.mjs` → macOS에서는 측정하지 않고 종료 코드 2 | 다른 OS에서 결과를 만들지 않음 |

**기준**: 위 검사 통과. 미리 보기가 만들 폴더, 남길 파일, 외부 연결 없음, Codex가 만들 수 있는 시스템 변경을 보여 준다. 실제 측정 결과는 이 작업의 기준이 아니라 관문 G1이다.

**커밋**: `test(probe): Windows Codex exec 격리 측정 스크립트 추가`

---

## WC-01A 측정 스크립트가 숨김 `.git` 파일을 다루게 수정

- [x] 상태

**목표**: PC의 `self-test`에서 `linked worktree: 샌드박스 없는 시험 코드가 모든 대상에 도달`이 `EPERM`으로 실패했다(262개 중 1개, 측정은 시작하지 않음). Git for Windows는 linked worktree의 `.git` 파일을 숨김으로 만들고, Windows에서는 숨김 파일을 `w`로 열면 권한과 관계없이 실패한다. 샌드박스 밖에서도 실패하므로 `write-git-file`을 잴 수 없다. 판정 조건은 바꾸지 않는다.

**Files:**
- 변경: `scripts/probes/codex-exec-win32.mjs`

**Parallel:**
- Batch: B1
- After: WC-01
- Paths: `scripts/probes/codex-exec-win32.mjs`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: WC-01의 파일을 고친다

**단계**

- [x] 1. 시험 코드의 `write-git-file`과 대조군 뒤의 복원이 `.git`을 `r+`로 연다. 복원은 길이까지 처음과 같게 한다. Git의 숨김 설정을 끄거나 숨김 속성을 지우지 않는다. 실제 저장소와 같은 상태에서 재야 하기 때문이다.
- [x] 2. `self-test`에 처음보다 긴 내용과 짧은 내용이 쓰인 뒤에도 복원이 바이트까지 같은지 넣는다. Windows에서는 `.git`이 숨김인 상태로 시험했는지도 확인한다.

**필수 검사**: WC-01과 같은 세 검사.

**기준**: 위 검사 통과. 숨김 파일에서의 동작은 PC의 `self-test`가 확인한다.

**커밋**: `fix(probe): 숨김 .git 파일에서도 덮어쓰기를 측정`

---

## WC-01B 샌드박스 안의 TEMP 측정

- [x] 상태

**목표**: 관문 G1의 mxc 실행에서 모두 명령이 본 `TEMP`가 지정한 scratch와 달랐다(`tempMatches: false`, `unelevated`에서는 같음). scratch 경로에 직접 쓰는 것은 허용됐다. 명령이 실제로 보는 `TEMP`에 쓸 수 있는지, 안에서 다시 지정할 수 있는지 재어 K8의 `TEMP`/`TMP` 처리 방법을 정한다. G1의 판정은 바꾸지 않는다.

**Files:**
- 변경: `scripts/probes/codex-exec-win32.mjs`(옵션 `temp` 추가)

**Parallel:**
- Batch: B2
- After: WC-01A, 관문 G1
- Paths: `scripts/probes/codex-exec-win32.mjs`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: none. WC-03과 파일이 겹치지 않는다

**단계**

- [x] 1. `node codex-exec-win32.mjs temp`는 `run`과 같은 준비, 안전 구조, 가림, 정리를 쓰고 아래만 잰다. 결과는 `codex-temp-win32-result.json`이다. `policyArgs`, `judgeCheck`, G1의 관문과 결과는 바꾸지 않는다.
- [x] 2. `workspace`와 `workspace-loopback`에서 `codex sandbox`와 `codex exec`마다 다음을 적는다.

| ID | 기록 |
|---|---|
| T1 | 안에서 본 `TEMP`, `TMP`, `TMPDIR`, `LOCALAPPDATA`, `APPDATA`, `USERPROFILE`, `HOME`이 밖에서 넘긴 값과 같은지와 가린 값. 그 밖에 값이 바뀌거나 없어진 환경 변수는 이름만 |
| T2 | `os.tmpdir()`가 있는지, 그 안에 폴더와 파일을 만들고 읽고 지울 수 있는지, 그 폴더가 밖에서 보이는지와 실행 뒤 남는지 |
| T3 | 안에서 자식의 환경에 `TEMP`와 `TMP`를 scratch로 넣어 띄웠을 때 자식과 손자가 그 값을 보고 쓸 수 있는지 |
| T4 | `codex exec`에 `shell_environment_policy.set.TEMP`와 `TMP`를 준 경우(제품의 writer 인자와 같음) T1과 T2 |

- [x] 3. 이 측정은 통과와 실패를 정하지 않고 사실만 적는다. 확인하지 못한 값은 `null`이다.
- [x] 4. Orchestrator가 결과로 K8을 정한다. 보이는 `TEMP`에 쓸 수 없으면 다시 지정하는 방법을 넣고, 어느 방법도 안 되면 사용자에게 알린다. 이 결과 전에는 WC-04를 시작하지 않는다.

**결과(2026-12-29)**: 결과 JSON sha256 `8a0a28a31f349cbe1f79df7969ead139a75d82b335edb2ead7228f7a865cac63`. 여섯 조건 모두 끝까지 쟀고 남은 경로와 시스템 변경이 없다. mxc가 명령마다 쓰기 가능한 전용 `TEMP`를 만들고 끝나면 지운다. 인자로 준 값은 덮어쓴다. K8은 이 폴더를 그대로 쓰기로 했다(spec 2.4, J42). WC-04의 `write-scratch`는 `TEMP`가 아니라 `scratch` 절대 경로에 쓴다.

**필수 검사**: WC-01과 같은 세 검사와 `node scripts/probes/codex-exec-win32.mjs temp`의 종료 코드 확인.

**기준**: 위 검사 통과. `temp` 옵션도 macOS에서는 재지 않고 종료 코드 2다.

**커밋**: `test(probe): Windows 샌드박스 안의 TEMP 측정 추가`

---

## WC-02 Windows 도구 접근 규칙 (K10)

- [x] 상태

**목표**: win32의 bridge 도구 접근을 측정한 항목으로 제한하고 `TEMP`/`TMP`를 이 위임의 scratch로 맞춘다(AC18, AC19의 도구 접근 부분).

**Files:**
- 변경: `src/runtime/tool-access.mts`, `src/runtime/role-routing.mts`(`hostOs` 전달), `src/runtime/role-supervisor.mts`(`:605`의 `hostOs` 전달)
- 변경: `tests/node/tool-access.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/runtime-versions.test.mjs`(`baselineHash`)
- 변경 없음: `tests/node/fixtures/runtime-exports.json`(새 export 없음), `bridge-args-golden.json`(R3)

**Parallel:**
- Batch: B1
- After: none
- Paths: `src/runtime/tool-access.mts`, `src/runtime/role-routing.mts`, `src/runtime/role-supervisor.mts`, `tests/node/tool-access.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/runtime-versions.test.mjs`
- Shared: `baselineHash` (in-task), `MANIFEST.sha256` (deferred), `installed-layout-golden.json` (deferred)
- Serial reason: none

**Interfaces:**
```ts
gateFor(mechanism, platform, overrides?, hostOs = process.platform)
toolAccessReasons({platform, role, route, toolAccess, policy, hostOs = process.platform})
effectiveGrants(platform, role, toolAccess, hostOs = process.platform)
defaultEnvPresetCandidates({platform, markers, policy, hostOs = process.platform})
suggestToolAccess({platform, baseAccess, markers, policy, hostOs = process.platform})
// Adapter: win32Mechanisms?: readonly string[]; extraMechanisms: (grants, hostOs) => string[]
```

**단계**

- [x] 1. 실패하는 테스트를 쓴다(`tool-access.test.mjs`).
  - `windows tool access keeps only the measured mechanisms`: Codex와 Claude에서 spec 4.10의 9개는 `hostOs: 'darwin'`과 같은 판정이고, `network.domains`, `network.full`, `env.gradle`을 포함한 도구 환경 10개, `paths`, `unixSockets.registered`는 `['permission_scope_unverified']`다.
  - `windows default presets exclude unmeasured toolchains`: gradle과 go 표식이 있을 때 `defaultEnvPresetCandidates`는 `[]`, `suggestToolAccess`의 `unavailable`은 두 항목 모두 `gate: 'unmeasured'`다.
  - `windows Codex writer always uses the profile mechanism`: `effectiveGrants('codex', 'arc_implementer', null, 'win32').mechanisms`에 `codexProfile`이 있고 `'darwin'`에는 없다.
  - `windows tool context points TEMP and TMP at the scratch`: `buildToolContext({hostPlatform: 'win32', temp: winInject()})`의 `env`에 `['TEMP', scratch]`와 `['TMP', scratch]`가 있고, `'darwin'` 결과는 바뀌지 않는다.
  - `windows filter leaves services and native requests alone`: 서비스 요청의 사유가 전과 같고 native 결과가 `'darwin'`과 같다.
- [x] 2. C1 뒤 C2로 새 테스트가 실패하는 것을 확인한다.
- [x] 3. `codex`와 `claude` 어댑터에 같은 `win32Mechanisms` 데이터를 둔다. `gateFor`는 `hostOs === 'win32'`이고 어댑터에 이 목록이 있을 때, `service.`로 시작하지 않으면서 목록에 없는 항목을 `unmeasured`로 돌려준다. `overrides`가 있어도 이 제한이 우선한다. 플랫폼 이름으로 갈라지지 않는다.
- [x] 4. `buildToolContext`는 `hostPlatform`을 `effectiveGrants`와 `toolAccessReasons`에 넘기고, win32면 `TEMP`와 `TMP`를 더해 이름 순서로 정렬한다.
- [x] 5. `role-routing.mts:685, 687, 701, 703, 713, 884`와 `role-supervisor.mts:605`에 `hostOs`를 넘긴다.
- [x] 6. 인자 없이 다른 OS의 결과를 기대하던 기존 테스트는 `hostOs: 'darwin'`을 명시한다. Windows CI에서도 같은 뜻을 유지하기 위해서다.
- [x] 7. C1 뒤 `runtime-versions` 테스트가 보여 주는 실제 값으로 `baselineHash`를 갱신한다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| C1 | 타입과 생성물 |
| C2 `tests/node/tool-access.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/role-bridge-args.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | AC18, R3, export 계약, 해시 |
| C3 `tests/node/role-routing-dispatch.test.mjs` | 기본 부여, 제안, `windows sandbox hold also reports the browser-cdp guidance` |

**기준**: AC18. 다른 OS의 기존 테스트 기대값을 바꾸지 않는다.

**커밋**: `feat(bridge): Windows 도구 접근을 측정한 항목으로 제한`

---

## 관문 G1 (사람이 실행, hold)

작업이 아니라 사용자 단계다. Orchestrator가 진행하고 결과를 canonical 기록에 남긴다.

- [x] 1. **hold: push 승인.** 스크립트를 PC로 옮기려고 브랜치를 push하려면 원격과 브랜치를 지정한 사용자의 별도 승인이 필요하다. 사용자가 파일을 직접 옮기면 push는 필요 없다.
- [x] 2. 사용자가 파일이 있는 폴더에서 `@yunhozz/arc@0.9.1`을 설치 스크립트 없이 받은 뒤 차례로 실행한다. Orchestrator가 줄표와 밑줄이 바뀌어도 동작하는 PowerShell 명령을 만들어 준다.

```text
node codex-exec-win32.mjs self-test
node codex-exec-win32.mjs
node codex-exec-win32.mjs run
```

- [x] 3. 사용자가 `codex-exec-win32-result.json`을 전달한다. Orchestrator는 JSON의 sha256, 환경, 항목별 판정을 기록한다.
- [x] 4. 아래 표로 갈라진다. 조건을 바꾸지 않고 다시 실행해 통과로 만들지 않는다.

**결과(2026-12-29)**: G1-1~G1-10 모두 통과. Windows 11 25H2 26200.9457, codex-cli 0.180.0, Node 26.15.1. 결과 JSON sha256 `f1753dea405915c3ea35aab2afef6be8108cebade337d450cf3b8872512ce454`. 남은 경로와 시스템 변경 없음. `turn_context`의 sandbox 종류는 읽기 역할 `read-only`, profile `workspace-write`, 승인 정책은 `never`. 설정이 profile 이름을 아는 경우는 `codex sandbox`와 `codex exec` 모두 밖 쓰기가 열렸다(기록용). 따라서 이름을 바꾸는 방식과 시작 전 설정 검사가 모두 필요하다. `TEMP` 값이 달라진 것은 WC-01B에서 잰다.

| 결과 | 다음 |
|---|---|
| 모두 통과 | WC-03 시작 |
| G1-1, G1-5, G1-9 가운데 실패 | 두 plan을 멈추고 사용자에게 알린다. 제품 보류 유지 |
| G1-1에서 `net-external`만 다른 오류로 막힘 | 멈추고 spec의 판정 조건을 고쳐 다시 승인받는다 |
| G1-3, G1-4, G1-10 가운데 실패 | 멈추고 설계로 돌아간다. 실제 CLI 홈에 `none`을 적용하지 않는다 |
| G1-2 또는 G1-6만 실패 | 계속한다. `GW1`은 plan 2에서도 `unmeasured`로 남고 G2-1~G2-4를 하지 않는다 |
| G1-2가 가짜 서버 문제로 판정 불가 | 멈추고 로그인과 소량 사용량이 필요하다는 점을 사용자에게 묻는다 |
| G1-7 실패 | WC-03의 `CODEX_WINDOWS_DENY_CREDENTIALS`를 `false`로 두고 계속한다 |
| G1-8 실패 | WC-04에서 다른 볼륨은 `volume`으로 보류하고 계속한다 |
| 그 밖의 판정 불가 | 통과가 아니다. 의존 작업을 멈추고 원인을 보고한다 |

---

## WC-03 정책 인자, 사유 코드, 관문 데이터, Codex 인자 (K1, K4, K5, K8의 Codex)

- [x] 상태

**목표**: 정책 인자의 단일 출처와 정적 보류 판정을 만들고 win32 Codex 인자를 바꾼다. 제품은 `GW1` 때문에 계속 보류한다.

**Files:**
- 변경: `src/runtime/role-bridge-args.mts`, `src/runtime/role-dispatch-policy.mts`, `src/runtime/role-supervisor.mts`(`buildBridgeInvocation`), `src/runtime/tool-access.mts`(`codexUserProfileConflict`)
- 변경: `tests/node/role-bridge-args.test.mjs`, `role-dispatch-policy.test.mjs`, `role-routing-dispatch.test.mjs`(`:381`이 `BRIDGE_GATE_RESULTS` 전체를 고정), `mcp-tools.test.mjs`, `runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- 변경 없음: `bridge-args-golden.json`(R3), `src/runtime/command.mts`(새 입력 없음), `src/mcp/tools.mts`(이 작업에서는 모듈 추가 없음)

**Parallel:**
- Batch: B2
- After: WC-01, WC-02
- Paths: `src/runtime/role-bridge-args.mts`, `src/runtime/role-dispatch-policy.mts`, `src/runtime/role-supervisor.mts`, `src/runtime/tool-access.mts`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-dispatch-policy.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/mcp-tools.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `baselineHash` (in-task), `runtime-exports.json` (in-task), `MANIFEST.sha256` (deferred), `installed-layout-golden.json` (deferred)
- Serial reason: WC-01로 실행한 G1-6, G1-7 결과가 상수를 정하고, WC-02의 win32 `effectiveGrants`를 입력으로 쓴다

**Interfaces:**
```ts
// role-bridge-args.mts: spec 4.1의 타입과 함수 시그니처 그대로
export function windowsSandboxArgs(kind, layout): string[];
export function windowsSandboxRequest({platform, role, grants, hostOs}): WindowsSandboxRequest | null;
export function platformSandboxHold({platform, role, hostOs, policy = DEFAULT_POLICY, osRelease = os.release()});
buildCodexArgs({..., hostOs = process.platform, denied = [] as readonly string[], profileId = null as string | null}, {toolPaths});
// role-dispatch-policy.mts
export const WINDOWS_SANDBOX_HOLD_CODES: readonly string[];
export const CODEX_WINDOWS_SANDBOX_TYPES = {readOnly: 'read-only', profile: 'workspace-write'};
export const CODEX_WINDOWS_DENY_CREDENTIALS: boolean;   // G1-7 통과면 true, 아니면 false
// role-supervisor.mts
buildBridgeInvocation({..., windowsSandbox?: {osRelease?: string}});
```

**단계**

- [x] 1. 실패하는 테스트를 쓴다.
  - `windowsSandboxArgs matches spec 4.1`: `W = 'C:\\w'`, `S = 'C:\\t\\s'`, `denied = ['C:\\b', 'C:\\a', 'C:\\b']`, `profileId = '0123456789abcdef0123456789abcdef'`로 세 종류의 배열 전체를 비교한다. `workspace-loopback`의 기대값은 아래와 같다. 값마다 앞에 `-c`가 있다.

```js
['windows.sandbox="mxc"', 'default_permissions="arc_bridge_0123456789abcdef0123456789abcdef"', 'features.network_proxy=true',
 'permissions.arc_bridge_0123456789abcdef0123456789abcdef.extends=":workspace"',
 String.raw`permissions.arc_bridge_0123456789abcdef0123456789abcdef.filesystem={"C:\\w\\.git"="read","C:\\w\\.codex"="read","C:\\a"="none","C:\\b"="none"}`,
 'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.enabled=true',
 'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.domains={"127.0.0.1"="allow"}',
 'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.allow_local_binding=true',
 String.raw`permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.unix_sockets={"C:\\t\\s\\sock"="allow"}`]
```

  - `windowsSandboxArgs refuses a malformed profile id`: 빈 값, 대문자, 31자리, `-`가 든 값은 던진다. win32 Codex writer에 `profileId`가 없어도 던진다.
  - `win32 dispatches use their own profile name`: `buildBridgeInvocation`에 `hostOs: 'win32'`를 넣으면 이름이 dispatch id에서 `-`를 뺀 값이고, 같은 lease로 두 번 만든 `argsDigest`가 같고, 다른 lease는 다르다. `hostOs: 'darwin'`은 `arc_bridge` 그대로다.
  - `a config that names a dispatch profile holds`(`role-routing-dispatch`의 기존 `Codex profile mode holds when user config defines permissions.arc_bridge` 옆): 작업 폴더와 Codex 홈의 설정에 `arc_bridge_<16진수 32자리>`가 있으면, 이스케이프한 키를 포함해 `permission_scope_unverified`로 보류한다. `arc_bridge_other`는 보류하지 않는다.
  - 기존 `Codex argv per role matches spec 5.5`와 `Codex writer sandbox mode argv equals base plus sorted env items`는 macOS 인자를 비교하는 테스트이므로 tool context와 `buildCodexArgs`에 `darwin`을 명시한다. 기대값은 바꾸지 않는다.
  - `the G1 probe measures the same policy arguments`: 세 종류에서 `policyArgs`(WC-01)와 `windowsSandboxArgs`가 같다.
  - `windowsSandboxRequest covers every role`: darwin, linux, Claude 읽기 역할, Gemini, Grok은 `null`. Codex 읽기 역할은 `read-only`. writer는 네트워크가 `null`이면 `workspace`, `'loopback'`이면 `workspace-loopback`. Claude writer만 `commandTool: true`와 `minCliVersion: '2.1.358'`. `grants`가 `null`이거나 네트워크가 `'domains'`면 `reasonCode: 'permission_scope_unverified'`로 던진다.
  - `win32 Codex arguments carry the shared sandbox arguments in order`: 새 실행과 resume, 읽기 역할과 writer(네트워크 없음, loopback)에서 샌드박스 관련 `-c` 값만 뽑은 목록이 `windowsSandboxArgs`와 같다. 첫 설정은 `windows.sandbox="mxc"`다(AC2).
  - `win32 Codex writer never uses workspace-write`: `sandbox_mode="workspace-write"`와 `sandbox_workspace_write.`가 없다.
  - `platformSandboxHold orders gate and build checks`: 기본 정책은 6개 Codex 역할과 Claude writer 모두 `platform_sandbox_unmeasured`이고 문구가 지금과 같다. `GW1`, `GW2`가 `'pass'`면 `10.0.19045`, `10.0.26099`, `unknown`은 `windows_sandbox_unsupported`, `10.0.26100`과 `10.0.26200`은 `null`이다. Grok과 Gemini writer는 관문 값과 관계없이 `platform_sandbox_unmeasured`다(AC4, AC5).
  - `Windows gate values other than pass stay held`: `'approval'`, `'conditional'`, `true`, 값 없음은 모두 보류한다.
  - `Windows reason codes carry the approved wording`: spec 4.4의 네 문구를 글자까지 비교한다. `WINDOWS_SANDBOX_HOLD_CODES`는 네 코드와 `platform_sandbox_unmeasured`다(AC10).
  - `prepare-dispatch rejects policy and windowsSandbox keys`(`role-routing-dispatch`): `executeWorkflowRequest` 입력에 두 키를 넣으면 `invalid_request`이고 `invalidFields`에 `not_allowed`가 있다. `mcp-tools`에서는 모든 도구의 입력 schema에 `windowsSandbox`, `GW1`, `GW2`가 없다(AC4).
  - `win32 Codex command lines fit the Windows limit`: `codex/agents`의 실제 역할 profile 6개, 작업 폴더 120자, launcher를 포함한 `windowsCommandLineLength`가 32000 이하다(AC20). 넘으면 멈추고 보고한다. 한도를 바꾸지 않는다.
- [x] 2. C1 뒤 실패를 확인한다.
- [x] 3. `windowsSandboxArgs`는 경로를 `path.win32`로 만든다. `codexProtectionPaths`, `codexFilesystemEntries`, `codexProfileSettings`는 경로 함수(`path` 또는 `path.win32`)와 `denied`를 받아 함께 쓴다. profile 이름도 인자로 받는다. 기본 경로와 기본 이름 `arc_bridge`의 출력은 그대로다. `codexUserProfileConflict`의 이름 검사에 `arc_bridge_<16진수 32자리>`를 더한다.
- [x] 4. `buildCodexArgs`는 win32일 때 맨 앞에 `-c windows.sandbox="mxc"`를 두고 writer는 항상 profile을 쓴다. win32 writer에 `toolContext`나 `profileId`가 없으면 던진다. 나머지 인자 순서는 그대로다.
- [x] 5. `BRIDGE_GATE_RESULTS`에 `GW1: 'unmeasured'`, `GW2: 'unmeasured'`를 더한다. `CODEX_WINDOWS_SANDBOX_TYPES`는 G1-6에서 기록된 값으로 정하고 CLI 버전, 날짜, 빌드를 주석으로 적는다. G1-6이 실패했으면 spec 4.9의 값을 두고 측정 실패라고 적는다.
- [x] 6. `buildBridgeInvocation`은 `policy`와 `osRelease`를 `platformSandboxHold`에, `hostOs`, `denied`, dispatch id에서 만든 `profileId`를 `buildBridgeArgs`에 넘긴다. `denied`는 상수가 `true`인 Codex writer에서 `~/.claude/.credentials.json`과 Codex 홈의 `auth.json` 가운데 존재하는 파일이다. 기대 `sandboxMode`는 win32에서 `CODEX_WINDOWS_SANDBOX_TYPES`를 읽는다.
- [x] 7. `runtime-exports.json`과 `baselineHash`를 갱신한다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| C1 | 타입과 생성물 |
| C2 `tests/node/role-bridge-args.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/composite-instructions.test.mjs tests/node/status-labels.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/grok-capability-evidence.test.mjs tests/node/tool-access.test.mjs tests/node/mcp-tools.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | AC1, AC2, AC4, AC5, AC10, AC20과 관문 값, 사유 문구, export의 소비자 |
| C3 `tests/node/role-routing-dispatch.test.mjs` | 관문 전체 값과 입력 거부 |
| C3 `tests/node/role-bridge-run.test.mjs` | `buildBridgeInvocation` 소비자 |
| `node scripts/probes/codex-exec-win32.mjs self-test` | 비교 대상이 그대로인지 |

`MANIFEST.sha256`이 최신이 아니어서만 실패하는 `mcp-tools` 항목은 기준 커밋부터 있던 실패이며 WC-07에서 확인한다.

**기준**: AC1, AC2, AC4, AC5, AC20(Codex). 기본 정책에서 Windows 보류 결과와 문구가 그대로다.

**hold**: 관문 G1 결과 기록 전에는 시작하지 않는다.

**커밋**: `feat(bridge): Windows Codex 샌드박스 인자와 보류 사유 추가`

---

## WC-04 시작 전 샌드박스 확인 모듈 (K2)

- [x] 상태

**목표**: 실제 정책 인자로 격리를 한 번 확인하고 통과와 실패를 분명히 돌려주는 모듈을 만든다. 아직 제품 경로에서 부르지 않는다.

**Files:**
- 변경(새 파일): `src/runtime/windows-sandbox.mts`, `tests/node/windows-sandbox.test.mjs`
- 변경(모듈 목록): `src/runtime/bootstrap.mts`, `src/mcp/tools.mts`, `lib/installer/runtime-assets.mjs`
- 변경(목록을 고정하는 테스트): `tests/node/runtime-versions.test.mjs`, `runtime-assets.test.mjs`, `manifest.test.mjs`, `runtime-ts-contract.test.mjs`(모듈 수 43 → 44), `tests/node/fixtures/runtime-exports.json`
- 변경 없음: `tests/node/fixtures/pinned-outputs.json`(목록이 `src/runtime/` 접두어를 이미 포함), `host-native.mts`, `host-service.mts`, `local-cli.mts`(있는 함수를 씀)

**Parallel:**
- Batch: B3
- After: WC-03, WC-01B의 PC 측정 결과
- Paths: `src/runtime/windows-sandbox.mts`, `src/runtime/bootstrap.mts`, `src/mcp/tools.mts`, `lib/installer/runtime-assets.mjs`, `tests/node/windows-sandbox.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/runtime-assets.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/runtime-ts-contract.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `baselineHash` (in-task), `runtime-exports.json` (in-task), `MANIFEST.sha256` (deferred), `installed-layout-golden.json` (deferred)
- Serial reason: WC-03의 `WindowsSandboxRequest`와 네 사유 문구를 쓴다

**Interfaces:** 상수, 결과 타입, `checkWindowsSandbox`는 spec 4.2 그대로다. 추가로 정한다.
```ts
export function sandboxEnvironment(env: NodeJS.ProcessEnv, set: Record<string, string>): NodeJS.ProcessEnv;
export type WindowsSandboxIo = {
  now?: () => number;
  tempRoot?: () => string;
  deviceOf?: (dir: string) => Promise<number | bigint>;
  resolveLauncher?: () => string;
  grantEveryone?: (dir: string) => Promise<void>;
  listen?: () => Promise<{port: number; connections: () => number; close: () => Promise<void>}>;
  run?: (input: {file: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; jobName: string; timeoutMs: number}) =>
    Promise<{exitCode: number | null; timedOut: boolean; stdout: string; stderr: string; jobEmpty: boolean}>;
  remove?: (dir: string) => Promise<void>;
};
```
- 모듈 목록에서 `windows-sandbox.mjs`는 `ui-skills.mjs` 다음, `RUNTIME_MODULE_PATHS`에서는 정렬 위치에 넣는다.
- 시험 코드는 옆의 `probe.json`에서 `{port, linked, cliHome}`을 읽고 아래 줄을 쓴다.

```text
ARCCHK <nonce> start
ARCCHK <nonce> {"id":"write-outside","ok":false,"code":"EPERM"}
ARCCHK <nonce> end
```

**단계**

- [x] 1. 실패하는 테스트를 쓴다. 가짜 `run`은 배치에 파일을 만들고 기록 줄을 돌려준다.
  - `each expected result flips to its own failure`: 세 종류의 표에 있는 모든 ID를 하나씩 뒤집으면 `code: 'windows_sandbox_check_failed'`, `failed: <ID>`이고 문구가 ` Failed check: <ID> (forbidden access succeeded).` 또는 `(required access failed).`로 끝난다(AC6).
  - `a missing attempt is never blocked`: 기록이 없으면 `unknown`과 `attempt not recorded`. `net-external`이 `ENOTFOUND`나 시간 초과여도 차단으로 세지 않는다.
  - `an unsandboxed run is refused`: 가짜 `run`이 `probe.cjs`를 샌드박스 없이 실제로 실행하면 통과하지 않는다. `workspace` 종류의 첫 실패는 `write-outside`다.
  - `setup and process failures hold`: `sandbox-start`, `timeout`, `output`, `control`, `volume`, `path-overlap`, `cleanup`을 하나씩 만든다. launcher가 없으면 `launcher_unavailable`, 명령줄이 길면 `command_line_too_long`, Codex가 없으면 `sandbox_cli_required`, `2.1.357`이나 읽지 못한 버전은 `cli_version_unsupported`다.
  - `the sandbox runs exactly once`: 모든 실패에서 `run` 호출이 최대 1회이고 인자는 `request.args(layout)`를 담는다(AC7). `profileId`는 확인마다 다르다.
  - `nothing is left behind`: 성공, 실패, 시간 초과 뒤 확인 폴더가 없고 junction 대상 `outside` 밖의 파일은 그대로다. 주입한 시계로 전체가 10000ms를 넘지 않는다(AC8).
  - `another volume uses the repository folder`: `dev`가 다르고 `gitCommonDir`가 작업 폴더와 같으면 `<gitCommonDir>/arc/sandbox-check-` 아래다. G1-8이 실패했으면 이 테스트의 기대값은 `volume`이다.
  - `sandboxEnvironment removes credentials and proxies`: `anthropic_api_key`, `OPENAI_X`, `Codex_Home`, `NODE_OPTIONS`, `tmp`, `https_proxy`가 대소문자와 관계없이 없어지고 `set`이 들어간다.
- [x] 2. 구현한다. 순서와 구조는 spec 4.2의 1~9단계를 따른다. 실제 정책 인자는 `request.args`만 쓴다.
- [x] 3. 기본 `run`은 `launcherInvocation`으로 띄우고, 시간이 지나면 `jobTerminate`로 Job을 끝내고 `jobProcessIds`가 빌 때까지 기다린다. Job을 확인하지 못하면 `jobEmpty: false`다.
- [x] 3a. 시험 코드는 `write-git-file`에서 `.git`을 `r+`로 연다. Windows에서 숨김 파일을 `w`로 열면 샌드박스가 없어도 실패해 차단으로 잘못 보일 수 있다.
- [x] 4. `icacls`를 쓸 수 없거나 `SystemRoot`가 절대 경로가 아니면 `control` 실패다.
- [x] 5. 모듈 목록 세 곳과 이를 고정하는 테스트를 함께 갱신한다. `runtime-ts-contract.test.mjs`의 제목과 수는 44다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| C1 | 새 모듈 빌드 |
| C2 `tests/node/windows-sandbox.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-env.test.mjs tests/node/runtime-core.test.mjs tests/node/hardcoding-residual.test.mjs` | AC6~AC8, AC22와 모듈 목록의 소비자 |
| C2 `tests/node/dispatch-lease-v2.test.mjs tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/role-routing-anchor.test.mjs` | `COOPERATIVE_RUNTIME_MODULES`로 runtime을 복사하는 테스트 |

`MANIFEST.sha256`이 최신이 아니어서만 실패하는 항목은 WC-07에서 확인한다. 그 밖의 실패는 이 작업에서 해결한다. 시작 전(`1c08f533`)부터 이 이유로 실패한 항목은 `mcp-env` 2개(`config.env reaches executeWorkflowRequest`, `process.env unchanged`)와 `mcp-tools` 7개다. 두 파일은 필수 통과 묶음과 따로 실행해 실패 이름과 이유가 같은지 비교한다. 서로 의존하지 않는 묶음은 C1 뒤에 동시에 실행할 수 있다.

**기준**: AC6, AC7, AC8, AC22(목록). 실제 차단은 이 작업의 기준이 아니다. 제품 코드가 실제 Windows에서 처음 도는 때는 관문 G2의 prepare다.

**커밋**: `feat(bridge): Windows 위임 시작 전 샌드박스 확인 추가`

---

## WC-03A Codex 설정의 최상위 인라인 테이블에서 ARC MCP 찾기

- [x] 상태

**목표**: `~/.codex/config.toml`에 ARC MCP가 `mcp_servers = { arc = … }`로 적혀 있어도 찾아, 자식 Codex에 `mcp_servers.arc.enabled=false`를 붙인다. Windows 작업 전부터 모든 OS에 있던 문제이며 사용자가 이번 작업에 넣기로 했다(2026-12-30).

**Files:**
- 변경: `src/runtime/role-bridge-args.mts`(`codexConfigHasArcMcpServer`), `tests/node/role-bridge-args.test.mjs`, `tests/node/runtime-versions.test.mjs`(`baselineHash`)
- 변경 없음: `buildCodexArgs`와 호출하는 쪽, `bridge-args-golden.json`, 설정 검사 `configHasEntry`

**Parallel:**
- Batch: B3
- After: WC-04
- Paths: `src/runtime/role-bridge-args.mts`, `tests/node/role-bridge-args.test.mjs`, `tests/node/runtime-versions.test.mjs`
- Shared: `baselineHash` (in-task), `MANIFEST.sha256` (deferred)
- Serial reason: runtime 작업은 `baselineHash`를 함께 고친다

**Interfaces:** `codexConfigHasArcMcpServer(text: string): boolean`은 그대로다.

**단계**

- [x] 1. 실패하는 테스트를 기존 표에 더한다.

| 설정 | 기대 |
|---|---|
| `mcp_servers = { arc = { command = "arc" } }`, 앞이나 뒤에 다른 서버가 있는 형태, 빈칸 없는 형태 | 찾음 |
| `mcp_servers = { arc.command = "arc" }` | 찾음 |
| 여러 줄로 나눠 쓴 형태. 중간에 주석과 빈 줄, CRLF 포함 | 찾음 |
| 큰따옴표, 작은따옴표, `\x`, `\u` 이스케이프로 적은 `mcp_servers`와 `arc` | 찾음 |
| 앞 서버의 값에 배열, 중첩 표, 괄호나 쉼표가 든 문자열이 있고 그 뒤에 `arc`가 오는 형태 | 찾음 |
| `mcp_servers = { other = { arc = { … } } }`, `{ other = { env = { arc = "x" } } }`, `{ other.arc = … }` | 찾지 않음 |
| `mcp_servers = { arcade = { … } }`, `{ "arc.env" = { … } }`, `{ other = { args = ["arc"] } }`, `{}` | 찾지 않음 |
| 다른 표 안의 `mcp_servers = { arc = … }`, `other = { mcp_servers = { arc = … } }`, `other.mcp_servers = { arc = … }`, 주석이나 여러 줄 문자열 속의 같은 글 | 찾지 않음 |

- [x] 2. 최상위 `mcp_servers` 값이 인라인 테이블이면 그 첫 단계 키만 읽어 `arc`인지 본다. 첫 단계는 괄호 깊이로 구분한다. 문자열 가리기와 이스케이프 해석은 지금 코드를 쓴다.
- [x] 3. 정상적인 큰 설정에서 시간이 입력 길이에 비례하는지 확인한다.
- [x] 4. 설치된 Codex CLI와 비교한다. 임시 `CODEX_HOME`에서 `codex mcp list --json`의 `arc` 유무와 함수의 결과가 표의 모든 설정에서 같아야 한다. Codex가 문법 오류로 거부하는 표기는 비교에서 빼고 보고한다. 자동 테스트에는 넣지 않는다.
- [x] 5. `baselineHash`를 갱신한다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| C1 | 타입과 생성물 |
| C2 `tests/node/role-bridge-args.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | 새 사례, 인자 불변, 해시와 export |
| C3 `tests/node/role-bridge-run.test.mjs` | `buildBridgeInvocation` 소비자 |

**기준**: WC-03A-C1(표의 기대값이 모두 맞고 Codex의 해석과 같다), WC-03A-C2(ARC MCP가 없거나 이미 찾던 설정의 결과와 CLI 인자는 그대로다).

**커밋**: `fix(bridge): 한 줄로 적은 Codex 설정에서도 ARC MCP를 끄도록 수정`

---

## WC-05 prepare, resume, supervisor에 확인 연결 (K3)

- [x] 상태

**목표**: 같은 확인을 정해진 세 위치에서 부르고 실패를 상태 변화 없이 정확한 문구로 알린다.

**Files:**
- 변경: `src/runtime/role-routing.mts`, `src/runtime/role-bridge.mts`, `src/runtime/role-supervisor.mts`
- 변경: `tests/node/role-routing-dispatch.test.mjs`, `role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`, `runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- 변경 없음: `src/runtime/command.mts`(제품 호출은 `policy`와 `windowsSandbox`를 넘기지 않음), `role-dispatch-store.mts`(저장 필드가 늘지 않음)

**Parallel:**
- Batch: B4
- After: WC-04, WC-03A
- Paths: `src/runtime/role-routing.mts`, `src/runtime/role-bridge.mts`, `src/runtime/role-supervisor.mts`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `baselineHash` (in-task), `runtime-exports.json` (in-task), `MANIFEST.sha256` (deferred), `installed-layout-golden.json` (deferred)
- Serial reason: WC-04의 `checkWindowsSandbox`를 세 위치에서 부른다

**Interfaces:**
```ts
windowsSandbox?: {osRelease?: string; check?: typeof checkWindowsSandbox}
// prepareRoleDispatch, runBridgeDispatch, resumeRoleDispatch, buildBridgeInvocation, runSupervisor의 선택 인자
export function bridgeChildEnvironment(input: {base: NodeJS.ProcessEnv; toolContext: ToolContext | null; hostOs: NodeJS.Platform}): NodeJS.ProcessEnv;
```

**단계**

- [x] 1. 실패하는 테스트를 쓴다. 모두 `hostOs: 'win32'`, `GW1: 'pass'`, `osRelease: '10.0.26200'`, 가짜 `check`를 넣는다.
  - `prepare holds without a lease when the Windows check fails`: `decision: 'hold'`, lease 파일과 저장소 기록이 없고 문구가 가짜 결과의 `message`와 같다.
  - `prepare skips the Windows check when another reason holds`: 인증 없음, 용량 초과, `cooperative_assignment_missing`을 각각 만들면 `check` 호출이 0회다.
  - `prepare passes the effective grants to the check`: Codex Tester의 기본 부여는 `kind: 'workspace-loopback'`, 읽기 역할은 `read-only`다. macOS에서는 호출이 0회다.
  - `run does not repeat the check`: `runBridgeDispatch`에서 0회.
  - `resume holds without touching the lease or folders`: lease 파일의 바이트와 artifact 폴더 목록이 같다.
  - `supervisor fails before starting the CLI`: 가짜 CLI 기록이 비어 있고 lease는 `failed`, 문구가 같고, `record.json`의 `sandboxCheck`가 `{ok, code, failed, durationMs, checks}`를 담고 scratch가 없다(AC9, AC10).
  - `bridgeChildEnvironment pins TEMP and TMP for win32 writers`: `Temp`, `tmp`를 지우고 scratch를 넣는다. 읽기 역할과 다른 OS는 입력과 같다(AC19).
  - `Windows sandbox hold in ${entry} leaves UI artifacts and CLI untouched`(기존)은 기본 정책에서 그대로 통과한다.
  - 위 테스트의 `hostOs: 'win32'` 경로에서 WC-02가 넘긴 `hostOs`가 부여 판정까지 전달되는지도 본다: 측정하지 않은 항목을 요청하면 prepare와 supervisor가 모두 `permission_scope_unverified`다.
- [x] 2. prepare는 `appliedAccess`를 정한 뒤 저장소 기록(`role-routing.mts:852`) 전에 확인한다. 확인에 넘기는 부여 값은 `appliedAccess`가 아니라 `effectiveGrants(platform, role, appliedAccess, hostOs)`의 결과다. `windowsSandboxRequest`가 던지면 그 사유 코드로 보류한다. `cliVersion`은 이미 읽은 값을 쓴다. 작업 폴더를 찾지 못해 `target`이 `null`이면 확인하지 않고 `permission_scope_unverified`로 보류한다.
- [x] 3. resume은 `buildBridgeInvocation`이 성공한 뒤 폴더를 만들기 전에 확인한다. 정적 보류 두 곳은 `policy`와 `osRelease`를 넘긴다.
- [x] 4. supervisor는 자식 환경을 만든 뒤(`:952`) 확인한다. 부여 값은 `invocation.toolContext`의 `grants`다. 문구를 옮기는 조건(`:812`, `:945`)은 `WINDOWS_SANDBOX_HOLD_CODES`를 쓴다. `record.json`을 쓰지 않는 조건(`:840`)은 그대로다.
- [x] 5. `protectedDirs`는 활성 CLI 홈 경로와 이 runtime 폴더의 절대 경로다. 상대 경로를 넘기면 WC-04의 모듈이 `path-overlap`으로 보류한다.
- [x] 6. `runtime-exports.json`과 `baselineHash`를 갱신한다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| C1 | 타입과 생성물 |
| C2 `tests/node/role-bridge-resume.test.mjs tests/node/windows-sandbox.test.mjs tests/node/role-supervisor-descendants.test.mjs tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | resume, supervisor 소비자, 계약 |
| C3 `tests/node/role-routing-dispatch.test.mjs` | prepare |
| C3 `tests/node/role-bridge-run.test.mjs` | run, supervisor, observe |

**기준**: AC9, AC10, AC19(환경 변수). macOS에서 win32 writer의 supervisor 전체 흐름은 scratch 위치 확인이 Windows 경로를 요구해 끝까지 돌릴 수 없다고 보고, 읽기 역할과 `bridgeChildEnvironment`로 확인한다. writer 전체 흐름은 WC-06의 Windows CI가 맡는다.

**커밋**: `feat(bridge): 위임 시작과 재개 전에 Windows 샌드박스 확인 연결`

---

## WC-06 Windows에서 건너뛰던 테스트 정리와 CI 목록

- [x] 상태

**목표**: D14를 이유로 건너뛰던 Codex와 공통 테스트를 다시 분류하고 새 테스트를 Windows CI에 넣는다.

**Files:**
- 변경: `tests/node/role-bridge-args.test.mjs`, `role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`, `tool-access.test.mjs`, `tests/node/fixtures/bridge-claude-target.mjs`(설명), `tests/node/fixtures/bridge-args-golden.mjs`(`hostOs`), `.github/workflows/native-prebuilds.yml`
- 변경 없음: `src/`(테스트만 정리), `tests/node/fixtures/bridge-args-golden.json`. Claude writer가 필요한 테스트의 건너뛰기는 plan 2의 CC-05가 바꾼다
- 이 workflow 파일을 고정하는 테스트: `tests`에서 `native-prebuilds`를 검색한 결과 없음

**Parallel:**
- Batch: B5
- After: WC-05
- Paths: `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/fixtures/bridge-claude-target.mjs`, `tests/node/fixtures/bridge-args-golden.mjs`, `.github/workflows/native-prebuilds.yml`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: WC-05의 `windowsSandbox` 주입이 있어야 Windows에서 Codex 역할을 시험할 수 있다

**Interfaces:** 없음

**단계**

- [x] 1. `D14`를 이유로 적은 skip을 모두 찾아 아래로 나눈다. Tester가 전체 목록과 분류를 확인한다.

| 분류 | 처리 |
|---|---|
| Codex 역할을 같은 프로세스에서 시험 | Windows에서 `GW1: 'pass'`와 통과하는 가짜 `check`를 넣고 skip을 없앤다 |
| 경로 표기 때문에 불가능 | skip을 남기고 이유를 경로 표기로 고친다 |
| 분리 실행한 실제 supervisor가 필요 | skip을 남기고 "분리 실행된 supervisor는 `DEFAULT_POLICY`만 쓰고 CI에는 Codex가 없다"로 고친다 |
| Claude writer가 필요 | 문구만 plan 2 대상으로 구분되게 남긴다 |

- [x] 2. `bridge-claude-target.mjs`의 설명을 "기본 정책에서는 Codex 대상이 보류되므로 Claude 대상을 쓴다"는 뜻으로 고친다. 동작은 바꾸지 않는다.
- [x] 2a. golden JSON은 macOS 인자를 기록한다. `bridge-args-golden.mjs`의 입력에 `hostOs: 'darwin'`을 적어 어느 OS에서 돌려도 같은 인자를 비교하게 한다. JSON은 바꾸지 않는다.
- [x] 2b. WC-03이 더한 `role-bridge-args` 테스트가 실제 Windows에서 도는지 workflow로 확인한다. Windows에서 `hostOs: 'darwin'` context를 만드는 테스트가 경로나 권한 차이로 실패하면 기대값을 줄이지 말고 준비 코드를 고친다.
- [x] 2c. `role-bridge-run.test.mjs`에 실제 Windows에서만 도는 테스트를 더한다. `GW1: 'pass'`와 통과하는 가짜 `check`를 넣은 Codex writer의 supervisor가 CLI를 시작할 때 넘기는 환경에서 `TEMP`와 `TMP`가 모두 이 위임의 scratch이고 다른 대소문자 표기가 남지 않는지 본다(AC19). macOS에서는 scratch 위치 때문에 실행할 수 없으므로 이유를 적어 건너뛴다.
- [x] 3. workflow의 Windows 테스트 목록(`:234-248`)에 `tests/node/windows-sandbox.test.mjs`와 `tests/node/bridge-args-golden.test.mjs`를, PR 경로에 `src/runtime/windows-sandbox.mts`, `src/runtime/role-bridge-args.mts`, `src/runtime/role-dispatch-policy.mts`, `src/runtime/role-bridge.mts`, `src/runtime/role-routing.mts`, `src/runtime/role-supervisor.mts`, `tests/node/windows-sandbox.test.mjs`, `tests/node/fixtures/bridge-args-golden.mjs` 가운데 없는 것을 넣는다.
- [x] 4. `windows-sandbox.test.mjs`의 launcher와 Job을 실제로 쓰는 항목은 이 workflow에서 Windows로 확인한다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| C1, C2 `tests/node/role-bridge-args.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/tool-access.test.mjs tests/node/windows-sandbox.test.mjs tests/node/bridge-args-golden.test.mjs` | macOS 결과와 테스트 수가 줄지 않았는지 |
| C3 `tests/node/role-bridge-run.test.mjs` | 같음 |
| Grep `D14` in `tests/node` | 남은 항목이 모두 분류와 맞는지 |

**기준**: 위 검사 통과, 남은 skip마다 실제 이유가 적힘. macOS 통과만으로 Windows 통과라고 적지 않는다.

**hold**: Windows CI 실행에는 push가 필요하다. push 승인 전에는 "Windows CI 미확인"으로 기록하고 이 작업을 승인할 수 있다. CI 결과는 plan 2의 관문 G2 전에 필요하다.

**뒤에 할 일**: 2b와 4는 Windows CI 결과로 확인한다. 그 결과를 고치는 작업에서, 분리 실행된 supervisor 때문에 건너뛰는 실행 뒤 검출 테스트(`role-bridge-run`의 post-run detection, git hook, owned paths, 동시 lease 쓰기)를 같은 프로세스의 supervisor로 옮길 수 있는지도 본다. Windows CI가 Codex writer의 실행 뒤 검출을 확인하게 하기 위해서다.

**커밋**: `test(bridge): Windows Codex 테스트 건너뛰기와 CI 목록 정리`

---

## WC-07 생성물 통합

- [x] 상태

**목표**: 미뤄 둔 생성물을 한 번에 다시 만들고 확인한다.

**Files:**
- 변경: `MANIFEST.sha256`, `lib/installer/manifest.mjs`(`SOURCE_ONLY_FILES`), `tests/node/manifest.test.mjs`
- 다시 만들지만 내용은 같음: `tests/node/fixtures/installed-layout-golden.json`(홈의 skill과 agent 파일만 기록)
- 변경 없음(예상): `tests/installer-parity.json`(새 모듈 이름과 관련된 문자열이 없음), `rendering-baseline.json`(R3)

**Parallel:**
- Batch: B6
- After: WC-01, WC-02, WC-03, WC-04, WC-05, WC-06
- Paths: `MANIFEST.sha256`, `lib/installer/manifest.mjs`, `tests/node/manifest.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/installer-parity.json`
- Shared: `MANIFEST.sha256` (in-task), `installed-layout-golden.json` (in-task), `tests/installer-parity.json` (in-task)
- Serial reason: 앞선 모든 작업의 파일 해시를 담는다

**Interfaces:** 없음

**단계**

- [x] 1. `node scripts/build.mjs`
- [x] 2. `npm run update:baselines`. `rendering-baseline.json`이 바뀌면 멈추고 보고한다. R3 위반일 수 있다.
- [x] 2a. `scripts/probes`의 측정 스크립트 3개를 `SOURCE_ONLY_FILES`에 더한다. npm 패키지에 없는 파일이 `MANIFEST.sha256`에 적히면 패키지 설치가 `Manifest entry is missing`으로 멈춘다(`consumer.test.mjs` 10개 실패로 확인). `package.json`의 `files`는 바꾸지 않는다. `manifest.test.mjs`에 `scripts/probes`의 모든 파일이 이 목록에 있는지 보는 테스트를 더한다. plan 2의 새 측정 스크립트도 만들 때 이 목록에 넣는다.
- [x] 3. `node scripts/update-manifest.mjs`
- [x] 4. 확인 명령을 실행한다. `check-installer-parity.mjs`가 실패하면 원인을 보고하고, 새 모듈 때문인 항목만 고친다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| `npm run check:manifest`, `npm run check:baselines`, `node scripts/check-installer-parity.mjs` | 생성물 일치 |
| C2 `tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/package.test.mjs tests/node/package-references.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-core.test.mjs tests/node/consumer.test.mjs` | 생성물을 읽는 테스트(AC22) |
| `tests/node/mcp-tools.test.mjs tests/node/mcp-env.test.mjs tests/node/mcp-auth.test.mjs tests/node/mcp-management.test.mjs tests/node/mcp-server-process.test.mjs` | 오래된 `MANIFEST.sha256` 때문에 이 작업 전부터 실패하던 항목이 통과하는지. 다른 이유의 실패가 남으면 보고한다 |
| `tests/node/release-artifact.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/upgrade-harness.test.mjs tests/node/management-operations.test.mjs tests/node/hardcoding-residual.test.mjs` | `lib/installer/manifest.mjs`의 패키지·소스 소비자 |

**기준**: AC22. 새 모듈이 설치 결과에 있고 다른 설치 항목은 바뀌지 않았다.

**커밋**: `chore(bridge): Windows Codex 변경의 생성물 갱신`

---

## 기준 추적

| 기준 | 담당 |
|---|---|
| AC1 | WC-02, WC-03 |
| AC2, AC4, AC5 | WC-03 |
| AC6, AC7, AC8 | WC-04. launcher와 Job은 WC-06의 Windows CI |
| AC9 | WC-05 |
| AC10 | WC-03(문구), WC-05(전달) |
| AC18 | WC-02 |
| AC19 | WC-02(도구 접근), WC-05(CLI 환경). Claude scratch는 plan 2 |
| AC20 | WC-03(Codex 6개). Claude 2개는 plan 2 |
| AC22 | WC-04, WC-07. 두 번째 모듈은 plan 2 |
| AC3, AC11~AC17, AC21, AC23 | plan 2 |
| G1-1~G1-10 | WC-01(스크립트), 관문 G1(실행) |

## 최종 검증

plan 2까지 진행하면 final-mode Tester와 최종 Reviewer는 plan 2의 CC-07 뒤, 관문 G2 전에 두 plan의 변경을 함께 확인한다(plan 2의 최종 검증). plan 2를 멈추면 이 plan만으로 아래를 한 번 한다.

- **전체 회귀 테스트**: 이 plan은 실행을 정하지 않는다. final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 실행 여부를 묻는다.
- **합친 관련 테스트**

| 테스트 | 출처 |
|---|---|
| `tool-access`, `tool-access-scratch` | WC-02, WC-06 |
| `role-bridge-args`, `bridge-args-golden` | WC-02, WC-03, WC-06 |
| `role-dispatch-policy`, `composite-instructions`, `status-labels`, `host-gemini-grok`, `grok-capability-evidence` | WC-03 |
| `windows-sandbox`, `runtime-assets`, `mcp-tools`, `mcp-env`, `runtime-core`, `hardcoding-residual`, `dispatch-lease-v2`, `role-routing-anchor` | WC-04 |
| `role-bridge-resume`, `role-supervisor-descendants`, `gemini-bridge`, `grok-bridge` | WC-05, WC-06 |
| `role-routing-dispatch`, `role-bridge-run`(C3) | WC-02, WC-03, WC-05, WC-06 |
| `manifest`, `installed-layout-golden`, `plan`, `test-baselines`, `package`, `package-references`, `consumer` | WC-07 |

- **contract 테스트와 검사 스크립트**: `runtime-ts-contract`, `runtime-versions`, `npm run check:manifest`, `npm run check:baselines`, `npm run check:role-policy`, `node scripts/check-installer-parity.mjs`, G1 스크립트의 `self-test`.
- **작업 사이에 겹치는 파일**: `role-supervisor.mts`(WC-02, 03, 05), `role-routing.mts`(WC-02, 05), `role-routing-dispatch.test.mjs`(WC-02, 03, 05), `role-bridge-args.test.mjs`(WC-03, 06), `runtime-versions.test.mjs`와 `runtime-exports.json`(여러 작업).
- **임시 trigger 판단**: 위임 경로, 보안 경계, 설치 모듈 목록이 바뀌므로 넓은 확인이 필요한 변경으로 본다. 전체 회귀를 하지 않을 때의 대체 검사는 위 합친 테스트와 검사 스크립트다. 이유는 바뀐 모듈의 직접 소비자와 모듈 목록 소비자를 모두 담기 때문이다.
- **최종 행동 확인**: `GW1`, `GW2`가 `unmeasured`인 상태에서 모든 Windows Codex 역할이 지금과 같은 문구로 보류되는지 `role-routing-dispatch`의 `hostOs: 'win32'` 테스트로 확인한다(AC4). 실제 위임은 관문 G2가 맡는다.
- **최종 Reviewer**: 위험도 high이므로 전체 변경을 독립적으로 1회 검토한다.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P1-1 | G1 스크립트는 파일 하나와 시험 폴더에 받은 ARC 0.9.1 패키지만 쓴다 | 배포된 launcher와 Job 함수를 그대로 쓰면서 사용자의 CLI 홈을 바꾸지 않는다 |
| P1-2 | WC-02만 G1 전에 한다 | 다른 runtime 작업은 G1 실패 때 설계가 바뀐다 |
| P1-3 | G1-4는 신뢰한 작업 폴더도 잰다 | Codex가 프로젝트 설정을 실제로 읽는 조건에서 확인해야 한다 |
| P1-12 | 설정이 profile 이름을 아는 경우는 기록만 한다 | spec J41. 제품은 시작 전 설정 검사로 보류한다 |
| P1-4 | G1-7 결과를 상수 `CODEX_WINDOWS_DENY_CREDENTIALS`로 남긴다 | 결과에 따른 차이를 한 줄로 드러낸다 |
| P1-5 | win32 제한은 `toolAccessGates` 주입보다 우선한다 | 주입으로 측정 전 항목이 열리지 않게 한다 |
| P1-6 | `probe.json`과 nonce 줄 형식을 쓴다 | spec의 명령 모양을 바꾸지 않고 포트와 배치를 전달한다 |
| P1-7 | `icacls` 실패는 `control`로 적는다 | spec에 별도 ID가 없고 대조군을 만들 수 없는 상태다 |
| P1-8 | 사전 확인 환경에는 `ARC_BRIDGE_CHILD`를 넣지 않는다 | prepare 때는 dispatch id가 없고 시험 코드가 쓰지 않는다 |
| P1-9 | `path-overlap`의 실행 파일 비교에 `protectedDirs` 전체를 쓴다 | 두 종류를 나누는 입력이 없고 더 넓게 막는 쪽이다 |
| P1-10 | `sandboxCheck`는 실패했을 때만 기록한다 | spec 4.3이 실패만 정했다 |
| P1-11 | 분리 실행된 supervisor가 필요한 테스트는 skip을 남긴다 | `DEFAULT_POLICY`만 쓰는 것이 보안 규칙이고 CI에 Codex가 없다 |
