# 역할 간 직접 협업 plan 2: 최종 단계의 수정 짝

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 최종 검증에서 나온 실패(②)와 review 지적(③)을 역할끼리 고치고 다시 확인하게 하고, 통과한 뒤 한 번만 stage해도 수락부터 commit 뒤 `status`까지 근거가 이어지게 한다.

**Architecture:** plan 1의 짝 기록, 전달 프로그램(`pair-relay`), 메시지 도구를 그대로 쓴다. 판정 함수에 `final-test-fix`와 `review-fix`를 더하고, 전달 프로그램이 최종 검사와 review를 위임받아 기록한다. 통과 뒤 stage로 최종 지문이 바뀌면 runtime이 HEAD, 내용 지문, `staged` 검사를 확인해 두 지문을 `stagingConnection`으로 잇는다. plan 없는 작업은 cooperative 상태 없이 짝 기록만 쓴다(`pair-only`).

**Tech Stack:** Node.js ESM, TypeScript(`src/runtime/*.mts`), `node:test`, 읽기 전용 Git 명령, Python `unittest`(기존 계약 테스트). 새 의존성과 새 runtime 모듈은 없다.

**Spec:** `docs/superpowers/specs/2026-12-29-direct-role-collaboration-design.md`
- version 10, SHA-256 `ac45bf44f426dc679d75fa1902fc57799ad104cb424b430af61156e08bf36f10`
- 모든 version이 승인됨. version 7·8의 차이(대기·재시작·검사 목록 등)는 plan 1이 이미 구현했다. 이 plan의 코드 예시가 plan 1의 실제 코드와 다르면 plan 1의 동작을 유지하고 차이를 보고한다.

**앞선 plan:** `docs/superpowers/plans/2026-12-29-direct-role-collaboration-1-foundation-task-pair.md`
- version 8, 모든 작업이 commit됨(`1121475dd44f99b7ca4e4825fddce5cec22f7d6f`), SHA-256 `5dcd6f12bef32a6ad54319d20f8f5c6a866a1c2460beff9f3cda7889909e96ce`

**이 plan의 상태:** version 7. 바뀐 내용은 `개정 이력`에 있다.

**대상과 BASE:** 현재 checkout, branch `feat/direct-role-collaboration`. BASE는 plan 1의 마지막 commit `1121475dd44f99b7ca4e4825fddce5cec22f7d6f`다. 실행을 시작할 때 Orchestrator가 SHA를 이 plan의 진행 기록과 handoff 기록에 적는다.

**행 번호:** HEAD `67f928a795ec1ba86bec28153f3d578d81933c7f` 기준이다. plan 1이 바꾼 파일은 번호가 달라지므로 함께 적은 함수 이름으로 위치를 찾는다.

**수준과 위험:** Architectural, 위험 높음(수락 근거, 상태 기록, gate, 역할 계약). 작업마다 task Tester를 두고, 모든 작업을 수락한 뒤 최종 Reviewer를 한 번 둔다.

**이 plan이 만들지 않는 것:** 짝 ④⑤⑥, Standalone 짝, AC1·AC2의 실제 실행. push, merge, 배포, 버전 변경, ARC 재설치도 범위 밖이다.

## Global Constraints

- 짝의 `version`은 1이다. `pair.json`에 새 필드를 더하지 않는다.
- `maxFixRounds`는 3이다. ②③은 짝을 열기 전의 검증이 첫 검증이므로 짝 안의 재검증은 최대 3번이다.
- `maxRequests`는 3이다. 질문 한 번에 1–3개를 담는다.
- 전달 프로그램은 Git을 읽기만 한다. stage, commit, ref 변경을 하지 않는다.
- 회차 중에는 stage하지 않는다. 예외는 spec S28의 네 경우다. 무시된 새 파일, 파일과 폴더의 교체, 대소문자만 바뀐 이름, `core.fileMode=false`에서의 권한 변경이다.
- 작업·최종 지문 계산식, `cooperative-9`, lease 저장 형식은 바꾸지 않는다.
- 이미 기록한 지문은 고치지 않는다.
- 짝 목록이 비어 있고 후속 작업을 stage한 뒤 검사하면 결과가 지금과 같다(AC6).
- 이 plan에서 열 수 있는 짝은 `task-fix`, `final-test-fix`, `review-fix`다. `draft-questions`, `review-observation`은 `pair_unavailable`과 `kind_unsupported`, Standalone은 `record_mode_unsupported`로 남긴다.
- Reviewer용 diff는 `<git-common-dir>/arc/review/<pairId>-<seq>.diff`에 0600으로 쓴다.
- 테스트는 임시 home과 임시 Git 저장소만 쓴다. 실제 `~/.codex`, `~/.claude.json`, `~/.arc`를 만지지 않는다.
- 코드 형식: `src/runtime`은 1칸 들여쓰기, `src/mcp`는 2칸 들여쓰기를 따른다.
- 모든 명령은 저장소 루트에서 실행한다.

## 공통 명령

| 이름 | 명령 | 통과 결과 |
|---|---|---|
| BUILD | `node scripts/build.mjs` | 종료 코드 0, `mcp build: generated` |
| BUILD-CHECK | `node scripts/build.mjs --check` | 종료 코드 0 |
| NODE-TEST | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일>` | 종료 코드 0, `fail 0` |
| GIT-TEST | `ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일>` | 종료 코드 0, `fail 0`, 건너뛴 Git 테스트 없음 |
| MANIFEST | `node scripts/update-manifest.mjs` | 종료 코드 0 |
| MANIFEST-CHECK | `node scripts/update-manifest.mjs --check` | 종료 코드 0 |
| POLICY | `node scripts/update-role-policy.mjs` | 종료 코드 0 |
| POLICY-CHECK | `node scripts/update-role-policy.mjs --check` | 종료 코드 0 |
| PINS | `node tests/node/fixtures/rule-pins.mjs check` | 종료 코드 0 |
| PYTHON | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -v -s tests -p "test_*.py"` | 종료 코드 0, `OK` |

`role-bridge-run.test.mjs`와 `role-routing-dispatch.test.mjs`는 저장소의 test runner가 하나씩 실행하는 파일이다(`tests/node/run-suites.mjs:5`). 다른 파일과 함께 돌리지 않고 `--test-concurrency=1`로 따로 실행한다.

`lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`는 `.gitignore`에 있는 생성물이라 commit에 넣지 않는다. BUILD 없이 `src/`의 변경을 테스트하면 이전 결과가 나온다.

`tests/node/fixtures/instruction-contracts.json`의 `protected`는 `lib/runtime/`과 `shared/skill/runtime/`의 `evaluate.mjs`와 `git-evidence.mjs`, 그리고 `lib/policy/role-policy.json`과 `shared/skill/runtime/role-policy.json`의 SHA-256을 고정한다. 이 파일을 바꾼 작업은 BUILD 뒤 `shasum -a 256 <두 경로>`의 값으로 해당 항목만 고친다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | P2-T1 | none | 최종 내용 지문과 변경 종류를 읽는 함수가 뒤 작업의 입력이다. |
| B2 | P2-T2 | P2-T1 | 연결이 P2-T1의 내용 지문, `stagedChanges`, `staged` 검사를 확인한다. |
| B3 | P2-T3 | P2-T2 | 두 작업이 같은 checkout의 `lib/runtime/`을 다시 빌드한다. |
| B4 | P2-T4 | P2-T1, P2-T2, P2-T3 | 전달 프로그램이 앞의 검사와 gate를 부른다. |
| B5 | P2-T5 | P2-T1, P2-T4 | 같은 `pair-relay.mts`의 판정과 차례 처리를 넓힌다. |
| B6 | P2-T6 | P2-T3, P2-T4, P2-T5 | 전달 프로그램이 처리할 수 있는 짝만 연다. |
| B7 | P2-T7 | P2-T6 | 문서 예시를 P2-T6의 입력 검사로 확인한다. |
| B8 | P2-T8 | P2-T6, P2-T7 | 두 작업의 계약 테스트가 서로의 파일을 읽는다. |
| B9 | P2-T9 | P2-T1–P2-T8 | 미뤄 둔 생성물을 한 번에 다시 만든다. |

함께 진행할 batch는 없다. P2-T1–P2-T6은 BUILD가 `src/runtime` 전체를 하나의 `lib/runtime/`에 쓰므로 한 작업의 미완성 파일이 다른 작업의 테스트를 깨뜨린다. P2-T7과 P2-T8은 경로가 달라도 `rule-pins`, `composite-instructions`, `instruction-layout`이 두 작업의 파일을 함께 읽는다. P2-T8은 BUILD도 필요해 앞의 runtime 작업과 함께할 수 없다.

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `tests/node/runtime-versions.test.mjs`의 `baselineHash` | P2-T9의 2단계 | NODE-TEST `tests/node/runtime-versions.test.mjs` | P2-T9 |
| `tests/node/fixtures/installed-layout-golden.json` | `node tests/node/fixtures/installed-layout.mjs --write` | `node tests/node/fixtures/installed-layout.mjs --diff` | P2-T9 |
| `tests/node/fixtures/rendering-baseline.json` | `node tests/node/fixtures/rendering-baseline.mjs --write` | `node tests/node/fixtures/rendering-baseline.mjs --diff` | P2-T9 |

`MANIFEST.sha256`은 모든 작업이 차례로 진행되므로 `in-task`다. P2-T1–P2-T8의 task Tester는 위 산출물의 불일치만으로 실패하는 `runtime-versions`, `installed-layout-golden`, `plan`, `test-baselines`를 실행하지 않는다. P2-T9가 실행한다.

## 파일 구성

| 파일 | 이 plan에서 맡는 일 | 작업 |
|---|---|---|
| `src/runtime/verification.mts` | 최종 내용 지문, `staged` 검사, 연결된 commit 읽기 | P2-T1, P2-T2 |
| `src/runtime/git-evidence.mts` | staged 변경의 종류, 파일 구성, review diff 읽기 | P2-T1, P2-T6 |
| `src/runtime/acceptance.mts` | 연결의 조건 확인과 기록 | P2-T2 |
| `src/runtime/evaluate.mts` | commit 뒤 `status`의 연결 | P2-T2 |
| `src/runtime/role-routing.mts`, `src/runtime/role-bridge.mts` | 최종 단계의 gate | P2-T3 |
| `src/runtime/pair-relay.mts` | ②③의 판정, 위임 기록, staging, diff, `pair-only` | P2-T4, P2-T5, P2-T6 |
| `src/runtime/pair-service.mts` | 여는 조건, 차례 정보, 수락 정보 | P2-T6 |

**변경 없음:** `src/runtime/command.mts`(명령과 필드 검사 경로가 그대로), `src/runtime/bootstrap.mts`와 모듈 목록(새 모듈 없음, 46개 유지), `src/mcp/pair-server.mts`(도구 입력 형식이 그대로), `src/runtime/role-bridge-args.mts`(제외 규칙이 역할과 관계없음), `shared/skill/references/cooperative-cli.md`(기존 입력과 hold 문구를 그대로 둠), `tests/installer-parity.json`(가리키는 테스트를 옮기지 않음)

---

## P2-T1: 최종 단계의 근거 읽기와 `staged` 검사

**목표와 범위:** 최종 내용 지문을 만들고, 최종 검사 기록에 넣고, stage한 뒤 한 번 더 확인하는 `staged` 검사를 준비할 수 있게 한다. 변경 종류와 review diff를 읽는 Git 함수도 둔다. 수락 규칙은 P2-T2에서 바꾼다.

**Files:**
- 변경: `src/runtime/verification.mts:103-111`(`descriptorValid`), `:221-279`(`evaluateCooperativeVerification`), `:280-295`(`outcome`), `:330-369`(`readCooperativeChanges`)
- 변경: `src/runtime/git-evidence.mts:368-432`(`readCooperativeCommitGitEvidence`)와 새 함수
- 테스트·고정 값: `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-git-evidence.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `tests/node/fixtures/instruction-contracts.json`(`git-evidence.mjs` 두 항목), `MANIFEST.sha256`

**Parallel:**
- Batch: B1
- After: none
- Paths: `src/runtime/verification.mts`, `src/runtime/git-evidence.mts`, `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-git-evidence.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `tests/node/fixtures/instruction-contracts.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)

**Interfaces:**
- Consumes: plan 1의 `contentFingerprint(rows, root)`, `changes.content.tasks`, 검사와 finding의 `contentFingerprint`
- Produces:

```ts
// verification.mts
readCooperativeChanges(...)   // 반환의 content에 final:string 추가
export async function readContentFingerprint(input:{root:string;paths:string[];gitRunner?:GitRunner}):Promise<string>;   // paths는 worktree 상대 경로
// 검사 descriptor {kind:'final-test',finalScope:'staged'}

// git-evidence.mts
export type FileChange={path:string;status:string;oldMode:string;newMode:string};
export function fileSetChanged(changes:FileChange[],untracked?:string[]):boolean;
export async function readFileSetChanges(input:{target:Dict;gitRunner?:GitRunner}):Promise<{changes:FileChange[];untracked:string[];unstaged:string[]}>;
export async function readReviewDiff(input:{target:Dict;paths:string[];gitRunner?:GitRunner}):Promise<string>;
readCooperativeCommitGitEvidence({..., stagedChanges?:boolean})   // true일 때만 결과에 stagedChanges:FileChange[]
```

**Spec과 AC:** 4.6 ③의 diff, 4.8의 내용 지문과 `staged` 검사, S26, S28, O2, J11, J44. AC5의 근거

- [x] **1단계: 실패하는 검증 테스트.** `tests/node/runtime-verification.test.mjs` 끝에 더한다. `documentSnapshotFixture`, `followUpFixture`, `prepared`, `result`, `gate`는 이 파일의 기존 도우미다.

```js
test('final content excludes approved documents and stays equal through staging',async t=>{
 const f=await documentSnapshotFixture(t,{'code.mjs':'code','plan.md':'plan','spec.md':'spec'});
 f.state.tasks[0].paths=[path.join(f.root,'code.mjs')];
 const before=await f.read();
 assert.match(before.content.final,/^sha256:[a-f0-9]{64}$/);
 await f.edit('plan.md',true);
 assert.equal((await f.read()).content.final,before.content.final);
 await f.edit('code.mjs');
 const unstaged=await f.read();
 assert.notEqual(unstaged.content.final,before.content.final);
 await f.edit('code.mjs',true);
 const staged=await f.read();
 assert.equal(staged.content.final,unstaged.content.final);
 assert.notEqual(staged.final,unstaged.final);
});

test('path content covers only the given paths',async t=>{
 const f=await documentSnapshotFixture(t,{'src/a.mjs':'a','other.mjs':'o','plan.md':'plan','spec.md':'spec'});
 const read=()=>api.readContentFingerprint({root:f.root,paths:['src/']});
 const before=await read();
 await f.edit('other.mjs');
 assert.equal(await read(),before);
 await f.edit('src/a.mjs');
 assert.notEqual(await read(),before);
});

function stagedFixture(origin='final-review'){
 const f=followUpFixture('final','check');
 f.state.tasks.push(f.task);
 f.state.assignments.push({taskId:'FU1',agentId:'implementer2',status:'active',source:'operator-attested'});
 Object.assign(f.state.findings[0],{origin,status:'closed',resolutionRef:'fix',resolutionActor:{id:'implementer2',role:'implementer'},recheckRef:'pass',changeFingerprint:other});
 if(origin==='final-review')f.state.intents.push({requestId:'review1',operation:'review',scope:'final',status:'succeeded'});
 f.request.arguments.descriptor={kind:'final-test',finalScope:'staged'};
 f.evidence.changes.content={tasks:{},final:other};
 return f;
}

test('a staged check prepares for a pending follow-up even after the final review began',()=>{
 for(const origin of ['final-test','final-review']){
  const f=stagedFixture(origin),out=result(f,prepared(f));
  assert.equal(out.decision,'allow',out.reason);
  assert.equal(out.proposedTransition.check.contentFingerprint,other);
  assert.deepEqual(out.proposedTransition.findings,[]);
 }
});

test('a staged check needs one pending follow-up with every finding closed',()=>{
 for(const [name,mutate] of [
  ['open finding',f=>f.state.findings[0].status='resolved'],
  ['finding IDs',f=>f.request.arguments.findingIds=['F1']],
  ['no pending follow-up',f=>f.state.tasks.at(-1).status='committed'],
  ['two pending follow-ups',f=>f.state.tasks.push({...structuredClone(f.task),id:'FU2',followUp:{findingIds:['F2']}})],
 ]){
  const f=stagedFixture();mutate(f);
  assert.deepEqual(gate(f).ruleIds,['cooperative.verification-final-staged'],name);
 }
 const f=stagedFixture();f.state.tasks[0].status='pending';
 assert.deepEqual(gate(f).ruleIds,['cooperative.verification-final']);
});

test('a failed staged check reopens the findings for the role that found them',()=>{
 for(const origin of ['final-test','final-review']){
  const f=stagedFixture(origin),out=result(f,prepared(f),'failed','unmet');
  assert.deepEqual(out.proposedTransition.findings.map(finding=>[finding.id,finding.origin,finding.status]),
   [['verify:failure',origin,'open'],['F1',origin,'open']]);
 }
});
```

- [x] **2단계: 실패하는 Git 테스트.** `tests/node/runtime-git-evidence.test.mjs` 끝에 더한다. `planRepo`, `observedTarget`, `realGit`은 이 파일의 기존 도우미다.

```js
test('file set changes are read before and after staging',realGit,async t=>{
 const repo=planRepo(t),file=name=>path.join(repo.worktree,name);
 for(const name of ['edit.mjs','gone.mjs','mode.mjs'])fs.writeFileSync(file(name),name+'\n');
 repo.git('add','-A');repo.git('commit','-qm','base');
 const target=observedTarget(repo);
 fs.writeFileSync(file('edit.mjs'),'edited\n');
 assert.equal(api.fileSetChanged((await api.readFileSetChanges({target})).changes),false);
 fs.rmSync(file('gone.mjs'));fs.chmodSync(file('mode.mjs'),0o755);fs.writeFileSync(file('new.mjs'),'new\n');
 const modified={path:'edit.mjs',status:'M',oldMode:'100644',newMode:'100644'};
 const removed={path:'gone.mjs',status:'D',oldMode:'100644',newMode:'000000'};
 const executable={path:'mode.mjs',status:'M',oldMode:'100644',newMode:'100755'};
 assert.deepEqual(await api.readFileSetChanges({target}),{changes:[modified,removed,executable],untracked:['new.mjs'],unstaged:['edit.mjs','gone.mjs','mode.mjs']});
 repo.git('add','-A');
 const {stagedChanges}=await api.readCooperativeCommitGitEvidence({target,stagedChanges:true});
 assert.deepEqual(stagedChanges,[modified,removed,executable,{path:'new.mjs',status:'A',oldMode:'000000',newMode:'100644'}]);
 for(const [changes,untracked,expected] of [[[modified],[],false],[[modified],['new.mjs'],true],[[removed],[],true],[[executable],[],true]])
  assert.equal(api.fileSetChanged(changes,untracked),expected);
 assert.equal(Object.hasOwn(await api.readCooperativeCommitGitEvidence({target}),'stagedChanges'),false);
});

test('a review diff shows scoped changes and new files, and names other paths only',realGit,async t=>{
 const repo=planRepo(t),file=name=>path.join(repo.worktree,name);
 fs.mkdirSync(file('src'));fs.writeFileSync(file('src/a.mjs'),'before\n');fs.writeFileSync(file('outside.mjs'),'before\n');
 repo.git('add','-A');repo.git('commit','-qm','base');
 const target=observedTarget(repo);
 fs.writeFileSync(file('src/a.mjs'),'after\n');fs.writeFileSync(file('src/new.mjs'),'one\ntwo\n');fs.writeFileSync(file('outside.mjs'),'hidden text\n');
 const text=await api.readReviewDiff({target,paths:['src/']});
 assert.match(text,/^-before\n\+after$/m);
 assert.match(text,/^--- \/dev\/null\n\+\+\+ b\/src\/new\.mjs\n@@ -0,0 \+1,2 @@\n\+one\n\+two$/m);
 assert.match(text,/^Other changed paths \(content not shown\):\n- outside\.mjs$/m);
 assert.ok(!text.includes('hidden text'));
});
```

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/runtime-verification.test.mjs tests/node/runtime-git-evidence.test.mjs`. 예상: 새 테스트만 실패한다. `content.final`이 없고 `readContentFingerprint`, `readFileSetChanges`, `readReviewDiff`가 함수가 아니며 `staged`가 `verification-final`로 거부된다.

- [x] **4단계: 내용 지문과 검사 구현.**
  - `readCooperativeChanges`의 파일 행 읽기를 내부 함수로 빼고 `readContentFingerprint`와 함께 쓴다. 반환 값과 행 순서는 그대로다.
  - `content.final`은 승인 문서를 뺀 저장소 전체 행의 `contentFingerprint(rows, state.target.realpath)`다. `final`의 계산식은 그대로다.
  - 검사와 닫힌 finding의 `contentFingerprint`는 `scope: 'final'`이고 `evidence.changes.content.final`이 있을 때도 넣는다.
  - `descriptorValid`는 `staged`도 받는다. `initial`과 `recheck`의 hold 문구는 바꾸지 않는다.
  - `evaluateCooperativeVerification`의 최종 검사 분기에서 `staged`는 `finalReviewBegun` 확인과 `initial` 전용 task 근거 확인을 거치지 않는다. 대신 다음 함수를 쓴다. 이유가 있으면 `verification-final-staged`로 막는다. 이어지는 작업 수락 확인에서는 이 후속 작업 하나만 `pending`을 허용한다.

```ts
function stagedCheckReason(state:JsonInput,a:JsonInput){
 const pending=state.tasks.filter((task:JsonInput)=>task.followUp&&task.status==='pending'&&!task.invalidated);
 if(a.findingIds!==undefined)return 'A staged check takes no findingIds; it confirms closed findings after staging';
 if(pending.length!==1)return `A staged check needs exactly one pending follow-up task; pending: ${pending.map((task:JsonInput)=>task.id).join(', ')||'none'}`;
 const open=state.findings.filter((finding:JsonInput)=>finding.scope==='final'&&finding.status!=='closed').map((finding:JsonInput)=>finding.id);
 return open.length?`A staged check needs every final finding closed; not closed: ${open.join(', ')}`:null;
}
```

  - `outcome`에서 `staged` 검사가 실패하면 `pending` 후속 작업의 닫힌 finding을 찾는다. 새 `:failure` finding의 `origin`을 그 finding과 같게 하고, 닫혔던 finding을 `{...finding,status:'open'}`으로 함께 돌려준다. 후속 작업이 없으면 `:failure`만 연다.

- [x] **5단계: Git 함수 구현.** 모든 명령은 기존 `defaultRunner`의 읽기 전용 환경에서 실행한다.
  - 변경 종류: `git diff [--cached] --raw --no-abbrev -z --no-renames --no-ext-diff --no-textconv [HEAD] --`를 읽는다. 앞부분은 `/^:(\d{6}) (\d{6}) [a-f0-9]+ [a-f0-9]+ ([A-Z])$/`와 맞아야 하고 경로는 `gitPath`로 검사한다. 결과는 경로순이다.
  - `readFileSetChanges`는 HEAD와 작업 폴더를 비교한다. `unstaged`는 `git diff --name-only`, `untracked`는 `git ls-files --others --exclude-standard`의 결과다.
  - `fileSetChanged`는 `untracked`가 있거나 `status !== 'M'` 또는 `oldMode !== newMode`인 항목이 있으면 `true`다.
  - `stagedChanges: true`면 문서와 commit이 없어도 바로 반환하지 않고 `--cached` 결과를 더한 뒤 기존 재관찰을 한다.
  - `readReviewDiff`는 `git diff HEAD --no-renames --no-ext-diff --no-textconv -- <paths>` 뒤에 `paths` 안의 새 파일을 `/dev/null` 비교 형식으로 붙인다. NUL이 있는 새 파일은 경로, 바이트 수, SHA-256만 적는다. `paths` 밖의 변경은 경로만 적는다. 새 파일은 `openNoFollow`로 읽는다.

- [x] **6단계: 고정 값과 GREEN 확인.** `runtime-exports.json`에 새 이름을 정렬 위치로 더하고, BUILD 뒤 `git-evidence.mjs`의 두 SHA-256을 고치고 MANIFEST를 실행한다. 이어 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-verification.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-version-transition.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/instruction-layout.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/mcp-tools.test.mjs
ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-target-preparation.integration.test.mjs
```

**필수 검사:** task Tester, 6단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** `runtime-*`와 `pair-*`는 두 모듈을 직접 또는 cooperative 명령을 통해 쓴다. `mcp-tools`는 `changeFingerprints`를 요약한다. `instruction-layout`은 보호 목록을 비교한다.
**고정한 테스트와 생성물:** `runtime-exports.json`, `instruction-contracts.json`, `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred)
**보류 조건:** 기존 `final`이나 작업 지문의 값이 바뀜, 기존 `initial`·`recheck` 테스트의 기대 값을 바꿔야 통과함
**Commit:** `feat(runtime): 최종 내용 지문과 staged 검사 추가`

---

## P2-T2: 통과 뒤 staging 연결

**목표와 범위:** 마지막 통과 뒤에 한 번 stage해도 수락, commit 준비, `reconcile`, commit 뒤 `status`가 같은 연결을 쓰게 한다. stage한 뒤 검사한 기존 경로는 그대로다.

**Files:**
- 변경: `src/runtime/acceptance.mts:27-47`(`checkEvidence`), `:61-105`(`evaluateCooperativeAcceptance`)
- 변경: `src/runtime/verification.mts:320-328`(`committedFinalCorrection`), `src/runtime/evaluate.mts:158-161`(`evaluateCooperative`의 `status`), `src/runtime/cooperative-schema.mts:142`(`validateCooperativeState`), `src/runtime/cooperative.mts:113-122`(`runCooperativeCommand`의 `readCommitGit` 호출)
- 테스트·고정 값: `tests/node/runtime-acceptance.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`, `tests/node/fixtures/instruction-contracts.json`(`evaluate.mjs` 두 항목), `MANIFEST.sha256`

**Parallel:**
- Batch: B2
- After: P2-T1
- Paths: `src/runtime/acceptance.mts`, `src/runtime/verification.mts`, `src/runtime/evaluate.mts`, `src/runtime/cooperative-schema.mts`, `src/runtime/cooperative.mts`, `tests/node/runtime-acceptance.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`, `tests/node/fixtures/instruction-contracts.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: 연결의 네 조건이 P2-T1의 `content.final`, `contentFingerprint`, `stagedChanges`, `staged` 검사를 읽는다.

**Interfaces:**
- Consumes: P2-T1의 `fileSetChanged`, `stagedChanges`, `changes.content.final`, `finalScope: 'staged'`
- Produces: 수락 기록의 선택 필드와 `committedFinalCorrection`의 선택 키

```ts
acceptance.stagingConnection?:{fromFingerprint:string;toFingerprint:string;contentFingerprint:string;fileSetChanged:boolean;confirmCheckId:string|null};
committedFinalCorrection(state):{parent:string;finalFingerprint:string;stagedFrom?:string}|null;
```

**Spec과 AC:** 4.8의 최종 staging 5–7, 5.7, S26, S27, J10, J11, O1. AC5 전부, AC6의 수락

- [x] **1단계: 실패하는 단위 테스트.** `tests/node/runtime-acceptance.test.mjs` 끝에 더한다. `fixture`, `accept`, `accepted`, `prepare`, `prepared`, `reconcile`, `hash`, `oid`는 기존 도우미다.

```js
function connectedFixture(){
 const f=fixture(),{state,request,evidence,gitEvidence}=f,from=hash('c'),to=hash('d'),content=hash('e');
 Object.assign(state.tasks[0],{requiredChecks:[],followUp:{findingIds:['F1']}});
 state.findings=[{id:'F1',scope:'final',origin:'final-review',status:'closed',resolutionRef:'fix',resolutionActor:{id:'implementer',role:'implementer'},recheckRef:'review',recheckActor:{id:'reviewer',role:'reviewer'},changeFingerprint:from}];
 state.checks=[{id:'review',scope:'final',operation:'review',descriptor:{kind:'source-review',paths:['/workspace']},status:'passed',verdict:'proven',stale:false,changeFingerprint:from,contentFingerprint:content}];
 state.intents=[{requestId:'review',operation:'review',scope:'final',status:'succeeded',target:structuredClone(state.target)}];
 Object.assign(request.arguments,{checkIds:[],findingIds:['F1']});
 Object.assign(evidence.changes,{final:to,content:{tasks:{},final:content}});
 gitEvidence.stagedChanges=[{path:'code.mjs',status:'M',oldMode:'100644',newMode:'100644'}];
 return f;
}
const addedFile={path:'code.mjs',status:'A',oldMode:'000000',newMode:'100644'};
const confirmation=(over={})=>({id:'staged',scope:'final',operation:'check',descriptor:{kind:'final-test',finalScope:'staged'},status:'passed',verdict:'proven',stale:false,changeFingerprint:hash('d'),...over});

test('one staging connection serves acceptance, commit preparation and reconciliation',()=>{
 const f=accepted(connectedFixture());
 assert.deepEqual(f.state.acceptances[0].stagingConnection,{fromFingerprint:hash('c'),toFingerprint:hash('d'),contentFingerprint:hash('e'),fileSetChanged:false,confirmCheckId:null});
 assert.equal(f.state.findings[0].changeFingerprint,hash('c'));
 const d=reconcile(prepared(f));
 assert.equal(d.decision,'allow',d.reason);
});

test('a changed file set needs a passing staged check at the staged fingerprint',()=>{
 for(const [check,allowed] of [[null,false],[confirmation(),true],[confirmation({status:'failed',verdict:'unmet'}),false],[confirmation({stale:true}),false],[confirmation({changeFingerprint:hash('f')}),false]]){
  const f=connectedFixture();
  f.gitEvidence.stagedChanges=[addedFile];
  if(check)f.state.checks.push(check);
  const d=accept(f);
  assert.equal(d.decision,allowed?'allow':'hold');
  if(allowed)assert.equal(d.proposedTransition.acceptance.stagingConnection.confirmCheckId,'staged');
  else assert.match(d.reason,/needs a passing staged check/);
 }
});

test('changed content, HEAD or missing evidence breaks the connection',()=>{
 for(const [mutate,reason] of [
  [f=>f.evidence.changes.content.final=hash('f'),/content differs from the last pass/],
  [f=>f.state.intents[0].target.head=oid('f'),/HEAD differs from the last pass/],
  [f=>delete f.gitEvidence.stagedChanges,/staged change kinds are unavailable/],
  [f=>f.gitEvidence.workingPaths=['code.mjs'],/Unstaged or untracked task changes/],
  [f=>f.state.checks[0].stale=true,/closed findings required$/],
 ]){
  const f=connectedFixture();mutate(f);
  const d=accept(f);
  assert.equal(d.decision,'hold');assert.match(d.reason,reason);
 }
});
```

  다음 테스트도 더한다. 결과를 기록하지 않은 `staged` 검사가 있으면 후속 작업을 수락하지 않는다. 수락한 뒤에 실패가 기록되면 finding이 열린 채 commit되기 때문이다.

```js
test('an unrecorded staged check holds the follow-up acceptance',()=>{
 const staged=over=>({requestId:'staged',operation:'check',scope:'final',descriptor:{kind:'final-test',finalScope:'staged'},status:'prepared',target:{},...over});
 for(const [over,decision] of [[{},'hold'],[{status:'unknown'},'hold'],[{status:'mismatch'},'hold'],[{status:'succeeded'},'allow'],[{status:'cancelled'},'allow'],[{stale:true},'hold'],[{stale:true,status:'cancelled'},'allow']]){
  const f=connectedFixture();f.state.intents.push(staged(over));
  const d=accept(f);
  assert.equal(d.decision,decision,JSON.stringify(over));
  if(decision==='hold')assert.match(d.reason,/unrecorded staged checks: staged$/);
 }
});
```

- [x] **2단계: 실패하는 Git 테스트.** `tests/node/runtime-workflow.integration.test.mjs` 끝에 더한다. `committedMultiPlanRepo`, `reviewFinal`, `multiPlanGit`, `remaining`은 기존 도우미다.

```js
const stagingCases={
 'same content':{paths:['beta-T1.mjs'],edit:f=>f.write('beta-T1.mjs','export default "fixed";\n'),changed:false},
 'added file':{paths:['added.mjs'],edit:f=>f.write('added.mjs','export default "added";\n'),changed:true},
 'deleted file':{paths:['beta-T1.mjs'],edit:f=>fs.rm(path.join(f.root,'beta-T1.mjs')),changed:true},
 'mode change':{paths:['beta-T1.mjs'],edit:f=>fs.chmod(path.join(f.root,'beta-T1.mjs'),0o755),changed:true},
 'case-only rename':{paths:['Beta-T1.mjs','beta-T1.mjs'],stage:['Beta-T1.mjs'],changed:true,edit:async f=>{
  f.git('mv','beta-T1.mjs','Beta-T1.mjs');
  await f.write('Beta-T1.mjs','export default "renamed";\n');
 }},
};
async function passThenStage(t,{paths,edit,stage=paths}){
 const {f}=await committedMultiPlanRepo(t),id='FU1';
 const findingIds=[(await reviewFinal(f,'found','unmet'))+':failure'],{state}=await f.status();
 const task={id,paths:[...paths.map(name=>path.join(f.root,name)),...f.documents.map(doc=>doc.path)],criteria:['corrected'],requiredChecks:[],dependencies:state.tasks.map(entry=>entry.id),
  approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,followUp:{findingIds}};
 await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:'+id,data:{kind:'task',task}}});
 const agentId=await f.assign(task);
 await edit(f);
 const passed=(await f.status()).changeFingerprints;
 await f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve',data:{action:'resolve',id:findingIds[0],actor:{id:agentId,role:'implementer'},changeFingerprint:passed.final}}});
 await reviewFinal(f,'recheck','proven',findingIds);
 f.git('add','-A','--',...stage);
 const staged=(await f.status()).changeFingerprints;
 const accept=async()=>({operation:'accept',taskId:id,arguments:{messageRef:'accepted',criteria:task.criteria,checkIds:[],findingIds,changeFingerprint:(await f.status()).changeFingerprints.tasks[id]}});
 const confirm=()=>f.verify({scope:'final',actor:{id:'final-tester',role:'tester'},descriptor:{kind:'final-test',finalScope:'staged'},changeFingerprint:staged.final});
 return {f,id,passed,staged,accept,confirm};
}
for(const [name,options] of Object.entries(stagingCases))test(`staging once after the last pass reaches commit and status (${name})`,multiPlanGit,async t=>{
 const {f,id,passed,staged,accept,confirm}=await passThenStage(t,options);
 assert.notEqual(staged.final,passed.final);
 assert.equal(staged.content.final,passed.content.final);
 let confirmCheckId=null;
 if(options.changed){
  const held=await f.submit('prepare',await accept());
  assert.equal(held.decision,'hold');assert.match(held.reason,/needs a passing staged check/);
  confirmCheckId=await confirm();
 }
 const accepted=await f.invoke('prepare',await accept());
 const {state}=await f.status();
 assert.deepEqual(state.acceptances.at(-1).stagingConnection,{fromFingerprint:passed.final,toFingerprint:staged.final,contentFingerprint:passed.content.final,fileSetChanged:options.changed,confirmCheckId});
 await f.commitTask(id,accepted.requestId);
 if(name==='case-only rename')assert.deepEqual(f.git('ls-files','--','Beta-T1.mjs','beta-T1.mjs').split('\n'),['Beta-T1.mjs']);
 const after=await f.status();
 assert.equal(after.decision,'allow',after.reason);
 assert.equal(after.state.findings[0].changeFingerprint,passed.final);
 await f.write('alpha-T1.mjs','late\n');
 assert.deepEqual((await f.status()).ruleIds,['cooperative.verification-stale']);
});

test('content changed after the pass or left unstaged is not accepted',multiPlanGit,async t=>{
 const changed=await passThenStage(t,stagingCases['same content']);
 await changed.f.write('beta-T1.mjs','export default "other";\n');changed.f.git('add','beta-T1.mjs');
 const other=await changed.f.submit('prepare',await changed.accept());
 assert.equal(other.decision,'hold');assert.match(other.reason,/content differs from the last pass/);
 const partial=await passThenStage(t,{paths:['alpha-T1.mjs','beta-T1.mjs'],stage:['beta-T1.mjs'],edit:async f=>{for(const id of ['alpha-T1','beta-T1'])await f.write(id+'.mjs','export default "fixed";\n');}});
 const held=await partial.f.submit('prepare',await partial.accept());
 assert.equal(held.decision,'hold');assert.match(held.reason,remaining);
});
```

  대소문자 이름 변경은 `git mv`로 index까지 바꾼다. 그래서 대소문자를 구분하지 않는 macOS 기본 파일 시스템과 구분하는 Linux에서 같은 명령으로 실행된다. 이 경우는 S28이라 이름만 먼저 stage하고, 내용은 통과 뒤에 stage해 두 지문이 달라지게 한다. 후속 작업의 `paths`에는 두 이름을 모두 넣는다.

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/runtime-acceptance.test.mjs`와 GIT-TEST `tests/node/runtime-workflow.integration.test.mjs`. 예상: 새 테스트가 `closed findings required` hold로 실패한다.

- [x] **4단계: 수락 구현.** `acceptance.mts`에 다음 함수를 둔다.

```ts
const passedFinal=(check:JsonInput)=>check.scope==='final'&&!check.stale&&check.status==='passed'&&check.verdict==='proven';
const isStagedCheck=(check:JsonInput)=>check.descriptor?.finalScope==='staged';
/** Links the last final pass to the staged fingerprint when HEAD and content did not change. */
function connectStaging(state:JsonInput,task:JsonInput,changes:JsonInput,git:JsonInput):{connection?:JsonInput;reason?:string}{
 const ids=task.followUp.findingIds,findings=state.findings.filter((finding:JsonInput)=>ids.includes(finding.id));
 const from=findings[0]?.changeFingerprint,to=changes?.final;
 if(findings.length!==ids.length||!text(to)||from===to||findings.some((finding:JsonInput)=>finding.status!=='closed'||finding.changeFingerprint!==from))return {};
 const basis=state.checks.findLast((check:JsonInput)=>passedFinal(check)&&!isStagedCheck(check)&&check.changeFingerprint===from);
 if(!basis)return {};
 const intent=state.intents.find((entry:JsonInput)=>entry.requestId===basis.id);
 if(!same(intent?.target,state.target))return {reason:'HEAD differs from the last pass'};
 if(!text(basis.contentFingerprint)||basis.contentFingerprint!==changes.content?.final)return {reason:'content differs from the last pass'};
 if(!Array.isArray(git?.stagedChanges))return {reason:'staged change kinds are unavailable'};
 // The final fingerprint leaves out approved documents, so a staged check could not confirm them.
 const documents=new Set(approvedDocumentPaths(state));
 const changed=fileSetChanged(git.stagedChanges.filter((change:JsonInput)=>!documents.has(path.join(state.target.realpath,...change.path.split('/')))));
 const confirm=state.checks.findLast((check:JsonInput)=>isStagedCheck(check)&&check.changeFingerprint===to);
 if(changed&&!(confirm&&passedFinal(confirm)))return {reason:'the changed file set needs a passing staged check'};
 return {connection:{fromFingerprint:from,toFingerprint:to,contentFingerprint:basis.contentFingerprint,fileSetChanged:changed,confirmCheckId:changed?confirm.id:null}};
}
```

  - `evaluateCooperativeAcceptance`는 후속 작업일 때 이 함수를 먼저 부르고, 연결이 있으면 `checkEvidence`에 `{...a, stagingConnection}`을 넘긴다. 요청 `arguments`가 받는 필드는 그대로라 외부에서 연결을 주장할 수 없다.
  - `checkEvidence`의 후속 작업 분기는 finding을 `a.stagingConnection?.fromFingerprint ?? changes.final`과 비교한다. commit 준비와 `reconcile`은 저장된 수락 기록을 넘기므로 같은 연결을 쓴다. `freshAcceptance`의 `finalFingerprint === changes.final` 조건은 그대로다.
  - 근거가 부족할 때의 이유 끝에 `; staging connection: <reason>`을 붙인다. `reason`이 없으면 기존 문장 그대로다.
  - 후속 작업의 수락은 `prepared`, `unknown`, `mismatch`인 `staged` 검사 intent가 있으면 `stale`이어도 막고, 이유 끝에 `; unrecorded staged checks: <id>`를 붙인다. 연결이 있는지와 상관없다. 현재 최종 지문의 마지막 `staged` 검사가 통과가 아니어도 막고, 이유 끝에 `; latest staged check did not pass: <id>`를 붙인다. `stale`인 행은 통과로 세지 않지만 `stale`인 실패는 막는다. 두 경우 모두 결과를 기록하거나 취소하고 `staged` 검사를 다시 통과하면 풀린다. 현재 지문에 `staged` 검사가 없으면 기존과 같다. 다른 검사와 일반 작업의 수락 규칙은 바꾸지 않는다.
  - 허용하면 `acceptance.finalFingerprint` 다음에 `acceptance.stagingConnection`을 넣는다.
  - `cooperative.mts`는 후속 작업의 `accept`일 때만 `readCommitGit`에 `stagedChanges: true`를 넘긴다.

- [x] **5단계: 상태와 형식 구현.**
  - `committedFinalCorrection`은 연결이 있으면 `stagedFrom: acceptance.stagingConnection.fromFingerprint`를 더한다. 연결이 없으면 반환 형식이 그대로다.
  - `evaluate.mts`의 `currentCheck`는 review의 지문이 `correction.finalFingerprint` 또는 `correction.stagedFrom`이고 `finalBeforeCommit === correction.finalFingerprint`일 때 현재 근거로 본다.
  - `validateCooperativeState`는 `stagingConnection`이 없으면 지금처럼 통과한다. 있으면 다섯 필드만 허용하고, 세 지문의 형식, `from !== to`, `toFingerprint === finalFingerprint`, `fileSetChanged`가 참일 때만 `confirmCheckId`가 글자인지 확인한다.

- [x] **6단계: GREEN 확인.** BUILD 뒤 `evaluate.mjs`의 두 SHA-256을 고치고 MANIFEST를 실행한다. 이어 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-acceptance.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-external.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-legacy-plan-amend.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-version-transition.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-layout.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/mcp-tools.test.mjs
ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-target-preparation.integration.test.mjs
```

**필수 검사:** task Tester, 6단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 바꾼 다섯 모듈을 import하는 테스트다. 기존 `W4` 테스트는 stage한 뒤 검사하는 경로가 그대로인지 확인하며 AC6의 근거다.
**고정한 테스트와 생성물:** `instruction-contracts.json`, `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred). `runtime-exports.json`은 새 export가 없어 바뀌지 않는다.
**보류 조건:** 기존 `W4` 또는 `actual focused follow-up commit` 테스트의 기대 값을 바꿔야 통과함, Git 테스트가 건너뛰어짐
**Commit:** `feat(runtime): 통과 뒤 staging을 수락과 commit에 연결`

---

## P2-T3: 최종 단계의 gate

**목표와 범위:** 짝이 열려 있거나 끝난 상태를 최종 Tester와 Reviewer의 gate에 반영한다. ⑥의 답변자 규칙은 plan 3에 남긴다.

**Files:**
- 변경: `src/runtime/role-routing.mts:426-552`(`allowedFinalScopesOf`, `finalTesterRequestHolds`, `finalTesterResumeHolds`, `finalTesterCheckOf`), `:583-588`(`unobservedReviewerCauses`), `:775-799`(`prepareRoleDispatch`의 gate와 중복)
- 변경: `src/runtime/role-bridge.mts:94-102`(`finalTesterHolds`)와 두 호출 위치(`runBridgeDispatch`, `resumeRoleDispatch`)
- 테스트: `tests/node/pair-gates.test.mjs`, `MANIFEST.sha256`

**Parallel:**
- Batch: B3
- After: P2-T2
- Paths: `src/runtime/role-routing.mts`, `src/runtime/role-bridge.mts`, `tests/node/pair-gates.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: BUILD가 P2-T2와 같은 `lib/runtime/`을 다시 쓴다.

**Interfaces:**
- Consumes: plan 1의 `isLivePair`, `PairRecord`, `finalTesterCheckOf({pairs})`, 신뢰된 `pairId` 인자
- Produces:

```ts
allowedFinalScopesOf({leases,workflowId,pairs?:PairRecord[]})
finalTesterRequestHolds({leases,workflowId,finalScope,pairs?:PairRecord[]})
finalTesterResumeHolds({leases,workflowId,lease,pairs?:PairRecord[],pairId?:string})
finalTesterCheckOf({leases,workflowId,pairs?:PairRecord[]})   // ② 통과와 gateSnapshot 반영
```

**Spec과 AC:** 4.9, J3, J38, J41, S2. AC6의 gate

- [x] **1단계: 실패하는 테스트.** `tests/node/pair-gates.test.mjs`에 더한다. `role-routing.mjs`의 import에 `allowedFinalScopesOf`, `finalTesterRequestHolds`, `finalTesterResumeHolds`를, `pair-fixtures.mjs`의 import에 `AT`, `PAIR_ID`를 추가한다.

```js
const minute=count=>new Date(Date.parse(AT)+count*60000).toISOString();
const gateLease=(dispatchId,role,created,updated,over={})=>({dispatchId,workflowId:'wf-1',role,route:'bridge',state:'completed',supervisor:{pid:1,startTime:'s'},child:null,nativeAgentId:null,
 gate:role==='arc_implementer'?{kind:'plan'}:role==='arc_tester'?{kind:'tester',mode:'final',finalScope:'initial'}:null,createdAt:minute(created),updatedAt:minute(updated),...over});
const fixRound={seq:1,from:'arc_implementer',to:'arc_tester',messageRef:'pair:1',contentFingerprint:null,officialFingerprint:null,changedPaths:[],checks:[],findingIds:[],contentUnchangedDuringCheck:null};
const finalPair=(over={})=>pairRecord({kind:'final-test-fix',taskId:'FU1',rounds:[fixRound],members:[member('arc_implementer',{dispatchId:'fix'}),member('arc_tester',{start:'on-demand',dispatchId:null})],...over});
const withJudge=over=>finalPair({members:[member('arc_implementer',{dispatchId:'fix'}),member('arc_tester',{start:'on-demand',dispatchId:'recheck'})],...over});
const reviewPair=(over={})=>pairRecord({kind:'review-fix',taskId:'FU1',members:[member('arc_implementer',{dispatchId:'fix'}),member('arc_reviewer',{start:'resume',dispatchId:'review'}),
 member('arc_tester',{part:'confirmer',start:'resume',dispatchId:'final',gateSnapshot:{state:'completed',updatedAt:minute(3)}})],...over});
const first=[gateLease('impl','arc_implementer',0,1),gateLease('final','arc_tester',2,3)];

test('only a final-test pair past its first fix allows a recheck while the fixer runs',()=>{
 const leases=[...first,gateLease('fix','arc_implementer',4,5,{route:'native',state:'running',nativeAgentId:'a1',supervisor:null})];
 const allowed=pairs=>allowedFinalScopesOf({leases,workflowId:'wf-1',pairs});
 assert.deepEqual(allowed([]),['shard']);
 assert.deepEqual(allowed([finalPair()]),['recheck']);
 for(const pair of [finalPair({rounds:[]}),withJudge(),finalPair({workflowId:'wf-2'}),finalPair({state:'cancelled',endReason:'orchestrator'}),reviewPair()])assert.deepEqual(allowed([pair]),['shard']);
 assert.deepEqual(finalTesterRequestHolds({leases,workflowId:'wf-1',finalScope:'recheck',pairs:[finalPair()]}),[]);
});

test('a relay resumes its own final Tester and nobody else does',()=>{
 const recheck=gateLease('recheck','arc_tester',6,7),rechecked=[...first,gateLease('fix','arc_implementer',4,8),recheck];
 const holds=(leases,lease,extra={})=>finalTesterResumeHolds({leases,workflowId:'wf-1',lease,...extra}).map(entry=>entry.code);
 assert.deepEqual(holds(rechecked,recheck),['final_scope_mismatch']);
 assert.deepEqual(holds(rechecked,recheck,{pairs:[withJudge()]}),['final_scope_mismatch']);
 assert.deepEqual(holds(rechecked,recheck,{pairs:[withJudge()],pairId:PAIR_ID}),[]);
 assert.deepEqual(holds(rechecked,recheck,{pairs:[withJudge({state:'passed',endReason:'verified',turn:null})],pairId:PAIR_ID}),['final_scope_mismatch']);
 const reviewed=[...first,gateLease('review','arc_reviewer',4,5),gateLease('fix','arc_implementer',6,7)],confirmer=first[1];
 assert.deepEqual(holds(reviewed,confirmer),['final_review_loop_active']);
 assert.deepEqual(holds(reviewed,confirmer,{pairs:[reviewPair()],pairId:PAIR_ID}),[]);
 assert.deepEqual(holds(reviewed,confirmer,{pairs:[reviewPair()],pairId:'pair-ffffffffffff'}),['final_review_loop_active']);
});

test('a passed final-test pair satisfies the Reviewer gate until a later fix',()=>{
 const passed=withJudge({state:'passed',endReason:'verified',turn:null,updatedAt:minute(9)});
 const check=(fixUpdated,route='bridge',extra=[],pairs=[passed])=>finalTesterCheckOf({workflowId:'wf-1',pairs,leases:[...first,
  gateLease('fix','arc_implementer',4,fixUpdated,route==='native'?{route,nativeAgentId:'a1',supervisor:null}:{}),gateLease('recheck','arc_tester',6,9),...extra]});
 assert.deepEqual(check(8,'bridge',[],[]).codes,['final_tester_required']);
 assert.deepEqual([check(8).codes,check(8).check.satisfiedBy],[[],'recheck']);
 assert.deepEqual(check(12,'native').codes,[]);
 assert.deepEqual(check(12).codes,['final_tester_required']);
 assert.deepEqual(check(8,'bridge',[gateLease('later','arc_implementer',10,11)]).codes,['final_tester_required']);
});

test('the correction loop uses the time saved when the pair opened',()=>{
 const leases=[first[0],gateLease('final','arc_tester',2,9),gateLease('review','arc_reviewer',4,5),gateLease('fix','arc_implementer',6,7)];
 const check=pairs=>finalTesterCheckOf({leases,workflowId:'wf-1',pairs});
 assert.deepEqual(check([]).codes,['final_tester_required']);
 for(const over of [{},{state:'passed',endReason:'resolved',turn:null}]){
  const out=check([reviewPair(over)]);
  assert.deepEqual([out.codes,out.check.correctionLoop],[[],{reviewerDispatchId:'review',finalTesterDispatchId:'final'}]);
 }
 const running=leases.map(entry=>entry.dispatchId==='final'?{...entry,state:'running'}:entry);
 assert.deepEqual(finalTesterCheckOf({leases:running,workflowId:'wf-1',pairs:[reviewPair()]}).codes,['final_review_dispatch_active']);
 assert.deepEqual(check([reviewPair(),finalPair({pairId:'pair-bbbbbbbbbbbb'})]).check.active,[{pairId:'pair-bbbbbbbbbbbb',kind:'final-test-fix',state:'open'}]);
});

test('a final Tester already in a pair is a duplicate under the final task ID',async t=>{
 const f=await setup(t);
 const request=requestId=>prepareRoleDispatch({context:f.context(),expectedRevision:f.revision,policy,assignment:{role:'arc_tester',requestId,taskId:'final',mode:'final',finalScope:'recheck',uiSurfaces:['none']}});
 await createPairRecord(f.userHome,f.pair({kind:'final-test-fix',taskId:'FU1',rounds:[fixRound],members:[member('arc_implementer',{dispatchId:'fix'}),member('arc_tester',{dispatchId:'recheck'})]}));
 assert.ok(codes(await request('final-1')).includes('duplicate_dispatch'));
});
```

- [x] **2단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-gates.test.mjs`. 예상: 새 테스트가 `pairs`와 `pairId`를 반영하지 않은 결과로 실패한다.

- [x] **3단계: 구현.** `role-routing.mts`에 다음 도우미를 둔다.

```ts
const partOf=(pair:PairRecord,part:string)=>pair.members.find(member=>member.part===part);
/** A native fixer may still run, so the pair record, not its lease, shows that the first fix is done. */
const awaitsRecheck=(pair:PairRecord)=>pair.kind==='final-test-fix'&&isLivePair(pair)&&partOf(pair,'judge')?.dispatchId===null&&
 pair.rounds.some(round=>round.from===partOf(pair,'fixer')?.role);
/** Resuming a member moves its lease time, so gates read the state saved when its first pair opened. */
function leasesAtPairOpen(leases:Lease[],pairs:PairRecord[]){
 const saved=new Map<string,{state:string;updatedAt:string}>();
 for(const pair of pairs)for(const {dispatchId,gateSnapshot} of pair.members){
  if(!dispatchId||!gateSnapshot)continue;
  const known=saved.get(dispatchId);
  if(!known||Date.parse(gateSnapshot.updatedAt)<Date.parse(known.updatedAt))saved.set(dispatchId,gateSnapshot);
 }
 return leases.map(lease=>({...lease,...saved.get(lease.dispatchId)})) as Lease[];
}
```

  - 모든 함수는 `pairs` 기본값이 `[]`이고 `workflowId`가 같은 짝만 본다. 호출하는 쪽은 plan 1처럼 같은 저장소의 짝만 넘긴다.
  - `allowedFinalScopesOf`: plan 작업이면서 `awaitsRecheck`인 짝이 있으면 `['recheck']`를 돌려준다.
  - `finalTesterResumeHolds`: `pairId`가 가리키는 살아 있는 짝에서 이 lease의 `part`를 찾는다. `review-fix`의 `confirmer`면 `[]`다. `final-test-fix`의 `judge`면 `final_scope_mismatch`만 건너뛴다. 나머지는 지금과 같다.
  - `correctionLoopOf`와 최종 Tester 목록은 `leasesAtPairOpen`의 결과로 계산한다. 실행 중 여부를 보는 `active`는 원래 lease로 계산한다. `unobservedReviewerCauses`에도 같은 결과를 넘긴다.
  - `finalTesterCheckOf`의 충족 조건에 다음을 더한다: 통과한 `final-test-fix`의 `judge`이고, 짝의 `updatedAt`이 다른 Implementer와 bridge fixer의 마지막 시각보다 이르지 않다. 그 짝의 native fixer lease는 비교에서 뺀다. native의 `completed`는 짝이 끝난 뒤에 기록되기 때문이다.
  - `active`에 넣는 짝은 `task-fix`와 `final-test-fix`뿐이다.
  - 중복 판정의 작업 ID는 그 구성원 lease의 `taskId`, `prepare.taskId`, 기본값의 순서로 정한다. 기본값은 `final-test-fix`의 `judge`와 `review-fix`의 `judge`·`confirmer`가 `final`, 나머지는 짝의 `taskId`다. 자리 계산에서 자기 짝을 빼는 비교도 같은 값을 쓴다.
  - `role-bridge.mts`의 `finalTesterHolds`는 짝 목록과 `pairId`를 받아 그대로 넘긴다. `command.mts`는 `pairId`를 넘기지 않는다.

- [x] **4단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-gates.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/role-routing-anchor.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-bridge-observe-wait.test.mjs tests/node/role-bridge-support.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/native-host-service.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/ui-skills.test.mjs tests/node/ui-evidence.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-server-process.test.mjs tests/node/runtime-ts-contract.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs
```

**필수 검사:** task Tester, 4단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 두 모듈을 import하거나 최종 gate의 코드와 문구를 고정한 테스트다. `role-routing-dispatch`의 `finalScope`, `correction loop` 테스트가 그대로 통과하는 것이 AC6의 근거다.
**고정한 테스트와 생성물:** `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred). 새 export가 없어 `runtime-exports.json`은 바뀌지 않는다.
**보류 조건:** 짝이 없는 기존 gate 테스트의 기대 값을 바꿔야 통과함
**Commit:** `feat(runtime): 최종 단계 gate에 수정 짝 반영`

---

## P2-T4: ②③의 판정과 기록

**목표와 범위:** 전달 프로그램이 `final-test-fix`와 `review-fix`의 차례를 넘기고, 최종 검사·review·finding 해결을 위임받아 기록하고, 통과 뒤 staging을 기다리게 한다. `recordMode: 'cooperative'`만 다룬다.

**Files:**
- 변경: `src/runtime/pair-relay.mts`(`decidePairTurn`, `messageProblems`, `composeTurnBrief`, `runPairRelay`, `RelayPorts`와 실제 port), `src/runtime/pair-store.mts`(`validatePairRecord`의 `staging`)
- 테스트: `tests/node/pair-relay.test.mjs`, `tests/node/pair-store.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B4
- After: P2-T1, P2-T2, P2-T3
- Paths: `src/runtime/pair-relay.mts`, `src/runtime/pair-store.mts`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-store.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: P2-T1의 `staged` 검사와 Git 함수, P2-T3의 재개 예외가 있어야 확인 차례를 실행하고 기록할 수 있다.

**Interfaces:**
- Consumes: `readFileSetChanges`, `fileSetChanged`, `readReviewDiff`, `changes.final`, `changes.content.final`, plan 1의 위임된 cooperative 명령과 단계 이름
- Produces:

```ts
decidePairTurn(input:{pair:PairRecord;message:PairMessage;stagingNeeded?:boolean}):PairDecision;   // stagingNeeded 기본값 false
composeTurnBrief(input:{pair;role;next;message;reask?;diffPath?:string}):string;
export function fixRoundsUsed(pair:PairRecord):number;
export function reviewTargets(pair:PairRecord):string[];
messageProblems(input:{pair;role;seq;kind;body;questionIds?:string[]})   // 기본값은 마지막 requests[] 항목의 id 하나
export async function openQuestionIds(userHome:string,pair:PairRecord):Promise<string[]>;   // 마지막 questionRef 메시지의 모든 질문 id
export function reviewDiffPath(pair:PairRecord,seq:number):string;   // <gitCommonDir>/arc/review/<pairId>-<seq>.diff
// RelayPorts에 추가
fileSet():Promise<{changes:FileChange[];untracked:string[];unstaged:string[]}>;
writeReviewDiff(input:{pairId:string;seq:number;paths:string[]}):Promise<string>;
```

- 기록 규칙: `work_done`과 `verdict`만 `rounds[]`에 넣는다. `question`과 `answer`는 `requests[]`의 한 항목에 `questionRef`와 `answerRef`로 남긴다. `hold`와 `escalate`는 메시지 파일에만 남는다.
- `staging.toFingerprint`와 `staging.confirmCheckId`는 확인 전에 null이다.
- `attention` 코드 `wake_member`: 끝난 native 구성원을 깨워 `attach`해야 한다.

**Spec과 AC:** 4.4, 4.5, 4.6의 ②③, 4.8, J4, J11, J38, J44. AC3의 ②③, AC4와 AC7의 ②③

- [x] **1단계: 실패하는 판정 테스트.** `tests/node/pair-relay.test.mjs`에 더한다. `T`, `I`, `round`, `checks`, `work`, `done`, `judged`, `relay`는 plan 1의 도우미다. `decidePairTurn`이 있는 import에 `fixRoundsUsed`와 `openQuestionIds`를, 저장소 import에 `appendMessage`를 추가한다.

```js
const R='arc_reviewer';
const issue=(id,severity='high',location='src/a.mjs:1')=>({id,severity,location,summary:'s',expected:'e',actual:'a'});
const reviewed=(seq,result,{resolved=[],findings=[]}={})=>({kind:'verdict',seq,from:R,to:I,body:{result,checks:[],criteria:[{id:'C1',verdict:result==='pass'?'proven':'unmet',evidence:'review'}],findings,resolvedFindingIds:resolved}});
const asked=seq=>({kind:'question',seq,from:R,to:I,body:{to:I,questions:[{id:'Q1',text:'why',reason:'r',refs:[]}]}});
const answered=(seq,kind='cited')=>({kind:'answer',seq,from:I,to:R,body:{answers:[{questionId:'Q1',class:kind,text:'t',refs:['src/a.mjs:1'],command:null,exitCode:null,limits:null}]}});
const request=n=>({id:'Q'+n,from:R,to:I,questionRef:`pair:${PAIR_ID}:${n}`,answerRef:null,command:null,exitCode:null,contentFingerprint:SHA('c'),evidencePath:null,limits:null});
const finalFix=(over={})=>pairRecord({kind:'final-test-fix',taskId:'FU1',findings:[{id:'X1',severity:'high'}],turn:{...pairRecord().turn,next:'fix'},
 members:[member(I),member(T,{start:'on-demand',dispatchId:null,prepare:{role:T,taskId:'final',mode:'final',finalScope:'recheck'}})],...over});
const reviewFix=(over={})=>finalFix({kind:'review-fix',members:[member(I),member(R,{start:'resume',dispatchId:'rev-1'}),
 member(T,{part:'confirmer',start:'resume',dispatchId:'test-1',gateSnapshot:{state:'completed',updatedAt:AT}})],...over});
const staging=(over={})=>({fromFingerprint:SHA('d'),toFingerprint:SHA('e'),contentFingerprint:SHA('c'),fileSetChanged:true,confirmCheckId:null,...over});
const ended=(state,reason)=>({type:'end',state,reason});

test('final-stage pairs hand over, count every fix and wait for staging',()=>{
 const decide=(pair,message,stagingNeeded)=>decidePairTurn({pair,message,stagingNeeded});
 const fixed={...done(1,['X1']),from:I},pass={...judged(2,'pass'),from:T},fail={...judged(2,'fail'),from:T};
 assert.deepEqual(decide(finalFix({rounds:[round(1,I)]}),fixed),{type:'hand',to:T,next:'verify'});
 assert.deepEqual(decide(reviewFix({rounds:[round(1,I)]}),fixed),{type:'hand',to:R,next:'verify'});
 const tested=[round(1,I),round(2,T,checks('proven','proven'))];
 assert.deepEqual(decide(finalFix({rounds:tested}),pass),ended('passed','verified'));
 assert.deepEqual(decide(finalFix({rounds:tested}),pass,true),{type:'pause',reason:'staging'});
 assert.deepEqual(decide(reviewFix({rounds:[round(1,I),round(2,R)]}),reviewed(2,'pass',{resolved:['X1']}),true),{type:'pause',reason:'staging'});
 const tries=count=>finalFix({rounds:Array.from({length:count},(_,i)=>[round(2*i+1,I),round(2*i+2,T,checks('unmet','proven'))]).flat()});
 assert.equal(fixRoundsUsed(tries(3)),3);
 assert.deepEqual(decide(tries(2),fail),{type:'hand',to:I,next:'fix'});
 assert.deepEqual(decide(tries(3),fail),ended('escalated','fix_limit_reached'));
});

test('the staged confirmation needs its own complete checks',()=>{
 const confirm=(...verdicts)=>({...round(3,T,checks(...verdicts)),officialFingerprint:SHA('e')});
 const pair=(...verdicts)=>reviewFix({staging:staging(),rounds:[round(1,I),round(2,R),confirm(...verdicts)]});
 const pass={...judged(3,'pass'),from:T};
 assert.deepEqual(decidePairTurn({pair:pair('proven','proven'),message:pass,stagingNeeded:true}),ended('passed','resolved'));
 assert.deepEqual(decidePairTurn({pair:pair('proven','cancelled'),message:pass}),{type:'remaining',to:T,checkIds:['K2']});
 assert.deepEqual(decidePairTurn({pair:pair('unmet','proven'),message:{...judged(3,'fail'),from:T}}),{type:'hand',to:I,next:'fix'});
});

test('review questions, answers and out-of-scope findings follow the approved limits',()=>{
 const decide=(over,message)=>decidePairTurn({pair:reviewFix({rounds:[round(1,I)],...over}),message});
 assert.deepEqual(decide({requests:[request(1)]},asked(2)),{type:'hand',to:I,next:'answer'});
 assert.deepEqual(decide({requests:[1,2,3,4].map(request)},asked(8)),ended('escalated','request_limit_reached'));
 for(const [kind,expected] of [['cited',{type:'hand',to:R,next:'verify'}],['needs_change',ended('escalated','needs_change')],['conflict',ended('escalated','criteria_conflict')],['unanswerable',ended('escalated','unanswerable')]])
  assert.deepEqual(decide({requests:[request(1)]},answered(3,kind)),expected);
 assert.deepEqual(decide({},reviewed(2,'fail',{findings:[issue('N1','critical')]})),{type:'hand',to:I,next:'fix'});
 assert.deepEqual(decide({},reviewed(2,'fail',{findings:[issue('N1','high','docs/x.md:3')]})),ended('escalated','scope_expansion'));
});

test('final-stage messages must answer for every finding',()=>{
 const turn=(actor,next,over={})=>reviewFix({rounds:[round(1,I)],turn:{...pairRecord().turn,seq:2,actor,next},...over});
 const fields=(pair,{kind,body})=>messageProblems({pair,role:pair.turn.actor,seq:2,kind,body}).map(item=>item.field);
 const judge=turn(R,'verify');
 assert.deepEqual(fields(judge,reviewed(2,'pass',{resolved:['X1'],findings:[issue('N1','low')]})),[]);
 assert.deepEqual(fields(judge,reviewed(2,'pass')),['resolvedFindingIds']);
 assert.deepEqual(fields(judge,reviewed(2,'pass',{resolved:['X1'],findings:[issue('N1')]})),['findings']);
 assert.deepEqual(fields(judge,reviewed(2,'pass',{resolved:['X1','ZZ']})),['resolvedFindingIds']);
 assert.deepEqual(fields(judge,reviewed(2,'fail',{resolved:['X1'],findings:[issue('N1','medium')]})),['findings']);
 assert.deepEqual(fields(judge,{...reviewed(2,'fail'),body:{...reviewed(2,'fail').body,checks:judged(2,'fail').body.checks}}),['checks']);
 assert.deepEqual(fields(judge,asked(2)),[]);
 assert.deepEqual(fields(judge,{...asked(2),body:{...asked(2).body,to:T}}),['to']);
 assert.deepEqual(fields(turn(I,'fix'),done(2,[])),['fixedFindingIds']);
 assert.deepEqual(fields(turn(I,'fix',{rounds:[round(1,I),{...round(2,R),findingIds:['N1']}]}),done(2,['X1'])),['fixedFindingIds']);
 assert.deepEqual(fields(turn(I,'answer',{requests:[request(1)]}),done(2,['X1'])),['kind']);
 assert.deepEqual(fields(turn(T,'verify',{staging:staging()}),asked(2)),['kind']);
 const brief=composeTurnBrief({pair:judge,role:R,next:'verify',message:null,diffPath:'/repo/.git/arc/review/x.diff'});
 assert.match(brief,/\/repo\/\.git\/arc\/review\/x\.diff/);assert.match(brief,/"id":"X1"/);
});

test('an answer covers every question of the message',async t=>{
 const home=await pairHome(t),two=asked(2),answer=answered(3);
 two.body.questions.push({...two.body.questions[0],id:'Q2'});
 const pair=reviewFix({requests:[{...request(1),questionRef:`pair:${PAIR_ID}:2`}],turn:{...pairRecord().turn,seq:3,actor:I,next:'answer'}});
 await createPairRecord(home,pair);
 await appendMessage(home,{version:1,pairId:PAIR_ID,...two,bodySha256:SHA('b'),source:'pair-tool',createdAt:AT});
 const questionIds=await openQuestionIds(home,pair),problems=body=>messageProblems({pair,role:I,seq:3,kind:'answer',body,questionIds}).map(item=>item.field);
 assert.deepEqual(questionIds,['Q1','Q2']);
 assert.deepEqual(problems(answer.body),['answers']);
 assert.deepEqual(problems({answers:[answer.body.answers[0],{...answer.body.answers[0],questionId:'Q2'}]}),[]);
});
```

- [x] **2단계: 실패하는 동작 테스트.** 같은 파일에 더한다.

```js
async function finalRelay(t,record,replies,disk={}){
 const origin=record.kind==='review-fix'?'final-review':'final-test',calls=[],diffs=[];
 Object.assign(disk,{final:SHA('d'),content:SHA('c'),fileSet:{changes:[],untracked:[],unstaged:[]},...disk});
 const descriptor=origin==='final-review'?{kind:'source-review',paths:['/repo/src']}:{kind:'final-test',finalScope:'initial'};
 const state={revision:1,intents:[],requests:[],tasks:[{id:'FU1',status:'pending',followUp:{findingIds:['X1']}}],
  checks:[{id:'found',scope:'final',operation:origin==='final-review'?'review':'check',descriptor}],findings:[{id:'X1',scope:'final',origin,status:'open',checkId:'found'}]};
 const cooperative=async(command,input)=>{
  if(command==='status')return {decision:'allow',state:structuredClone(state),changeFingerprints:{tasks:{FU1:SHA('d')},final:disk.final,content:{tasks:{FU1:SHA('c')},final:disk.content}}};
  assert.ok(!state.requests.some(entry=>entry.requestId===input.requestId),'repeated '+input.requestId);
  state.requests.push({requestId:input.requestId});state.revision++;
  if(command==='record'){calls.push(['resolve',input.evidence.data.id.replace(/^pair-.*:failure$/,'failure')]);state.findings.find(entry=>entry.id===input.evidence.data.id).status='resolved';}
  if(command==='prepare'){
   const {descriptor:requested,findingIds=[]}=input.arguments;
   if(input.operation==='review')assert.deepEqual(requested.paths,['/repo/src']);
   calls.push(['prepare',requested.finalScope??'review',findingIds.length]);
   state.intents.push({requestId:input.requestId,operation:input.operation,scope:'final',status:'prepared',descriptor:requested,findingIds});
  }
  if(command==='result'){
   const intent=state.intents.find(entry=>entry.requestId===input.intentId);intent.status=input.result.status;
   calls.push(['result',input.result.status]);
   if(intent.status==='succeeded')for(const entry of state.findings)if(intent.findingIds.includes(entry.id))entry.status='closed';
   if(intent.status==='failed'){state.findings.push({id:intent.requestId+':failure',scope:'final',origin,status:'open',checkId:intent.requestId});return {decision:'hold',persisted:true,ruleIds:['cooperative.verification-failed']};}
  }
  return {decision:'allow',persisted:true,ruleIds:[]};
 };
 const f=await relay(t,{replies,over:{cooperative,fileSet:async()=>structuredClone(disk.fileSet),writeReviewDiff:async({seq})=>{diffs.push(seq);return '/diff/'+seq;}}},record);
 for(const id of ['rev-1','test-1'])if(record.members.some(entry=>entry.dispatchId===id))f.leases.set(id,{...f.leases.get('impl-1'),dispatchId:id});
 return {...f,final:state,recorded:calls,diffs,disk};
}
const untrackedFile={changes:[],untracked:['src/new.mjs'],unstaged:[]};
const stagedFile={changes:[{path:'src/new.mjs',status:'A',oldMode:'000000',newMode:'100644'}],untracked:[],unstaged:[]};

test('a final-test pair records each recheck and closes every finding',async t=>{
 const f=await finalRelay(t,finalFix(),[done(1,['X1']),judged(2,'fail'),done(3,['F1']),judged(4,'pass')]),pair=await f.run(1);
 assert.deepEqual([pair.state,pair.endReason,pair.staging?.fileSetChanged],['passed','verified',false]);
 assert.deepEqual(f.recorded,[['resolve','X1'],['prepare','recheck',1],['result','failed'],['resolve','X1'],['resolve','failure'],['prepare','recheck',2],['result','succeeded']]);
 assert.ok(f.final.findings.every(entry=>entry.status==='closed'));
});

test('a review pair answers a question without a fix and defers minor findings',async t=>{
 const f=await finalRelay(t,reviewFix(),[done(1,['X1']),asked(2),answered(3),reviewed(4,'pass',{resolved:['X1'],findings:[issue('N1','medium')]})]),pair=await f.run(1);
 assert.deepEqual([pair.state,pair.endReason,pair.rounds.length,pair.requests.length],['passed','resolved',2,1]);
 assert.deepEqual([pair.requests[0].questionRef,pair.requests[0].answerRef],[`pair:${PAIR_ID}:2`,`pair:${PAIR_ID}:3`]);
 assert.deepEqual(pair.deferredFindings.map(entry=>[entry.id,entry.severity]),[['N1','medium']]);
 assert.deepEqual(f.recorded.map(([name,value])=>name+':'+value),['resolve:X1','prepare:review','result:cancelled','prepare:review','result:succeeded']);
 assert.deepEqual(f.diffs,[2,4]);
});

for(const [name,record,replies,member] of [
 ['final-test',finalFix(),[done(1,['X1']),judged(2,'pass'),judged(3,'pass')],'test-1'],
 ['review',reviewFix(),[done(1,['X1']),reviewed(2,'pass',{resolved:['X1']}),judged(3,'pass')],'test-1'],
])test(`a changed file set waits for one staging and one confirmation (${name})`,async t=>{
 const f=await finalRelay(t,record,replies,{fileSet:untrackedFile}),paused=await f.run(1);
 assert.deepEqual([paused.state,paused.pauseReason],['paused','staging']);
 assert.deepEqual(paused.staging,staging({toFingerprint:null}));
 await writeControl(f.home,PAIR_ID,{requestId:'early',action:'resume'});
 assert.deepEqual([(await f.run(2)).pauseReason,f.recorded.some(entry=>entry[1]==='staged')],['staging',false]);
 Object.assign(f.disk,{final:SHA('e'),fileSet:stagedFile});
 await writeControl(f.home,PAIR_ID,{requestId:'staged',action:'resume'});
 const pair=await f.run(3);
 assert.equal(pair.state,'passed');
 assert.deepEqual(f.recorded.slice(-2),[['prepare','staged',0],['result','succeeded']]);
 assert.deepEqual(pair.staging,staging({confirmCheckId:f.final.intents.at(-1).requestId}));
 assert.deepEqual(f.calls.at(-1),['resume',member]);
});

test('content changed while the pair waits for staging is not confirmed',async t=>{
 const f=await finalRelay(t,finalFix(),[done(1,['X1']),judged(2,'pass')],{fileSet:untrackedFile});await f.run(1);
 Object.assign(f.disk,{final:SHA('e'),content:SHA('f'),fileSet:stagedFile});
 await writeControl(f.home,PAIR_ID,{requestId:'staged',action:'resume'});
 const pair=await f.run(2);assert.deepEqual([pair.state,pair.pauseReason],['paused','content_changed']);
});

test('an answer that changes files pauses the pair',async t=>{
 const f=await finalRelay(t,reviewFix(),[done(1,['X1']),asked(2),answered(3)]),{resumeDispatch}=f.ports;
 f.ports.resumeDispatch=async(id,brief)=>{const out=await resumeDispatch(id,brief);if(id==='impl-1')f.disk.content=SHA('f');return out;};
 const pair=await f.run(1);assert.deepEqual([pair.state,pair.pauseReason],['paused','content_changed']);
});

for(const step of ['receive','validate','observe','record','resolve','prepare','hand'])test(`a review relay that dies before ${step} continues without repeating work`,async t=>{
 const f=await finalRelay(t,reviewFix(),[done(1,['X1']),asked(2),answered(3),reviewed(4,'fail'),done(5,['X1']),reviewed(6,'pass',{resolved:['X1']})]);let hits=0;
 await assert.rejects(f.run(1,{beforeStep:async name=>{if(name===step&&++hits===2)throw Error('crash');}}),/crash/);
 const pair=await f.run(2);
 assert.deepEqual([pair.state,pair.rounds.length,pair.requests.length],['passed',4,1]);
 assert.equal(f.calls.filter(([name])=>name==='resume').length,5);
});
```

  `tests/node/pair-store.test.mjs`에는 다음을 더한다.

```js
test('staging fields are empty only until they are known',()=>{
 const value={fromFingerprint:SHA('d'),toFingerprint:null,contentFingerprint:SHA('c'),fileSetChanged:true,confirmCheckId:null};
 for(const good of [null,value,{...value,toFingerprint:SHA('e')},{...value,toFingerprint:SHA('e'),confirmCheckId:'check'}])assert.ok(store.validatePairRecord(pairRecord({staging:good})));
 for(const bad of [{...value,fromFingerprint:null},{...value,contentFingerprint:null},{...value,confirmCheckId:'check'},{...value,extra:1}])
  assert.throws(()=>store.validatePairRecord(pairRecord({staging:bad})),{code:'record_corrupt'});
});
```

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs`. 예상: `fixRoundsUsed` export가 없어 `pair-relay`가 실패하고, `staging`의 null 테스트가 `record_corrupt`로 실패한다.

- [x] **4단계: 판정 구현.** plan 1의 `task-fix` 분기는 결과를 유지하면서 `missingChecks`를 함께 쓴다. `kind_unsupported`는 `draft-questions`와 `review-observation`에만 남긴다.

```ts
const roleOf=(pair:PairRecord,part:string)=>pair.members.find(member=>member.part===part)?.role;
const isStaged=(pair:PairRecord)=>pair.staging!==null&&pair.staging.toFingerprint!==null;
export function fixRoundsUsed(pair:PairRecord):number{
 const rounds=pair.rounds.filter(round=>round.from===roleOf(pair,'fixer')).length;
 return pair.kind==='task-fix'?Math.max(0,rounds-1):rounds;   // task-fix starts with the implementation itself
}
export function reviewTargets(pair:PairRecord):string[]{
 return [...new Set([...pair.findings.map(finding=>finding.id),...pair.rounds.filter(round=>round.from===roleOf(pair,'judge')).flatMap(round=>round.findingIds)])];
}
/** Proven checks add up only over rounds of one role at one content, and a confirmation counts its own rounds. */
function missingChecks(pair:PairRecord,role:string){
 const lastFix=pair.rounds.findLastIndex(round=>round.from===roleOf(pair,'fixer'));
 const judged=pair.rounds.slice(lastFix+1).filter(round=>round.from===role&&(!isStaged(pair)||round.officialFingerprint===pair.staging!.toFingerprint));
 const proven=new Set(judged.flatMap(round=>round.checks.filter(check=>check.verdict==='proven').map(check=>check.checkId)));
 return {ids:pair.checks.map(check=>check.id).filter(id=>!proven.has(id)),repeated:judged.length>1};
}
const ANSWER_STOPS:Record<string,string>={needs_change:'needs_change',conflict:'criteria_conflict',unanswerable:'unanswerable'};
const end=(state:'passed'|'escalated',reason:string):PairDecision=>({type:'end',state,reason});
function decideFinalFix(pair:PairRecord,message:PairMessage,stagingNeeded:boolean):PairDecision{
 const body=message.body as Record<string,any>,fixer=roleOf(pair,'fixer')!,judge=roleOf(pair,'judge')!,isReview=pair.kind==='review-fix';
 const finish=()=>stagingNeeded&&!isStaged(pair)?{type:'pause',reason:'staging'} as PairDecision:end('passed',isReview?'resolved':'verified');
 if(message.kind==='work_done')return {type:'hand',to:judge,next:'verify'};
 if(message.kind==='question')return pair.requests.length>pair.limits.maxRequests?end('escalated','request_limit_reached'):{type:'hand',to:fixer,next:'answer'};
 if(message.kind==='answer'){
  const stop=body.answers.map((answer:Record<string,any>)=>ANSWER_STOPS[answer.class]).find(Boolean);
  return stop?end('escalated',stop):{type:'hand',to:judge,next:'verify'};
 }
 if(body.result==='fail'){
  const known=new Set(pair.findings.map(finding=>finding.id));
  const outside=isReview&&message.from===judge&&body.findings.some((finding:Record<string,any>)=>!known.has(finding.id)&&['critical','high'].includes(finding.severity)&&!inAllowedPaths(pair,finding.location));
  if(outside)return end('escalated','scope_expansion');
  return fixRoundsUsed(pair)>=pair.limits.maxFixRounds?end('escalated','fix_limit_reached'):{type:'hand',to:fixer,next:'fix'};
 }
 if(isReview&&message.from===judge)return finish();
 const missing=missingChecks(pair,message.from);
 if(missing.ids.length)return missing.repeated?end('escalated','execution_failed'):{type:'remaining',to:message.from,checkIds:missing.ids};
 return finish();
}
```

  `inAllowedPaths(pair, location)`는 끝의 `:<줄>`이나 `:<줄>-<줄>`을 떼고, worktree 상대 경로가 `allowedPaths` 안인지 `pathsOverlap`으로 확인한다. 절대 경로와 `..`가 든 경로는 범위 밖이다.

  `messageProblems`에 더하는 규칙:

| 대상 | 규칙 |
|---|---|
| `kind` | `review-fix`의 `judge`가 `verify` 차례면 `verdict`와 `question`을 받는다. `next: 'answer'`면 `answer`만 받는다. 확인 차례의 Tester는 `verdict`만 보낸다. |
| ②③의 첫 `work_done` | `pair.findings`의 모든 ID가 `fixedFindingIds`에 있다. 이후에는 마지막 판정 회차의 `findingIds`가 모두 있다. |
| Reviewer의 `verdict` | `checks`는 비어 있다. `resolvedFindingIds`는 `reviewTargets`의 ID만 담는다. 짝의 기준이 모두 한 번씩 있다. |
| Reviewer의 `pass` | 모든 대상이 `resolvedFindingIds`에 있고, 새 finding은 `medium`이나 `low`뿐이다. 모든 기준이 `proven`이다. |
| Reviewer의 `fail` | 해결되지 않은 대상이나 새 `critical`·`high`가 하나 이상 있다. |
| `question` | `to`는 `arc_implementer`, 질문은 1–3개, `id`가 겹치지 않는다. |
| `answer` | `questionIds`의 모든 `id`에 하나씩 답한다. 전달 프로그램은 `openQuestionIds`의 값을 넘긴다. `class`는 spec 4.4의 값이다. `cited`와 `ambiguous`에는 `파일:줄` 근거가 하나 이상 있다. |

- [x] **5단계: 차례 처리 구현.** plan 1의 단계 순서와 저장 규칙을 그대로 쓴다.

| 단계 | ②③에서 다른 점 |
|---|---|
| `observe` | 지문은 `changes.final`, 내용은 `changes.content.final`이다. `answer` 뒤에도 내용이 같은지 확인하고 다르면 `content_changed`다. Reviewer의 `fail` 회차 `findingIds`에는 해결되지 않은 대상과 새 `critical`·`high`를 넣는다. 새 `medium`·`low`는 `deferredFindings`에 `{id, severity, location, summary, seq}`로 한 번 넣는다. 새 `work_done`이면 `staging`을 null로 되돌린다. |
| `record` | 준비된 intent 하나를 닫는다. 판정이 `remaining`이거나 메시지가 `question`이면 `cancelled`, `fail`이면 `failed`와 `unmet`, 나머지 통과는 `succeeded`와 `proven`이다. 확인 차례가 통과하면 `staging.confirmCheckId`에 intent ID를 넣는다. |
| `resolve` | `followUp.findingIds`와 이 짝의 검사가 만든 `:failure` finding 중 닫히지 않은 것을 모두 해결로 기록한다. |
| `prepare` | ②의 Tester: `check`, `{kind:'final-test', finalScope:'recheck'}`, 닫히지 않은 모든 finding ID. ③의 Reviewer: `review`, 처음 지적을 만든 review의 `paths`와 같은 descriptor, 같은 finding ID. 확인 차례: `check`, `finalScope:'staged'`, `findingIds` 없음. 요청 ID의 대상은 `final`이다. |
| `hand` | Reviewer의 `verify` 차례면 먼저 `writeReviewDiff`를 부른다. 실패하면 `environment_blocked`로 멈추고 `attention.detail`에 `review_diff_failed`를 적는다. 처음 깨우는 bridge `resume` 구성원은 `resumeDispatch`, native는 `attention: {code: 'wake_member', role}`과 `attach`를 쓴다. |

  추가 규칙:
  - `rounds[].checks`는 짝의 `checks[]` ID마다 하나이며 모두 같은 공식 intent ID를 가진다.
  - `stagingNeeded`는 `allowedPaths` 안의 변경으로 `fileSetChanged(changes, untracked)`가 참이고 `unstaged`나 `untracked`가 남아 있을 때만 참이다. 이미 모두 stage돼 있으면 공식 지문이 바뀌지 않으므로 추가 확인이 없다.
  - 통과할 때 `staging`에 통과한 공식 지문과 내용 지문을 저장한다. 파일 구성이 같으면 `fileSetChanged: false`로 저장하고 끝낸다.
  - `paused/staging`에서 `staging`이 null이 아니면 최종 stage를 기다리는 상태다. `resume` 조건은 `allowedPaths` 안에 `unstaged`와 `untracked`가 없는 것이다. 아니면 `resume_condition_unmet`이다.
  - 조건이 맞으면 내용 지문을 다시 비교한다. 다르면 `content_changed`로 멈춘다. 같으면 `toFingerprint`와 범위 밖 기준을 저장하고, `seq`를 늘려 ②는 `judge`, ③은 `confirmer`에게 `verify`를 넘긴다.
  - `writeReviewDiff`의 실제 port는 폴더를 0700, 파일을 0600으로 만들고 임시 파일을 바꿔치기한다. 같은 차례를 다시 실행하면 같은 경로를 다시 쓴다.

- [x] **6단계: GREEN 확인.** `runtime-exports.json`에 새 이름을 더하고 BUILD, MANIFEST를 실행한다. 이어 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs tests/node/pair-gates.test.mjs tests/node/pair-service.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/runtime-core.test.mjs tests/node/role-routing-publish.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/mcp-tools.test.mjs
```

**필수 검사:** task Tester, 6단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 두 모듈을 직접 또는 `pair-service`, `role-routing`, installer를 통해 쓰는 테스트다. plan 1의 `task-fix` 테스트가 그대로 통과해야 한다.
**고정한 테스트와 생성물:** `runtime-exports.json`, `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred)
**보류 조건:** plan 1의 `task-fix` 기대 값을 바꿔야 통과함, 종료 테스트에서 같은 요청이 두 번 기록됨
**Commit:** `feat(runtime): 최종 검증과 review 수정 짝의 차례 처리 추가`

---

## P2-T5: plan 없는 작업의 `pair-only` 기록

**목표와 범위:** cooperative 상태 없이 짝 기록과 내용 지문만으로 ①과 ③을 진행한다. ③에서는 Implementer → Tester → Reviewer 순서를 넣는다. Standalone host는 plan 3에 남긴다.

**Files:**
- 변경: `src/runtime/pair-relay.mts`(`decideFinalFix`, 차례 처리의 `observe`·`record`·`resolve`·`prepare`, 실제 port)
- 테스트: `tests/node/pair-relay.test.mjs`, `MANIFEST.sha256`

**Parallel:**
- Batch: B5
- After: P2-T1, P2-T4
- Paths: `src/runtime/pair-relay.mts`, `tests/node/pair-relay.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: P2-T4가 만든 `decideFinalFix`와 단계 처리를 고친다.

**Interfaces:**
- Consumes: `readContentFingerprint({root, paths})`, P2-T4의 판정과 단계
- Produces:

```ts
// RelayPorts에 추가. pair-only에서만 부른다.
content(paths:string[]):Promise<string>;
// pair-only의 rounds[].checks[].intentId는 'pair:<pairId>:<seq>:<checkId>', officialFingerprint는 null
```

**Spec과 AC:** 4.6 ③의 plan 없는 작업, 4.8의 기록 방식, J35. AC3의 ③, AC4와 AC7의 `pair-only`

- [x] **1단계: 실패하는 테스트.** `tests/node/pair-relay.test.mjs`에 더한다.

```js
const chainFix=(over={})=>finalFix({kind:'review-fix',taskId:'T1',recordMode:'pair-only',findings:[{id:'X1',severity:'high'},{id:'X2',severity:'low',verifyVia:'direct'}],
 members:[member(I),member(T,{part:'chain',start:'on-demand',dispatchId:null,prepare:{role:T,taskId:'T1',mode:'task'}}),member(R,{start:'resume',dispatchId:'rev-1'})],...over});
async function recordlessRelay(t,record,replies,disk={content:SHA('c')}){
 const refuse=async()=>{throw Error('unexpected cooperative or file set call');};
 const f=await relay(t,{replies,over:{cooperative:refuse,fileSet:refuse,content:async paths=>{assert.deepEqual(paths,['src/']);return disk.content;},writeReviewDiff:async({seq})=>'/diff/'+seq}},record);
 f.leases.set('rev-1',{...f.leases.get('impl-1'),dispatchId:'rev-1'});
 return {...f,disk};
}

test('work without a plan goes through its Tester unless every finding is direct',()=>{
 const to=fixed=>decidePairTurn({pair:chainFix({rounds:[round(1,I)]}),message:{...done(1,fixed),from:I}}).to;
 assert.equal(to(['X1','X2']),T);assert.equal(to(['X2']),R);assert.equal(to([]),T);assert.equal(to(['X2','F1']),T);
 const tested=(...verdicts)=>chainFix({rounds:[round(1,I),round(2,T,checks(...verdicts))]});
 assert.deepEqual(decidePairTurn({pair:tested('proven','proven'),message:{...judged(2,'pass'),from:T}}),{type:'hand',to:R,next:'verify'});
 assert.deepEqual(decidePairTurn({pair:tested('proven','cancelled'),message:{...judged(2,'pass'),from:T}}),{type:'remaining',to:T,checkIds:['K2']});
 assert.deepEqual(decidePairTurn({pair:tested('unmet','proven'),message:{...judged(2,'fail'),from:T}}),{type:'hand',to:I,next:'fix'});
});

test('Tester and Reviewer failures share one fix limit',()=>{
 const rounds=[round(1,I),round(2,T,checks('unmet','proven')),round(3,I),round(4,T,checks('proven','proven')),{...round(5,R),findingIds:['X1']},round(6,I),round(7,T,checks('unmet','proven'))];
 assert.deepEqual(decidePairTurn({pair:chainFix({rounds}),message:{...judged(7,'fail'),from:T}}),ended('escalated','fix_limit_reached'));
});

test('a pair without cooperative records finishes on content alone',async t=>{
 const f=await recordlessRelay(t,chainFix(),[done(1,['X1','X2']),judged(2,'fail'),done(3,['F1']),judged(4,'pass'),reviewed(5,'pass',{resolved:['X1','X2']})]),pair=await f.run(1);
 assert.deepEqual([pair.state,pair.endReason,pair.staging,pair.rounds.length],['passed','resolved',null,5]);
 assert.ok(pair.rounds.every(entry=>entry.officialFingerprint===null&&entry.contentFingerprint===SHA('c')));
 assert.equal(pair.rounds[1].checks[0].intentId,`pair:${PAIR_ID}:2:K1`);
 assert.deepEqual(f.calls.filter(([name])=>['run','resume'].includes(name)),[['run','test-1'],['resume','impl-1'],['resume','test-1'],['resume','rev-1']]);
});

test('a task pair without a plan keeps the same turns and voids a changed check',async t=>{
 const first={kind:'task-fix',recordMode:'pair-only'},ok=await recordlessRelay(t,first,[done(1),judged(2,'pass')]);
 assert.deepEqual([(await ok.run(1)).endReason],['verified']);
 const changed=await recordlessRelay(t,first,[done(1),judged(2,'pass')]),{runDispatch}=changed.ports;
 changed.ports.runDispatch=async(id,brief)=>{const out=await runDispatch(id,brief);changed.disk.content=SHA('f');return out;};
 const pair=await changed.run(1);assert.deepEqual([pair.state,pair.pauseReason],['paused','content_changed']);
});

for(const step of ['observe','record','resolve','prepare','hand'])test(`a recordless relay that dies before ${step} continues once`,async t=>{
 const f=await recordlessRelay(t,chainFix(),[done(1,['X1','X2']),judged(2,'fail'),done(3,['F1']),judged(4,'pass'),reviewed(5,'pass',{resolved:['X1','X2']})]);let hits=0;
 await assert.rejects(f.run(1,{beforeStep:async name=>{if(name===step&&++hits===2)throw Error('crash');}}),/crash/);
 const pair=await f.run(2);assert.deepEqual([pair.state,pair.rounds.length],['passed',5]);
 assert.equal(f.calls.filter(([name])=>name==='resume').length,3);
});
```

- [x] **2단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-relay.test.mjs`. 예상: Tester를 건너뛰고, `cooperative`를 불러 `unexpected cooperative or file set call`로 실패한다.

- [x] **3단계: 구현.**
  - `decideFinalFix`의 `work_done`: `chain`이 있고, `fixedFindingIds`가 비었거나 `verifyVia: 'direct'`가 아닌 ID가 하나라도 있으면 `chain`에게 넘긴다. 나머지는 `judge`에게 넘긴다. Tester가 새로 찾은 ID는 `pair.findings`에 없으므로 `direct`가 아니다.
  - 남은 검사가 없는 통과를 `chain`이 보냈으면 `judge`에게 `verify`를 넘긴다.
  - `recordMode: 'pair-only'`에서는 `record`, `resolve`, `prepare`의 cooperative 호출을 하지 않는다. 단계 이름의 저장과 `on-demand` 구성원의 준비는 그대로 한다.
  - 내용 지문은 `content(allowedPaths)`로 읽는다. 검사 전후 비교, 범위 밖 변경, HEAD 확인은 `cooperative`와 같다.
  - 실행하지 않은 검사는 `rounds[].checks`에 `cancelled`로 남긴다.
  - `pair-only`에서는 `stagingNeeded`가 언제나 거짓이고 `fileSet`을 부르지 않는다. S28의 먼저 stage해야 하는 경우는 그대로 멈춘다.

- [x] **4단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs tests/node/pair-service.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/runtime-ts-contract.test.mjs
```

**필수 검사:** task Tester, 4단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** `pair-relay.mjs`를 직접 또는 `pair-service`를 통해 쓰는 테스트와 export 목록이다.
**고정한 테스트와 생성물:** `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred). 새 export가 없어 `runtime-exports.json`은 바뀌지 않는다.
**보류 조건:** P2-T4의 `cooperative` 테스트 기대 값을 바꿔야 통과함
**Commit:** `feat(runtime): plan 없는 작업의 짝 기록과 연결 순서 추가`

---

## P2-T6: 여는 조건과 차례·수락 정보

**목표와 범위:** `pair-open`이 ②③과 plan 없는 ①③을 열게 하고, `pair_wait`와 `pair-status`가 최종 단계의 정보를 돌려주게 한다.

**Files:**
- 변경: `src/runtime/pair-service.mts`(`pairInputProblems`, `openPair`, `sendPairMessage`, `waitPairTurn`, `pairStatus`, `controlPair`의 `attach`), `src/mcp/tools.mts`(`arc_pair_open`의 `kind`·`findings`·`allowedPaths` 입력 안내), `src/runtime/pair-relay.mts`(받는 역할과 차례의 입력 메시지를 고르는 함수의 export, 이전 멈춤에 쓴 `resume`), `src/runtime/git-evidence.mts`(`readReviewDiff`의 Git 인자)
- 테스트: `tests/node/pair-service.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/mcp-tools.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/runtime-git-evidence.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `tests/node/fixtures/instruction-contracts.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B6
- After: P2-T3, P2-T4, P2-T5
- Paths: `src/runtime/pair-service.mts`, `src/runtime/pair-relay.mts`, `src/runtime/git-evidence.mts`, `src/mcp/tools.mts`, `tests/node/pair-service.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/runtime-git-evidence.test.mjs`, `tests/node/mcp-tools.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `tests/node/fixtures/instruction-contracts.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: 전달 프로그램이 처리하지 못하는 짝을 먼저 열면 `kind_unsupported` 예외로 끝난다.

**Interfaces:**
- Consumes: `fixRoundsUsed`, `reviewTargets`, `reviewDiffPath`, `openQuestionIds`, `readContentFingerprint`, `isFinalTesterLease`
- Produces:
  - `your_turn.remaining`: `{fixRounds: number, requests: number}`
  - `your_turn.diffPath`: Reviewer의 `verify` 차례에만 경로, 나머지는 null
  - `acceptance.deferredFindingIds`, `acceptance.stagingConfirmRequired`의 실제 값

**Spec과 AC:** 4.6의 ②③, 4.7, 4.8의 `recordMode`, 4.9의 `gateSnapshot`. AC3의 여는 조건, AC4, AC7

- [x] **1단계: 테스트 도우미.** `openFixture`에 `scenario` 옵션을 더한다. 기본값 `task-fix`의 결과는 plan 1과 같다.

| `scenario` | 만드는 상태 | `input`의 구성원 |
|---|---|---|
| `final-test-fix` | `T1`은 commit됨. 실패한 `initial` 최종 검사 `found`, 열린 finding `X1`(`origin: 'final-test'`), `followUp: {findingIds: ['X1']}`인 `FU1`, 준비된 `assign-agent` intent | Implementer `fixer/now`, Tester `judge/on-demand` |
| `review-fix` | 위와 같지만 `initial` 검사는 통과했고, `found`는 실패한 `source-review`, `X1`의 `origin`은 `final-review`. 완료된 최종 Tester lease와 그 뒤의 Reviewer lease가 있고 bridge lease에는 `sessionId`가 있음 | Implementer `fixer/now`, Reviewer `judge/resume`, Tester `confirmer/resume` |
| `plan-omitted` | cooperative 상태 없음. Implementer lease의 gate는 `{kind: 'plan-omitted'}`. 완료된 Reviewer lease | Implementer `fixer/now`, Tester `chain/on-demand`, Reviewer `judge/resume`. `kind`는 `review-fix` |

  ②③의 `input.findings`는 `[{id: 'X1', severity: 'high'}]`, `taskId`는 `FU1`이고 `plan-omitted`는 `T1`이다. `checks[]`는 `K1`, `K2`다. lease 시각은 Implementer, 최종 Tester, Reviewer, 새 Implementer 순서로 1분씩 늦다.

- [x] **2단계: 실패하는 테스트.** `tests/node/pair-service.test.mjs`에 더한다. 저장소 import에 `appendMessage`를, 도우미 import에 `AT`, `SHA`를 추가한다. 기존 `unsupported combinations never open`의 첫 경우는 `{kind:'draft-questions'}`로 바꾼다.

```js
test('final-stage and plan-free pairs open in their own shape',async t=>{
 for(const [scenario,kind,recordMode,parts] of [['final-test-fix','final-test-fix','cooperative',['fixer','judge']],['review-fix','review-fix','cooperative',['fixer','judge','confirmer']],['plan-omitted','review-fix','pair-only',['fixer','chain','judge']]]){
  const {input,context,deps,f,started}=await openFixture(t,{fixer:'claude',judge:'codex',scenario});
  const opened=await openPair({context,input},deps);
  assert.equal(opened.decision,'allow',JSON.stringify(opened.reasons));assert.equal(started.length,1);
  const pair=await readPairRecord(f.userHome,opened.pairId);
  assert.deepEqual([pair.kind,pair.recordMode,pair.turn.next,pair.members.map(entry=>entry.part)],[kind,recordMode,'fix',parts]);
  assert.equal(pair.members.find(entry=>entry.part==='confirmer')?.gateSnapshot?.state,scenario==='review-fix'?'completed':undefined);
 }
});

test('a task without a plan opens a task pair without cooperative records',async t=>{
 const {input,context,deps,f}=await openFixture(t,{fixer:'claude',judge:'codex',scenario:'plan-omitted'});
 const tester={...input.members.find(entry=>entry.part==='chain'),part:'judge'};
 const opened=await openPair({context,input:{...input,kind:'task-fix',findings:[],members:[input.members[0],tester]}},deps);
 assert.equal(opened.decision,'allow',JSON.stringify(opened.reasons));
 const pair=await readPairRecord(f.userHome,opened.pairId);assert.deepEqual([pair.recordMode,pair.turn.next],['pair-only','work']);
});

test('final-stage pairs refuse findings and members that do not match the records',async t=>{
 const without=part=>input=>({...input,members:input.members.filter(entry=>entry.part!==part)});
 const cases=[
  ['final-test-fix',input=>({...input,findings:[]}),'invalid_request'],
  ['final-test-fix',input=>({...input,findings:[{id:'other',severity:'high'}]}),'records_required'],
  ['final-test-fix',input=>({...input,findings:[{id:'X1',severity:'high',verifyVia:'direct'}]}),'invalid_request'],
  ['review-fix',without('confirmer'),'invalid_request'],
  ['review-fix',without('judge'),'invalid_request'],
  ['plan-omitted',without('chain'),'invalid_request'],
  ['plan-omitted',input=>({...input,kind:'final-test-fix',members:[input.members[0],{...input.members[1],part:'judge'}]}),'invalid_request'],
 ];
 for(const [scenario,change,expected] of cases){
  const {input,context,deps,f}=await openFixture(t,{fixer:'claude',judge:'codex',scenario});
  assert.equal(code(await openPair({context,input:change(input)},deps)),expected,scenario);
  assert.deepEqual((await listPairs(f.userHome)).pairs,[]);
 }
});

const finalRecord=(over={})=>pairRecord({kind:'review-fix',taskId:'FU1',findings:[{id:'X1',severity:'high'}],
 rounds:[{seq:1,from:'arc_implementer',to:'arc_reviewer',messageRef:`pair:${PAIR_ID}:1`,contentFingerprint:SHA('c'),officialFingerprint:SHA('d'),changedPaths:['src/a.mjs'],checks:[],findingIds:['X1'],contentUnchangedDuringCheck:null}],...over});

test('only the Reviewer turn carries a diff path and the remaining limits',async t=>{
 const userHome=await pairHome(t),judge=createPairToken(PAIR_ID),fixer=createPairToken(PAIR_ID),now=Date.parse(AT);
 const members=[member('arc_implementer',{route:'native',tokenHash:fixer.hash}),member('arc_reviewer',{route:'native',start:'resume',dispatchId:'rev-1',tokenHash:judge.hash}),member('arc_tester',{part:'confirmer',start:'resume'})];
 await createPairRecord(userHome,finalRecord({members,turn:{...pairRecord().turn,seq:2,actor:'arc_reviewer',next:'verify'}}));
 await appendMessage(userHome,{version:1,pairId:PAIR_ID,seq:1,from:'arc_implementer',to:'arc_reviewer',kind:'work_done',body:{...work,fixedFindingIds:['X1']},bodySha256:SHA('b'),source:'pair-tool',createdAt:AT});
 await writeRelayHeartbeat(userHome,PAIR_ID,{generation:1,at:now});
 const deps={now:()=>now,sleep:async()=>{},startRelay:async()=>{throw Error('unexpected start');}};
 const turn=await waitPairTurn({userHome,env:{},input:{tokens:[judge.token],waitMs:0}},deps);
 assert.deepEqual([turn.status,turn.next,turn.diffPath,turn.remaining],['your_turn','verify',`/repo/.git/arc/review/${PAIR_ID}-2.diff`,{fixRounds:2,requests:3}]);
 const first=await nativePair(t);
 assert.equal((await first.call(waitPairTurn,{tokens:[first.tokens.fixer],waitMs:0})).diffPath,null);
});

test('status reports deferred findings and a missing staged confirmation',async t=>{
 const userHome=await pairHome(t),deps={now:()=>Date.parse(AT),sleep:async()=>{},readChanges:async()=>({contentMatches:true,requiredChecksPassed:true,openFindingIds:[],outOfScopePaths:[]})};
 const staging={fromFingerprint:SHA('d'),toFingerprint:null,contentFingerprint:SHA('c'),fileSetChanged:true,confirmCheckId:null};
 await createPairRecord(userHome,finalRecord({state:'paused',pauseReason:'staging',staging,deferredFindings:[{id:'N1',severity:'medium',location:'src/a.mjs:2',summary:'s',seq:2}]}));
 const {pairs:[pair]}=await pairStatus({context:{cwd:'/repo',userHome,env:{},workflowId:'wf-1'},input:{pairIds:[PAIR_ID]}},deps);
 assert.deepEqual([pair.acceptance.deferredFindingIds,pair.acceptance.stagingConfirmRequired],[['N1'],true]);
});
```

  실제 프로세스를 쓰는 테스트를 하나 더한다. 이름은 `a final-test pair fixes, rechecks and resumes its Tester through the detached relay`다. plan 1의 `a bridge–bridge pair finishes through the detached relay`와 같은 방법으로 `scenario: 'final-test-fix'`를 열고, 가짜 CLI가 차례로 `work_done`, `fail`, `work_done`, `pass`를 답하게 한다. 다음을 확인한다.
  - `pairStatus`가 `passed/verified`다.
  - Tester lease의 gate는 `{kind:'tester', mode:'final', finalScope:'recheck'}`이고 `segment`가 1이다. 두 번째 수정 뒤에 재개되므로 `final_scope_mismatch` 예외가 실제 경로에서 확인된다.
  - cooperative 상태에 실패한 `recheck` 하나와 통과한 `recheck` 하나가 있고 `X1`과 `:failure` finding이 모두 닫혔다.
  - 전달 프로그램의 프로세스가 남지 않았다.

  앞 작업의 검증에서 나온 다음 경우의 테스트도 더한다.
  - 모든 `kind`에서 이미 있는 디렉터리를 `src`로 쓰거나 이미 있는 파일을 `src/a.mjs/`로 쓰면 `invalid_request`이고 짝 기록이 생기지 않는다. `src/`와 아직 없는 경로는 연다.
  - 구성원이 셋인 짝에서 native 구성원이 보낸 메시지의 `to`가 실제 다음 역할이다. `chain`을 거치는 수정, `chain`의 통과와 실패, `direct`만 고친 수정, 질문과 답을 포함한다.
  - 질문의 답 뒤에 Tester가 다시 확인한 경우에도 native Reviewer의 `your_turn`에 답이 들어 있다. 같은 상황의 bridge가 받는 메시지와 같다.
  - `pair-only`의 `acceptance`: Tester를 거친 통과, `direct`만 고친 통과(`requiredChecksPassed: false`), 통과 뒤 바뀐 내용(`contentMatches: false`), 무효가 되어 멈춘 회차.
  - `readReviewDiff`가 파일의 시각만 바뀐 저장소에서도 `.git/index`의 바이트를 바꾸지 않는다.
  - 통과를 확인하는 동안 남은 `resume`과 그 note가 그 뒤의 다른 멈춤에 적용되지 않는다.

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-service.test.mjs`. 예상: 새 짝이 `pair_unavailable`로 거부되고 `diffPath`가 null이라 실패한다.

- [x] **4단계: 여는 조건 구현.** plan 1의 일곱 단계 순서를 유지한다.

| `kind`, `recordMode` | 허용하는 구성 |
|---|---|
| `task-fix`, 둘 다 | `arc_implementer/fixer/now`, `arc_tester/judge/now` 또는 `on-demand` |
| `final-test-fix`, `cooperative` | `arc_implementer/fixer/now`, `arc_tester/judge/on-demand` |
| `review-fix`, `cooperative` | `arc_implementer/fixer/now`, `arc_reviewer/judge/resume`, `arc_tester/confirmer/resume` |
| `review-fix`, `pair-only` | `arc_implementer/fixer/now`, `arc_tester/chain/on-demand` 또는 `resume`, `arc_reviewer/judge/resume` |

  - `recordMode`는 Implementer lease의 gate로 정한다. `plan-omitted`면 `pair-only`, 나머지는 `cooperative`다. 활성 lease가 없는 Standalone은 계속 `record_mode_unsupported`다.
  - `findings[]`는 ②③에서 하나 이상이고 ID가 겹치지 않는다. `severity`는 네 값 중 하나다. `verifyVia`는 `pair-only`의 `review-fix`에서만 `tester`나 `direct`로 받는다.
  - `cooperative`인 ②③은 `taskId`가 `pending` 후속 작업이고, `findings[]`의 ID가 `followUp.findingIds`와 같고, 모든 finding의 `origin`이 `kind`와 맞고, 다른 닫히지 않은 최종 finding이 없어야 한다. 아니면 `records_required`와 `detail`이다.
  - ②③의 `checks[]`는 Tester가 실행할 명령이다. 후속 작업의 `requiredChecks: []`와 비교하지 않는다. `review-fix`에서도 하나 이상이어야 한다. `pair-only`에서는 등록된 검사가 없으므로 비교하지 않는다.
  - ②의 bridge Tester `prepare`는 `taskId: 'final'`, `mode: 'final'`, `finalScope: 'recheck'`여야 한다.
  - `confirmer`의 lease는 `completed`인 `mode: 'final'` Tester여야 한다. 아니면 `member_not_ready`다. 여는 순간의 `state`와 `updatedAt`을 `gateSnapshot`에 저장한다. 같은 dispatch의 이전 짝에 `gateSnapshot`이 있으면 그 값을 복사한다.
  - 첫 차례의 `next`는 `task-fix`가 `work`, 나머지는 `fix`다.

  - `allowedPaths[]`는 worktree를 찾은 뒤 확인한다. `/` 없이 쓴 항목이 디렉터리이거나 `/`로 끝낸 항목이 디렉터리가 아닌 파일이면 `invalid_request`이고 `field`는 `allowedPaths`다. symlink는 따라가지 않는다.

- [x] **5단계: 차례와 상태 구현.**
  - `sendPairMessage`의 `to`와 `waitPairTurn`의 입력 메시지는 전달 프로그램과 같은 함수로 고른다. 규칙을 두 번 쓰지 않는다. `task-fix`에서 받는 역할은 그대로다.
  - `resume`은 그것을 쓴 때의 멈춤에만 적용한다. 그 뒤에 다른 멈춤이 저장되었으면 적용하지 않고 한 번 거부로 답한다. 저장 형식을 바꿔야 하면 멈추고 보고한다.
  - `readReviewDiff`의 `git diff`에 `-c diff.autoRefreshIndex=false`를 더하고 `instruction-contracts.json`의 `git-evidence.mjs` hash 두 개를 갱신한다.
  - `sendPairMessage`는 `next: 'answer'` 차례에서 `openQuestionIds`의 값을 `messageProblems`에 넘긴다.
  - `waitPairTurn`: `remaining`은 `maxFixRounds - fixRoundsUsed(pair)`와 `maxRequests - requests.length`이며 0보다 작지 않다. `findings`는 첫 수정에서 `pair.findings`, 이후에는 직전 판정의 finding이다.
  - `pairStatus`의 `acceptance`: ②③의 `contentMatches`는 현재 `content.final`과 마지막 통과의 내용 지문을 비교한다. `openFindingIds`는 후속 작업의 finding과 이 짝이 만든 `:failure` 중 닫히지 않은 것이다. `requiredChecksPassed`는 마지막 수정 뒤 Tester 회차의 모든 `checks[]`가 `proven`인지 보며, plan 작업의 ③은 Reviewer가 통과했는지 본다. `pair-only`는 네 값을 `rounds[]`와 `readContentFingerprint`로 계산한다. `requiredChecksPassed`는 Tester 회차만 읽고, 마지막 수정 뒤 현재 내용에서 모든 검사가 `proven`일 때만 참이다. Reviewer가 통과했는지는 `state: passed`로 보며, 멈춘 짝의 회차만으로 통과를 추정하지 않는다. 이때 `openFindingIds`는 마지막 판정이 통과가 아니면 그 회차의 `findingIds`다.
  - `stagingConfirmRequired`는 `staging.fileSetChanged`가 참이고 `confirmCheckId`가 null일 때 참이다.
  - `attach`는 `attention.code`가 `wake_member`인 `resume` 구성원도 받는다.
  - `tools.mts`의 `arc_pair_open` 안내에서 `kind`의 값을 `task-fix`, `final-test-fix`, `review-fix`로 적고 `findings`의 필수 조건을 적는다. 도구 수와 이름은 그대로다.

- [x] **6단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-service.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs tests/node/pair-gates.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-build.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/mcp-server-process.test.mjs tests/node/mcp-env.test.mjs tests/node/mcp-management.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-api.test.mjs tests/node/ui-skills.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/manifest.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/instruction-layout.test.mjs tests/node/runtime-assets.test.mjs
```

`git-evidence.mjs`를 쓰는 `runtime-acceptance`, `runtime-cooperative`, `runtime-git.integration`은 task Tester가 추가로 실행한다.

**필수 검사:** task Tester, 6단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** `pair-*`는 공용 도우미나 바뀐 함수를 쓴다. `mcp-*`, `runtime-cli`, `runtime-api`, `ui-skills`는 `tools.mjs`나 `command.mjs`를 통해 짝 명령을 불러온다.
**고정한 테스트와 생성물:** `mcp-tools.test.mjs`의 입력 안내, `runtime-exports.json`, `instruction-contracts.json`, `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred)
**보류 조건:** `task-fix`와 `cooperative`의 기존 여는 조건을 바꿔야 통과함
**Commit:** `feat(runtime): 최종 단계와 plan 없는 작업의 짝을 여는 조건 추가`

---

## P2-T7: ②③의 공용 문서와 운영 문서

**목표와 범위:** ②③, 한 번 staging, `staged` 검사, plan 없는 작업의 짝을 문서에 적는다. ④⑤⑥과 Standalone은 약속하지 않는다. 기존 규칙 문장은 지우지 않고 짝의 예외를 뒤에 더한다.

**Files:**
- 변경: `shared/skill/references/pair-collaboration-common.md`, `{claude,codex}/skill/references/pair-collaboration.md`, `shared/skill/references/verification-common.md:17,57,98,116,138,161,167,173,182,192`, `shared/skill/references/handoff-common.md:186`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- 변경 없음: `verification-common.md:70`(⑥은 plan 3), `cooperative-cli.md`(기존 입력이 그대로), `coordination-common.md`와 `limits-common.md`(plan 1의 문장이 모든 수정 짝에 맞음)
- 테스트: `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/fixtures/rule-pins.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B7
- After: P2-T6
- Paths: `shared/skill/references/pair-collaboration-common.md`, `shared/skill/references/verification-common.md`, `shared/skill/references/handoff-common.md`, `claude/skill/references/pair-collaboration.md`, `codex/skill/references/pair-collaboration.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/fixtures/rule-pins.json`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: 문서의 명령과 메시지 예시를 P2-T6의 `pairInputProblems`와 P2-T4의 `messageProblems`로 검사한다.

**Interfaces:**
- Consumes: `pairInputProblems`, `messageProblems`, plan 1의 네 anchor
- Produces: anchor `#pair-final-stage`, `#pair-without-plan`

**Spec과 AC:** 4.6의 ②③, 4.8, 4.9, 5.3. AC11의 문서 부분

- [x] **1단계: 실패하는 테스트.** `tests/node/cooperative-cli-examples.test.mjs`의 plan 1 테스트에서 마지막 반복문의 목록을 `['draft-questions', 'review-observation']`으로 줄이고, 다음 테스트를 더한다.

```js
test('final-stage pair documentation matches the runtime', async () => {
  const {pairInputProblems} = await import('../../lib/runtime/pair-service.mjs');
  const {messageProblems} = await import('../../lib/runtime/pair-relay.mjs');
  const {member, pairRecord} = await import('./pair-fixtures.mjs');
  const read = name => readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const text = read('pair-collaboration-common.md'), verification = read('verification-common.md');
  for (const anchor of ['pair-final-stage', 'pair-without-plan']) assert.ok(text.includes(`<a id="${anchor}"></a>`), anchor);
  const opens = [...text.matchAll(/<!-- pair-example: pair-open -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json));
  assert.deepEqual([...new Set(opens.map(input => input.kind))].sort(), ['final-test-fix', 'review-fix', 'task-fix']);
  for (const input of opens) assert.deepEqual(pairInputProblems('pair-open', input), [], input.kind);
  const messages = [...text.matchAll(/<!-- pair-message-example -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json));
  assert.deepEqual(messages.map(message => message.kind).sort(), ['answer', 'question', 'verdict']);
  const members = [member('arc_implementer'), member('arc_reviewer', {start: 'resume', dispatchId: 'rev-1'}), member('arc_tester', {part: 'confirmer', start: 'resume'})];
  const requests = [{id: 'Q1', from: 'arc_reviewer', to: 'arc_implementer', questionRef: 'pair:q', answerRef: null, command: null, exitCode: null, contentFingerprint: null, evidencePath: null, limits: null}];
  for (const {kind, seq, body} of messages) {
    const answering = kind === 'answer', actor = answering ? 'arc_implementer' : 'arc_reviewer';
    const pair = pairRecord({kind: 'review-fix', findings: [{id: 'X1', severity: 'high'}], members, requests: answering ? requests : [], turn: {...pairRecord().turn, seq, actor, next: answering ? 'answer' : 'verify'}});
    assert.deepEqual(messageProblems({pair, role: actor, seq, kind, body}), [], kind);
  }
  assert.ok(verification.includes('`descriptor: {kind: "final-test", finalScope: "staged"}`'));
  assert.ok(!text.includes('This release opens pairs only for one plan task'));
});
```

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/cooperative-cli-examples.test.mjs`. 예상: `pair-final-stage` anchor가 없어 실패한다.

- [x] **3단계: 짝 문서.** 영어로 쓴다. `Pair roles` 다음에 두 절을 더한다.

| 절 | 내용 |
|---|---|
| `Final-stage pairs` | ②③의 여는 조건과 구성원 표, 예시 두 개, 수정 3번과 질문 3번, 새 지적의 처리, `diffPath`, 통과 뒤 staging 순서, `staged` 확인 차례에서 Tester가 `checks[]`를 모두 실행하고 finding을 새로 넓히지 않는 규칙, `wake_member`의 처리 |
| `Pairs without a plan` | `pair-only`의 뜻, Implementer → Tester → Reviewer 순서, `verifyVia: "direct"`, runtime의 수락 차단이 없다는 한계, Orchestrator의 읽기 전용 확인 |

  메시지 절에는 `question`, `answer`, Reviewer `verdict`의 예시를 `<!-- pair-message-example -->` 뒤에 하나씩 둔다.

  반드시 그대로 넣을 문장:

  > After the last pass, the pair ends at once when only the content of existing files changed. When a file was added, deleted or renamed only in case, or its mode changed, the pair pauses with `staging`: Orchestrator stages the reported paths once and resumes, and the final Tester confirms the staged state once. Reviewer does not review it again.

  > A Reviewer's new `critical` or `high` finding inside the allowed paths continues in the pair. New `medium` and `low` findings go to `deferredFindingIds`; ask the user about them before final acceptance.

  `Pair roles`에서 추가 테스트의 이름을 최종 보고에 적으라는 문장 뒤에 더한다. bridge 역할에는 짝이 끝난 뒤의 차례가 없다.

  > A bridge Tester names them in the final answer of the same turn, outside the message block.

  plan 1의 두 문장은 다음으로 바꾼다.

  > A passed pair is not acceptance. Before acceptance, check in `arc_pair_status` that `contentMatches` and `requiredChecksPassed` are true, that `openFindingIds` and `outOfScopePaths` are empty, that `stagingConfirmRequired` is false and that the user decided every finding in `deferredFindingIds`, then read the diff.

  > This release opens pairs for a task's Implementer and task Tester, for final-mode Tester corrections and for Reviewer corrections, all under mixed routing. Handle planning questions, observation requests and standalone mode through Orchestrator as before.

  두 절에는 다음도 적는다. 앞 작업의 검증에서 나온 조건이다.
  - `allowedPaths`의 디렉터리는 `/`로 끝낸다. `out_of_scope_change`로 멈춘 짝은 새 파일이 맡긴 범위 안의 것인지 먼저 확인하고, 범위 안의 디렉터리를 잘못 적은 것이면 재개하지 말고 취소한 뒤 바른 경로로 다시 연다.
  - 최종 단계의 마지막 통과부터 commit까지 scope, 승인, 문서 개정, target version을 바꾸는 기록을 하지 않는다. 후속 작업은 한 번에 하나만 등록한다.
  - `pair-only`에서 `direct`만 고친 통과는 `requiredChecksPassed`가 거짓이다. Orchestrator는 Reviewer의 통과, `contentMatches`, 읽기 전용 Git 확인으로 수락을 판단한다.
  - 통과와 겹친 `cancel`이나 `pause`는 `relay_busy` 뒤 `pair_closed`가 될 수 있다. 이때는 `pair-status`의 결과를 따른다.

- [x] **4단계: 검증 문서와 handoff 문서.** 해당 문단의 끝에 더한다. 기존 문장은 바꾸지 않는다.

| 위치 | 더할 문장 |
|---|---|
| `verification-common.md:17` | `In a supported [final-stage pair](pair-collaboration-common.md#pair-final-stage), the correction stays unstaged through its rechecks, and the pair's fresh final-mode Tester is reused for every recheck of that pair; a recheck brief then lists the changed paths instead of staged paths.` |
| `:57` | `When a recheck in a pair runs before staging, use git diff --name-only <approved base> plus the untracked files from git status --porcelain instead.` (두 Git 명령은 문서에서 backtick으로 감싼다) |
| `:98` | `In a review pair, the relay may resume the completed final Tester only to confirm a changed file set after staging; this is not a Tester reassignment and replaces no Reviewer recheck.` |
| `:116` | `In a review pair, the relay writes the diff for each Reviewer turn to <git-common-dir>/arc/review/<pairId>-<seq>.diff, including the content of new untracked files, and the turn supplies it as diffPath.` (경로와 필드는 backtick) |
| `:138` | `A review pair runs this order itself: every fix goes through its Tester unless each fixed finding was opened with verifyVia: "direct".` (값은 backtick) |
| `:161` | `In a final-stage pair, stage before a check only for these cases; stage everything else once after the last pass.` |
| `:167` | ``A `staged` check, `descriptor: {kind: "final-test", finalScope: "staged"}` without `findingIds`, confirms a follow-up correction after staging changed its file set. It is allowed after the final review has begun and needs every final finding closed, exactly one pending follow-up task and every other task accepted or committed. A failed staged check reopens that task's findings for the role that found them.`` |
| `:173` | `Exception: when the correction was checked before staging, resolve and recheck at the unstaged fingerprint, stage once after the last pass, record a staged check when the file set changed, and then accept.` |
| `:182` | `For a follow-up task staged after its last pass, acceptance records stagingConnection only when HEAD and the content fingerprint are unchanged and a changed file set has a passing staged check.` (필드는 backtick) |
| `:192` | `With a stagingConnection, status accepts the review that passed at its fromFingerprint in the same way. Between staging and that commit, status may hold with cooperative.verification-stale; acceptance and commit preparation do not depend on it.` (필드와 코드는 backtick) |
| `handoff-common.md:186` | `In a final-stage pair, the relay also prepares and records the final recheck, the review and the staged check; Orchestrator registers the findings and the follow-up task before opening the pair.` |

- [x] **5단계: 연결 문서와 운영 문서.** Claude 연결 문서에는 `wake_member`를 받으면 `SendMessage`로 깨우고 `attach`한다고 적는다. Codex 연결 문서에는 `followup_task`로 깨운다고 적는다. 한국어와 영어 운영 문서에는 ②③의 사용 흐름, `paused/staging`에서 할 일, `deferredFindingIds`의 처리, plan 없는 작업의 한계를 같은 내용으로 더한다.

- [x] **6단계: GREEN 확인.** PINS를 실행한다. 기존 문장을 지우지 않았으므로 바뀐 pin이 없어야 한다. 짝 문서의 두 문장을 고정한 pin이 있으면 `node tests/node/fixtures/rule-pins.mjs set <id> <text>`로 갱신한다. MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs tests/node/rule-pins.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/test-scope-contract.test.mjs tests/node/domain-guides.test.mjs tests/node/anchor-flip.test.mjs tests/node/grok-install.test.mjs
```

**필수 검사:** task Tester, 6단계의 테스트, PINS, MANIFEST-CHECK, PYTHON
**관련 테스트와 이유:** 공용 문서의 언어, 배치, 링크, 규칙 문구와 예시를 확인한다. PYTHON의 계약 테스트는 공용 문서를 자료로 읽는다.
**고정한 테스트와 생성물:** `rule-pins.json`의 `RP-416`, `RP-580`, `RP-1006`, `RP-1017`, `RP-1127`, `RP-1128`은 원문이 남아 바뀌지 않는다. `MANIFEST.sha256`(in-task), `installed-layout-golden.json`, `rendering-baseline.json`(deferred)
**보류 조건:** 위 여섯 pin의 원문을 바꿔야 통과함
**Commit:** `docs(skill): 최종 검증과 review 수정 짝 절차 추가`

---

## P2-T8: Reviewer의 도구와 정책 문구

**목표와 범위:** Reviewer에게 두 메시지 도구와 짝 조각을 주고, 최종 단계의 수정도 짝으로 한다는 규칙을 넣는다. native 최종 Tester에게 staging 뒤 확인 차례의 표시를 주고, P2-T6·P2-T7의 검증에서 남은 작은 문제를 고친다. 관찰 요청 문장과 Scouter·Architect·Planner는 plan 3에 남긴다.

**Files:**
- 변경: `lib/policy/role-policy.json`(plan 1이 더한 `For a supported combination, run the same task's Implementer and Tester corrections` 문장의 뒤), `lib/prompts/agent-fragments.json:102`(`reviewer.final-plan-findings`)와 Reviewer 대상 둘, `lib/prompts/render.mjs`(`EXPECTED`의 Claude·Codex Reviewer), `{claude,codex}/agents/arc-reviewer.md`, 네 플랫폼의 `skill/SKILL.md`(plan 1이 더한 짝 문장의 뒤)
- 변경(profile 해석기): `lib/models/profiles.mjs`(`tools`, `olderTools`), `claude/skill/scripts/model_config.py`(`ROLE_TOOLS`)
- 변경(확인 차례의 표시와 문서): `src/runtime/pair-service.mts`, `src/runtime/pair-relay.mts`, `shared/skill/references/pair-collaboration-common.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- 생성: 네 플랫폼의 `agents/*.md`와 `skill/references/{coordination,planning,handoff,handoff-prep,commit,verification}.md`의 정책 블록
- 변경 없음: `role.reviewer-independent`와 `review.*`의 원문(금지와 순서가 그대로), Claude Reviewer의 `Request runtime checks from Orchestrator`(⑥은 plan 3)
- 테스트: `tests/node/agent-fragments.test.mjs`, `tests/node/role-policy.test.mjs`, `tests/node/fixtures/instruction-contracts.json`(`role-policy.json` 두 항목), `tests/node/fixtures/rule-pins.json`, `tests/test_claude_payload.py`, `tests/test_arc_policy.py`(정책 문장을 고정한 곳이 바뀔 때만), `tests/node/models.test.mjs`, `tests/node/preset.test.mjs`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/pair-service.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B8
- After: P2-T6, P2-T7
- Paths: `lib/policy/role-policy.json`, `lib/prompts/`, `claude/agents/`, `codex/agents/`, `gemini/agents/`, `grok/agents/`, 네 플랫폼의 `skill/SKILL.md`와 정책 블록이 있는 여섯 참조 문서, `tests/node/agent-fragments.test.mjs`, `tests/node/role-policy.test.mjs`, `tests/node/fixtures/instruction-contracts.json`, `tests/node/fixtures/rule-pins.json`, `tests/test_claude_payload.py`, `tests/test_arc_policy.py`, `lib/models/profiles.mjs`, `claude/skill/scripts/model_config.py`, `tests/node/models.test.mjs`, `tests/node/preset.test.mjs`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `src/runtime/pair-service.mts`, `src/runtime/pair-relay.mts`, `shared/skill/references/pair-collaboration-common.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `tests/node/pair-service.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: `rule-pins`, `composite-instructions`, `instruction-layout`이 P2-T7의 문서와 이 작업의 문구를 함께 읽는다. 문구는 P2-T6이 여는 짝만 약속해야 한다.

**Interfaces:**
- Consumes: plan 1의 조각 `common.pair-collaboration`, 도구 `mcp__arc-pair__pair_send`, `mcp__arc-pair__pair_wait`
- Produces: Reviewer까지 넓힌 조각 대상, `your_turn.finalScope`

**Spec과 AC:** 4.11, 4.14, 5.3, J46. AC11

- [x] **1단계: 실패하는 테스트.** plan 1의 `the pair fragment reaches only the roles that can join a pair`에서 기대 목록을 다음으로 바꾼다.

```js
  assert.deepEqual(targets, ['claude/agents/arc-implementer.md', 'claude/agents/arc-reviewer.md', 'claude/agents/arc-tester.md', 'codex/agents/arc-implementer.md', 'codex/agents/arc-reviewer.md', 'codex/agents/arc-tester.md']);
```

  같은 파일에 다음 테스트를 더한다.

```js
test('a Reviewer in a pair reads the supplied diff and stays read-only', async () => {
  const registry = JSON.parse(await readFile(new URL('lib/prompts/agent-fragments.json', root), 'utf8'));
  const {text} = registry.fragments.find(fragment => fragment.id === 'reviewer.final-plan-findings');
  assert.match(text, /In an assigned pair, read the diff at the turn's `diffPath`/);
  assert.match(text, /Remain read-only/);
});
```

  `tests/test_claude_payload.py`의 `EXPECTED`에서 Reviewer 도구 목록 끝에 두 도구를 더한다. `models.test.mjs`의 짝 역할과 `preset.test.mjs`의 이전 설치 테스트에 Reviewer를 더한다. bridge 테스트에서는 Reviewer의 profile 목록에 두 도구가 있고 실행 목록에는 없음을 확인한다.

  앞 작업의 검증에서 나온 다음 테스트도 더한다.
  - `your_turn.finalScope`: `final-test-fix`의 재검증은 `recheck`, staging 뒤의 확인은 `staged`, `review-fix`의 `confirmer`도 `staged`다. 확인이 실패한 뒤 새 내용을 검증하는 차례의 값은 같은 상황의 bridge brief와 같다. `task-fix`, plan 없는 짝, Reviewer와 Implementer의 차례는 null이다.
  - 완료된 bridge Reviewer와 bridge `confirmer`를 `resume`으로 다시 쓰는 짝을 실제 전달 프로그램으로 끝까지 진행한다. `openFixture`의 재개용 lease가 역할마다 올바른 `profileHash`를 갖게 고친다.

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/agent-fragments.test.mjs tests/node/models.test.mjs tests/node/preset.test.mjs`와 PYTHON을 실행한다. 예상: 조각 대상, Reviewer 문장, Claude 도구 목록 테스트가 실패한다.

- [x] **2-1단계: 확인 차례의 표시.** `waitPairTurn`의 `your_turn`에 `finalScope`를 더한다. 값은 전달 프로그램이 bridge brief에 넣는 값과 같은 함수로 정한다. 저장 형식은 바꾸지 않는다. 짝 문서에서 `your_turn`에 표시가 없다고 한 설명을 새 필드의 설명으로 바꾸고, `pair_wait` 상태 표의 필드 목록에 더한다. 그 차례에 받은 검사를 모두 실행하고, 이미 통과한 내용에 요구사항이나 관련 없는 지적을 더하지 않는다는 규칙은 그대로다. 다음 설명도 고친다.
  - 운영 문서(한국어·영어)의 수락 설명에서 "필수 검사가 모두 통과"가 review 수정 짝에는 그대로 맞지 않음을 해당 항목으로 연결한다.
  - `out_of_scope_change` 행: 이미 성공한 배정을 닫을 수 없으면 새 짝을 열 수 없으며, 이때는 짝 없이 Orchestrator가 전달하는 기존 방식으로 이어 간다.
  - 통과 뒤 `pauseReason`: 이미 `content_changed`가 된 짝은 되돌린 파일이 아직 stage되지 않았어도 `content_changed`에 남는다.

- [x] **3단계: 문구.** 기존 문장 뒤에 더한다.
  - `role-policy.json`: `Run final-mode Tester corrections and Reviewer corrections the same way.`
  - `reviewer.final-plan-findings` 끝: ``In an assigned pair, read the diff at the turn's `diffPath`, answer for every assigned finding, and ask the Implementer only about the change under review; return scope or approval questions with `escalate`.``
  - 네 플랫폼의 `SKILL.md`: `Open a pair the same way for a final follow-up task and for a Reviewer correction on work without a plan.`
  - `claude/agents/arc-reviewer.md`의 `tools` 끝에 두 도구를 더한다. 두 플랫폼의 Reviewer에 `common.pair-collaboration`을 넣는다. 위치는 plan 1의 Implementer와 같다.

- [x] **3-1단계: profile 해석기.** 두 해석기의 Reviewer 목록 끝에 두 도구를 더한다. `lib/models/profiles.mjs`는 두 도구가 없는 이전 Reviewer 목록도 받는다. 목록이 정확히 같아야 한다는 확인은 그대로 둔다.

- [x] **4단계: 목록과 생성.** `render.mjs`의 `EXPECTED`에서 두 Reviewer 대상에 같은 위치로 조각을 넣는다. POLICY, BUILD를 실행한다. `instruction-contracts.json`에서 두 `role-policy.json`의 SHA-256을 고치고, 바뀐 문장을 고정한 pin만 갱신하고 MANIFEST를 실행한다.

- [x] **5단계: GREEN 확인.** POLICY-CHECK, PINS, PYTHON과 다음을 실행한다. 예상: 모두 통과한다.

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/agent-fragments.test.mjs tests/node/role-policy.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/composite-instructions.test.mjs tests/node/global-config.test.mjs tests/node/gemini-composite.test.mjs tests/node/codex-markdown.test.mjs tests/node/skill-sources.test.mjs tests/node/superpowers.test.mjs tests/node/ui-skills-package.test.mjs tests/node/visual-companion.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-observe.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/dispatch-lease-v2.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/models.test.mjs tests/node/preset.test.mjs tests/node/preset-cli.test.mjs tests/node/profile-render.test.mjs tests/node/run-mode-contract.test.mjs tests/node/gemini-platform.test.mjs tests/node/role-routing-install.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/install-mode-models-upgrade.test.mjs tests/node/upgrade-harness.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-service.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-gates.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/domain-guides.test.mjs tests/node/test-scope-contract.test.mjs
```

**필수 검사:** task Tester, 5단계의 테스트, POLICY-CHECK, PINS, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 조각, 정책, 규칙 문구, 배치를 고정한 테스트와, 도구가 늘어난 Reviewer profile에서 bridge가 두 도구를 빼는지 확인하는 테스트, profile 해석기를 쓰는 설치·모델 변경·업그레이드 테스트, 차례의 답을 만드는 runtime과 메시지 서버의 테스트다.
**고정한 테스트와 생성물:** `instruction-contracts.json`, `runtime-exports.json`, `rule-pins.json`, `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`, `rendering-baseline.json`(deferred)
**보류 조건:** `scope.non-escalation`, `git.specialists-deny`, `role.reviewer-independent`의 pin이 바뀜, 확인 차례의 표시에 저장 형식 변경이 필요함
**Commit:** `feat(policy): Reviewer의 짝 협업 규칙 추가`

---

## P2-T9: 미뤄 둔 생성물 통합

**목표와 범위:** `Deferred Artifacts`의 세 산출물을 다시 만들고 미룬 검사를 실행한다. 제품 코드는 바꾸지 않는다.

**Files:**
- 변경: `tests/node/runtime-versions.test.mjs`(`baselineHash`), `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`, `MANIFEST.sha256`(테스트 파일이 목록에 있을 때 MANIFEST가 바꾸는 값)
- 변경 없음: `tests/installer-parity.json`(가리키는 테스트의 이름과 위치가 그대로)

**Parallel:**
- Batch: B9
- After: P2-T1, P2-T2, P2-T3, P2-T4, P2-T5, P2-T6, P2-T7, P2-T8
- Paths: `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`
- Shared: `MANIFEST.sha256` (in-task)
- Serial reason: 세 산출물의 값이 앞 작업의 모든 최종 파일로 정해진다.

**Interfaces:**
- Consumes: 앞 작업의 수락된 파일
- Produces: 최종 검증에 쓰는 일치된 생성물

**Spec과 AC:** 5.4, 5.5. AC11

- [x] **1단계: RED 확인.** BUILD 뒤 `Deferred Artifacts` 표의 Check 명령 세 개를 실행한다. 예상: 세 산출물이 모두 다르다고 나온다. 다른 이유의 실패가 있으면 멈춘다.

- [x] **2단계: 다시 생성.** 순서를 지킨다. `baselineHash`는 첫 명령의 출력으로 바꾼다.

```bash
node --input-type=module -e "const {cooperativeVersions}=await import('./lib/runtime/bootstrap.mjs');console.log((await cooperativeVersions()).runtimeHash)"
node tests/node/fixtures/rendering-baseline.mjs --write
node tests/node/fixtures/installed-layout.mjs --write
node scripts/update-manifest.mjs
```

- [x] **3단계: diff 확인.** 바뀐 항목이 P2-T1–P2-T8의 파일과 이어지는지 읽는다. 이 plan이 바꾸지 않은 문서나 플랫폼 설정이 있으면 멈춘다.

- [x] **4단계: GREEN 확인.** BUILD-CHECK, POLICY-CHECK, MANIFEST-CHECK, PINS, 두 fixture의 `--diff`, `node scripts/check-installer-parity.mjs`, PYTHON과 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-versions.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/package.test.mjs tests/node/grok-install.test.mjs
```

**필수 검사:** task Tester, 4단계의 모든 검사
**관련 테스트와 이유:** 산출물을 직접 고정한 테스트와 앞 작업에서 미룬 검사다.
**고정한 테스트와 생성물:** 이 작업의 Paths 전체와 `MANIFEST.sha256`
**보류 조건:** `tests/installer-parity.json` 불일치가 보고됨, 산출물 이외의 파일을 바꿔야 통과함
**Commit:** `test: 최종 단계 짝의 runtime과 설치 기준값 갱신`

---

## Review Focus

자체 검토에서 처음에는 빠져 있던 위험이다. 각 테스트를 소유 작업에 넣었다.

1. **`staged` 검사가 실패한 뒤 막히는 경우**: 이미 닫힌 finding은 다시 해결로 기록할 수 없어 수락이 불가능해진다. P2-T1의 `a failed staged check reopens the findings for the role that found them`
2. **native Implementer가 아직 실행 중인데 새 `recheck` Tester가 필요한 경우**: lease 시각만 보면 `recheck`가 거부된다. P2-T3의 `only a final-test pair past its first fix allows a recheck while the fixer runs`
3. **확인하려고 깨운 최종 Tester가 판정 순서를 바꾸는 경우**: 완료 시각이 Reviewer보다 늦어져 최종 Tester를 다시 요구한다. P2-T3의 `the correction loop uses the time saved when the pair opened`
4. **stage를 기다리는 동안 내용이 바뀐 경우**: 다른 내용을 확인하고 이전 통과와 이을 수 있다. P2-T4의 `content changed while the pair waits for staging is not confirmed`
5. **질문 답변을 수정으로 세는 경우**: 고친 것이 없는데 수정 한도에 닿는다. P2-T4의 `a review pair answers a question without a fix and defers minor findings`

## plan 3이 쓰는 계약

| 계약 | 위치 | plan 3이 할 일 |
|---|---|---|
| `decidePairTurn`의 남은 `kind_unsupported` | `src/runtime/pair-relay.mts` | `draft-questions`, `review-observation`을 채운다. |
| `question`과 `answer`의 형식 검사, `requests[]`의 기록 | 같은 파일 | ④⑤⑥이 같은 형식을 쓴다. ⑥은 `command`, `exitCode`, `evidencePath`도 채운다. |
| `recordMode: 'pair-only'`와 `content(paths)` port | 같은 파일 | lease가 없는 Standalone에서 같은 기록을 쓴다. 실행 port만 새로 만든다. |
| `record_mode_unsupported`, `kind_unsupported` | `src/runtime/pair-service.mts` | 지원하는 조합에서 해당 거부만 없앤다. |
| `gateSnapshot`과 `leasesAtPairOpen` | `src/runtime/role-routing.mts` | `part`와 관계없이 계산하므로 ⑥은 여는 때 값을 저장하기만 하면 된다. |
| `finalTesterResumeHolds({pairs, pairId})` | 같은 파일 | `review-observation`의 `answerer` 예외를 더한다. |
| `attention.code: 'wake_member'` | `src/runtime/pair-relay.mts` | 끝난 native 답변자를 깨울 때도 쓴다. |
| `your_turn.remaining` | `src/runtime/pair-service.mts` | `requests` 값을 그대로 쓴다. |
| 조각 대상과 Claude `tools` | `lib/prompts/`, `claude/agents/` | Scouter, Architect, Planner를 더하고 Reviewer의 실행 확인 문장을 바꾼다. |
| `#pair-final-stage`, `#pair-without-plan`과 지원 범위 문장 | `pair-collaboration-common.md` | 질문 짝과 Standalone의 절을 더하고 지원 범위 문장을 바꾼다. |

**재설치가 있어야 확인할 수 있는 것:** 설치된 Reviewer profile의 두 도구, 실제 모델로 하는 ②③의 짝, native 최종 Tester와 Reviewer를 깨워 잇는 흐름. plan 3의 AC1·AC2 실제 실행 단계로 넘긴다. 그 단계는 재설치와 설정 변경의 승인을 따로 받는다.

## spec 요구와 작업 대응

| spec | 작업 | 이 plan의 범위 |
|---|---|---|
| 4.2, 4.3 | P2-T4 | `staging`, `requests`, `deferredFindings`를 채운다. 새 필드는 없다. |
| 4.4 | P2-T4 | Reviewer의 `verdict`, `question`, `answer`. `submitted`는 plan 3 |
| 4.5 | P2-T4, P2-T5 | ②③과 `pair-only`의 단계와 장애 처리 |
| 4.6 ② | P2-T3, P2-T4, P2-T6 | 전부 |
| 4.6 ③ | P2-T1, P2-T4, P2-T5, P2-T6 | 전부 |
| 4.7 | P2-T6 | `findings`, `diffPath`, `remaining`, 수락 정보 |
| 4.8 | P2-T1, P2-T2, P2-T4, P2-T5 | 최종 staging, `staged` 검사, `pair-only`. Standalone은 plan 3 |
| 4.9 | P2-T3, P2-T6 | ⑥을 뺀 최종 단계의 gate |
| 4.11, 4.14 | P2-T8 | Reviewer |
| 5.3 | P2-T7, P2-T8 | `:70`을 뺀 `verification-common.md`의 항목 |
| 5.7 | P2-T2 | 선택 필드와 이전 상태 읽기 |

| AC | 작업 | 이 plan에서 확인하는 정도 |
|---|---|---|
| AC3 | P2-T4, P2-T5, P2-T6 | ②③의 여는 조건, 차례, 한도, 끝과 올림 |
| AC4 | P2-T4, P2-T5, P2-T6 | ②③에서 판정 누락, 검사 중 변경, 필수 검사 미실행 |
| AC5 | P2-T1, P2-T2 | 다섯 경우를 수락, commit 준비, `reconcile`, commit 뒤 `status`까지 확인. 짝의 확인 차례는 P2-T4 |
| AC6 | P2-T2, P2-T3 | 짝이 없거나 stage한 뒤 검사한 경우의 기존 테스트 |
| AC7 | P2-T4, P2-T5, P2-T6 | ②③의 단계별 종료와 재시작 |
| AC10 | P2-T2 | `stagingConnection`이 없는 기존 상태 |
| AC11 | P2-T7, P2-T8, P2-T9 | 이 plan의 파일 전부 |
| AC1, AC2, AC8, AC9 | 없음 | AC1·AC2는 plan 3. AC8·AC9는 plan 1에서 끝났고 이 plan은 등록과 token을 바꾸지 않는다. |

## 최종 검증

**순서:** 모든 작업의 수락과 commit → 최종 Tester → 실패가 있으면 Implementer → 최종 Tester 재확인 → 최종 Reviewer 한 번. Reviewer가 시작된 뒤의 지적은 Implementer → Reviewer로 해결한다.

**합친 관련 테스트와 출처**

| 출처 | 테스트(`tests/node/`) |
|---|---|
| P2-T1, P2-T2 | `runtime-verification`, `runtime-git-evidence`, `runtime-acceptance`, `runtime-cooperative`, `runtime-evaluate`, `runtime-schema`, `runtime-external`, `runtime-assignment`, `runtime-legacy-plan-amend`, `runtime-target-preparation`, `runtime-version-transition`, Git integration 3개 |
| P2-T3 | `pair-gates`, `role-routing-anchor`, `role-routing-dispatch`, `role-bridge-run`, `role-bridge-resume`, `role-bridge-observe-wait`, `role-bridge-support`, `role-dispatch-cleanup`, `role-dispatch-policy`, `role-dispatch-store`, `dispatch-lease-v2`, `native-host-service`, `host-gemini-grok`, `ui-skills`, `ui-evidence` |
| P2-T4, P2-T5, P2-T6 | `pair-relay`, `pair-store`, `pair-service`, `runtime-core`, `role-routing-publish`, `runtime-ts-contract`, `runtime-cli`, `runtime-api`, `mcp-tools`, `mcp-build`, `mcp-pair-server`, `mcp-server-process`, `mcp-env`, `mcp-management`, `manifest` |
| P2-T7, P2-T8 | `codex-markdown`, `role-bridge-args`, `role-observe`, `grok-install`과 아래 계약 테스트 |
| P2-T9 | `runtime-versions`, `installed-layout-golden`, `plan`, `test-baselines`, `runtime-assets`, `runtime-installed-entry`, `package` |

Git integration 3개는 `runtime-git.integration`, `runtime-workflow.integration`, `runtime-target-preparation.integration`이며 GIT-TEST로 실행한다. `role-bridge-run`과 `role-routing-dispatch`는 따로 `--test-concurrency=1`로 실행한다. 테스트에는 `git`과 `ps`가 필요하다. 도구가 없어 건너뛴 테스트는 통과가 아니라 미확인으로 보고한다.

**계약 테스트 전부:** `agent-fragments`, `anchor-flip`, `composite-instructions`, `cooperative-cli-examples`, `domain-guides`, `gemini-composite`, `global-config`, `instruction-language`, `instruction-layout`, `parallel-plan-contract`, `role-policy`, `rule-pins`, `skill-sources`, `superpowers`, `test-scope-contract`, `ui-skills-package`, `visual-companion`, PYTHON

**검사 스크립트 전부:** BUILD-CHECK, POLICY-CHECK, MANIFEST-CHECK, PINS, 두 기준값의 `--diff`, `node scripts/check-installer-parity.mjs`

**다시 확인할 수 있는 겹침**

| 파일 | 작업 | 다시 볼 테스트 |
|---|---|---|
| `src/runtime/verification.mts` | P2-T1, P2-T2 | `runtime-verification`, `runtime-workflow.integration` |
| `src/runtime/git-evidence.mts` | P2-T1, P2-T6 | `runtime-git-evidence`, `runtime-acceptance`, `runtime-git.integration` |
| `src/runtime/pair-relay.mts`, `tests/node/pair-relay.test.mjs` | P2-T4, P2-T5, P2-T6, P2-T8 | `pair-relay`, `pair-service` |
| `src/runtime/pair-service.mts`, `tests/node/pair-service.test.mjs`, `tests/node/pair-fixtures.mjs` | P2-T6, P2-T8 | `pair-service`, `pair-relay`, `mcp-pair-server` |
| `shared/skill/references/pair-collaboration-common.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md` | P2-T7, P2-T8 | `cooperative-cli-examples`, `instruction-language`, `test-scope-contract` |
| `tests/node/fixtures/instruction-contracts.json` | P2-T1, P2-T2, P2-T6, P2-T8 | `instruction-layout` |
| `tests/node/fixtures/runtime-exports.json` | P2-T1, P2-T4, P2-T6, P2-T8 | `runtime-ts-contract` |
| `tests/node/fixtures/rule-pins.json` | P2-T7, P2-T8 | `rule-pins` |

**trigger 임시 판단**

| 조건 | 판단 | 대체 검사와 이유 |
|---|---|---|
| 공용 모듈 변경 | 해당 | `verification`, `acceptance`, `evaluate`, `git-evidence`, `role-routing`, `role-bridge`를 거쳐 실행되는 테스트를 의존 방향으로 찾아 실행한다. 여러 명령과 역할이 함께 쓴다. |
| 다른 변경의 통합 | plan 실행 중 merge나 rebase가 없으면 해당 없음 | Orchestrator가 BASE 뒤의 통합 기록을 인용한다. 통합이 있으면 들어온 파일에 같은 절차를 쓴다. |
| 의존성·설정 변경 | 해당 없음 | 의존성, 언어 버전, build 설정을 바꾸지 않는다. |
| 공개 interface 변경 | 해당 | `cooperative-cli-examples`, `mcp-tools`, `mcp-pair-server`, `runtime-cli`. `finalScope: "staged"`, 여는 `kind`, `diffPath`가 늘어난다. |

**전체 회귀:** 이 plan은 실행을 정하지 않는다. Orchestrator가 최종 Tester를 배정하기 전에 실행 여부를 사용자에게 묻는다.

**최종 동작 확인:** 없음. 바뀐 화면이 없고, 실제 역할의 짝은 재설치와 새 session이 필요해 plan 3에서 확인한다. 프로세스와 Git 수준의 동작은 P2-T2와 P2-T6의 테스트가 실행한다.

**최종 Reviewer:** 이 plan의 BASE부터의 전체 diff를 독립적으로 한 번 검토한다. 중점은 잘못된 연결로 수락될 가능성, gate 예외가 짝 밖으로 새는지, `staged` 실패 뒤의 복구, diff 파일의 범위, 짝이 없을 때의 동일성이다.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P2-J1 | `staged` 검사가 실패하면 후속 작업의 닫힌 finding을 다시 열고 같은 `origin`을 쓴다. 짝에서는 수정 한 번으로 센다. | 그러지 않으면 review 뒤에는 새 `final-test` finding을 닫을 방법이 없다. |
| P2-J2 | 파일 구성은 HEAD와 비교한다. | 마지막 통과 때의 index를 저장하지 않고, 추가·삭제·권한·이름 변경을 한 규칙으로 본다. |
| P2-J3 | 통과할 때 이미 모두 stage돼 있으면 `staged` 검사를 요구하지 않는다. | 검사가 이미 stage된 상태에서 이루어졌고 지금의 결과를 유지한다. |
| P2-J4 | `stagedChanges`는 후속 작업의 `accept`에서만 읽는다. | 다른 수락과 기존 Git 근거의 형식이 그대로다. |
| P2-J5 | 확인자의 재개에는 `final_scope_mismatch`도 적용하지 않는다. | 최종 Tester는 언제나 수정보다 먼저 만들어지므로 한 예외만으로는 재개할 수 없다. |
| P2-J6 | ②의 통과 시각은 짝의 `updatedAt`이며 그 짝의 native Implementer lease와는 비교하지 않는다. | native의 완료는 짝이 끝난 뒤에 기록된다. |
| P2-J7 | plan 작업의 `review-fix`에는 확인할 최종 Tester를 언제나 넣는다. | 파일 구성이 바뀐 뒤에 구성원을 더할 수 없다. |
| P2-J8 | ②의 공식 검사는 회차마다 하나이고, `checks[]`가 모두 `proven`일 때만 통과로 기록한다. | cooperative의 최종 검사 형식을 그대로 쓴다. |
| P2-J9 | `hold`, `escalate`, 질문과 답은 `rounds[]`에 넣지 않는다. | 회차 수가 수정 횟수와 같아야 한도를 정확히 센다. |
| P2-J10 | 끝난 native를 깨우는 `attention` 코드는 `wake_member`다. | 새로 켜는 `start_member`와 할 일이 다르다. |
| P2-J11 | plan 없는 작업의 ①도 이 plan에서 연다. | spec 4.8이 plan 없는 작업 전체를 `pair-only`로 정했고, plan 3의 범위는 Standalone이다. |
| P2-J12 | `initial`과 `recheck`의 기존 hold 문구를 바꾸지 않는다. | `cooperative-cli.md`는 바꾸지 않는 파일이고 문구를 그대로 싣는다. |
| P2-J13 | diff 함수는 `git-evidence.mts`에 둔다. | 읽기 전용 Git 환경을 함께 쓰고 모듈 목록을 늘리지 않는다. |
| P2-J14 | stage와 commit 사이의 `status`는 `cooperative.verification-stale`로 멈출 수 있게 둔다. | spec은 commit 뒤만 정했고 수락과 commit 준비는 `status`에 의존하지 않는다. |
| P2-J15 | 문서와 정책은 기존 문장 뒤에 더한다. | 짝을 쓰지 않을 때의 규칙과 pin이 그대로 남는다. |

## 실행 규칙

- 작업 하나가 commit 하나다.
- 작업마다 새 Implementer와 새 task Tester를 쓴다. Reviewer는 작업별 검사에 넣지 않는다.
- 이 plan을 실행하는 동안에는 기존 방식으로 역할을 부른다. 새 짝 기능은 재설치 전까지 쓸 수 없다.
- 새 제품 결정, spec과의 충돌, 표에 없는 파일의 변경이 필요하면 멈추고 Orchestrator에게 보고한다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| 1 | 2026-12-29 | contract | 전체 | 처음 승인본 |
| 2 | 2026-12-29 | progress | 없음 | 앞 문서의 version과 SHA-256 |
| 3 | 2026-12-30 | contract | P2-T1–P2-T9 | 앞 문서의 version과 BASE, Reviewer에게 도구를 줄 때 함께 바꿀 profile 해석기와 테스트(P2-T8), bridge Tester가 추가 테스트를 적는 곳(P2-T7) |
| 4 | 2026-12-30 | contract | P2-T2 | 결과를 기록하지 않은 `staged` 검사가 있으면 후속 작업의 수락을 막음(P2-T1의 task Tester가 찾음) |
| 5 | 2026-12-30 | contract | P2-T2 | `stale`인 미기록 `staged` 검사와 현재 지문의 실패한 `staged` 검사도 수락을 막음, 파일 구성 판정에서 승인 문서를 뺌. 후속 작업을 한 번에 하나만 등록하는 순서는 그대로임 |
| 6 | 2026-12-30 | contract | P2-T6, P2-T7 | P2-T4·P2-T5의 검증에서 찾은 것: 디렉터리 경로의 표기 확인, 구성원이 셋인 짝의 받는 역할, native Reviewer가 받는 답, 이전 멈춤에 쓴 `resume`, review diff가 index를 다시 쓰는 문제, plan 없는 짝의 수락 값과 문서 |
| 7 | 2026-12-30 | contract | P2-T8 | native 최종 Tester가 staging 뒤 확인 차례를 알아볼 표시, 재개한 bridge Reviewer와 확인 Tester의 실제 전달 프로그램 테스트, P2-T7의 검증에서 남은 설명 세 곳 |
