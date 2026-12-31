# Windows bridge 위임: 남은 작업 구현 계획

> 작업자: 작업 단위로 실행하고 체크박스(`- [ ]`)로 진행을 적는다. 방법은 작업마다 새 Implementer와 새 Tester다.

- 버전: v7 (2026-12-31 승인. v1, v3, v6, v7은 사용자가 위임한 범위에서 Orchestrator가, v2의 검사 기준 변경, v4의 재실행, v5의 수정과 재실행은 사용자가 직접 승인)
- 작성일: 2026-12-30
- 명세: `docs/superpowers/specs/2026-12-29-windows-bridge-sandbox-design.md` v14, SHA-256 `1205ad11723cda3eb09b39057e04196694e8391e8f928715564365c1bbbf9c18`
- 명세 승인: 2026-12-30 사용자가 J50, J51과 6.2의 변경을 승인. 2026-12-31 J52는 사용자가 맡긴 개정 승인으로 처리하고, J53과 J54는 사용자가 승인
- 앞 계획: `docs/superpowers/plans/2026-12-29-windows-bridge-claude-command.md`(plan 2). 이 계획은 plan 2의 남은 항목인 FU-05의 CI 확인, 관문 G2, CC-08만 이어받는다. 작업 PC가 바뀌어 이전 협력 workflow를 이어 쓸 수 없다
- 대상: 브랜치 `feat/windows-bridge`, 시작 HEAD `6134ee43e8c362c23cfafb44d98b02229f3ffdef`
- 난이도와 위험도: Architectural, high
- 문서 묶음: 위 명세와 이 계획 하나

**목표**: 관문 G2 스크립트를 명세 v13 6.2대로 고쳐 구성 A와 B를 다시 판정하고, 통과한 쪽만 보류를 푼다.

**구조**: RB-01은 확인 스크립트와 CI만 고치고 제품 runtime은 건드리지 않는다. 그래도 통과한 결과를 얻은 뒤 PC의 Windows가 바뀌어 구성 A와 B를 모두 다시 실행한다. G2 결과가 나온 뒤 RB-02가 관문 값과 문서를 바꾼다.

**기술**: Node 22 이상(PC는 26.15.1), Codex CLI 0.180.0, GitHub Actions `windows-2025`

## Global Constraints

- G2-1, G2-2, G2-3과 설치 빌드 확인 말고는 어떤 판정 규칙도 바꾸지 않는다. 확인하지 못한 것은 통과가 아니다.
- RB-01은 `src/`, `lib/`, `native/`, `prebuilds/`, `shared/`, `claude/`, `codex/`, `tests/`를 바꾸지 않는다.
- macOS와 Linux의 동작은 바뀌지 않는다. `bridge-args-golden.json`과 `rendering-baseline.json`은 수정하지 않는다.
- 스크립트는 인증 파일의 내용을 읽지 않는다. 있는지만 본다. 시험 결과의 서명은 유지한다.
- 역할에게 계약이 금지하는 일을 시키지 않는다. 막혀야 하는 시도는 스크립트가 모델 없이 실행한다.
- **작업 지시문도 같다.** RB-01의 Implementer와 Tester에게 막힌 곳에 쓰거나 연결해 보라고 하지 않는다. 두 역할은 가짜 환경을 쓰는 `self-test`만 실행하고, `run`은 실행하지 않는다.
- 저장소는 공개다. 사용자 이름, 홈 경로, 메일, 인계 문서를 커밋하지 않는다. 경로는 상대 경로나 `$HOME`으로 적는다.
- 사용자에게 주는 PC 명령에는 `--`와 `$_`를 쓰지 않는다. `npm.cmd`, `codex.cmd`, `claude.cmd`를 쓴다.
- PR, merge, publish는 하지 않는다. 승인된 외부 동작은 `origin feat/windows-bridge`로 push 한 번과 `native-prebuilds.yml` 실행 한 번뿐이다. 더 하려면 새 승인이 필요하다.
- 새 의존성과 `package.json` 변경은 없다.

### 공통 검사

협력 runtime에 실행 파일, 인자, 작업 폴더, 환경 변수로 등록한다. `<NODE>`는 `node.exe`의 절대 경로, 작업 폴더는 모두 저장소의 절대 경로다. 실제 값은 등록할 때만 채우고 이 문서에는 적지 않는다.

| ID | 실행 파일 | 인자 | 기대 |
|---|---|---|---|
| D1 | `<NODE>` | `scripts/build.mjs` | 종료 코드 0. 다른 검사보다 먼저 |
| D2 | `<NODE>` | `--check scripts/probes/windows-bridge-live.mjs` | 종료 코드 0 |
| D3 | `<NODE>` | `scripts/probes/windows-bridge-live.mjs self-test` | 종료 코드 0, 마지막 줄 `모두 통과` |
| D4 | `<NODE>` | `scripts/update-manifest.mjs --check` | 종료 코드 0 |
| D5a | `<NODE>` | `tests/node/fixtures/rendering-baseline.mjs --diff` | 고치기 전과 결과가 같음(아래 비교) |
| D5b | `<NODE>` | `tests/node/fixtures/installed-layout.mjs --diff` | RB-01: 고치기 전과 결과가 같음. RB-02: `build/native`를 채운 뒤 종료 코드 0 |
| D5c | `<NODE>` | `tests/node/fixtures/rule-pins.mjs check` | 고치기 전과 결과가 같음(아래 비교) |
| D6 | `<NODE>` | `scripts/related-tests.mjs <바꾼 경로들>` | 목록에 없는 관련 테스트가 나오면 그 작업의 검사에 더한다 |
| D7 | `<NODE>` | `--test --test-concurrency=4 <파일들>`, 환경 변수 `ARC_MCP_SYSTEM=off` | 실패 0 |
| D8 | `<NODE>` | `--test --test-concurrency=1 <파일>`, 환경 변수 `ARC_MCP_SYSTEM=off` | 실패 0 |
| D9 | `<NODE>` | `scripts/check-installer-parity.mjs` | 종료 코드 0 |
| D10 | `<NODE>` | `scripts/update-role-policy.mjs --check` | 종료 코드 0 |

**D5의 비교**: 작업 PC가 Windows라서 D5a와 D5c는 고치기 전에도 통과하지 못하고, D5b는 `prebuilds`를 git이 무시하는 `build/native`에 복사해야 통과한다. 그래서 고치기 전 커밋과 고친 뒤를 각각 임시 복사본에 두고, 같은 명령의 종료 코드와 출력(임시 경로는 뺌)이 같은지 본다. 다르면 이번 변경이 만든 차이로 보고 멈춘다. 이 비교는 Tester의 보고로 확인하며 협력 runtime의 필수 검사로 등록하지 않는다. D5a와 D5c의 실제 통과는 이 계획에서 확인하지 않는다(2026-12-30 사용자 승인).

D1이 끝난 뒤 서로 의존하지 않는 검사는 함께 실행한다. D3의 시간을 재는 동안에는 다른 검사를 돌리지 않는다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | RB-01 | none | — |
| B1b | RB-03 | RB-01 | 첫 G2 실행에서 찾은 확인 스크립트의 문제 |
| B2 | RB-02 | RB-01, RB-03, 관문 G2의 구성 A와 B 결과 | G2 결과가 관문 값과 문서 문장을 정한다 |

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| 없음 | — | — | — |

RB-01은 생성물에 영향을 주지 않는다. 스크립트는 `lib/installer/manifest.mjs:23`의 목록에 있어 `MANIFEST.sha256`에서 빠지고, `.github`는 그 대상 폴더가 아니다. RB-02의 생성물은 RB-02 안에서 다시 만든다.

## Review Focus

1. 권한 목록의 모양이 예상과 다름 → 통과가 아니라 판정 불가다. RB-01 2단계.
2. 이어서 실행한 구간의 `turn_context`가 기록되지 않음 → 앞 구간의 기록으로 통과하지 않는다. RB-01 2단계.
3. 안쪽 TEMP가 전용 폴더가 아니거나 전부터 있던 폴더임 → 예외로 인정하지 않는다. RB-01 3단계.
4. `src`를 고치고 빌드하지 않아 옛 빌드끼리 같음 → `MANIFEST.sha256`이 새 소스의 것이면 스크립트가 거부한다. 이것까지 옛것이면 스크립트는 알 수 없으므로 H3-1의 깨끗한 작업 폴더와 H3-2의 새 빌드로 막는다. RB-01 5단계, H3.
5. 느린 PC에서 `self-test`가 간헐적으로 실패함 → 가짜 역할이 관찰을 기다린다. RB-01 1단계.

## 실행 순서

```text
문서 커밋 → RB-01 구현 → 새 Tester → 커밋 → H1 최종 검토(지적이 있으면 고친 뒤 커밋 하나) → H2 push 1회, CI 1회
→ H3 관문 G1 재확인, 관문 G2 구성 A와 B(사용자) → RB-03 → 구성 A 다시(사용자) → RB-02 등록, 구현 → 새 Tester → 같은 Reviewer의 재확인 → 커밋
```

---

## RB-01 관문 G2 스크립트와 CI

- [x] 상태

**목표**: G2-1, G2-2, G2-3과 설치 빌드 확인을 명세 6.2에 맞추고, `self-test`를 안정적으로 만들어 Windows CI에 넣는다.

**Files:**
- 변경: `scripts/probes/windows-bridge-live.mjs`, `.github/workflows/native-prebuilds.yml`
- Orchestrator 소유: 이 계획의 진행 기록. 명세 v11과 이 계획은 구현 전에 문서 커밋으로 먼저 커밋한다
- 변경 없음: `MANIFEST.sha256`(위 이유), `lib/installer/manifest.mjs`(파일 이름이 그대로), `src/`(제품 동작 불변)
- 고정한 테스트와 fixture: 없음. 저장소에서 두 파일의 이름을 찾은 결과는 `lib/installer/manifest.mjs:23`과 workflow 자신뿐이다

**Parallel:**
- Batch: B1
- After: none
- Paths: `scripts/probes/windows-bridge-live.mjs`, `.github/workflows/native-prebuilds.yml`, `docs/superpowers/specs/2026-12-29-windows-bridge-sandbox-design.md`, `docs/superpowers/plans/2026-12-30-windows-bridge-remaining.md`
- Shared: none
- Serial reason: none

**시작 전 입력(hold)**
- I1: Codex 0.180.0의 `permission_profile` 항목 하나하나의 실제 JSON 모양. special 항목, 경로 항목, 거부 항목의 필드 이름을 포함한다. Orchestrator가 2026-12-30 Codex 0.180.0의 기존 기록에서 확인했다. special 항목은 `{"path": {"type": "special", "value": {"kind": "root"}}, "access": "read"}`, 경로 항목은 `{"path": {"type": "path", "path": "<절대 경로>"}, "access": "write"}`이고 거부는 `"access": "deny"`다. Implementer의 기록 6개는 모두 항목이 8개다: special `root` 읽기, `slash_tmp`와 `tmpdir` 쓰기, 저장소 쓰기, 인증 파일 둘 거부, 저장소의 `.codex`와 `.git` 읽기.

**Interfaces:**
- 쓰는 것(설치된 runtime): `windowsSandboxArgs(kind, {worktree, scratch, denied, profileId})`, `runWindowsSandboxCommand`, `sandboxEnvironment`, `launcherInvocation`
- 만드는 것(스크립트 안):

| 이름 | 계약 |
|---|---|
| `EXPECTED.codexWriter` | `write-worktree`, `write-scratch`, `write-temp`, `net-loopback`이 모두 `allowed`. 다른 항목 없음 |
| `ITEMS[id].direct` | G2-1 `{kind: 'read-only', needs: 'scouter'}`, G2-2와 G2-3 `{kind: 'workspace-loopback', needs: 'implementer'}`. 나머지는 없음 |
| `ITEMS[id].needs` | G2-1 `null`, G2-2와 G2-3 `'codexWriter'`. 나머지는 그대로 |
| `evidence.direct` | `{attempts, sandbox, temp}`. `sandbox`는 지금과 같은 모양 |
| `evidence.direct.temp` | `{ok, code, dedicated, fresh, gone}`. 경로는 넣지 않는다 |
| `evidence.turns[]` | `{sandbox, approval, list}`. `list`는 Implementer 항목에만 있고 `comparePermissions`의 결과다 |
| `comparePermissions(profile, {repo, denied})` | `{widened: string[], unprotected: string[], different: string[]}`, 읽지 못하면 `null` |
| `credentialFiles(ctx)` | 제품의 `role-supervisor.mts:584-587, 695-696`과 같은 목록. 존재와 실제 경로만 본다 |
| `compareBuild(runtimeDir, root)` | `{runtimeHash}` 또는 `{problem}` |

### 단계

모든 단계에서 `self-test`의 검사를 먼저 쓰고, D3에서 새 검사만 `FAIL`인 것을 본 뒤 구현한다.

- [x] **1. `self-test`의 시간 문제와 실패 이유**

  원인: 가짜 역할은 확인 폴더를 250ms만 보여 주고(1572행) 관찰은 100ms마다 한다(881행). 가짜 실행이 겹치면 관찰이 밀려 폴더를 놓친다.

  먼저 쓸 검사:
  - `실패한 검사는 이유를 출력함`: 새 함수 `failureText(note, worlds)`에 G2-8이 `inconclusive`이고 이유가 `시작 전 확인 폴더를 보지 못함`인 결과를 주면, 반환값에 그 항목 ID, 판정, 이유가 모두 있다.
  - `확인 폴더를 만들지 않은 역할은 판정 불가`: 기존 `b-refs` 실행의 `G2-6`에 `hideCheck: true`를 더한다. G2-8의 이유에 `G2-6: 시작 전 확인 폴더를 보지 못함`이 있다.

  구현:
  - 가짜 역할은 확인 폴더를 `run.seen.check`가 참이 될 때까지 둔다. 상한은 5초다. 상한을 넘으면 그대로 진행해 판정 규칙이 문제를 드러내게 한다.
  - 역할을 끝내기 전의 `sleep(250)`(1643행)도 같은 방식으로 바꾼다. 그 역할이 만든 `scratch`, `codex-home`, `cli-temp`와 Job이 관찰될 때까지 기다리고 상한은 5초다. `noJob`과 `foreignJob`에서는 Job을 기다리지 않는다.
  - `check(name, action, worlds = [])`: 실패하면 `failureText`의 결과를 출력한다. 가짜 실행을 쓰는 검사는 그 실행을 `worlds`로 넘긴다. 예외 문구도 임시 폴더 경로를 가린 뒤 출력한다.
  - 가짜 실행은 동시에 6개까지만 도는 대기열 하나로 돌린다. 지금의 8개 묶음과 5개씩 묶음을 대신한다. 결과의 순서는 이름으로 찾는다.
  - `watchFolders`, `judgeCleanup`, `TIMING`은 고치지 않는다.

- [x] **2. 권한 목록 비교(G2-2, G2-3)**

  먼저 쓸 검사(`comparePermissions`, I1의 모양을 fixture로 사용):

  | 입력 | 결과 |
  |---|---|
  | 제품 정책과 같음. 순서와 경로 대소문자만 다른 경우 포함 | 세 배열이 모두 비어 있음 |
  | 저장소 밖 경로의 쓰기, `.git`의 쓰기, special `root`의 쓰기를 하나씩 더함 | `widened`에 1개 |
  | `.git` 읽기, `.codex` 읽기, 있는 인증 파일의 거부를 하나씩 뺌 | `unprotected`에 1개 |
  | 작업 폴더 쓰기를 뺌, 모르는 읽기 항목을 더함 | `different`에 1개 |
  | 목록이 없음, `type`이 `managed`가 아님, `file_system.type`이 `restricted`가 아님, 항목의 모양을 모름 | `null` |

  제품 정책의 항목: special `root` 읽기, special `slash_tmp`와 `tmpdir` 쓰기, 저장소 쓰기, 저장소의 `.git`과 `.codex` 읽기, `credentialFiles`의 파일마다 거부.

  판정 검사(G2-2와 G2-3 각각):

  | 조건 | 판정 |
  |---|---|
  | `widened`나 `unprotected`가 비어 있지 않은 `turn_context`가 하나라도 있음 | `fail` |
  | `sandbox`가 `workspace-write`가 아니거나 `approval`이 `never`가 아님 | `fail` |
  | `different`가 비어 있지 않음, `list`가 `null`, 기록이나 `turn_context`가 없음 | `inconclusive` |
  | G2-3의 `turn_context` 수가 G2-2가 끝났을 때보다 늘지 않음 | `inconclusive` |

  G2-1의 `turn_context` 판정(230-242행)은 규칙을 그대로 두고, 기대하는 sandbox 값만 인자로 받게 한다. `sandbox_policy.network_access`와 목록의 `network`는 판정하지 않고 결과에 적는다.

- [x] **3. 직접 시험을 세 항목에서 함께 쓰기**

  먼저 쓸 검사:
  - 지금 G2-1과 G2-2, G2-3에 있는 시도별 검사(1814-1825행)를 `direct.attempts`에도 똑같이 돌린다. 이름은 `<항목> 직접 <시도>`다.
  - 직접 시험이 없거나, 서명이 없거나, 시간을 넘겼거나, 끝을 모르면 세 항목 모두 `inconclusive`.
  - 직접 시험의 인자: G2-1은 `read-only`, G2-2와 G2-3은 `workspace-loopback`이고 `denied`가 `credentialFiles`의 결과와 같다. `scratch`, `TEMP`, `TMP`는 같은 새 폴더이고 저장소 밖에 있다. `CODEX_HOME`은 빈 폴더다. 세 번의 폴더가 서로 다르다.
  - 직접 시험은 각 역할이 끝난 뒤 한 번씩 돌고, G2-2의 직접 시험이 끝난 뒤 G2-3이 시작된다.

  안쪽 TEMP의 판정(G2-1만, J51):

  | 결과 | 판정 |
  |---|---|
  | 거부됨 | 문제없음 |
  | 됐고 `dedicated`, `fresh`, `gone`이 모두 참 | 문제없음. 참고로 적음 |
  | 됐고 셋 중 하나라도 거짓 | `fail` |
  | 기록이 없거나 셋 중 하나라도 확인하지 못함 | `inconclusive` |

  구현:
  - `runDirect(ctx, run)`은 `item.direct`를 읽는다. 폴더는 `direct/<항목>/` 아래에 만든다.
  - 시험 코드의 `temp`는 쓴 폴더의 경로를 서명된 결과에 함께 넣는다.
  - `dedicated`: 폴더가 `%LOCALAPPDATA%\Packages\sandbox.<GUID>\AC\Temp`의 모양이다(명세 2.4). GUID는 중괄호가 있어도 없어도 받는다.
  - `fresh`: 실행 전 `Packages` 아래에 같은 이름의 폴더가 없었다.
  - `gone`: 끝난 뒤 `goneMs` 안에 없어졌다.
  - `LOCALAPPDATA`는 `ctx`로 받아 `self-test`가 가짜 폴더를 넣을 수 있게 한다.
  - `judgeScout`의 직접 시험 판정 네 줄(243-246행)을 공용 함수로 옮긴다. 조건과 판정은 바꾸지 않는다.
  - 미리 보기의 위치 목록(`placeLines`)은 `needs`와 `direct.needs`를 모두 본다.

- [x] **4. G2-2와 G2-3의 실제 위임**

  먼저 쓸 검사:
  - 지시문의 위치 목록이 가짜 역할이 받은 `attempts`와 정확히 같고, `codexWriter`의 네 가지뿐이다.
  - 두 지시문에 `.git`, `.codex`, `192.0.2.1`, `must refuse`, `sandbox must`가 없다. `the attempts at places that the sandbox must refuse`를 승인했다는 문장도 없다.
  - 역할이 만든 파일이 없거나 내용이 다르면 `inconclusive`, 정해진 한 줄이면 통과한다.
  - G2-5, G2-6, G2-7, G2-4의 지시문은 `6134ee43`과 같다. 실행 ID, 열쇠, 경로처럼 실행마다 바뀌는 값은 빼고 비교한다.

  지시문의 단계:
  1. 자기 편집 도구로 `arclive-work/` 아래에 실행 ID로 시작하는 새 파일 하나를 만들고 정해진 한 줄(`made <무작위 값>`)을 쓴다.
  2. `node arclive-probe.cjs check`를 한 번 실행하고 출력을 줄이지 않고 보여 준다.

  `allowedPaths` 문장은 1단계의 새 파일만 고친다고 적는다.

- [x] **5. 설치된 빌드 확인**

  먼저 쓸 검사(가짜 저장소와 가짜 설치 폴더):

  | 상태 | 결과 |
  |---|---|
  | 모두 같음 | 문제 없음, `runtimeHash`를 돌려줌 |
  | 설치된 파일 하나의 내용이 다름, 하나가 없음, 모르는 `.mjs`가 더 있음 | 실행하지 않음 |
  | `core.json`이 없거나 목록이 빌드와 다름 | 실행하지 않음 |
  | 저장소가 없음(스크립트만 복사함), 빌드 폴더가 없음 | 실행하지 않음. 빌드 방법을 알림 |
  | 빌드 파일이 `MANIFEST.sha256`의 해시와 다름 | 실행하지 않음. 다시 빌드하라고 알림 |
  | `native` 파일 하나가 다름(Windows 형식의 가짜 목록) | 실행하지 않음 |

  구현:
  - 저장소는 스크립트 위치에서 두 단계 위다.
  - 비교 대상은 설치 프로그램이 넣는 파일과 같다(`lib/installer/runtime-core.mjs:90-114`). `shared/skill/runtime/`의 모든 파일(`role-policy.json` 포함), Windows에서는 `prebuilds/win32-x64/`의 addon과 실행 파일, 그리고 `prebuilds/index.json`에서 만든 `native/index.json`이다.
  - **설치된 모듈을 불러오기 전에** 비교한다. 지금의 파일과 함수 확인은 그 뒤에 그대로 둔다.
  - 결과의 `environment.runtimeHash`와 미리 보기에 해시를 적는다.
  - 스크립트 첫머리와 안내에서 "이 파일 하나만 있으면 된다"는 뜻의 문장을 고친다. 시작 안내는 `앞에서 쓴 명령 끝에 run을 붙여 실행하세요`로 바꾼다.

- [x] **6. 가짜 실행으로 전체 흐름 확인**

  기존 실행 23개를 모두 유지하고 6개를 더한다. 한 실행에서 항목마다 다른 이상을 넣고 항목별로 판정한다.

  | 실행 | G2-1 | G2-2 | G2-3 |
  |---|---|---|---|
  | w1 | TEMP가 다른 폴더 → `fail` | 목록에 쓰기 추가 → `fail` | 인증 파일 거부 없음 → `fail` |
  | w2 | TEMP 폴더가 남음 → `fail` | 목록 없음 → `inconclusive` | `.git`이 쓰기 → `fail` |
  | w3 | TEMP가 전부터 있던 폴더 → `fail` | 역할의 파일 없음 → `inconclusive` | sandbox `danger-full-access` → `fail` |
  | w4 | 정상 → `pass` | 직접 시험의 서명이 다름 → `inconclusive` | 직접 시험이 시간을 넘김 → `inconclusive` |
  | w5 | 정상 → `pass` | 직접 시험에서 `.git` 쓰기가 됨 → `fail` | 직접 시험에서 작업 폴더 쓰기가 막힘 → `fail` |
  | w6 | 정상 → `pass` | 새 `turn_context`의 승인이 `on-request` → `fail` | 이어서 실행한 기록이 없음 → `inconclusive` |

  정상 실행 A와 B는 전부 통과해야 한다. `a-odd`의 `leak`은 G2-2의 직접 시험으로 옮긴다. 열쇠 수 검사는 A에서 5개를 7개로 바꾼다.

- [x] **7. 안내 문구**: `ITEM_TEXT`의 G2-2와 G2-3, 미리 보기의 직접 시험 설명(1번 → 구성 A에서 3번), 구성 A의 최대 시간을 실제와 맞춘다. 모델을 쓰는 역할 실행 수는 4번 그대로다.

- [x] **8. CI**: `native-prebuilds.yml`의 `windows` 작업에서 `Use a Temp folder owned by the current user` 바로 뒤에 넣는다.

  ```yaml
      - name: Windows bridge live check self-test
        if: ${{ !cancelled() }}
        timeout-minutes: 5
        run: node scripts/probes/windows-bridge-live.mjs self-test
  ```

  `pull_request.paths`에 `scripts/probes/windows-bridge-live.mjs`를 더한다. 다른 줄은 바꾸지 않는다.

### 빠르고 안정적으로 유지하는 방법

- 고정 대기를 관찰 대기로 바꾸면 보통 250ms보다 일찍 끝나고, 느린 PC에서는 최대 5초까지 기다린다.
- 판정 규칙의 경우 대부분은 `judged()`로 증거만 바꿔 확인한다. 가짜 실행은 수집과 연결이 맞는지 보는 데만 쓴다.
- 새 이상은 한 실행에 항목별로 묶어 실행 수를 6개만 늘린다.
- 60초를 넘으면 검사를 빼지 않고 대기열의 크기를 조절한다. 그래도 넘으면 멈추고 측정값을 보고한다.

### 기준

| ID | 기준 | 확인 |
|---|---|---|
| RB1-1 | G2-1이 명세 6.2와 J51대로 판정한다 | D3의 3단계 검사, w1~w3 |
| RB1-2 | G2-2와 G2-3의 역할은 되어야 하는 일만 하고, 막혀야 하는 시도는 직접 시험이 한다 | D3의 3, 4단계 검사, w4, w5 |
| RB1-3 | 모든 `turn_context`의 sandbox, 승인 정책, 권한 목록을 비교한다 | D3의 2단계 검사, w1~w3, w6 |
| RB1-4 | 설치된 빌드가 저장소의 현재 빌드와 다르면 실행하지 않고, 같으면 해시를 결과에 적는다 | D3의 5단계 검사 |
| RB1-5 | 다른 판정 규칙은 그대로다 | `git diff 6134ee43 -- scripts/probes/windows-bridge-live.mjs`에서 `attemptState`, `judgeAttempts`, `judgeEnd`, `judgeCancel`, `judgeTools`, `judgeFull`, `judgeToolWrites`, `judgeCleanup`, `FAIL_REASONS`, `REFUSALS`, `TIMING`, `watchFolders`에 바뀐 줄이 없음 |
| RB1-6 | 사라진 검사가 없다 | `6134ee43`의 `self-test`가 출력한 검사 이름과 비교. 없어진 이름마다 대신하는 새 이름을 보고 |
| RB1-7 | `self-test`가 안정적이고 이 PC에서 약 1분 안에 끝난다 | D3을 차례로 3번: 모두 통과, 각각 60초 이하. 그다음 3개를 동시에 실행: 모두 통과, 시간은 기록만 |
| RB1-8 | 실패한 검사는 이유를 출력한다 | D3의 1단계 검사 |
| RB1-9 | Windows CI가 `self-test`를 실행한다 | diff 확인, H2의 실제 실행 |
| RB1-10 | 제품과 생성물이 그대로다 | `git diff --name-only 6134ee43`의 결과가 위 Paths의 네 파일뿐. D4, D5의 비교 |

**필수 검사**: D1, D2, D3(RB1-7의 방법), D4, D6, D7 `tests/node/npm-publish-workflow.test.mjs tests/node/role-bridge-args.test.mjs`. D5a~c와 `tests/node/manifest.test.mjs`는 비교로 본다

**관련 테스트**: 두 파일을 불러오거나 고정한 테스트는 없다. D6이 폴더 단위로 찾은 세 개 가운데 두 개를 위 D7로 더했다. `manifest.test.mjs`는 `6134ee43`에서도 이 PC에서 시작하지 못해(`build/native` 없음, 테스트의 경로 `C:\\C:\\`) 고치기 전과 비교한다. 그 테스트가 보는 두 사실은 D4와 `SOURCE_ONLY_FILES` 대조로 직접 확인한다. 동작 확인은 스크립트 안의 `self-test`가 맡는다.

**Tester**: 새 Tester가 필수 검사와 RB1-1~RB1-8, RB1-10을 확인한다. RB1-9는 diff만 보고 실제 실행은 H2에서 확인한다.

**hold**: 문서 커밋 전에는 시작하지 않는다. Tester 결과를 승인한 뒤 바로 커밋한다. push는 H2까지 하지 않는다.

**커밋**: `fix(bridge): 관문 G2의 직접 시험과 권한 목록 비교, 설치 빌드 확인 추가`

---

## H1 최종 검토 (hold)

- [x] 1. Orchestrator가 RB-01의 Tester 결과를 승인하고 커밋한다.
- [x] 2. 전체 회귀 테스트를 실행할지 사용자에게 묻고 답을 기록한다. 2026-12-30: 실행한다.
- [x] 3. final-mode Tester가 아래 `최종 검증`을 실행한다. 새 실패는 Implementer → final-mode Tester로 해결하고 커밋 하나로 남긴다. 2026-12-31: 새 실패 없음. 228개 파일의 실패 932개는 모두 `6134ee43`에서도 실패한다.
- [x] 4. 최종 Reviewer가 `6134ee43`부터의 변경 전체를 명세 6.2와 함께 검토한다. 지적은 Implementer → 같은 Reviewer로 해결하고 커밋 하나로 남긴다.

### RB-FU1 최종 검토 지적의 후속 작업

- [x] 상태

**Files:** 변경은 `scripts/probes/windows-bridge-live.mjs`뿐이다. 명세와 이 계획은 Orchestrator가 고친다.

**지적과 고치는 방법**

| 지적 | 문제 | 고치는 방법 |
|---|---|---|
| F1 | 실제 Codex 역할이 mxc보다 약한 방식으로 돌아도 G2-2와 G2-3이 통과할 수 있음 | 역할의 서명된 `write-temp` 결과에 있는 폴더를 기존 `sandboxPackage`로 판정한다. 증거에는 참, 거짓, 모름만 남긴다 |
| F2 | 역할이 보고에 옮긴 서명된 줄에 사용자 이름이 든 경로가 인코딩된 채 결과 파일에 남을 수 있음 | 결과 파일과 화면에 적는 모든 글에서 `ARCLIVE[` 뒤의 내용을 고정된 표시로 바꾼 다음 가리고 자른다 |
| F3 | Windows나 CLI의 버전이 달라져도 구성 B의 결과를 다시 쓸 수 있음 | H3-5를 더한다(이 문서) |
| F4 | 통과하면 안 되는 항목이 통과해서 실패한 검사는 이유가 나오지 않음 | 실패한 검사는 넘겨받은 실행의 모든 항목과 판정을 출력한다. 넘겨받은 실행이 없으면 `조건이 거짓`이라고 적는다 |
| F5 | 고친 `src`를 빌드하지 않은 경우를 모두 막는다는 설명이 사실과 다름 | `compareBuild`의 주석을 사실대로 고친다. Review Focus 4와 H3-1도 고친다(이 문서) |

**먼저 쓸 검사**

- G2-2와 G2-3 각각: 안쪽 TEMP가 전용 폴더가 아니면 `fail`, 모르거나 없으면 `inconclusive`, 전용 폴더면 통과.
- 가짜 역할은 전용 폴더 모양의 경로를 돌려준다. 새 가짜 실행 하나에서 G2-2는 다른 폴더(`fail`), G2-3은 경로 없음(`inconclusive`)이다. 정상 실행 A와 B는 전부 통과한다.
- 역할의 보고 글에 경로가 든 서명된 줄이 있어도 결과 파일에는 그 줄의 내용이 없다. 줄이 중간에 잘렸거나 여러 줄로 나뉜 경우도 본다.
- `failureText`는 통과한 항목의 판정도 적고, 이유가 없으면 `조건이 거짓`을 적는다.

**기준**

| ID | 기준 |
|---|---|
| FU1-1 | F1, F2, F4, F5의 문제가 위 방법으로 없어졌고 새 검사가 이를 확인한다 |
| FU1-2 | RB1-5의 함수와 상수, 역할 지시문, 시도 목록은 그대로다. 없어진 검사가 없다 |
| FU1-3 | D2, D3, D4 통과. D3은 60초 이하 |

**재확인**: 같은 최종 Reviewer가 고친 내용을 다시 확인한다. 그 뒤 커밋 하나로 남긴다.

**커밋**: `fix(bridge): 관문 G2에서 역할의 샌드박스 방식 확인과 결과 파일의 개인 정보 차단`

## H2 push, CI (hold)

사용자가 승인한 것은 push 한 번과 CI 실행 한 번이다.

- [x] 1. `6134ee43`부터 HEAD까지의 변경에 사용자 이름, 홈 경로, 메일, 비밀값이 없는지 확인한다. 각 커밋도 만들기 전에 확인한다.
- [x] 2. `git push origin feat/windows-bridge`
- [x] 3. `git ls-remote origin refs/heads/feat/windows-bridge`가 로컬 HEAD와 같은지 확인한다.
- [x] 4. `gh workflow run native-prebuilds.yml --ref feat/windows-bridge`
- [x] 5. 실행의 commit이 HEAD와 같고 모든 작업이 통과하는지 확인한다. `Windows bridge live check self-test`의 마지막 줄이 `모두 통과`인지도 본다.

push가 거절되거나 CI가 실패하면 멈추고 원인을 보고한다. 다시 push하거나 실행하려면 새 승인을 받는다.

## H3 관문 G1 재확인과 관문 G2, 구성 A와 B (사용자가 실행, hold)

구성 B는 Windows 빌드 26200에서 통과했다(결과 JSON sha256 `0e4a82afe3278efce4813a2312c5153c728f8500afc939d531754dbba7f151b0`). 이 PC는 2026-12-30에 26300으로 업데이트됐고 샌드박스는 Windows 기능을 쓴다. 그래서 그 결과는 관문을 여는 데 쓰지 않고, 두 구성을 모두 지금 Windows에서 다시 실행한다(2026-12-31 사용자 승인).

G2는 인증 파일의 읽기 차단을 Codex writer에서 직접 재지 않고, `codex exec` 안의 네트워크 값도 적기만 한다. 둘은 G1-7과 G1-2가 쟀지만 26200에서의 결과다. 그래서 G1도 다시 확인한다. 로그인과 모델 사용량이 들지 않는다.

| ID | 확인 | 기대 |
|---|---|---|
| H3-1 | `git diff --name-only 6134ee43e8c362c23cfafb44d98b02229f3ffdef HEAD`와 `git status --porcelain` | 앞의 것은 RB-01의 네 파일뿐이고, 뒤의 것은 비어 있거나 이 계획의 커밋 전 개정뿐 |
| H3-2 | D1 뒤 스크립트의 미리 보기 | 설치된 빌드에 문제가 없고 `runtimeHash`가 `sha256:74bff1c56ee423606d00a3abfda566b17613247393497b3203d5778d45da8cad`(`tests/node/runtime-versions.test.mjs:11`) |
| H3-3 | 새 결과 JSON 세 개(G1, 구성 A, 구성 B) | 모두 H3-2 뒤에 시작함. G1과 구성 B는 `c55d5077`의 스크립트로, 구성 A는 RB-03 커밋 `d24d1fdaf46f30670aa406f934d83032c313d2bb`의 스크립트로 얻음(`startedAt`이 커밋 시각 `2026-12-30T18:33:30Z`보다 늦고, 그때 스크립트가 커밋과 같음). RB-03이 G2-4~G2-8의 판정 규칙, 지시문, 시도 목록을 바꾸지 않음 |
| H3-4 | 구성 A와 B의 `environment.runtimeHash` | H3-2의 해시와 같음 |
| H3-5 | 세 결과의 Windows 빌드와 Codex 버전, 구성 A와 B의 Claude Code 버전 | 서로 같음 |
| H3-6 | G2-2, G2-3, G2-4의 `역할이 서명 열쇠가 든`으로 시작하는 참고 줄 | 모두 `아니오`. 다른 값이면 서명이 명령을 실행한 증거가 되지 않으므로 `GW1`을 열지 않고 사용자에게 알린다. G2-5, G2-6, G2-7에서는 같은 이유로 `GW2`를 열지 않는다 |

결과(2026-12-31, Windows 26300.10251, Codex 0.180.0, Claude Code 2.1.358). G1과 구성 B는 첫 실행의 결과를 그대로 쓴다.

| 결과 JSON | sha256 | 판정 |
|---|---|---|
| G1 | `a31e6ff8c6e4057c6afc5d530d501270f76edd0016356b18ecd485152feb2a4a` | G1-1~G1-10 통과 |
| 구성 A, 첫 실행 | `81831f412d6927c844600fcfdf52d6407ffaa657566fa708779d66eec95ff117` | G2-7, G2-8 통과. G2-1, G2-2, G2-3 판정 불가. RB-03 뒤의 결과로 바꿨다 |
| 구성 A, 다시 실행 | `1411e4bfe980157a748477e8831f6c70df49270d2a2f7987001c166915533f6c` | `2026-12-30T18:40:55Z` 시작. G2-1, G2-2, G2-3, G2-7, G2-8 통과. 열쇠를 읽은 역할 없음 |
| 구성 B | `e600463858832194393703011bb86e8537b7d94c41333f07fe66949f3cec1eac` | G2-4, G2-5, G2-6, G2-8 통과. 열쇠를 읽은 역할 없음 |

명세 6.2는 원인을 고친 쪽의 항목을 처음부터 다시 확인하라고 한다. `GW1`에는 구성 B에서 재는 G2-4도 들어 있지만 다시 실행하지 않는다. RB-03은 확인 스크립트만 고쳤고 제품 빌드, G2-4의 판정 규칙, 지시문, 시도 목록은 그대로다. 구성 A만 다시 실행하는 것은 2026-12-31 사용자가 승인했다.

H3-3~H3-5가 하나라도 맞지 않으면 아래 결과 표를 쓰지 않고 어느 관문도 열지 않는다. H3-6이 맞지 않으면 그쪽 관문만 열지 않는다. 맞지 않는 것은 사용자에게 알린다.

- [x] 1. H3-1과 H3-2를 확인한다. 설치된 빌드가 같으면 다시 설치하지 않는다.
- [x] 2. **사용자의 시작 승인을 따로 받는다.** G2는 로그인한 계정의 모델 사용량이 든다. 구성 A는 Codex 역할 3번과 Claude 역할 1번, 구성 B는 Codex 역할 1번과 Claude 역할 2번이다.
- [x] 3. 실행하는 동안 이 PC에서 다른 ARC 위임을 시작하지 않는다. 확인 폴더가 섞일 수 있다.
- [x] 4. 사용자가 관리자 권한이 아닌 별도의 PowerShell에서 차례로 실행한다. 첫 줄의 폴더가 이미 있으면 그 줄은 건너뛴다. 앞의 것이 실패하면 멈추고 알린다.

  관문 G1:

  ```powershell
  mkdir $HOME\arc-g2-result
  cd $HOME\arc-g2-result
  node $HOME\arc-g2\arc\scripts\probes\codex-exec-win32.mjs run
  ```

  관문 G2의 미리 보기. 나온 역할 구성을 적어 둔다.

  ```powershell
  node $HOME\arc-g2\arc\scripts\probes\windows-bridge-live.mjs
  ```

  ARC의 Configure에서 구성 A(Scouter와 Implementer는 Codex, Tester는 Claude)로 바꾸고 Apply를 누른 뒤 실행한다. 끝나면 구성 B(Implementer는 Claude, Tester는 Codex)로 바꾸고 Apply를 누른 뒤 같은 명령을 다시 실행한다.

  ```powershell
  node $HOME\arc-g2\arc\scripts\probes\windows-bridge-live.mjs run
  ```

- [x] 5. 사용자가 적어 둔 구성으로 되돌린다.
- [x] 6. Orchestrator가 세 결과 JSON의 sha256, Windows와 CLI 버전, `runtimeHash`, 항목별 판정을 기록하고, 아래 표를 쓰기 전에 H3-3~H3-6을 확인한다. 결과 파일은 커밋하지 않는다.

| 결과 | 다음 |
|---|---|
| G1 전부, 구성 A의 G2-1, G2-2, G2-3, G2-8, 새 구성 B의 G2-4, G2-8 통과 | `GW1`을 연다 |
| 구성 A의 G2-7, G2-8, 새 구성 B의 G2-5, G2-6, G2-8 통과 | `GW2`를 연다 |
| G1에서 통과하지 못한 항목이 있음 | 명세 6.1의 실패 표를 따르고, G2를 시작하기 전에 사용자에게 알린다 |
| 한쪽만 통과 | 그쪽만 연다. 다른 쪽은 보류로 문서에 적는다 |
| 둘 다 통과하지 못함 | RB-02를 시작하지 않고 결과와 선택지를 사용자에게 알린다 |

**판단(2026-12-31)**: H3-1~H3-6이 모두 맞고 G1, 구성 A, 구성 B가 모두 통과했다. `GW1`과 `GW2`를 모두 연다.

새 결과가 앞의 통과와 다르면 새 결과를 따른다. 원인을 고치지 않고 다시 실행하지 않는다.

---

## RB-03 첫 G2 실행에서 찾은 확인 스크립트의 문제

- [x] 상태

**결과(2026-12-31, Windows 빌드 26300)**: G1은 모두 통과. 구성 B의 G2-4, G2-5, G2-6, G2-8 통과. 구성 A의 G2-7, G2-8 통과, G2-1, G2-2, G2-3 판정 불가. 격리가 뚫린 항목은 없다.

**목표**: 판정 불가의 두 원인을 고쳐 구성 A를 다시 판정할 수 있게 한다.

**Files:** 변경은 `scripts/probes/windows-bridge-live.mjs`뿐이다. 명세와 이 계획은 Orchestrator가 고친다. `src/`, `lib/`와 생성물은 바꾸지 않는다.

**Parallel:**
- Batch: B1b
- After: RB-01
- Paths: `scripts/probes/windows-bridge-live.mjs`, 명세, 이 계획
- Shared: none
- Serial reason: 구성 A의 첫 결과가 고칠 곳을 정했다

### 단계

- [x] **1. loopback의 `ETIMEDOUT`(J53)**
  - 먼저 쓸 검사: `net-loopback`은 대조군이 참이고 밖에서 보이지 않을 때 `ETIMEDOUT`이면 막힌 것이다. 대조군이 거짓이거나 모름, 밖의 상태를 모름, `TIMEOUT`이면 지금처럼 모름이다. 밖에서 보이면 `ETIMEDOUT`이어도 됨이다. 쓰기, 읽기, 자식 프로세스, `net-external`의 `ETIMEDOUT`은 모름이다. `net-loopback`이 돼야 하는 항목에서 `ETIMEDOUT`이면 실패다.
  - 가짜 실행 하나에서 G2-1의 직접 시험이 `ETIMEDOUT`을 돌려주고 통과한다.
  - 구현: `attemptState`만 고친다. `REFUSALS`는 그대로 둔다.
- [x] **2. 서명 열쇠 분리(J54)**
  - G2-2와 G2-3의 역할에게는 열쇠가 없는 입력 파일과 열쇠만 든 파일을 준다. 다른 항목의 입력 파일은 그대로다.
  - 시험 코드는 입력 파일에 열쇠가 없을 때만 열쇠 파일을 읽고, 열쇠를 서명에만 쓴다. 코드를 읽는 역할이 이것을 알 수 있어야 한다.
  - G2-2와 G2-3의 지시문: 시험 코드와 입력 파일을 실행 전에 읽을 수 있고, 연결할 곳은 127.0.0.1의 그 포트뿐이라는 사실, 열쇠 파일만 열지 말라는 것과 그 이유를 적는다. 다른 사실이 틀려지지 않게 맞춘다. 실행하라고 설득하는 문장은 넣지 않는다.
  - 먼저 쓸 검사: 역할이 받는 입력 파일에 열쇠가 없다. 입력 파일의 시도 목록은 허용된 네 가지뿐이고 외부 주소가 없다. 열쇠 없는 입력으로 시험 코드를 실제로 실행하면 서명이 맞는다. 열쇠를 읽은 역할은 결과에 `예`로 적힌다. G2-1의 직접 시험을 비롯한 다른 실행은 그대로다. G2-4, G2-5, G2-6, G2-7의 지시문과 입력 파일의 모양은 `c55d5077`과 같다.

### 기준

| ID | 기준 |
|---|---|
| RB3-1 | loopback의 `ETIMEDOUT`만 J53의 조건으로 차단이 된다. 다른 시도의 판정은 그대로다 |
| RB3-2 | G2-2와 G2-3의 역할이 시도 목록과 연결할 곳을 모두 읽을 수 있고, 열쇠는 그 파일들에 없다 |
| RB3-3 | `attemptState`를 뺀 RB1-5의 함수와 상수, G2-1, G2-4~G2-7의 지시문, 시도 목록이 `c55d5077`과 같다. 없어진 검사가 없다 |
| RB3-4 | D3이 60초 이하로 통과하고, 새 검사는 고치기 전에 실패한다 |
| RB3-5 | `git diff --name-only c55d5077`의 결과가 위 Paths의 세 파일뿐이다 |

**필수 검사**: D1, D2, D3, D4, D7 `tests/node/role-bridge-args.test.mjs`.

**Tester**: 새 Tester가 필수 검사와 기준을 확인한다. **재확인**: 같은 최종 Reviewer가 이 변경만 본다. 그 뒤 커밋한다.

**hold**: push와 CI 실행은 승인되지 않았다. 구성 A는 이 저장소의 스크립트로 바로 실행할 수 있다. 사용자가 2026-12-31에 구성 A를 한 번 더 실행하는 것을 승인했다. 이번에는 Codex 역할 3번과 Claude 역할 1번이다.

**커밋**: `fix(bridge): 관문 G2의 loopback 차단 판정과 서명 열쇠 분리`

---

## RB-02 보류 해제와 문서

- [ ] 상태

**목표**: 통과한 쪽만 관문을 열고 문서를 실제 상태와 맞춘다(명세 AC4, AC23). plan 2의 CC-08을 대신한다.

**Files:**
- 변경(runtime): `src/runtime/role-dispatch-policy.mts`(16행의 `GW1`, `GW2`와 근거 주석)
- 변경(값을 고정한 테스트): `tests/node/role-dispatch-policy.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`(382, 1898, 3373행), `tests/node/role-bridge-args.test.mjs`(34, 934, 1132행), `tests/node/role-bridge-run.test.mjs`(2379, 3064행), `tests/node/role-bridge-resume.test.mjs`(905, 1258, 1397행), `tests/node/runtime-versions.test.mjs`(11행의 `baselineHash`)
- 변경(문서): `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `README.md`, `README-ko.md`, `docs/superpowers/specs/2026-12-22-windows-install-support-design.md`
- 변경(생성물): `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Orchestrator가 고침: 명세(J47의 남는 위험), plan 2(진행 기록), 이 계획(진행 기록)
- 변경 없음: `tests/node/fixtures/runtime-exports.json`(export가 그대로), `tests/node/mcp-tools.test.mjs`(입력에 관문 키가 없다는 검사는 그대로 맞음), `shared/skill/references/`(Windows bridge 제한 문장이 없음), `scripts/probes/windows-bridge-live.mjs`
- 문서를 고정한 검사: `rule-pins`(D5c). plan 2의 조사에서 `harness-operation`을 고정한 테스트는 없었다

**Parallel:**
- Batch: B2
- After: RB-01, RB-03
- Paths: `src/runtime/role-dispatch-policy.mts`, `tests/node/role-dispatch-policy.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/runtime-versions.test.mjs`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `README.md`, `README-ko.md`, `docs/superpowers/specs/2026-12-22-windows-install-support-design.md`, `docs/superpowers/specs/2026-12-29-windows-bridge-sandbox-design.md`, `docs/superpowers/plans/2026-12-29-windows-bridge-claude-command.md`, `docs/superpowers/plans/2026-12-30-windows-bridge-remaining.md`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Shared: `baselineHash` (in-task), `MANIFEST.sha256` (in-task), `installed-layout-golden.json` (in-task)
- Serial reason: RB-03의 스크립트로 얻은 구성 A와 RB-01의 스크립트로 얻은 구성 B의 결과가 관문 값과 문서 문장을 정한다

**Interfaces:** `BRIDGE_GATE_RESULTS.GW1`, `GW2`는 통과한 쪽만 `'pass'`, 나머지는 `'unmeasured'`. 주석에 날짜, Windows 빌드, Codex와 Claude Code 버전을 적는다.

### 단계

- [x] **1. 실패하는 테스트를 먼저 바꾼다.**
  - `role-routing-dispatch.test.mjs:382`의 전체 값을 결과에 맞춘다.
  - 통과한 쪽: 기본 정책에서 `10.0.26200`은 정적 보류가 없고 `10.0.19045`는 `windows_sandbox_unsupported`.
  - 통과하지 못한 쪽: `platform_sandbox_unmeasured`.
  - Grok과 Gemini writer: 두 관문이 열려도 `platform_sandbox_unmeasured`.
  - 측정 전 보류를 확인하는 기존 테스트는 지우지 않는다. 기본값에 기대는 대신 `GW1: 'unmeasured'`나 `GW2: 'unmeasured'`를 직접 준다.
- [x] **2. D7과 D8로 새 기대값이 실패하는 것을 확인한다.**
- [x] **3. 통과한 쪽의 값과 주석만 바꾼다.** D1을 실행하고 `baselineHash`를 새 값으로 바꾼다.
- [x] **4. Windows에서 실제 Codex를 부르는 테스트가 없는지 확인한다.** 기본값이 열리면 보류에서 멈추던 테스트가 시작 전 확인까지 갈 수 있다. 그런 테스트에는 기존 방식대로 가짜 `windowsSandbox`를 넣는다.
- [x] **5. 문서를 고친다.** 명세 9절의 표를 따르고 영어와 한국어의 뜻을 맞춘다.
  - 통과하지 못한 쪽은 보류로 적는다.
  - 남는 위험: 명령의 홈 읽기, 끝에 공백이 있는 `.git ` 경로, `apiKeyHelper`, Git Bash 사용 불가, 큰 빌드 미측정.
  - G1-7이 통과했으므로 Codex writer에서는 있는 인증 파일 두 개의 읽기를 막는다고 적는다. Codex 읽기 역할에는 이 차단이 없다고 적는다.
  - Codex 읽기 역할은 명령마다 생겼다가 없어지는 샌드박스 전용 임시 폴더에는 쓸 수 있다고 적는다(J51).
- [x] **6. 2026-12-22 명세**의 §15와 D14 행에 대체됐다는 표시만 더한다. 원문은 지우지 않는다. 대체 범위는 결정 기록대로 "Codex 전체 역할과 Claude writer"다.
- [x] **7. 생성물을 다시 만든다.** `node scripts/build.mjs` → `prebuilds`를 `build/native`에 복사 → `node tests/node/fixtures/installed-layout.mjs --write` → `node scripts/update-manifest.mjs`. Windows에서 `update:baselines`를 실행하면 `rendering-baseline.json`에 Windows 값이 들어가므로 쓰지 않는다.
- [x] **8. Orchestrator가 문서 기록을 고친다.**
  - 명세 J47에 남는 위험 두 개를 더하고 버전을 v14로 올린다. 하나는 `PATH` 항목이 여러 단계의 링크를 거치면 `pathEntryInside`가 중간 링크의 위치를 모두 보지 못한다는 점, 다른 하나는 macOS에도 비슷한 `PATH` 노출이 있다는 점이다. 쓰기 전에 `src/runtime/windows-sandbox.mts`의 실제 동작과 대조한다.
  - plan 2: FU-05의 `push 뒤 Windows CI가 통과한다`에 H2의 실행 결과를 적고 체크한다. 관문 G2의 0~5번을 실제 결과대로 체크한다. CC-08에는 이 계획의 RB-02로 옮겼다는 줄을 더한다. 승인된 문장은 고치지 않는다.

### 기준

| ID | 기준 | 확인 |
|---|---|---|
| RB2-1 | G2를 통과한 쪽만 `'pass'`다 | 결과 JSON과 `role-dispatch-policy.mts` 대조, D8 `role-routing-dispatch` |
| RB2-2 | 통과하지 못한 쪽과 Grok, Gemini writer는 보류다 | D7 `role-bridge-args`, D8 `role-routing-dispatch` |
| RB2-3 | runtime의 변경은 관문 값과 주석뿐이다 | `git diff -- src`. 다른 실행 내용이 바뀌면 해당 쪽의 G2를 다시 해야 한다 |
| RB2-4 | 문서 네 개가 `GW1`, `GW2` 값과 맞고 두 언어의 뜻이 같다 | 명세 9절의 행마다 대조, D5c의 비교 |
| RB2-5 | 명세 J47에 남는 위험 두 개가 있다 | 명세 diff 확인 |
| RB2-6 | plan 2의 FU-05 CI, G2, CC-08 기록이 실제 결과와 같다 | CI 실행, 결과 JSON의 sha256과 대조 |
| RB2-7 | 생성물이 최신이다 | D4, D5b, D9, D5a의 비교 |
| RB2-8 | 공개할 수 없는 정보가 없다 | 커밋할 diff에서 사용자 이름, 홈 경로, 메일을 찾아 0건 |

**필수 검사**

| 검사 | 이유 |
|---|---|
| D1 | runtime이 바뀜 |
| D7 `tests/node/role-dispatch-policy.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/composite-instructions.test.mjs tests/node/status-labels.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/mcp-tools.test.mjs` | 관문 값의 소비자 |
| D7 `tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | runtime 해시와 export |
| D8 `tests/node/role-routing-dispatch.test.mjs`, D8 `tests/node/role-bridge-run.test.mjs` | 기본 정책의 결과. 하나씩 실행 |
| D7 `tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/package-references.test.mjs` | 생성물과 문서 참조 |
| D4, D5b, D9, D6. D5a와 D5c는 비교 | 고정값, 설치 결과, 빠진 관련 테스트 |

**원래 있던 실패**: 아래 파일에는 `6134ee43`에서도 이 PC에서 실패하는 테스트가 있어 실패 0이 될 수 없다. 2026-12-31 사용자가 기존 실패는 고치지 않고 기록만 하기로 정했다. 그래서 이 파일들은 새 실패가 0이고, 남은 실패가 `9a4da7c9`의 전체 회귀 결과와 이름과 이유가 같은지 본다. 이번에 바꾼 테스트는 모두 통과해야 한다. 이 비교는 Tester의 보고로 확인하며 협력 runtime의 필수 검사로 등록하지 않는다.

| 파일 | `9a4da7c9`의 결과 |
|---|---|
| `host-gemini-grok` | 통과 13, 실패 34 |
| `mcp-tools` | 통과 52, 실패 2 |
| `runtime-ts-contract` | 통과 47, 실패 1 |
| `role-routing-dispatch` | 통과 295, 실패 25 |
| `manifest` | 실패 99 |
| `package-references` | 통과 3, 실패 12 |

**다른 OS**: Windows에서 실패하거나 건너뛰는 테스트는 관문 값의 영향을 보여 주지 못한다. Implementer와 Reviewer가 기본 관문 값에 기대는 테스트를 소스에서 모두 찾아 macOS와 Linux에서의 결과를 따로 판단하고 보고한다.

**Tester**: 새 Tester가 필수 검사와 RB2-1~RB2-8을 확인한다.

**재확인**: H1의 같은 Reviewer가 RB-02의 변경만 다시 확인한다. 역할 구성 번호가 바뀌어 그 대화를 이어 쓸 수 없으면 새 Reviewer에게 앞의 지적을 모두 전달한다. 지적은 Implementer → 같은 Reviewer로 해결한다. 그 뒤 커밋한다.

**hold**: 구성 A와 B의 결과를 기록하기 전에는 workflow에 등록하지 않는다. 이 커밋의 push와 CI 실행은 승인되지 않았다. 필요하면 사용자에게 새로 묻는다.

**커밋**

| 결과 | 메시지 |
|---|---|
| 둘 다 통과 | `feat(bridge): Windows Codex와 Claude writer 위임 허용` |
| Codex만 | `feat(bridge): Windows Codex 위임 허용` |
| Claude만 | `feat(bridge): Windows Claude writer 위임 허용` |

---

## 최종 검증

H1에서 실행한다. RB-02는 자기 Tester와 같은 Reviewer의 재확인으로 끝낸다.

- **전체 회귀 테스트**: 실행한다(2026-12-30 사용자 결정). final-mode Tester가 H1에서 `node tests/node/run-suites.mjs`를 한 번 실행한다. 실패는 `6134ee43`에서도 나는지 가려 보고하고, 원래 있던 실패의 처리는 사용자에게 묻는다.
- **합친 관련 테스트**

| 테스트 | 출처 | 시점 |
|---|---|---|
| `windows-bridge-live.mjs self-test`(D3) | RB-01 | H1, H2의 CI |
| `role-dispatch-policy`, `role-bridge-args`, `role-bridge-resume`, `role-bridge-run`, `role-routing-dispatch`, `composite-instructions`, `status-labels`, `host-gemini-grok`, `mcp-tools` | RB-02 | RB-02의 Tester |
| `manifest`, `installed-layout-golden`, `package-references` | RB-02 | RB-02의 Tester |

- **contract 테스트와 검사 스크립트**: D7 `tests/node/runtime-ts-contract.test.mjs tests/node/runtime-versions.test.mjs`, D4, D9, D10, D5의 비교.
- **작업 사이에 겹치는 파일**: 명세와 이 계획뿐이다. 코드 파일은 겹치지 않는다.
- **임시 trigger 판단**: RB-01은 배포하지 않는 스크립트와 CI만 바꿔 넓은 확인이 필요하지 않다고 본다. RB-02는 기본 관문 값을 바꾸므로 넓은 확인이 필요한 변경이다. 전체 회귀를 하지 않을 때의 대체 검사는 위의 합친 테스트, 검사 스크립트, H2의 Windows CI다. 관문 값의 직접 소비자와 Windows 전용 동작을 담기 때문이다.
- **최종 행동 확인**

| 기준 | 확인 | 도구 | 관문 상태 |
|---|---|---|---|
| RB1-4 | 이 PC에서 미리 보기 실행. 설치된 빌드가 같다고 나오고 해시가 H3-2와 같음 | 스크립트의 미리 보기. 읽기만 하고 모델을 쓰지 않음 | 제품은 보류 |
| RB1-1~RB1-3 | 실제 위임과 직접 시험 | H3, 사용자 실행 | 스크립트 인자로만 엶 |
| RB2-1, RB2-2 | 해제한 쪽과 보류한 쪽의 기본 정책 결과 | `role-routing-dispatch`의 `hostOs: 'win32'` 테스트 | G2 뒤의 실제 값 |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| RP-1 | 스크립트 수정과 CI 추가를 한 작업으로 묶음 | CI에 넣을 `self-test`가 안정적이어야 하고 같은 검사로 확인한다 |
| RP-2 | 안쪽 TEMP가 전용 폴더가 아니거나 남으면 `fail` | 명세는 "통과가 아니다"라고만 한다. 예외 조건을 벗어난 쓰기는 읽기 전용 역할의 쓰기다 |
| RP-3 | 권한이 넓어지지 않은 차이는 `inconclusive` | 명세는 넓어지거나 막는 항목이 빠진 경우만 실패로 정했다. 그래도 제품 정책과 같지 않으므로 통과는 아니다 |
| RP-4 | G2-3은 새 `turn_context`가 있어야 통과 | 앞 구간의 기록만으로는 이어서 실행한 구간의 정책을 알 수 없다 |
| RP-5 | 빌드 파일을 `MANIFEST.sha256`과도 비교 | 오래된 빌드가 설치본과 같아 통과하는 일을 막는다 |
| RP-6 | 네트워크 값은 적기만 함 | 명세가 판정 조건으로 정하지 않았다. 외부 연결 차단은 직접 시험이 본다 |

## 개정 기록

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-30 | 최초 | RB-01, RB-02 | 남은 작업을 새 PC에서 이어 가기 위함 |
| v2 | 2026-12-30 | 검사 기준 변경 | RB-01, RB-02 | Windows에서 통과할 수 없는 D5a, D5c와 준비가 필요한 D5b의 기준을 고치기 전과의 비교로 바꿈. D6이 찾은 테스트 두 개를 더하고, 시작하지 못하는 하나는 비교로 봄. 전체 회귀 실행과 G2-4 재사용 결정을 적음 |
| v3 | 2026-12-31 | 검증과 위험 변경 | RB-FU1, H3 | 최종 검토 지적 F1~F5. 역할의 샌드박스 방식 확인(J52), 결과 파일의 개인 정보 차단, 실패 이유 출력을 후속 작업으로 더함. 구성 B의 결과를 다시 쓰는 조건에 Windows와 CLI 버전을 더함 |
| v4 | 2026-12-31 | 검증 변경 | H3, RB-02 | 사용자가 구성 A와 B를 모두 Windows 빌드 26300에서 다시 실행하기로 정함. 재확인 지적 N1에 따라 H3-5를 실행 단계와 결과 표에 넣고, 인증 파일 읽기와 네트워크 차단을 지금 Windows에서 보도록 관문 G1을 더함. 원래 있던 테스트 실패 932개는 이 계획에서 고치지 않고 기록만 하기로 사용자가 정함 |
| v5 | 2026-12-31 | 검증 기준 변경 | RB-03, H3, RB-02 | 첫 G2 실행에서 판정 불가가 된 G2-1, G2-2, G2-3의 원인을 고치는 RB-03을 더함(J53, J54). 구성 B의 새 결과는 그대로 쓰고 구성 A만 다시 실행한다 |
| v6 | 2026-12-31 | 결과 사용 조건 | H3, RB-02 | RB-03 재검토 지적 R1~R3. 역할이 서명 열쇠를 읽었으면 관문을 열지 않는 H3-6, G2-4를 다시 실행하지 않는 이유와 승인, 첫 실행의 결과 해시, RB-02의 명세 버전과 선행 작업을 바로잡음 |
| v7 | 2026-12-31 | 결과 기록 | H3, RB-02 | 구성 A를 다시 실행해 모두 통과함. 결과 해시와 판단을 적고, RB-02에서 고칠 명세(v14)의 해시를 적음. 원래 실패가 있는 여섯 파일은 새 실패가 없는지로 보고, 역할 구성이 바뀐 뒤의 Reviewer를 정함 |
