[English](harness-operation.md) | [한국어](harness-operation-ko.md)

# ARC 하네스 운영 방식

## 목차

- [가이드](#가이드)
  - [개요](#개요)
  - [ARC가 설치하는 항목](#arc가-설치하는-항목)
    - [플랫폼 홈과 파일](#플랫폼-홈과-파일)
    - [ARC MCP 서비스](#arc-mcp-서비스)
  - [설치, 업데이트, 제거](#설치-업데이트-제거)
    - [업그레이드와 다운그레이드](#업그레이드와-다운그레이드)
    - [레거시 마이그레이션](#레거시-마이그레이션)
    - [제거](#제거)
  - [상태와 인증](#상태와-인증)
  - [라우팅 모드](#라우팅-모드)
    - [Bridge 디스패치 수명 주기](#bridge-디스패치-수명-주기)
  - [실행 지원](#실행-지원)
    - [ARC MCP 호출](#arc-mcp-호출)
    - [호스트 환경](#호스트-환경)
  - [관리 및 관찰 도구](#관리-및-관찰-도구)
  - [UI 스킬](#ui-스킬)
  - [실행 중인 bridge와 함께 작업하기](#실행-중인-bridge와-함께-작업하기)
  - [구현–검증 짝](#구현검증-짝)
    - [여섯 짝과 지원 환경](#여섯-짝과-지원-환경)
    - [사용 흐름](#사용-흐름)
    - [최종 단계의 수정](#최종-단계의-수정)
    - [plan 없는 작업](#plan-없는-작업)
    - [초안을 쓰는 동안의 질문](#초안을-쓰는-동안의-질문)
    - [최종 리뷰 중의 검사 요청](#최종-리뷰-중의-검사-요청)
    - [Standalone의 짝](#standalone의-짝)
    - [`arc-pair` 서버와 권한](#arc-pair-서버와-권한)
    - [짝이 멈췄을 때](#짝이-멈췄을-때)
    - [짝 중단과 되돌리기](#짝-중단과-되돌리기)
  - [Watch](#watch)
    - [이벤트 종류](#이벤트-종류)
  - [워크플로 계약](#워크플로-계약)
    - [난이도](#난이도)
    - [승인부터 수락까지](#승인부터-수락까지)
- [참조](#참조)
  - [Mixed 라우팅](#mixed-라우팅)
  - [Bridge 계약](#bridge-계약)
  - [실행 후 감지 한계](#실행-후-감지-한계)
  - [Bridge 도구 접근](#bridge-도구-접근)
    - [플랫폼 기본값](#플랫폼-기본값)
    - [도구 범주](#도구-범주)
    - [접근 메커니즘](#접근-메커니즘)
    - [접근 평가 방법](#접근-평가-방법)
    - [요청 계약](#요청-계약)
    - [툴체인 preset 기본값과 제안](#툴체인-preset-기본값과-제안)
    - [사용자 수준 CLI 권한](#사용자-수준-cli-권한)
    - [업그레이드 후 배정 정리](#업그레이드-후-배정-정리)
    - [게이트와 조건](#게이트와-조건)
    - [운영 한계와 발견 사항](#운영-한계와-발견-사항)
    - [Playwright Chromium 설정](#playwright-chromium-설정)
    - [Codex 호스트 승인](#codex-호스트-승인)
    - [호스트 서비스 복구](#호스트-서비스-복구)
  - [유지보수와 소스 맵](#유지보수와-소스-맵)
    - [개발 명령](#개발-명령)

## 가이드

### 개요

설치와 일상 운영은 [가이드](#가이드)를, 라우팅·bridge 접근·유지보수는 [참조](#참조)를 읽으세요.

[Claude](../claude/skill/SKILL.md), [Codex](../codex/skill/SKILL.md), [Gemini](../gemini/skill/SKILL.md), [Grok](../grok/skill/SKILL.md) 스킬이 참조 문서와 프로필과 함께 워크플로 계약을 정의합니다.

설정을 바꾼 뒤에는 새 세션을 여세요.

### ARC가 설치하는 항목

설치, 라우팅 게시, 라우팅 잠금은 심볼릭 링크로 된 플랫폼 홈과 그 상위 디렉터리를 거부합니다.

#### 플랫폼 홈과 파일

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

- Codex는 `model_reasoning_effort`를, Claude·Gemini·Grok은 `effort`를 씁니다. Orchestrator는 대화 모델을 사용합니다.
- Configure는 패키지에 포함된 후보를 나열합니다. 모델 접근은 계정마다 다릅니다. 카탈로그에 없는 저장된 조합은 계속 표시되며, Apply 전에 다시 선택해야 합니다. 응답 언어 변경은 새 세션에 적용됩니다.

#### ARC MCP 서비스

| 상황 | 동작 |
|---|---|
| 설치 | ARC는 로컬 MCP 서버, ARC 패키지 전체 사본, 설정, 액세스 토큰을 `~/.arc/mcp`에 설치합니다. 처음 설치하면 ARC MCP가 켜집니다. 이전에 껐다면 Install이나 Apply 후에도 꺼진 상태가 유지됩니다. |
| MCP가 켜짐 | ARC는 `127.0.0.1`에서 사용자 서비스(macOS는 launchd, Linux는 systemd, Windows는 로그인 시작 항목)를 실행하고 그 주소에서만 연결을 받으며, 설치된 Claude Code, Codex, Gemini CLI에 `arc` 서버를 등록합니다. |
| Windows | 로그인하면 현재 사용자의 `HKCU` Run 항목으로 서버가 콘솔 창 없이 시작되고, 비정상 종료하면 2초 뒤 다시 시작합니다. 관리자 권한은 필요 없습니다. 관리자 터미널에서 켠 서버는 일반 터미널에서 종료할 수 없습니다. 관리자 터미널에서 끄거나, 일반 터미널에서 끈 뒤 로그아웃하고 다시 로그인하세요. |
| Grok | Grok에는 ARC를 설치할 수 있고 Grok을 bridge 대상으로 쓸 수 있습니다. Grok 세션에서는 ARC MCP를 지원하지 않으므로 ARC 워크플로를 실행할 수 없습니다. |
| 사용자가 직접 만든 `arc` 항목 | 그대로 두고 `user entry preserved`로 표시합니다. |
| 확인과 전환 | `arc` → Status에서 MCP 연결 지도를 확인하거나 ARC MCP를 켜고 끌 수 있습니다. MCP server 값을 바꾼 뒤 `Apply`를 선택하고 확인하면 적용됩니다. `Back`을 선택하면 변경 사항이 취소됩니다. |
| 끔 | 서비스를 중지하고 ARC가 만든 등록을 해제합니다. `~/.arc/mcp`는 남습니다. |
| 환경 값 | 환경 값은 설치, 업그레이드, MCP를 켤 때 저장됩니다. `JAVA_HOME` 등 개발 도구 경로를 바꾸면 Configure → `Apply`를 다시 실행하거나, `arc` → Status에서 MCP를 `Off`로 바꿨다가 다시 `On`으로 바꾸세요. 값을 바꿀 때마다 `Apply`를 선택한 뒤 확인하세요. MCP server 값을 바꾸지 않고 Status 화면에서 `Apply`를 선택하면 환경 값은 저장되지 않습니다. |
| 공유 런타임 코어 | 모든 플랫폼 홈의 `skills/arc/runtime/cli.mjs` 입구가 불러오는 런타임 코어는 `~/.arc/runtime`에 한 번만 설치됩니다. 관리 작업은 `~/.arc/management.lock`으로 직렬화됩니다. |

![이전에 MCP를 끈 적이 없다면 설치 시 ARC MCP 사용자 서비스를 시작하고 Claude, Codex, Gemini에 arc 서버를 등록합니다. arc → Status에서 켜고 끌 수 있으며, Uninstall로 등록·서비스·~/.arc/mcp를 제거합니다.](images/mcp-lifecycle.svg)

### 설치, 업데이트, 제거

`npm install --global @yunhozz/arc`를 실행한 뒤 `arc`를 실행하거나, `npx --yes @yunhozz/arc`를 사용하세요. 요구 사항은 [설치](../README-ko.md#설치)를 참고하세요. 관리 기능과 watch는 `--json`을 쓰는 watch를 포함해 대화형 입출력이 필요합니다. `arc --help`, `arc --version`, `arc watch --help`는 터미널 없이도 동작합니다.

체크아웃에서는 `./install.command`를, Windows에서는 `.\install.cmd`를 실행합니다. `node_modules`가 없으면 `npm ci --ignore-scripts`로 의존성을 설치하며, 이때 네트워크가 필요합니다. 이어서 생성물을 확인하고 필요하면 다시 빌드한 뒤 ARC를 시작합니다.

Windows에서 개발자 모드가 꺼져 있으면 파일이나 디렉터리 심볼릭 링크가 필요한 변경은 `symlink_privilege_required`로 보류됩니다. 개발자 모드를 켜거나 링크를 제거하세요. 일반적인 ARC 설치에는 링크가 없습니다.

| 작업 또는 모드 | 동작과 확인 |
|---|---|
| 설정 | Configure의 기본값은 Supervised, English, 동시 subagent 5개입니다. Mixed에서 수정한 필드는 모든 참여 플랫폼에 적용됩니다. Full Auto가 결정할 수 있는 게이트는 [Claude](../claude/skill/references/planning.md#full-auto-run-mode) · [Codex](../codex/skill/references/planning.md#full-auto-run-mode) · [Gemini](../gemini/skill/references/planning.md#full-auto-run-mode) · [Grok](../grok/skill/references/planning.md#full-auto-run-mode)을 참고하세요. |
| Standalone | Apply가 선택한 홈을 업데이트합니다. Mixed에서 벗어나는 전환은 확인을 거치며, 선택한 작업 전에 standalone 프로필을 복원합니다. |
| 새 Mixed 또는 참여 플랫폼이 같은 Mixed | anchor 순서대로 설치한 뒤 anchor에서 게시합니다. |
| 참여 플랫폼이 바뀐 Mixed | 모드를 미리 보고, 추가된 플랫폼을 설치하고, 빠지는 홈을 standalone으로 복원합니다. 진행 중인 디스패치가 있으면 anchor 이동은 보류됩니다. |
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
| `arc-pair`가 없는 버전으로 다운그레이드 | 먼저 열린 짝을 끝내거나 취소하세요. 이전 버전은 `arc-pair`를 지우지 않습니다. 다운그레이드한 뒤 직접 지우세요. Claude Code에서는 `claude mcp remove arc-pair -s user`를 실행하고 `settings.json`의 `permissions.allow`에서 `mcp__arc-pair__pair_send`와 `mcp__arc-pair__pair_wait`를 지웁니다. Codex에서는 `config.toml`의 `[mcp_servers.arc-pair]` 표를 지웁니다. |
| 업그레이드한 뒤 | `arc` → Status에서 MCP 서버를 재시작하세요. `MCP server`를 `Off`로 바꾸고 `Apply`를 선택한 뒤 확인하세요. 그런 다음 `On`으로 바꾸고 다시 `Apply`를 선택한 뒤 확인하세요. |
| MCP가 Off이거나 연결되지 않음 | 워크플로가 중단됩니다. `arc` → Status에서 복구하거나, 업데이트가 있으면 같은 화면에서 `Upgrade`를 선택하세요. |

#### 레거시 마이그레이션

Configure → Apply는 일관된 레거시 Codex 홈 v1 Mixed 설치를 Claude anchor로 옮깁니다. 디스패치 기록은 이전 저장소에 남습니다. 마이그레이션 전에 종료되지 않은 lease를 끝내거나 취소하세요. 잃어버린 supervisor, 손상된 lease, 불확실한 종료는 직접 확인하세요. 레거시 제거는 이전 anchor를 사용합니다.

업그레이드 전에 작업을 끝내는 것이 가장 간단합니다. 업그레이드 후 워크플로가 보류됐다면 실행 중인 역할이 끝났는지 확인하고, `versionChange`의 이전·새 버전을 사용자에게 보여 준 뒤 승인받아 `version-transition`을 기록합니다. 커밋된 작업과 문서 승인은 유지되고, 커밋 전 작업의 검증·수용과 최종 리뷰는 다시 수행합니다. 미종결 커밋이나 외부 작업이 있으면 전환할 수 없습니다. 실행하지 않은 커밋은 실패로 기록하고, 나머지는 이전 ARC 버전에서 결과를 먼저 기록합니다. 계획 단계가 끝나지 않았거나 `cooperative-N` 라벨이 다르면 새 워크플로를 시작합니다. 새 워크플로는 이전 워크플로의 커밋된 작업을 이어받지 못하므로 남은 작업만 담은 새 plan을 승인받아 커밋합니다.

#### 제거

| 제거 | 범위와 경계 |
|---|---|
| 플랫폼 행 | Remove를 확인합니다(기본값은 Back). 설치되지 않은 행은 비활성화됩니다. Mixed 참여 플랫폼을 제거하면 먼저 나머지 플랫폼을 standalone으로 복원합니다. 선택한 스킬, 프로필, 관리 블록은 수정된 ARC 파일을 포함해 제거합니다. 다른 스킬과 프로필, 네이티브 동시성·대기·워크플로 기록, 선택하지 않은 홈과 사용자 파일은 보존합니다. 소유권이 불분명하면 보존하고 보고합니다. |
| Everything (incl. CLI) | 설치 또는 standalone 상태가 확인된 모든 플랫폼에서 ARC를 제거한 뒤 검증된 전역 CLI를 제거합니다(npx 포함). 플랫폼 홈을 해석할 수 없으면 제거를 거부합니다. 신원이나 컨텍스트 확인에 실패하면 하네스 쓰기가 막힙니다. CLI 제거에 실패해도 하네스 제거는 유지됩니다. CLI를 제거하면 세션이 끝납니다. 다른 npm 패키지와 npx 캐시는 남습니다. |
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
| `Unsupported version` (Status 표시: `Unsupported CLI`) | CLI 버전이 지원 범위를 벗어남 |

| 플랫폼 | 인증 확인 |
| --- | --- |
| Claude | `claude auth status` |
| Codex | `codex app-server` 인증 확인에는 네트워크가 필요하며 `auth.json`의 토큰을 갱신할 수 있습니다. |
| Gemini | 인증 확인은 실행하지 않습니다. Status에 표시되는 `auth unverified`는 로그인 여부를 입증하지 않습니다. |
| Grok | 인증 확인은 실행하지 않습니다. Status는 `grok --version`만 실행합니다. `auth unverified` 표시는 로그인 여부를 입증하지 않습니다. |

### 라우팅 모드

선택한 역할 플랫폼과 호스트가 라우팅 모드를 결정합니다.

| 모드 | 선택 |
|---|---|
| Standalone | 선택한 역할 플랫폼과 호스트가 참여 플랫폼 하나를 이룹니다. Orchestrator와 여섯 전문 역할이 모두 그 플랫폼에서 실행됩니다. |
| Mixed | 둘 이상의 플랫폼이 참여합니다. 지원되는 호스트가 각 역할을 배정된 플랫폼으로 라우팅합니다. |
| Unverified | Apply가 차단됩니다. 보고된 경로를 확인하세요. |

![한 플랫폼에서 Orchestrator가 역할을 배정하는 Standalone 예시](images/mode-standalone.svg)
![Orchestrator가 네 플랫폼에 걸쳐 역할을 배정하는 Mixed 예시](images/mode-mixed.svg)

참여 플랫폼, anchor 선택, 활성화는 [Mixed 라우팅](#mixed-라우팅)을 참고하세요.

#### Bridge 디스패치 수명 주기

활성 revision과 경로는 `routing-status`로 확인합니다. `prepare-dispatch`가 성공하면 어느 경로든 lease를 예약합니다. 종료되지 않은 상태는 `reserved`, `starting`, `running`, `unknown`입니다.

![bridge 디스패치가 lease를 예약하고, supervisor를 시작하고, 상태와 결과 경로를 보고하고, 가능하면 같은 세션을 재개함](images/bridge-dispatch.svg)

네이티브 경로는 프로필 revision을 확인하고, 호스트의 네이티브 에이전트 도구로 실행하고, `observe`로 수명 주기 이벤트를 기록합니다. native 역할은 최종 보고 첫 줄에 프로필 revision을 적고, Orchestrator는 이 값을 준비할 때 기록한 값과 비교합니다. bridge는 `run-dispatch`가 supervisor를 시작하고, `observe`가 상태와 결과 경로를 보고하며, 조건을 만족하는 `resume`이 새 세그먼트에서 세션을 이어 갑니다. 입력, 상태, 취소는 [composite 디스패치](../shared/skill/references/coordination-common.md#composite-platform-role-dispatch)를 참고하세요.
supervisor는 시작했지만 시작 기록에 실패하면 `dispatch_start_unrecorded`로 보류됩니다. ARC는 신원이 확인된 supervisor를 종료하고 worktree 기록 복원을 시도합니다.

### 실행 지원

Standalone은 Claude, Codex, Gemini에서 검증되었습니다. Mixed 라우팅에서는 [호스트 규칙](#호스트-환경)을 따르고 각 디스패치 결과를 확인하세요.

TUI의 강제 종료 흐름에서는 사용자 확인을 받은 뒤 실행 중인 브리지를 직접 취소하고 항목별 결과를 표시합니다. 저장소 기록을 읽을 수 없는 항목은 ARC 세션에서 `arc_cancel`로 취소한 뒤 다시 시도하세요.

#### ARC MCP 호출

![Orchestrator가 로컬 ARC MCP 서버를 호출하고 서버가 ARC 런타임을 실행함. CLI는 긴 observe 대기에만 쓰며, MCP가 꺼지거나 연결되지 않으면 워크플로가 중단됨](images/mcp-call-path.svg)

| 항목 | 규칙 |
|---|---|
| 서버 실행 위치 | 호스트 CLI 샌드박스 밖에서 사용자 계정 권한으로 실행됩니다. ARC MCP를 켜면 이 실행 방식을 승인하게 됩니다. |
| 호출 주체 | Orchestrator만 호출합니다. Orchestrator는 로컬 ARC MCP 서버의 도구를 호출하고, 서버는 코어 API를 직접 호출합니다. |
| 여러 워크플로 | `arc_status_batch`로 상태를 조회합니다. |
| 이미 정한 호출 여러 개 | `arc_batch`가 최대 10개를 순서대로 실행하고, 허용되지 않은 첫 단계에서 멈춥니다. 새 권한을 주지는 않습니다. client에서 개별 ARC 도구를 막아 두었다면 `arc_batch`도 함께 막으세요. 막아 둔 도구를 이 도구로 실행할 수 있기 때문입니다. |
| CLI 사용 | `waitMs`가 플랫폼의 `observeWaitLimitMs`를 초과하는, `event` 없는 `observe` 대기와 `pair-status` 대기에만 사용합니다. 한도는 `arc_system_status`로 확인합니다. 거부된 호출 결과의 `limitMs`로도 확인할 수 있습니다. `pair-status`는 최대 65분까지 기다릴 수 있습니다. |
| 그 밖의 argv 명령 | `cli_command_not_supported`와 종료 코드 2를 반환합니다. |
| MCP Off 또는 연결 불가 | 워크플로가 중단됩니다. `arc` TUI에서 복구하세요. |

#### 호스트 환경

**게이트가 허용하는 경로**

N = 네이티브, 모든 역할. B = bridge, 모든 역할. R = bridge, 읽기 역할만. H = 보류. 읽기 역할은 Scouter, Architect, Planner, Reviewer입니다. 쓰기 역할은 Implementer와 Tester입니다.

| executionEnvironment | Claude | Codex | Gemini | Grok |
| --- | --- | --- | --- | --- |
| `claude-cli` | N | B | R | B |
| `codex-cli` | B | N | R | B |
| `grok-cli` \* | B | B | R | N |
| `gemini-cli`, `claude-desktop`, `codex-desktop` | H | H | H | H |

\* `grok-cli` 행은 게이트가 허용하는 경로입니다. 경로가 허용돼도 ARC MCP가 생기지는 않습니다. Grok에는 ARC를 설치할 수 있고 Grok을 bridge 대상으로 쓸 수 있습니다. Grok 세션에서는 ARC MCP를 지원하지 않으므로 ARC 워크플로를 실행할 수 없습니다.

- R은 Implementer와 Tester를 `permission_scope_unverified`로 보류합니다.
- H는 Gemini CLI 호스트를 `capability_not_verified`로, 두 Desktop 호스트를 `environment_unverified`로 보류합니다.

| 호스트 | 런타임 승인과 대상 홈 확인 |
|---|---|
| Claude | ARC는 호출별 승인 게이트나 대상 홈 확인을 적용하지 않습니다. |
| Codex | CLI로 `event` 없는 `observe` 대기를 실행할 때마다 사용자의 승격 승인이 필요합니다. MCP 호출은 호스트 샌드박스 승인 절차를 거치지 않습니다. 승인은 Orchestrator가 받습니다. 거부하거나 쓰기가 거부되면 `host_sandbox_blocked`로 보류됩니다. [Codex 호스트 승인](#codex-호스트-승인)을 참고하세요. |
| Gemini | CLI 호스트는 실측 전까지 보류됩니다. |
| Grok | Grok에는 ARC를 설치할 수 있고 Grok을 bridge 대상으로 쓸 수 있습니다. Grok 세션에서는 ARC MCP를 지원하지 않으므로 ARC 워크플로를 실행할 수 없습니다. |

게이트 결과와 대상 규칙은 [Bridge 계약](#bridge-계약)을 참고하세요.

### 관리 및 관찰 도구

Orchestrator는 MCP 도구 4개를 더 사용해 설치 상태를 읽거나 바꿀 수 있습니다.

| 도구 | 용도 | 쓰기 여부 |
|---|---|---|
| `arc_system_status` | 서버, 런타임 코어, 설치와 플랫폼, observe 대기 한도, `management.lock`을 보고합니다. | 아니요(읽기 전용) |
| `arc_watch_events` | 작업 디렉터리 범위의 최근 세션 이벤트 스냅샷을 돌려줍니다. | 아니요(읽기 전용) |
| `arc_configure_preview` | Configure 변경이 무엇을 하는지 보여 주고 fingerprint를 돌려줍니다. | 아니요(읽기 전용) |
| `arc_configure_apply` | 그 변경을 그 자리에서 적용하며, 사용자가 명시적으로 요청했고 preview를 확인한 뒤에만 호출합니다. | 예 |

- `arc_configure_apply`가 timeout되거나 연결이 끊기면 Orchestrator는 다시 보내지 않습니다. `arc_system_status`의 `management.lock`과 설치 상태를 확인한 뒤 Stop-and-inspect를 따릅니다.
- `management.lock`은 정상이면 `{schema, pid, holder, operation, startedAt, stale}`이고, 파일이 비었거나 읽을 수 없으면 `{corrupt: true, path, stale}`입니다. 손상된 잠금에서는 `pid`와 `holder`를 알 수 없습니다. `stale`이 true이면 다음 관리 작업이 잠금을 회수합니다. `management_busy` 거부의 `lock`에는 `stale`이 없을 수 있습니다. 거부 직후 잠금이 풀렸거나 잠금 경로가 일반 파일이 아니면 `lock`이 `null`일 수 있습니다.
- 이 도구들에는 CLI 예비 경로가 없습니다. 하나가 실패하면 `arc`(Status 또는 Configure)나 `arc watch`를 직접 실행하세요.
- Grok에서는 이 도구들을 쓸 수 없습니다.
- 런타임 코어를 교체할 때는 디렉터리 rename이 두 번 일어납니다. 그 사이에 `~/.arc/runtime`이 잠깐 없는 구간이 있고, 이때 시작한 CLI는 `ERR_MODULE_NOT_FOUND`로 실패합니다. ARC는 종료되지 않은 디스패치가 있으면 교체를 거부하지만, 그 검사 직후 시작한 디스패치는 role-routing 잠금을 잡지 않으므로 교체와 경합할 수 있습니다.
- 관리 도구는 `~/.arc/mcp/server`의 ARC 패키지 사본으로 실행됩니다. npx 캐시를 지우거나 ARC 밖에서 npm 패키지를 갱신·삭제해도 영향을 받지 않습니다. `arc` 명령, 업그레이드, 제거가 npm 패키지를 쓰므로 npm 패키지는 그대로 남습니다. 사본이 손상됐거나 실행 중인 서버와 버전이 다르면 이 도구들은 `management_unavailable`을 돌려줍니다. 이때는 `arc` → Configure → Apply를 실행하고, `arc` 명령이 없으면 `npx --yes @yunhozz/arc`를 실행하세요.
- `arc_system_status`는 서버가 시작된 뒤의 최근 MCP 호출 오류도 최대 20개 보여 줍니다. 새 ARC 버전은 요청할 때만(`checkUpdate`) npm에서 최대 10초 동안 확인합니다. 업그레이드는 `arc` → Status에서 합니다.

### UI 스킬

ARC는 웹, 앱, 터미널 작업에 필요한 UI 지침을 포함합니다. 압축 패키지의 크기는 약 2.1 MB입니다. 선택적 `agent-browser` 프로그램은 플랫폼에 따라 약 22~26 MB를 추가로 차지합니다. UI 자료를 검색하려면 Python 3이 필요하며, Python 없이도 ARC를 설치할 수 있습니다.

bridge 디스패치로 브라우저를 확인하려면 macOS 또는 Linux, Google Chrome, 그리고 부여된 `browser-cdp` 서비스가 필요합니다. Windows에서는 보류됩니다(`isolation_unavailable`). Standalone에서는 역할 지침에 따라 UI 증거를 확인하세요. Mixed 라우팅을 통해 준비한 디스패치는 런타임이 증거를 확인한 뒤에 완료할 수 있습니다. 유지보수자는 `scripts/update-skills.sh`로 번들 스킬을 갱신합니다. 계획이 있는 작업에서는 최종 Tester만 이 스킬로 화면을 확인하며, 작업별 Tester에게는 전달하지 않습니다.

### 분야별 안내서

게임, 데이터, AI, 서버, 프런트엔드, 인프라, 임베디드, 라이브러리 작업에는 분야별 안내서를 씁니다. Orchestrator가 작업마다 최대 두 개를 고르고, 맞는 안내서가 없으면 공통 절차를 따릅니다. 안내서는 설계에서 정할 것, 확인 방법, 실행 환경의 한계, 승인이 필요한 위험을 알려 줍니다. 승인, 테스트, 권한 규칙은 그대로 적용됩니다.

### 실행 중인 bridge와 함께 작업하기

Orchestrator는 어떤 worktree를 작업 공간으로 쓰는 bridge 디스패치가 `starting`, `running`, `unknown` 상태인 동안 그 worktree에서 커밋, 브랜치 이동, 기타 ref 변경을 하지 않습니다. 그 worktree에서 파일을 stage하지도 않습니다.

| 허용 | 피할 것 |
|---|---|
| 디스패치 worktree에서 직접 커밋한다면, 현재 브랜치에서 fast-forward 커밋만 하고, Implementer와 `allowedPaths`가 비어 있지 않은 Tester의 `allowedPaths` 안에서만 하세요. | amend, rebase, reset, 브랜치 전환, `.git/config` 쓰기(`git push -u` 포함)를 피하세요. |
| bridge 작업을 격리하려면 연결된 worktree를 사용하세요. | 디스패치 체크아웃에 호스트 권한 규칙을 저장하지 마세요. Claude Code의 “don't ask again”은 `.claude/settings.local.json`을 바꿀 수 있고, 디스패치를 `permission_violation_observed`로 실패시킵니다. |

### 구현–검증 짝

plan 작업 하나의 Implementer와 작업별 Tester는 짝으로 묶여 결과와 지적을 직접 주고받을 수 있습니다. 최종 검증에서 나온 수정, 최종 리뷰에서 나온 수정, plan 없는 작업도 짝으로 처리합니다. 설계, spec, plan을 쓰는 동안에는 작성하는 역할이 Scouter나 Architect에게 직접 물을 수도 있습니다. 최종 리뷰 중에는 Reviewer가 최종 Tester에게 승인된 검사를 실행해 달라고 요청할 수 있습니다. 그 밖의 일은 지금처럼 Orchestrator가 전달합니다.

#### 여섯 짝과 지원 환경

| 짝 | 역할 | 여는 때 | 설명 |
|---|---|---|---|
| 작업별 수정 | Implementer와 작업별 Tester | 작업을 배정할 때 | [사용 흐름](#사용-흐름) |
| 최종 검증 수정 | Implementer와 새 최종 Tester | 최종 검증에서 새 실패가 나왔을 때 | [최종 단계의 수정](#최종-단계의-수정) |
| 리뷰 수정 | Implementer와 같은 Reviewer, 그리고 Tester | 고칠 리뷰 지적이 정해졌을 때 | [최종 단계의 수정](#최종-단계의-수정), [plan 없는 작업](#plan-없는-작업) |
| 조사 질문 | Architect 또는 Planner와 Scouter | 질문이 필요할 수 있는 초안을 배정할 때 | [초안을 쓰는 동안의 질문](#초안을-쓰는-동안의-질문) |
| 문서 질문 | Planner와 승인된 문서를 쓴 Architect | 질문이 필요할 수 있는 plan 초안을 배정할 때 | [초안을 쓰는 동안의 질문](#초안을-쓰는-동안의-질문) |
| 관찰 요청 | Reviewer와 이미 끝난 최종 Tester | plan 작업의 최종 Reviewer를 배정할 때 | [최종 리뷰 중의 검사 요청](#최종-리뷰-중의-검사-요청) |

| 환경 | 짝 |
|---|---|
| Claude CLI나 Codex CLI 호스트, Mixed 라우팅, 모든 역할이 Claude나 Codex | 여섯 짝 모두. 네이티브와 bridge를 어떻게 섞어도 됩니다. 최종 검증 수정에는 ARC 기록이 필요합니다. |
| Claude CLI나 Codex CLI 호스트, Standalone | 여섯 짝 모두. 그 호스트의 네이티브 역할만 들어갑니다. 최종 검증 수정에는 ARC 기록이 필요합니다. |
| Gemini나 Grok에서 실행하는 역할, Gemini·Grok 호스트, 데스크톱 앱, Windows | 열지 않음 |
| Linux | 설계상 macOS와 같지만 실제 짝으로 확인하지는 않음 |

#### 사용 흐름

1. Orchestrator가 작업을 배정할 때 `arc_pair_open`으로 짝을 엽니다. 따로 실행할 명령은 없습니다.
2. 구현 → 검증 → 수정 → 재검증이 이어집니다. 수정은 최대 3번, 검증은 최대 4번입니다. 분리된 전달 프로그램이 메시지를 넘기고, bridge 역할을 실행·재개하고, 검사 결과를 기록합니다.
3. 사람이나 Orchestrator가 처리할 일이 생기면 짝이 멈춥니다. Orchestrator가 이유를 해결하고 재개합니다.
4. 필수 검사가 마지막 파일 상태에서 모두 통과하고, 최종 단계로 넘긴 기준을 뺀 모든 기준이 충족되면 짝이 `passed`로 끝납니다. 이것은 수락이 아닙니다. Orchestrator가 파일 상태, 필수 검사, 남은 지적, 범위 밖 변경을 확인하고 diff를 읽은 뒤 수락합니다.
   stage한 파일의 확인이 빠지지 않았는지, 미뤄 둔 지적을 사용자가 모두 결정했는지도 확인합니다. 리뷰 수정에서는 필수 검사의 의미가 다릅니다. [최종 단계의 수정](#최종-단계의-수정)의 5번을 보세요.

- 열 수 없으면 Orchestrator가 이유를 한 줄로 알리고 기존 방식으로 진행합니다.
- 열려 있거나 멈춘 수정 짝은 차례 사이에도 동시 실행 자리를 2개 차지합니다. 모든 역할이 bridge이면 1개입니다. 질문 짝과 관찰 짝은 묻는 역할이 1개, 답하려고 켜져 있는 네이티브 역할이 각각 1개를 차지합니다. bridge는 실행 중에만 1개를 차지합니다.
- 짝이 열려 있거나 멈춰 있으면 런타임 교체와 Mixed 라우팅 변경이 막힙니다. Mixed 라우팅에서는 작업별 짝과 최종 검증 실패를 고치는 짝이 최종 Reviewer 시작도 막습니다. 질문 짝은 막지 않습니다. 관찰 짝은 bridge Tester가 실행 중일 때만 다른 Reviewer의 시작을 막습니다. 리뷰 수정 짝에서 이미 일하는 Reviewer는 계속 진행합니다.
- 짝이 있는 worktree에서 직접 커밋하려면 먼저 Orchestrator에게 모든 짝을 멈추게 하세요. 차례 도중에 커밋하면 짝이 끝나거나 검증을 다시 해야 할 수 있습니다. 질문 짝과 관찰 짝에서 묻는 네이티브 역할의 차례에는 시간 제한이 없어 그 역할이 다음 메시지를 보낼 때에야 짝이 멈출 수 있으므로, 커밋을 미룰 수 없으면 Orchestrator에게 그 짝을 취소하게 하세요. 그러면 그 역할은 짝 없이 초안이나 리뷰를 마칩니다. 초안은 다음 짝에서 이어 갈 수도 있습니다. ARC 기록을 거치지 않은 커밋 뒤에 `record_held`로 멈춘 짝은 취소만 할 수 있습니다.

#### 최종 단계의 수정

| 고치는 것 | 역할 | 흐름 |
|---|---|---|
| 최종 검증의 새 실패 | Implementer와 새 최종 Tester | 수정 → 재검증 |
| 최종 리뷰의 지적 | Implementer, 같은 Reviewer, 이미 끝난 최종 Tester | 수정 → 리뷰. Tester는 stage한 파일을 확인해야 할 때만 일합니다. |

1. Orchestrator가 지적과 후속 작업을 등록한 뒤 짝을 엽니다. `medium`과 `low` 리뷰 지적 중 무엇을 고칠지는 사용자가 정합니다.
2. 수정은 최대 3번입니다. Reviewer는 Implementer에게 최대 3번 질문할 수도 있으며, 답변은 수정 횟수에 넣지 않습니다.
3. 허용된 경로 안에서 새로 나온 `critical`과 `high` 지적은 같은 짝에서 이어서 고칩니다. 경로 밖이면 짝이 끝나고 Orchestrator가 알립니다. 새로 나온 `medium`과 `low` 지적은 `deferredFindingIds`에 모입니다. Orchestrator는 최종 수락 전에 이 지적들을 어떻게 할지 사용자에게 묻습니다.
4. 기존 파일의 내용만 바뀌었거나 모든 변경이 이미 stage되어 있으면 마지막 통과 뒤 짝이 바로 끝납니다. 그 밖에 파일을 추가하거나 삭제했거나, 이름의 대소문자만 바뀌었거나, 파일 모드가 바뀌었으면 짝이 `staging`으로 멈춥니다. Orchestrator가 알려 준 경로를 한 번 stage하고 재개하면, 최종 Tester가 stage한 파일을 한 번 확인합니다. 이 확인이 실패하면 같은 수정 한도 3번 안에서 이어서 고칩니다.
5. 리뷰 수정에서는 최종 Tester가 stage한 파일을 확인할 때만 검사를 실행합니다. 이 확인이 없었다면 `requiredChecksPassed`는 Reviewer가 현재 파일을 통과시켰다는 뜻일 뿐, 검사를 실행했다는 뜻이 아닙니다.

마지막 통과부터 커밋까지는 그 worktree에서 파일을 바꾸거나 커밋하지 마세요. 내용이나 HEAD가 마지막 통과 때와 다르면 ARC가 수락을 거부합니다.

#### plan 없는 작업

- plan 없는 작업에도 짝을 엽니다. 리뷰 수정은 Implementer → Tester → Reviewer 순서로 진행합니다. 동작을 바꾸지 않는 수정은 Tester를 건너뛸 수 있습니다.
- 이 작업에는 cooperative 기록이 없어서 ARC가 잘못된 수락을 막지 못합니다. Orchestrator가 수락 전에 짝의 결과, 파일 상태, 남은 지적, diff를 직접 확인합니다.
- 마지막 수정이 Tester를 건너뛰었으면, 최종 파일에서 필수 검사를 실행하지 않았으므로 통과하지 않은 것으로 표시됩니다. 이때 Orchestrator는 Reviewer의 통과와 파일 상태를 보고 판단합니다.

#### 초안을 쓰는 동안의 질문

설계, spec, plan을 쓰는 역할은 Orchestrator를 거치지 않고 다른 역할에게 물을 수 있습니다.

| 묻는 역할 | 답하는 역할 | 묻는 내용 |
|---|---|---|
| Architect 또는 Planner | Scouter | 승인된 폴더와, 허용한 경우 웹에서 하는 넓은 조사 |
| Planner | 승인된 spec이나 설계를 쓴 Architect | 승인된 문서의 내용만 |

1. Orchestrator가 초안을 배정할 때 짝을 엽니다. 이때 승인된 문서, 조사할 폴더, 웹 사용 여부를 정합니다.
2. 질문과 답이 번갈아 이어집니다. 어느 역할도 파일을 바꾸지 않습니다.
3. 초안이 준비되면 짝이 `passed`로 끝납니다. 초안은 최종 보고로 Orchestrator에게 전달됩니다. 짝 자체에는 수락할 것이 없습니다.
4. Architect가 승인된 문서를 바꿔야 하거나 근거가 서로 충돌한다고 답하면 짝이 끝나고 Orchestrator가 이어받습니다. 승인한 범위를 넘는 변경이면 사용자에게 묻습니다.

| 한도 | 기본값 | 바꾸는 방법 |
|---|---|---|
| Scouter에게 하는 요청 | 3번. 요청마다 질문 1~3개 | `limits.maxRequests`, 1~10 |
| Architect에게 하는 요청 | 3번. 요청마다 질문 1~3개 | 바꿀 수 없음 |
| Scouter의 답 하나에 읽는 횟수 | 약 30번 | `limits.maxReads`, 1~200. 지침일 뿐이며 ARC가 횟수를 세지는 않습니다. |
| 답 하나의 시간 | 20분 | 네이티브 역할이면 짝이 멈춘 뒤 1~60분 늘릴 수 있습니다. bridge이면 짝이 끝납니다. |

- 한도는 짝을 열 때만 정합니다. 재개로는 늘릴 수 없습니다. Scouter에게 더 물어야 하면 Orchestrator에게 짝을 끝내고 한도를 높인 다음 짝을 열게 하세요. 이미 쓴 요청은 계속 셉니다.
- 한도를 넘는 요청을 보내면 짝이 `request_limit_reached`로 끝납니다.
- 묻는 네이티브 역할이 자기 일을 하는 시간에는 제한이 없습니다. bridge는 차례마다 20분입니다.
- 네이티브 역할은 다음 질문을 최대 65분 기다립니다. 그 뒤에는 역할이 끝나고 짝은 열린 채로 남으며, 질문이 오면 Orchestrator가 다시 깨웁니다.
- Architect를 깨울 수 없어도 새 Architect를 만들지 않습니다. Orchestrator가 짝을 취소하고 질문을 직접 처리한 뒤 Architect 없이 새 짝을 엽니다.

#### 최종 리뷰 중의 검사 요청

최종 Reviewer는 검사를 실행하지 않습니다. plan 작업에서는 이미 끝난 최종 Tester에게 검사를 실행해 달라고 직접 요청할 수 있습니다.

1. Orchestrator가 최종 Reviewer를 배정할 때 짝을 엽니다. 이때 Reviewer가 요청할 수 있는 승인된 검사를 정합니다.
2. Reviewer는 요청마다 검사 하나를 요청합니다. Tester는 현재 파일에서 그 검사를 실행하거나 재현하고, 명령, 종료 코드, 증거 파일의 경로로 답합니다.
3. Reviewer는 답을 리뷰에 반영합니다. 리뷰가 준비되면 짝이 `passed`로 끝나고, 리뷰는 최종 보고로 Orchestrator에게 전달됩니다.

관찰은 이전 판정을 바꾸지 않고, 새 최종 검증으로 세지 않으며, Reviewer의 확인을 대신하지 않습니다.

- 요청은 최대 3번이며 바꿀 수 없습니다. 한 번 더 요청하면 짝이 `request_limit_reached`로 끝납니다. 전체 회귀는 실행하지 않습니다.
- Tester가 답 하나에 쓸 수 있는 시간은 60분입니다. 네이티브 Reviewer가 자기 일을 하는 시간에는 제한이 없고, bridge는 차례마다 20분입니다.
- 관찰 중에 파일이 바뀌면 그 답은 세지 않습니다. 짝이 `content_changed`로 멈추고, 재개하면 요청 횟수를 쓰지 않고 검사를 다시 실행합니다.
- bridge Tester가 실행되는 동안 허용된 경로 밖의 파일이 바뀌면 짝이 대신 `execution_failed`로 끝날 수 있습니다. Orchestrator는 파일이 바뀐 까닭을 먼저 확인합니다.
- 실행이 실패하거나 취소된 bridge Tester는 관찰이나 stage한 파일의 확인에 다시 쓸 수 없습니다(`member_not_ready`).
- submodule이 있거나, Git이 무시하지 않는 심볼릭 링크나 중첩 저장소가 있는 저장소에서는 ARC가 파일 상태를 읽지 못합니다. 이때 짝은 `record_held`(`fingerprint_unavailable`)로 멈추고, 재개해도 같습니다. Orchestrator가 짝을 취소하고 요청을 직접 처리합니다.
- Standalone에서는 어느 Tester를 지정했는지, Reviewer가 이미 일하고 있는지를 ARC가 확인하지 않습니다. 둘 다 Orchestrator가 확인합니다.

#### Standalone의 짝

Mixed 라우팅이 없어도 Claude CLI나 Codex CLI 호스트 하나의 네이티브 역할끼리 짝으로 일할 수 있습니다. 흐름과 한도는 같습니다.

1. Orchestrator가 먼저 짝을 열고, 받은 token을 넣어 역할을 켭니다.
2. 켠 직후 `attach`로 역할을 연결합니다. Claude에서는 agent ID, Codex에서는 thread ID를 씁니다. 역할은 같은 token을 계속 씁니다.
3. Tester처럼 나중에 시작하는 역할은 차례가 왔을 때 같은 방법으로 켜고 연결합니다.
4. 이미 연결한 역할을 다시 깨울 때는 `attach`가 새 token을 돌려줍니다.

- ARC 기록이 있는 작업에서는 첫 결과가 Implementer의 ID를 최대 5분 기다립니다. 그 뒤에는 짝이 `native_absent`로 멈추고, `attach`하면 이어집니다.
- bridge 역할은 들어갈 수 없습니다(`standalone_native_only`).
- Standalone에는 디스패치 기록이 없습니다. 같은 일을 맡은 두 번째 역할이나 너무 이른 최종 Reviewer를 ARC가 막지 않으며, 동시 실행 자리는 짝의 것만 셉니다. 나머지는 Orchestrator가 직접 확인합니다.
- 작업에 ARC 기록이 없으면 ARC가 잘못된 수락도 막지 못합니다. [plan 없는 작업](#plan-없는-작업)의 확인 방법을 따릅니다.
- Mixed 라우팅 설정이 있지만 손상되었으면 짝을 열지 않습니다(`activation_unverified`).

#### `arc-pair` 서버와 권한

ARC는 `arc`가 등록된 Claude Code와 Codex에 stdio 서버 `arc-pair`를 함께 등록합니다. 도구는 `pair_send`와 `pair_wait` 둘뿐이며, 파일 편집이나 명령 실행 기능은 없습니다. Windows, Gemini, Grok에는 등록하지 않습니다. 직접 만든 `arc-pair` 항목은 그대로 두며, 이때 그 호스트의 네이티브 역할은 짝에 들어갈 수 없습니다.

| 플랫폼 | 추가되는 권한 | 되돌리는 방법 |
|---|---|---|
| Codex | `config.toml`의 `[mcp_servers.arc-pair]`에 `default_tools_approval_mode = "approve"`를 넣습니다. 이 서버의 두 도구만 승인 창 없이 실행되며, 다른 서버와 도구에는 영향이 없습니다. | 값을 `"prompt"`로 바꾸세요. ARC는 처음 등록할 때만 이 값을 쓰고, 이후에는 바꾼 값을 유지합니다. |
| Claude Code | `settings.json`의 `permissions.allow`에 `mcp__arc-pair__pair_send`와 `mcp__arc-pair__pair_wait`를 더합니다. 다른 도구를 허용하거나 `defaultMode`를 바꾸지 않습니다. | 두 규칙을 지우세요. ARC는 지운 규칙을 다시 넣지 않습니다. |

- 권한을 되돌리면 호스트가 도구 호출마다 승인을 요구할 수 있고, 답이 없으면 짝이 멈출 수 있습니다.
- ARC는 Claude Code 세션 밖의 터미널에서 설치하세요. Claude Code는 세션 안에서 실행한 등록을 거부하며, ARC는 이유를 `inside_client_session`으로 표시합니다.
- 등록을 바꾼 뒤에는 새 세션을 여세요.
- 짝 기록은 `~/.arc/pairs`에 있습니다. 같은 사용자 권한으로 실행되는 프로세스는 이 폴더에 직접 쓸 수 있으며, ARC는 이를 막지 못합니다. 짝 token은 역할 혼동을 막는 장치이며 신원 증명이 아닙니다.

#### 짝이 멈췄을 때

Orchestrator가 아래 행동을 하고 재개합니다. 끝난 짝은 재개할 수 없습니다.

| 이유 | 행동 |
|---|---|
| `requested` | 멈춘 목적인 커밋 등을 끝낸 뒤 재개합니다. |
| `staging` | 알려 준 경로만 stage하고 재개합니다. 최종 단계의 수정이 마지막으로 통과한 뒤라면, 이어서 최종 Tester가 stage한 파일을 한 번 확인합니다. |
| `native_absent` | 네이티브 역할을 다시 연결(`attach`)하고 새 token으로 깨웁니다. Standalone의 첫 `attach`는 새 token을 주지 않으므로 역할이 가진 token을 그대로 씁니다. |
| `turn_overdue` | 차례 시간을 1~60분 늘리거나 취소합니다. |
| `out_of_scope_change` | 범위 밖 파일을 누가 바꿨는지 확인하고 메모를 남겨 재개합니다. 재개하면 현재 내용이 새 기준이 됩니다. |
| `content_changed` | Architect에게 묻는 중에 나온 `reference_changed`는 승인된 문서가 바뀌었다는 뜻입니다. 승인된 내용으로 되돌리고 재개합니다. 새 내용이 승인되었으면 취소하고 그 내용으로 새 짝을 엽니다. 관찰 짝에서는 Tester가 검사하는 동안 파일이 바뀐 것입니다. 까닭을 확인하고 재개하면 검사를 다시 실행합니다. 수정 짝에서는 검증 중에 파일이 바뀐 것입니다. 재개하면 다시 검증합니다. 최종 단계의 수정이 이미 통과했고 stage한 파일의 확인을 기다리던 중이라면, 통과한 내용으로 되돌리고 stage한 뒤 재개합니다. 되돌릴 수 없으면 취소합니다. |
| `baseline_worktree`, `deferred_overlap` | 역할이 알린 문제를 해결하고 메모를 남겨 재개합니다. |
| `secret_detected` | 비밀값이 넘어가지 않도록 원인을 없애고 메모를 남겨 재개합니다. |
| `environment_blocked` | 로그인 만료처럼 표시된 원인을 해결합니다. `worktree_busy`는 같은 worktree에서 네이티브 Implementer가 일하고 있어 질문 짝이나 관찰 짝의 bridge 역할을 시작할 수 없다는 뜻입니다. 그 Implementer가 끝난 뒤 재개합니다. 역할이 알린 문제이면 메모도 남깁니다. 해결할 수 없으면 취소합니다. |
| `capacity_exhausted` | 동시 실행 자리를 비우고 재개합니다. |
| `relay_lost` | 전달 프로그램이 두 번 중단됐습니다. 상태를 확인하고 재개합니다. |
| `delivery_uncertain` | bridge가 차례를 받았는지 확실하지 않습니다. 실제로 시작한 경우에만 재개할 수 있고, 아니면 취소합니다. |
| `record_held` | ARC 기록이 요청을 거부했거나 HEAD가 바뀌었습니다. 표시된 원인을 해결하고 재개합니다. 기록을 거치지 않은 커밋이 원인이면 취소합니다. 저장소에 submodule이 있거나 Git이 무시하지 않는 심볼릭 링크나 중첩 저장소가 있어 관찰 짝이 `fingerprint_unavailable`로 멈춘 때에도 취소합니다. |

#### 짝 중단과 되돌리기

- 짝 하나를 중단하려면 Orchestrator에게 취소하게 하세요. 짝을 취소해도 바뀐 파일은 남습니다. 짝에 든 디스패치 하나를 취소해도 짝 전체가 끝납니다.
- 짝 없이 일하려면 Orchestrator에게 그렇게 말하세요. 그러면 Orchestrator가 역할을 각각 배정하고 결과를 기존 방식으로 전달합니다.
- 추가된 권한을 되돌리려면 [`arc-pair` 서버와 권한](#arc-pair-서버와-권한)을 보세요.
- 짝이 없는 버전으로 돌아가려면 [업그레이드와 다운그레이드](#업그레이드와-다운그레이드)를 보세요.

### Watch

대화형 터미널에서 `arc watch`를 실행합니다. Claude와 Codex 세션을 지원합니다. Gemini와 Grok은 사용할 수 없음으로 표시되며 worktree 활동에 포함되지 않습니다. 기록과 출력 옵션은 `arc watch --help`로 확인하세요.

| 항목 | 동작과 한계 |
|---|---|
| 선택 | 지켜볼 플랫폼을 체크합니다. 지원되는 플랫폼은 모두 기본으로 체크됩니다. 지원되지 않는 플랫폼은 표시되지만 체크할 수 없습니다. 아무 플랫폼도 체크하지 않고 확인하면 거부됩니다. Back, Escape, EOF는 0으로 종료합니다. 메뉴에서 Ctrl-C는 130으로 종료합니다 |
| Worktree 선택기 | 각 행은 경로, 브랜치 또는 detached HEAD, 최근 세션 활동을 보여 줍니다. 최근 활동이 없는 worktree도 선택할 수 있습니다. 그런 행은 색상으로 흐리게 표시되고, 색상이 없으면 `(no recent activity)` 라벨이 붙습니다. |
| 소스 | 지원 플랫폼의 대화 기록과 디스패치 lease/산출물. Codex Desktop 세션은 제외됩니다. |
| 범위 | Watch는 선택한 Git worktree 하나, 또는 Git 밖에서는 현재 디렉터리를 따라갑니다. 선택기는 위치와 상관없이 연결된 worktree를 나열하고 현재 worktree를 기본 선택합니다. 다른 worktree는 선택 범위 밖입니다. 이벤트는 발생 시점의 세션 작업 디렉터리를 사용합니다. 디스패치는 워크플로 대상이나, 디스패치 산출물에 연결된 범위 내 세션으로 매칭됩니다 |
| Anchor | 디스패치 기록은 Mixed anchor 홈에서 읽습니다. 후보가 여러 개면 watch는 `dispatch store ambiguous`를 표시하고 다른 소스는 계속 보여 줍니다. |
| 표시 | 메시지, SKILL·PLUGIN 줄, 디스패치 기록, 파일 변경. USER, AGENT, PROMPT 메시지는 전체가 표시되며, 역할을 알면 메시지 위 줄에 역할 배지가 따로 표시됩니다. EDIT/CREATE/DELETE는 모든 경로를 나열합니다. 경로가 둘 이상이면 `•` 항목으로, 하나면 글머리 기호 없이 표시합니다. CREATE와 EDIT는 줄 수를 알 수 있으면 파일 이름 뒤에 추가되고 삭제된 줄 수를 보여 줍니다. 다른 이벤트는 한 줄로 표시합니다. |
| 숨김 | 도구·명령 출력, 스킬 정의·인자, MCP 인자·결과를 숨깁니다. ARC 서버 도구 호출은 예외로 명령과 허용 목록에 있는 식별자만 표시합니다. 추론은 verbose에서만 표시합니다. 비밀 정보 마스킹은 JSON에서도 완전하지 않습니다. |
| 읽기 전용 | 제한된 Git 탐색·나열 외에는 네트워크나 CLI를 쓰지 않으며, 쓰기도 하지 않습니다 |
| 화면 | TTY에서 Watch는 기본으로 전체 화면으로 열립니다. 위로 스크롤하면 현재 위치를 유지하고 상태 블록 위에 `Jump to bottom (click)`이 표시됩니다. 이 안내를 클릭하거나 End를 누르면 새 이벤트를 다시 따라갑니다. 종료 시 최근 이벤트를 최대 5000개까지 터미널에 다시 출력합니다. `--inline`, `--json`, 비 TTY 출력, `TERM=dumb`에서는 기존 스크롤 출력을 사용합니다. TTY/너비에 맞춰 메시지와 파일 목록을 줄바꿈합니다. TTY에서는 하단 상태 블록에 지켜보는 경로가 표시되고, 턴이 진행 중이면 그 아래 `working…`이 표시됩니다. `working…`은 인터럽트 후 또는 5분 동안 활동이 없으면 사라집니다. JSON v1은 메시지 줄과 절대 경로를 보존합니다. 그 밖의 텍스트는 1000 코드 포인트로 제한됩니다. TTY에서 Watch가 비정상 종료되면 터미널을 복구하며, 번호가 `n`인 신호로 종료되면 종료 코드는 `128+n`입니다. |
| 키 | 전체 화면에서는 마우스 휠, ↑/↓, PgUp/PgDn, Home, End로 스크롤합니다. Ctrl-L은 TTY에서 화면을 지우며, 전체 화면에서는 보관된 이벤트 기록도 비웁니다. Watch 중 Ctrl-C나 종료 신호는 상태 코드 0으로 종료합니다. |
| 시작과 기록 | 플랫폼을 선택하면 시작 요약에 범위, 브랜치, 플랫폼, 키가 표시됩니다. 이벤트는 그 아래에 나타납니다. |
| 셸 감지 | Git 파일 목록과 메타데이터로 수정을 추정하며, 외부 수정이나 중복 가능성도 포함됩니다. 파일 내용은 바뀐 줄을 셀 때만 읽습니다. 무시된 경로, 바뀌지 않은 fingerprint, Git이 아닌 루트는 놓칩니다. 파일이 20,000개를 넘거나 목록 조회가 세 번 연속 실패하면 셸 감지를 끕니다. 추정된 JSON 이벤트에는 `inferred:true`가 붙습니다. |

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
11:58:30 CODEX  EDIT     app/docs/testing.md +12 -35
11:58:31 CODEX  AGENT    Updated the test guide.
```

#### 이벤트 종류

메시지와 턴 수명 주기

| KIND | 의미 |
|---|---|
| USER | 사용자 메시지 |
| AGENT | 에이전트 메시지(알려진 경우 ARC 역할 접두어), 또는 역할 짝의 메시지와 상태 변화 |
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
| EDIT | 파일 수정; Claude의 수정은 성공했을 때 표시되고, 실패하면 TOOL!만 표시 |
| CREATE | 파일 생성 |
| DELETE | 파일 삭제 |
| TOOL | 도구 호출 |
| SKILL | 스킬 호출; Codex의 스킬 전용 읽기는 턴별로 중복 제거; verbose에서는 CMD도 표시 |
| PLUGIN | 플러그인 호출 |
| TOOL! | 도구 실패 |

CREATE는 새 파일의 줄 수를 `+12`처럼 보여 줍니다. EDIT는 추가된 줄과 삭제된 줄을 `+12 -35`처럼 보여 주고, 0인 쪽은 뺍니다. 한 줄을 고치면 `+1 -1`입니다. 숫자는 그 파일을 그때 한 번 바꾼 양이며, 누적 합계가 아닙니다. DELETE에는 숫자가 없습니다.

셸 감지로 찾은 변경에도 숫자가 나옵니다. Watch는 파일 내용을 메모리에 두고, 바로 전 검사 때 읽은 내용과 비교합니다. 그래서 watch를 켜기 전에 이미 고친 파일이 있거나 중간에 `git add`나 커밋을 해도 숫자는 달라지지 않습니다. 두 검사 사이에 한 파일을 여러 번 고치면 한 줄로 나오고, 숫자는 두 검사 사이의 순변화입니다. 넣었다가 다시 지운 줄은 세지 않습니다. 파일 내용은 디스크에 저장하지 않습니다.

셸 감지에서 다음 경우에는 파일 이름만 표시합니다.

- 이전 내용이나 지금 내용을 모를 때. 파일을 읽지 못했거나 읽는 동안 파일이 바뀐 경우입니다.
- 바이너리 파일, UTF-8이 아닌 파일, 심볼릭 링크이거나 그 아래에 있는 파일일 때.
- `touch`나 권한 변경처럼 바뀐 줄이 없을 때.
- 파일이 1 MiB보다 크거나, 지켜보는 모든 worktree의 보관 내용이 64 MiB를 넘게 될 때.
- 다른 줄이 너무 많거나, 한 번의 검사에서 파일을 비교하는 시간이 모두 합쳐 0.2초를 넘을 때.

세션 기록에서 읽은 변경은 기록으로 줄 수를 알 수 없으면 파일 이름만 표시합니다. 노트북 수정, 이전 내용이 기록에 없는 파일 덮어쓰기가 그렇습니다. 기록에 diff가 없을 때는 일치하는 부분을 모두 바꾼 수정과, MultiEdit 한 번으로 여러 곳을 고친 수정도 파일 이름만 표시합니다.

Claude의 다른 수정은 기록에 diff가 없으면 수정 전후의 텍스트를 비교해 줄 수를 셉니다. 수정한 텍스트가 줄 중간에서 시작하거나 끝나면 이 숫자는 실제 변경과 조금 다를 수 있습니다. 텍스트만으로 셀 수 없는 것이 분명하거나 다른 줄이 너무 많으면 파일 이름만 표시합니다. 이 숫자는 `--json`과 `arc_watch_events`에는 나오지 않으며, 이 둘은 파일 내용을 읽지 않습니다.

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

역할 짝의 AGENT 줄은 `~/.arc/pairs`의 짝 기록에서 읽습니다. 메시지에는 보낸 역할과 받는 역할, 그리고 내용만 나옵니다. 기본 화면은 긴 글을 400자로 줄이고 지적을 다섯 개까지 보여 주며, verbose는 전부 보여 줍니다. 열림, 멈춤, 재개, 끝남을 알리는 줄에는 짝 ID가 나옵니다. 시작할 때는 최근 10분의 일을 `--tail` 안에서 보여 줍니다. 짝의 worktree가 범위 안에 있고 역할 중 하나라도 선택한 플랫폼에서 실행되면 표시합니다. 메시지는 보낸 역할의 플랫폼을 선택했을 때만 나옵니다. 이 줄의 Markdown은 렌더링하지 않습니다.

`--json`과 `arc_watch_events`에서 짝 이벤트는 `kind: "pair"`, `source: "pair"`이고 `pairId`, `pairKind`, `pairEvent`(`opened`, `message`, `paused`, `resumed`, `ended`), `seq`, `from`, `to`, `messageKind`, `result`, `reason`, `taskId`가 더해집니다. 값이 없는 필드는 빠집니다.

역할이 쓴 `arc-pair-message` 블록과 relay의 차례 안내는 표시하지 않으며, 짝 token은 가립니다. 성공한 `pair_send`와 `pair_wait` 호출은 verbose에서만 보입니다.

TTY에서 색상이 켜져 있으면 watch는 AGENT와 PROMPT 메시지의 Markdown을 렌더링합니다. `NO_COLOR`, 파이프 출력, `--json`은 Markdown 원문을 유지합니다.

### 워크플로 계약

대화 Orchestrator가 라우팅, 승인, 통합, 수락, 커밋을 맡습니다. 설계 깊이와 검증 위험은 따로 분류합니다.

#### 난이도

작업을 시작하기 전에 Orchestrator는 요청을 일곱 난이도 중 하나로 분류하고, 난이도와 그 근거를 브리핑합니다.

![난이도](images/difficulty-levels.svg)

| 난이도 | 조건 | 흐름 |
|---|---|---|
| L0 Lookup | 파일 수정 없는 질문이나 조사만 | 간단한 질문은 직접 답하고, 조사와 저장소 탐색은 Scouter에게 배정 |
| L1 Spike | 질문과 방법을 정의할 수 있는 실현 가능성·동작 탐색이며, 제품 변경을 남기지 않음 | 질문과 방법 승인 → 탐색 → 보고 → 후속 구현 재분류 |
| L2 Direct | 직접 경로 확인을 통과하는 작고 위험이 낮은 변경 하나 | Orchestrator가 직접 수정 |
| L3 Small | 변경 단위 하나와 검증 경로 하나이며, 열린 결정, 의존 단계, 컴포넌트 간 공유 상태, 수명 주기·통합 순서 문제가 없음. 동작 변경도 해당될 수 있음. 보안, 권한, 공개 인터페이스, 데이터 손실, 마이그레이션은 제외 | 브리핑 동의로 범위 승인 → 새 Implementer가 TDD로 수행 → 새 Tester. 위험도에 따라 Reviewer 추가 |
| L4 Scoped | 열린 결정이나 Small에서 제외되는 영역(보안·권한, 공개 인터페이스, 데이터 손실·마이그레이션)만이 Small을 막음 | Architect가 짧은 설계 작성 → 설계 승인 → Implementer |
| L5 Planned | 의존 단계, 컴포넌트 간 통합이나 공유 상태, 수명 주기·통합 순서 문제, 또는 여러 검증 경로 | 짧은 설계 → plan → plan 승인, 설계를 plan과 함께 커밋 |
| L6 Architectural | 여러 작업이 새 계약을 공유해야 하거나, 저장 데이터 형식·마이그레이션·공개 인터페이스가 바뀜 | 시작 확인 → spec → spec 승인 → plan → plan 승인 |

조건을 모두 만족하는 첫 난이도를 고릅니다. 모든 조건을 만족하는 난이도가 없으면 L5 Planned입니다.

이 업그레이드 전에 시작한 워크플로에서 `Planned` 문서 세트에 plan만 있으면 보류될 수 있습니다. 새 워크플로를 시작하세요.

#### 승인부터 수락까지

![분류와 승인부터 구현, 검증, 리뷰, 수락까지의 워크플로 게이트와 검증 실패 시 복구 루프](images/workflow-gates.svg)

Architect가 설계와 첫 완성 spec을 작성합니다. Planner가 첫 완성 plan을 작성합니다. 첫 필수 문서를 작성하기 전에 소스와 명시적인 대상 선택을 확인합니다. 리뷰를 위해 저장하기 전에 대상을 준비합니다. 승인된 문서 집합마다 워크플로 하나를 사용합니다. 각 집합에는 spec(Architectural) 또는 설계(Planned) 하나와 plan 하나 이상을 포함하며, 최대 16개 문서를 계획 커밋 하나에 담습니다. `init` 뒤에는 plan을 추가할 수 없습니다. 구현을 인계하기 전에 승인된 문서, 문서 커밋, 실제 작업 공간을 확인합니다. 대상에는 현재 체크아웃, 새 작업 브랜치, 각 플랫폼의 관리 worktree가 있습니다.

소유권, 입력, 수락된 선행 작업, 용량을 확인한 뒤 준비된 최상위 작업마다 새 Implementer를 배정합니다. 동시성·런타임 한도 안에서 슬롯을 예약합니다. 같은 파일을 동시에 수정하지 않도록 합니다. 전문 역할은 Orchestrator에게 보고하고, Orchestrator는 수락 후 의존 작업을 풀어 주며 진행에 따라 준비 상태를 다시 평가합니다.

위험이 낮은 작업은 집중 확인을 사용하며, cooperative plan의 각 작업에는 Tester 확인이 필요합니다. 계획 작업에서는 최종 Reviewer가 시작하기 전에 사용자가 기존 실패마다 처리 방법을 결정합니다. 일반·중대한 작업은 새 Tester의 검증과 기준별 증거가 필요합니다. 계획된 각 작업을 수락하고 집중 커밋을 만들거나 변경 없음을 기록합니다. 중대한 계획 작업은 작업 수락 후 전체 변경 Reviewer 리뷰를 받습니다. 중대한 비계획 작업은 수락 전에 Reviewer 리뷰를 받습니다. 검증이 실패하면 영향받는 작업을 보류하고, 실패를 확인·해결한 뒤 다시 검증하고 진행합니다.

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

### Bridge 계약

| 계약 | 결과와 운영 영향 | 게이트 |
| --- | --- | --- |
| Claude 쓰기 역할 | 기록된 샌드박스를 사용하고 `.git` 쓰기를 거부합니다. 안전하지 않거나 읽을 수 없는 프로젝트 설정은 `permission_scope_unverified`로 보류됩니다. 실측 증거는 macOS의 Claude 2.1.327입니다. Windows에서는 이 역할에 내장 셸이 없습니다. 명령은 ARC 명령 도구를 통해 Codex CLI 샌드박스 안에서 실행하며, Codex CLI와 Claude Code 2.1.358 이상이 필요합니다. | G1 `pass` |
| Codex 하위 생성 | 하위 에이전트 생성이 감지된 rollout은 `delegation_observed`로 실패합니다. | G3 `pass` |
| Codex 경로 | G4가 실패하면 `permission_scope_unverified`로 보류됩니다. | G4 `pass` |
| Gemini 역할 | Implementer와 Tester는 `permission_scope_unverified`로 보류됩니다. 읽기 역할은 계속 지원됩니다. | GG1 `fail` |
| Grok 쓰기 역할 | 디스패치별 샌드박스 프로필과 검증된 `ProfileApplied` 이벤트가 필요합니다. 실측 증거는 macOS의 Grok 1.0.89입니다. 목록에 없는 홈 경로, 세션 파일, 임시 디렉터리는 계속 쓸 수 있습니다. 읽기와 네트워크 접근은 허용됩니다. | GK1 `pass` |
| 버전 | 라우팅은 CLI 버전을 보고합니다. Configure와 Status는 레지스트리의 지원 범위를 사용하며, Configure는 범위를 벗어난 composite 플랫폼 선택을 막습니다. | — |
| 대상 홈 확인 | Gemini나 Grok 호스트에서 bridge prepare/run/resume은 대상 홈을 확인합니다. 거부되면 `host_sandbox_blocked`, 홈이 없으면 `activation_unverified`로 보류되고, 정리에 실패하면 `residualPaths`를 보고합니다. 확인 범위는 홈 디렉터리 자체입니다. 이는 게이트 동작이며, Grok 세션에서는 여전히 ARC 워크플로를 실행할 수 없습니다. | — |
| 하위 가드 | `ARC_BRIDGE_CHILD`는 라우팅 명령을 막습니다. 셸에서 플랫폼 CLI를 실행하는 것은 `delegation_observed` 감지 범위 밖입니다. bridge 자식 세션은 ARC MCP가 꺼진 상태로 시작합니다. | — |

Windows에서 CLI 샌드박스에 의존하는 bridge 역할은 최신 Windows 11 빌드에서, 그 PC의 샌드박스 확인을 통과한 뒤에만 시작합니다. Windows 11 24H2 빌드 26100.9278 이상이나 25H2 빌드 26200.9278 이상이 필요합니다. 실측 증거는 Windows 11 26H2 빌드 26300.10251, Codex CLI 0.180.0, Claude Code 2.1.358입니다.

| Windows의 위임 대상 | 역할 | 상태 |
| --- | --- | --- |
| Codex | 모든 역할 | 확인을 통과하면 쓸 수 있습니다. |
| Claude | Implementer, Tester | 확인을 통과하면 쓸 수 있습니다. Codex CLI를 `PATH`에서 찾을 수 있어야 하지만 Codex에 로그인할 필요는 없습니다. Claude Code 2.1.358 이상이 필요합니다. |
| Claude, Gemini | Scouter, Architect, Planner, Reviewer | CLI 샌드박스에 의존하지 않으므로 이 확인을 하지 않습니다. |
| Grok | 모든 역할 | `platform_sandbox_unmeasured`로 보류됩니다. |
| Gemini | Implementer, Tester | `platform_sandbox_unmeasured`로 보류됩니다. |

확인은 `prepare-dispatch`나 `resume`에서 한 번, CLI를 시작하기 직전에 다시 한 번 실행합니다. 한 번에 최대 10초가 걸립니다. 임시 폴더를 만들어 샌드박스 안에서 쓰기, 연결, 읽기를 시도하고 허용된 것만 되는지 확인합니다. 결과가 분명하지 않으면 역할을 시작하지 않습니다.

| Windows의 보류 사유 | 조건 |
| --- | --- |
| `windows_sandbox_unsupported` | Windows 빌드가 26100보다 낮습니다. |
| `windows_sandbox_check_failed` | 확인에서 필요한 격리를 확인하지 못했습니다. 안내 문구에 실패한 항목이 나옵니다. Implementer와 Tester에서는 `PATH`에 worktree 안의 폴더가 있거나 CLI가 worktree 안에 설치된 경우도 해당합니다. |
| `sandbox_cli_required` | Claude Implementer나 Tester에 필요한 Codex CLI를 찾지 못했습니다. |
| `cli_version_unsupported` | Claude Implementer나 Tester에서 Claude Code가 2.1.358보다 낮거나 버전을 읽을 수 없습니다. |

보류되는 Grok과 Gemini 역할의 안내 문구는 `Delegating this role to <platform> on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone.`입니다. 네이티브 역할과 Standalone은 이 보류들의 영향을 받지 않습니다.

Windows에서 쓸 수 있는 역할에는 다음 한계가 있습니다.

- **읽기**: 명령이 사용자의 홈 폴더를 읽을 수 있습니다. Claude Implementer와 Tester의 명령은 `~/.claude` 같은 CLI 홈 폴더를 읽을 수 없습니다. Codex Implementer와 Tester는 시작할 때 있는 Claude의 `.credentials.json`과 Codex의 `auth.json` 파일을 읽을 수 없습니다. Codex 읽기 전용 역할에는 이 차단이 없습니다. Claude 파일 도구의 전체 읽기 범위는 측정하지 않았으며, 다른 OS와 마찬가지로 샌드박스가 아니라 Claude Code 자체 권한이 이 범위를 제한합니다. 명령이 외부 호스트에 직접 연결할 수는 없지만, 역할이 읽은 출력은 그 역할의 모델로 전달됩니다.
- **임시 폴더**: Codex 읽기 전용 역할은 샌드박스 전용 임시 폴더에 쓸 수 있습니다. 이 폴더는 명령 하나가 실행되는 동안에만 있고, 명령이 끝나면 지워집니다.
- **끝에 공백이 있는 `.git ` 경로**: Claude 파일 도구가 이 경로에 쓰지 못하는지는 확인되지 않았습니다. 시도했을 때 도구는 거부했습니다. 실행 뒤의 제어 파일 비교는 그대로 적용됩니다.
- **`apiKeyHelper`**: 사용자 설정의 `apiKeyHelper`로 로그인하는 경우 Claude Implementer와 Tester가 로그인하지 못할 수 있습니다.
- **Git Bash**: Git Bash와 다른 msys 프로그램은 샌드박스에서 시작되지 않습니다. `git.exe`는 동작합니다. Bash가 필요한 확인은 호스트에서 실행하세요.
- **속도**: Claude Implementer와 Tester의 명령은 하나마다 약 0.3초, PowerShell은 약 1초가 더 걸립니다. 큰 `npm install`과 빌드는 측정하지 않았습니다.

Linux에서는 기본 설정 `kernel.apparmor_restrict_unprivileged_userns=1`인 Ubuntu 24.04 CI runner에서 Claude 샌드박스 명령이 실행되지 않았습니다. ARC는 이 설정을 바꾸지 않습니다.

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

Orchestrator는 그 bridge 디스패치를 검증하는 데 필요한 접근만 요청합니다.

Orchestrator는 모든 모드에서 bridge Tester를 `prepare-dispatch`하기 전에 `Access check` 목록을 작성합니다. brief의 각 명령과 동작 확인마다 외부 도메인, 브라우저 사용, 쓰는 경로, 호스트 전용 작업을 기록하며, 알 수 없으면 `unknown`으로 씁니다. 기본 부여는 loopback과 툴체인 preset만 포함하므로 이 점검의 증거가 아닙니다. 외부 도메인은 `full`이 아니라 `network: "domains"`와 정확한 이름으로 요청합니다. 브라우저는 `agent-browser`에는 `browser-cdp`, Playwright client에는 `browser-playwright-chromium`으로 요청하며, Tester는 브라우저를 직접 실행하지 않습니다. `browser-cdp`는 macOS와 Linux에서, `browser-playwright-chromium`은 macOS에서만 요청할 수 있고, Windows에서는 둘 다 보류됩니다. `--cdp`로 파일 다운로드 저장, 비밀 환경 변수, 프록시를 쓰지 않는 명령처럼 부여로 해결되지 않는 항목은 brief에 호스트 전용으로 적습니다.

#### 플랫폼 기본값

| 대상 | 읽기 역할 | Implementer | Tester |
| --- | --- | --- | --- |
| Claude | Scouter는 `--allowedTools WebFetch,WebSearch`를 사용합니다. Architect, Planner, Reviewer에는 Bash가 없습니다. | scratch와 기본 preset. macOS와 Linux에서는 D2′ 샌드박스를 적용하고, `Edit(./.git/**)`와 샌드박스 `denyWrite`가 Git을 보호합니다. loopback bind는 macOS에서 확인되었습니다. Windows에서는 내장 셸이 없습니다. 명령은 ARC 명령 도구를 통해 Codex CLI 샌드박스 안에서 실행하며, 이 샌드박스의 프로필은 명령이 `.git`을 읽기만 할 수 있게 합니다. Codex CLI와 Claude Code 2.1.358 이상이 필요합니다. | 같은 기준에 역할과 게이트가 허용하는 도메인·서비스 요청을 더합니다. |
| Codex | 기존 인자 유지. 웹 조회는 `--search`로 동작합니다. | scratch와 기본 preset을 쓰는 `workspace-write`. 실효 네트워크 접근이나 등록된 경로·소켓이 허용되면 권한 프로필이 적용됩니다. Windows에서는 항상 권한 프로필이 적용됩니다. | 같은 기준에 역할과 게이트가 허용하는 도메인·서비스 요청을 더합니다. |
| Gemini | 기존 읽기 역할 bridge 유지. | 보류. | 보류. |
| Grok | 기존 인자 유지. 내장 읽기 전용 모드는 강제를 보장하지 않습니다. | 기존 디스패치별 샌드박스. `toolAccess` 미측정. | Implementer와 동일. |

#### 도구 범주

● 필요, ○ 가끔 필요, – 해당 없음. 필요 여부는 접근 허용 여부와 따로 기록합니다.

| ID | 범주 | 읽기 / Implementer / Tester | 처리 |
| --- | --- | --- | --- |
| C1 | 임시 파일 | – / ● / ● | M1 scratch. |
| C2 | 패키지·툴체인 캐시 | – / ● / ● | M2 `caches`는 npm, Python, uv를 확인했습니다. Codex·Claude에서 `gradle`, `maven`, `go`, `cargo`, `dotnet`, `bundler`, `deno`, `pnpm`, `poetry`, `uv`는 모두 `conditional`입니다. |
| C3 | 의존성 설치와 원격 fetch | – / ○ / – | M7 호스트 전용. |
| C4 | 브라우저와 테스트 러너 | – / ○ / ● | M6 CDP. Playwright 호스트 연결은 성공했고 샌드박스 내 실행은 실패했습니다. Chromium 호스트 서비스의 격리를 측정했습니다. Firefox와 WebKit은 측정 범위 밖이었습니다. Cypress는 M7. |
| C5 | 로컬 TCP 서비스 | – / ○ / ● | M4 `loopback`. |
| C6 | Unix 소켓 | – / ○ / ● | M4는 네트워크가 켜지면 scratch 소켓을 자동 허용. 등록 ID 0개. |
| C7 | Docker, Colima, SSH agent, GPG agent | – / – / ○ | M5 절대 허용 안 함. Docker 소켓 거부 확인. |
| C8 | 자체 서버 bind | – / ○ / ● | Implementer·Tester bridge 기본 `loopback`, 그 밖은 요청. |
| C9 | CLI 인증·설정 읽기 | ○ / ● / ● | 기존 동작 유지. `domains`에서는 M5 읽기 제한. |
| C10 | CLI 인증·설정 쓰기 | – / – / – | M5·M7. `~/.codex` 쓰기 차단. |
| C11 | 언어 서버와 빌드 데몬 | – / ○ / ○ | M2 `daemon-off`. 효과 미측정. |
| C12 | 프로세스 조회와 시그널 | – / ○ / ○ | 자기 하위 프로세스에 대한 시그널은 허용. 다른 프로세스 조회는 M7. |
| C13 | 파일 감시와 EMFILE | – / ○ / ○ | M2 `polling`. 재귀 `fs.watch`는 실패. |
| C14 | `.git` 쓰기 | – / – / – | M5, Codex 프로필 보호, Git 쓰기는 M7. |
| C15 | Keychain, GUI, OS 서비스 | – / – / – | M5. Keychain 작업은 M7. |
| C16 | 텔레메트리와 업데이트 확인 | – / ● / ● | M2 `base`에서 비활성화. agent-browser 버전 확인은 차단. |
| C17 | 대화형 프롬프트 | – / ○ / ○ | M2 `base`와 요청 가능한 `ci`에서 `GIT_TERMINAL_PROMPT=0`. |
| C18 | 오래 실행되는 백그라운드 프로세스 | – / ○ / ● | 디스패치 동안 허용. 종료 상태에서 프로세스 그룹을 종료. |
| C19 | 증거 산출물 | – / ○ / ● | M1 `evidence/`에서 산출물 디렉터리로 복사. |
| C20 | 읽기 역할 웹 조회 | ● / – / – | Claude Scouter 웹 도구 허용. 기존 Codex 동작 유지. |
| C21 | 읽기 역할 도구 실행 | ● / – / – | 기존 역할 도구 범위 적용. |

#### 접근 메커니즘

| 메커니즘 | 허용 요약 |
|---|---|
| M1 scratch | 역할별 전용 scratch 디렉터리 |
| M2 env preset | 환경 변수 preset |
| M3 등록 경로 | 등록 디렉터리 쓰기 |
| M4 네트워크와 Unix 소켓 | 네트워크와 Unix 소켓 |
| M5 절대 허용 안 함 | 민감한 쓰기와 소켓 차단 |
| M6 호스트 서비스 | Tester용 브라우저 호스트 서비스 |
| M7 호스트 전용 | Orchestrator가 호스트에서 실행하는 확인 |

**M1 scratch**

- 허용:
  - Claude 또는 Codex bridge 쓰기 역할마다 `tmp/`, `cache/`, `sock/`, `evidence/`가 있는 0700 scratch.
  - 임시 파일은 `ARC_SCRATCH_DIR`, 보관할 파일은 `ARC_EVIDENCE_DIR`를 사용합니다.
- 주요 한계:
  - Claude는 현재 사용자 소유의 `/private/tmp/claude-<uid>/arc-bridge-<id8>`, Codex는 `/private/tmp/arc-bridge-<id8>`을 사용합니다.
  - Windows에서는 둘 다 `<Temp>\arc-bridge-<id8>`을 사용합니다. `<Temp>`는 현재 사용자 소유의 Temp 폴더(`%TEMP%`)입니다.
  - 종료 시 일반 파일과 디렉터리만 산출물의 `evidence/`로 복사합니다(총 64 MiB, 파일당 16 MiB, 256개 항목, 깊이 8).
  - 초과분은 `truncated`로 기록합니다.
  - 정리와 복구는 scratch와 hostDir의 소유자와 dev/ino를 확인하고, 역할 쓰기 범위 밖으로 `rename`한 뒤 다시 확인하고 재귀 삭제합니다.
  - 먼저 세그먼트 산출물 아래에 격리하고, 볼륨이 달라 `EXDEV`가 나면 anchor 홈의 `arc-role-dispatch/`를 사용합니다.
  - 두 위치 모두 이동에 실패하면 파일은 그대로 남습니다.
  - 이동 후 확인이나 삭제에 실패하면 파일은 `.cleanup-*` 아래 격리 상태로 남고, 재시도해도 경고가 유지됩니다.

**M2 env preset**

- 허용:
  - `base`는 임시·캐시·소켓 경로, `ARC_*` 변수 세 개, 프롬프트·텔레메트리·업데이트 설정을 전달합니다.
  - `caches`는 npm, Python, uv, Yarn, pip, Poetry, Go build, Homebrew 캐시를 scratch로 돌립니다.
- 주요 한계:
  - 둘 다 지원되는 쓰기 역할에 자동 적용됩니다.
  - 비대화형 실행에는 `ci`, Nx·Gradle 데몬 중지에는 `daemon-off`, 지원하는 도구에는 `polling`을 요청하세요.
  - Claude는 설정 `env`, Codex는 `shell_environment_policy.set`을 사용합니다.
  - 툴체인 preset은 호스트 캐시를 읽어 재사용하고 필요한 캐시·래퍼 쓰기를 scratch로 돌립니다.
  - `gradle`은 `daemon-off`와 함께 요청할 수 있으며 `--no-daemon`을 써도 `loopback`이 필요합니다.
  - 아래 게이트 표에서 실행 조건을 확인하세요.
  - B4에서 측정하지 않은 `caches` 항목은 호스트 전용으로 검증합니다.
  - bridge Implementer·Tester 기본값에는 marker로 찾은 툴체인 preset 중 게이트와 preflight를 통과한 것이 자동으로 들어가고, `dotnet`은 빠집니다(명시 요청 가능).

**M3 등록 경로**

- 허용:
  - Claude `sandbox.filesystem.allowWrite` 또는 Codex 프로필 `"write"`로 기존 디렉터리에 쓰기 접근.
- 주요 한계:
  - `paths`는 등록된 ID만 받습니다(등록 0개).
  - 경로는 `TOOL_HOST_PATHS` 루트의 엄격한 하위 디렉터리이며 절대 realpath여야 합니다.
  - 루트 자체, 심볼릭 링크, 사용자 홈이나 그 상위 경로, CLI 홈과 겹치는 경로, `FORBIDDEN.write`나 `FORBIDDEN.readWhenExternal`과 어느 방향으로든 겹치는 경로는 거부합니다.
  - 루트 바로 아래의 `init.d`, `bin`, `wrapper`, `*.properties`, `config*`, `settings*`, `credentials*`와 그 하위 경로도 거부합니다.
  - ID 추가에는 해당 툴체인 측정과 별도 사용자 승인이 필요합니다.

**M4 네트워크와 Unix 소켓**

- 허용:
  - 서비스 요청에서 `network`가 `null`이면 `loopback`으로 적용됩니다.
  - 실효 값이 `null`이 아니면 scratch `sock/`을 허용합니다.
  - Claude는 샌드박스 `allowedDomains`, `allowLocalBinding`, `allowUnixSockets`를, Codex는 네트워크나 등록 경로·소켓에 `arc_bridge`를 사용합니다.
- 주요 한계:
  - 추가 소켓은 등록 ID가 필요합니다(등록 0개).
  - 새 Codex 실행과 resume은 `default_permissions`를 전달하고, 네트워크에는 `features.network_proxy`를 추가합니다(MI-1).
  - 프로필은 worktree의 절대 `.git`과 `.codex` 경로를 읽기 전용으로 표시합니다(MI-1·MI-3).
  - 사용자나 worktree 설정에 기존 `permissions.arc_bridge`가 있으면 병합 위험 때문에 요청을 보류합니다(MI-2).

**M5 절대 허용 안 함**

- 허용:
  - 민감한 쓰기와 소켓을 차단합니다.
  - `domains`에서는 인증·설정 경로 10개와 CLI 홈의 읽기를 막고, 자격 증명 패턴과 일치하는 env 변수를 비웁니다.
- 주요 한계:
  - `FORBIDDEN`은 worktree `.git`과 `.codex`, 각 플랫폼 CLI 홈, `~/.ssh`, `~/.aws`, `~/.config/gh`, `~/.config/gcloud`, `~/.npmrc`, `~/.netrc`, `~/.docker`, `~/.kube`, `~/.gnupg`, `~/.gitconfig`, 셸 시작 파일(`~/.zshrc`, `~/.zprofile`, `~/.zshenv`, `~/.bashrc`, `~/.bash_profile`, `~/.profile`), `~/Library/LaunchAgents`, `~/Library/Keychains`에 대한 쓰기를 포함합니다.
  - 금지 소켓은 `/var/run/docker.sock`, `~/.docker`, `~/.colima`, `$SSH_AUTH_SOCK`의 대상, `~/.gnupg`입니다.
  - scratch, 등록 경로·소켓, 호스트 서비스 디렉터리와의 겹침을 확인합니다.
  - Claude는 샌드박스 `denyRead`, `Read` deny 규칙, 빈 env 값을, Codex는 파일 시스템 `"none"`과 env `exclude`를 사용합니다.

**M6 호스트 서비스**

- 허용:
  - Tester는 `ARC_HOST_SERVICES_FILE`의 `services.json`에서 ID로 서비스 엔드포인트를 읽습니다.
  - CDP는 격리된 프로필과 임시 사용자 데이터 디렉터리로 Chrome을 실행합니다.
- 주요 한계:
  - scratch 생성 후, CLI 실행 전에 시작합니다.
  - 모든 종료 경로에서 중지하고 정리합니다.
  - 서비스는 저장소 코드나 worktree `node_modules`를 실행하지 않습니다.
  - Chromium 서비스는 서비스 디렉터리에 작성한 런처를 `sandbox-exec` 안에서 실행합니다.
  - 런처는 호스트 전역 `playwright` 패키지를 로드해 `chromium.launchServer`를 호출하고 `{"wsEndpoint","version"}`을 한 줄로 출력합니다.
  - Playwright 서버 버전은 측정된 major.minor와 같아야 하며, 다르면 preflight에서 요청을 보류합니다.
  - 클라이언트도 같은 major.minor를 사용해야 하며, 다르면 연결에 실패합니다.
  - D-f는 허용 경로의 홈 아래 상위 디렉터리에서 메타데이터 읽기만 허용합니다.
  - Firefox와 WebKit은 계속 보류됩니다.
  - 시작 실패는 `execution_failed`, 정리 실패는 경고로 기록합니다.
  - macOS에서 Playwright 1.65.2로 측정했습니다.

**M7 호스트 전용**

- 허용:
  - Orchestrator가 기존 권한 안에서 호스트 확인을 실행합니다.
- 주요 한계:
  - 호스트 전용 범위는 다른 프로세스 조회(예: `ps`, `pgrep`), Docker, 실제 CLI 인증·설정 쓰기, 의존성 설치와 원격 fetch, Git 쓰기, Cypress, keychain 작업입니다.
  - 막힌 bridge 역할은 막힌 확인과 미검증 범위와 함께 "environment limit (host only)"를 보고합니다.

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

`browser-cdp`는 호스트 OS에 따라 다릅니다. macOS에서는 `sandbox-exec` 안에서 Chrome을 실행합니다. Linux에서는 bridge 디스패치로만 동작하며 `/opt/google/chrome`의 Google Chrome, Landlock ABI 3 이상, seccomp가 필요합니다. Windows에서는 보류됩니다.

도메인은 점이 하나 이상 있는 소문자 ASCII 이름이어야 합니다. 전체 길이는 최대 253자, 각 라벨은 최대 63자이며, 최상위 라벨은 2–63자의 영문자 또는 유효한 `xn--` 이름입니다. 와일드카드, IP 리터럴, `localhost`와 그 하위 도메인, `.local`·`.internal`·`.home.arpa`로 끝나는 이름, 스킴, 포트, 경로, 끝의 점, 대문자, 공백은 거부됩니다.

형식이 유효한 요청이라도 해당하는 모든 게이트가 `pass` 또는 `conditional`일 때만 허용됩니다. `held`, `unmeasured`, 필수 사전 확인 실패는 `permission_scope_unverified`입니다. 조건부 허용의 범위는 결과의 `toolAccess.conditions`에 기록됩니다. 현재 게이트는 `network.full`과 Playwright Firefox·WebKit 서비스를 보류합니다.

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

#### 사용자 수준 CLI 권한

Bridge Implementer와 Tester의 권한은 ARC가 부여한 `toolAccess` 범위를 따릅니다. Codex의 `workspace-write` sandbox mode는 일반 실행과 `exec resume`에 `-c sandbox_workspace_write.writable_roots=[]`와 `-c sandbox_workspace_write.network_access=false`를 전달해 사용자 `writable_roots`와 `network_access`를 무효화합니다. Profile mode는 이 두 키를 무시합니다. Windows에서는 Codex Implementer와 Tester가 항상 profile mode를 씁니다.

Claude·Grok·Gemini의 사용자 sandbox 설정으로 추가한 권한은 인정하지 않습니다. ARC는 이 플랫폼에서 사용자 설정으로 추가된 샌드박스 권한을 확인할 수 없습니다. 다음 키가 실제로 있으면 `prepare-dispatch`는 bridge 쓰기 역할 배정을 `permission_scope_unverified`로 보류합니다.

- Claude 사용자 `settings.json` (`~/.claude` 또는 CLI 홈)의 `sandbox.enabled: false`, `sandbox.filesystem.allowWrite`, `sandbox.network` 아래의 모든 키, `sandbox.excludedCommands`, `sandbox.allowUnsandboxedCommands: true`
- Grok 사용자 설정에서 첫 경로 세그먼트가 `sandbox*`이고 `isGrokSecurityPath`에 해당하는 키
- Gemini 사용자 `~/.gemini/settings.json`의 `sandbox` 키 또는 환경에 설정된 `SEATBELT_PROFILE`이나 `GEMINI_SANDBOX`

#### 업그레이드 후 배정 정리

같은 anchor home을 공유하는 모든 참여 플랫폼에 동일한 ARC 릴리스를 설치하세요. v0.6.6까지의 런타임은 v4 lease를 읽을 수 없어 `prepare-dispatch`와 `resume`이 `activation_unverified`로 보류될 수 있고, 구버전 TUI 강제 종료도 실패할 수 있습니다.

자동 정리 후에도 한도를 초과하면 Orchestrator가 정리할 수 있는 항목을 보여 주고 어떤 항목을 정리할지 묻습니다. 다른 세션에서 아직 실행 중인 항목이 없는지 확인하세요. 시작된 bridge는 해당 배정의 워크플로에서 `cancel`을 사용하거나, 대상에 해당하면 ARC TUI 강제 종료로 처리합니다.

#### 게이트와 조건

값은 `TOOL_ACCESS_GATES`를 따릅니다. `—`는 그 플랫폼에 정의된 게이트가 없다는 뜻입니다.

Windows에서 bridge 역할에는 아래 Claude와 Codex 값 가운데 `scratch`, `env.base`, `env.caches`, `env.ci`, `env.daemon-off`, `env.polling`, `network.loopback`, `unixSockets.scratch`, `codexProfile`만 적용됩니다. 나머지 메커니즘은 Windows에서 아직 측정하지 않았습니다. 명시해서 요청하면 `permission_scope_unverified`로 보류되고, 자동 기본값에서는 빠집니다. 브라우저 서비스는 Windows에서 [서비스 preflight 보류](#playwright-chromium-설정)에 적힌 사유로 보류됩니다.

| 메커니즘 | Claude | Codex | Gemini | Grok | 조건 |
|---|---|---|---|---|---|
| `scratch` | pass | pass | held | unmeasured | |
| `env.base` | pass | pass | held | unmeasured | |
| `env.caches` | pass | pass | held | unmeasured | |
| `env.ci` | pass | pass | held | unmeasured | env 전달 확인 |
| `env.daemon-off` | pass | pass | held | unmeasured | env 전달 확인 |
| `env.polling` | pass | pass | held | unmeasured | 감시 한계 확인 |
| `env.gradle` | conditional | conditional | held | unmeasured | `host caches must be pre-warmed (extracted wrapper distribution with its .ok marker, dependencies in the host Gradle caches); run with --offline; host gradle.properties, init.d and init scripts are not applied; Gradle needs network loopback, also with --no-daemon; scratch gradle.properties sets org.gradle.vfs.watch=false and kotlin.compiler.execution.strategy=in-process (vfs.watch=false suppresses the FSEvents watcher warning; Kotlin JVM plugin builds measured)` |
| `env.maven` | conditional | conditional | held | unmeasured | `host caches must be pre-warmed (dependencies and plugins in the host ~/.m2/repository; wrapper distributions extracted under ~/.m2/wrapper/dists in bin or only-script layout); Maven 3.9+ (maven.repo.local.tail); run with -o; host settings.xml, settings-security.xml and .mavenrc are not applied` |
| `env.go` | conditional | conditional | held | unmeasured | `all modules must already be in the host module cache with a complete go.sum; GOPROXY=off, -mod=readonly and GOTOOLCHAIN=local are set` |
| `env.cargo` | conditional | conditional | held | unmeasured | `crates must already be cached in the host registry; run with --offline; host Cargo config.toml and credentials are not applied` |
| `env.dotnet` | conditional | conditional | held | unmeasured | `packages must already be restored on the host; run with --no-restore; host NuGet.Config is not applied; needs network loopback (the vstest runner talks to the test host over loopback)` 기본값 자동 포함 제외, 명시 요청 가능. |
| `env.bundler` | conditional | conditional | held | unmeasured | `gems must already be installed on the host (bundle install is host-only)` |
| `env.deno` | conditional | conditional | held | unmeasured | `dependencies must already be cached in the host DENO_DIR or vendored; run with --cached-only; measured on macOS only` |
| `env.pnpm` | conditional | conditional | held | unmeasured | `node_modules must already be installed on the host (pnpm install is host-only); corepack runs offline from the host corepack cache; host pnpm rc is not applied` |
| `env.poetry` | conditional | conditional | held | unmeasured | `the project virtualenv must already exist on the host (poetry install is host-only), as in-project .venv or in the default host virtualenvs directory created from the same project path; host poetry config is not read; keyring is disabled; measured on macOS only` |
| `env.uv` | conditional | conditional | held | unmeasured | `the project environment must already be synced on the host (uv sync is host-only); offline and frozen` |
| `codexProfile` | — | conditional | — | — | worktree의 `.git`과 `.codex`에 대한 읽기 전용 항목 필요 |
| `network.loopback` | pass | pass | held | unmeasured | |
| `unixSockets.scratch` | pass | pass | held | unmeasured | |
| `unixSockets.registered` | pass | pass | held | unmeasured | 등록 ID 0개 |
| `paths` | pass | pass | held | unmeasured | 등록 ID 0개 |
| `network.domains` | conditional | conditional | held | unmeasured | 프록시를 무시하는 도구는 실패; Claude Read 도구와 디렉터리 읽기 제한, Codex 외부 읽기 제한 확인 |
| `network.full` | held | held | held | unmeasured | 도메인을 좁힐 수 있는 Claude와 Codex에서 보류 |
| `service.browser-cdp` | conditional | conditional | held | unmeasured | 홈과 `~/Library` 읽기 거부. `/etc` 같은 홈 밖 파일은 `file://`로 접근 가능. 동시에 실행 중인 다른 loopback 디스패치가 인증 없는 CDP 포트에 연결할 수 있음. Linux에서는 Landlock이 허용 목록의 경로만 열어 홈을 비롯한 나머지 경로를 거부. seccomp는 `NETLINK_ROUTE`와 `AF_UNIX` stream·seqpacket 소켓(`socketpair` 포함)을 뺀 모든 소켓과, 브라우저 안의 모든 `connect()`를 차단. 호스트 relay가 여는 loopback CDP 포트는 인증이 없으며 `Origin` 헤더가 있거나 `Host`가 다른 요청은 거부. 이 확인을 통과하지 못한 호스트는 `landlock_unavailable`, `seccomp_unavailable`, `isolation_unavailable` 중 하나로 보류. Windows에서는 보류(`isolation_unavailable`) |
| `service.browser-playwright-chromium` | conditional | conditional | held | unmeasured | Chromium 번들과 전역 Playwright 패키지 디렉터리, Node 실행 파일을 제외한 홈과 `~/Library` 읽기는 거부됩니다. 샌드박스는 허용 경로의 홈 아래 상위 디렉터리에서 메타데이터 읽기만 허용합니다. `/etc` 같은 홈 밖 파일은 `file://`로 읽을 수 있습니다. 브라우저는 호스트의 모든 loopback 포트에 연결할 수 있습니다. `wsEndpoint`에는 GUID 경로가 있고 인증은 없습니다. Playwright 서버 버전은 측정된 major.minor와 같아야 하며, 다르면 preflight에서 요청을 보류합니다. 클라이언트도 같은 major.minor를 사용해야 하며, 다르면 연결에 실패합니다. native Tester의 `toolAccess`에는 `services`만 채우고 `start-host-service`를 사용합니다. 브라우저 프로세스만 격리됩니다. |
| `service.browser-playwright-firefox` | held | held | held | unmeasured | Chromium만 측정했으므로 미측정 |
| `service.browser-playwright-webkit` | held | held | held | unmeasured | Chromium만 측정했으므로 미측정 |

#### 운영 한계와 발견 사항

- **Loopback**은 포트 단위로 제한할 수 없습니다. 데이터베이스처럼 같은 호스트의 다른 로컬 서비스에도 닿을 수 있고, Implementer가 로컬 서비스에 쓰기 요청을 보낼 수 있습니다. Codex 프록시를 무시하는 도구는 대상이 `domains` 허용 목록에 있어도 실패합니다(예: npm). 도메인 형식 확인으로는 이름이 사설 IP로 해석되는 DNS 리바인딩을 감지할 수 없습니다.
- **Claude env** — `domains`에서 비워지는 변수는 제거되지 않고 `""`로 설정됩니다. 측정에서는 CLI 인증이 유지되었지만, 자격 증명이 그 env 변수에 의존하는 환경에서는 인증이 실패할 수 있습니다. Claude Bash는 `TMPDIR`을 자기 경로로 설정할 수 있으므로 증거에는 `ARC_EVIDENCE_DIR`을 사용하세요.
- **Codex 설정** — 사용자나 worktree의 `config.toml`에 주석이 아닌 `permissions`와 `arc_bridge`가 함께 나오면 프로필 모드 요청은 `permission_scope_unverified`로 보류됩니다. `domains` 요청은 `shell_environment_policy`와 `exclude`가 함께 나와도 보류됩니다. CLI `exclude` 인자는 기존 목록을 대체합니다. 토큰이 다른 섹션이나 문자열에 있어도 보류될 수 있습니다. 시스템·관리 설정 계층은 확인하지 않습니다(미측정).
- **실행 후 변경 감지**는 worktree와 선택된 제어 파일을 비교합니다. 그 범위를 벗어난 저장소 밖 쓰기는 감지할 수 없습니다. `wide`는 Codex `workspace-write`가 실행 후 감지 범위 밖인 worktree 너머까지 닿을 수 있음을 기록합니다.
- **증거 무결성** — 동시에 실행되는 쓰기 디스패치가 이 디스패치의 `evidence/`와 hostDir에 쓸 수 있습니다. 역할이 제공한 증거에는 무결성 보장이 없습니다.
- **파일 감시** — Node의 재귀 `fs.watch`는 `EMFILE`로 실패했습니다. `polling` preset은 Node 직접 호출에는 영향을 주지 않습니다. 프로세스 조회는 M7과 C12를 참고하세요.
- **Chrome CDP (macOS)** — 로컬 페이지와 스크린샷을 확인했고, 홈과 `~/Library`의 파일 읽기는 거부되었습니다. `file:///etc/hosts`는 읽을 수 있었습니다. 샌드박스는 외부 네트워크 트래픽을 localhost로 제한합니다. 실제 Chrome에서는 기본 컨텍스트와 프록시 설정을 바꾼 컨텍스트 모두에서 외부 연결이 차단되었습니다. 같은 규칙의 `sandbox-exec` 아래에서 더미 소켓과 `getaddrinfo`로 Unix 소켓 연결과 DNS 거부를 측정했으며, Chrome 자체의 DNS 질의는 관찰하지 않았습니다. Docker 같은 호스트 소켓 접근은 금지됩니다. WebRTC 경로는 따로 측정해야 합니다. 동시에 실행 중인 다른 loopback 디스패치가 인증 없는 CDP 포트에 연결할 수 있습니다. `--use-mock-keychain`은 keychain 접근 시 멈춤을 피합니다.
- **Playwright Chromium** — macOS(Apple Silicon) 전용 서비스입니다. `/etc/hosts` 같은 홈 밖 파일은 `file://`로 읽을 수 있습니다. 브라우저는 호스트의 모든 loopback 포트에 연결할 수 있습니다. `wsEndpoint`에는 GUID 경로가 있고 인증은 없습니다. Playwright 서버 버전은 측정된 major.minor와 같아야 하며, 다르면 preflight에서 요청을 보류합니다. 클라이언트도 같은 major.minor를 사용해야 하며, 다르면 연결에 실패합니다. 샌드박스는 허용 경로의 홈 아래 상위 디렉터리에서 메타데이터 읽기만 허용합니다.
- **읽기 역할 보고와 범위** — Bash가 없는 Claude 역할은 셸에 의존하는 확인을 미검증으로 보고합니다. Grok 읽기 역할은 역할 지침과 실행 후 변경 감지에 의존합니다.

#### Playwright Chromium 설정

**native Playwright Chromium**

네이티브 Playwright Chromium으로 검증할 때 Orchestrator는 `start-host-service`로 브라우저 서비스를 시작합니다.

**Playwright Chromium 설치**

1. `npm install --global playwright@1.65.2`로 Playwright를 전역에 설치합니다.
2. `npx playwright install chromium`으로 Chromium 번들을 설치합니다.

**서비스 preflight 보류**

preflight가 `permission_scope_unverified`를 반환하면 `toolAccess.unavailable`에서 `problem`을 확인합니다.

| `problem` | 조건 |
|---|---|
| `playwright_missing` | preflight가 전역 Playwright 설치본을 찾지 못했습니다. |
| `playwright_version_mismatch` | 설치된 Playwright의 major.minor가 측정한 버전과 다릅니다. |
| `sandbox_exec_missing` | `SANDBOX_EXEC`를 실행할 수 없습니다. Windows에서는 Playwright Chromium이 이 값으로 보고됩니다. |
| `user_home_unverified` | `userHome`이 절대 경로가 아닙니다. |
| `browser_missing` | Chromium 실행 파일 또는 CDP의 `CHROME_EXECUTABLE`을 실행할 수 없습니다. Linux에서는 `/opt/google/chrome` 아래에 실행할 수 있는 Google Chrome이 없습니다. |
| `isolation_unavailable` | Windows의 CDP이거나, Linux 샌드박스 확인이 다른 이유로 실패했습니다. |
| `landlock_unavailable` | Linux의 CDP에서 Landlock ABI 3 이상을 쓸 수 없습니다. |
| `seccomp_unavailable` | Linux의 CDP에서 seccomp를 쓸 수 없습니다. |
| `scratch_unverified` | Linux의 CDP에서 임시 디렉터리를 검증할 수 없습니다. |
| `service_unmeasured` | Firefox나 WebKit처럼 요청한 서비스가 측정 범위 밖입니다. |

#### Codex 호스트 승인

Codex 호스트에서 Orchestrator는 CLI로 `event` 없는 `observe` 대기를 실행할 때마다 승격 승인을 받습니다. MCP 호출은 호스트 샌드박스 승인 절차를 거치지 않습니다. 호스트 샌드박스가 브라우저 접근을 막으면 Tester는 브라우저 명령마다 승격 승인을 요청합니다. Tester가 승인을 요청할 수 없거나 승인이 거부되면 “environment constraint (host only)”로 보고하고 막힌 검사와 미검증 범위를 기록합니다. Orchestrator는 기존 권한 범위에서 호스트 검증을 수행합니다.

#### 호스트 서비스 복구

정리를 확인할 수 없으면 ARC는 scratch 파일을 보존하고 `hostServiceRecovery: "warning"`을 보고합니다. 보고된 경로를 확인하세요.

### 유지보수와 소스 맵

| 유지보수 | 효과와 경계 |
|---|---|
| 재설치 | 패키지 파일을 새로 고치고 관리 프로필을 교체합니다. 유효한 모델 설정과 생략된 한도는 유지됩니다. 변경 사항을 불러오려면 새 세션을 여세요. |
| 패키지 참조와 런타임 | 공유 소스와 플랫폼 소스가 패키지 참조와 생성된 런타임으로 합쳐집니다. `node scripts/build.mjs`로 생성물을 빌드하고 `node scripts/build.mjs --check`로 확인합니다. 게시된 postinstall은 정보 표시용입니다. |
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
| 유지보수 확인 | [Updater](../scripts/update-skills.sh), [manifest](../scripts/update-manifest.mjs), [생성물 빌드와 확인](../scripts/build.mjs), [harness tests](../tests/test_harness_contract.py), [Node tests](../tests/node) |

#### 개발 명령

```sh
npm ci --ignore-scripts
node scripts/build.mjs
npm test
```

의존성을 설치하고 빌드한 뒤 테스트를 실행합니다. 단일 테스트 파일을 직접 실행할 때도 먼저 `node scripts/build.mjs`를 실행합니다.
