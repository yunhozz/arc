# README 난이도 섹션과 운영 문서 Guide·Reference 재작성 구현 계획

## 개정 이력

| 버전 | 일자 | 내용 |
|---|---|---|
| v1 | 2026-12-01 | 첫 완전 초안(Planner). 승인된 short design(UD1–UD3, AJ1–AJ18, 8절 검증)을 반영. 작성자 판단 PJ1–PJ8 |

## 목표와 범위

- 근거 설계: `docs/superpowers/specs/2026-12-01-readme-ops-guide-design.md`(사용자 "승인", 2026-12-01). SHA-256: `245b7274565ff7380bd5837d2978027463b853294ce9426dc93c90f7ea9159a7`
- `README.md`
  - How ARC works의 Routing modes 그림 다음에 `### Difficulty levels`(표와 그림)를 두고, 현재 39줄의 난이도 한 문장을 대체한다(AJ1).
  - `## Upgrade` 섹션을 삭제한다. 그 안내 문구와 링크 2개는 Manage ARC 표의 Status 행으로 옮긴다(AJ5).
- `docs/harness-operation.md`
  - Contents → Guide → Reference 구조로 다시 쓴다(설계 2절, UD2=B).
  - 운영 규칙은 빼거나 바꾸지 않고 표현만 줄이며 위치를 옮긴다. 기존 제목 텍스트는 모두 유지한다(AJ4).
- 새 그림 2개: `docs/images/difficulty-levels.svg`, `docs/images/workflow-gates.svg`(설계 4절)
- 범위 밖
  - 기존 SVG 5개, `MANIFEST.sha256`, `package.json`, `tests/**`
  - `shared/skill/references/planning-common.md`와 링크된 skill references(원천)
  - 그 밖의 모든 파일

## 실행 대상

- 작업공간: `/Users/ma-24-007/Desktop/workspace/arc`
- 브랜치: `chore/task-boundary-gate`(현재 체크아웃, 사용자 명시 선택 "현재 체크아웃 그대로")
- 기준 HEAD: `219f92b40697f82294cad6e9d2541f133420e738`. 설계 저장 전에는 clean이었다.
- 정본 기록: `.git/arc/handoff/readme-ops-guide.md`
- 위험도: significant. 수준: L5 Planned. Run mode: Supervised.

## Global Constraints

- **언어와 중립성**
  - 저장소 문서와 SVG 문구는 영어로 쓴다. 한글은 0건이어야 한다.
  - 특정 호스트나 bridge 플랫폼을 가정하지 않고 플랫폼 중립으로 서술한다.
- **내용 보존**
  - 새 규칙을 추가하거나 의미를 바꾸지 않는다.
  - 반드시 남길 것: 운영 규칙, 상태·오류 코드 리터럴, 게이트·측정 ID, 경로, 명령, 수치 한도, skill 문서 링크, 기존 제목 텍스트(설계 5절)
  - 난이도 내용의 원천은 `shared/skill/references/planning-common.md`의 L0–L6 표와 기본 L5 규칙이다.
- **Markdown 형식(PJ5)**
  - 제목·표·목록 앞뒤에 빈 줄을 둔다.
  - 표마다 헤더 구분 행 `|---|`을 둔다.
  - 줄 끝 `\` 강제 줄바꿈을 쓰지 않는다.
- **SVG 스타일(AJ3)**
  - 팔레트: 글자 `#203442`, 선 `#526675`, 카드 테두리 `#b1c0c8`, 바탕 `#f4f6f5`
  - 글꼴: Arial
  - 필수 요소: `role="img"`, `<title>`, `<desc>`, 자체 밝은 바탕 `rect`
  - 스타일 참조: `docs/images/mode-standalone.svg`
- **편집 범위**
  - 편집은 작업별 허용 파일로 한정한다. 범위 밖 수정이 필요하면 멈추고 Orchestrator에 보고한다.
  - Implementer와 Tester는 Git 상태를 바꾸지 않는다.
- **검증 스크립트**
  - 일회성 검증 스크립트는 작업공간 밖 Tester 임시 위치에 두며 커밋하지 않는다.
  - Python은 `PYTHONDONTWRITEBYTECODE=1`로 실행한다.
  - suite 로그는 Tester 임시 위치에 파일로 남긴다. Node는 `--test-reporter=tap`을 쓴다.
  - 명령은 모두 포그라운드에서 실행한다.
- **커밋**
  - 작업마다 Orchestrator 수락 후 focused commit 1개를 만든다. 메시지 형식은 `type(scope): 한국어 설명`이다.
  - 실행 중 plan 개정과 작업 진행 기록은 다음 작업 커밋에 포함한다(`Plan-Revision` trailer).
  - plan 수준 기록과 마지막 작업 이후 기록은 정본 기록에만 남기고, 별도 docs 커밋을 만들지 않는다.
  - 예외는 plan 승인 후 설계와 plan을 함께 담는 최초 docs 커밋 1개뿐이다.
- **TDD:** 모든 작업에 적용하지 않는다. 두 작업 모두 사람이 읽는 문서와 그림만 바꾸며 실행 동작이 없다. 대체 검사는 "검증 스크립트 부록"의 S1–S5와 작업별 관련 테스트다.

## 가정

- A1: 테스트·fixture·manifest가 두 문서의 내용에 의존하는 범위는 다음과 같다.
  - `tests/`에 `harness-operation`이나 `docs/images`를 읽는 코드는 없다(Grep 0건).
  - `README.md`를 내용으로 읽는 테스트는 `tests/node/global-config.test.mjs:87` 하나다. Planner를 설계·spec 작성자로 적은 문구가 없는지 정규식으로 검사한다.
  - 다음 파일은 README를 바이트 단위로 복사하거나 비교할 뿐 내용은 단언하지 않는다: `manifest.test.mjs:14-27`, `release-artifact.test.mjs`, `release-artifact-process.test.mjs`, fixture `npm-sandbox.mjs`·`static-references.mjs`·`installed-layout.mjs`
  - `MANIFEST.sha256`에는 README·docs 항목이 없고, `package.json` `files`에도 docs가 없다.
- A2: 저장소에서 `README.md#upgrade`를 인용하는 곳은 없다(`docs/superpowers` 제외). 따라서 `## Upgrade`를 지워도 끊기는 링크가 없다.
- A3: 운영 문서로 들어오는 링크는 README의 7개가 전부다. 운영 문서에서 나가는 README 링크는 `../README.md#models-and-language`(현 416줄) 하나다.

---

## T1 운영 문서 Contents·Guide·Reference 재작성과 workflow-gates.svg

- **선행:** 없음(plan 승인과 docs 커밋 이후)
- **목표:** `docs/harness-operation.md`를 설계 2절의 확정 목차대로 다시 쓰고, Workflow contracts에 넣을 `docs/images/workflow-gates.svg`를 새로 만든다.
- **편집 허용 파일:** `docs/harness-operation.md`, `docs/images/workflow-gates.svg`(신규), 이 plan의 진행 기록
- **변경하지 않는 파일:** `README.md`, 기존 SVG 5개, `MANIFEST.sha256`, `package.json`, `tests/**`, skill references

**변경 내용**

1. 구조는 설계 2절 표를 그대로 따른다.
   - 신규 H2: `Contents`, `Guide`, `Reference`
   - 신규 H3: `Overview`, `Bridge contracts`
   - 기존 제목은 텍스트를 바꾸지 않고 수준만 조정한다. Guide·Reference 아래의 기존 H2는 H3로 내린다.
   - H4로 둘 제목: `Upgrade and downgrade`, `Legacy migration`, `Uninstall`, `Bridge dispatch lifecycle`(Routing modes 아래, AJ12), `Event kinds`, Bridge tool access의 하위 7개
   - `Mixed routing`은 Reference 아래 H3로 둔다.
   - H1 `How the ARC harness operates`는 유지한다.
2. `Contents`에는 H2·H3 링크만 둔다(AJ13).
3. `Overview`에는 문서 범위, Guide와 Reference를 읽는 법, 규칙의 원천(skill) 링크를 둔다. 현 1–6줄 서두의 링크를 모두 보존한다.
4. Guide 섹션은 "1–2줄 요약 → 표나 그림 → 필요하면 Reference 링크" 형식을 따른다(AJ11). Reference는 촘촘한 표를 쓰고 측정 ID를 마지막 열에 모은다.
5. 위치 이동(AJ7, AJ17)

   | 현재 위치 | 새 위치 |
   |---|---|
   | Mixed routing(35–47줄) | Reference |
   | bridge 계약 표(145–155줄) | Reference의 신규 `Bridge contracts`. Execution support에서 이 섹션으로 링크하고, bridge target rules 링크는 유지한다 |
   | Post-run detection limits(159–172줄) | Reference |
   | Bridge tool access(174–293줄) | Reference |
   | Maintenance and source map(403–420줄) | Reference |
   | Working alongside a running bridge(295–299줄) | Guide |

6. 표 변환
   - Upgrade and downgrade는 "Situation / Action" 표로 바꾼다.
   - Access mechanisms의 M1–M7은 "Mechanism / Grants / Key limits" 표로 바꾼다.
   - Working alongside a running bridge는 "Allowed / Avoid" 표로 바꾼다.
   - Execution support의 실행 행렬은 범례 기호 표로 압축하고 SVG는 만들지 않는다(AJ6).
   - Host service recovery와 환경 선언 단락은 표나 목록으로 바꾼다.
7. `Event kinds`는 묶음별 표로 정리한다. KIND 23개와 CMD·SKILL 주석은 모두 유지한다(AJ16).
8. `Workflow contracts`
   - 앞부분에 `![...](images/workflow-gates.svg)`를 넣는다.
   - L0–L6 표는 조건 ID를 포함해 원천에 가까운 형태로 유지한다(AJ15).
   - "단계가 높을수록 문서와 승인이 늘어난다"는 문장이나 화살표는 넣지 않는다(AJ18).
9. 기존 그림 `install-layout.svg`, `bridge-dispatch.svg`, `tool-access.svg`의 참조는 해당 섹션에 그대로 유지한다.
   - Implementer는 기존 SVG 5개의 문구가 재작성된 본문과 어긋나지 않는지 확인한다.
   - 어긋나면 SVG를 고치지 않고 보류한다.
10. `workflow-gates.svg` 내용(설계 4절)
    - 흐름: `Request → Orchestrator classifies → ◆documents for the level → fresh Implementer per task → fresh Tester (ordinary/significant work) → Reviewer (significant work) → accept + focused commit`
    - 점선 되돌림: `verification fails → hold, inspect, resolve, revalidate`
    - 범례: `◆ = approval`
11. 줄이는 것과 남기는 것은 설계 5절을 따른다.

**Implementer 보고 필수 항목**

- 섹션 이동표: base `219f92b4`의 `docs/harness-operation.md` 1–420줄을 빈틈없이 덮는 행으로 만든다. 열은 `옛 줄 범위 | 옛 제목 | 새 섹션(제목) | 처리 | 비고`이다.
  - 처리 값: 유지, 압축, 표로 변환, 다른 곳과 병합, 중복 제거
  - 중복 제거나 병합이면 남은 문장의 새 위치를 적는다.
- 변경 전후 줄 수(AJ14)
- S1–S4를 자체 실행한 결과(참고용이며 Tester를 대체하지 않는다)
- 기존 SVG 5개 정합성 확인 결과

**AC**

- AC1: 목차가 설계 2절 표와 일치한다. 대상은 제목 텍스트, 수준, 순서, Contents 항목(H2·H3만)이다.
- AC2(앵커 보존, S1): base의 모든 제목 텍스트와 slug가 새 문서에 남는다. 추가된 slug는 정확히 `contents`, `guide`, `overview`, `reference`, `bridge-contracts`다.
- AC3(링크, S2): 아래 링크가 모두 해석된다.
  - 운영 문서의 상대 링크와 이미지: 내부 `#` 링크, `../README.md#models-and-language`, `coordination-common.md#composite-platform-role-dispatch`, 4개 플랫폼의 `planning.md#full-auto-run-mode`, 4개 플랫폼의 `coordination.md#bridge-target-rules`, 그림 4개
  - README의 운영 문서 링크 7개(T1 시점)
- AC4(규칙 누락 대조, S3): base 대비 집합 차이(base − new)가 모든 범주에서 0이다.
  - 범주: 백틱 토큰, 게이트·측정 ID, 단위가 붙은 수치, KIND 이름
  - 새 문서의 Event kinds에 KIND 23개가 있다.
- AC5(SVG, S4): `workflow-gates.svg`가 XML로 파싱되고 `role="img"`, `<title>`, `<desc>`, 바탕 `rect`가 있다. `qlmanage` 썸네일에서 글자 잘림·겹침이 없다.
- AC6(언어, S5): 운영 문서와 `workflow-gates.svg`에 한글이 0건이다.
- AC7: 섹션 이동표가 1–420줄을 빈틈없이 덮는다. `git status --porcelain`에서 바뀐 파일은 허용 파일뿐이다.
- AC8: 형식 규칙(빈 줄, 헤더 구분 행, `\` 없음)을 지킨다.

**관련 테스트와 이유**

- 없음. `tests/`에서 `harness-operation`·`docs/images`를 읽는 테스트가 없다(A1). manifest·package에도 docs 항목이 없다.
- 대체 검사: S1–S5(아래 부록)

**Tester(fresh, `mode: task`)**

- 실행할 것: S1, S2(운영 문서와 README), S3, S4(`workflow-gates.svg`), S5(운영 문서와 SVG), AC7 확인
- 판정: AC1–AC8마다 pass, mismatch, unverified
- `qlmanage`가 실패하면 AC5 렌더링 항목을 unverified로 보고한다. Orchestrator가 다른 확인 방법을 정한다.

**의존하는 소비자**

- `README.md`의 운영 문서 링크 7개(14·39·62·75·79줄). 앵커를 보존하므로 README는 수정하지 않는다.
- 테스트, fixture, golden, manifest, 생성물: 없음(A1)

**보류 조건**

- 규칙을 의미 변경 없이 줄일 수 없는 경우
- 설계 2절의 배치가 본문 사실과 충돌하는 경우
- 기존 SVG가 본문과 어긋나는 경우
- 위 경우 멈추고 Orchestrator에 보고한다.

**커밋:** `docs(harness): 운영 문서를 Contents·Guide·Reference 구조로 재작성`

---

## T2 README 난이도 섹션 추가, Upgrade 섹션 삭제, difficulty-levels.svg

- **선행:** T1 수락·커밋. README 링크가 재작성된 앵커를 가리키므로 T1 결과를 기준으로 검증한다.
- **목표:** README에 7단계 난이도 섹션(표와 그림)을 넣고 `## Upgrade`를 삭제한다. 그 내용은 Status 행으로 옮긴다.
- **편집 허용 파일:** `README.md`, `docs/images/difficulty-levels.svg`(신규), 이 plan의 진행 기록(T1 기록 포함)
- **변경하지 않는 파일:** `docs/harness-operation.md`, 기존 SVG, `MANIFEST.sha256`, `package.json`, `tests/**`

**변경 내용**

1. 현 39줄의 난이도 문장을 `### Difficulty levels` 섹션으로 대체한다. 위치는 How ARC works 아래, 36–37줄 그림 다음이다.
   - 본문은 설계 3절 초안을 그대로 쓰고 표에 헤더 구분 행만 더한다. 열은 `Level | Fits when | Flow`다(AJ2). U/F/A 조건 ID와 `Bounded`는 넣지 않는다.
   - 그림은 `![Difficulty levels](docs/images/difficulty-levels.svg)`이다.
   - 끝 문장은 "When no level's conditions all hold, the level is L5 Planned. See [workflow contracts](docs/harness-operation.md#workflow-contracts) ..."이다.
   - 초안 문구를 고치면 원천 대비 이유를 보고한다.
2. `## Upgrade`(77–79줄)를 삭제한다.
3. Status 행을 다음 문구로 바꾼다. "Check installed platforms, settings, diagnostics, and version. Select Upgrade to update and reapply the current configuration. See [upgrade and downgrade](docs/harness-operation.md#upgrade-and-downgrade) · [legacy migration](docs/harness-operation.md#legacy-migration)."
4. `## Models and language` 제목은 유지한다(AJ8). 나머지 섹션은 바꾸지 않는다.
5. `difficulty-levels.svg`(설계 4절)
   - L0–L6 카드 7개를 가로로 배치하고 카드마다 단계별 칩을 둔다.
   - 승인 지점에는 ◆를 붙인다: L1 question+method, L3 scope, L4 short design, L5 plan, L6 spec+plan. L0와 L2에는 ◆가 없다.
   - 범례는 `◆ = approval`이다.

**AC**

- AC1: 난이도 섹션이 설계 3절 초안과 일치한다(표 7행, 그림, L5 기본 규칙, workflow contracts 링크). 39줄의 옛 문장은 남아 있지 않다.
- AC2: `## Upgrade`가 없다. Status 행에 위 문구와 링크 2개가 있다. `Models and language` 제목이 그대로 있다.
- AC3(S2): README의 상대 링크와 이미지가 모두 해석된다.
  - 운영 문서 7개 fragment
  - models.toml 4개, SKILL.md 4개, 그림 3개
  - 운영 문서의 `../README.md#models-and-language`
- AC4(S4): `difficulty-levels.svg`가 XML로 파싱되고 `role="img"`, `<title>`, `<desc>`, 바탕 `rect`가 있다. 썸네일에서 잘림·겹침이 없다. 카드 7개와 ◆ 위치가 위 5항과 일치한다.
- AC5(S5): README와 SVG에 한글이 0건이다. 난이도 섹션에 특정 플랫폼이나 경로 가정(`Claude|Codex|Gemini|Grok|bridge|native`)이 0건이다.
- AC6: 관련 테스트에 새 실패가 없다. 실패가 있으면 base `219f92b4` 기준선과 테스트 이름 단위로 비교한다.
- AC7: `git status --porcelain`에서 바뀐 파일은 허용 파일뿐이다. 형식 규칙을 지킨다.

**관련 테스트와 이유**

| 테스트 | 이유 |
|---|---|
| `tests/node/global-config.test.mjs` | 87줄에서 README를 내용으로 읽고 Planner 작성자 문구를 정규식으로 검사한다. 새 난이도 표 문구가 정규식에 걸리지 않는지 확인한다 |
| `tests/node/manifest.test.mjs` | README를 manifest에 없는 파일로 다룬다. README 변경 후에도 목록에 없어야 한다 |
| `tests/node/release-artifact.test.mjs`, `tests/node/release-artifact-process.test.mjs` | release 입력에 README 바이트를 복사하고 비교한다 |

명령. 로그는 Tester 임시 위치에 둔다.

```
node --test --test-reporter=tap tests/node/global-config.test.mjs tests/node/manifest.test.mjs tests/node/release-artifact.test.mjs tests/node/release-artifact-process.test.mjs > <log-dir>/t2-node.tap 2>&1
node scripts/update-manifest.mjs --check > <log-dir>/t2-manifest.log 2>&1
```

추가로 대체 검사 S2(README와 운영 문서), S4(`difficulty-levels.svg`), S5를 실행한다.

**Tester(fresh, `mode: task`)**

- 위 명령과 S2·S4·S5를 실행하고 AC1–AC7을 판정한다.
- AC1의 의미 동등성은 원천과 대조하는 Reviewer 항목(최종 검증 3)이다. Tester는 초안과의 문자 일치만 확인한다.

**의존하는 소비자**

- 위 관련 테스트 4개
- fixture `tests/node/fixtures/{npm-sandbox,static-references,installed-layout}.mjs`(README 복사만 하므로 변경 불필요)
- 운영 문서의 `../README.md#models-and-language`(제목 유지)
- `MANIFEST.sha256`(README 미등재라 no change)

**보류 조건**

- 설계 초안의 표 문구가 원천과 어긋나 수정이 의미 판단을 요구하는 경우
- 관련 테스트의 정규식에 걸려 문구를 바꿔야 하는 경우
- 위 경우 멈추고 보고한다.

**커밋:** `docs(readme): 난이도 섹션 추가와 Upgrade 섹션 정리`

---

## 의존

- 순서: T1 → T2(직렬)
- 두 작업이 겹치는 파일은 plan 진행 기록뿐이다. T2는 `docs/harness-operation.md`를 바꾸지 않으므로 최종 단계의 재변경 파일은 없을 것으로 예상한다.

## 검증

### 작업 수락 흐름

- 작업마다 Implementer → fresh Tester(`mode: task`) → Orchestrator 수락 → focused commit 순서로 진행한다.
- Tester가 실패를 보고하면 Implementer → 같은 Tester 재검을 거친다.
- Reviewer는 작업별 검사가 아니다.

### 최종 검증(모든 작업 수락·커밋 후, 1회)

1. **final-mode Tester(fresh)**
   - 실행 위치: 실행 대상의 검증된 HEAD
   - 시작과 끝에 `git status --porcelain`을 기록한다.
   - 실행할 계약 테스트

     ```
     PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests.test_harness_contract > <log-dir>/final-contract.log 2>&1
     ```

   - 실행할 검사 스크립트

     ```
     node scripts/update-manifest.mjs --check
     node scripts/update-role-policy.mjs --check
     node scripts/check-installer-parity.mjs --complete
     ```

   - 재변경 파일의 관련 테스트: 예상 목록은 없음이다. Orchestrator가 `git diff --name-only <T1 commit> HEAD`로 계산한다. T1 파일이 T2 이후 바뀌었다면 S1–S4를 다시 실행한다.
   - 전체 문서 검사 1회: S1–S5를 최종 HEAD에서 다시 실행한다.
   - 실패가 있으면 base `219f92b4`의 실패 집합과 이름 단위로 비교한다. 새 실패는 Implementer → Tester로 처리한다.
2. **트리거 잠정 판단(대체 검사 없음)**
   - (1) 공유 모듈: 변경 파일은 사람이 읽는 문서와 그림뿐이다. README 내용 소비자(global-config 테스트)는 T2 관련 테스트로 이미 실행한다. 해당 없음.
   - (2) 외부 통합: base 이후 merge, rebase, cherry-pick이 없다. 해당 없음.
   - (3) manifest·lockfile·설정 변경: 없음. 해당 없음.
   - (4) 공개 인터페이스나 인용되는 파일 변경: 운영 문서 앵커는 보존한다. 삭제하는 README `#upgrade`는 인용처가 없다(A2). 해당 없음.
   - 대체 검사 목록: 없음
   - 전체 회귀: 제안하지 않는다. 문서만 바꾸고 트리거가 없으며, 내용 소비자는 관련 테스트로 이미 다룬다.
3. **최종 Reviewer 1회(전체 변경)**
   - 시작 조건: final-mode Tester 작업이 끝난 뒤
   - 확인할 것
     - T1 섹션 이동표로 옛 위치와 새 위치를 대조해 의미 왜곡이나 규칙 누락이 없는지(설계 8.4)
     - README 난이도 표와 `shared/skill/references/planning-common.md`의 L0–L6 표, 기본 L5 규칙의 의미가 같은지(설계 8.5)
     - 플랫폼 중립성
     - 두 새 SVG의 내용이 규칙과 정확히 맞는지(◆ 위치, Tester·Reviewer 조건)
     - 기존 SVG 5개와 본문의 정합성
     - 압축이 설계 5절을 지켰는지
   - Reviewer 지적은 Implementer → Reviewer로 재검한다(Tester 재배정 없음). 수정은 재검이 끝날 때까지 미커밋으로 두고, 수락 후 follow-up 커밋 1개로 만든다.

### 검증 스크립트 부록(일회성, Tester 임시 위치, 커밋하지 않음)

공통: base는 `git show 219f92b40697f82294cad6e9d2541f133420e738:<path>`로 읽는다. slug는 GitHub 규칙으로 계산한다.

- 소문자로 바꾸고 백틱을 제거한다.
- `[^\w\- ]`를 제거하고 공백을 `-`로 바꾼다.
- 같은 slug가 반복되면 `-1`, `-2`를 붙인다.
- 코드 펜스 안의 줄은 제외하고, `<a id="...">`는 앵커로 포함한다.

- **S1 앵커 보존(운영 문서):** base와 new의 제목 텍스트 집합, slug 집합을 계산한다.
  - 판정: base 제목 텍스트 ⊆ new, base slug ⊆ new, new − base = `{contents, guide, overview, reference, bridge-contracts}`
  - 제목 수준 변화는 목록으로 출력한다(AC1 대조용).
- **S2 링크 해석:**
  - `README.md`와 `docs/harness-operation.md`에서 `](target)` 링크와 이미지를 모두 뽑는다. `http(s):`와 `mailto:`는 제외한다.
  - 파일 기준 상대 경로가 존재하는지 확인한다.
  - fragment가 있으면 대상 `.md`의 앵커 집합에 있는지 확인한다. 같은 문서 `#frag`는 자기 문서로 확인한다.
  - 해석 실패 목록과 링크 수를 보고한다.
  - 필수 대상: README → 운영 문서 7개, `../README.md#models-and-language`, `coordination-common.md#composite-platform-role-dispatch`, 4개 플랫폼 `planning.md#full-auto-run-mode`, 4개 플랫폼 `coordination.md#bridge-target-rules`
- **S3 규칙 누락 대조(운영 문서):** 범주마다 base − new를 계산한다. 모두 0이어야 한다.
  - 백틱 스팬: `` `[^`\n]+` ``
  - ID: `\b(?:G|GG|GK|SX|SC|M)\d+\b`, `\bB\d+\b`, `\bMI-\w+`, `\bR-\d+\b`, `\bN1\b`, `\bC\d+\b`, `\bD-\w+`
  - 단위 수치: `\b\d+(?:\.\d+)?\s?(?:ms|s|seconds?|minutes?|hours?|KB|MB|MiB|GB|bytes?|lines?|characters?|attempts?|times|%)(?!\w)`
  - KIND: base `### Event kinds`부터 다음 제목까지에서 표 행 첫 열의 토큰. new에서 같은 토큰 수가 23인지도 확인한다.
  - 차이가 0이 아니면 항목을 출력하고 mismatch로 판정한다.
- **S4 SVG:** `xml.etree.ElementTree.parse`로 파싱한다. 루트의 `role="img"`, `{http://www.w3.org/2000/svg}title`·`desc`, `rect`가 있는지 확인한다.
  - 렌더링: `qlmanage -t -s 1600 -o <tmp-dir> <svg>`로 만든 PNG를 육안으로 확인한다(글자 잘림·겹침, 팔레트).
  - 도구가 실패하면 unverified로 보고한다.
- **S5 한글과 중립성:** 대상 파일에서 `[가-힣ᄀ-ᇿ㄰-㆏]`를 검색해 0건이어야 한다. README `### Difficulty levels` 구간에서 `Claude|Codex|Gemini|Grok|bridge|native`도 0건이어야 한다.

## 진행 기록

| 작업 | 상태 | Implementer | Tester(mode) | 판정 | 커밋 | 비고 |
|---|---|---|---|---|---|---|
| T1 | 수락 | b731a44d (bridge) | 522cee49 (task) | AC1–AC8 proven (AC5 렌더링은 호스트 확인) | 이 커밋 | 419→483줄, 단어 6,960→6,827 |
| T2 | 수락 | f7620719 (bridge) | 7a54e828 (task) | AC1–AC7 proven (AC4 렌더링은 호스트 확인, 그림 한 줄 배치 재작성) | 이 커밋 | 관련 테스트 154 pass |
| 최종 Tester | 완료 | — | 67046d71 (final) | F1–F4 proven (contract 34 pass, manifest·role-policy·parity, S1–S5) | — | — |
| 최종 Reviewer | 승인 가능 | 6e8f5f17 (수정) | — | F1–F4·N1–N4·Q1 해결 | 이 커밋 | 사용자 "전부 반영" |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | 작업을 2개로 나눈다(T1 운영 문서 + `workflow-gates.svg`, T2 README + `difficulty-levels.svg`) | 그림과 참조 문서를 함께 두면 각 커밋이 자기 완결적이다 |
| PJ2 | T1 관련 테스트는 "없음"으로 두고 S1–S5로 대체한다 | tests·manifest·package가 운영 문서와 docs 이미지를 읽지 않는다 |
| PJ3 | `test_harness_contract`는 최종 단계에서만 실행한다 | 두 문서를 읽지 않으므로 task mode 관련 테스트가 아니다 |
| PJ4 | `global-config.test.mjs`를 T2 관련 테스트에 넣는다 | 87줄이 README 내용을 정규식으로 검사한다 |
| PJ5 | Markdown 형식 규칙을 Global Constraints에 넣는다 | 2026-11-21 plan v2의 사용자 지시 관례 |
| PJ6 | S3의 KIND 추출은 Event kinds 표 첫 열로 한다 | 대문자 토큰 일반 규칙은 오탐이 많다 |
| PJ7 | S1–S5를 최종 HEAD에서 1회 다시 실행한다 | 두 문서가 함께 정합한지 확인하는 저비용 교차 확인 |
| PJ8 | 명령은 `node scripts/...`로 직접 호출한다 | 실행자 환경 차이를 피한다 |
