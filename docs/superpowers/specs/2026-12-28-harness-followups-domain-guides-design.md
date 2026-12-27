# ARC 하네스 후속 작업과 분야별 안내서 설계

- 버전: **v6** (v5에서 바뀐 것: 재검토 지적 F4를 반영해 3.4의 실행 파일 이름 변경 절차를 고침. v4에서 바뀐 것: 재검토 지적 F3을 반영해 3.4와 7절에 실행 파일의 이름 변경을 더함. v3에서 바뀐 것: 최종 검토 지적 F1, F2를 반영해 3.2, 3.4, 7절, 8.1, 10절을 보완. v2에서 바뀐 것: W2로 기대값이 바뀌는 `grok-bridge.test.mjs`를 8.1과 9절에 더함. v1에서 바뀐 것: 7절 `coordination-common.md:333` 문안의 "there"를 대상이 분명한 표현으로 바꿈)
- 작성일: 2026-12-28
- 기준: branch `feat/harness-flow-multi-plan`, HEAD `e647190175a861519d718fc053bc77a58e5c6b0d`
- 난이도: Architectural, 위험: significant
- 계획 문서(예정): `docs/superpowers/plans/2026-12-28-harness-followups-domain-guides.md`

## 1. 배경과 목표

| ID | 지금의 문제 | 끝났을 때의 결과 |
|---|---|---|
| W1 | task 지문에 index가 들어가서 Tester 전에 파일을 stage해야 한다. 같은 폴더에서 bridge가 실행 중이면 stage가 bridge의 변경으로 기록된다. | task 검사는 stage 없이 진행한다. 구현 파일은 수락 직전에만 stage한다. |
| W2 | native routing 역할이 실제로 어느 revision의 프로필로 실행됐는지 결과에서 확인할 수 없다. | 역할이 최종 보고 첫 줄에 revision을 적고, Orchestrator가 이를 비교한다. |
| W3 | 설계와 확인 지침이 웹, 앱, 터미널, 라이브러리 중심이다. 게임, 데이터, AI, 인프라, 임베디드 작업에서 정할 것과 확인 방법이 빠지기 쉽다. | 공통 절차 1개와 분야별 안내서 7개를 설계와 확인에 쓴다. |
| W4 | 최종 검토를 통과한 후속 수정을 커밋하면 HEAD만 바뀌었는데도 `status`가 `cooperative.verification-stale` hold로 남는다. | 검토한 내용을 그대로 커밋했다면 hold되지 않는다. 내용이 달라졌다면 지금처럼 hold된다. |

W4의 원인은 확인됐다. 직전 workflow의 마지막 final 검토 지문은 `fcbb9fe8…`, 커밋 뒤 final 지문은 `86f0617f…`이다. `target.head`만 후속 커밋의 부모 `7f124d27`로 바꿔 다시 계산하면 `fcbb9fe8…`와 같다.

## 2. 범위

**범위 안**: W1, W2, W3, W4와 그에 따른 테스트, 고정값, 생성물, 운영 문서 두 판(한국어, 영어).

**범위 밖**
- push, merge, 배포, 설치된 ARC의 재설치
- UI 규칙 파일, `src/runtime/ui-evidence.mts`, `src/runtime/ui-skills.mts`, superpowers 원문
- 이미 끝난 옛 workflow의 state 수정
- bridge의 변경 감지 방식과 sandbox 권한
- 분야별 새 도구나 skill 설치

## 3. W1: task 지문에서 index 제외

### 3.1 현재 동작
- `readCooperativeChanges`는 task마다 `{scope,taskId,target(head 제외),paths,index,rows}`를 만들고 그 전체로 지문을 계산한다(`src/runtime/verification.mts:328-330`).
- 추적 중인 파일이 작업 폴더에 없으면 `{path,deleted:true}` 행을 넣는다(`verification.mts:321`). 삭제를 stage하면 이 행은 사라진다. 목록을 `ls-files --cached --others --exclude-standard`에서 얻기 때문이다(`verification.mts:307`).
- 따라서 index만 빼면 삭제와 이름 변경의 지문은 stage 전후에 여전히 다르다. 삭제 행도 함께 빼야 한다.

### 3.2 새 계산
`src/runtime/verification.mts`에 함수를 하나 추가한다.

```ts
export function taskFingerprint(snapshot){
 const {index,rows,...rest}=snapshot;
 return fingerprintRequest({...rest,rows:rows.filter(row=>!row.deleted)});
}
```

- `verification.mts:330`과 `src/runtime/cooperative.mts:238`의 두 계산(`fingerprint`, `prior.postCommitFingerprint`)이 이 함수를 쓴다.
- `taskSnapshots`와 `commit.snapshot`의 저장 형식은 그대로다. `index`, `rows`, 삭제 행을 계속 저장한다. 겹치는 이전 커밋을 연결하는 `cooperative.mts:234-239`가 `index`와 `rows`를 모두 쓰기 때문이다.
- `final` 계산(`verification.mts:333-335`)과 `transitionSnapshot`(`:332`)은 바꾸지 않는다.

| 변경 | stage 전, stage 후, 커밋 후의 task 지문 |
|---|---|
| 새 파일, 내용 수정, 삭제, 이름 변경, 실행 권한 변경 | 셋 다 같다 |
| 내용, 권한, 존재 여부가 다시 바뀜 | 달라진다 |

**실행 권한을 무시하는 저장소(`core.fileMode=false`)**: `git diff`가 index와 작업 파일의 권한 차이를 알리지 않으므로, 3.3의 검사만으로는 검사 뒤에 index에서만 바뀐 실행 권한을 막지 못한다. 이 저장소에서만 index의 실행 권한을 task 지문에 넣는다.
- `readCooperativeChanges`가 같은 runner로 `git config --type=bool --get core.fileMode`를 읽는다. 출력이 `false`일 때만 적용한다. 값이 없으면(종료 코드 1) Git의 기본값인 `true`로 본다. 그 밖의 실패는 오류로 끝낸다.
- 적용할 때 index에서 `100755`인 경로의 task 행에 `indexMode:'100755'`를 더한다. `100644`이거나 index에 없는 새 파일의 행은 그대로다. 이 설정에서는 새 파일이 `100644`로 stage되므로 stage 전후의 지문이 같다.
- 이 필드는 `taskSnapshots`의 행에만 넣는다. `final` 계산과 `transitionSnapshot`은 바꾸지 않는다.
- 이 설정에서 `100755` 파일을 가진 옛 커밋 기록은 전환 뒤 새 지문과 맞지 않아 hold될 수 있다. 3.5의 Tester 재검사로 풀린다.

### 3.3 stage한 내용과 검사한 내용이 같다는 보장
지문이 index를 보지 않아도(3.2의 실행 권한 예외 제외) 다음 검사가 다른 내용의 수락과 커밋을 막는다. 이 코드는 바꾸지 않는다.
- 수락과 커밋을 준비할 때 `validateGitPreflight`가 범위 안의 unstaged, untracked 파일을 거부한다(`src/runtime/acceptance.mts:82-84`, `:110`, `src/runtime/git-evidence.mts:438-443`).
- 다른 task의 파일이 stage되어 있으면 `Index includes another task changes`로 hold한다(`acceptance.mts:52-58`, `:84`, `:111`).
- 커밋 기록 때 index tree와 커밋 tree를 비교한다(`acceptance.mts:129`).

### 3.4 예외와 순서
- **Git이 무시하는 파일**을 새로 추가하거나 추적에서만 빼는 경우에는 목록에 나타나는지가 stage에 따라 달라진다. 이런 경로는 지문을 읽기 전에 stage한다. 잊으면 수락 때 지문이 달라 hold되므로 잘못 통과하지 않는다(`acceptance.mts:41`).
- **파일과 폴더가 서로 바뀐 경로**: stage하기 전에는 지문을 읽을 수 없어 오류로 끝난다. 없어진 경로와 새 경로를 모두 지문을 읽기 전에 stage한다.
- **대소문자만 바뀐 이름**: `core.ignorecase=true`에서는 stage 전후의 경로 표기가 달라 지문이 달라진다. 지문을 읽기 전에 stage한다. 잊으면 수락 때 hold된다.
- **`core.fileMode=false`에서 실행 권한 변경**: index에서만 바꿀 수 있으므로 지문을 읽기 전에 stage한다.
- **`core.fileMode=false`에서 실행 파일의 이름 변경**: `git add -A`로 stage하면 새 경로가 `100644`로 들어가 실행 권한이 빠진다. 작업 폴더에서 이미 이름을 바꿨다면 `git mv`는 원본이 없어 실패한다. 지문을 읽기 전에 두 경로를 stage하고 새 경로에 `git update-index --chmod=+x`를 적용하면 권한이 유지되고 지문에도 들어간다.
- **검사 결과 기록 순서**: 검사 결과는 준비 때의 HEAD가 현재 HEAD와 같아야 현재 증거로 남는다(`verification.mts:273`). 실행 중인 task 검사 결과를 모두 기록한 뒤 다른 task를 커밋한다.
- **효과의 범위**: Tester는 다른 task의 stage나 커밋을 기다리지 않는다. 커밋은 지금처럼 실행 중인 bridge가 끝난 뒤 한 번에 하나씩 한다.

### 3.5 옛 상태 처리
runtime이 바뀌면 기존 workflow는 `cooperative.versions`로 hold된다(`src/runtime/evaluate.mts:143`). 사용자가 승인한 version transition을 기록할 때 `applyVersionTransition`(`verification.mts:66-82`)이 커밋마다 다음을 한다.

1. `latest = snapshotConnections의 마지막 snapshot, 없으면 snapshot`을 고른다.
2. `fingerprintRequest(latest) === postCommitFingerprint`일 때만 변환한다. 이 조건은 저장된 snapshot이 저장된 지문의 근거임을 보인다.
3. `postCommitFingerprint`를 `taskFingerprint(latest)`로 바꾸고, `snapshotConnections`에 `{commit, requestId, snapshot: latest, fingerprint: 새 값}`을 더한다. `commit`은 그 커밋 자신의 SHA(`commit.commit`), `requestId`는 transition 요청의 ID다.

- 변환은 작업 폴더를 읽지 않는다. 현재 파일이 바뀌었다면 변환 뒤에도 지문이 달라 hold된다.
- 이미 새 값이거나, snapshot이 없거나, 조건 2가 맞지 않으면 그대로 둔다. 변환하지 못한 task는 `cooperative.verification-stale`로 hold된다. Tester가 등록된 검사를 현재 지문으로 다시 통과시키면 풀린다(`evaluate.mts:158-162`).
- 저장된 task 검사의 옛 지문은 바꾸지 않는다. 최초 final 검토의 조건은 `commit.fingerprint`와 검사 지문을 서로 비교하고 `postCommitFingerprint`만 현재 값과 비교한다(`verification.mts:252`). 그래서 변환 뒤에도 성립한다.
- 버전 문자열 `cooperative-9`는 유지한다. 바꾸면 `incompatible-version`이 되어 진행 중인 workflow를 이어 갈 수 없다(`verification.mts:27-49`).
- 이전 runtime으로 되돌리면 새 지문이 맞지 않아 hold될 수 있다. 잘못 통과하지는 않는다.

## 4. W4: 후속 수정 커밋 뒤의 status

### 4.1 현재 동작
`status`는 final 검토의 지문을 현재 `final` 지문과 비교한다(`evaluate.mts:163`). `final` 지문에는 HEAD가 들어간다(`verification.mts:335`). 후속 수정은 stage한 상태로 검토하고 커밋은 그 뒤에 하므로, 내용이 같아도 HEAD가 바뀌어 항상 달라진다.

### 4.2 새 동작
`status`에서만, 마지막 커밋이 기록된 후속 수정 커밋일 때 "커밋 직전의 HEAD로 계산한 final 지문"을 한 번 더 비교한다.

**1단계. 대상 찾기** (`verification.mts`에 추가)

`committedFinalCorrection(state)`는 다음이 모두 맞을 때만 `{parent, finalFingerprint}`를 돌려주고, 하나라도 다르면 `null`을 돌려준다.
- 마지막 커밋의 `observationSource`가 `local-git`이다(`acceptance.mts:134`).
- 그 커밋이 `state.target.head`와 같다.
- 그 task에 `followUp`이 있다.
- 커밋의 `acceptanceId`가 가리키는 수락 기록에 `finalFingerprint`와 `descriptor.parent`가 있다(`acceptance.mts:82`, `:86`).

**2단계. 다시 계산하기** (`readCooperativeChanges`)

대상이 있으면 같은 관찰에서 얻은 index와 rows로 `finalBeforeCommit`을 추가로 돌려준다. 없으면 이 키를 만들지 않는다.

```ts
finalBeforeCommit=fingerprintRequest({scope:'final',
 target:{...state.target,head:correction.parent},
 index:indexRows.filter(includes),rows:rows.filter(includes)})
```

**3단계. 비교하기** (`evaluate.mts:163`의 final 비교)

final 검사의 지문은 다음 중 하나일 때 현재 값으로 본다.
- `c.changeFingerprint === changes.final`(지금과 같음)
- `c.operation === 'review'`이고, `c.changeFingerprint === correction.finalFingerprint`이며, `changes.finalBeforeCommit === correction.finalFingerprint`

`c.stale`, `c.status !== 'passed'`, 열린 finding에 대한 조건은 그대로 적용한다.

### 4.3 약해지지 않는 이유
- 비교하는 세 값, 즉 검토한 지문, 수락한 지문, 지금 다시 계산한 지문이 모두 같아야 한다. 파일이나 index가 한 바이트라도 바뀌면 다시 계산한 값이 달라진다.
- 다음은 계속 `changes.final`만 쓴다: 검사와 검토 준비, finding 해결(`verification.mts:203`), 최초 final 검토(`verification.mts:252`), 후속 task의 수락과 커밋 준비(`acceptance.mts:27-39`, `:59`).
- 저장 형식은 바뀌지 않는다. 이미 저장하는 `acceptance.finalFingerprint`, `acceptance.descriptor.parent`, `commit.acceptanceId`만 읽는다.

### 4.4 경우별 결과

| 경우 | `status` 결과 |
|---|---|
| 후속 수정 1회를 검토한 그대로 수락하고 커밋 | 이 이유로 hold되지 않는다 |
| 후속 수정과 커밋이 여러 번, 모든 검토의 descriptor(`paths` 포함)가 같음 | 앞 검토는 같은 descriptor의 뒤 검토로 대체되고(`evaluate.mts:163`) 마지막 커밋이 비교된다. hold되지 않는다 |
| 여러 번이지만 검토마다 `paths`가 다름 | 앞 검토가 대체되지 않아 hold된다. 지금과 같다. 지침에 같은 `paths`를 쓰라는 문장을 넣는다 |
| 수정 없이 끝남 | HEAD가 그대로라 지금도 hold되지 않는다 |
| 후속 수정 커밋에 진행 기록이 함께 들어감 | 승인 문서는 final 지문에서 빠지므로(`verification.mts:333-335`) hold되지 않는다 |
| 진행 기록만 담은 별도 문서 커밋을 마지막에 직접 만듦 | HEAD가 상태와 달라 `cooperative.target` hold가 된다(`evaluate.mts:141`). 지금과 같다. 진행 기록은 후속 수정 커밋에 함께 넣는다 |
| 검토 뒤 파일이나 index가 바뀜 | hold |
| 후속 커밋 뒤 검토하지 않은 다른 task를 커밋 | 마지막 커밋이 후속 수정이 아니므로 hold |
| 상태 밖에서 커밋을 추가 | `cooperative.target` hold |
| 검토가 stale이거나 통과하지 않음 | hold |

### 4.5 이미 끝난 옛 workflow
이번 수정으로 직전 작업의 hold는 풀리지 않는다.
- 이 브랜치에 새 커밋이 생기면 기록된 HEAD(`e6471901`)와 달라 `cooperative.target` hold로 보인다.
- HEAD가 같더라도 새 runtime에서는 `cooperative.versions` hold가 된다. version transition을 기록하면 모든 final 검사가 stale이 되므로(`verification.mts:66-82`), 새 final 검토를 하기 전까지 `cooperative.verification-stale`로 남는다.
- 그 작업 자체는 이미 완료됐다. state를 손으로 고치지 않는다.

### 4.6 W1과의 순서
W1과 W4는 `verification.mts`의 `readCooperativeChanges`, 같은 테스트 파일, 같은 해시 고정값을 고친다. W1을 끝낸 뒤 W4를 한다. 동시에 진행하지 않는다.

## 5. W2: routing 역할 파일의 revision 한 줄

### 5.1 문구와 위치
`src/runtime/role-dispatch-policy.mts`의 `revisionTag`(`:149`) 옆에 `revisionBodyLine(revision)`을 추가한다. 결과는 다음 한 줄이다.

```text
ARC routing revision: `<rev>`. Write `arc-routing rev: <rev>` as the first line of your final report.
```

- `<rev>`는 기존 규칙 `/^[A-Za-z0-9._-]{1,128}$/`을 따른다. 따옴표 대신 백틱을 써서 TOML escape가 필요 없게 한다.
- claude, gemini, grok: frontmatter를 닫는 `---` 줄 바로 뒤에 `줄바꿈 + 문구 + 줄바꿈`을 넣는다. 설치된 파일에서는 `# <Role>` 제목 앞의 별도 문단이 된다.
- codex: `developer_instructions = """` 줄 바로 뒤에 `문구 + 줄바꿈 + 줄바꿈`을 넣는다. 값이 여러 줄 문자열이 아니면 기존 태그 실패와 같은 오류 형식으로 거부한다. 설치 원본은 항상 여러 줄 문자열이다(`lib/platforms/formats/codex-markdown.mjs:44-45`).
- 파일의 줄바꿈 형식(LF, CRLF)을 유지한다.
- description 태그, 정책 관리 블록, standalone 역할 파일은 바꾸지 않는다. 설치 marker의 해시는 지금처럼 이름을 바꾼 뒤의 바이트로 계산한다(`lib/installer/role-routing.mjs:229`).

### 5.2 결과 비교

| 최종 보고의 줄 | Orchestrator의 처리 |
|---|---|
| lease의 revision과 같음 | 계속한다 |
| 다름 | terminal event를 기록하고 결과를 받지 않는다. 역할을 `native_profile_reload_unverified`로 hold하고, 파일 변경이 있으면 Stop and inspect를 따른다 |
| 없음 | 실행한 프로필을 미확인으로 기록한다. 이것만으로 hold하지 않는다 |

- 이 줄은 역할의 자기 보고(`operator-attested`)다. spawn 전의 기존 비교를 대신하지 않는다.
- bridge에서는 supervisor의 프로필 해시 비교(`src/runtime/role-supervisor.mts:603`)가 근거다. 이 줄은 참고만 한다.
- 사용자에게 전하는 글에서는 이 줄을 뺀다.

## 6. W3: 분야별 안내서

### 6.1 파일과 틀
`shared/skill/references/domains/`에 영어 파일 8개를 만든다: `common.md`, `game.md`, `data.md`, `ai.md`, `backend.md`, `infra.md`, `embedded.md`, `library.md`. 각 파일은 4,000바이트 이하다. 기존 설치 코드는 `shared/skill` 아래 파일을 설치하므로(`lib/installer/manifest.mjs:21,24`) 설치 코드는 바꾸지 않는다.

분야별 7개 파일은 다음 틀을 똑같이 쓴다.

```markdown
# <Domain> guide

This guide adds to ARC rules and relaxes none of them.

## Applies to
## Settle in design
## Checks and evidence
## Hard to test first
## Environment limits
## Risks that need approval
```

`Hard to test first`는 테스트를 먼저 쓰기 어려운 부분과 그 대신 먼저 고정할 것을 적는다. 새로운 TDD 면제를 만들지 않으며, 기존 면제 조건만 적용된다고 적는다.

### 6.2 `common.md` 전체 문안

```markdown
# Domain guides

Orchestrator reads this file before assigning design work and before a Small briefing. A guide adds questions, evidence and limits for one domain. It relaxes no ARC rule: approvals, TDD, required checks, role permissions and the preservation rule apply unchanged.

## Choose

Choose by what the request changes. Use at most two guides: first the domain whose failure costs the user most, then the next one. Name any further matching domain in the brief as an open point for Architect.

| Changed work | Guide |
|---|---|
| Game rules, engine scenes, rendering, assets or frame timing | [game](game.md) |
| Data pipelines, analysis, notebooks, reports or datasets | [data](data.md) |
| Model training, inference, prompts, agents or evals | [ai](ai.md) |
| Server APIs, jobs, queues, persistence or migrations | [backend](backend.md) |
| Cloud resources, CI/CD, containers, networking or deployment configuration | [infra](infra.md) |
| Firmware, drivers, boards, sensors or robots | [embedded](embedded.md) |
| Packages, SDKs, command-line tools, plugins, compilers or performance work | [library](library.md) |
| Web, app or terminal screens only | none; the UI rules apply |
| Documents or policy only | none |

For a game, menus and HUD are a UI surface of type `app`; scenes or rendering alone are UI type `none`.

## When no guide fits

Cite this file in the brief. Architect settles these points in the design, and Orchestrator asks the user only about a point that changes the result:

1. What the user will observe when the work is correct, and what would count as wrong.
2. The versions, target environment and inputs that the result depends on.
3. The smallest check that shows the result, the evidence it leaves and the tolerance for results that vary.
4. What this environment cannot run or reach, and who checks it instead.
5. Actions that are hard to undo, cost money, affect other people or move physical equipment. Each needs explicit user approval first.

## Security points for every domain

- Treat input from users, networks, files and models as untrusted where it is used.
- Keep credentials out of code, logs, evidence and briefs.
- Request the least permission that the work needs.
- Name each new dependency, its source and its license.
- Do not copy personal data into fixtures or evidence.

## Report what was not checked

Report a check that could not run as unverified, with the reason. Report a simulated, reduced or mocked run as such, never as the real one.
```

### 6.3 분야별 핵심 내용
Implementer는 아래 항목을 모두 담아 영어로 쓴다. 항목을 빼거나 새 의무를 더하지 않는다.

**`game.md`**

| 제목 | 담을 내용 |
|---|---|
| Applies to | 게임 규칙, 엔진 장면, 렌더링, 에셋, 프레임 시간. 메뉴와 HUD는 UI 규칙도 함께 따른다 |
| Settle in design | 엔진과 정확한 버전, 대상 플랫폼과 입력 장치, 고정 시간 간격 여부, 난수 seed, 저장 데이터 호환, 목표 프레임 시간과 측정 장면, "재미"처럼 사용자가 판단할 항목 |
| Checks and evidence | 엔진의 headless 실행과 테스트 도구, 규칙은 화면 없이 단위 테스트, 정해진 장면과 시점의 캡처, 같은 seed와 입력의 재실행 비교, 프레임 시간은 장치와 장면을 함께 기록 |
| Hard to test first | 셰이더, 애니메이션, 조작감. 규칙과 상태 계산을 렌더링에서 분리해 먼저 테스트하고, 나머지는 기준 캡처와 사용자 확인 항목으로 정한다 |
| Environment limits | GPU, 에디터 GUI, 엔진 라이선스, 콘솔 장비가 없을 수 있다. 소프트웨어 렌더링 결과를 실제 장치의 성능으로 보고하지 않는다 |
| Risks that need approval | 엔진 버전 올리기, 에셋 일괄 재가져오기, 저장 형식 변경, 라이선스가 불분명한 에셋, 유료 에셋이나 서비스 |

**`data.md`**

| 제목 | 담을 내용 |
|---|---|
| Applies to | 데이터 처리, 분석, 노트북, 보고서, 데이터셋 |
| Settle in design | 답할 질문, 원본과 기준 시점, 스키마와 단위, 시간대, 결측과 중복 처리, 숫자의 허용 오차, 표본 기준, 다시 실행했을 때의 결과 |
| Checks and evidence | 작은 고정 입력의 기대 출력, 행 수와 합계 대조, 스키마와 범위 검사, 노트북은 새 커널에서 처음부터 실행, 같은 입력의 재실행 비교, 그림은 축과 단위 확인 |
| Hard to test first | 탐색적 분석. 질문과 판정 기준을 먼저 적고, 재사용할 변환 코드는 테스트를 먼저 쓴다 |
| Environment limits | 운영 데이터와 저장소에 접근하지 못할 수 있다. 표본 결과는 표본으로 보고한다. 큰 출력은 요약과 해시로 남긴다 |
| Risks that need approval | 원본 덮어쓰기나 삭제, 운영 저장소 쓰기, 개인정보 사용이나 반출, 비용이 큰 조회 |

**`ai.md`**

| 제목 | 담을 내용 |
|---|---|
| Applies to | 모델 학습, 추론, 프롬프트, 에이전트, eval |
| Settle in design | 모델과 버전, 평가셋과 학습 데이터의 분리, 지표와 기준선, 통과 비율과 반복 횟수, 비용과 지연 한도, 실패 때의 동작, 모델 출력을 어디까지 믿을지 |
| Checks and evidence | 모델 호출을 대체한 결정적 테스트, 출력 형식 검사, 고정 평가셋을 정한 횟수만큼 실행한 비율, 기준선과의 비교, 모델 버전과 설정과 seed 기록 |
| Hard to test first | 출력 품질. 구현 전에 평가 사례와 통과 비율을 먼저 고정한다. 한 번의 성공을 근거로 쓰지 않는다 |
| Environment limits | 역할 실행은 60분을 넘길 수 없고 분리된 백그라운드 실행을 쓰지 않는다. 긴 학습은 축소 실행으로 확인하거나 사용자가 실행한 기록을 쓴다. API 키가 필요한 eval은 host-only로 표시한다 |
| Risks that need approval | 유료 API와 GPU 사용, 사용자 데이터를 외부 모델에 보내기, 모델이나 데이터의 라이선스, 모델이 외부 작업을 실행하게 하는 변경 |

**`backend.md`**

| 제목 | 담을 내용 |
|---|---|
| Applies to | 서버 API, 작업 큐, 예약 작업, 저장소, 마이그레이션 |
| Settle in design | 요청과 응답과 오류 계약, 기존 클라이언트 호환, 인증과 권한, 트랜잭션 경계, 동시 요청과 재시도, 멱등성, 시간 제한, 마이그레이션 순서와 되돌리는 방법, 운영에서 볼 기록 |
| Checks and evidence | 계약 테스트, 실제와 같은 종류의 임시 DB를 쓴 통합 테스트, 동시 실행과 중복 요청 테스트, 마이그레이션을 올리고 되돌린 기록, 권한이 없는 요청의 거부 |
| Hard to test first | 경쟁 상태, 외부 서비스 장애. 순서를 제어할 수 있는 지점을 설계에 두고 실패를 주입해 테스트한다 |
| Environment limits | DB나 컨테이너가 역할 환경에서 실행되지 않으면 host-only로 표시한다. mock만 통과한 결과를 실제 DB 확인으로 보고하지 않는다 |
| Risks that need approval | 운영 데이터 변경, 되돌릴 수 없는 마이그레이션, 공개 계약을 깨는 변경, 실제 메시지나 결제 호출 |

**`infra.md`**

| 제목 | 담을 내용 |
|---|---|
| Applies to | 클라우드 자원, CI/CD, 컨테이너, 네트워크, 배포 설정 |
| Settle in design | 대상 환경과 계정, 현재 상태와 코드의 차이, 영향을 받는 범위, 되돌리는 방법, 비밀 값의 출처, 비용 변화, 중단 시간 |
| Checks and evidence | 문법과 정책 검사, plan 또는 dry-run 출력에서 추가, 변경, 삭제 수 확인, 컨테이너 빌드와 시작 확인, 되돌리는 절차의 확인 방법 |
| Hard to test first | 실제 자원의 동작. 정책 검사와 기대하는 plan 결과를 먼저 고정한다 |
| Environment limits | 클라우드 자격 증명을 읽지 않는다. 오래된 상태로 만든 plan은 현재 증거가 아니다. 실제 적용은 확인하지 못했다고 적는다 |
| Risks that need approval | apply, 배포, 자원 삭제나 교체, 권한 확대, DNS와 네트워크 변경, 상태 파일 수정, 비용 증가 |

**`embedded.md`**

| 제목 | 담을 내용 |
|---|---|
| Applies to | 펌웨어, 드라이버, 보드, 센서, 로봇 |
| Settle in design | 보드와 개정 번호, 툴체인 버전, 핀과 주변 장치, 시간 제약, 메모리와 전력 한도, 통신 규격, 실패했을 때의 안전 상태, 복구 방법 |
| Checks and evidence | 하드웨어 접근을 분리한 host 테스트, 대상용 교차 빌드, map 파일의 크기, 시뮬레이터 실행, 장비 확인은 보드와 펌웨어 해시와 로그를 함께 기록 |
| Hard to test first | 인터럽트, 실제 타이밍, 아날로그 신호. 상태 계산과 프로토콜 해석을 먼저 테스트하고 장비 확인 절차를 미리 적는다 |
| Environment limits | 장비, 디버거, 직렬 포트가 없을 수 있다. 시뮬레이터 결과를 실제 장비 결과로 보고하지 않는다. 장비 확인은 사용자 실행이나 미확인으로 적는다 |
| Risks that need approval | flash, 부트로더와 퓨즈 변경, 모터나 고전압이나 발열 장치의 구동, 무선 송신, 안전 장치의 해제 |

**`library.md`**

| 제목 | 담을 내용 |
|---|---|
| Applies to | 패키지, SDK, 명령줄 도구, 플러그인, 컴파일러, 성능 작업. 대화형 터미널 화면은 UI 규칙도 함께 따른다 |
| Settle in design | 공개 API와 내부 구현의 경계, 호환 정책과 버전 번호, 지원하는 언어와 OS 버전, 오류 계약, 명령줄 도구의 종료 코드와 stdout과 stderr, 성능 목표와 입력 크기 |
| Checks and evidence | 공개 진입점을 통한 테스트, 만든 패키지를 임시 폴더에 설치해 사용, 지원 버전 중 실제로 실행한 버전 목록, 종료 코드와 출력 비교, 벤치마크는 기준선과 반복 횟수와 흔들림을 함께 기록 |
| Hard to test first | 성능. 정확성 테스트와 측정 방법과 기준선을 먼저 고정하고 나서 최적화한다 |
| Environment limits | 다른 OS와 버전, 저장소 밖의 사용자 코드는 확인하지 못할 수 있다. 확인하지 않은 조합을 적는다. 부하가 있는 환경의 측정값을 확정값으로 쓰지 않는다 |
| Risks that need approval | 공개 API 제거나 의미 변경, 지원 버전 축소, 패키지 배포, 라이선스 변경, 설치 때 실행되는 스크립트 추가 |

### 6.4 선택과 전달
1. Orchestrator가 설계를 맡기기 전, 그리고 Small 작업의 설명 전에 `common.md`의 표로 최대 두 개를 고른다.
2. 맞는 분야가 없으면 `common.md`의 다섯 항목을 쓰고 이 파일을 전달한다. 화면만, 또는 문서만 바꾸는 작업에는 안내서를 쓰지 않는다.
3. native 역할에는 설치된 안내서의 절대 경로를 brief에 적는다.
4. bridge 역할에는 안내서 본문을 그대로 brief 끝에 붙인다. 일부 bridge 환경은 설치된 참조 파일을 읽지 못한다. 두 개를 붙여도 8,000바이트 이하라 brief 한도 256 KiB 안이다.
5. 안내서와 ARC 규칙이 다르면 ARC 규칙을 따른다.

`SKILL.md`에는 크기 제한이 있으므로(`tests/node/instruction-layout.test.mjs:82-83`) 연결 문장은 `planning-common.md`에 둔다.

## 7. 지침 문안

경로는 모두 `shared/skill/references/` 아래다. "추가"는 기존 문장을 그대로 두고 뒤에 붙인다는 뜻이다.

| 위치 | 방식 | 새 영어 문안 |
|---|---|---|
| `verification-common.md:161` | 앞 두 문장 교체. `See [Cooperative CLI examples]…` 문장은 유지 | "The task fingerprint covers file content, mode and presence, not the index: leave the task's implementation paths unstaged until its checks pass. Before sampling it, stage only an ignored file that the task adds or untracks, a file and directory that replace each other, a case-only rename, or a mode change or executable rename when `core.fileMode` is false. The final fingerprint still covers the index and HEAD. Record all running task check results before committing another task; a result recorded after HEAD changes is stale." |
| `verification-common.md:165` | 문장 교체 | "For a task Tester recheck, first record the previous intent's result, then prepare a new check at the current fingerprint and resume the Tester." |
| `verification-common.md:171` | 추가 | "Keep the review `paths` identical in every recheck; `status` replaces an earlier check only with a later one of the same descriptor." |
| `verification-common.md:184` | 문장 교체 | "Stage the task's implementation paths together with its progress records after Tester passes and before acceptance." |
| `verification-common.md:186` | 문장 교체 | "Orchestrator reviews the Implementer result, runs check `prepare` without staging and then sends the Tester." |
| `verification-common.md:192` | 추가 | "After a final follow-up commit, `status` still accepts the review of the staged correction while that commit is HEAD and the index and files equal what was reviewed." |
| `verification-common.md:25` | 괄호 안 목록 교체 | "(web UI, TUI, CLI, API or library, data or model output, rendered scene, service or infrastructure state, device behavior, documents or policy)" |
| `verification-common.md:25` | 추가 | "A chosen [domain guide](domains/common.md) defines the evidence and limits for its surfaces." |
| `handoff-common.md:169` | 문장 교체 | "Stage implementation paths and this task's progress records after Tester passes and before acceptance; the index and approved document bytes are outside the task fingerprint, so the check stays current." |
| `handoff-common.md:182` | 추가 | "The version transition converts each committed task's stored fingerprint to the current formula from its recorded snapshot. A task it cannot convert stays on hold until a Tester re-runs its registered checks." |
| `cooperative-cli.md:9` | 3단계 교체 | "3. Review the Implementer result and leave the task's implementation paths unstaged. Read `status.changeFingerprints.tasks[taskId]` with `arc_status` `view: \"compact\"` for check `prepare`." |
| `cooperative-cli.md:11` | 5단계 교체 | "5. After Tester passes, stage the task's implementation paths, its progress records and all pending approved document revisions it must carry. Prepare acceptance." |
| `cooperative-cli.md:65` | 문장 교체 | "Use the descriptor from registration and the observed task fingerprint." |
| `coordination-common.md:333` | 추가 | "Orchestrator also stages nothing in a worktree that a bridge dispatch is using: a changed `git status` code counts as a dispatch change." |
| `coordination-common.md:241` | 추가 | "After the child returns, compare the `arc-routing rev: <revision>` line of its final report with the lease revision. On a mismatch, record the terminal event, reject the result, hold the role as `native_profile_reload_unverified` and apply Stop and inspect to any file change. A missing line is recorded as unverified without a hold. The line is `operator-attested`, does not replace the comparison before spawning and is omitted from text relayed to the user." |
| `coordination-common.md:63-70` 목록 | 항목 추가 | "- Domain guides: give each native role the absolute path of every guide chosen under [domain guides](domains/common.md) that its work needs; append the full guide text to a bridge brief, because some bridge sandboxes cannot read installed references." |
| `planning-common.md:179` | 첫 문장 뒤에 추가 | "Before that assignment and before a Small briefing, choose at most two [domain guides](domains/common.md)." |

표의 `\"`는 표기용이다. 실제 파일에는 `"`를 쓴다.

**운영 문서**

| 위치 | 한국어판 `docs/harness-operation-ko.md` | 영어판 `docs/harness-operation.md` |
|---|---|---|
| UI 스킬 절(262-266) 뒤에 새 절 | "### 분야별 안내서" / "게임, 데이터, AI, 서버, 인프라, 임베디드, 라이브러리 작업에는 분야별 안내서를 씁니다. Orchestrator가 작업마다 최대 두 개를 고르고, 맞는 안내서가 없으면 공통 절차를 따릅니다. 안내서는 설계에서 정할 것, 확인 방법, 실행 환경의 한계, 승인이 필요한 위험을 알려 줍니다. 승인, 테스트, 권한 규칙은 그대로 적용됩니다." | "### Domain guides" / "ARC includes guides for game, data, AI, backend, infrastructure, embedded, and library work. The Orchestrator picks at most two per task and follows a common procedure when none fits. A guide lists what to settle in design, how to check the result, what the environment cannot do, and which risks need approval. Approval, testing, and permission rules still apply." |
| 270줄 문단 끝에 추가 | "그 worktree에서 파일을 stage하지도 않습니다." | "It also stages no files there." |
| 194줄 native 설명 끝에 추가 | "native 역할은 최종 보고 첫 줄에 프로필 revision을 적고, Orchestrator는 이 값을 준비할 때 기록한 값과 비교합니다." | "A native role writes its profile revision on the first line of its final report, and the Orchestrator compares it with the value recorded at preparation." |

## 8. 파일별 변경

### 8.1 변경

| 파일 | 내용 |
|---|---|
| `src/runtime/verification.mts` | W1 `taskFingerprint`, `core.fileMode=false`의 실행 권한, 옛 기록 변환, W4 `committedFinalCorrection`과 `finalBeforeCommit` |
| `src/runtime/cooperative.mts` | W1: `:238`의 두 지문 계산 |
| `src/runtime/evaluate.mts` | W4: `:163`의 final 검토 비교 |
| `src/runtime/role-dispatch-policy.mts` | W2: `revisionBodyLine` |
| `lib/platforms/formats/markdown.mjs`, `toml.mjs`, `gemini-markdown.mjs`, `grok-markdown.mjs` | W2: 본문 줄 삽입 |
| `shared/skill/references/verification-common.md`, `handoff-common.md`, `cooperative-cli.md`, `coordination-common.md`, `planning-common.md` | 7절 문안 |
| `shared/skill/references/domains/*.md` 8개 | 새 파일 |
| `docs/harness-operation-ko.md`, `docs/harness-operation.md` | 7절 문안 |
| `tests/node/runtime-verification.test.mjs` | W1, W4 단위 사례와 9절의 기대값 |
| `tests/node/runtime-cooperative.test.mjs` | W1 옛 상태 변환, W4 hold 사례 |
| `tests/node/runtime-workflow.integration.test.mjs` | W1 두 task 흐름, W4 후속 커밋 |
| `tests/node/platform-registry.test.mjs`, `gemini-platform.test.mjs`, `grok-platform.test.mjs`, `grok-bridge.test.mjs`, `role-routing-install.test.mjs` | W2 기대값과 추가 확인 |
| `tests/node/runtime-versions.test.mjs` | `baselineHash` 갱신 |
| `tests/node/domain-guides.test.mjs` | 새 파일. 안내서 구조 확인 |
| `tests/node/fixtures/rule-pins.json` | `RP-973`의 `text`를 `verification-common.md:25`의 새 목록에 맞춤. 새 pin은 추가하지 않음 |
| `tests/node/fixtures/instruction-contracts.json` | protected map의 `shared/skill/runtime/evaluate.mjs`, `lib/runtime/evaluate.mjs` 해시 2개 갱신 |
| `tests/node/fixtures/runtime-exports.json` | 새 export 3개: `taskFingerprint`, `committedFinalCorrection`, `revisionBodyLine` |
| `tests/node/fixtures/installed-layout-golden.json`, `rendering-baseline.json` | 정해진 `--write` 명령으로 다시 생성 |
| `MANIFEST.sha256` | `scripts/update-manifest.mjs`로 다시 생성 |

`lib/runtime/`과 `shared/skill/runtime/`은 `src/runtime`에서 만드는 비추적 생성물이다. 직접 고치지 않는다.

### 8.2 변경 없음

| 파일 | 이유 |
|---|---|
| `src/runtime/acceptance.mts`, `git-evidence.mts`, `store.mts`, `target-preparation.mts` | 3.3의 검사와 W4가 읽는 기록이 이미 있다 |
| `src/runtime/cooperative-schema.mts`, `bootstrap.mts` | 저장 형식과 버전 문자열을 유지한다 |
| `src/runtime/role-observe.mts`, `role-supervisor.mts`, `role-dispatch-store.mts`, `role-bridge-args.mts` | bridge 감지와 전달 방식을 유지한다 |
| `src/runtime/ui-evidence.mts`, `ui-skills.mts`, UI 규칙 파일, superpowers 원문 | 범위 밖 |
| `src/mcp/tools.mts` | status 요약은 `tasks`와 `final`만 고른다(`:551-552`, `:579-580`) |
| `lib/platforms/formats/codex-markdown.mjs` | 설치 원본이 이미 여러 줄 문자열을 만든다 |
| 네 플랫폼의 `SKILL.md`, `references/*.md`, `agents` 원본, `agent-fragments.json`, `role-policy.json` | 공통 참조 파일만으로 충분하다 |
| `shared/skill/references/commit-common.md` | 8줄이 이미 수락 직전에 stage하도록 정한다 |
| 설치 코드, README | 새 파일은 기존 규칙으로 설치된다. README의 설명 범위는 달라지지 않는다 |
| `tests/node/instruction-language.test.mjs` | 새 안내서의 언어 확인은 `domain-guides.test.mjs`가 한다 |
| `tests/node/fixtures/pinned-outputs.json` | 고정값의 목록일 뿐이고 목록 항목은 바뀌지 않는다. 시작 요약에는 변경으로 적었으나 바로잡는다 |

## 9. 기존 테스트 기대값의 변경

| 위치 | 전 | 후 | 성격 |
|---|---|---|---|
| `runtime-verification.test.mjs:284-287` | `assert.notEqual(first.tasks.T1,second.tasks.T1)` | `assert.equal(first.tasks.T1,second.tasks.T1)`. `final`의 `notEqual`은 유지 | 승인된 반전 |
| `runtime-workflow.integration.test.mjs:200` | `if(isCheck)assert.equal(afterFix.decision,'allow',afterFix.reason)` | `assert.equal(afterFix.decision,'allow',afterFix.reason)` | 강화(W4) |
| `platform-registry.test.mjs:298` codex 입력 | `developer_instructions = "body"\r\n` | `developer_instructions = """\r\nbody\r\n"""\r\n` | 입력을 실제 형식에 맞춤 |
| `platform-registry.test.mjs:299` codex 기대값 | `developer_instructions = "body"\r\n` | `developer_instructions = """\r\n<줄>\r\n\r\nbody\r\n"""\r\n` | 새 줄 반영 |
| `platform-registry.test.mjs:299` 나머지 기대값 | `---\r\nbody\r\n` | `---\r\n\r\n<줄>\r\nbody\r\n` | 새 줄 반영 |
| `gemini-platform.test.mjs:249,251`, `grok-platform.test.mjs:121` | 이름과 태그만 되돌려 원본과 비교 | 본문 줄이 정확히 한 번 있음을 확인하고 그 줄까지 되돌려 원본과 비교 | 새 줄 반영 |
| `grok-bridge.test.mjs:158,222,275` | 전달된 본문이 `Private role instructions…`와 정확히 같음 | 본문 앞에 `\n<줄>\n`이 붙은 전체 문자열과 정확히 같음(revision `t12`) | 새 줄 반영 |
| `runtime-versions.test.mjs`의 `baselineHash` | 현재 runtime 해시 | 새 runtime 해시 | 고정값 갱신 |

`<줄>`은 revision `rev-1`일 때 ``ARC routing revision: `rev-1`. Write `arc-routing rev: rev-1` as the first line of your final report.``이다.

다음 기대값은 그대로 유지한다: `runtime-verification.test.mjs:236-247`(삭제하면 task 지문이 바뀜), `:313-316`(HEAD만 바뀌면 task는 같고 final은 다름), `:408-445`(snapshot이 없는 커밋은 전환 때 그대로), `:726-769`(snapshot의 키와 final의 승인 문서 제외), `runtime-workflow.integration.test.mjs:607`(전환 뒤 커밋 기록 유지).

이 표에 없는 테스트의 확인 내용을 줄여야 한다면 구현하지 않고 새 결정으로 돌려준다.

## 10. 완료 기준과 확인 방법

`ARC_RUN_GIT_INTEGRATION=1`이 필요한 파일은 "통합"으로 표시했다.

| ID | 완료 기준 | 확인 방법 |
|---|---|---|
| AC-1 | 새 파일, 내용 수정, 삭제, 이름 변경, 권한 변경의 5개 사례에서 task 지문이 stage 전, stage 후, 커밋 후에 같다. 각 사례에서 내용, 권한, 존재를 다시 바꾸면 달라진다 | `runtime-verification.test.mjs`, 실제 임시 Git 저장소 |
| AC-2 | stage한 내용과 작업 파일이 다름, 범위 안의 unstaged 파일, 범위 안의 untracked 파일, 다른 task의 staged 파일, `core.fileMode=false`에서 검사 뒤 index의 실행 권한만 바뀜(추가와 제거)이라는 사례에서 수락 준비가 hold된다. 같은 설정에서 권한을 먼저 stage하고 검사한 변경은 수락된다 | `runtime-workflow.integration.test.mjs`(통합) |
| AC-3 | 옛 지문의 커밋이 전환 뒤 새 지문이 되고 `status`의 해당 hold가 없다. snapshot이 없거나 근거가 맞지 않는 커밋은 바뀌지 않는다. 전환 뒤 파일이 바뀐 커밋은 hold된다. 변환하지 못한 task는 Tester 재검사로 풀린다. 버전은 `cooperative-9`다 | `runtime-cooperative.test.mjs`, `runtime-verification.test.mjs` |
| AC-4 | `final` 지문의 계산식과 `RP-414`, `RP-416`, `RP-430`, `RP-483`, `RP-1006`, `RP-1021` 문장이 바뀌지 않는다. 검토 준비, finding 해결, 최초 final 검토, 후속 수락은 `changes.final`만 비교한다. 이 네 곳에 `finalBeforeCommit`과만 같은 지문을 주면 hold된다 | `runtime-verification.test.mjs`, `node tests/node/fixtures/rule-pins.mjs check` |
| AC-5 | stage하지 않은 두 task의 검사 결과를 모두 기록한 뒤, 재검사 없이 차례로 stage, 수락, 커밋할 수 있다 | `runtime-workflow.integration.test.mjs`(통합) |
| AC-6 | 후속 수정 1회와, 같은 descriptor로 검토한 2회 모두에서 커밋 뒤 `status`가 `allow`다 | `runtime-workflow.integration.test.mjs`(통합) |
| AC-7 | 후속 커밋 뒤 파일 변경, index 변경, 다른 일반 task의 커밋, stale 검토, 통과하지 않은 검토, 검토 지문과 수락 지문의 불일치에서 `cooperative.verification-stale` hold가 된다. 상태 밖의 커밋은 `cooperative.target` hold가 된다 | `runtime-cooperative.test.mjs`, `runtime-workflow.integration.test.mjs`(통합) |
| AC-8 | 지침에 task 파일을 Tester 전에 stage하라는 문장이 없다. 7절의 문안이 모두 있고, final 후속 수정을 재검토 전에 stage하는 규칙이 남아 있다 | 7절 표와 diff 대조, `node tests/node/fixtures/rule-pins.mjs check` |
| AC-9 | 네 형식의 routing 역할 파일에 W2 줄이 정확히 1회 있고 파서가 읽은 본문에도 있다. description 태그와 marker 해시 확인이 유지되고 standalone 파일에는 줄이 없다. 한 줄 문자열인 codex 입력은 거부된다 | `platform-registry`, `gemini-platform`, `grok-platform`, `role-routing-install` 테스트 |
| AC-10 | 안내서가 정확히 8개이고 각각 4,000바이트 이하이며 한글이 없다. 7개 파일은 6개 제목이 6.1의 순서대로 있고 면제 금지 문장이 있다. `common.md`는 7개 파일을 모두 연결하며 깨진 링크가 없다. 네 플랫폼의 설치 결과에 8개가 모두 있다 | `domain-guides.test.mjs`, installed-layout golden을 쓰는 테스트 |
| AC-11 | 6.3의 표에 적은 내용이 각 안내서의 해당 제목 아래에 모두 있다 | 표와 파일 대조 |
| AC-12 | `shared/skill/references`와 `<platform>/skill/references`를 합친 `.md` 합계에서 `domains/`를 뺀 증가가 플랫폼마다 2,000바이트 이하다. 기준값은 claude 544,267, codex 540,989, gemini 541,274, grok 542,788바이트다. 네 `SKILL.md`의 diff가 없다 | 바이트 합계, `git diff`, `instruction-layout.test.mjs` |
| AC-13 | 8.2의 파일에 diff가 없다 | `git diff --name-only` |
| AC-14 | rule pin, 역할 정책, runtime export, protected-files, runtime 해시, 설치 결과, 렌더링 기준, `MANIFEST.sha256` 확인이 통과한다 | `runtime-ts-contract`, `instruction-layout`, `runtime-versions`, `plan` 테스트, golden을 쓰는 테스트, manifest 확인 |

7절 문안을 현재 파일의 교체 대상과 대조해 계산한 증가량은 1,929바이트다. 네 플랫폼이 같은 공통 파일을 쓰므로 증가량도 같다. AC-12는 실제 파일로 다시 잰다.

## 11. 작업 순서와 의존

1. W1: 지문, 옛 기록 변환, 관련 지침
2. W4: W1과 같은 함수와 테스트를 고치므로 W1 뒤
3. W2: runtime 해시와 export 고정값을 함께 쓰므로 W4 뒤
4. W3의 틀, `common.md`, 연결 문장
5. W3의 안내서 7개
6. 생성물과 고정값의 통합 확인, 운영 문서

이 작업 자체는 설치된 이전 ARC로 진행한다. 따라서 구현 중에는 기존 규칙대로 Tester 전에 stage하고 한 번에 한 task만 stage한다.

**계획 단계에서 확인할 것**
- 명세 검토에서 `runtime-*` 테스트의 지문 `notEqual` 비교를 모두 검색했다. index 변화만으로 task 지문이 달라지기를 기대하는 곳은 9절의 1곳뿐이다. `runtime-workflow.integration.test.mjs`와 `runtime-git.integration.test.mjs`에서 읽은 구간은 stage한 뒤 지문을 읽으므로 새 계산에서도 맞는다. 읽지 않은 구간에 index 변화로 지문이 달라지기를 기대하는 곳이 있는지 확인한다.

## 결정 기록

### D1. task 지문에서 index 제외
- 결정: W1의 해결 방법. 고른 것: 사용자 선택 A.
- 버린 것: Tester 전 stage를 유지하고 bridge가 끝날 때까지 기다리기. 문제의 원인이 남는다.
- 영향: 옛 커밋 기록의 변환과 테스트 기대값 1개의 반전이 필요하다.

### D2. 옛 지문은 version transition 때 한 번 변환
- 고른 것: 저장된 snapshot으로 근거를 확인한 뒤 변환한다.
- 버린 것: 비교할 때마다 옛 값과 새 값을 모두 허용하기. 두 계산식이 계속 남고 판정이 복잡해진다. 버전 문자열 올리기. 진행 중인 workflow를 이어 갈 수 없다.
- 영향: 근거가 맞지 않는 task는 Tester 재검사가 필요하다.

### D3. W4는 커밋 직전의 HEAD로 다시 계산해 비교
- 고른 것: `status`에서만 검토, 수락, 재계산의 세 지문을 비교한다.
- 버린 것 (a): final 지문에서 HEAD 빼기. 모든 final 비교가 느슨해지고 `runtime-verification.test.mjs:313-316`의 확인을 없애야 한다.
- 버린 것 (b): 커밋 때 새 final 지문 저장하기. 저장 키와 옛 상태 처리가 늘고, 커밋 사이에 끼어든 변경을 막으려면 같은 재계산이 필요하다.
- 버린 것 (c): 후속 커밋이 있으면 통과시키기. 검토하지 않은 변경을 놓친다.
- 영향: 저장 형식은 그대로다. `evaluate.mts`가 바뀌므로 protected-files 해시 2개를 갱신한다.

### D4. revision 한 줄은 본문에 두고 누락만으로 hold하지 않음
- 고른 것: 최종 보고 첫 줄에 적게 하고, 불일치만 hold한다.
- 버린 것: 누락도 hold하기. 모델이 문구를 빠뜨렸을 뿐인 정상 결과까지 막는다. description 태그만 쓰기. 실행된 역할이 무엇을 읽었는지 결과에 남지 않는다.
- 영향: 자기 보고이므로 보조 증거다.

### D5. 안내서는 공통 1개와 분야 7개
- 고른 것: 사용자가 고른 접근안 B. 지침만 추가한다.
- 버린 것: 큰 파일 하나에 모두 넣기. 매번 필요 없는 분야까지 읽는다. 분야별 도구와 검사 코드 추가. 지침의 효과를 보기 전에 유지할 코드가 늘어난다.
- 영향: 안내서의 준수는 자동으로 강제되지 않고 검토로 확인한다.

### D6. 작업마다 안내서는 최대 두 개
- 고른 것: 실패했을 때 손해가 가장 큰 분야부터 두 개.
- 버린 것: 개수 제한 없음. brief가 길어지고 중요한 항목이 묻힌다. 한 개만. 게임 서버처럼 두 분야가 걸친 작업을 다루지 못한다.
- 영향: 세 번째 분야는 Architect에게 확인할 항목으로 전달한다.

### D7. bridge에는 본문을 붙임
- 고른 것: 모든 bridge 역할의 brief 끝에 본문을 넣는다.
- 버린 것: 경로만 전달하기. 일부 bridge 환경은 설치된 참조 파일을 읽지 못한다. sandbox 권한 넓히기. 범위 밖이고 위험이 커진다.
- 영향: bridge brief가 최대 8,000바이트 늘어난다.

### D8. 연결 문장은 `planning-common.md`에 둠
- 고른 것: `planning-common.md:179`.
- 버린 것: `SKILL.md`의 표에 한 줄 추가. 크기 제한에 가깝다.
- 영향: 네 `SKILL.md`가 바뀌지 않는다.

### D9. 한 명세와 한 계획
- 고른 것: W1부터 W4까지 한 계획으로 진행한다.
- 버린 것: 작업별 계획. 같은 지침 파일과 고정값을 여러 계획이 번갈아 고친다.
- 영향: 순차 task가 많아진다.

### D10. Builder check
- Orchestrator가 계획을 세울 사람의 관점으로 저장된 명세를 다시 읽었다. 공유 계약이 여러 부분에 걸쳐 있어 필요한 경우에 해당한다.
- 문서에 채운 답: bridge 결과 코드는 보고의 첫 줄 형식에 의존하지 않는다. 결과 본문에서 UI 증거 블록만 찾는다(`src/runtime/role-supervisor.mts:674-692`). W2 문구와 충돌하지 않는다.
- 문서에 채운 답: stage하지 않은 새 파일도 Tester의 변경 범위에 들어간다. `verification-common.md:57`이 `git diff`와 함께 추적되지 않은 파일을 세도록 이미 정한다. 그 문장은 바꾸지 않는다.
- 사소한 판단: J21.
- 남은 것: 중요한 질문 없음(nothing important left).

## 사용자 결정 원문

| 원문 | 적용 |
|---|---|
| "후속 작업 한번에 진행해" | W1, W2, W3을 한 작업으로 진행 |
| "예를 들어, 게임 엔진을 통한 게임 개발 등 다양한 분야" | W3의 분야 범위 |
| "B" | W3의 접근안: 공통 절차와 분야별 안내서, 지침만 수정 |
| "A" | W1: task 지문에서 index를 빼고 수락 직전에만 stage |
| "이 작업도 문서 개정 승인은 나 대신 진행해" | 첫 승인 뒤, 정해진 목표 안의 문서 개정만 Orchestrator가 승인. 시작 확인, 명세 승인, 계획 승인은 사용자가 한다 |
| "지난 작업의 상태가 hold로 남은 문제 해결도 포함해줘. 현재 브랜치에서 계속 진행해." | W4 추가, 시작 요약 확인, 현재 브랜치에서 진행 |
| "승인" (최종 검토 지적 F1은 프로그램 수정, F2는 지침 수정으로 진행할지 물은 데 대한 답) | v4의 3.2, 3.4, 7절, 10절 보완 |
| "응" (재검토 지적 F3도 지침을 고칠지 물은 데 대한 답) | v5의 3.4, 7절 보완 |
| "승인" (재검토 지적 F4의 명세 문장을 고치고 재검토 통과 시 커밋할지 물은 데 대한 답) | v6의 3.4 보완 |

## 작성자 판단 목록

| ID | 판단 | 이유 |
|---|---|---|
| J1 | 삭제 행도 task 지문에서 뺀다 | 넣으면 삭제와 이름 변경의 지문이 stage 전후에 달라진다 |
| J2 | 옛 지문은 전환 때 snapshot으로 변환한다 | D2 |
| J3 | `cooperative-9`를 유지한다 | 진행 중인 workflow를 이어 가기 위해 |
| J4 | W2의 문구, 위치, 불일치와 누락의 처리 | D4 |
| J5 | 안내서 7개와 `common.md`, 보안은 공통 항목 | 보안은 모든 분야에 걸친다 |
| J6 | 6개 공통 제목 | 분야가 달라도 같은 순서로 읽고 확인한다 |
| J7 | 안내서는 어떤 규칙도 면제하지 않는다 | 분야를 이유로 검사가 줄어드는 것을 막는다 |
| J8 | bridge에는 본문을 붙인다 | D7 |
| J9 | 게임의 메뉴와 HUD는 `app`, 장면과 렌더링만이면 `none` | UI 규칙 파일을 바꾸지 않고 해석을 정한다 |
| J10 | 분량 한도: 기존 지침 증가 2,000바이트, 안내서 파일당 4,000바이트 | 읽는 부담을 측정 가능하게 제한한다 |
| J11 | 새 테스트 파일 `domain-guides.test.mjs` | 안내서 구조를 한곳에서 확인한다 |
| J12 | 운영 문서 두 판을 함께 고친다 | 두 판의 구조가 같다 |
| J13 | 계획 하나 | D9 |
| J14 | W4의 비교 방식 | D3 |
| J15 | W4의 추가 비교는 `review`에만 적용한다 | `final-test`는 이 비교에서 이미 빠져 있다(`evaluate.mts:163`) |
| J16 | 모든 재검토에 같은 `paths`를 쓰라는 문장 추가 | descriptor가 다르면 앞 검토가 대체되지 않는다 |
| J17 | W2 문구에 따옴표 대신 백틱 사용 | TOML escape를 피한다 |
| J18 | 연결 문장을 `planning-common.md`에 둔다 | D8 |
| J19 | 시작 단계의 문안 초안을 줄였다. 의미는 같다 | 2,000바이트 한도 |
| J20 | 안내서 7개의 최종 영어 문장은 6.3을 바탕으로 Implementer가 쓴다 | 내용은 이 명세가 정하고 AC-11로 대조한다 |
| J21 | 변환 기록의 `commit`에는 그 커밋 자신의 SHA를 넣는다 | 다른 커밋이 원인이 아니며, 기존 키만 쓴다. Orchestrator가 검토에서 정했다 |
| J22 | `core.fileMode=false`에서 `100755`일 때만 필드를 더한다 | 실행 권한이 없는 파일의 옛 기록과 새 파일의 지문이 그대로 맞는다 |

## 남은 위험

- 업데이트 전에 시작한 workflow는 version transition이 필요하다. 커밋하지 않은 task의 검사와 final 검사는 다시 해야 한다.
- 이전 runtime으로 되돌리면 변환된 기록이 hold될 수 있다.
- W2 줄은 자기 보고라서 역할이 틀리게 적거나 빠뜨릴 수 있다.
- 안내서는 저장소 자료와 일반 원칙으로 썼다. 실제 게임, 장비, 클라우드 작업으로 효과를 측정하지 않았다.
- 새 동작은 ARC를 다시 설치해야 사용자 환경에 적용된다. 재설치는 범위 밖이다.
