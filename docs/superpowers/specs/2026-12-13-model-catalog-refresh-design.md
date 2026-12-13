# 모델 카탈로그 2026-12 갱신 설계

상태: 사용자 승인 (2026-12-13)  
작성일: 2026-12-13  
난이도: Scoped (plan 생략: 단일 변경 단위, 의존 단계 없음, 검증 경로 하나)  
작업 저장소: `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/model-catalog-2026-12` (기준 HEAD `26b3ef0e`)

## 1. 목표와 범위

2026-12-13 기준 공식 출시·폐기 정보에 맞춰 정적 모델 카탈로그(`lib/models/*-models.json`)를 갱신하고, 정적 카탈로그에 직접 묶인 테스트와 `MANIFEST.sha256`을 맞춘다. 패키지 기본값, 디스커버리 규칙, 표시 이름 로직, 런타임 코드는 바꾸지 않는다.

## 2. 접근 방식

- (선택) 기존 정렬 규칙대로 JSON 항목을 직접 추가·삭제하고, 정적 카탈로그에 묶인 테스트 기대값만 고친다. 이전 갱신(gpt-6.2, Gemini 4, Grok)과 같은 방식이며 코드 변경이 없다.
- (기각) 제거 모델을 기존 사용자 설정에서 자동 이전하는 코드 추가: 요청 범위 밖의 새 계약.
- (기각) `selectGeminiCatalogModels` 정규식에서 `argon` 제거: 라이브 API 디스커버리 계약 변경이며 노출 여부는 Google이 결정한다.

## 3. 결정 목록

| ID | 항목 | 분류 | 결정 |
|---|---|---|---|
| D1 | `gpt-6.3-astra` 추가, effort `low`~`ultra` (`none` 없음) | 사용자 결정 (2026-12-13) | 포함 |
| D2 | `gpt-6.3-astra`에 `ultra` 포함 | 사용자 결정 | 포함 (openai/codex models-manager 근거, gpt-6.2-*와 같은 수준) |
| D3 | `claude-fable-5-2` 추가, `low`~`max` | 사용자 결정 | 포함 |
| D4 | `grok-4.7` 추가, `default` | 사용자 결정 | 포함 |
| D5 | `gpt-5.6-sol`, `gpt-5.6-terra` 제거 (`gpt-5.6-luna` 유지) | 사용자 결정 (예정 폐기 포함) | 제거 |
| D6 | `gemini-2.5-flash`, `gemini-4-argon`, `gemini-3.5-flash`, `gemini-3.7-flash` 제거 | 사용자 결정 (예정 폐기 포함) | 제거 |
| D7 | 패키지 기본값 변경 없음 | 확인 | 검증만 |
| J1–J9 | §9 작성자 판단 | 작성자 판단 | §9 |

## 4. 카탈로그 편집

정렬 규칙: 모델은 최신순, Claude는 별칭 `fable/opus/sonnet/haiku` 다음에 전체 ID 최신순, effort는 `none, low, medium, high, xhigh, max, ultra` 순서.

- **`lib/models/codex-models.json`**: `pairs` 맨 앞(`gpt-6.2-astra`/`low` 앞)에 `gpt-6.3-astra` 6쌍(`low, medium, high, xhigh, max, ultra`)을 기존 여러 줄 포맷으로 삽입한다. `gpt-5.6-sol` 7쌍과 `gpt-5.6-terra` 7쌍을 삭제한다. 결과 모델 순서: gpt-6.3-astra, gpt-6.2-astra, gpt-6.2-sol, gpt-6-astra, gpt-6.1-sol, gpt-6.1-terra, gpt-6-sol, gpt-6-luna, gpt-5.6-luna. 총 56쌍(64 − 14 + 6).
- **`lib/models/claude-models.json`**: 별칭 `haiku`/`max` 뒤, `claude-fable-5-1`/`low` 앞에 `claude-fable-5-2` 5쌍(`low, medium, high, xhigh, max`)을 삽입한다. 별칭 항목은 바꾸지 않는다. 총 78쌍(73 + 5).
- **`lib/models/grok-models.json`**: 첫 항목으로 `grok-4.7`을 넣는다. 최종 파일 바이트:
  ```
  {\n  "platform": "grok",\n  "pairs": [\n    {"model": "grok-4.7", "effort": "default"},\n    {"model": "grok-4.6", "effort": "default"},\n    {"model": "grok-4.5", "effort": "default"}\n  ]\n}\n
  ```
- **`lib/models/gemini-models.json`**: `gemini-4-argon`, `gemini-3.7-flash`, `gemini-3.5-flash`, `gemini-2.5-flash` 줄을 삭제한다. 결과 순서: gemini-4-neon, gemini-4-hydrogen, gemini-4-carbon, gemini-3.8-flash, gemini-3.6-flash, gemini-3.5-flash-lite, gemini-3.1-flash-lite. 마지막 항목 뒤 쉼표 없음.

## 5. 파일·계약별 변경 여부

| 파일 | 변경 여부 | 이유 |
|---|---|---|
| `lib/models/codex-models.json` | 변경 | §4 |
| `lib/models/claude-models.json` | 변경 | §4 |
| `lib/models/grok-models.json` | 변경 | §4 |
| `lib/models/gemini-models.json` | 변경 | §4 |
| `MANIFEST.sha256` | 변경 (재생성) | 위 4개 JSON 해시 변경. `tests/`와 `docs/`는 매니페스트 대상 아님 (재생성 결과로 확인) |
| `tests/node/models.test.mjs` | 변경 | §6 |
| `tests/node/grok-platform.test.mjs` | 변경 | §6 |
| `tests/node/gemini-platform.test.mjs` | 변경 (L188-191만) | §6 |
| `tests/node/gemini-composite.test.mjs` | 변경 | §6 |
| `tests/node/tui-app.test.mjs` | 변경 | §6 |
| `tests/node/tui-setup.test.mjs` | 변경 (L476-477만) | §6 |
| `tests/node/gemini-capability-evidence.test.mjs` | 변경 없음 | §6 |
| `tests/node/gemini-catalog-discover.test.mjs` | 변경 없음 | API 디스커버리 mock 입력이며 정적 카탈로그와 무관 |
| `tests/node/model-display-name.test.mjs` | 변경 없음 | J6 |
| `tests/node/install-mode-n-platform.test.mjs` | 변경 없음 | claude `pairs[0]`는 여전히 `fable`/`low` |
| `lib/models/display-name.mjs` | 변경 없음 | 일반 규칙으로 새 ID 표시 이름 생성 |
| `lib/models/catalog-gemini.mjs` | 변경 없음 | J4 |
| `lib/runtime/platform-registry.mjs` 및 `role-dispatch-policy.mjs` | 변경 없음 | 새 쌍이 기존 검증을 통과하고 Claude 별칭 목록 불변 |
| `*/skill/models.toml`, `*/agents/*.md` | 변경 없음 | 기본값(gpt-6.2-sol, opus, gemini-4-neon, grok-4.6) 유지, 갱신 후에도 카탈로그에 존재 |
| `README.md`, `README-ko.md`, `docs/harness-operation*.md` | 변경 없음 | 카탈로그 목록 없음 (grep 확인) |
| `tests/node/fixtures/*` | 변경 없음 | 해당 JSON·모델 ID 참조 없음 |
| `package.json` 버전 | 변경 없음 | 릴리스 경로 담당 |
| 이 설계 문서 | 신규 | 승인 근거, 구현 커밋에 포함 |

## 6. 위치별 테스트 결정

- **`models.test.mjs`**: L47 제목을 `'codex static catalog matches the GPT-6.3 and ultra contract'`로 바꾼다(J7). L52 `expected`를 `[['gpt-6.3-astra',U],['gpt-6.2-astra',U],['gpt-6.2-sol',U],['gpt-6-astra',U],['gpt-6.1-sol',U],['gpt-6.1-terra',NU],['gpt-6-sol',NU],['gpt-6-luna',N],['gpt-5.6-luna',N]]`로, L56–57의 `64`를 `56`으로 바꾼다. L60 ultra 목록은 `['gpt-6.3-astra','gpt-6.2-astra','gpt-6.2-sol','gpt-6-astra','gpt-6.1-sol','gpt-6.1-terra','gpt-6-sol']`, L67–68 none 목록은 `['gpt-6.1-terra','gpt-6-sol','gpt-6-luna','gpt-5.6-luna']`.
- **`grok-platform.test.mjs`**: L82를 `['grok-4.7', 'grok-4.6', 'grok-4.5']`로, L86 기대 텍스트를 §4 grok 최종 텍스트로 바꾼다. L84 `['grok-4.6','high']`는 effort 거부 예시라 유지.
- **`gemini-platform.test.mjs`**: L188–191 기대 목록을 §4 gemini 7개로 바꾼다. L193 정규식의 `argon`, L216–217 디스커버리 mock, L287 profile render 입력은 유지.
- **`gemini-composite.test.mjs`**: L241, L260, L271의 `gemini-2.5-flash`를 `gemini-3.6-flash`로 바꾼다. `assertCompositeCatalogRoles`가 정적 카탈로그로 역할을 검증하므로 L260, L271은 제거 후 실패하고, L241은 의도한 원인 하나로만 실패하게 함께 바꾼다(J2).
- **`gemini-capability-evidence.test.mjs`**: 변경 없음(J3). L11 `LIVE_ACCEPTED`는 과거 라이브 결과 기록, L39는 합성 입력, L100 `gemini-3.7-flash`는 "카탈로그 밖 예시" 의미가 그대로 성립.
- **`gemini-catalog-discover.test.mjs`**: 변경 없음 (API mock과 선택 함수 단위 입력).
- **`tui-app.test.mjs` L446–447**: `'grok-4.5'` 두 곳을 `'grok-4.7'`로 바꾼다. `cycle`(`lib/tui/custom-preset.mjs`)이 끝에서 반대쪽으로 넘어가므로 [4.7, 4.6, 4.5]에서 4.6의 왼쪽은 4.7이다(J5).
- **`tui-setup.test.mjs` L476–477**: `claude-fable-5-1` 세 곳을 `claude-fable-5-2`로 바꾼다. `opus`(인덱스 1)에서 `right` 세 번이면 인덱스 4가 되고, 삽입 후 인덱스 4는 `claude-fable-5-2`다(J5). L700은 mock `loadCatalog`라 유지.

## 7. 완료 기준

- C1: codex 카탈로그가 §4 순서의 56쌍이며 중복이 없고, `gpt-6.3-astra`는 `ultra`를 포함하고 `none`은 없다.
- C2: claude 카탈로그에 `claude-fable-5-2`의 `low`~`max` 5쌍이 `haiku` 별칭과 `claude-fable-5-1` 사이에 있고 총 78쌍이다.
- C3: `grok-models.json` 바이트가 §4 텍스트와 정확히 같다.
- C4: gemini 카탈로그가 §4의 7개 모델 순서와 같고 제거 대상 4개가 없다.
- C5: 네 플랫폼 패키지 기본값이 그대로이며 모두 카탈로그에 있다.
- C6: §6에서 변경으로 표시한 테스트 위치만 바뀌고 변경 없음 파일은 diff가 없다.
- C7: 재생성한 `MANIFEST.sha256`에서 `lib/models` JSON 4개 해시 줄만 바뀌고 검사를 통과한다.
- C8: §8 필수 검사가 모두 통과한다.

## 8. 필수 검사

1. `node scripts/update-manifest.mjs`
2. `npm run check:manifest`
3. `node --test tests/node/models.test.mjs tests/node/grok-platform.test.mjs tests/node/gemini-platform.test.mjs tests/node/gemini-composite.test.mjs tests/node/gemini-capability-evidence.test.mjs tests/node/gemini-catalog-discover.test.mjs tests/node/tui-app.test.mjs tests/node/tui-setup.test.mjs tests/node/model-display-name.test.mjs tests/node/install-mode-n-platform.test.mjs tests/node/grok-install.test.mjs`
4. `npm test` (전체 회귀)
5. `git diff --stat`으로 C6/C7 범위 확인

## 9. 작성자 판단

- J1: 삽입 위치는 최신 우선. Claude는 별칭 다음, 전체 ID 맨 앞.
- J2: gemini-composite 대체 모델은 `gemini-3.6-flash` (남는 flash 계열, LIVE_ACCEPTED 근거, 기본값 아님).
- J3: gemini-capability-evidence는 변경하지 않는다.
- J4: `selectGeminiCatalogModels`의 argon 패턴은 유지한다.
- J5: TUI 테스트는 키 시퀀스를 유지하고 기대 모델만 바꾼다.
- J6: model-display-name 테스트에 새 ID를 추가하지 않는다 (같은 형태를 이미 검사).
- J7: models.test.mjs 테스트 제목을 GPT-6.3으로 바꾼다.
- J8: 제거 모델을 쓰던 기존 사용자 설정의 이전 코드는 만들지 않는다 (R3).
- J9: 버전·CHANGELOG는 바꾸지 않는다.

## 10. 위험과 한계

- R1: `gpt-6.3-astra`의 `ultra` 근거는 openai/codex models-manager 메타데이터로, 공식 API 문서 수준이 아니다 (사용자가 알고 선택). 계정·플랜별 실제 사용 가능 여부(Codex CLI ≥0.177.1)는 미검증.
- R2: `claude-fable-5-2`, `grok-4.7`의 계정별 사용 가능 여부는 미검증. 검증은 정적 데이터와 테스트뿐이며 라이브 호출은 없다.
- R3: 예정 폐기분(`gemini-4-argon` 12-15, `gpt-5.6-sol/terra` 12-23)을 미리 제거한다. 이 모델을 저장한 기존 사용자는 기존 계약대로 카탈로그 밖 값으로 표시되어 다시 선택해야 한다.
- R4: TUI 메뉴 인덱스 분석은 코드 읽기 근거다. 다른 테스트가 순서에 묶여 있으면 `npm test`에서 드러나며, 같은 원칙으로 정리하되 Orchestrator에 보고한다.
- R5: 날짜와 출처: help.openai.com model release notes 및 ChatGPT Work & Codex, developers.openai.com/api/docs/models/gpt-6.3-astra, code.claude.com/docs/en/model-config, platform.claude.com models overview·deprecations, aistudio.google.com/docs/deprecations, docs.grok.com/docs/models (2026-12-13 Scouter 조사).
