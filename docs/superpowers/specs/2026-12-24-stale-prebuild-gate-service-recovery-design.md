# 오래된 네이티브 바이너리 배포 차단과 Windows MCP 서비스 복구 설계

- 작업 위치: `feat/windows-install-support`, 기준 HEAD `12804078a823ef81786d7fa3f65e1da9bc65d43b`. 결과는 PR #121에 포함한다.
- 상태: 사용자 승인(2026-12-24, "둘다 승인"). 구현 중 이 브랜치의 push와 `native-prebuilds.yml` 실행·재실행도 함께 승인됨. merge, label, 배포는 승인 범위가 아니다.

## 1. 목적과 범위

**목적**
- **A. 배포 차단:** `prebuilds/`의 커밋된 바이너리가 현재 네이티브 입력보다 오래됐으면, 배포 workflow가 push, tag, publish를 하기 전에 멈춘다.
- **B. MCP 복구:** Windows에서 `service.json`이 없거나 손상돼도 끄기, 켜기, 전체 제거가 실제 서버에 적용된다. 서버가 실행 중인데 꺼졌다고 보고하지 않는다.

**범위 밖**
- PR 단계 차단, 배포 중 자동 재빌드
- `prebuilds/index.json`, `service.json`, `launcher.args`의 형식 변경과 새 공개 CLI
- macOS와 Linux의 MCP 동작 변경
- 플랫폼 하나만 제거할 때의 동작 변경
- 이름으로 프로세스를 찾거나 종료하는 방식
- merge, publish, label, 저장소 설정 변경

## 2. 결정 기록

### 사용자 결정

| ID | 결정 | 제외한 대안과 이유 |
|---|---|---|
| U1 | `package-lock.json`에서는 `node-gyp` 항목만 비교하고 5종을 한 번 다시 빌드한다 | ARC 버전만 뺀 lock 전체 비교: 바이너리와 무관한 의존성 변경에도 배포가 막힌다 |
| U2 | 현재 브랜치에 이어서 작업한다 | 새 브랜치: 사용자가 선택하지 않았다 |

### Orchestrator 결정(사용자에게 알렸고 반대 없음)

| ID | 결정 | 제외한 대안과 이유 |
|---|---|---|
| O1 | 정상 `service.json`에서도 Job 이름이 제한 시간 안에 사라지지 않으면 끄기를 실패로 보고한다 | 현재처럼 성공으로 보고: 종료를 확인하지 못했는데 꺼졌다고 알린다 |

### 작성자 판단

| ID | 판단 | 제외한 대안과 이유 |
|---|---|---|
| D1 | `node_modules/node-gyp` 항목 전체를 비교하고 하위 의존성은 뺀다 | 하위 의존성 포함: 무관한 갱신에 다시 막힌다 |
| D2 | 검사는 새 파일 `scripts/check-prebuilds.mjs`에 둔다 | digest 파일에 추가: 그 파일이 digest 입력이라, 검사 문구만 고쳐도 5종이 오래된 것이 된다 |
| D3 | `rehearse`, `release`, `publish`에서 검사한다 | `plan`에서 검사: 배포와 무관한 `master` push도 실패할 수 있다. pack에서만 검사: 버전 commit이 push된 뒤라 늦다 |
| D4 | PR은 막지 않는다 | PR 검사: 재빌드하는 workflow까지 막힐 수 있다 |
| D5 | Job 이름은 `service.json`, `launcher.args` 순으로 찾는다 | 새 백업 파일: 저장 형식이 늘어난다 |
| D6 | `service.json`을 쓸 수 없으면 Job을 종료한 뒤에도 런처 파일이 지워지는지 확인한다 | Job 이름만 믿기: `launcher.args`가 다른 Job을 가리키면 거짓 성공이 된다 |
| D7 | 둘 다 쓸 수 없으면 켜기도 런처 삭제를 먼저 확인하고, 남으면 실패한다 | 새 Job 이름으로 바로 시작: 이전 서버를 놓친다 |
| D8 | win32에서 켜기는 항상 `write` 다음에 `restart`를 한 번 실행한다 | `start` 유지: 이미 실행 중이면 아무것도 하지 않아 이전 서버가 남는다 |
| D9 | 끄기 시간 초과의 reason은 `unload_timeout`이다 | `command_failed`: win32 `restart`가 같은 상황에 이미 `unload_timeout`을 쓴다 |

## 3. A 설계: 배포 차단

### digest 입력

`scripts/native-input-digest.mjs`를 다음과 같이 바꾼다.
- 네이티브 파일 5개와 스크립트 2개는 지금처럼 파일 바이트를 쓴다.
- `package-lock.json`은 `packages['node_modules/node-gyp']` 객체의 `JSON.stringify` 결과만 쓴다. 항목이 없으면 이름을 밝힌 오류를 던진다.
- 입력 순서, 구분자, SHA-256, 기록 필드 이름은 그대로 둔다.

### 검사 스크립트

`scripts/check-prebuilds.mjs`는 읽기만 하고 Node 내장 모듈과 `nativeInputDigest`만 쓴다.

- **실행:** `node scripts/check-prebuilds.mjs [--root <폴더>]`. 기본값은 저장소 루트이고 `--root`는 테스트용이다. npm script나 공개 명령은 추가하지 않는다.
- **필수 tuple:** `darwin-arm64`, `darwin-x64`, `linux-arm64-gnu`, `linux-x64-gnu`, `win32-x64`
- **비교:** `prebuilds/index.json`의 모든 기록에 있는 `nativeInputDigest`를 `nativeInputDigest(root)`와 비교한다. 필수 목록에 없는 기록도 비교한다.
- **파일 해시:** 기록된 `sha256`을 `prebuilds/<tuple>/`의 `arc_safe_fs.node`와 실행 파일의 실제 해시와 비교한다. `win32-x64`는 `arc-launcher.exe`, 두 linux tuple은 `arc-sandbox` 기록이 있어야 한다(병합 전 추가, 사용자 승인 2026-12-24).

| 상황 | 출력 | 종료 코드 |
|---|---|---|
| 모두 일치 | stdout: `Prebuilds match the native inputs (5 tuples)` | 0 |
| digest가 다르거나 기록에 digest가 없음 | stderr: `Stale prebuilds: <tuple 목록>` | 1 |
| 필수 tuple 기록 없음 | stderr: `Missing prebuild records: <tuple 목록>` | 1 |
| 파일이 없거나 해시가 다름, 해시나 실행 파일 기록이 없음 | stderr: `Mismatched prebuild files: <tuple>/<파일> 목록` | 1 |
| index, 네이티브 입력, `node-gyp` 항목을 읽을 수 없음 | stderr: 대상 파일과 원인 | 1 |

문제가 여러 가지면 모두 출력한다. 이 세 경우에는 `Native installer prebuilds` workflow로 5종을 다시 빌드해 함께 커밋하라는 안내를 붙인다.

### `npm-publish.yml` 삽입 위치

단계 이름은 세 곳 모두 `Check committed prebuilds`다.

| job | 위치(현재 줄) | 조건 |
|---|---|---|
| `rehearse` | `Check source manifest`(64-65) 뒤, `Rehearse version bump`(66) 앞 | 없음 |
| `release` | `Check source manifest`(112-113) 뒤, `Bump version`(114) 앞. push는 146 | 없음 |
| `publish` | `Check source manifest`(183-185) 뒤, `Pack release`(186) 앞 | `steps.published.outputs.published == 'false'` |

`publish`에도 두는 이유는 `manual`과 `publish-current`가 `release`를 거치지 않기 때문이다.

### 차단된 뒤의 복구

먼저 `native-prebuilds.yml`로 5종을 다시 빌드한다. 5종과 `MANIFEST.sha256`을 함께 커밋한 새 PR을 만든 뒤, 막힌 방식에 따라 진행한다.

| 막힌 방식 | 다음 행동 |
|---|---|
| `release:*` label로 시작한 배포 | 새 PR에 원래 배포와 같은 `release:*` label을 하나 붙여 병합한다. 새 PR의 병합으로 배포가 다시 시작된다 |
| 버전을 직접 올린 배포(`manual`) 또는 `master`의 `publish-current` | 새 PR은 release label 없이 병합하고 `master`에서 `publish-current`를 실행한다 |

막힌 실행의 Re-run은 이전 commit을 다시 쓰므로 해결되지 않는다. 두 번째 경우에 label을 붙이면 현재 버전이 아직 배포되지 않았다는 오류로 멈춘다.

## 4. B 설계: Windows 서비스 복구

### Job 이름 찾기

1. `service.json`이 지금의 `readService()` 검증을 통과하면 그 `jobName`을 쓴다.
2. 아니면 `launcher.args`를 읽는다. 아래를 모두 만족할 때 `jobName`만 쓴다.
   - 일반 파일이고, 크기가 0보다 큰 짝수이며, 65,532바이트 이하다.
   - UTF-16LE로 읽은 전체 내용이 `--job <jobName> --no-window -- "<nodePath>" "<supervisor>" "<serviceFile>"` 형식과 정확히 맞는다.
   - `jobName`이 기존 `jobNamePattern`과 맞는다.
   - `nodePath`와 `supervisor`가 절대 경로이고 `serviceFile`이 현재 `unitPath`와 같다.
3. 둘 다 실패하면 Job 이름을 모르는 상태다. `launcher.args`의 경로는 실행이나 삭제에 쓰지 않는다.

### 메서드별 동작

"런처 확인"은 `arc-launcher-*.exe`를 기존 제한 시간(5초) 안에서 지워 보는 것이다. Windows는 실행 중인 exe를 지우지 못하므로, 남은 파일이 있으면 실행 중으로 본다.

| 메서드 | 정상 | `service.json`만 불가 | 둘 다 불가, 실행 중 | 둘 다 불가, 실행 중 아님 |
|---|---|---|---|---|
| `write` | 같은 Job 이름 사용 | `launcher.args`의 Job 이름을 다시 기록 | 런처 확인에서 `command_failed`. 런처 복사, 파일 기록, Run 값 등록을 하지 않음 | 런처 확인 뒤 새 Job 이름으로 기록 |
| `start` | 실행 중이면 그대로 성공, 아니면 시작 | `command_failed` | `command_failed` | `command_failed` |
| `restart` | 종료를 기다린 뒤 시작 | `command_failed` | `command_failed` | `command_failed` |
| `stop` | Job 종료, 대기, Run 값 삭제 | Job 종료, 대기, Run 값 삭제, 런처 확인 | Run 값 삭제, 런처 확인에서 `command_failed` | Run 값 삭제, 런처 확인, 성공 |
| `remove` | 변경 없음 | 변경 없음 | `stop`이 실패하므로 호출되지 않음 | 변경 없음 |

- `start`와 `restart`의 코드는 바꾸지 않는다. 켜기는 항상 `write`가 `service.json`을 복구한 뒤 이들을 호출한다.
- `write`의 런처 확인은 런처를 복사하기 **전에** 한다. 런처가 하나도 없는 첫 설치에서는 기다리지 않는다.
- `stop`의 실패 우선순위는 `registry_remove_failed`, `access_denied`, `unload_timeout`, `command_failed`(런처 남음) 순이다. Job 이름이 시간 안에 사라지지 않아도 Run 값은 삭제한다.
- Job을 열거나 종료하는 호출이 권한 부족(`EACCES`)으로 실패하면 `start`, `restart`, `stop`은 `access_denied`를 반환한다. 관리자 터미널에서 켠 서버를 일반 터미널에서 다룰 때 생긴다. `stop`은 이때도 Run 값을 삭제하므로, 다시 로그인하면 서버가 시작되지 않는다. 일반 터미널에 관리자 서버를 종료할 권한을 주지는 않는다(병합 전 추가, 사용자 승인 2026-12-24).
- 그 밖의 Job 오류는 지금처럼 바로 `command_failed`다.

### `lib/management/mcp.mjs` 호출부

- **끄기와 전체 제거(`decommission`):** `windows-run`이면 파일 유무와 관계없이 `service.stop()`을 호출한다. 다른 플랫폼의 조건식은 그대로 둔다.
- **켜기(`finishProvision`):** `windows-run`이면 `write` 뒤 항상 `restart`를 한 번 실행한다. `restart` 옵션이 있어도 두 번 실행하지 않는다. 다른 플랫폼은 지금의 `start`/`restart` 조건을 유지한다.
- **플랫폼 하나 제거(`removePlatform`):** 변경 없음(서버를 놓치거나 꺼졌다고 보고하지 않음).

| 사용자 동작 | 정상 | `service.json`만 불가 | 둘 다 불가, 실행 중 | 둘 다 불가, 실행 중 아님 |
|---|---|---|---|---|
| 끄기 | 종료 뒤 성공 | 종료 뒤 성공 | 실패, 서버 유지 | 성공 |
| 켜기 | 이전 서버 종료 뒤 시작 | 이전 서버 종료 뒤 같은 Job 이름으로 시작 | 실패, 이전 서버 유지 | 새로 시작 |
| 전체 제거 | 종료 뒤 삭제 | 종료 뒤 삭제 | 실패, `~/.arc/mcp` 유지 | 삭제 |

앞의 두 열에서 서버가 실행 중이 아니면 종료 단계만 건너뛰고 결과는 같다.

### 실패와 재시도

| reason | 뜻 | 재시도 |
|---|---|---|
| `unload_timeout` | Job 이름이 시간 안에 사라지지 않음 | 같은 동작을 다시 실행할 수 있다. `service.json`과 `launcher.args`가 남아 있다 |
| `command_failed`(둘 다 불가) | 런처가 실행 중이지만 Job 이름을 모름 | 끄기를 한 번 실행해 Run 값을 지운다. 로그아웃하고 다시 로그인한 뒤 원하는 동작을 다시 실행한다 |
| `registry_remove_failed` | Run 값을 지우지 못함 | 같은 동작을 다시 실행할 수 있다 |
| `access_denied` | 실행 중인 서버를 종료할 권한이 없음 | 관리자 터미널에서 다시 실행하거나, 로그아웃하고 다시 로그인한 뒤 다시 실행한다. 결과 화면에 같은 안내를 보여 준다 |

- 끄기가 실패해도 지금처럼 설정에는 `enabled: false`가 저장된다. 이 상태에서도 끄기, 켜기, 전체 제거는 서비스 단계를 다시 실행한다.
- 관리 화면에서는 끄기나 켜기가 실패한 직후 Apply로 같은 동작을 다시 실행할 수 있다. 화면을 다시 연 뒤에는 MCP server를 On으로 바꿨다가 Off로 되돌리고 Apply하면 끄기를 다시 실행한다(병합 전 추가, 사용자 승인 2026-12-24).
- 켜기가 실패하면 지금처럼 `enabled: true`가 저장되고 결과는 실패로 보고된다.
- 실패 reason 값은 새로 만들지 않는다.

## 5. 기존 spec 수정 문안

대상은 `docs/superpowers/specs/2026-12-22-windows-install-support-design.md`다.

- **C7 `jobName`(395):** "첫 `write` 때 C4 규칙으로 만들고, 그 뒤에는 유효한 `service.json`의 값을 다시 쓴다. `service.json`이 없거나 잘못됐으면 형식 전체를 검증한 `launcher.args`의 값을 쓴다. 둘 다 쓸 수 없으면 남은 런처를 모두 지운 뒤에만 새로 만든다(J95)."
- **C7 `write`(403) 앞에 추가:** "Job 이름을 알 수 없으면 먼저 `arc-launcher-*.exe`를 정해진 시간 안에서 지워 본다. 남은 파일이 있으면 아무것도 기록하지 않고 `command_failed`로 실패한다(J95)."
- **C7 `stop`(406) 교체:** "런처 묶음을 종료하고 Job 이름이 사라질 때까지 정해진 시간 안에서 기다린 뒤 Run 값을 삭제한다. 시간을 넘겨도 Run 값은 삭제하고 `unload_timeout`으로 실패를 보고한다. Run 값 삭제에 실패하면 `registry_remove_failed`가 우선한다. `service.json`이 없거나 잘못됐으면 `launcher.args`의 Job 이름을 쓰고, 그것도 쓸 수 없으면 종료 단계를 건너뛴다. 두 경우 모두 마지막에 `arc-launcher-*.exe`를 정해진 시간 안에서 지워 보고, 남은 파일이 있으면 `command_failed`, 모두 지워지면 성공이다(J95)."
- **C7 호출 순서(409)의 첫 문장 교체:** "`lib/management/mcp.mjs`는 win32에서 `write` 뒤 항상 `restart`를 한 번 실행한다. 다른 플랫폼의 `write`→`restart`/`start` 순서는 바꾸지 않는다. win32의 끄기와 전체 제거는 `service.json`이 없어도 `stop`을 호출한다."
- **J95(1071)의 결정 칸 교체:** "`service.json`이 없거나 손상되면 검증한 `launcher.args`의 Job 이름으로 종료하고, 런처 파일이 지워지는지로 실행 여부를 확인함. Job 이름을 모르면 `stop`과 `write` 모두 런처 파일로만 판단함". 기존 제외 대안은 유지하고 "새 Job 이름으로 바로 시작: 이전 서버를 놓침"을 추가한다.
- **`npm-publish.yml` 설명(891) 교체:** "prebuild를 빌드하지 않는다. 버전을 올리기 전과 pack 전에 커밋된 prebuild가 현재 네이티브 입력과 맞는지 검사한다."
- J30, J90, J93은 변경 없음(cmd.exe와 pid 파일을 쓰지 않고 `launcher.args` 형식도 그대로임).

## 6. 완료 기준과 테스트

| ID | 기준 | 테스트 |
|---|---|---|
| C1 | 기록된 digest가 하나라도 다르면 배포와 dry-run이 해당 tuple을 표시하고 push, tag, publish 전에 멈춘다. ARC 버전만 바뀌면 통과한다 | 새 `tests/node/check-prebuilds.test.mjs`, `tests/node/npm-publish-workflow.test.mjs`의 세 위치와 조건 |
| C1a | `node-gyp` 항목 변경은 digest를 바꾸고 다른 패키지 변경은 바꾸지 않는다. 항목이 없으면 실패한다 | `tests/node/native-input-digest.test.mjs` |
| C1b | 필수 tuple 누락, digest 없는 기록, 읽을 수 없는 index는 종료 코드 1이다 | `tests/node/check-prebuilds.test.mjs` |
| C1c | 다시 빌드해 커밋한 5종이 검사를 통과한다 | `node scripts/check-prebuilds.mjs`, `tests/node/native-loader.test.mjs` |
| C2 | `service.json`이 없거나 손상되고 `launcher.args`가 정상이면, 끄기는 서버가 끝난 뒤에만 성공하고 켜기는 이전 서버를 끝낸 뒤 같은 Job 이름으로 시작한다 | `tests/node/mcp-service.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, 실제 Windows 테스트 |
| C2a | 정상 상태에서도 Job 이름이 시간 안에 사라지지 않으면 Run 값을 지우고 `unload_timeout`을 반환하며, 다시 시도할 수 있다 | `tests/node/mcp-service.test.mjs`의 기존 시간 초과 기대값 변경 |
| C3 | 둘 다 쓸 수 없고 실행 중이면 끄기, 켜기, 전체 제거가 실패한다. 실행 중이 아니면 모두 끝낼 수 있다 | `tests/node/mcp-service.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, 실제 Windows 테스트 |
| C4 | macOS와 Linux의 서비스 명령과 순서가 그대로다. 이름으로 프로세스를 찾지 않는다. 형식이 틀린 `launcher.args`의 값은 쓰지 않는다 | 기존 launchd와 systemd 테스트, 잘못된 `launcher.args` 사례별 테스트 |

**바꿔야 할 기존 테스트**
- `mcp-service.test.mjs:597-600`: 새 이름이 아니라 `launcher.args`의 기존 Job 이름을 기대한다.
- `mcp-service.test.mjs:603-610`: 유효한 `service.json`을 먼저 만든다. 둘 다 없으면 이제 변조된 런처를 지우고 다시 복사하기 때문이다.
- `mcp-service.test.mjs:747-761`: `Infinity` 사례는 `unload_timeout`을 기대한다.
- `mcp-service.test.mjs:902-914`: `service.json`만 손상되면 서버 종료와 성공을 기대하고, 두 파일이 모두 손상된 사례를 추가한다.

## 7. 구현 단위와 순서

| 단위 | 내용 | 파일 | 의존 |
|---|---|---|---|
| T1 | digest 규칙, 검사 스크립트, workflow | `scripts/native-input-digest.mjs`, `scripts/check-prebuilds.mjs`(신규), `.github/workflows/npm-publish.yml`, `tests/node/native-input-digest.test.mjs`, `tests/node/check-prebuilds.test.mjs`(신규), `tests/node/npm-publish-workflow.test.mjs`, `tests/node/package.test.mjs`(`rootScripts`에 새 스크립트 추가) | 없음 |
| T2 | 서비스 복구와 호출부, 기존 spec | `lib/installer/mcp-service.mjs`, `lib/management/mcp.mjs`, `tests/node/mcp-service.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, `docs/superpowers/specs/2026-12-22-windows-install-support-design.md` | 없음 |
| T3 | manifest 갱신 | `MANIFEST.sha256` | T1, T2 |
| T4 | push와 CI 빌드(Orchestrator가 사용자 승인을 받아 수행) | 없음 | T3 |
| T5 | CI 결과 5종 커밋 | `prebuilds/**`, `MANIFEST.sha256` | T4 |
| T6 | 새 prebuild 검사와 Windows CI 확인 | 없음 | T5 |

- T4 뒤에는 digest 입력 파일을 고치지 않는다. 고치면 5종을 다시 빌드해야 한다.
- T5와 T6은 PR #121 병합 전에 끝낸다. 그렇지 않으면 이 PR의 배포부터 새 검사에 막힌다.
- **변경 없음:** `native/**`와 `scripts/build-native.mjs`(빌드 방식과 런처 형식 유지), `.github/workflows/native-prebuilds.yml`(재빌드를 막지 않음), `.github/scripts/release-plan.mjs`(기존 label 규칙으로 복구 가능), `lib/release/artifact.mjs`(pack 단계는 너무 늦음)
- **난이도와 plan 깊이:** Planned. 검증 경로가 둘이고 재빌드 순서 의존성이 있다. 저장 형식과 공개 인터페이스는 바뀌지 않아 Architectural이 아니다.
- **위험:** A는 낮음~중간(잘못 판정하면 배포가 막힘), B는 중간(프로세스 종료와 상태 보고)이다.

## 8. 남는 한계와 확인하지 못한 점

- 검사는 PR이 `master`에 병합된 뒤 배포할 때 동작한다. 오래된 바이너리가 `master`에 들어가는 것 자체는 막지 않는다.
- `node-gyp` 하위 의존성만 바뀌면 감지하지 않는다. 결과에 영향이 작다는 것은 판단이며 실험으로 확인하지 않았다.
- 두 파일을 모두 쓸 수 없고 서버가 실행 중이면 ARC가 서버를 직접 끝낼 수 없다. 로그아웃이 필요하다.
- 런처 exe를 다른 폴더로 옮긴 경우는 찾지 못한다.
- `dry-run`은 `master`에서만 실행할 수 있어, 병합 전에는 스크립트와 workflow 테스트로만 C1을 확인한다.
- 끄기가 실패해도 관리 화면에는 꺼짐으로 표시된다. 화면을 다시 열면 실패했다는 표시는 남지 않는다.
