# ARC 런타임 MCP 전환 2단계 설계

- 문서: `docs/superpowers/specs/2026-12-16-mcp-phase2-design.md`
- 날짜: 2026-12-16
- 상태: 초안, 사용자 승인 전
- 재개 기록(2026-12-17): plan 1의 T5부터 다른 PC에서 이어 하기 위해 이 spec과 plan을 다시 승인받았습니다. 내용, 범위, 기준은 바꾸지 않았습니다.
- 재승인 기록(2026-12-17): plan 2 최종 Reviewer의 non-blocking 지적 4개를 고치기 위해, 진행 기록이 더해진 이 spec과 plan을 다시 승인받았습니다. 내용, 범위, 기준은 바꾸지 않았습니다.
- 난이도와 위험: Architectural(A1, A2), 위험 높음
- 실행 대상: 새 브랜치 `feat/runtime-mcp-phase2`. 1단계 마무리 커밋이 끝난 `feat/runtime-mcp-core`의 HEAD에서 만듭니다. 기준 커밋은 `ffecf427`입니다.
- 관련 문서
  - 1단계 spec: `docs/superpowers/specs/2026-12-16-arc-cli-to-mcp-design.md`
  - 1단계 마무리 설계: `docs/superpowers/specs/2026-12-16-mcp-phase1-closeout-design.md`
- 이 spec의 plan
  - plan 1: `docs/superpowers/plans/2026-12-16-mcp-phase2-runtime-ts.md` (4–5절)
  - plan 2: `docs/superpowers/plans/2026-12-16-mcp-phase2-server-package.md` (6–8절)

## 1. 배경과 목적

사용자의 목표는 CLI에 최소 기능만 남기고 나머지를 MCP로 옮기는 것입니다. 장기적으로 MCP 서버가 각 플랫폼 홈의 런타임 사본에 의존하지 않아야 합니다.

1단계에서 런타임 코어를 `~/.arc/runtime` 한 곳으로 모았고, 플랫폼 홈의 런타임 사본에 대한 의존은 없어졌습니다. 남은 문제는 세 가지입니다.

1. 런타임 모듈 39개 중 37개가 아직 손으로 쓴 JavaScript입니다.
2. 관리 도구 4개(`arc_system_status`, `arc_watch_events`, `arc_configure_preview`, `arc_configure_apply`)는 npm 패키지의 코드를 불러옵니다. npx 캐시가 지워지거나, npm 패키지가 따로 갱신되거나 삭제되면 네 도구가 모두 `management_unavailable`을 돌려줍니다.
3. 최근 MCP 오류와 새 버전 확인은 `arc` 화면에서만 볼 수 있습니다.

## 2. 범위

**목표**
- G1: 남은 런타임 모듈 37개를 TypeScript로 옮깁니다. 동작은 바꾸지 않습니다.
- G2: 런타임 JS를 하나도 import하지 않아도 빌드되게 합니다. 지금은 TS5011로 멈춥니다.
- G3: ARC 패키지 전체를 `~/.arc/mcp/server`에 복사하고, 관리 도구가 이 사본만 쓰게 합니다.
- G4: `arc_system_status`에 최근 MCP 오류와, 요청할 때만 실행하는 새 버전 확인을 추가합니다.

**제외**
- 업그레이드, 제거, MCP On/Off를 MCP 도구로 만드는 것
- `arc` TUI와 `arc watch` 화면 변경
- 새 비대화형 CLI 명령, 런타임 명령의 CLI 예비 경로 제거
- `arc` CLI를 `~/.arc`의 사본으로 실행하는 것
- `lib/runtime` 밖 코드의 TypeScript 이전
- 플랫폼 홈의 설정과 상태 데이터 이동
- Gemini 대기 한도, 1단계 R6, Grok MCP 지원
- npm 배포와 버전 변경

**실패로 보는 결과**
- AG1: TypeScript 이전 때문에 런타임 명령의 출력, 종료 코드, 저장 형식이 달라지는 것
- AG2: 사본 교체가 실패했을 때 쓰던 서버 사본까지 잃는 것
- AG3: 새 버전 확인이 실패하거나 느려서 상태 조회 전체가 실패하는 것
- AG4: 서버 사본과 실행 중인 서버의 버전이 다른데도 관리 도구가 실행되는 것

### 2.1 CLI와 MCP의 경계

| 기능 | 위치 | 근거 |
|---|---|---|
| 첫 설치 | CLI | 서버가 아직 없음 |
| 업그레이드 | CLI | npm 패키지를 바꾸고 서버를 재시작함 |
| 제거 | CLI | 서버를 재시작하거나 끄고 파일을 지움 |
| MCP On/Off | CLI | 꺼진 서버는 자신을 켤 수 없고, Off는 자신을 종료함 |
| 실시간 활동 화면 | CLI | 터미널 화면임. MCP는 `arc_watch_events` 스냅샷을 제공 |
| 설정 변경 | 양쪽 | 서버 장애 때 복구하고 Grok을 지원하려면 `arc`에도 필요함 |
| 런타임 명령 16개 | MCP 우선, CLI 예비 | 1단계 D-U3 |
| 차단된 dispatch 정리 | MCP(`arc_cleanup_dispatches`)와 TUI | 이미 양쪽에 있음 |
| 최근 MCP 오류, 새 버전 확인 | 양쪽 | 이번에 MCP에 추가 |

## 3. 용어와 사본의 수명주기

- **코어**: `~/.arc/runtime`. 런타임 모듈과 `core.json`이 있습니다.
- **서버 사본**: `~/.arc/mcp/server`. 이 spec에서 ARC 패키지 전체 사본으로 넓힙니다.
- **원본 패키지**: 실행 중인 `arc`의 패키지 루트입니다. npm 전역 설치, npx 캐시, 소스 저장소 중 하나입니다.
- **in-place 적용**: MCP 서버 안에서 실행하는 Configure입니다. 서비스를 재시작하지 않습니다.

**복사 뒤에도 원본 npm 패키지는 지우지 않습니다.** `arc` 명령, 첫 설치, 업그레이드, 제거가 이 패키지를 쓰기 때문입니다.

| 사본 | 쓰는 곳 | 만드는 때 | 교체하는 때 | 지우는 때 |
|---|---|---|---|---|
| npm 전역 패키지 | `arc` 명령, 첫 설치, 업그레이드, 제거 | `npm install -g` | `arc`의 Upgrade 또는 사용자의 npm 명령 | Uninstall의 Everything 또는 `npm uninstall -g` |
| npx 캐시 | npx로 실행한 `arc` | npx 실행 | npm이 관리 | npm이 관리. ARC는 지우지 않음 |
| `~/.arc/mcp/server` | MCP 서버, 관리 도구 4개 | 첫 install의 `ensure` | `arc`에서 하는 설치·Configure, Upgrade, MCP On | 마지막 플랫폼 제거 또는 Everything |
| `~/.arc/runtime` | 런타임 도구 16개, CLI 예비 경로 | 첫 install | 코어 내용이나 버전이 바뀐 install·Upgrade | 마지막 플랫폼 제거 또는 Everything |
| `<플랫폼 홈>/skills/arc/runtime/cli.mjs` | CLI 예비 경로의 입구 | 해당 플랫폼 install | 해당 플랫폼 install·Upgrade | 해당 플랫폼 제거 |
| `server.tmp-*`, `server.previous-*` | 교체 중의 임시·이전 사본 | 서버 사본 교체 | 해당 없음 | 교체 직후. 남으면 다음 교체 때 정리(6.4) |

- 교체가 끝나면 서버 사본은 하나만 남습니다. 교체 중에는 이전 사본과 새 사본이 함께 있습니다.
- 서버 사본 안에는 `lib/runtime`과 `shared/skill/runtime`이 있습니다. `~/.arc/runtime`까지 세면 같은 릴리스의 런타임 코드가 세 벌입니다. 앞의 둘은 관리 코드의 import와 설치 페이로드로 쓰고, 런타임 도구는 코어만 씁니다.
- 저장소에서 손으로 고치는 원본은 하나입니다. `src/runtime`에서 `lib/runtime`을 만들고, 거기서 `shared/skill/runtime`을 만듭니다. 뒤의 둘은 커밋하는 생성물입니다.

## 4. TypeScript 빌드 계약

### 4.1 `tsconfig.runtime.json`

**이전하는 동안**

```json
{
  "compilerOptions": {
    "strict": true,
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "target": "es2023",
    "rootDir": ".",
    "allowJs": true,
    "checkJs": false,
    "rootDirs": ["src/runtime", "lib/runtime"],
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "types": ["node"],
    "declaration": false,
    "newLine": "lf"
  },
  "include": ["src/runtime/**/*.mts"]
}
```

**이전을 마친 뒤**

```json
{
  "compilerOptions": {
    "strict": true,
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "target": "es2023",
    "rootDir": ".",
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "types": ["node"],
    "declaration": false,
    "newLine": "lf"
  },
  "include": ["src/runtime/**/*.mts"]
}
```

- `rootDir`가 있으므로 런타임 JS import가 없어도 출력 경로는 `<outDir>/src/runtime/...`입니다.
- `verbatimModuleSyntax`는 값 import를 지우지 않게 합니다. 타입은 `import type`으로 가져와야 합니다.
- `erasableSyntaxOnly`는 `enum`처럼 실행 코드를 새로 만드는 문법을 막습니다.

### 4.2 `scripts/build-mcp.mjs`

1. `src/runtime` 아래의 `.mts`를 하위 폴더까지 찾습니다. 상대 경로의 구분자는 `/`로 통일합니다.
2. `src/runtime/<경로>.mts`의 출력은 `lib/runtime/<경로>.mjs`입니다. 필요한 하위 폴더를 만든 뒤 복사합니다.
3. 두 프로젝트가 모두 컴파일된 뒤에만 파일을 씁니다.
4. 명령 이름과 출력 문구 `mcp build: verified|generated`는 바꾸지 않습니다.

`--check` 규칙은 다음과 같습니다.

| 상황 | 이전하는 동안 | 마친 뒤 |
|---|---|---|
| `.mts`의 생성물이 없거나 다름 | 실패: `lib/runtime/<경로> differs from the generated file` | 같음 |
| 원본 `.mts`가 없는 `lib/runtime/**/*.mjs` | 허용 | 실패: `lib/runtime/<경로> has no source` |
| `lib/mcp` 검사 | 지금과 같음 | 지금과 같음 |

전환 상태를 나타내는 옵션은 두지 않습니다. 마지막 작업에서 스크립트와 테스트를 함께 바꿉니다.

### 4.3 상태별 통과 조건

| 조건 | 이전 중 작업마다 | 마무리 |
|---|---|---|
| `build-mcp`, `update-runtime-assets`, `update-manifest`의 `--check` | 통과 | 통과 |
| export와 단독 import 검사(5.1) | 통과 | 통과 |
| import 순서와 값 비교(5.2) | 옮긴 모듈 모두 차이 없음 | 37개와 `command` 모두 차이 없음 |
| 옮긴 모듈의 관련 테스트 | 통과 | 통과 |
| `lib/runtime`의 JS 원본 | 아직 옮기지 않은 모듈만 있음 | 없음 |
| `src/runtime`이 JS 이웃을 import | `command.mts`만 허용 | 없음 |

생성 순서는 `build-mcp` → `update-runtime-assets` → `update-manifest`입니다. 작업마다 생성물을 함께 커밋합니다.

### 4.4 이전 순서

의존하는 모듈을 먼저 옮깁니다. 서로 순환하는 모듈은 한 작업에서 함께 옮깁니다. `bootstrap`은 순환에 속하지 않지만 `store`와 `cooperative-schema`를 쓰고 4단계의 `role-routing`이 이를 쓰므로, 3단계의 순환 묶음 다음에 옮깁니다.

| 단계 | 모듈 |
|---|---|
| 0 | 빌드 기반, export fixture, 5.2의 기준 자료 |
| 1 | `platform-registry`, `scope`, `operations`, `capabilities`, `git-query`, `gemini-stream`, `grok-stream`, `role-dispatch-policy`, `role-routing-config`, `local-cli`, `git-evidence`, `schema` |
| 2 | `host-service`, `grok-sandbox`, `role-observe`, `gate`, `handoff-record`, `tool-access`, `role-dispatch-store`, `role-bridge-args` |
| 3(순환) | `store`, `acceptance`, `assignment`, `verification`, `target-preparation`, `cooperative-schema`, `external`. 이어서 `bootstrap` |
| 4(순환) | `role-routing`, `native-host-service`, `role-supervisor` |
| 5 | `identity`, `evaluate`, `cooperative`, `adapters/claude`, `adapters/codex`, `role-bridge` |
| 6 | `command.mts`의 임시 변환 제거, 마무리 설정과 검사 |

plan은 검토 크기에 맞춰 한 단계를 여러 작업으로 나눌 수 있습니다. 단계 순서와 순환 묶음은 유지합니다.

### 4.5 코드 규칙

- 로직 정리, 이름 변경, 메시지 변경을 함께 하지 않습니다.
- 상대 import의 경로와 순서를 유지합니다.
- `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error`, `as any`를 쓰지 않습니다.
- `any`는 JSON에서 읽은 문서의 타입에만 씁니다. 대상은 워크플로 상태, dispatch 기록, 명령 입력, 플랫폼 CLI의 이벤트입니다. `type Dict = Record<string, any>` 같은 별칭으로 선언하고, 어떤 JSON인지 한 줄로 적습니다.
- `as unknown as`는 쓰지 않습니다. 지금 `command.mts`에 있는 9개는 6단계에서 없앱니다.
- 타입만 담은 새 모듈을 `src/runtime`에 만들지 않습니다. 빈 `.mjs`가 생겨 고정된 모듈 목록과 어긋납니다. 공유 타입은 그 값을 만드는 모듈에서 export합니다.

### 4.6 바뀌지 않는 계약

- 모듈 이름과 개수: 39개
- `RUNTIME_MODULE_PATHS`, `COOPERATIVE_RUNTIME_MODULES`, `RUNTIME_CORE_MODULES`의 내용과 순서
- `core.json` 형식, 입구 파일, `cooperative-9` 라벨
- 런타임 명령 16개의 입력, 출력, 종료 코드
- 워크플로 상태와 dispatch 기록 형식

생성물의 바이트와 `runtimeHash`는 바뀝니다. 릴리스마다 일어나는 변화와 같습니다.

## 5. 동작 보존의 검증 계약

### 5.1 저장소에 남기는 검사

**fixture: `tests/node/fixtures/runtime-exports.json`**

```json
{
  "version": 1,
  "modules": {
    "acceptance.mjs": {"exports": ["이름순으로 정렬한 export 이름"], "standalone": "ok"}
  }
}
```

- 키는 `lib/runtime` 기준 상대 경로입니다.
- 모듈을 옮기기 전에 기준 커밋의 JS로 만듭니다.
- `standalone`은 새 Node 프로세스에서 그 모듈을 첫 번째로 import한 결과입니다. 성공은 `"ok"`, 실패는 오류의 `code`이고, `code`가 없으면 오류 이름입니다.

**테스트: `tests/node/runtime-ts-contract.test.mjs`**
1. fixture의 키가 `RUNTIME_MODULE_PATHS`의 39개와 같습니다.
2. 각 모듈의 export 이름 집합이 fixture와 같습니다.
3. 각 모듈을 별도 프로세스에서 import한 결과가 `standalone`과 같습니다. 성공한 모듈은 표준 출력과 오류 출력이 비어 있어야 합니다.

나중에 export를 의도해서 바꾸는 작업은 fixture도 함께 고칩니다.

### 5.2 이전 작업 중에만 쓰는 비교

비교 스크립트와 기준 파일은 저장소 밖의 임시 폴더에 둡니다. 결과는 plan의 작업 기록에 남깁니다.

1. 기준 커밋의 `lib/runtime`과 `lib/policy`를 임시 폴더에 같은 구조로 꺼냅니다.
2. **import 순서:** Node의 `vm.SourceTextModule`로 각 모듈의 정적 import 지정자 목록을 읽어 비교합니다. 목록과 순서가 같아야 합니다. 모든 모듈의 목록이 같으면 전체 평가 순서도 같습니다.
3. **export 값:** 함수가 아닌 export 값을 깊은 비교로 확인합니다. 코드 문자열이나 상수가 바뀌는 일을 찾기 위한 것입니다.

허용하는 차이는 없습니다. 차이가 나오면 그 작업을 멈추고 원인을 보고합니다.

### 5.3 기존 테스트

- 옮긴 모듈을 직접 쓰거나 소스를 읽는 테스트를 작업마다 실행합니다. 목록은 plan에서 확정합니다.
- `tests/node/platform-registry.test.mjs`, `tests/node/host-gemini-grok.test.mjs`, `tests/node/runtime-external.test.mjs`는 생성된 소스의 문자열을 읽습니다. 형식 차이로 실패하면 테스트를 바로 고치지 않고 보고합니다.

## 6. 서버 사본 계약

### 6.1 복사 목록

사본은 다음 파일의 합집합입니다. 그 밖의 파일은 복사하지 않습니다.

1. 원본 패키지의 `MANIFEST.sha256`에 적힌 모든 파일
2. `MANIFEST.sha256`
3. 설치기 기본 registry의 각 `payloadPrefix`에 대한 `<payloadPrefix>/skill/models.toml`. 지금은 `claude`, `codex`, `gemini`, `grok` 4개입니다.

이 범위가 필요한 이유는 Configure의 `verifyPayload`가 패키지 전체를 MANIFEST와 대조하기 때문입니다.

- 상대 경로를 그대로 유지합니다. 서버 시작 경로는 계속 `lib/mcp/server.mjs`입니다.
- 소스 저장소에서 실행해도 `.git`, `node_modules`, `src`, `tests`는 복사되지 않습니다.

### 6.2 파일 검사와 권한

- MANIFEST의 줄 형식은 `<64자리 16진수><공백 2개><상대 경로>`입니다. 형식이 틀리거나, 경로가 중복되거나, 절대 경로·`..`·역슬래시가 있으면 실패합니다.
- 원본의 각 파일과 중간 폴더는 심볼릭 링크가 아니어야 하고, 복사 대상은 일반 파일이어야 합니다.
- MANIFEST에 적힌 파일은 읽은 바이트의 SHA-256이 일치해야 합니다. `models.toml`은 MANIFEST에 없으므로 존재 여부와 파일 종류만 확인합니다.
- 폴더는 `0700`, 파일은 `0600`으로 씁니다. 서버와 npm은 Node 프로세스로 실행하고 native 파일은 읽어서 불러오므로 실행 권한이 필요 없습니다.

### 6.3 교체 순서

관리 잠금을 가진 상태에서 실행합니다. `ensure`와 `enable`은 이미 잠금 안에서 동작합니다.

1. 남은 사본을 정리하고 복구합니다(6.4).
2. `~/.arc/mcp/server.tmp-<pid>`를 만들고 전체를 복사합니다. 6.2의 검사를 함께 합니다.
3. 사본의 `package.json`에서 버전을 읽습니다. 비어 있거나 문자열이 아니면 실패합니다.
4. 기존 `server`를 `server.previous-<임의 값>/server`로 옮깁니다.
5. `server.tmp-<pid>`를 `server`로 옮깁니다.
6. 이전 사본을 지웁니다.
7. config를 저장하고 기존 순서대로 서비스를 시작하거나 재시작합니다.

**실패했을 때**

| 실패 위치 | 처리 |
|---|---|
| 1의 정리 | 계속 진행하고 남은 경로를 알림 |
| 2–3 | 임시 사본을 지움. 기존 `server`와 config는 그대로 |
| 4 | 임시 사본을 지움. 기존 `server`는 그대로 |
| 5 | 이전 사본을 `server`로 되돌리고 임시 사본을 지움 |
| 5의 되돌리기도 실패 | `server.previous-*`를 지우지 않음. 다음 `ensure`가 복구 |
| 6 | 교체는 성공으로 봄. 남은 경로를 알리고 다음 교체 때 정리 |

- 2–5의 실패는 MCP 단계 결과 `{status:'failed', reason:'server_copy_failed'}`로 돌려줍니다.
- 표시 문구는 `MCP: failed (server_copy_failed) — <문제가 된 절대 경로>`입니다.
- 정리 실패는 `MCP: old server copy not removed — <절대 경로>` 한 줄을 결과에 더합니다. `status`는 바꾸지 않습니다.
- MCP 단계가 실패해도 이미 끝난 플랫폼 설치 결과는 바뀌지 않습니다. 지금과 같습니다.

### 6.4 중단으로 남은 사본

교체 시작 때 `~/.arc/mcp` 바로 아래의 `server.tmp-*`와 `server.previous-*` 폴더만 다룹니다.

1. `server`가 없고 `server.previous-*/server`가 있으면, 수정 시각이 가장 최근인 것을 `server`로 되돌립니다.
2. 나머지 `server.tmp-*`와 `server.previous-*`를 지웁니다.
3. 이름이 같아도 폴더가 아니면 건드리지 않습니다.

모든 관리 작업이 같은 잠금을 쓰므로 다른 작업이 만들고 있는 사본을 지우지 않습니다. 전체 제거는 `~/.arc/mcp`를 통째로 지우므로 남은 사본도 함께 없어집니다.

### 6.5 config와 버전 확인

- `provision`은 `config.packageRoot`에 `mcpPaths(userHome).serverDir`을 기록합니다. 원본 패키지 경로를 기록하지 않습니다.
- `config.packageVersion`은 사본의 `package.json` 버전입니다.
- 필드 이름과 `schema:1`은 바꾸지 않습니다.
- in-place 적용은 사본을 교체하지 않습니다. 지금처럼 실행 중인 관리 코드의 패키지 루트를 기록하므로, 사본에서 실행 중이면 사본 경로가 유지됩니다.
- config가 없는 상태에서 Off를 저장하는 경로는 사본이 없으므로 지금처럼 원본 패키지 경로를 기록합니다. 다음 On에서 사본 경로로 바뀝니다.

서버는 시작할 때의 `packageVersion`을 유지합니다. 관리 도구를 호출할 때마다 `packageRoot/package.json`의 버전과 비교하고, 다르면 `management_unavailable`을 돌려줍니다. 이 검사는 바꾸지 않습니다.

| 서버 사본 | 실행 중인 서버 | 코어 | 결과 |
|---|---|---|---|
| V | V | V | 모두 동작 |
| W로 교체됨 | V, 재시작 전 | V 또는 W | 관리 도구는 `management_unavailable`. 재시작하면 해소 |
| W | W | V | 상태와 활동 조회는 동작. 런타임 도구와 Configure 적용은 `runtime_version_mismatch` |
| V | V | W | 위와 같음. 런타임 명령은 CLI 예비 경로로 실행 가능 |

세 번째 상태는 새 버전의 `arc`에서 Configure나 Upgrade 없이 MCP만 켰을 때 생길 수 있습니다. 지금도 있는 동작이며, `arc`에서 Configure를 적용하면 맞춰집니다.

### 6.6 상황별 동작

| 상황 | 서버 사본 |
|---|---|
| 첫 설치, `arc`에서 Configure 적용 | 원본 패키지에서 새로 복사. 버전이 같아도 다시 복사 |
| MCP가 꺼진 상태의 설치 | 사본은 갱신하고 서비스는 시작하지 않음. 지금과 같음 |
| MCP On | 새로 복사하고 서비스 시작 |
| MCP Off | 서비스와 등록만 해제. 사본은 유지 |
| 플랫폼 하나 제거 | 사본을 바꾸지 않고 서비스만 재시작 |
| 마지막 플랫폼 제거, Everything | `~/.arc/mcp`와 함께 삭제. 등록 해제에 실패하면 지금처럼 재시도를 위해 보존 |
| `arc`의 Upgrade | 새 패키지에서 복사한 뒤 재시작 |
| Upgrade의 설정 재적용이 보류됨 | 이전 사본 유지. `arc`에서 Configure를 적용하면 교체 |
| npx로 설치 또는 업그레이드 | npx 캐시에서 복사. 이후 캐시가 지워져도 동작 |
| ARC 밖에서 npm 패키지 갱신·삭제 | 영향 없음. 사본의 버전으로 계속 동작 |
| 소스 저장소에서 실행 | MANIFEST 목록만 복사. 파일을 고친 뒤 MANIFEST를 갱신하지 않았으면 `server_copy_failed` |
| MCP의 Configure 적용 | 사본과 서비스를 바꾸지 않음 |

**기존 설치의 전환:** 다음 Upgrade나 `arc`의 Configure 적용에서 전체 사본으로 바뀝니다. 그 전에는 기록된 `packageRoot`를 지금처럼 씁니다. `packageRoot`가 없는 옛 config는 지금처럼 `management_unavailable`입니다.

**npm 패키지를 지운 뒤의 복구:** `arc` 명령이 없으므로 `npx --yes @yunhozz/arc`를 실행합니다.

## 7. `arc_system_status` 확장

### 7.1 입력

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["platform", "cwd"],
  "properties": {
    "platform": {"enum": ["claude", "codex", "gemini", "grok"]},
    "cwd": {"type": "string", "minLength": 1},
    "input": {"type": "object"}
  }
}
```

`input`의 내용은 관리 모듈이 검사합니다.

- 허용 형태: `{checkUpdate?: boolean}`
- `input`이 없거나 `{}`이거나 `checkUpdate:false`이면 새 버전을 확인하지 않습니다.
- 다른 키가 있거나 `checkUpdate`가 boolean이 아니면 `exitCode:2`와 `{workflowId:null, decision:"deny", reasonCode:"invalid_request", message}`를 돌려줍니다. `arc_watch_events`의 입력 위반과 같은 형태입니다.

### 7.2 출력

기존 필드는 그대로 두고 `server.recentErrors`와 최상위 `update`를 더합니다. `schema`는 1입니다.

```json
{
  "schema": 1,
  "server": {
    "recentErrors": [
      {"at": "2026-12-16T00:00:00.000Z", "tool": "arc_status", "platform": "claude", "kind": "runtime_error"}
    ]
  },
  "update": {
    "state": "available",
    "currentVersion": "0.8.1",
    "latestVersion": "0.9.0",
    "reason": null
  }
}
```

위 예시는 추가된 필드만 보여 줍니다.

**`server.recentErrors`**
- 항상 배열입니다. 최신순으로 최대 20개입니다.
- `kind`는 `server_error`, `runtime_error`, `client_disconnected` 중 하나입니다.
- `/arc/status`의 `activity.recentErrors`와 같은 자료입니다. 모든 플랫폼의 호출이 들어갑니다.
- 서버 메모리에만 있으므로 재시작하면 비워집니다. 거부나 보류 결과(`exitCode` 2, 3)는 들어가지 않습니다.

**`update`**

| 상황 | `state` | `latestVersion` | `reason` |
|---|---|---|---|
| 확인을 요청하지 않음 | `update` 자체가 `null` | 해당 없음 | 해당 없음 |
| 더 새 버전이 있음 | `available` | 버전 | `null` |
| 현재 버전이 최신이거나 더 높음 | `current` | 버전 | `null` |
| 확인하지 못함 | `unknown` | `null` | 아래 코드 |

`currentVersion`은 실행 중인 서버의 `packageVersion`입니다. npm 전역 패키지의 버전이 아닙니다.

| `reason` | 뜻 |
|---|---|
| `current_version_invalid` | 현재 버전이 `숫자.숫자.숫자` 형식이 아님. npm을 실행하지 않음 |
| `npm_not_found` | npm CLI를 찾지 못함 |
| `npm_failed` | npm을 시작하지 못했거나 실패로 끝남. 네트워크 오류도 포함 |
| `invalid_response` | npm은 성공했지만 패키지 이름이나 버전을 확인할 수 없음 |
| `timeout` | 제한 시간 안에 끝나지 않음 |

새 버전 확인에 실패해도 `exitCode`는 0이고 나머지 상태는 정상으로 돌려줍니다. npm의 출력은 결과와 로그에 넣지 않습니다.

### 7.3 새 버전 확인

새 모듈 `lib/management/version-check.mjs`가 맡습니다.

```js
export const UPDATE_CHECK_TIMEOUT_MS = 10000;
export async function checkUpdate({currentVersion, env, cwd, timeoutMs, execPath, runNpm}) {}
// 예외를 던지지 않고 7.2의 update 객체를 돌려줍니다.
```

**npm을 찾는 순서**
1. config에 저장된 `PATH`의 절대 경로들을 앞에서부터 확인합니다.
2. 찾지 못하면 서버를 실행한 Node의 폴더에서 `npm`을 확인합니다.

두 경우 모두 `lib/npm/context.mjs`의 `npmExecutable` 검사를 씁니다. 실제 파일이 이름이 `npm`인 패키지의 `bin/npm-cli.js`여야 합니다. 이 함수는 export만 추가하고 동작은 바꾸지 않습니다. 버전 관리 도구가 만든 대체 실행 파일은 찾지 못할 수 있으며, 이때는 2로 넘어갑니다.

**실행**
- `lib/npm/upgrade.mjs`의 `resolveLatest`로 `npm view @yunhozz/arc@latest --json`을 실행합니다.
- 작업 폴더는 호출의 `cwd`가 아니라 `userHome`입니다. 작업 중인 저장소의 `.npmrc`가 조회 대상을 바꾸지 않게 하기 위해서입니다.
- 환경 변수는 config에 저장된 값만 씁니다.
- 별도 프로세스를 비동기로 실행하므로 서버의 다른 호출을 막지 않습니다.
- 플랫폼 상태 조회와 동시에 시작합니다.
- 결과를 저장하지 않습니다. 요청마다 한 번 조회합니다.

**제한 시간: 10,000ms**
- 기존 플랫폼 CLI 확인의 제한 시간과 같습니다. 두 조회를 동시에 실행하므로 전체 시간이 크게 늘지 않습니다.
- Claude에서 실측한 안전 한도 49초보다 충분히 짧습니다.
- 시간이 지나면 npm에 종료 신호를 보내고, npm이 실제로 끝나기를 기다리지 않고 `timeout`을 돌려줍니다.

### 7.4 서버와 관리 모듈 사이

- `server.mts`는 `serverState()`에 `activity.snapshot().recentErrors`를 더합니다.
- `management.mts`는 `arc_system_status`의 스키마에 `input`을 더하고 `params.input`을 `systemStatus`에 전달합니다. 도구 설명에는 `input: {checkUpdate?: boolean}`을 적습니다.
- `mcp-api.mjs`의 `systemStatus`가 입력을 검사하고 두 필드를 만듭니다.
- `/arc/status`, TUI의 오류 화면, TUI의 업그레이드 확인은 바꾸지 않습니다.

## 8. 안내 문서

### 8.1 `shared/skill/references/coordination-common.md`

**도구표의 `arc_system_status` 행을 바꿉니다.**

> | `arc_system_status` | Read-only | optional `{checkUpdate?: boolean}`. Returns the server state with `recentErrors`, `observeWaitLimitMs` per platform, the shared runtime core state, the installation and platform state, `management.lock`, and `update`. |

**관리 도구 목록에 두 항목을 더합니다.**

> - `server.recentErrors` in `arc_system_status` lists up to 20 failed calls since the server started, newest first, as `{at, tool, platform, kind}`. Restarting the server clears the list. Denials and holds are not recorded.
> - Set `checkUpdate: true` only when the user asks about a new ARC version: it queries npm for up to 10 seconds. Otherwise `update` is `null`. `update.state` is `available`, `current` or `unknown`; when it is `unknown`, report `reason`. To upgrade, ask the user to run `arc` → Status → Upgrade.

**입력 오류 설명에서 다음 부분을 바꿉니다.**

- 이전: ``for `arc_watch_events`, `invalid_request` mean the input must be corrected``
- 이후: ``for `arc_system_status` and `arc_watch_events`, `invalid_request` mean the input must be corrected``

**Residual risks의 `packageRoot` 항목을 바꿉니다.** `tests/test_arc_policy.py`가 이 문서에서 `npx`와 `npm i`를 금지하므로 두 표현을 쓰지 않습니다.

> - The management tools load their code from the ARC package copy in `~/.arc/mcp/server`, so a cleared package cache or a separately updated or removed npm package does not affect them. If the package at the `packageRoot` recorded in `~/.arc/mcp/config.json` is missing or its version differs from the running server, the four management tools return `management_unavailable`; the runtime tools use only the shared core and are not affected. Ask the user to apply Configure in `arc`, which replaces the copy and restarts the server.

### 8.2 `docs/harness-operation.md`와 `docs/harness-operation-ko.md`

**설치 설명(54행)의 첫 문장을 바꿉니다.**

> ARC installs its local MCP server, a full copy of the ARC package, configuration, and access token under `~/.arc/mcp`.

> ARC는 로컬 MCP 서버, ARC 패키지 전체 사본, 설정, 액세스 토큰을 `~/.arc/mcp`에 설치합니다.

**관리 및 관찰 도구 절의 `packageRoot` 항목을 바꿉니다.**

> - The management tools run from the ARC package copy in `~/.arc/mcp/server`. Clearing the npx cache, or updating or removing the npm package outside ARC, does not affect them. The npm package stays installed because the `arc` command, upgrades, and removal use it. If the copy is damaged or its version differs from the running server, these tools return `management_unavailable`; run `arc` → Configure → Apply, or `npx --yes @yunhozz/arc` if the `arc` command is missing.

> - 관리 도구는 `~/.arc/mcp/server`의 ARC 패키지 사본으로 실행됩니다. npx 캐시를 지우거나 ARC 밖에서 npm 패키지를 갱신·삭제해도 영향을 받지 않습니다. `arc` 명령, 업그레이드, 제거가 npm 패키지를 쓰므로 npm 패키지는 그대로 남습니다. 사본이 손상됐거나 실행 중인 서버와 버전이 다르면 이 도구들은 `management_unavailable`을 돌려줍니다. 이때는 `arc` → Configure → Apply를 실행하고, `arc` 명령이 없으면 `npx --yes @yunhozz/arc`를 실행하세요.

**같은 절에 한 항목을 더합니다.**

> - `arc_system_status` also lists up to 20 recent MCP call errors since the server started. It checks npm for a new ARC version only when asked (`checkUpdate`), for up to 10 seconds. Upgrade from `arc` → Status.

> - `arc_system_status`는 서버가 시작된 뒤의 최근 MCP 호출 오류도 최대 20개 보여 줍니다. 새 ARC 버전은 요청할 때만(`checkUpdate`) npm에서 최대 10초 동안 확인합니다. 업그레이드는 `arc` → Status에서 합니다.

### 8.3 바꾸지 않는 문서

`README.md`, `README-ko.md`, 네 플랫폼의 `SKILL.md`는 바꾸지 않습니다. 해당 줄을 확인한 결과 도구 이름, CLI와 MCP의 역할, 설치와 제거 방법만 설명하며 모두 그대로 맞습니다.

## 9. 파일과 계약별 변경

### 9.1 plan 1

| 대상 | 판정 |
|---|---|
| `src/runtime/**/*.mts` 37개(4.4의 1–5단계) | change(신규) |
| `src/runtime/command.mts` | change(임시 변환 제거) |
| `src/runtime/cli.mts` | no change(`command`만 import하고 임시 변환이 없음) |
| `lib/runtime/**/*.mjs` 중 위 37개와 `command.mjs` | change(생성물) |
| `shared/skill/runtime/`의 같은 모듈 | change(생성물) |
| `tsconfig.runtime.json` | change(4.1) |
| `scripts/build-mcp.mjs` | change(4.2) |
| `tests/node/mcp-build.test.mjs` | change(하위 폴더, JS import 없음, 원본 없는 파일) |
| `tests/node/runtime-ts-contract.test.mjs`, `tests/node/fixtures/runtime-exports.json` | change(신규) |
| `tests/node/fixtures/instruction-contracts.json` | change(런타임 파일 해시) |
| `MANIFEST.sha256` | change(생성물) |
| `tests/node/platform-registry.test.mjs`, `tests/node/host-gemini-grok.test.mjs`, `tests/node/runtime-external.test.mjs` | no change(검사하는 규칙이 같음. 실패하면 5.3에 따라 보고) |
| `tests/node/fixtures/installed-layout-golden.json` | no change(plan 1에서는 홈에 설치하는 파일이 그대로임) |
| `tsconfig.mcp.json`, `src/mcp/**` | no change(서버 코드를 바꾸지 않음) |
| `scripts/update-runtime-assets.mjs`, `lib/installer/runtime-assets.mjs`, `lib/installer/runtime-core.mjs` | no change(모듈 이름, 개수, 배치가 같음) |
| `package.json` | no change(개발 도구와 배포 목록이 같음) |
| 4.6의 계약 | no change(동작 보존이 목표) |

### 9.2 plan 2

| 대상 | 판정 |
|---|---|
| `lib/management/mcp.mjs` | change(6절) |
| `lib/management/mcp-api.mjs` | change(7절) |
| `lib/management/version-check.mjs` | change(신규) |
| `lib/npm/context.mjs` | change(`npmExecutable` export) |
| `src/mcp/management.mts`, `src/mcp/server.mts` | change(7.4) |
| `lib/mcp/management.mjs`, `lib/mcp/server.mjs` | change(생성물) |
| `shared/skill/references/coordination-common.md` | change(8.1) |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | change(8.2) |
| `tests/node/mcp-lifecycle.test.mjs`, `tests/node/mcp-management.test.mjs` | change |
| `tests/node/version-check.test.mjs` | change(신규) |
| `tests/node/fixtures/rule-pins.json` | change(`packageRoot` 문구) |
| `tests/node/fixtures/installed-layout-golden.json` | change(공통 문서의 해시만) |
| `MANIFEST.sha256` | change(생성물) |
| `src/mcp/config.mts`, `~/.arc/mcp/config.json`의 형식 | no change(필드와 환경 변수 목록이 같음) |
| `src/mcp/activity.mts`, `src/mcp/status-client.mts`, `/arc/status` | no change(필요한 자료가 이미 있음) |
| `src/mcp/tools.mts`와 런타임 도구 16개 | no change(코어를 그대로 씀) |
| `arc_watch_events`, `arc_configure_preview`, `arc_configure_apply`의 입출력 | no change(불러오는 위치만 바뀜) |
| `lib/management/operations.mjs`, `configure-api.mjs`, `lock.mjs`, `update.mjs`, `status.mjs` | no change(실행 중인 패키지의 루트를 그대로 씀) |
| `lib/installer/manifest.mjs`, `lib/safe-fs/*` | no change(검증과 native 로드 방식이 같음) |
| `lib/installer/mcp-service.mjs`, `lib/installer/mcp-registration.mjs` | no change(서버 시작 경로와 등록 형식이 같음) |
| `lib/npm/upgrade.mjs`, `lib/npm/process.mjs` | no change(그대로 재사용) |
| `lib/tui/*`, `lib/cli/*`, `lib/watch/*`, `bin/*` | no change(CLI 경계 유지) |
| `README.md`, `README-ko.md`, `{claude,codex,gemini,grok}/skill/SKILL.md` | no change(8.3) |
| `package.json` | no change(배포 목록이 전체 페이로드를 이미 포함) |

두 plan은 기능상 서로 의존하지 않지만 모두 `MANIFEST.sha256`을 바꿉니다. 같은 checkout에서 plan 1을 마친 뒤 plan 2를 진행합니다.

## 10. 인수 기준

### 10.1 plan 1

| ID | 기준 | 확인 방법 |
|---|---|---|
| AC-1 | 런타임 JS import가 없는 `src/runtime`도 빌드되고, `adapters/` 출력이 같은 하위 폴더에 생긴다 | `mcp-build` 테스트 |
| AC-2 | 이전 중에는 원본 없는 JS를 허용하고, 마친 뒤에는 `has no source`로 실패한다 | 해당 시점의 `mcp-build` 테스트 |
| AC-3 | 39개 모듈 모두 `src/runtime`에 원본이 있고 `--check`가 통과한다 | `node scripts/build-mcp.mjs --check` |
| AC-4 | 39개 모듈의 export 이름과 단독 import 결과가 기준 커밋과 같다 | `runtime-ts-contract` 테스트 |
| AC-5 | 옮긴 37개와 `command`의 import 목록·순서, 함수가 아닌 export 값이 기준 커밋과 같다 | 5.2의 비교 기록 |
| AC-6 | 4.5의 금지 표현이 없고, `any`는 설명이 있는 JSON 타입 별칭에만 있다 | 소스 검색과 검토 |
| AC-7 | `tsconfig.runtime.json`이 4.1의 최종 내용과 같다 | 파일 비교 |
| AC-8 | 런타임 명령의 CLI·MCP 동등성과 옮긴 모듈의 관련 테스트가 통과한다 | `mcp-tools`, `runtime-cli`, plan에 적은 관련 테스트 |
| AC-9 | 모듈 목록과 순서, 생성물이 일치한다 | `runtime-assets`·`runtime-versions`·`instruction-layout` 테스트, `update-runtime-assets --check`, `update-manifest --check` |

### 10.2 plan 2

| ID | 기준 | 확인 방법 |
|---|---|---|
| AC-10 | 사본의 파일 목록이 6.1과 정확히 같고, 폴더는 0700, 파일은 0600이다 | `mcp-lifecycle` 테스트 |
| AC-11 | 원본 패키지를 지운 뒤에도 사본에서 시작한 서버의 관리 도구 4개가 동작한다. Configure 적용은 임시 홈에서 확인한다 | `mcp-management` 테스트 |
| AC-12 | 사본에서 `verifyPayload`와 배포용 native 모듈 로드가 통과한다 | `mcp-lifecycle` 테스트 |
| AC-13 | 해시 불일치, 파일 누락, 잘못된 경로, 심볼릭 링크가 있으면 `server_copy_failed`가 되고 이전 사본과 config가 바뀌지 않는다 | `mcp-lifecycle` 테스트 |
| AC-14 | 교체 중 rename이 실패하면 이전 사본으로 되돌린다 | 실패를 주입한 `mcp-lifecycle` 테스트 |
| AC-15 | 중단으로 `server`가 없으면 최근 이전 사본을 되돌린다. 교체가 성공하면 `server.tmp-*`와 `server.previous-*`가 남지 않는다 | `mcp-lifecycle` 테스트 |
| AC-16 | 이전 사본을 지우지 못해도 교체는 성공하고 남은 경로를 알린다 | `mcp-lifecycle` 테스트 |
| AC-17 | 일반 `ensure`와 On은 사본 경로와 사본 버전을 config에 기록한다. in-place 적용은 사본과 서비스를 바꾸지 않는다 | `mcp-lifecycle`, `mcp-management` 테스트 |
| AC-18 | Off는 사본을 유지하고, 플랫폼 하나의 제거는 사본을 바꾸지 않으며, 마지막 제거는 사본을 지운다 | `mcp-lifecycle` 테스트 |
| AC-19 | 실행 중인 서버와 사본의 버전이 다르면 `management_unavailable`이다 | `mcp-management` 테스트 |
| AC-20 | `server.recentErrors`가 항상 있고 `/arc/status`의 자료와 같다 | `mcp-management` 테스트 |
| AC-21 | `checkUpdate`를 요청하지 않으면 npm을 실행하지 않고 `update`가 `null`이다 | `mcp-management` 테스트 |
| AC-22 | 7.2의 모든 `state`와 `reason`이 정해진 조건에서 나오고, 실패해도 `exitCode`가 0이다 | `version-check`, `mcp-management` 테스트 |
| AC-23 | npm이 종료 신호에 반응하지 않아도 제한 시간에 `timeout`을 돌려준다. 확인 중에도 다른 조회가 응답한다 | `version-check`, `mcp-management` 테스트 |
| AC-24 | npm 조회는 `userHome`에서 config의 환경 변수로 실행되고, 7.3의 순서로 npm을 찾는다 | `version-check` 테스트 |
| AC-25 | 잘못된 `input`은 `invalid_request`로 거부된다 | `mcp-management` 테스트 |
| AC-26 | 문서가 8절과 같고 생성물이 일치한다 | `rule-pins`·`composite-instructions`·`installed-layout-golden`·`manifest`·`instruction-language` 테스트, `test_arc_policy.py`·`test_claude_payload.py`·`test_harness_contract.py`, `build-mcp --check`, `update-manifest --check` |

테스트의 npm 조회에는 가짜 npm을 씁니다. 실제 네트워크가 필요한 확인은 11절 C5에서 따로 기록합니다.

## 11. 확인 항목과 보류 조건

| ID | 확인할 것 | 시점 | 결과에 따른 처리 |
|---|---|---|---|
| C1 | 4.1의 전환 설정으로 지금의 `command.mts`와 `cli.mts`가 빌드되는지 | 확인함(2026-12-16) | 작업 트리 밖에서 빌드해 통과했고, 두 출력이 현재 생성물과 바이트까지 같음. plan 1 첫 작업에서 저장소 설정으로 다시 확인하고, 실패하면 모듈 이전을 시작하지 않고 보고 |
| C2 | 기준 커밋에서 39개 모듈의 단독 import 결과 | plan 1 첫 작업 | 결과를 fixture에 기록 |
| C3 | 사본에서 `verifyPayload`와 native 모듈 로드가 통과하는지 | plan 2 첫 작업 | 실패하면 plan 2의 사본 작업을 멈추고 U2의 구현 방식을 다시 판단 |
| C4 | 실제 사본 크기와 복사 시간 | plan 2의 사본 작업 | 기록. 복사가 10초를 넘으면 보고 |
| C5 | 서버와 같은 제한된 환경 변수로 실제 npm 조회가 되는지 | plan 2의 버전 확인 작업 | 네트워크를 쓸 수 없으면 미확인으로 기록하고 진행 |
| C6 | 1단계 마무리 뒤 `mcp.mjs`, 공통 문서, 운영 문서, 서버 프로세스 테스트의 내용 | 확인함(2026-12-16, `ffecf427`) | 8절에서 바꿀 원문이 그대로 있고, 새 서버 프로세스 테스트는 상태 결과의 전체 키를 고정하지 않음. 이 spec과 충돌하지 않음 |

다음 경우에는 영향받는 작업을 멈추고 보고합니다.
- 5.2의 비교에서 차이가 나온 경우
- 타입을 맞추려면 동작을 바꿔야 하는 경우
- 5.3의 세 테스트가 생성물 형식 때문에 실패한 경우
- 6.1의 목록만으로 관리 도구가 동작하지 않는 경우

## 12. 위험

| ID | 위험 | 대응과 남는 부분 |
|---|---|---|
| P2-R1 | import 평가 순서가 바뀌어 순환 모듈의 초기화가 실패 | 순환 묶음을 함께 이전. 5.1과 5.2로 확인 |
| P2-R2 | 타입을 맞추다 권한 판정이나 프로세스 감독 동작이 바뀜 | 로직 변경 금지, 모듈별 테스트, 검토 |
| P2-R3 | 사본 교체 중 프로세스가 중단돼 `server`가 없어짐 | 다음 `ensure`가 복구. 그 전에 서비스가 다시 시작되면 서버가 뜨지 않으며 CLI 예비 경로를 사용 |
| P2-R4 | 교체 순간에 실행 중인 상태·활동 조회가 실패 | 잠금이 설정 적용과의 충돌은 막음. 읽기 호출은 다시 조회하면 됨 |
| P2-R5 | 서버 환경에서 npm을 찾지 못하거나 사설 registry 설정이 전달되지 않음 | `unknown`과 원인을 반환. `arc`의 Status로 확인 가능 |
| P2-R6 | npm이 종료 신호를 무시해 프로세스가 남음 | 응답은 제한 시간에 돌려줌. 프로세스가 스스로 끝날 때까지 남을 수 있음 |
| P2-R7 | 사본이 약 8MB로 커짐 | 교체 뒤 하나만 유지. C4에서 실제 값 기록 |
| P2-R8 | 개발 중 MANIFEST가 오래돼 MCP 켜기가 실패 | 설치도 같은 조건에서 이미 실패함. 문제가 된 파일을 알림 |

## 13. 결정 기록

### 13.1 사용자 결정

| ID | 결정 | 선택 | 버린 안과 이유 | 결과 |
|---|---|---|---|---|
| U1 | CLI와 MCP의 경계 | 서버를 바꾸는 일만 CLI 전용 | 설치 뒤 설정 변경을 `arc`에서 제거: 서버 장애 때 복구할 길이 없고 Grok 예외가 필요함. 업그레이드를 MCP로 이전: 서버 밖의 실행기와 결과 확인 절차가 필요함 | 2.1. `arc` 메뉴는 줄지 않음 |
| U2 | npm 패키지 의존 | 패키지 전체를 서버 폴더에 복사 | 조회 2개만 독립: Configure 의존이 남음. 현행 유지: 관리 도구 4개의 의존이 남음 | 6절. 서버 폴더가 커짐 |
| U3 | 범위와 문서 구성 | spec 1개, plan 2개로 시작 | 별도 대안 선택 없음 | 문서 머리말 |
| U4 | 작업 위치 | 새 브랜치 | 현재 브랜치: 1단계와 함께 검토하게 됨. 새 worktree: 의존성 설치와 폴더 관리가 추가됨 | `feat/runtime-mcp-phase2` |

사용자가 복사 뒤 기존 패키지의 중복 코드를 지우는지 물었습니다. npm 패키지는 `arc` 명령이 쓰므로 지우지 않습니다. 사본별 정리 시점은 3절에 있습니다.

### 13.2 중요한 작성자 판단

| ID | 결정 | 선택 | 버린 안과 이유 | 결과 |
|---|---|---|---|---|
| J1 | 이전 순서 | 의존 순서대로, 순환 묶음은 함께 | 한 번에 전부: 실패 원인을 찾기 어려움. 입구부터: 임시 변환이 늘어남 | 4.4 |
| J3 | import 순서 보존 | `verbatimModuleSyntax`와 순서 비교 | 테스트에만 의존: 드문 초기화 오류를 놓칠 수 있음 | 4.1, 5.2 |
| J8 | 사본 위치 | 기존 `~/.arc/mcp/server` | 새 폴더: 교체와 제거 절차, `fastmcp` 사본이 하나씩 더 필요함 | 6.3 |
| J9 | 복사 기준 | MANIFEST 전체와 해시 검사 | 필요한 파일만 선택: 페이로드 검증이 실패하고 목록 관리가 필요함. 폴더 통째로 복사: 개발용 파일이 섞임 | 6.1 |
| J13 | 새 정보의 위치 | `arc_system_status` 확장 | 새 도구 2개: 같은 목적의 조회가 나뉘고 도구가 늘어남 | 7절 |
| J15 | 새 버전 확인 시점 | 요청할 때만 | 항상 확인: 모든 상태 조회가 네트워크에 영향을 받음 | 7.1 |
| J20 | npm 실행 폴더 | `userHome` | 호출의 `cwd`: 작업 저장소의 `.npmrc`가 결과를 바꿀 수 있음 | 7.3 |
| J21 | 제한 시간 | 10초 | 더 긴 값: 상태 조회가 느려짐. 더 짧은 값: 느린 네트워크에서 자주 실패함 | 7.3 |
| J24 | 중단 뒤 복구 | 다음 교체 때 최근 사본을 자동 복구 | 사용자에게 수동 정리 안내: 잘못 지울 위험이 있음 | 6.4 |
| J26 | 검증 자료 보관 | export와 단독 import는 저장소에, import 순서 비교는 임시로 | 순서도 영구 고정: 이후의 정상적인 구조 변경을 막음 | 5절 |

## 14. 작성자 판단 전체 목록

| ID | 판단 | 이유 |
|---|---|---|
| J1 | 13.2 참조 | |
| J2 | `rootDir:"."`, 재귀 include | JS import 유무와 하위 폴더 모두 같은 출력 경로를 얻음 |
| J3 | 13.2 참조 | |
| J4 | `strict` 유지, `any`는 JSON 문서 타입에만 허용 | 타입 검사를 우회하지 않으면서 큰 구조 변경을 피함 |
| J5 | `command.mts`의 임시 변환 9개 제거 | JS 이웃 때문에 둔 변환임 |
| J6 | 마친 뒤 JS 관련 설정 제거, 원본 없는 파일은 실패 | JS가 다시 섞이는 것을 막음 |
| J7 | 이전 중 로직 정리 금지 | 동작을 비교할 수 있어야 함 |
| J8, J9 | 13.2 참조 | |
| J10 | config 필드 이름과 `schema:1` 유지 | 기존 config와 호환 |
| J11 | 기존 설치는 다음 Configure나 Upgrade 때 전환 | 별도 이전 절차가 필요 없음 |
| J12 | in-place 적용은 사본을 교체하지 않음 | 실행 중인 서버의 파일을 바꾸지 않음 |
| J13 | 13.2 참조 | |
| J14 | 최근 오류는 `server.recentErrors`로 최대 20개 | 이미 수집하는 자료를 씀 |
| J15 | 13.2 참조 | |
| J16 | `update`의 상태는 `available`, `current`, `unknown` | 실패와 최신 상태를 구분함 |
| J17 | 버전 조회에 제한 시간을 둠. 값은 J21 | 상태 조회가 무한히 기다리지 않음 |
| J18 | 결과 `schema:1` 유지 | 기존 필드의 뜻이 바뀌지 않음 |
| J19 | `erasableSyntaxOnly` 사용 | 타입을 지운 결과가 원래 JS에 가깝게 유지됨 |
| J20, J21 | 13.2 참조 | |
| J22 | 사본 권한은 폴더 0700, 파일 0600 | 사용자만 읽고 쓰면 충분함 |
| J23 | 이전 사본 삭제 실패는 경고로 처리 | 새 사본은 이미 정상임 |
| J24 | 13.2 참조 | |
| J25 | 복사 실패의 이유를 `server_copy_failed`로 구분 | 문제가 된 경로를 화면에서 알 수 있음 |
| J26 | 13.2 참조 | |
| J27 | 입력 위반은 `invalid_request` | `arc_watch_events`와 같은 처리 |
| J28 | npm은 저장된 PATH, Node 폴더 순서로 찾음 | 사용자의 설정을 우선하고 빠진 PATH를 보완함 |
| J29 | 버전 확인 결과를 저장하지 않음 | 요청할 때만 실행하므로 오래된 결과를 관리할 필요가 없음 |
| J30 | 복사 코드는 `mcp.mjs`에 둠 | 기존 교체 절차를 넓히는 것이고 확정 범위와 맞음 |
| J31 | 타입 전용 모듈을 만들지 않음 | 고정된 모듈 39개와 어긋나지 않게 함 |
