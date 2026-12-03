# cooperative CLI 미커밋 개정 지원 설계

- 날짜: 2026-12-03
- 상태: v1. spec 승인은 사용자 위임(`spec 및 plan 각각 승인에 대해 나 대신 승인해줘.`)에 따라 Orchestrator가 한다. 승인한 SHA-256은 정식 인계 기록에 남긴다.
- 소스: `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/cooperative-pending-revision`(초안 작성 때 이름은 `fix/watch-orchestrator-skill-read`), HEAD `990b002a11d143f19d255768fca937aa25d21096`
- 실행 대상: 같은 checkout. 같은 브랜치의 이름만 `feat/cooperative-pending-revision`으로 바꿨다(U7).
- 경로·깊이: Architectural(A2), 위험 높음, spec 1개 + plan 1개, 각각 승인
- 짝 plan: `docs/superpowers/plans/2026-12-03-cooperative-pending-revision.md`

## 1. 배경과 목적

ARC 규칙은 승인된 spec/plan 개정을 미커밋으로 두었다가 작업의 구현 커밋에 담게 한다(`shared/skill/references/planning-common.md:249-251`). 그러나 cooperative CLI는 docs 커밋의 문서와 진행 기록만 인정한다. 그래서 개정을 승인받아도 다음 배정이 멈춘다.

목적은 커밋 규칙을 유지하면서 승인된 개정으로 배정, 수용, 커밋을 이어 가게 하는 것이다. 승인하지 않은 바이트는 계속 막는다.

### 1.1 재현으로 확인한 현재 동작

Orchestrator가 임시 저장소에서 실제 명령으로 확인했다. 모두 T1을 CLI로 커밋한 뒤의 상태이며, target intent가 없는 workflow다. (iii)만 T1 커밋과 무관하다.

| ID | 조건 | 결과 |
|---|---|---|
| A | 개정 미커밋, 기존 승인으로 T2 배정 | `cooperative.documents`, `Uncommitted approved document changes require a task commit or a plan revision` |
| B | 개정본 해시로 재승인 | `cooperative.documents`, `Approved document hash mismatch` |
| C | 원래 docs 해시로 재승인 | A와 같음 |
| D (Q1) | 문서 개정 없이 범위 변경과 재승인 | `cooperative.documents`, `Approved document changed outside CLI-recorded task commits under the same approval`. `scope-changed` marker 미해소 |
| (iii) | T2와 T2에 의존하는 T3를 함께 재승인 → T2 재기록 → T3 재기록 | T3가 `cooperative.task-approval-stale` |
| (iv) | 커밋된 T1을 범위 변경의 영향 목록에 넣음 → 재승인 → T1 재기록 → 재수용 | T1이 `committed`에서 `pending`으로 돌아가고, 재수용은 `cooperative.acceptance` hold, marker 미해소 |

`readPlanDocumentEvidence` 확인 결과(R1):

| 상태 | `approvedSha256` | 결과 |
|---|---|---|
| v2 미커밋, `pendingSha256`=v2 | v1 | `pending` |
| 개정 커밋 뒤 | v2 승인본 해시 | `approved_not_found` |
| 개정 커밋 뒤, 이후 진행 기록 커밋 뒤 | 커밋된 문서 해시 | `ok` |
| 개정 커밋 뒤 | v1 | `not_progress_only` |

### 1.2 원인

| 원인 | 위치 |
|---|---|
| 문서를 바꾼 커밋을 같은 `messageRef`와 같은 `documents`의 수용만 인정 | `lib/runtime/assignment.mjs:22-31` |
| 승인 해시를 docs 커밋 blob과 비교 | `lib/runtime/git-evidence.mjs:100-104` |
| 수용·커밋 관문은 문서 내용을 승인본과 비교하지 않음 | `lib/runtime/acceptance.mjs:35-69` |
| 성공한 배정이 있으면 같은 작업의 재배정 불가 | `assignment.mjs:46,63` |
| 작업 재기록이 의존 작업의 `invalidatedAt`을 승인보다 뒤로 옮김 | `lib/runtime/cooperative.mjs:198`, `verification.mjs:38-39,51` |
| 영향 목록의 커밋된 작업도 `held`로 바꿈 | `verification.mjs:36-39` |

## 2. 목표 · 비목표 · 반목표

### 목표

- G1. 승인한 개정이 미커밋이어도 배정, 수용, 커밋을 이어 간다.
- G2. 승인본과 다른 내용은 hold한다. 진행 기록만 더한 차이는 커밋할 때부터 허용한다.
- G3. 개정 승인 뒤 새 문서 기준으로 확인하고 수용한 첫 작업이 미커밋 개정을 모두 담는다. 영향 목록에 없는 작업도 담을 수 있다.
- G4. 이후 배정은 최신 승인본을 문서 기준으로 쓴다. 연속 개정, spec만·plan만 개정, 새 작업 추가를 지원한다.
- G5. 영향 없는 완료 작업의 배정, 검사, 수용, 커밋 증거를 유지한다.
- G6. 진행 중 작업은 이전 배정을 종료로 기록한 뒤 다른 Implementer를 배정한다.
- G7. 재승인 뒤 T1 커밋을 인정하지 않는 문제와 marker 미해소(Q1)를 푼다.
- G8. 개정이 없는 workflow는 10.1절의 예외를 빼고 판정과 hold 순서를 유지한다.
- G9. claude, codex, gemini, grok을 같은 코드와 규칙으로 다룬다.

### 비목표

- target intent workflow에서 docs 커밋 뒤 `cooperative.target`으로 멈추는 기존 문제(후속 과제)
- 단독 `docs(plan)` 마무리 커밋, 작업으로 등록하지 않은 최종 Reviewer 후속 커밋
- 커밋된 작업 다시 열기
- 개정 hunk를 뺀 이전 버전 작업 커밋(R-8 분리 커밋)
- 서로 의존하지 않는 작업이 plan 경로를 공유할 때의 `Index includes another task changes`
- 범위 변경 뒤 영향 목록에 없는 미배정 작업의 배정
- 업그레이드 전 workflow의 커밋 가져오기, 제거된 `plan-amend` 복원
- `arc watch`, 패키지 버전, 릴리스

### 반목표

- 사본이나 해시가 다른데 배정 또는 수용이 허용되는 경우
- 미커밋 개정 일부만 커밋되는 경우
- 커밋된 작업이 `pending`이나 `held`로 바뀌는 경우
- 승인만으로 이전 배정이 자동 종료되는 경우
- 개정이 없는 workflow의 hold 순서가 이유 없이 바뀌는 경우

## 3. 용어와 문서 기준

- **원래 문서 묶음:** 승인 기록의 `data.documents`. 개정 뒤에도 docs 커밋과 그 blob 해시를 가리킨다.
- **승인 줄기:** 같은 `targetVersion`에서 원래 문서 묶음이 같은 승인 기록의 순서다. 비교 필드는 문서별 `kind`, `path`, `gitPath`, `contentHash`, `commit`이며 `approvalRef`는 뺀다.
- **문서 기준:** 줄기에서 그 문서를 마지막으로 개정한 승인본이다. 개정이 없으면 docs 커밋의 문서다.
- **작업 권한:** 그 작업에 적용되는 마지막 승인이다. 현재 선택 방식을 유지한다.
- **개정이 담긴 커밋:** 4.4절의 `commits[].documents`에 최신 개정 승인의 `requestId`가 있는 커밋이다.
- **미커밋 개정:** 문서의 최신 개정이 담긴 커밋이 없고, HEAD 문서 해시도 개정본 해시와 다른 상태다.

```text
docs 커밋(v1) → T1 커밋(진행 기록) → v2 승인, 미커밋 → v2가 담긴 작업 커밋 → 이후 커밋
문서 기준: v1 ────────────────────── v2 ───────────────────────────────────────→
비교 원문: docs 커밋 ─────────────── v2 사본 ──────────────────────────────────→
```

커밋 전에 v3를 승인하면 문서별 최신 개정만 미커밋 개정이다. v2 승인과 사본은 이력으로 남는다.

문서 기준과 미커밋 여부는 저장된 기록과 Git 관찰에서 계산한다. "현재 기준" 필드를 따로 저장하지 않는다.

## 4. 입력과 저장 형식

### 4.1 개정 승인 입력

`record`의 `evidence.kind: "approval"`에 `data.documentRevision`을 추가한다.

```json
{
  "requestId": "approval:v2",
  "expectedRevision": 12,
  "actor": {"id": "operator", "role": "orchestrator"},
  "evidence": {
    "kind": "approval",
    "messageRef": "user:plan-v2",
    "data": {
      "approvalVersion": 2,
      "documentVersion": 2,
      "documents": ["원래 문서 묶음. approvalRef만 user:plan-v2"],
      "affectedTaskIds": ["T2", "T4"],
      "documentRevision": {
        "documents": [{
          "kind": "plan",
          "gitPath": "docs/superpowers/plans/x.md",
          "contentHash": "sha256:<v2>",
          "copyPath": "<git-common-dir>/arc/handoff/<slug>/plan-revisions/<name>.md"
        }]
      }
    }
  }
}
```

위 `documents` 값은 설명용이며 실제 입력은 현재와 같은 문서 객체 배열이다.

`validateCooperativeCommand`는 `documentRevision`이 있을 때 다음을 검사한다.

- `documentRevision`의 필드는 `documents` 하나다. 비어 있지 않은 배열이어야 한다.
- 각 항목의 필드는 정확히 `kind`, `gitPath`, `contentHash`, `copyPath`다.
- `kind`는 `spec` 또는 `plan`이다. `kind`와 `gitPath`는 각각 중복되지 않는다.
- `contentHash`는 `sha256:<64 hex>`, `copyPath`는 정규화된 절대 경로다.
- `data.documents`와 `data.affectedTaskIds`는 배열이어야 한다. `affectedTaskIds: []`는 허용한다.

형식 오류는 다른 schema 오류처럼 `cooperative.error`(종료 코드 1)이고 상태를 저장하지 않는다. 의미 검사의 hold는 기존 `record`처럼 감사 기록과 revision만 늘린다.

### 4.2 배정 종료 입력

`record`의 evidence kind에 `assignment-end`를 추가한다.

```json
{
  "kind": "assignment-end",
  "messageRef": "Implementer 중지 근거",
  "data": {"intentId": "assign:T2", "taskId": "T2", "agentId": "impl-T2", "approvalRef": "user:plan-v2"}
}
```

`data`는 이 네 필드만 허용하고 모두 비어 있지 않은 문자열이어야 한다.

### 4.3 `handoff-record save-revision`

```text
node <runtime>/cli.mjs handoff-record save-revision --cwd <abs> --slug <slug> --input -
```

stdin JSON은 정확히 `{sourcePath, contentHash, name}`이다.

| 항목 | 규칙 |
|---|---|
| `sourcePath` | `--cwd` worktree 안의 절대 경로, 일반 파일, 심볼릭 링크 없음 |
| `contentHash` | 원본 바이트의 SHA-256과 같아야 함 |
| `name` | `/^[A-Za-z0-9][A-Za-z0-9._-]{0,249}\.md$/`, `..` 불가. 권장 이름은 `<flattened-gitPath>.v<N>.md` |
| 저장 위치 | `<git-common-dir>/arc/handoff/<slug>/plan-revisions/<name>` |
| 쓰기 | 바이트 그대로 임시 파일에 쓰고 sync한 뒤, 덮어쓰지 않는 hard link로 공개하고 임시 파일을 지움 |
| 새 파일 | `allow`, `{path, contentHash, created: true}` |
| 같은 바이트의 기존 파일 | `allow`, `created: false` |

| 실패 | 결과 | `reasonCode` | 종료 코드 |
|---|---|---|---|
| 잘못된 slug | deny | `invalid_slug` | 2 |
| 잘못된 이름 | deny | `invalid_revision_name` | 2 |
| 원본이 worktree 밖이거나 심볼릭 링크 | deny | `source_outside_workspace` | 2 |
| 저장 경로가 Git common directory 밖으로 나감 | deny | `path_outside_common_dir` | 2 |
| 같은 이름에 다른 바이트가 있음 | deny | `revision_exists` | 2 |
| 원본 해시가 다름 | hold | `revision_source_mismatch` | 3 |
| UTF-8이 아님 | hold | `revision_not_utf8` | 3 |
| 파일 읽기·쓰기 실패 | hold | `handoff_write_failed` | 3 |
| 옵션·JSON 형식 오류 | hold | `handoff_write_failed` | 1 |

`save-revision` 결과에는 `fallback: "inline"`을 넣지 않는다. inline 기록은 CLI가 읽을 사본을 대신하지 못한다. 기존 `handoff-record write`의 입력, 출력, 덮어쓰기 동작은 바꾸지 않는다.

### 4.4 저장 상태의 선택 필드

| 위치 | 필드 |
|---|---|
| `records[]` approval | 입력한 `data.documentRevision` |
| `assignments[]` | `status: "ended"`, `ended: {requestId, messageRef, approvalRef, approvalRequestId, revision}` |
| `acceptances[]` | `documentEvidence: [{gitPath, stagedHash, approvedHash, approvalRequestId}]` |
| `commits[]` | `documents: [{gitPath, contentHash, approvedHash, approvalRequestId}]` |
| `tasks[]` | 무효화된 동안만 `renewableBy`, `renewalFloor` |

- `approvalRequestId`는 문서 기준이 개정본이면 그 승인 기록의 `requestId`, docs 커밋이면 `null`이다.
- 개정이 없는 줄기에는 `documentEvidence`와 `commits[].documents`를 쓰지 않는다.
- `validateCooperativeState`는 필드가 있을 때만 형식을 검사한다. 기존 상태 파일은 그대로 통과한다.
- `schemaVersion`, `contractVersion`, `cooperative-9` 라벨은 그대로다.

### 4.5 `status` 출력

상태에 `documentRevision`을 가진 승인이 있으면 `pendingRevisions` 배열을 추가한다. 항목은 다음과 같다.

`{kind, gitPath, contentHash, copyPath, approvalRef, approvalRequestId, affectedTaskIds}`

- `affectedTaskIds`는 그 문서를 개정한 승인 가운데, 커밋에 담긴 마지막 개정 승인(`commits[].documents[].approvalRequestId`)보다 기록 `revision`이 큰 승인들의 목록을 합친 것이다. 담긴 개정이 없으면 그 문서의 모든 개정 승인을 합친다.
- 미커밋 개정이 있고 기존 평가가 `allow`이면 `cooperative.unresolved`로 hold한다.
- 다른 hold가 먼저 나도 배열은 출력한다. Git 관찰에 실패하면, 담긴 커밋이 없는 개정을 미커밋으로 표시한다.
- 개정이 기록된 적 없는 workflow에는 이 필드를 추가하지 않는다.
- 문서 경로를 가진 커밋된 작업이 있으면 미커밋 동안 기존 `cooperative.verification-stale`이 먼저 나올 수 있다. 커밋 증거는 유지된다.

## 5. 승인 줄기와 문서 판정

### 5.1 순수 함수

`lib/runtime/assignment.mjs`에 둔다.

| 함수 | 역할 |
|---|---|
| `documentLineage({state,documents})` | 승인 줄기와 문서별 `{kind,path,gitPath,commit,originalHash,approvedHash,copyPath,approvalRequestId}` 계산 |
| `pendingDocumentRevisions({state,lineage,headHashes})` | 미커밋 개정 계산 |
| `approvedDocumentsCurrent({state,documents,git})` | 현재 문서 판정. 기존 `approvalRef` 인자는 제거 |
| `evaluateDocumentRevisionApproval(...)` | 6.2절의 R1~R5 |
| `evaluateAssignmentEnd(...)` | 8절 |

`acceptance.mjs`도 앞의 두 함수를 쓴다. `store.mjs`와 생기는 ESM 순환 참조는 함수 호출 때만 값을 읽게 하고, 모듈 최상위에서 상대 모듈의 값을 쓰지 않는다.

### 5.2 인정하는 커밋

`docsCommit..HEAD`에서 문서를 건드린 커밋은 모두 다음을 만족해야 한다.

1. `state.commits`에 같은 OID와 `observationSource: "local-git"`이 있고 `paths`에 문서가 있다.
2. 그 작업이 `committed`이고 무효화되지 않았다.
3. 같은 `requestId`의 commit intent가 `succeeded`다.
4. 수용 기록의 `approval`이 `state.records`의 승인 기록과 JSON으로 같고, 그 승인이 같은 줄기에 있다.

기존의 "이번 요청과 같은 `messageRef`·`documents`" 조건을 4번으로 바꾼다. 이로써 재승인 뒤에도 T1 커밋을 인정한다.

### 5.3 문서별 판정

모든 경우에 docs 커밋 검사와 `observedHash === documents[].contentHash`를 유지한다. 문서 순서대로 판정하고 처음 실패한 이유를 낸다.

| 경우 | 통과 조건 | 실패 reason |
|---|---|---|
| N. 개정 없는 문서 | 현재 `approvedDocumentsCurrent` 순서 그대로. 커밋 인정만 5.2절 사용 | 기존 세 문구 |
| P. 미커밋 개정 | 작업 파일 해시가 개정본 해시와 같음 | `Uncommitted approved document must match the approved revision exactly` |
| P. 미커밋 개정 | `stagedPaths`와 `untrackedPaths`에 없음 | `Approved document revision must stay unstaged until its task commit` |
| P. 미커밋 개정 | 문서를 건드린 이전 커밋이 있으면 모두 인정됨. 없어도 통과 | `Approved document changed outside CLI-recorded task commits under the same approval` |
| C. 커밋된 개정 | 작업 파일이 HEAD와 같고 staged/unstaged/untracked 변경 없음 | `Uncommitted approved document changes require a task commit or a plan revision` |
| C. 커밋된 개정 | 문서를 건드린 커밋이 모두 인정됨. 하나도 없으면 HEAD 문서 해시가 `originalHash`와 같아야 함(미커밋 개정을 철회해 원래 문서로 되돌린 경우) | P와 같은 커밋 reason |
| C. 커밋된 개정 | 사본이 있고 해시가 같음 | `Approved revision copy is missing or does not match its approved hash` |
| C. 커밋된 개정 | `progressRecordsOnly(사본, 작업 파일)`가 참 | `Approved document changes beyond progress records require a revised approval` |

- rule ID는 `cooperative.documents`다.
- HEAD 문서 해시가 개정본과 같으면, 담긴 커밋 기록이 없어도 C로 판정한다.
- 진행 기록 규칙은 현재 함수와 같다. 빈 체크박스를 `[x]`/`[X]`로 바꾸거나 줄을 추가하는 것만 허용한다.

### 5.4 Git과 사본 관찰

`lib/runtime/git-evidence.mjs`를 바꾼다.

- `readApprovedCopy({gitCommonDir, copyPath, contentHash})`
  - 경로는 `<git-common-dir>/arc/handoff/<slug>/plan-revisions/<name>.md`만 허용한다. slug와 이름 규칙은 4.3절과 같다.
  - `inspectPath`와 `O_NOFOLLOW`로 일반 파일만 읽는다. 해시와 UTF-8을 확인한다.
  - 실패하면 `{ok:false}`, 성공하면 바이트를 돌려준다.
- `readAssignmentGitEvidence({target, documents, revisions=[]})`
  - `revisions`는 저장된 줄기에서 만든 `{gitPath, contentHash, copyPath}`다. 명령 JSON에서 직접 받지 않는다.
  - 개정 문서는 현재 해시와 무관하게 `currentHash`, `headHash`, `touchingCommits`, `copyValid`, 사본 기준 `progressOnly`를 채운다.
  - `revisions`가 비면 현재 반환값과 질의를 유지한다.
- `readCooperativeCommitGitEvidence({target, commit, gitRunner, documents=[]})`
  - `documents`는 저장된 줄기의 문서 정보다.
  - 수용과 커밋 준비 때 `indexDocuments: [{gitPath, regular, stagedHash, headHash, copyValid, progressOnly}]`를 추가한다. 비교 원문은 개정본이면 사본, 아니면 docs 커밋 blob이다.
  - 커밋을 관찰할 때는 `committedDocuments: [{gitPath, contentHash}]`를 추가하고 사본은 읽지 않는다.
  - `documents`가 비면 현재 반환값과 질의를 유지한다.
- 추가 질의는 읽기 전용이다. 기존 target·index 전후 비교 안에서 실행하며, 중간에 바뀌면 예외를 던진다.

## 6. `record` 관문

### 6.1 순서

1. 명령 schema, 상태 schema, contract, target, versions, revision 검사(현재와 같음)
2. target preparation 검사(현재와 같음)
3. A1: 영향 목록의 커밋된 작업
4. 개정 승인만 A2~A4
5. 개정 승인만 R1~R5
6. 무효화와 기록 저장

3~5는 앞선 판정이 `allow`일 때만 실행한다. 따라서 기존 hold가 우선한다.

### 6.2 검사

`closure`는 `affectedTaskIds`와 그 의존 작업의 전이 집합이다. 생략하면 등록된 모든 작업이다.

| ID | 적용 | hold 조건 | rule ID | reason |
|---|---|---|---|---|
| A1 | `scope`, `document`, `approval` 모두 | closure에 커밋된 작업이 있음. `state.commits`에 있는 작업도 포함 | `cooperative.task-stale` | `Committed tasks cannot be affected; list affectedTaskIds explicitly and add a new task: <IDs>` |
| A2 | 개정 승인 | closure의 등록된 미완료 작업이 `affectedTaskIds`에 빠짐 | `cooperative.task-stale` | `affectedTaskIds must include dependent tasks: <IDs>` |
| A3 | 개정 승인 | `prepared`, `unknown`, `mismatch`인 commit intent가 있음 | `cooperative.unresolved` | `Record the unresolved commit result before a document revision` |
| A4 | 개정 승인 | 바뀐 문서 경로를 가진 `accepted` 작업이 영향 목록에 없음 | `cooperative.task-stale` | `Accepted tasks that own a revised document must be affected or committed first: <IDs>` |
| R1 | 개정 승인 | Orchestrator가 아니거나, 줄기의 기존 승인과 같은 `messageRef`이거나, `approvalVersion`·`documentVersion`이 양의 정수가 아니거나 줄기의 최댓값보다 크지 않음 | `cooperative.approval` | `Document revision requires a new Orchestrator approval statement and higher versions` |
| R2 | 개정 승인 | 원래 문서 묶음이 완전하지 않거나, 이전 승인과 줄기가 다르거나, `approvalRef`가 새 `messageRef`와 다르거나, docs 커밋 관찰이 맞지 않음 | `cooperative.documents` | `Document revision requires the original documents of a prior approval` |
| R3 | 개정 승인 | 개정 문서가 원래 묶음에 없거나 현재 문서 기준과 해시가 같음 | `cooperative.documents` | `Document revision must change documents of the approved set` |
| R4 | 개정 승인 | 사본 경로·파일·해시·UTF-8이 맞지 않거나, 같은 경로가 이전 승인에서 다른 해시로 쓰임 | `cooperative.documents` | 사본 reason 또는 `Approved revision copies cannot be reused for different content` |
| R5 | 개정 승인 | 새 승인을 더한 줄기로 5.3절의 모든 문서 판정을 통과하지 못함 | `cooperative.documents` | 5.3절 reason |

- 영향 목록의 새 작업 ID는 등록되지 않아도 허용한다.
- R2의 Git 관찰 예외는 `cooperative.documents`와 예외 문구로 hold한다.
- 작업이 없는 workflow에서는 A1~A4를 실행하지 않는다.
- 개정 승인이 hold되면 작업 상태와 기존 증거를 무효화하지 않는다.
- target intent workflow의 개정 승인은 기존 `cooperative.target-preparation` hold를 유지한다.

### 6.3 의존 작업 재기록

작업 재기록이 의존 작업을 무효화할 때, 재기록을 허용한 승인 기록의 `requestId`를 함께 전달한다.

- 의존 작업에 `renewableBy=<requestId>`를 저장한다.
- `renewalFloor`는 작업 재기록이 아닌 원인으로 무효화된 마지막 revision이다. 이미 `renewalFloor`가 있으면 유지하고, 무효화된 적이 없으면 0이다.
- 승인, 문서, 범위 변경으로 다시 무효화되면 두 필드를 지운다.
- 재기록되는 작업 자신과 새로 저장되는 작업 기록에는 두 필드를 두지 않는다.

무효화된 작업을 재기록할 때 필요한 최소 승인 revision은 다음과 같다.

- `renewableBy`가 이 작업에 적용되는 마지막 승인의 `requestId`와 같음: `renewalFloor`
- 그 밖: 현재와 같이 `invalidatedAt`

승인의 revision이 이 값보다 작으면 기존 `cooperative.task-approval-stale`로 hold한다. `scopeVersion` 조건도 유지한다. `requestId`가 없는 승인에는 이 완화를 적용하지 않는다.

### 6.4 범위 변경 marker

- 문서 판정은 5.3절을 쓴다.
- marker의 `affectedTaskIds`가 있으면 그 목록, 비어 있으면 등록된 작업에서 대상을 고른다. 두 경우 모두 완료된 작업은 뺀다.
- 완료된 작업은 `assignment.mjs:4`의 조건을 만족하는 작업이다.
- 남은 대상이 하나 이상이고 모두 현재 승인·범위·문서 조건을 만족하면 marker를 푼다.
- 나머지 조건은 현재와 같다.

## 7. 배정, 수용, 커밋 관문

### 7.1 배정

`prepareCooperativeAssignment`의 순서를 유지한다.

1. 기존 target부터 assignment-scope까지
2. 기존 문서 묶음 검사
3. 5.3절 문서 판정
4. 기존 approval 검사
5. 미커밋 개정의 영향을 받는 작업이면, `task.paths`가 미커밋 개정 문서를 모두 포함하는지 검사

5번이 실패하면 `cooperative.documents`, `Affected task must include every pending approved document revision in its paths`다. 영향 여부는 4.5절에서 합친 목록으로 정한다. 배정의 `arguments.paths`에는 문서를 넣지 않아도 된다.

영향 없는 작업은 이전 승인의 `documents`와 `approvalRef`로 배정하고, 문서 판정은 최신 문서 기준을 쓴다.

### 7.2 수용

기존 수용 검사가 모두 통과하고 작업 승인의 줄기에 개정이 하나라도 있으면 다음 순서로 검사한다. 작업 승인에 `documents` 배열이 없으면 줄기가 없으므로 현재 동작을 유지한다. rule ID는 `cooperative.acceptance`다.

| 순서 | 조건 | reason |
|---|---|---|
| D1 | 미커밋 개정의 영향을 받는 작업인데 그 문서가 `task.paths`에 하나도 없음 | `Affected task must include every pending approved document revision in its paths` |
| D2 | `task.paths`에 미커밋 개정 문서가 일부만 있거나, 모두 있지만 하나라도 staged가 아님 | `Pending approved document revisions must be committed together` |
| D3 | staged 승인 문서가 일반 파일이 아님(삭제 포함) | `Staged approved documents must be regular files` |
| D4 | 비교할 사본이 없거나 해시가 다름 | `Approved revision copy is missing or does not match its approved hash` |
| D5 | staged 문서가 문서 기준에 진행 기록만 더한 내용이 아님 | `Staged approved documents differ from the approved content beyond progress records` |

- D3~D5는 staged된 줄기 문서 모두에 적용한다. 개정되지 않은 문서와 개정 커밋 뒤의 수용도 포함한다.
- 미커밋 개정 문서가 작업 경로에 하나도 없고 영향도 없으면, 문서 없이 수용할 수 있다. 개정은 미커밋으로 남는다.
- 통과하면 staged된 줄기 문서의 `documentEvidence`를 저장한다.
- 담는 작업의 Tester 검사는 기존 `changeFingerprint` 조건에 따라 개정본이 있는 index와 작업 트리에서 통과해야 한다.

### 7.3 커밋 준비

기존 검사를 유지한다. `documentEvidence`가 있으면 각 문서의 `approvedHash`와 `approvalRequestId`가 현재 문서 기준과 같은지 마지막에 확인한다. 다르면 `cooperative.acceptance`, `Acceptance no longer matches the current approved documents`다. 이 비교에서는 사본을 쓰지 않는다.

### 7.4 커밋 결과

기존 parent, tree, paths, HEAD, index 검사를 먼저 한다. 그 뒤 `committedDocuments`의 해시가 수용 때의 `stagedHash`와 같은지 확인한다.

- 다르면 기존 reject 경로로 `mismatch`를 보존하고 reason은 `Committed approved documents differ from the accepted content`다.
- 같으면 `commits[].documents`를 저장한다. 이때부터 해당 개정은 커밋된 개정이다.
- 사본이 없어도 결과를 기록할 수 있다. 이후 배정은 5.3절에서 hold한다.

## 8. 배정 종료

### 8.1 검사 순서

| ID | 조건 | 실패 reason |
|---|---|---|
| E1 | Orchestrator가 기록 | `Orchestrator records assignment end` |
| E2 | `intentId`가 같은 작업의 `succeeded` 배정이고, 같은 `agentId`의 `active` 배정 기록이 있음 | `Active succeeded assignment required` |
| E3 | `approvalRef`가 현재 `targetVersion`의 개정 승인이고, 배정 문서와 같은 줄기이며, 작업이 영향 목록에 있고, 승인 revision이 intent revision보다 큼 | `Later approved document revision affecting this task required` |
| E4 | 작업이 `held` 또는 `pending`이고, 그 작업의 정해지지 않은 commit intent가 없음 | `Held or pending task without an unresolved commit required` |

rule ID는 `cooperative.assignment`다. 이 관문은 `evaluate.mjs`에서 일반 `cooperative.recorded` 허용보다 먼저 실행한다.

### 8.2 저장과 이후 동작

- `assignments[]`만 `ended`로 바꾸고 배정 intent의 `succeeded`는 유지한다. `records`에도 입력을 남긴다.
- `assignment-active` 검사의 같은 작업 조건과 경로 겹침 조건에서 종료된 배정을 뺀다. `correlation` 재사용 금지는 유지한다.
- 종료된 `agentId`가 같은 작업의 새 성공 결과로 오면 `cooperative.assignment-mismatch`로 기록한다. 올바른 결과로 다시 reconcile할 수 있다.
- 종료된 Implementer는 finding 해결 actor가 될 수 없다. Tester 독립성 검사에서는 계속 제외한다.
- 무효화된 작업은 새 승인으로 재기록한 뒤에만 배정한다.
- `prepared`, `unknown`, `mismatch` 배정은 종료할 수 없다. 기존 결과 기록으로 먼저 정리한다.
- 계약이 그대로인 개정이면 종료하지 않고 같은 Implementer가 계속할 수 있다. 계약 변경 여부는 Orchestrator가 판단한다.
- 중지 근거는 `operator-attested`다. CLI는 실제 중지를 확인하지 않는다.

## 9. 정상 흐름과 실패 복구

### 9.1 개정 흐름

```text
사용자 승인 → 같은 문서 편집(unstaged) → save-revision → approval + documentRevision 기록
  → 필요한 배정 종료 → 영향 작업 재기록(앞 작업부터) → 필요한 배정
  → 구현 → 진행 기록 작성과 staging → Tester → accept → prepare commit → 커밋 → reconcile
```

개정이 미커밋인 동안 plan에 진행 기록을 쓰면 다른 작업의 배정이 막힌다. 병렬 작업에서는 필요한 배정을 먼저 하고 진행 기록을 쓴다.

### 9.2 사례

| 사례 | 결과 |
|---|---|
| v2 승인 뒤 T2 배정, T2 커밋에 v2와 T2 진행 기록 포함 | allow. 이후 기준은 v2 |
| T4만 추가한 v2, 영향 없는 T2가 모든 개정 문서 경로를 가짐 | T2가 v2를 담을 수 있음. T4는 T2에 의존 가능 |
| v2 커밋 전 v3 승인 | v3를 담음. v2는 이력 |
| 미커밋 v2를 철회하고 HEAD와 같은 문서를 v3로 승인 | 미커밋 개정 없음. 새 사본과 승인은 필요 |
| spec과 plan이 미커밋인데 plan만 staged | D2 hold |
| 승인 뒤 한 글자 변경 | P의 정확한 일치 reason으로 hold |
| T2 진행 중 계약 개정 | 배정 종료 → T2 재기록 → 다른 Implementer 배정 |
| 커밋된 T1을 영향 목록에 넣음 | A1 hold. 새 작업 추가 |

### 9.3 복구

| 실패 | 처리 |
|---|---|
| 사본 저장 실패 | 승인을 기록하지 않음. 실제 파일 상태를 확인한 뒤 재시도 여부를 정함 |
| 사본 저장 뒤 승인 기록 실패 | 사본은 권한이 없음. 원인 해결 뒤 같은 사본으로 다시 기록 |
| 사본 유실, 같은 바이트를 구할 수 있음 | 같은 경로에 같은 바이트로 복구 |
| 사본이 다른 내용으로 바뀜 | 자동으로 지우거나 덮어쓰지 않음. Stop and inspect 뒤 처리 |
| 커밋된 개정의 사본을 복구할 수 없음 | 현재 HEAD 문서를 새 개정으로 승인하고 새 이름의 사본을 저장. 커밋이 모두 인정되고 HEAD가 새 해시와 같으면 별도 문서 커밋이 필요 없음 |
| 커밋 결과 `unknown`·`mismatch` | 기존 intent를 조사한 뒤 reconcile. 중복 커밋 금지 |

자동 재시도, reset, amend, 파일 삭제는 하지 않는다.

## 10. 호환성과 이관

### 10.1 개정이 없는 workflow에서 바뀌는 동작

1. 같은 docs 커밋의 재승인 뒤에도 이전에 기록된 커밋을 인정한다(Q1).
2. `scope`, `document`, `approval`의 closure에 커밋된 작업이 있으면 A1로 hold한다.
3. 앞 작업과 같은 승인이 적용되는 의존 작업은 6.3절대로 재기록할 수 있다.
4. marker 대상에서 완료된 작업을 뺀다(6.4절).

그 밖의 첫 배정, 후속 배정, 수용, 커밋 판정과 hold 순서는 유지한다. 새 Git·사본 질의와 `status` 필드도 추가하지 않는다.

### 10.2 이관

- `runtimeHash`가 바뀌므로 진행 중 workflow는 `cooperative.versions`로 멈춘다. 업그레이드 전에 끝내도록 안내한다.
- 상태 파일을 변환하거나 이전 workflow의 커밋을 가져오지 않는다.
- host와 bridge runtime이 섞이지 않도록 설치된 모든 플랫폼을 함께 업그레이드한다.
- Configure 형식은 그대로다.
- 이 작업은 변경 전 설치 runtime으로 진행한다. 이 작업 중 개정이 생기면 기존 절차와 정식 인계 기록을 따른다.

## 11. 규칙 문서 변경

변경 원본은 `shared/skill/references/`다. 아래 영어 문장의 의미를 유지한다. 절 제목, anchor, 기존 `handoff-record write` 문장은 바꾸지 않는다.

### 11.1 `planning-common.md`

`:253` 변경 전:

> Add no Git automation/runtime enforcement/authority/check exemptions.

변경 후:

> Add no Git automation, authority or check exemptions; where the cooperative CLI is used, its document checks apply under [planning](planning.md#approved-cooperative-execution-path-within-the-repository).

`:284` 변경 전:

> any other change holds as a plan revision.

변경 후:

> any other change holds until an approved revision is recorded.

같은 단락 끝에 추가:

> For an approved pending revision, record the original documents plus `data.documentRevision` with each revised document's hash and approved-copy path. Until a task commit carries the revision, assignment requires the exact approved bytes unstaged; afterwards it compares the document with the approved copy and allows only progress records. The commits accepted under any approval of the same original documents remain recognized. With parallel tasks, prepare the needed assignments before writing progress records into a pending document.

### 11.2 `handoff-common.md`

`:137`의 다음 부분을 바꾼다.

변경 전:

> while revisions are pending, prior-version tasks cannot be committed through the CLI.

변경 후:

> while revisions are pending, the first task accepted against the current approved documents whose `task.paths` include every revised document carries them all, even when `affectedTaskIds` does not list it. An affected task without those paths or a task with only some of them holds; an unaffected task with none of them may be committed without the revisions.

`:139` 첫 문장 뒤에 추가:

> Once any task is committed, list `affectedTaskIds` explicitly; a list or dependency closure that contains a committed task holds, so add a new task for further work. After a scope change, include every uncommitted task that still needs assignment.

`:152`의 `approvedSha256` 문장 뒤에 추가:

> After a revision commit, use the committed document's content hash from `state.commits[].documents[].contentHash`, because the approved revision bytes may never exist in Git without progress records.

`:155` 단락 뒤에 추가:

> For an execution-time revision, edit the document after approval, save its copy with `handoff-record save-revision`, then record an approval with a new `messageRef`, higher versions, the original `documents`, explicit `affectedTaskIds` and `documentRevision: {documents: [{kind, gitPath, contentHash, copyPath}]}`. Re-record affected tasks in dependency order. When a contract revision requires a fresh Implementer, confirm that the previous Implementer stopped and record `kind: "assignment-end"` with `data: {intentId, taskId, agentId, approvalRef}` before the new assignment; approval alone never ends an assignment.

### 11.3 `handoff-prep-common.md`

`:40` 끝에 추가:

> Save each approved copy with `handoff-record save-revision` before recording the revision through the cooperative CLI, and pass the returned path and hash in `documentRevision`.

### 11.4 `verification-common.md`

`:139` 변경 전:

> omitted IDs hold all.

변경 후:

> omitted IDs mean all tasks, and any committed task in the list or dependency closure holds the record without invalidating evidence.

`:139` 끝에 추가:

> A dependent invalidated by re-recording its predecessor may be re-recorded under the same current approval that authorized the predecessor; any later approval, document or scope invalidation still requires renewed approval.

`:146` 끝에 추가:

> Once the workflow has a document revision, acceptance also compares staged approved documents with the approved copy or original document, allows only progress records and requires all pending revisions together.

`:150` 끝에 추가:

> When acceptance recorded document hashes, reconciliation verifies the committed document hashes against them and records the carried revisions.

### 11.5 `git-recovery-common.md`

`:13` 단락 뒤에 추가:

> Save an approved plan or spec revision with `node <runtime>/cli.mjs handoff-record save-revision --cwd <abs> --slug <slug> --input -` and a JSON object containing `sourcePath`, `contentHash` and `name`. It copies exact bytes to `<git-common-dir>/arc/handoff/<slug>/plan-revisions/<name>` and never overwrites different content. The inline fallback does not replace this copy: if saving fails, stop and inspect before recording the revision approval.

## 12. 파일·계약 변경 표

| 파일·계약 | 변경 여부 | 내용 / 이유 |
|---|---|---|
| `lib/runtime/assignment.mjs` | 변경 | 줄기, 문서 판정, 개정 승인, 배정과 종료 관문 |
| `lib/runtime/git-evidence.mjs` | 변경 | 사본, index, 커밋 문서 관찰 |
| `lib/runtime/acceptance.mjs` | 변경 | 수용·커밋 문서 검사와 증거 |
| `lib/runtime/verification.mjs` | 변경 | A1~A4, 무효화 원인, 의존 작업 재기록 |
| `lib/runtime/cooperative.mjs` | 변경 | 관찰 연결, 기록, 종료, marker, `status` |
| `lib/runtime/cooperative-schema.mjs` | 변경 | 입력과 선택 상태 필드 검사 |
| `lib/runtime/evaluate.mjs` | 변경 | `assignment-end` 관문 연결 |
| `lib/runtime/handoff-record.mjs`, `command.mjs` | 변경 | `save-revision` |
| `lib/runtime/`의 나머지 | 변경 없음 | 저장 전이와 target intent 계약을 유지 |
| `shared/skill/runtime/`의 위 9개 사본 | 변경(재생성) | 직접 편집하지 않음 |
| `planning-common.md`, `handoff-common.md`, `handoff-prep-common.md`, `verification-common.md`, `git-recovery-common.md` | 변경 | 11절 |
| `commit-common.md`, `coordination-common.md` | 변경 없음 | 현재 커밋 규칙과 새 Implementer 규칙에 맞음 |
| 네 플랫폼의 `SKILL.md`, references, 역할 프로필 | 변경 없음 | 공통 규칙만 바꾸고 기존 `write` 문장을 유지 |
| `runtime-assignment.test.mjs`, `runtime-acceptance.test.mjs`, `runtime-verification.test.mjs`, `runtime-cooperative.test.mjs` | 변경 | 13절 단위·명령 테스트 |
| `runtime-git.integration.test.mjs`, `runtime-workflow.integration.test.mjs` | 변경 | 실제 Git 흐름과 marker |
| `runtime-handoff-record.test.mjs`, `runtime-target-preparation.test.mjs` | 변경 | 저장 명령, target intent hold |
| `tests/node/runtime-versions.test.mjs` | 변경 | `baselineHash` |
| `tests/node/fixtures/instruction-contracts.json` | 변경 | `evaluate.mjs`, `git-evidence.mjs`의 lib/shared 해시 4개 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경(재생성) | runtime과 reference 해시 |
| `MANIFEST.sha256` | 변경(재생성) | 배포 파일 해시 |
| `tests/node/fixtures/rule-pins.json` | 변경 없음 | 고정된 문장을 유지 |
| `tests/node/plan.test.mjs` | 변경 없음 | fixture에 이번 변경 파일이 없음 |
| `tests/test_harness_contract.py`, `tests/test_claude_payload.py` | 변경 없음 | 고정된 경로, 규칙 문장, 절 제목을 유지 |
| `docs/harness-operation.md` | 변경 없음 | `:90`에 같은 이관 안내가 있음 |
| `package.json`, `package-lock.json` | 변경 없음 | 릴리스는 범위 밖 |
| `init`, `prepare`, `result`, `reconcile` 입력 계약 | 변경 없음 | 새 입력은 `record`와 `handoff-record`에만 추가 |
| `prepare-dispatch` 코드와 입력 | 변경 없음 | R1에 따라 해시 안내만 수정 |
| hold rule ID 목록 | 변경 없음 | 기존 ID에 reason을 추가 |

동반 파일 갱신 명령:

- `node scripts/update-runtime-assets.mjs`
- `node tests/node/fixtures/installed-layout.mjs --write`
- `node scripts/update-manifest.mjs`
- `node scripts/update-manifest.mjs --check`

`baselineHash`와 `instruction-contracts.json`은 실제 새 바이트의 해시로 고친다. 예상하지 못한 고정 장치가 실패하면 임의로 범위를 넓히지 않고 Orchestrator에 보고한다.

## 13. 완료 기준과 확인 방법

| AC | 기준 | 확인 |
|---|---|---|
| AC1 | v2가 미커밋일 때 유효한 개정 승인으로 T2 배정 allow | 실제 Git 통합 테스트(A~C) |
| AC2 | 작업 파일·사본·해시·경로 불일치, staged 개정, UTF-8 오류가 hold되고 작업 증거가 그대로임 | 명령 테스트. hold 전후 tasks/checks/acceptances/commits 비교 |
| AC3 | 수용이 개정 전체와 진행 기록만 허용하고, 부분 개정·승인 줄 변경·경로 누락을 hold | acceptance 단위 테스트와 통합 테스트 |
| AC4 | 커밋 결과가 실제 문서 해시와 승인 `requestId`를 기록하고, 사본이 없어도 reconcile됨 | 실제 Git 통합 테스트 |
| AC5 | 영향 없는 작업이 개정을 담고, 새 의존 작업이 이어서 배정됨 | 실제 Git 통합 테스트 |
| AC6 | v2→v3 미커밋, 미커밋 v2 철회(T1 커밋 전후), spec만, plan만, 개정 커밋 뒤 진행 기록 커밋을 올바르게 판정 | 실제 Git 통합 테스트 |
| AC7 | 사본 유실·변조는 다음 배정을 hold하고 같은 바이트 복구 뒤 allow. 현재 HEAD 재승인 복구도 동작 | 실제 Git 통합 테스트 |
| AC8 | 영향 없는 T1의 상태, 검사, 수용, 커밋 증거가 유지됨 | 개정 승인 전후와 커밋 뒤 상태 비교 |
| AC9 | 커밋된 작업의 직접·간접 영향은 `scope`, `document`, `approval`에서 hold되고 상태가 바뀌지 않음 | 명령 테스트((iv)) |
| AC10 | closure 누락, accepted 문서 작업, 정해지지 않은 commit intent가 개정 승인을 hold | verification·명령 테스트 |
| AC11 | T2 뒤 T3를 같은 승인으로 재기록할 수 있고, 다른 승인이나 이후 무효화는 hold | verification·명령 테스트((iii)) |
| AC12 | Q1 재승인 뒤 T2를 배정하고 marker가 풀림. 빈 목록과 새 ID만 있는 목록도 완료 작업 때문에 막히지 않음 | 실제 Git(D)과 workflow 통합 테스트 |
| AC13 | 배정 종료 E1~E4, 이력, 경로 해제, `correlation` 유지, 다른 Implementer만 허용 | assignment·명령 테스트 |
| AC14 | `save-revision`의 정확한 바이트, 멱등성, 덮어쓰기 거부, 경로·링크·해시·UTF-8 실패와 worktree 저장 | handoff-record 테스트 |
| AC15 | `status`가 미커밋 개정을 표시하고 커밋 뒤 빈 배열을 출력. 개정 없는 workflow에는 필드 없음 | 명령·통합 테스트 |
| AC16 | 개정 없는 workflow의 기존 테스트가 유지되고 10.1절 변경만 추가됨 | 기존 단언을 유지한 관련 테스트 실행 |
| AC17 | target intent workflow의 개정 승인이 계속 `cooperative.target-preparation` hold | target-preparation 테스트 |
| AC18 | R1의 네 결과가 유지되고 안내가 커밋된 문서 해시를 쓰도록 함 | `readPlanDocumentEvidence` 회귀 테스트와 문서 확인 |
| AC19 | 변경 코드에 플랫폼 식별자 분기가 없고 공통 규칙이 네 설치 결과에 반영됨 | 소스 diff와 installed-layout 테스트 |
| AC20 | 규칙 문장, pin, runtime 사본, golden, manifest가 일치 | 아래 문서·생성물 검사 |

실행할 관련 검사:

```text
node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-handoff-record.test.mjs tests/node/runtime-target-preparation.test.mjs
ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs
node --test tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests.test_harness_contract tests.test_claude_payload
node scripts/update-manifest.mjs --check
```

Planner는 `instruction-contracts.json`을 읽는 테스트와 변경 파일의 역의존 테스트를 찾아 이 목록에 추가한다. 전체 회귀는 별도 승인 없이 계획의 필수 단계로 넣지 않는다.

## 14. 결정 기록

### 14.1 사용자 결정

| ID | 결정 | 선택 | 기각한 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| U1 | 지원 범위 | 나: 이미 배정된 작업까지 | 가: 미배정 작업만. 사용자가 고르지 않음 | 배정 종료 기록 추가 |
| U2 | 승인 원문의 출처 | 방식 2. 처음 답은 `1`, 이후 `아니다 2로 해`로 대체 | 방식 1: CLI가 직접 보관. 방식 3: 수용 때 예상 해시 입력. 사용자가 최종 선택하지 않음. 방식 2를 고른 이유는 말하지 않음 | Orchestrator의 사본을 CLI가 검증 |
| U3 | 개정을 담을 작업 | 새 문서 기준으로 확인하고 수용한 첫 작업 | 영향 목록의 첫 작업만: 영향 없는 앞 작업과 새 작업이 서로 막힐 수 있음. 사용자가 넓히는 안에 `예` | 영향 없는 작업도 개정을 담을 수 있음 |
| U4 | 커밋된 작업 hold와 의존 작업 재기록 완화의 범위 | 개정 없는 workflow에도 적용 | 개정 workflow에만 적용: 기존 막다른 상태가 남음. 사용자가 적용에 `예` | A1과 6.3절을 공통 적용 |
| U5 | target intent 문제 | 이번 범위에서 제외 | 함께 수정: HEAD 이동 규칙을 별도로 설계해야 함. 사용자가 제외에 `예` | 후속 과제. 기존 hold 유지 |
| U6 | 설계 섹션과 시작 | 섹션 1~4 `좋음`, 시작 확인 `시작` | 없음 | 확인된 설계로 spec 작성 |
| U7 | 실행 대상 | `현재 브랜치에서 진행하되, 브랜치 이름만 적절히 변경` | 제시한 a, b, c, d를 그대로 고르지 않음. 추가 이유는 말하지 않음 | Orchestrator가 같은 브랜치를 `feat/cooperative-pending-revision`으로 이름 변경. 배지 커밋 `990b002a` 포함 |

### 14.2 작성자 판단

시작 요약에서 J1~J28에 이의가 없었다. J29 이후는 spec 작성 중 정한 세부 판단이다.

| ID | 선택 | 기각한 대안과 이유 | 결과와 영향 |
|---|---|---|---|
| J1 | 원래 문서와 개정 정보를 분리 | `documents` 해시 교체: docs 커밋 검사와 충돌 | 첫 docs 커밋 검사를 유지 |
| J2 | 기준과 미커밋 상태를 기록에서 계산 | 별도 현재 상태 저장: 기록과 어긋날 수 있음 | 중복 상태 없음 |
| J3 | 원래 문서 묶음이 같으면 한 줄기 | `messageRef`까지 비교: Q1이 유지됨 | 재승인 뒤 이전 커밋 인정 |
| J4 | 사본을 `plan-revisions/` 안으로 제한 | 임의 경로 허용: 읽기 범위가 넓어짐 | slug는 CLI workflow ID와 달라도 됨 |
| J5 | UTF-8이 아니면 기록 때 hold | 나중에 실패: 커밋 뒤 막힐 수 있음 | 일찍 확인 |
| J6 | cooperative 명령은 사본을 읽기만 함 | 자동 생성: 방식 2의 역할 분담과 다름 | 저장은 `handoff-record`가 맡음 |
| J7 | 버전마다 새 사본 경로 | 덮어쓰기: 이전 승인본을 잃음 | 연속 개정 이력 유지 |
| J8 | 기존 rule ID에 reason 추가 | 새 rule ID: 공개 목록이 늘어남 | 기존 hold 순서 유지 |
| J9 | 수용·커밋 기록에 문서 해시 저장 | 커밋 때 사본 재사용: 커밋 직후 사본 유실 시 막힘 | 실제 커밋을 독립적으로 확인 |
| J10 | 일반 파일만 허용 | 삭제·링크 허용: 문서 내용 검사가 불명확 | docs 커밋 조건과 맞음 |
| J11 | 개정 커밋 뒤의 수용도 검사 | 첫 개정 커밋만 검사: 이후 잘못된 문서가 들어갈 수 있음 | 문서 기준 유지 |
| J12 | 일부 문서만 경로에 있으면 hold | 나눠 커밋: 모든 미커밋 개정을 함께 담는 규칙과 충돌 | 전부 포함 또는 전부 제외 |
| J13 | marker와 배정에 같은 문서 판정 사용 | 별도 판정: 결과가 달라질 수 있음 | Q1 판정 일치 |
| J14 | 빈 영향 목록 허용, 개정 승인에서 생략 금지 | 생략 허용: 모든 작업으로 해석됨 | 문구 개정 지원 |
| J15 | 빠진 의존 작업을 자동 추가하지 않음 | 자동 확장: 사용자 승인 범위를 넓힘 | 빠진 ID 안내 |
| J16 | 간접 영향의 커밋된 작업도 hold | 직접 목록만 검사: 증거가 무효화될 수 있음 | 완료 증거 보호 |
| J17 | 별도 `assignment-end`와 전용 관문 | intent 상태 변경: 기존 결과를 덮음 | 이력 유지 |
| J18 | 성공한 배정만 종료 | 불명확한 배정 종료: 실행 여부를 숨김 | 기존 reconcile 우선 |
| J19 | 종료 배정은 경로 충돌에서 제외, 독립성 이력은 유지 | 모두 제거: Tester 독립성이 약해짐 | 재배정 가능 |
| J20 | 같은 작업에 종료된 Implementer 재배정 금지 | 허용: 새 Implementer 의무와 충돌 | 다른 Implementer 필요 |
| J21 | 개정 없는 범위 변경만으로 종료 불가 | 모든 재승인에서 허용: 확인된 범위를 넘음 | 종료 조건 제한 |
| J22 | 같은 승인으로 재기록된 앞 작업에만 완화 | 모든 무효화 완화: 낡은 승인이 살아날 수 있음 | 권한 조건 유지 |
| J23 | 작업 파일 바이트를 복사 | stdin으로 본문 전달: 바이트가 달라질 수 있음 | 정확한 사본 |
| J24 | 같은 바이트만 멱등 성공 | 덮어쓰기: 승인본 이력 손실 | 기존 `write`와 분리 |
| J25 | 개정본이 HEAD와 같으면 커밋된 것으로 봄 | 문서 전용 커밋 추가: 현재 규칙과 충돌 | 사본 유실 뒤 재승인 가능 |
| J26 | `status`는 `cooperative.unresolved` 사용 | 새 rule ID: 불필요한 계약 확대 | 미커밋 목록 추가 |
| J27 | 최종 Reviewer 관문 유지 | 새 관문 추가: 요청 범위를 넘음 | 완료 전 확인은 규칙과 `status`가 맡음 |
| J28 | `cooperative-9` 유지 | 라벨 변경: hash가 이미 drift를 막음 | 고정 hash만 갱신 |
| J29 | 수용의 승인 기록이 저장된 승인과 같아야 줄기로 인정 | 수용 안의 문서만 비교: 저장되지 않은 승인을 인정할 수 있음 | 기존 변조 테스트 유지 |
| J30 | 개정 승인은 새 `messageRef`와 더 높은 버전 사용 | 재사용: 어느 승인이 적용되는지 모호함 | 이력 구분 |
| J31 | A1을 `document` 기록에도 적용 | approval·scope만: 같은 무효화 경로가 남음 | 커밋된 작업 보호 일관 |
| J32 | marker 대상에서 완료 작업을 제외 | 빈 목록을 모든 작업으로 처리: A1 뒤 Q1이 다시 막힘 | 빈 목록과 새 ID 목록 지원 |
| J33 | 종료된 Implementer의 새 성공 결과를 `mismatch`로 기록 | 결과 전이 없이 hold: 풀리지 않는 `unmatched-result`가 남음 | 올바른 결과로 reconcile 가능 |
| J34 | `save-revision` 이름을 쓰고 inline 대체를 두지 않음 | inline 대체: CLI가 읽을 파일이 없음 | 저장 실패를 명확히 표시 |
| J35 | 커밋 불인정 reason의 기존 문구 유지 | 새 문구: 개정 없는 hold 출력까지 바뀜 | "same approval"은 새 판정에서 같은 줄기를 뜻함 |
| J36 | 의존 작업에 `renewableBy`와 `renewalFloor` 저장 | `invalidatedAt` 덮어쓰기: 원래 무효화 시점을 잃음 | 같은 승인 여부를 확인 |

### 14.3 builder check

여러 런타임 모듈이 같은 계약을 쓰고 spec 단계에서 J32와 J33이 추가돼 Orchestrator가 수행했다(2026-12-03). 초안을 현재 코드와 대조해 다음을 보완했고, 사용자에게 물을 항목은 없었다.

| ID | 선택 | 이유 |
|---|---|---|
| B1 | 개정 철회로 문서를 건드린 커밋이 없으면, HEAD가 원래 해시와 같을 때 통과(5.3절) | J25에 따라 C로 판정되지만 커밋이 없어 영구 hold가 되는 것을 막음 |
| B2 | 영향 목록을 합치는 기준을 승인 기록의 `revision`으로 정함(4.5절) | `commits[]`에는 순서를 비교할 revision이 없음 |
| B3 | `documents`가 없는 승인은 문서 검사를 하지 않음(7.2절) | G8 유지 |

J31과 J32는 U4와 Q1 해결의 결과이므로 새 사용자 결정이 아니라 작성자 판단으로 확인했다.

## 15. 위험과 남은 확인

- **Implementer 중지:** CLI는 Orchestrator의 중지 기록만 확인한다. 기록 전에 native 또는 bridge 실행 상태를 확인해야 한다.
- **진행 기록의 의미:** 추가된 줄이 실제로 진행 기록인지는 Orchestrator가 diff에서 확인한다.
- **관찰 뒤 변경:** 사본과 작업 파일은 관찰 뒤 바뀔 수 있다. 각 관문에서 다시 읽고, 커밋은 수용된 index tree와 실제 커밋을 비교한다.
- **Planner 확인:** 역의존 테스트와 고정 해시의 정확한 위치를 다시 찾는다. 제품 결정은 남아 있지 않다.
- **후속 과제:** target intent workflow의 docs 커밋 뒤 HEAD 이동 문제를 별도로 설계한다.
