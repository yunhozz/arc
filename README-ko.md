[English](README.md) | [한국어](README-ko.md)

# ARC — Agent Role Coordination

ARC는 Claude Code, Codex, Gemini CLI에서 전문 역할 배정, 인계, 검증을 조율하며, Grok CLI는 bridge 대상으로 쓸 수 있습니다.

## 설치

```sh
npm install --global @yunhozz/arc && arc   # arc는 대화형 터미널에서 실행
npx --yes @yunhozz/arc                     # 한 번만 쓸 때
./install.command                          # 체크아웃에서 (macOS, Linux)
.\install.cmd                              # 체크아웃에서 (Windows)
```

Windows PowerShell 5.1은 `&&`를 지원하지 않으므로 두 명령을 따로 실행하세요.

| 요구 사항 | 지원 |
|---|---|
| 도구 | Node.js 22+, npm, Git, 네트워크 접근 |
| 시스템 | macOS 13+ 또는 glibc 2.28+ Linux, arm64 또는 x64; Windows 10 1809+ / 11 (x64) |

ARC는 로컬 MCP 서버도 설치합니다. [ARC가 설치하는 항목](docs/harness-operation-ko.md#arc가-설치하는-항목)을 참고하세요.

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

**라우팅 모드:** Standalone은 모든 역할을 한 플랫폼에서 실행하고, Mixed는 역할을 여러 플랫폼에 나눕니다. [라우팅 모드](docs/harness-operation-ko.md#라우팅-모드)를 참고하세요.

![한 플랫폼에서 Orchestrator가 역할을 배정하는 Standalone 예시](docs/images/mode-standalone.svg)
![Orchestrator가 네 플랫폼에 걸쳐 역할을 배정하는 Mixed 예시](docs/images/mode-mixed.svg)

**난이도:** 작업을 시작하기 전에 Orchestrator가 요청을 분류합니다. [난이도](docs/harness-operation-ko.md#난이도)를 참고하세요.

![난이도](docs/images/difficulty-levels.svg)

## ARC 관리

| 명령 또는 메뉴 | 동작 |
|---|---|
| `arc` → Configure | 역할별 플랫폼, 모델, effort, 호스트, Run mode, 언어, subagent 한도를 설정합니다. Apply를 선택하면 게시됩니다. |
| `arc` → Status | 버전, 플랫폼, MCP 연결을 확인하고 ARC MCP를 켜고 끕니다. 업데이트가 있으면 [Upgrade](docs/harness-operation-ko.md#업그레이드와-다운그레이드)를 선택합니다. |
| `arc` → Uninstall | 플랫폼 하나 또는 Everything (incl. CLI)을 제거합니다. `npm uninstall -g @yunhozz/arc`만 실행하면 하네스와 MCP 설치는 남습니다. |
| `arc watch` | 대화형 터미널에서 Claude와 Codex 세션을 [지켜봅니다](docs/harness-operation-ko.md#watch). |

## 모델과 언어

Orchestrator는 대화 모델을 사용합니다. Configure는 각 전문 역할의 플랫폼, 모델, effort와 새 세션의 응답 언어를 설정합니다. 모델 접근 가능 여부는 계정마다 다릅니다.

| 플랫폼 설정 | 기본 전문 역할 모델 | 기본 effort |
|---|---|---|
| [Claude](claude/skill/models.toml) | `claude-opus-5-6` | `effort = "medium"` |
| [Codex](codex/skill/models.toml) | `gpt-6.2-sol` | `model_reasoning_effort = "medium"` |
| [Gemini](gemini/skill/models.toml) | `gemini-4-neon` | `effort = "default"` |
| [Grok](grok/skill/models.toml) | `grok-4.6` | `effort = "default"` |

## 플랫폼 지원

| 플랫폼 | 설치 | 워크플로를 실행하는 세션 | Bridge 대상 |
|---|---|---|---|
| Claude | 예 | Standalone과 Mixed 호스트 | 모든 전문 역할 |
| Codex | 예 | Standalone과 Mixed 호스트 | 모든 전문 역할 |
| Gemini | 예 | Standalone, Mixed 호스트는 보류 | 읽기 역할만 |
| Grok | 예 | 아니요 | 모든 전문 역할 |

Windows에서 Codex와 Claude Implementer, Tester로 위임하려면 최신 Windows 11 빌드가 필요하며, 시작할 때마다 샌드박스 확인을 통과해야 합니다. Grok의 모든 역할과 Gemini Implementer, Tester는 아직 위임할 수 없습니다. [Bridge 계약](docs/harness-operation-ko.md#bridge-계약)을 참고하세요.

Grok에는 ARC를 설치할 수 있고 Grok을 bridge 대상으로 쓸 수 있습니다. Grok 세션에서는 ARC MCP를 지원하지 않으므로 ARC 워크플로를 실행할 수 없습니다. [호스트 환경](docs/harness-operation-ko.md#호스트-환경)과 [Bridge 도구 접근](docs/harness-operation-ko.md#bridge-도구-접근)을 참고하세요.

## 업그레이드 안내

- 가능하면 진행 중인 워크플로를 끝낸 뒤 업그레이드하세요. 업그레이드 후 계속 진행하려면 워크플로 버전 전환을 승인해야 합니다.
- 혼합 라우팅을 사용하고 설정 재적용이 보류됐다는 메시지가 나오면 Configure를 다시 실행하세요.

## 가이드

[하네스 운영](docs/harness-operation-ko.md) · [Claude Code](claude/skill/SKILL.md) · [Codex](codex/skill/SKILL.md) · [Gemini CLI](gemini/skill/SKILL.md) · [Grok CLI](grok/skill/SKILL.md)
