# 하네스 지침 정리, Claude 모델 목록 정리, 문서 재작성 설계

- 상태: 사용자 승인 (2026-12-22)
- 난이도: L5 Planned
- 위험도: significant (모든 플랫폼의 역할 지침이 바뀜)
- 기준: `master` `7ebdd811` (v0.8.7)
- 작업 위치: 현재 checkout의 새 브랜치 `refactor/harness-docs-model-list` (사용자 선택)

## 1. 목표와 범위

| ID | 목표 |
|---|---|
| R1 | 하네스 지침 문서의 의미를 유지하면서 문장, 중복, 조동사 표기를 정리합니다. |
| R2 | TUI의 Claude 모델 선택창에서 버전이 없는 모델을 없앱니다. |
| R3 | README와 운영 문서를 표와 그림 중심으로 다시 구성합니다. 영어판과 한글판을 함께 고칩니다. |

**범위 밖:** 런타임 로직 변경, 새 행동 규칙, 재설치, 버전 올리기, push, 배포, 과거 계획과 스펙 수정.

## 2. 선택한 방식 (R2)

| 방식 | 내용 | 결과 |
|---|---|---|
| A | 선택창에서만 숨기고 새 기본값은 `claude-opus-5-6` | 선택하지 않음. 저장된 짧은 이름이 계속 남습니다. |
| B | 선택창에서만 숨기고 기본값 `opus` 유지 | 선택하지 않음. 고를 수 없는 값이 기본값이 됩니다. |
| **C** | 목록에서 완전히 삭제하고 기본값은 `claude-opus-5-6` | **사용자 선택** |

**C의 결과**
- `opus` 등을 저장한 사용자는 업그레이드할 때 설정 재적용이 보류되고 종료 코드 1을 받습니다.
- 짧은 이름을 쓰는 역할을 모두 다시 골라야 Apply가 됩니다. 언어처럼 모델과 무관한 설정만 바꿀 때도 같습니다.
- 재적용이 보류되면 업그레이드의 MCP 갱신 단계도 실행되지 않습니다. Configure → Apply를 마쳐야 합니다.
- 새 Opus가 나오면 기본값을 직접 올려야 합니다.

## 3. R1: 하네스 지침 문서

### 3.1 편집으로 인정하는 경우

아래 세 가지에 해당하는 문장만 고칩니다. 문체만 다듬는 수정은 하지 않습니다.

| 유형 | 고치는 조건 | 고치지 않는 경우 |
|---|---|---|
| E1 조동사 표기 | 행위자에게 의무, 금지, 권고, 허가를 직접 지시하는 문장입니다. `must`→`MUST`, `must not`→`MUST NOT`, `should`→`SHOULD`, `should not`→`SHOULD NOT`, 허가의 `may`→`MAY`, 명령형 `do not`→`DO NOT`, 금지의 `never`→`NEVER`로 바꿉니다. | 사실이나 가능성을 설명하는 문장(`do not prove`, `may already have started`), 오류 메시지, 코드, 인용문, 외부 문서 이름 |
| E2 명확화 | 누가, 언제, 무엇을 하는지 빠져 있고, 같은 절, 연결된 절, 코드에서 원래 의도를 확인할 수 있습니다. | 의도를 확인할 수 없는 문장. 원문을 두고 최종 보고에 적습니다. |
| E3 중복 통합 | 의미와 적용 범위(역할, 플랫폼, 시점, 예외)가 모두 같습니다. | 하나라도 다르거나, 통합하면 규칙을 찾기 어려워지는 경우 |

- 한 조동사를 다른 조동사로 바꾸지 않습니다. `can`을 `MAY`로 바꾸거나 `SHOULD`를 `MUST`로 바꾸지 않습니다.
- 조동사가 없는 명령문에 조동사를 새로 붙이지 않습니다.
- E3은 기존 관례인 `Shared text for this section: [...]. It applies here exactly as if written in place.` 문장으로 연결합니다.
- 기존 제목과 anchor는 바꾸지 않습니다. 운영 문서와 다른 지침이 연결하고 있습니다.
- 설치 프로그램이 찾아서 바꾸는 문구(언어, Run mode, 커밋 언어)는 고치지 않습니다.

### 3.2 전후 비교

파일마다 바꾼 문장을 `파일:줄 | 이전 | 이후 | 유형 | 의미 유지 근거` 형식으로 작업 보고에 남깁니다. 비교 항목은 다음과 같습니다.

1. 의무나 금지가 약해지거나 강해지지 않았습니다.
2. 대상, 조건, 예외, 우선순위가 바뀌거나 빠지지 않았습니다.
3. 옮긴 내용은 원래 적용되던 위치에서 연결됩니다.
4. 링크가 올바른 문서와 절을 가리킵니다.

고정 문구(`rule-pins.json`)는 이 비교를 통과한 문장에 대해서만 갱신합니다.

### 3.3 대상 여부가 불분명한 문서

다음 문서는 고치지 않고 최종 보고에 적습니다.

- `docs/runtime/planner-hook-context.md`
- `docs/superpowers/arc-alignment-brief.md`
- `docs/superpowers/owner-reporting-minimum-flow-brief.md`

## 4. R2: Claude 모델 목록

1. `claude-models.json`에서 `fable`, `opus`, `sonnet`, `haiku` 20쌍을 지웁니다. 88쌍이 68쌍이 됩니다.
2. `claude/skill/models.toml`의 여섯 역할 기본값을 `claude-opus-5-6` / `medium`으로 바꿉니다.
3. 런타임의 `CATALOG_MODEL_ALIASES` 값은 유지합니다. 짧은 이름으로 이미 기록된 배정을 관찰하거나 재개할 때 모델 확인이 실패하지 않게 합니다.
4. `src/runtime/role-dispatch-policy.mts:49`의 주석만 고칩니다. 지금 주석은 이 목록이 카탈로그의 이름이고 테스트가 둘을 맞춘다고 설명하는데, 삭제 후에는 틀린 말이 됩니다. "카탈로그에서 빠졌지만 이미 기록된 배정을 확인하려고 유지하는 이름"이라는 뜻으로 바꾸고, 기존 빌드로 컴파일본을 다시 만듭니다. 값과 로직은 바꾸지 않습니다.
5. "alias 목록 = 카탈로그의 짧은 이름" 테스트를 두 가지 확인으로 바꿉니다. 카탈로그에는 짧은 이름이 없고, alias 목록은 기존 네 개 그대로여야 합니다.
6. 저장된 `opus`의 재적용이 `held`와 코드 1로 끝나고 기존 설정 파일이 유지되는지 확인하는 테스트를 추가합니다.
7. 화면 문구는 바꾸지 않습니다. 기존 메시지가 오류와 함께 `Run arc → Configure → Apply.`를 안내합니다. 짧은 모델 이름을 다시 골라야 한다는 안내는 README에 넣지 않습니다(사용자 결정: 사용자가 본인뿐임). 운영 문서에는 "목록에 없는 저장값은 다시 선택해야 한다"는 기존 문장이 있으므로 추가하지 않습니다.

## 5. R3: 문서

### 5.1 README (영어, 한글 각각 90줄 이하, 현재 영어판 120줄)

| 순서 | 절 | 내용 | 시각 요소 |
|---|---|---|---|
| 1 | 소개 | 한 문장. Claude Code, Codex, Gemini CLI와 달리 Grok CLI는 bridge 대상으로 소개합니다. | |
| 2 | Install / 설치 | 설치 명령, 일회성 실행, checkout 실행 한 줄 | 코드 블록, 요구 사항 표 |
| 3 | How ARC works / ARC 작동 방식 | 역할, 라우팅 모드 한 줄 설명, 난이도 | 역할 표, `mode-standalone.svg`, `mode-mixed.svg`, `difficulty-levels.svg` |
| 4 | Manage ARC / ARC 관리 | Configure, Status, Uninstall, `arc watch` | 명령 표 |
| 5 | Models and language / 모델과 언어 | 플랫폼별 기본값 | 표 |
| 6 | Platform support / 플랫폼 지원 | 설치, 워크플로를 실행하는 세션, Bridge 대상. Grok은 설치와 Bridge 대상만 지원하고 워크플로 실행은 지원하지 않는다고 적습니다. | 표 |
| 7 | Upgrade notes / 업그레이드 안내 | 진행 중 작업 정리, 보류 시 Configure | |
| 8 | Guides / 가이드 | 운영 문서와 플랫폼별 스킬 링크 | |

**README에서 빼는 내용과 운영 문서의 위치**

| 빼는 내용 | 운영 문서 위치 | 처리 |
|---|---|---|
| 라우팅 모드 표, anchor 순서 | Routing modes, Mixed routing | 이미 있음 |
| 난이도 표 | Workflow contracts | 이미 있음. "조건을 모두 만족하는 첫 난이도를 고른다"와 "난이도와 근거를 먼저 알린다"는 추가 |
| ARC MCP 문단 | Execution support, Management and observation tools | 이미 있음 |
| UI skills | UI skills | 이미 있음 |
| 업그레이드 뒤 MCP 재시작, MCP Off 시 중단 | Upgrade and downgrade | 추가 |
| `install.command`의 동작 설명 | Install, update, remove | 추가 |
| 개발용 설치, 빌드, 테스트 명령 | Maintenance and source map | 추가 |
| 인증 확인 열, Codex 호스트 승인 | Status and authentication, Execution support | 이미 있음 |
| Grok 호스트 시작 방법 | 없음 | 삭제. Grok 세션은 워크플로를 실행할 수 없어 맞지 않는 안내입니다(5.4). |
| Watch 설명 | Watch | 이미 있음 |

### 5.2 운영 문서 목차

기존 제목과 anchor는 모두 유지하고, **굵은 항목**만 새로 만듭니다.

```text
Guide / 가이드
├─ Overview
├─ What ARC installs
│   ├─ **Platform homes and files / 플랫폼 홈과 파일**
│   └─ **ARC MCP service / ARC MCP 서비스**
├─ Install, update, remove
│   ├─ Upgrade and downgrade
│   ├─ Legacy migration
│   └─ Uninstall
├─ Status and authentication
├─ Routing modes
│   └─ Bridge dispatch lifecycle
├─ Execution support
│   ├─ **ARC MCP calls / ARC MCP 호출**
│   └─ **Host environments / 호스트 환경**   ← 잘못 놓인 실행 환경 표를 옮김
├─ Management and observation tools          ← 목차에 추가
├─ UI skills                                 ← 목차에 추가
├─ Working alongside a running bridge
├─ Watch
│   └─ Event kinds
└─ Workflow contracts
    ├─ **Difficulty levels / 난이도**
    └─ **From approval to acceptance / 승인부터 수락까지**
Reference / 참조
├─ Mixed routing
├─ Bridge contracts
├─ Post-run detection limits
├─ Bridge tool access
│   ├─ Platform defaults
│   ├─ Tool categories
│   ├─ Access mechanisms
│   ├─ How to evaluate access
│   ├─ Request contract
│   ├─ Toolchain preset defaults and suggestions
│   ├─ User-level CLI permissions
│   ├─ Dispatch cleanup after upgrade
│   ├─ Gates and conditions
│   ├─ Operational limits and findings
│   ├─ **Playwright Chromium setup / Playwright Chromium 설정**
│   ├─ **Codex host approvals / Codex 호스트 승인**
│   └─ **Host service recovery / 호스트 서비스 복구**
└─ Maintenance and source map
    └─ **Development commands / 개발 명령**
```

### 5.3 표와 그림

| 위치 | 변경 |
|---|---|
| ARC MCP service | 긴 문단을 "상황 / 동작" 표로 바꿉니다. `mcp-lifecycle.svg`는 유지합니다. |
| ARC MCP calls | `mcp-call-path.svg`를 넣고 호출 규칙을 표로 정리합니다. |
| Host environments | 실행 환경 표의 제목을 "게이트가 허용하는 경로"로 하고, `grok-cli` 행에 Grok 세션은 워크플로를 실행할 수 없다는 설명을 붙입니다. 호스트별 승인 표의 Grok 행도 같은 사실로 바꿉니다. |
| Routing modes | `mode-standalone.svg`, `mode-mixed.svg`를 추가합니다. |
| Difficulty levels | `difficulty-levels.svg`를 추가하고 표를 유지합니다. |
| Management and observation tools | 도구 4개를 "도구 / 용도 / 쓰기 여부" 표로 정리합니다. |
| Access mechanisms | 여러 문장이 든 표 칸은 짧은 요약만 남기고 M1~M7별 목록으로 풉니다. |
| Tool categories | C21 행의 남는 칸을 지웁니다. |

`mcp-call-path.svg`는 현재 내용이 틀려 고칩니다. 지금 그림은 MCP가 꺼졌거나 Grok 호스트이면 CLI로 대신한다고 설명합니다. 고친 그림에는 다음을 담습니다.

- CLI는 긴 `observe` 대기에만 씁니다.
- MCP가 꺼지거나 연결되지 않으면 워크플로가 멈추고 `arc`에서 복구합니다.
- Grok은 호출하는 쪽에 넣지 않습니다.

새 그림은 만들지 않습니다.

### 5.4 사실 보존

- 두 문서를 합쳐 기존 사실이 빠지면 안 됩니다. 중복 문장은 한 곳에만 남깁니다.
- 문서끼리 또는 문서와 코드가 다르면 코드를 확인해 맞추고 작업 보고에 적습니다.
- Grok에 관해서는 두 문서가 다음 사실을 똑같이 씁니다. **Grok에는 ARC를 설치할 수 있고 Grok을 bridge 대상으로 쓸 수 있습니다. Grok 세션에서는 ARC MCP를 지원하지 않으므로 ARC 워크플로를 실행할 수 없습니다.**
- 이 사실과 다른 문장을 고칩니다. 운영 문서의 "Standalone은 Grok에서도 확인됨"과 Grok 호스트 승인 행, README 플랫폼 표의 Standalone과 Mixed host 칸, Grok 시작 방법이 대상입니다.
- 실행 환경 표의 `grok-cli` 값은 게이트가 허용하는 경로이므로 그대로 둡니다. 게이트가 경로를 허용해도 MCP가 생기지는 않는다고 표 옆에 적습니다.
- Grok 스킬 문서의 규칙은 의미를 바꾸지 않습니다. 공통 지침은 Grok 같은 미지원 호스트에서 멈추라고 하지만 게이트 표에는 `grok-cli` 경로가 있습니다. 이 불일치는 최종 보고에 적습니다.
- 한글 README에 빠진 UI skills 설명은 운영 문서 한글판에 있으므로 README에 추가하지 않습니다.

## 6. 파일별 변경 범위

| 파일 | 표시 | 이유 |
|---|---|---|
| `shared/skill/references/`의 ARC 자체 문서 | 변경 | R1 |
| `{claude,codex,gemini,grok}/skill/SKILL.md`, `skill/references/*.md` | 변경 | R1. Grok 문서도 규칙의 의미는 유지 |
| `gemini/GEMINI.md`, `gemini/instructions.md`, `grok/AGENTS.md`, `grok/instructions.md` | 변경 | R1 |
| `lib/prompts/agent-fragments.json`, `lib/policy/role-policy.json` | 변경 | R1의 역할 지침 원본 |
| `{platform}/agents/*` | 변경 | 원본 JSON에서 재생성. 관리 블록은 직접 고치지 않음 |
| `tests/node/fixtures/rule-pins.json` | 변경 | 바뀐 고정 문구 |
| `lib/models/claude-models.json`, `claude/skill/models.toml` | 변경 | R2 |
| `src/runtime/role-dispatch-policy.mts` | 변경 | 49행 주석만. 값과 로직은 그대로 |
| `lib/runtime/role-dispatch-policy.mjs`와 빌드가 함께 만드는 `shared/skill/runtime/role-dispatch-policy.mjs` | 변경 | 위 주석의 컴파일 결과. 직접 고치지 않음 |
| 그 밖의 `src/runtime/**`, `lib/runtime/**`, `shared/skill/runtime/**` | 변경 없음 | 런타임 로직은 범위 밖 |
| `tests/node/{models,tui-setup,role-observe,upgrade-reapply}.test.mjs`, `tests/test_claude_payload.py` | 변경 | R2 기대값과 새 테스트 |
| 현재 runtime hash나 policy hash를 고정한 테스트와 fixture | 변경 | 새 hash 값만 반영. 과거 버전의 hash는 그대로 둠 |
| `README.md`, `README-ko.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | R3 |
| `docs/images/mcp-call-path.svg` | 변경 | 틀린 내용 수정 |
| `MANIFEST.sha256`, `tests/node/fixtures/{rendering-baseline,installed-layout-golden}.json` | 변경 | 재생성 |
| 외부 원본 문서: `brainstorming.md`, `test-driven-development.md`, `writing-good-tests.md`, `writing-plans.md`, `visual-companion.md`, `agent-browser/**`, `ui-ux-pro-max/**` | 변경 없음 | 출처 기록과 일치해야 함 |
| `lib/installer/global-config.mjs` | 변경 없음 | 조동사가 이미 대문자이고, 설치된 관리 블록과 맞아야 함 |
| `lib/tui/**`, `lib/management/**` | 변경 없음 | 카탈로그만 바꿔도 선택창에 반영됨 |
| 그 밖의 `docs/images/*.svg` | 변경 없음 | 내용이 유효함 |
| 3.3의 세 문서, `docs/superpowers`의 과거 문서 | 변경 없음 | 대상 불분명 또는 이력 |

R1의 "변경" 묶음에서 E1~E3에 해당하는 문장이 없는 파일은 계획에서 "변경 없음(해당 문장 없음)"으로 적습니다.

**배포 후 영향:** 주석 수정으로 `runtimeHash`가, `role-policy.json` 수정으로 `policyHash`가 바뀝니다. 이 변경이 배포되면 기존 설치는 평소처럼 Configure 적용이 필요하고, 진행 중인 워크플로는 버전 전환 승인이 필요합니다.

## 7. 작업 분할

| 작업 | 내용 | 선행 | 파일 소유 |
|---|---|---|---|
| T1 | R2 목록, 기본값, 런타임 주석, 테스트 | 없음 | 모델 파일, `role-dispatch-policy`의 원본과 컴파일본, R2 테스트, runtime hash 고정값 |
| T2 | R1 공통 문서 | 없음 | `shared/skill/references`, `rule-pins.json` |
| T3 | R1 플랫폼 문서와 역할 지침 원본 | T1, T2 | 플랫폼 문서, 원본 JSON, 생성된 역할 파일, `rule-pins.json`, policy hash 고정값 |
| T4 | R3 문서 4개와 그림 | T1 | README, 운영 문서, `mcp-call-path.svg` |
| T5 | 산출물 재생성과 묶음 검사 | T1~T4 | `MANIFEST.sha256`, 기준선 fixture |

- T1과 T2, T4와 T2 또는 T3은 파일이 겹치지 않아 함께 진행할 수 있습니다.
- `rule-pins.json`은 T2 다음 T3이 이어받습니다. 두 작업을 동시에 진행하지 않습니다.
- runtime hash와 policy hash가 같은 fixture에 있을 수 있으므로 T3은 T1이 수락된 뒤 시작합니다.
- T1~T4에서 산출물 기준선 때문에 나는 실패는 T5에서 해소합니다.

## 8. 완료 기준

| ID | 기준 |
|---|---|
| AC1 | R1에서 바뀐 모든 문장에 유형과 전후 비교가 있고, 독립 검토에서 의미 변화가 0건입니다. |
| AC2 | R1 대상 문서에 E1 조건의 소문자 조동사가 남아 있지 않습니다. 남긴 소문자는 설명, 인용, 코드입니다. |
| AC3 | 외부 원본 문서와 불분명한 문서의 내용이 그대로입니다. |
| AC4 | Claude 카탈로그는 68쌍이고 짧은 이름이 없습니다. 선택창의 메뉴와 좌우 전환 어디에도 나오지 않습니다. |
| AC5 | 새 설치의 여섯 역할 기본값이 `claude-opus-5-6` / `medium`이고, 다시 고르지 않고 Apply할 수 있습니다. |
| AC6 | 저장된 짧은 이름은 재적용에서 `held`와 코드 1이 되고, 저장된 설정은 바뀌지 않습니다. 버전 모델을 고르면 Apply됩니다. |
| AC7 | 두 README가 각각 90줄 이하이고 5.1의 절 순서를 따릅니다. |
| AC8 | 운영 문서의 목차가 실제 제목과 일치하고, 기존 anchor와 문서 사이 링크가 모두 동작합니다. |
| AC9 | 영어판과 한글판의 절, 표, 그림이 서로 대응합니다. |
| AC10 | 기존 문서에서 빠진 사실이 없습니다. 고치거나 삭제한 사실은 근거와 함께 목록으로 남습니다. |
| AC11 | 역할 정책, 고정 문구, 기준선, manifest, 생성 파일 검사가 통과합니다. |
| AC12 | 문서 4개와 `mcp-call-path.svg`에 5.4의 Grok 사실과 다른 설명이 없습니다. |
| AC13 | `src/runtime`의 차이는 `role-dispatch-policy.mts`의 주석뿐이고, 컴파일본은 빌드 결과와 일치합니다. |

## 9. 필요한 검사

- R2: `tests/node/{models,tui-setup,role-observe,upgrade-reapply}.test.mjs`, `tests/test_claude_payload.py`
- R1: `tests/test_arc_policy.py`, `tests/test_harness_contract.py`, `tests/node/global-config.test.mjs`, `tests/node/*contract*.test.mjs`, `npm run check:role-policy`, `node tests/node/fixtures/rule-pins.mjs check`
- R3: 문서 4개의 링크와 anchor 대조, 영어와 한글 제목 대조, 렌더링된 그림 확인
- 마지막: `node scripts/build.mjs --check`, `npm run check:baselines`, `npm run check:manifest`

## 10. 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| AJ1 | `CATALOG_MODEL_ALIASES`의 값은 유지하고 주석만 고칩니다. | 이미 기록된 배정의 관찰과 재개를 지키고, 틀린 설명을 남기지 않습니다. |
| AJ2 | 보류 안내를 화면이나 문서에 새로 추가하지 않습니다. | 사용자가 README에 언급하지 말라고 했고, 기존 메시지와 운영 문서가 다음 행동을 알려 줍니다. 다만 어떤 역할이 문제인지는 Mixed에서만 표시합니다. |
| AJ3 | 저장값이 목록에 없는 상태에서 플랫폼을 Claude로 바꾸면 목록의 첫 모델 `claude-fable-5-2`가 채워지는 동작을 그대로 둡니다. | 기존 대체 규칙이며, 화면에 보이고 바로 바꿀 수 있습니다. |
| AJ4 | `claude/agents/*.md`의 `model: sonnet`을 그대로 둡니다. | 설치할 때 설정값으로 바뀌고 선택창과 관계가 없습니다. |
| AJ5 | README에서는 난이도 표를 빼고 그림만 둡니다. | 같은 표가 운영 문서에 있습니다. |
| AJ6 | 그림 속 글자는 영어로 두고 한글판에는 한글 대체 텍스트를 씁니다. | 현재 문서의 관례입니다. |
| AJ7 | 전후 비교표는 작업 보고에만 남깁니다. | 저장소 문서를 늘리지 않기 위해서입니다. |
| AJ8 | Grok 관련 게이트 값과 스킬 규칙은 그대로 두고 두 사용자 문서의 설명만 고칩니다. | 규칙의 의미를 바꾸지 말라는 요청을 지키면서 사용자에게 맞는 사실을 알립니다. |

## 11. 미결정 사항

없습니다.
