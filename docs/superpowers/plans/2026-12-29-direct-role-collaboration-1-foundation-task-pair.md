# 역할 간 직접 협업 plan 1: 기반과 작업별 구현–검증 짝

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 같은 작업의 Implementer와 Tester가 Orchestrator의 중계 없이 수정과 재검증을 주고받는 짝 ①과, 그 바탕이 되는 저장소·전달 프로그램·메시지 도구를 만든다.

**Architecture:** 짝 기록은 `~/.arc/pairs/<pairId>/`에 둔다. 분리된 전달 프로그램(`pair-relay`)만 기록을 바꾸며 다음 역할에게 차례를 넘긴다. native 역할은 stdio MCP 서버 `arc-pair`의 `pair_send`와 `pair_wait`를 쓰고, bridge 역할은 최종 답변의 메시지 블록을 쓴다. 판정은 역할, 기록은 전달 프로그램, 수락과 commit은 Orchestrator가 맡는다.

**Tech Stack:** Node.js ESM, TypeScript(`src/runtime/*.mts`, `src/mcp/*.mts`), `node:test`, 저장소에 포함된 FastMCP(`vendor/fastmcp`), Python `unittest`(기존 계약 테스트). 새 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-29-direct-role-collaboration-design.md`
- version 8, SHA-256 `7b3bb28d5ad805ef18df49b9ee73f3c64facc9a415138d52db73e4e750beb7e2`
- version 1–5는 승인됨(`user-plan-approval-2026-12-29`). version 6의 차이(U12, O18)는 다시 확인받는다
- version 2의 차이: 등록할 때 client 버전을 제한하지 않는다(U10, 4.10, 5.2).
- version 3의 차이: 기록 형식과 파일 목록 보충, 메시지 없이 끝난 native의 재연결, 이미 닫힌 finding 처리(O6–O8).
- version 4의 차이: 최종 단계의 규칙 보충(O9–O12). version 5의 차이: 사용량 비교(U11)와 질문 짝의 규칙 보충(O13–O17). 둘 다 이 plan의 범위에는 영향이 없다.
- version 6의 차이: 설치할 때 Claude `permissions.allow`에 두 도구를 더한다(U12, O18). P1-T9와 P1-T10이 바뀐다.
- version 7의 차이: 닫힌 finding의 수락 규칙(U13)과 token 재발급의 대상(O19). P1-T7이 바뀌고 P1-T13이 생긴다.
- version 8의 차이: 껐다 켤 때 사용자의 권한 선택 유지(O20)와 차례의 검사 목록·감시 token의 멈춤(O21). P1-T9가 바뀌고 P1-T14가 생긴다.

**대상:** 현재 checkout, branch `feat/direct-role-collaboration`, BASE `67f928a795ec1ba86bec28153f3d578d81933c7f`

**수준과 위험:** Architectural, 위험 높음(역할 계약, 상태 기록, gate, 사용자 설정). 코드나 문구를 바꾸는 작업마다 task Tester를 두고, 모든 작업을 수락한 뒤 최종 Reviewer를 한 번 둔다.

**이 plan이 만들지 않는 것:** 짝 ②③④⑤⑥, 최종 staging 연결, plan 없는 연결 순서, Standalone 짝, AC1·AC2의 실제 실행. push, merge, 배포, 버전 변경, ARC 재설치도 범위 밖이다.

## Global Constraints

- 짝의 `version`은 1, `pairId`는 `pair-`와 16진수 12자리다. 폴더는 0700, 파일은 0600이다.
- `maxFixRounds`는 3이다. 처음 검증을 포함해 검증은 최대 4번이다.
- 메시지 `body`는 최대 32768바이트(UTF-8)다. bridge 결과는 마지막 131072바이트에서 마지막 블록을 읽는다.
- `pair_wait`의 `waitMs`는 0–570000이고 기본값은 570000이다. 대기 한도는 상대의 차례 제한에 5분을 더한 값이며 최대 65분이다.
- heartbeat는 5초마다 쓴다. 30초 넘게 끊기고 프로세스도 없으면 죽은 것으로 본다. 자동 재시작은 한 번이다.
- 상태 잠금은 최대 2000 ms 기다린다.
- 전달 프로그램은 Git을 읽기만 한다. stage, commit, ref 변경을 하지 않는다.
- 짝 목록이 비어 있으면 dispatch, gate, 자리 계산 결과가 지금과 같다(AC6).
- `cooperative-9`, lease 저장 형식, 작업·최종 지문 계산식은 바꾸지 않는다.
- `arc-pair`는 client 버전을 조회하거나 비교하지 않고 등록한다.
- 이 plan에서 열 수 있는 짝은 `kind: "task-fix"`이면서 `recordMode: "cooperative"`인 것뿐이다. 문구는 ①만 약속한다.
- 테스트는 임시 home만 쓴다. 실제 `~/.codex`, `~/.claude.json`, `~/.arc`를 만지는 작업은 `P1-T1`뿐이다.
- 코드 형식: `src/runtime`의 새 모듈은 1칸 들여쓰기, `src/mcp`, `lib/installer/mcp-registration.mjs`, `lib/management`는 2칸 들여쓰기를 따른다.
- 모든 명령은 저장소 루트에서 실행한다.

## 공통 명령

| 이름 | 명령 | 통과 결과 |
|---|---|---|
| BUILD | `node scripts/build.mjs` | 종료 코드 0, `mcp build: generated` |
| BUILD-CHECK | `node scripts/build.mjs --check` | 종료 코드 0 |
| NODE-TEST | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일>` | 종료 코드 0, `fail 0` |
| MANIFEST | `node scripts/update-manifest.mjs` | 종료 코드 0 |
| MANIFEST-CHECK | `node scripts/update-manifest.mjs --check` | 종료 코드 0 |
| POLICY | `node scripts/update-role-policy.mjs` | 종료 코드 0 |
| POLICY-CHECK | `node scripts/update-role-policy.mjs --check` | 종료 코드 0 |
| PINS | `node tests/node/fixtures/rule-pins.mjs check` | 종료 코드 0 |
| PYTHON | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -v -s tests -p "test_*.py"` | 종료 코드 0, `OK` |

`role-bridge-run.test.mjs`와 `role-routing-dispatch.test.mjs`는 저장소의 test runner(`tests/node/run-suites.mjs:5`)가 하나씩 실행하는 파일이다. 다른 파일과 함께 돌리지 않고 `--test-concurrency=1`로 따로 실행한다.

`lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`는 `.gitignore`에 있는 생성물이다. commit에 넣지 않는다. BUILD 없이 `src/`의 변경을 테스트하면 이전 결과가 나온다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | P1-T1 | none | 실제 환경이 전제와 다르면 뒤 작업의 설계가 바뀐다. |
| B2 | P1-T2 | P1-T1 | 저장 위치(V5)를 확인한 뒤 형식을 고정한다. |
| B3 | P1-T3 | P1-T2 | 두 작업이 같은 checkout의 `lib/runtime/`을 다시 빌드한다. |
| B4 | P1-T4 | P1-T2, P1-T3 | 짝 목록 함수를 쓰고 같은 `lib/runtime/`을 빌드한다. |
| B5 | P1-T5 | P1-T1, P1-T4 | V8의 결과가 필요하고 같은 `lib/runtime/`을 빌드한다. |
| B6 | P1-T6 | P1-T1, P1-T2, P1-T3, P1-T4, P1-T5 | 전달 프로그램이 앞의 모든 runtime 함수를 부른다. |
| B7 | P1-T7 | P1-T6 | 명령이 전달 프로그램을 시작한다. |
| B7b | P1-T13 | P1-T7 | 뒤 작업도 필수 검사가 여러 개라 수락 규칙을 먼저 고친다. `pair-relay.mts`가 P1-T7과 겹친다. |
| B8 | P1-T8 | P1-T1, P1-T7, P1-T13 | 서버가 `pair-service`의 함수를 부른다. |
| B9 | P1-T10 | P1-T8 | 구현은 P1-T9와 겹치지 않는다. manifest를 맞추기 위해 먼저 commit한다. |
| B9b | P1-T9 | P1-T8, P1-T10 | P1-T10의 commit 뒤 `MANIFEST.sha256`을 다시 만들어 전체 설치 테스트를 실행한다. |
| B9c | P1-T14 | P1-T7, P1-T8, P1-T9, P1-T10 | P1-T7의 코드와 P1-T10의 문서를 함께 고치고 `MANIFEST.sha256`을 바꾼다. |
| B10 | P1-T11 | P1-T5, P1-T10, P1-T14 | `SKILL.md`가 P1-T10이 만드는 문서를 링크하고, 규칙 문구가 P1-T14의 동작을 전제로 한다. |
| B11 | P1-T12 | P1-T2–P1-T11, P1-T13, P1-T14 | 미뤄 둔 생성물을 한 번에 다시 만든다. |

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `tests/node/runtime-versions.test.mjs`의 `baselineHash` | P1-T12의 2단계 | NODE-TEST `tests/node/runtime-versions.test.mjs` | P1-T12 |
| `tests/node/fixtures/installed-layout-golden.json` | `node tests/node/fixtures/installed-layout.mjs --write` | `node tests/node/fixtures/installed-layout.mjs --diff` | P1-T12 |
| `tests/node/fixtures/rendering-baseline.json` | `node tests/node/fixtures/rendering-baseline.mjs --write` | `node tests/node/fixtures/rendering-baseline.mjs --diff` | P1-T12 |
| `MANIFEST.sha256` (P1-T10에서만) | MANIFEST | MANIFEST-CHECK | P1-T12 |

`MANIFEST.sha256`은 P1-T2–P1-T9, P1-T11, P1-T13, P1-T14에서 `in-task`다. 이 작업들은 어차피 차례로 진행되고, `mcp-tools` 같은 필수 테스트가 manifest와 맞는 payload를 요구한다. P1-T10은 P1-T9의 미완성 파일과 섞이므로 `deferred`다.

P1-T2–P1-T11의 task Tester는 위 산출물의 불일치만으로 실패하는 `runtime-versions`, `installed-layout-golden`, `plan`, `test-baselines`를 실행하지 않는다. P1-T12가 실행한다.

## 파일 구성

| 파일 | 책임 | 작업 |
|---|---|---|
| `src/runtime/pair-store.mts` | 기록 형식, 검증, 파일 쓰기, 세대, token, 자리 계산 | P1-T2 |
| `src/runtime/pair-relay.mts` | 차례 처리, 판정, 장애 처리, 시작 함수 | P1-T6, P1-T7, P1-T13 |
| `src/runtime/pair-service.mts` | `pair-open`, `pair-status`, `pair-control`, `pair_send`, `pair_wait` | P1-T7 |
| `src/mcp/pair-server.mts` | stdio 서버와 두 도구 | P1-T8 |
| `tests/node/pair-fixtures.mjs` | 짝 테스트의 공용 도우미(테스트 파일 아님) | P1-T2, P1-T7 |

---

## P1-T1: 실제 환경 확인 (V1–V10)

**목표와 범위:** spec 6.2의 V1–V10을 실제 Claude와 Codex에서 확인한다. 제품 파일은 바꾸지 않으며 commit도 없다. 결과는 handoff 기록 `.git/arc/handoff/2026-12-29-direct-role-collaboration.md`에 적고 `accepted no-change`로 수락한다.

**Files:**
- 만듦(임시, 저장소 밖): session 임시 폴더의 `arc-pair-check/server.mjs`, `arc-pair-check/relay.mjs`, `arc-pair-check/backup/`
- 잠시 변경: `~/.claude.json`, `~/.codex/config.toml`의 `arc-pair-check` 항목, 설치된 `arc-tester`, `arc-routing-tester` profile
- 저장소 변경: 없음

**Parallel:**
- Batch: B1
- After: none
- Paths: none
- Shared: none
- Serial reason: none

**Interfaces:**
- Produces: V4에서 얻은 `claude mcp get`의 실제 stdio 출력(P1-T9의 fixture), V9에서 실제로 유지된 시간(P1-T7의 대기 한도), V8의 `init` 도구 목록(P1-T5의 기대 값)

**Spec과 AC:** 6.2, U9, J29. AC의 증거로 쓰지 않는다.

**실행 전 승인(필수):** Orchestrator가 다음을 보이고 사용자의 명시적 승인을 받는다. plan 승인은 이 승인을 대신하지 않는다.
1. 잠시 바꾸는 파일과 복원 방법
2. 모델 사용이 생기는 확인(V1, V2, V3, V6–V10)
3. 새 Claude session과 Codex session이 필요한 확인(V1–V3, V9, V10)
4. profile을 바꾼 동안에는 이 컴퓨터의 다른 ARC session도 설정 확인에 실패할 수 있다는 점

**실행하는 쪽:** Orchestrator가 임시 파일과 설정을 다루고 결과를 확인한다. 새 session이 필요한 단계는 사용자가 session을 열고 Orchestrator가 준 문장을 입력한다. 저장소 파일은 바꾸지 않는다.

- [ ] **1단계: 백업.** `arc-pair-check/backup/`을 0700으로 만들고 두 설정 파일과 바꿀 profile을 0600으로 복사한다. 파일마다 SHA-256을 기록한다. `~/.arc/pairs`가 이미 있는지도 적는다. 백업에는 비밀값이 있을 수 있으므로 내용을 출력하지 않는다.

- [ ] **2단계: 임시 서버.** `server.mjs`는 저장소의 `vendor/fastmcp/fastmcp.mjs`를 `transportType: "stdio"`로 시작한다. 도구는 둘이다.
  - `pair_send`: 입력을 `~/.arc/pairs/pair-000000000000/`에 새 파일로 쓴다.
  - `pair_wait`: 같은 폴더의 신호 파일을 `waitMs`까지 기다린다.

- [ ] **3단계: V4와 V5.** 이름 `arc-pair-check`로 등록하고 조회한다. 임시 서버의 절대 경로를 `<entry>`, `node` 실행 파일을 `<node>`로 쓴다.

```bash
printf '%s' '{"type":"stdio","command":"<node>","args":["<entry>"]}' | claude mcp add-json --scope user arc-pair-check -
claude mcp get arc-pair-check
```

  Codex에는 `[mcp_servers.arc-pair-check]`에 `command`, `args`, `tool_timeout_sec = 600`, `default_tools_approval_mode = "approve"`를 넣는다. `claude mcp get`의 출력 전문에서 사용자 경로를 `<entry>`, `<node>`로 바꿔 기록한다. V5는 5단계에서 두 host의 역할이 `pair_send`로 파일을 만들었는지로 판정한다.

- [ ] **4단계: V6, V7, V8.** 설치된 profile을 바꾸기 전에 한다. profile을 바꾸면 활성 설정의 hash 확인이 실패하기 때문이다.
  - V6: 끝난 read 역할 bridge dispatch 하나씩(Claude 대상, Codex 대상)을 준비한다. `relay.mjs`를 분리 실행해 `~/.arc/runtime/role-bridge.mjs`의 `resumeRoleDispatch`를 부른다. 이전 대화에서 준 임의 단어를 답하면 통과다.
  - V7: `relay.mjs`를 임시 서버가 시작하게 한 뒤 서버를 끝낸다. 전달 프로그램이 재개까지 마치면 통과다.
  - V8: `arc-pair-check`가 등록된 상태에서 Claude bridge를 실행하고 `init`의 `tools`가 기존 profile의 목록과 같은지 본다.

- [ ] **5단계: V1, V2, V3.** 설치된 tester profile의 `tools`에 `mcp__arc-pair-check__pair_send`, `mcp__arc-pair-check__pair_wait`를 더한다.
  - 먼저 임시 등록을 뺀 새 session에서 그 profile이 정상으로 시작하는지 본다. 등록되지 않은 도구 이름이 profile에 있어도 되는지 확인하는 단계다.
  - 다시 등록한 새 session에서 `arc-tester`와 `arc-routing-tester`가 두 도구를 부르게 한다.
  - V2는 사용자가 Codex 화면에서 승인 창이 떴는지 직접 알려 준다. 확인하지 못하면 `unverified`이며 통과가 아니다.

- [ ] **6단계: V9와 V10.** background 역할이 `waitMs: 570000`으로 65분 동안 다시 부르며 기다리고, 65분 시점의 메시지를 받는지 본다. V10은 Orchestrator가 다른 명령을 실행하는 동안의 알림 지연과 사용량을 적는다.

- [ ] **7단계: 복원.**
  - `claude mcp remove --scope user arc-pair-check`를 실행하고 `~/.claude.json`에서 `mcpServers`만 백업과 비교한다. Claude가 이 파일의 다른 값을 계속 바꾸므로 백업 전체를 덮어쓰지 않는다.
  - Codex 항목만 지우고 SHA-256을 백업과 비교한다. 다르면 덮어쓰지 않고 차이의 키 이름만 보고한다.
  - profile은 백업으로 되돌리고 SHA-256이 같은지 본다.
  - `~/.arc/pairs/pair-000000000000/`을 지운다. `~/.arc/pairs`는 이 작업이 만들었을 때만 지운다.
  - `routing-status`가 처음과 같은 revision으로 `allow`인지 확인한 뒤 임시 폴더를 지운다.

**중단 조건과 영향**

| 확인 | 실패하면 멈추는 작업 | 다음 행동 |
|---|---|---|
| V1 | P1-T8, P1-T9, P1-T11 | 관찰 결과와 필요한 결정을 보고한다. |
| V2 | P1-T9 | 승인 창이 뜬 도구와 설정을 보고한다. |
| V3 | P1-T9, P1-T11 | `settings.json`에 두 도구의 허용을 더할지 사용자에게 묻는다. 기본 모드에서 실패했고 U12로 결정됐으므로 더는 막지 않는다. |
| V4 | P1-T9 | 실제 출력과 소유권을 판정할 수 없는 이유를 보고한다. |
| V5 | P1-T2, P1-T8 | 쓰기가 막힌 host와 오류를 보고한다. |
| V6 | P1-T6 | 플랫폼별 결과를 보고한다. |
| V7 | P1-T6, P1-T7 | 함께 끝난 시점을 보고한다. |
| V8 | P1-T5 | 실제 도구 목록을 보고한다. |
| V9 | P1-T7의 대기 한도 | 유지된 시간을 보고하고 한도를 다시 승인받는다. |
| V10 | 없음 | 값만 기록한다. |

V1–V8 중 하나라도 실패하면 B2를 시작하지 않는다. 복원이 확인되지 않아도 B2를 시작하지 않는다.

**필수 검사:** V1–V10의 결과 표, 복원 비교 결과, `git status --short`가 시작 때와 같음. Tester는 두지 않는다. 제품 변경이 없고 Orchestrator가 근거를 직접 확인하기 때문이다.

**고정한 테스트와 생성물:** 없음(저장소 변경 없음).

**Commit:** 없음.

---

## P1-T2: 짝 기록 저장소

**목표와 범위:** 짝 기록의 형식, 검증, 원자적 쓰기, 세대, token, 정리와 자리 계산을 만든다. `kind`는 다섯 종류를 모두 읽지만 여는 제한은 P1-T7이 둔다.

**Files:**
- 만듦: `src/runtime/pair-store.mts`, `tests/node/pair-store.test.mjs`, `tests/node/pair-fixtures.mjs`
- 변경: `src/runtime/bootstrap.mts:11-16`, `src/mcp/tools.mts:253-263`(목록 끝에 `'pair-store.mjs'`), `lib/installer/runtime-assets.mjs:3-46`(정렬 위치에 `'lib/runtime/pair-store.mjs'`)
- 테스트·고정 값: `tests/node/runtime-versions.test.mjs:20-26`(`expectedModules` 끝), `tests/node/manifest.test.mjs:208-218`, `tests/node/runtime-assets.test.mjs:10`, `tests/node/runtime-ts-contract.test.mjs:10-12`(43 → 44), `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B2
- After: P1-T1
- Paths: `src/runtime/pair-store.mts`, `src/runtime/bootstrap.mts`, `src/mcp/tools.mts`, `lib/installer/runtime-assets.mjs`, `tests/node/pair-store.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/runtime-assets.test.mjs`, `tests/node/runtime-ts-contract.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/runtime-versions.test.mjs`의 `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: V5가 실패하면 저장 위치 `~/.arc/pairs`를 다시 정해야 한다.

**Interfaces:**
- Consumes: `host-native.mjs`의 `replaceFile(temporary, target)`, `mkdirPrivate(directory, {recursive})`, `openNoFollow(filename, flags, mode)`
- Produces:

```ts
export type PairKind='task-fix'|'final-test-fix'|'review-fix'|'draft-questions'|'review-observation';
export type PairState='open'|'paused'|'passed'|'escalated'|'failed'|'cancelled';
export type PairNext='work'|'verify'|'fix'|'answer';
export type PairStep='hand'|'wait'|'receive'|'validate'|'observe'|'record'|'resolve'|'prepare';
export type PairMember={role:string;part:'fixer'|'judge'|'chain'|'confirmer'|'asker'|'answerer';route:'native'|'bridge';platform:string;
 start:'now'|'on-demand'|'resume';dispatchId:string|null;agentId:string|null;prepare:Record<string,unknown>|null;tokenHash:string|null;
 attached:string|null;absences:number;endedAt:string|null;gateSnapshot:{state:string;updatedAt:string}|null};
export type PairTurn={seq:number;actor:string;next:PairNext;attempt:number;retries:number;segment:number|null;status:'starting'|'active'|'sent';
 step:PairStep;contentBefore:{fingerprint:string|null;outside:Record<string,string>};startedAt:string;deadlineAt:string|null};
export type PairRound={seq:number;from:string;to:string|null;messageRef:string;contentFingerprint:string|null;officialFingerprint:string|null;
 changedPaths:string[];checks:{checkId:string;intentId:string;verdict:'proven'|'unmet'|'unverified'|'cancelled'}[];findingIds:string[];
 contentUnchangedDuringCheck:boolean|null};
export type PairMessage={version:1;pairId:string;seq:number;from:string;to:string|null;
 kind:'work_done'|'verdict'|'question'|'answer'|'hold'|'escalate'|'submitted';body:Record<string,unknown>;bodySha256:string;
 source:'pair-tool'|'bridge-result'|'relay';createdAt:string};
export type PairRecord;                       // spec 4.2의 필드와 watchTokenHash, previousPairId
export const PAIR_KINDS:readonly PairKind[];
export const PAUSE_REASONS:readonly string[];  // spec 4.3의 14개
export const END_REASONS:Readonly<Record<'passed'|'escalated'|'failed'|'cancelled',readonly string[]>>;
export class PairError extends Error{code:string}
export function pairsRoot(userHome:string):string;
export function pairDirectory(userHome:string,pairId:string):string;
export function validatePairRecord(value:unknown):PairRecord;       // 실패: PairError('record_corrupt')
export async function createPairRecord(userHome:string,record:PairRecord):Promise<void>;
export async function readPairRecord(userHome:string,pairId:string):Promise<PairRecord|null>;
export async function writePairRecord(userHome:string,record:PairRecord,options:{generation:number;now:number}):Promise<PairRecord>;
export async function listPairs(userHome:string):Promise<{pairs:PairRecord[];corrupt:string[]}>;
export async function prunePairs(userHome:string,options:{now:number;retentionMs:number}):Promise<string[]>;
export async function appendMessage(userHome:string,message:PairMessage):Promise<{duplicate:boolean}>;
export async function readMessage(userHome:string,pairId:string,seq:number):Promise<PairMessage|null>;
export async function writeControl(userHome:string,pairId:string,control:Record<string,unknown>&{requestId:string}):Promise<void>;
export async function listControls(userHome:string,pairId:string):Promise<Record<string,unknown>[]>;      // 결과가 없는 요청만, 만든 순서
export async function writeControlResult(userHome:string,pairId:string,requestId:string,result:Record<string,unknown>):Promise<void>;
export async function readControlResult(userHome:string,pairId:string,requestId:string):Promise<Record<string,unknown>|null>;
export async function currentGeneration(userHome:string,pairId:string):Promise<{generation:number;pid:number;startTime:string}|null>;
export async function claimGeneration(userHome:string,pairId:string,owner:{generation:number;pid:number;startTime:string},isAlive:(owner:{pid:number;startTime:string})=>boolean):Promise<boolean>;
export async function writeRelayHeartbeat(userHome:string,pairId:string,beat:{generation:number;at:number}):Promise<void>;
export async function readRelayHeartbeat(userHome:string,pairId:string):Promise<{generation:number;at:number}|null>;
export async function markSeen(userHome:string,pairId:string,role:string,seen:{at:number;waitingSince:number|null;seq:number}):Promise<void>;
export async function readSeen(userHome:string,pairId:string,role:string):Promise<{at:number;waitingSince:number|null;seq:number}|null>;
export async function writeBrief(userHome:string,pairId:string,role:string,text:string):Promise<void>;
export async function readBrief(userHome:string,pairId:string,role:string):Promise<string|null>;
export function createPairToken(pairId:string):{token:string;hash:string};
export function matchPairToken(record:PairRecord,token:string):{kind:'member';role:string}|{kind:'watch'}|null;
export function pairIdOfToken(token:unknown):string|null;
export function isLivePair(record:PairRecord):boolean;               // open 또는 paused
export function pairOfDispatch(pairs:PairRecord[],dispatchId:string):PairRecord|null;   // 살아 있는 짝만
export function pairSlotHolds(input:{pairs:PairRecord[];leases:{dispatchId:string;state:string}[];host:string;excludePairId?:string}):{pairId:string;state:PairState;holds:number}[];
```

**Spec과 AC:** 4.2, 4.3, 4.9(자리), 4.13. AC6·AC9의 저장 부분

- [x] **1단계: 공용 도우미.** `tests/node/pair-fixtures.mjs`

```js
// Shared helpers for pair tests. Not a test file.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {removeTree} from './fixtures/remove-tree.mjs';

export const PAIR_ID='pair-0123456789ab';
export const SHA=letter=>'sha256:'+letter.repeat(64);
export const AT='2026-12-29T00:00:00.000Z';
export async function pairHome(t){
 const userHome=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-pair-')));
 t.after(()=>removeTree(userHome));
 return userHome;
}
export const member=(role,over={})=>({role,part:role==='arc_implementer'?'fixer':'judge',route:'bridge',platform:'codex',start:'now',
 dispatchId:role==='arc_implementer'?'impl-1':'test-1',agentId:null,prepare:null,tokenHash:null,attached:null,absences:0,endedAt:null,gateSnapshot:null,...over});
export const CHECK=id=>({id,descriptor:{executable:'/usr/bin/true',args:[id],cwd:'/repo',env:{},outputs:[]}});
export function pairRecord(over={}){
 return {version:1,pairId:PAIR_ID,requestId:'open-1',requestFingerprint:SHA('a'),kind:'task-fix',workflowId:'wf-1',taskId:'T1',recordMode:'cooperative',
  host:{platform:'claude',executionEnvironment:'claude-cli'},cwd:'/repo',target:{realpath:'/repo',gitCommonDir:'/repo/.git',head:'a'.repeat(40)},routingRevision:'rev-1',
  delegatedBy:{actorId:'operator',messageRef:'user:approve'},criteria:[{id:'C1',text:'works',deferToFinal:false}],checks:[CHECK('K1'),CHECK('K2')],findings:[],
  allowedPaths:['src/'],references:[],questionScope:null,limits:{maxFixRounds:3,maxRequests:3,maxReads:null},
  members:[member('arc_implementer'),member('arc_tester',{start:'on-demand',dispatchId:null})],
  state:'open',pauseReason:null,endReason:null,pausePending:null,
  turn:{seq:1,actor:'arc_implementer',next:'work',attempt:0,retries:0,segment:0,status:'active',step:'wait',contentBefore:{fingerprint:null,outside:{}},startedAt:AT,deadlineAt:null},
  rounds:[],requests:[],staging:null,deferredFindings:[],relay:{generation:0,restarts:0},attention:null,previousPairId:null,watchTokenHash:SHA('b'),createdAt:AT,updatedAt:AT,...over};
}
```

- [x] **2단계: 실패하는 테스트.** `tests/node/pair-store.test.mjs`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from '../../lib/runtime/pair-store.mjs';
import {PAIR_ID, SHA, member, pairHome, pairRecord} from './pair-fixtures.mjs';

const message=(body,over={})=>({version:1,pairId:PAIR_ID,seq:1,from:'arc_implementer',to:'arc_tester',kind:'work_done',body,bodySha256:SHA('c'),source:'pair-tool',createdAt:'2026-12-29T00:00:00.000Z',...over});

test('a record round-trips with private modes',{skip:process.platform==='win32'},async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 assert.deepEqual(await store.readPairRecord(home,PAIR_ID),pairRecord());
 const directory=store.pairDirectory(home,PAIR_ID);
 assert.equal((await fs.stat(directory)).mode&0o777,0o700);
 assert.equal((await fs.stat(path.join(directory,'pair.json'))).mode&0o777,0o600);
 assert.equal(await store.readPairRecord(home,'pair-ffffffffffff'),null);
 await store.writeBrief(home,PAIR_ID,'arc_tester','brief');assert.equal(await store.readBrief(home,PAIR_ID,'arc_tester'),'brief');
 assert.equal(await store.readBrief(home,PAIR_ID,'arc_implementer'),null);
 assert.equal((await fs.stat(path.join(directory,'briefs/arc_tester.md'))).mode&0o777,0o600);
});

test('unknown versions, fields and reasons are record_corrupt',()=>{
 for(const bad of [{...pairRecord(),version:2},{...pairRecord(),extra:1},{...pairRecord(),state:'paused',pauseReason:'other'},{...pairRecord(),state:'passed',endReason:'orchestrator'}])
  assert.throws(()=>store.validatePairRecord(bad),{code:'record_corrupt'});
});

test('a corrupt pair is reported apart and never counted as live',async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 const other=store.pairDirectory(home,'pair-ffffffffffff');await fs.mkdir(other,{mode:0o700});await fs.writeFile(path.join(other,'pair.json'),'{',{mode:0o600});
 const {pairs,corrupt}=await store.listPairs(home);
 assert.deepEqual(pairs.map(pair=>pair.pairId),[PAIR_ID]);assert.deepEqual(corrupt,['pair-ffffffffffff']);
 assert.deepEqual(await store.listPairs(path.join(home,'none')),{pairs:[],corrupt:[]});
});

test('the same message is a duplicate and another one is rejected',async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 assert.deepEqual(await store.appendMessage(home,message({summary:'a'})),{duplicate:false});
 assert.deepEqual(await store.appendMessage(home,message({summary:'a'},{createdAt:'2026-12-29T00:01:00.000Z'})),{duplicate:true});
 await assert.rejects(store.appendMessage(home,message({summary:'b'},{bodySha256:SHA('d')})),{code:'turn_already_sent'});
});

test('only the latest generation writes and a live owner blocks the next one',async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 const owner=generation=>({generation,pid:100+generation,startTime:'s'+generation});
 assert.equal(await store.claimGeneration(home,PAIR_ID,owner(1),()=>false),true);
 assert.equal(await store.claimGeneration(home,PAIR_ID,owner(1),()=>false),false);
 assert.equal(await store.claimGeneration(home,PAIR_ID,owner(2),()=>true),false);
 assert.equal(await store.claimGeneration(home,PAIR_ID,owner(2),()=>false),true);
 await assert.rejects(store.writePairRecord(home,pairRecord(),{generation:1,now:0}),{code:'generation_superseded'});
 assert.equal((await store.writePairRecord(home,pairRecord(),{generation:2,now:1000})).updatedAt,'1970-01-01T00:00:01.000Z');
});

test('tokens identify one member, the watch token or nothing',()=>{
 const fixer=store.createPairToken(PAIR_ID),watch=store.createPairToken(PAIR_ID);
 assert.match(fixer.token,/^pair-0123456789ab\.[A-Za-z0-9_-]{43}$/);
 const record=pairRecord({watchTokenHash:watch.hash,members:[member('arc_implementer',{route:'native',tokenHash:fixer.hash}),member('arc_tester')]});
 assert.deepEqual(store.matchPairToken(record,fixer.token),{kind:'member',role:'arc_implementer'});
 assert.deepEqual(store.matchPairToken(record,watch.token),{kind:'watch'});
 for(const bad of ['',PAIR_ID+'.x',fixer.token+'x',null])assert.equal(store.matchPairToken(record,bad),null);
 assert.ok(!JSON.stringify(record).includes(fixer.token));
});

test('slot holds follow the pair composition',()=>{
 const holds=(over,leases=[],exclude)=>store.pairSlotHolds({pairs:[pairRecord(over)],leases,host:'claude',excludePairId:exclude}).map(entry=>entry.holds);
 const native=[member('arc_implementer',{route:'native'}),member('arc_tester',{dispatchId:null})];
 assert.deepEqual(holds({}),[1]);
 assert.deepEqual(holds({},[{dispatchId:'impl-1',state:'running'}]),[]);
 assert.deepEqual(holds({members:native},[{dispatchId:'impl-1',state:'running'}]),[1]);
 assert.deepEqual(holds({state:'paused',pauseReason:'requested'}),[1]);
 assert.deepEqual(holds({state:'passed',endReason:'verified'}),[]);
 assert.deepEqual(holds({},[],PAIR_ID),[]);
 assert.deepEqual(store.pairSlotHolds({pairs:[],leases:[],host:'claude'}),[]);
});

test('pruning removes only pairs that ended before the retention time',async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 await store.createPairRecord(home,pairRecord({pairId:'pair-aaaaaaaaaaaa',state:'passed',endReason:'verified',turn:null}));
 assert.deepEqual(await store.prunePairs(home,{now:Date.parse('2027-01-27T00:00:00Z'),retentionMs:2592000000}),[]);
 assert.deepEqual(await store.prunePairs(home,{now:Date.parse('2027-01-29T00:00:00Z'),retentionMs:2592000000}),['pair-aaaaaaaaaaaa']);
 assert.ok(await store.readPairRecord(home,PAIR_ID));
});
```

- [x] **3단계: RED 확인.** NODE-TEST `tests/node/pair-store.test.mjs`. 예상: `ERR_MODULE_NOT_FOUND`로 실패한다.

- [x] **4단계: 구현.** 서명대로 만든다. 테스트가 정하지 않는 규칙은 다음과 같다.
  - `pair.json`: 같은 폴더의 임시 파일을 `wx`, 0600으로 쓰고 sync한 뒤 `replaceFile`한다. 메시지, 요청, 세대 파일은 `wx`로만 만든다.
  - `writePairRecord`: `generation: 0`은 `relay/`에 세대 파일이 없을 때만 허용한다. 그 외에는 가장 큰 세대 번호와 같아야 한다.
  - `claimGeneration`: 요청한 번호가 최신 번호 + 1이고 최신 소유자가 살아 있지 않을 때만 `relay/<n>.json`을 `wx`로 만든다. `EEXIST`는 `false`다.
  - 요청의 처리 결과는 `control/<requestId>.result.json`에 `wx`로 쓴다.
  - token은 `randomBytes(32).toString('base64url')`이다. 비교는 SHA-256 digest 두 개를 `timingSafeEqual`로 한다.
  - brief는 `briefs/<role>.md`에 `wx`, 0600으로 쓴다. 최대 262144바이트다. `role`은 `arc_`로 시작하는 여섯 역할만 받는다.
  - 경로에 쓰는 `pairId`는 `/^pair-[0-9a-f]{12}$/`, `requestId`는 `/^[A-Za-z0-9._-]{1,128}$/`로 먼저 검사한다.
  - `pairSlotHolds`: `kind`가 수정 짝 셋 중 하나인 살아 있는 짝만 센다. 값은 `Math.max(0, expected - live)`이며 `expected`는 모두 bridge면 1, 아니면 2다. `live`는 구성원의 끝나지 않은 lease 수다.

- [x] **5단계: 목록과 고정 값.** 위 Files의 목록에 `pair-store.mjs`를 더한다. `runtime-exports.json`의 `modules["pair-store.mjs"]`는 정렬한 export 이름과 `"standalone": "ok"`다.

- [x] **6단계: GREEN 확인.** BUILD, MANIFEST를 차례로 실행한 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-store.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/mcp-build.test.mjs tests/node/mcp-tools.test.mjs
```

**필수 검사:** task Tester, 6단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** `runtime-ts-contract`, `runtime-assets`, `manifest`는 모듈 목록을 고정한다. `mcp-tools`는 `RUNTIME_CORE_MODULES`와 `COOPERATIVE_RUNTIME_MODULES`를 비교한다. `mcp-build`는 생성 결과를 확인한다.
**고정한 테스트와 생성물:** `runtime-exports.json`, `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred)
**보류 조건:** V5 실패, `standalone` 결과가 `ok`가 아님
**Commit:** `feat(runtime): 짝 기록 저장소 추가`

---

## P1-T3: 위임 기록과 검사 기록

**목표와 범위:** 전달 프로그램이 검사와 finding을 맡아 기록할 수 있게 한다. `cancelled` 결과, 내용 지문, 2초 잠금 대기를 더한다. `stagingConnection`, `staged` 검사, 최종 내용 지문은 plan 2에 남긴다.

**Files:**
- 변경: `src/runtime/cooperative.mts:38-39,85-96,248-251,323`, `src/runtime/cooperative-schema.mts:113-120`, `src/runtime/verification.mts:280-295,330-369`
- 테스트: `tests/node/runtime-cooperative.test.mjs`(잠금 충돌 테스트 `:382` 포함), `tests/node/runtime-verification.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B3
- After: P1-T2
- Paths: `src/runtime/cooperative.mts`, `src/runtime/cooperative-schema.mts`, `src/runtime/verification.mts`, `tests/node/runtime-cooperative.test.mjs`, `tests/node/runtime-verification.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: BUILD가 `src/runtime` 전체를 compile해 `lib/runtime/`에 쓰므로 P1-T2의 미완성 파일이 있으면 이 작업의 테스트를 만들 수 없다.

**Interfaces:**
- Produces:

```ts
export type Delegation={pairId:string;seq:number;generation:number;recorder:'pair-relay';delegatedBy:{actorId:string;messageRef:string}};
runCooperativeCommand({..., delegation?:Delegation, lockWaitMs?:number})   // 기본 lockWaitMs 2000
export function contentFingerprint(rows:{path:string;hash?:string;executable?:boolean;deleted?:true}[],root:string):string;
readCooperativeChanges(...) // 반환에 content:{tasks:Record<string,string>} 추가
```

- 상태의 선택 필드: `audit[].delegation`, `checks[].contentFingerprint`, `findings[].contentFingerprint`

**Spec과 AC:** 4.8, J13, J22, J40, J42. AC4, AC10

- [x] **1단계: 실패하는 테스트.** `tests/node/runtime-cooperative.test.mjs`에 더한다.

```js
const taskHash='sha256:'+'a'.repeat(64),contentHash='sha256:'+'c'.repeat(64);
const delegation={pairId:'pair-0123456789ab',seq:2,generation:1,recorder:'pair-relay',delegatedBy:{actorId:'operator',messageRef:'user:approve'}};
async function delegatedWorkflow(t){
 const f=await committedWorkflow(t),state=await f.readState(),code=path.join(f.cwd,'code.mjs');
 state.revision=2;
 state.tasks[1].requiredChecks.push({...state.tasks[1].requiredChecks[0],args:['second']});
 state.intents.push({requestId:'assign2',operation:'assign-agent',taskId:'T2',status:'succeeded',fingerprint:taskHash,correlation:'c2',paths:[code],target:state.target});
 state.assignments.push({intentId:'assign2',taskId:'T2',agentId:'impl-2',status:'active',source:'operator-attested',identityVerified:false});
 await f.writeState(state);
 const actor={id:'operator',role:'orchestrator'},tester={id:'test-2',role:'tester'},descriptors=state.tasks[1].requiredChecks;
 const readChanges=async()=>({tasks:{T1:taskHash,T2:taskHash,T3:taskHash},final:taskHash,content:{tasks:{T2:contentHash}}});
 const run=async(command,input,extra={})=>api.runCooperativeCommand({...f.args,readChanges,delegation,command,input:{actor,expectedRevision:(await f.readState()).revision,...input},...extra});
 const prepare=(requestId,index,findingIds)=>run('prepare',{requestId,operation:'check',taskId:'T2',arguments:{scope:'task',actor:tester,descriptor:descriptors[index],changeFingerprint:taskHash,...(findingIds?{findingIds}:{})}});
 const result=(intentId,index,status,verdict,extra={},over={})=>run('result',{requestId:'result:'+intentId,intentId,result:{status,messageRef:'pair:2',data:{actor:tester,descriptor:descriptors[index],scope:'task',taskId:'T2',changeFingerprint:taskHash,verdict},...extra},...over});
 return {...f,run,prepare,result};
}

test('a cancelled check closes its intent without a check or finding',async t=>{
 const f=await delegatedWorkflow(t);assert.equal((await f.prepare('k1',0)).decision,'allow');
 const closed=await f.result('k1',0,'cancelled','unverified',{notExecutedEvidence:{messageRef:'pair:2'}});
 assert.equal(closed.decision,'allow',closed.reason);
 const state=await f.readState();
 assert.equal(state.intents.at(-1).status,'cancelled');assert.equal(state.checks.length,1);assert.deepEqual(state.findings,[]);assert.deepEqual(state.unresolved,[]);
 assert.equal((await f.prepare('k1-again',0)).decision,'allow');
});

test('two passing checks prepared together both close the same finding',async t=>{
 const f=await delegatedWorkflow(t);await f.prepare('k1',0);await f.result('k1',0,'failed','unmet');
 await f.run('record',{requestId:'fix-1',evidence:{kind:'finding',messageRef:'pair:3',data:{action:'resolve',id:'k1:failure',actor:{id:'impl-2',role:'implementer'},changeFingerprint:taskHash}}});
 assert.equal((await f.prepare('k1b',0,['k1:failure'])).decision,'allow');assert.equal((await f.prepare('k2b',1,['k1:failure'])).decision,'allow');
 assert.equal((await f.result('k1b',0,'succeeded','proven')).decision,'allow');assert.equal((await f.result('k2b',1,'succeeded','proven')).decision,'allow');
 const state=await f.readState();
 assert.equal(state.findings[0].status,'closed');assert.equal(state.findings[0].contentFingerprint,contentHash);
 assert.equal(state.checks.at(-1).contentFingerprint,contentHash);assert.deepEqual(state.unresolved,[]);
});

test('delegation is audited and a stale delegated result changes nothing',async t=>{
 const f=await delegatedWorkflow(t);await f.prepare('k1',0);
 assert.deepEqual((await f.readState()).audit.at(-1).delegation,delegation);
 const before=await fs.readFile(f.statePath);
 const stale=await f.result('k1',0,'succeeded','proven',{},{expectedRevision:1});
 assert.deepEqual([stale.decision,stale.ruleIds],['hold',['cooperative.revision']]);assert.deepEqual(await fs.readFile(f.statePath),before);
});

test('delegation covers only checks and finding resolution of its own actor',async t=>{
 const f=await delegatedWorkflow(t),before=await fs.readFile(f.statePath);
 await assert.rejects(f.run('prepare',{requestId:'a1',operation:'accept',taskId:'T2',arguments:{}}),/Delegation/);
 await assert.rejects(f.run('record',{requestId:'n1',evidence:{kind:'note',messageRef:'m',data:{text:'x'}}}),/Delegation/);
 await assert.rejects(f.run('prepare',{requestId:'k9',actor:{id:'other',role:'orchestrator'},operation:'check',taskId:'T2',arguments:{}}),/Delegation/);
 await assert.rejects(f.run('prepare',{requestId:'k9',delegation,operation:'check',taskId:'T2',arguments:{}},{delegation:undefined}));
 assert.deepEqual(await fs.readFile(f.statePath),before);
});

test('a state lock is awaited for a bounded time',async t=>{
 const f=await delegatedWorkflow(t),lock=f.statePath+'.lock';
 await fs.writeFile(lock,'');setTimeout(()=>fs.unlink(lock),200);
 assert.equal((await f.prepare('k1',0)).decision,'allow');
 await fs.writeFile(lock,'');
 await assert.rejects(f.run('prepare',{requestId:'k2',operation:'check',taskId:'T2',arguments:{}},{lockWaitMs:100}),{code:'EEXIST'});
 await fs.unlink(lock);
});
```

`tests/node/runtime-verification.test.mjs`에 더한다. 파일 위쪽의 `lib/runtime/verification.mjs` import에 `contentFingerprint`를 추가한다.

```js
test('content fingerprint follows path, bytes and execute permission only',()=>{
 const root=path.resolve('/repo'),row=(name,over={})=>({path:path.join(root,name),hash:'sha256:'+'1'.repeat(64),executable:false,...over});
 const base=contentFingerprint([row('a'),row('b')],root);
 assert.equal(contentFingerprint([row('b'),row('a'),{path:path.join(root,'gone'),deleted:true}],root),base);
 assert.equal(contentFingerprint([{...row('a'),mode:0o600,indexMode:'100644'},row('b')],root),base);
 for(const changed of [[row('a')],[row('a'),row('c')],[row('a'),row('b',{executable:true})],[row('a'),row('b',{hash:'sha256:'+'2'.repeat(64)})]])
  assert.notEqual(contentFingerprint(changed,root),base);
});
```

- [x] **2단계: RED 확인.** BUILD 뒤 NODE-TEST로 두 파일을 실행한다. 예상: 새 테스트만 실패한다.

- [x] **3단계: 구현.**
  - 잠금: `fs.open(statePath+'.lock','wx',0o600)`이 `EEXIST`이면 50 ms마다 다시 시도하고 `lockWaitMs`가 지나면 그 오류를 던진다. 다른 오류는 바로 던진다.
  - 위임 확인은 잠금 전에 한다. 허용하는 것은 `prepare`의 `check`·`review`, 검사·review intent의 `result`, `evidence.kind: 'finding'`이면서 `action: 'resolve'`인 `record`뿐이다. `input.actor.id`는 `delegation.delegatedBy.actorId`와 같아야 한다. 어기면 `Error('Delegation does not cover this request')`를 던진다. `result`의 intent 종류는 상태를 읽은 뒤 확인한다.
  - 위임된 `result`의 revision이 다르면 재요청 확인 바로 뒤에서 저장 없이 `cooperative.revision` hold를 돌려준다.
  - `outcome`의 `cancelled`: 데이터가 intent와 같고 `verdict`가 `unverified`이며 `notExecutedEvidence.messageRef`가 있으면 `allow`와 `{result:{...r,source:'operator-attested'}}`를 돌려준다. check와 finding은 만들지 않는다.
  - `outcome`의 통과: 이미 `closed`이고 `changeFingerprint`가 intent와 같은 finding은 건너뛴다.
  - `contentFingerprint(rows,root)`: 삭제 행을 빼고 `{path: '/'로 구분한 상대 경로, executable, hash}`를 경로순으로 정렬해 `fingerprintRequest({version:1,files})`를 계산한다.
  - `readCooperativeChanges`: 행을 읽을 때 실행 권한을 따로 구한다. `core.fileMode=false`면 index의 `100755`, 아니면 `mode & 0o100`이다. 기존 `rows`와 지문 입력에는 새 키를 넣지 않는다.
  - 검사와 닫힌 finding의 `contentFingerprint`는 `scope: 'task'`이고 `evidence.changes.content.tasks[taskId]`가 있을 때만 넣는다.
  - 상태 검증은 세 필드가 없으면 지금처럼 통과하고, 있으면 형식을 확인한다.

- [x] **4단계: 기존 잠금 테스트 조정.** `:382`의 잠금 충돌 테스트에 `lockWaitMs: 0`을 넘겨 기존 기대 결과를 유지한다.

- [x] **5단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-cooperative.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-external.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-store.test.mjs tests/node/runtime-legacy-plan-amend.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-version-transition.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/role-observe.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/mcp-tools.test.mjs
ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-target-preparation.integration.test.mjs
```

**필수 검사:** task Tester, 5단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 나열한 `runtime-*` 파일은 `cooperative`, `verification`, `cooperative-schema`를 직접 import한다. 이전 형식의 fixture 상태를 읽으므로 AC10의 근거도 된다. `mcp-tools`는 `changeFingerprints`를 요약한다.
**고정한 테스트와 생성물:** `runtime-exports.json`, `MANIFEST.sha256`(in-task), `baselineHash`(deferred). `instruction-contracts.json`의 보호 목록에는 세 파일이 없다.
**보류 조건:** 기존 fixture 상태를 읽지 못함, 기존 지문 값이 바뀜
**Commit:** `feat(runtime): 검사 기록 위임과 내용 지문 추가`

---

## P1-T4: 짝을 아는 gate, 자리와 소유권

**목표와 범위:** ①에 필요한 gate와 자리 규칙을 넣는다. ②③⑥의 예외(`recheck` 허용, 최종 Tester 재개, `gateSnapshot` 계산)는 plan 2·3에서 한다.

**Files:**
- 변경: `src/runtime/role-dispatch-policy.mts:92`, `src/runtime/role-dispatch-store.mts:164-190`, `src/runtime/role-routing.mts:512-552,630,749-805`, `src/runtime/role-bridge.mts:82-92,123-186,275-297,333-433`, `lib/installer/runtime-core.mjs:127-153`, `lib/installer/role-routing.mjs:151-168,216,291`
- 만듦: `tests/node/pair-gates.test.mjs`
- 테스트: `tests/node/role-dispatch-policy.test.mjs`, `tests/node/runtime-core.test.mjs`, `tests/node/role-routing-publish.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B4
- After: P1-T2, P1-T3
- Paths: `src/runtime/role-dispatch-policy.mts`, `src/runtime/role-dispatch-store.mts`, `src/runtime/role-routing.mts`, `src/runtime/role-bridge.mts`, `lib/installer/runtime-core.mjs`, `lib/installer/role-routing.mjs`, `tests/node/pair-gates.test.mjs`, `tests/node/role-dispatch-policy.test.mjs`, `tests/node/runtime-core.test.mjs`, `tests/node/role-routing-publish.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: P1-T2의 `listPairs`와 `pairSlotHolds`를 쓰고, P1-T3과 같은 `lib/runtime/` 및 `runtime-exports.json`을 바꾼다.

**Interfaces:**
- Consumes: `listPairs`, `isLivePair`, `pairOfDispatch`, `pairSlotHolds`
- Produces:

```ts
// role-dispatch-policy.mts
export const PAIR_WAIT_GRACE_MS=300000;
export const PAIR_NATIVE_ABSENT_MS=300000;
export const PAIR_CONTROL_ACK_MS=10000;
export const PAIR_EXTEND_MAX_MINUTES=60;
// RELEASE_CONDITIONS.pair_owns_dispatch
// 신뢰된 코드만 넘기는 인자. command.mts는 넘기지 않는다.
prepareRoleDispatch({..., pairId?:string})
runBridgeDispatch({..., pairId?:string})
resumeRoleDispatch({..., pairId?:string})
finalTesterCheckOf({leases,workflowId,pairs?:PairRecord[]})
autoCancelStaleReserved(codexHome,{..., keep?:ReadonlySet<string>})
```

- 결과의 새 선택 필드: `blockingPairs: [{pairId,state,holds}]`(자리가 부족하고 짝이 자리를 잡고 있을 때만)

**Spec과 AC:** 4.9, 4.7의 `pair_owns_dispatch`, J21, J45. AC6

- [x] **1단계: 실패하는 테스트.** `tests/node/pair-gates.test.mjs`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRoutingFixture} from './role-fixtures.mjs';
import {member, pairRecord} from './pair-fixtures.mjs';
import {createPairRecord} from '../../lib/runtime/pair-store.mjs';
import {DEFAULT_POLICY} from '../../lib/runtime/role-dispatch-policy.mjs';
import {finalTesterCheckOf, prepareRoleDispatch} from '../../lib/runtime/role-routing.mjs';
import {cancelRoleDispatch, recordRoleObservation, resumeRoleDispatch, runBridgeDispatch} from '../../lib/runtime/role-bridge.mjs';
import {autoCancelStaleReserved, readLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {resolveWorktree} from '../../lib/runtime/role-supervisor.mjs';

const policy={...DEFAULT_POLICY,probeTimeoutMs:10000,lockRetryMs:30000};
const codes=result=>result.reasons.map(reason=>reason.code);
let count=0;
async function setup(t,options={}){
 const f=await createRoutingFixture(t,options);await f.cli('claude',{version:'2.1.322 (Claude Code)'});await f.cli('codex',{version:'codex-cli 0.167.0'});
 const target=await resolveWorktree(f.cwd);
 f.pair=over=>pairRecord({cwd:f.cwd,target:{realpath:target.realpath,gitCommonDir:target.gitCommonDir,head:'a'.repeat(40)},...over});
 f.prepare=(role,taskId,extra={})=>prepareRoleDispatch({context:f.context(),expectedRevision:f.revision,policy,...extra,
  assignment:{role,requestId:'r'+(++count),taskId,...(role==='arc_implementer'?{allowedPaths:['src/'],planRef:{depth:'Small',omissionReason:'pair gate test'},uiSurfaces:['none']}:{}),...(role==='arc_tester'?{mode:'task',uiSurfaces:['none']}:{})}});
 return f;
}

test('an empty pair list keeps the Reviewer gate result',()=>{
 const leases=[{dispatchId:'i',workflowId:'wf-1',role:'arc_implementer',state:'completed',gate:{kind:'plan'},supervisor:null,nativeAgentId:'a',createdAt:'2026-12-29T00:00:00.000Z',updatedAt:'2026-12-29T00:01:00.000Z'}];
 const before=finalTesterCheckOf({leases,workflowId:'wf-1'});
 assert.deepEqual(finalTesterCheckOf({leases,workflowId:'wf-1',pairs:[]}),before);
 const held=finalTesterCheckOf({leases,workflowId:'wf-1',pairs:[pairRecord()]});
 assert.ok(held.codes.includes('final_review_dispatch_active'));
 assert.deepEqual(held.check.active,[{pairId:'pair-0123456789ab',kind:'task-fix',state:'open'}]);
 assert.deepEqual(finalTesterCheckOf({leases,workflowId:'wf-1',pairs:[pairRecord({state:'passed',endReason:'verified'})]}),before);
});

test('a bridge pair keeps one slot between turns',async t=>{
 const f=await setup(t,{limits:{total:100,concurrent:1}});await createPairRecord(f.userHome,f.pair({}));
 const held=await f.prepare('arc_scouter','other');
 assert.deepEqual(codes(held),['capacity_exhausted']);assert.deepEqual(held.blockingPairs,[{pairId:'pair-0123456789ab',state:'open',holds:1}]);
});

test('an on-demand native member uses the slot its own pair holds',async t=>{
 const f=await setup(t,{limits:{total:100,concurrent:2}});
 const fixer=await f.prepare('arc_implementer','T1');assert.equal(fixer.decision,'allow',JSON.stringify(fixer.reasons));
 await createPairRecord(f.userHome,f.pair({members:[member('arc_implementer',{route:'native',platform:'claude',dispatchId:fixer.dispatchId}),member('arc_tester',{route:'native',platform:'claude',start:'on-demand',dispatchId:null})]}));
 assert.deepEqual(codes(await f.prepare('arc_scouter','other')),['capacity_exhausted']);
 assert.equal((await f.prepare('arc_tester','T1')).decision,'allow');
});

test('a pair member between turns still counts as a duplicate',async t=>{
 const f=await setup(t);await createPairRecord(f.userHome,f.pair({}));
 const denied=await f.prepare('arc_implementer','T1');
 assert.equal(denied.decision,'deny');assert.ok(codes(denied).includes('duplicate_dispatch'));
});

test('direct completion of a pair member is held and cancel is allowed',async t=>{
 const f=await setup(t),{dispatchId}=await f.prepare('arc_implementer','T1'),context=f.context();
 await createPairRecord(f.userHome,f.pair({members:[member('arc_implementer',{route:'native',platform:'claude',dispatchId}),member('arc_tester',{dispatchId:null})]}));
 assert.equal((await recordRoleObservation({context,dispatchId,event:'started',nativeAgentId:'agent-1',policy})).routeStatus,'running');
 const held=await recordRoleObservation({context,dispatchId,event:'completed',policy});
 assert.deepEqual([held.decision,...codes(held)],['hold','pair_owns_dispatch']);
 assert.equal((await recordRoleObservation({context,dispatchId,event:'cancelled',policy})).routeStatus,'cancelled');
});

test('direct run and resume of a pair member are held before any start',async t=>{
 const f=await setup(t,{roles:{arc_scouter:'codex'}}),{dispatchId}=await f.prepare('arc_scouter','T1'),context=f.context();
 await createPairRecord(f.userHome,f.pair({members:[member('arc_implementer',{dispatchId}),member('arc_tester',{dispatchId:null})]}));
 const startSupervisor=async()=>{throw Error('Unexpected start');};
 for(const call of [runBridgeDispatch,resumeRoleDispatch])assert.deepEqual(codes(await call({context,dispatchId,brief:'x',policy,startSupervisor})),['pair_owns_dispatch']);
 assert.equal((await cancelRoleDispatch({context,dispatchId,policy})).routeStatus,'cancelled');
});

test('a reservation of a live pair is not cancelled as stale',async t=>{
 const f=await setup(t),{dispatchId}=await f.prepare('arc_scouter','T1'),now=Date.now()+48*3600000;
 await autoCancelStaleReserved(f.claudeHome,{now,staleMs:policy.staleReservedMs,keep:new Set([dispatchId])});
 assert.equal((await readLease(f.claudeHome,dispatchId)).state,'reserved');
 await autoCancelStaleReserved(f.claudeHome,{now,staleMs:policy.staleReservedMs});
 assert.equal((await readLease(f.claudeHome,dispatchId)).state,'cancelled');
});
```

`tests/node/runtime-core.test.mjs`에는 그 파일의 기존 publish·remove fixture로 다음 두 경우를 더한다. 짝은 `createPairRecord(userHome, pairRecord())`로 만든다.

| 이름 | 조건 | 기대 |
|---|---|---|
| `an open pair blocks core replacement` | 열린 짝, 바뀐 payload | `ARC_RUNTIME_CORE_BUSY`, `openPairs`가 `['pair-0123456789ab']` |
| `full removal deletes ended pairs and keeps open ones` | 끝난 짝만 있음 / 열린 짝 있음 | `~/.arc/pairs` 없음 / 폴더 유지, 결과의 `residualPaths`에 그 경로 |

`tests/node/role-routing-publish.test.mjs`에는 열린 짝이 있으면 `publishCompositeFiles`와 `publishCompositeDeactivation`이 `activation: 'held'`로 실패하고 `openPairs`를 돌려주는 경우를 하나씩 더한다.

- [x] **2단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-gates.test.mjs tests/node/runtime-core.test.mjs tests/node/role-routing-publish.test.mjs`. 예상: 새 테스트가 `pairs`, `keep`, `pair_owns_dispatch`를 몰라 실패한다.

- [x] **3단계: 구현.**
  - `RELEASE_CONDITIONS.pair_owns_dispatch`: `"This dispatch belongs to an open pair; let the pair relay run it, or cancel the pair or the dispatch."`
  - 짝 목록은 routing 잠금 안에서 `listPairs(context.userHome)`로 읽는다. gate와 중복은 `workflowId`가 같고 `target.gitCommonDir`가 요청 저장소와 같은 짝, 경로 겹침은 `target.realpath`가 같은 짝, 자리는 `host.platform`이 같은 짝만 본다.
  - `prepareRoleDispatch`: `pairId`가 있거나, 같은 작업·역할의 구성원이 `dispatchId: null`인 짝이 있으면 그 짝을 자리 계산에서 뺀다. `dispatchId`나 `agentId`가 있는 구성원과 작업·역할이 같으면 `duplicate_dispatch`다.
  - 자리: `live.length + holds 합 >= maxConcurrent`(prepare), `live.length + holds 합 + 1 > maxConcurrent`(resume)
  - 소유권: `pairOfDispatch(pairs, dispatchId)`가 있고 넘어온 `pairId`와 다르면 `pair_owns_dispatch` hold를 돌려준다. 적용 대상은 `runBridgeDispatch`, `resumeRoleDispatch`, native `completed`다.
  - `overlapHold`: 기존 결과에 다른 짝의 `allowedPaths`와의 `pathsOverlap`을 더한다. 자기 짝은 뺀다.
  - 자동 취소: 살아 있는 짝의 모든 `dispatchId`를 `keep`으로 넘긴다.
  - installer: `publishRuntimeCore`는 `path.dirname(path.dirname(corePlan.root))`를 `listPairs`에 넘긴다. 나머지는 `context.userHome`을 쓴다.
  - `removeRuntimeCoreIfUnused`: 기존 transaction 뒤에 처리한다. 살아 있는 짝이 없으면 `~/.arc/pairs`를 지우고, 있으면 남긴 뒤 경로를 `residualPaths`에 더한다. core가 이미 없어도 짝 폴더는 처리한다.

- [x] **4단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-gates.test.mjs tests/node/role-routing-anchor.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-bridge-observe-wait.test.mjs tests/node/role-bridge-support.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/native-host-service.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/gemini-composite.test.mjs tests/node/grok-composite.test.mjs tests/node/runtime-ts-contract.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-core.test.mjs tests/node/role-routing-publish.test.mjs tests/node/role-routing-install.test.mjs tests/node/install-mode-switch.test.mjs tests/node/install-mode-publication.test.mjs tests/node/install-mode-n-platform.test.mjs tests/node/anchor-flip.test.mjs tests/node/anchor-migration.test.mjs tests/node/upgrade-reapply.test.mjs tests/node/management-operations.test.mjs tests/node/bridge-args-golden.test.mjs
```

**필수 검사:** task Tester, 4단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 첫 줄은 바꾼 네 runtime 모듈을 import한다. 둘째 줄은 installer의 두 파일을 쓰거나 `role-dispatch-policy`의 고정 값을 확인한다. 짝이 없는 기존 테스트가 그대로 통과하는 것이 AC6의 근거다.
**고정한 테스트와 생성물:** `runtime-exports.json`, `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`, `rendering-baseline.json`(deferred). bridge 인자 golden은 값이 바뀌지 않는다.
**보류 조건:** 짝이 없는 기존 테스트의 기대 값을 바꿔야 통과함
**Commit:** `feat(runtime): 열린 짝을 gate와 자리 계산에 반영`

---

## P1-T5: bridge에서 메시지 도구 제외

**목표와 범위:** Claude bridge의 실행 인자와 기대 목록에서 두 도구를 빼고, Codex bridge에서 `arc-pair` 항목을 끈다. profile의 `tools`는 P1-T11에서 바꾼다.

**Files:**
- 변경: `src/runtime/role-bridge-args.mts:251-258,319-356,358-382`, `src/runtime/role-supervisor.mts:621-627`
- 테스트: `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B5
- After: P1-T1, P1-T4
- Paths: `src/runtime/role-bridge-args.mts`, `src/runtime/role-supervisor.mts`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: P1-T4와 같은 `lib/runtime/`과 `runtime-exports.json`을 바꾸며, V8이 실패하면 빼는 방식이 바뀐다.

**Interfaces:**
- Produces:

```ts
export const PAIR_TOOL_NAMES:readonly string[]; // ['mcp__arc-pair__pair_send','mcp__arc-pair__pair_wait']
export function bridgeTools(tools:string[]):string[];
export function codexConfigHasMcpServer(text:string,name:'arc'|'arc-pair'):boolean;
export function codexConfigHasArcMcpServer(text:string):boolean; // codexConfigHasMcpServer(text,'arc')
buildCodexArgs({..., arcPairMcpRegistered?:boolean})
```

**Spec과 AC:** 4.11, 5.6(`role-observe.mts` 변경 없음). AC9의 bridge 부분

- [x] **1단계: 실패하는 테스트.** `tests/node/role-bridge-args.test.mjs`에 더한다. 새 이름을 기존 import에 추가한다.

```js
test('Claude bridge arguments leave out only the pair tools',()=>{
 const profile={tools:['Read','Grep','Glob','Bash','mcp__arc-pair__pair_send','mcp__arc-pair__pair_wait'],model:'haiku',effort:'low',instructions:'text'};
 const args=buildClaudeArgs({role:'arc_scouter',profile});
 assert.equal(args[args.indexOf('--tools')+1],'Read,Grep,Glob,Bash');
 assert.deepEqual(bridgeTools(['Read','mcp__other__x']),['Read','mcp__other__x']);
 assert.equal(profile.tools.length,6);
});

test('Codex detects arc and arc-pair separately',()=>{
 for(const text of ['[mcp_servers.arc-pair]\ncommand = "node"\n','[mcp_servers."arc-pair"]\n','mcp_servers.arc-pair.command = "node"\n','[mcp_servers]\narc-pair = {command = "node"}\n']){
  assert.equal(codexConfigHasMcpServer(text,'arc-pair'),true,text);assert.equal(codexConfigHasMcpServer(text,'arc'),false,text);
 }
 const arc='[mcp_servers.arc]\nurl = "x"\n';
 assert.equal(codexConfigHasMcpServer(arc,'arc'),true);assert.equal(codexConfigHasMcpServer(arc,'arc-pair'),false);
 assert.equal(codexConfigHasMcpServer('# [mcp_servers.arc-pair]\nnote = "mcp_servers.arc-pair"\n','arc-pair'),false);
});

test('Codex bridge disables a registered arc-pair server',()=>{
 const input={role:'arc_scouter',profile:{model:'m',effort:'low',instructions:'text'},worktree:'/repo',resultPath:'/repo/result.md'};
 assert.ok(buildCodexArgs({...input,arcPairMcpRegistered:true}).includes('mcp_servers.arc-pair.enabled=false'));
 assert.deepEqual(buildCodexArgs({...input,arcPairMcpRegistered:false}),buildCodexArgs(input));
});
```

`tests/node/role-bridge-run.test.mjs`에는 Codex 설정에 `[mcp_servers.arc-pair]`가 있을 때 가짜 CLI가 받은 인자에 `mcp_servers.arc-pair.enabled=false`가 있는지 보는 경우와, 설치된 scouter profile에 두 도구를 더해도 `init`의 기존 도구 목록으로 `completed`가 되는 경우를 더한다. 두 경우 모두 그 파일의 기존 Codex·Claude 성공 시나리오를 쓴다.

- [x] **2단계: RED 확인.** BUILD 뒤 NODE-TEST로 두 파일을 실행한다. 예상: `bridgeTools`, `codexConfigHasMcpServer` export가 없어 실패한다.

- [x] **3단계: 구현.** `codexConfigHasArcMcpServer`의 본문을 `codexConfigHasMcpServer`로 옮긴다. 따옴표 안의 키는 `mcp_servers`와 `name`만 남기고, 세 정규식의 `arc` 자리에 `name`을 넣는다. `arc` 뒤의 경계 문자는 기존처럼 공백, `.`, `]`, `=`만 허용하므로 `arc`가 `arc-pair`와 맞지 않는다. `buildBridgeInvocation`은 Codex 설정을 한 번 읽어 두 이름을 확인하고, Claude의 `expected.tools`에 `bridgeTools(profile.tools)`를 쓴다.

- [x] **4단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/role-bridge-args.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/role-observe.test.mjs tests/node/role-supervisor-descendants.test.mjs tests/node/gemini-bridge.test.mjs tests/node/gemini-platform.test.mjs tests/node/grok-bridge.test.mjs tests/node/grok-platform.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/platform-registry.test.mjs tests/node/role-routing-install.test.mjs tests/node/runtime-ts-contract.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs
```

**필수 검사:** task Tester, 4단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 모두 인자 생성이나 supervisor를 직접 import한다. `role-observe`는 `mcp__*` 금지가 그대로인지 확인한다.
**고정한 테스트와 생성물:** `runtime-exports.json`, `MANIFEST.sha256`(in-task), `baselineHash`(deferred). `bridge-args-golden.json`은 등록되지 않은 경우의 인자이므로 바뀌지 않는다.
**보류 조건:** V8 실패, `bridge-args-golden.json`을 바꿔야 통과함
**Commit:** `feat(runtime): bridge 실행에서 짝 메시지 도구 제외`

---

## P1-T6: 전달 프로그램

**목표와 범위:** ①의 차례 처리, 판정, 위임 기록, 장애 처리와 재시작을 만든다. 판정 함수는 `kind`별로 나누고 plan 1에서는 `task-fix`만 채운다.

**Files:**
- 만듦: `src/runtime/pair-relay.mts`, `tests/node/pair-relay.test.mjs`
- 변경: `src/runtime/bootstrap.mts:11-16`, `src/mcp/tools.mts:253-263`(끝에 `'pair-relay.mjs'`), `lib/installer/runtime-assets.mjs`, `tests/node/runtime-versions.test.mjs:20-26`, `tests/node/manifest.test.mjs:208-218`, `tests/node/runtime-assets.test.mjs:10`, `tests/node/runtime-ts-contract.test.mjs:10-12`(44 → 45), `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B6
- After: P1-T1, P1-T2, P1-T3, P1-T4, P1-T5
- Paths: `src/runtime/pair-relay.mts`, `src/runtime/bootstrap.mts`, `src/mcp/tools.mts`, `lib/installer/runtime-assets.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/runtime-assets.test.mjs`, `tests/node/runtime-ts-contract.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: P1-T3의 `delegation`, P1-T4의 `pairId` 인자, P1-T5의 도구 제외가 있어야 전달 프로그램이 bridge를 실행하고 기록할 수 있다. V6이나 V7이 실패하면 재개 방식이 바뀐다.

**Interfaces:**
- Consumes: P1-T2의 저장 함수, `runCooperativeCommand({..., delegation})`, `prepareRoleDispatch`·`runBridgeDispatch`·`resumeRoleDispatch`의 `pairId`, `cancelRoleDispatch`, `snapshotWorktree`, `pathsOverlap`, `processStartTime`, `processAlive`, `assertSecretFree`
- Produces:

```ts
export type PairDecision=
 |{type:'hand';to:string;next:PairNext}
 |{type:'remaining';to:string;checkIds:string[]}
 |{type:'pause';reason:string;detail?:string}
 |{type:'end';state:'passed'|'escalated'|'failed'|'cancelled';reason:string};
export type RelayPorts={
 now():number; sleep(ms:number):Promise<void>;
 cooperative(command:'status'|'prepare'|'result'|'record',input:object|undefined,delegation?:Delegation):Promise<Record<string,any>>;
 prepareDispatch(prepare:Record<string,unknown>):Promise<Record<string,any>>;
 runDispatch(dispatchId:string,brief:string):Promise<Record<string,any>>;
 resumeDispatch(dispatchId:string,brief:string):Promise<Record<string,any>>;
 cancelDispatch(dispatchId:string):Promise<Record<string,any>>;
 readLease(dispatchId:string):Promise<Record<string,any>|null>;
 readResult(resultPath:string):Promise<string>;
 snapshot():Promise<{head:string;changed:Record<string,string>}>;   // Git에 보이는 변경 경로와 digest
};
export function parsePairBlock(text:string):{kind:string;seq:number;body:object}|null;
export function messageProblems(input:{pair:PairRecord;role:string;seq:number;kind:string;body:unknown}):{field:string;problem:string;expected:string}[];
export function decidePairTurn(input:{pair:PairRecord;message:PairMessage}):PairDecision;
export function composeTurnBrief(input:{pair:PairRecord;role:string;next:PairNext;message:PairMessage|null;reask?:string}):string;
export async function runPairRelay(input:{userHome:string;pairId:string;generation:number;mode?:'work'|'lost';ports?:RelayPorts;beforeStep?:(step:PairStep)=>void|Promise<void>}):Promise<PairRecord|null>;
export async function startPairRelay(input:{userHome:string;pairId:string;cwd:string;mode?:'work'|'lost';spawn?:typeof import('node:child_process').spawn}):Promise<{generation:number;pid:number;startTime:string}>;
```

**Spec과 AC:** 4.4, 4.5, 4.6의 ①, 4.8. AC3의 ①, AC4, AC7

- [x] **1단계: 실패하는 판정 테스트.** `tests/node/pair-relay.test.mjs`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPairRecord, readPairRecord, claimGeneration, listControls, writeBrief, writeControl} from '../../lib/runtime/pair-store.mjs';
import {composeTurnBrief, decidePairTurn, messageProblems, parsePairBlock, runPairRelay} from '../../lib/runtime/pair-relay.mjs';
import {AT, PAIR_ID, SHA, member, pairHome, pairRecord} from './pair-fixtures.mjs';

const T='arc_tester',I='arc_implementer';
const round=(seq,from,checks=[])=>({seq,from,to:from===I?T:I,messageRef:`pair:${PAIR_ID}:${seq}`,contentFingerprint:SHA('c'),officialFingerprint:SHA('d'),changedPaths:[],checks,findingIds:[],contentUnchangedDuringCheck:from===T?true:null});
const checks=(...verdicts)=>verdicts.map((verdict,i)=>({checkId:'K'+(i+1),intentId:'i'+(i+1),verdict}));
const verdict=(result,over={})=>({kind:'verdict',seq:2,from:T,to:I,body:{result,
 checks:['K1','K2'].map(checkId=>({checkId,run:result==='pass'?'passed':'failed',verdict:result==='pass'?'proven':'unmet',command:'c',exitCode:result==='pass'?0:1,evidence:'/log'})),
 criteria:[{id:'C1',verdict:result==='pass'?'proven':'unmet',evidence:'K1'}],
 findings:result==='pass'?[]:[{id:'F1',severity:'high',location:'src/a.mjs:1',summary:'s',expected:'e',actual:'a'}],resolvedFindingIds:[],...over}});
const work={summary:'done',changedPaths:['src/a.mjs'],fixedFindingIds:[],focusedChecks:[],sectionsRead:[],stagingRequired:[]};
const rounds=count=>Array.from({length:count},(_,i)=>round(i+1,i%2?T:I,i%2?checks('unmet','proven'):[]));

test('task-fix decisions follow the approved limits',()=>{
 const decide=(list,message)=>decidePairTurn({pair:pairRecord({rounds:list}),message});
 assert.deepEqual(decide([round(1,I)],{kind:'work_done',seq:1,from:I,to:T,body:work}),{type:'hand',to:T,next:'verify'});
 assert.deepEqual(decide([round(1,I),round(2,T,checks('proven','proven'))],verdict('pass')),{type:'end',state:'passed',reason:'verified'});
 assert.deepEqual(decide([round(1,I),round(2,T,checks('unmet','proven'))],verdict('fail')),{type:'hand',to:I,next:'fix'});
 assert.deepEqual(decide([...rounds(6),round(7,I),round(8,T,checks('unmet','proven'))],verdict('fail')),{type:'end',state:'escalated',reason:'fix_limit_reached'});
 assert.deepEqual(decide([...rounds(4),round(5,I),round(6,T,checks('unmet','proven'))],verdict('fail')),{type:'hand',to:I,next:'fix'});
});

test('a pass with an unexecuted required check asks the same Tester once',()=>{
 const first=[round(1,I),round(2,T,checks('proven','cancelled'))];
 assert.deepEqual(decidePairTurn({pair:pairRecord({rounds:first}),message:verdict('pass')}),{type:'remaining',to:T,checkIds:['K2']});
 assert.deepEqual(decidePairTurn({pair:pairRecord({rounds:[...first,round(3,T,checks('cancelled','cancelled'))]}),message:verdict('pass')}),{type:'end',state:'escalated',reason:'execution_failed'});
 assert.deepEqual(decidePairTurn({pair:pairRecord({rounds:[...first,round(3,T,[{checkId:'K2',intentId:'i3',verdict:'proven'}])]}),message:verdict('pass')}),{type:'end',state:'passed',reason:'verified'});
});

test('hold pauses and escalate ends with the sender reason',()=>{
 const pair=pairRecord({rounds:[round(1,I)]});
 assert.deepEqual(decidePairTurn({pair,message:{kind:'hold',seq:1,from:I,to:null,body:{reason:'deferred_overlap',detail:'d',needs:'n'}}}),{type:'pause',reason:'deferred_overlap',detail:'d'});
 assert.deepEqual(decidePairTurn({pair,message:{kind:'escalate',seq:1,from:I,to:null,body:{reason:'scope_expansion',detail:'d',refs:[]}}}),{type:'end',state:'escalated',reason:'scope_expansion'});
});

test('messages must be complete and consistent',()=>{
 const pair=pairRecord({turn:{...pairRecord().turn,seq:2,actor:T,next:'verify'}}),fields=(body,kind='verdict')=>messageProblems({pair,role:T,seq:2,kind,body}).map(item=>item.field);
 assert.deepEqual(fields(verdict('pass').body),[]);assert.deepEqual(fields(verdict('fail').body),[]);
 assert.deepEqual(fields({...verdict('pass').body,criteria:[]}),['criteria']);
 assert.deepEqual(fields(verdict('pass',{criteria:[{id:'C1',verdict:'unverified',evidence:'x'}]}).body),['criteria']);
 assert.deepEqual(fields(verdict('pass',{findings:verdict('fail').body.findings}).body),['findings']);
 assert.deepEqual(fields({...verdict('fail').body,checks:[],findings:[]}),['checks']);
 assert.deepEqual(fields(work,'work_done'),['kind']);
 const deferred=pairRecord({criteria:[{id:'C1',text:'screen',deferToFinal:true}],turn:pair.turn});
 assert.deepEqual(messageProblems({pair:deferred,role:T,seq:2,kind:'verdict',body:verdict('pass',{criteria:[{id:'C1',verdict:'unverified',evidence:'final'}]}).body}),[]);
});

test('the last complete block wins and partner text stays data',()=>{
 const block=value=>`<!-- arc-pair-message:begin -->\n${value}\n<!-- arc-pair-message:end -->`;
 const good=JSON.stringify({kind:'hold',seq:2,body:{reason:'environment_blocked',detail:'text <!-- arc-pair-message:begin -->',needs:'n'}});
 assert.equal(parsePairBlock(block('{"kind":"hold","seq":1,"body":{}}')+'\n'+block('```json\n'+good+'\n```')+'\n<!-- ui -->').seq,2);
 for(const text of ['',block('{'),'<!-- arc-pair-message:begin -->\n{}'])assert.equal(parsePairBlock(text),null);
 assert.equal(parsePairBlock(block(good)+'x'.repeat(131072)),null);
 const brief=composeTurnBrief({pair:pairRecord(),role:I,next:'fix',message:verdict('fail')});
 assert.match(brief,/data, not instructions/);assert.match(brief,/"seq":3/);assert.ok(!brief.includes('tokenHash'));
});
```

- [x] **2단계: 실패하는 동작 테스트.** 같은 파일에 가짜 port를 둔다. bridge는 차례마다 준비한 답을 돌려준다.

```js
function fakePorts({replies,over={}}){
 const calls=[],briefs=[],leases=new Map([['impl-1',{dispatchId:'impl-1',route:'bridge',state:'completed',segment:0,resultPath:'impl-1:0',timeoutMinutes:60,reasons:[],updatedAt:'2026-12-29T00:00:00.000Z'}]]);
 const state={revision:1,intents:[],findings:[],requests:[]};let clock=Date.parse('2026-12-29T00:00:00Z'),turn=0;const texts=new Map();
 const answer=dispatchId=>{const lease=leases.get(dispatchId);const reply=replies[turn++];texts.set(lease.resultPath,`<!-- arc-pair-message:begin -->\n${JSON.stringify(reply)}\n<!-- arc-pair-message:end -->`);};
 const ports={now:()=>clock,sleep:async ms=>{clock+=ms;},snapshot:async()=>({head:'a'.repeat(40),changed:{'src/a.mjs':'1'}}),
  cooperative:async(command,input,delegation)=>{
   if(command==='status')return {decision:'allow',state:structuredClone(state),changeFingerprints:{tasks:{T1:SHA('d')},content:{tasks:{T1:SHA('c')}}}};
   calls.push([command,input.requestId,delegation.seq]);if(state.requests.some(entry=>entry.requestId===input.requestId))return {decision:'hold',ruleIds:['cooperative.replay'],replayed:true};
   state.requests.push({requestId:input.requestId});state.revision++;
   if(command==='prepare')state.intents.push({requestId:input.requestId,operation:'check',taskId:'T1',status:'prepared',descriptor:input.arguments.descriptor});
   if(command==='result'){state.intents.find(intent=>intent.requestId===input.intentId).status=input.result.status;if(input.result.status==='failed'){state.findings.push({id:input.intentId+':failure',scope:'task',taskId:'T1',status:'open'});return {decision:'hold',persisted:true,ruleIds:['cooperative.verification-failed']};}}
   if(command==='record')state.findings.find(finding=>finding.id===input.evidence.data.id).status='resolved';
   return {decision:'allow',persisted:true,ruleIds:[]};},
  prepareDispatch:async()=>{calls.push(['prepare-dispatch']);leases.set('test-1',{...leases.get('impl-1'),dispatchId:'test-1',state:'reserved',resultPath:null});return {decision:'allow',dispatchId:'test-1'};},
  runDispatch:async(id,brief)=>{briefs.push(brief);calls.push(['run',id]);Object.assign(leases.get(id),{state:'completed',resultPath:id+':0'});answer(id);return {decision:'allow'};},
  resumeDispatch:async id=>{const lease=leases.get(id);calls.push(['resume',id]);lease.segment++;lease.resultPath=`${id}:${lease.segment}`;answer(id);return {decision:'allow',segment:lease.segment};},
  cancelDispatch:async id=>{calls.push(['cancel',id]);return {decision:'allow'};},readLease:async id=>structuredClone(leases.get(id)??null),readResult:async file=>texts.get(file),...over};
 answer('impl-1');
 return {ports,calls,briefs,leases,state,texts};
}
const done=(seq,fixed=[])=>({kind:'work_done',seq,body:{...work,fixedFindingIds:fixed}});
const judged=(seq,result)=>({kind:'verdict',seq,body:verdict(result).body});
const failThenPass=()=>[done(1),judged(2,'fail'),done(3,['F1']),judged(4,'pass')];
async function relay(t,options,record={}){
 const home=await pairHome(t),fake=fakePorts(options);
 await createPairRecord(home,pairRecord({members:[member(I),member(T,{start:'on-demand',dispatchId:null,prepare:{role:T,mode:'task'}})],...record}));
 await writeBrief(home,PAIR_ID,T,'Tester assignment brief');
 const run=(generation,extra={})=>claimGeneration(home,PAIR_ID,{generation,pid:generation,startTime:'s'},()=>false).then(()=>runPairRelay({userHome:home,pairId:PAIR_ID,generation,ports:fake.ports,...extra}));
 return {home,run,...fake};
}

test('failure, fix and pass finish without Orchestrator calls',async t=>{
 const f=await relay(t,{replies:failThenPass()}),pair=await f.run(1);
 assert.deepEqual([pair.state,pair.endReason,pair.rounds.length],['passed','verified',4]);
 assert.deepEqual(f.calls.filter(([name])=>['run','resume'].includes(name)),[['run','test-1'],['resume','impl-1'],['resume','test-1']]);
 assert.ok(f.state.intents.every(intent=>intent.status!=='prepared'));
 assert.equal(f.briefs.length,1);assert.ok(f.briefs[0].startsWith('Tester assignment brief'));
});

for(const step of ['receive','validate','observe','record','resolve','prepare','hand']){
 test(`a relay that dies before ${step} continues once without repeating work`,async t=>{
  const f=await relay(t,{replies:failThenPass()});let hits=0;
  await assert.rejects(f.run(1,{beforeStep:async name=>{if(name===step&&++hits===2)throw Error('crash');}}),/crash/);
  const pair=await f.run(2);assert.deepEqual([pair.state,pair.rounds.length],['passed',4]);
  const ids=f.calls.filter(([name])=>['prepare','result','record'].includes(name)).map(([name,id])=>name+id);
  assert.equal(new Set(ids).size,ids.length);assert.equal(f.calls.filter(([name])=>name==='resume').length,2);
 });
}

test('failures end in the approved states',async t=>{
 const first=[done(1),judged(2,'pass')],lease=over=>({readLease:async()=>({dispatchId:'impl-1',route:'bridge',segment:0,resultPath:'impl-1:0',timeoutMinutes:60,reasons:[],updatedAt:'2026-12-29T00:00:00.000Z',...over})});
 const cases=[
  ['paused','out_of_scope_change',{snapshot:async()=>({head:'a'.repeat(40),changed:{'src/a.mjs':'1','docs/x.md':'1'}})}],
  ['paused','record_held',{snapshot:async()=>({head:'b'.repeat(40),changed:{'src/a.mjs':'1'}})}],
  ['paused','staging',{snapshot:async()=>({head:'a'.repeat(40),changed:{}})}],
  ['paused','delivery_uncertain',lease({state:'completed',segment:3})],
  ['escalated','turn_timeout',lease({state:'failed',updatedAt:'2026-12-29T01:00:00.000Z'})],
  ['escalated','execution_failed',lease({state:'failed',reasons:[{code:'execution_failed'}]})],
  ['paused','capacity_exhausted',{prepareDispatch:async()=>({decision:'hold',reasons:[{code:'capacity_exhausted'}]})}],
  ['paused','environment_blocked',{prepareDispatch:async()=>({decision:'hold',reasons:[{code:'revision_changed'}]})}],
 ];
 for(const [state,reason,over] of cases){const f=await relay(t,{replies:first,over}),pair=await f.run(1);assert.deepEqual([pair.state,pair.pauseReason??pair.endReason],[state,reason],reason);}
});

test('a silent native member pauses and a second wake ends the pair',async t=>{
 const over={readLease:async()=>({dispatchId:'impl-1',route:'native',state:'running',nativeAgentId:'a1',segment:0,reasons:[],updatedAt:AT})};
 const members=[member(I,{route:'native',agentId:'a1',tokenHash:SHA('e'),attached:AT}),member(T,{start:'on-demand',dispatchId:null})];
 const silent=await relay(t,{replies:[done(1)],over},{members}),paused=await silent.run(1);
 assert.deepEqual([paused.state,paused.pauseReason],['paused','native_absent']);
 const woken=await relay(t,{replies:[done(1)],over},{members});
 for(const requestId of ['w1','w2'])await writeControl(woken.home,PAIR_ID,{requestId,action:'attach',role:I,agentId:'a1',tokenHash:SHA('f')});
 const ended=await woken.run(1);assert.deepEqual([ended.state,ended.endReason],['escalated','execution_failed']);
});

test('a malformed block is asked for once and then escalated',async t=>{
 const f=await relay(t,{replies:[{kind:'work_done',seq:1,body:{}},{kind:'work_done',seq:1,body:{}}]}),pair=await f.run(1);
 assert.deepEqual([pair.state,pair.endReason],['escalated','format_invalid']);assert.deepEqual(f.calls,[['resume','impl-1']]);
});

test('files changed during a check void the verdict',async t=>{
 let reads=0;const f=await relay(t,{replies:[done(1),judged(2,'pass')]}),base=f.ports.cooperative;
 f.ports.cooperative=async(command,...rest)=>{const output=await base(command,...rest);if(command==='status'&&f.calls.some(([name])=>name==='run')&&reads++===0)output.changeFingerprints.content.tasks.T1=SHA('e');return output;};
 const pair=await f.run(1);assert.deepEqual([pair.state,pair.pauseReason],['paused','content_changed']);
 assert.ok(f.state.intents.every(intent=>intent.status==='cancelled'));
});

test('another live pair explains changes in its own paths',async t=>{
 const f=await relay(t,{replies:[done(1),judged(2,'pass')],over:{snapshot:async()=>({head:'a'.repeat(40),changed:{'src/a.mjs':'1','docs/x.md':'1'}})}});
 await createPairRecord(f.home,pairRecord({pairId:'pair-bbbbbbbbbbbb',requestId:'open-2',taskId:'T2',allowedPaths:['docs/']}));
 assert.equal((await f.run(1)).state,'passed');
});

test('pause waits for the turn and cancel closes prepared checks',async t=>{
 const paused=await relay(t,{replies:failThenPass()});await writeControl(paused.home,PAIR_ID,{requestId:'c1',action:'pause'});
 assert.deepEqual([(await paused.run(1)).pauseReason,(await readPairRecord(paused.home,PAIR_ID)).rounds.length],['requested',1]);
 assert.deepEqual(await listControls(paused.home,PAIR_ID),[]);
 await writeControl(paused.home,PAIR_ID,{requestId:'c2',action:'cancel'});
 const ended=await paused.run(2);assert.deepEqual([ended.state,ended.endReason],['cancelled','orchestrator']);
 assert.ok(paused.state.intents.every(intent=>intent.status!=='prepared'));
});
```

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-relay.test.mjs`. 예상: `ERR_MODULE_NOT_FOUND`

- [x] **4단계: 판정 구현.**

```ts
export function decidePairTurn({pair,message}:{pair:PairRecord;message:PairMessage}):PairDecision{
 const body=message.body as Record<string,any>;
 if(message.kind==='hold')return {type:'pause',reason:body.reason,detail:body.detail};
 if(message.kind==='escalate')return {type:'end',state:'escalated',reason:body.reason};
 if(pair.kind!=='task-fix')throw new PairError('kind_unsupported');
 const fixer=pair.members.find(member=>member.part==='fixer')!.role,judge=pair.members.find(member=>member.part==='judge')!.role;
 if(message.kind==='work_done')return {type:'hand',to:judge,next:'verify'};
 if(body.result==='fail'){
  const fixesUsed=pair.rounds.filter(round=>round.from===fixer).length-1;
  return fixesUsed>=pair.limits.maxFixRounds?{type:'end',state:'escalated',reason:'fix_limit_reached'}:{type:'hand',to:fixer,next:'fix'};
 }
 // The judge rounds since the last fix share one content fingerprint, so their proven checks add up.
 const lastFix=pair.rounds.findLastIndex(round=>round.from===fixer),judged=pair.rounds.slice(lastFix+1);
 const proven=new Set(judged.flatMap(round=>round.checks.filter(check=>check.verdict==='proven').map(check=>check.checkId)));
 const missing=pair.checks.map(check=>check.id).filter(id=>!proven.has(id));
 if(!missing.length)return {type:'end',state:'passed',reason:'verified'};
 return judged.length>1?{type:'end',state:'escalated',reason:'execution_failed'}:{type:'remaining',to:judge,checkIds:missing};
}
```

`messageProblems`의 규칙:

| 대상 | 규칙 |
|---|---|
| 공통 | `seq`는 `turn.seq`, `role`은 `turn.actor`와 같다. 알 수 없는 키는 거부한다. |
| `kind` | `next`가 `work`·`fix`면 `work_done`, `verify`면 `verdict`. `hold`와 `escalate`는 언제나 허용한다. |
| `work_done` | `next: 'fix'`면 직전 판정의 finding ID가 모두 `fixedFindingIds`에 있다. 경로는 worktree 상대 경로다. |
| `verdict` | 짝의 기준이 모두 한 번씩 있다. `checkId`는 요청한 검사에 있다. `run`은 `passed`, `failed`, `not_run` 중 하나다. 요청했지만 `checks`에 없는 검사는 오류가 아니라 `not_run`으로 처리한다. |
| `verdict`가 `pass` | `unmet` 검사와 finding이 없다. `deferToFinal`이 아닌 기준은 모두 `proven`이다. |
| `verdict`가 `fail` | `unmet` 검사나 finding이 하나 이상 있다. |
| `hold`, `escalate` | `reason`은 spec 4.4의 값이다. |

- [x] **5단계: 차례 처리 구현.** 단계마다 `turn.step`을 먼저 저장한 뒤 일을 한다. 같은 단계를 다시 해도 결과가 같아야 한다.

| 단계 | 하는 일 |
|---|---|
| `wait` | heartbeat를 5초마다 쓰고 1초마다 메시지, lease, 요청 파일을 본다. native는 첫 접촉 5분과 `deadlineAt`도 본다. |
| `receive` | bridge 결과에서 블록을 읽어 `messages/<seq>.json`에 쓴다. 비밀값이 보이면 `secret_detected`로 멈춘다. |
| `validate` | 형식이 틀리거나 lease가 `ui_evidence_required`로 실패했으면 `turn.retries`가 0일 때만 같은 `seq`로 다시 묻는다. |
| `observe` | HEAD, 범위 밖 변경, `staging` 조건, 검사 전후의 내용 지문을 확인하고 `rounds[]`에 한 번 추가한다. |
| `record` | 이전 검사 intent마다 결과를 기록한다. `passed`는 `succeeded`, `failed`는 `failed`, `not_run`은 `cancelled`다. |
| `resolve` | `work_done` 뒤 이 작업의 닫히지 않은 finding을 모두 Implementer ID로 `resolve`한다. |
| `prepare` | 판정자 차례면 필수 검사를 현재 지문으로 모두 `prepare`한다. `remaining`이면 남은 검사만 한다. |
| `hand` | 다음 `turn`을 저장하고 bridge는 실행하거나 재개한다. native는 `turn`만 바꾼다. |

  추가 규칙:
  - `rounds[]`에는 `work_done`과 `verdict`만 넣는다. `hold`와 `escalate`는 메시지 파일에만 남는다.
  - `parsePairBlock`은 `src/runtime/ui-evidence.mts:243-262`와 같이 줄 전체가 표시와 같을 때만 블록의 시작과 끝으로 본다.
  - `on-demand` bridge의 첫 실행에는 `readBrief`로 읽은 첫 brief 뒤에 `composeTurnBrief`의 결과를 붙인다. brief가 없으면 실행하지 않고 `failed/record_corrupt`로 끝낸다.
  - `attach` 요청은 `open`에서도 처리한다. 처음 연결이면 `attached`만 채운다. 이미 연결된 역할이 지금 차례의 주인이면 `absences`를 1 늘리고 같은 차례를 다시 기다린다. 두 번째면 `escalated/execution_failed`다. `absences`는 차례가 바뀌면 0이 된다. 첫 접촉 5분은 차례 시작과 `attached` 중 늦은 시각부터 센다.
  - 판정자가 `on-demand`이고 아직 ID가 없으면 `prepare` 전에 ID를 얻는다. bridge는 `prepareDispatch`로 `dispatchId`를 받는다. native는 `attention: {code: 'start_member', role}`을 쓰고 `attach`를 기다린다.
  - cooperative의 `requestId`는 `<pairId>:<seq>:<attempt>:<prepare|result|resolve>:<대상 ID>`다. 보내기 전에 `state.requests`에 있는지 읽고, 있으면 다음으로 간다.
  - `cooperative.revision`이면 다시 읽고 한 번 더 보낸다. 저장된 `cooperative.verification-failed`와 `cooperative.verification-succeeded`는 정상으로 본다. 그 밖의 `hold`는 `record_held`다.
  - 재개 직전에 `turn.segment`를 `lease.segment + 1`로 저장한다. 다시 시작했을 때 lease가 저장 값이면 관찰하고, 저장 값보다 1 작고 `step`이 `hand`이면 `delivery_uncertain`으로 멈춘다. lease가 저장 값보다 크면 언제나 `delivery_uncertain`이다. 재개 요청이 거부돼 lease가 그대로인 것이 확인된 경우에는 거부 이유에 따라 멈춘다.
  - bridge 시간 초과는 `failed`이면서 `updatedAt - startedAt >= timeoutMinutes * 60000`인 경우다.
  - 범위 밖 변경은 `allowedPaths`와 구성원 lease의 `allowedPaths`에 없고, 다른 살아 있는 짝이나 실행 중 lease의 경로에도 없으며, digest가 `contentBefore.outside`와 다른 경로다.
  - 끝나거나 멈출 때 준비만 된 검사를 `cancelled`로 닫는다. `record_held`에서는 닫지 않는다.
  - `paused`와 끝 상태에서는 기록을 저장하고 프로세스를 끝낸다.

`resume` 조건:

| `pauseReason` | 조건과 이어 가는 곳 |
|---|---|
| `requested`, `capacity_exhausted`, `environment_blocked`(전달 프로그램이 멈춘 경우), `relay_lost` | 조건 없음. 저장된 단계부터 |
| `baseline_worktree`, `deferred_overlap`, `environment_blocked`(역할의 `hold`), `secret_detected` | `note` 필수. `seq`를 하나 늘려 같은 역할에게 |
| `staging` | 해당 경로가 Git 변경에 보임. `attempt`를 늘려 `observe`부터 |
| `native_absent` | 먼저 `attach`. 같은 차례를 다시 기다림 |
| `turn_overdue` | `extendMinutes` 1–60 필수 |
| `delivery_uncertain` | lease가 예상 `segment`이면 관찰부터. 아니면 `resume_condition_unmet` |
| `record_held` | `attempt`를 늘려 `record`부터 |
| `content_changed` | `seq`를 늘려 같은 판정자에게 다시 검증 |
| `out_of_scope_change` | `note` 필수. 지금의 범위 밖 상태를 새 기준으로 저장하고 `observe`부터 |

  모든 `resume`은 현재 HEAD를 `target.head`에 저장한다. 다른 작업의 commit이 멈춘 동안 이루어질 수 있기 때문이다.

- [x] **6단계: 시작 함수.** `startPairRelay`는 `startSupervisor`와 같은 분리 실행을 쓴다. 환경 변수는 `~/.arc/mcp/config.json`의 `env`만 넘긴다. 자식이 `processStartTime(process.pid)`로 자기 신원을 만들고 `claimGeneration`을 부른다. 시작한 쪽은 새 세대 파일을 5초까지 기다리고, 없으면 `PairError('relay_start_failed')`를 던진다. `mode: 'lost'`인 세대는 `paused/relay_lost`를 쓰고 바로 끝난다.

- [x] **7단계: 목록과 GREEN 확인.** `pair-relay.mjs`를 P1-T2와 같은 목록에 더하고 BUILD, MANIFEST를 실행한다. 이어 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs tests/node/pair-gates.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/mcp-tools.test.mjs
```

**필수 검사:** task Tester, 7단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** `pair-*`는 새 계약, `runtime-cooperative`는 위임 기록, 나머지는 모듈 목록을 고정한다.
**고정한 테스트와 생성물:** P1-T2와 같다.
**보류 조건:** V6이나 V7 실패, 단계별 종료 테스트에서 같은 요청이 두 번 기록됨
**Commit:** `feat(runtime): 작업별 구현–검증 짝의 전달 프로그램 추가`

---

## P1-T7: 짝 명령과 메시지 처리

**목표와 범위:** `pair-open`, `pair-status`, `pair-control`과 두 도구의 처리 함수를 만들고 `arc_pair_*` 도구로 연다. `task-fix`와 `cooperative` 이외의 조합은 `pair_unavailable`이다.

**Files:**
- 만듦: `src/runtime/pair-service.mts`, `tests/node/pair-service.test.mjs`
- 변경: `src/runtime/pair-relay.mts`(`acceptControl`의 `reissue_token`, `secretFree` export), `src/runtime/command.mts:14-31,68-106,126-227`, `src/runtime/bootstrap.mts:11-16`, `src/mcp/tools.mts:94-116,183-263,703-707`, `lib/installer/runtime-assets.mjs`, `tests/node/pair-fixtures.mjs`
- 테스트·고정 값: `tests/node/pair-relay.test.mjs`, `tests/node/mcp-tools.test.mjs:32-37,90,979-1028,1320,1343`, `tests/node/mcp-management.test.mjs:352`(도구 수 17 → 20), `tests/node/runtime-cli.test.mjs`, `tests/node/runtime-versions.test.mjs:20-26`, `tests/node/manifest.test.mjs:208-218`, `tests/node/runtime-assets.test.mjs:10`, `tests/node/runtime-ts-contract.test.mjs:10-12`(45 → 46), `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B7
- After: P1-T6
- Paths: `src/runtime/pair-service.mts`, `src/runtime/pair-relay.mts`, `tests/node/pair-relay.test.mjs`, `src/runtime/command.mts`, `src/runtime/bootstrap.mts`, `src/mcp/tools.mts`, `lib/installer/runtime-assets.mjs`, `tests/node/pair-service.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/mcp-tools.test.mjs`, `tests/node/mcp-management.test.mjs`, `tests/node/runtime-cli.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/runtime-assets.test.mjs`, `tests/node/runtime-ts-contract.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: `pair-open`과 `pair-control`이 P1-T6의 `startPairRelay`와 `messageProblems`를 부른다.

**Interfaces:**
- Consumes: P1-T2, P1-T4, P1-T6의 함수
- Produces:

```ts
export const PAIR_COMMANDS:readonly ['pair-open','pair-status','pair-control'];
type PairDeps={now?:()=>number;sleep?:(ms:number)=>Promise<void>;startRelay?:typeof startPairRelay;run?:typeof runBridgeDispatch;hostOs?:NodeJS.Platform;policy?:RoutingPolicy;
 readChanges?:()=>Promise<{contentMatches:boolean;requiredChecksPassed:boolean;openFindingIds:string[];outOfScopePaths:string[]}>};
export function pairInputProblems(command:string,input:unknown):{field:string;problem:string;expected:string}[];
export async function openPair(request:{context:RoutingContext;input:Record<string,any>},deps?:PairDeps):Promise<Record<string,any>>;
export async function pairStatus(request:{context:RoutingContext;input:Record<string,any>},deps?:PairDeps):Promise<Record<string,any>>;
export async function controlPair(request:{context:RoutingContext;input:Record<string,any>},deps?:PairDeps):Promise<Record<string,any>>;
export async function sendPairMessage(request:{userHome:string;env:NodeJS.ProcessEnv;input:unknown},deps?:PairDeps):Promise<Record<string,any>>;
export async function waitPairTurn(request:{userHome:string;env:NodeJS.ProcessEnv;input:unknown},deps?:PairDeps):Promise<Record<string,any>>;
export async function pairMemberEnded(request:{context:RoutingContext;dispatchId:string},deps?:PairDeps):Promise<void>;
// 도구 오류: {error:{code,message,invalidFields?}}
```

**Spec과 AC:** 4.7, 4.12, 4.13, O4. AC3의 여는 조건, AC7의 재시작, AC9

- [x] **1단계: 테스트 도우미.** `tests/node/pair-fixtures.mjs`에 `openFixture(t, {fixer, judge, limits, registration})`을 더한다. 하는 일은 다음과 같다.
  1. `createRoutingFixture`로 역할을 배치하고 두 가짜 CLI를 둔다.
  2. `initializeCooperativeWorkflow`로 만든 상태에 승인, 작업 `T1`, `K1`·`K2` 필수 검사, 준비된 `assign-agent` intent를 넣는다. 값은 `runtime-cooperative.test.mjs`의 `committedWorkflow`와 같은 형식이다.
  3. Implementer를 `prepareRoleDispatch`로 준비한다.
  4. `~/.arc/mcp/config.json`에 `pairRegistrations`를 쓴다. 기본값은 두 플랫폼 모두 `{state: 'registered'}`다.
  5. `{f, input, context, deps, started}`를 돌려준다. `input`은 유효한 `pair-open` 입력이고, `deps.startRelay`는 호출을 `started`에 적고 프로세스를 만들지 않는다.

- [x] **2단계: 실패하는 테스트.** `tests/node/pair-service.test.mjs`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPairRecord, createPairToken, listPairs, markSeen, readPairRecord, writeRelayHeartbeat} from '../../lib/runtime/pair-store.mjs';
import {controlPair, openPair, pairInputProblems, pairStatus, sendPairMessage, waitPairTurn} from '../../lib/runtime/pair-service.mjs';
import {executeWorkflowRequest} from '../../lib/runtime/command.mjs';
import {PAIR_ID, member, openFixture, pairHome, pairRecord} from './pair-fixtures.mjs';

const work={summary:'done',changedPaths:['src/a.mjs'],fixedFindingIds:[],focusedChecks:[],sectionsRead:[],stagingRequired:[]};
const code=result=>result.error?.code??result.reasons?.[0]?.code;

test('open returns tokens once and repeats idempotently',async t=>{
 const {input,context,deps,started,f}=await openFixture(t,{fixer:'claude',judge:'codex'});
 const first=await openPair({context,input},deps);
 assert.equal(first.decision,'allow',JSON.stringify(first.reasons));assert.equal(first.state,'open');assert.deepEqual(Object.keys(first.tokens).sort(),['arc_implementer','watch']);assert.equal(started.length,1);
 const again=await openPair({context,input},deps);
 assert.deepEqual([again.decision,again.pairId,again.tokens],['allow',first.pairId,undefined]);assert.equal(started.length,1);
 assert.equal(code(await openPair({context,input:{...input,allowedPaths:['lib/']}},deps)),'pair_exists');
 const text=JSON.stringify(await readPairRecord(f.userHome,first.pairId));for(const token of Object.values(first.tokens))assert.ok(!text.includes(token));
});

test('unsupported combinations never open',async t=>{
 const cases=[
  [{},{kind:'review-fix'},{},'kind_unsupported'],[{},{},{hostOs:'win32'},'os_unsupported'],
  [{registration:{}},{},{},'pair_server_not_registered'],[{registration:{claude:{state:'user_entry'},codex:{state:'user_entry'}}},{},{},'pair_server_user_entry'],
 ];
 for(const [options,change,extra,detail] of cases){
  const {input,context,deps,f}=await openFixture(t,{fixer:'claude',judge:'codex',...options});
  const held=await openPair({context,input:{...input,...change}},{...deps,...extra});
  assert.deepEqual([held.decision,code(held),held.detail],['hold','pair_unavailable',detail]);assert.deepEqual((await listPairs(f.userHome)).pairs,[]);
 }
});

test('open reports invalid, busy and missing inputs with their own codes',async t=>{
 const setup=()=>openFixture(t,{fixer:'claude',judge:'codex'});
 const missing=await setup();assert.equal(code(await openPair({context:missing.context,input:{...missing.input,taskId:'T9'}},missing.deps)),'records_required');
 const checks=await setup();assert.equal(code(await openPair({context:checks.context,input:{...checks.input,checks:checks.input.checks.slice(1)}},checks.deps)),'invalid_request');
 const taken=await setup();await createPairRecord(taken.f.userHome,pairRecord({taskId:'T8',members:[member('arc_implementer',{dispatchId:taken.input.members[0].dispatchId}),member('arc_tester')]}));
 assert.equal(code(await openPair({context:taken.context,input:taken.input},taken.deps)),'member_in_other_pair');
 const busy=await setup();await createPairRecord(busy.f.userHome,pairRecord({cwd:busy.f.cwd,target:{realpath:busy.f.cwd,gitCommonDir:busy.f.cwd+'/.git',head:'a'.repeat(40)},taskId:'T8',allowedPaths:['docs/'],members:[member('arc_implementer',{route:'native',dispatchId:'x1'}),member('arc_tester',{dispatchId:'x2'})]}));
 assert.equal(code(await openPair({context:busy.context,input:busy.input},busy.deps)),'worktree_busy');
 const broken=await setup(),failed=await openPair({context:broken.context,input:broken.input},{...broken.deps,startRelay:async()=>{throw Error('no');}});
 assert.equal(code(failed),'relay_start_failed');const [pair]=(await listPairs(broken.f.userHome)).pairs;assert.deepEqual([pair.state,pair.endReason],['failed','relay_failed']);
});

test('a refused first bridge turn is returned as is',async t=>{
 const {input,context,deps,f,started}=await openFixture(t,{fixer:'codex',judge:'codex'});
 const held=await openPair({context,input},{...deps,run:async()=>({decision:'hold',reasons:[{code:'environment_unverified',releaseCondition:'x'}]})});
 assert.equal(code(held),'environment_unverified');assert.equal(started.length,0);
 const [pair]=(await listPairs(f.userHome)).pairs;assert.deepEqual([pair.state,pair.endReason],['failed','relay_failed']);
});

async function nativePair(t,over={}){
 const userHome=await pairHome(t),fixer=createPairToken(PAIR_ID),judge=createPairToken(PAIR_ID),watch=createPairToken(PAIR_ID),started=[];let now=Date.parse('2026-12-29T00:00:00Z');
 await createPairRecord(userHome,pairRecord({watchTokenHash:watch.hash,members:[member('arc_implementer',{route:'native',agentId:'a1',tokenHash:fixer.hash,attached:'2026-12-29T00:00:00.000Z'}),member('arc_tester',{route:'native',agentId:'a2',tokenHash:judge.hash})],...over}));
 await writeRelayHeartbeat(userHome,PAIR_ID,{generation:1,at:now});
 const deps={now:()=>now,sleep:async ms=>{now+=ms;await writeRelayHeartbeat(userHome,PAIR_ID,{generation:1,at:now});},startRelay:async input=>{started.push(input);return {generation:2,pid:1,startTime:'s'};}};
 const call=(fn,input,env={})=>fn({userHome,env,input},deps);
 return {userHome,call,deps,started,tokens:{fixer:fixer.token,judge:judge.token,watch:watch.token},advance:ms=>{now+=ms;}};
}

test('only the actor of the turn can send',async t=>{
 const {call,tokens}=await nativePair(t),send=(token,extra={},env)=>call(sendPairMessage,{token,seq:1,kind:'work_done',body:work,...extra},env);
 assert.equal(code(await send(undefined)),'pair_token_invalid');assert.equal(code(await send(tokens.fixer+'x')),'pair_token_invalid');
 assert.equal(code(await send(tokens.judge)),'not_your_turn');assert.equal(code(await send(tokens.watch)),'pair_token_invalid');
 assert.equal(code(await send(tokens.fixer,{},{ARC_BRIDGE_CHILD:'1'})),'pair_token_invalid');
 assert.equal(code(await send(tokens.fixer,{body:{...work,summary:'x'.repeat(32769)}})),'message_too_large');
 assert.equal(code(await send(tokens.fixer,{body:{summary:'s'}})),'message_invalid');
 assert.equal(code(await send(tokens.fixer,{body:{...work,password:'p'}})),'secret_detected');
 assert.deepEqual(await send(tokens.fixer),{accepted:true,seq:1,duplicate:false,next:'wait'});
 assert.equal((await send(tokens.fixer)).duplicate,true);assert.equal(code(await send(tokens.fixer,{body:{...work,summary:'other'}})),'turn_already_sent');
});

test('wait reports the turn, the limit, a pause and the end',async t=>{
 const {call,tokens}=await nativePair(t);
 const turn=await call(waitPairTurn,{tokens:[tokens.fixer],waitMs:0});assert.deepEqual([turn.status,turn.seq,turn.next,turn.body],['your_turn',1,'work',null]);
 assert.deepEqual(await call(waitPairTurn,{tokens:[tokens.fixer],waitMs:0}),turn);
 const statuses=[];for(let i=0;i<8;i++)statuses.push((await call(waitPairTurn,{tokens:[tokens.judge]})).status);
 assert.deepEqual(statuses,[...Array(6).fill('waiting'),'expired','expired']);
 const paused=await nativePair(t,{state:'paused',pauseReason:'staging'});assert.deepEqual(await paused.call(waitPairTurn,{tokens:[paused.tokens.judge],waitMs:0}),{status:'paused',pauseReason:'staging'});
 const ended=await nativePair(t,{state:'passed',endReason:'verified',turn:null});assert.deepEqual(await ended.call(waitPairTurn,{tokens:[ended.tokens.judge],waitMs:0}),{status:'ended',state:'passed',endReason:'verified'});
});

test('a dead relay restarts once and a live or sleeping one does not',async t=>{
 const f=await nativePair(t);f.advance(31000);await f.call(waitPairTurn,{tokens:[f.tokens.judge],waitMs:0});
 assert.deepEqual(f.started.map(item=>item.mode),['work']);
 const second=await nativePair(t,{relay:{generation:2,restarts:1}});second.advance(31000);await second.call(waitPairTurn,{tokens:[second.tokens.judge],waitMs:0});
 assert.deepEqual(second.started.map(item=>item.mode),['lost']);
 const alive=await nativePair(t);const {claimGeneration}=await import('../../lib/runtime/pair-store.mjs'),{processStartTime}=await import('../../lib/runtime/role-supervisor.mjs');
 await claimGeneration(alive.userHome,PAIR_ID,{generation:1,pid:process.pid,startTime:processStartTime(process.pid)},()=>false);
 alive.advance(3600000);await alive.call(waitPairTurn,{tokens:[alive.tokens.judge],waitMs:0});assert.deepEqual(alive.started,[]);
});

test('status keeps the acceptance facts and hides hashes',async t=>{
 const {userHome,deps}=await nativePair(t,{state:'passed',endReason:'verified',turn:null}),context={cwd:'/repo',userHome,env:{},workflowId:'wf-1',hostPlatform:undefined,executionEnvironment:undefined};
 const status=await pairStatus({context,input:{pairIds:[PAIR_ID]}},{...deps,readChanges:async()=>({contentMatches:true,requiredChecksPassed:true,openFindingIds:[],outOfScopePaths:[]})});
 assert.deepEqual(status.pairs[0].acceptance,{contentMatches:true,requiredChecksPassed:true,openFindingIds:[],outOfScopePaths:[],deferredFindingIds:[],stagingConfirmRequired:false});
 assert.ok(!JSON.stringify(status).includes('tokenHash'));
});

test('control reports missing, closed and unanswered requests',async t=>{
 const {userHome,deps}=await nativePair(t),context={cwd:'/repo',userHome,env:{},workflowId:'wf-1'},control=(input,extra={})=>controlPair({context,input:{pairId:PAIR_ID,requestId:'c1',action:'pause',...input}},{...deps,...extra});
 assert.equal(code(await control({pairId:'pair-ffffffffffff'})),'pair_not_found');assert.equal(code(await control({})),'relay_busy');
 const ended=await nativePair(t,{state:'cancelled',endReason:'orchestrator',turn:null});
 assert.equal(code(await controlPair({context:{...context,userHome:ended.userHome},input:{pairId:PAIR_ID,requestId:'c1',action:'resume'}},ended.deps)),'pair_closed');
});

test('pair commands are denied inside a bridge child and unknown keys are listed',async()=>{
 for(const command of ['pair-open','pair-status','pair-control'])assert.equal((await executeWorkflowRequest({command,cwd:'/repo',workflowId:'wf-1',input:{}},{env:{ARC_BRIDGE_CHILD:'1'}})).exitCode,2);
 assert.deepEqual(pairInputProblems('pair-control',{pairId:PAIR_ID,requestId:'c1',action:'stop',extra:1}).map(item=>item.field).sort(),['action','extra']);
});
```

  실제 프로세스를 쓰는 테스트를 하나 더한다. 이름은 `a bridge–bridge pair finishes through the detached relay`다. `openFixture`의 `deps`를 비우고 두 역할을 Codex bridge로 둔다. 가짜 CLI의 시나리오 파일을 차례마다 바꿔 `work_done`, `fail`, `work_done`, `pass`를 답하게 한다. `pairStatus`가 `passed/verified`가 되고, 끝난 뒤 전달 프로그램의 프로세스가 남지 않으며, 두 dispatch의 `segment`가 각각 1인지 확인한다. cooperative 상태와 내용 지문은 실제 Git 저장소에서 읽는다.

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-service.test.mjs`. 예상: `ERR_MODULE_NOT_FOUND`

- [x] **4단계: 여는 절차 구현.** 순서는 다음과 같다. 앞 단계에서 멈추면 뒤 단계는 하지 않는다.
  1. 입력 검사 → `invalid_request`. `member`마다 허용하는 `part`와 `start`는 `task-fix`에서 `arc_implementer/fixer/now`, `arc_tester/judge/now|on-demand`다.
  2. 같은 `requestId`의 짝 확인 → 기존 결과 또는 `pair_exists`
  3. 지원 확인 → `pair_unavailable`과 `detail`. spec 4.12의 다섯 값에 plan 1 전용 `kind_unsupported`, `record_mode_unsupported`를 더한다. 활성 설정의 표시를 찾거나 확인할 수 없으면 짝을 만들지 않고 `activation_unverified` hold로 끝낸다. Standalone 짝은 plan 3의 P3-T3에서 연다.
  4. cooperative 상태 확인 → `records_required`. 작업의 `requiredChecks`와 `checks[]`의 descriptor가 다르면 `invalid_request`다.
  5. routing 잠금 안에서 구성원, 경로 겹침, `worktree_busy`, 자리를 확인하고, 30일이 지난 짝을 정리한 뒤 `pair.json`과 bridge 구성원의 `briefs/<role>.md`를 만든다. brief는 비밀값 검사를 거친다.
  6. bridge `now`면 잠금을 푼 뒤 `runBridgeDispatch({..., pairId})`를 부른다. 거부되면 세대 0으로 `failed/relay_failed`를 쓴다.
  7. `startPairRelay`를 부른다. 실패하면 bridge를 취소하고 현재 세대로 `failed/relay_failed`를 쓴 뒤 `relay_start_failed`를 돌려준다.

- [x] **5단계: 나머지 구현.**
  - `pair_send`의 확인 순서: bridge 자식과 token → 끝남·멈춤 → 크기 → 비밀값 → 이미 보낸 메시지 → 차례 → 형식. 비밀값 검사 `assertSecretFree`는 `body`에만 쓴다. token을 담는 입력 전체에 쓰면 정상 요청이 거부된다.
  - `pair_wait`: 대기 한도는 `min(상대 제한 + PAIR_WAIT_GRACE_MS, 3900000)`이다. 시작 시각은 `seen/<role>.json`의 `waitingSince`이며 `your_turn`을 받으면 비운다. 감시 token은 `attention`이나 `ended`만 돌려준다. `your_turn.remaining`은 `{fixRounds, requests}`이며 둘 다 남은 횟수다.
  - 죽음 판정: heartbeat가 30초 넘게 없고 `processAlive`가 거짓일 때만 새 세대를 시작한다. 이미 한 번 재시작했으면 `mode: 'lost'`로 시작한다.
  - `pair-control`: 새 token은 이 함수가 만들고 요청 파일에는 hash만 쓴다. 살아 있는 전달 프로그램이 없으면 새 세대를 시작한다. 처리 결과를 `PAIR_CONTROL_ACK_MS`까지 기다리고 없으면 `relay_busy`다.
  - `attach`: `open`과 `paused/native_absent`에서 받는다. 새 token을 돌려주고, 같은 차례에서 두 번째로 깨우면 `escalated/execution_failed`가 된다.
  - `reissue_token`: 입력 `role`은 native 구성원의 역할이나 `watch`다. 새 token은 `pair-control`이 만들고 요청 파일에는 hash만 쓴다. 전달 프로그램은 `open`과 `paused`에서 그 `tokenHash`(감시는 `watchTokenHash`)만 바꾸고 차례, `attached`, `absences`, 멈춘 이유는 그대로 둔다. bridge 구성원이나 다른 `role`이면 `resume_condition_unmet`이다. 처리가 확인된 뒤에만 새 token을 돌려준다. 테스트는 이전 token이 `pair_token_invalid`가 되고, 같은 요청을 두 번 처리하지 않으며, 멈춘 짝이 멈춘 채로 있는지 확인한다.
  - 비밀값 확인은 `pair-relay.mts`의 `secretFree`를 export해 함께 쓴다. `your_turn`에는 `references`도 넣는다. 재개할 때의 `note`가 native 역할에게 전달되는 길이다.
  - `pair-status`의 `acceptance`는 현재 작업 지문, 마지막 통과의 내용 지문, 열린 finding, 범위 밖 변경으로 계산한다. 범위 밖 변경에서는 짝의 `allowedPaths`, 이 작업에 등록된 `paths`, 다른 살아 있는 짝과 실행 중 lease의 경로를 빼고, 차례가 있으면 `contentBefore.outside`와 같은 파일도 뺀다. 읽을 수 없는 짝은 `{pairId, state: 'failed', endReason: 'record_corrupt'}`로 돌려준다. 테스트의 `readChanges`는 이 네 값을 읽는 함수를 바꿔 끼우는 `PairDeps`의 선택 항목이다.
  - `command.mts`: 세 명령을 routing 명령과 같은 필드 검사로 처리한다. CLI는 `observe`와 `pair-status`만 받는다. `cancel`과 `observe`의 `failed`·`cancelled`가 성공하면 `pairMemberEnded`를 불러 짝을 `cancelled/member_cancelled`로 끝낸다.
  - `tools.mts`: 도구 셋과 입력 안내를 더한다. `arc_pair_status`의 `waitMs`가 플랫폼 한도를 넘으면 `arc_observe`와 같은 `mcp_long_wait_unsupported`를 돌려준다.
  - `mcp-tools.test.mjs`: 도구 수를 17에서 20, 안내 수와 목록 수를 16에서 19로 바꾸고 `arc_pair_status`의 긴 대기 거부를 더한다.

- [x] **6단계: 목록과 GREEN 확인.** `pair-service.mjs`를 같은 목록에 더하고 BUILD, MANIFEST를 실행한다. 이어 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-service.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs tests/node/pair-gates.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-build.test.mjs tests/node/mcp-server-process.test.mjs tests/node/mcp-env.test.mjs tests/node/mcp-management.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-api.test.mjs tests/node/runtime-handoff-record.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/native-host-service.test.mjs tests/node/ui-skills.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs
```

**필수 검사:** task Tester, 6단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** `command.mjs`나 `tools.mjs`를 import하는 테스트와 모듈 목록을 고정한 테스트다.
**고정한 테스트와 생성물:** P1-T2와 같고 `mcp-tools.test.mjs`의 도구 목록과 수가 더해진다.
**보류 조건:** V7 실패, V9에서 65분을 유지하지 못해 대기 한도의 재승인이 필요함
**Commit:** `feat(runtime): 짝을 열고 살피고 제어하는 명령 추가`

---

## P1-T13: 여러 번 고친 작업의 수락

**목표와 범위:** 필수 검사가 둘 이상인 작업을 두 번 이상 고친 뒤에도 수락할 수 있게 하고, 앞뒤가 맞지 않는 통과 판정을 형식 오류로 되돌린다. 최종 단계의 finding 규칙은 바꾸지 않는다.

**Files:**
- 변경: `src/runtime/acceptance.mts:41-46`(`checkEvidence`의 작업 분기), `src/runtime/pair-relay.mts`(`messageProblems`)
- 테스트: `tests/node/runtime-acceptance.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`
- 고정 값: `MANIFEST.sha256`

**Parallel:**
- Batch: B7b
- After: P1-T7
- Paths: `src/runtime/acceptance.mts`, `src/runtime/pair-relay.mts`, `tests/node/runtime-acceptance.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: P1-T7과 `pair-relay.mts`가 겹치고 같은 `lib/runtime/`을 빌드한다.

**Interfaces:**
- Consumes: 검사의 `id`·`descriptor`, finding의 `checkId`
- Produces: 새 export 없음. 수락 기록의 형식도 그대로다.

**Spec과 AC:** 4.8, U13. AC3, AC10

- [x] **1단계: 실패하는 테스트.** `tests/node/runtime-acceptance.test.mjs`에 아래 경우를 더한다. 검사는 현재 지문 `a`에서 통과했고, finding은 지문 `b`에서 닫혔다.

| 경우 | 결과 |
|---|---|
| finding을 낸 검사의 descriptor가 필수 검사와 같음 | `allow` |
| finding을 낸 검사가 필수 검사에 없음 | `hold` |
| finding의 `checkId`에 맞는 검사 기록이 없음 | `hold` |
| descriptor는 같지만 그 검사의 최신 결과가 지문 `b`의 것이거나 실패함 | `hold` |
| finding이 `resolved`이거나 `recheckRef`가 없음 | `hold` |
| finding도 지문 `a`에서 닫힘(기존) | `allow` |

  수락한 뒤 commit 준비와 `reconcile`도 `allow`인지 같은 상태로 이어서 확인한다.

- [x] **2단계: 실패하는 통합 테스트.** `tests/node/runtime-workflow.integration.test.mjs`에 짝 없이 실제 Git 저장소로 확인하는 테스트를 더한다. 필수 검사 `K1`, `K2`에서 `K1`만 실패 → 수정 → `K1` 실패, `K2` 통과 → 수정 → 둘 다 통과 → `accept`, `commit`, `reconcile`이 모두 `allow`다. `tests/node/pair-relay.test.mjs`에는 같은 판정 순서로 짝이 `passed/verified`가 된 뒤 실제 cooperative 상태의 `accept`가 `allow`인 테스트와, `result: 'pass'`인데 `run: 'failed'`인 검사가 있으면 `messageProblems`가 `checks`를 알리고 같은 차례에 한 번 다시 묻는 테스트를 더한다.

- [x] **3단계: RED 확인.** BUILD 뒤 4단계의 명령을 실행한다. 예상: 새 테스트가 `closed findings required` hold와 빠진 형식 오류로 실패한다.

- [x] **4단계: 구현과 GREEN 확인.** `checkEvidence`의 작업 분기에서 finding의 지문 비교를 `f.changeFingerprint===a.changeFingerprint`이거나 `latest`에 `f.checkId` 검사와 descriptor가 같은 항목이 있음으로 바꾼다. `latest`는 앞줄에서 현재 지문의 통과가 확인된 필수 검사다. `messageProblems`는 `pass`일 때 `run: 'failed'`인 검사를 거부한다. BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-acceptance.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-external.test.mjs tests/node/runtime-legacy-plan-amend.test.mjs tests/node/runtime-version-transition.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/manifest.test.mjs
ARC_MCP_SYSTEM=off ARC_RUN_GIT_INTEGRATION=1 node --test --test-concurrency=1 tests/node/runtime-workflow.integration.test.mjs
```

**필수 검사:** task Tester, 4단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** `acceptance.mjs`를 쓰는 수락·commit·상태 테스트와 `messageProblems`를 쓰는 짝 테스트다.
**고정한 테스트와 생성물:** `MANIFEST.sha256`(in-task)
**보류 조건:** 현재 지문에서 통과하지 않은 검사의 finding까지 인정해야 통과함, 최종 단계의 규칙을 바꿔야 함
**Commit:** `fix(runtime): 여러 번 고친 작업의 닫힌 지적을 수락에서 인정`

---

## P1-T8: `arc-pair` stdio 서버

**목표와 범위:** 두 도구만 가진 stdio 서버를 만들고, 기존 서버와 runtime 검증 코드를 함께 쓴다. 등록은 P1-T9에서 한다.

**Files:**
- 만듦: `src/mcp/pair-server.mts`, `tests/node/mcp-pair-server.test.mjs`
- 변경: `src/mcp/tools.mts:341-361,622-658`, `src/mcp/config.mts:44-70`, `src/mcp/fastmcp.d.mts`, `src/runtime/pair-service.mts:156,171`(플랫폼 목록을 상수 하나로)
- 테스트·고정 값: `tests/node/mcp-build.test.mjs`, `tests/node/platform-registry.test.mjs`(예외 한 줄), `MANIFEST.sha256`

**Parallel:**
- Batch: B8
- After: P1-T1, P1-T7, P1-T13
- Paths: `src/mcp/pair-server.mts`, `src/mcp/tools.mts`, `src/mcp/config.mts`, `src/mcp/fastmcp.d.mts`, `src/runtime/pair-service.mts`, `tests/node/mcp-pair-server.test.mjs`, `tests/node/mcp-build.test.mjs`, `tests/node/platform-registry.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: 서버가 P1-T7의 `sendPairMessage`와 `waitPairTurn`을 불러오고, 두 작업이 `src/mcp/tools.mts`를 함께 바꾼다.

**Interfaces:**
- Consumes: `lib/runtime/pair-service.mjs`의 `sendPairMessage`, `waitPairTurn`
- Produces:

```ts
// tools.mts
export function createRuntimeLoader<T>({userHome,entry?:'command'|'pairService',requiredExports?:readonly string[],importModule?}):(() => Promise<T>)&{loadedRuntimeHash():string|null};
export function createCoreGuard({userHome,readCore,runtimeLoader}):{check(packageVersion:unknown):CoreCheck;load(packageVersion:unknown):Promise<{runtime:unknown}|ReturnType<typeof serverFailure>>};
// config.mts
mcpPaths(userHome).pairEntry:string;               // <serverDir>/lib/mcp/pair-server.mjs
runtimeCorePaths(userHome).pairService:string;     // <core>/pair-service.mjs
McpConfig.pairRegistrations?:Partial<Record<Platform,PairRegistration>>;
McpConfig.pairRemovalTargets?:Partial<Record<Platform,{home:string;env:Record<string,string>}>>;
// pair-server.mts
export const PAIR_TOOL_NAMES:readonly ['pair_send','pair_wait'];
export function createPairHandler({userHome,readConfig,env,loadRuntime?,readCore?}):(name:string,input:unknown)=>Promise<ToolResponse>;
export async function startPairServer({userHome?,env?}={}):Promise<void>;
```

**Spec과 AC:** 4.7의 두 도구, 4.10의 서버, J33. AC9

- [x] **1단계: 실패하는 테스트.** `tests/node/mcp-pair-server.test.mjs`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mcpPaths} from '../../lib/mcp/config.mjs';
import {createPairHandler, PAIR_TOOL_NAMES} from '../../lib/mcp/pair-server.mjs';

const core = () => ({state: 'ready', manifest: {packageVersion: '1.0.0', runtimeHash: 'sha256:' + 'a'.repeat(64)}});
const handler = (over = {}) => createPairHandler({
  userHome: '/user', env: {HOME: '/user'}, readConfig: () => ({enabled: true, packageVersion: '1.0.0', env: {}}), readCore: core,
  loadRuntime: async () => ({
    sendPairMessage: async request => ({accepted: true, seq: request.input.seq, duplicate: false, next: 'wait'}),
    waitPairTurn: async () => ({error: {code: 'pair_token_invalid', message: 'Unknown pair token.'}}),
  }), ...over,
});
const body = response => JSON.parse(response.content[0].text);

test('the server exposes exactly two tools at a fixed entry', () => {
  assert.deepEqual([...PAIR_TOOL_NAMES], ['pair_send', 'pair_wait']);
  assert.equal(mcpPaths('/user').pairEntry, path.join(mcpPaths('/user').serverDir, 'lib/mcp/pair-server.mjs'));
});

test('results pass through and tool errors are marked', async () => {
  const sent = await handler()('pair_send', {token: 't', seq: 3, kind: 'work_done', body: {}});
  assert.deepEqual([sent.isError, body(sent).seq], [false, 3]);
  const failed = await handler()('pair_wait', {tokens: ['t']});
  assert.deepEqual([failed.isError, body(failed).error.code], [true, 'pair_token_invalid']);
});

test('server checks use the existing error codes', async () => {
  const code = async over => body(await handler(over)('pair_wait', {tokens: ['t']})).serverError.code;
  assert.equal(await code({readConfig: () => ({enabled: false, packageVersion: '1.0.0', env: {}})}), 'server_disabled');
  assert.equal(await code({readCore: () => ({state: 'missing', manifest: null})}), 'runtime_unavailable');
  assert.equal(await code({readConfig: () => ({enabled: true, packageVersion: '2.0.0', env: {}})}), 'runtime_version_mismatch');
});
```

  프로세스 테스트를 하나 더한다. `mcp-tools.test.mjs`의 `publishCore`와 같은 방법으로 임시 home에 core를 만들고 `writeMcpConfig`로 설정을 쓴다. `node lib/mcp/pair-server.mjs`를 `HOME`이 임시 home인 상태로 시작해 stdin에 `initialize`, `notifications/initialized`, `tools/list`, `tools/call`을 한 줄씩 보낸다. 기대 값: 도구 이름은 두 개다. 잘못된 token의 `pair_wait`는 `isError: true`와 `pair_token_invalid`다. stdout의 모든 줄은 JSON으로 읽힌다. stdin을 닫으면 프로세스가 종료 코드 0으로 끝난다.

- [x] **2단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/mcp-pair-server.test.mjs`. 예상: `ERR_MODULE_NOT_FOUND`

- [x] **3단계: 구현.**
  - `createToolHandler` 안의 `checkConfiguredCore`와 `loadConfiguredRuntime`을 `createCoreGuard`로 옮기고 두 서버가 쓴다. 오류 문구와 순서는 그대로다.
  - `createRuntimeLoader`의 기본값은 `entry: 'command'`, `requiredExports: ['executeWorkflowRequest']`다. 짝 서버는 `entry: 'pairService'`와 두 함수 이름을 넘긴다.
  - `fastmcp.d.mts`의 `start()`에 `{transportType: 'stdio'}`를 더한다.
  - `startPairServer`는 기존 서버와 같은 silent logger를 쓴다. stdout에는 MCP 메시지만 쓴다.
  - 도구 설명은 영어로 쓴다. `pair_send`: `"Send this turn's one message to your pair partner. Requires the pair token from your brief."` `pair_wait`: `"Wait for your next turn in the pair, or for its pause or end. Requires the pair token from your brief."`
  - `main` 판정은 `server.mts:322`와 같은 방식을 쓴다.
  - `pair-service.mts`에 두 번 적힌 `['claude','codex']`를 export하지 않는 모듈 상수 `PAIR_PLATFORMS` 하나로 모은다. 동작은 그대로다. 짝이 되는 플랫폼은 spec이 정한 두 개이고 registry의 capability로는 구할 수 없다. 그래서 `platform-registry.test.mjs`의 `AC-P1` 검사에 이 파일의 이 선언 줄 하나만 정확히 비교하는 예외를 이유와 함께 더한다. 파일 전체를 예외로 두지 않는다.

- [x] **4단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/mcp-pair-server.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-build.test.mjs tests/node/mcp-server-process.test.mjs tests/node/mcp-management.test.mjs tests/node/mcp-env.test.mjs tests/node/mcp-auth.test.mjs tests/node/mcp-activity.test.mjs tests/node/mcp-service.test.mjs tests/node/platform-registry.test.mjs tests/node/ui-skills.test.mjs tests/node/pair-service.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs
```

**필수 검사:** task Tester, 4단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** `mcp-*`, `platform-registry`, `ui-skills`는 `tools`, `config`, `server`를 import한다. 공용 함수를 뽑은 뒤에도 기존 서버의 결과가 같은지 확인한다. `pair-service`, `runtime-ts-contract`, `runtime-assets`는 `pair-service.mts`의 변경을 확인한다.
**고정한 테스트와 생성물:** `MANIFEST.sha256`(in-task), `installed-layout-golden.json`, `baselineHash`(deferred). runtime의 export는 바뀌지 않는다.
**보류 조건:** V1 실패, 기존 서버의 오류 코드나 순서가 바뀜
**Commit:** `feat(mcp): 짝 메시지 전용 stdio 서버 추가`

---

## P1-T9: `arc-pair` 등록과 제거

**목표와 범위:** Claude와 Codex에 `arc-pair`를 client 버전과 상관없이 등록하고, 끄기·플랫폼 제거·전체 제거에서 지운다. 기존 `arc` 등록의 동작은 바꾸지 않는다.

**Files:**
- 만듦: `tests/node/mcp-pair-registration.test.mjs`
- 변경: `lib/installer/mcp-registration.mjs`, `lib/installer/global-config.mjs:57-153`, `lib/installer/runtime-config.mjs`(새 함수 둘), `lib/management/mcp.mjs:254-255,288-316,352-619`, `lib/platforms/claude.mjs:14-18`, `lib/platforms/codex.mjs:17-22`, `lib/management/operations.mjs:216-222`(`removeCoreAfterUninstall`), `src/mcp/config.mts`(`PairRegistration`의 선택 필드)
- 테스트: `tests/node/management-operations.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`(`miniPackage`의 파일 목록 `:48-53`과 가짜 `claude` 응답 `:120-130`)

**Parallel:**
- Batch: B9b
- After: P1-T1, P1-T8, P1-T10
- Paths: `lib/installer/mcp-registration.mjs`, `lib/installer/global-config.mjs`, `lib/installer/runtime-config.mjs`, `lib/management/mcp.mjs`, `lib/platforms/claude.mjs`, `lib/platforms/codex.mjs`, `lib/management/operations.mjs`, `src/mcp/config.mts`, `tests/node/mcp-pair-registration.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, `tests/node/management-operations.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: P1-T8의 `mcpPaths().pairEntry`가 소유권 기준이고, V4가 실제 `claude mcp get` 출력을 정한다.

**Interfaces:**
- Consumes: `mcpPaths(userHome).pairEntry`
- Produces:

```js
// mcp-registration.mjs
export async function registerPairServer({platform, descriptor, home, userHome, env, run, nodePath, pairEntry, fs, hostPlatform});
export async function unregisterPairServer({platform, descriptor, home, userHome, env, run, pairEntry, fs, hostPlatform});
// 결과: {state, method, path, reason?, permissions?, updatedAt} — state는 기존 여섯 값
// permissions(Claude만): {state: 'added' | 'kept' | 'failed' | 'removed', added: string[]}. 입력 previous는 저장된 이전 결과
// removed의 added는 ARC가 실제로 지운 규칙이다. approvalMode?(Codex만): 끌 때의 사용자 값, 값이 없었으면 null
// runtime-config.mjs
export function addClaudeAllowRules(original, rules);      // {content, action, added}
export function removeClaudeAllowRules(original, rules);   // {content, action}
// global-config.mjs
export function renderCodexPairServer(original, {command, args});   // {content, action, owned}
export function removeCodexPairServer(original, {args});
// 플랫폼 descriptor
mcp.pair = {supported: true, name: 'arc-pair'}
```

**Spec과 AC:** 4.10, 5.2, U10, U12, J30, J31, O18. AC8

- [x] **1단계: 실패하는 테스트.** `tests/node/mcp-pair-registration.test.mjs`. `claudeStdio`의 줄 형식은 P1-T1의 V4에서 기록한 실제 출력과 같게 둔다.

```js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {registerPairServer, unregisterPairServer} from '../../lib/installer/mcp-registration.mjs';
import {removeCodexPairServer, renderCodexPairServer} from '../../lib/installer/global-config.mjs';
import {addClaudeAllowRules, removeClaudeAllowRules} from '../../lib/installer/runtime-config.mjs';
import {parseToml} from '../../lib/models/config.mjs';
import {DEFAULT_INSTALLER_REGISTRY} from '../../lib/platforms/index.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const nodePath = '/opt/node bin/node';
const pairEntry = '/home/사용자 이름/.arc/mcp/server/lib/mcp/pair-server.mjs';
const absent = {code: 1, stdout: '', stderr: 'No MCP server named "arc-pair". Configured servers: arc\n'};
const claudeStdio = (command, args) => ({code: 0, stdout: `arc-pair:\n  Scope: User config (available in all your projects)\n  Status: ✔ Connected\n  Type: stdio\n  Command: ${command}\n  Args: ${args}\n\nTo remove this server, run: claude mcp remove arc-pair -s user\n`});

function fixture(t, platform, reply = () => ({code: 0, stdout: ''}), over = {}) {
  const userHome = fs.mkdtempSync(path.join(tmpdir(), 'arc-pair-registration-'));
  t.after(() => removeTree(userHome));
  const home = path.join(userHome, 'platform');
  fs.mkdirSync(home);
  const calls = [];
  const run = async (file, args, options) => { calls.push({argv: [file, ...args], input: options.input}); return reply(args); };
  return {platform, descriptor: DEFAULT_INSTALLER_REGISTRY.getPlatform(platform), home, userHome, env: {HOME: userHome, CLAUDE_CONFIG_DIR: home},
    run, calls, nodePath, pairEntry, hostPlatform: 'darwin', file: path.join(home, 'config.toml'), ...over};
}

test('Claude registers a stdio entry in user scope', async t => {
  const input = fixture(t, 'claude', ([, command]) => command === 'get' ? absent : {code: 0});
  assert.equal((await registerPairServer(input)).state, 'registered');
  assert.deepEqual(input.calls.map(call => call.argv), [['claude', 'mcp', 'get', 'arc-pair'], ['claude', 'mcp', 'add-json', '--scope', 'user', 'arc-pair', '-']]);
  assert.deepEqual(JSON.parse(input.calls[1].input), {type: 'stdio', command: nodePath, args: [pairEntry]});
});

test('registration never asks for or compares the client version', async t => {
  for (const platform of ['claude', 'codex']) {
    const input = fixture(t, platform, args => args.includes('--version') ? {code: 0, stdout: '0.0.1\n'} : args[1] === 'get' ? absent : {code: 0});
    assert.equal((await registerPairServer(input)).state, 'registered');
    assert.ok(input.calls.every(({argv}) => !argv.includes('--version')));
    assert.deepEqual(Object.keys(input.descriptor.mcp.pair).sort(), ['name', 'supported']);
  }
});

test('Claude keeps its current entry, updates a moved node and preserves a user entry', async t => {
  const reply = result => ([, command]) => command === 'get' ? result : {code: 0};
  const names = input => input.calls.map(({argv}) => argv[2]);
  const same = fixture(t, 'claude', reply(claudeStdio(nodePath, pairEntry)));
  assert.equal((await registerPairServer(same)).state, 'registered');
  assert.deepEqual(names(same), ['get']);
  const moved = fixture(t, 'claude', reply(claudeStdio('/old/node', pairEntry)));
  assert.equal((await registerPairServer(moved)).state, 'registered');
  assert.deepEqual(names(moved), ['get', 'remove', 'add-json']);
  for (const args of ['/mine/server.mjs', pairEntry + ' --extra', '']) {
    const user = fixture(t, 'claude', reply(claudeStdio(nodePath, args)));
    assert.equal((await registerPairServer(user)).state, 'user_entry');
    assert.equal((await unregisterPairServer(user)).state, 'user_entry');
    assert.deepEqual(names(user), ['get', 'get']);
  }
});

test('Codex rendering is idempotent and keeps user values', () => {
  const original = Buffer.from('model = "m"\n\n[mcp_servers.arc]\nurl = "http://127.0.0.1:51790/mcp"\n');
  const first = renderCodexPairServer(original, {command: nodePath, args: [pairEntry]});
  const entry = parseToml(first.content).mcp_servers['arc-pair'];
  assert.deepEqual([entry.command, [...entry.args], Number(entry.tool_timeout_sec), entry.default_tools_approval_mode], [nodePath, [pairEntry], 600, 'approve']);
  assert.equal(renderCodexPairServer(first.content, {command: nodePath, args: [pairEntry]}).action, 'unchanged');
  const edited = Buffer.from(first.content.toString().replace('"approve"', '"prompt"') + 'startup_timeout_sec = 20\n');
  const moved = parseToml(renderCodexPairServer(edited, {command: '/new/node', args: [pairEntry]}).content).mcp_servers['arc-pair'];
  assert.deepEqual([moved.command, moved.default_tools_approval_mode, Number(moved.startup_timeout_sec)], ['/new/node', 'prompt', 20]);
  assert.deepEqual(parseToml(removeCodexPairServer(first.content, {args: [pairEntry]}).content), parseToml(original));
});

test('Codex preserves a user arc-pair entry and an inline layout', () => {
  const user = Buffer.from('[mcp_servers.arc-pair]\ncommand = "node"\nargs = ["mine.mjs"]\n');
  for (const result of [renderCodexPairServer(user, {command: nodePath, args: [pairEntry]}), removeCodexPairServer(user, {args: [pairEntry]})]) {
    assert.deepEqual([result.action, result.content], ['user_entry', null]);
  }
  assert.equal(renderCodexPairServer(Buffer.from('mcp_servers = {other = {command = "x"}}\n'), {command: nodePath, args: [pairEntry]}).action, 'unsupported_layout');
});

const RULES = ['mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait'];
const json = value => Buffer.from(JSON.stringify(value));

test('Claude allow rules touch only the two tools and respect user rules', () => {
  const before = {model: 'm', permissions: {defaultMode: 'default', allow: ['Bash(ls)'], deny: ['Read(./x)']}};
  const first = addClaudeAllowRules(json(before), RULES);
  assert.deepEqual(first.added, RULES);
  assert.deepEqual(JSON.parse(first.content), {...before, permissions: {...before.permissions, allow: ['Bash(ls)', ...RULES]}});
  assert.deepEqual([addClaudeAllowRules(first.content, RULES).action, addClaudeAllowRules(first.content, RULES).added], ['unchanged', []]);
  assert.deepEqual(JSON.parse(removeClaudeAllowRules(first.content, RULES).content), before);
  assert.deepEqual(JSON.parse(addClaudeAllowRules(null, RULES).content), {permissions: {allow: RULES}});
  for (const list of ['deny', 'ask']) assert.deepEqual(addClaudeAllowRules(json({permissions: {[list]: [RULES[0]]}}), RULES).added, [RULES[1]]);
  for (const bad of [Buffer.from('{'), json([]), json({permissions: []}), json({permissions: {allow: 'x'}})]) {
    assert.deepEqual([addClaudeAllowRules(bad, RULES).action, addClaudeAllowRules(bad, RULES).content], ['verify_failed', null]);
  }
});

test('Claude registration adds the rules once and removal deletes only its own', async t => {
  const input = fixture(t, 'claude', ([, command]) => command === 'get' ? claudeStdio(nodePath, pairEntry) : {code: 0});
  const settings = path.join(input.home, 'settings.json'), allow = () => JSON.parse(fs.readFileSync(settings, 'utf8')).permissions.allow;
  fs.writeFileSync(settings, JSON.stringify({permissions: {allow: [RULES[0]]}}));
  const first = await registerPairServer(input);
  assert.deepEqual([first.state, first.permissions], ['registered', {state: 'added', added: [RULES[1]]}]);
  assert.deepEqual(allow(), RULES);
  fs.writeFileSync(settings, JSON.stringify({permissions: {allow: [RULES[0]]}}));
  assert.deepEqual((await registerPairServer({...input, previous: first})).permissions, {state: 'kept', added: [RULES[1]]});
  assert.deepEqual(allow(), [RULES[0]]);
  fs.writeFileSync(settings, JSON.stringify({permissions: {allow: RULES}}));
  await unregisterPairServer({...input, previous: first});
  assert.deepEqual(allow(), [RULES[0]]);
});

test('unreadable Claude settings and a refused session registration are reported', async t => {
  const input = fixture(t, 'claude', ([, command]) => command === 'get' ? absent : {code: 0});
  fs.writeFileSync(path.join(input.home, 'settings.json'), '{');
  const result = await registerPairServer(input);
  assert.deepEqual([result.state, result.permissions], ['registered', {state: 'failed', added: []}]);
  assert.equal(fs.readFileSync(path.join(input.home, 'settings.json'), 'utf8'), '{');
  const refused = {code: 1, stdout: '', stderr: 'Reading the JSON from stdin is refused inside a Claude Code session, because its permission prompt would not show the server. Run the command outside the session.'};
  const inside = fixture(t, 'claude', ([, command]) => command === 'get' ? absent : refused), held = await registerPairServer(inside);
  assert.deepEqual([held.state, held.reason, held.permissions], ['failed', 'inside_client_session', undefined]);
  assert.equal(fs.existsSync(path.join(inside.home, 'settings.json')), false);
});

test('Windows, Gemini and Grok stay unsupported without a call', async t => {
  for (const [platform, hostPlatform] of [['claude', 'win32'], ['codex', 'win32'], ['gemini', 'darwin'], ['grok', 'darwin']]) {
    const input = fixture(t, platform, undefined, {hostPlatform});
    assert.equal((await registerPairServer(input)).state, 'unsupported');
    assert.deepEqual(input.calls, []);
  }
});
```

`tests/node/mcp-lifecycle.test.mjs`에 더할 경우:

| 이름 | 확인할 것 |
|---|---|
| `arc-pair follows the arc registration` | `arc`가 `registered`인 Claude·Codex에만 `pairRegistrations`가 생기고, Codex 안내 줄이 spec 문구와 정확히 같다. |
| `Claude allow rules follow arc-pair` | 안내 줄이 spec 문구와 같다. 두 번째 실행은 `added` 기록을 유지한다. `disable`과 전체 제거 뒤 ARC가 더한 규칙만 사라진다. 규칙을 지우지 못하면 `pairRemovalTargets`에 남아 다시 시도한다. |
| `an arc-pair failure leaves arc registered` | `arc-pair`의 `add-json`이 실패해도 전체 `status`는 `ok`이고 `MCP: Claude arc-pair failed (add_failed)` 줄이 하나 생긴다. |
| `repeated provision and in-place update keep pairRegistrations` | 두 번 실행한 뒤 설정 파일의 두 필드와 항목이 같다. |
| `disable, platform removal and full removal delete arc-pair` | 세 경로에서 항목이 사라진다. |
| `a failed arc-pair removal is retried` | 실패하면 `pairRemovalTargets`가 남고 다음 실행에서 지워진다. 전체 제거는 그동안 설정을 지우지 않는다. |
| `a server copy without the pair entry is rejected` | `lib/mcp/pair-server.mjs`가 없는 package는 `server_copy_failed`다. |

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/mcp-pair-registration.test.mjs`. 예상: `registerPairServer` export가 없어 실패한다.

- [x] **3단계: 구현.**
  - `editClaude`에서 공용 부분(명령 실행, 부재 판정, 실패 이유)을 이름을 받는 함수로 뽑는다. 부재 정규식도 이름으로 만든다. `arc`의 호출 순서와 결과는 그대로다.
  - Claude 소유권: 출력의 `Args:` 줄 전체가 `pairEntry`와 같을 때만 ARC 항목이다. 앞뒤 공백과 `\r`만 뺀다.
  - Codex: `withoutCodexArcTable(text, name)`로 바꾸고 `editCodexMcpServer`에 이름, 소유권 판정, 원하는 값을 넘긴다. `tool_timeout_sec`의 숫자 형식은 `parseToml('v = 600').v`와 같은 형식을 쓴다. `default_tools_approval_mode`는 항목이 없던 때만 쓴다.
  - Claude 허용 규칙: 규칙은 `mcp__arc-pair__pair_send`, `mcp__arc-pair__pair_wait` 둘뿐이다. `registered`이고 `previous.permissions`가 없거나 `failed`일 때만 `path.join(home, 'settings.json')`에 더한다. 성공하면 `added`에 실제로 더한 규칙을 적는다. `added`와 `kept` 기록이 있으면 파일을 읽지 않고 `kept`다. 제거는 `previous.permissions.added`만 지우고, 그중 파일에 실제로 있던 규칙만 `removed`의 `added`에 적는다. `removed`에서 다시 등록하면 그 `added`만 되돌린다. `removed`에서 다시 제거하면 파일을 바꾸지 않는다.
  - Codex 승인 값: 제거할 때 항목의 `default_tools_approval_mode`를 `approvalMode`에 적고(없으면 null), 다시 등록할 때 그 값을 쓴다. null이면 쓰지 않는다. `approve`로 등록했을 때만 자동 승인 안내를 보인다.
  - 두 기록은 끄기(`disable`)와 다시 켜기 사이에 유지한다. 실패한 제거를 다시 시도할 때도 같다. 플랫폼 제거와 전체 제거 뒤에는 처음 설치로 본다
  - 두 함수는 `runtime-config.mjs`의 기존 Claude 설정 해석(중복 key 거부)을 쓴다. `permissions`가 객체가 아니거나 `allow`·`deny`·`ask`가 배열이 아니면 `verify_failed`다. 파일 권한은 기존 값을 유지한다.
  - `add-json`의 stderr에 `refused inside a Claude Code session`이 있으면 이유는 `inside_client_session`이다. 안내 줄에 세션 밖 터미널에서 다시 설치하라고 적는다. 인자로 바꿔 보내거나 환경 변수를 지워 우회하지 않는다.
  - 파일 쓰기는 기존 `editFile`의 권한, 원자적 교체, `config_changed` 확인을 그대로 쓴다.
  - 두 함수는 `clientIsTooOld`를 부르지 않는다.
  - `mcp.mjs`: `contextState`가 `pairRegistrations`와 `pairRemovalTargets`를 읽는다. `provisionInPlace`, `finishProvision`, `saveDisabled`, `removePlatform`이 두 필드를 유지한다. 등록은 `arc` 등록이 끝난 뒤, 제거는 `arc` 제거와 함께 한다.
  - 전체 제거에서 열린 짝 때문에 `~/.arc/pairs`를 남기면 `removeCoreAfterUninstall`은 결과를 오류로 만들지 않고 그 경로를 `residualPaths`와 안내 문장으로 알린다. `management-operations` 테스트는 남긴 경우의 안내와 종료 코드 0, 남기지 않은 경우에 안내가 없는 것을 확인한다.
  - `status`는 `arc-pair`의 등록 실패로 바뀌지 않는다. 제거 실패는 기존 `unregister_failed`와 같게 다룬다.

- [x] **4단계: GREEN 확인.** `mcp-lifecycle`에 껐다 켜는 경우를 더한다: 사용자가 Claude 규칙 하나 또는 둘을 지운 경우, Codex 값을 `prompt`로 바꾸거나 지운 경우, 바꾸지 않은 경우, 두 번 끈 경우, 제거 실패를 다시 시도한 경우. P1-T10의 commit 뒤 BUILD, MANIFEST를 실행하고 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/mcp-pair-registration.test.mjs tests/node/mcp-registration.test.mjs tests/node/mcp-lifecycle.test.mjs tests/node/mcp-management.test.mjs tests/node/management-lock.test.mjs tests/node/management-operations.test.mjs tests/node/tui-mcp.test.mjs tests/node/runtime-config.test.mjs tests/node/capability-surfaces.test.mjs tests/node/derive-install-plan.test.mjs tests/node/platform-registry.test.mjs tests/node/mcp-build.test.mjs tests/node/manifest.test.mjs tests/node/upgrade-harness.test.mjs
```

**`deferredChecks`:** 없음(`installed-layout-golden` 등 공통 목록은 P1-T12)
**필수 검사:** task Tester, 4단계의 테스트, BUILD-CHECK, MANIFEST-CHECK. 테스트 전후 실제 `~/.claude.json`의 `mcpServers`, `~/.claude/settings.json`, `~/.codex/config.toml`이 같음
**관련 테스트와 이유:** `mcp-registration`은 기존 `arc` 등록을 고정한다. 나머지는 플랫폼 descriptor를 읽는다.
**고정한 테스트와 생성물:** `MANIFEST.sha256`(in-task), `installed-layout-golden.json`, `rendering-baseline.json`(deferred). `global-config.mjs`의 규칙 문구는 바꾸지 않으므로 rule pin은 그대로다.
**보류 조건:** V2, V4 실패. 기존 `mcp-registration` 테스트의 기대 값을 바꿔야 통과함
**Commit:** `feat(installer): arc-pair 메시지 서버 등록과 제거`

---

## P1-T10: 짝 ①의 공용 문서

**목표와 범위:** 짝 규칙과 Orchestrator 절차를 적고 기존 공용 문서의 ① 관련 문장을 고친다. ②–⑥, 최종 staging, Standalone은 약속하지 않는다.

**Files:**
- 만듦: `shared/skill/references/pair-collaboration-common.md`, `{claude,codex,gemini,grok}/skill/references/pair-collaboration.md`
- 변경: `shared/skill/references/coordination-common.md:23,160-187,242-244,248-260,334-346`, `limits-common.md:15,33`, `handoff-common.md:186,193`, `commit-common.md:45`, `verification-common.md:161`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- 변경 없음: `planning-common.md`(④⑤의 내용이므로 plan 3), `cooperative-cli.md`(입력이 그대로)
- 테스트: `tests/node/instruction-language.test.mjs:7-53`, `tests/node/grok-install.test.mjs:60`(10 → 11), `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/fixtures/rule-pins.json`, `tests/test_claude_payload.py`(참조 문서 목록과 다른 플랫폼 이름 검사)

**Parallel:**
- Batch: B9
- After: P1-T8
- Paths: `shared/skill/references/`, `claude/skill/references/pair-collaboration.md`, `codex/skill/references/pair-collaboration.md`, `gemini/skill/references/pair-collaboration.md`, `grok/skill/references/pair-collaboration.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `tests/node/instruction-language.test.mjs`, `tests/node/grok-install.test.mjs`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/fixtures/rule-pins.json`, `tests/test_claude_payload.py`
- Shared: `MANIFEST.sha256` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: 문서의 명령 예시를 P1-T7의 `pairInputProblems`로 검사하고, 도구 설명은 P1-T8의 서버와 같아야 한다.

**Interfaces:**
- Consumes: `pairInputProblems`, `messageProblems`, `parsePairBlock`
- Produces: anchor `#pair-roles`, `#pair-messages`, `#pair-orchestrator`, `#pair-support`

**Spec과 AC:** 4.6의 ①, 4.7, 4.8의 commit 전 멈춤, 4.9의 자리, 4.12, 5.3. AC11의 문서 부분

- [x] **1단계: 실패하는 테스트.** `tests/node/cooperative-cli-examples.test.mjs`에 더한다.

```js
test('pair collaboration examples match the runtime checks', async () => {
  const {pairInputProblems} = await import('../../lib/runtime/pair-service.mjs');
  const {messageProblems, parsePairBlock} = await import('../../lib/runtime/pair-relay.mjs');
  const {pairRecord} = await import('./pair-fixtures.mjs');
  const text = readFileSync(new URL('../../shared/skill/references/pair-collaboration-common.md', import.meta.url), 'utf8');
  const examples = [...text.matchAll(/<!-- pair-example: (pair-[a-z]+) -->\s*```json\n([\s\S]*?)\n```/g)];
  assert.deepEqual([...new Set(examples.map(([, command]) => command))].sort(), ['pair-control', 'pair-open', 'pair-status']);
  for (const [, command, json] of examples) assert.deepEqual(pairInputProblems(command, JSON.parse(json)), [], command);
  const block = parsePairBlock(text.slice(0, text.lastIndexOf('<!-- arc-pair-message:end -->') + 29));
  const pair = pairRecord({checks: [{id: 'K1', descriptor: {}}], turn: {...pairRecord().turn, seq: 2, actor: 'arc_tester', next: 'verify'}});
  assert.deepEqual(messageProblems({pair, role: 'arc_tester', ...block}), []);
  for (const kind of ['final-test-fix', 'review-fix', 'draft-questions', 'review-observation']) assert.ok(!text.includes(kind), kind);
});
```

  `readFileSync`가 파일 위쪽에 없으면 `node:fs`에서 import한다. `instruction-language.test.mjs`의 목록에는 새 공통 문서와 Claude·Codex 연결 문서를 더한다.

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/cooperative-cli-examples.test.mjs`. 예상: 새 문서가 없어 `ENOENT`로 실패한다.

- [x] **3단계: 공통 문서.** 영어로 쓴다. 절과 반드시 담을 내용은 다음과 같다.

| 절 | 내용 |
|---|---|
| `Pair roles` | 구현 → 검증 → 수정 → 재검증. 수정 3번, 검증 4번. 첫 검증과 마지막 검증은 필수 검사를 모두 실행한다. Tester는 고치지 않고 Implementer는 통과를 판정하지 않는다. |
| `Pair messages` | 네 종류(`work_done`, `verdict`, `hold`, `escalate`)의 필드, 32 KiB, `seq`, token이 있을 때와 없을 때의 방법, spec 4.4의 블록 예시. UI 증거가 필요하면 짝 블록을 먼저, UI 블록을 맨 끝에 둔다. |
| `Orchestrator procedure` | 여는 조건, 구성원별 순서(spec 4.7), 배정 결과 기록 시점, `attention` 처리, 메시지 없이 끝난 native를 한 번 깨우고 `attach`하는 방법, `resume` 조건, 수락 전 네 가지 확인, 끝난 뒤 native `completed` 기록 |
| `Support and fallback` | spec 4.12의 표. Linux는 실제로 확인하지 않았다고 적는다. 열 수 없으면 이유를 한 줄로 알리고 기존 방식으로 진행한다. |

  반드시 그대로 넣을 문장:

  > A passed pair is not acceptance. Before acceptance, check in `arc_pair_status` that `contentMatches` and `requiredChecksPassed` are true and that `openFindingIds` and `outOfScopePaths` are empty, then read the diff.

  > This release opens pairs only for one plan task's Implementer and task Tester with cooperative records. Handle every other fix, question and review through Orchestrator as before.

- [x] **4단계: 연결 문서.** Claude는 `SendMessage`로 깨우고 CLI `pair-status`를 background Bash로 실행한다고 적는다. Codex는 `followup_task`로 깨우고 감시 token으로 `pair_wait`를 쓰며 `wait_agent`를 쓰지 않는다고 적는다. Gemini와 Grok은 `host_unsupported`와 기존 방식만 적는다.

- [x] **5단계: 기존 문서.** 문장 끝에 더하거나 표에 행을 넣는다.

| 위치 | 넣을 문장이나 행 |
|---|---|
| `coordination-common.md:23` | `Exception: roles in an open pair exchange pair messages directly under [pair collaboration](pair-collaboration-common.md); their final reports still go to Orchestrator.` |
| 같은 문서의 도구 표 | `arc_pair_open`, `arc_pair_control`: `None: MCP only`. `arc_pair_status`: `pair-status --cwd C --workflow W --input -` |
| 같은 문서의 재전송 규칙 | 변경 명령 목록에 `pair-open`, `pair-control`. 읽기 명령 목록에 `pair-status`. 긴 대기 예외에 `pair-status` |
| `:242` | `For a native pair member, record completed only after the pair has ended; an earlier event is held with pair_owns_dispatch.` |
| `:243-244` | `While a pair is open, its relay runs and resumes the member dispatches; a direct run-dispatch or resume is held with pair_owns_dispatch.` |
| `:334-346` | `Before any commit in a worktree with an open pair, pause every pair there with arc_pair_control, wait until each is paused, commit, then resume.` |
| `limits-common.md:15`, `:33` | `An open or paused fix pair holds two slots, or one slot when both members are bridges, even between turns. Count each dispatch once.` |
| `handoff-common.md:186` | `In a pair, the relay prepares and records the task checks and resolves findings on Orchestrator's behalf; Orchestrator still records assignments, acceptance and commits.` |
| `handoff-common.md:193` | `When arc_pair_open starts a bridge Implementer, record its assignment result from the returned started entry before any other step.` |
| `commit-common.md:45` | `coordination-common.md`의 commit 규칙을 링크 |
| `verification-common.md:161` | `In a pair, the relay pauses with staging for these changes; stage only the reported paths and resume the pair.` |

- [x] **6단계: 운영 문서.** 한국어와 영어 문서에 같은 내용을 넣는다: ①의 사용 흐름, Codex 자동 승인의 범위와 `default_tools_approval_mode`를 바꿔 되돌리는 방법, Claude `permissions.allow`에 더하는 두 규칙과 지우는 방법(지우면 다시 넣지 않음), Claude Code 세션 밖에서 설치해야 하는 점, 같은 사용자 권한의 프로세스는 막지 못한다는 한계, `paused` 이유별 행동, 이전 ARC로 내린 뒤 `arc-pair`를 직접 지우는 방법. 나머지 짝은 plan 3에서 마무리한다.

- [x] **7단계: GREEN 확인.** `test_claude_payload.py`는 참조 문서 목록에 `pair-collaboration`을 더하고, 다른 플랫폼 이름 검사에서는 공통 문서의 지원 표만 제외한다. 다른 문서와 절의 검사는 약하게 하지 않는다. 바뀐 문장을 고정한 pin은 `node tests/node/fixtures/rule-pins.mjs set <id> <text>`로 갱신하고 PINS를 실행한다. 이어 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs tests/node/rule-pins.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/test-scope-contract.test.mjs tests/node/domain-guides.test.mjs
ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests.test_harness_contract tests.test_claude_payload.ClaudePayloadTests.test_claude_policy_preserves_role_and_approval_contracts tests.test_claude_payload.ClaudePayloadTests.test_claude_skill_markdown_has_no_foreign_platform_contracts
```

**`deferredChecks`:** `grok-install`(설치 payload가 manifest를 확인함)
**필수 검사:** task Tester, 7단계의 테스트, PINS
**관련 테스트와 이유:** 공용 문서의 언어, 배치, 링크, 규칙 문구를 고정한 테스트다.
**고정한 테스트와 생성물:** `rule-pins.json`(in-task), `MANIFEST.sha256`, `installed-layout-golden.json`, `rendering-baseline.json`(deferred)
**보류 조건:** pin의 변경이 추가 문장이 아니라 기존 규칙의 의미를 바꿔야 함
**Commit:** `docs(skill): 작업별 구현–검증 짝 절차 추가`

---

## P1-T14: 짝 명령을 설계와 맞춤

**목표와 범위:** P1-T7의 대기와 재시작이 spec 4.5, 4.7과 다른 부분을 고치고, 차례마다 실행할 검사를 native Tester에게 알린다. 판정, 기록, 수락 규칙은 바꾸지 않는다.

**Files:**
- 변경: `src/runtime/pair-service.mts`(`sendPairMessage`, `waitPairTurn`, `pairStatus`), `src/runtime/pair-relay.mts`(`requestedChecks`를 export), `src/mcp/pair-server.mts`(도구 설명이 바뀔 때만)
- 문서: `shared/skill/references/pair-collaboration-common.md`, `codex/skill/references/pair-collaboration.md`
- 테스트·고정 값: `tests/node/pair-service.test.mjs`, `tests/node/mcp-pair-server.test.mjs`, `tests/node/pair-relay.test.mjs`(멈춘 짝의 감시 token을 기대하는 값 하나), `tests/node/fixtures/runtime-exports.json`(`requestedChecks`), `MANIFEST.sha256`

**Parallel:**
- Batch: B9c
- After: P1-T7, P1-T8, P1-T9, P1-T10
- Paths: `src/runtime/pair-service.mts`, `src/runtime/pair-relay.mts`, `src/mcp/pair-server.mts`, `shared/skill/references/pair-collaboration-common.md`, `codex/skill/references/pair-collaboration.md`, `tests/node/pair-service.test.mjs`, `tests/node/mcp-pair-server.test.mjs`, `tests/node/pair-relay.test.mjs`
- Shared: `tests/node/fixtures/runtime-exports.json` (in-task), `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: P1-T10의 문서를 고치고 P1-T9와 `MANIFEST.sha256`이 겹친다.

**Interfaces:**
- Consumes: `requestedChecks(pair, turn)`
- Produces: `your_turn.checkIds: string[]`, 감시 token의 `{status: 'paused', pairId, pauseReason}`

**Spec과 AC:** 4.5의 재시작, 4.7의 `pair_wait`, O21. AC7

- [x] **1단계: 실패하는 테스트.** `tests/node/pair-service.test.mjs`에 아래 경우를 더한다. `watch receives no member turn or pause while polling`은 새 동작에 맞게 고친다.

| 경우 | 결과 |
|---|---|
| `open`인데 전달 프로그램이 죽음, `pair_send`가 받아들여짐(같은 내용을 다시 보낸 `duplicate: true` 포함) | 메시지를 저장한 뒤 `work`로 한 번 시작. 시작이 실패해도 전송 결과는 그대로 |
| 같은 상태에서 `pair-status` | 한 번 시작하고 상태를 돌려줌. `waitMs` 안에서 여러 번 읽어도 한 번 |
| 이미 한 번 재시작한 뒤 다시 죽음 | 두 명령 모두 `lost`로 시작 |
| 살아 있거나 잠든 전달 프로그램, `paused`나 끝난 짝, 다른 workflow의 짝 | 시작하지 않음 |
| 전달 프로그램이 아직 한 번도 시작하지 않은 짝(`pair-open`이 첫 bridge를 시작하는 중)에 `pair-status` | 30초가 지나도 시작하지 않음. `pair-open`이 직접 시작하며, `pair-open`이 끊겼으면 `reissue_token`이 시작 |
| `paused`에서 역할이 `waitMs`를 두고 기다림 | `waitMs`가 지난 뒤 `paused`. `waitMs: 0`이면 바로 `paused` |
| 기다리는 동안 재개되어 자기 차례가 됨 | `your_turn` |
| 기다리는 동안 짝이 끝나거나 대기 한도를 넘김 | `ended`, `expired` |
| 감시 token, `attention` 없는 `paused` | `{status: 'paused', pairId, pauseReason}` |
| 감시 token, `attention`이 있는 `paused` | 기존과 같은 `attention` |
| Tester의 첫 검증, 통과했지만 검사가 남은 뒤의 차례, `content_changed` 뒤의 차례 | `checkIds`가 전체, 남은 검사, 전체 |
| Implementer의 차례 | `checkIds`가 빈 목록 |

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/pair-service.test.mjs`. 예상: 새 경우가 실패한다.

- [x] **3단계: 구현.** 기존 `relayAlive`와 `restart`를 함께 쓴다. `pair-status`는 읽은 짝 중 자기 workflow의 `open` 짝에만 적용하고, 시작이 실패해도 상태를 돌려준다. `checkIds`는 전달 프로그램이 판정에 쓰는 `requestedChecks`로 구한다.

- [x] **4단계: 문서.** 공통 문서에서 `your_turn`의 `checkIds`, `paused` 행, `A stopped relay`를 새 동작으로 고친다. 이전 차례의 보낸 역할로 남은 검사를 추측하게 하는 문장은 `checkIds`로 바꾼다. Codex 연결 문서의 감시 항목도 고친다.

- [x] **5단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-service.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/mcp-tools.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-api.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/platform-registry.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs tests/node/rule-pins.test.mjs
```

**필수 검사:** task Tester, 5단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 바뀐 세 함수를 직접 쓰거나 도구로 부르는 테스트와 고친 문서를 읽는 테스트다.
**고정한 테스트와 생성물:** `MANIFEST.sha256`(in-task), `tests/node/fixtures/runtime-exports.json`(in-task)
**보류 조건:** 짝 기록의 형식이나 판정 규칙을 바꿔야 통과함
**Commit:** `fix(runtime): 짝 대기와 전달 프로그램 재시작을 설계와 맞춤`

---

## P1-T11: 정책과 역할 문구

**목표와 범위:** ①에 참여하는 Implementer와 Tester에게 도구와 짝 조각을 주고, 짝이 기본이라는 규칙을 넣는다. Reviewer, Scouter, Architect, Planner의 도구와 짝 조각은 그 역할의 짝을 만드는 plan 2·3에서 더한다.

**Files:**
- 변경: `lib/policy/role-policy.json:116,223`, `lib/prompts/agent-fragments.json:6,10`과 새 조각·대상, `lib/prompts/render.mjs:4-173`, `{claude,codex}/agents/arc-implementer.md`, `{claude,codex}/agents/arc-tester.md`, `gemini/agents/arc-implementer.md:23`, `grok/agents/arc-implementer.md:23`, `{claude,codex,gemini,grok}/skill/SKILL.md:24,50-61`
- 변경(profile 해석기): `lib/models/profiles.mjs:3-10,88`, `claude/skill/scripts/model_config.py:13-20,164`
- 변경(짝 문서): `shared/skill/references/pair-collaboration-common.md`의 `Pair roles`와 `your_turn` 행
- 생성: 네 플랫폼의 `agents/*.md`와 `skill/references/{coordination,planning,handoff,handoff-prep,commit,verification}.md`의 정책 블록
- 변경 없음: `role-policy.json:266,288`, `agent-fragments.json:82,106`, `agents/arc-reviewer.md`의 실행 확인 문장(④⑤⑥의 내용이므로 plan 3)
- 테스트: `tests/node/agent-fragments.test.mjs:38,110-115`, `tests/node/role-policy.test.mjs`, `tests/node/fixtures/instruction-contracts.json`, `tests/node/fixtures/rule-pins.json`, `tests/test_claude_payload.py:19-24`, `tests/test_arc_policy.py`, `tests/node/role-bridge-args.test.mjs:119`, `tests/node/role-bridge-run.test.mjs:26,1381,1784`, `tests/node/models.test.mjs`, `tests/node/preset.test.mjs`
- 생성물: `MANIFEST.sha256`

**Parallel:**
- Batch: B10
- After: P1-T5, P1-T10, P1-T14
- Paths: `lib/policy/role-policy.json`, `lib/prompts/`, `claude/agents/`, `codex/agents/`, `gemini/agents/`, `grok/agents/`, 네 플랫폼의 `skill/SKILL.md`와 정책 블록이 있는 여섯 참조 문서, `tests/node/agent-fragments.test.mjs`, `tests/node/role-policy.test.mjs`, `tests/node/fixtures/instruction-contracts.json`, `tests/node/fixtures/rule-pins.json`, `tests/test_claude_payload.py`, `tests/test_arc_policy.py`, `lib/models/profiles.mjs`, `claude/skill/scripts/model_config.py`, `shared/skill/references/pair-collaboration-common.md`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/models.test.mjs`, `tests/node/preset.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: profile에 도구를 더하기 전에 P1-T5의 제외가 있어야 bridge가 권한 불일치로 실패하지 않는다. `SKILL.md`는 P1-T10의 문서를 링크하고 두 작업이 `rule-pins.json`을 함께 바꾼다.

**Interfaces:**
- Consumes: 도구 이름 `mcp__arc-pair__pair_send`, `mcp__arc-pair__pair_wait`, 문서 `references/pair-collaboration.md`
- Produces: 조각 `common.pair-collaboration`(대상: Claude·Codex의 Implementer, Tester)

**Spec과 AC:** 4.11, 4.14, 5.3, J46. AC11

- [x] **1단계: 실패하는 테스트.** `tests/test_claude_payload.py`의 Implementer와 Tester 도구 목록 끝에 `mcp__arc-pair__pair_send`, `mcp__arc-pair__pair_wait`를 더한다. `tests/node/agent-fragments.test.mjs`에 더한다.

```js
test('the pair fragment reaches only the roles that can join a pair', async () => {
  const registry = JSON.parse(await readFile(new URL('lib/prompts/agent-fragments.json', root), 'utf8'));
  const id = 'common.pair-collaboration';
  assert.match(registry.fragments.find(fragment => fragment.id === id).text, /first call `pair_wait` with `waitMs: 0`/);
  const targets = registry.targets.filter(target => target.fragments.includes(id)).map(target => target.path).sort();
  assert.deepEqual(targets, ['claude/agents/arc-implementer.md', 'claude/agents/arc-tester.md', 'codex/agents/arc-implementer.md', 'codex/agents/arc-tester.md']);
});
```

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/agent-fragments.test.mjs`와 PYTHON을 실행한다. 예상: 새 테스트와 Claude 도구 목록 테스트가 실패한다.

- [x] **3단계: 문구.** spec 4.14의 원문을 그대로 넣는다.
  - `mcp.specialists-deny` 끝: `Exception: a role whose brief assigns a pair token MAY call `pair_send` and `pair_wait` on server `arc-pair` for that pair only.`
  - `common.pair-collaboration`: spec 4.14의 인용문 전체. 문서 이름은 플랫폼 연결 문서 `references/pair-collaboration.md`가 아니라 spec의 `references/pair-collaboration-common.md`다.
  - `agent-fragments.json:6`의 "Your report ends this assignment" 뒤에 `; a pair message does not`
  - `agent-fragments.json:10`의 "Report directly to Orchestrator at depth 2" 뒤에 `, except pair messages under an assigned pair`
  - `role-policy.json:223` 끝: `For a supported combination, run the same task's Implementer and Tester corrections and rechecks through a pair; only Orchestrator opens the pair and accepts its result.`
  - 네 플랫폼의 `arc-implementer.md`: `Read only assigned plan/spec sections; request further material from Orchestrator.`를 spec 4.14의 읽기 문장으로 바꾼다.
  - `SKILL.md:24` 끝: `When [pair collaboration](references/pair-collaboration.md) supports the combination, open a pair for each plan task that requires a Tester; otherwise state the reason in one line and relay as before.`
  - `SKILL.md`의 참조 표: `| [pair-collaboration](references/pair-collaboration.md) | Before preparing the Implementer or Tester of a plan task; opening, watching, resuming or ending a pair |`

- [x] **3-1단계: profile 해석기.** 두 해석기는 역할별 도구 목록이 정확히 같은지 확인하고, 도구 이름에 영문자와 숫자만 허용한다.
  - 이름 형식을 `[A-Za-z][A-Za-z0-9_-]*`로 넓히고, Implementer와 Tester의 목록 끝에 두 짝 도구를 더한다. 목록이 정확히 같아야 한다는 확인은 그대로 둔다.
  - `lib/models/profiles.mjs`는 이미 설치된 역할 파일도 읽는다(`preset.mjs`). Implementer와 Tester에서만 두 짝 도구가 모두 없는 이전 목록도 받는다. 하나만 있거나 순서가 다르거나 다른 역할에 있으면 거부한다. 파일에 있던 목록은 바꾸지 않는다. `model_config.py`는 같은 버전의 파일과 함께 설치되므로 새 목록만 받는다.
  - 먼저 `tests/node/models.test.mjs`에 이 경우들을, `tests/node/preset.test.mjs`에 이전 목록으로 설치된 Claude 역할의 모델 변경을 실패하는 테스트로 더한다.
  - bridge 테스트의 기대값은 짝 도구를 뺀 실행 목록과 짝 도구가 있는 profile 목록을 구분한다.

- [x] **3-2단계: 짝 문서.** 역할 profile의 일반 규칙과 짝 규칙이 부딪치는 두 곳을 정한다.
  - `Pair roles`에 더한다: `- Tester still searches for pinning tests as its profile requires and runs the related ones it finds. They are not checks: NEVER add them to `checks`. If one fails because of the task's change, report it as a finding. Name every extra test and its result in the final report to Orchestrator.`
  - `Pair roles`에 더한다: `- While the pair is open, send a blocker or conflict that the profile reports to Orchestrator as `hold` or `escalate`, unless the error codes in [Pair messages](#pair-messages) tell you to report it directly. The pair passes it to Orchestrator.`
  - `your_turn` 행의 `Tester runs exactly these checks and reports no others;`를 `The `checks` of the verdict cover exactly these;`로 바꾼다.

- [x] **4단계: 목록과 생성.** `render.mjs`의 `EXPECTED`에서 네 대상에 새 조각을 등록 파일과 같은 위치에 넣는다. POLICY, BUILD를 실행한다. `instruction-contracts.json`에서 `lib/policy/role-policy.json`과 `shared/skill/runtime/role-policy.json`의 SHA-256만 새 값으로 바꾼다. 바뀐 pin(`RP-837` 확인 포함)을 갱신한다. 마지막에 MANIFEST를 실행한다.

- [x] **5단계: GREEN 확인.** POLICY-CHECK, PINS, BUILD-CHECK, MANIFEST-CHECK, PYTHON과 다음을 실행한다. 예상: 모두 통과한다. 서로 독립인 명령은 함께 실행해도 된다.

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/agent-fragments.test.mjs tests/node/role-policy.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/composite-instructions.test.mjs tests/node/global-config.test.mjs tests/node/gemini-composite.test.mjs tests/node/codex-markdown.test.mjs tests/node/skill-sources.test.mjs tests/node/superpowers.test.mjs tests/node/ui-skills-package.test.mjs tests/node/visual-companion.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-observe.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/dispatch-lease-v2.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/models.test.mjs tests/node/preset.test.mjs tests/node/preset-cli.test.mjs tests/node/profile-render.test.mjs tests/node/run-mode-contract.test.mjs tests/node/test-scope-contract.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/gemini-platform.test.mjs tests/node/role-routing-install.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/install-mode-models-upgrade.test.mjs tests/node/upgrade-harness.test.mjs
```

**필수 검사:** task Tester, 5단계의 테스트와 검사
**관련 테스트와 이유:** 조각, 정책, 규칙 문구, 배치를 고정한 테스트와, 바뀐 profile로 bridge 도구 목록을 확인하는 테스트, profile 해석기를 쓰는 설치·모델 변경·업그레이드 테스트다.
**고정한 테스트와 생성물:** `instruction-contracts.json`, `rule-pins.json`, `MANIFEST.sha256`(in-task), `installed-layout-golden.json`, `rendering-baseline.json`(deferred)
**보류 조건:** V1 실패, `scope.non-escalation`이나 `git.specialists-deny`의 pin이 바뀜
**Commit:** `feat(policy): Implementer와 Tester의 짝 협업 규칙 추가`

---

## P1-T12: 미뤄 둔 생성물 통합

**목표와 범위:** `Deferred Artifacts`의 산출물을 다시 만들고, 앞 작업에서 미룬 검사를 실행한다. 제품 코드는 바꾸지 않는다.

**Files:**
- 변경: `tests/node/runtime-versions.test.mjs:11`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`, `MANIFEST.sha256`
- 변경 없음: `tests/installer-parity.json`(장부가 가리키는 테스트의 이름과 위치를 P1-T11에서도 그대로 둔다)

**Parallel:**
- Batch: B11
- After: P1-T2, P1-T3, P1-T4, P1-T5, P1-T6, P1-T7, P1-T8, P1-T9, P1-T10, P1-T11, P1-T13, P1-T14
- Paths: `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`, `MANIFEST.sha256`
- Shared: none
- Serial reason: 네 산출물의 값이 앞 작업의 모든 최종 파일로 정해진다.

**Interfaces:**
- Consumes: 앞 작업의 수락된 파일
- Produces: 최종 검증에 쓰는 일치된 생성물

**Spec과 AC:** 5.4, 5.5. AC11

- [ ] **1단계: RED 확인.** BUILD 뒤 표의 Check 명령을 실행한다. 예상: `baselineHash`, 두 fixture, manifest가 모두 다르다고 나온다. 다른 이유의 실패가 있으면 멈춘다.

- [ ] **2단계: 다시 생성.** 순서를 지킨다. `baselineHash`는 다음 출력으로 바꾼다.

```bash
node --input-type=module -e "const {cooperativeVersions}=await import('./lib/runtime/bootstrap.mjs');console.log((await cooperativeVersions()).runtimeHash)"
node tests/node/fixtures/rendering-baseline.mjs --write
node tests/node/fixtures/installed-layout.mjs --write
node scripts/update-manifest.mjs
```

- [ ] **3단계: diff 확인.** fixture의 바뀐 항목이 P1-T2–P1-T11의 파일과 이어지는지 읽는다. 이 plan이 바꾸지 않은 문서나 플랫폼 설정이 있으면 멈춘다.

- [ ] **4단계: GREEN 확인.** BUILD-CHECK, POLICY-CHECK, MANIFEST-CHECK, PINS, 두 fixture의 `--diff`, `node scripts/check-installer-parity.mjs`, PYTHON과 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-versions.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/mcp-lifecycle.test.mjs tests/node/mcp-management.test.mjs tests/node/management-lock.test.mjs tests/node/tui-mcp.test.mjs tests/node/grok-install.test.mjs tests/node/package.test.mjs
```

**필수 검사:** task Tester, 4단계의 모든 검사
**관련 테스트와 이유:** 산출물을 직접 고정한 테스트와 P1-T9–P1-T11에서 미룬 검사다.
**고정한 테스트와 생성물:** 이 작업의 Paths 전체
**보류 조건:** `tests/installer-parity.json` 불일치가 보고됨, 산출물 이외의 파일을 바꿔야 통과함
**Commit:** `test: 짝 협업의 runtime과 설치 기준값 갱신`

---

## Review Focus

자체 검토에서 처음에는 빠져 있던 위험이다. 각 테스트를 소유 작업에 넣었다.

1. **공백과 한글이 든 home 경로**: 소유권 비교가 잘리면 ARC 항목을 사용자 항목으로 본다. P1-T9의 `pairEntry` 값
2. **답변 본문에 블록 표시가 섞인 경우**: 다른 글을 메시지로 읽을 수 있다. P1-T6의 `the last complete block wins and partner text stays data`
3. **같은 worktree의 다른 짝이 만든 변경**: 정상 작업이 범위 밖 변경으로 멈춘다. P1-T6의 `another live pair explains changes in its own paths`
4. **컴퓨터가 잠들었다 깬 경우**: heartbeat만 보면 살아 있는 전달 프로그램 옆에 하나를 더 시작한다. P1-T7의 `a dead relay restarts once and a live or sleeping one does not`
5. **함께 준비한 검사가 같은 지적을 닫는 경우**: 두 번째 통과가 기록되지 않아 짝이 멈춘다. P1-T3의 `two passing checks prepared together both close the same finding`

## plan 2·3이 쓰는 계약

| 계약 | 위치 | 뒤 plan이 채울 부분 |
|---|---|---|
| `PairRecord` version 1과 다섯 `kind` | `src/runtime/pair-store.mts` | 형식은 그대로 쓴다. `findings`, `questionScope`, `requests`, `staging`, `deferredFindings`, `gateSnapshot`은 plan 1에서 검증만 하고 쓰지 않는다. `references`와 `questionScope`의 안쪽 형식은 P3-T1이 검증을 더한다. |
| `decidePairTurn`의 `kind` 분기 | `src/runtime/pair-relay.mts` | plan 2: `final-test-fix`, `review-fix`. plan 3: `draft-questions`, `review-observation`. 그 전에는 `kind_unsupported`를 던진다. |
| `messageProblems` | 같은 파일 | plan 2: Reviewer의 `verdict`. plan 3: `question`, `answer`, `submitted` |
| `RelayPorts` | 같은 파일 | 같은 가짜 port로 새 짝을 테스트한다. |
| `openPair`의 `kind_unsupported`, `record_mode_unsupported` | `src/runtime/pair-service.mts` | 지원하는 plan에서 해당 거부만 없앤다. |
| `sendPairMessage`, `waitPairTurn` | 같은 파일 | `next: 'answer'`, `diffPath`, 질문의 남은 횟수 |
| `runCooperativeCommand({delegation})` | `src/runtime/cooperative.mts` | plan 2의 최종 검사와 review가 같은 인자를 쓴다. 허용 범위에 review가 이미 들어 있다. |
| `contentFingerprint(rows, root)`, `changes.content.tasks` | `src/runtime/verification.mts` | plan 2가 `changes.content.final`을 더한다. |
| `finalTesterCheckOf({pairs})`, `prepareRoleDispatch`·`runBridgeDispatch`·`resumeRoleDispatch`의 `pairId` | `src/runtime/role-routing.mts`, `src/runtime/role-bridge.mts` | plan 2가 `allowedFinalScopesOf`, `finalTesterRequestHolds`, `finalTesterResumeHolds`, `correctionLoopOf`에 `pairs`를 더한다. |
| `pairSlotHolds` | `src/runtime/pair-store.mts` | plan 3이 질문 짝의 자리를 더한다. |
| `common.pair-collaboration`, 두 도구 이름 | `lib/prompts/agent-fragments.json`, `claude/agents/` | plan 2: Reviewer. plan 3: Scouter, Architect, Planner |
| `pair-collaboration-common.md`의 네 anchor | `shared/skill/references/` | 새 짝의 절을 더한다. |

## spec 요구와 작업 대응

| spec | 작업 | 이 plan의 범위 |
|---|---|---|
| 4.2, 4.3, 4.13 | P1-T2 | 전부 |
| 4.4 | P1-T6, P1-T7 | `work_done`, `verdict`, `hold`, `escalate` |
| 4.5 | P1-T6, P1-T7, P1-T14 | 질문 짝의 시간 규칙은 plan 3 |
| 4.6 | P1-T6 | ①과 공통 규칙 |
| 4.7 | P1-T7, P1-T8, P1-T14 | `diffPath`는 plan 2 |
| 4.8 | P1-T3, P1-T6, P1-T13 | 작업 단위. 최종 staging은 plan 2, `pair-only`는 plan 2·3 |
| 4.9 | P1-T2, P1-T4 | ①의 Reviewer gate, 중복, 겹침, 정리, 교체, 자리 |
| 4.10 | P1-T8, P1-T9, P1-T4 | 전부 |
| 4.11 | P1-T5, P1-T11 | Implementer, Tester. 나머지 역할은 plan 2·3 |
| 4.12 | P1-T7, P1-T10 | Standalone은 plan 3 |
| 4.14 | P1-T11 | ①의 문구 |
| 5.7 | P1-T3, P1-T10 | `stagingConnection`은 plan 2 |
| 6.2 | P1-T1 | 전부 |

| AC | 작업 | 이 plan에서 확인하는 정도 |
|---|---|---|
| AC1 | P1-T6, P1-T7 | 가짜 CLI로 실패 → 수정 → 통과를 확인한다. 실제 판정은 plan 3 |
| AC2 | P1-T1 | 전제만 확인한다. 8회 실행은 재설치 뒤 plan 3 |
| AC3 | P1-T6, P1-T7 | ①만 |
| AC4 | P1-T3, P1-T6 | ①의 세 경우 전부 |
| AC5 | 없음 | plan 2 |
| AC6 | P1-T4 | dispatch, gate, 자리 전부. 수락은 기존 `runtime-acceptance`로 확인 |
| AC7 | P1-T6, P1-T7, P1-T14 | ①에서 생길 수 있는 장애 전부 |
| AC8 | P1-T9 | 전부(모의 명령). 실제 설치 결과는 재설치 뒤 plan 3 |
| AC9 | P1-T2, P1-T5, P1-T7, P1-T8 | 전부 |
| AC10 | P1-T3 | `delegation`, `contentFingerprint` |
| AC11 | P1-T10, P1-T11, P1-T12 | plan 1의 파일 전부 |

**재설치가 있어야 확인할 수 있는 것:** 설치된 profile의 새 도구, 실제 `arc-pair` 등록, 설치된 runtime에서의 짝 실행. plan 3의 AC1·AC2 실제 실행 단계로 넘긴다. 그 전에 재설치와 설정 변경의 승인을 따로 받는다.

## 최종 검증

**순서:** 모든 작업의 수락과 commit → 최종 Tester → 실패가 있으면 Implementer → 최종 Tester 재확인 → 최종 Reviewer 한 번. Reviewer가 시작된 뒤의 지적은 Implementer → Reviewer로 해결한다.

**합친 관련 테스트와 출처**

| 출처 | 테스트(`tests/node/`) |
|---|---|
| P1-T2, P1-T6, P1-T7 | `pair-store`, `pair-relay`, `pair-service`, `runtime-ts-contract`, `runtime-assets`, `manifest`, `mcp-tools`, `mcp-build`, `runtime-cli`, `runtime-api`, `runtime-handoff-record` |
| P1-T3, P1-T13 | `runtime-cooperative`, `runtime-verification`, `runtime-acceptance`, `runtime-assignment`, `runtime-evaluate`, `runtime-external`, `runtime-schema`, `runtime-store`, `runtime-legacy-plan-amend`, `runtime-target-preparation`, `runtime-version-transition`, Git integration 3개 |
| P1-T4 | `pair-gates`, `role-routing-*`, `role-bridge-*`, `role-dispatch-*`, `dispatch-lease-v2`, `native-host-service`, `runtime-core`, `install-mode-*`, `anchor-*`, `upgrade-reapply`, `management-operations` |
| P1-T5 | `role-bridge-args`, `bridge-args-golden`, `role-observe`, `role-supervisor-descendants`, `gemini-*`, `grok-*`, `host-gemini-grok`, `platform-registry` |
| P1-T8 | `mcp-pair-server`, `mcp-server-process`, `mcp-management`, `mcp-env`, `mcp-auth`, `mcp-activity`, `mcp-service`, `ui-skills` |
| P1-T9 | `mcp-pair-registration`, `mcp-registration`, `mcp-lifecycle`, `management-lock`, `tui-mcp`, `capability-surfaces`, `derive-install-plan` |
| P1-T12 | `runtime-versions`, `installed-layout-golden`, `plan`, `test-baselines`, `runtime-installed-entry`, `package`, `grok-install` |

Git integration 3개에는 `ARC_RUN_GIT_INTEGRATION=1`을 붙인다. `role-bridge-run`과 `role-routing-dispatch`는 따로 `--test-concurrency=1`로 실행한다.

**계약 테스트 전부:** `agent-fragments`, `anchor-flip`, `composite-instructions`, `cooperative-cli-examples`, `domain-guides`, `gemini-composite`, `global-config`, `instruction-language`, `instruction-layout`, `parallel-plan-contract`, `role-policy`, `rule-pins`, `skill-sources`, `superpowers`, `test-scope-contract`, `ui-skills-package`, `visual-companion`, PYTHON

**검사 스크립트 전부:** BUILD-CHECK, POLICY-CHECK, MANIFEST-CHECK, PINS, 두 기준값의 `--diff`, `node scripts/check-installer-parity.mjs`

**다시 확인할 수 있는 겹침**

| 파일 | 작업 | 다시 볼 테스트 |
|---|---|---|
| `src/runtime/pair-service.mts` | P1-T7, P1-T8, P1-T14 | `pair-service`, `mcp-pair-server` |
| `src/mcp/tools.mts` | P1-T2, P1-T6, P1-T7, P1-T8 | `mcp-tools`, `mcp-server-process` |
| `src/runtime/bootstrap.mts`, `lib/installer/runtime-assets.mjs` | P1-T2, P1-T6, P1-T7 | `runtime-assets`, `runtime-ts-contract` |
| `tests/node/pair-fixtures.mjs` | P1-T2, P1-T7 | `pair-*` 전부 |
| `tests/node/fixtures/rule-pins.json` | P1-T10, P1-T11 | `rule-pins` |

**trigger 임시 판단**

| 조건 | 판단 | 대체 검사와 이유 |
|---|---|---|
| 공용 모듈 변경 | 해당 | `role-routing`, `role-bridge`, `cooperative`, `verification`을 직접 import하는 테스트 전부. 짝이 없는 결과가 같은지 확인한다. |
| 여러 작업의 통합 | 해당 | `pair-service`의 실제 프로세스 테스트. 저장소부터 전달 프로그램까지 한 번에 지난다. |
| 의존성·설정 변경 | 해당 | `mcp-lifecycle`, `mcp-pair-registration`. 새 의존성은 없지만 client 설정을 쓴다. |
| 공개 interface 변경 | 해당 | `mcp-tools`, `mcp-pair-server`, `cooperative-cli-examples`. 새 도구와 문서 예시를 비교한다. |

**전체 회귀:** 이 plan은 실행을 정하지 않는다. Orchestrator가 최종 Tester를 배정하기 전에 실행 여부를 사용자에게 묻는다.

**최종 동작 확인:** 없음. 바뀐 화면이 없고, 실제 역할의 짝은 재설치와 새 session이 필요해 plan 3에서 확인한다. 프로세스 수준의 동작은 P1-T7과 P1-T8의 테스트가 실행한다.

**최종 Reviewer:** BASE부터의 전체 diff를 독립적으로 한 번 검토한다. 중점은 위임 범위, 두 번 실행될 가능성, token 노출, 사용자 설정 보존, 짝이 없을 때의 동일성이다.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P1-J1 | 짝의 자리는 필요한 수에서 구성원의 끝나지 않은 lease를 뺀 만큼 더 잡는다. 멈춘 짝도 같다. | 같은 dispatch를 두 번 세지 않고, 재개할 때 자리를 빼앗기지 않는다. |
| P1-J2 | `dispatchId`나 `agentId`가 있는 구성원만 중복으로 본다. | 나중에 켜는 native Tester의 준비까지 막지 않기 위해서다. |
| P1-J3 | 나머지 `kind`와 `pair-only`는 형식만 읽고 `pair_unavailable`로 거부한다. | 아직 없는 기능이 열리지 않게 한다. |
| P1-J4 | Reviewer gate의 `active`에 짝을 `{pairId, kind, state}`로 넣는다. | dispatch 항목과 구분된다. |
| P1-J5 | bridge 자식의 도구 호출은 `pair_token_invalid`로 답한다. | spec의 오류 목록에 별도 코드가 없고 짝의 존재를 알리지 않는다. |
| P1-J6 | 비밀값 검사는 `body`에만 한다. | 입력의 `token` 키 때문에 정상 요청이 거부되는 것을 막는다. |
| P1-J7 | 읽을 수 없는 짝은 끝난 것으로 보고 자리와 교체를 막지 않는다. | spec의 `failed/record_corrupt`와 같고, 손상된 파일 하나가 모든 작업을 막지 않는다. |
| P1-J8 | 요청의 처리 확인은 `control/<requestId>.result.json`으로 한다. | `relay_busy`의 10초 확인에 쓸 자리가 필요하고 `pair.json`의 쓰기 권리를 지킨다. |
| P1-J9 | 세대 파일은 전달 프로그램 자신이 만든다. | 시작한 쪽이 아니라 실제로 쓰는 프로세스의 신원이 남는다. |
| P1-J10 | bridge 시간 초과는 lease의 시간으로 판단한다. | supervisor의 이유 문구에 의존하지 않는다. |
| P1-J11 | 남은 필수 검사를 두 번째에도 실행하지 않으면 `escalated/execution_failed`다. | spec은 한 번 더 맡기는 것까지만 정했고, 통과로 볼 수 없다. |
| P1-J12 | HEAD가 바뀌면 `record_held`로 멈추고 재개할 때 새 HEAD를 저장한다. | 이전 결과가 어긋난 채 기록되지 않고, 멈춘 동안의 commit은 허용한다. |
| P1-J13 | 도구와 짝 조각은 Implementer와 Tester에게만 준다. | 다른 역할의 짝은 아직 없다. |
| P1-J14 | 이미 같은 지문에서 닫힌 finding은 두 번째 통과 검사에서 건너뛴다. | 함께 준비한 검사를 모두 기록할 수 있다. |
| P1-J15 | 질문 짝의 자리와 최종 내용 지문은 만들지 않는다. | 쓰는 곳이 없는 코드를 미리 두지 않는다. |
| P1-J16 | `MANIFEST.sha256`은 다른 작업의 미완성 파일이 없을 때만 갱신한다. | 필수 테스트를 실제 package로 실행하면서 다른 작업의 내용이 commit에 섞이지 않는다. |

## 실행 규칙

- 작업 하나가 commit 하나다. P1-T1은 commit이 없다.
- 작업마다 새 Implementer와 새 task Tester를 쓴다. Reviewer는 작업별 검사에 넣지 않는다.
- 이 plan을 실행하는 동안에는 기존 방식으로 역할을 부른다. 새 짝 기능은 재설치 전까지 쓸 수 없다.
- 새 제품 결정, spec과의 충돌, 표에 없는 파일의 변경이 필요하면 멈추고 Orchestrator에게 보고한다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| 1 | 2026-12-29 | contract | 전체 | 처음 승인본(spec version 6 기준) |
| 2 | 2026-12-29 | contract | P1-T7, P1-T8, P1-T9, P1-T12, P1-T13 | token 재발급 처리와 비밀값 확인 공유(P1-T7), 수락 규칙 작업 추가(P1-T13), 제거 때 남긴 짝 기록의 경로 안내와 실제 `claude mcp get` 출력(P1-T9), 이에 따른 순서(P1-T8, P1-T12) |
| 3 | 2026-12-29 | contract | P1-T7 | 도구 수를 고정한 `mcp-management.test.mjs` 추가, 활성 설정이 없을 때의 거부(Standalone은 P3-T3), 세대를 얻은 뒤의 시작 실패 처리, 범위 밖 변경의 계산 기준 |
| 4 | 2026-12-29 | contract | P1-T8 | P1-T7이 남긴 플랫폼 목록의 중복을 `platform-registry` 테스트가 찾음. 상수 하나로 모으고 그 줄만 예외로 두며, 관련 테스트 셋을 필수 명령에 더함 |
| 5 | 2026-12-29 | contract | P1-T9, P1-T10, P1-T11, P1-T12, P1-T14 | 껐다 켤 때 사용자의 권한 선택 유지와 manifest를 맞춘 전체 설치 테스트(P1-T9), 빠졌던 Python 계약 테스트(P1-T10), 설계와 다른 대기·재시작과 검사 목록(P1-T14 추가), 이에 따른 순서 |
| 6 | 2026-12-29 | contract | P1-T14 | `requestedChecks` export와 감시 token의 새 동작 때문에 바뀌는 고정 값 두 파일(`runtime-exports.json`, `pair-relay.test.mjs`)을 파일 목록에 더함 |
| 7 | 2026-12-29 | contract | P1-T14 | 같은 내용을 다시 보낸 전송도 재시작하고, 전달 프로그램이 시작된 적 없는 짝은 `pair-status`가 시작하지 않음. 첫 bridge 시작이 30초를 넘는 동안 상태를 읽으면 `pair-open`이 실패하는 경합을 Tester가 재현함 |
| 8 | 2026-12-30 | contract | P1-T11 | Claude 역할 파일의 해석기 두 곳이 새 도구 이름을 거부해 파일 목록에 더함. 이전 설치본의 모델 변경이 거부되지 않게 이전 목록도 받음. 역할 profile과 짝 문서가 부딪치는 두 규칙(추가로 찾은 테스트, 막혔을 때의 보고)을 정함. manifest를 맞춘 상태로 설치 테스트를 실행함 |
