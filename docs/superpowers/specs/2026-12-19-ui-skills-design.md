# UI 작업용 스킬 포함과 사용 확인 설계

- 날짜: 2026-12-19
- 난이도: Architectural (A1, A2)
- 위험도: 높음. 모든 Implementer와 Tester의 시작과 완료에 영향을 준다.
- 기준: `master` `acf7db70`
- 이후 계획: `docs/superpowers/plans/2026-12-19-ui-skills.md`
- 상태: 검토본 v1. 열린 결정 없음. 사용자 승인 대기.

## 1. 목적

UI 작업을 맡은 Implementer와 Tester가 `ui-ux-pro-max`와 `agent-browser`를 실제로 쓰게 한다. 지침 문구만 추가하지 않고, ARC runtime이 자료를 준비하고 사용 기록을 검사한다. 사용자 PC에 스킬이 없어도 동작해야 한다.

### 목표

- UI 작업 여부를 호출할 때마다 명시한다.
- 화면 종류와 역할에 맞는 자료를 전달한다.
- 사용 기록이 없으면 완료로 처리하지 않는다.
- 세 외부 스킬을 스크립트 하나로 함께 갱신한다.

### 하지 않는 것

- `MCP`와 `Status` 화면 개편. 별도 작업이다.
- 역할 권한, `toolAccess` 허용 범위, Grok 보호 목록의 확대.
- 작업 실행 중 프로그램이나 Chrome 내려받기, PC 전체 검색.
- 사용 기록의 내용이 사실인지 판정하는 것. 형식과 필수 항목만 검사한다.

### 완료 기준

| ID | 기준 |
|---|---|
| C1 | `uiSurfaces` 없이 Implementer나 Tester를 준비하면 거부하고 빠진 항목을 알려 준다 |
| C2 | UI 작업에는 화면과 역할에 맞는 자료가 전달되고 `none`에는 전달되지 않는다 |
| C3 | 사용 기록이 없거나 불완전하면 완료되지 않는다. 보완해 완료하거나 기록 없이 실패·취소로 끝낼 수 있고, 거부 때문에 실행 중인 브라우저가 종료되지 않는다 |
| C4 | Python이나 `agent-browser`가 없어도 ARC 설치와 작업 종료가 가능하고, 브라우저로 확인하지 못한 기준은 `unverified`로 남는다 |
| C5 | version 1~4 lease를 계속 읽는다 |
| C6 | `scripts/update-skills.sh`가 세 스킬의 자료, 출처, 해시와 `agent-browser` 프로그램 버전을 함께 바꾼다. 하나라도 실패하면 셋 모두 이전 상태로 남는다 |
| C7 | 설치·업그레이드·제거가 새 파일을 빠짐없이 처리한다 |
| C8 | Standalone에서 `arc_ui_skills`가 같은 자료를 준비하고 같은 기준으로 사용 기록을 검사한다 |

C1~C3은 `Mixed routing`의 dispatch에 적용하며 runtime이 강제한다. Standalone에는 C8을 적용한다. 이때 도구 호출은 지침에 따르므로, 호출하지 않거나 거부 결과를 무시하는 것은 막지 못한다.

## 2. 구성

```text
update-skills.sh ─> shared/skill/references/{ui-ux-pro-max,agent-browser}
                    package.json optionalDependencies
                               │ Configure / Upgrade
                               ▼
   <host home>/skills/arc/references/...      ~/.arc/agent-browser.json
                               │
arc_prepare_dispatch(uiSurfaces) ─> uiSkills + lease v5
            ┌──────────────────┴──────────────────┐
         native                                 bridge
   briefText를 brief에 포함            runtime이 brief에 추가, 자료 복사
            │                                      │
   arc_observe completed                    result.md의 기록 블록
     + uiEvidence                            supervisor가 검사
            └──────────────────┬──────────────────┘
                   기록이 유효할 때만 completed
```

Standalone은 dispatch를 만들지 않는다. Orchestrator가 작업 전후에 `arc_ui_skills`를 불러 같은 자료와 검사를 쓴다(10.4절).

새 모듈은 역할을 나눈다.

| 모듈 | 책임 |
|---|---|
| `src/runtime/ui-evidence.mts` | 화면 종류와 사용 기록의 순수 검증. 파일을 읽지 않는다 |
| `src/runtime/ui-skills.mts` | 설치된 자료 확인, 프로그램 확인, 전달문 생성, 복사와 정리 |
| `lib/installer/ui-skills.mjs` | 포함 파일 규칙, provenance 생성, 배포물 검증 |
| `lib/installer/agent-browser.mjs` | 프로그램 경로 찾기, 기록 쓰기와 제거 |

`role-dispatch-store.mts`는 `ui-evidence.mts`만 가져온다. `ui-skills.mts`는 store를 가져오지 않는다.

## 3. 화면 종류: `uiSurfaces`

`arc_prepare_dispatch`의 `input`에 추가한다.

| 값 | 뜻 |
|---|---|
| `web` | 브라우저로 보는 화면 |
| `app` | 모바일·데스크톱 앱 화면 |
| `terminal` | 터미널 화면 |
| `none` | UI 작업이 아님 |

- 비어 있지 않은 배열이며 중복을 허용하지 않는다.
- `none`은 단독으로만 쓴다.
- 저장과 결과에서는 `web`, `app`, `terminal` 순으로 정렬한다.
- Electron처럼 둘에 해당하면 `["web", "app"]`으로 적는다.

| 상황 | `field` | `problem` | `expected` |
|---|---|---|---|
| Implementer·Tester인데 없음 | `uiSurfaces` | `missing` | `required for arc_implementer and arc_tester` |
| 값이 잘못됨 | `uiSurfaces` | `invalid_value` | `["none"] or unique values of web, app, terminal` |
| 다른 역할 | `uiSurfaces` | `not_allowed` | `arc_implementer or arc_tester only` |

결과는 기존과 같이 `decision: "deny"`, reason `invalid_request`, `invalidFields`이다.

## 4. 역할별 자료

| 화면 | Implementer 필수 자료 | Tester 필수 자료 |
|---|---|---|
| `web` | `ui-ux-pro-max` | `ui-ux-pro-max`, `agent-browser` |
| `app` | `ui-ux-pro-max` | `ui-ux-pro-max` |
| `terminal` | `ui-ux-pro-max` | `ui-ux-pro-max` |
| `none` | 없음 | 없음 |

여러 화면이면 합집합을 쓴다. Implementer에게 `agent-browser`를 주지 않는다.

읽을 문서는 다음과 같다. 경로는 5절의 자료 폴더 기준이다.

| 조건 | 문서 |
|---|---|
| Implementer, `web` 또는 `app` 포함 | `ui-ux-pro-max/guide.md` |
| Implementer, `terminal` 포함 | `ui-ux-pro-max/references/quick-reference.md` |
| Tester, 모든 UI 화면 | `ui-ux-pro-max/references/quick-reference.md` |
| 두 역할, `app` 포함 | `ui-ux-pro-max/references/pro-rules.md` |
| Tester, `web` 포함 | `agent-browser/core/guide.md`, `agent-browser/dogfood/guide.md` |

`terminal`에서는 대비, 정보 순서, 키보드 조작, 상태 안내처럼 터미널에 맞는 규칙만 적용한다고 전달문에 적는다.

## 5. 포함 자료

### 5.1 파일 규칙

원본 `SKILL.md`는 `guide.md`로 이름을 바꿔 넣는다. 하위 폴더의 `SKILL.md`를 별도 스킬로 등록하는 플랫폼이 있을 수 있기 때문이다. 나머지는 원본의 상대 위치를 유지한다. 원문 내용은 고치지 않는다.

`shared/skill/references/ui-ux-pro-max/` (원본: 저장소의 `.claude/skills/ui-ux-pro-max/`)

| 구분 | 규칙 |
|---|---|
| 포함 | `SKILL.md` → `guide.md`, `references/*.md`, `scripts/*.py`, `data/*.csv`, `data/stacks/*.csv`, `data/catalog-summary.json`, `data/data-provenance.json`, 저장소 루트 `LICENSE` |
| 제외 | `scripts/tests/**`, `scripts/validate_data.py`, `data/google-font-licenses.json`, `data/phosphor-icons-upstream.json` |

`shared/skill/references/agent-browser/` (원본: npm 패키지 `agent-browser`)

| 원본 | 대상 |
|---|---|
| `LICENSE` | `LICENSE` |
| `skill-data/core/SKILL.md` | `core/guide.md` |
| `skill-data/dogfood/SKILL.md` | `dogfood/guide.md` |
| `skill-data/dogfood/templates/dogfood-report-template.md` | `dogfood/templates/dogfood-report-template.md` |
| `skill-data/dogfood/references/issue-taxonomy.md` | `dogfood/references/issue-taxonomy.md` |

`agent-browser`의 나머지 파일은 가져오지 않는다. `core`의 참조 문서는 설치된 프로그램의 `skills get core --ref <name>`으로 읽는다.

`ui-ux-pro-max` 원본에 포함·제외 규칙 어디에도 없는 파일이 있거나 심볼릭 링크가 있으면 갱신을 실패로 처리하고 경로를 출력한다. 필수 파일은 `SKILL.md`, 두 참조 문서, `scripts/`의 `search.py`, `core.py`, `design_system.py`, `reasoning_contract.py`, `preview.py`이다.

### 5.2 `provenance.json`

각 자료 폴더에 하나씩 둔다.

```json
{
  "schemaVersion": 1,
  "skill": "ui-ux-pro-max",
  "source": {
    "type": "git",
    "repository": "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill",
    "revision": "babcba7506f82f64221d38b2899698dcd046bced"
  },
  "fetchedAt": "2026-12-19T00:00:00.000Z",
  "files": {
    "guide.md": {
      "source": ".claude/skills/ui-ux-pro-max/SKILL.md",
      "sha256": "<소문자 16진수 64자>"
    }
  }
}
```

`agent-browser`의 `source`는 다음 키를 정확히 갖는다.

```json
{
  "type": "npm",
  "package": "agent-browser",
  "version": "0.45.1",
  "integrity": "<package-lock.json의 integrity 값>"
}
```

- `files`는 대상 상대 경로를 키로 하고 정렬한다. `provenance.json` 자신은 넣지 않는다.
- 알 수 없는 키가 있으면 잘못된 형식이다.
- 출처와 파일 해시가 모두 같으면 기존 `fetchedAt`을 유지해 불필요한 변경을 만들지 않는다.

배포물 검증(`verifyPayload`)은 다음을 확인한다.

1. 실제 파일 집합이 `files`와 `provenance.json`의 합과 같다.
2. 모든 해시가 맞는다.
3. `agent-browser`의 `source.version`이 `package.json`의 `optionalDependencies["agent-browser"]`와 같다.

## 6. `agent-browser` 프로그램

### 6.1 의존성

`package.json`에 범위 기호 없이 고정 버전을 넣는다. `package-lock.json`도 함께 바꾼다.

```json
"optionalDependencies": { "agent-browser": "0.45.1" }
```

설치 스크립트 없이 동작해야 한다. ARC는 `agent-browser install`이나 자체 업그레이드 명령을 실행하지 않는다.

### 6.2 경로 찾기

Configure와 Upgrade가 설치 계획을 만들 때 ARC 패키지 위치에서 찾는다.

1. `createRequire(<packageRoot>/package.json)`으로 `agent-browser/package.json`을 찾는다.
2. 그 위치에서 다시 `createRequire`로 플랫폼 패키지의 `package.json`을 찾는다.
3. 같은 패키지의 `bin/agent-browser`를 실행 파일로 쓴다.

| 환경 | 플랫폼 패키지 |
|---|---|
| macOS arm64 / x64 | `@agent-browser/cli-darwin-arm64` / `@agent-browser/cli-darwin-x64` |
| Linux glibc arm64 / x64 | `@agent-browser/cli-linux-arm64-gnu` / `@agent-browser/cli-linux-x64-gnu` |
| 그 밖 | 사용할 수 없음 |

이 방식은 전역 설치, npx, source checkout에 같게 적용한다. PATH는 찾지 않는다.

### 6.3 경로 기록

위치는 `~/.arc/agent-browser.json`이다. 권한은 `0600`이다.

```json
{
  "schema": 1,
  "version": "0.45.1",
  "executable": "/opt/homebrew/lib/node_modules/@yunhozz/arc/node_modules/@agent-browser/cli-darwin-arm64/bin/agent-browser",
  "sha256": "sha256:<소문자 16진수 64자>",
  "recordedAt": "2026-12-19T00:00:00.000Z"
}
```

- `executable`은 symlink를 푼 절대 경로이다.
- 공용 runtime을 게시한 뒤, 플랫폼별 설치 전에 원자적으로 쓴다. 공용 runtime이 바뀌지 않았어도 다시 확인한다. 내용이 같으면 쓰지 않는다.
- 프로그램을 찾지 못하면 기존 기록을 지우고 설치를 계속한다. 설치 요약에 `agent-browser: not installed`를 표시한다.
- 기록을 쓰거나 지우지 못해도 ARC 설치를 실패로 바꾸지 않는다. 요약에 경로와 이유를 표시한다.
- 마지막 ARC 설치를 제거할 때 `removeRuntimeCoreIfUnused`가 함께 지운다. 공용 runtime이 이미 없어도 이 기록은 지운다.

### 6.4 쓸 때 재확인

`web` Tester를 준비할 때와 bridge 실행·재개 직전에 확인한다. 준비할 때는 routing lock을 잡기 전에 수행한다.

- 키가 정확하고 `schema`가 1이다.
- 경로가 정규화된 절대 경로이고 `realpath`가 같다.
- 일반 파일이며 실행할 수 있다.
- SHA-256이 같다.

하나라도 어긋나면 `program_missing`으로 처리하고 호출은 계속한다. npx 캐시가 지워진 경우도 같다. 자료의 버전과 프로그램 버전이 다르면 프로그램은 쓰되 경고한다.

## 7. 준비 결과: `uiSkills`

`arc_prepare_dispatch`의 `decision`이 `allow`인 Implementer와 Tester 결과에 항상 넣는다. `arc_ui_skills`도 같은 형식을 쓴다.

```ts
type UiSkillsResult = {
  surfaces: ('web' | 'app' | 'terminal' | 'none')[];
  delivery: 'none' | 'brief' | 'runtime';
  materials: {
    id: 'ui-ux-pro-max' | 'agent-browser';
    version: string;
    available: boolean;
    unavailableReason: null | 'program_missing';
  }[];
  briefText: string | null;
  warnings: {code: string; detail: string}[];
};
```

| 경로 | `delivery` | `briefText` |
|---|---|---|
| `none` | `none` | `null`, `materials`는 빈 배열 |
| native UI | `brief` | Orchestrator가 brief 끝에 그대로 붙인다 |
| bridge UI | `runtime` | `null`. runtime이 실행할 때 붙인다 |

`materials[].version`은 git revision 또는 npm 버전이다.

| 경고 코드 | 조건 |
|---|---|
| `surface_none_with_ui_paths` | `none`인데 `allowedPaths`가 UI 경로로 보임 |
| `browser_service_not_requested` | bridge `web` Tester의 적용 권한에 `browser-cdp`가 없음 |
| `agent_browser_version_mismatch` | 자료와 프로그램 버전이 다름 |

경고는 호출을 막지 않는다. UI 경로 판정은 다음 중 하나이다.

- 확장자: `.css`, `.scss`, `.sass`, `.less`, `.html`, `.htm`, `.jsx`, `.tsx`, `.vue`, `.svelte`, `.astro`, `.xaml`, `.storyboard`, `.xib`
- 경로 구간: `ui`, `tui`, `components`, `views`, `pages`, `screens`, `styles`

비교할 때 대소문자를 구분하지 않는다. `detail`에는 처음 5개 경로만 넣는다.

설치된 자료는 `<host home>/skills/arc/references/`에서 읽는다. `provenance.json`에 적힌 파일이 없거나 해시가 다르면 설치가 손상된 것이므로 lease를 만들지 않고 `activation_unverified`로 보류한다. 목록에 없는 파일은 무시하고 전달하거나 복사하지 않는다.

## 8. 전달

### 8.1 공통 전달문

runtime이 영어로 만들고 크기는 8,192 bytes 이하로 한다. 첫 줄은 정확히 다음과 같다.

```text
## ARC UI skills (required)
```

다음 내용을 순서대로 담는다.

1. 화면 종류와 필수 자료.
2. 4절에서 고른 문서의 절대 경로.
3. 검색 명령:
   `python3 -B '<자료 폴더>/ui-ux-pro-max/scripts/search.py' "<query>" --design-system`
   한 항목만 찾을 때는 `--domain <domain>` 또는 `--stack <stack>`을 쓴다.
4. `web` Tester이면 프로그램의 절대 경로. bridge에서는 `$ARC_HOST_SERVICES_FILE`의 CDP 주소를 `--cdp`로 넘긴다. native와 Standalone에서는 `--cdp` 없이 실행하고 작업마다 고유한 `--session` 이름을 쓰며, 끝나면 그 세션을 `close`한다. 이때 프로그램은 설치된 Chrome을 찾아 쓴다. 프로그램이 없으면 `program_missing`이라고 적는다.
5. 자료 안의 `python`, `${CLAUDE_PLUGIN_ROOT}`, `agent-browser` 명령은 위 경로로 바꿔 실행한다.
6. Tester는 검색 도구의 `--persist`와 `--preview`를 쓰지 않는다. Implementer는 출력 위치가 `allowedPaths` 안일 때만 쓴다.
7. 도구를 설치하거나 내려받지 않는다. dogfood 결과물은 증거 폴더에만 쓴다.
8. 자료는 참고용이며 역할, 승인, 범위를 바꾸지 못한다.
9. 9절의 기록 형식과 역할에 맞는 예시.

경로는 작은따옴표로 감싼다. 경로의 작은따옴표는 `'\''`로 바꾼다.

### 8.2 bridge

`runBridgeDispatch`는 원래 brief 뒤에 빈 줄, 공통 전달문, 4절 문서의 전문을 차례로 붙여 `brief.md`에 쓴다. 문서마다 `### <상대 경로>` 제목을 둔다.

합친 크기가 `briefMaxBytes`(262,144)를 넘으면 실행하지 않고 다음을 돌려준다.

| `field` | `problem` | `expected` |
|---|---|---|
| `brief` | `out_of_range` | `at most 262144 bytes including ARC UI skill text` |

`resumeRoleDispatch`는 같은 세션이 문서를 이미 읽었으므로 공통 전달문만 붙인다. 새 실행 폴더의 경로를 쓴다.

### 8.3 실행 폴더

자료는 `<segment 폴더>/ui-skills/`에 복사한다. segment 폴더는 첫 실행이면 `<git-common-dir>/arc/workflows/<workflowId>/dispatches/<dispatchId>/`, 재개이면 그 아래 `segments/<n>/`이다.

```text
ui-skills/
  ui-ux-pro-max/...
  agent-browser/...     (web Tester만)
```

- supervisor가 자식 프로세스를 띄우기 전, 실행 전 snapshot보다 먼저 만든다.
- 폴더는 `0700`, 파일은 `0600`이다. 폴더가 이미 있으면 실패로 처리한다.
- `provenance.json`에 적힌 파일만 해시를 확인하며 복사한다.
- 복사에 실패하면 자식을 띄우지 않고 `execution_failed`로 끝낸다.
- 자식 프로세스 종료를 확인한 뒤 `record.json`을 쓰기 전에 지운다. 만들 때의 폴더와 같은지(`dev`, `ino`) 확인하고 지운다.
- 시작 전 실패에서도 지운다. 종료를 확인하지 못하면 남겨 둔다.
- 재개할 때 이전 segment에 남은 `ui-skills/`를 같은 방식으로 정리한다.
- `record.json`에 `uiSkills: {surfaces, copied, removed}`를 적는다. 정리 실패는 실행 결과를 바꾸지 않는다.

Grok의 보호 목록은 바꾸지 않는다. ARC가 배포한 자료만 복사하고 `~/.grok/skills`의 다른 내용은 옮기지 않는다.

## 9. 사용 기록

### 9.1 형식

```ts
type UiEvidence = {version: 1; materials: Record<string, object>};
```

`materials`의 키는 4절의 필수 자료와 정확히 같아야 한다. 모든 객체는 적힌 키만 허용한다.

**Implementer의 `ui-ux-pro-max`**

| `status` | 나머지 키 |
|---|---|
| `used` | `search`, `applied` |
| `unavailable` | `reason`, `detail` |

- `applied`: 1~16개. 항목은 `{rule, change}`이며 적용한 규칙과 화면에 반영한 내용이다.
- `search`는 다음 중 하나이다.
  - `{status: "used", queries}`: `queries`는 1~8개.
  - `{status: "unavailable", reason, detail}`: `reason`은 `python_missing` 또는 `environment_blocked`.
  - `{status: "not_required", detail}`: 화면이 `["terminal"]`일 때만 허용.

**Tester의 `ui-ux-pro-max`**

| `status` | 나머지 키 |
|---|---|
| `used` | `checks` |
| `unavailable` | `reason`, `detail` |

- `checks`: 1~32개. 항목은 `{item, verdict, evidence}`이다.

`ui-ux-pro-max`의 `unavailable.reason`은 두 역할 모두 `environment_blocked`만 허용한다.

**Tester의 `agent-browser`**

| `status` | 나머지 키 |
|---|---|
| `used` | `views` |
| `substituted` | `tool`, `reason`, `detail`, `views` |
| `unavailable` | `reason`, `detail` |

- `views`: 1~32개. 항목은 `{target, viewport, verdict, evidence}`이다.
- `viewport`: `^[1-9][0-9]{1,4}x[1-9][0-9]{1,4}$`
- `reason`: `program_missing`, `browser_missing`, `environment_blocked`
- `substituted`는 이미 승인된 다른 브라우저 도구로 확인한 경우이다.

**공통 제한**

- `verdict`: `proven`, `unmet`, `unverified`
- 그 밖의 문자열: 1~500자이며 제어 문자를 쓸 수 없다. 공백만으로는 채울 수 없다.
- 전체 크기: `JSON.stringify` 결과의 UTF-8 기준 16,384 bytes 이하.

Implementer 예시:

```json
{
  "version": 1,
  "materials": {
    "ui-ux-pro-max": {
      "status": "used",
      "search": {"status": "used", "queries": ["analytics dashboard --design-system"]},
      "applied": [
        {"rule": "color-accessible-pairs", "change": "Raised muted text contrast in the status table"}
      ]
    }
  }
}
```

`web` Tester 예시:

```json
{
  "version": 1,
  "materials": {
    "ui-ux-pro-max": {
      "status": "used",
      "checks": [
        {"item": "Visible keyboard focus", "verdict": "proven", "evidence": "evidence/focus.png"}
      ]
    },
    "agent-browser": {
      "status": "used",
      "views": [
        {"target": "/settings", "viewport": "1280x800", "verdict": "proven", "evidence": "evidence/settings.png"}
      ]
    }
  }
}
```

### 9.2 문제 표기

`uiEvidenceProblems`는 기존 `{field, problem, expected}`를 쓴다. `field`는 `uiEvidence.materials.agent-browser.views[0].viewport`처럼 적는다.

| 상황 | `problem` |
|---|---|
| 필수 키나 자료가 없음 | `missing` |
| 허용하지 않은 키, 자료, 상태 | `not_allowed` |
| 형식이나 값이 틀림 | `invalid_value` |
| 개수나 크기가 범위를 벗어남 | `out_of_range` |

알 수 없는 키 이름은 그대로 되돌려 주지 않고 `<unrecognized key>`로 적는다.

### 9.3 기록과 판정의 구분

유효한 기록은 실행을 완료할 조건일 뿐이다. `unmet`이나 `unavailable`이 있어도 기록은 유효하다. 작업 인수는 기존 `proven`, `unmet`, `unverified` 규칙을 따르며, 브라우저로 확인해야 하는 기준을 `unavailable`로 끝냈다면 `unverified`이다.

## 10. 완료 확인

### 10.1 bridge

작업자는 최종 보고 끝에 다음 블록을 넣는다.

````text
<!-- arc-ui-evidence:start -->
```json
{"version":1,"materials":{}}
```
<!-- arc-ui-evidence:end -->
````

위 `materials`는 블록 위치만 보여 주는 값이며 실제로는 9절을 채운다.

파싱 규칙:

1. `result.md`의 마지막 65,536 bytes를 UTF-8로 읽는다.
2. 줄 끝 공백을 뺀 내용이 표시와 정확히 같은 줄만 구분자로 본다.
3. 마지막 `end`와 그 앞에서 가장 가까운 `start`를 쓴다.
4. 안쪽의 첫 줄이 `` ```json `` 또는 `` ``` ``이고 마지막 줄이 `` ``` ``이면 둘을 뺀다. 빈 줄은 무시한다.
5. 나머지를 `JSON.parse`한다. 쌍이 없으면 `uiEvidence`의 `missing`, 파싱에 실패하면 `invalid_value`이다.

supervisor는 다른 판정을 모두 끝낸 뒤, 최종 상태가 `completed`일 때만 검사한다. 다른 실패 원인, 취소, `unknown`은 그대로 둔다.

| 결과 | 처리 |
|---|---|
| 유효 | `completed`와 기록을 같은 lease 쓰기에서 저장 |
| 문제 있음 | `failed`, reason `ui_evidence_required` |

`RELEASE_CONDITIONS.ui_evidence_required`:

```text
Return the UI evidence block required for the declared UI surfaces. If the session can be resumed, resume the same dispatch and ask only for a final report with the complete block; otherwise prepare a new dispatch, or leave this dispatch failed.
```

lease의 해당 reason에는 ` Problems: <field> <problem>; ...`를 최대 8개까지 덧붙인다. `record.json`에는 `uiEvidence: {valid, problems}`를 적는다. `failed`는 terminal 상태이므로 실행 자리가 풀린다. 재개할 때는 저장된 기록을 `null`로 되돌리고 전체 기록을 다시 받는다.

### 10.2 native

`arc_observe`의 `input`에 선택 키 `uiEvidence`를 추가한다. Orchestrator는 작업자의 블록에 있는 JSON을 바꾸지 않고 넘긴다.

| 상황 | `field` | `problem` | `expected` |
|---|---|---|---|
| UI dispatch의 `completed`에 없음 | `uiEvidence` | `missing` | `required with event completed for a UI dispatch` |
| `completed`가 아닌 event | `uiEvidence` | `not_allowed` | `only with event completed` |
| UI가 아닌 dispatch 또는 version 1~4 | `uiEvidence` | `not_allowed` | `UI dispatches only` |
| bridge dispatch | `uiEvidence` | `not_allowed` | `native dispatches only` |
| 내용이 틀림 | 9.2의 경로 | 9.2 | 해당 규칙 |

거부는 `decision: "deny"`, reason `invalid_request`이다. lease는 `running`으로 남는다. 검사는 routing lock 안에서 `stopNativeHostServices`보다 먼저 한다. 따라서 거부해도 브라우저가 계속 실행된다.

`failed`와 `cancelled`는 기록을 요구하지 않는다. 실행 자리는 언제든 풀 수 있다.

### 10.3 결과 표시

version 5인 Implementer·Tester dispatch의 실행, 관찰, 재개 결과에 `ui: {surfaces, evidenceRecorded}`를 넣는다. 기록 전문은 넣지 않는다.

### 10.4 Standalone: `arc_ui_skills`

MCP 도구 `arc_ui_skills`를 추가한다. runtime 명령 이름은 `ui-skills`이다. 파일이나 상태를 쓰지 않으며, `Mixed routing`의 활성 설정을 요구하지 않는다. 도구 인자는 `platform`, `cwd`, `input`이고 `workflow`와 `slug`는 받지 않는다.

`input`의 키는 다음과 같다.

| 키 | 필수 | 값 |
|---|---|---|
| `hostPlatform` | 예 | `claude`, `codex`, `gemini`, `grok` |
| `role` | 예 | `arc_implementer`, `arc_tester` |
| `uiSurfaces` | 예 | 3절과 같음 |
| `allowedPaths` | 아니요 | `arc_prepare_dispatch`와 같은 형식. 경고 판정에만 쓴다 |
| `uiEvidence` | 아니요 | 9절과 같음. 작업자가 낸 내용이 없으면 `null` |

| 호출 | 결과 |
|---|---|
| `uiEvidence` 키 없음 (작업 전) | `decision: "allow"`, `phase: "prepare"`, `uiSkills`. `delivery`는 `brief` 또는 `none` |
| 유효한 `uiEvidence` (작업 후) | `decision: "allow"`, `phase: "check"` |
| `uiEvidence`가 `null`이거나 틀림 | `decision: "deny"`, reason `ui_evidence_required`, `invalidFields`는 9.2절과 같음. `null`은 `uiEvidence`의 `missing`이다 |
| 입력 키나 값이 틀림 | `decision: "deny"`, reason `invalid_request`, `invalidFields` |
| `none`과 함께 `uiEvidence`를 넘김 | `decision: "deny"`, reason `invalid_request`, `uiEvidence`의 `not_allowed` |
| 설치된 자료가 손상됨 (작업 전) | `decision: "hold"`, reason `activation_unverified` |

- 작업 후 검사는 설치된 자료를 읽지 않는다. 기록 형식만 검사한다.
- `ARC_BRIDGE_CHILD`가 있는 프로세스에서는 다른 routing 명령과 같이 거부한다.
- CLI로는 부를 수 없다. 읽기 전용 명령이므로 결과가 불확실하면 MCP로 한 번 다시 부를 수 있다.
- 이 도구의 `ui_evidence_required`에는 dispatch 재개 대신 같은 작업자에게 보완을 요청하라는 해제 조건을 쓴다.

Orchestrator 절차는 다음과 같다.

1. Standalone에서 Implementer나 Tester를 부르기 전에 작업 전 호출을 하고, `briefText`를 brief 끝에 그대로 붙인다.
2. 작업자가 돌아오면 블록의 JSON을 바꾸지 않고 작업 후 호출을 한다.
3. 거부되면 같은 작업자에게 빠진 항목의 보완을 요청하고 다시 검사한다. 통과하기 전에는 그 결과를 인수 근거로 쓰지 않는다.
4. `Mixed routing`에서는 dispatch 검사가 이 절차를 대신한다. 다만 완료된 native dispatch의 작업자에게 같은 작업의 수정이나 재확인을 이어서 맡겼다면 새 lease가 없으므로, 그 후속 결과를 작업 후 호출로 검사한다.

ARC MCP를 쓸 수 없는 host(현재 Grok)는 기존 규칙대로 ARC workflow를 실행할 수 없으므로 이 도구의 대상이 아니다.

## 11. lease version 5

새 dispatch는 모두 version 5로 만든다. version 4의 키에 `ui`를 더한다.

```ts
type LeaseUi = null | {surfaces: UiSurface[]; evidence: UiEvidence | null};
```

| 조건 | 허용 값 |
|---|---|
| Implementer·Tester 외의 역할 | `null` |
| `surfaces`가 `["none"]` | `evidence: null` |
| UI 화면, `completed`가 아님 | `evidence: null` |
| UI 화면, `completed` | 9절을 만족하는 `evidence` |

- version 5의 `toolAccess`와 `gate` 규칙은 version 4와 같다.
- version 1~4는 기존 키와 규칙으로 읽고 `ui`를 추가하지 않는다. 재개해도 version을 올리지 않으며 자료 전달과 기록 검사를 적용하지 않는다.
- 이전 ARC는 version 5를 읽지 못한다. 기존과 같이 진행 중인 dispatch가 있으면 공용 runtime을 바꾸지 않는다. version 5 기록이 남은 채 이전 버전으로 되돌리는 것은 지원하지 않는다.

## 12. 세 스킬 갱신: `scripts/update-skills.sh`

인자를 받지 않는다. GitHub 저장소에는 포함하고 npm 패키지에서는 제외한다. `scripts/update-superpowers.sh`는 삭제한다.

1. 인자가 있으면 다음을 출력하고 코드 2로 끝낸다.
   `usage: scripts/update-skills.sh (takes no arguments)`
2. `node scripts/update-manifest.mjs`로 현재 source의 MANIFEST를 맞춘다.
3. `git`, `npm`, `python3`를 확인한다.
4. 전용 임시 폴더에 세 원본을 받는다.
   - `superpowers`: 기존 방식의 git clone.
   - `ui-ux-pro-max`: 같은 격리 환경의 `git clone --depth 1`.
   - `agent-browser`: `npm view agent-browser version`으로 정식 버전을 정하고, 빈 폴더에 `npm install --ignore-scripts --no-save agent-browser@<version>`으로 받는다.
5. 임시 사본의 `package.json`에 정확한 버전을 넣고 `npm install --package-lock-only --ignore-scripts`로 lock을 만든다. 루트의 `optionalDependencies`, `node_modules/agent-browser`, `node_modules/@agent-browser/*` 외의 항목이 바뀌면 실패한다.
6. 포함 규칙, 해시, 라이선스, 버전을 검사한다. 골라낸 파일만으로 `python3 -B scripts/search.py "analytics dashboard" --design-system`이 코드 0으로 끝나는지 확인한다.
7. 새 MANIFEST까지 계산한 뒤 한 transaction으로 다음을 바꾼다.
   - superpowers 자료와 provenance
   - `references/ui-ux-pro-max/`와 `references/agent-browser/` 전체
   - `package.json`, `package-lock.json`, `MANIFEST.sha256`
8. 세 출처와 버전을 출력한다. 저장소의 `node_modules`는 바꾸지 않으므로 `npm ci`가 필요하다고 안내한다.

4~6에서 실패하면 자료와 의존성 파일을 쓰지 않는다. 7에서 실패하면 transaction이 되돌린다. 되돌리지 못한 경로가 있으면 기존 방식대로 남은 경로를 보고한다. 2에서 맞춘 MANIFEST는 기존 source를 반영한 것이므로 되돌리지 않는다.

외부 명령은 기존처럼 격리된 환경에서 실행하고 300초 제한과 취소 처리를 적용한다.

## 13. 변경 범위

`src/runtime/*.mts`와 `src/mcp/*.mts`가 원본이다. `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`은 Git이 추적하지 않는 생성물이므로 직접 고치거나 커밋하지 않는다. 새 worktree에서는 `npm ci`와 기존 build를 먼저 실행해야 테스트할 수 있다.

### 계약

| 계약 | 여부 |
|---|---|
| `arc_prepare_dispatch` 입력과 결과 | 변경: `uiSurfaces`, `uiSkills` |
| `arc_observe` 입력 | 변경: `uiEvidence` |
| `arc_ui_skills` MCP 도구 | 추가: Standalone의 준비와 검사 |
| 실행·관찰·재개 결과 | 변경: `ui` |
| `arc_run_dispatch`의 크기 검사 | 변경: 추가 문구를 포함해 계산 |
| dispatch lease | 변경: version 5 |
| reason code | 변경: `ui_evidence_required` |
| `record.json` | 변경: `uiSkills`, `uiEvidence` 추가 |
| `~/.arc/agent-browser.json` | 변경: 추가 |
| npm 의존성 | 변경: `optionalDependencies` |
| `arc_run_dispatch`, `arc_resume`의 입력 키 | 변경 없음(기존 `brief` 사용) |
| `toolAccess`, 역할 권한, Grok 보호 목록 | 변경 없음(권한을 넓히지 않음) |
| `core.json` | 변경 없음(프로그램 경로는 별도 파일에 둠) |

### 파일

| 파일 | 여부 |
|---|---|
| `src/runtime/ui-evidence.mts`, `src/runtime/ui-skills.mts` | 추가 |
| `src/runtime/command.mts` | 변경: 허용 키와 전달, `ui-skills` 명령 |
| `src/runtime/role-routing.mts` | 변경: 검증, 자료 확인, lease, 결과 |
| `src/runtime/role-dispatch-store.mts` | 변경: version 5 |
| `src/runtime/role-dispatch-policy.mts` | 변경: reason code |
| `src/runtime/role-bridge.mts` | 변경: brief, 재개, native 완료 |
| `src/runtime/role-supervisor.mts` | 변경: 복사, 정리, 기록 검사 |
| `src/runtime/bootstrap.mts`, `src/mcp/tools.mts` | 변경: 모듈 목록, 입력 안내, `arc_ui_skills` 도구 |
| `lib/runtime/**`, `lib/mcp/**`, `shared/skill/runtime/**` | 변경: 다시 생성 |
| `lib/installer/ui-skills.mjs`, `lib/installer/agent-browser.mjs` | 추가 |
| `lib/installer/acquisition.mjs` | 변경: 세 원본 받기 |
| `lib/installer/package-references.mjs` | 변경: 세 스킬을 한 transaction으로 갱신 |
| `lib/installer/manifest.mjs` | 변경: 스크립트 이름, 새 자료 검증 |
| `lib/installer/runtime-assets.mjs` | 변경: 새 모듈 등록 |
| `lib/installer/plan.mjs`, `lib/installer/install.mjs` | 변경: 프로그램 확인과 경로 기록 |
| `lib/installer/runtime-core.mjs` | 변경: 마지막 제거 때 기록 삭제 |
| `lib/installer/superpowers.mjs` | 변경 없음(기존 파일 규칙과 검증을 그대로 사용) |
| `lib/installer/uninstall.mjs` | 변경 없음(`skills/arc`를 폴더째 제거) |
| `lib/installer/skill-sources.mjs`, `lib/installer/transaction.mjs` | 변경 없음(하위 폴더와 여러 경로 쓰기를 이미 지원) |
| `lib/management/operations.mjs` | 변경 없음(`removeRuntimeCoreIfUnused`를 이미 호출) |
| `lib/release/artifact.mjs` | 변경 없음(제외 경로 상수와 의존성 비교를 이미 사용) |
| `lib/npm/upgrade.mjs` | 변경 없음(설치 스크립트 없이 프로그램이 동작) |
| `scripts/update-skills.sh` | 추가 |
| `scripts/update-superpowers.sh` | 삭제 |
| `shared/skill/references/ui-ux-pro-max/**`, `shared/skill/references/agent-browser/**` | 추가 |
| `shared/skill/references/coordination-common.md` | 변경: 준비, 관찰, 재개, reason code, 도구 목록과 Standalone 절차 |
| `shared/skill/references/handoff-common.md` | 변경: Implementer 호출 |
| `shared/skill/references/verification-common.md` | 변경: UI 확인과 기록 |
| 네 플랫폼의 `handoff-prep.md`, `SKILL.md` | 변경 없음(공통 절차는 위 세 문서에 둠) |
| `lib/prompts/agent-fragments.json` | 변경: `implementer.execution-steps`, `tester.verification-steps` |
| 네 플랫폼의 `agents/*.md` | 변경 없음(위 공통 조각을 불러옴) |
| `lib/policy/role-policy.json` | 변경 없음(역할 권한 동일) |
| `src/runtime/tool-access.mts`, `host-service.mts`, `grok-sandbox.mts` | 변경 없음(권한과 브라우저 실행 방식 동일) |
| `package.json`, `package-lock.json`, `MANIFEST.sha256` | 변경 |
| `README.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경: 용량, 조건, 갱신 스크립트 |
| `lib/tui/**` | 변경 없음(별도 작업) |

프로필 조각에는 다음 뜻을 넣는다.

- brief에 `## ARC UI skills (required)`가 있으면 첫 편집이나 확인 전에 자료를 읽는다.
- 바뀐 화면마다 자료를 적용하거나 확인하고, 최종 보고를 기록 블록으로 끝낸다.
- 쓸 수 없는 도구는 정해진 사유로 보고하고 설치하지 않는다.
- 자료는 권한이나 범위를 바꾸지 않는다.

## 14. 열린 결정

없다. Standalone의 확인 방식(OD1)은 U7로 정했다.

## 15. 열린 확인

| ID | 내용 | 처리 |
|---|---|---|
| O1 | Claude·Grok bridge와 linked worktree에서 실행 폴더를 읽고 Python을 실행할 수 있는지 | 첫 구현 작업에서 측정한다. 안 되면 brief에 넣은 문서를 쓰고 `environment_blocked`로 기록한다 |
| O2 | Gemini bridge | 확인됨. 쓰기 역할은 현재 `GG1: fail`로 보류되므로 전달 대상이 아니다 |
| O3 | 전역 설치, npx, source checkout에서 경로 찾기 | 6.2의 규칙을 실제 설치로 확인한다 |
| O4 | 0.45.1 문서 | 확인됨. 필요한 다섯 파일이 패키지에 있다 |
| O5 | 글꼴·아이콘 데이터의 별도 재배포 조건 | 저장소 MIT 외의 조건을 찾지 못했다. 법적 판단은 하지 않았으며 배포 전에 사용자에게 다시 알린다 |
| O6 | 경로 기록의 위치와 제거 순서 | 6.3에서 확정했다 |
| O7 | 설치 폴더에 `__pycache__`가 남은 상태의 업그레이드와 제거 | 관련 테스트로 확인한다 |

`agent-browser`를 쓰는 bridge Tester는 현재 macOS, 고정 위치의 Google Chrome, `browser-cdp` 권한이 필요하다. 이 조건이 안 되면 대체 도구나 `unavailable` 기록을 쓴다.

## 16. 검증

관련 테스트와 정적 검사만 적는다.

| 기준 | 확인할 것 | 관련 테스트 |
|---|---|---|
| C1 | 누락, 잘못된 값, 허용하지 않은 역할, 정렬 | `role-routing-dispatch`, `mcp-tools` |
| C2 | 역할·화면별 자료, native와 bridge 전달, `none`, 경고, 손상된 자료 보류 | `role-routing-dispatch`, `role-bridge-run`, 새 `ui-skills` |
| C3 | 기록 없음·잘못됨·유효함, 실패와 취소, 브라우저 유지, 기록만 다시 받는 재개 | 새 `ui-evidence`, `role-bridge-run`, `role-bridge-resume`, `native-host-service`, `role-observe` |
| C4 | 프로그램 없음, 경로 변경, 해시 불일치, 사유별 기록 | 새 `ui-skills`, 새 `agent-browser-record` |
| C5 | version 1~5 읽기, 잘못된 version 5, 이전 version 재개 | `role-dispatch-store`, `dispatch-lease-v2`, `role-bridge-resume` |
| C6 | 세 스킬 동시 갱신, 단계별 실패 때 원상 유지, 알 수 없는 파일, lock의 다른 항목 변경 거부 | `superpowers-updater`를 대체하는 `skills-updater`, `package-references` |
| C7 | 설치 목록, 경로 기록 생성·교체·삭제, 배포 제외, `__pycache__` | `manifest`, `package`, `release-artifact`, `upgrade-harness`, `management-operations`, `runtime-core` |
| C8 | 활성 설정 없이 동작, 작업 전후 결과, `null`·잘못된 기록·`none`, 손상된 자료, bridge child 거부, 쓰기 없음 | 새 `ui-skills`, `mcp-tools`, `mcp-server-process` |
| 문구 | 호출과 완료 절차, 프로필 조각 | `rule-pins`, `composite-instructions`, `tests/test_arc_policy.py` |

함께 갱신할 고정 자료:

- `tests/node/fixtures/installed-layout-golden.json`
- `tests/node/fixtures/runtime-exports.json`
- `tests/node/fixtures/rule-pins.json`
- `tests/installer-parity.json`의 바뀐 테스트 줄 번호
- `tests/node/fixtures/platforms/package-root.mjs`

정적 검사: `npm run check:manifest`, `npm run check:role-policy`, `node scripts/check-installer-parity.mjs`, 생성물이 원본과 같은지 확인하는 기존 검사.

실제 동작 확인:

1. 배포 파일을 임시 위치에 설치해 프로그램 경로 기록과 실행을 확인한다.
2. Claude, Codex, Grok bridge에서 복사한 자료의 읽기와 검색을 확인한다.
3. macOS의 Claude 또는 Codex bridge Tester에서 화면 열기, 확인, 스크린샷, 기록 제출까지 확인한다.
4. 임시 HOME의 Standalone 설치에서 `arc_ui_skills`의 준비와 검사를 실제 MCP 서버로 확인한다.

## 17. 결정 기록

### 사용자 결정

| ID | 결정과 선택 | 버린 대안과 이유 | 결과와 영향 |
|---|---|---|---|
| U1 | 자료를 전달하고 사용 기록까지 확인 | 전달만 하면 쓰지 않아도 알 수 없다. 파일 종류로 판별하면 틀릴 수 있다 | 호출 형식, 완료 절차, 저장 형식이 바뀐다 |
| U2 | `ui-ux-pro-max`의 문서, 검색 도구, 데이터 포함 | 문서만 넣으면 디자인 제안을 쓸 수 없다 | 패키지가 압축 기준 약 2.08MB가 되고 검색에 Python 3이 필요하다 |
| U3 | `agent-browser`를 고정 버전의 선택적 의존성으로 설치 | 문서만 넣으면 프로그램이 없는 PC에서 쓸 수 없다 | 프로그램이 약 22~26MB를 더 쓴다. 설치에 실패해도 ARC 설치는 계속된다 |
| U4 | 화면 종류, 역할별 자료, 사용 기록, 도구가 없을 때의 처리 | Implementer에게도 브라우저를 주는 안은 권한을 넓혀야 해서 제외했다 | 브라우저 확인은 Tester가 맡는다 |
| U5 | `scripts/update-skills.sh` 하나로 세 스킬 갱신. GitHub에 포함하고 npm에서는 제외 | superpowers 스크립트를 따로 두면 관리 지점이 둘이 된다 | 기존 스크립트를 삭제하고 관련 테스트를 바꾼다. 하나라도 실패하면 모두 갱신하지 않는다 |
| U6 | managed worktree에서 작업 | 현재 checkout 사용은 선택하지 않았다 | branch는 `feat/ui-skills`이다 |
| U7 | Standalone에는 `arc_ui_skills` 도구를 추가 | 검사를 빼면 지침만 남는다. 모든 호출을 ARC에 등록하면 Standalone의 실행 방식 전체가 바뀐다 | 같은 자료와 기준을 쓰지만, 도구를 부르지 않는 것까지 막지는 못한다. 강제가 필요하면 hook을 별도 작업으로 검토한다 |

### 작성자 판단

| ID | 결정과 선택 | 버린 대안과 이유 | 결과와 영향 |
|---|---|---|---|
| J1 | 화면 개편과 분리 | 함께 하면 무관한 변경의 검증이 섞인다 | 별도 설계와 승인을 거친다 |
| J2 | 실행 중 내려받기와 전역 검색 금지 | 예상하지 못한 네트워크 접근과 설치가 생긴다 | 프로그램은 ARC 패키지에서만 찾는다 |
| J3 | `none`과 UI 경로가 어긋나면 경고만 함 | 막으면 화면과 무관한 수정도 멈춘다 | Orchestrator가 경고를 보고 다시 판단한다 |
| J4 | 문서를 역할과 화면에 따라 선택 | 모두 넣으면 지시문이 불필요하게 길어진다 | 4절의 표를 따른다 |
| J5 | `agent-browser` 문서를 같은 npm 버전에서 가져옴 | git HEAD는 설치한 프로그램과 다를 수 있다 | 문서와 프로그램 버전이 같다 |
| J6 | 스킬별 하위 폴더 사용 | 평면 구조에서는 검색 도구가 데이터를 찾지 못한다 | 원본의 상대 위치를 유지한다 |
| J7 | `SKILL.md`를 `guide.md`로 변경 | 원래 이름을 두면 별도 스킬로 등록될 수 있다 | provenance에 원래 경로를 남긴다 |
| J8 | 정해진 사유와 설명이 있으면 도구를 못 쓴 기록도 유효 | 거부하면 도구가 없는 PC에서 작업을 끝낼 수 없다 | 기준은 `unverified`로 남는다 |
| J9 | 승인된 다른 브라우저 도구를 `substituted`로 인정 | 같은 확인을 했는데 거부할 이유가 없다 | 대체한 도구와 이유를 적는다 |
| J10 | bridge는 핵심 문서를 brief에 넣고 전체 자료를 실행 폴더에 복사 | 경로만 주면 Grok에서 읽지 못할 수 있다 | UI 실행마다 최대 약 2.3MB를 잠시 쓴다 |
| J11 | native에는 문서 전문 대신 경로를 전달 | 전문을 돌려주면 Orchestrator의 문맥을 많이 쓴다 | 작업자가 설치된 파일을 직접 읽는다 |
| J12 | 기록 블록은 마지막 쌍을 사용 | 하나만 허용하면 예시를 인용한 보고가 실패한다 | 최종 기록이 우선한다 |
| J13 | 기록을 lease에 저장하고 결과에는 유무만 표시 | 해시만 저장하면 native 기록의 내용을 다시 볼 수 없다 | 기록은 16,384 bytes로 제한한다 |
| J14 | 프로그램 경로를 `~/.arc/agent-browser.json`에 기록하고 SHA-256으로 재확인 | 프로그램을 복사하면 용량이 두 배가 된다. `core.json`에 넣으면 공용 runtime 계약이 바뀐다 | 경로가 바뀌면 다시 Configure할 때까지 쓸 수 없다 |
| J15 | 이전 lease에는 새 검사를 적용하지 않음 | 소급 적용하면 진행 중인 작업이 막힌다 | version 1~4의 동작은 그대로이다 |
| J16 | 갱신할 때 알 수 없는 파일이 있으면 실패 | 자동 포함하면 검토하지 않은 큰 파일이나 실행 파일이 배포될 수 있다 | 원본 구조가 바뀌면 규칙을 검토해야 한다 |
| J17 | 설치된 자료가 손상되면 보류 | 조용히 빼면 작업자가 자료 없이 시작한다 | 다시 Configure해야 한다 |
| J18 | `arc_ui_skills`는 상태를 저장하지 않음 | 호출을 저장하면 Standalone용 lease가 새로 필요하다 | 검사 이력은 남지 않으며 Orchestrator의 작업 기록에 결과를 적는다 |
| J19 | `arc_ui_skills`를 `Mixed routing`에서도 거부하지 않음 | 거부하면 완료된 native 작업자의 후속 수정을 검사할 방법이 없다 | dispatch의 완료 검사를 대신하지는 않는다 |
| J20 | native와 Standalone에서는 `agent-browser`가 설치된 Chrome을 직접 찾게 함 | 경로를 고정하면 다른 OS에서 맞지 않는다 | Chrome이 없으면 `browser_missing`으로 기록한다 |
| J21 | 새로 만드는 자료 파일의 권한은 `0644`, 폴더는 `0755` | 정하지 않으면 transaction의 새 파일이 `0600`이 된다 | 원본의 실행 권한은 옮기지 않으며 `python3`로 실행한다 |

### 검토 기록

여러 구성 요소가 같은 계약을 쓰므로 Orchestrator가 구현할 사람의 관점으로 다시 읽었다. J18~J21과 후속 작업 검사, 브라우저 실행 방법, 생성물의 추적 여부를 이 검토에서 채웠다. 사용자에게 물어야 할 중요한 항목은 남지 않았다.

| 확인 | 결과 |
|---|---|
| `agent-browser` 0.45.1 | macOS arm64에서 설치 스크립트 없이 설치했고, `--cdp` 접속과 설치된 Chrome 직접 실행이 모두 동작했다 |
| transaction | 기존 파일은 원래 권한을 유지한다. `lib/installer/transaction.mjs`를 읽어 확인했다 |
| 업그레이드 경로 | `upgradeInstalledTargets`도 `installTargets`를 부른다. `lib/installer/upgrade.mjs`를 읽어 확인했다 |
