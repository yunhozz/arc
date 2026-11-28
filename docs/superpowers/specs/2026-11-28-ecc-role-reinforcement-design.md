# ECC 참고 ARC 역할 보강 명세

- 문서 버전: v4 (v4: plan 2 T4 실행 중 발견한 `role.orchestrator-boundary` 첫 문장 누락을 §8 정책 변경 목록에 반영 / v1: Planner 첫 초안 + Orchestrator 검토 수정 / v2: plan 1 작성 중 발견한 installed-layout golden fixture 누락을 §7.6·§10에 반영 / v3: plan 2 작성 중 발견한 Python 모델 스크립트·standalone 업그레이드·테스트 배정 누락을 §8.4·§8.9·§8.12·§8.13·§10·§12에 반영)
- 작성일: 2026-11-28
- 기준 소스: `feat/ecc-role-reinforcement` @ `0ca7925576fb1c69f7f03d2a912db8124014745e` (master `c8abce4a`에 이 작업과 무관한 CI 커밋 1개가 더해진 상태)
- 설계 경로, 깊이, 위험: Architectural, Architectural plan. 위험은 파트 1 보통, 파트 2 높음.
- 문서 세트
  - 명세: 이 문서
  - 계획 1: `docs/superpowers/plans/2026-11-28-role-prompt-reinforcement.md`
  - 계획 2: `docs/superpowers/plans/2026-11-28-architect-role-split.md`
  - 계획 2는 계획 1의 모든 task가 수락된 뒤 시작합니다(9장).

## 1. 목적과 배경

ECC(https://github.com/affaan-m/ECC)의 에이전트 구성을 참고해 ARC 역할군을 두 갈래로 보완합니다.

- 파트 1: 역할 이름은 바꾸지 않습니다. Reviewer, Tester, Implementer의 작업 지침을 보강합니다. 들여오는 ECC 요소는 다음과 같습니다.
  - Reviewer: code-reviewer의 확신 기준과 심각도, security-reviewer와 silent-failure-hunter의 점검 관점
  - Tester: e2e-runner의 간헐 실패 관리와 증거 수집
  - Implementer: build-error-resolver의 최소 수정, refactor-cleaner의 작은 묶음 정리
- 파트 2: 지금 Planner가 혼자 맡는 설계 판단과 계획 작성을 Architect와 Planner 두 역할로 나눕니다. 사용자가 밝힌 목적은 "설계 판단과 계획 작성을 분리해서 각각 더 깊게" 하는 것입니다(U3).

## 2. 목표, 비목표, 반목표

**목표**
- G1: Reviewer 보고의 신호 대 잡음비를 높입니다. 근거 있는 지적만 올리고, 심각도를 붙이고, 지적 0건도 정상 결과로 인정합니다.
- G2: Tester의 실패 보고가 재현 가능한 증거를 담게 합니다.
- G3: Implementer의 빌드 오류 수정과 미사용 코드 정리가 작은 범위로 검증되며 진행되게 합니다.
- G4: 설계와 명세 작성은 Architect, 계획 작성은 Planner가 맡게 하여, 산출물 기준으로 두 역할이 겹치지 않게 합니다.
- G5: 4개 플랫폼(Claude, Codex, Gemini, Grok)에 대칭으로 반영합니다(A1).
- G6: 기존 설치의 모델 설정과 라우팅 설정을 자동으로 옮기고, 사용자의 기존 선택을 보존합니다.

**비목표**
- 보안 리뷰 역할 신설, Tester 분리, Reviewer 분리, hook 추가(U2).
- 별도 ADR 문서 종류 신설(U5).
- 모델 기본값 상향.
- 릴리스와 버전 변경.

**반목표**(기술적으로 동작해도 실패로 보는 결과)
- 기존 설치를 업그레이드하면 marker 불일치나 설정 검증 실패가 나는 경우.
- Architect와 Planner가 같은 산출물(spec 또는 plan)의 첫 초안을 둘 다 쓸 수 있는 문구가 남는 경우.
- 한 플랫폼에만 Architect가 생기는 경우.
- Reviewer가 수락이나 차단을 판정하는 경우(A2).
- 런타임 상태 파일 호환이 깨져 진행 중인 workflow가 hold되는 경우.

## 3. 제약

- C1: 플랫폼 대칭. 문서는 host 중립으로 씁니다.
- C2: 관리 블록과 생성물은 생성기로만 갱신합니다.
  - role-policy 블록: `npm run update:role-policy`
  - `shared/skill/runtime/` 사본: `node scripts/update-runtime-assets.mjs`
  - `MANIFEST.sha256`: `node scripts/update-manifest.mjs`
- C3: 문자열 고정 테스트(`tests/node/fixtures/rule-pins.json` 등)가 많습니다. 변경은 정해진 규칙 ID와 조각 범위 안에서만 합니다.
- C4: Python 테스트는 `PYTHONDONTWRITEBYTECODE=1`로 실행합니다. 기준선에는 의도된 Python 실패 36건이 있습니다(계약 테스트 기준선 대조표 표 3). 새 실패인지는 기준 HEAD와 비교해 판정합니다.
- C5: 과거 `docs/superpowers/**` 문서는 고치지 않습니다.

## 4. 사용자 결정

| ID | 결정 | 근거(원문) |
|---|---|---|
| U1 | 파트 1(기존 역할 보강)과 파트 2(Planner 분리)를 진행 | 방향 (1), (3) 선택 |
| U2 | security-reviewer 신설, Tester 분리, Reviewer 분리, hook 제외 | 미선택 |
| U3 | 분리 목적: 설계 판단과 계획 작성을 각각 더 깊게 | "설계 판단과 계획 작성을 분리해서 각각 더 깊게 하려고" |
| U4 | A안: Architect = 설계 대화, 시작 요약, spec / Planner = plan | "A로 진행해줘" |
| U5 | 결정 기록은 spec 안의 절로 둠 | "명세 안의 절로 해줘" |
| U6 | global-config 관리 블록 문구 변경 포함 | 시작 확인 "이 범위로 시작" |
| U7 | 현재 checkout에서 작업하고 브랜치 이름을 바꿈(`feat/ecc-role-reinforcement`) | "현재 브랜치에서 하고, 브랜치 이름은 적절하게 수정해" |

## 5. 이미 답변된 항목

- A1: 4개 플랫폼에 모두 반영합니다(플랫폼 대칭 원칙).
- A2: Reviewer는 수락을 결정하지 않습니다(`lib/prompts/agent-fragments.json:90`, role-policy `role.reviewer-independent`). ECC의 approve/warn/block 판정은 들여오지 않습니다.
- A3: Architectural에서는 같은 Architect가 시작 요약부터 spec까지 이어서 쓰고, plan은 새 Planner가 씁니다(U4에서 따라옴).
- A4: Planner는 spec을 고치지 않고, 필요한 변경을 분류해 반환합니다(`planner.workflow-contract`).
- A5: Tester의 간헐 실패 단독 재실행 규칙(기본 3회, 진단 목적)을 유지합니다(`agent-fragments.json:82` step 5, `shared/skill/references/verification-common.md:46`).

## 6. 현재 구조(근거)

- 역할 키
  - 모델: `lib/models/config.mjs:4`(ROLES 5개), `:5`(MODEL_SCHEMA_VERSION = 4), `:6`(LEGACY_ROLE_KEYS), `:21,:27`(exactKeys)
  - 도구: `lib/models/profiles.mjs:3-9`
  - 라우팅: `lib/runtime/role-routing-config.mjs:3`(ROUTING_ROLES), `:5`(ROUTING_CONFIG_VERSION = 3), `:31`(exact)
  - bridge: `lib/runtime/role-bridge-args.mjs:9-29`, `lib/runtime/role-dispatch-policy.mjs:44`
- 설치
  - 프로필 목록: `lib/installer/targets.mjs:12`, `lib/installer/manifest.mjs:52`
  - 프로필 형식 검증: `lib/platforms/formats/{markdown,toml}.mjs:9`, `{gemini,grok}-markdown.mjs:6`
  - 라우팅 marker: `lib/installer/role-routing.mjs:65,93,104,117-126,220,259`. `:125`의 `exact(marker.profiles,expectedRoles)` 검사 때문에, 역할이 늘면 기존 marker가 불일치합니다.
  - 모델 파일 재기록: `lib/installer/preset.mjs:22`, `lib/management/operations.mjs:115`. 파일 버전이 현재 상수보다 낮으면 정규화한 설정으로 다시 씁니다.
- 런타임
  - 역할과 동작: `lib/runtime/operations.mjs:2,8`
  - planner 분기와 stage 결속: `lib/runtime/evaluate.mjs:87-97,101`
  - SubagentStart 관찰 후보: `lib/runtime/identity.mjs:44,49`
  - stage kind: `lib/runtime/schema.mjs:105`('spec'|'plan', 역할 필드 없음)
  - actor 검증: `lib/runtime/cooperative-schema.mjs:9`(operations의 ROLES 사용)
- 정책
  - `lib/policy/role-policy.json`: roles :3-28, `role.planner-draft-only` :220-240, `planning.planner-brief` :416-438, runtime.roles :693 부근
  - `lib/policy/render.mjs:7,14,23,33-37`: POLICY_TARGETS는 `ROLES.slice(1)`로 프로필 대상을 만듭니다.
  - `lib/policy/placement.mjs:5-6`
- 프롬프트
  - `lib/prompts/agent-fragments.json`(조각 원본과 targets)
  - `lib/prompts/render.mjs:4-145`(EXPECTED), `:211`(역할 배열)
  - 저장소의 프로필은 표식만 담고 있고, 설치할 때 펼쳐집니다(`render.mjs:219-233`, `lib/installer/plan.mjs:4`).
- 화면
  - TUI: `lib/tui/setup.mjs:26`, `lib/tui/diagram.mjs:44-67`(상단 [0,1,2], 하단 [3,4])
  - watch: `lib/watch/labels.mjs:6`, `model.mjs:8`, `render.mjs:11,15`
- 전역 지침
  - 설치기 관리 블록: `lib/installer/global-config.mjs:44`("authored only by the Planner")
  - 플랫폼 지침 파일: `gemini/GEMINI.md:6`, `gemini/instructions.md:3`, `grok/AGENTS.md:6`, `grok/instructions.md:3`에 같은 문장 "Design and brainstorming drafts and first complete spec and plan drafts are authored only by the Planner; route drafting skills to the Planner. …"이 들어 있습니다. 생성기 참조가 없는 손작성 파일입니다(Orchestrator 확인, `lib/installer/*.mjs`, `scripts/*.mjs` grep 0건).
- 생성기: `scripts/update-runtime-assets.mjs:16-23`(lib/runtime의 *.mjs와 role-policy.json을 `shared/skill/runtime/`에 바이트 그대로 복사, `--check`), `scripts/update-role-policy.mjs`(`--check`)

## 7. 파트 1: 역할 지침 보강

### 7.1 배치

- 보강 문구는 `lib/prompts/agent-fragments.json`의 세 조각에만 넣습니다: `reviewer.review-steps`, `tester.verification-steps`, `implementer.execution-steps`.
- 조각 ID, targets, `lib/prompts/render.mjs` EXPECTED는 바꾸지 않습니다.
- role-policy와 `shared/skill/references/verification-common.md`는 바꾸지 않습니다(J9).
- 문구 양은 역할마다 기존 조각에 8문장 이내로 더합니다(J17).

### 7.2 Reviewer 요구사항

- R1 지적의 성립 조건
  - 지적(finding)은 두 가지를 모두 제시할 수 있을 때만 성립합니다.
    - 파일:줄(또는 페이지와 출처) 근거
    - 구체적인 실패 시나리오: 어떤 입력이나 조건에서 어떤 잘못된 결과가 나오는지
  - 둘 중 하나라도 제시할 수 없으면 "질문"으로 따로 보고하고, 지적 수에 넣지 않습니다(J10).
  - 수치 확신도(예: 80%)는 쓰지 않습니다.
- R2 지적 0건
  - 실질 지적이 0건이면 0건이라고 밝히는 것이 정상 결과입니다.
  - 지적 수를 채우려고 사소한 항목을 지적으로 올리지 않습니다.
  - 스타일 취향은 지적이 아닙니다. 수락 기준이나 프로젝트 규칙을 위반한 경우만 지적입니다.
- R3 심각도: 모든 지적에 4단계 중 하나를 붙입니다. Reviewer는 수락이나 차단을 판정하지 않습니다(A2).
  - `critical`: 데이터 손실, 보안 침해, 승인·권한·정책 경계 우회, 핵심 수락 기준 불충족
  - `high`: 수락 기준 불충족, 일반 경로의 오작동
  - `medium`: 가장자리 조건의 오작동, 유지보수 위험이 있는 계약 불일치
  - `low`: 국소적인 정확성이나 명확성 문제
- R4 보안 점검표: 변경 범위에 해당하는 항목만 확인합니다.
  - 셸, 경로, 쿼리, 템플릿 주입과 입력 검증
  - 경로 탈출과 심볼릭 링크
  - 로그, 오류, 저장물에 비밀정보 노출
  - 인가와 권한 우회
  - 안전하지 않은 역직렬화나 동적 실행
  - 새 외부 요청 대상이나 새 의존성
- R5 조용한 실패 점검표
  - 빈 catch나 오류 삼킴
  - 무시된 반환값이나 처리되지 않은 promise 거부
  - 오류를 기본값이나 빈 결과로 바꿔치기
  - 실패를 성공으로 보고
  - 종료 코드 전파 누락
  - 부분 완료를 보고하지 않음
- 기존 문장 "State when no substantive findings exist"(:90)는 R2로 대체하거나 흡수합니다. 중복 문장을 남기지 않습니다.

### 7.3 Tester 요구사항

- T1 증거: 실패와 환경 차단마다 다음을 기록합니다.
  - 정확한 명령과 종료 코드
  - 실패 출력의 핵심 발췌(테스트 이름, assertion, 첫 스택 프레임)
  - 생성된 로그, 스크린샷, trace 파일의 절대 경로
- T2 산출물 위치: 새 증거 파일은 Tester의 `temporary-write` 범위, 즉 brief가 허용한 임시 위치에만 둡니다(J11).
- T3 간헐 실패 보고
  - 기존 단독 재실행 규칙(A5)은 그대로 유지합니다.
  - 보고에 총 재실행 수, 통과 수와 실패 수, 관찰된 차이의 단서(실행 순서, 시간, 포트, 공유 상태)를 더합니다.
  - 분류 용어는 기존 용어를 씁니다: 새 실패, 새 실패 후보, 간헐 후보, 환경 차단.
- T4 재실행의 의미: 재실행은 진단이지 재시도가 아닙니다. 단독 재실행에서 통과했다고 원래 실패를 지우지 않습니다.

### 7.4 Implementer 요구사항

- I1 빌드, 타입, lint 오류 해결을 배정받은 경우
  - 오류 메시지가 가리키는 지점의 최소 diff만 적용합니다.
  - 이름 변경, 구조 변경, 기능 추가, 관련 없는 경고 수정은 하지 않습니다.
  - 오류마다 원인과 수정을 기록하고, 수정 직후 해당 빌드나 체크를 다시 실행합니다.
- I2 미사용 코드 정리(배정된 경우에만, J12)
  - 삭제 전에 정적 참조를 검색합니다: import/export, 문자열·동적 참조, 테스트, 문서, 공개 API, `bin`, 패키지 `files`.
  - 참조가 없는지 확신할 수 없는 항목은 삭제하지 않고 보고합니다.
  - 관련 파일을 작은 묶음으로 나눠, 묶음마다 관련 테스트를 실행한 뒤 다음 묶음으로 넘어갑니다.
  - 실패하면 그 묶음에서 멈추고 보고합니다.
- I3: 기존 step 6("unrelated refactoring 금지, 자기가 만든 산출물만 정리")과 충돌하지 않는 문장으로 씁니다.

### 7.5 파트 1 수락 기준

| ID | 기준 |
|---|---|
| AC1-01 | `reviewer.review-steps`가 R1–R5를 모두 담고, 수락·차단 판정 문구를 담지 않는다 |
| AC1-02 | `tester.verification-steps`가 T1–T4를 담고, 기존 단독 재실행 문장(기본 3회)을 보존한다 |
| AC1-03 | `implementer.execution-steps`가 I1–I3을 담고, "배정된 경우에만" 조건을 명시한다 |
| AC1-04 | 4개 플랫폼 × 3개 역할의 렌더링 결과(`renderAgentProfile`)에 새 문구가 들어 있고, 표식이 남지 않는다 |
| AC1-05 | `lib/prompts/render.mjs`, 조각 ID, targets, role-policy, 저장소의 프로필 원본 바이트가 바뀌지 않는다 |
| AC1-06 | `MANIFEST.sha256`가 재생성되고 `npm run check:manifest`가 통과한다 |

### 7.6 파트 1 검증

- task 모드에서 실행할 관련 테스트와 이유
  - `tests/node/agent-fragments.test.mjs`: 조각 레지스트리와 렌더링
  - `tests/node/rule-pins.test.mjs`: 프로필 렌더링 고정값
  - `tests/node/test-scope-contract.test.mjs`: Tester와 Implementer 범위 문구 고정
  - `tests/node/manifest.test.mjs`: 조각 자산 해시
  - `tests/test_harness_contract.py`, `tests/test_claude_payload.py`: 렌더링 프로필 계약(`PYTHONDONTWRITEBYTECODE=1 python3 -m unittest <file>`)
  - `tests/node/installed-layout-golden.test.mjs`: 설치 프로필 렌더링 해시 golden(v2 추가, plan 1 PJ5)
- 확인 스크립트: `npm run check:manifest`
- 생성물: `tests/node/fixtures/installed-layout-golden.json`은 `node tests/node/fixtures/installed-layout.mjs --diff` 확인 뒤 `--write`로 재생성합니다(v2 추가).

## 8. 파트 2: Architect 분리

### 8.1 역할 경계

| 산출물 | 첫 초안 작성자 | 비고 |
|---|---|---|
| 설계 대화 응답(질문, 접근안, 설계 절, 최종 설계) | Architect | Bounded와 Architectural 공통 |
| Bounded 짧은 설계, 최종 설계 | Architect | 설계 승인은 기존 규칙대로 |
| Architectural 시작 요약 | Architect | 결정 목록과 범위 표기 포함 |
| spec 첫 초안과 자체 검토 | Architect | "결정 기록" 절 필수(8.2) |
| plan 첫 초안과 자체 검토 | Planner | Architectural은 검토된 spec의 경로, 버전, SHA-256 필요. Bounded는 승인된 설계 필요 |
| visual question 초안 | Architect | 설계 단계에서만 생김(J24) |

- 두 역할 모두 읽기 전용이며 Read/Grep/Glob만 씁니다(J4).
- 문서 저장, 승인 요청, 구현, 검증, 대상 준비는 하지 않습니다.
- 넓은 사실 확인이 필요하면 Scouter 요청을 반환합니다.

### 8.2 spec의 "결정 기록" 절(U5, J14)

- 위치: 모든 Architectural spec에 `## 결정 기록` 절을 둡니다.
- 형식: 결정마다 다음 네 항목을 씁니다.
  - 결정
  - 고른 안
  - 버린 대안과 이유
  - 결과와 영향
- 범위: 사용자 결정과 Architect의 중요한 작성자 판단을 대상으로 합니다.
- Bounded 짧은 설계: 기존 Approaches 부분이 같은 역할을 하므로 별도 절을 요구하지 않습니다(J25).

### 8.3 절차 변경(스킬 문서)

- P1 설계 대화: 대화 주체를 "design Planner"에서 "Architect"로 바꿉니다. brainstorming 배정 대상도 Architect입니다.
- P2 Architectural
  - 시작 요약을 쓴 Architect가 spec-stage delta brief를 받아 spec까지 씁니다.
  - 그 Architect를 쓸 수 없거나 역할, 맥락, 소스가 더 이상 유효하지 않으면 새 Architect를 배정합니다.
  - plan은 검토된 spec의 경로, 버전, SHA-256이 확정된 뒤 새 Planner가 씁니다.
  - spec과 plan의 동시 작성 금지와 결합 승인은 그대로입니다.
- P3 Bounded: Architect가 짧은 설계를 쓰고, 설계 승인 후 plan이 필요하면 새 Planner가 씁니다(J13).
- P4 인스턴스 재사용
  - Architect: 설계 단계 안에서, 그리고 Architectural의 설계에서 spec으로 이어지는 continuation에서만 재사용합니다.
  - Planner: plan 단계마다 새 인스턴스를 쓰고, 같은 단계의 budget-hold delta에만 재사용합니다.
- P5 작성 준비 brief, 고정 점검표, 한 번의 통합 교정, 첫 초안 작성 권한 비이전 규칙은 두 역할 모두에 적용합니다. 문서에서는 "drafting role(Architect 또는 Planner)"로 표기합니다.
- P6 Spike, 직접 경로(F1–F8), 비행동 경로는 기존과 같습니다.

### 8.4 역할 키, 모델 스키마, 마이그레이션

- 키와 순서
  - 모델·라우팅 키는 `arc_architect`, 런타임 역할은 `architect`, 표시 이름은 `Architect`입니다(J1).
  - 순서는 `arc_scouter`, `arc_architect`, `arc_planner`, `arc_implementer`, `arc_tester`, `arc_reviewer`입니다.
- 모델 스키마
  - `MODEL_SCHEMA_VERSION`을 5로 올립니다.
  - v1–v4 입력은 계속 받습니다. 정규화 과정에서 `arc_architect`가 없으면 같은 설정의 `arc_planner` 값(model과 effort 필드)을 복사해 넣습니다(J2, J3).
  - v5 입력에는 6개 키가 정확히 있어야 합니다.
  - `arc_qa` 처리 규칙은 유지합니다. 문구 "version 4 must not contain"은 현재 버전 기준으로 갱신합니다.
- 라우팅 설정
  - `ROUTING_CONFIG_VERSION`을 4로 올립니다.
  - v1–v3 입력에 `arc_architect`가 없으면 `arc_planner`의 `{platform, model, effort}`를 복사합니다(J18).
  - v4 입력에는 6개 키가 정확히 있어야 합니다.
- 기본값: `{claude,codex,gemini,grok}/skill/models.toml`에 플랫폼별 `arc_planner` 값을 그대로 복사한 `arc_architect`를 추가합니다.
- 재기록: 기존 사용자 모델 파일은 버전 비교로 자동 재기록됩니다(`preset.mjs:22`, `management/operations.mjs:115`). 이 두 파일은 코드 변경이 필요 없습니다.
- 설치된 Python 모델 스크립트(v3 추가, J32): `claude/skill/scripts/model_config.py`(`:11` ROLE_FILES, `:28` `_MODEL_SCHEMA_VERSION = 4`, `:57-83` "five ARC roles"), `codex/skill/scripts/model_config.py`, `codex/skill/scripts/apply-models.py`(`:183-199` "five agent profiles")도 같은 규칙으로 바꿉니다. 6역할, 스키마 v5, v1–v4의 `arc_architect` 복사, "six" 문구입니다. 바꾸지 않으면 설치된 스크립트가 v5 `models.toml`을 거부합니다.

### 8.5 라우팅과 bridge

- `ROUTING_ROLES`, `ROLE_TIMEOUT_MINUTES`(`arc_architect: 20`), 플랫폼별 bridge 인자에 `arc_architect`를 추가합니다(J4).
- bridge 인자는 각 플랫폼의 `arc_planner`와 같은 읽기 전용 값입니다.
- `shared/skill/runtime/`의 사본은 `node scripts/update-runtime-assets.mjs`로 재생성합니다.

### 8.6 런타임

- `lib/runtime/operations.mjs`
  - ROLES: `orchestrator, scouter, architect, planner, implementer, tester, reviewer`
  - `ROLE_OPERATIONS.architect = ['read','draft']`
- `lib/runtime/evaluate.mjs:87-101`
  - stage 결속 분기를 `planner`와 `architect` 모두에 적용합니다.
  - `architect`는 `document.kind==='spec'` stage에만, `planner`는 `'plan'` stage에만 배정할 수 있습니다. 어긋나면 hold하고 이유를 반환합니다(J19).
  - `plannerStageId` 기록은 두 역할 모두에 남깁니다.
- `lib/runtime/identity.mjs:44`: 관찰 후보 역할에 `architect`를 넣습니다.
- 유지하는 것: `plannerLedger`, `planner-call`, `planner-*` evidence kind, `runtime.planner-call` 규칙 ID, `schema.mjs`. 저장된 상태 파일과 호환되기 위해서입니다(J5).

### 8.7 정책(`lib/policy/role-policy.json`과 렌더러)

- roles에 `architect`를 추가합니다(순서는 8.6과 같음).
  - architect 설명: "Return design, start summary and spec drafts to Orchestrator."
  - planner 설명: "Return plan drafts to Orchestrator."
  - 이 두 문구는 J23입니다.
- `scope.non-escalation`, `git.specialists-deny`, `external.explicit-user-authority`, `approval.run-mode`의 roles에 `architect`를 추가합니다. 규칙 본문은 바꾸지 않습니다.
- 새 규칙 `role.architect-draft-only`
  - roles `architect`, effect `allow`, operations `draft-response`, evidence `prepared-target-evidence`, authority `orchestrator`, controls는 4개 플랫폼 모두 `prompt`
  - 본문: 기존 `role.planner-draft-only` 본문에서 design/brainstorming, start summary, spec 부분을 가져옵니다.
- `role.planner-draft-only`는 ID를 유지하고 본문을 plan 첫 초안으로 좁힙니다. evidence `approved-spec-before-dependent-plan`은 유지합니다(J8).
- `review.*` 규칙의 roles에는 `architect`를 넣지 않습니다(J17-b, 결정 기록 DR7).
- (v4) `role.orchestrator-boundary`는 ID와 나머지 본문을 유지하고 첫 문장만 바꿉니다. 기존 `Assign design/brainstorming drafts and first complete spec/plan drafts only to Planner and implementation/configuration/test edits to Implementer.` → `Assign design/brainstorming drafts and first complete spec drafts only to Architect, first complete plan drafts only to Planner, and implementation/configuration/test edits to Implementer.` 4개 플랫폼 SKILL.md 관리 블록에 투영되므로, 바꾸지 않으면 AC2-08을 충족할 수 없습니다(plan 2 T4, PJ28).
- `planning.planner-brief`는 ID를 유지합니다. 본문의 설계, 시작 요약, spec 주체를 Architect로, plan 주체를 Planner로 바꿉니다.
- runtime.roles에 `architect`를 추가합니다.
- `lib/policy/render.mjs`
  - `ROLES`에 `architect`를 추가합니다.
  - 역할 수 검증 메시지를 "seven known roles"로 바꿉니다.
  - 필수 규칙 대응표에 `architect: 'role.architect-draft-only'`를 추가합니다.
- `lib/policy/placement.mjs`의 `assignment` 투영에 `role.architect-draft-only`를 추가합니다.
- 관리 블록은 `npm run update:role-policy`로 재생성합니다. 결과는 다음과 같습니다.
  - Architect 프로필 4개: 새 블록
  - Planner 프로필 4개: 바뀐 블록
  - `coordination.md` 4개(assignment 투영): 바뀐 블록
  - `planning.md` 4개(planning 투영): 바뀐 블록
  - 그 외 대상(SKILL.md의 core 투영, handoff, handoff-prep, commit, verification, 나머지 역할 프로필): 포함된 규칙 본문이 그대로이므로 블록이 바뀌지 않습니다.

### 8.8 프롬프트 조각과 프로필

- 새 조각
  - `architect.target-evidence`: spec 첫 초안 전에 필요한 근거. 기존 `planner.target-evidence`의 spec 부분을 가져옵니다.
  - `architect.workflow-contract`: 설계 대화, 결정 목록, 시작 요약, continuation, spec 질문 분류, 결정 기록 절
  - `architect.visual-question`: 기존 `planner.visual-question`을 이동하고 ID를 바꿉니다.
  - `drafting.exploration-budget`: Read/Grep 예산과 Scouter 요청 문단. Architect와 Planner가 함께 씁니다(J20).
- 축소하는 조각
  - `planner.target-evidence`: plan에 필요한 근거만 남깁니다.
  - `planner.workflow-contract`: plan 단계 규칙만 남깁니다.
  - `planner.exploration-density`: Bounded plan 밀도 문단만 남깁니다.
- 유지하는 조각: `planner.task-shape`, `planner.commit-boundary`, `planner.final-plan-recheck`
- `scouter.additional-boundaries`: "Architect owns design/spec drafts; Planner owns plan drafts"로 바꿉니다(J26).
- Architect targets: `{claude,gemini,grok}/agents/arc-architect.md`, `codex/agents/arc-architect.toml`
  - 공통 조각: common.* 와 플랫폼별 incident-prefix. 구성은 Planner와 같습니다.
  - 추가 조각: `architect.target-evidence`, `architect.workflow-contract`, `drafting.exploration-budget`, `architect.visual-question`
- `lib/prompts/render.mjs`
  - EXPECTED에 Architect target 4개를 추가하고 Planner target 4개를 갱신합니다.
  - `:211`의 역할 배열에 `architect`를 추가합니다.
- 프로필 머리말
  - name은 `arc-architect`, model과 effort는 같은 플랫폼 Planner 프로필 값을 복사합니다(J2).
  - description은 "Draft designs, start summaries and specs for Orchestrator"입니다(J22).
  - Planner description은 "Draft implementation plans for Orchestrator"로 바꿉니다.
- 프로필 형식 검증 정규식 4개(`lib/platforms/formats/*.mjs`)에 `architect`를 추가합니다.
- `lib/models/profiles.mjs`: `arc_architect: ['Read','Grep','Glob']`

### 8.9 설치와 업그레이드

- `lib/installer/targets.mjs:12`, `lib/installer/manifest.mjs:52`의 역할 목록에 `architect`를 추가합니다.
- `lib/installer/role-routing.mjs`
  - 기존 설치의 marker는 5역할 `profiles`를 가지고 있습니다. 업그레이드 검사(:125-126)에서 이것을 직전 버전 inventory로 인정합니다. 즉 `arc_architect` 항목이 없어도 불일치로 보지 않습니다.
  - 업그레이드할 때 `arc-architect` 프로필을 쓰고 marker를 6역할로 갱신합니다.
  - 6역할 marker인데 `arc_architect` 항목이 빠져 있으면 계속 불일치로 봅니다(J27).
- `lib/installer/upgrade-state.mjs:29-33`(v3 추가, J33): standalone 설치는 빠진 프로필이 legacy arc-tester 하나일 때만 허용합니다. 그래서 5프로필 standalone 설치는 "Incomplete ARC installation: missing profile"로 업그레이드가 막힙니다. `arc-architect` 하나만 빠진 경우를 직전 inventory로 인정하고, 다른 프로필이 빠진 경우는 계속 거부합니다.
- 기존 설치의 전역 지침 블록(`global-config.mjs:44`): 다음 install이나 upgrade 때 새 문구로 교체됩니다(U6). 사용자 홈 파일을 이 작업에서 직접 고치지는 않습니다.

### 8.10 TUI와 watch

- TUI는 3+3 배치로 바꿉니다(J6).

```
┌ Scouter ┐  ┌ Architect ┐  ┌ Planner ┐
             Orchestrator
┌ Implementer ┐  ┌ Tester ┐  ┌ Reviewer ┐
```

- `lib/tui/diagram.mjs:66`: 하단 group을 `[3,4,5]`로 바꾸고, 상단과 같은 3분기 bus를 씁니다.
- `lib/tui/setup.mjs:26`: 표시 이름에 `Architect`를 추가합니다. `:177`의 행 대응(`<3?0:8`)은 3+3에서도 그대로 맞습니다(J28).
- watch
  - `labels.mjs:6` 정규식과 `model.mjs:8` ROLE_NAMES에 `architect`를 추가합니다.
  - `render.mjs:11,15`에 `ARCHITECT` 라벨과 기존 역할들과 겹치지 않는 256색 배경 코드를 추가합니다. 구체 색은 plan의 작성자 판단입니다.

### 8.11 스킬 문서와 전역 지침

- `{claude,codex,gemini,grok}/skill/SKILL.md`: role gate와 역할 목록, 그리고 설계·명세는 Architect, 계획은 Planner로 라우팅한다는 문구를 반영합니다.
- `shared/skill/references/planning-common.md`: P1–P6을 반영합니다.
- `shared/skill/references/coordination-common.md`: 역할 소유와 역할 목록을 반영합니다.
- `shared/skill/references/handoff-common.md:82`: "normal Architect/Planner/Implementer flow"로 바꿉니다.
- `shared/skill/references/arc-visual-companion-common.md:10,17`: Planner를 Architect로 바꿉니다.
- 플랫폼별 `planning.md`, `coordination.md`, `handoff.md`(:80 "without Architect/Planner/Implementer")
- `{claude,gemini,grok}/skill/references/git-recovery.md:31`: "Scouter/Architect/Planner/Reviewer cannot execute commands"로 바꿉니다.
- 전역 지침 문장(새 문장 S-NEW): "Design and brainstorming drafts and first complete spec drafts are authored only by the Architect; first complete plan drafts only by the Planner; route brainstorming and design to the Architect and writing-plans to the Planner." 그 뒤 문장("Orchestrator reviews and directly revises …")부터는 유지합니다.
  - `lib/installer/global-config.mjs:44`: 기존 첫 문장을 S-NEW로 바꿉니다.
  - `gemini/GEMINI.md:6`, `gemini/instructions.md:3`, `grok/AGENTS.md:6`, `grok/instructions.md:3`: 같은 기존 문장을 S-NEW와 글자 그대로 같은 문장으로 바꿉니다(Orchestrator 검토 수정: 네 파일 모두 기존 문장과 같은 문구임을 grep으로 확인).
- `README.md`: 역할 목록과 Planner 단독 작성 문구를 같은 의미로 바꿉니다.

### 8.12 파트 2 수락 기준

| ID | 기준 |
|---|---|
| AC2-01 | 모델 ROLES, 라우팅 ROUTING_ROLES, 도구 목록, 프로필 정규식, 설치 목록, TUI·watch 역할 목록이 모두 8.4의 6역할을 같은 순서로 가진다 |
| AC2-02 | v1–v4 모델 설정과 v1–v3 라우팅 설정이 오류 없이 정규화되고, `arc_architect` 값이 같은 설정의 `arc_planner` 값과 같다. v5 모델 설정과 v4 라우팅 설정에서 키가 빠지면 거부된다 |
| AC2-03 | 기본 `models.toml` 4개의 `arc_architect`가 각 파일의 `arc_planner`와 같다 |
| AC2-04 | 5역할 marker로 설치된 composite 상태와 5프로필 standalone 상태에서 업그레이드가 성공하고, `arc-architect` 프로필이 생기며 marker가 6역할이 된다. 6역할 marker에서 항목이 빠지거나 standalone에서 다른 프로필이 빠지면 거부된다. 설치된 Python 모델 스크립트가 v5 `models.toml`을 받아들이고 v1–v4를 정규화한다 |
| AC2-05 | 런타임이 `architect`를 spec stage에만, `planner`를 plan stage에만 결속하고, 어긋나는 배정은 hold한다. 기존 5역할 상태 파일은 검증을 통과한다 |
| AC2-06 | role-policy가 7역할을 가지고 `role.architect-draft-only`가 assignment 투영에 있다. `npm run check:role-policy`가 통과하고, 8.7의 블록 변경 범위 밖에 있는 관리 블록 바이트는 바뀌지 않는다 |
| AC2-07 | Architect 프로필 4개가 렌더링되고, 설계·시작 요약·spec·결정 기록 절 규칙을 담으며, plan 작성 규칙을 담지 않는다. Planner 프로필 4개는 그 반대다 |
| AC2-08 | 스킬 문서, 전역 지침 블록, 플랫폼 지침 파일에서 Planner를 설계나 spec의 첫 초안 작성자로 지정하는 문구가 0건이다. 같은 산출물에 작성자가 둘인 문구도 0건이다. `global-config.mjs`와 플랫폼 지침 파일 4개의 S-NEW 문장이 글자 그대로 같다 |
| AC2-09 | bridge 인자, 제한 시간, 골든 fixture에서 `arc_architect` 값이 같은 플랫폼의 `arc_planner` 값과 같다 |
| AC2-10 | TUI full 모드가 3+3으로 그려지고, compact 모드에서 6행이 나온다. watch가 ARCHITECT 라벨을 표시한다 |
| AC2-11 | `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`, `npm run check:role-policy`가 통과한다 |

### 8.13 파트 2 검증

- task 모드의 관련 테스트는 plan 2가 대상 HEAD에서 다음 grep으로 파일 단위 목록을 확정합니다: `arc_planner|'planner'|"planner"|Planner|ROLES|ROUTING_ROLES`
- 확인된 대상 파일
  - fixture: `tests/node/fixtures/{rule-pins.json,bridge-args-golden.json,bridge-args-golden.mjs,instruction-contracts.json}`
  - 모델과 플랫폼: `tests/node/{models,model-catalog,preset,platform-registry}.test.mjs`
  - 라우팅과 bridge: `tests/node/{role-routing-config,role-routing-dispatch,role-routing-anchor,role-routing-publish,role-bridge-args,role-bridge-run,role-bridge-resume,role-bridge-support,role-observe}.test.mjs`
  - TUI와 watch: `tests/node/{tui-setup,tui-app,tui-render,tui-custom-preset,watch-labels,watch-cli}.test.mjs`
  - 설치와 업그레이드: `tests/node/{install-mode-n-platform,install-mode-publication,install-mode-review-followup,install-mode-switch,upgrade-harness,upgrade-reapply,management-operations,management-status}.test.mjs`
  - 런타임: `tests/node/{runtime-assignment,runtime-evaluate,runtime-cooperative}.test.mjs`
  - 정책, 렌더링, 문서 계약: `tests/node/{capability-surfaces,global-config,role-policy,rule-pins,agent-fragments,test-scope-contract,hardcoding-residual,dispatch-lease-v2,gemini-platform,grok-platform,host-gemini-grok,composite-instructions,composite-live,anchor-flip,anchor-migration,tool-access,plan}.test.mjs`
  - Python: `tests/test_codex_models.py`, `tests/qa_model_cases.py`, `tests/test_harness_contract.py`, `tests/test_arc_policy.py`
- 확인 스크립트: `npm run check:role-policy`, `npm run check:manifest`, `node scripts/update-runtime-assets.mjs --check`
- 위 목록은 출발점입니다. 파일별 task 배정은 plan 2의 "테스트 파일 배정"(grep 근거)이 정하고 이 목록을 대체합니다(v3 추가). `tests/node/fixtures/installed-layout-golden.json`은 파트 2에서도 바뀌며 생성기로 재생성합니다.
- `scripts/check-installer-parity.mjs`는 설치기 parity ledger(`tests/installer-parity.json`) 검사용이며 역할 목록과 무관하므로 확인 스크립트에 넣지 않습니다(Orchestrator 확인).

## 9. 순서와 의존

- O-1: 파트 1(plan 1) → 파트 2(plan 2)
  - 두 파트 모두 `lib/prompts/agent-fragments.json`과 `MANIFEST.sha256`을 고칩니다.
  - plan 2는 plan 1의 모든 task가 수락되고 커밋된 HEAD에서 시작합니다.
- O-2: 파트 2 안에서 반드시 한 task에 함께 넣을 묶음
  - (a) 역할 키 묶음: `config.mjs`의 ROLES와 스키마 버전, `profiles.mjs`, 기본 `models.toml` 4개, `role-routing-config.mjs`, `role-bridge-args.mjs`, `role-dispatch-policy.mjs`, 그리고 그 고정 테스트. exactKeys 검증 때문에 나눠 넣으면 중간 상태가 깨집니다.
  - (b) 정책 묶음: `role-policy.json`, `policy/render.mjs`, `placement.mjs`, `operations.mjs`, 관리 블록 재생성, runtime 사본 재생성. 검증기가 역할 목록과 필수 규칙을 함께 검사하기 때문입니다.
  - (c) 프롬프트 묶음: `agent-fragments.json`, `prompts/render.mjs`, Architect·Planner 프로필 8개. 렌더러 EXPECTED와 targets가 정확히 일치해야 하기 때문입니다.
- O-3: task 경계와 순서의 나머지(설치와 업그레이드, 런타임 결속, TUI·watch, 스킬 문서)는 plan 2가 정합니다. `MANIFEST.sha256` 재생성은 파일 해시가 바뀌는 task마다 그 task 안에서 합니다.
- O-4: 최종 검증
  - 모든 task 수락이 끝나고 required Tester까지 마친 뒤, 전체 변경에 대한 최종 Reviewer를 한 번 둡니다(파트 2가 높은 위험이므로).
  - plan 1에는 별도 최종 Reviewer를 두지 않습니다. 두 plan의 최종 Reviewer를 하나로 합칩니다(J29).

## 10. 파일·계약 변경 표기

### 파트 1

| 파일·계약 | 표기 | 이유 |
|---|---|---|
| `lib/prompts/agent-fragments.json`(`reviewer.review-steps`, `tester.verification-steps`, `implementer.execution-steps`) | 변경 | 7.2–7.4 |
| `MANIFEST.sha256` | 변경 | 조각 해시 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경 | 렌더링된 설치 프로필 해시(생성기 재생성, v2 추가) |
| `lib/prompts/render.mjs` | 변경 없음 | 조각 ID와 targets 불변 |
| `{claude,gemini,grok}/agents/arc-{reviewer,tester,implementer}.md`, `codex/agents/arc-{reviewer,tester,implementer}.toml` | 변경 없음 | 표식만 담고 있고 설치할 때 펼쳐짐 |
| `lib/policy/role-policy.json`, `shared/skill/references/verification-common.md` | 변경 없음 | J9 |
| 파트 1 관련 테스트(7.6) | 변경 | 새 문구를 단언하는 테스트 추가 또는 갱신 |

### 파트 2

| 파일·계약 | 표기 | 이유 |
|---|---|---|
| `lib/models/config.mjs` | 변경 | 8.4 |
| `lib/models/profiles.mjs` | 변경 | 8.8 |
| `{claude,codex,gemini,grok}/skill/models.toml` | 변경 | 8.4 |
| `lib/runtime/role-routing-config.mjs`, `role-bridge-args.mjs`, `role-dispatch-policy.mjs` | 변경 | 8.4, 8.5 |
| `lib/runtime/operations.mjs`, `evaluate.mjs`, `identity.mjs` | 변경 | 8.6 |
| `lib/runtime/schema.mjs`, `cooperative.mjs`, `cooperative-schema.mjs`, `target-preparation.mjs`, `bootstrap.mjs`, `capabilities.mjs`, `role-bridge.mjs`, `role-routing.mjs`, `adapters/{claude,codex}.mjs`, `platform-registry.mjs` | 변경 없음 | 역할 필드가 없거나 역할 목록을 가져다 쓰는 일반 코드임(J5, J19) |
| `shared/skill/runtime/*.mjs`, `shared/skill/runtime/role-policy.json` | 변경 | 생성기로 재생성(C2) |
| `lib/policy/role-policy.json`, `lib/policy/render.mjs`, `lib/policy/placement.mjs` | 변경 | 8.7 |
| `lib/prompts/agent-fragments.json`, `lib/prompts/render.mjs` | 변경 | 8.8 |
| `claude/agents/arc-architect.md`, `codex/agents/arc-architect.toml`, `gemini/agents/arc-architect.md`, `grok/agents/arc-architect.md` | 신설 | 8.8 |
| `{claude,gemini,grok}/agents/arc-planner.md`, `codex/agents/arc-planner.toml` | 변경 | 머리말, 표식, 관리 블록 |
| 나머지 역할 프로필(scouter, implementer, tester, reviewer × 4) | 변경 없음 | 포함 규칙 본문과 표식 불변 |
| `lib/platforms/formats/{markdown,toml,gemini-markdown,grok-markdown}.mjs` | 변경 | 역할 정규식 |
| `lib/installer/targets.mjs`, `manifest.mjs`, `role-routing.mjs`, `global-config.mjs` | 변경 | 8.9, 8.11 |
| `lib/installer/upgrade-state.mjs` | 변경 | 8.9 standalone 직전 inventory(J33, v3) |
| `claude/skill/scripts/model_config.py`, `codex/skill/scripts/model_config.py`, `codex/skill/scripts/apply-models.py` | 변경 | 8.4 설치된 모델 스크립트(J32, v3) |
| `lib/models/static-catalog.mjs`, `lib/runtime/role-routing.mjs`, `lib/management/status.mjs`, `lib/installer/uninstall.mjs` | 변경 없음 | `ROUTING_ROLES`나 `target.profileNames`를 가져다 쓰는 일반 코드(v3, plan 2 확인) |
| `tests/node/fixtures/installed-layout-golden.json` | 변경 | 설치 layout 해시와 arc-architect 경로(생성기 재생성, v3) |
| `lib/installer/plan.mjs`, `preset.mjs`, `legacy-profiles.mjs`, `lib/management/operations.mjs` | 변경 없음 | 일반 코드이거나 버전 상수로 동작, `arc_qa` 전용 |
| `lib/tui/diagram.mjs`, `lib/tui/setup.mjs` | 변경 | 8.10 |
| `lib/watch/labels.mjs`, `model.mjs`, `render.mjs` | 변경 | 8.10 |
| `{claude,codex,gemini,grok}/skill/SKILL.md` | 변경 | 8.11 |
| `shared/skill/references/planning-common.md`, `coordination-common.md`, `handoff-common.md`, `arc-visual-companion-common.md` | 변경 | 8.11 |
| `shared/skill/references/verification-common.md` | 변경 없음 | :22와 :70의 Planner는 plan 작성 주체를 가리키므로 그대로 맞음 |
| `{claude,codex,gemini,grok}/skill/references/{planning,coordination,handoff}.md` | 변경 | 본문 문구와 관리 블록(planning, coordination) |
| `{claude,gemini,grok}/skill/references/git-recovery.md` | 변경 | :31 역할 목록 |
| `codex/skill/references/git-recovery.md` | 변경 없음 | 읽기 전용 역할 목록 문구 없음(Orchestrator grep 0건 재확인) |
| 그 외 스킬 references(handoff-prep, commit, verification, limits 등) | 변경 없음 | Planner 언급이 없고 관리 블록 규칙 본문이 불변 |
| `gemini/GEMINI.md`, `gemini/instructions.md`, `grok/AGENTS.md`, `grok/instructions.md` | 변경 | 8.11 S-NEW |
| `README.md` | 변경 | 8.11 |
| `MANIFEST.sha256` | 변경 | 해시 |
| 파트 2 관련 테스트와 fixture(8.13) | 변경 | 역할 목록과 문구 계약 |
| `tests/fixtures/models-{claude,codex}-v1.toml` | 변경 없음 | 과거 입력 fixture. 기대값은 테스트에서 갱신 |
| `scripts/check-installer-parity.mjs`, `tests/installer-parity.json` | 변경 없음 | 역할 목록과 무관 |
| `package.json` | 변경 없음 | 스크립트와 버전 불변 |
| 과거 `docs/superpowers/**` | 변경 없음 | C5 |
| 사용자 홈의 설치 파일 | 변경 없음 | 저장소 범위 밖. install이나 upgrade 때 반영(U6) |
| hook, security 역할 | 변경 없음 | U2 |

## 11. 결정 기록

- DR1 역할 경계
  - 고른 안: A. Architect가 설계·시작 요약·spec, Planner가 plan을 맡습니다.
  - 버린 대안: B(spec을 Planner가 맡음)는 설계 판단이 다시 섞이고 인계가 하나 더 생깁니다. C(Architectural에만 Architect)는 작업 크기에 따라 역할이 달라집니다.
  - 결과와 영향: 기존 continuation 지점이 그대로 경계가 됩니다. 런타임에서는 spec stage가 architect 몫이 됩니다.
- DR2 결정 기록 위치
  - 고른 안: spec 안의 절
  - 버린 대안: `docs/adr/`. 새 문서 종류가 생기고 저장·승인·ledger 규칙을 새로 만들어야 합니다.
  - 결과와 영향: 문서 세트와 런타임 kind가 바뀌지 않습니다. 결정 이력이 spec 여러 개에 나뉘어 남습니다.
- DR3 역할 식별
  - 고른 안: 새 키 `arc_architect`
  - 버린 대안: `arc_planner` 키를 두 프로필이 같이 쓰는 방식. 모델과 라우팅을 따로 설정할 수 없고, exactKeys와 marker 구조에 맞지 않습니다.
  - 결과와 영향: 모델 스키마 v5, 라우팅 설정 v4, 업그레이드 marker 호환 처리가 필요합니다.
- DR4 Architect 모델 기본값
  - 고른 안: `arc_planner` 값을 복사합니다.
  - 버린 대안: 더 강한 모델로 상향. U3이 요구하지 않았고 비용이 바뀝니다.
  - 결과와 영향: 처음에는 동작 비용이 같고, 사용자가 TUI에서 따로 바꿀 수 있습니다.
- DR5 런타임 식별자
  - 고른 안: `plannerLedger`와 관련 식별자를 유지하고, evaluate에서 역할과 kind를 결속합니다.
  - 버린 대안: 이름을 바꾸거나 stage에 role 필드를 추가. 저장된 상태 파일과의 호환이 깨집니다.
  - 결과와 영향: 내부 이름과 역할 이름이 어긋나지만, 상태 호환이 유지됩니다.
- DR6 파트 1의 위치
  - 고른 안: agent-fragments의 세 조각
  - 버린 대안: role-policy 규칙 추가. 정책 계약과 고정 테스트가 늘고, Orchestrator 문서 블록까지 바뀝니다.
  - 결과와 영향: 원본 1곳을 고치면 4개 플랫폼에 반영되고, 고정 테스트 변화가 적습니다.
- DR7 Architect의 review 규칙
  - 고른 안: `review.*`를 Architect에 넣지 않습니다.
  - 버린 대안: Planner와 같은 규칙 집합. 이 규칙들은 plan의 task와 최종 리뷰 경로 규칙이라 Architect 산출물과 관계가 없습니다.
  - 결과와 영향: Architect 프로필이 짧아집니다. spec의 검증 접근은 8.2의 spec 내용 요구로 다룹니다.
- DR8 Reviewer 확신 기준
  - 고른 안: 근거와 실패 시나리오를 제시할 수 있는지로 판단
  - 버린 대안: 수치 80%. 검증할 수 없습니다.
  - 결과와 영향: 불확실한 항목은 질문으로 분리됩니다.
- DR9 TUI 배치
  - 고른 안: 3+3
  - 버린 대안: 4+2 또는 세로 목록. 비대칭이거나 기존 다이어그램 구조와 다릅니다.
  - 결과와 영향: diagram 하단 group만 바뀝니다.
- DR10 plan 구성
  - 고른 안: plan 2개, 파트 1을 먼저
  - 버린 대안: plan 1개. 위험 크기가 다른 작업이 한 실행 단위에 섞입니다.
  - 결과와 영향: 파트 1을 먼저 독립적으로 수락할 수 있고, 최종 Reviewer는 한 번입니다.

## 12. 작성자 판단 목록

| ID | 판단 | 이유 |
|---|---|---|
| J1 | 키 `arc_architect`, 런타임 역할 `architect`, 표시 이름 Architect, 순서는 scouter 다음 | 기존 명명 규칙, 설계가 계획보다 먼저 오는 흐름 |
| J2 | model과 effort는 `arc_planner` 값을 복사(기본값과 마이그레이션 모두) | 사용자 선택 보존, U3 |
| J3 | MODEL_SCHEMA_VERSION 5, v1–v4 정규화 | exactKeys |
| J4 | 도구 Read/Grep/Glob, bridge 읽기 전용, 제한 시간 20분, 동작 `read`/`draft` | Planner와 같은 성격 |
| J5 | 런타임 ledger 식별자 유지 | 상태 호환 |
| J6 | TUI 3+3, watch ARCHITECT 라벨과 별도 색 | 대칭 |
| J7 | 조각 분할 대응(8.8) | 산출물 기준 경계 |
| J8 | `role.planner-draft-only` ID 유지, `role.architect-draft-only` 신설 | 고정값 변화 최소 |
| J9 | 파트 1은 조각 3개에만 | 행동 지침, 원본 1곳 |
| J10 | 확신 기준은 근거와 시나리오, 심각도 4단계 | 검증 가능성 |
| J11 | 재실행 기본 3회 유지, 증거 파일은 temporary-write 범위 | 기존 권한 |
| J12 | 미사용 코드 정리는 배정 시에만 | step 6과 충돌 방지 |
| J13 | Bounded 설계는 Architect, Bounded plan은 Planner | 경계 일관성 |
| J14 | 결정 기록 형식: 결정 / 고른 안 / 버린 대안과 이유 / 결과·영향 | ECC ADR 요소 축약 |
| J15 | plan 2개, 파트 1 먼저 | 독립성, 파일 겹침 |
| J16 | 과거 문서 불변 | 기록 보존 |
| J17 | 파트 1 추가 문구는 역할마다 8문장 이내 | 프로필 길이 관리 |
| J17-b | Architect에 `review.*` 미포함 | DR7 |
| J18 | 라우팅 설정 v4, v1–v3에 planner 경로 복사 | exact 검증, 선택 보존 |
| J19 | spec stage는 architect, plan stage는 planner 결속을 evaluate.mjs에서 검사, schema.mjs 불변 | stage에 역할 필드가 없음 |
| J20 | 예산 문단을 `drafting.exploration-budget`으로 분리해 공유 | 중복 방지 |
| J21 | Python은 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest <file>` | 테스트가 unittest 기반(`tests/test_arc_policy.py:2`), C4 |
| J22 | Architect와 Planner 프로필 description(8.8) | 역할 요약 |
| J23 | role-policy 역할 설명 문구(8.7) | 역할 요약 |
| J24 | visual question은 Architect | 설계 단계에서만 생김 |
| J25 | Bounded 짧은 설계에는 결정 기록 절을 요구하지 않음 | Approaches가 같은 역할 |
| J26 | Scouter 경계 문구 갱신 | 소유 정합 |
| J27 | 5역할 marker를 직전 inventory로 인정, 6역할 marker 누락은 거부 | 업그레이드 가능성과 무결성 |
| J28 | `setup.mjs:177` 행 대응 유지 | 3+3에서도 성립 |
| J29 | 최종 Reviewer는 두 plan을 합쳐 한 번 | 전체 변경 리뷰 규칙 |
| J30 | watch 색 코드는 plan 2의 작성자 판단 | 산출물에 영향 없음 |
| J31 | 플랫폼 지침 파일 4개는 전역 블록과 같은 S-NEW 문장으로 손수 갱신 | 생성기 없음, 문구 일치(Orchestrator 검토 수정) |
| J32 | 설치된 Python 모델 스크립트 3개를 JS 정규화와 같은 규칙으로 갱신 | 바꾸지 않으면 v5 `models.toml` 거부(plan 2 SC1, Orchestrator 확인) |
| J33 | standalone 설치에서 `arc-architect` 하나만 빠진 경우를 직전 inventory로 인정 | 반목표 "업그레이드 실패"와 AC2-04에서 따라 나옴. 새 사용자 결정 아님(plan 2 SC2, Orchestrator 확인) |

## 13. 위험과 한계

- 업그레이드 호환이 가장 위험합니다(AC2-04). 실제 사용자 홈의 업그레이드는 테스트 fixture로만 확인되고, 실제 사용자 홈에서는 검증되지 않습니다.
- 구조 검사는 에이전트가 실제로 지침을 따르는지 증명하지 못합니다. Architect와 Planner의 실제 행동 준수는 검증되지 않은 채 남고, 이후 실사용으로 확인합니다.
- 문자열 고정 테스트가 많아 task별 테스트 갱신 비용이 큽니다. 파일 단위 목록은 plan 2에서 확정합니다.
- Python 기준선 실패 36건이 있으므로 새 실패인지는 기준 HEAD와 비교해 판정합니다.

## 14. 열린 결정

없음.
