# 짝 협업 토큰 절약과 arc watch 짝 표시 설계

- 상태: version 6. version 1(SHA-256 `c495dd95bda840254c0bbeb6615038ec0f7bc6ca94570f4f333bcfd81c666590`)과 version 2(SHA-256 `c2464b327890e1053a2e24978198b51c6b312f3df9a8f1b1c064036b7f3955b7`)는 2026-12-31에 사용자가 승인했다. version 3(SHA-256 `93c9a9e52b7eb59800b5745b7a5ff227a1cd0ad421b7e94f546ba2f253b1ecfe`), version 4(SHA-256 `b8cc36318821cebe1faf72e98910eb061e58140105498ec2a2d748a4d2ad962b`), version 5(SHA-256 `57f01bca2c883af0f61a1ccebcc1b553e264e3185a48390b0a5fd1535868a261`)의 변경도 같은 날 사용자가 승인했다. version 6의 변경은 2027-01-01에 사용자가 정했다. 바뀐 부분은 "version 2의 변경"부터 "version 6의 변경"까지에 있다
- 기준: `feat/direct-role-collaboration` @ `aa393c0ded4dac91bd7f6a38d74e5c3a0ac4dfb7`
- 대상: `shared/skill`, `claude/skill`, `codex/skill`, `src/mcp`, `src/runtime`, `lib/watch`, `lib/prompts`, 관련 테스트와 운영 문서
- 수준: Architectural(A2). 문서는 이 spec 하나와 plan 세 개
- 위험: 높음(역할 계약, 상태 기록, gate, 비밀값 표시). 최종 Reviewer를 둔다.

용어

- **짝**: ARC가 두 역할 이상을 이어 주는 협업 단위(`pairId`). **기존 방식**: 짝 없이 Orchestrator가 결과를 옮기는 방식.
- **호출**: Orchestrator 모델이 한 번 응답하는 일. 도구 여러 개를 한 응답에 함께 부르면 호출 한 번이다.
- **가중 사용량**: 입력×1 + cache 쓰기×1.25 + cache 읽기×0.1 + 출력×5. Codex 값은 같은 host 안에서 비교할 때만 쓴다.
- **공용 문서**: `shared/skill/references/*-common.md`. **platform 문서**: `claude/skill/references`, `codex/skill/references`의 같은 이름 문서.
- **fix 짝**: `task-fix`, `final-test-fix`, `review-fix`. **질문 짝**: `draft-questions`, `review-observation`.
- **routing revision**: 역할 배치 설정의 버전(문자열). **기록 revision**: cooperative 기록의 번호(정수). 이름이 같은 입력 `expectedRevision`에 도구마다 다른 값이 들어간다.

## 1. 배경과 목표

짝은 역할끼리 직접 대화해 Orchestrator의 중계를 줄인다. 그러나 이전 측정에서 native끼리의 짝은 기존 방식보다 2~6%만 적었다(3.3절). 비용의 큰 부분은 Orchestrator가 읽는 공용 문서와 Orchestrator의 호출 횟수다. 호출 횟수는 짝이 아닌 흐름에도 똑같이 영향을 준다.

**목표**

1. native, bridge, 섞은 조합, Standalone 어디서든 짝의 전체 사용량이 같은 버전의 기존 방식보다 적다.
2. 짝뿐 아니라 모든 ARC 흐름에서 Orchestrator의 호출이 줄어든다.
3. `arc watch`가 짝의 대화를 보여 주고 `arc-pair-message` 블록은 보여 주지 않는다.

**하지 않는 일**

- `previousPairId` 없이 다시 연 질문 짝(Q2). 보류한다.
- 외부 Git 프로그램이 만든 변경의 판정, descriptor 환경 변수 문제. 별도 작업이다.
- 역할 profile에 되풀이되는 규칙의 삭제(C1, C3)
- `arc watch`의 새 옵션
- 짝, dispatch, cooperative 기록의 저장 형식 변경
- 수락 조건, 검사 등록 규칙, 역할 권한의 변경
- `planning-common.md`와 `verification-common.md`를 나누는 일

## 2. 성공 기준

| ID | 기준 | 확인 방법 |
|---|---|---|
| S1 | 나눈 공용 문서에 기준 commit의 모든 글 묶음이 정확히 한 번씩 있고, 더한 글은 5.1절에서 허용한 줄뿐이다 | 기준 commit과 묶음 단위로 비교하는 일회성 스크립트. 빠짐 0, 중복 0, 허용 밖 추가 0 |
| S2 | 기준 anchor가 전체 공용 문서에 정확히 한 번씩 있고(`instruction-and-input-provenance`만 기준 commit과 같이 `coordination`, `handoff-prep`, `planning` 공용 문서에 하나씩 모두 세 번), 옮기는 commit에서 규칙 pin은 최대 3개의 주소만 바뀐다 | `tests/node/rule-pins.test.mjs`, anchor 확인 |
| S3 | 나눈 파일마다 읽는 조건이 `SKILL.md` 표, 파일 첫 줄, platform 문서의 link 앞에 있고 서로 같다 | 관련 문서 테스트와 `test_harness_contract.py` |
| S4 | `arc_batch`가 5.2절의 입력, 출력, 멈춤, 금지 규칙을 지킨다 | `tests/node/mcp-tools.test.mjs`의 새 항목 |
| S5 | `prepare`가 있는 native `on-demand` 구성원을 relay가 준비하고 `start_member`에 `dispatchId`를 싣는다 | 짝 runtime 테스트 |
| S6 | bridge 구성원의 첫 차례에만 필요한 규칙 글이 붙고, token을 쓰는 절차는 들어가지 않는다 | 짝 runtime 테스트 |
| S7 | Codex host의 fix 짝에서 native 역할이 보낸 뒤 차례를 마치고, 다음 차례에 깨워져 같은 문맥으로 이어 간다 | 짝 runtime 테스트와 중간 확인 C-1 |
| S8 | 차례가 열리기 5분 전 안에 기다림을 시작한 역할은 `native_absent`가 되지 않는다 | 짝 runtime 테스트 |
| S9 | 잘못된 형식의 `agentId`와 필요한데 빠진 `dispatchId`를 저장하기 전에 거부한다 | 짝 runtime 테스트 |
| S10 | linked worktree에서 Claude bridge Reviewer가 diff를 읽고, 다른 역할의 실행 인자는 바뀌지 않는다 | 실행 인자 테스트와 확인 C-3 |
| S11 | `arc watch`가 5.8절의 화면, 색, JSON 필드대로 짝을 보여 준다 | `tests/node/watch-pair.test.mjs`와 기존 watch 테스트의 새 항목 |
| S12 | `arc-pair-message` 블록이 어떤 출력(기본, verbose, JSON)에도 나오지 않고 짝 token은 가려진다 | watch 테스트. 실제 token 형태의 가짜 값으로 확인 |
| S13 | `arc_batch` 호출의 단계 이름이 `arc watch`에 보인다 | watch 정규화 테스트 |
| S14 | 기준값이 있는 모든 흐름에서 Orchestrator의 호출과 가중 사용량이 이전보다 적다 | 9절의 측정과 판정 규칙 |
| S15 | 짝의 역할 포함 전체 사용량이 같은 새 버전의 기존 방식보다 적다 | 9절의 측정과 판정 규칙 |
| S16 | 과제의 결과와 규칙이 이전과 같다 | 9.5절의 품질 확인 |

## 3. 확인된 사실

### 3.1 코드

| ID | 사실 | 근거 |
|---|---|---|
| E1 | MCP 도구는 `TOOLS` 20개에 `arc_status_batch`를 따로 더한다. 테스트 두 곳이 `TOOLS.length + MANAGEMENT_TOOLS.length + 1`을 확인한다 | `src/mcp/tools.mts:94-136,731`, `src/mcp/server.mts:230-239`, `tests/node/mcp-auth.test.mjs:75`, `tests/node/mcp-management.test.mjs:397` |
| E2 | 도구 응답의 `exitCode`는 `deny` 2, `hold` 3, 그 밖은 0이고, 예외는 1이다 | `src/runtime/command.mts:25-27,34-38,113-116` |
| E3 | cooperative 결과에는 항상 `decision`과 기록 `revision`이 있다 | `src/runtime/bootstrap.mts:18-20`, `src/runtime/cooperative.mts:67` |
| E4 | 같은 `requestId`를 같은 내용으로 다시 보내면 `cooperative.replay`로 hold, 다른 내용이면 오류다 | `src/runtime/cooperative.mts:115-116` |
| E5 | `prepare-dispatch`의 `expectedRevision`은 routing revision이다 | `src/runtime/command.mts:160,186`, `src/mcp/tools.mts:186-261` |
| E6 | native dispatch는 `reserved`에서만 `started`, `running`에서만 `completed`를 받는다. `failed`를 기록하면 결과가 `hold`다. 짝이 소유한 dispatch의 `completed`는 `pair_owns_dispatch`로 멈춘다 | `src/runtime/role-bridge.mts:35,50,255-261,294-296` |
| E7 | 시작하지 않은 dispatch는 24시간이 지나야 자동 취소된다 | `src/runtime/role-dispatch-policy.mts:71`, `src/runtime/role-routing.mts:844` |
| E8 | 예약만 된 Reviewer가 있으면 최종 Tester의 재개가 멈춘다 | `src/runtime/role-routing.mts:541-545` |
| E9 | `prepare-dispatch`의 응답에는 brief에 옮겨야 하는 조건이 들어올 수 있다(`toolAccess.conditions`, `toolAccessDefault`, `toolAccessSuggestion`, `uiSkills`) | `src/runtime/role-routing.mts:738,765-781,818,992`, `shared/skill/references/coordination-common.md:365,368,370` |
| E10 | relay는 bridge 구성원만 직접 준비하고, native는 lease의 `nativeAgentId`를 읽거나 `start_member`를 올린다 | `src/runtime/pair-relay.mts:1044-1074` |
| E11 | 짝 기록의 `members[].prepare`는 아무 객체나 받고, `attention`도 `null`이거나 객체면 된다 | `src/runtime/pair-service.mts:159-165`, `src/runtime/pair-store.mts:112-119,198` |
| E12 | 깨우기가 필요한 역할은 `start: "resume"` 구성원과 질문 짝의 답하는 역할뿐이다 | `src/runtime/pair-relay.mts:1021-1023` |
| E13 | relay의 준비는 같은 `requestId`의 예약을 다시 찾아 쓰므로 되풀이해도 dispatch가 늘지 않는다 | `src/runtime/pair-relay.mts:683-696` |
| E14 | bridge의 첫 차례 brief는 구성원 brief 뒤에 차례 안내를 붙인 글이다. 첫 차례나 합류할 때만 구성원 brief를 넣는다 | `src/runtime/pair-relay.mts:1840-1856`, `src/runtime/pair-service.mts:453` |
| E15 | `native_absent`는 차례 시작과 `attached` 중 늦은 때부터 5분을 보고, 그 전의 접촉은 세지 않는다 | `src/runtime/pair-relay.mts:1456-1464`, `src/runtime/role-dispatch-policy.mts:99` |
| E16 | `attach`는 `agentId`와 `dispatchId`가 비지 않은 글인지만 확인하고 `agentId`만 와도 받는다 | `src/runtime/pair-service.mts:57,145-148`, `src/runtime/pair-relay.mts:1347-1350` |
| E17 | Reviewer에게 줄 diff는 `<gitCommonDir>/arc/review/<pairId>-<seq>.diff`다. Claude bridge의 실행 인자에는 작업 폴더 밖을 여는 옵션이 없다. Windows 쓰기 역할만 `--add-dir`와 읽기 허용, 쓰기 금지 규칙을 함께 쓴다 | `src/runtime/pair-relay.mts:207-209,729-735`, `src/runtime/role-bridge-args.mts:296-305,330-343` |
| E18 | 실행 인자는 lease, 설정, 대상 폴더만으로 만들고 그 digest를 lease에 저장한다 | `src/runtime/role-supervisor.mts:715-769`, `src/runtime/role-bridge.mts:416,438` |
| E19 | `pair-status`의 `waitMs`는 최대 570,000이다. MCP의 긴 기다림은 host별 한도로 따로 막는다(Claude 49초, Codex 162초) | `src/runtime/pair-service.mts:133`, `src/mcp/tools.mts:87-88,735-739` |
| E20 | runtime은 설치된 참조 문서를 `<host home>/skills/arc/references`에서 읽는 선례가 있다 | `src/runtime/ui-skills.mts:101-113` |
| E21 | watch의 비밀값 가리기는 특정 key 뒤의 값만 가린다. 배열, 백틱, 본문 속 token은 가리지 못한다 | `lib/watch/policy.mjs:3-17`. 가짜 값으로 Orchestrator가 확인 |
| E22 | watch의 도구 줄은 정해진 입력 몇 개만 보여 주므로 묶은 호출은 이름만 보인다 | `lib/watch/normalize-claude.mjs:9-30,334-335`, `lib/watch/normalize-codex.mjs:213-219` |
| E23 | 짝 메시지 파일에는 `seq`, `from`, `to`(없을 수 있음), `kind`, `body`, `createdAt`이 있다 | `src/runtime/pair-store.mts:28-32,349-357` |
| E24 | 모든 역할 profile의 짝 문장은 `common.pair-collaboration` 조각 하나에서 나온다 | `lib/prompts/agent-fragments.json:13-14` |

### 3.2 문서

공용 문서는 Orchestrator가 작업마다 여러 개를 통째로 읽는다. 이전 측정에서 읽은 글자 수는 R7 231,167, R3 257,297, R5 217,631, R13 157,170이다.

### 3.3 기준값

| 기록 | 흐름 | Orchestrator 호출 | Orchestrator 가중 사용량 |
|---|---|---:|---:|
| M1 | Claude host, 기존 방식, native 둘. 사고 포함 | 43 | 1,024k |
| R1 | Claude host, 짝, native 둘 | 30 | 873k |
| M2 | Claude host, 기존 방식, bridge 둘. 사고 포함 | 36 | 1,078,975 |
| R7 | Claude host, 짝, bridge 둘 | 22 | 777,205 |
| R3 | Claude host, 짝, Implementer native와 Tester bridge | 23 | 760,034 |
| R5 | Claude host, 짝, Implementer bridge와 Tester native | 31 | 965,506 |
| R13 | Claude Standalone, 짝 | 22 | 513,641 |
| R9 | 최종 단계 흐름 | 99 | 3,234,504 |
| R11c | 질문 짝 흐름 | 26 | 722,175 |
| M3 | Codex host, 기존 방식, native 둘 | 68 | 738,942 |
| R8 | Codex host, 짝, native 둘. 멈춤과 재개 한 번 | 56 | 553,350 |
| R2c | Codex host, 짝, bridge 둘 | 44 | 507,168 |
| R4 | Codex host, 짝, Implementer bridge와 Tester native | 47 | 486,886 |
| R6 | Codex host, 짝, Implementer native와 Tester bridge | 47 | 515,353 |

M1과 R1은 다른 PC와 이전 build에서 쟀다. M1에는 기록 실수 두 번과 기다림이, M2에는 멈춤과 재개 한 번이 들어 있다. R9와 R11c가 읽은 문서는 각각 604,116자와 452,551자다.

역할까지 더한 값은 R1 1,048k 대 M1 1,120k(-6.4%), R8 856k 대 M3 873k(-2.0%), R7 922k 대 M2 1,230k(-25%)다. R8의 Codex 역할은 기다리는 호출에만 약 116k(cache 읽기 1,158,001)를 썼다.

## 4. 접근

| 안 | 내용 | 판단 |
|---|---|---|
| 1 | 문서만 나눈다 | 줄어드는 양이 4~9%(추정)이고 호출 횟수가 그대로다 |
| 2 | 호출만 합친다 | 문서를 읽는 비용이 남는다 |
| **3** | 문서를 나누고, 호출을 합치고, ARC가 되풀이되는 준비를 맡는다 | **채택.** 사용자가 승인했다. 두 비용을 함께 줄인다 |

## 5. 설계

### 5.1 공용 문서 나누기

세 공용 문서를 18개 파일로 나누고, `cooperative-cli.md`에서 plan 개정 절 하나를 따로 뗀다. 글의 뜻은 이 단계에서 바꾸지 않는다. 크기는 천 글자 단위의 추정이다.

| 파일(`shared/skill/references/`) | 들어가는 절(기준 commit의 제목) | 크기 | 읽는 때 |
|---|---|---:|---|
| `pair-collaboration-common.md` | 머리글, Pair roles, Pair messages, Support and fallback | 15.0 | 짝을 쓰는 모든 때 |
| `pair-procedure-common.md` | Orchestrator procedure 중 Opening a pair, While the pair is open의 앞부분(553-563행)과 606행, Commits while a pair is open, Ending and acceptance | 11.3 | Orchestrator가 짝을 열기 전 |
| `pair-trouble-common.md` | While the pair is open의 564-605행 | 6.9 | 멈춤, `attention`, relay 중단, `relay_busy`, 메시지 없이 끝난 native 역할, 취소 |
| `pair-final-stage-common.md` | Final-stage pairs | 8.0 | `final-test-fix`, `review-fix` 짝 |
| `pair-without-plan-common.md` | Pairs without a plan | 2.3 | plan 없는 작업의 짝 |
| `pair-questions-common.md` | Question pairs(Following question pair 포함) | 10.7 | 질문 짝. 관찰 짝도 먼저 읽는다 |
| `pair-observation-common.md` | Observation pairs | 7.0 | `review-observation` 짝 |
| `pair-standalone-common.md` | Standalone pairs | 4.8 | Standalone의 짝 |
| `coordination-common.md` | 머리글, Ownership, Execution mode, Instruction and execution adapter, Local Superpowers references, Context discipline 두 절, Drafting dispatch efficiency, Models, Provenance, Runtime invocation path, UI skills without Mixed routing | 26.6 | 첫 역할 배정 전 |
| `coordination-dispatch-common.md` | Composite Platform Role Dispatch, Host rules(Gemini와 Grok 문단 제외), Shared host rules, Shared dispatch rules | 22.9 | Mixed routing |
| `coordination-bridge-common.md` | Bridge target rules(Gemini와 Grok 문단 제외, All platforms 포함), Bridge commit window | 6.6 | bridge 역할이 하나라도 있을 때 |
| `coordination-bridge-access-common.md` | Bridge tool access | 10.8 | bridge Implementer나 Tester를 준비하기 전 |
| `coordination-other-platforms-common.md` | Host rules와 Bridge target rules의 Gemini, Grok 문단 | 2.9 | host나 역할의 platform이 Gemini 또는 Grok일 때 |
| `coordination-management-common.md` | Management and observation tools | 4.6 | 관리 도구를 쓰기 전 |
| `handoff-common.md` | Instruction sources, Checkout approval, Implementer handoff gate, Handoff evidence, Task readiness, Choice lifetime, Authorization continuity, Implementer TDD and constraints, Instruction fingerprint, Evidence refresh, Composite bridge results and briefs. 1-3행의 머리글도 여기에 둔다 | 17.3 | Implementer의 첫 시작과 재시작 전, Orchestrator의 첫 직접 수정 전 |
| `handoff-direct-common.md` | Orchestrator direct path for small tasks, Fast gate, Task envelope | 6.3 | 직접 수정, Small, plan 생략을 판단하기 전 |
| `handoff-records-common.md` | Cooperative CLI verification handoff, Initial Implementer assignment 중 173-195행과 212행 | 10.1 | cooperative 기록을 쓰는 plan 작업 |
| `handoff-revision-common.md` | Initial Implementer assignment 중 197-210행 | 3.5 | 승인된 plan의 개정, 배정의 종료나 폐기, version-transition |
| `cooperative-cli-revision.md` | `cooperative-cli.md`의 `Revise an approved plan`(272-438행) | 5.9 | 위와 같은 때 |

**더할 수 있는 글.** S1의 비교는 아래만 추가로 인정한다.

1. 각 파일의 제목과 첫 줄 `Read when: <조건>.`
2. 나뉜 절의 원래 자리에 두는 한 줄 `For Gemini and Grok, see [other platforms](coordination-other-platforms-common.md).`처럼 주소만 알리는 문장. 옮긴 글의 "above", "below"가 다른 파일을 가리키게 되는 곳과 `cooperative-cli-revision.md`에도 주소 문장을 하나씩, 모두 세 개까지 둔다
3. 나뉜 뒤 새로 필요한 제목. 기준 anchor는 원래 글이 있는 파일로 함께 옮기고, 두 파일에 두지 않는다. `instruction-and-input-provenance`는 기준 commit에서 이미 세 문서에 하나씩 있으므로 그대로 둔다.

**읽는 조건을 두는 곳.** 세 곳의 조건은 같은 글을 쓴다.

1. `claude/skill/SKILL.md`와 `codex/skill/SKILL.md`의 `Mandatory task references` 표. `coordination`, `handoff`, `pair-collaboration` 행에 파일과 조건을 적는다.
2. 각 파일의 첫 줄
3. platform 문서의 link 줄 바로 위. 지금 link 줄은 "applies here exactly as if written in place"라고 하므로, 조건이 없으면 모든 파일을 읽게 된다. link 줄의 글은 그대로 두고 주소만 바꾸며, 조건이 있는 절에는 그 위에 `Read when: <조건>. Otherwise skip to the next heading.`을 더한다. 건너뛰는 범위는 바로 다음 제목까지이고, 하위 제목은 자기 조건을 따른다.

조건은 kind, route, platform, mode처럼 확인할 수 있는 사실만 쓴다. 해당하는지 분명하지 않으면 읽는다. 필요한 파일은 한 응답에서 함께 읽는다.

**주소를 바꾸는 link.** 아래가 전부다. `coordination-runtime-invocation-path`, `coordination-context-discipline-and-handoffs`, `coordination-planner-dispatch-efficiency`, `pair-roles`, `pair-messages`는 원래 파일에 남아 주소가 그대로다.

| 위치 | 새 파일 |
|---|---|
| `commit-common.md:45,51` | `coordination-bridge-common.md` |
| `verification-common.md:27,125` | `coordination-bridge-access-common.md` |
| `verification-common.md:17` | `pair-final-stage-common.md` |
| `verification-common.md:72` | `pair-observation-common.md` |
| `verification-common.md:140` | `pair-without-plan-common.md` |
| `planning-common.md:46` | `pair-questions-common.md` |
| `coordination-common.md:30` | `pair-standalone-common.md` |
| 옮긴 짝 문서 안의 `#...` link | 절이 옮겨 간 파일 |
| platform 문서 `coordination.md`, `handoff.md`(네 platform)와 `pair-collaboration.md`(claude, codex)의 link 줄 | 절이 옮겨 간 파일 |

`cooperative-cli.md:3`과 `handoff-common.md:176`은 바꾸지 않는다. `coordination-common.md`에는 `## Composite Platform Role Dispatch` 제목과 주소 문장을 남긴다. 규칙 pin `RP-074`가 이 주소를 고정하기 때문이다.

규칙 pin은 `bridge-commit-window` 1개와 `coordination-bridge-tool-access` 2개의 주소만 바뀐다. 나머지는 그대로다. 규칙 pin은 짝 문서를 확인하지 않으므로(`tests/node/rule-pins.test.mjs:16-21,37`) 짝 문서는 S1의 비교가 유일한 증거다.

**예상 효과(추정).** 읽는 글자 수는 R7 231.2천에서 179.8~186.2천, R3 257.3천에서 205.8~212.2천, R5 217.6천에서 166.2~172.6천, R13 157.2천에서 123~147천으로 줄어든다.

### 5.2 `arc_batch`

이미 정한 ARC 호출 여러 개를 순서대로 실행하는 MCP 도구다. 이름은 `arc_batch`로 정한다. `arc_status_batch`처럼 `TOOLS` 밖에 따로 두고, 단계마다 기존 도구와 같은 경로로 실행한다. 새 기록이나 파일은 만들지 않는다.

**입력**

```json
{
  "platform": "claude",
  "cwd": "/workspace/example",
  "workflow": "example",
  "steps": [
    {"tool": "arc_record", "input": {"requestId": "register-t1", "expectedRevision": 4, "actor": {"id": "operator", "role": "orchestrator"}, "evidence": {}}},
    {"tool": "arc_prepare", "input": {"requestId": "assign-t1", "expectedRevision": "$revision", "actor": {"id": "operator", "role": "orchestrator"}, "operation": "assign-agent", "taskId": "T1", "arguments": {}}},
    {"tool": "arc_handoff_record_write", "slug": "example", "input": {"content": "..."}}
  ]
}
```

(`evidence`, `arguments`, `content`는 줄여 적었다.)

| 필드 | 규칙 |
|---|---|
| `platform`, `cwd`, `workflow` | 필수. 모든 단계에 같은 값을 쓴다. `arc_handoff_record_write`에는 `workflow`를 넘기지 않는다 |
| `steps` | 필수. 1~10개. 번호는 0부터 센다 |
| `steps[i].tool` | 아래 허용 목록의 전체 이름 |
| `steps[i].input` | 필수 객체. 그 도구를 하나씩 부를 때와 같은 내용 |
| `steps[i].slug` | `arc_handoff_record_write`에서만 필수. 다른 단계에서는 거부 |
| `steps[i].view` | `arc_record`, `arc_prepare`, `arc_result`, `arc_reconcile`에서만 `summary` 또는 `full`. 없으면 그 도구의 기본값 |

허용 도구: `arc_handoff_record_write`, `arc_init`, `arc_record`, `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_prepare_dispatch`, `arc_run_dispatch`, `arc_resume`, `arc_observe`, `arc_pair_open`.

**이어받는 값.** 아래 두 표기만 있다. 정한 위치 밖에서는 특별한 뜻이 없고, 그 글자가 그대로 넘어가지 않도록 거부한다.

| 표기 | 쓸 수 있는 곳 | 값 |
|---|---|---|
| `"$revision"` | `arc_record`, `arc_prepare`, `arc_result`, `arc_reconcile`의 `input.expectedRevision` | 같은 묶음에서 바로 전에 실행한 cooperative 단계(`arc_init` 포함)의 `result.revision`. 그런 단계가 앞에 없으면 거부 |
| `"$dispatchId:<번호>"` | `arc_run_dispatch`, `arc_resume`, `arc_observe`의 `input.dispatchId`, `arc_pair_open`의 `input.members[j].dispatchId`, `arc_result`의 `input.result.data.agentId` | 그 번호의 `arc_prepare_dispatch`가 돌려준 `dispatchId`. 번호는 자기보다 앞이어야 한다 |

`arc_prepare_dispatch`의 `expectedRevision`은 routing revision이므로 `"$revision"`을 쓰면 거부한다(E5).

**실행 전 확인.** 하나라도 어기면 아무 단계도 실행하지 않고 기존 `invalid_request` 형식으로 거부한다. `invalidFields[].field`는 `steps[1].input.expectedRevision`처럼 적는다. 기존 `items[0].workflow`와 같은 방식이다.

1. 모르는 key, 개수 초과, 허용하지 않은 도구
2. 표기의 위치나 순서가 틀린 경우
3. 같은 묶음 안의 같은 `requestId`
4. `arc_observe`에 `event`가 없거나, `event`가 `started`, `completed`가 아니거나, `waitMs`가 있는 경우
5. `arc_prepare`의 `operation`이 `push`, `merge`, `deploy`, `publish`인 경우
6. `accept`가 첫 단계가 아니거나, 그 뒤에 `commit` 준비 말고 다른 단계가 있는 경우
7. `commit` 준비가 첫 단계도 아니고 `accept` 바로 뒤도 아니거나, 마지막 단계가 아닌 경우
8. `arc_pair_open`이 두 개 이상인 경우

각 `input`의 자세한 내용은 지금처럼 그 단계를 실행할 때 runtime이 확인한다.

**실행과 멈춤.** 한 단계가 서버 오류 없이 끝나고 `exitCode`가 0이며 `decision`이 `allow`일 때만 다음 단계를 실행한다. 그 밖에는 멈춘다. 앞 단계를 되돌리지 않고, 다시 시도하지 않는다. 아래 두 경우는 단계가 성공했어도 다음을 시작하지 않는다.

- `brief_input_required`: `arc_prepare_dispatch`의 응답에 비어 있지 않은 `toolAccess.conditions`, `toolAccessSuggestion`, `uiSkills`가 있거나 `toolAccessDefault.applied`가 `false`이고 그 이유가 `explicit_request`가 아니며, 뒤 단계가 그 `dispatchId`로 `arc_run_dispatch`나 `arc_pair_open`을 부르는 경우. 이 값은 brief에 적어야 하는데 brief는 이미 정해져 있기 때문이다(E9).
- `time_limit`: 다음 단계를 시작할 때 시작부터 지난 시간이 한도를 넘은 경우. 한도는 Codex 147초, 다른 platform 34초다. host의 긴 호출 한도(Codex 162초, Claude 49초)에서 한 단계가 끝날 시간 15초를 뺀 값이다. Gemini와 Grok은 측정값이 없어 짧은 쪽을 쓴다.

**출력**

```json
{
  "exitCode": 3,
  "result": {
    "decision": "hold",
    "steps": [
      {"index": 0, "tool": "arc_record", "exitCode": 0, "result": {}},
      {"index": 1, "tool": "arc_prepare", "exitCode": 3, "result": {}}
    ],
    "stopped": {"index": 1, "reason": "step_not_allowed", "uncertain": false},
    "notRun": [2]
  }
}
```

| 필드 | 규칙 |
|---|---|
| `exitCode` | 모두 성공이면 0. 멈추면 그 단계의 값. 서버 오류는 1, `time_limit`과 `brief_input_required`는 3 |
| `result.decision` | 모두 성공이면 `allow`, `exitCode`가 2면 `deny`, 그 밖은 `hold` |
| `result.steps` | 실행한 단계의 결과를 그 도구 하나를 부를 때와 같은 내용으로 담는다. 서버 오류면 `result` 대신 `serverError`. 짝 token도 지금처럼 이 응답에만 한 번 나온다. 뒤 단계가 멈춰도 앞 단계의 결과는 빼지 않는다 |
| `result.stopped` | 모두 성공이면 `null`. `reason`은 `step_not_allowed`, `server_error`, `time_limit`, `brief_input_required`. `time_limit`과 `brief_input_required`의 `index`는 시작하지 않은 첫 단계다 |
| `result.stopped.uncertain` | `serverError`이거나 `exitCode`가 1이면 `true`. 그 단계가 상태를 바꿨는지 알 수 없다는 뜻이다 |
| `result.notRun` | 시작하지 않은 단계의 번호 |

**다시 보내기.** 응답을 받지 못했거나 `uncertain`이면 묶음을 그대로 다시 보내지 않는다. `arc_status`, `arc_routing_status`, `arc_pair_status`로 상태를 확인한 뒤 남은 단계만 보낸다. 실수로 그대로 보내도 cooperative 단계는 replay hold로(E4), `arc_prepare_dispatch`는 `duplicate_dispatch`로, `arc_run_dispatch`와 `arc_observe`는 상태가 맞지 않아 멈춘다. `arc_handoff_record_write`는 같은 내용을 다시 쓸 뿐이다. `arc_resume`에는 이런 보호가 없으므로 확인 없이 다시 보내지 않는다.

**권한과 비밀값.** 단계마다 지금과 같은 bridge child 거부, workflow 확인, 승인 근거 확인을 거친다. `arc_batch`는 새 권한을 주지 않는다. 서버의 활동 기록에는 호출 한 번으로 남고, 입력과 token은 기록하지 않는다. 사용자가 client에서 개별 ARC 도구를 막아 두었다면 `arc_batch`도 따로 막아야 하므로 운영 문서에 적는다.

**쓰는 방법**

| 때 | 묶는 단계 |
|---|---|
| 배정 준비 | `arc_record`(작업 등록) → `arc_prepare`(assign-agent) → `arc_prepare_dispatch` |
| bridge 시작 | `arc_run_dispatch` → `arc_result`(배정 결과) → `arc_handoff_record_write` |
| 짝 열기 | `arc_pair_open` → `arc_result`(bridge Implementer의 배정 결과) → `arc_handoff_record_write` |
| 읽기 전용 bridge 역할 | `arc_prepare_dispatch` → `arc_run_dispatch` |
| 수락. 검사, diff 확인, 진행 기록과 staging을 끝낸 뒤에만 | `arc_prepare`(accept) → `arc_prepare`(commit) |
| commit 뒤 | `arc_reconcile` → 다음 작업의 `arc_record`나 `arc_prepare` → `arc_handoff_record_write` |

bridge Implementer와 Tester는 준비와 시작을 두 묶음으로 나누는 것을 기본으로 한다. 준비 결과의 도구 접근 조건을 brief에 적어야 하기 때문이다.

### 5.3 규칙 문장의 변경

이 절의 변경은 뜻이 바뀌는 변경이다. 5.1절의 옮기기와 다른 commit에 담는다. 바뀌는 규칙 pin은 plan이 하나씩 적는다.

**G1, G3. 함께 부르기** (`coordination-common.md:121`)

전:

```text
**Batch calls:** Send independent or already determined read-only calls together in one response or one command. Keep separate any call that depends on an earlier result, and NEVER batch across a gate, an approval or a mutation whose result decides the next step.
```

후:

```text
**Batch calls:** Send independent or already determined read-only calls together in one response or one command. Read the evidence for one acceptance (`git status`, `git diff`, compact `arc_status`, `arc_pair_status`) in one response. Keep separate any call that depends on an earlier result, and NEVER batch across a gate, an approval or a mutation whose result decides the next step. The only exception is `arc_batch`: it runs ARC calls that you have already decided, in order, and stops at the first one that is not allowed. It carries only the record revision and a dispatch ID. NEVER put a step in it whose other content depends on a result that you have not read. After a role completes, send its `observe` `completed` and the handoff record in one `arc_batch`, and the Git check in the same response.
```

**`started` 미루기** (`coordination-common.md:246`)

전:

```text
Record `started` right after the spawn returns the agent ID and the terminal event right after the child returns.
```

후:

```text
Record `started` right after the spawn returns the agent ID and the terminal event right after the child returns. Exception: for a single native Scouter, Architect or Planner assignment outside a pair, you MAY record `started` after the child returns, in one `arc_batch` with `completed`. While `started` is deferred, prepare, start or resume no other dispatch. When the child ends without a usable result, record `started` and then `failed` as separate calls.
```

예외가 적용되지 않는 경우는 Implementer, Tester, Reviewer(E8), 짝의 구성원, 다른 dispatch가 그 사이에 준비되거나 기다리는 경우다. 미루는 동안 dispatch는 `reserved`로 남고 자리 하나를 계속 차지한다. 세션이 끊기면 agent ID가 기록에 없으므로, handoff record의 배정 내용을 보고 역할이 끝났는지 확인한 뒤 dispatch를 취소한다.

**Required references** (`coordination-common.md:72`). "Typical cases are ..." 문장 뒤에 더한다.

```text
For a bridge member of a pair, ARC appends the TDD text of the Implementer, Pair roles and Pair messages to the member's first turn, so do not copy them into its brief.
```

**Tester의 시작** (`pair-collaboration-common.md:538`, 나눈 뒤 `pair-procedure-common.md`)

전:

```text
The Implementer always has `start: "now"`; prefer `"on-demand"` for the Tester, so that it starts at its first turn.
```

후:

```text
The Implementer always has `start: "now"`. On a Claude host, give a native Tester of a `task-fix` pair `start: "now"` too; it waits with `pair_wait`. In every other case prefer `"on-demand"` for the Tester, so that it starts at its first turn.
```

**native `on-demand`의 순서** (`pair-collaboration-common.md:545`). 지금 순서 앞에 더한다.

```text
With `prepare`: `pair-open` → wait for `start_member`, whose attention carries `dispatchId` → spawn the role with its token from `pair-open` and a complete pair brief → `observe` `started`. Send no `prepare-dispatch` and no `attach`. Prefer this order. A member that needs UI skills or tool access has no `prepare` and keeps the order below. If the pair ends before you spawn the role, DO NOT spawn it: a `cancel` of the pair also cancels this dispatch, and after any other end you cancel it with `arc_cancel`.
```

**보낸 뒤의 행동** (`pair-collaboration-common.md:462`)

전:

```text
Call `pair_wait` without `waitMs` until the next turn or the end. One call waits up to 570 seconds.
```

후:

```text
Follow `next` in the reply of `pair_send`. `wait`: call `pair_wait` without `waitMs` until the next turn or the end; one call waits up to 570 seconds. `end_turn`: end your turn with the line `pair turn sent`. Below it, add only what your final report must contain and the message cannot carry: the extra tests of a Tester with their results, and the UI evidence block when it is required. This does not end the assignment. When Orchestrator wakes you with a new token, call `pair_wait` with it. `end`: the pair needs nothing more from you.
```

**역할 profile의 문장** (`lib/prompts/agent-fragments.json:14`)

지금 문장은 "the assignment continues until the pair ends"와 "exchange messages only through `pair_send` and `pair_wait`"만 말한다. 차례를 마치는 것은 배정을 끝내는 것이 아니므로 뜻이 정면으로 부딪히지는 않는다. 그러나 역할이 이 문장만 보면 계속 기다리거나, 마지막 글을 보고서로 오해할 수 있다. 그래서 고친다.

전:

```text
With a pair token, first call `pair_wait` with `waitMs: 0`, then exchange messages only through `pair_send` and `pair_wait`; without a token, end each turn with one `arc-pair-message` block in the final answer.
```

후:

```text
With a pair token, first call `pair_wait` with `waitMs: 0`, then exchange messages only through `pair_send` and `pair_wait`, and follow the `next` value that `pair_send` returns: on `end_turn`, end your turn with the short text that the pair rules name; the assignment continues and Orchestrator wakes you if you have another turn. Without a token, end each turn with one `arc-pair-message` block in the final answer.
```

**그 밖의 문장**

| 위치 | 바꿀 내용 |
|---|---|
| `coordination-common.md:153-156` | 변경 도구 목록에 `arc_batch`를 더하고, 결과를 모르면 상태를 확인한 뒤 남은 단계만 보낸다고 적는다 |
| `coordination-common.md:163-189` 도구 표 | `arc_batch` 행. CLI 대체 수단은 "None: MCP only" |
| `pair-collaboration-common.md:548` | bridge brief에 짝 문서를 옮겨 적으라는 지시를 뺀다 |
| `pair-collaboration-common.md:555`, `claude/skill/references/pair-collaboration.md:52-53` | 배경 명령의 `waitMs`를 3,900,000으로 |
| `pair-collaboration-common.md:574` | 차례 전 5분 안의 접촉을 인정한다고 적고, 메시지를 보낸 뒤 차례를 마친 Codex 역할은 이 경우가 아니라고 적는다 |
| `codex/skill/references/pair-collaboration.md:48-51` | fix 짝의 native 역할은 `end_turn`이면 차례를 마친다. 다음 차례는 `wake_member` → `attach` → `followup_task` 순서로 연다. 질문 짝은 지금처럼 `pair_wait`로 기다린다 |
| `pair-collaboration-common.md:22` | `end_turn`으로 차례를 마친 역할은 보고 때문에 깨우지 않는다고 적는다. 보낸 메시지와 마지막 차례의 글이 최종 보고다 |
| `pair-collaboration-common.md:622`(나눈 뒤 `pair-procedure-common.md`) | 그런 역할의 `completed`는 짝이 끝난 뒤 메시지와 마지막 차례의 글을 읽고 기록한다 |

### 5.4 ARC가 맡는 준비

**native `on-demand` 구성원의 준비**

1. `pair-open`은 native `on-demand` 구성원에 `prepare`를 받는다. 내용은 bridge의 `prepare`와 같지만, Implementer와 Tester의 `uiSurfaces`는 `["none"]`이어야 하고, 다른 역할에는 `uiSurfaces`가 없어야 하며, `toolAccess`는 없거나 `null`이어야 한다. UI 자료의 brief 글과 브라우저 서비스의 시작은 Orchestrator가 해야 하기 때문이다. 어기면 `invalid_request`로 `members[i].prepare.uiSurfaces` 또는 `members[i].prepare.toolAccess`를 알린다.
2. `prepare`는 선택이다. 없으면 지금 순서를 그대로 쓴다. Standalone에서는 지금처럼 거부한다.
3. bridge `on-demand`에 하던 배정 내용 확인(`src/runtime/pair-service.mts:434-435`)을 `prepare`가 있는 native 구성원에도 한다.
4. 차례가 오면 relay가 `prepTarget`에서 dispatch를 준비하고 `dispatchId`를 구성원에 저장한다. 그다음 `attention: {code: "start_member", role, dispatchId}`를 올린다. 준비가 멈추면 지금 bridge와 같은 이유로 짝을 멈춘다.
5. Orchestrator는 `pair-open`에서 받은 token으로 역할을 시작하고 `observe` `started`를 기록한다. relay는 lease의 `nativeAgentId`를 읽어 이어 간다(E10).
6. 역할을 시작하기 전에 짝을 `cancel`하면 relay가 준비해 둔 dispatch(`reserved`)도 취소한다. 이미 시작한 native 역할은 지금처럼 Orchestrator가 `observe`로 닫는다. 짝이 다른 이유로 먼저 끝나면 Orchestrator가 `arc_cancel`로 취소한다.

자리 계산은 바뀌지 않는다. fix 짝은 열려 있는 동안 native 구성원의 자리를 이미 잡아 두고, 그 짝의 준비는 자기 자리를 빼고 센다(`src/runtime/pair-store.mts`의 `pairSlotHolds`, `src/runtime/role-routing.mts:895-902`). 질문 짝의 답하는 역할은 자리를 미리 잡지 않으므로 자리가 없으면 지금처럼 `capacity_exhausted`로 멈춘다.

쓰는 곳은 Codex host의 짝, 최종 단계 짝, 질문 짝의 Scouter다.

**bridge brief에 붙이는 글**

| 구성원 | 붙이는 글 |
|---|---|
| 모든 bridge 구성원 | `pair-collaboration-common.md`의 Pair roles, Pair messages. token을 쓰는 절차는 뺀다 |
| bridge Implementer | 위에 더해 `superpowers/test-driven-development.md` 전체 |

- 읽는 곳은 짝 host의 설치본 `<host home>/skills/arc/references/`다. 파일 하나를 anchor로 나눠 읽는다. token을 쓰는 절차를 뺄 수 있도록 Pair messages 안에 `pair-messages-token` anchor를 둔 소절을 만든다. 이 작업은 5.3절의 commit에 담는다.
- 붙이는 자리는 첫 줄 `ARC pair turn. Follow the approved assignment. ...` 바로 뒤, 메시지 안내 앞이다. 글마다 원래 파일의 절대 경로를 제목으로 두고, 이 글을 읽은 것이 파일을 읽은 것과 같다고 적는다.
- 구성원 brief를 넣는 차례(첫 차례나 합류하는 차례)에만 붙인다(E14).
- `pair-open`이 먼저 모든 글을 읽어 본다. 읽을 수 없으면 짝을 만들지 않고 `pair_unavailable`과 `detail: "pair_reference_unavailable"`을 돌려준다. relay가 나중에 읽지 못하면 `environment_blocked`로 멈추고 같은 `detail`을 단다.
- `pair-open`은 bridge 구성원의 brief와 붙일 글의 합이 196,608바이트를 넘으면 `members[i].brief`를 알리며 거부한다. 메시지(최대 32 KiB)와 차례 안내가 들어갈 자리를 남기기 위해서다. 전체 한도 256 KiB는 그대로다.
- Orchestrator가 같은 글을 이미 brief에 넣었어도 오류로 보지 않는다.

### 5.5 기다림

**Codex의 native 역할**

- `pair_send`의 응답 `next`에 `end_turn`을 더한다. 조건은 짝의 host가 Codex이고, fix 짝이며, 보낸 역할이 native이고, 지금 규칙으로 `wait`를 돌려줄 때다. 그 밖에는 `wait`와 `end`를 그대로 쓴다. 이 조건은 함수 하나로 두고 relay도 같이 쓴다.
- relay의 `needsWake`에 아래 경우를 더한다. 저장 필드는 늘지 않는다.
  1. 위 조건에 맞는 구성원이고,
  2. 이 짝에서 메시지를 보낸 적이 있으며(`messages/`에서 `from`이 그 역할인 가장 큰 `seq`의 `createdAt`),
  3. `attached`가 없거나 그 메시지보다 앞서고,
  4. 지금 기다리는 중이 아니다. `seen.waitingSince`가 그 메시지보다 뒤이고 `seen.at`이 15초 안이면 기다리는 중으로 본다. 기다리는 역할은 5초마다 `seen`을 새로 쓴다.
- relay는 `wake_member`를 올린다. Orchestrator는 `attach`로 새 token을 받고 `followup_task`로 같은 agent를 깨운다. 요청받은 `attach`라서 부재로 세지 않는다.
- `end_turn`으로 마친 역할은 최종 보고를 따로 보내지 않는다. Orchestrator는 보고를 받으려고 깨우지 않고, 메시지와 마지막 차례의 글을 보고로 읽는다. 메시지에 담을 수 없는 추가 테스트의 결과와 UI 증거는 그 글에 적는다.
- 첫 차례의 시작, 질문 짝, Claude host는 바뀌지 않는다.

이 변경은 중간 확인 C-1이 통과해야 넣는다(10절).

**Orchestrator의 배경 기다림.** CLI `pair-status`의 `waitMs` 최댓값을 3,900,000(65분)으로 올린다. 짝에서 가장 긴 역할 시간 60분을 덮는 값이다. 같은 입력을 쓰는 `arc_pair_status`는 host별 한도로 먼저 막히므로 바뀌지 않는다(E19). `pair_wait`의 최댓값 570,000도 그대로다. 이 변경은 확인 C-2가 통과해야 문서에 적용한다.

### 5.6 오류 수정

**O-A. 기다리는 역할을 끝난 것으로 보는 문제.** 차례가 열리기 직전에 `pair_wait`를 부르고 일을 시작한 역할을 relay가 없는 역할로 본다. 접촉을 인정하는 가장 이른 때를 아래 셋 중 가장 늦은 때로 바꾼다.

- 차례 시작 5분 전
- 그 역할이 이 짝에서 마지막으로 메시지를 보낸 때(없으면 제외)
- 부재 때문에 다시 `attach`한 때(`absences`가 1 이상일 때만)

부재를 판단하기까지의 5분은 그대로다. `pair_wait`를 부른 뒤 바로 죽은 역할은 이제 이 검사로 잡히지 않을 수 있다. 그때는 host의 종료 알림이나 역할의 시간 한도로 드러난다.

**Q1. `attach`의 값**

- `agentId`는 공백과 제어 문자가 없는 1~128자여야 하고, `observe` `started`가 거부하는 자리 표시 값(`pending`, `unknown` 등)도 거부한다. `dispatchId`는 `observe`와 같은 ID 형식을 쓴다. `pair-open`의 `members[]`에도 같은 규칙을 쓴다.
- Mixed routing에서 dispatch가 없는 native 구성원을 `attach`할 때 `dispatchId`가 없으면 `invalid_request`로 거부한다. `invalidFields`는 `{field: "dispatchId", problem: "missing", expected: "dispatch ID from prepare-dispatch"}`다. Standalone은 지금처럼 `agentId`만 받는다.
- 이미 저장된 짝은 다시 검사하지 않는다.

**RF-2. linked worktree에서 Reviewer가 diff를 읽지 못하는 문제**

- 대상은 Claude bridge의 `arc_reviewer`이고 `<gitCommonDir>/arc/review`가 작업 폴더 밖일 때다. 짝이 없는 Reviewer도 포함한다.
- 실행 인자에 그 폴더의 `--add-dir`, 읽기 허용 규칙, 쓰기 금지 규칙을 함께 넣는다. 규칙은 기존 `claudeReadRule`과 `claudeReferenceAccess`의 방식을 따른다. 실제 경로가 다르면 두 경로 모두 쓰기를 막는다.
- `run-dispatch`와 `resume`은 실행 인자를 만들기 전에 폴더를 `0700`으로 만든다. 인자가 폴더의 존재에 따라 달라지지 않아야 저장한 digest와 맞는다(E18).
- 폴더는 저장소 전체가 함께 쓴다. 그래서 Reviewer는 같은 저장소의 다른 짝이 남긴 diff도 읽을 수 있다. 저장소 자체를 읽을 수 있는 역할이므로 받아들인다. 그 밖의 `<gitCommonDir>`는 열지 않는다.
- 경로에 규칙이 무늬로 읽는 글자(`[ ] { } * ?`)가 있으면 열지 않고 지금처럼 실행한다. 이 경우의 제약은 문서에 남긴다.

**RF-3. 문서 안내.** `pair-final-stage-common.md`의 linked worktree 항목(지금 54행)을 아래로 바꾼다.

```text
- In a linked worktree, `diffPath` is outside the worktree, in the repository's common Git directory. ARC opens only that review folder, read-only, to a Claude bridge Reviewer. When the path of that folder contains `[`, `]`, `{`, `}`, `*` or `?`, ARC cannot open it: DO NOT open a `review-fix` pair with a Claude bridge Reviewer there. `pair-open` does not check this. For plan work, correct the findings through the [final plan Reviewer correction loop](verification.md#final-plan-reviewer-correction-loop). For work without a plan, relay Implementer → task Tester → the same Reviewer yourself and put the diff in the Reviewer's brief.
```

`pair-without-plan-common.md`의 첫 항목(지금 134행) 끝에 더한다.

```text
The linked worktree condition of [Final-stage pairs](pair-final-stage-common.md#pair-final-stage) also applies, with its procedure for work without a plan.
```

### 5.7 흐름별 예상 호출

모두 추정이다. 완료 여부는 9절의 측정으로 정한다.

| 흐름 | 지금 | 예상 |
|---|---:|---:|
| 기존 방식, bridge 둘(M2) | 36 | 22~23 |
| 짝, bridge 둘(R7) | 22 | 14~15 |
| 짝, Implementer native와 Tester bridge(R3) | 23 | 16~17 |
| 짝, Implementer bridge와 Tester native(R5) | 31 | 16~17 |
| 짝, Standalone(R13) | 22 | 15~17 |
| 읽기 전용 native 단독 배정 | 5 | 4. 준비를 앞의 독립된 일과 함께 보내면 3 |
| bridge 배정 | 3 | 2 |
| 수락부터 commit 기록까지 | 5 | 3 |
| 질문 짝 열기부터 끝까지의 절차 | 6 | 5 |
| 최종 검사 결과부터 관찰 짝까지 | 4 | 1 |
| 최종 지적 n개의 수정 시작 | 5+n | 1 |
| plan 없는 짝의 시작 | 2 | 1 |

### 5.8 `arc watch`의 짝 표시

**화면 1.** 실제 짝 `pair-248c4771e5e2`의 내용이다. 메시지의 시각과 글은 기록 그대로이고(긴 글은 `...`로 줄임), 열림과 끝남의 시각과 platform 이름은 예시다.

```text
04:01:50 arc    AGENT    pair-248c4771e5e2 opened · task-fix · IMPLEMENTER, TESTER
04:02:37 CLAUDE AGENT    IMPLEMENTER ───→ TESTER
                         parseList를 split(',')과 trim으로 구현했다. 변경 전에는 K1과 K2가 모두 'not implemented'로 실패했다(exit 1). ...
                         files: src/list.mjs · ran 2 checks: exit 0, 1
04:03:10 CLAUDE AGENT    TESTER ───→ IMPLEMENTER
                         FAIL · K1 passed · K2 failed · AC1 proven · AC2 unmet
                         F1 high src/list.mjs:3 parseList('') returns [''] instead of an empty array
                         expected [] · actual ['']
04:03:20 CLAUDE AGENT    IMPLEMENTER ───→ TESTER
                         F1 수정: 빈 문자열이면 []를 돌려주는 조건을 추가했다. ...
04:03:34 CLAUDE AGENT    TESTER ───→ IMPLEMENTER
                         PASS · K1, K2 passed · AC1, AC2 proven · resolved F1
04:03:35 arc    AGENT    pair-248c4771e5e2 ended: passed (verified)
```

**화면 2.** 내용은 예시다.

```text
11:20:05 CODEX  AGENT    IMPLEMENTER
                         HOLD environment_blocked
                         검사 명령에 필요한 실행 파일이 이 환경에 없다.
                         needs: 실행 파일 설치 또는 다른 검사 명령
11:20:06 arc    AGENT    pair-7b1e0c52d9a4 paused: environment_blocked
11:24:40 arc    AGENT    pair-7b1e0c52d9a4 resumed
11:31:12 arc    AGENT    pair-7b1e0c52d9a4 ended: escalated (execution_failed)
```

**표시 규칙**

| 항목 | 규칙 |
|---|---|
| 종류와 색 | 종류 `pair`. 이름 `AGENT`와 글자색 `1;97`은 에이전트 메시지의 배지와 같다. 배경 없음 |
| 메시지의 첫 줄 | `<보낸 역할> ───→ <받는 역할>`만. 역할 이름은 AGENT 줄과 같은 `roleBadgeColors` 배경. 화살표는 배경이 없고 앞뒤에 공백 한 칸. `to`가 없으면 보낸 역할만 |
| 결과 | 본문 첫 줄의 맨 앞. `PASS` 초록, `FAIL`과 `ESCALATE` 빨강, `HOLD` 노랑. `PASS`와 `FAIL` 뒤에는 ` · `를 두고 판정 줄을 잇고, `HOLD`와 `ESCALATE` 뒤에는 이유 코드를 붙인다 |
| 표시하지 않는 것 | 짧은 짝 ID, 순번, Task 번호, `work done`, `fixed F1` 같은 말. verbose에서도 같다 |
| 짝 ID | `opened`, `paused`, `resumed`, `ended` 줄(platform 칸은 `arc`)과 JSON에만 |
| 본문 길이 | 기본 400 code point와 지적 5개. verbose에서는 전부 |
| 본문 내용 | `work_done`은 요약, 그리고 `files:`와 `ran N checks: exit ...`를 ` · `로 이은 한 줄. `verdict`는 검사와 기준의 ID를 결과별로 묶은 줄, 지적(심각도, 위치, 요약, `expected ... · actual ...`), `resolved ...`. `question`과 `answer`는 글. `hold`는 이유, 설명(`detail`), `needs:`. `escalate`는 이유와 설명. `submitted`는 요약 |

**읽는 곳.** `~/.arc/pairs/<id>/pair.json`과 `messages/<seq>.json`만 읽는다. brief, 제어, relay, `seen` 파일은 열지 않는다. `pair.json`에서는 `version`, `pairId`, `kind`, `state`, `pauseReason`, `endReason`, `workflowId`, `taskId`, `cwd`, `target.realpath`, `createdAt`, `updatedAt`, `members[]`의 `role`, `part`, `platform`, `route`만 쓴다. token hash와 `agentId`는 읽어도 어디에도 넘기지 않는다. 파일은 `lib/runtime`의 `openNoFollow`로 연다. watch가 쓸 수 있는 module은 그대로다(`tests/node/watch-import-graph.test.mjs`).

**대상과 시간.** `target.realpath`가 watch의 범위 안이면 보여 준다. platform을 골랐으면 구성원 중 하나라도 그 platform일 때 `opened`, `paused`, `resumed`, `ended` 줄을 보여 주고, 메시지는 보낸 역할의 platform을 골랐을 때만 보여 준다. 시작할 때는 최근 10분의 일을 `--tail` 안에서 보여 준다. 10분보다 오래 열려 있던 짝은 새 일이 생길 때부터 보이고 따로 알리지 않는다. `arc_watch_events`에도 같은 event가 나온다. `paused`와 `resumed`는 전에 읽은 상태와 비교해 만든다.

**JSON.** `v: 1`, `kind: "pair"`, `source: "pair"`. 기존 공통 필드에 `pairId`, `pairKind`, `pairEvent`(`opened`, `message`, `paused`, `resumed`, `ended`), `seq`, `from`, `to`, `messageKind`, `result`, `reason`, `taskId`를 더한다. 값이 없으면 필드를 뺀다. `text`는 1,000 code point에서 자른다.

**블록 숨기기**

- 사용자, 프롬프트, agent 글에서 `arc-pair-message`의 시작 표시부터 끝 표시까지 지운다. 표시는 한 줄 전체가 같을 때만 인정한다. verbose와 JSON에도 적용한다.
- 끝 표시가 없으면 글 끝까지 지우고 `[pair message block incomplete, hidden]`을 남긴다. 안의 JSON을 읽을 수 없으면 `[pair message block unreadable, hidden]`을 남긴다. 끝 표시만 있으면 그 줄을 지운다. 남은 글이 없는 AGENT 줄은 보여 주지 않는다.
- relay가 보낸 차례 안내는 `ARC pair turn. Follow the approved assignment.`로 시작하는 줄부터 그 글의 **마지막** 끝 표시까지를 `[pair turn instructions hidden]`으로 바꾼다. 5.4절에서 붙이는 문서에 표시의 예가 들어 있어 첫 번째 끝 표시에서 멈추면 안 된다. 이 처리를 일반 블록 숨기기보다 먼저 한다.
- 표시 글자는 watch 안에 복사해 두고, runtime이 실제로 만든 글을 넣는 테스트로 맞춘다.

**token.** `sanitizeText`와 `sanitizeMessage`가 `pair-<12자리 hex>.<43자>` 형태를 어디서든 가린다. 가린 글자는 `maskSecrets`가 지금 쓰는 표시를 따른다. 짝 ID만 있는 글은 가리지 않는다.

**도구 줄.** `pair_send`와 `pair_wait`는 verbose에서 이름만 보인다. 실패(`TOOL!`)는 기본 화면에도 남긴다. Codex의 기록에서는 watch가 도구 실패를 따로 만들지 않으므로, 이 규칙은 Claude의 줄에만 해당한다. `arc_batch`는 단계 이름을 보여 준다. `arc_` 접두사를 뺀 이름을 ` → `로 잇고, `prepare`에는 `operation`, `observe`에는 `event`를 붙인다. 예: `arc_batch record → prepare assign-agent → prepare_dispatch · T1`. 뒤의 Task는 `taskId`가 있는 첫 단계의 값이다. 지금 쓰는 글자 검사와 200자 제한을 그대로 적용한다. 단계의 다른 입력은 보여 주지 않는다.

**읽기 실패**

| 경우 | 처리 |
|---|---|
| 짝 폴더가 없거나 읽는 사이 지워짐 | 알리지 않는다 |
| 대상은 아는데 버전이 다르거나 필요한 필드가 없음 | 짝마다 `NOTICE` 한 번 |
| 대상을 알 수 없음 | verbose에서만 `NOTICE` 한 번 |
| 메시지 파일을 읽지 못함 | 다음 확인 때 다시 읽고, 3번 실패하면 `NOTICE` 한 번 |

짝을 읽다 난 오류는 다른 watch 출력에 영향을 주지 않는다.

## 6. 파일별 변경

"생성"은 원본에서 만들어지는 파일이다.

### 6.1 문서 나누기(plan 1)

| 파일 | 변경 |
|---|---|
| `shared/skill/references/`의 새 파일 16개와 기존 `pair-collaboration-common.md`, `coordination-common.md`, `handoff-common.md`, `cooperative-cli.md` | 5.1절의 표 |
| `shared/skill/references/commit-common.md`, `verification-common.md`, `planning-common.md` | link 주소만 |
| `claude/skill/references/`와 `codex/skill/references/`의 `coordination.md`, `handoff.md`, `pair-collaboration.md` | link 주소와 `Read when:` 줄 |
| `gemini`와 `grok`의 `skill/references/coordination.md`, `handoff.md` | link 주소와 `Read when:` 줄. 같은 공용 절을 가리켜 그대로 두면 link가 끊긴다 |
| `claude/skill/SKILL.md`, `codex/skill/SKILL.md` | 참조 표 |
| `tests/node/fixtures/effective-doc.mjs`, `tests/node/`의 `instruction-language`, `cooperative-cli-examples`, `rule-pins`, `parallel-plan-contract`, `grok-install` 테스트, `tests/`의 `test_harness_contract.py`, `test_arc_policy.py`, `test_claude_payload.py` | 파일 목록과 주소 |
| `tests/node/fixtures/reference-parts.json`, `tests/node/reference-parts.test.mjs`, `tests/reference_parts.py` | 새 파일. 나눈 파일의 목록과 조건을 확인한다 |
| `tests/node/fixtures/rule-pins.json` | 주소 3개 |
| `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` | 새 파일(생성) |

### 6.2 `arc watch`(plan 2)

| 파일 | 변경 |
|---|---|
| `lib/watch/pair.mjs`, `tests/node/watch-pair.test.mjs` | 새 파일 |
| `lib/watch/model.mjs`, `policy.mjs`, `watcher.mjs`, `render.mjs` | 새 종류, 숨기기와 가리기, 읽기 연결, 표시와 JSON 필드 |
| `lib/watch/normalize-claude.mjs` | `arc_batch`의 단계 이름 |
| 테스트 `watch-render`, `watch-watcher`, `watch-policy`, `mcp-watch`, 정규화 테스트 | 새 항목 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | event 표와 JSON 필드 |
| `MANIFEST.sha256` | 생성 |

`arc_batch`는 plan 3에서 생기지만 단계 이름의 표시는 입력 모양만 있으면 되므로 plan 2에서 5.2절의 계약으로 만든다.

### 6.3 호출 합치기와 오류 수정(plan 3)

| 파일 | 변경 |
|---|---|
| `src/mcp/tools.mts` | `arc_batch`의 schema, 확인, 실행. `RUNTIME_CORE_MODULES`에 `pair-reference.mjs` |
| `src/mcp/server.mts` | 도구 등록 |
| `src/runtime/pair-service.mts` | native `prepare`, brief 크기와 참조 확인, `end_turn`, `waitMs`, Q1 |
| `src/runtime/pair-relay.mts` | native 준비와 취소, `attention.dispatchId`, 붙이는 글, 깨우기, O-A |
| `src/runtime/pair-reference.mts` | 새 파일. 설치된 참조에서 절을 읽는다. 위 두 파일이 함께 쓴다 |
| `src/runtime/bootstrap.mts` | `COOPERATIVE_RUNTIME_MODULES`에 `pair-reference.mjs`를 더한다. 이 목록의 hash로 runtime의 변경을 알아낸다 |
| `lib/installer/runtime-assets.mjs` | 설치 목록에 `lib/runtime/pair-reference.mjs`를 더한다 |
| `src/runtime/role-bridge-args.mts`, `role-supervisor.mts`, `role-bridge.mts` | RF-2의 폴더 만들기와 실행 인자 |
| `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`의 대응 파일 | build로 생성. Git에는 없다 |
| `lib/prompts/agent-fragments.json` | 짝 문장 |
| 나눈 공용 문서와 platform 문서 | 5.3절, RF-3 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 도구 목록, `waitMs`, client 권한 안내 |
| 테스트: `mcp-tools`, `mcp-management`, `mcp-auth`(도구 수), `pair-service`, `pair-relay`, `pair-gates`, `role-bridge-args`, `role-bridge-run`, `role-bridge-resume`, `agent-fragments`, `cooperative-cli-examples`, `runtime-versions`, `runtime-assets`, `manifest`와 새 파일 `pair-reference` | 새 항목과 바뀐 값 |
| `tests/node/fixtures/`의 `installed-layout-golden.json`, `rendering-baseline.json`, `runtime-exports.json`과 `MANIFEST.sha256` | 바뀐 규칙, 새 runtime 파일(생성) |

### 6.4 변경 없음

| 파일이나 계약 | 이유 |
|---|---|
| `src/runtime/pair-store.mts`와 짝 저장 형식 | 필요한 값이 기존 `prepare`, `attention`, `attached`, `seen`, 메시지에 있다(E11, E23) |
| cooperative 기록과 dispatch lease의 형식 | `arc_batch`는 기존 명령만 부른다 |
| 수락과 검사 등록의 조건, 역할 권한, 짝의 수정 횟수 한도 | 범위 밖이다 |
| `src/mcp/pair-server.mts` | 입력이 같고 반환값은 `pair-service`가 만든다 |
| `src/runtime/command.mts` | CLI가 받는 명령과 확인 경로가 같다. 한도는 `pair-service`에 있다 |
| `lib/watch/dispatch.mjs`, `scope.mjs`, `args.mjs`, `snapshot.mjs`, `normalize-codex.mjs` | 짝은 따로 읽고, Codex의 도구 줄은 `normalize-claude.mjs`의 함수를 함께 쓴다 |
| `planning-common.md`와 `verification-common.md`의 규칙 | 주소만 바뀐다 |
| `lib/policy/role-policy.json` | 역할의 권한과 책임이 같다 |
| `README` | 사용법이 바뀌지 않는다 |
| `claude/agents/*`, `codex/agents/*` | 저장소 파일에는 문장을 넣을 자리의 표시만 있다. 바뀐 문장은 설치할 때 들어간다 |
| plan 3에서 `rule-pins.json` | 바뀌는 문장에 걸리는 pin이 없다. plan 1에서만 주소가 바뀐다 |

## 7. 호환

- **열린 짝.** 저장 형식이 같아 이전 짝도 읽힌다. 그러나 문서, 역할 profile, relay가 함께 바뀌므로 재설치 전에 열린 짝과 실행 중인 dispatch를 모두 끝낸다.
- **`next: "end_turn"`.** Codex host의 fix 짝에만 나온다. 이전 profile의 역할이 값을 모르고 계속 기다리면 relay가 기다리는 중으로 보고 깨우기 없이 이어 간다(5.5절의 네 번째 조건).
- **`prepare` 없는 native 구성원, 짝 글을 직접 넣은 brief.** 지금처럼 동작한다.
- **`arc_batch`.** 기존 도구는 그대로 있다. 도구 목록을 저장한 client는 다시 연결해야 새 도구가 보인다.
- **기존 workflow.** plan 1과 plan 2는 runtime hash에 들어가는 파일을 바꾸지 않으므로 첫 재설치 뒤에도 진행 중인 workflow가 이어진다. plan 3은 그 파일을 바꾸므로 두 번째 재설치 뒤에는 `cooperative.versions`로 멈춘다. 이어 가려면 사용자가 승인한 version-transition이 필요하다.
- **platform.** Windows와 Linux의 동작은 테스트로 확인하고 실제 실행으로는 확인하지 않는다. Gemini와 Grok의 역할 방식은 바뀌지 않는다.

## 8. 테스트 전략

기능과 오류 수정은 실패하는 테스트를 먼저 쓴다. plan은 관련 테스트만 적는다.

| 대상 | 확인할 것 |
|---|---|
| 문서 나누기 | S1의 비교(빠짐, 중복, 허용 밖 추가), anchor 하나씩, 깨진 link 0, 조건 세 곳의 일치 |
| `arc_batch` 확인 | 5.2절의 여덟 가지 거부마다 하나. 거부하면 어떤 단계도 실행되지 않음 |
| `arc_batch` 실행 | 순서, revision과 `dispatchId` 이어받기, `deny`, `hold`, 예외, 서버 오류, 시간 한도, `brief_input_required`에서 멈춤, 뒤 단계가 멈춰도 짝 token을 돌려줌 |
| `arc_batch` 다시 보내기 | 같은 묶음이 상태를 두 번 바꾸지 않음 |
| native 준비 | `dispatchId`를 싣는 `start_member`, relay가 다시 시작해도 dispatch 하나, `observe` `started`만으로 이어 감, UI와 도구 접근이 있는 `prepare`의 거부, `cancel`이 시작 전의 dispatch만 취소함 |
| 붙이는 글 | 첫 차례에만, token 절차 없음, Implementer에만 TDD, 설치본을 읽지 못할 때, 크기 초과 |
| 깨우기 | 보낸 뒤 끝난 역할은 깨움, 기다리는 역할은 깨우지 않음, 멈춤과 재개 뒤에도 깨움, `attach`가 부재로 세이지 않음, 질문 짝과 Claude host는 그대로 |
| O-A | 차례 1분 전의 접촉은 인정, 6분 전과 마지막 메시지 전의 접촉은 인정하지 않음 |
| Q1 | 공백, 줄바꿈, 129자, 자리 표시 값, 빠진 `dispatchId`. Standalone은 그대로 |
| RF-2 | linked worktree의 Claude Reviewer에만 인자가 붙음. 일반 checkout, 다른 역할, 다른 platform은 이전과 같은 인자. 쓰기 금지 규칙, 무늬 글자가 있는 경로 |
| watch | 화면 1과 2, 색, 숨기기의 모든 경우, 붙인 글에 끝 표시의 예가 있을 때, 배열과 본문 속 가짜 token, JSON 필드, 읽기 실패 네 가지, 범위 밖의 짝이 보이지 않음 |

## 9. 측정

### 9.1 실행 목록

중간 2회와 마지막 18회, 모두 20회다. 이전과 같은 작은 연습 과제를 `/Users/yunho/arc-live/`에서 돌린다. 조합 이름은 이전 실행 기록의 이름이다.

| 번호 | 실행 | 견줄 값 |
|---|---|---|
| I1 | R5와 같은 흐름(현재 routing) | 읽은 글자 217,631 |
| I2 | R13과 같은 흐름 | 읽은 글자 157,170 |
| F1~F5 | Claude host의 짝: native 둘, bridge 둘, Implementer native와 Tester bridge(R3), Implementer bridge와 Tester native(R5), Standalone | R1, R7, R3, R5, R13과 F11~F13 |
| F6~F10 | Codex host의 짝: native 둘, bridge 둘(R2c), Implementer bridge와 Tester native(R4), Implementer native와 Tester bridge(R6), Standalone | R8, R2c, R4, R6과 F14~F16. Codex Standalone은 이전 값이 없다 |
| F11~F13 | Claude host의 기존 방식: native 둘, bridge 둘, Standalone | M1, M2. Standalone은 이전 값이 없다 |
| F14~F16 | Codex host의 기존 방식: native 둘, bridge 둘, Standalone | M3. 나머지는 이전 값이 없다 |
| F17 | R9와 같은 최종 단계 흐름 | R9 |
| F18 | R11c와 같은 질문 짝 흐름 | R11c |

섞은 조합은 같은 host의 기존 방식 값 중 작은 쪽과 견준다.

### 9.2 판정

- **중간.** 읽은 글자 수로만 본다. 두 실행 모두 견줄 값보다 적어야 한다. 읽기가 늘어난 나누기는 되돌린다.
- **기준 1(S14).** 이전 값이 있는 흐름마다 Orchestrator의 호출과 가중 사용량이 모두 이전보다 적어야 한다. 차이가 10%보다 작으면 한 번 더 실행해 평균으로 본다.
- **기준 2(S15).** 짝의 역할 포함 전체가 견줄 기존 방식보다 적어야 한다. 한 번씩 실행해 20% 이상 적으면 통과다. 20%보다 작으면 양쪽을 한 번씩 더 실행해 평균 10% 이상이면 통과다. 그래도 아니면 세 번째 실행을 하고, 평균이 적고 세 번 중 두 번 이상 적으면 "차이가 작음"을 붙여 통과로 한다. 20%는 호출 약 10번에 해당하는 보수적인 선이고, 측정한 오차 범위가 아니다.
- **기준 3(S16).** 9.5절을 모두 만족해야 한다.

### 9.3 빼는 경우

ARC 밖의 원인(사용 한도, 연결 끊김, 사용자를 기다림, 외부 Git 프로그램)만 뺀다. 한 번만 다시 실행하고 양쪽에 같은 규칙을 쓴다. 모델의 실수는 빼지 않는다. 뺀 실행도 이유와 함께 모두 적는다. 두 platform을 섞은 실행은 platform별 소계를 함께 적고 합은 참고로만 둔다. 모델이나 CLI의 버전이 바뀌면 기준 1은 호출과 글자 수로 본다.

### 9.4 기준을 못 지킬 때

한 번 고치고 한 번 다시 재도 기준 2를 못 지킨 조합이 있으면 멈추고 사용자에게 묻는다. 선택지는 그 조합에서 기존 방식을 기본으로 쓰기, 이유를 적고 받아들이기, 추가로 줄이는 작업의 승인이다.

### 9.5 품질 확인

- 연습 과제가 `passed`와 `verified`로 끝난다. K2 결함을 찾아 고치고 같은 역할이 다시 확인한다.
- K1과 K2를 다시 실행해 종료 코드 0을 확인한다. 바뀐 파일은 `src/list.mjs` 하나이고 commit은 없다.
- Orchestrator가 옮긴 메시지와 형식 수정이 없다.
- F17과 F18은 R9, R11c와 같은 결과로 끝난다.
- diff와 증거를 읽은 뒤에만 수락한다.

### 9.6 실행 방법

설정은 A, Scouter를 Codex로 바꾼 A, B, C, D, Standalone이다. 백업과 복원은 한 번씩만 한다. 세는 도구는 `.git/arc/handoff/direct-role-collaboration-live-runs/`의 기존 스크립트를 쓴다. 측정 전에 Orchestrator가 M1과 M2의 사고에 쓴 호출, R1, M1, R8, M3이 읽은 글자 수를 기존 기록에서 확인한다. 확인하지 못하면 "사고 포함"이라고 적어 견준다. 결과는 plan 3의 진행 기록에 남긴다.

## 10. 작은 확인과 실패할 때

| ID | 확인할 것 | 때 | 실패하면 |
|---|---|---|---|
| C-1 | Codex에서 끝난 역할을 `followup_task`로 깨우면 이전 문맥이 남고, 종료 알림이 Orchestrator에게 오며, 짝 도구를 다시 쓸 수 있다 | 중간, plan 3을 시작하기 전 | 차례 마치기(5.5절)와 profile 문장의 변경을 빼고 바로 사용자에게 묻는다. 기준 2를 Codex native에서 지키기 어려워진다 |
| C-2 | Claude의 배경 명령이 10분을 넘겨도 살아 있고 끝나면 알린다 | 중간 | 65분 기다림을 빼고 지금 값을 쓴다 |
| C-3 | linked worktree에서 Claude bridge Reviewer가 연 폴더의 diff를 읽고 쓰지는 못한다 | 방식은 중간, 고친 코드는 마지막 | RF-2를 다시 설계해 승인받는다. RF-3은 지금 제약을 유지하고 plan 없는 작업의 절차만 더한다 |
| C-4 | `pair_wait`로 기다리는 동안 Claude의 cache가 유지된다 | 측정 기록에서 | 기다리는 방식을 다시 검토하고 사용자에게 알린다 |

## 11. plan 경계와 순서

| plan | 내용 | 앞선 조건 |
|---|---|---|
| `docs/superpowers/plans/2026-12-31-pair-token-savings-1-reference-split.md` | 5.1절. 옮기기만 한다 | 없음 |
| `docs/superpowers/plans/2026-12-31-pair-token-savings-2-watch-pair.md` | 5.8절 | plan 1 |
| 중간 단계(plan 작업이 아님) | 재설치, I1, I2, C-1, C-2, C-3의 방식 확인 | plan 2와 사용자 승인 |
| `docs/superpowers/plans/2026-12-31-pair-token-savings-3-batch-and-fixes.md` | 5.2~5.6절. 규칙 문장은 기능 뒤의 별도 commit | 중간 단계 |
| 마지막 단계(plan 작업이 아님) | 재설치, F1~F18, C-3, C-4 | plan 3과 사용자 승인 |

- 세 plan은 모두 `MANIFEST.sha256`과 문서를 바꾸므로 차례로 진행한다.
- 세 plan은 한 workflow에 함께 등록한다. 시작한 뒤에는 plan을 더할 수 없기 때문이다(`shared/skill/references/handoff-common.md:184`). plan 3은 C-1, C-2, C-3이 통과한 경우로 쓰고, 이 결과에 기대는 작업을 따로 나눈다. 실패하면 승인된 plan을 개정해 그 작업만 뺀다.
- 측정과 확인은 파일을 바꾸지 않으므로 작업으로 등록하지 않는다. Orchestrator가 하고 진행 기록에 적는다.
- 구현 작업마다 Implementer와 Tester의 짝을 쓴다. 지금 설치된 버전에도 있는 native Tester의 `now` 시작을 쓸지는 Orchestrator가 정한다.

## 12. 따로 승인받을 것

- 실제 실행 20회와 추가 실행. 연습 과제 한 번의 전체 가중 사용량은 이전 기록에서 약 66만~123만이고, R9와 같은 흐름은 Orchestrator만 약 323만이다.
- C-1, C-2, C-3
- 재설치 두 번과 역할 설정의 변경과 복원
- 진행 기록을 새 버전으로 옮기는 일(version-transition)
- PR #127 브랜치로 push, PR merge
- `arc-live`의 폴더 두 개 정리

## 결정 기록

### 사용자 결정

| ID | 결정 | 고른 것과 사용자의 말 | 버린 대안과 이유 | 결과 |
|---|---|---|---|---|
| U1 | 목표 | 모든 조합에서 절약. "페어 프로그래밍을 했을 때 서로가 native, bridge, 혹은 native와 bridge 인것과 상관없이 토큰이 절약되었으면 좋겠어." | 일부 조합만 개선. 목표에 맞지 않는다 | S15를 모든 조합에서 판정한다 |
| U2 | 방법 | 문서 나누기와 호출 합치기를 함께. "승인한 방법 3으로 토큰 절약 설계를 이어 가. arc watch의 짝 대화 표시도 함께 진행해." | 문서만, 호출만. 줄어드는 양이 모자란다(4절) | plan 세 개 |
| U3 | 진행 방식 | "그리고 토큰 절약 작업은 짝 프로그래밍으로 진행하려고 해", "우선 지금 작업 모두 마치고 같은 브랜치에서 계속 실행해" | 새 브랜치. 사용자가 고르지 않았다 | PR #127의 브랜치에 쌓인다. push는 따로 승인받는다 |
| U4 | 문서 나누기 | "승인" | 나누지 않기, 규칙을 줄이기. 앞은 효과가 없고 뒤는 뜻이 바뀔 수 있다 | 5.1절 |
| U5 | 호출의 범위 | "Orchestrator의 호출 횟수에 관련해서 짝에만 한정하지 말고 모든 상황에서 호출 횟수를 줄이도록 해줘" | 짝만 줄이기 | `arc_batch`와 S14가 모든 흐름을 다룬다 |
| U6 | native 배정의 호출 | "native 호출 시 5번인 것은 줄일 수 없는건가?"에 대한 답으로 `started` 미루기를 제안했고, 이를 포함한 절을 "승인" | 지금처럼 바로 기록. 호출이 줄지 않는다 | 5.3절. `DISPATCH` 시작 줄이 늦게 보인다 |
| U7 | 블록 숨기기 | "이따가 `arc watch` 설계에 `arc-pair-message` 가 표시되지 않도록 하는 것도 추가해줘" | 그대로 표시 | S12 |
| U8 | 짝 메시지의 첫 줄 | "맨 위줄의 `[248c #1]`, `fixed F1`와 같은 문구 지워줘. `<역할군1> → <역할군2>` 만 보여주도록 하고, `PAIR` 색깔은 다른 배지와 겹치지 않는 색으로 해줘." | 짧은 ID와 순번 표시 | 짝 여러 개의 메시지는 첫 줄만으로 구별되지 않는다. JSON에는 ID가 있다 |
| U9 | 색과 배지 | "1. `USER` 배지도 연두색 계열이라 헷갈릴듯. 다른 배지들과 좀더 차별화된 색깔로. 2. `IMPLEMENTER → TESTER` 표시할 때 지금처럼 각 역할군의 배경도 표시되도록.", "B안으로 하고, 화살표는 더 길었으면 좋겠어." | 연두색 계열, 배경이 있는 `PAIR` | 살구색 글자, 역할 배경, `───→` |
| U10 | 측정 범위 | "Codex에서 bridge를 쓰는 조합도 측정해줘" | 16회만 실행 | 4회를 더해 20회 |
| U11 | 시작 요약 | "승인". 측정과 완료 기준, C1과 C3의 제외, `arc watch`의 순서를 함께 확정 | 없음 | 9절, 11절 |
| U12 | 배지 통일(version 6) | "`PAIR` 뱃지를 `AGENT`로 해줘", "아니 기존 `AGENT`랑 통일해" | 이름만 바꾸고 살구색 유지 | U8과 U9의 배지 색을 대신한다. 색이 없는 출력에서는 `───→`나 짝 ID로 구별한다 |

### 작성자 판단

J1은 철회했다. J2~J33은 시작 요약에서 확정됐고 J34부터는 이 spec에서 새로 정했다.

| ID | 고른 것 | 버린 대안과 이유 | 결과 |
|---|---|---|---|
| J2 | 기본 파일의 이름 `pair-collaboration-common.md`를 유지 | 새 이름. 역할 profile이 이 이름을 가리킨다 | plan 1에서 profile이 바뀌지 않는다 |
| J3 | 읽는 조건은 확인할 수 있는 사실만 | "필요하면 읽기". 빠뜨려도 알 수 없다 | 분명하지 않으면 읽는다 |
| J4 | 조건표를 `SKILL.md`에 | 각 문서에만. 읽기 전에 알 수 없다 | `SKILL.md`가 조금 길어진다 |
| J5 | 묶음 비교는 한 번만 | 계속 도는 테스트. 뒤의 정당한 변경을 막는다 | 옮기는 commit에서만 증명한다 |
| J6 | 테스트의 파일 목록을 직접 적기 | 이름 무늬로 찾기. 빠진 파일을 놓친다 | 파일을 더할 때 목록도 고친다 |
| J7 | 옮기기와 고치기를 다른 commit에 | 한 번에. 검토할 수 없다 | RF-3의 글은 plan 3에 있다 |
| J8 | 절 단위 link 유지 | 파일 단위 link. 근거의 위치가 흐려진다 | link 줄 수가 같다 |
| J9 | 읽기가 늘어나는 흐름은 허용하지 않음 | 평균만 줄이기 | 중간 측정에서 되돌릴 수 있다 |
| J10 | 문제가 생기면 상태 확인과 `pair-trouble`을 한 응답에서 읽기 | 미리 읽기. 대부분 쓰지 않는다 | 문제가 있을 때 읽기가 한 번 늘어난다 |
| J11 | 일반 도구 `arc_batch` 하나 | 흐름마다 전용 도구. 도구가 늘고 새 흐름마다 고쳐야 한다 | 묶는 순서는 문서가 정한다 |
| J12 | Orchestrator의 배경 기다림 유지 | 긴 MCP 호출. Claude에서 55초를 넘기지 못한다 | CLI 명령이 남는다 |
| J13 | Tester의 `now`는 Claude host만 | 모든 host. Codex는 기다리는 비용이 크다 | host마다 순서가 다르다 |
| J14 | TDD 글을 ARC가 붙임 | Orchestrator가 복사. 출력 토큰이 든다 | runtime이 설치본을 읽는다 |
| J15 | 같은 응답에 묶는 것은 읽기와 독립된 호출만 | 변경도 함께. 순서와 멈춤이 보장되지 않는다 | 변경은 `arc_batch`로만 묶는다 |
| J16 | watch의 원본은 메시지 파일 | 역할의 대화 기록. 형식이 platform마다 다르다 | 짝 폴더를 읽는다 |
| J17 | 블록을 verbose와 JSON에서도 숨김 | 일부 출력에 남기기. 사용자 요청에 맞지 않는다 | 원문은 짝 파일에서만 볼 수 있다 |
| J18 | relay의 안내를 모든 출력에서 접음 | verbose에서 표시. 같은 글이 되풀이된다 | 한 줄로 바뀐다 |
| J19 | 400자와 지적 5개 | 전부 표시. 화면을 덮는다 | verbose에서 전부 보인다 |
| J20 | watch 안의 느슨한 reader | runtime의 엄격한 reader. 새 필드 하나에 멈춘다 | 모르는 필드는 무시한다 |
| J21 | 표시 글자를 복사하고 테스트로 맞춤 | runtime에서 import. watch의 의존이 커진다 | runtime이 바꾸면 테스트가 실패한다 |
| J22 | 고정 문구는 영어 | 한국어. 다른 줄과 섞인다 | 본문은 원래 언어다 |
| J23 | 10분보다 오래된 짝을 따로 알리지 않음 | 알림. 시작 화면이 길어진다 | 새 일이 생기면 보인다 |
| J24 | 짝 token의 형태를 가림 | key로만 가리기. 실제로 새는 경우를 확인했다 | 모든 watch 글에 적용한다 |
| J25 | 새 옵션 없음 | 켜고 끄는 옵션. 요청이 없었다 | 항상 보인다 |
| J26 | 기준 2는 역할까지 더한 값 | Orchestrator만. 역할로 옮긴 비용을 숨긴다 | 역할의 기다림도 줄여야 한다 |
| J27 | 섞은 조합은 같은 host의 작은 값과 비교 | 조합마다 기존 방식 실행. 실행이 크게 늘어난다 | 간접 비교임을 적는다 |
| J28 | 한 번씩 실행으로 시작 | 처음부터 세 번. 비용이 세 배다 | 차이가 작을 때만 더 실행한다 |
| J29 | ARC 밖의 원인만 제외 | 실수도 제외. 결과가 좋아 보이게 된다 | 모든 실행을 공개한다 |
| J30 | 중간은 글자 수로만 판정 | 사용량으로 판정. 호출 합치기가 아직 없다 | 문서의 효과만 본다 |
| J31 | 이전 기록을 다시 재지 않음 | 이전 버전으로 재실행. 재설치가 더 필요하다 | 사고 포함 값에는 표시를 단다 |
| J32 | C1과 C3 제외 | 함께 삭제. 역할 규칙의 뜻이 바뀔 수 있다 | 후속 작업의 후보다 |
| J33 | `arc watch`는 문서 나누기 뒤, 중간 측정 앞 | 마지막에. 재설치가 늘어난다 | 재설치는 두 번이다 |
| J34 | 새 파일의 이름은 `<원래 주제>-<조건>-common.md` | 번호나 새 폴더. link 줄과 설치 목록을 더 많이 바꾼다 | 이름으로 조건을 짐작할 수 있다 |
| J35 | `arc_batch`의 단계 번호는 0부터 | 1부터. 기존 `items[0]`과 어긋난다 | 이어받는 표기도 0부터 센다 |
| J36 | `accept`는 `commit` 준비와만 묶고 `commit`은 마지막에 둠 | 자유롭게 허용. 증거를 읽기 전에 수락하거나 commit 전에 다른 상태를 바꿀 수 있다 | 수락 묶음은 최대 두 단계다 |
| J37 | 준비 결과를 brief에 적어야 하면 `brief_input_required`로 멈춤 | 조건을 무시하고 시작, 또는 ARC가 brief를 고침. 앞은 규칙 위반이고 뒤는 승인된 brief를 바꾼다 | bridge 쓰기 역할은 두 묶음으로 나눈다 |
| J38 | 묶음에서는 `observe`의 `started`와 `completed`만 허용 | 실패와 취소도 허용. 실패 기록은 원래 hold라 묶음이 항상 멈춘다 | 실패는 하나씩 기록한다 |
| J39 | 시간 한도에서 15초를 뺌 | 한도 그대로. 마지막 단계가 한도를 넘길 수 있다 | 긴 묶음은 나뉠 수 있다 |
| J40 | native `prepare`는 UI와 도구 접근이 없을 때만 | 모두 허용. brief 글과 서비스 시작을 relay가 할 수 없다 | 그런 역할은 지금 순서를 쓴다 |
| J41 | 짝 글과 brief의 합을 196,608바이트로 제한 | 실행할 때 거부. 짝을 연 뒤에 멈춘다 | 큰 brief는 여는 때에 거부된다 |
| J42 | 차례 마치기를 `pair_send`의 `end_turn`으로 알림 | 문서로만 지시. 역할이 host와 짝 종류를 스스로 판단해야 한다 | profile 문장을 한 번 고친다 |
| J43 | 깨울 때 `attach`를 유지 | 기존 token으로 바로 깨우기. 처리할 때까지 같은 알림이 바로 되돌아와 호출이 줄지 않는다 | 깨울 때마다 `attach` 한 번이 든다 |
| J44 | O-A에서 마지막 메시지 뒤의 접촉만 인정 | 5분 안의 모든 접촉. 이전 차례의 기다림을 새 차례로 볼 수 있다 | Codex의 끝난 역할을 잘못 인정하지 않는다 |
| J45 | RF-2는 diff 폴더만, 작업 폴더 밖일 때만 열기 | diff를 brief에 넣기, 공용 Git 폴더 전체 열기. 앞은 크기 제한에 걸리고 뒤는 너무 넓다 | 같은 저장소의 다른 diff도 읽을 수 있다 |
| J46 | 세 plan을 한 workflow에 함께 등록하고 확인 결과에 기대는 작업을 나눔 | plan 3을 나중에 추가. 규칙이 허용하지 않는다 | 확인이 실패하면 plan을 개정한다 |
| J47 | `end_turn`으로 마친 역할의 메시지와 마지막 차례의 글을 최종 보고로 인정(version 2) | 짝이 끝난 뒤 역할마다 깨워 보고받기. 역할마다 호출이 늘어 S15의 절약이 줄어든다 | Codex의 fix 짝에서만 보고의 형식이 다르다 |
| J48 | 짝을 취소하면 relay가 시작 전의 native dispatch도 취소(version 2) | Orchestrator가 매번 `arc_cancel`. 잊으면 자리 하나를 계속 차지한다 | 이미 시작한 역할은 지금 규칙을 따른다 |

### Orchestrator 검토 판단

초안을 저장하면서 계획을 세울 사람의 눈으로 다시 읽고 코드와 대조했다(builder check). 사용자에게 물을 새 결정은 없었다.

| ID | 고치거나 확인한 것 | 근거 |
|---|---|---|
| O1 | 화면 1과 2를 사용자가 확정한 모양으로 되돌렸다: `files:`와 검사는 한 줄, `PASS`와 `FAIL` 뒤의 ` · `, `HOLD`의 설명과 `needs:`, 마지막 메시지의 받는 역할 | 사용자 결정 U8, U9와 실제 메시지 파일(4번 메시지의 `to`는 `arc_implementer`) |
| O2 | R2c는 섞은 조합이 아니라 bridge 둘이다. R3~R6에 역할별 실행 방식을 적었다 | 이전 실행 기록의 역할 설정 |
| O3 | 새 module 때문에 `bootstrap.mts`와 `runtime-assets.mjs`도 바뀐다. 테스트와 fixture의 이름을 정했다 | `src/runtime/bootstrap.mts:11-16`, `lib/installer/runtime-assets.mjs:30-32` |
| O4 | version-transition은 두 번째 재설치에서만 필요하다 | `COOPERATIVE_RUNTIME_MODULES`에는 문서와 `lib/watch`가 없다 |
| O5 | supervisor는 실행 인자를 다시 만들어 저장된 digest와 비교한다. RF-2의 전제가 맞다 | `src/runtime/role-supervisor.mts:1092` |
| O6 | 수락과 commit 준비 사이에 필요한 Git 단계는 없다. staging은 수락 전에 끝난다 | `shared/skill/references/commit-common.md:8`, `src/runtime/acceptance.mts:146-157` |
| O7 | 준비를 relay가 맡아도 자리 계산은 그대로다 | `src/runtime/pair-store.mts`의 `pairSlotHolds` |

### version 2의 변경

plan을 쓰면서 찾은 것이다. J47과 J48만 새 동작을 정하고, 나머지는 빠진 파일과 틀린 설명을 고친다. 목표, 성공 기준, 측정, 범위 밖은 그대로다.

| 절 | 바뀐 것 | 이유 |
|---|---|---|
| 5.1, 6.1 | Gemini와 Grok의 문서, 옮긴 글 안의 link, 주소 문장 세 개, 머리글의 자리, `handoff-common.md`의 읽는 때, 테스트 목록 | 바꾸지 않으면 link가 끊기거나 읽는 조건이 좁아진다 |
| 5.3, 5.5 | `end_turn`으로 마친 역할의 최종 보고(J47) | version 1은 차례 사이의 기다림만 정하고 짝이 끝난 뒤의 보고를 정하지 않았다 |
| 5.4 | Scouter의 `prepare`에는 `uiSurfaces`가 없음 | runtime이 Implementer와 Tester에만 이 필드를 받는다(`src/runtime/ui-evidence.mts:66-70`) |
| 5.4, 8 | 시작 전의 native dispatch 취소(J48) | relay가 준비를 맡으면서 새로 생긴 경우다 |
| 5.8 | Codex의 도구 실패 | `normalize-codex.mjs`에는 도구 실패를 만드는 코드가 없다 |
| 6.3, 6.4 | 파일 목록 | agent 파일과 plan 3의 규칙 pin은 바뀌지 않고, 고정 목록을 가진 테스트가 빠져 있었다 |

### version 3의 변경

| 절 | 변경 | 이유 |
|---|---|---|
| 2(S2), 5.1 | `instruction-and-input-provenance`는 세 공용 문서에 하나씩 두는 것을 허용한다 | 기준 commit `aa393c0d`에 이미 세 번 있다. 각 문서가 자기 절에 붙인 이름이고 link에는 파일 이름이 함께 있다. 다른 anchor의 기준은 그대로다 |

plan 2와 plan 3이 따르는 기준은 바뀌지 않는다. 두 plan이 적은 version 2의 내용은 그대로 유효하다.

### version 4의 변경

| 절 | 변경 | 이유 |
|---|---|---|
| 5.1 | 조건 줄의 끝 문장을 `Otherwise skip this section.`에서 `Otherwise skip to the next heading.`으로 바꾼다 | "section"을 하위 제목까지로 읽으면 `handoff.md`의 direct path 절 아래에 있는 정책 블록, Instruction fingerprint, Evidence refresh까지 건너뛸 수 있다 |

규칙과 조건의 뜻은 바뀌지 않는다. plan 2와 plan 3이 따르는 기준도 그대로다.

### version 5의 변경

| 절 | 변경 | 이유 |
|---|---|---|
| 5.8 | 짝의 메시지는 보낸 역할의 platform을 골랐을 때만 보여 준다. 상태 줄의 규칙은 그대로다 | platform이 섞인 짝에서 Codex만 고른 `arc watch`에 Claude의 메시지가 나왔다 |

plan 2에는 P2-T5를 더한다. plan 1과 plan 3이 따르는 기준은 바뀌지 않는다.

### version 6의 변경

| 절 | 변경 | 이유 |
|---|---|---|
| 5.8, 11 | 짝 줄의 배지를 기존 `AGENT` 배지와 같은 이름과 색으로 바꾼다(U12) | 사용자가 기존 배지와 통일하도록 정했다 |

역할 배경, 화살표, 내용, JSON의 `kind: "pair"`는 그대로다. plan 2에는 P2-T6을 더한다. plan 1과 plan 3이 따르는 기준은 바뀌지 않는다.
