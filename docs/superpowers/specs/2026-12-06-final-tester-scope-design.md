# Final Tester 검증 범위 재정의 설계

- 작성: Architect 초안(dispatch `57cd87c5`), Orchestrator 저장
- 상태: 사용자 승인(2026-12-06, Full Auto 질문 처리 = 자동으로 "안 함"). 실행 중 개정 v3(D3 질문 시점·전체 회귀 범위) 사용자 승인(2026-12-06)
- 깊이: Planned(예상; 여러 reference, prompt fragment, 4개 플랫폼 문서, 계약 테스트·핀이 함께 바뀜)

## 배경

- 지금 final mode는 (1) 모든 계약 테스트, (2) 모든 check 스크립트, (3) 재변경 파일의 관련 테스트, (4) trigger 대체 검사만 실행한다. task Tester가 이미 통과시킨 테스트의 합집합은 다시 돌리지 않는다(`verification-common.md` Final mode).
- 전체 회귀는 사용자가 명시적으로 승인했을 때만 돈다. 승인이 없으면 최종 보고에 "full regression not run" 한 줄만 적고 질문하지 않는다.
- 직전 TUI 작업에서는 Planner가 계획의 최종 검증에 `npm test` 전체를 넣었고 사용자가 승인했다. 그런데 실행이 느렸고 sandbox에서만 나는 실패가 섞였다.

## 목표 (사용자 요청)

1. final Tester는 기본적으로 진행한 모든 task의 관련 테스트를 한데 모아 한 번에 다시 검증한다.
2. 전체 회귀를 할지는 사용자가 정한다. Orchestrator가 final Tester를 배정하기 전에 "전체 회귀도 돌릴까요?"라고 한 번 묻는다(Q2=A, v3에서 시점 변경). 승인하면 전체 회귀가 통합 실행을 대신하고, 거절하면 통합 실행만 한다(v3). Planner는 기본적으로 계획에 전체 회귀를 넣지 않는다.
3. final Tester는 테스트에 더해, 진행한 작업과 관련된 skill과 도구(예: agent-browser, Playwright, PTY 구동, CLI 실제 호출)를 최대한 활용해 동작을 직접 검증한다. 단, 권한과 게이트는 넓히지 않는다.

## 접근 방식

- A (채택): Final mode 단락을 "task 관련 테스트 합집합의 통합 실행 + 기존 항목 + 동작 검사"로 바꾼다. **Final behavior checks** 단락을 새로 두고, 전체 회귀 질문은 **Approved full regression** 단락에 넣는다. 런타임(`prepare-dispatch`)과 role-policy는 바꾸지 않는다.
- B (기각): 위에 더해 런타임이 "전체 회귀 결정 기록"을 확인해 최종 Reviewer를 hold하게 한다. `lib/runtime`, role-policy, check 스크립트, 테스트까지 범위가 커져 이번 요청에는 과하다.
- C (기각): 합집합 재실행 없이 동작 검사만 추가한다. 요청 1과 맞지 않는다.

## 설계

### D1. 새 Final mode 범위

final mode는 검증된 HEAD에서 fresh Tester 하나가 다음을 실행한다.

1. 모든 계약 테스트
2. 모든 check 스크립트
3. 통합 관련 테스트: 각 task Tester가 실제로 실행했거나 brief에 나열된 관련 테스트의 합집합. 중복을 없애고 task별로 나누지 않으며, **Suite parallelism** 규칙에 따라 하나의 통합 실행으로 돌린다.
4. 재변경 파일의 관련 테스트: 기존 정의를 그대로 쓰고, 3에 없는 항목만 추가한다.
5. 해당하는 trigger의 대체 검사(기존과 같음)
6. Final behavior checks(D2)

- Orchestrator가 task Tester 보고와 계획에서 통합 관련 테스트 목록을 task별 출처와 함께 만들어 brief에 인용한다. Tester는 read-only로 대조하며, 기존 세 범주 안에서만 이유를 붙여 추가할 수 있다.
- 삭제할 문장: "Final mode does not rerun the union of tests that task Tester already passed."
- 통합 실행이 명령 하나의 시간 한도를 넘을 것으로 예상되면 기존 time-limit chunk 규칙을 쓴다. Tester 한 명의 시간 한도를 넘을 것으로 예상되면 **Full regression shards** 규칙을 통합 실행에도 적용해 fresh `mode: final` shard Tester로 나눌 수 있다.

### D2. Final behavior checks (도구와 skill을 활용한 동작 검증)

Orchestrator는 계획/spec의 사용자 관찰 가능 기준과 변경된 표면(웹 UI, TUI, CLI, API/라이브러리, 문서/정책)을 보고 동작 검사 목록을 만든다. 항목마다 기준 ID, 표면, 도구 또는 skill, 실행 명령 또는 진입점, 허용 상호작용, 테스트 데이터 범위, 남길 증거(스크린샷, 화면 캡처, 출력 로그), 게이트 상태를 적는다.

후보는 담당 Tester의 경로에서 이미 쓸 수 있는 도구와 skill뿐이다.

| 표면 | 후보 |
| --- | --- |
| 웹 UI | `agent-browser` 같은 browser skill 또는 CLI, `browser-playwright-chromium` 서비스 |
| TUI | `expect`나 `script` 같은 PTY 구동 도구, 프로젝트에 이미 설치된 PTY 라이브러리 |
| CLI | brief 임시 위치의 임시 HOME과 작업 디렉터리에서 실제로 호출 |
| 공통 | brief가 절대 경로로 SKILL.md를 인용한 skill(Tester는 이 문서를 데이터로 읽는다) |

권한 경계:

- 브라우저 서비스와 네트워크는 `coordination-common.md` Bridge tool access 게이트를 그대로 따른다. Claude와 Codex에서 Chromium은 `conditional`이므로 `toolAccess.conditions`를 확인하고 `allow`가 나온 뒤에만 쓴다. native 경로는 Chromium 서비스 요청만 할 수 있고 `start-host-service`를 거친다.
- `held`나 `unmeasured` 게이트, 도구가 없는 경우, Tester가 skill을 읽을 수 없는 경우에는 해당 항목을 unverified로 두고 이유를 적는다.
- 설치, 활성화, 설정 변경, 의존성 추가는 하지 않는다.
- 앱이나 브라우저를 띄우는 검사는 **UI browser acceptance checks** 절을 따르고 brief가 그 절을 인용한다.
- 사용자 관찰 표면이 없는 변경(예: 문서/정책만)은 목록을 "none"으로 두고 이유를 적는다.
- 동작 검사는 증거를 더할 뿐 어떤 테스트도 대신하지 않는다. task mode는 바꾸지 않는다.

### D3. 전체 회귀 질문과 기록 (v3·v5 개정)

- final-mode Tester를 배정하기 **전에**, 이 workflow에 기록된 전체 회귀 결정이 없으면 Orchestrator가 사용자에게 한 번만 묻는다: "전체 회귀도 돌릴까요?" 질문에는 읽기 전용으로 찾은 전체 회귀 명령 세트(프로젝트 지시 파일, package scripts, 러너 설정, CI 정의에서 찾음), 그 세트가 실행하지 않는 관련 테스트, 기록된 이전 실행 시간(있으면), 알려진 환경 제약을 사실로만 덧붙인다. 이미 명시적 승인이나 거절이 기록되어 있으면 다시 묻지 않는다.
- Orchestrator는 답이 기록된 뒤에 final-mode Tester를 배정하고, brief에 결정, 명령 세트, 세트가 실행하지 않는 관련 테스트를 적는다.
- **승인:** 전체 회귀 명령 세트가 D1의 (1) 계약 테스트, (3) 통합 관련 테스트, (4) 재변경 파일 관련 테스트 가운데 그 세트가 실행하는 테스트 파일을 대신한다. 같은 final-mode Tester가 final mode 안에서 그 세트를 실행하고, 세트가 실행하지 않는 (1)·(3)·(4) 항목은 따로 실행한다. (2) check 스크립트, (5) 대체 검사, (6) 동작 검사는 그대로 한다. 별도 follow-up은 없다. shard, Full regression baseline, HEAD 만료 규칙은 그대로다.
- **거절:** D1 범위(통합 실행 포함)만 한다. 최종 보고에 "full regression not run (<사유>)"을 한 줄로 적는다. **Undeterminable scope**의 선택지는 그대로 둔다.
- 한 Tester 배정은 한 mode만 수행한다. 전체 회귀가 final mode 안으로 들어오므로 "approved full regression follow-up" 예외는 없앤다.
- (v5) final Tester의 범위는 둘 중 하나다: 승인 시 전체 회귀(관련 통합 테스트 포함), 거절 시 관련 통합 테스트. 재확인을 포함해 이후 final-mode Tester를 배정할 때마다, 기록된 승인이 HEAD 변경으로 만료되었으면 배정 전에 같은 규칙으로 다시 묻는다. 승인 시 그 Tester는 통합 실행이나 재확인 범위 대신 전체 회귀를 실행하고, 거절 시 통합 실행 또는 재확인 범위를 실행한다.
- (v5) 이미 배정된 뒤 나온 승인(예: **Undeterminable scope** (i))은 새 `mode: final` Tester가 전체 회귀 범위로 실행하고, Full regression baseline을 그 Tester와 함께 배정한다(같은 base와 명령 세트로 끝난 baseline이 있으면 재사용).
- (v5) shard: 현재 final-mode Tester는 자기 shard를 별도 follow-up 없이 final-mode 배정 안에서 다른 final-mode 검사와 함께 실행한다. shard만 실행하는 제한은 새 shard Tester에만 적용한다.
- (v6) 만료된 승인을 다시 물었을 때 거절도 만료의 처리 경로다. 단 만료된 승인이 **Undeterminable scope** (i)에서 나왔다면 거절 시 그 항목은 다시 판정 불가가 되어 사용자가 (ii) 또는 (iii)을 고르고, 이 재질문은 Full Auto에서도 사용자에게 묻는다. 배정 후 승인의 baseline은 기존 재사용 규칙을 따른다.
- 질문, 답, 검증된 HEAD는 canonical handoff record와 plan-level progress record에 남긴다.
- Full Auto에서는 묻지 않고 "전체 회귀 안 함"으로 자동 결정해 기록한다(사용자 결정 Q1). 최종 보고에는 "full regression not run (Full Auto auto-decision)"을 적는다.

### D4. Planner 계획의 최종 검증 절

계획의 최종 검증 절에는 통합 관련 테스트(task별 출처), 모든 계약 테스트와 check 스크립트, 잠정 trigger 판단과 대체 검사, 예정된 Final behavior checks(도구/skill과 게이트 가정)를 적는다. 사용자가 요청에서 명시적으로 전체 회귀를 원하지 않았다면 전체 회귀 명령은 넣지 않고 "전체 회귀 여부는 final Tester 배정 전에 Orchestrator가 사용자에게 묻는다"를 적는다. Orchestrator 계획 리뷰는 요청 없이 전체 회귀를 넣은 계획을 돌려보낸다.

## 변경 파일 (저장소 원본만; `~/.claude/skills/arc` 설치본은 건드리지 않는다)

| 파일 | 변경 |
| --- | --- |
| `shared/skill/references/verification-common.md` | Final mode(범위, 합집합 문장 삭제, 종료 조건에 질문 답 기록 추가), **Final behavior checks** 단락 신설(Read-only reverse dependency search 뒤, Trigger substitute checks 앞), Approved full regression(질문과 보고 문구), Full regression shards(통합 실행에도 적용), UI browser acceptance checks(final behavior checks에도 적용), 기록 항목 |
| `shared/skill/references/planning-common.md` | 최종 검증 절 내용, 전체 회귀 기본 제외 |
| `lib/prompts/agent-fragments.json` | `tester.verification-steps`의 final mode 문장과 동작 검사 단계. 다른 fragment의 full regression 언급은 Planner가 확인 |
| `claude/`, `codex/`, `gemini/`, `grok/` 각 `skill/references/handoff-prep.md` | "Verification brief inputs"에 `mode: final` 입력 추가(통합 관련 테스트 목록, 동작 검사 목록, 전체 회귀 결정 상태) |
| `tests/node/test-scope-contract.test.mjs` | 새 문구 확인, 퇴역 문구 추가, 새 단락 위치 확인 |
| `tests/node/fixtures/rule-pins.json` | 관련 핀 문장 갱신, 새 핀 추가 |
| `MANIFEST.sha256` | 재생성(동시 진행 중인 TUI 작업과 겹침) |
| role-policy, `lib/runtime/role-dispatch-policy.mjs`, `coordination-common.md`, 플랫폼별 `verification.md`, `*/agents/arc-tester.md` | 변경 없음(인용 또는 자동 반영) |

## 수용 기준

- AC-1: verification-common Final mode가 (1)~(6)을 나열하고, 합집합 미재실행 문장이 저장소 원본 어디에도 없다.
- AC-2: 통합 관련 테스트 규칙이 합집합, 중복 제거, 하나의 통합 실행, Orchestrator 목록 작성, Tester 대조 규칙을 포함한다.
- AC-3: **Final behavior checks** 단락이 목록 필드, 표면별 후보, Bridge tool access 게이트 준수, 설치·활성화 금지, unverified 처리, "어떤 테스트도 대신하지 않음"을 포함한다.
- AC-4 (v3): **Approved full regression** 단락이 final Tester 배정 전에 한 번 묻는 규칙, 기존 결정이 있으면 생략, 답이 기록된 뒤 배정, 기록 위치, 보고 문구를 포함한다. Final mode 단락이 승인 시 전체 회귀가 (1)·(3)·(4)를 대신하고 세트가 실행하지 않는 항목은 따로 실행하는 규칙을 포함한다. "approved full regression follow-up" 예외 문장이 저장소 원본 어디에도 없다. HEAD 만료 규칙은 그대로다.
- AC-5: planning-common이 전체 회귀를 기본에서 빼고 동작 검사 계획을 요구한다.
- AC-6: 렌더된 4개 플랫폼 Tester profile이 새 final mode 문장과 동작 검사 문장을 정확히 한 번씩 포함하고 기존 핀을 깨지 않는다.
- AC-7: 4개 handoff-prep의 Verification brief inputs가 새 final 입력을 포함한다.
- AC-9 (v5): shard 단락과 Tester fragment에 follow-up 표현이 없고, shard 제한은 새 shard Tester에만 적용된다. **Approved full regression** 단락이 만료된 승인의 재질문(재확인 포함)과 배정 후 승인의 새 final-mode Tester·baseline 배정을 포함한다.
- AC-8: `tests/node/test-scope-contract.test.mjs`, rule-pins 관련 검사, `npm run check:role-policy`, `npm run check:manifest`가 통과한다.

## 위험

- R1 비용과 시간: 많은 테스트가 reference를 데이터로 읽으면 통합 관련 테스트가 전체 suite에 가까워질 수 있다. 완화: 중복 제거, chunk와 shard, 질문에 이전 실행 시간 표시.
- R2 sandbox: 환경 전용 실패는 기존 environment block과 unverified 절차로 처리한다.
- R3 Tester 시간 한도: 통합 실행은 shard 대상에 넣는다. 동작 검사는 shard 대상이 아니다.
- R4 강제력: final Tester 배정 전 질문 규칙은 프롬프트 수준이고 런타임이 막지 않는다.
- R5 같은 worktree 공유: TUI 작업과 `MANIFEST.sha256`이 겹치고, 한쪽 final mode 중에는 다른 쪽이 쓸 수 없다. 구현 쓰기와 final verification을 순서대로 한다.

## 결정 기록

| ID | 결정 | 분류 |
| --- | --- | --- |
| U1 | 기본 범위 = task 관련 테스트 합집합 통합 실행 | 사용자 요청 |
| U2 | 전체 회귀는 final Tester 배정 전에 한 번 질문. 승인 시 전체 회귀가 통합 실행을 대신, 거절 시 통합 실행만 | 사용자 결정(Q2=A, v3 개정) |
| U3 | skill·도구를 활용한 동작 검증 | 사용자 요청 |
| Q1 | Full Auto에서는 자동으로 "안 함" | 사용자 결정 |
| A-1 | 런타임·role-policy 변경 없음 | 작성자 판단 |
| A-2 | final Tester는 질문의 답이 기록된 뒤 배정(v3에서 질문 시점을 배정 전으로 옮기며 작성자 판단에서 사용자 결정으로 바뀜) | 사용자 결정(v3) |
| A-3 | 기록된 승인·거절이 있으면 다시 묻지 않음 | 작성자 판단 |
| A-4 | 질문에는 사실만 붙이고 권고하지 않음 | 작성자 판단 |
| A-5 | shard 규칙을 통합 실행에도 적용(동작 검사 제외) | 작성자 판단 |
| A-6 | 재변경 파일 개념 유지 | 작성자 판단 |
| A-7 | task mode 변경 없음 | 작성자 판단 |
| A-8 | 새 단락 위치 | 작성자 판단 |
| A-9 | 도구 없음·게이트 held면 unverified, 설치 안 함 | 작성자 판단 |
| A-10 | 옛 문장을 퇴역 문구 목록에 추가 | 작성자 판단 |

## 개정 이력

| 버전 | 날짜 | 내용 | 승인 |
|---|---|---|---|
| v3 | 2026-12-06 | D3 질문 시점을 final Tester 배정 전으로 변경. 승인 시 전체 회귀 명령 세트가 통합 실행·계약 테스트·재변경 파일 테스트를 대신하고 세트가 실행하지 않는 관련 테스트는 따로 실행. 거절 시 통합 실행만. follow-up 예외 폐지. AC-4, U2, A-2, R4, D4 문구 갱신 | 사용자 승인 |
| v5 | 2026-12-06 | 최종 리뷰 F-1·F-2 반영: shard 단락의 follow-up 표현 제거, 만료된 승인의 재질문(재확인 포함), 배정 후 승인은 새 final-mode Tester와 baseline. AC-9 추가, A-2 문구 정리 | 사용자 승인(F-1 v5 수정, F-2 정리안) |
| v6 | 2026-12-06 | 재확인 NF-1 반영: 재질문 거절을 만료 처리 경로로 인정, Undeterminable 출처 승인 예외(거절 시 (ii)/(iii) 재처분, Full Auto에서도 사용자 질문), baseline 재사용 기존 규칙 | 사용자 승인(거절도 처리 경로로 인정) |
