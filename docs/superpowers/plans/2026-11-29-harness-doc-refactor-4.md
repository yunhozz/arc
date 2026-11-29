# 하네스 지침 리팩토링 4차 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 같은 worktree에서 `allowedPaths`가 겹치지 않는 bridge dispatch가 동시에 실행될 수 있게 런타임을 고칩니다(T0). 이어서 P1–P4 동작 규칙을 4플랫폼 ARC 지침에 넣고(T1–T4), 그 결과 위에서 의미를 보존하며 문서를 정비합니다(T5–T9).

**Architecture:**
- T0은 lease 스키마를 바꾸지 않습니다. 대신 sidecar `<dispatchId>.worktree`에 worktree를 기록합니다.
  - start와 resume은 락 안에서 겹침을 검사하고 `allowed_paths_overlap`으로 보류합니다.
  - supervisor는 after snapshot 직전에 다른 쓰기 소유자를 읽습니다. 소유자 경로는 `tolerated.attributed`에 기록하고 위반에서 뺍니다.
- T1–T4는 공용 reference, 플랫폼 문서, fragment, 정책 원천에 문장을 넣거나 바꾸거나 지웁니다. 고정 장치(pin, 해시, golden, MANIFEST, `renderingBaseline`)는 같은 task에서 갱신합니다.
- T5–T9는 §7 규칙(조동사, 병합, 모호 문장, pin 이전→이후, 동결 목록)을 따릅니다. 문서마다 ledger를 둡니다.

**Tech Stack:** Node ≥22 ESM, `node:test`(TAP reporter), Python `unittest`(항상 `PYTHONDONTWRITEBYTECODE=1`), 저장소 생성 스크립트(`scripts/update-*.mjs`, `tests/node/fixtures/installed-layout.mjs`)

- 개정: v5(2026-11-29 사용자 승인). 최종 Reviewer 후속 커밋 1개를 둠: 귀속에서 `unknown` 제외(spec RJ5″), anchor 위조 한계 문서화(새 pin RP-868), `docs/harness-operation.md:97` 둘째 문장 주체 명확화. Implementer → Reviewer 재확인으로 처리함. v4(2026-11-29 사용자 승인). SL-2 결과(`.git/arc/workflows/harness-doc-refactor-4/inputs/s5-scouter.md`)에 따라 Part 2 범위를 확정함. T5·T6·T9는 대상 없음으로 변경 없이 ledger만 남기고 커밋하지 않음. T7은 J9(`handoff-common.md:123`, RP-018)와 `handoff-common.md:79` `may`→`MAY`(RP-153), T8은 `planning-common.md:19`, `:96` `may`→`MAY`(RP-197)만 바꿈. 그 밖의 후보는 최종 보고에 올림. v3(2026-11-29 사용자 승인). T1 P2-8 위치와 P2-9 문구를 spec v3에 맞춤. v2(2026-11-29 사용자 승인): T0 A1-0d 예외에 `role-observe.test.mjs:218`, `:413` 기대값의 `attributedPaths: []` 추가를 넣음.

**Spec:** `docs/superpowers/specs/2026-11-29-harness-doc-refactor-4-design.md` (v2, SHA-256 `0a802bce2b5a6c50423b1fd5a83a747d3ababde8434841cdb5b3907dca873f45`, PM-1·PM-2·PM-5·PM-6 정정 반영)

## Global Constraints

- 브랜치는 `feat/ecc-role-reinforcement`, BASE HEAD는 `00b39ec6`입니다. 새 브랜치는 만들지 않습니다(U9).
- 순서는 T0 → T1 → … → T9이고 직렬입니다. 승인된 top-level task 1개는 focused 커밋 1개입니다(R4). 커밋은 Orchestrator가 수락 뒤에 합니다.
- 커밋 메시지 형식은 `type(scope): 한국어 설명`입니다.
  - 본문은 작업 내용만 담은 짧은 `- ` 목록입니다. 한 항목은 한 줄입니다.
  - 본문에 plan 개정 이력, 승인 시각, 검토 회차, dispatch ID, 테스트 기록을 넣지 않습니다. Plan-* trailer도 넣지 않습니다(U2, U6).
  - Orchestrator가 붙이는 기존 trailer(`Co-Authored-By` 등)는 그대로 둡니다(J3).
- 런타임 변경은 T0의 5개 파일뿐입니다: `role-dispatch-store.mjs`, `role-observe.mjs`, `role-bridge.mjs`, `role-supervisor.mjs`, `role-dispatch-policy.mjs`.
  - `KEYS`, `validateLease`, `bootstrap.mjs`, `cooperative-9`, `expectedModules`는 바꾸지 않습니다(RJ2′, J13, J14).
- T1–T9에서는 `lib/runtime/**`, `shared/skill/runtime/**/*.mjs`, `tests/node/runtime-versions.test.mjs`를 바이트 단위로 바꾸지 않습니다(F14, A1-6).
- 다음 경로는 바꾸지 않습니다.
  - `lib/watch/**`, `lib/tui/**`(R11)
  - `docs/superpowers/**` 과거 기록, `*/skill/models.toml`, superpowers 파생 문서, `scripts/*`, LICENSE, provenance
  - §7.4 불분명 문서. 예외는 T1 P2-10이 `docs/harness-operation.md`에 넣는 두 문장입니다.
- pin은 대소문자를 구분하는 부분 문자열입니다. 다음은 하지 않습니다(§7.5).
  - pin 항목 삭제
  - 패턴 완화
  - 대소문자 무시 추가
  - 공백 외 정규화 추가
- 새 pin ID는 RP-838부터 시작합니다. HEAD의 최댓값은 RP-837이고 항목 수는 833입니다(직접 확인: `rule-pins.json:12108`, `"id": "RP-` 833건).
- 이번 workflow는 설치된 이전 ARC 규칙과 런타임으로 실행합니다. 그래서 `mode: baseline`과 T0 병렬 기능은 쓰지 않고, 모든 dispatch를 직렬로 실행합니다(R14).
- 모든 Tester는 깨끗한 mirror worktree에서 실행합니다(R4, §공통 검증 환경).

## Review Focus

1. **after snapshot 직전에 읽은 뒤, after 전에 시작한 소유자.** 그 소유자의 쓰기는 B의 위반이어야 합니다(RJ4′, 안전 쪽 오탐). T0 supervisor 통합 시험의 terminal `updatedAt` 2000/2999 케이스와 `worktreeWriters` 경계 표가 확인합니다.
2. **sidecar가 손상됐거나 segment가 맞지 않는 경우.** 그 lease는 소유자가 아니어야 하고, 자기 기록이 없으면 엄격한 판정(`otherOwners = []`)으로 돌아가야 합니다(RJ6′). T0 `readWorktreeRecord`의 `null` 표와 `worktreeWriters`의 "기록 없음, segment 불일치" 케이스가 확인합니다.
3. **rename과 control 파일.** rename은 원본과 대상을 각각 판정합니다. control 변경과 `rejected`의 `outOfScopePaths`는 소유자 영역이어도 위반입니다. T0 `detectViolations` 표가 확인합니다.
4. **P2-9 링크 anchor.** spec 정정(PM-1)으로 `coordination.md#bridge-target-rules`를 씁니다. `test_maintained_local_links_resolve`(`tests/test_harness_contract.py:745-781`)가 4플랫폼에서 해석되는지 T1 Python 계약 테스트가 확인합니다.
5. **Part 2가 동결 문장이나 pin을 건드리는 경우.** 대소문자만 바꾼 경우도 포함합니다. T5–T9 Tester의 동결 검사(F1–F14)와 ledger↔fixture 1:1 대조가 확인합니다.

---

## 공통 검증 환경 (작업 아님, Orchestrator가 준비하고 모든 Tester brief에 그대로 넣음)

**E-1 mirror worktree `<ROOT>`(task마다 새로 만듦)**
- 위치: `/Users/yunho/Desktop/project/arc/.git/arc/mirror/harness-doc-refactor-4/<task>-a<attempt>` (PJ6). 환경 때문에 막히면 Orchestrator가 저장소 working tree와 managed worktree 디렉터리 밖에 같은 형태로 준비하고, brief에 경로를 적습니다.
- 준비 순서(Orchestrator):
  1. `git -C /Users/yunho/Desktop/project/arc worktree add --detach <ROOT> HEAD`
  2. `git -C /Users/yunho/Desktop/project/arc diff --binary HEAD -- <task allowedPaths> | git -C <ROOT> apply`
     - 이번 plan의 task는 새 파일을 만들지 않으므로 이 diff가 후보 변경 전체입니다(J14, PJ6).
  3. `build/`를 `<ROOT>/build`로 복사합니다. `tests/node/fixtures/installed-layout.mjs:71`이 `build/native`를 요구합니다.
  4. 주 checkout에 `node_modules`가 있으면 `<ROOT>/node_modules`로 심볼릭 링크를 겁니다.
  5. `git -C <ROOT> status --porcelain`이 후보 파일만 보여 주는지 확인하고, 그 출력을 brief에 넣습니다.
- 주 checkout에만 있는 무시 파일(`scripts/update-superpowers-local.sh`, `codex/skill/.DS_Store`)은 mirror에 없습니다. 그래서 manifest와 Python 테스트가 환경 때문에 실패하지 않습니다(R4).

**E-2 BASE worktree `<BASE>`**
- 위치: `/Users/yunho/Desktop/project/arc/.git/arc/base/harness-doc-refactor-4`, detached `00b39ec6`
- 설치된 규칙(RP-428)에 따라 미리 만들지 않습니다. 처음으로 분류가 필요할 때 만들고 workflow 안에서 재사용합니다.
- 준비물은 E-1의 3–4와 같습니다. 모든 최종 판정이 끝난 뒤 clean일 때만 Orchestrator가 지웁니다.

**E-3 로그 위치 `<LOG>`**
- 형식: `/private/tmp/arc-harness-doc-refactor-4/<task>-a<attempt>/`. `<ROOT>`, `<BASE>`, 주 checkout 밖이어야 합니다. Orchestrator가 절대경로로 바꿔 적습니다.
- Tester `temporary-write` 범위이고 쓸 수 있는 곳은 이 위치뿐입니다. 쓸 수 없으면 Tester는 환경 차단으로 보고합니다(J7, S5).

**E-4 명령 형식(P1-1을 미리 적용)**
- Node: `cd <ROOT> && node --test --test-reporter=tap <file> > <LOG>/<name>.tap 2>&1; echo $? > <LOG>/<name>.exit`
- Python: `cd <ROOT> && PYTHONDONTWRITEBYTECODE=1 python3 -m unittest <files> -v > <LOG>/<name>.log 2>&1; echo $? > <LOG>/<name>.exit`
- check: `cd <ROOT> && <command> > <LOG>/<name>.log 2>&1; echo $? > <LOG>/<name>.exit`
- 합계, 실패 테스트 이름, 실패 발췌는 로그 파일에서 읽습니다. 도구가 돌려준 출력에서 읽지 않습니다.
  - TAP: `# pass`, `# fail`, `not ok` 줄
  - Python: `FAIL:`, `ERROR:`, `Ran N tests`
- 실패는 결과일 뿐 중단 조건이 아닙니다. 실패한 검사에 의존하지 않는 검사는 끝까지 실행하고, 실패는 마지막에 함께 분류합니다(P3-2를 미리 적용).

**E-5 check 스크립트 순서(제품 생성 순서와 같음)**
1. `npm run check:role-policy`
2. `node scripts/update-runtime-assets.mjs --check`
3. `npm run check:manifest`
4. `node tests/node/fixtures/installed-layout.mjs --diff`

근거:
- 생성 순서는 §5.0 T0-10과 §5.4입니다.
- `scripts/update-runtime-assets.mjs:19-22`가 `lib/policy/role-policy.json`을 런타임 사본으로 복사합니다.
- golden은 설치 결과의 sha256입니다(`installed-layout.mjs:51-57`, `:67-74`).
- 명령 이름은 `package.json:13-17`에 있습니다.

**E-6 매 실행마다 바뀌는 값의 정규화**
- TAP `duration_ms`, Python `Ran N tests in Xs`의 시간은 비교하지 않습니다.
- `mkdtemp` 이름(`arc-store-*`, `arc-effective-doc-*` 등)과 PID는 비교하지 않습니다.
- `<ROOT>`와 `<BASE>`의 절대경로는 `<ROOT>`로 바꾼 뒤 비교합니다.
- digest 값(`renderingBaseline`, golden, MANIFEST, 런타임 해시)은 결정적입니다. 정규화하지 않고 그대로 비교합니다. 단 `plan.test.mjs:240`은 HOME을 `<HOME>`으로 바꾼 뒤 해시합니다.

**E-7 실패 분류**
- 실패한 테스트 이름만 `<BASE>`에서 같은 형식으로 다시 실행합니다.
  - Node: `node --test --test-reporter=tap --test-name-pattern '<name>' <file>`
  - Python: `python3 -m unittest tests.<module>.<Class>.<test>`
- BASE에서도 실패하면 기준선 실패, BASE에서 통과하면 새 실패입니다. 환경 원인과 간헐 후보는 근거와 함께 따로 적습니다.
- Python은 실패 ID 집합으로 비교합니다. 참고 기준선은 2026-11-29 codex-agent-md 최종 검증의 실패 47개, 오류 6개이며 주 checkout 기준입니다(R4).

**E-8 사전 캡처 없음(U13 판정)**
- 이 plan에는 `mode: baseline` 캡처 단계가 없습니다.
- 모든 비교 대상(테스트 결과, golden, MANIFEST, `renderingBaseline`, 렌더 출력)은 나중에 `00b39ec6`에서 다시 만들 수 있습니다. 나중에 만들어도 task 수락을 막지 않습니다. 따라서 U13의 조건 ②를 만족하지 않습니다.

**E-9 모든 task Tester에 공통으로 넣는 정적 확인**
- T1–T9에서는 다음을 확인합니다(F14, A1-6).
  - `git -C <ROOT> diff --quiet <T0_SHA> -- lib/runtime 'shared/skill/runtime/*.mjs' 'shared/skill/runtime/**/*.mjs' tests/node/runtime-versions.test.mjs`
  - `node --test tests/node/runtime-versions.test.mjs`
- 모든 task에서 `git -C <ROOT> diff --quiet 00b39ec6 -- lib/watch lib/tui`를 확인합니다(A1-0e).

---

### Task T0: 런타임 — 같은 worktree bridge dispatch의 변경을 `allowedPaths`로 귀속

**Files:**
- Modify: `lib/runtime/role-dispatch-store.mjs`(`:100` prune 부속 파일 목록, `:121-129` 쓰기 방식 옆에 sidecar 함수, 순수 함수 `worktreeWriters`)
- Modify: `lib/runtime/role-observe.mjs`(`:570` 옆에 `pathsOverlap`, `:641-683` `detectViolations`, `:685-693` `toleratedRecord`)
- Modify: `lib/runtime/role-bridge.mjs`
  - start: `:61` 뒤, `:63` 앞에 겹침 검사. `:71` 앞에 sidecar 쓰기
  - resume: `:198` 뒤에 겹침 검사. `:207` 앞에 sidecar 쓰기
- Modify: `lib/runtime/role-supervisor.mjs`(`:14` import, `:746` 직전, `:927-930`, `:981-982`)
- Modify: `lib/runtime/role-dispatch-policy.mjs:79-109`(`RELEASE_CONDITIONS`)
- Modify(재생성): `shared/skill/runtime/{role-dispatch-store,role-observe,role-bridge,role-supervisor,role-dispatch-policy}.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Modify(수동): `tests/node/runtime-versions.test.mjs:10-11`
- Test(케이스 추가): `tests/node/role-observe.test.mjs`, `tests/node/role-dispatch-store.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/watch-dispatch.test.mjs`
- 조건부: `tests/node/plan.test.mjs:226-235` `renderingBaseline`(미결 PM-2)

allowedPaths: 위 파일 전부. `shared/skill/runtime/`의 5개 사본은 파일 단위로 적습니다.

**Interfaces:**
- Produces(`role-dispatch-store.mjs`):
  - `writeWorktreeRecord(codexHome: string, dispatchId: string, {segment: number, worktree: string}): Promise<void>`
    - 경로는 `dispatchDirectory(codexHome)/<dispatchId>.worktree`이고 mode는 `0600`입니다.
    - temp `.<id>.<uuid>.wt.tmp`에 쓴 뒤 rename합니다.
    - 내용은 `{"version":1,"dispatchId":…,"segment":…,"worktree":…}`와 끝 개행입니다.
    - 호출자는 routing lock을 잡고 있습니다.
  - `readWorktreeRecord(codexHome: string, dispatchId: string): Promise<{version:1, dispatchId:string, segment:number, worktree:string} | null>`
    - T0-1의 오류 목록에 해당하면 throw하지 않고 `null`을 반환합니다.
  - `worktreeWriters({leases: Lease[], records: Map<string, Record|null>, dispatchId: string, worktree: string, terminalSinceMs: number|null, excludeUnknown?: boolean}): Array<{dispatchId: string, allowedPaths: string[]}>`(v5: supervisor만 `excludeUnknown: true`)
    - 순수 함수입니다. 선택 조건은 T0-3의 1–5이고 결과는 `dispatchId` 순입니다.
- Produces(`role-observe.mjs`):
  - `pathsOverlap(a: string[], b: string[]): boolean`
    - 순수 함수이며 T0-2 의미를 따릅니다(`allowedBy`와 같은 규칙, 양방향).
  - `detectViolations({role, allowedPaths, before, after, headAdvance, otherOwners = []})`
    - 기존 반환값에 `attributedPaths: Array<{path: string, owners: string[]}>`(path 순)를 더합니다.
  - `toleratedRecord({toleratedRefs = [], toleratedControl = [], toleratedCommitPaths = [], attributedPaths = []} = {})`
    - 키 순서는 `refs`, `control`, `commitPaths`, `attributed`입니다.
    - `attributed`는 path 순 처음 100개이고, 넘으면 `truncated: true`입니다. 비어 있으면 키를 만들지 않습니다(PJ1).
- Produces(`role-dispatch-policy.mjs`):
  - `RELEASE_CONDITIONS.allowed_paths_overlap`. 문구는 spec T0-8 그대로입니다.
- 내부(`role-bridge.mjs`, export하지 않음):
  - `overlapHold({anchorHome, lease, worktree, runtimePlatforms}): Promise<boolean>`(PJ2)
  - 동작:
    1. `listLeases(anchorHome, {runtimePlatforms})`를 읽습니다.
    2. bridge이면서 `arc_implementer` 또는 `arc_tester`인 lease마다 `readWorktreeRecord`를 읽습니다.
    3. `worktreeWriters({…, terminalSinceMs: null})` 가운데 `pathsOverlap(owner.allowedPaths, lease.allowedPaths)`인 것이 있는지 반환합니다.
- Consumes: 없음(첫 task)

- [ ] **Step 1: 실패하는 단위 테스트 작성**(`role-observe.test.mjs`, `role-dispatch-store.test.mjs`). git과 시각에 의존하지 않습니다.
  - `pathsOverlap matches exact and directory-prefix entries symmetrically`
    - spec T0-9의 7쌍을 확인합니다. 기대값은 `true`, `false`, `false`, `true`, `true`, `false`, `false`입니다.
    - 각 쌍에서 `pathsOverlap(a,b) === pathsOverlap(b,a)`인지도 확인합니다.
  - `detectViolations attributes changes inside another owner's allowedPaths`
    - 기존 helper(`role-observe.test.mjs:909`, `:959`의 합성 snapshot 방식)로 before/after를 만듭니다. 구성은 `entries` Map, 같은 `head`/`refs`/`control`입니다.
    - role은 `arc_implementer`, allowedPaths는 `['mine/']`, `otherOwners`는 `[{dispatchId:'A', allowedPaths:['owned/']}, {dispatchId:'C', allowedPaths:['owned/y']}]`입니다.
    - `mine/x`는 통과합니다.
    - `owned/y`는 `attributedPaths`에 `{path:'owned/y', owners:['A','C']}`로 들어갑니다.
    - `owned/z`는 `{path:'owned/z', owners:['A']}`입니다.
    - `reason`은 `null`입니다.
    - rename 1: 원본 `owned/a`가 사라지고 대상 `mine/a`가 생기면 위반이 없습니다.
  - `detectViolations keeps unowned, control and rejected-advance paths as violations`
    - `stray/z`가 바뀌면 `changedPaths`는 `['stray/z']`이고 `reason`은 `'permission_violation_observed'`입니다.
    - rename 2: 원본 `stray/a`, 대상 `mine/a`이면 `stray/a`가 위반입니다.
    - control 라벨(예: `git:config`)이 바뀌면 `otherOwners`가 있어도 `controlChanged`에 들어가고 `reason`이 생깁니다.
    - `headAdvance = {state:'rejected', outOfScopePaths:['owned/q']}`이면 `owned/q`가 `changedPaths`에 들어갑니다.
    - 읽기 역할(`arc_reviewer`)이면 `allowed`는 `[]`이고, 소유자 경로는 귀속되며 소유자 없는 경로는 위반입니다(RQ5).
  - `detectViolations without otherOwners only adds empty attributedPaths`
    - 같은 입력으로 `otherOwners`를 생략한 결과와 `[]`를 넘긴 결과가 deepEqual입니다.
    - 두 결과 모두 `attributedPaths`는 `[]`입니다.
  - `toleratedRecord keeps the first 100 attributed paths and marks truncation`
    - 101개를 넣으면 `attributed.length`는 100이고, path 순 처음 100개이며, `truncated`는 `true`입니다.
    - 0개를 넣으면 기존처럼 `null`이거나 `attributed` 키가 없습니다.
    - 키 순서가 `['refs','control','commitPaths','attributed']`의 부분 순서인지 확인합니다.
  - `worktree record round-trips with 0600 and rejects malformed records`
    - 왕복과 mode `0600`을 확인합니다.
    - 잘못된 JSON, 키 추가, `version: 2`, `dispatchId` 불일치, segment `1.5`, 상대경로 `worktree`, 파일 없음은 모두 `null`입니다.
  - `worktree record files are not listed as leases and are pruned with their lease`
    - `.worktree`가 있어도 `listLeases` 결과가 같습니다.
    - `pruneTerminalLeases`가 31일 지난 `completed` lease를 지우면 `<id>.worktree`도 사라집니다.
    - 남은 lease의 `.worktree`는 남습니다.
  - `worktreeWriters selects active or recently terminal bridge writers in the same worktree`
    - 포함: `starting`, `running`, `unknown`
    - 제외: `reserved`
    - `terminalSinceMs = Date.parse('2026-01-01T00:00:00.000Z')`이면 `updatedAt`이 같은 시각인 `completed`는 포함, 1ms 이전은 제외입니다. `terminalSinceMs: null`이면 `completed`는 제외입니다.
    - 제외: native, 자기 자신, `allowedPaths: []`인 `arc_tester`, 다른 worktree, 기록 `null`, segment 불일치
    - 결과는 `dispatchId` 순입니다.
    - 고정 lease는 `role-dispatch-store.test.mjs:10-14`의 `lease()` helper로 만들고, `updatedAt`은 고정 ISO 값입니다.

- [ ] **Step 2: 실패 확인**
  - Run: `node --test tests/node/role-observe.test.mjs tests/node/role-dispatch-store.test.mjs`
  - Expected: 새 export가 없어서 새 테스트가 FAIL합니다. 기존 테스트는 PASS합니다.

- [ ] **Step 3: `role-dispatch-store.mjs`와 `role-observe.mjs`를 구현합니다.** 위 Interfaces와 spec T0-1–T0-3, T0-7, T0-8을 따릅니다.
  - `detectViolations`의 HEAD, ref, control 블록(`:642-663`, `:669-671`, `:673-679`)과 `reason` 공식(`:680`)은 바꾸지 않습니다.
  - `:666-668` 루프만 4단계 판정으로 바꿉니다.
  - 새 코드에 `=== 'gemini'`, `=== 'grok'` 리터럴을 쓰지 않습니다(`hardcoding-residual.test.mjs:129-143`).

- [ ] **Step 4: 단위 테스트 통과 확인**(Step 2와 같은 명령). Expected: PASS

- [ ] **Step 5: 실패하는 통합 테스트 작성**(`role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`, `watch-dispatch.test.mjs`)
  - 공통 절차(PJ11):
    - 기존 `setup(t, {roles: {arc_implementer: 'codex'}})`와 `prepare`, `runCli`를 씁니다. observe 반복은 `role-bridge-run.test.mjs:406-413` 패턴을 따릅니다.
    - B를 prepare한 **뒤에** 고정 lease A를 둡니다. A는 `createLease(f.claudeHome, {...await readLease(f.claudeHome, B), dispatchId:'fixed-a', requestId:'req-fixed-a', taskId:'TA', state:'running', allowedPaths:[…]})`로 만듭니다.
    - A의 기록은 `writeWorktreeRecord(f.claudeHome, 'fixed-a', {segment: 0, worktree: await fs.realpath(f.cwd)})`로 씁니다.
    - start 경로에는 capacity 검사가 없습니다(`role-bridge.mjs:52-75`, 직접 확인). prepare는 A가 없을 때 하므로 `duplicate_dispatch`와 capacity에 걸리지 않습니다.
  - `run holds allowed_paths_overlap while an overlapping bridge writer is active in the same worktree`
    - A는 `['src/']`, B는 `['src/a.js']`입니다.
    - 결과 reason code는 `allowed_paths_overlap`이고, `releaseCondition`은 spec T0-8 문구와 같습니다(A1-0f).
    - `readLease(B).state`는 `'reserved'`입니다.
    - 주입한 starter가 호출되지 않습니다. `role-bridge-run.test.mjs`의 기존 주입 starter 패턴을 따릅니다.
    - B의 `.worktree`와 artifact 디렉터리가 없습니다.
  - `run starts and records the worktree when no active writer overlaps`
    - 하위 케이스 5개: A가 다른 worktree 기록, A가 `['docs/']`, A가 `completed`, A의 기록 없음, B가 `arc_planner`
    - 각 케이스에서 starter가 호출되고, `readWorktreeRecord(B)`는 `{version:1, dispatchId:B, segment:0, worktree:realpath(f.cwd)}`입니다.
  - `supervisor attributes owned paths and fails on unowned paths`
    - 기존 가짜 Codex CLI를 씁니다.
    - `codexOk(f, n, {writes:[…]}, {sandbox:'workspace-write'})` 형태입니다(`:1362` 패턴).
    - `writes`의 각 경로는 `tests/node/role-fixtures.mjs:268`이 부모 디렉터리를 만들고 씁니다. 그래서 임의 경로를 쓸 수 있습니다. **T0-9 확인 결과: fixture 확장은 필요 없습니다.**
    - (a) A는 `running`, `['owned/']`, 기록 있음이고, B는 `['mine/']`입니다. child가 `mine/x`, `owned/y`, `stray/z`를 쓰면 다음과 같습니다.
      - `routeStatus`는 `failed`입니다.
      - record의 `violations.changedPaths`는 `['stray/z']`입니다.
      - `tolerated.attributed`는 `[{path:'owned/y', owners:['fixed-a']}]`입니다.
    - (b) `mine/x`와 `owned/y`만 쓰면 `completed`입니다.
    - (c) A가 `completed`이고 `updatedAt`이 `2000-01-01T00:00:00.000Z`이면 `owned/y`는 위반입니다.
    - (d) A가 `completed`이고 `updatedAt`이 `2999-01-01T00:00:00.000Z`이면 `owned/y`가 귀속되고 결과는 `completed`입니다.
  - `resume holds allowed_paths_overlap while an overlapping bridge writer is active`
    - `completed`이고 `sessionId`가 있는 B를 만듭니다. 방법은 기존 resume 테스트 패턴(`role-bridge-resume.test.mjs:341`, `:652`)을 따릅니다. 그다음 A(`running`, 겹침, 기록 있음)를 두고 resume합니다.
    - 결과는 hold `allowed_paths_overlap`입니다.
    - A가 capacity를 차지하므로 host limits `max_concurrent_subagents`는 2 이상으로 둡니다. capacity 검사가 겹침 검사보다 먼저입니다(`role-bridge.mjs:195-198`).
  - `resume rewrites the worktree record with the next segment`
    - 겹침이 없으면 resume 뒤 `readWorktreeRecord(B).segment`는 `lease.segment`(이전 값 + 1)이고, `worktree`는 현재 cwd의 realpath입니다.
  - `worktree record files do not change the leases watch reads`(`watch-dispatch.test.mjs`)
    - 같은 store에 `<id>.worktree`를 더해도 watch가 읽은 lease 목록이 같습니다(J17).
  - 이 단계의 테스트에는 sleep, 실제 동시 실행, 현재 시각 비교를 쓰지 않습니다(A1-0g).

- [ ] **Step 6: 실패 확인**
  - Run: `node --test tests/node/role-bridge-run.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/watch-dispatch.test.mjs`
  - Expected: overlap과 record 테스트가 FAIL합니다. watch 테스트는 PASS할 수 있습니다(무영향 고정).

- [ ] **Step 7: `role-bridge.mjs`, `role-supervisor.mjs`, `role-dispatch-policy.mjs`를 구현합니다.**
  - start: `:61`에서 `resolveWorktree`가 성공한 직후 `overlapHold`를 부릅니다. true이면 `result = blank(context, dispatchId, 'hold', 'allowed_paths_overlap'); return;`입니다.
    - `listLeases`가 throw하면 바깥의 기존 lock 오류 경로를 탑니다(J15).
    - `:71` 바로 앞에서 `writeWorktreeRecord(anchorHome, dispatchId, {segment: lease.segment, worktree: target.realpath})`를 부릅니다.
  - resume: `:198` 직후에 같은 검사를 합니다. `:207` `clearCancel` 바로 앞에서 `{segment: lease.segment + 1, worktree: target.realpath}`로 씁니다.
  - supervisor:
    - `:746` 직전에 `const sinceMs = Date.now()`
    - `:928` 직전에 `locked(async () => …)` 안에서 자기 기록을 확인한 뒤 `otherOwners`를 계산합니다. 오류가 나면 `[]`입니다(spec T0-6).
    - `:930`에서 `otherOwners`를 전달합니다. fallback 객체에 `attributedPaths: []`를 더합니다.
    - `:981` `toleratedRecord(violations)`는 그대로 `attributedPaths`를 받습니다.
    - `:982` `violations` 구조는 그대로입니다.
  - `RELEASE_CONDITIONS`에 T0-8 문구를 추가합니다.

- [ ] **Step 8: 테스트 통과 확인.** Step 2와 Step 6의 명령을 실행합니다. Expected: PASS

- [ ] **Step 9: 재생성(spec T0-10 순서)**
  1. `node scripts/update-runtime-assets.mjs`
  2. `node scripts/update-manifest.mjs`
  3. `node tests/node/fixtures/installed-layout.mjs --write`
  4. `runtime-versions.test.mjs`
     - `:10` `previousRuntimeHash`에 기존 `:11` 값 `sha256:db367c9ccec8695356689138fe2f9df3b1f62e2dcd3227c435a2d0f503d574b2`를 넣습니다.
     - `:11` `baselineHash`에는 `node --test tests/node/runtime-versions.test.mjs`가 실패 메시지로 보여 주는 actual 값을 넣습니다.
     - `:9`, `:15`, `:34`는 그대로입니다.
     - 다시 실행해 PASS를 확인합니다. `:59`의 `notEqual` 두 개가 성립해야 합니다.
  5. `node --test tests/node/plan.test.mjs`
     - `renderingBaseline`만 실패하면 측정값 8개로 갱신하고, 그 사실을 보고에 적습니다(미결 PM-2).
     - 다른 실패가 있으면 멈추고 보고합니다.

- [ ] **Step 10: 커밋(Orchestrator, 수락 뒤)**
  ```
  feat(runtime): 같은 worktree bridge dispatch의 변경을 allowedPaths로 귀속

  - dispatch별 worktree sidecar 기록과 쓰기 소유자 선택 함수 추가
  - start와 resume에서 allowedPaths 겹침을 allowed_paths_overlap으로 보류
  - supervisor 비교에서 다른 소유자 경로를 빼고 tolerated.attributed에 기록
  - 런타임 사본, MANIFEST, 설치 golden, 런타임 해시 갱신
  ```

**이 task가 바꾸는 것을 고정하는 소비자**

| 소비자 | 영향 | 근거 |
|---|---|---|
| `shared/skill/runtime/*.mjs` 사본 | 5개 재생성. `--check`가 drift를 실패로 봄 | s4 §5, `scripts/update-runtime-assets.mjs:22-23` |
| `MANIFEST.sha256` | `lib/runtime`과 사본 줄 10개 | s4 §5(`MANIFEST.sha256:159-160,272-273` 예) |
| `installed-layout-golden.json` | `skills/arc/runtime/*.mjs` 5개 | s4 §5(`:41-46` 예) |
| `runtime-versions.test.mjs:10-11` | 해시 2개 | s4 §5, 직접 확인(`:9-11`) |
| `plan.test.mjs` `renderingBaseline` | `generated.skill`에 runtime이 들어가면 8개 모두 바뀜 | 직접 확인(`plan.test.mjs:242,246`), 포함 여부는 미확인(SL-1, PM-2) |
| `instruction-contracts.json` protected | **영향 없음.** 5개 파일은 protected 목록에 없음 | 직접 확인(`instruction-contracts.json:175-202`) |
| `rule-pins.json` | 변경 없음(A1-0c). 새 문장은 T1이 넣음 | spec §5.0 |
| managed block, `check:role-policy` | 영향 없음(정책 원천 불변) | spec §5.4 |
| test-scope-contract, agent-fragments | 영향 없음(문서와 fragment 불변) | — |
| Python 계약 테스트 | 영향 없음. 확인만 함(MANIFEST를 읽는 테스트는 mirror에서 통과해야 함) | R4 |
| lease 디렉터리를 나열하는 테스트(R15) | **기대값 변경 없음으로 판단** | 직접 확인. 아래 R15 해소 |
| reason 목록 고정 | 없음. 항목 추가는 기존 테스트를 깨지 않음 | s4 §4(`dispatch-lease-v2.test.mjs:173-175`, `status-labels.test.mjs:11-12`) |
| `detectViolations` 전체 객체 deepEqual | `role-observe.test.mjs:218`, `:413` 두 곳. 기대 객체에 `attributedPaths: []`만 더함(v2, 사용자 승인 2026-11-29) | T0 Implementer 보고. v1의 "찾지 못함"은 오조사 |
| `toleratedRecord` 기대값(`role-bridge-run.test.mjs:1283-1298`) | 빈 `attributed`를 만들지 않으면(PJ1) 그대로 통과 | 직접 확인(`role-observe.mjs:685-693`) |

**R15 해소(직접 확인)**
- `role-routing-dispatch.test.mjs:26` `leaseCount`(`:187-902`의 13곳): 모두 prepare만 하고 run하지 않습니다. sidecar는 run의 starter 직전에만 생기므로 영향이 없습니다(`:395`는 prepare 2회, `:878`은 native prepare 1회).
- `role-dispatch-store.test.mjs:35`, `:84`: `createLease`와 `prune`만 씁니다. sidecar가 없으므로 영향이 없습니다. 새 prune 케이스는 별도 테스트로 둡니다.
- `role-bridge-run.test.mjs:415`: 디렉터리의 파일에 SECRET이 없는지만 확인합니다. sidecar에는 dispatchId와 worktree 경로만 있으므로 그대로 통과합니다.
- `role-routing-publish.test.mjs:38`: `arc-role-dispatch`를 제외하고 나열하므로 영향이 없습니다.
- anchor 이동은 기록을 옮기지 않습니다("Dispatch history stays", `lib/management/operations.mjs:148`). 따라서 sidecar 이동은 필요 없습니다.

**수락 기준:** spec A1-0a–A1-0g, A1-7

**Tester (`mode: task`, fresh)**
- 실행 위치: `<ROOT>`(E-1). 로그: `<LOG>`(E-3)
- 1) check(E-5 순서): 4개 모두 종료 코드 0이어야 합니다(A1-7). `update-runtime-assets --check`는 A1-0a의 일부입니다.
- 2) Node 테스트(E-4 형식, 파일마다 로그 1개)와 실행 이유
  - `role-observe`, `role-dispatch-store`, `role-bridge-run`, `role-bridge-resume`: 바뀐 모듈을 직접 실행하고 새 케이스가 있습니다.
  - `dispatch-lease-v2`, `role-routing-dispatch`, `role-routing-anchor`: lease 스키마, `listLeases`, prune 소비자이고 R15에 해당합니다.
  - `grok-bridge`, `gemini-bridge`, `composite-live`: 같은 supervisor와 bridge 경로를 쓰는 다른 플랫폼입니다.
  - `watch-dispatch`: R11, J17
  - `runtime-assets`, `manifest`, `runtime-versions`: 바이트 고정
  - `hardcoding-residual`: 새 코드의 플랫폼 리터럴
  - `status-labels`: reason 표
  - `plan`: PM-2
- 3) 정적 확인
  - A1-0a: `git -C <ROOT> diff --name-only 00b39ec6 -- lib/runtime`의 결과가 정확히 5개 파일입니다.
  - A1-0b
    - `git -C <ROOT> diff 00b39ec6 -- lib/runtime/bootstrap.mjs`가 비어 있습니다.
    - `role-dispatch-store.mjs` diff에 `KEYS`, `validateLease` 정의 줄의 삭제나 변경이 없습니다.
    - `runtime-versions.test.mjs` diff는 `:10-11`뿐입니다.
    - `cooperative-9` 6곳이 그대로입니다: `grep -n "cooperative-9" lib/runtime/bootstrap.mjs shared/skill/runtime/bootstrap.mjs tests/node/runtime-versions.test.mjs tests/node/composite-live.test.mjs`
  - A1-0c
    - `role-observe.mjs` diff의 삭제 줄(`-`)에 `observeHeadAdvance` 본문, `:642-663`, `:669-671`, `:673-680` 내용이 없습니다.
    - `git -C <ROOT> diff --quiet 00b39ec6 -- tests/node/fixtures/rule-pins.json`
  - A1-0d: `git -C <ROOT> diff 00b39ec6 -- tests/node`에서 기존 단언 줄의 삭제나 변경은 다음만 허용합니다.
    - `runtime-versions.test.mjs:10-11`
    - (PM-2가 승인되면) `plan.test.mjs` `renderingBaseline`
    - `role-observe.test.mjs:218`, `:413`의 기대 객체에 `attributedPaths: []`를 더하는 것(그 밖의 키와 값은 그대로, v2)
    - 그 밖의 변경은 추가 줄이어야 합니다.
  - A1-0e: E-9
  - A1-0g: 새로 추가한 테스트 줄에 `setTimeout`, `sleep`, `Date.now()`, `new Date()`(인자 없음)가 없습니다.
- 통과 기준
  - 위 Node 테스트의 `.exit`가 모두 0입니다.
  - 새 케이스 이름이 TAP에 `ok`로 나옵니다.
  - 정적 확인이 모두 성립합니다.
- 기준선 비교: 실패한 이름만 E-7로 분류합니다.
- 제품 호출 순서
  - 통합 시험은 prepare(`role-routing.mjs:263-293`) → run-dispatch(`role-bridge.mjs:52-75`) → observe 순서입니다.
  - supervisor 비교 순서는 before(`role-supervisor.mjs:746`) → 소유자 읽기 → after(`:928`) → `detectViolations`(`:930`) → record(`:981-982`)입니다.
- 보류 조건: PM-2가 정해지기 전에는 `plan.test.mjs` 결과로 T0을 수락하지 않습니다. 다른 기준은 독립적으로 판정합니다.

---

### Task T1: P2 — 동시 실행 규칙, `mode: baseline`, BASE 대체 위치

**Files:**
- Modify: `shared/skill/references/verification-common.md:8`(P2-1), `:50`(P2-5, P2-6), `:50` 문단 뒤와 `:52` 앞(P2-7)
- Modify: `{claude,codex,gemini,grok}/skill/references/handoff-prep.md:80`(P2-2)
- Modify: `{claude,codex,gemini,grok}/skill/SKILL.md:20`(P2-3)
- Modify: `lib/prompts/agent-fragments.json:94` tester step 1(P2-4)
- Modify: `shared/skill/references/coordination-common.md` `### Bridge target rules` 절 끝, Grok 블록 뒤와 `coordination-bridge-tool-access` anchor 앞(P2-8 v2, spec v3 위치, `**All platforms**` 라벨)
- Modify: `shared/skill/references/planning-common.md:92`(P2-9 v2, **미결 PM-1이 정해진 뒤에만**)
- Modify: `docs/harness-operation.md:93` 끝, `:97` 앞(P2-10)
- Modify(수동): `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs:14`, `tests/node/plan.test.mjs:226-235`
- Modify(재생성): `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`

**Interfaces:**
- Consumes: T0의 reason 이름 `allowed_paths_overlap`, record 키 `tolerated.attributed`. P2-8과 P2-10 문장에 글자 그대로 씁니다.
- Produces: 다음 표기를 T2–T9가 동결 대상으로 씁니다(F1–F6).
  - mode 필드 표기 `` `mode: task | final | baseline` ``
  - `**Baseline mode:**` 문단
  - RP-838–RP-855

- [ ] **Step 1: 문장 편집.** spec §5.1의 Old/New/Insert를 글자 그대로 적용합니다.
  - 4플랫폼 파일은 같은 편집을 합니다.
  - P2-6에는 `.claude/worktrees/` 문구를 쓰지 않습니다(`test-scope-contract.test.mjs:463`).
  - P2-7은 앞뒤에 빈 줄을 둔 독립 문단입니다.
  - P2-9는 `MAY run in parallel`을 씁니다. `MAY run concurrently`는 `test-scope-contract.test.mjs:43`의 폐기 문구입니다(spec v3).
  - P2-9 링크는 PM-1 결정을 따릅니다. 권고안은 `[coordination](coordination.md#bridge-target-rules)`입니다.
- [ ] **Step 2: `test-scope-contract.test.mjs:14` `modeField`를 `` `mode: task | final | baseline` ``로 바꿉니다(S3).**
- [ ] **Step 3: pin 갱신(이전→이후).** 각 `text`를 spec §5.1 New의 해당 문장으로 바꿉니다. `platforms`, `doc`, `category`, `origin`은 그대로입니다.
  - RP-455(`rule-pins.json:6504`) ← P2-2 첫 문장
  - RP-066(`:911`) ← P2-3
  - RP-483(`:6925`) ← P2-4 step 1. 기존 pin이 step 1 전체를 덮는 범위 안에서 Old 구절만 New로 바꿉니다.
  - RP-428(`:6099`) ← P2-5
- [ ] **Step 4: 새 pin 추가**(PJ3, PJ5)
  - `origin`은 `docs/superpowers/plans/2026-11-29-harness-doc-refactor-4.md:T1 <P-ID>`입니다.
  - `platforms`는 4개 모두입니다.
  - `text`는 spec §5.1 문장 그대로입니다. 문단 접두 `**Baseline mode:** `와 bullet 접두 `- Snapshot attribution: `는 빼고 문장 본문부터 씁니다.

  | ID | doc | category | 문장 |
  |---|---|---|---|
  | RP-838 | handoff-prep | approval | P2-2 Insert "A `mode: baseline` brief also cites …" |
  | RP-839 | agent:tester | prohibition | P2-4 Insert "In baseline mode, run only …" |
  | RP-840 | verification | permission | P2-6 "If the environment blocks running tests at that path, …" |
  | RP-841 | verification | approval | P2-7 문장 1 "A plan MAY name a pre-change capture, …" |
  | RP-842 | verification | approval | P2-7 문장 2 "Otherwise the plan names no capture …" |
  | RP-843 | verification | approval | P2-7 문장 3 "Orchestrator assigns that step to a fresh Tester …" |
  | RP-844 | verification | prohibition | P2-7 문장 4 "The baseline Tester runs only those commands …" |
  | RP-845 | verification | prohibition | P2-7 문장 5 "If the base worktree needs prerequisites …" |
  | RP-846 | verification | approval | P2-7 문장 6 "A capture records base state only: …" |
  | RP-847 | verification | permission | P2-7 문장 7 "Because the base worktree is a separate checkout, …" |
  | RP-848 | coordination | permission | P2-8 문장 1 "A bridge dispatch compares Git-visible snapshots …" |
  | RP-849 | coordination | permission | P2-8 문장 2 "A changed path outside the dispatch's own `allowedPaths` …" |
  | RP-850 | coordination | prohibition | P2-8 문장 3 "Any other change in that worktree during the run, …" |
  | RP-851 | coordination | permission | P2-8 문장 4 "Bridge dispatches that share one worktree MAY run concurrently …" |
  | RP-852 | coordination | prohibition | P2-8 문장 5 "While a native Implementer or Orchestrator writes …" |
  | RP-853 | coordination | git | P2-8 문장 6 "While a bridge dispatch whose workspace is a worktree is …" |
  | RP-854 | coordination | permission | P2-8 문장 7 "Dispatches whose workspace is a different checkout, …" |
  | RP-855 | planning | permission | P2-9 Insert(PM-1이 정한 링크 포함) |

- [ ] **Step 5: 재생성.** 정책 원천은 바뀌지 않으므로 §5.4의 2–4단계는 해당하지 않습니다.
  1. `node scripts/update-manifest.mjs`
  2. `node tests/node/fixtures/installed-layout.mjs --write`
  3. `node --test tests/node/plan.test.mjs`가 실패 메시지로 보여 주는 actual 값으로 `renderingBaseline` 8개를 갱신합니다(PJ14).
  4. `plan.test.mjs`를 다시 실행해 PASS를 확인합니다.
- [ ] **Step 6: 커밋(Orchestrator, 수락 뒤)**
  ```
  feat(skill): 같은 worktree 동시 실행 규칙과 Tester baseline 모드 추가

  - verification에 mode: baseline 정의, 예외 구절, BASE 대체 위치 추가
  - SKILL.md, handoff-prep, Tester step 1의 mode 목록에 baseline 추가
  - coordination에 snapshot 귀속과 같은 worktree 동시 실행 규칙 추가
  - planning에 bridge Implementer 동시 실행 조건 추가
  - harness-operation에 경로 귀속과 Orchestrator 커밋 대기 문장 추가
  - rule pin, modeField, MANIFEST, 설치 golden, renderingBaseline 갱신
  ```

**소비자**

| 소비자 | 영향 | 근거 |
|---|---|---|
| `rule-pins.json` | 갱신 4개(RP-455, RP-066, RP-483, RP-428), 신규 18개 | spec §5.1, s2 Q2 P2 표, 직접 확인(`:6504`) |
| `test-scope-contract.test.mjs` | `:14` 수정. 다시 확인할 곳: `:129-137`, `:424-425`(`**Baseline:**` 1개), `:444-450`, `:460-464`(RP-437–439 연속, `.claude/worktrees/` 부재) | s2 Q2, spec S1–S3 |
| `composite-instructions.test.mjs:37-44` | SKILL.md `:20` 정규식이 그대로 통과해야 함 | s2 Q2, spec P2-3 |
| `agent-fragments.test.mjs` | fragment 수 29 유지, `:145-159` 순서 유지(step 1만 바뀜) | spec J4, s2 |
| `instruction-layout.test.mjs` | SKILL.md bytes/lines 상한(약 18 bytes 증가) | s2 정책 거버넌스(`:75,82-83`), spec J6′ |
| `renderingBaseline` | 8개 모두 | s2(`plan.test.mjs:226-235`) |
| MANIFEST, golden | references, SKILL.md, agents 렌더 대상 | s2 공통 재생성 도구 |
| Python `test_harness_contract.py`, `test_arc_policy.py` | 링크 해석(`:745-781`)과 문서 정규식 | 직접 확인. P2-9 anchor는 PM-1 |
| `docs/harness-operation.md` 소비자 | **테스트와 pin 없음** | 직접 확인: `tests/`에서 `harness-operation` 0건. `rule-pins.test.mjs:20-25`의 doc 목록에 없음. 링크 검사(`:746-750`)는 skill 문서만 훑음 |
| managed block, 런타임 사본, protected 해시 | 영향 없음 | spec §5.4 |

**P2-9 anchor 확인 결과(직접 확인)**
- `coordination-bridge-target-rules` id는 `shared/skill/references/coordination-common.md:152`에만 있습니다.
- 4플랫폼 `coordination.md`에는 heading `### Bridge target rules`(claude `:104`, codex `:101`, gemini/grok `:104`)와 공용 링크만 있습니다.
- 링크 검사는 `coordination.md`를 플랫폼 파일로 해석하고, heading slug와 `<a id>`에서 anchor를 찾습니다(`test_harness_contract.py:760-781`). 따라서 spec 문안대로 쓰면 실패합니다. → **미결 PM-1**
- `docs/harness-operation.md:89`의 `#bridge-target-rules`는 heading slug이고 유효합니다.

**수락 기준:** spec A1-1, A1-2, A1-5(T1분), A1-6, A1-7

**Tester (`mode: task`, fresh)**
- 실행 위치: `<ROOT>`. 로그: `<LOG>`
- 1) check: E-5의 4개
- 2) Node 테스트와 이유
  - `rule-pins`(pin 갱신과 신규)
  - `test-scope-contract`(modeField, 문단 위치)
  - `composite-instructions`(SKILL.md)
  - `agent-fragments`(step 1)
  - `instruction-layout`(SKILL 상한)
  - `plan`(`renderingBaseline`)
  - `runtime-versions`(F14)
- 3) Python: `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_harness_contract.py tests/test_arc_policy.py -v`. 링크 해석과 정규식을 확인합니다.
- 4) 정적 확인
  - A1-1, A1-2 grep: 4플랫폼과 shared에서 각 새 문장이 effective 문서 기준으로 1회씩 있습니다. 확인 대상은 `rule-pins` 테스트 결과와 `grep -c`입니다.
  - v1 문안 두 개가 0건입니다: "While a bridge Implementer writes in a worktree, Orchestrator starts no other dispatch", "While any Implementer or Orchestrator writes in a worktree"
  - `docs/harness-operation.md` diff는 P2-10 두 문장의 추가뿐입니다.
  - E-9
- 5) pin 수: `"id": "RP-` 개수가 851(833 + 18)이고 삭제된 ID가 없습니다.
- 통과 기준: 모든 `.exit`가 0입니다. Python은 새 실패가 0입니다(E-7). 정적 확인이 모두 성립합니다.
- 보류 조건: PM-1이 정해지지 않으면 T1을 시작하지 않습니다.

---

### Task T2: P1 — 로그 redirect와 테스트별 reporter

**Files:**
- Modify: `shared/skill/references/verification-common.md:14` 문단 끝(P1-1)
- Modify: `lib/prompts/agent-fragments.json:94` tester step 2 끝(P1-2)
- Modify(수동): `rule-pins.json`, `plan.test.mjs` `renderingBaseline`
- Modify(재생성): `MANIFEST.sha256`, `installed-layout-golden.json`

**Interfaces:** Consumes T1 F1–F8. step 2 끝 위치는 T3의 P3-3 앞입니다. Produces RP-856–RP-859.

- [ ] **Step 1: spec §5.2 Insert를 그대로 넣습니다.** RP-6580은 그대로입니다. step 2 안의 기존 문장은 쪼개지 않습니다(S6).
- [ ] **Step 2: 새 pin**(origin `…:T2 <P-ID>`, 4플랫폼)

  | ID | doc | category | 문장 |
  |---|---|---|---|
  | RP-856 | verification | approval | P1-1 문장 1 "Tester briefs that assign suite runs MUST name the temporary location for logs, …" |
  | RP-857 | verification | approval | P1-1 문장 2 "Tester redirects the standard output and standard error …" |
  | RP-858 | verification | prohibition | P1-1 문장 3 "If that location cannot be written, Tester reports an environment block." |
  | RP-859 | agent:tester | approval | P1-2 "Redirect each suite command's standard output …" |

- [ ] **Step 3: 재생성.** T1 Step 5와 같습니다.
- [ ] **Step 4: 커밋**
  ```
  feat(skill): Tester 로그 redirect와 테스트별 reporter 규칙 추가

  - verification Command execution에 로그 위치, redirect, reporter 규칙 추가
  - Tester step 2에 같은 실행 규칙 추가
  - rule pin, MANIFEST, 설치 golden, renderingBaseline 갱신
  ```

**소비자**

| 소비자 | 영향 | 근거 |
|---|---|---|
| `rule-pins.json` | 신규 4개. RP-6580(`:6580`)과 step 2의 기존 pin은 그대로 | spec P1-1/P1-2, s2 P1/P3 표 |
| `test-scope-contract.test.mjs:190-210` | Command execution 문단 위치. 문단 안에 넣으므로 위치 불변 | s2 |
| `agent-fragments.test.mjs:145-159` | step 3과 step 5 순서. step 2 끝에만 넣음 | s2, spec S6 |
| `renderingBaseline`, MANIFEST, golden | 바뀜 | s2 |
| Python 정규식 | 다시 확인 | 이번 판단(PJ9) |

**수락 기준:** A1-3(P1분), A1-5, A1-6, A1-7

**Tester (`mode: task`):**
- 실행 위치와 로그는 T1과 같습니다.
- check: E-5
- Node: `rule-pins`, `test-scope-contract`, `agent-fragments`, `instruction-layout`, `plan`, `runtime-versions`
- Python: T1과 같습니다.
- 정적 확인
  - P1-1과 P1-2가 4플랫폼 effective verification과 렌더된 Tester에 1회씩 있습니다.
  - pin 수가 855입니다.
  - E-9
- 통과 기준: T1과 같습니다.
- 보류 조건: 없음

---

### Task T3: P3 — 브리프 자체 점검, 끝까지 실행, 소비자 목록, resume 구분

**Files:**
- Modify: `coordination-common.md`의 `:67` 뒤, `:69` anchor 앞(P3-1)
- Modify: `verification-common.md:14`, P1-1 뒤(P3-2)
- Modify: `agent-fragments.json:94` step 2, P1-2 뒤(P3-3)
- Modify: `agent-fragments.json:58` `planner.task-shape` 끝(P3-4)
- Modify: `planning-common.md:80` 문단 끝(P3-5)
- Modify: `handoff-common.md:182` 끝(P3-6)
- Modify(수동): `rule-pins.json`, `renderingBaseline`
- Modify(재생성): MANIFEST, golden

**Interfaces:** Consumes T1–T2. Produces RP-860–RP-866.

- [ ] **Step 1: spec §5.3 Insert를 그대로 넣습니다.** 다음 pin은 그대로입니다: `:2262`, `:7166`, `:7181`, `:7500`
- [ ] **Step 2: 새 pin**

  | ID | doc | category | 문장 |
  |---|---|---|---|
  | RP-860 | coordination | approval | P3-1 문장 1 "Before sending a brief, Orchestrator checks it against its sources: …" |
  | RP-861 | coordination | approval | P3-1 문장 2 "Orchestrator corrects any gap before dispatch." |
  | RP-862 | verification | approval | P3-2 "A failing test or check is a result, not a stop condition: Tester finishes …" |
  | RP-863 | agent:tester | approval | P3-3 "A failing test or check is a result, not a stop condition: finish …" |
  | RP-864 | agent:planner | approval | P3-4 "For each task, also list the consumers that pin what it changes, …" |
  | RP-865 | planning | approval | P3-5 "Each task also lists the consumers that pin what it changes …" |
  | RP-866 | handoff | approval | P3-6 "When only the brief was defective, …" |

- [ ] **Step 3: 재생성.** T1 Step 5와 같습니다.
- [ ] **Step 4: 커밋**
  ```
  feat(skill): 브리프 점검, 끝까지 실행, 소비자 목록, resume 구분 규칙 추가

  - coordination에 Orchestrator 브리프 자체 점검 문단 추가
  - verification과 Tester step 2에 실패 뒤 끝까지 실행하는 규칙 추가
  - planning과 Planner task-shape에 task별 소비자 목록 추가
  - handoff에 브리프 결함만 있을 때 resume하는 규칙 추가
  - rule pin, MANIFEST, 설치 golden, renderingBaseline 갱신
  ```

**소비자**

| 소비자 | 영향 | 근거 |
|---|---|---|
| `rule-pins.json` | 신규 7개. `:2262`, `:7166`, `:7181`, `:7500`은 그대로 | spec §5.3, s2 |
| `coordination-common.md:58-67` 고정 brief 순서 | 목록 뒤 독립 문단이므로 목록 불변 | s2(항목 번호 pin 여부는 미확인, rule-pins 테스트가 확인) |
| `test-scope-contract.test.mjs:190-210`, `:87-98` | 문단 위치와 profileSteps | s2 |
| `agent-fragments.test.mjs` | 수정 없이 통과(A1-3) | spec J4 |
| `renderingBaseline`, MANIFEST, golden | 바뀜 | s2 |
| Python 정규식 | 다시 확인 | PJ9 |

**수락 기준:** A1-3, A1-5, A1-6, A1-7

**Tester (`mode: task`):**
- 위치, check, Node 목록, Python은 T2와 같습니다.
- 정적 확인
  - P3-1–P3-6이 effective 문서와 렌더된 profile(4플랫폼)에 각 1회 있습니다.
  - `agent-fragments.test.mjs`에 diff가 없습니다.
  - pin 수가 862입니다.
  - E-9
- 보류 조건: 없음

---

### Task T4: P4 — 커밋 본문 형식, trailer 제거, 정책

**Files:**
- Modify: `shared/skill/references/commit-common.md:13`(P4-1), `:32`(P4-2), `:34`(P4-3 삭제)
- Modify: `shared/skill/references/handoff-prep-common.md:42`(P4-4)
- Modify: `shared/skill/references/planning-common.md:142`(P4-5)
- Modify: `{claude,codex,gemini,grok}/skill/references/commit.md:11`(P4-6)
- Modify: `lib/policy/role-policy.json:433`(evidence 삭제), `:436`(text)(P4-7)
- Modify(재생성)
  - managed block 16개: 4플랫폼 `planning.md`, `handoff-prep.md`, `verification.md`, `commit.md`
  - `shared/skill/runtime/role-policy.json`, `MANIFEST.sha256`, `installed-layout-golden.json`
- Modify(수동)
  - `tests/node/fixtures/instruction-contracts.json:190,195`
  - `rule-pins.json`
  - `tests/node/role-policy.test.mjs:134,170`
  - `tests/test_harness_contract.py:49`, `:68-71`(주석 1줄과 정규식 3줄 삭제)
  - `plan.test.mjs` `renderingBaseline`

**Interfaces:** Consumes T1–T3. Produces RP-867. 동결 F10–F13이 생깁니다.

- [ ] **Step 1: 원천을 고칩니다.** spec §5.4 P4-1–P4-7을 그대로 적용합니다. `:433` 앞 항목의 쉼표를 정리합니다.
- [ ] **Step 2:** `npm run update:role-policy`
- [ ] **Step 3:** `node scripts/update-runtime-assets.mjs`. `role-policy.json` 사본만 바뀌어야 하고 `.mjs`는 그대로입니다(F14).
- [ ] **Step 4: protected 해시 2곳**(`:190`, `:195`)을 새 `lib/policy/role-policy.json`의 sha256으로 고칩니다. 두 값은 같아야 합니다.
- [ ] **Step 5: pin과 테스트 고정값**
  - `rule-pins.json:3938` 항목 `text`를 "… and final message; verify revision scope."로 바꿉니다(P4-1). origin을 인용하는 `plan-level-records-contract.test.mjs:13`도 다시 확인합니다.
  - RP-789(`:11457`)의 `text`를 "Add a footer only when needed; preserve Git trailers."로 바꿉니다. `platforms: ["codex"]`는 그대로입니다(PJ4).
  - 새 pin RP-867을 추가합니다.
    - doc `commit`, category `git`, 4플랫폼
    - text "The body of every implementation and follow-up commit is a short bullet list of the work, one line per item, with no plan revision history, approval times, review rounds, dispatch IDs or test logs; other commits add a body only when needed, in the same form."
  - `role-policy.test.mjs:134`, `:170`의 배열에서 `'plan-revision-trailers'`를 지웁니다.
  - `test_harness_contract.py:49`의 끝을 `all pending revisions and no implementation files`로 바꿉니다.
  - `:68`(R-9 주석), `:69-71`(정규식 3개)을 지웁니다. 다른 정규식은 완화하지 않습니다.
- [ ] **Step 6:** `node scripts/update-manifest.mjs`
- [ ] **Step 7:** `node tests/node/fixtures/installed-layout.mjs --write`
- [ ] **Step 8:** `renderingBaseline`을 측정값으로 갱신합니다(PJ14).
- [ ] **Step 9: 커밋**
  ```
  feat(skill): 커밋 본문 목록 형식 추가와 Plan-* trailer 의무 제거

  - commit.md 형식 문장에 작업 목록 본문 규칙 추가
  - commit, handoff-prep, planning에서 trailer 의무와 검증 문구 제거
  - planning.plan-revision 정책에서 trailer evidence와 문장 제거
  - managed block, 런타임 정책 사본, protected 해시 재생성
  - rule pin, 정책 테스트, Python 계약 정규식 갱신
  - MANIFEST, 설치 golden, renderingBaseline 갱신
  ```

**소비자**

| 소비자 | 영향 | 근거 |
|---|---|---|
| managed block 16개 | 재생성 | s2 P4 표(`placement.mjs:6,8,9,10`), 직접 확인(4플랫폼 `commit.md:28`, `handoff-prep.md:98`, `planning.md:130/133`, `verification.md:97/95`) |
| `shared/skill/runtime/role-policy.json` | 재생성 | s2, 직접 확인(`:433`) |
| `instruction-contracts.json:190,195` | 해시 2개 | s2, 직접 확인 |
| `instruction-layout.test.mjs:66-70`, `:107-109` | 규칙 도달과 protected | s2 |
| `role-policy.test.mjs:134,170` | evidence 배열 | 직접 확인 |
| `rule-pins.json` | `:3938`과 RP-789 갱신, RP-867 신규 | 직접 확인(`:3938` text), s2 |
| `plan-level-records-contract.test.mjs:13` | `:3938` origin 인용 | s2 |
| `language.test.mjs:111` | `{{ARC_COMMIT_LANGUAGE_POLICY}}` 문장은 그대로 | s2, spec P4-6 |
| `test_harness_contract.py:49`, `:66`, `:68-71` | `:49` 수정, `:66` 그대로, `:68-71` 삭제 | 직접 확인 |
| `renderingBaseline`, MANIFEST, golden | 바뀜 | s2 |
| `policyHash` 운영 영향 | 재설치 필요(범위 밖) | s2, spec R2 |

**수락 기준:** A1-4(a)–(e), A1-5(총 863), A1-6, A1-7

**Tester (`mode: task`):**
- check: E-5. 이 task에서 처음으로 `check:role-policy`가 실질적인 검사가 됩니다.
- Node와 이유
  - `rule-pins`, `test-scope-contract`
  - `instruction-layout`(protected, 도달)
  - `role-policy`(evidence)
  - `plan`
  - `plan-level-records-contract`(`:3938` origin)
  - `language`(정책 문장)
  - `runtime-versions`(F14, `role-policy.json`만 바뀌어 해시 불변. s2 런타임 해시 절)
  - `runtime-assets`(사본)
- Python: T1과 같습니다.
- 정적 확인
  - A1-4(c): `grep -rn -e 'Plan-Revision:' -e 'Plan-Approved-At' -e 'Plan-Reason' -e 'plan-revision-trailers' -e 'revisions/trailers' -e 'required trailers' shared/ claude/skill codex/skill gemini/skill grok/skill lib/policy tests/`가 0건입니다.
  - A1-4(d): 4플랫폼 `commit.md`에 `preserve Git trailers`가 있습니다.
  - A1-4(e): `test_harness_contract.py`에 `plan-revision: ` 정규식이 없습니다.
  - pin 수 863, E-9
- 보류 조건: 없음

---

## Part 2 공통 절차(T5–T9)

- **기준:** 대상 줄은 T4 커밋 뒤의 문서 기준으로 다시 셉니다(J12). 후보는 s1-scouter §E(병합)와 §F(모호), 그리고 J9입니다. Orchestrator가 s1-scouter 경로를 brief에 적습니다(SL-2).
- **규칙:** spec §7.1(조동사), §7.2(병합), §7.3(모호 문장), §7.5(pin 이전→이후)를 따릅니다.
  - managed block은 원천에서만 고칩니다.
  - 같은 문장이 여러 플랫폼에 있으면 같은 task에서 같은 편집을 합니다. 묶음 중 한 곳이라도 hold이면 묶음 전체를 hold합니다.
- **ledger:**
  - Implementer가 spec §7.7의 열로 작성해 보고에 넣습니다.
  - Orchestrator가 `/Users/yunho/Desktop/project/arc/.git/arc/workflows/harness-doc-refactor-4/ledgers/<task>.md`에 저장합니다. 커밋하지 않습니다(PJ7).
  - 각 행은 §7.7의 ①–④를 `같음`, `해당 없음`, `hold` 중 하나로 채우고, ⑤로 동결 목록을 건드리지 않았는지 확인합니다. 하나라도 판정할 수 없으면 바꾸지 않고 hold 행으로 남깁니다.
- **동결 목록:** F1–F14(spec §7.6). Implementer는 동결 문장이 있는 줄을 편집하지 않습니다.
- **동결 검사(Tester, PJ12)**
  - F1–F12: spec §5의 New/Insert 문장마다 `git -C <ROOT> show <T4_SHA>:<path> | grep -cF '<문장>'`와 후보 파일의 `grep -cF` 값이 같고 1 이상이어야 합니다. 플랫폼 파일은 4개 각각 확인합니다.
  - F13: `<T4_SHA>`와 후보의 `lib/policy/role-policy.json`에서 `planning.plan-revision` 규칙 객체를 JSON으로 읽어 deepEqual입니다.
  - F14: E-9
- **ledger와 fixture 대조:** `git -C <ROOT> diff HEAD -- tests/node/fixtures/rule-pins.json tests/test_*.py`의 바뀐 항목마다 ledger의 "영향 RP-ID" 행이 정확히 1개 있고, 그 반대도 성립합니다(A2-6). 대문자화만 한 행은 이전과 이후를 소문자로 바꿔 비교하면 같습니다(A2-2).
- **재생성 순서:** 정책 원천이 바뀌는 T5는 §5.4의 1–8을 따릅니다. T6–T9는 MANIFEST → golden → `renderingBaseline`입니다.
- **커밋 본문:** 작업 목록만 씁니다. ledger 행 수, hold 수 같은 기록은 넣지 않습니다.
- **Part 2 Tester 공통 명령**
  - check: E-5
  - Node: `rule-pins`, `test-scope-contract`, `instruction-layout`, `plan`, `runtime-versions`, task별 추가 목록
  - Python: `test_harness_contract.py`, `test_arc_policy.py`
  - 정적 확인: 동결 검사, ledger와 fixture 대조, A2-4. `git -C <ROOT> diff --quiet 00b39ec6 -- README.md docs/runtime/planner-hook-context.md gemini/GEMINI.md gemini/instructions.md grok/AGENTS.md grok/instructions.md lib/installer/global-config.mjs`로 확인하고, `docs/harness-operation.md` diff는 T1의 두 문장뿐입니다.
  - pin 수는 863 이상입니다.

### Task T5: 정책 규칙 `text` 정비

- **대상:** `lib/policy/role-policy.json`의 규칙 `text`. `platforms.*.notice`는 산문이면 포함합니다. `planning.plan-revision`(F13)은 제외합니다.
- **ledger:** `ledgers/T5.md`
- **Files:**
  - Modify: `lib/policy/role-policy.json`
  - 재생성: `render.mjs:34-38`의 대상 managed block(4플랫폼 `SKILL.md`, agents, references 중 해당 규칙을 받는 파일), `shared/skill/runtime/role-policy.json`, MANIFEST, golden
  - 수동: `instruction-contracts.json:190,195`, `rule-pins.json`(정책 문장 pin), `role-policy.test.mjs`(문장을 고정한 경우), Python 정규식, `renderingBaseline`
- **추가 Node 테스트:** `role-policy`, `runtime-assets`, `language`(language 정책 문장과 겹칠 때)
- **소비자 근거:** s2 정책 거버넌스 절, `instruction-layout.test.mjs:66-70,107-109`, spec §6. 추가로 다음을 확인합니다.
  - SKILL.md managed block이 커지면 A2-5 상한을 넘을 수 있습니다. T9가 줄여야 하므로 T5에서는 SKILL.md에 들어가는 규칙이 커지지 않게 합니다.
  - 정책 문장을 고정한 Python 테스트(`test_arc_policy.py`)는 Tester가 실행해서 찾습니다(R7).
- **커밋:** `refactor(policy): 정책 규칙 문구 의미 보존 정비`. 본문 예시는 다음과 같습니다.
  - 정책 규칙 조동사 대문자화와 모호 문장 명확화
  - managed block, 런타임 정책 사본, protected 해시 재생성
  - rule pin, MANIFEST, 설치 golden, renderingBaseline 갱신
- **수락 기준:** A2-1–A2-4, A2-6, A2-7

### Task T6: fragment와 에이전트 템플릿 산문 정비

- **대상:**
  - `lib/prompts/agent-fragments.json`의 `text`
  - `{claude,gemini,grok}/agents/arc-<role>.md`와 `codex/agents/arc-<role>.md`의 marker 밖 산문(6역할 × 4플랫폼)
  - frontmatter와 `{{ARC_AGENT_FRAGMENT:…}}` marker는 제외합니다(§7.1).
- **동결:** F8(tester step 1·2, `planner.task-shape`에 넣은 문장)
- **ledger:** `ledgers/T6.md`
- **Files:** 위 원천, 수동 `rule-pins.json`(`agent:*` doc), `renderingBaseline`, 재생성 MANIFEST와 golden(`agents/*` 포함)
- **추가 Node 테스트와 이유**
  - `agent-fragments`: 개수 29, `:145-159` 순서
  - `test-scope-contract`: `:87-98` profileSteps
  - `codex-markdown`: codex md 원본 형식(frontmatter 2키, 본문 규칙)
  - `profile-render`: fragment 확장
- **소비자 근거:** s2 P1/P3 표, spec §6, codex 원본 md 전환(`00b39ec6`)
- **커밋:** `refactor(prompts): 에이전트 fragment와 템플릿 문구 의미 보존 정비`
- **수락 기준:** A2-1–A2-4, A2-6, A2-7

### Task T7: coordination·handoff 공용 문서 정비

- **대상:** `shared/skill/references/coordination-common.md`, `handoff-common.md`, `handoff-prep-common.md`, `handoff-worktree.md`
- **J9:** `handoff-common.md:123`(HEAD 기준. T4 이후 줄로 다시 확인)의 "The nine fields are"를 "The nine envelope fields are"로 바꿉니다. `rule-pins.json:234` pin을 이전→이후로 갱신합니다(S12).
- **동결:** F4, F9, F11
- **ledger:** `ledgers/T7.md`
- **추가 Node 테스트:** `test-scope-contract`(`:129-137`, `:444-450` handoff-prep 절). rule-pins의 `shared:handoff-worktree`와 `handoff`, `handoff-prep`, `coordination` doc도 확인합니다.
- **Python:** `PLAN_REVISION_COMMIT` 등 handoff-prep 정규식(`test_harness_contract.py:54-73`)
- **커밋:** `refactor(skill): coordination·handoff 공용 문서 의미 보존 정비`
- **수락 기준:** A2-1–A2-4, A2-6, A2-7

### Task T8: planning·verification·commit 등 공용 문서 정비

- **대상:** `planning-common.md`, `verification-common.md`, `commit-common.md`, `limits-common.md`, `git-recovery-common.md`, `arc-visual-companion-common.md`
- **동결:** F1(`verification-common.md:8`), F3, F5, F7, F10
- **ledger:** `ledgers/T8.md`
- **추가 Node 테스트와 이유**
  - `test-scope-contract`: `:190-210`, `:424-425`, `:452-464` 위치와 연속성
  - `plan-level-records-contract`: commit과 planning 기록
- **병합 후보 주의:** `commit-common.md`의 "NEVER amend planning or implementation commits"는 3번 나오는데 범위가 서로 다르므로 문장마다 판정합니다(§7.2).
- **커밋:** `refactor(skill): planning·verification·commit 공용 문서 의미 보존 정비`
- **수락 기준:** A2-1–A2-4, A2-6, A2-7

### Task T9: SKILL.md와 플랫폼 references 정비

- **대상:**
  - 4플랫폼 `SKILL.md`의 managed block 밖. 줄이는 방향으로만 고칩니다(R5).
  - 플랫폼 references 10종 × 4의 managed block 밖
- **동결:** F1(`handoff-prep.md:80`), F2, F6, F12
- **ledger:** `ledgers/T9.md`
- **추가 Node 테스트와 이유**
  - `composite-instructions`: `:37-44`, `:63`
  - `test-scope-contract`: `:466-473`, RP-102/103 순서
  - `instruction-layout`: SKILL bytes/lines 상한
- **추가 정적 확인:** A2-5. 4플랫폼 `SKILL.md`의 `wc -c`가 `<T4_SHA>` 값 이하입니다.
- **커밋:** `refactor(skill): SKILL.md와 플랫폼 references 의미 보존 정비`
- **수락 기준:** A2-1–A2-7

---

## 최종 검증 (T0–T9를 모두 수락하고 커밋한 뒤)

**1. final-mode Tester(최종 HEAD, mirror `<ROOT>`=최종 HEAD clean, 로그 `<LOG>/final`)**
- 계약 테스트
  - Node: `rule-pins`, `test-scope-contract`, `composite-instructions`, `agent-fragments`, `instruction-layout`, `role-policy`, `plan`, `plan-level-records-contract`, `language`, `runtime-versions`, `runtime-assets`, `manifest`, `codex-markdown`
  - Python: `test_harness_contract.py`, `test_arc_policy.py`
- check 스크립트: E-5의 4개
- 재변경 파일의 관련 테스트
  - T0의 런타임 테스트 목록 전체. T0 뒤 런타임은 불변이지만 문서 task와 병행된 사본을 확인합니다.
  - 겹치는 파일의 관련 테스트(아래 2)
- trigger 대체 검사(아래 3)
- 동결 검사: A2-3 전체 구간(F1–F13은 T4..T9, F14는 T0..T9), A1-6, A2-4, A2-5, A2-6

**2. 겹치는 파일 재확인**
- `verification-common.md`(T1, T2, T3, T8)
- `coordination-common.md`(T1, T3, T7)
- `planning-common.md`(T1, T3, T4, T8)
- `handoff-common.md`(T3, T7)
- `handoff-prep-common.md`(T4, T7)
- `commit-common.md`(T4, T8)
- `agent-fragments.json`(T1, T2, T3, T6)
- 4플랫폼 `handoff-prep.md`, `SKILL.md`, `commit.md`(T1/T4, T9)
- `role-policy.json`과 런타임 사본(T4, T5)
- `rule-pins.json`, MANIFEST, golden, `renderingBaseline`(전 task)
- `test_harness_contract.py`(T4, Part 2)
- `test-scope-contract.test.mjs`(T1, Part 2)

**3. trigger 잠정 판단**
- (1) shared module: **해당합니다.** 정책 원천, fragment, 생성물, 런타임 모듈과 사본을 모든 플랫폼이 읽습니다.
- (4) public interface: **해당합니다(T0).** `allowed_paths_overlap`, `tolerated.attributed`, `<id>.worktree`가 새로 생깁니다.
  - 대체 검사: `lib/watch`, `lib/tui`, `lib/installer`, `lib/management`에서 `RELEASE_CONDITIONS`, `tolerated`, `arc-role-dispatch`, `.worktree`를 grep합니다.
  - 그 결과에 해당하는 테스트를 실행합니다: `watch-dispatch`, `watch-cli`, `watch-watcher`, `management-status`, `install-mode-n-platform`, `upgrade-reapply`, `anchor-flip`, `role-routing-publish`
  - 직접 확인 결과 `lib/` 밖의 런타임 호출자는 `lib/management/operations.mjs:148`(문구), `lib/watch/anchor-store.mjs:37,39`, `lib/watch/watcher.mjs:621`(디렉터리 경로)입니다.
  - 저장소 밖 소비자는 검증하지 못한다고 보고합니다.
- (2), (3): 해당 없음으로 예상합니다.

**4. 전체 회귀(M-3)**
- 최종 HEAD가 정해지면 Orchestrator가 사용자에게 다시 확인받습니다. 승인을 받은 뒤 final-mode Tester의 후속 실행으로 한 번 실행합니다.
  - `npm test > <LOG>/final/npm-test.tap 2>&1`. 필요하면 `--test-reporter=tap`을 붙인 동등한 명령을 씁니다.
  - `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_*.py -v > <LOG>/final/py-all.log 2>&1`
  - shard 규칙은 verification을 따릅니다.
- 모든 실패는 E-7로 분류합니다(A0-2).

**5. 최종 Reviewer 1회(전체 변경 `00b39ec6..HEAD`)**
- 중점
  - T0: RJ4′ 읽기 시점, RJ6′ fallback, 락 안 검사, `listLeases` 오류 경로, `toleratedRecord` 형식
  - P2-8/P2-9/P2-10 문장과 T0 동작의 일치
  - pin 이전→이후 대응
  - 동결 목록
  - ledger 판정 근거
  - `renderingBaseline` 갱신 근거
- Reviewer finding은 Implementer → Reviewer로 처리합니다. Tester는 다시 할당하지 않습니다. 수정은 Reviewer 재확인 때까지 커밋하지 않고, 수락한 뒤 focused 후속 커밋 1개로 만듭니다.

**6. 최종 보고 항목**
- spec §7.4 불분명 문서 목록. 보고만 하고 바꾸지 않습니다.
- 문서별 의미 보존 검토 요약: T5–T9 ledger의 변경 행 수, hold 행과 그 이유, 남은 소문자 `may` 판정
- 기준선 실패와 환경 원인 실패의 분류
- 운영 안내: `policyHash`와 `runtimeHash`가 바뀌었으므로 기존 설치는 다시 설치해야 합니다(범위 밖, R2, R14).

## 의존성

- T0 → T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → final-mode Tester → (사용자 재확인) 전체 회귀 → 최종 Reviewer
- 각 task는 앞 task의 커밋 위에서 시작합니다. 앞 task의 동결 문장과 줄 위치를 씁니다.
- T1은 PM-1 결정이 필요합니다. T0 수락의 `plan.test.mjs` 부분은 PM-2 결정이 필요합니다.
- 최종 검증은 앞 task의 독립 수락을 늦추지 않습니다.

## 작성자 판단 (PJ)

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | `toleratedRecord`는 `attributedPaths`가 비면 `attributed` 키를 만들지 않습니다. | 기존 함수의 빈 배열 생략 규칙(`role-observe.mjs:688`)과 같습니다. `role-bridge-run.test.mjs:1283-1298`의 tolerated 기대값이 그대로 유지됩니다(A1-0d). |
| PJ2 | start와 resume의 겹침 검사는 `role-bridge.mjs` 내부 helper `overlapHold` 하나로 둡니다(export하지 않음). | 두 경로에서 같은 규칙(T0-4, T0-5)을 쓰고, 새 모듈을 만들지 않습니다(J14). |
| PJ3 | Part 1의 새 pin은 30개(RP-838–RP-867)입니다. P2-8은 7문장이므로 7개입니다. | spec P2-8은 "문장마다 1개"라고 했고 문안은 7문장입니다. A1-2의 "6문장"은 개수 오기로 판단합니다(미결 PM-5). A1-5 기대값은 833 + 30 = 863입니다. |
| PJ4 | RP-789는 남는 문장 "Add a footer only when needed; preserve Git trailers."로 갱신하고 `platforms`를 유지합니다. 본문 규칙은 새 pin RP-867(4플랫폼)로 둡니다. | 기존 pin의 범위를 줄이거나 바꾸지 않습니다(§7.5). S14에 따라 새 규범 문장은 새 pin으로 고정합니다. |
| PJ5 | 새 pin의 `category`는 표의 값으로, `origin`은 `docs/superpowers/plans/2026-11-29-harness-doc-refactor-4.md:<task> <P-ID>`로 둡니다. | RP-837의 origin 형식을 따릅니다. category는 `rule-pins.test.mjs:19`의 6개 값 중에서 고릅니다. |
| PJ6 | Tester는 task마다 새 mirror worktree에서 실행합니다. 후보 변경은 `git diff --binary HEAD -- <allowedPaths>`로 옮깁니다. 정리는 workflow 끝에 Orchestrator가 판단해 기록합니다(자동 정리 없음). | R4. 이번 plan에는 새 파일이 없으므로 diff가 후보 변경 전체입니다. |
| PJ7 | Part 2 ledger는 Implementer가 보고에 넣고 Orchestrator가 `.git/arc/workflows/harness-doc-refactor-4/ledgers/`에 저장합니다. | ledger는 커밋하지 않는 workflow 산출물입니다(§7.7). Implementer의 쓰기 범위에 `.git`을 넣지 않습니다. |
| PJ8 | 사전 캡처(`mode: baseline`) 단계를 두지 않습니다. | U13 조건 ②를 만족하지 않습니다(E-8). 설치된 규칙에는 이 모드가 없습니다(R14). |
| PJ9 | T1–T3 관련 테스트에 Python 계약 테스트 2개를 넣습니다. | 링크 해석(`test_harness_contract.py:745-781`)과 문서 정규식이 새 문장의 영향을 받습니다. spec §10은 T4와 Part 2만 적었지만 최종 목록은 plan이 정합니다. |
| PJ10 | R15 대상 테스트의 기대값은 바꾸지 않습니다. | 직접 확인한 결과입니다(T0의 R15 해소). |
| PJ11 | 통합 시험에서는 B를 prepare한 뒤에 고정 lease A를 `createLease`로 둡니다. A는 B lease를 복사해 만들고, resume 시험의 limits는 2 이상으로 둡니다. | prepare의 capacity와 duplicate 검사를 피하고, 검증된 lease 형식을 그대로 씁니다. 근거는 `role-bridge.mjs:52-75`(start에는 capacity 검사 없음)와 `:195-198`(resume은 capacity 다음에 겹침)입니다. |
| PJ12 | 동결 검사는 spec §5의 문장 단위 `grep -cF` 대조와 F13 JSON deepEqual, F14 `git diff --quiet`로 합니다. | A2-3의 바이트 동일성을 문장 단위로 검사할 수 있습니다. |
| PJ13 | 커밋 type과 scope는 T0 `feat(runtime)`, T1–T4 `feat(skill)`, T5 `refactor(policy)`, T6 `refactor(prompts)`, T7–T9 `refactor(skill)`입니다. | 저장소의 최근 커밋 관례를 따릅니다. |
| PJ14 | `renderingBaseline`과 `baselineHash`는 실패한 테스트가 보여 주는 actual 값으로 갱신합니다. | 측정값 fixture이고, 3차 workflow와 codex-agent-md PJ9의 방식과 같습니다. |

## 미결

- **PM-1(T1 보류, 사용자 또는 Orchestrator 결정): P2-9 링크 anchor.**
  - spec 문안은 `[coordination](coordination.md#coordination-bridge-target-rules)`입니다. 그런데 이 id는 `coordination-common.md:152`에만 있고 4플랫폼 `coordination.md`에는 없습니다.
  - 링크 검사 `test_maintained_local_links_resolve`는 `coordination.md`를 플랫폼 파일로 해석하므로 실패합니다.
  - spec은 "없으면 hold하고 보고한다"고 정했습니다.
  - 권고: `coordination.md#bridge-target-rules`(플랫폼 heading `### Bridge target rules`의 slug)를 씁니다. 같은 방식을 쓰는 곳이 이미 있습니다: `handoff-common.md:150`의 `coordination.md#composite-platform-role-dispatch`, `docs/harness-operation.md:89`의 `#bridge-target-rules`. 링크 대상만 바뀌고 의미는 같습니다.
  - 다른 안: (b) `coordination-common.md#coordination-bridge-target-rules`로 직접 링크합니다. 이 저장소에서 공용 문서 사이의 직접 참조 관례는 확인하지 못했습니다. (c) 4플랫폼 `coordination.md`에 `<a id>`를 추가합니다. 파일 4개가 더 바뀝니다.
  - 명세 단계에서 놓친 이유: anchor를 공용 파일에서만 확인했습니다(spec §13 한계).
- **PM-2(T0 수락의 일부, Orchestrator 확인): T0의 `renderingBaseline`.**
  - `plan.test.mjs:242`는 `result.generated.skill` 전체를 해시합니다. 설치 skill에 `runtime/*.mjs`가 들어가면 T0에서 8개 값이 바뀝니다.
  - spec A1-0d는 기대값 변경을 `runtime-versions:10-11`과 R15만 허용합니다.
  - 권고: 실패가 `renderingBaseline`뿐이면 golden과 같은 측정 fixture로 보고 T0에서 갱신합니다. Orchestrator가 spec A1-0d에 예외를 추가합니다.
  - 사실 확인: SL-1
- **PM-3(문서 게이트): spec SHA-256.** brief에 spec의 SHA-256이 없습니다. 제가 읽은 내용은 v2, 736줄입니다. Orchestrator가 저장할 때 해시를 기입하고, 제가 읽은 본문과 같은지 확인해 주십시오.
- **PM-4(Orchestrator 판단): T0 커밋의 trailer.** 설치된(이전) commit 규칙은 pending spec/plan 개정을 첫 task 커밋에 넣을 때 Plan-* trailer를 요구합니다. 이 brief와 U2/U6은 trailer를 쓰지 않는다고 합니다. 이번 workflow는 이전 규칙으로 돌아가므로(R14) 둘이 충돌할 수 있습니다. 어느 쪽을 따를지 Orchestrator가 정해 주십시오.
- **PM-5(spec 문구 정정, 산출물 변경 없음):** A1-2의 "6문장 각각 pin"을 "7문장"으로 고칩니다(PJ3).
- **PM-6(spec 문구 정정):** A2-4는 "§7.4 불분명 문서는 `00b39ec6..HEAD`에 diff가 없다"고 했습니다. 그런데 T1 P2-10이 `docs/harness-operation.md`를 바꿉니다. plan에서는 "P2-10 두 문장 말고는 diff 없음"으로 검사합니다.
- **Scouter 조회 요청**
  - SL-1: `lib/installer` plan의 `result.generated.skill`에 `runtime/*.mjs`가 들어가는지 확인합니다(PM-2).
  - SL-2: Part 2에서 쓸 s1-scouter 보고의 경로와 §E·§F가 아직 유효한지 확인합니다. 이번 입력 목록에 없었습니다.
  - SL-3(선택): tester step 2 안의 pin 범위(spec R7, S6). 없어도 `rule-pins.test.mjs`가 최종 방어선입니다.

### 미결 처리(Orchestrator, 2026-11-29)

- PM-1: 권고안을 채택했습니다. spec P2-9 링크를 `coordination.md#bridge-target-rules`로 고쳤습니다. 링크 대상만 바뀌고 의미는 같습니다. T1 보류 조건은 풀렸습니다.
- PM-2: spec A1-0d에 예외를 추가했습니다. `renderingBaseline`은 측정 fixture입니다. 실패한 테스트의 actual 값으로만 갱신합니다. SL-1은 T0 Tester 결과로 확인합니다.
- PM-3: spec SHA-256을 위 **Spec** 줄에 적었습니다. Planner가 읽은 v2 본문에 PM-1·PM-2·PM-5·PM-6 정정만 더한 값입니다.
- PM-4: 사용자 결정(U2, U6)을 따릅니다. 이 workflow의 모든 커밋에는 Plan-* trailer를 넣지 않습니다. 설치된 이전 규칙보다 사용자 결정이 우선합니다. 첫 `docs(plan)` 커밋에는 승인 전 개정 이력이 없으므로 충돌 자체가 생기지 않습니다.
- PM-5, PM-6: spec A1-2(7문장)와 A2-4(P2-10 예외)를 고쳤습니다.
- SL-2: Orchestrator가 T5 시작 전에 Scouter를 보내 확인합니다. SL-3은 하지 않습니다. `rule-pins.test.mjs`가 막습니다.

## 자체 검토

- **spec 대응:**
  - T0은 T0-1–T0-10과 A1-0a–A1-0g를 다룹니다.
  - T1은 P2-1–P2-10, T2는 P1-1–P1-2, T3은 P3-1–P3-6, T4는 P4-1–P4-7과 §5.4 순서를 다룹니다.
  - T5–T9는 §6, §7의 대상과 동결 목록, ledger를 다룹니다.
  - 최종 검증은 A0-1–A0-3, M-3을 다룹니다.
  - spec이 plan으로 넘긴 확인 사항의 결과:
    - R15: 해소
    - T0-9 가짜 CLI: 임의 경로 쓰기 지원(`role-fixtures.mjs:268`)
    - P2-9 anchor: 없음 → PM-1
    - P2-10 소비자: 없음
- **단계 점검:** 각 단계는 대상 파일, 위치, 값을 지정합니다. 함수 본문은 spec T0의 의미와 signature로 정해지므로 적지 않았습니다. Part 2는 대상이 ledger에서 정해지므로 절차와 검사로 정했습니다.
- **타입 일관성:** `writeWorktreeRecord`, `readWorktreeRecord`, `worktreeWriters`, `pathsOverlap`, `otherOwners`, `attributedPaths`, `tolerated.attributed`, `allowed_paths_overlap`은 T0, T1, 최종 검증에서 같은 이름으로 씁니다.
- **Review Focus:** 5개 항목마다 확인하는 테스트나 검사가 있는 task를 적었습니다.
- **비례:** spec(736줄)보다 짧고, 코드 본문은 넣지 않았습니다.
- **확인 한계:**
  - spec과 s2/s4가 확인한 줄은 다시 읽지 않았습니다.
    - `verification-common.md:8,14,50`, `coordination-common.md:58-67,155-156`, `planning-common.md:80,92,142`
    - `handoff-common.md:123,182`, `commit-common.md:32,34`, 4플랫폼 `handoff-prep.md:80`, `SKILL.md:20`, `commit.md:11`
    - `agent-fragments.json:58,94`, `role-policy.json:436`, `rule-pins.json:234,911,6099,6925,11457`
    - `docs/harness-operation.md:93,97`
  - 이번에 직접 확인한 곳:
    - 런타임: `role-bridge.mjs:50-77,172-215`, `role-supervisor.mjs:14,508,741-746,922-985`, `role-observe.mjs:560-575,638-694`
    - 테스트와 fixture: `runtime-versions.test.mjs:1-16`, `role-dispatch-store.test.mjs:1-110`, `role-routing-dispatch.test.mjs:20-29,380-395,866-879`, `role-bridge-run.test.mjs:405-419,1280-1322`, `role-fixtures.mjs:268`
    - 고정 장치: `plan.test.mjs:226,236-247`, `rule-pins.json:6500-6519,12090-12123`(max RP-837, 833건), `rule-pins.test.mjs:18-29,48-70`, `instruction-contracts.json:175-202`
    - Python: `test_harness_contract.py:44-73,700-781`
    - 문서와 링크: 4플랫폼 `coordination.md` anchor와 링크 grep, `claude/skill/references/coordination.md:98-113`, `tests/`의 `harness-operation` grep
    - 기타: `role-policy.test.mjs:134,170` grep, `package.json:13-17`, `lib/` 밖 `arc-role-dispatch` 사용처

