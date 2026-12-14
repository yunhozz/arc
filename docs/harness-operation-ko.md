[English](harness-operation.md) | [한국어](harness-operation-ko.md)

# ARC 하네스 운영 방식

## 목차

- [가이드](#가이드)
  - [개요](#개요)
  - [ARC가 설치하는 항목](#arc가-설치하는-항목)
  - [설치, 업데이트, 제거](#설치-업데이트-제거)
  - [상태와 인증](#상태와-인증)
  - [라우팅 모드](#라우팅-모드)
  - [실행 지원](#실행-지원)
  - [실행 중인 bridge와 함께 작업하기](#실행-중인-bridge와-함께-작업하기)
  - [Watch](#watch)
  - [워크플로 계약](#워크플로-계약)
- [참조](#참조)
  - [Mixed 라우팅](#mixed-라우팅)
  - [Bridge 계약](#bridge-계약)
  - [실행 후 감지 한계](#실행-후-감지-한계)
  - [Bridge 도구 접근](#bridge-도구-접근)
  - [유지보수와 소스 맵](#유지보수와-소스-맵)

## 가이드

### 개요

설치와 일상 운영은 [가이드](#가이드)를, 라우팅·bridge 접근·유지보수는 [참조](#참조)를 읽으세요.

[Claude](../claude/skill/SKILL.md), [Codex](../codex/skill/SKILL.md), [Gemini](../gemini/skill/SKILL.md), [Grok](../grok/skill/SKILL.md) 스킬이 참조 문서와 프로필과 함께 워크플로 계약을 정의합니다.

역할 프롬프트가 스케줄링과 한도를 정합니다. 네이티브 설정은 각자의 세션에 적용됩니다. 실제 동작과 설정은 새 세션에서 확인하세요.

### ARC가 설치하는 항목

설치, 라우팅 게시, 라우팅 잠금은 심볼릭 링크로 된 플랫폼 홈과 그 상위 디렉터리를 거부합니다.

![한 플랫폼 홈에 ARC 스킬과 설정, 전문 역할 프로필, 관리되는 플랫폼 지침이 들어 있음](images/install-layout.svg)

| 구성 요소 | Claude Code | Codex | Gemini CLI | Grok CLI |
|---|---|---|---|---|
| 홈 | `~/.claude`; 충돌하는 `CLAUDE_CONFIG_DIR`은 거부 | `~/.codex` 또는 `CODEX_HOME`, 필요하면 CLI 작업 디렉터리 기준으로 해석 | `~/.gemini`; `GEMINI_CLI_HOME`이 있으면 거부 | `~/.grok`; `GROK_HOME`이 있으면 거부 |
| 스킬 | `skills/arc/` | 동일 | 동일 | 동일 |
| 모델 | `skills/arc/models.toml` | 동일 | 동일 | 동일 |
| Run mode와 언어 | `skills/arc/settings.toml` | 동일 | 동일 | 동일 |
| 한도 | `skills/arc/limits.toml` | 동일 | 동일 | 동일 |
| 전문 역할 프로필 6개 | `agents/arc-*.md` | `agents/arc-*.toml` | `agents/arc-*.md` | `agents/arc-*.md` |
| 관리되는 지침 | `CLAUDE.md` | `AGENTS.md` | `GEMINI.md` | `AGENTS.md` |
| 네이티브 설정 | `settings.json` | `config.toml` | 기존 설정 유지 | `config.toml`, ARC가 관리하는 `[compat.claude]` 항목만 |

- `models.toml` v3에는 `[roles.<role>]` 테이블 여섯 개가 있고, 각각 `model`과 effort 필드 하나를 가집니다. Codex는 `model_reasoning_effort`를, Claude·Gemini·Grok은 `effort`를 씁니다. Orchestrator는 대화 모델을 사용합니다.
- 유효한 v1/v2 설정은 저장할 때 v3로 변환됩니다. Configure는 패키지에 포함된 후보를 나열합니다. 모델 접근은 계정마다 다릅니다. 카탈로그에 없는 저장된 조합은 계속 표시되며, Apply 전에 다시 선택해야 합니다. 응답 언어 변경은 새 세션에 적용됩니다.

ARC는 로컬 MCP 서버와 설정, 토큰을 `~/.arc/mcp`에 설치합니다. MCP를 켜면 macOS에서는 launchd, Linux에서는 systemd로 사용자 서비스를 시작하고, 설치된 클라이언트 중 지원 대상에 `arc` 서버를 등록합니다. Codex에는 `experimental_use_rmcp_client` 설정이 필요 없습니다. Gemini는 최소 버전이 확인되지 않은 상태에서 등록을 시도합니다. Grok은 `child_isolation_unverified`로 인해 `unsupported` 상태이며 CLI 경로를 사용합니다. `arc` → MCP에서 서비스와 등록 상태를 확인하거나 MCP를 켜고 끌 수 있습니다.

### 설치, 업데이트, 제거

`npm install --global @yunhozz/arc`를 실행한 뒤 `arc`를 실행하거나, `npx --yes @yunhozz/arc`를 사용하세요. 요구 사항은 [설치](../README-ko.md#설치)를 참고하세요. 관리 기능과 watch는 `--json`을 쓰는 watch를 포함해 대화형 입출력이 필요합니다. `arc --help`, `arc --version`, `arc watch --help`는 터미널 없이도 동작합니다.

| 작업 또는 모드 | 동작과 확인 |
|---|---|
| 설정 | Configure의 기본값은 Supervised, English, 동시 subagent 5개입니다. Mixed에서 수정한 필드는 모든 참여 플랫폼에 적용됩니다. Full Auto가 결정할 수 있는 게이트는 [Claude](../claude/skill/references/planning.md#full-auto-run-mode) · [Codex](../codex/skill/references/planning.md#full-auto-run-mode) · [Gemini](../gemini/skill/references/planning.md#full-auto-run-mode) · [Grok](../grok/skill/references/planning.md#full-auto-run-mode)을 참고하세요. |
| Standalone | Apply가 선택한 홈을 업데이트합니다. Mixed에서 벗어나는 전환은 확인을 거치며, 선택한 작업 전에 standalone 프로필을 복원합니다. |
| 새 Mixed 또는 참여 플랫폼이 같은 Mixed | anchor 순서대로 설치한 뒤 anchor에서 게시합니다. 게시는 소유한 standalone 프로필을 라우팅 프로필로 교체합니다. |
| 참여 플랫폼이 바뀐 Mixed | 모드를 미리 보고, 추가된 플랫폼을 설치하고, 빠지는 홈을 standalone으로 복원합니다. anchor가 옮겨지면 두 저장소를 모두 잠그고, 종료되지 않은 lease가 있으면 보류합니다. |
| 업데이트 | Status가 제시된 버전을 다시 검증합니다. 전역 CLI를 교체하면 세션이 끝납니다. npx 업데이트는 전역 CLI를 그대로 둡니다. 전역 CLI가 고장 났다면 `npx --yes @yunhozz/arc@latest`를 실행하세요. 같은 버전을 새로 고치려면 Configure를 쓰세요. |
| 보존과 보류 | 관련 없는 설정, 공유 스킬, 관리 블록 밖의 내용을 보존합니다. 잘못된 정책이나 설정, 해결되지 않은 라우팅, 실행 중인 bridge는 해당 작업을 막을 수 있습니다. |
| 전역 설정 | 전역 변경을 건너뛰면 기존 지침과 설정이 유지됩니다. Claude Code는 동시성 한도를 `settings.json.env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`에 씁니다. Codex 설정은 대기와 동시성 설정을 지원합니다. |
| 복구 | 보고된 잔여 경로를 확인하세요. 롤백 라벨만으로는 정리나 백업이 이루어졌다는 증거가 되지 않습니다. |

Apply는 새로 설치한 플랫폼과 설정만 갱신한 플랫폼을 구분해 표시합니다.

```text
✨ ARC installed for Claude.
🔧 Settings applied to Codex.
Restart ARC to check.
```

#### 업그레이드와 다운그레이드

| 상황 | 조치 |
| --- | --- |
| 업그레이드 | Status → Upgrade는 Configure → Apply 경로로 현재 설정을 다시 적용합니다. Mixed는 한 번, 설치된 standalone 플랫폼은 각각 한 번씩 적용합니다. 성공하면 ARC가 관리하는 전역 지침과 네이티브 동시성 설정에 현재 ARC 설정을 적용하며, 관리 범위 안의 수정 사항은 덮어씁니다. |
| 재적용이 보류·중단·불명 상태이거나, 0.4.6 이하에서 처음 npx로 업그레이드하는 경우 | Configure → Apply를 사용하세요. 상태가 불명이면 다시 시도하기 전에 보고된 경로를 확인하세요. |
| 네이티브 동시성 불일치 | 자동 재적용은 요청에 동시성 한도가 없고, 기존 네이티브 값이 그 플랫폼에 저장된 ARC 한도와 다를 때만 보류됩니다. 예를 들어 Mixed 참여 플랫폼들의 저장 값이 서로 다르면 요청에서 한도가 빠집니다. 보류되면 Apply 전에 Configure에서 한도를 명시적으로 선택하세요. |
| Full Auto에서 다운그레이드 | 먼저 Supervised로 바꾸고 Apply하세요. 이전 CLI는 v2 `settings.toml`을 불완전한 설정으로 읽습니다. 다운그레이드한 뒤 이전 버전에서 Configure를 실행해 그 버전의 composite 구성을 복원하세요. |

#### 레거시 마이그레이션

Configure → Apply는 일관된 레거시 Codex 홈 v1 Mixed 설치를 Claude anchor로 옮깁니다. 이 트랜잭션은 marker를 다시 가리키게 하고, 디스패치 기록은 이전 저장소에 남겨 둡니다. 마이그레이션 전에 종료되지 않은 lease를 끝내거나 취소하세요. 잃어버린 supervisor, 손상된 lease, 불확실한 종료는 직접 확인하세요. 레거시 제거는 이전 anchor를 사용합니다.

`cooperative.versions`는 런타임이나 정책 버전이 바뀌면 진행 중인 plan을 보류합니다. 업그레이드 전에 작업을 끝내는 것이 가장 간단합니다. 이미 멈췄다면 실행 중인 역할이 끝났는지 확인하고, `versionChange`의 이전·새 버전을 사용자에게 보여 준 뒤 승인받아 `version-transition`을 기록합니다. 커밋된 작업과 문서 승인은 유지되고, 커밋 전 작업의 검증·수용과 최종 리뷰는 다시 수행합니다. 미종결 커밋이나 외부 작업이 있으면 전환할 수 없습니다. 실행하지 않은 커밋은 실패로 기록하고, 나머지는 이전 ARC 버전에서 결과를 먼저 기록합니다. 계획 단계가 끝나지 않았거나 `cooperative-N` 라벨이 다르면 새 워크플로를 시작합니다. 새 워크플로는 이전 워크플로의 커밋된 작업을 이어받지 못하므로 남은 작업만 담은 새 plan을 승인받아 커밋합니다. 라벨은 기존 워크플로를 이어갈 수 없는 계약 변경에서만 올립니다. 이 런타임 업데이트는 `task.paths`에 승인 문서를 포함한 작업의 fingerprint를 바꿉니다. 버전 전환 뒤에는 커밋된 작업을 포함해 해당 작업의 Tester 검사를 최종 리뷰 전에 다시 실행합니다. 진행 중인 워크플로가 없을 때 설치본을 갱신하는 것을 권장합니다.

#### 제거

| 제거 | 범위와 경계 |
|---|---|
| 플랫폼 행 | Remove를 확인합니다(기본값 Back). 설치되지 않은 행은 비활성화됩니다. Mixed 참여 플랫폼을 제거하면 먼저 나머지 플랫폼을 standalone으로 복원합니다. 선택한 스킬·프로필·관리 블록은 수정된 ARC 파일을 포함해 제거하고, 다른 스킬·프로필, 네이티브 동시성·대기·워크플로 기록, 선택하지 않은 홈과 사용자 파일은 보존합니다. 소유권이 불분명하면 보존하고 보고합니다 |
| Everything (incl. CLI) | 검증된 설치/standalone 플랫폼만 대상입니다. 플랫폼 홈을 해석할 수 없으면 거부합니다. 검증된 전역 CLI 제거(npx 포함)는 하네스 제거가 성공해야 진행됩니다. 신원·컨텍스트 확인에 실패하면 하네스 쓰기가 막힙니다. CLI 제거에 실패해도 하네스 제거 성공은 유지됩니다. CLI 제거는 세션을 끝냅니다. 다른 패키지와 npx 캐시는 보존합니다 |
| CLI만 | `npm uninstall -g @yunhozz/arc`는 전역 CLI를 제거합니다. 하네스와 MCP 서비스 및 등록은 남습니다. |

하네스를 제거하려면 `arc` → Uninstall을 사용하세요. 플랫폼 하나를 제거하면 해당 플랫폼에서 ARC가 소유한 MCP 등록을 제거합니다. 마지막 플랫폼을 제거하거나 Everything을 선택하면 사용자 서비스를 중지하고 제거하며, ARC가 소유한 모든 MCP 등록과 `~/.arc/mcp`를 삭제합니다.

### 상태와 인증

Claude나 Codex 인증 확인 결과가 불명이면 참여가 막힙니다.

| 상태 또는 플랫폼 | 의미 또는 방법 |
|---|---|
| `Available` | CLI 사용 가능 |
| `Not Available` | CLI 없음 |
| `Unauthorized` | 인증 갱신이 영구적으로 거부됨 |
| `Incomplete` | 확인 결과가 결론 나지 않음, `Available`이 되지 않음 |
| `Not verified`, `Unverified` | 검증·설치 일관성이 해결되지 않음 |
| `Unsupported version` | CLI 버전이 지원 범위를 벗어남 |

| 플랫폼 | 인증 확인 |
| --- | --- |
| Claude | `claude auth status` |
| Codex | 홈/composite 인증은 `codex app-server` `getAuthStatus`를 사용합니다. 네트워크 갱신이 `CODEX_HOME/auth.json` 토큰을 교체합니다 |
| Gemini | `auth.kind: none`, 확인 없음, 상태 `unknown`; `auth unverified` 경고이며 로그인 증거가 아님 |
| Grok | `auth.kind: none`, 확인 없음, 상태 `unknown`; Status는 `grok --version`만 실행; `auth unverified` 경고이며 로그인 증거가 아님 |

### 라우팅 모드

선택한 역할 플랫폼과 호스트가 라우팅 모드를 결정합니다.

| 모드 | 선택 |
|---|---|
| Standalone | 선택한 역할 플랫폼과 호스트가 참여 플랫폼 하나를 이룹니다. Orchestrator와 여섯 전문 역할이 모두 그 플랫폼에서 실행됩니다. |
| Mixed | 둘 이상의 플랫폼이 참여합니다. 지원되는 호스트가 각 역할을 배정된 플랫폼으로 라우팅합니다. |
| Unverified | Apply가 차단됩니다. 보고된 경로를 확인하세요. |

참여 플랫폼, anchor 선택, 활성화는 [Mixed 라우팅](#mixed-라우팅)을 참고하세요.

#### Bridge 디스패치 수명 주기

활성 revision과 경로는 `routing-status`로 확인합니다. `prepare-dispatch`가 성공하면 어느 경로든 lease를 예약합니다. 종료되지 않은 상태는 `reserved`, `starting`, `running`, `unknown`입니다. workflow가 아직 없을 때처럼 `--workflow` 없이도 `routing-status`를 실행할 수 있으며, 이때 결과의 `workflowId`는 `null`입니다.

![bridge 디스패치가 lease를 예약하고, supervisor를 시작하고, 상태와 결과 경로를 보고하고, 가능하면 같은 세션을 재개함](images/bridge-dispatch.svg)

네이티브 경로는 프로필 revision을 확인하고, 호스트의 네이티브 에이전트 도구로 실행하고, `observe`로 수명 주기 이벤트를 기록합니다. bridge는 `run-dispatch`가 supervisor를 시작하고, `observe`가 상태와 결과 경로를 보고하며, 조건을 만족하는 `resume`이 새 세그먼트에서 세션을 이어 갑니다. 입력, 상태, 취소는 [composite 디스패치](../shared/skill/references/coordination-common.md#composite-platform-role-dispatch)를 참고하세요.
supervisor는 시작했지만 시작 기록에 실패하면 `run-dispatch`나 `resume`은 그 supervisor의 identity가 확인되면 종료하고 worktree record 복원을 시도하며, 실제 결과를 `startCleanup`에 보고하고 `dispatch_start_unrecorded`로 hold합니다.

### 실행 지원

Standalone은 Claude, Codex, Gemini, Grok에서 검증되었습니다. Mixed 라우팅에서는 아래 호스트 규칙을 따르고 각 디스패치 결과를 확인하세요.

ARC MCP 서버는 호스트 CLI 샌드박스 밖에서 사용자 계정 권한으로 실행됩니다. MCP 호출은 호스트 샌드박스 승인 절차를 거치지 않으므로, CLI 경로에서 `host_sandbox_blocked`로 보류된 작업이 MCP 경로에서는 진행될 수 있습니다. ARC MCP를 켜면 이 실행 방식을 승인하게 됩니다.

N = 네이티브, 모든 역할. B = bridge, 모든 역할. R = bridge, 읽기 역할만. H = 보류. 읽기 역할은 Scouter, Architect, Planner, Reviewer입니다. 쓰기 역할은 Implementer와 Tester입니다.

| executionEnvironment | Claude | Codex | Gemini | Grok |
| --- | --- | --- | --- | --- |
| `claude-cli` | N | B | R | B |
| `codex-cli` | B | N | R | B |
| `grok-cli` | B | B | R | N |
| `gemini-cli`, `claude-desktop`, `codex-desktop` | H | H | H | H |

- R은 Implementer와 Tester를 `permission_scope_unverified`(GG1 `fail`)로 보류합니다.
- H는 Gemini CLI 호스트를 `capability_not_verified`(GG2 `fail`, `compositeHost` 꺼짐)로, 두 Desktop 호스트를 `environment_unverified`로 보류합니다.

| 호스트 | 런타임 승인과 대상 홈 확인 |
|---|---|
| Claude | ARC는 호출별 승인 게이트나 대상 홈 확인을 적용하지 않습니다. |
| Codex | G2 `escalation`은 네이티브 호출을 포함해 모든 런타임 호출마다 사용자 승인을 요구합니다. 승인은 Orchestrator가 받습니다. 거부하거나 쓰기가 거부되면 `host_sandbox_blocked`로 보류됩니다. 분리된 supervisor의 생존은 다른 조건에서 관찰되었습니다. |
| Gemini | CLI 호스트는 실측 전까지 보류됩니다. |
| Grok | GK2 `approval`은 ask 모드와 호출별 사용자 승인을 요구합니다. `grok --permission-mode default`로 시작하고, 호스트 샌드박스를 끈 채로 두고, `Allow once`를 선택하세요. `Always allow`는 Grok 설정에 `permission_mode = "always-approve"`를 저장합니다. 쓰기가 거부되면 `host_sandbox_blocked`로 보류됩니다. ARC는 호스트 샌드박스가 켜져 있는지 감지할 수 없습니다. |

| 환경 선언 | 규칙 |
|---|---|
| 세션 | `executionEnvironment`는 세션에 따라 선언합니다. 경로와 디렉터리 이름은 증거가 되지 않습니다. |
| CLI | 터미널, TUI, IDE 터미널 세션이거나 확실하지 않을 때는 호스트의 CLI 값을 사용합니다. |
| Desktop | 확인된 Claude 또는 Codex Desktop 세션에서만 Desktop 값을 사용합니다. 향후 지원하려면 CLI 탐색, 공유 인증과 worktree, supervisor 생존, 호출별 권한 상승, 일치하는 네이티브 revision 태그 확인이 필요합니다. 이번 버전에서는 이 확인을 기록해도 보류가 유지됩니다. |

게이트 결과와 대상 규칙은 [Bridge 계약](#bridge-계약)을 참고하세요.

### 실행 중인 bridge와 함께 작업하기

Orchestrator는 어떤 worktree를 작업 공간으로 쓰는 bridge 디스패치가 `starting`, `running`, `unknown` 상태인 동안 그 worktree에서 커밋, 브랜치 이동, 기타 ref 변경을 하지 않습니다.

| 허용 | 피할 것 |
|---|---|
| 디스패치 worktree에서 직접 커밋한다면, 현재 브랜치에서 fast-forward 커밋만 하고, Implementer와 `allowedPaths`가 비어 있지 않은 Tester의 `allowedPaths` 안에서만 하세요. | amend, rebase, reset, 브랜치 전환, `.git/config` 쓰기(`git push -u` 포함)를 피하세요. |
| bridge 작업을 격리하려면 연결된 worktree를 사용하세요. | 디스패치 체크아웃에 호스트 권한 규칙을 저장하지 마세요. Claude Code의 “don't ask again”은 `.claude/settings.local.json`을 바꿀 수 있고, 디스패치를 `permission_violation_observed`로 실패시킵니다. |

### Watch

대화형 터미널에서 `arc watch`를 실행합니다. Claude와 Codex 세션을 지원합니다. Gemini와 Grok은 사용할 수 없음으로 표시되며 worktree 활동에 포함되지 않습니다. 기록과 출력 옵션은 `arc watch --help`로 확인하세요.

| 항목 | 동작과 한계 |
|---|---|
| 선택 | 지켜볼 플랫폼을 체크합니다. 지원되는 플랫폼은 모두 기본으로 체크됩니다. 지원되지 않는 플랫폼은 표시되지만 체크할 수 없습니다. 아무 플랫폼도 체크하지 않고 확인하면 거부됩니다. Back, Escape, EOF는 0으로 종료합니다. 메뉴에서 Ctrl-C는 130으로 종료합니다 |
| Worktree 선택기 | 각 행은 경로, 브랜치 또는 detached HEAD, 최근 세션 활동을 보여 줍니다. 최근 활동이 없는 worktree도 선택할 수 있습니다. 그런 행은 색상으로 흐리게 표시되고, 색상이 없으면 `(no recent activity)` 라벨이 붙습니다. |
| 소스 | 지원 플랫폼의 대화 기록과 디스패치 lease/산출물. Codex Desktop 세션은 제외됩니다. |
| 범위 | Watch는 선택한 Git worktree 하나, 또는 Git 밖에서는 현재 디렉터리를 따라갑니다. 선택기는 위치와 상관없이 연결된 worktree를 나열하고 현재 worktree를 기본 선택합니다. 다른 worktree는 선택 범위 밖입니다. 이벤트는 발생 시점의 세션 작업 디렉터리를 사용합니다. 디스패치는 워크플로 대상이나, 디스패치 산출물에 연결된 범위 내 세션으로 매칭됩니다 |
| Anchor | marker의 활성 디렉터리가 해석된 등록 홈과 일치해야 합니다. 후보가 하나면 그 저장소를 선택하고, 없으면 레거시 Codex, 여러 개면 `dispatch store ambiguous`(다른 소스는 계속 동작)입니다. 이전 기록은 병합하지 않습니다 |
| 표시 | 메시지, SKILL·PLUGIN 줄, 디스패치 기록, 파일 변경. USER, AGENT, PROMPT 메시지는 전체가 표시되며, 역할을 알면 메시지 위 줄에 역할 배지가 따로 표시됩니다. EDIT/CREATE/DELETE는 모든 경로를 나열합니다. 경로가 둘 이상이면 `•` 항목으로, 하나면 글머리 기호 없이 표시합니다. 다른 이벤트는 한 줄로 표시합니다. |
| 숨김 | 도구·명령 출력, 스킬 정의·인자, MCP 인자·결과를 숨깁니다. ARC 서버 도구 호출은 예외로 명령과 허용 목록에 있는 식별자만 표시합니다. 추론은 verbose에서만 표시합니다. 비밀 정보 마스킹은 JSON에서도 완전하지 않습니다. |
| 읽기 전용 | 제한된 Git 탐색·나열 외에는 네트워크나 CLI를 쓰지 않으며, 쓰기도 하지 않습니다 |
| 화면 | TTY에서 Watch는 기본으로 전체 화면으로 열립니다. 위로 스크롤하면 현재 위치를 유지하고 상태 블록 위에 `Jump to bottom (click)`이 표시됩니다. 이 안내를 클릭하거나 End를 누르면 새 이벤트를 다시 따라갑니다. 종료 시 최근 이벤트를 최대 5000개까지 터미널에 다시 출력합니다. `--inline`, `--json`, 비 TTY 출력, `TERM=dumb`에서는 기존 스크롤 출력을 사용합니다. TTY/너비에 맞춰 메시지와 파일 목록을 줄바꿈합니다. TTY에서는 하단 상태 블록에 지켜보는 경로가 표시되고, 턴이 진행 중이면 그 아래 `working…`이 표시됩니다. `working…`은 인터럽트 후 또는 5분 동안 활동이 없으면 사라집니다. JSON v1은 메시지 줄과 절대 경로를 보존합니다. 그 밖의 텍스트는 1000 코드 포인트로 제한됩니다. TTY에서 Watch가 비정상 종료되면 터미널을 복구하며, 번호가 `n`인 신호로 종료되면 종료 코드는 `128+n`입니다. |
| 키 | 전체 화면에서는 마우스 휠, ↑/↓, PgUp/PgDn, Home, End로 스크롤합니다. Ctrl-L은 TTY에서 화면을 지우며, 전체 화면에서는 보관된 이벤트 기록도 비웁니다. Watch 중 Ctrl-C나 종료 신호는 상태 코드 0으로 종료합니다. |
| 시작과 기록 | 플랫폼을 선택하면 시작 요약에 범위, 브랜치, 플랫폼, 키가 표시됩니다. 이벤트는 그 아래에 나타납니다. |
| 셸 감지 | Git 파일 목록과 메타데이터로 수정을 추정하며, 외부 수정이나 중복 가능성도 포함됩니다. 무시된 경로, 바뀌지 않은 fingerprint, Git이 아닌 루트는 놓칩니다. 파일이 20,000개를 넘거나 목록 조회가 세 번 연속 실패하면 셸 감지를 끕니다. 추정된 JSON 이벤트에는 `inferred:true`가 붙습니다. |

TUI에서는 메뉴 행을 클릭해 선택과 실행을 한 번에 하고, 체크리스트 행을 클릭해 체크 상태를 바꾸거나 Configure 도식의 카드를 클릭해 열 수 있습니다. 마우스 휠로 메뉴를 스크롤합니다. 터미널 텍스트를 선택하려면 Shift(iTerm2에서는 Option)를 누른 채 드래그하세요.

Watch는 셸 변경을 그 worktree에서 가장 최근의 해당 세션에 귀속시키며, 선택하지 않은 플랫폼의 숨겨진 세션도 포함됩니다. 세션이 겹치면 잘못 귀속될 수 있습니다.

아래 선택기 예시에는 현재, detached, 잠긴 worktree가 포함되어 있습니다.

```text
~/work/app                   main              here · ● 2m ago · 1 session · CODEX
app/.claude/worktrees/brief  feat/brief        ● 4m ago · 2 sessions · CLAUDE, CODEX
~/.codex/worktrees/7f3a/app  detached 1a2b3c4  18m ago · 1 session · CODEX
~/work/app-hotfix            hotfix/login      locked · (no recent activity)
app/.gemini/worktrees/docs   docs/refresh      (no recent activity)
```

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ arc watch 0.5.0                                                          │
│ Scope      ~/work/app (main)                                             │
│ Platforms  CLAUDE · CODEX                                                │
│ Keys       Ctrl-C stop · Ctrl-L clear · ↑↓ PgUp PgDn scroll · End bottom │
└──────────────────────────────────────────────────────────────────────────┘
11:58:00 CODEX  USER     Update the test guide.
11:58:01 CODEX  SKILL    arc
11:58:30 CODEX  EDIT     app/docs/testing.md
11:58:31 CODEX  AGENT    Updated the test guide.
```

#### 이벤트 종류

메시지와 턴 수명 주기

| KIND | 의미 |
|---|---|
| USER | 사용자 메시지 |
| AGENT | 에이전트 메시지(알려진 경우 ARC 역할 접두어) |
| PROMPT | 에이전트가 생성해 하위 세션에 보낸 프롬프트(`--json` 출력의 `kind: "prompt"`) |
| SESSION | 세션 |
| TURN | 턴 시작 |
| THINK | 추론 |
| END | 턴 종료 |
| FAIL | 턴 실패 |

명령, 파일 변경, 도구

| KIND | 의미 |
|---|---|
| CMD | 명령; 성공한 Claude rm의 리터럴 대상은 파일 시스템 감사가 아님 |
| EDIT | 파일 수정 |
| CREATE | 파일 생성 |
| DELETE | 파일 삭제 |
| TOOL | 도구 호출 |
| SKILL | 스킬 호출; Codex의 스킬 전용 읽기는 턴별로 중복 제거; verbose에서는 CMD도 표시 |
| PLUGIN | 플러그인 호출 |
| TOOL! | 도구 실패 |

디스패치, 결정, 기타 이벤트

| KIND | 의미 |
|---|---|
| SPAWN | 에이전트 생성 |
| DISPATCH | 라우팅 디스패치 |
| APPROVE | 승인 |
| ERROR | 오류 |
| NOTICE | 알림 |
| SETTINGS | 설정 |
| ITEM | 기타 항목 |

TTY에서 색상이 켜져 있으면 watch는 AGENT와 PROMPT 메시지의 Markdown을 렌더링합니다. `NO_COLOR`, 파이프 출력, `--json`은 Markdown 원문을 유지합니다.

### 워크플로 계약

대화 Orchestrator가 라우팅, 승인, 통합, 수락, 커밋을 맡습니다. 설계 깊이와 검증 위험은 따로 분류합니다.

![분류와 승인부터 구현, 검증, 리뷰, 수락까지의 워크플로 게이트와 검증 실패 시 복구 루프](images/workflow-gates.svg)

| 난이도 | 조건 | 흐름 |
|---|---|---|
| L0 Lookup | 파일 수정 없는 질문이나 조사만 | 간단한 질문은 직접 답하고, 조사와 저장소 탐색은 Scouter에게 배정 |
| L1 Spike | 질문과 방법을 정의할 수 있는 실현 가능성·동작 탐색이며, 제품 변경을 남기지 않음 | 질문과 방법 승인 → 탐색 → 보고 → 후속 구현 재분류 |
| L2 Direct | F1–F8이 모두 입증됨. U1–U5 변경 단위 하나(F2)와 낮은 위험(F4) 포함 | Orchestrator가 직접 수정 |
| L3 Small | U1–U5와 검증 경로 하나이며, 열린 결정, 의존 단계, 컴포넌트 간 공유 상태, 수명 주기·통합 순서 문제가 없음. 동작 변경도 해당될 수 있음. 보안, 권한, 공개 인터페이스, 데이터 손실, 마이그레이션은 제외 | 브리핑 동의로 범위 승인 → 새 Implementer가 TDD로 수행 → 새 Tester. 위험도에 따라 Reviewer 추가 |
| L4 Scoped | 열린 결정이나 Small에서 제외되는 영역(보안·권한, 데이터 손실)만이 Small을 막음. 결정 후 U1, U4, U5와 검증 경로 하나가 성립하고, L5·L6 진입 조건이 해당되지 않음 | Architect가 짧은 설계 작성 → 설계 승인 → Implementer |
| L5 Planned | 의존 단계, 컴포넌트 간 통합이나 공유 상태, 수명 주기·통합 순서 문제, 또는 여러 검증 경로가 있고, A1·A2 모두 해당되지 않음 | 짧은 설계 → plan → plan 승인, 설계를 plan과 함께 커밋 |
| L6 Architectural | A1 또는 A2 해당 | 시작 확인 → spec → spec 승인 → plan → plan 승인 |

런타임 `planningDepth` 값은 `Planned`(L5) 또는 `Architectural`(L6)입니다. 레거시 값 `Bounded`로 저장된 워크플로 상태는 `Planned`로 읽습니다. `Planned` 문서 커밋에는 승인된 설계와 plan이 함께 들어갑니다. plan만 있는 `Planned` 문서 세트로 저장된 워크플로는 업그레이드 후 hold될 수 있으므로(bridge `planRef`와 새 planning 단계는 설계와 plan을 요구) 새 워크플로를 시작합니다.
모든 조건을 만족하는 난이도가 없으면 L5 Planned입니다.

Architect가 설계와 첫 완성 spec을 작성합니다. Planner가 첫 완성 plan을 작성합니다. 첫 필수 문서를 작성하기 전에 소스와 명시적인 대상 선택을 확인합니다. 리뷰를 위해 저장하기 전에 대상을 준비합니다. 구현을 인계하기 전에 승인된 문서, 문서 커밋, 실제 작업 공간을 확인합니다. 대상에는 현재 체크아웃, 새 작업 브랜치, 각 플랫폼의 관리 worktree가 있습니다.

소유권, 입력, 수락된 선행 작업, 용량을 확인한 뒤 준비된 최상위 작업마다 새 Implementer를 배정합니다. 동시성·런타임 한도 안에서 슬롯을 예약합니다. 같은 파일을 동시에 수정하지 않도록 합니다. 전문 역할은 Orchestrator에게 보고하고, Orchestrator는 수락 후 의존 작업을 풀어 주며 진행에 따라 준비 상태를 다시 평가합니다. cooperative task를 등록할 때는 승인된 계획 문서를 모두 `task.paths`에 포함합니다. 문서를 포함하는 상위 디렉터리 경로도 인정됩니다.

위험이 낮은 작업은 집중 확인을 사용합니다. 일반·중대한 작업은 새 Tester의 검증과 기준별 증거가 필요합니다. 계획된 각 작업을 수락하고 집중 커밋을 만들거나 변경 없음을 기록합니다. 중대한 계획 작업은 작업 수락 후 전체 변경 Reviewer 리뷰를 받습니다. 중대한 비계획 작업은 수락 전에 Reviewer 리뷰를 받습니다. 검증이 실패하면 영향받는 작업을 보류하고, 실패를 확인·해결한 뒤 다시 검증하고 진행합니다.

저장소 커밋 설명은 간결한 한국어로 씁니다.

역할 소유권, 승인, 한도, 검증, 복구, 커밋은 설치된 스킬과 그 참조 문서를 따르세요. 저장소에는 [공유 역할 정책](../lib/policy/role-policy.json)도 있습니다.

## 참조

### Mixed 라우팅

| 계약 | 규칙 |
|---|---|
| 참여 플랫폼 | `S = 역할 플랫폼 ∪ 호스트`. 참여 플랫폼이 하나면 Standalone입니다. 둘 이상이면 `Mixed (…)`로 표시됩니다. |
| Anchor | 표시와 anchor 순서는 Claude → Codex → Gemini → Grok입니다. 이 순서에서 첫 참여 플랫폼이 anchor입니다. |
| 활성 파일 | `<anchor home>/arc-role-platform-routing.json`; 새 schema v2는 anchor 순서의 플랫폼을 명시적으로 나열합니다 |
| 잠금과 저장소 | anchor 홈의 라우팅 잠금과 `arc-role-dispatch/` |
| 참여 플랫폼 파일 | `arc-role-platform-routing.prepared.json`은 활성 파일을 가리킵니다. 배정된 역할마다 `agents/arc-routing-*`가 있습니다. 호스트 전용 marker는 빈 프로필 맵을 가집니다 |
| 활성화 | 호스트 marker가 anchor를 찾습니다. 런타임은 잠금 아래에서 활성 설정과 모든 marker를 다시 검증하고, 설치된 바이트가 일치해야 합니다. 과거 v1은 마이그레이션 전용입니다. marker는 로그인·권한·모델·effort를 증명하지 않습니다. Apply가 게시하고, 새 세션에서 다시 불러옵니다 |

- v2와 v3 lease는 모두 배정된 역할의 `targetPlatform`을 참여 플랫폼 집합 안에서 기록합니다. run, observe, resume, cancel은 그 대상을 사용합니다.
- 레거시 v1 읽기는 Claude/Codex에 대해 native = 호스트, bridge = 상대 플랫폼으로 추론합니다. 그 밖의 v1 호스트는 `activation_unverified`로 보류됩니다.

### Bridge 계약

| 계약 | 결과와 운영 영향 | 게이트 |
| --- | --- | --- |
| Claude 쓰기 역할 | 기록된 샌드박스를 사용하고 `.git` 쓰기를 거부합니다. 안전하지 않거나 읽을 수 없는 프로젝트 설정은 `permission_scope_unverified`로 보류됩니다. 실측 증거는 macOS의 Claude 2.1.327입니다. | G1 `pass` |
| Codex 하위 생성 | 하위 에이전트 생성이 감지된 rollout은 `delegation_observed`로 실패합니다. | G3 `pass` |
| Codex 경로 | G4가 실패하면 `permission_scope_unverified`로 보류됩니다. | G4 `pass` |
| Gemini 역할 | Implementer와 Tester는 `permission_scope_unverified`로 보류됩니다. 읽기 역할은 계속 지원됩니다. | GG1 `fail` |
| Grok 쓰기 역할 | 디스패치별 샌드박스 프로필과 검증된 `ProfileApplied` 이벤트가 필요합니다. 실측 증거는 macOS의 Grok 1.0.89입니다. 목록에 없는 홈 경로, 세션 파일, 임시 디렉터리는 계속 쓸 수 있습니다. 읽기와 네트워크 접근은 허용됩니다. | GK1 `pass` |
| 주장 | `supportStatus: verified`는 다섯 주장이 모두 `runtime-observed`여야 합니다. 사용자 MCP 설정이 있으면 Codex 권한 증거는 `operator-attested`가 상한입니다. | — |
| 버전 | 라우팅은 CLI 버전을 보고합니다. Configure와 Status는 레지스트리의 지원 범위를 사용하며, Configure는 범위를 벗어난 composite 플랫폼 선택을 막습니다. | — |
| 대상 홈 확인 | Gemini나 Grok 호스트에서 bridge prepare/run/resume은 대상 홈을 확인합니다. 거부되면 `host_sandbox_blocked`, 홈이 없으면 `activation_unverified`로 보류되고, 정리에 실패하면 `residualPaths`를 보고합니다. 확인 범위는 홈 디렉터리 자체입니다. | — |
| 하위 가드 | `ARC_BRIDGE_CHILD`는 라우팅 명령을 막습니다. 셸에서 플랫폼 CLI를 실행하는 것은 `delegation_observed` 감지 범위 밖입니다. | — |

bridge 대상 규칙과 해당 제어 파일은 [Claude](../claude/skill/references/coordination.md#bridge-target-rules) · [Codex](../codex/skill/references/coordination.md#bridge-target-rules) · [Gemini](../gemini/skill/references/coordination.md#bridge-target-rules) · [Grok](../grok/skill/references/coordination.md#bridge-target-rules)을 참고하세요.

### 실행 후 감지 한계

supervisor는 Git에 보이는 경로, HEAD, 브랜치, ref, bridge 대상 규칙에 명시된 제어 파일의 실행 전후 스냅샷을 찍습니다.

| 관찰 | 영향 |
|---|---|
| 위반 감지 | 변경은 그대로 남습니다. `controlFiles.changed`가 영향받은 제어 파일을 나열합니다. |
| 선택된 제어 파일 밖 | Git이 무시하는 경로와 외부 `core.hooksPath` 디렉터리는 놓칩니다. |
| hooks나 info 트리가 1,000개 항목 초과 | 두 스냅샷이 모두 `overflow`를 보고하면 변경이 감지되지 않을 수 있습니다. |
| 실행 전 스냅샷 실패 | 실행이 `execution_failed`로 멈춥니다. |
| 실행 후 스냅샷 실패 | 권한은 미검증으로 남고 비교 판정이 없습니다. |
| `tolerated.refs` | rebase, merge, 수락 전에 `git log`와 `git reflog`를 확인하세요. 비교로는 누가 ref를 바꿨는지 알 수 없습니다. |

디스패치 자신의 `allowedPaths` 밖에서 바뀐 경로가, 같은 worktree에서 실행 기간이 겹친 다른 bridge Implementer나 Tester 디스패치의 `allowedPaths` 안에 있으면, 디스패치를 실패시키는 대신 소유 디스패치 ID와 함께 `tolerated.attributed`에 기록합니다. 이 귀속은 anchor 홈의 `arc-role-dispatch` 디렉터리에 있는 worktree 기록에 의존하며, 그곳에 쓸 수 있는 하위 프로세스는 기록을 위조할 수 있습니다.

### Bridge 도구 접근

Orchestrator는 그 bridge 디스패치를 검증하는 데 필요한 접근만 요청합니다(D-a).

#### 플랫폼 기본값

| 대상 | 읽기 역할 | Implementer | Tester | 증거 |
| --- | --- | --- | --- | --- |
| Claude | Scouter는 `--allowedTools WebFetch,WebSearch`를 사용합니다. Architect, Planner, Reviewer에는 Bash가 없습니다. | scratch와 기본 preset을 쓰는 D2′ 샌드박스. `Edit(./.git/**)`와 샌드박스 `denyWrite`가 Git을 보호합니다. loopback bind 확인됨. | 같은 기준에 역할과 게이트가 허용하는 도메인·서비스 요청을 더합니다. | B12·MI-8(Scouter), MI-4(Git), MI-5(loopback) |
| Codex | 기존 인자 유지. 웹 조회는 `--search`로 동작합니다. | scratch와 기본 preset을 쓰는 `workspace-write`. 실효 네트워크 접근이나 등록된 경로·소켓이 허용되면 권한 프로필이 적용됩니다. | 같은 기준에 역할과 게이트가 허용하는 도메인·서비스 요청을 더합니다. | B12(search), MI-1·MI-3(프로필) |
| Gemini | 기존 읽기 역할 bridge 유지. | 보류. | 보류. | GG1 실패 |
| Grok | 기존 인자 유지. 내장 읽기 전용 모드는 강제를 보장하지 않습니다. | 기존 GK1 디스패치별 샌드박스. `toolAccess` 미측정. | Implementer와 동일. | GK1; B14(도구 접근) |

#### 도구 범주

● 필요, ○ 가끔 필요, – 해당 없음. 필요 여부는 접근 허용 여부와 따로 기록합니다.

| ID | 범주 | 읽기 / Implementer / Tester | 처리 | 증거 |
| --- | --- | --- | --- | --- |
| C1 | 임시 파일 | – / ● / ● | M1 scratch. | SX3·SC0·SC2·MI-C |
| C2 | 패키지·툴체인 캐시 | – / ● / ● | M2 `caches`는 npm, Python, uv를 확인했습니다. Codex·Claude에서 `gradle`, `maven`, `go`, `cargo`, `dotnet`, `bundler`, `deno`, `pnpm`, `poetry`, `uv`는 모두 `conditional`입니다. | B4·AC2·G1–G7·G1b-K·G2r·G9–G11 |
| C3 | 의존성 설치와 원격 fetch | – / ○ / – | M7 호스트 전용. | D-h |
| C4 | 브라우저와 테스트 러너 | – / ○ / ● | M6 CDP. Playwright 호스트 연결은 성공했고 샌드박스 내 실행은 실패했습니다. MI-B는 Chromium 호스트 서비스의 격리를 측정했습니다. Firefox와 WebKit은 측정 범위 밖이었습니다. Cypress는 M7. | SX4·SC3·MI-A(CDP), B10(연결), B11(실행), MI-B(Chromium 격리) |
| C5 | 로컬 TCP 서비스 | – / ○ / ● | M4 `loopback`. | SX1·SC1 |
| C6 | Unix 소켓 | – / ○ / ● | M4는 네트워크가 켜지면 scratch 소켓을 자동 허용. 등록 ID 0개. | SX4·SC3·B5 |
| C7 | Docker, Colima, SSH agent, GPG agent | – / – / ○ | M5 절대 허용 안 함. Docker 소켓 거부 확인. | B5 |
| C8 | 자체 서버 bind | – / ○ / ● | Implementer·Tester bridge 기본 `loopback`, 그 밖은 요청. | B3·MI-1·MI-5 |
| C9 | CLI 인증·설정 읽기 | ○ / ● / ● | 기존 동작 유지. `domains`에서는 M5 읽기 제한. | B6·MI-7·MI-9 |
| C10 | CLI 인증·설정 쓰기 | – / – / – | M5·M7. `~/.codex` 쓰기 차단. | B1 |
| C11 | 언어 서버와 빌드 데몬 | – / ○ / ○ | M2 `daemon-off`. 효과 미측정. | — |
| C12 | 프로세스 조회와 시그널 | – / ○ / ○ | 자기 하위 프로세스에 대한 시그널은 허용. 다른 프로세스 조회는 M7. | B8 |
| C13 | 파일 감시와 EMFILE | – / ○ / ○ | M2 `polling`. 재귀 `fs.watch`는 실패. | B9 |
| C14 | `.git` 쓰기 | – / – / – | M5, Codex 프로필 보호, Git 쓰기는 M7. | R1(프로필), B1·MI-1·MI-3·MI-4 |
| C15 | Keychain, GUI, OS 서비스 | – / – / – | M5. Keychain 작업은 M7. | — |
| C16 | 텔레메트리와 업데이트 확인 | – / ● / ● | M2 `base`에서 비활성화. agent-browser 버전 확인은 차단. | SC3 |
| C17 | 대화형 프롬프트 | – / ○ / ○ | M2 `base`와 요청 가능한 `ci`에서 `GIT_TERMINAL_PROMPT=0`. | — |
| C18 | 오래 실행되는 백그라운드 프로세스 | – / ○ / ● | 디스패치 동안 허용. 종료 상태에서 프로세스 그룹을 종료. | — |
| C19 | 증거 산출물 | – / ○ / ● | M1 `evidence/`에서 산출물 디렉터리로 복사. | B10 |
| C20 | 읽기 역할 웹 조회 | ● / – / – | Claude Scouter 웹 도구 허용. 기존 Codex 동작 유지. | B12·MI-8 |
| C21 | 읽기 역할 도구 실행 | ● / – / – | 기존 역할 도구 범위 적용. | — |

#### 접근 메커니즘

| 메커니즘 | 허용 | 주요 한계 |
| --- | --- | --- |
| M1 scratch | Claude 또는 Codex bridge 쓰기 역할마다 `tmp/`, `cache/`, `sock/`, `evidence/`가 있는 0700 scratch. 임시 파일은 `ARC_SCRATCH_DIR`, 보관할 파일은 `ARC_EVIDENCE_DIR`를 사용합니다. | Claude는 현재 사용자 소유의 `/private/tmp/claude-<uid>/arc-bridge-<id8>`, Codex는 `/private/tmp/arc-bridge-<id8>`을 사용합니다. 종료 시 일반 파일과 디렉터리만 산출물의 `evidence/`로 복사합니다(총 64 MiB, 파일당 16 MiB, 256개 항목, 깊이 8). 초과분은 `truncated`로 기록합니다. 정리와 복구는 scratch와 hostDir의 소유자와 dev/ino를 확인하고, 역할 쓰기 범위 밖으로 `rename`한 뒤 다시 확인하고 재귀 삭제합니다. 먼저 세그먼트 산출물 아래에 격리하고, 볼륨이 달라 `EXDEV`가 나면 anchor 홈의 `arc-role-dispatch/`를 사용합니다. 두 위치 모두 이동에 실패하면 파일은 그대로 남습니다. 이동 후 확인이나 삭제에 실패하면 파일은 `.cleanup-*` 아래 격리 상태로 남고, 재시도해도 경고가 유지됩니다. |
| M2 env preset | `base`는 임시·캐시·소켓 경로, `ARC_*` 변수 세 개, 프롬프트·텔레메트리·업데이트 설정을 전달합니다. `caches`는 npm, Python, uv, Yarn, pip, Poetry, Go build, Homebrew 캐시를 scratch로 돌립니다. | 둘 다 지원되는 쓰기 역할에 자동 적용됩니다. 비대화형 실행에는 `ci`, Nx·Gradle 데몬 중지에는 `daemon-off`, 지원하는 도구에는 `polling`을 요청하세요. Claude는 설정 `env`, Codex는 `shell_environment_policy.set`을 사용합니다. 툴체인 preset은 호스트 캐시를 읽어 재사용하고 필요한 캐시·래퍼 쓰기를 scratch로 돌립니다. `gradle`은 `daemon-off`와 함께 요청할 수 있으며 `--no-daemon`을 써도 `loopback`이 필요합니다. 아래 게이트 표에서 실행 조건을 확인하세요. B4에서 측정하지 않은 `caches` 항목은 호스트 전용으로 검증합니다. bridge Implementer·Tester 기본값에는 marker로 찾은 툴체인 preset 중 게이트와 preflight를 통과한 것이 자동으로 들어가고, `dotnet`은 빠집니다(명시 요청 가능). |
| M3 등록 경로 | Claude `sandbox.filesystem.allowWrite` 또는 Codex 프로필 `"write"`로 기존 디렉터리에 쓰기 접근. | `paths`는 등록된 ID만 받습니다(등록 0개). 경로는 `TOOL_HOST_PATHS` 루트의 엄격한 하위 디렉터리이며 절대 realpath여야 합니다. 루트 자체, 심볼릭 링크, 사용자 홈이나 그 상위 경로, CLI 홈과 겹치는 경로, `FORBIDDEN.write`나 `FORBIDDEN.readWhenExternal`과 어느 방향으로든 겹치는 경로는 거부합니다. 루트 바로 아래의 `init.d`, `bin`, `wrapper`, `*.properties`, `config*`, `settings*`, `credentials*`와 그 하위 경로도 거부합니다. ID 추가에는 해당 툴체인 측정과 별도 사용자 승인이 필요합니다(U2, B13). |
| M4 네트워크와 Unix 소켓 | 서비스 요청에서 `network`가 `null`이면 `loopback`으로 적용됩니다. 실효 값이 `null`이 아니면 scratch `sock/`을 허용합니다. Claude는 샌드박스 `allowedDomains`, `allowLocalBinding`, `allowUnixSockets`를, Codex는 네트워크나 등록 경로·소켓에 `arc_bridge`를 사용합니다. | 추가 소켓은 등록 ID가 필요합니다(등록 0개). 새 Codex 실행과 resume은 `default_permissions`를 전달하고, 네트워크에는 `features.network_proxy`를 추가합니다(MI-1). 프로필은 worktree의 절대 `.git`과 `.codex` 경로를 읽기 전용으로 표시합니다(MI-1·MI-3). 사용자나 worktree 설정에 기존 `permissions.arc_bridge`가 있으면 병합 위험 때문에 요청을 보류합니다(MI-2). |
| M5 절대 허용 안 함 | 민감한 쓰기와 소켓을 차단합니다. `domains`에서는 인증·설정 경로 10개와 CLI 홈의 읽기를 막고, 자격 증명 패턴과 일치하는 env 변수를 비웁니다. | `FORBIDDEN`은 worktree `.git`과 `.codex`, 각 플랫폼 CLI 홈, `~/.ssh`, `~/.aws`, `~/.config/gh`, `~/.config/gcloud`, `~/.npmrc`, `~/.netrc`, `~/.docker`, `~/.kube`, `~/.gnupg`, `~/.gitconfig`, 셸 시작 파일(`~/.zshrc`, `~/.zprofile`, `~/.zshenv`, `~/.bashrc`, `~/.bash_profile`, `~/.profile`), `~/Library/LaunchAgents`, `~/Library/Keychains`에 대한 쓰기를 포함합니다. 금지 소켓은 `/var/run/docker.sock`, `~/.docker`, `~/.colima`, `$SSH_AUTH_SOCK`의 대상, `~/.gnupg`입니다. scratch, 등록 경로·소켓, 호스트 서비스 디렉터리와의 겹침을 확인합니다. Claude는 샌드박스 `denyRead`, `Read` deny 규칙, 빈 env 값을, Codex는 파일 시스템 `"none"`과 env `exclude`를 사용합니다. |
| M6 호스트 서비스 | Tester는 `ARC_HOST_SERVICES_FILE`의 `services.json`에서 ID로 서비스 엔드포인트를 읽습니다. CDP는 격리된 프로필과 임시 사용자 데이터 디렉터리로 Chrome을 실행합니다. | scratch 생성 후, CLI 실행 전에 시작합니다. 모든 종료 경로에서 중지하고 정리합니다. 서비스는 저장소 코드나 worktree `node_modules`를 실행하지 않습니다. Chromium 서비스는 서비스 디렉터리에 작성한 런처를 `sandbox-exec` 안에서 실행합니다. 런처는 호스트 전역 `playwright` 패키지를 로드해 `chromium.launchServer`를 호출하고 `{"wsEndpoint","version"}`을 한 줄로 출력합니다. Playwright 서버 버전은 측정된 major.minor와 같아야 하며, 다르면 preflight에서 요청을 보류합니다. 클라이언트도 같은 major.minor를 사용해야 하며, 다르면 연결에 실패합니다. D-f는 허용 경로의 홈 아래 상위 디렉터리에서 메타데이터 읽기만 허용합니다. Firefox와 WebKit은 계속 보류됩니다. 시작 실패는 `execution_failed`, 정리 실패는 경고로 기록합니다. MI-B는 macOS에서 Playwright 1.65.2와 Chromium 헤드리스 셸 1255로 Chromium 서비스의 격리를 측정했습니다(2026-12-03). |
| M7 호스트 전용 | Orchestrator가 기존 권한 안에서 호스트 확인을 실행합니다. | 호스트 전용 범위는 다른 프로세스 조회(예: `ps`, `pgrep`), Docker, 실제 CLI 인증·설정 쓰기, 의존성 설치와 원격 fetch, Git 쓰기, Cypress, keychain 작업입니다. 막힌 bridge 역할은 막힌 확인과 미검증 범위와 함께 "environment limit (host only)"를 보고합니다. |

#### 접근 평가 방법

![저장소 쓰기, 제한, 환경 우회를 검토한 뒤 가장 좁은 경로·네트워크·서비스·호스트 옵션을 선택](images/tool-access.svg)

새 도구는 순서대로 검토하세요. 저장소 쓰기, 절대 허용 안 함 목록, 환경 우회부터 봅니다. 그다음 등록 경로, 가장 좁은 네트워크 범위, 저장소 코드를 실행하지 않는 호스트 서비스, 마지막으로 호스트 전용 확인을 고려합니다.

#### 요청 계약

선택적 `prepare-dispatch` 키 `toolAccess`를 쓸 때는 아래 키 여섯 개를 모두 전달합니다. 배열은 고유한 문자열만 받으며, 저장할 때 이름 순으로 정규화됩니다. 형식이나 역할 표 위반은 `invalid_request`입니다. 새 lease는 v4를 사용합니다. 네이티브 경로에 유효한 요청을 전달하면 `permission_scope_unverified`로 보류됩니다.

```json
{"network": "loopback", "domains": [], "unixSockets": [], "paths": [], "services": [], "envPresets": []}
```

| 키 | 읽기 역할 | Implementer | Tester |
|---|---|---|---|
| `toolAccess` | `invalid_request` | 선택 | 선택 |
| `network` | — | `null`, `"loopback"` | `null`, `"loopback"`, `"domains"`, `"full"` |
| `domains` | — | `[]` | `"domains"`이면 1–16개, 아니면 `[]` |
| `unixSockets` | — | 등록 ID(현재 0개) | 등록 ID(현재 0개) |
| `paths` | — | 등록 ID(현재 0개) | 등록 ID(현재 0개) |
| `services` | — | `[]` | `browser-cdp`, `browser-playwright-chromium`, `browser-playwright-firefox`, `browser-playwright-webkit` |
| `envPresets` | — | `bundler`, `cargo`, `ci`, `daemon-off`, `deno`, `dotnet`, `go`, `gradle`, `maven`, `pnpm`, `poetry`, `polling`, `uv` | `bundler`, `cargo`, `ci`, `daemon-off`, `deno`, `dotnet`, `go`, `gradle`, `maven`, `pnpm`, `poetry`, `polling`, `uv` |

도메인은 점이 하나 이상 있는 소문자 ASCII 이름이어야 합니다. 전체 길이는 최대 253자, 각 라벨은 최대 63자이며, 최상위 라벨은 2–63자의 영문자 또는 유효한 `xn--` 이름입니다. 와일드카드, IP 리터럴, `localhost`와 그 하위 도메인, `.local`·`.internal`·`.home.arpa`로 끝나는 이름, 스킴, 포트, 경로, 끝의 점, 대문자, 공백은 거부됩니다.

형식이 유효한 요청이라도 해당하는 모든 게이트가 `pass` 또는 `conditional`일 때만 허용됩니다. `held`, `unmeasured`, 필수 사전 확인 실패는 `permission_scope_unverified`입니다. 조건부 허용의 범위는 결과의 `toolAccess.conditions`에 기록됩니다. 현재 게이트는 `network.full`과 Playwright Firefox·WebKit 서비스를 보류합니다.

Implementer는 `prepare-dispatch`에 `planRef`를 전달해야 합니다. `Planned` 또는 `Architectural`에는 `{depth, approvalRef, documents}`를 쓰고, 문서마다 `kind`, worktree 상대 `path`, 커밋된 승인본 내용의 해시인 `approvedSha256`을 적습니다. `Planned` 문서는 `design`과 `plan`, `Architectural` 문서는 `spec`과 `plan`입니다. 승인된 pending revision이 있으면 `pendingSha256`을 추가합니다. `Direct`, `Small`, `Scoped`, `Spike`에는 `{depth, omissionReason}`을 씁니다. Tester는 `mode`로 `task`, `final`, `baseline` 중 하나를 전달해야 합니다. Planned 또는 Architectural 워크플로의 Reviewer는 마지막 Implementer가 끝난 뒤 만들어진 final 모드 Tester가 완료될 때까지 hold됩니다. 단, final 리뷰의 correction loop 중에 배정하는 Reviewer는 예외입니다. 필수 키를 빠뜨리거나 두 키 중 하나를 지정된 역할 이외에 전달하면 `invalid_request`입니다. 업그레이드 시 이미 진행 중인 워크플로에서도 다음 Implementer 또는 Tester 배정부터 이 입력이 필요합니다.

`prepare-dispatch`와 `resume`은 워크플로 전체의 비종료 native 및 bridge 배정을 합산합니다. 집계 전에 시작 기록이 없고 `updatedAt`이 24시간 이상 지난 `reserved` lease를 자동으로 취소하고, 취소 결과를 `autoCancelled`에 표시합니다. 기존 v1–v3 lease는 계속 읽을 수 있으며 정리할 때 원래 버전을 유지합니다.

#### 툴체인 preset 기본값과 제안

bridge Implementer 또는 Tester 배정에 `toolAccess`가 없으면 `prepare-dispatch`는 loopback과 함께 marker를 찾았고 플랫폼 게이트가 `pass` 또는 `conditional`이며 preflight를 통과한 preset을 부여합니다. `dotnet`은 기본 부여에서 제외됩니다. 포함된 preset은 `toolAccessDefault.access.envPresets`에 표시됩니다. `dotnet` 제외 규칙이나 preflight 실패로 빠진 marker preset은 `toolAccessSuggestion.missingEnvPresets`에, 게이트가 `held` 또는 `unmeasured`인 preset은 `unavailable`에 표시됩니다. 이 출력에는 preflight 실패 이유가 표시되지 않습니다. 제안된 `toolAccess`를 명시적으로 요청하면 `permission_scope_unverified`로 보류되며 그 이유가 표시됩니다. `GOFLAGS=-mod=readonly`나 `UV_FROZEN`으로 의존성 변경이 막히는 경우처럼 preset이 작업에 필요한 조작을 막으면 `envPresets: []`를 지정한 loopback 등 명시적 `toolAccess`를 요청하세요. 의존성 설치는 호스트에서만 수행합니다.

`prepare-dispatch`는 bridge Implementer 또는 Tester 배정을 허용할 때 worktree 루트와 현재 작업 디렉터리의 바로 아래 파일 이름을 확인합니다. `gradlew`, `pom.xml`, `go.mod`, `Cargo.toml`, `*.csproj`, `Gemfile`, `deno.json`, `pnpm-lock.yaml`, `poetry.lock`, `uv.lock` 같은 이름이 있는 경우, 기존 부여에 없는 preset 중 게이트가 `pass` 또는 `conditional`인 항목을 `toolAccessSuggestion.missingEnvPresets`에, 나머지를 게이트 값과 함께 `unavailable`에 담습니다. 추가할 수 있는 preset이 없으면 제안의 `toolAccess` 값은 `null`입니다.

제안은 참고용입니다. 채택하려면 `toolAccessSuggestion.toolAccess`가 `null`이 아닐 때 전체 객체를 새 `prepare-dispatch`에 명시 `toolAccess`로 전달하세요. 명시 요청은 기본 부여를 대체합니다. `gradle` 또는 `dotnet`을 추가할 때 기존 `network`가 `null`이면 제안에 `loopback`이 포함됩니다. 실제 실행 조건은 부여 결과의 `toolAccess.conditions`를 따릅니다.

선택 호스트 캐시를 사용하는 preset은 환경 변수로 지정한 경로를 먼저 확인하고, 그다음 아래의 플랫폼 기본 경로를 사용합니다. 경로가 없으면 scratch 연결을 건너뜁니다. 경로가 있지만 호스트 경로 검사에 실패하면 `permission_scope_unverified`로 배정을 보류합니다. 이 경로는 `toolAccess.paths`의 등록 ID로 사용할 수 없습니다.

| 호스트 경로 ID | 우선 환경 변수 | 기본 경로 |
|---|---|---|
| `corepack` | `COREPACK_HOME` | `~/.cache/node/corepack` |
| `poetry-venvs` | `POETRY_VIRTUALENVS_PATH` | macOS `~/Library/Caches/pypoetry/virtualenvs`, Linux `~/.cache/pypoetry/virtualenvs` |
| `deno` | `DENO_DIR` | macOS `~/Library/Caches/deno`, Linux `~/.cache/deno` |

캐시 측정 범위는 “measured on macOS only”입니다. 표의 Linux 기본 경로는 미측정입니다.

ARC는 해석된 `GRADLE_USER_HOME`과 `CARGO_HOME` 아래의 설정도 보호합니다. Gradle의 `gradle.properties`, `init.d`, `init.gradle`, `init.gradle.kts`와 Cargo의 `credentials.toml`, `credentials`, `config.toml`, `bin`에 대한 쓰기를 차단합니다. `domains`에서는 Gradle의 `gradle.properties`와 Cargo 자격 증명 파일 두 개의 외부 읽기도 차단합니다.

Docker 기반 테스트 등 호스트 전용 검사는 Orchestrator가 기존 권한 범위에서 호스트에서 수행합니다.

#### 사용자 수준 CLI 권한 (U4)

Bridge Implementer와 Tester의 권한은 ARC가 부여한 `toolAccess` 범위를 따릅니다. Codex의 `workspace-write` sandbox mode는 일반 실행과 `exec resume`에 `-c sandbox_workspace_write.writable_roots=[]`와 `-c sandbox_workspace_write.network_access=false`를 전달해 사용자 `writable_roots`와 `network_access`를 무효화합니다. Profile mode는 이 두 키를 무시합니다. G8-codex에서 worktree와 scratch 쓰기는 허용되고, 사용자 설정에 추가한 `~/.gradle` 쓰기와 외부 DNS는 거부됨을 확인했습니다.

Claude·Grok·Gemini의 사용자 sandbox 설정으로 추가한 권한은 인정하지 않습니다. G8에서 사용자 설정의 권한 확장 효과는 미측정이었습니다. 다음 G8 키가 실제로 있으면 `prepare-dispatch`는 bridge 쓰기 역할 배정을 `permission_scope_unverified`로 보류합니다.

- Claude 사용자 `settings.json` (`~/.claude` 또는 CLI 홈)의 `sandbox.enabled: false`, `sandbox.filesystem.allowWrite`, `sandbox.network` 아래의 모든 키, `sandbox.excludedCommands`, `sandbox.allowUnsandboxedCommands: true`
- Grok 사용자 설정에서 첫 경로 세그먼트가 `sandbox*`이고 `isGrokSecurityPath`에 해당하는 키
- Gemini 사용자 `~/.gemini/settings.json`의 `sandbox` 키 또는 환경에 설정된 `SEATBELT_PROFILE`이나 `GEMINI_SANDBOX`

#### 업그레이드 후 배정 정리

같은 anchor home을 공유하는 모든 참여 플랫폼에 동일한 ARC 릴리스를 설치하세요. v0.6.6까지의 런타임은 v4 lease를 읽을 수 없어 `prepare-dispatch`와 `resume`이 `activation_unverified`로 보류될 수 있고, 구버전 TUI 강제 종료도 실패할 수 있습니다.

자동 정리 후에도 한도를 초과하면 `blockingDispatches`에서 `cleanupEligible`로 표시된 항목을 사용자에게 보여 줍니다. 다른 세션에서 여전히 실행 중인 배정이 있는지 포함해 어떤 항목을 정리할 수 있는지 사용자에게 확인합니다. 선택한 항목의 정리에 대해 명시적 사용자 승인을 받은 뒤 `node "$ARC_RUNTIME_ENTRY" cleanup-dispatches --cwd <worktree> --input -`를 실행합니다. 입력에는 `hostPlatform`, `executionEnvironment`, 승인 근거를 담은 `approvalRef`, 그리고 관찰한 `dispatchId`, `state`, `updatedAt`을 갖춘 서로 다른 항목 1–20개를 `dispatches`로 전달합니다. 정리는 workflow를 가리지 않으므로 `--workflow`는 선택입니다. 관찰값이 일치하는 비종료 native lease와 `reserved` bridge lease를 취소하고 `cleaned`와 `skipped`를 반환합니다. 시작된 bridge는 해당 배정의 워크플로에서 `cancel`을 사용하거나, 대상에 해당하면 ARC TUI 강제 종료로 처리합니다.

#### 게이트와 측정 근거

값은 `TOOL_ACCESS_GATES`를 따릅니다. Gemini의 공통 근거는 GG1이고, Grok의 공통 근거는 B14입니다(2026-11-24에 402가 계속되어 T6는 건너뜀). `—`는 그 플랫폼에 정의된 게이트가 없다는 뜻입니다.

| 메커니즘 | Claude | Codex | Gemini | Grok | 측정 ID와 조건 |
|---|---|---|---|---|---|
| `scratch` | pass | pass | held | unmeasured | SX3·SC0·SC2·MI-C |
| `env.base` | pass | pass | held | unmeasured | SX3·SC2 |
| `env.caches` | pass | pass | held | unmeasured | SX3·SC2·B4 |
| `env.ci` | pass | pass | held | unmeasured | SX3·SC2. env 전달 확인 |
| `env.daemon-off` | pass | pass | held | unmeasured | SX3·SC2. env 전달 확인 |
| `env.polling` | pass | pass | held | unmeasured | SX3·SC2. B9에서 감시 한계 확인 |
| `env.gradle` | conditional | conditional | held | unmeasured | AC2·G1·G1b·G1c·G1b-K. `host caches must be pre-warmed (extracted wrapper distribution with its .ok marker, dependencies in the host Gradle caches); run with --offline; host gradle.properties, init.d and init scripts are not applied; Gradle needs network loopback, also with --no-daemon (G1c); scratch gradle.properties sets org.gradle.vfs.watch=false and kotlin.compiler.execution.strategy=in-process (vfs.watch=false suppresses the FSEvents watcher warning; Kotlin JVM plugin builds measured, G1b-K)` |
| `env.maven` | conditional | conditional | held | unmeasured | G2r. `host caches must be pre-warmed (dependencies and plugins in the host ~/.m2/repository; wrapper distributions extracted under ~/.m2/wrapper/dists in bin or only-script layout); Maven 3.9+ (maven.repo.local.tail); run with -o; host settings.xml, settings-security.xml and .mavenrc are not applied` |
| `env.go` | conditional | conditional | held | unmeasured | G3. `all modules must already be in the host module cache with a complete go.sum; GOPROXY=off, -mod=readonly and GOTOOLCHAIN=local are set` |
| `env.cargo` | conditional | conditional | held | unmeasured | G4. `crates must already be cached in the host registry; run with --offline; host Cargo config.toml and credentials are not applied` |
| `env.dotnet` | conditional | conditional | held | unmeasured | G5. `packages must already be restored on the host; run with --no-restore; host NuGet.Config is not applied; needs network loopback (the vstest runner talks to the test host over loopback)` 기본값 자동 포함 제외(2026-12-13), 명시 요청 가능. |
| `env.bundler` | conditional | conditional | held | unmeasured | G6. `gems must already be installed on the host (bundle install is host-only)` |
| `env.deno` | conditional | conditional | held | unmeasured | G7a. `dependencies must already be cached in the host DENO_DIR or vendored; run with --cached-only; measured on macOS only` |
| `env.pnpm` | conditional | conditional | held | unmeasured | G9. `node_modules must already be installed on the host (pnpm install is host-only); corepack runs offline from the host corepack cache; host pnpm rc is not applied` |
| `env.poetry` | conditional | conditional | held | unmeasured | G10. `the project virtualenv must already exist on the host (poetry install is host-only), as in-project .venv or in the default host virtualenvs directory created from the same project path; host poetry config is not read; keyring is disabled; measured on macOS only` |
| `env.uv` | conditional | conditional | held | unmeasured | G11. `the project environment must already be synced on the host (uv sync is host-only); offline and frozen` |
| `codexProfile` | — | conditional | — | — | B1·MI-1·MI-3. worktree의 `.git`과 `.codex`에 대한 읽기 전용 항목 필요 |
| `network.loopback` | pass | pass | held | unmeasured | SX1·SC1·B3·MI-1·MI-5 |
| `unixSockets.scratch` | pass | pass | held | unmeasured | SX4·SC3·B5·MI-1 |
| `unixSockets.registered` | pass | pass | held | unmeasured | B5. 등록 ID 0개 |
| `paths` | pass | pass | held | unmeasured | B13. 등록 ID 0개 |
| `network.domains` | conditional | conditional | held | unmeasured | B2·B6·B7·MI-6·MI-7·MI-9. 프록시를 무시하는 도구는 실패; Claude Read 도구와 디렉터리 읽기 제한, Codex 외부 읽기 제한 확인 |
| `network.full` | held | held | held | unmeasured | SX1·D-d. 도메인을 좁힐 수 있는 Claude와 Codex에서 보류 |
| `service.browser-cdp` | conditional | conditional | held | unmeasured | SX4·SC3·SX7·MI-A·R-1. 홈과 `~/Library` 읽기 거부. `/etc` 같은 홈 밖 파일은 `file://`로 접근 가능. 동시에 실행 중인 다른 loopback 디스패치가 인증 없는 CDP 포트에 연결할 수 있음 |
| `service.browser-playwright-chromium` | conditional | conditional | held | unmeasured | B10·B11·MI-B. Chromium 번들과 전역 Playwright 패키지 디렉터리, Node 실행 파일을 제외한 홈과 `~/Library` 읽기는 거부됩니다(MI-B). D-f는 허용 경로의 홈 아래 상위 디렉터리에서 메타데이터 읽기만 허용합니다. `/etc` 같은 홈 밖 파일은 `file://`로 읽을 수 있습니다. 브라우저는 호스트의 모든 loopback 포트에 연결할 수 있습니다. `wsEndpoint`에는 GUID 경로가 있고 인증은 없습니다. Playwright 서버 버전은 측정된 major.minor와 같아야 하며, 다르면 preflight에서 요청을 보류합니다. 클라이언트도 같은 major.minor를 사용해야 하며, 다르면 연결에 실패합니다. native Tester의 `toolAccess`에는 `services`만 채우고 `start-host-service`를 사용합니다. 브라우저 프로세스만 격리됩니다. |
| `service.browser-playwright-firefox` | held | held | held | unmeasured | MI-B는 Chromium 전용 범위여서 미측정 |
| `service.browser-playwright-webkit` | held | held | held | unmeasured | MI-B는 Chromium 전용 범위여서 미측정 |

#### 운영 한계와 발견 사항

- **Loopback**은 포트 단위로 제한할 수 없습니다. 데이터베이스처럼 같은 호스트의 다른 로컬 서비스에도 닿을 수 있고, Implementer가 로컬 서비스에 쓰기 요청을 보낼 수 있습니다. Codex 프록시를 무시하는 도구는 대상이 `domains` 허용 목록에 있어도 실패합니다(B2의 npm). 도메인 형식 확인으로는 이름이 사설 IP로 해석되는 DNS 리바인딩을 감지할 수 없습니다.
- **Claude env** — `domains`에서 비워지는 변수는 제거되지 않고 `""`로 설정됩니다. MI-6에서 CLI 인증은 유지되었지만, 자격 증명이 그 env 변수에 의존하는 환경에서는 인증이 실패할 수 있습니다. Claude Bash는 `TMPDIR`을 자기 경로로 설정할 수 있으므로 증거에는 `ARC_EVIDENCE_DIR`을 사용하세요.
- **Codex 설정** — 사용자나 worktree의 `config.toml`에 주석이 아닌 `permissions`와 `arc_bridge`가 함께 나오면 프로필 모드 요청은 `permission_scope_unverified`로 보류됩니다. `domains` 요청은 `shell_environment_policy`와 `exclude`가 함께 나와도 보류됩니다. R-6에서 CLI `exclude` 인자가 기존 목록을 대체함을 확인했습니다. 토큰이 다른 섹션이나 문자열에 있어도 보류될 수 있습니다. 시스템·관리 설정 계층은 확인하지 않습니다(미측정).
- **실행 후 변경 감지**는 worktree와 선택된 제어 파일을 비교합니다. 그 범위를 벗어난 저장소 밖 쓰기는 감지할 수 없습니다. G5 `wide`는 Codex `workspace-write`가 실행 후 감지 범위 밖인 worktree 너머까지 닿을 수 있음을 기록합니다.
- **증거 무결성** — 동시에 실행되는 쓰기 디스패치가 이 디스패치의 `evidence/`와 hostDir에 쓸 수 있습니다. 역할이 제공한 증거에는 무결성 보장이 없습니다.
- **파일 감시** — Node의 재귀 `fs.watch`는 `EMFILE`로 실패했습니다(B9). `polling` preset은 Node 직접 호출에는 영향을 주지 않습니다. 프로세스 조회는 M7과 C12(B8)를 참고하세요.
- **Chrome CDP** — MI-A에서 로컬 페이지와 스크린샷을 확인했고, 홈과 `~/Library`의 파일 읽기는 거부되었습니다. `file:///etc/hosts`는 읽을 수 있었습니다. 샌드박스는 외부 네트워크 트래픽을 localhost로 제한합니다. 실제 Chrome에서 R-1과 N1은 기본 컨텍스트와 프록시 설정을 바꾼 컨텍스트 모두에서 외부 연결이 차단됨을 확인했습니다. N1은 같은 규칙의 `sandbox-exec` 아래에서 더미 소켓과 `getaddrinfo`로 Unix 소켓 연결과 DNS 거부를 측정했으며, Chrome 자체의 DNS 질의는 관찰하지 않았습니다. Docker 같은 호스트 소켓 접근은 금지됩니다. WebRTC 경로는 따로 측정해야 합니다. 동시에 실행 중인 다른 loopback 디스패치가 인증 없는 CDP 포트에 연결할 수 있습니다. `--use-mock-keychain`은 keychain 접근 시 멈춤을 피합니다.
- **Playwright Chromium** — macOS(Apple Silicon) 전용 서비스입니다. `/etc/hosts` 같은 홈 밖 파일은 `file://`로 읽을 수 있습니다. 브라우저는 호스트의 모든 loopback 포트에 연결할 수 있습니다. `wsEndpoint`에는 GUID 경로가 있고 인증은 없습니다. Playwright 서버 버전은 측정된 major.minor와 같아야 하며, 다르면 preflight에서 요청을 보류합니다. 클라이언트도 같은 major.minor를 사용해야 하며, 다르면 연결에 실패합니다. D-f는 허용 경로의 홈 아래 상위 디렉터리에서 메타데이터 읽기만 허용합니다.
- **AC9 구성 요소 실측 확인** — Claude와 Codex Tester가 `services.json` 엔드포인트, CDP `/json/version`, localhost 페이지와 스크린샷, 외부 연결 차단, `~/.gitconfig` 읽기 차단을 확인했습니다. 하네스는 scratch와 호스트 디렉터리 정리를 직접 호출했고, Claude에는 `ARC_*`도 프로세스 env로 전달했습니다. 전체 supervisor 디스패치의 실측 확인은 사용자 결정에 따라 merge와 설치 이후에 진행합니다.
- **Playwright Chromium AC9 실측 확인** — 전체 supervisor 디스패치는 PR #98 기록상 Codex 대상에서 통과했습니다. Claude 대상은 미검증입니다. Claude 호스트에서는 Claude Tester가 native로 실행되므로 Tester를 Claude로 지정한 다른 호스트 세션에서 확인해야 합니다.
- **읽기 역할 보고와 범위** — Bash가 없는 Claude 역할은 셸에 의존하는 확인을 미검증으로 보고합니다. Grok 읽기 역할은 역할 지침과 실행 후 변경 감지에 의존합니다.

**native Playwright Chromium**

1. `toolAccess.services`는 `["browser-playwright-chromium"]`, `toolAccess.network`는 `null`, `domains`, `unixSockets`, `paths`, `envPresets`는 각각 `[]`로 지정한 뒤 `prepare-dispatch`를 실행합니다.
2. `allow`를 받으면 stdin으로 `hostPlatform`, `executionEnvironment`, `dispatchId`를 전달해 `start-host-service`를 호출합니다. 서비스 시작을 시도한 뒤 같은 디스패치로 호출하면 `deny`가 반환됩니다. 시작 시도 전의 `hold`는 원인을 해결한 뒤 재호출할 수 있습니다. 실패한 디스패치는 `cancel` 또는 `observe` `failed`로 닫고 새로 준비합니다.
3. native Tester를 생성하고 brief에 `servicesFile`, `client`, `evidenceDir`, 확인할 localhost URL을 넣습니다.
4. `dispatchId`와 `nativeAgentId`를 전달해 `observe` `started`를 기록합니다.
5. 서비스 항목에서 `wsEndpoint`를 읽습니다. `createRequire(client.packageJson)(client.name)`으로 클라이언트를 불러와 `chromium.connect(wsEndpoint)`로 연결합니다. URL을 방문하고 `evidenceDir`에 증거를 저장합니다.
6. `dispatchId`를 전달해 terminal `observe` 이벤트(`completed`, `failed`, `cancelled`)를 기록합니다. 이 호출은 서비스를 종료하고 `toolAccess`로 정리 결과와 증거 정보를 반환합니다.

**Playwright Chromium 설치**

1. `npm install --global playwright@1.65.2`로 Playwright를 전역에 설치합니다.
2. `npx playwright install chromium`으로 Chromium 번들을 설치합니다.

**서비스 preflight 보류**

preflight가 `permission_scope_unverified`를 반환하면 `toolAccess.unavailable`에서 `problem`을 확인합니다.

| `problem` | 조건 |
|---|---|
| `playwright_missing` | preflight가 전역 Playwright 설치본을 찾지 못했습니다. |
| `playwright_version_mismatch` | 설치된 Playwright의 major.minor가 측정한 버전과 다릅니다. |
| `sandbox_exec_missing` | `SANDBOX_EXEC`를 실행할 수 없습니다. |
| `user_home_unverified` | `userHome`이 절대 경로가 아닙니다. |
| `browser_missing` | Chromium 실행 파일 또는 CDP의 `CHROME_EXECUTABLE`을 실행할 수 없습니다. |
| `service_unmeasured` | Firefox나 WebKit처럼 요청한 서비스가 측정 범위 밖입니다. |

**Codex 호스트 승인**

Codex 호스트에서는 Orchestrator가 `start-host-service`를 포함한 런타임 명령마다 승격 승인을 받습니다. 호스트 샌드박스가 브라우저 접근을 막으면 Tester는 브라우저 명령마다 승격 승인을 요청합니다. Tester가 승인을 요청할 수 없거나 승인이 거부되면 “environment constraint (host only)”로 보고하고 막힌 검사와 미검증 범위를 기록합니다. Orchestrator는 기존 권한 범위에서 호스트 검증을 수행합니다.

**실측 확인**

1. 사용자에게 각각 별도 승인을 받은 뒤 설치본을 검증할 빌드로 갱신하고 Configure를 적용합니다. 프로필이 바뀌었으면 새 세션을 사용합니다. 진행 중인 워크플로는 `version-transition`을 따릅니다.
2. 각 호스트에서 전역 `playwright@1.65.x`와 Chromium 번들을 확인합니다. Codex 호스트가 별도 머신이면 그 호스트에서도 확인합니다.
3. ②는 `arc_tester`를 `codex`로 지정해서, ①과 ③은 `claude`로 지정해서 실행합니다. Configure 변경은 사용자 승인을 받고 활성 bridge 디스패치가 없을 때만 합니다. 변경 뒤 새 revision으로 `routing-status`를 다시 실행하고 native 프로필 revision tag가 다르면 새 세션을 엽니다. 실측을 마치면 원래 구성으로 되돌릴지 사용자에게 확인합니다.

| 사례 | 절차 |
|---|---|
| ① Claude 호스트, native Tester | Orchestrator가 `toolAccess`에 services만 넣어 `prepare-dispatch`를 실행하고 `start-host-service`를 호출합니다. brief에 `servicesFile`, `client`, `evidenceDir`, localhost URL을 넣어 native Tester를 생성한 뒤 `observe` `started`를 기록합니다. Tester는 연결하고 URL을 방문한 뒤 스크린샷을 저장합니다. Orchestrator는 `observe` `completed`를 기록합니다. |
| ② Codex 호스트, native Tester | 사용자의 Codex 세션에서 native 절차를 따릅니다. 런타임 명령마다 승격 승인을 받습니다. Tester가 브라우저 명령마다 승인을 요청할 수 있었는지 기록합니다. Tester가 요청할 수 없었다면 host-only 보고와 Orchestrator의 호스트 검증 기록을 남깁니다. |
| ③ Codex 호스트, Claude bridge Tester | 사용자의 Codex 세션에서 승격 승인을 받아 `toolAccess`에 services를 넣어 `prepare-dispatch`를 실행합니다. 각각의 승격 승인을 받아 `run-dispatch`와 `observe`를 실행합니다. prepare가 `hold`를 반환하면 `toolAccess.unavailable`을 기록합니다. 승인된 실측 절차의 원인 후보 4와 5 중 어느 쪽이 재현됐는지, 또는 둘 다 재현되지 않았는지 기록합니다. |

각 사례에서 증거를 한 차례씩 수집합니다.

- `dispatchId`, 호스트와 대상의 CLI 버전, Playwright 버전을 기록합니다.
- localhost 페이지 스크린샷을 최소 1개 저장합니다. native는 기록 디렉터리 아래 `evidence/`, bridge는 세그먼트 디렉터리 아래 `evidence/`에 저장합니다.
- 서비스가 `cleanup: 'ok'`를 보고했고 scratch와 hostDir가 삭제됐는지 확인합니다.
- 정리 후 호스트에서 `chrome-headless-shell`과 launcher 잔여 프로세스가 모두 0개인지 확인합니다.

**호스트 서비스 복구**

| 단계 또는 조건 | 동작 |
|---|---|
| `cancel`, 또는 `observe`가 `unknown`으로 전환 | 디스패치와 세그먼트에 묶인 기록을 확인합니다. 시그널을 보내기 전에 같은 프로세스 목록을 다시 확인해 supervisor가 없어졌는지 확인합니다. |
| 서비스 그룹을 기다리는 중 `EPERM` | 종료 확인 기한까지 기다립니다. |
| 증거 복사 | 먼저 격리 잔여물을 확인합니다. `evidence/`가 있으면 별도의 `evidence-recovery-*`로 복사합니다. 재시도 시 복구 사본과 현재 증거를 비교합니다. |
| 역할 CLI 그룹이 남아 있거나, 격리 잔여물이 있거나, 복사·비교를 끝낼 수 없음 | scratch와 hostDir 삭제를 보류하고 `hostServiceRecovery: "warning"`을 반환합니다. |
| 서비스는 준비되었지만 시작 복구 기록을 쓰지 못함 | 정상 실행과 종료 정리를 계속합니다. 결과의 `toolAccess.hostServiceRecovery`에 `"warning"`을 기록합니다. |

### 유지보수와 소스 맵

| 유지보수 | 효과와 경계 |
|---|---|
| 재설치 | 패키지 파일을 새로 고치고 관리 프로필을 교체합니다. 유효한 모델 설정과 생략된 한도는 유지됩니다. 변경 사항을 불러오려면 새 세션을 여세요. |
| 패키지 참조와 런타임 | 공유 소스와 플랫폼 소스가 패키지 참조와 생성된 런타임으로 합쳐집니다. 게시된 postinstall은 정보 표시용입니다. |
| 명시적 upstream 새로 고침 | 체크아웃에서 Updater를 실행해 매핑된 참조와 manifest를 함께 새로 고칩니다. 게시 오류는 롤백을 일으키며 잔여 경로를 보고할 수 있습니다. 게시 후 정리에 실패하면 게시된 파일은 그대로 남습니다. 설치와 업그레이드는 패키지 참조를 사용합니다. |
| Manifest | `MANIFEST.sha256`을 업데이트하고 확인합니다. 모델 설정과 루트 README는 제외됩니다. |
| 정리 | 설치는 유효한 레거시 completion 블록을 제거합니다. Status는 셸 파일을 건드리지 않습니다. 잔여물은 에이전트 Git 복구와 별개로 확인하세요. |
| 개발 중 런타임 확인 | 워크트리의 런타임은 설치본과 바이트가 달라 실제 디스패치가 `activation_unverified`로 보류됩니다. 워크트리에서는 테스트만 실행하세요. 실제 디스패치는 사용자 승인을 받아 설치본을 그 빌드로 갱신하고 Configure를 적용한 뒤, 프로필이 바뀌었으면 새 세션에서 확인합니다. 진행 중인 워크플로에는 버전 전환이 필요합니다. |

| 항목 | 소스 |
|---|---|
| 참조 | [Claude](../claude/skill/references), [Codex](../codex/skill/references), [Gemini](../gemini/skill/references), [Grok](../grok/skill/references), [shared](../shared/skill/references) |
| 프로필과 모델 | [Claude](../claude/agents), [Codex](../codex/agents), [Gemini](../gemini/agents), [Grok](../grok/agents), [모델 설정](../README-ko.md#모델과-언어) |
| CLI와 관리 | [Root](../lib/cli/root.mjs), [TUI](../lib/tui/app.mjs), [operations](../lib/management/operations.mjs), [watch](../lib/watch/index.mjs) |
| 설치와 라우팅 | [Targets](../lib/installer/targets.mjs), [plans](../lib/installer/plan.mjs), [settings](../lib/installer/runtime-config.mjs), [install](../lib/installer/install.mjs), [remove](../lib/installer/uninstall.mjs), [transactions](../lib/installer/transaction.mjs), [bridge gates](../lib/runtime/role-dispatch-policy.mjs) |
| 유지보수 확인 | [Updater](../scripts/update-superpowers.sh), [manifest](../scripts/update-manifest.mjs), [runtime copies](../scripts/update-runtime-assets.mjs), [harness tests](../tests/test_harness_contract.py), [Node tests](../tests/node) |
