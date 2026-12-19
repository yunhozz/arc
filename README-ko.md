[English](README.md) | [한국어](README-ko.md)

# ARC — Agent Role Coordination

ARC는 Claude Code, Codex, Gemini CLI, Grok CLI에서 전문 역할 배정, 인계, 검증을 조율합니다.

## 설치

`npm install --global @yunhozz/arc`를 실행한 뒤 대화형 터미널에서 `arc`를 실행합니다. 한 번만 쓰려면 `npx --yes @yunhozz/arc`를 실행합니다.

체크아웃에서는 `./install.command`를 실행합니다. `node_modules`가 없으면 `npm ci --ignore-scripts`로 의존성을 설치하며, 이때 네트워크가 필요합니다. 이어서 생성물을 확인하고 필요하면 다시 빌드한 뒤 ARC를 시작합니다.

| 요구 사항 | 지원 |
|---|---|
| 도구 | Node.js 22+, npm, Git, 네트워크 접근 |
| 시스템 | macOS 13+ 또는 glibc 2.28+ Linux, arm64 또는 x64 |

ARC는 로컬 [MCP 서버](#arc-mcp)도 설치합니다. 플랫폼 홈 요구 사항과 MCP 파일은 [ARC가 설치하는 항목](docs/harness-operation-ko.md#arc가-설치하는-항목)을 참고하세요.

개발할 때는 `npm ci --ignore-scripts`로 의존성을 설치하고 `node scripts/build.mjs`로 빌드한 뒤 `npm test`를 실행합니다. 단일 테스트 파일을 직접 실행할 때도 먼저 `node scripts/build.mjs`를 실행합니다.

## ARC 작동 방식

| 역할 | 책임 |
|---|---|
| Orchestrator | 현재 대화에서 조율하고, 필요한 확인을 거친 뒤 결과를 수락합니다 |
| Scouter | 자료를 조사하고 저장소를 탐색합니다 |
| Architect | 설계·브레인스토밍 초안과 첫 완성 spec 초안을 작성합니다 |
| Planner | 첫 완성 plan 초안을 작성합니다 |
| Implementer | 배정된 변경을 수행합니다 |
| Tester | 배정된 검증을 실행합니다 |
| Reviewer | 변경을 독립적으로 리뷰합니다 |

### 라우팅 모드

| 모드 | 의미 |
|---|---|
| Standalone | 한 플랫폼이 Orchestrator와 여섯 전문 역할을 모두 실행합니다. |
| Mixed | 둘 이상의 플랫폼이 참여합니다. 지원되는 호스트가 각 역할을 설정된 플랫폼으로 라우팅합니다. Claude → Codex → Gemini → Grok 순서에서 첫 참여 플랫폼이 라우팅 기준(anchor)이 됩니다. |
| Unverified | Apply가 차단됩니다. 보고된 경로를 확인하세요. |

![한 플랫폼에서 Orchestrator가 역할을 배정하는 Standalone 예시](docs/images/mode-standalone.svg)
![Orchestrator가 네 플랫폼에 걸쳐 역할을 배정하는 Mixed 예시](docs/images/mode-mixed.svg)

### 난이도

작업을 시작하기 전에 Orchestrator는 요청을 일곱 난이도 중 하나로 분류하고, 난이도와 그 근거를 브리핑합니다.

![난이도](docs/images/difficulty-levels.svg)

| 난이도 | 해당 조건 | 흐름 |
|---|---|---|
| L0 Lookup | 파일 수정 없는 질문이나 조사 | 직접 답하거나 Scouter에게 배정 |
| L1 Spike | 질문과 방법을 정의할 수 있는 실현 가능성·동작 탐색이며, 제품 변경을 남기지 않음 | 질문과 방법 승인 → 탐색 → 보고, 후속 구현은 다시 분류 |
| L2 Direct | 직접 경로 확인을 통과하는 작고 위험이 낮은 변경 하나 | Orchestrator가 직접 수정 |
| L3 Small | 변경 단위 하나와 검증 경로 하나이며, 열린 결정·의존 단계·공유 상태·순서 문제가 없음. 보안, 권한, 공개 인터페이스, 데이터 손실·마이그레이션은 제외 | 브리핑 동의로 범위 승인 → 새 Implementer가 TDD로 수행 → 새 Tester. 위험도에 따라 Reviewer 추가 |
| L4 Scoped | 열린 결정이나 Small에서 제외되는 보안·권한·데이터 손실 문제만이 Small을 막음 | Architect가 짧은 설계 작성 → 설계 승인 → Implementer |
| L5 Planned | 의존 단계, 컴포넌트 간 통합이나 공유 상태, 수명 주기·통합 순서 문제, 또는 여러 검증 경로 | 짧은 설계 → plan → plan 승인, 설계를 plan과 함께 커밋 |
| L6 Architectural | 여러 작업이 새 계약을 공유해야 하거나, 저장 데이터 형식·마이그레이션·공개 인터페이스가 바뀜 | 시작 확인 → spec → spec 승인 → plan → plan 승인 |

조건을 모두 만족하는 첫 난이도를 고릅니다. 모든 조건을 만족하는 난이도가 없으면 L5 Planned입니다. 진입 조건과 승인·인계·검증 규칙은 [워크플로 계약](docs/harness-operation-ko.md#워크플로-계약)을 참고하세요.

### ARC MCP

Orchestrator는 로컬 ARC MCP 서버의 도구를 호출하고, 서버는 코어 API를 직접 호출합니다. 여러 워크플로의 상태는 `arc_status_batch`로 조회합니다. CLI는 `event`가 없고 `waitMs`가 플랫폼의 `observeWaitLimitMs`를 초과하는 `observe` 대기에만 사용합니다. 한도는 `arc_system_status`로 확인합니다. 그 밖의 argv 명령은 `cli_command_not_supported`와 종료 코드 2를 반환합니다. 서버는 `127.0.0.1`에서만 연결을 받고 호스트 CLI 샌드박스 밖에서 사용자 권한으로 실행되며, ARC MCP를 켜면 이 실행 방식을 승인하게 됩니다. `arc` → Status에서 MCP 상태를 확인하거나 ARC MCP를 켜고 끌 수 있습니다. [실행 지원](docs/harness-operation-ko.md#실행-지원)을 참고하세요. 서버는 관리 도구 4개(`arc_system_status`, `arc_watch_events`, `arc_configure_preview`, `arc_configure_apply`)도 제공합니다. [관리 및 관찰 도구](docs/harness-operation-ko.md#관리-및-관찰-도구)를 참고하세요.

### 업그레이드 안내

- 가능하면 진행 중인 워크플로를 끝낸 뒤 업그레이드하세요. 업그레이드 후 계속 진행하려면 워크플로 버전 전환을 승인해야 합니다.
- 혼합 라우팅을 사용하고 설정 재적용이 보류됐다는 메시지가 나오면 Configure를 다시 실행하세요.
- 업그레이드 뒤 `arc` → Status에서 MCP 서버를 재시작하세요. `MCP server`를 `Off`로 바꾸고 `Apply`를 선택한 뒤 확인하세요. 그런 다음 `On`으로 바꾸고 다시 `Apply`를 선택한 뒤 확인하세요.
- MCP가 Off 상태이거나 연결되지 않으면 워크플로가 중단됩니다. `arc` → Status에서 복구하거나, 업데이트가 있으면 같은 화면에서 `Upgrade`를 선택하세요.

## ARC 관리

| 명령 또는 메뉴 | 동작 |
|---|---|
| `arc` → Configure | 역할별 플랫폼, 모델, effort, 호스트, Run mode, 언어, subagent 한도를 설정합니다. Apply를 선택하면 게시됩니다. |
| `arc` → Status | 버전, 플랫폼 상태, MCP 연결 지도를 확인합니다. ARC MCP를 켜거나 끌 수 있으며, 업데이트가 있으면 Upgrade를 선택해 업데이트하고 현재 설정을 다시 적용할 수 있습니다. [업그레이드와 다운그레이드](docs/harness-operation-ko.md#업그레이드와-다운그레이드) · [레거시 마이그레이션](docs/harness-operation-ko.md#레거시-마이그레이션)을 참고하세요. |
| `arc` → Uninstall | 플랫폼 하나를 제거하거나 Everything (incl. CLI)을 선택한 뒤 확인합니다. |

설치된 하네스와 MCP 서비스 및 등록을 정리하려면 `arc` → Uninstall을 사용하세요. `npm uninstall -g @yunhozz/arc`만 실행하면 전역 CLI만 제거되며 하네스와 MCP 설치는 남습니다.

## 모델과 언어

Orchestrator는 대화 모델을 사용합니다. Configure는 각 전문 역할의 플랫폼, 모델, effort와 새 세션의 응답 언어를 설정합니다. 모델 카탈로그는 후보를 나열하며, 실제 접근 가능 여부는 계정마다 다를 수 있습니다.

| 플랫폼 설정 | 기본 전문 역할 모델 | 기본 effort |
|---|---|---|
| [Claude](claude/skill/models.toml) | `opus` | `effort = "medium"` |
| [Codex](codex/skill/models.toml) | `gpt-6.2-sol` | `model_reasoning_effort = "medium"` |
| [Gemini](gemini/skill/models.toml) | `gemini-4-neon` | `effort = "default"` |
| [Grok](grok/skill/models.toml) | `grok-4.6` | `effort = "default"` |

## 세션 지켜보기

대화형 터미널에서 `arc watch`를 실행합니다. Git worktree를 고르거나 Git 밖에서는 현재 디렉터리를 지켜보도록 선택한 뒤 플랫폼을 확인합니다. Claude와 Codex를 지원합니다. Watch는 메시지, 스킬·플러그인 호출, ARC MCP 호출(명령과 식별자만), 디스패치, 파일 변경을 보여 줍니다. 비밀 정보 마스킹은 완전하지 않습니다. [watch 조작과 한계](docs/harness-operation-ko.md#watch)를 참고하거나 `arc watch --help`를 실행하세요.

## 플랫폼 지원

| 플랫폼 | Standalone | Mixed 호스트 | Bridge 대상 | 인증 확인 |
|---|---|---|---|---|
| Claude | 예 | 예 | 모든 전문 역할. 쓰기 역할은 샌드박스에서 실행 | `claude auth status` |
| Codex | 예 | 예 | 모든 전문 역할 | `codex app-server` 갱신(네트워크) |
| Gemini | 예 | 보류 | 읽기 역할만 | 없음(`auth unverified`) |
| Grok | 예 | 예 | 모든 전문 역할. 쓰기 역할은 디스패치별 샌드박스 프로필 사용 | 없음(`auth unverified`) |

Codex 호스트는 네이티브 호출을 포함해 모든 런타임 호출마다 권한 상승 승인을 요청합니다. Grok 호스트는 `grok --permission-mode default`로 시작하고, 런타임 호출마다 `Allow once`를 선택하세요.

호스트 승인과 Desktop 보류는 [실행 지원](docs/harness-operation-ko.md#실행-지원)을, 권한과 한계는 [Bridge 도구 접근](docs/harness-operation-ko.md#bridge-도구-접근)을 참고하세요.

## 가이드

[하네스 운영](docs/harness-operation-ko.md) · [Claude Code](claude/skill/SKILL.md) · [Codex](codex/skill/SKILL.md) · [Gemini CLI](gemini/skill/SKILL.md) · [Grok CLI](grok/skill/SKILL.md)
