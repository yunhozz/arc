# ARC 하네스 후속 작업과 분야별 안내서 구현 계획

- 버전: **v6** (v5에서 바뀐 것: 재검토 지적 F4를 FD-07에 더함. v4에서 바뀐 것: 재검토 지적 F3을 FD-07에 더함. v3에서 바뀐 것: 최종 검토 지적 F1, F2를 고치는 FD-07을 더함. v2에서 바뀐 것: FD-04에 `grok-bridge.test.mjs`를 더함. v1에서 바뀐 것: 명세 v2의 `coordination-common.md:333` 문안을 FD-05에서 적용)
- 작성일: 2026-12-28
- 명세: `docs/superpowers/specs/2026-12-28-harness-followups-domain-guides-design.md` v6, SHA-256 `20b7175e4ccf393163b011db2a2ee2d273ca583f701b9136c7038b816d1100fd`
- 명세 승인: v1 `spec-approval-20261228`, v2 `delegated-revision-approval-20261228-v2`, v3 `delegated-revision-approval-20261228-v3`, v4 `user-revision-approval-20261228-v4`, v5 `user-revision-approval-20261228-v5`, v6 `user-revision-approval-20261228-v6`
- 대상: `/Users/yunho/Desktop/project/arc`, branch `feat/harness-flow-multi-plan`, BASE `e647190175a861519d718fc053bc77a58e5c6b0d`
- 난이도: Architectural, 위험: significant

이 계획에서 "명세 N절"은 위 명세의 절이다. 확정 문안은 명세에 한 번만 두고 여기에는 복사하지 않는다. Implementer는 해당 절의 글자를 그대로 옮긴다.

## 목표

1. W1: task 지문에서 index와 삭제 행을 빼서, stage하지 않고도 Tester 검사를 진행한다.
2. W4: 검토한 후속 수정을 그대로 커밋했다면 `status`가 hold로 남지 않는다.
3. W2: native routing 역할의 최종 보고에서 프로필 revision을 확인할 수 있다.
4. W3: 공통 절차 1개와 분야별 안내서 7개를 설계와 확인에 쓴다.

## 구조

- 지문 계산은 `src/runtime/verification.mts`에 모은다. `cooperative.mts`와 `evaluate.mts`는 그 함수를 부른다.
- 저장 형식, 버전 문자열 `cooperative-9`, 수락과 커밋의 Git 검사는 바꾸지 않는다.
- `lib/runtime/`과 `shared/skill/runtime/`은 `node scripts/build.mjs`가 만드는 비추적 생성물이다. 직접 고치지 않는다.
- 안내서는 지침 파일이다. 설치 코드는 바꾸지 않는다.

## Global Constraints

- 명세 8.1의 파일만 바꾼다. 명세 8.2의 파일은 바꾸지 않는다. push, merge, 배포, 버전 변경, ARC 재설치는 하지 않는다.
- 명세 9절에 없는 기존 테스트의 확인 내용을 줄여야 하면 그 task를 멈추고 Orchestrator에게 돌려준다.
- 이 작업은 설치된 이전 ARC로 진행한다. **구현 파일은 Tester 전에 stage하고, 한 번에 한 task만 stage한다.** 새 규칙은 이 작업의 진행에 적용하지 않는다.
- 각 task를 등록할 때 `paths`에 그 task의 `Paths`와 함께 명세와 계획의 절대 경로를 넣는다.
- `requiredChecks`에는 각 task의 "필수 검사"에 있는 명령을 실행 명령으로 등록한다.
- 확인은 route당 60분 이하로 나눈다. 넘을 것 같으면 "필수 검사"의 번호 단위로 나눈다.
- 동작 변경은 RED를 먼저 확인한다. 빌드 전의 테스트는 옛 `lib/runtime`을 읽으므로 RED 확인에 그대로 쓸 수 있다.
- 실패한 필수 검사가 있으면 멈추고 BASE와 현재 상태의 실패를 구분해 보고한다. 기대값을 넓혀 통과시키지 않는다.
- rule pin의 문장을 다른 테스트 파일에 글자 그대로 쓰지 않는다. pin ID는 지우지 않는다.

## 공통 명령

모두 저장소 루트에서 실행한다.

| 이름 | 명령 |
|---|---|
| 빌드 | `node scripts/build.mjs` |
| Node 테스트 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일들>` |
| 실제 Git 통합 | `ARC_MCP_SYSTEM=off ARC_RUN_GIT_INTEGRATION=1 node --test --test-concurrency=4 <파일들>` |
| rule pin | `node tests/node/fixtures/rule-pins.mjs check` |
| 관련 테스트 찾기 | `node scripts/related-tests.mjs <바뀐 경로들>` |
| Python | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -v -s tests -p "test_*.py"` |
| 지침 계약 | 아래 "지침 계약 묶음"의 두 명령 |

**지침 계약 묶음** (지침을 바꾸는 task가 실행한다. 명세의 5개 지침 파일을 읽는 테스트 가운데 FD-06 전에도 통과하는 것만 모았다)

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/{agent-fragments,anchor-flip,composite-instructions,cooperative-cli-examples,gemini-composite,global-config,instruction-language,instruction-layout,parallel-plan-contract,role-policy,rule-pins,skill-sources,superpowers,test-scope-contract,ui-skills-package,visual-companion}.test.mjs
ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -v -s tests -p "test_harness_contract.py"
```

`-t .`는 쓰지 않는다. `tests/__init__.py`가 없어 0개가 실행된다.

`scripts/related-tests.mjs`는 `pinned-outputs.json`의 source, 경로와 파일 이름의 문자열 참조, 그 fixture를 쓰는 테스트를 함께 찾는다. Tester는 task마다 이 명령을 실행한다. 출력에 "필수 검사"와 "Deferred Artifacts"에 모두 없는 파일이 있으면 같은 묶음에서 실행한다. "Deferred Artifacts"에 적힌 파일은 FD-06이나 최종 검증에서 실행한다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | FD-01, FD-02 | none | 파일이 겹치지 않는다. FD-02는 runtime을 읽지 않는다 |
| B2 | FD-03 | FD-01 | FD-01이 바꾼 `readCooperativeChanges`와 고정값 위에서 고친다 |
| B3 | FD-04 | FD-03 | 모든 runtime 파일을 묶은 `baselineHash`를 이어서 갱신한다 |
| B4 | FD-05 | FD-01, FD-02, FD-03, FD-04 | 안내서로 연결하고, 앞 task가 고친 지침 파일에 문장을 더한다 |
| B5 | FD-06 | FD-01, FD-02, FD-03, FD-04, FD-05 | 미뤄 둔 생성물을 한 번 만들고 전체 크기와 범위를 잰다 |

B1에서 동시에 하는 것은 파일 작성뿐이다. stage, Tester, 수락, 커밋은 한 task씩 한다. bridge가 실행 중인 동안에는 같은 worktree에서 stage나 커밋을 하지 않는다. native Implementer가 쓰는 worktree에서는 bridge를 실행하지 않는다.

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `tests/node/fixtures/installed-layout-golden.json` | `npm run update:baselines` | `npm run check:baselines`, `installed-layout-golden.test.mjs` | FD-06 |
| `tests/node/fixtures/rendering-baseline.json` | `npm run update:baselines` | `npm run check:baselines`, `plan.test.mjs`, `test-baselines.test.mjs` | FD-06 |
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `npm run check:manifest` | FD-06 |

FD-06 전까지 실패할 수 있는 검사이므로 FD-01~FD-05의 필수 검사에 넣지 않는다.

- 위 표의 Check 전부
- 설치 묶음이나 패키지를 만드는 Node 테스트: `consumer`, `package`, `release-artifact*`, `tui-package-consumer`, `npm-publish-workflow`, `superpowers-lifecycle`, `skills-updater`. MANIFEST나 설치 내용을 함께 읽으므로 FD-06 뒤에 확인한다
- `MANIFEST.sha256`을 직접 읽는 Python: `tests/test_arc_policy.py`, `tests/test_claude_payload.py`
- `verifyPayload`를 부르는 Node 테스트: `management-operations`, `management-status`, `upgrade-harness`, `upgrade-snapshot-scope`, `legacy-parity`, `legacy-profile-cleanup`, `hardcoding-residual`, `install-mode*`, `gemini-install`, `grok-install`, `manifest`, `package-references`, `runtime-core`, `mcp-env`, `mcp-lifecycle`, `mcp-management`, `mcp-server-process`, `mcp-tools`. 저장소 루트의 옛 `MANIFEST.sha256`을 읽으면 실패한다.

`baselineHash`, protected 해시, `runtime-exports.json`, `rule-pins.json`은 미루지 않고 바꾼 task에서 갱신한다.

## Review Focus

1. **W1이 놓칠 수 있는 것**: stage한 바이트와 검사한 바이트가 달라도 수락되는지(AC-2), Git이 무시하는 파일이 stage 전후에 다른 지문을 내는지, 삭제 뒤 같은 내용을 되살리면 지문이 달라지는지.
2. **옛 기록 변환**: 근거가 맞지 않는 snapshot을 변환하지 않는지, 저장된 `commit.fingerprint`와 검사 지문이 그대로인지.
3. **W4의 우회 가능성**: `finalBeforeCommit`이 `status`의 review 비교 밖에서 쓰이지 않는지, index만 바뀐 경우에도 hold되는지.
4. **W2의 바이트**: CRLF 유지, 줄이 정확히 한 번, standalone 파일에 없음, 한 줄 문자열인 codex 입력의 거부.
5. **안내서**: 6.3의 항목이 빠지거나 새 의무가 늘지 않았는지, 면제로 읽힐 문장이 없는지.
6. **지침**: 새 문장이 기존의 final 규칙(재검토 전에 stage)과 충돌하지 않는지.

---

## FD-01. task 지문에서 index 제외 (W1)

**목표:** 새 파일, 수정, 삭제, 이름 변경, 권한 변경의 task 지문이 stage 전, stage 후, 커밋 후에 같다. 옛 기록은 version transition 때 변환한다.

**범위:** 명세 3절, 7절의 W1 문안, 9절의 첫 행.

**Files:**
- 변경: `src/runtime/verification.mts`, `src/runtime/cooperative.mts`
- 변경: `shared/skill/references/verification-common.md`(`:161`, `:165`, `:184`, `:186`), `handoff-common.md`(`:169`, `:182`), `cooperative-cli.md`(`:9`, `:11`, `:65`), `coordination-common.md`(`:333`)
- 변경: `tests/node/runtime-verification.test.mjs`, `runtime-cooperative.test.mjs`, `runtime-workflow.integration.test.mjs`, `runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- 변경 없음: `src/runtime/acceptance.mts`, `git-evidence.mts`(명세 3.3의 검사가 이미 있다), `cooperative-schema.mts`(저장 형식 유지)

**Parallel:**
- Batch: B1
- After: none
- Paths: `src/runtime/verification.mts`, `src/runtime/cooperative.mts`, `shared/skill/references/verification-common.md`, `shared/skill/references/handoff-common.md`, `shared/skill/references/cooperative-cli.md`, `shared/skill/references/coordination-common.md`, `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-cooperative.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `lib/runtime/` (in-task), `shared/skill/runtime/` (in-task), `tests/node/runtime-versions.test.mjs` (in-task), `tests/node/fixtures/runtime-exports.json` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: none

**Interfaces:**
- 만듦: `taskFingerprint(snapshot)`. `taskSnapshots[id]` 형식을 받아 `sha256:` 문자열을 돌려준다.
- 유지: `taskSnapshots`, `commit.snapshot`, `snapshotConnections` 항목의 키 `{commit, requestId, snapshot, fingerprint}`

**바뀌는 값을 고정하는 테스트:** `runtime-verification.test.mjs:284-287`(반전), `runtime-versions.test.mjs`의 `baselineHash`, `runtime-ts-contract.test.mjs`(exports), `cooperative-cli-examples.test.mjs`(cooperative-cli.md를 읽음). 이 task가 바꾸는 지침 문장을 고정한 rule pin은 없다.

### 단계

- [x] **1. 단위 테스트를 먼저 쓴다.** `runtime-verification.test.mjs:284`의 제목을 `final snapshot tracks index changes while the task fingerprint ignores them`으로 바꾸고, `:287`의 `assert.notEqual(first.tasks.T1,second.tasks.T1)`을 `assert.equal(first.tasks.T1,second.tasks.T1)`로 바꾼다. `final`의 `notEqual`은 그대로 둔다. `:769` 뒤에 다음을 넣는다.

```js
const stageCases={
 'new file':{change:(fs,at)=>fs.writeFile(at('new.mjs'),'new\n'),again:(fs,at)=>fs.writeFile(at('new.mjs'),'newer\n')},
 'content':{change:(fs,at)=>fs.writeFile(at('code.mjs'),'changed\n'),again:(fs,at)=>fs.writeFile(at('code.mjs'),'changed again\n')},
 'deletion':{change:(fs,at)=>fs.rm(at('code.mjs')),again:(fs,at)=>fs.writeFile(at('code.mjs'),'back\n')},
 'rename':{change:(fs,at)=>fs.rename(at('code.mjs'),at('moved.mjs')),again:(fs,at)=>fs.rm(at('moved.mjs'))},
 'mode':{change:(fs,at)=>fs.chmod(at('code.mjs'),0o755),again:(fs,at)=>fs.chmod(at('code.mjs'),0o644)},
};
async function stageFixture(t,files){
 const fs=await import('node:fs/promises');
 const {execFileSync}=await import('node:child_process');
 const {isolatedGitEnv}=await import('./fixtures/temp-git-repo.mjs');
 const f=await documentSnapshotFixture(t,files);
 f.state.tasks[0].paths=[path.join(f.root,'src')];
 const git=(...args)=>execFileSync('git',['-c','user.name=ARC Fixture','-c','user.email=fixture@example.invalid',...args],{cwd:f.root,env:isolatedGitEnv()});
 return {fs,git,at:name=>path.join(f.root,'src',name),task:async()=>(await f.read()).tasks.T1};
}
for(const [name,{change,again}] of Object.entries(stageCases))test(`task fingerprint is equal before staging, after staging and after commit (${name})`,{skip:name==='mode'&&process.platform==='win32'},async t=>{
 const {fs,git,at,task}=await stageFixture(t,{'src/code.mjs':'code\n','src/keep.mjs':'keep\n'});
 const original=await task();
 await change(fs,at);
 const unstaged=await task();
 assert.notEqual(unstaged,original);
 git('add','-A','--','src');
 assert.equal(await task(),unstaged);
 git('commit','-qm','change');
 assert.equal(await task(),unstaged);
 await again(fs,at);
 assert.notEqual(await task(),unstaged);
});
test('an ignored new file enters the task fingerprint only when it is staged',async t=>{
 const {fs,git,at,task}=await stageFixture(t,{'.gitignore':'src/ignored.mjs\n','src/code.mjs':'code\n'});
 const original=await task();
 await fs.writeFile(at('ignored.mjs'),'ignored\n');
 assert.equal(await task(),original);
 git('add','-f','--','src/ignored.mjs');
 const staged=await task();
 assert.notEqual(staged,original);
 git('commit','-qm','ignored');
 assert.equal(await task(),staged);
});
```

- [x] **2. 옛 기록 변환 테스트를 쓴다.** `runtime-cooperative.test.mjs`의 `versionCommand` 함수 뒤에 넣는다.

```js
async function legacyFingerprintWorkflow(t,mutate=()=>{}){
 const {fingerprintRequest}=await import('../../lib/runtime/store.mjs');
 const {taskFingerprint}=await import('../../lib/runtime/verification.mjs');
 const f=await committedWorkflow(t),versions=await driftVersions(f,['runtimeHash']),state=await f.readState();
 const code=path.join(f.cwd,'code.mjs'),gone=path.join(f.cwd,'gone.mjs');
 const snapshot={scope:'task',taskId:'T1',target:Object.fromEntries(Object.entries(state.target).filter(([key])=>key!=='head')),paths:[code,gone],
  index:[{path:code,entry:`100644 ${'d'.repeat(40)} 0\tcode.mjs`}],
  rows:[{path:code,mode:0o644,hash:'sha256:'+'e'.repeat(64)},{path:gone,deleted:true}]};
 const legacy=fingerprintRequest(snapshot),current=taskFingerprint(snapshot);
 assert.notEqual(legacy,current);
 Object.assign(state.commits[0],{fingerprint:legacy,postCommitFingerprint:legacy,snapshot});
 mutate(state.commits[0],{current,taskFingerprint,fingerprintRequest});
 await f.writeState(state);
 const before=await f.readState(),recorded=await recordVersion(f,versions);
 assert.equal(recorded.decision,'allow',recorded.reason);
 const readChanges=T1=>async()=>({tasks:{T1},final:'sha256:'+'f'.repeat(64)});
 const status=T1=>api.runCooperativeCommand({cwd:f.cwd,workflowId:f.args.workflowId,observe:f.observe,readChanges:readChanges(T1),command:'status'});
 return {...f,before,after:await f.readState(),snapshot,legacy,current,status,readChanges};
}
const otherFingerprint='sha256:'+'9'.repeat(64);

test('version transition converts a committed task fingerprint from its own snapshot',async t=>{
 const f=await legacyFingerprintWorkflow(t),[commit]=f.after.commits;
 assert.equal(f.after.versions.runtime,'cooperative-9');
 assert.equal(commit.postCommitFingerprint,f.current);
 assert.equal(commit.fingerprint,f.legacy);
 assert.deepEqual(commit.snapshot,f.snapshot);
 assert.deepEqual(commit.snapshotConnections,[{commit:commit.commit,requestId:f.after.versionHistory.at(-1).requestId,snapshot:f.snapshot,fingerprint:f.current}]);
 assert.deepEqual(f.after.checks,f.before.checks);
 const unchanged=await f.status(f.current);
 assert.equal(unchanged.decision,'allow',unchanged.reason);
 assert.deepEqual((await f.status(otherFingerprint)).ruleIds,['cooperative.verification-stale']);
});
test('version transition converts from the latest connected snapshot',async t=>{
 let latest;
 const f=await legacyFingerprintWorkflow(t,(commit,{fingerprintRequest})=>{
  latest={...structuredClone(commit.snapshot),rows:commit.snapshot.rows.slice(0,1)};
  const fingerprint=fingerprintRequest(latest);
  commit.snapshotConnections=[{commit:'d'.repeat(40),requestId:'commit2',snapshot:latest,fingerprint}];
  commit.postCommitFingerprint=fingerprint;
 });
 const [commit]=f.after.commits;
 assert.equal(commit.snapshotConnections.length,2);
 assert.deepEqual(commit.snapshotConnections[1].snapshot,latest);
 assert.equal(commit.postCommitFingerprint,commit.snapshotConnections[1].fingerprint);
});
for(const [name,mutate] of Object.entries({
 'no snapshot':commit=>{delete commit.snapshot;},
 'snapshot does not match the fingerprint':commit=>{commit.postCommitFingerprint=otherFingerprint;},
 'already current':(commit,{current})=>{commit.postCommitFingerprint=current;},
}))test(`version transition keeps the commit record (${name})`,async t=>{
 const f=await legacyFingerprintWorkflow(t,mutate);
 assert.deepEqual(f.after.commits,f.before.commits);
});
test('a Tester recheck releases a committed task that could not be converted',async t=>{
 const f=await legacyFingerprintWorkflow(t,commit=>{delete commit.snapshot;}),now=otherFingerprint;
 assert.deepEqual((await f.status(now)).ruleIds,['cooperative.verification-stale']);
 const data={scope:'task',actor:{id:'tester:again',role:'tester'},descriptor:f.after.tasks[0].requiredChecks[0],changeFingerprint:now};
 const options={readChanges:f.readChanges(now)};
 const {revision}=await f.readState();
 const prepared=await versionCommand(f,'prepare',{operation:'check',taskId:'T1',arguments:data},options);
 assert.equal(prepared.decision,'allow',prepared.reason);
 const recorded=await versionCommand(f,'result',{intentId:'versions:'+revision,result:{status:'succeeded',messageRef:'tester:again',data:{...data,taskId:'T1',verdict:'proven'}}},options);
 assert.equal(recorded.decision,'allow',recorded.reason);
 const released=await f.status(now);
 assert.equal(released.decision,'allow',released.reason);
});
```

- [x] **3. 통합 테스트를 쓴다.** `runtime-workflow.integration.test.mjs`의 `multiPlanGit` 선언 뒤에 넣는다.

```js
async function checkUnstaged(f,task){
 const taskId=task.id;
 await f.write(taskId+'.mjs',`export default ${JSON.stringify(taskId)};\n`);
 const changeFingerprint=(await f.status()).changeFingerprints.tasks[taskId];
 const checkId=await f.verify({scope:'task',taskId,actor:{id:'tester:'+taskId,role:'tester'},descriptor:task.requiredChecks[0],changeFingerprint});
 return {operation:'accept',taskId,arguments:{messageRef:'accepted:'+taskId,criteria:task.criteria,checkIds:[checkId],findingIds:[],changeFingerprint}};
}
test('W1: two unstaged tasks are checked first, then staged, accepted and committed in turn',multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),tasks=[await f.register('alpha-T1'),await f.register('beta-T1')],requests=[];
 for(const task of tasks){
  await f.assign(task);
  requests.push(await checkUnstaged(f,task));
 }
 assert.equal(f.git('diff','--cached','--name-only'),'');
 for(const [index,task] of tasks.entries()){
  f.git('add',task.id+'.mjs');
  const accepted=await f.invoke('prepare',requests[index]);
  await f.commitTask(task.id,accepted.requestId);
 }
 const status=await f.status();
 assert.equal(status.decision,'allow',status.reason);
 assert.deepEqual(status.state.tasks.map(({status})=>status),['committed','committed']);
 assert.equal(status.state.checks.length,2);
});

async function registerWith(f,template,extra){
 const task={...template,id:'alpha-T1',paths:[path.join(f.root,'alpha-T1.mjs'),path.join(f.root,extra),...f.documents.map(doc=>doc.path)]};
 await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:alpha-T1',data:{kind:'task',task}}});
 return task;
}
const remaining=/Unstaged or untracked task changes invalidate acceptance/;
const heldCases={
 'staged bytes differ from the checked file':{reason:remaining,
  prepare:async f=>{
   const task=await f.register('alpha-T1'),request=await checkUnstaged(f,task),checked=await fs.readFile(path.join(f.root,'alpha-T1.mjs'));
   await f.write('alpha-T1.mjs','stale\n');
   f.git('add','alpha-T1.mjs');
   await f.write('alpha-T1.mjs',checked);
   return request;
  },fix:f=>f.git('add','alpha-T1.mjs')},
 'unstaged file in scope':{reason:remaining,
  prepare:async f=>{
   const beta=await f.register('beta-T1');
   await f.assign(beta);
   await f.commitTask(beta.id,await f.checkAndAccept(beta));
   const task=await registerWith(f,beta,'beta-T1.mjs');
   await f.write('beta-T1.mjs','changed by alpha\n');
   const request=await checkUnstaged(f,task);
   f.git('add','alpha-T1.mjs');
   return request;
  },fix:f=>f.git('add','beta-T1.mjs')},
 'untracked file in scope':{reason:remaining,
  prepare:async f=>{
   const task=await registerWith(f,await f.register('beta-T1'),'extra.mjs');
   await f.write('extra.mjs','extra\n');
   const request=await checkUnstaged(f,task);
   f.git('add','alpha-T1.mjs');
   return request;
  },fix:f=>f.git('add','extra.mjs')},
 'staged file of another task':{reason:/another task/,
  prepare:async f=>{
   const task=await f.register('alpha-T1');
   await f.register('beta-T1');
   const request=await checkUnstaged(f,task);
   await f.write('beta-T1.mjs','beta\n');
   f.git('add','alpha-T1.mjs','beta-T1.mjs');
   return request;
  },fix:f=>f.git('rm','-q','--cached','beta-T1.mjs')},
};
for(const [name,{prepare,reason,fix}] of Object.entries(heldCases))test(`W1: acceptance is held (${name})`,multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),request=await prepare(f);
 const held=await f.submit('prepare',request);
 assert.equal(held.decision,'hold');
 assert.deepEqual(held.ruleIds,['cooperative.acceptance']);
 assert.match(held.reason,reason);
 fix(f);
 await f.invoke('prepare',request);
});
```

- [x] **4. RED를 확인한다.**
  - `ARC_MCP_SYSTEM=off node --test tests/node/runtime-verification.test.mjs`: 반전한 테스트와 stage 사례가 실패한다.
  - `ARC_MCP_SYSTEM=off node --test tests/node/runtime-cooperative.test.mjs`: `taskFingerprint is not a function`으로 새 테스트가 실패한다.
  - 통합 명령으로 `runtime-workflow.integration.test.mjs`: `W1:` 테스트가 옛 지문 때문에 실패한다.
  - 다른 이유로 실패하면 테스트를 먼저 바로잡는다.

- [x] **5. `verification.mts`를 고친다.** `applyVersionTransition` 앞에 함수를 넣는다.

```ts
/** The index and deletion rows change when the same bytes are staged, so the task fingerprint omits both. */
export function taskFingerprint(snapshot:JsonInput){
 const {index,rows,...rest}=snapshot;
 return fingerprintRequest({...rest,rows:rows.filter((row:JsonInput)=>!row.deleted)});
}
```

`applyVersionTransition`의 `return next;` 앞에 넣는다.

```ts
 for(const commit of next.commits??[]){
  const latest=commit.snapshotConnections?.at(-1)?.snapshot??commit.snapshot;
  if(!latest||fingerprintRequest(latest)!==commit.postCommitFingerprint)continue;
  const fingerprint=taskFingerprint(latest);
  commit.snapshotConnections??=[];
  commit.snapshotConnections.push({commit:commit.commit,requestId,snapshot:structuredClone(latest),fingerprint});
  commit.postCommitFingerprint=fingerprint;
 }
```

`readCooperativeChanges`의 `tasks[task.id]=fingerprintRequest(taskSnapshots[task.id]);`를 `tasks[task.id]=taskFingerprint(taskSnapshots[task.id]);`로 바꾼다.

- [x] **6. `cooperative.mts:238`을 고친다.** `./verification.mjs` import에 `taskFingerprint`를 더하고 해당 줄을 다음으로 바꾼다.

```ts
       const fingerprint=taskFingerprint(projected);
       prior.snapshotConnections??=[];prior.snapshotConnections.push({commit:commit.commit,requestId:input.requestId,snapshot:projected,fingerprint});prior.postCommitFingerprint=fingerprint;
```

- [x] **7. 지침을 고친다.** 명세 7절 표에서 다음 행을 그대로 적용한다: `verification-common.md:161`, `:165`, `:184`, `:186`; `handoff-common.md:169`, `:182`; `cooperative-cli.md:9`, `:11`, `:65`; `coordination-common.md:333`. `verification-common.md:173`의 final 수정 순서는 그대로 둔다. 줄 번호가 밀렸으면 명세의 교체 대상 문장으로 위치를 찾는다.

- [x] **8. 고정값을 갱신한다.** `runtime-exports.json`의 `verification.mjs` 목록에 `taskFingerprint`를 알파벳순으로 넣는다. `node scripts/build.mjs` 뒤 `runtime-versions.test.mjs`를 실행해 실패 출력의 실제 값을 `baselineHash`에 넣는다. `historicalRuntimeHash`와 `previousRuntimeHash`는 바꾸지 않는다.

- [x] **9. GREEN과 AC-8을 확인한다.** 아래 필수 검사를 실행한다. 이어서 `rg -n -i 'stag(e|ed|es|ing)' claude/skill codex/skill gemini/skill grok/skill shared/skill --glob '*.md'`를 실행한다. task 파일을 Tester 전에 stage하라는 문장이 0개여야 한다. 명세 7절에 없는 위치에서 그런 문장이 나오면 고치지 말고 Orchestrator에게 돌려준다.

**완료 기준:** AC-1, AC-2, AC-3, AC-5. AC-8 중 W1 문안과 stage 문장.

**필수 검사 (task Tester):**

| # | 명령 | 이유 |
|---|---|---|
| 1 | `node scripts/build.mjs` | 이후 검사가 새 runtime을 읽는다 |
| 2 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | 지문, 변환, 수락, 해시, export |
| 3 | `ARC_MCP_SYSTEM=off ARC_RUN_GIT_INTEGRATION=1 node --test --test-concurrency=2 tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-git.integration.test.mjs` | 실제 Git 흐름. index 변화로 지문이 달라지기를 기대하는 남은 곳도 여기서 드러난다 |
| 4 | 지침 계약 묶음의 Node 명령 | 바뀐 지침 파일을 읽는 테스트 |
| 5 | 지침 계약 묶음의 Python 명령 | 네 플랫폼 지침의 공통 계약 |
| 6 | `node tests/node/fixtures/rule-pins.mjs check` | 고정 문장 유지 |
| 7 | `ARC_MCP_SYSTEM=off node --test tests/node/mcp-build.test.mjs tests/node/safe-fs-no-follow.test.mjs tests/node/related-tests.test.mjs` | runtime 원본 폴더를 읽는 테스트 |

기대 결과: 모두 종료 코드 0, 실패 0. 3번에서 `W1:`과 `T-6`, `T-8` 테스트가 skip이 아니어야 한다.

**Hold:** 3번에서 명세 9절에 없는 기대값이 깨지면 멈춘다.

**커밋 제목:** `fix(runtime): task 지문에서 index를 빼고 옛 기록을 변환`

---

## FD-02. 분야별 안내서 8개 (W3)

**목표:** 공통 절차와 분야별 안내서 7개를 만들고 구조를 테스트로 고정한다.

**범위:** 명세 6.1~6.3. 다른 지침에서 연결하는 문장은 FD-05에서 넣는다.

**Files:**
- 새 파일: `shared/skill/references/domains/`의 `common.md`, `game.md`, `data.md`, `ai.md`, `backend.md`, `infra.md`, `embedded.md`, `library.md`
- 새 파일: `tests/node/domain-guides.test.mjs`
- 변경 없음: 설치 코드(`shared/skill` 아래 파일을 이미 설치한다), `instruction-language.test.mjs`(언어 확인은 새 테스트가 한다)

**Parallel:**
- Batch: B1
- After: none
- Paths: `shared/skill/references/domains/`, `tests/node/domain-guides.test.mjs`
- Shared: `tests/node/fixtures/installed-layout-golden.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: none

**Interfaces:** `references/domains/common.md`라는 경로와 7개 파일 이름. FD-05의 링크가 이 경로를 쓴다.

**바뀌는 값을 고정하는 테스트:** 새 파일이라 기존 고정값은 없다. 설치 결과 golden과 MANIFEST는 FD-06에서 갱신한다. `parallel-plan-contract.test.mjs`는 references 최상위 `.md`만 읽고, `instruction-language.test.mjs`는 정해진 파일 목록만 읽으므로 새 폴더의 영향을 받지 않는다.

### 단계

- [x] **1. `tests/node/domain-guides.test.mjs`를 먼저 쓴다.**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const directory = new URL('../../shared/skill/references/domains/', import.meta.url);
const DOMAINS = ['ai', 'backend', 'data', 'embedded', 'game', 'infra', 'library'];
const HEADINGS = ['Applies to', 'Settle in design', 'Checks and evidence', 'Hard to test first', 'Environment limits', 'Risks that need approval'];
const files = DOMAINS.map(name => `${name}.md`);
const read = name => fs.readFileSync(new URL(name, directory), 'utf8');

test('domain guides are eight short English files', () => {
  assert.deepEqual(fs.readdirSync(directory).sort(), [...files, 'common.md'].sort());
  for (const name of [...files, 'common.md']) {
    const text = read(name);
    assert.ok(Buffer.byteLength(text) <= 4000, `${name}: ${Buffer.byteLength(text)} bytes`);
    assert.doesNotMatch(text, /[ㄱ-ㆎ가-힣]/, name);
  }
});

test('every domain guide follows the shared outline and relaxes no rule', () => {
  for (const name of files) {
    const text = read(name);
    assert.match(text, /^# .+ guide\n\nThis guide adds to ARC rules and relaxes none of them\.\n/, name);
    assert.deepEqual((text.match(/^## .+$/gm) ?? []).map(line => line.slice(3)), HEADINGS, name);
    for (const section of text.split(/^## .+$/m).slice(1)) assert.ok(section.trim(), `${name}: empty section`);
  }
});

test('common.md links every domain guide and has no broken link', () => {
  const links = [...read('common.md').matchAll(/\]\(([^)]+)\)/g)].map(match => match[1]);
  assert.deepEqual([...new Set(links)].sort(), files);
  for (const link of links) assert.ok(fs.existsSync(new URL(link, directory)), link);
});
```

- [x] **2. RED를 확인한다.** `node --test tests/node/domain-guides.test.mjs`가 `ENOENT`로 실패한다.
- [x] **3. `common.md`를 쓴다.** 명세 6.2의 코드 블록 안을 글자 그대로 옮긴다. 바깥의 코드 블록 표시는 넣지 않는다.
- [x] **4. 분야별 7개를 쓴다.** 제목은 `# Game guide`, `# Data guide`, `# AI guide`, `# Backend guide`, `# Infrastructure guide`, `# Embedded guide`, `# Library guide`다. 다음 규칙을 따른다.
  - 6.1의 틀과 제목 순서를 그대로 쓴다.
  - 6.3 표의 각 행을 해당 제목 아래에 쓴다. 쉼표나 마침표로 나뉜 항목마다 글머리표 하나를 쓰고, 표의 순서를 지킨다.
  - `Applies to`는 한두 문장으로 쓴다.
  - `Hard to test first`에는 표의 항목 뒤에 `This creates no new TDD exemption; only the existing exemptions apply.`를 넣는다.
  - 표에 없는 도구 이름, 수치, 의무를 더하지 않는다.
  - 형식 예: 6.3 `game.md`의 `Environment limits`는 다음처럼 쓴다.

```markdown
## Environment limits

- A GPU, the editor GUI, an engine license or console hardware may be unavailable.
- Do not report software-rendered results as the performance of a real device.
```

- [x] **5. GREEN을 확인한다.** 같은 명령에서 3개 테스트가 통과한다.
- [x] **6. AC-11 대조표를 만든다.** 7개 분야 × 6개 제목의 42개 칸마다 6.3의 항목 수와 파일의 대응 줄 번호를 작업 보고에 적는다. 빠지거나 더한 항목은 0개여야 한다.

**완료 기준:** AC-10의 소스 부분, AC-11.

**필수 검사 (task Tester):**

| # | 명령 | 이유 |
|---|---|---|
| 1 | `node --test tests/node/domain-guides.test.mjs` | 구조, 크기, 언어, 링크 |
| 2 | `node --test tests/node/parallel-plan-contract.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs` | references 폴더를 읽는 테스트가 새 폴더를 받아들이는지 |
| 3 | `for f in game data ai backend infra embedded library; do printf '%s ' "$f"; wc -c < "shared/skill/references/domains/$f.md"; done` | Tester가 이 목록과 6.3 표로 AC-11을 독립적으로 대조한다 |

기대 결과: 1~2는 실패 0, 3은 모두 4,000 이하이며 대조에서 누락과 추가가 0개다.

**커밋 제목:** `feat(skill): 분야별 안내서 8개 추가`

---

## FD-03. 후속 수정 커밋 뒤의 status (W4)

**목표:** 검토한 후속 수정을 그대로 커밋하면 `status`가 `allow`다. 내용이 달라지면 지금처럼 hold된다.

**범위:** 명세 4절, 7절의 W4 문안, 9절의 두 번째 행.

**Files:**
- 변경: `src/runtime/verification.mts`, `src/runtime/evaluate.mts`
- 변경: `shared/skill/references/verification-common.md`(`:171`, `:192`)
- 변경: `tests/node/runtime-verification.test.mjs`, `runtime-cooperative.test.mjs`, `runtime-workflow.integration.test.mjs`, `runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `instruction-contracts.json`
- 변경 없음: `src/runtime/acceptance.mts`(필요한 기록을 이미 저장한다), `src/mcp/tools.mts`(`tasks`와 `final`만 고른다)

**Parallel:**
- Batch: B2
- After: FD-01
- Paths: `src/runtime/verification.mts`, `src/runtime/evaluate.mts`, `shared/skill/references/verification-common.md`, `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-cooperative.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `tests/node/fixtures/instruction-contracts.json`
- Shared: `lib/runtime/` (in-task), `shared/skill/runtime/` (in-task), `tests/node/runtime-versions.test.mjs` (in-task), `tests/node/fixtures/runtime-exports.json` (in-task), `tests/node/fixtures/instruction-contracts.json` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: FD-01과 같은 `readCooperativeChanges`를 고치고, index만 바뀐 사례에서 task 지문이 그대로라는 FD-01의 결과를 테스트가 쓴다.

**Interfaces:**
- 만듦: `committedFinalCorrection(state)` → `{parent, finalFingerprint}` 또는 `null`
- 만듦: `readCooperativeChanges`의 선택 키 `finalBeforeCommit`. 대상이 없으면 키가 없다.

**바뀌는 값을 고정하는 테스트:** `runtime-workflow.integration.test.mjs:200`(강화), `baselineHash`, `runtime-ts-contract.test.mjs`, `instruction-layout.test.mjs:107-109`(protected map의 `evaluate.mjs` 해시 2개).

### 단계

- [x] **1. 단위 테스트를 쓴다.** `runtime-verification.test.mjs`의 FD-01 테스트 뒤에 넣는다.

```js
test('changes report the final fingerprint from before a recorded correction commit',async t=>{
 const f=await documentSnapshotFixture(t,{'code.mjs':'code','plan.md':'plan','spec.md':'spec'}),{state}=f;
 state.tasks[0].paths=[path.join(f.root,'code.mjs')];
 state.target.head='a'.repeat(40);
 const reviewed=await f.read();
 assert.equal(Object.hasOwn(reviewed,'finalBeforeCommit'),false);
 state.tasks[0].followUp={findingIds:['F1']};
 state.target.head='b'.repeat(40);
 state.commits=[{taskId:'T1',commit:state.target.head,observationSource:'local-git',acceptanceId:'accept1'}];
 state.acceptances=[{id:'accept1',taskId:'T1',finalFingerprint:reviewed.final,descriptor:{parent:'a'.repeat(40)}}];
 const committed=await f.read();
 assert.notEqual(committed.final,reviewed.final);
 assert.equal(committed.finalBeforeCommit,reviewed.final);
 assert.deepEqual(api.committedFinalCorrection(state),{parent:'a'.repeat(40),finalFingerprint:reviewed.final});
 for(const mutate of [
  s=>{s.commits[0].observationSource='operator';},
  s=>{s.commits[0].commit='c'.repeat(40);},
  s=>{delete s.tasks[0].followUp;},
  s=>{s.commits[0].acceptanceId='missing';},
  s=>{delete s.acceptances[0].finalFingerprint;},
  s=>{delete s.acceptances[0].descriptor.parent;},
  s=>{s.commits=[];},
 ]){
  const changed=structuredClone(state);
  mutate(changed);
  assert.equal(api.committedFinalCorrection(changed),null);
 }
 await f.edit('code.mjs');
 assert.notEqual((await f.read()).finalBeforeCommit,reviewed.final);
});

test('only status may use the fingerprint from before the correction commit',async t=>{
 const resolved={status:'resolved',resolutionRef:'fix',resolutionActor:{id:'implementer2',role:'implementer'},changeFingerprint:hash};
 await t.test('correction recheck',()=>{
  const f=followUpFixture('final','review');
  f.evidence.changes.finalBeforeCommit=other;
  f.state.tasks.push(f.task);
  Object.assign(f.state.findings[0],resolved);
  f.request.arguments.findingIds=['F1'];
  assert.equal(gate(f).decision,'allow');
  f.request.arguments.changeFingerprint=other;
  assert.deepEqual(gate(f).ruleIds,['cooperative.verification-fingerprint']);
 });
 await t.test('initial final review',()=>{
  const f=fixture('final','review');
  f.evidence.changes.finalBeforeCommit=other;
  f.state.tasks[0].status='accepted';
  f.state.checks=[{id:'c1',scope:'task',taskId:'T1',operation:'check',status:'passed',verdict:'proven',resultRef:'tester',verificationActor:{id:'qa1',role:'tester'},descriptor:f.state.tasks[0].requiredChecks[0],changeFingerprint:hash}];
  const allowed=gate(f);
  assert.equal(allowed.decision,'allow',allowed.reason);
  f.request.arguments.changeFingerprint=other;
  assert.deepEqual(gate(f).ruleIds,['cooperative.verification-fingerprint']);
 });
 await t.test('finding resolution',()=>{
  const f=followUpFixture();
  f.evidence.changes.finalBeforeCommit=other;
  f.state.tasks.push(f.task);
  f.state.assignments.push({taskId:'FU1',agentId:'implementer2',status:'active',source:'operator-attested'});
  const data={action:'resolve',id:'F1',actor:{id:'implementer2',role:'implementer'},changeFingerprint:hash};
  f.request={requestId:'resolve:FU1',expectedRevision:1,actor:f.request.actor,operation:'verification-record',evidence:{kind:'finding',messageRef:'fix',data}};
  assert.equal(gate(f).decision,'allow');
  data.changeFingerprint=other;
  assert.deepEqual(gate(f).ruleIds,['cooperative.finding-resolution']);
 });
 await t.test('follow-up acceptance',async()=>{
  const {evaluateCooperativeAcceptance}=await import('../../lib/runtime/acceptance.mjs');
  const f=followUpFixture();
  f.evidence.changes.finalBeforeCommit=other;
  f.state.tasks.push(f.task);
  f.state.assignments.push({taskId:'FU1',agentId:'implementer2',status:'active',source:'operator-attested'});
  Object.assign(f.state.findings[0],resolved,{status:'closed',recheckRef:'review',recheckActor:{id:'reviewer1',role:'reviewer'}});
  const request={requestId:'accept',expectedRevision:1,actor:f.request.actor,taskId:'FU1',operation:'accept',arguments:{messageRef:'accepted',criteria:f.task.criteria,checkIds:[],findingIds:['F1'],changeFingerprint:hash}};
  const accept=()=>evaluateCooperativeAcceptance({state:f.state,request,evidence:f.evidence});
  assert.equal(accept().reason,'Actual Git target index diff and exact paths required','current evidence reaches the Git check');
  f.state.findings[0].changeFingerprint=other;
  const held=accept();
  assert.deepEqual(held.ruleIds,['cooperative.acceptance']);
  assert.equal(held.reason,'Exact criteria, current required Tester checks and closed findings required');
 });
});
```

- [x] **2. `status` hold 사례를 쓴다.** `runtime-cooperative.test.mjs:459` 뒤에 넣는다.

```js
test('status accepts a committed correction only as reviewed and accepted',async t=>{
 const {evaluateCooperative}=await import('../../lib/runtime/evaluate.mjs');
 const f=await committedWorkflow(t),state=await f.readState(),digest=n=>'sha256:'+String(n).repeat(64),reviewed=digest(4);
 state.tasks=[state.tasks[0],{...state.tasks[0],id:'FU1',requiredChecks:[],dependencies:['T1'],followUp:{findingIds:['F1']}}];
 state.commits[0].postCommitFingerprint=digest(6);
 state.commits.push({...state.commits[0],taskId:'FU1',requestId:'commit2',acceptanceId:'accept2',commit:state.target.head,paths:['fix.mjs'],postCommitFingerprint:digest(7)});
 state.acceptances.push({id:'accept2',taskId:'FU1',source:'operator-attested',finalFingerprint:reviewed,descriptor:{parent:'b'.repeat(40)}});
 state.checks.push({id:'review2',scope:'final',operation:'review',status:'passed',verdict:'proven',stale:false,descriptor:{kind:'source-review',paths:[f.cwd]},
  changeFingerprint:reviewed,verificationActor:{id:'reviewer',role:'reviewer'},resultRef:'review',source:'operator-attested'});
 const changes={tasks:{T1:digest(6),FU1:digest(7)},final:digest(5),finalBeforeCommit:reviewed};
 const status=(mutate=()=>{})=>{
  const input=structuredClone({state,changes});
  mutate(input);
  return evaluateCooperative({state:input.state,request:{command:'status'},evidence:{target:input.state.target,versions:input.state.versions,changes:input.changes}});
 };
 const accepted=status();
 assert.equal(accepted.decision,'allow',accepted.reason);
 for(const [name,mutate] of Object.entries({
  'files or index changed':({changes})=>{changes.finalBeforeCommit=digest(8);},
  'no recomputed fingerprint':({changes})=>{delete changes.finalBeforeCommit;},
  'another task committed last':({state})=>{state.commits.push({...state.commits[0],requestId:'commit3',commit:state.target.head});},
  'stale review':({state})=>{state.checks.at(-1).stale=true;},
  'review did not pass':({state})=>{state.checks.at(-1).status='failed';},
  'accepted fingerprint differs from the review':({state})=>{state.acceptances.at(-1).finalFingerprint=digest(8);},
  'reviewed fingerprint differs from the acceptance':({state})=>{state.checks.at(-1).changeFingerprint=digest(8);},
  'open finding':({state})=>{state.findings.push({id:'F2',scope:'final',origin:'final-review',status:'open'});},
 }))await t.test(name,()=>{
  const held=status(mutate);
  assert.equal(held.decision,'hold');
  assert.deepEqual(held.ruleIds,['cooperative.verification-stale']);
 });
});
```

- [x] **3. 통합 테스트를 쓴다.** `runtime-workflow.integration.test.mjs:200`을 `assert.equal(afterFix.decision,'allow',afterFix.reason);`로 바꾼다. `committedMultiPlanRepo` 뒤에 다음을 넣는다.

```js
async function reviewFinal(f,stage,verdict,findingIds){
 const changeFingerprint=(await f.status()).changeFingerprints.final;
 const data={scope:'final',actor:{id:'final-reviewer:'+stage,role:'reviewer'},descriptor:{kind:'source-review',paths:[f.root]},changeFingerprint};
 const intent=await f.invoke('prepare',{operation:'review',arguments:{...data,...(findingIds?{findingIds}:{})}});
 const passed=verdict==='proven';
 const out=await f.submit('result',{intentId:intent.requestId,result:{status:passed?'succeeded':'failed',messageRef:'final-review:'+stage,data:{...data,verdict}}});
 assert.equal(out.decision,passed?'allow':'hold',out.reason);
 return intent.requestId;
}
async function commitReviewedCorrection(f,id,staged=[]){
 const findingIds=[(await reviewFinal(f,id+':found','unmet'))+':failure'],filename=id+'.mjs';
 const {state}=await f.status();
 const task={id,paths:[path.join(f.root,filename),...f.documents.map(doc=>doc.path)],criteria:['corrected'],requiredChecks:[],dependencies:state.tasks.map(task=>task.id),
  approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,followUp:{findingIds}};
 await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:'+id,data:{kind:'task',task}}});
 const agentId=await f.assign(task);
 await f.write(filename,'export default "corrected";\n');
 f.git('add',filename,...staged);
 const {changeFingerprints}=await f.status();
 await f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve:'+id,data:{action:'resolve',id:findingIds[0],actor:{id:agentId,role:'implementer'},changeFingerprint:changeFingerprints.final}}});
 await reviewFinal(f,id+':recheck','proven',findingIds);
 const accepted=await f.invoke('prepare',{operation:'accept',taskId:id,arguments:{messageRef:'accepted:'+id,criteria:task.criteria,checkIds:[],findingIds,changeFingerprint:changeFingerprints.tasks[id]}});
 await f.commitTask(id,accepted.requestId);
 return changeFingerprints.final;
}
for(const count of [1,2])test(`W4: status allows ${count} reviewed correction commit(s)`,multiPlanGit,async t=>{
 const {f}=await committedMultiPlanRepo(t);
 for(let index=1;index<=count;index++){
  const staged=index===1?['plan-a.md']:[];
  if(staged.length)await f.write('plan-a.md','- [x] alpha-T1\n');
  const reviewed=await commitReviewedCorrection(f,'FU'+index,staged);
  const status=await f.status();
  assert.notEqual(status.changeFingerprints.final,reviewed);
  assert.equal(status.decision,'allow',status.reason);
 }
});
test('W4: changes after the reviewed correction commit are held',multiPlanGit,async t=>{
 const {f}=await committedMultiPlanRepo(t);
 await commitReviewedCorrection(f,'FU1');
 const rules=async()=>{const {decision,ruleIds}=await f.status();return decision==='allow'?[]:ruleIds;};
 assert.deepEqual(await rules(),[]);
 await f.write('stray.mjs','stray\n');
 assert.deepEqual(await rules(),['cooperative.verification-stale']);
 await fs.rm(path.join(f.root,'stray.mjs'));
 assert.deepEqual(await rules(),[]);
 f.git('update-index','--chmod=+x','alpha-T1.mjs');
 assert.deepEqual(await rules(),['cooperative.verification-stale']);
 f.git('update-index','--chmod=-x','alpha-T1.mjs');
 assert.deepEqual(await rules(),[]);
 f.git('commit','--allow-empty','-qm','outside');
 assert.deepEqual(await rules(),['cooperative.target']);
});
```

- [x] **4. RED를 확인한다.** 새 단위 테스트는 `committedFinalCorrection`이 없어 실패하고, `:200`의 review 사례와 `W4:` 테스트는 `cooperative.verification-stale`로 실패한다. "only status may use…" 테스트는 기존 동작을 고정하므로 처음부터 통과할 수 있다. 작업 보고에 그렇게 적는다.

- [x] **5. `verification.mts`를 고친다.** `readCooperativeChanges` 앞에 넣는다.

```ts
/** The latest commit, when it is a reviewed final correction: its parent HEAD and the accepted final fingerprint. */
export function committedFinalCorrection(state:JsonInput){
 const commit=state.commits?.at(-1);
 if(commit?.observationSource!=='local-git'||commit.commit!==state.target.head)return null;
 if(!state.tasks.find((task:JsonInput)=>task.id===commit.taskId)?.followUp)return null;
 const acceptance=state.acceptances?.find((entry:JsonInput)=>entry.id===commit.acceptanceId);
 const parent=acceptance?.descriptor?.parent,finalFingerprint=acceptance?.finalFingerprint;
 return text(parent)&&hash(finalFingerprint)?{parent,finalFingerprint}:null;
}
```

`readCooperativeChanges`의 마지막 `return`을 다음으로 바꾼다.

```ts
 const finalFingerprint=(target:JsonInput)=>fingerprintRequest({scope:'final',target,index:indexRows.filter(includes),rows:rows.filter(includes)});
 const correction=committedFinalCorrection(state);
 return {tasks,taskSnapshots,final:finalFingerprint(state.target),transitionSnapshot,
  ...(correction?{finalBeforeCommit:finalFingerprint({...state.target,head:correction.parent})}:{})};
```

- [x] **6. `evaluate.mts`를 고친다.** `./verification.mjs` import에 `committedFinalCorrection`을 더한다. `:158` 앞에 넣는다.

```ts
 const correction=request.command==='status'?committedFinalCorrection(state):null;
 const currentCheck=(c:Dict)=>c.scope!=='final'?c.changeFingerprint===evidence.changes?.tasks?.[c.taskId]
  :c.changeFingerprint===evidence.changes?.final||c.operation==='review'&&correction!==null&&
   c.changeFingerprint===correction.finalFingerprint&&evidence.changes?.finalBeforeCommit===correction.finalFingerprint;
```

`:163`의 `c.changeFingerprint!==(c.scope==='final'?evidence.changes?.final:evidence.changes?.tasks?.[c.taskId])`를 `!currentCheck(c)`로 바꾼다. 같은 줄의 다른 조건은 바꾸지 않는다.

- [x] **7. 지침을 고친다.** 명세 7절의 `verification-common.md:171`과 `:192` 행을 적용한다.
- [x] **8. 고정값을 갱신한다.** 빌드 뒤 `runtime-exports.json`의 `verification.mjs`에 `committedFinalCorrection`을 넣고 `baselineHash`를 실제 값으로 바꾼다. `shasum -a 256 lib/runtime/evaluate.mjs shared/skill/runtime/evaluate.mjs`의 값으로 `instruction-contracts.json` protected map의 두 해시만 바꾼다. 기존 값의 표기 형식을 유지한다.
- [x] **9. GREEN을 확인한다.** 필수 검사를 실행한다. `rg -n 'finalBeforeCommit' src`의 결과는 `verification.mts`의 반환 1곳과 `evaluate.mts`의 비교 1곳뿐이어야 한다.

**완료 기준:** AC-4, AC-6, AC-7. AC-8 중 W4 문안.

**필수 검사 (task Tester):**

| # | 명령 | 이유 |
|---|---|---|
| 1 | `node scripts/build.mjs` | 새 runtime 생성 |
| 2 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | 비교, 네 사용처, 해시, export |
| 3 | `ARC_MCP_SYSTEM=off ARC_RUN_GIT_INTEGRATION=1 node --test --test-concurrency=2 tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-git.integration.test.mjs` | 실제 커밋 뒤의 status |
| 4 | 지침 계약 묶음의 두 명령 | protected 해시와 지침 |
| 5 | `node tests/node/fixtures/rule-pins.mjs check` | RP-414, 416, 430, 483, 1006, 1021 유지 |
| 6 | `git diff --exit-code e647190175a861519d718fc053bc77a58e5c6b0d -- tests/node/fixtures/rule-pins.json` | 이 시점까지 pin을 바꾸지 않았음을 확인 |
| 7 | `ARC_MCP_SYSTEM=off node --test tests/node/mcp-build.test.mjs tests/node/safe-fs-no-follow.test.mjs tests/node/related-tests.test.mjs` | runtime 원본 폴더를 읽는 테스트 |

기대 결과: 모두 종료 코드 0. 3번에서 `W4:` 테스트 3개가 skip이 아니다.

**커밋 제목:** `fix(runtime): 검토한 후속 수정을 커밋한 뒤 status hold 해소`

---

## FD-04. routing 역할 파일의 revision 줄 (W2)

**목표:** 네 형식의 routing 역할 파일 본문에 revision 줄이 정확히 한 번 있다. Orchestrator가 결과와 비교하는 규칙이 있다.

**범위:** 명세 5절, 7절의 `coordination-common.md:241` 행, 9절의 W2 행.

**Files:**
- 변경: `src/runtime/role-dispatch-policy.mts`, `lib/platforms/formats/markdown.mjs`, `toml.mjs`, `gemini-markdown.mjs`, `grok-markdown.mjs`
- 변경: `shared/skill/references/coordination-common.md`(`:241`)
- 변경: `tests/node/platform-registry.test.mjs`, `gemini-platform.test.mjs`, `grok-platform.test.mjs`, `grok-bridge.test.mjs`, `role-routing-install.test.mjs`, `runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- 변경 없음: `lib/platforms/formats/codex-markdown.mjs`(이미 여러 줄 문자열을 만든다), `src/runtime/role-bridge-args.mts`(본문을 그대로 읽는다), `lib/installer/role-routing.mjs`(이름을 바꾼 뒤의 바이트로 해시한다)

**Parallel:**
- Batch: B3
- After: FD-03
- Paths: `src/runtime/role-dispatch-policy.mts`, `lib/platforms/formats/markdown.mjs`, `lib/platforms/formats/toml.mjs`, `lib/platforms/formats/gemini-markdown.mjs`, `lib/platforms/formats/grok-markdown.mjs`, `shared/skill/references/coordination-common.md`, `tests/node/platform-registry.test.mjs`, `tests/node/gemini-platform.test.mjs`, `tests/node/grok-platform.test.mjs`, `tests/node/grok-bridge.test.mjs`, `tests/node/role-routing-install.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `lib/runtime/` (in-task), `shared/skill/runtime/` (in-task), `tests/node/runtime-versions.test.mjs` (in-task), `tests/node/fixtures/runtime-exports.json` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: `baselineHash`는 모든 runtime 파일을 묶은 값 하나라서 FD-03의 최종 runtime 위에서만 맞게 계산된다.

**Interfaces:** `revisionBodyLine(revision)` → 명세 5.1의 한 줄. 형식 파일 네 개와 테스트가 쓴다.

**바뀌는 값을 고정하는 테스트:** `platform-registry.test.mjs:298-303`, `gemini-platform.test.mjs:249,251`, `grok-platform.test.mjs:121`, `grok-bridge.test.mjs:158,222,275`, `baselineHash`, `runtime-ts-contract.test.mjs`. `bridge-args-golden.test.mjs`는 bridge 인자를 고정하므로 바뀌지 않아야 한다.

### 단계

- [x] **1. 테스트를 먼저 쓴다.**

`platform-registry.test.mjs:298-299`를 다음으로 바꾼다. `:300-303`은 그대로 둔다.

```js
    const line = 'ARC routing revision: `rev-1`. Write `arc-routing rev: rev-1` as the first line of your final report.';
    const source = id === 'codex' ? 'name = "arc_planner" # keep\r\ndescription = "Plan" # note\r\ndeveloper_instructions = """\r\nbody\r\n"""\r\n' : '---\r\nname: arc-planner\r\ndescription: Plan\r\n---\r\nbody\r\n';
    const expected = id === 'codex' ? `name = "arc_routing_planner" # keep\r\ndescription = "Plan [arc-routing rev rev-1]" # note\r\ndeveloper_instructions = """\r\n${line}\r\n\r\nbody\r\n"""\r\n` : `---\r\nname: arc-routing-planner\r\ndescription: Plan [arc-routing rev rev-1]\r\n---\r\n\r\n${line}\r\nbody\r\n`;
```

`:303` 뒤에 넣는다.

```js
    if (id === 'codex') assert.throws(() => p.profiles.renameForRouting(Buffer.from('name = "arc_planner"\ndescription = "Plan"\ndeveloper_instructions = "body"\n'), 'arc_planner', 'rev-1'), {name: 'TargetConfigurationError', message: 'Composite revision cannot be tagged'});
```

`gemini-platform.test.mjs`에서 `revisionBodyLine`을 `../../lib/runtime/role-dispatch-policy.mjs`에서, `parseCompositeProfile`을 `../../lib/runtime/role-bridge-args.mjs`에서 import한다. 이미 있는 import는 이름만 더한다. `:249`와 `:251`을 다음으로 바꾼다.

```js
    const line = revisionBodyLine('rev-1'), fence = `${eol}---${eol}`, inserted = `${eol}${line}${eol}`;
    assert.equal(routed.toString(), rendered.toString().replace(`name: arc-${suffix}`, `name: arc-routing-${suffix}`).replace('description: Role instructions', 'description: Role instructions [arc-routing rev rev-1]').replace(fence, () => fence + inserted));
    assert.equal(routed.toString().split(line).length - 1, 1);
    assert.equal(parseCompositeProfile('gemini', routed).instructions.split(line).length - 1, 1);
```

```js
    assert.equal(routed.toString().replace(inserted, '').replace(`name: arc-routing-${suffix}`, `name: arc-${suffix}`).replace(' [arc-routing rev rev-1]', ''), rendered.toString());
```

`grok-platform.test.mjs`에도 같은 두 import를 넣고 `:121`을 다음으로 바꾼다.

```js
    const line = revisionBodyLine('t3-revision'), inserted = `${eol}${line}${eol}`;
    assert.equal(routing.toString().split(line).length - 1, 1);
    assert.equal(parseCompositeProfile('grok', routing).instructions.split(line).length - 1, 1);
    assert.ok(routing.toString().includes(`${eol}---${eol}${inserted}`));
    assert.deepEqual(format.render(routing.toString().replace(inserted, '').replace('name: arc-routing-planner', 'name: arc-planner').replace(' [arc-routing rev t3-revision]', ''), 'arc_planner', setting), rendered);
```

`grok-bridge.test.mjs`는 `:15` import에 `revisionBodyLine`을 더하고 세 기대값의 앞에만 새 줄을 넣는다. 전체 문자열의 정확한 비교는 유지한다.

```js
// :158, :222
`\n${revisionBodyLine('t12')}\nPrivate role instructions\n\n\nPrivate task brief`
// :275
`\n${revisionBodyLine('t12')}\nPrivate role instructions\n`
```

`role-routing-install.test.mjs`의 `:12` import에 `revisionBodyLine`을 더하고 `parseCompositeProfile`을 import한다. `:71` 뒤에 넣는다.

```js
  const bodyLine = revisionBodyLine(rev);
  for (const [platform, bytes] of [['codex', codexQa], ['claude', claudeBytes]]) {
    assert.equal(bytes.toString('utf8').split(bodyLine).length - 1, 1, platform);
    assert.equal(parseCompositeProfile(platform, bytes).instructions.split(bodyLine).length - 1, 1, platform);
  }
```

`:109`의 반복문을 다음으로 바꾼다.

```js
    for (const [name, bytes] of rendered) for (const text of ['[arc-routing rev', 'ARC routing revision:']) assert.ok(!bytes.toString('utf8').includes(text), name);
```

- [x] **2. RED를 확인한다.** `ARC_MCP_SYSTEM=off node --test tests/node/platform-registry.test.mjs tests/node/gemini-platform.test.mjs tests/node/grok-platform.test.mjs tests/node/role-routing-install.test.mjs`. platform-registry는 기대 바이트 차이로, 나머지는 `revisionBodyLine` export가 없어서 실패한다.

- [x] **3. `role-dispatch-policy.mts`의 `revisionTag` 뒤에 넣는다.**

```ts
export const revisionBodyLine = (revision:unknown) => `ARC routing revision: \`${revision}\`. Write \`arc-routing rev: ${revision}\` as the first line of your final report.`;
```

- [x] **4. `markdown.mjs`와 `toml.mjs`를 고친다.** 두 파일의 import를 `import {revisionBodyLine, revisionTag} from '../../runtime/role-dispatch-policy.mjs';`로 바꾼다. `tagDescription`의 `return lines.join('\n');` 앞에 넣는다.

`markdown.mjs`:

```js
 if(end<0)fail('Composite revision cannot be tagged');
 const cr=lines[end].endsWith('\r')?'\r':'';
 lines.splice(end+1,0,cr,`${revisionBodyLine(revision)}${cr}`);
```

`toml.mjs`:

```js
 if(!/^developer_instructions[ \t]*=[ \t]*"""\r?$/.test(lines[end]??''))fail('Composite revision cannot be tagged');
 const cr=lines[end].endsWith('\r')?'\r':'';
 lines.splice(end+1,0,`${revisionBodyLine(revision)}${cr}`,cr);
```

- [x] **5. `gemini-markdown.mjs`와 `grok-markdown.mjs`를 고친다.** import에 `revisionBodyLine`을 더하고 `renameForRouting`의 마지막 `return`을 다음으로 바꾼다.

```js
  const start = text.indexOf('\n') + 1;
  const rest = text.slice(start + header.length).replace(/^\r?\n---(\r?\n)/, (fence, eol) => `${fence}${eol}${revisionBodyLine(revision)}${eol}`);
  return Buffer.from(text.slice(0, start) + renamed + rest);
```

- [x] **6. 지침을 고친다.** 명세 7절의 `coordination-common.md:241` 행을 그 항목 끝에 더한다.
- [x] **7. 고정값을 갱신한다.** `runtime-exports.json`의 `role-dispatch-policy.mjs`에서 `reason`과 `revisionTag` 사이에 `revisionBodyLine`을 넣는다. 빌드 뒤 `baselineHash`를 실제 값으로 바꾼다.
- [x] **8. GREEN을 확인한다.** 필수 검사를 실행한다.

**완료 기준:** AC-9. AC-8 중 W2 문안.

**필수 검사 (task Tester):**

| # | 명령 | 이유 |
|---|---|---|
| 1 | `node scripts/build.mjs` | 새 export 생성 |
| 2 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/platform-registry.test.mjs tests/node/gemini-platform.test.mjs tests/node/grok-platform.test.mjs tests/node/role-routing-install.test.mjs tests/node/targets.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | 네 형식, 설치, marker, 해시 |
| 3 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs tests/node/grok-composite.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/role-supervisor-descendants.test.mjs` | 역할 본문을 읽는 bridge. golden은 바뀌지 않아야 한다 |
| 4 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs` | `run-suites.mjs`가 순차 실행하는 두 파일 |
| 5 | 지침 계약 묶음의 두 명령 | 바뀐 지침과 형식 파일 |
| 6 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/codex-markdown.test.mjs tests/node/preset.test.mjs tests/node/profile-render.test.mjs tests/node/watch-markdown.test.mjs tests/node/uninstall.test.mjs tests/node/upgrade-state.test.mjs tests/node/mcp-build.test.mjs tests/node/safe-fs-no-follow.test.mjs tests/node/related-tests.test.mjs` | 형식 파일과 runtime 원본을 읽는 나머지 테스트 |

기대 결과: 모두 실패 0. `git diff --name-only`에 `bridge-args` fixture가 없다.

**커밋 제목:** `feat(routing): 역할 본문에 프로필 revision 줄 추가`

---

## FD-05. 안내서 연결과 운영 문서 (W3, W2)

**목표:** 설계와 Small 설명 전에 안내서를 고르고 역할에 전달하는 규칙을 넣는다. 운영 문서 두 판이 새 동작을 설명한다.

**범위:** 명세 6.4, 7절의 남은 행과 운영 문서 표.

**Files:**
- 변경: `shared/skill/references/verification-common.md`(`:25`의 두 행), `coordination-common.md`(`:63-70` 목록, `:333`의 문장 하나), `planning-common.md`(`:179`)
- 변경: `docs/harness-operation-ko.md`, `docs/harness-operation.md`
- 변경: `tests/node/fixtures/rule-pins.json`(`RP-973`의 `text`)
- 변경 없음: 네 `SKILL.md`(크기 제한에 가까워 연결 문장을 `planning-common.md`에 둔다), README(설명 범위가 같다)

**Parallel:**
- Batch: B4
- After: FD-01, FD-02, FD-03, FD-04
- Paths: `shared/skill/references/verification-common.md`, `shared/skill/references/coordination-common.md`, `shared/skill/references/planning-common.md`, `docs/harness-operation-ko.md`, `docs/harness-operation.md`, `tests/node/fixtures/rule-pins.json`
- Shared: `tests/node/fixtures/rule-pins.json` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: 링크가 FD-02의 `domains/common.md`를 가리킨다. `verification-common.md`와 `coordination-common.md`는 FD-01, FD-03, FD-04가 먼저 고치며, 운영 문서는 FD-01과 FD-04의 확정된 동작을 설명한다.

**Interfaces:** FD-02의 `domains/common.md` 경로를 쓴다. 새 계약은 만들지 않는다.

**바뀌는 값을 고정하는 테스트:** `rule-pins.json`의 `RP-973`(`verification-common.md:25`), `rule-pins.test.mjs`. 운영 문서를 읽는 테스트는 1단계에서 확인한다.

### 단계

- [x] **1. 운영 문서를 읽는 테스트를 찾는다.** `node scripts/related-tests.mjs docs/harness-operation.md docs/harness-operation-ko.md`를 실행하고 출력을 작업 보고에 적는다. Deferred Artifacts에 없는 파일은 이 task의 검사 묶음에 더한다. 계획 검토 때 실행한 결과는 0개였다.
- [x] **2. `verification-common.md:25`를 고친다.** 명세 7절의 두 행(목록 교체, 문장 추가)을 적용한다.
- [x] **3. RED를 확인한다.** `node tests/node/fixtures/rule-pins.mjs check`가 `RP-973` 하나만 실패로 보고해야 한다. 다른 ID가 나오면 멈춘다.
- [x] **4. `RP-973`을 갱신한다.** `rg -n -A4 '"RP-973"' tests/node/fixtures/rule-pins.json`으로 현재 `text`를 읽는다. 그 문장에서 괄호 안 목록만 명세의 새 목록으로 바꾼 값을 `node tests/node/fixtures/rule-pins.mjs set RP-973 '<새 text>'`로 넣는다. 다시 `check`를 실행하면 통과한다.
- [x] **5. 나머지 연결 문장을 넣는다.** `coordination-common.md`의 `:63-70` 목록 끝에 `Domain guides` 항목을 더하고, `planning-common.md:179`의 첫 문장 뒤에 명세의 문장을 더한다. FD-01이 `coordination-common.md:333` 끝에 넣은 `Orchestrator also stages nothing there: …` 문장은 명세 v2의 문장으로 바꾼다.
- [x] **6. 운영 문서 두 판을 고친다.** 명세 7절의 운영 문서 표 3행을 적용한다. 새 절은 UI 스킬 절(`:262-266`) 뒤, 다음 제목 앞에 둔다. 두 판의 위치와 문단 수를 같게 한다.
- [x] **7. 명세 7절 전체를 대조한다.** 표의 지침 17행과 운영 문서 3행마다 파일과 줄 번호를 작업 보고에 적는다. 교체 전의 문장이 남아 있지 않아야 한다.

**완료 기준:** AC-8 전체. `rg -n 'domains/common\.md' shared/skill/references`에서 링크가 3개이고 모두 있는 파일을 가리킨다.

**필수 검사 (task Tester):**

| # | 명령 | 이유 |
|---|---|---|
| 1 | `node tests/node/fixtures/rule-pins.mjs check` | `RP-973`과 나머지 pin |
| 2 | 지침 계약 묶음의 두 명령과 `node --test tests/node/domain-guides.test.mjs` | 지침 구조와 링크 대상 |
| 3 | `git diff --unified=0 e647190175a861519d718fc053bc77a58e5c6b0d -- tests/node/fixtures/rule-pins.json` | `RP-973`의 `text`만 바뀌었는지 |
| 4 | `git diff --stat e647190175a861519d718fc053bc77a58e5c6b0d -- shared/skill/references docs/harness-operation-ko.md docs/harness-operation.md` | 명세 7절과의 대조 대상 |

기대 결과: 1~2는 실패 0, 3은 `RP-973`의 한 값만 다르다. Tester는 4번 파일의 diff를 명세 7절과 한 행씩 대조한다.

**커밋 제목:** `docs(skill): 분야별 안내서 선택과 전달 규칙 연결`

---

## FD-06. 생성물 갱신과 통합 확인

**목표:** 미뤄 둔 생성물을 한 번 만들고, 설치 결과와 전체 크기와 변경 범위를 확인한다.

**범위:** 생성물 3개. 원본 파일은 고치지 않는다.

**Files:**
- 변경: `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`, `MANIFEST.sha256`
- 변경 없음: `tests/node/fixtures/pinned-outputs.json`(목록 항목이 같다)

**Parallel:**
- Batch: B5
- After: FD-01, FD-02, FD-03, FD-04, FD-05
- Paths: `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`, `MANIFEST.sha256`
- Shared: none
- Serial reason: 세 파일은 앞의 모든 task가 바꾼 바이트의 해시를 담으므로 원본이 모두 확정된 뒤에 만들어야 한다.

**Interfaces:** 없음.

**바뀌는 값을 고정하는 테스트:** Deferred Artifacts의 목록 전부.

### 단계

- [x] **1. 바뀔 항목을 먼저 본다.** `node scripts/build.mjs` 뒤 `npm run check:baselines`를 실행한다. 실패가 정상이다. 차이는 다음 원본에서만 나와야 한다.
  - 지침 5개: `verification-common.md`, `handoff-common.md`, `cooperative-cli.md`, `coordination-common.md`, `planning-common.md`
  - `references/domains/`의 8개
  - runtime 4개: `verification.mjs`, `cooperative.mjs`, `evaluate.mjs`, `role-dispatch-policy.mjs`
  - routing 역할 파일의 본문 줄
  - 그 밖의 파일이 있으면 갱신하지 말고 멈춘다.
- [x] **2. 다시 만든다.** `npm run update:baselines`를 실행하고 이어서 `node scripts/update-manifest.mjs`를 실행한다. `rendering-baseline.json`에 차이가 없으면 그대로 두고 그 사실을 보고한다.
- [x] **3. 설치 결과의 안내서를 확인한다.** 아래 첫 명령은 이름 8개를 같은 횟수로 보여야 한다. 그 횟수는 둘째 명령의 값과 같아야 한다.

```bash
rg -o 'references/domains/[a-z]+\.md' tests/node/fixtures/installed-layout-golden.json | sort | uniq -c
rg -o 'references/verification-common\.md' tests/node/fixtures/installed-layout-golden.json | wc -l
```

- [x] **4. 지침 크기를 잰다.** 기준값과의 차이가 플랫폼마다 0 이상 2,000 이하여야 한다. 명세의 계산값은 1,827이다.

```bash
for p in claude:544267 codex:540989 gemini:541274 grok:542788; do
  name=${p%%:*}; base=${p##*:}
  size=$(find "$name/skill/references" shared/skill/references -name '*.md' -not -path '*/domains/*' -print0 | xargs -0 cat | wc -c)
  echo "$name $size $((size - base))"
done
```

- [x] **5. 변경 범위를 확인한다.** `git diff --name-only e647190175a861519d718fc053bc77a58e5c6b0d`의 결과에 현재 작업의 파일을 더해, 명세 8.1의 파일과 명세, 계획 문서만 있는지 본다. 네 `SKILL.md`와 8.2의 파일이 없어야 한다.

**완료 기준:** AC-10의 설치 부분, AC-12, AC-13, AC-14.

**필수 검사 (task Tester):**

| # | 명령 | 이유 |
|---|---|---|
| 1 | `npm run check:baselines` | golden, 렌더링 기준, rule pin |
| 2 | `npm run check:manifest` | MANIFEST |
| 3 | `npm run check:role-policy` | 역할 정책 불변 |
| 4 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs tests/node/domain-guides.test.mjs` | 생성물을 고정하는 테스트 |
| 5 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-ts-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/runtime-versions.test.mjs tests/node/rule-pins.test.mjs` | AC-14의 나머지 고정값 |
| 6 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/management-operations.test.mjs tests/node/upgrade-harness.test.mjs tests/node/legacy-profile-cleanup.test.mjs tests/node/gemini-install.test.mjs tests/node/grok-install.test.mjs tests/node/package-references.test.mjs` | 설치 코드가 새 폴더와 routing 줄을 받아들이는지 |
| 7 | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -v -s tests -p "test_arc_policy.py"` | MANIFEST와 정책 |
| 8 | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -v -s tests -p "test_claude_payload.py"` | Claude 설치 내용 |

3~5단계의 측정도 Tester가 다시 실행한다. 기대 결과: 모두 실패 0. Python은 실행한 테스트 수가 0보다 크다.

계획 검토 때 임시 복사본에 안내서 파일 하나를 더하고 생성물을 갱신해 6번 가운데 `package-references`, `management-operations`, `gemini-install`, `grok-install`과 golden, manifest 테스트를 실행했다. 173개가 통과했고, golden에는 새 파일이 `verification-common.md`와 같은 16회 나타났다.

**Hold:** 설치 코드가 `references/domains/`를 거부하면 멈춘다. 설치 코드 변경은 명세 8.2의 범위 밖이다.

**커밋 제목:** `chore(manifest): 바뀐 지침과 runtime에 맞춰 생성물 갱신`

---

## FD-07. 최종 검토 지적 수정 (F1, F2, F3, F4)

**목표:** `core.fileMode=false`에서 검사하지 않은 실행 권한이 수락되지 않게 하고, 먼저 stage해야 하는 경로를 지침에 모두 적는다. 최종 검토 뒤의 후속 task다.

**Files:**
- 변경: `src/runtime/verification.mts`, `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`, `tests/node/runtime-versions.test.mjs`, `shared/skill/references/verification-common.md`
- 생성물: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B6
- After: FD-06
- Paths: 위 파일 전부
- Shared: none
- Serial reason: 앞의 task가 바꾼 파일을 다시 고친다.

### 단계

- [x] **1. 실패하는 테스트를 먼저 쓴다.**
  - 단위(`runtime-verification.test.mjs`): `core.fileMode=false`에서 내용만 바꾼 기존 파일, 새 파일, 이미 `100755`인 파일의 task 지문이 stage 전, 후, 커밋 후에 같다. `git update-index --chmod`로 실행 권한을 더하거나 빼면 task 지문이 달라진다. `core.fileMode=true`에서는 index 권한만 바뀌어도 task 지문이 그대로이고 행에 `indexMode`가 없다. 설정이 없을 때는 `true`와 같다. 설정 조회가 종료 코드 1이 아닌 값으로 실패하면 오류다. `final`과 `transitionSnapshot`에 `indexMode`가 들어가지 않는다.
  - 통합(`runtime-workflow.integration.test.mjs`): `W1: acceptance is held`에 `core.fileMode=false`에서 검사 뒤 권한을 더한 사례와 뺀 사례를 더한다. 같은 설정에서 권한을 먼저 stage하고 검사하면 수락과 커밋이 되고 커밋 뒤 지문이 같은 사례도 더한다.
- [x] **2. RED를 확인한다.** 새 권한 사례가 수락되거나 지문이 같아서 실패해야 한다.
- [x] **3. 명세 3.2의 실행 권한 처리를 구현한다.** 새 export를 만들지 않는다. 명세 8.2의 파일은 고치지 않는다.
- [x] **4. 지침을 고친다.** `verification-common.md:161`의 `Before sampling it, …` 문장을 명세 7절의 새 문장으로 바꾼다.
- [x] **5. 고정값과 생성물을 갱신한다.** `runtime-versions.test.mjs`의 `baselineHash`를 새 값으로 바꾸고, `node scripts/build.mjs`, `npm run update:baselines`, `node scripts/update-manifest.mjs`를 차례로 실행한다. golden의 차이는 `verification-common.md`뿐이고, MANIFEST의 차이는 `verification-common.md`와 `verification.mjs` 두 곳뿐이어야 한다.
- [x] **6. 관련 테스트를 실행하고 지침 크기를 잰다.** 플랫폼별 증가는 1,908바이트여야 한다.
- [x] **7. 재검토 지적 F3을 고친다.** `verification-common.md:161`의 `or a mode change when`을 명세 7절의 새 문안 `or a mode change or executable rename when`으로 바꾸고, 5단계의 생성 명령을 다시 실행한다. runtime과 테스트 코드는 바꾸지 않는다. 지침 계약 묶음과 FD-06의 필수 검사 1~5, 7~8을 다시 실행한다. 플랫폼별 증가는 1,929바이트여야 한다.
- [x] **8. 재검토 지적 F4를 고친다.** Orchestrator가 명세 3.4의 실행 파일 이름 변경 절차만 고친다. 지침, 코드, 생성물은 바꾸지 않으므로 테스트를 다시 실행하지 않는다.

**완료 기준:** FD-07-filemode-red-green, FD-07-wording-matches-spec, FD-07-checks-pass. AC-1~AC-7, AC-12~AC-14를 계속 만족한다.

**검사(Implementer):** `runtime-verification`, `runtime-cooperative`, `runtime-target-preparation`, `runtime-git-evidence`, `runtime-versions`, `runtime-ts-contract`, 실제 Git 통합 3개 파일, 지침 계약 묶음, FD-06의 필수 검사 1~5와 7~8. `scripts/related-tests.mjs`로 빠진 테스트가 없는지 확인한다.

Tester는 배정하지 않는다. 같은 최종 Reviewer가 같은 `paths`로 다시 확인한다.

**커밋 제목:** `fix(runtime): 실행 권한을 무시하는 저장소의 수락 우회 차단`

---

## 완료 기준 추적

| AC | task | 확인 |
|---|---|---|
| AC-1 | FD-01 | 단위(실제 임시 Git) |
| AC-2 | FD-01 | 통합 `W1: acceptance is held` 4개 |
| AC-3 | FD-01 | `runtime-cooperative`의 version transition 테스트 6개 |
| AC-4 | FD-03 | 네 사용처 단위 테스트, rule pin |
| AC-5 | FD-01 | 통합 `W1: two unstaged tasks` |
| AC-6 | FD-03 | 통합 `W4: status allows` 1회와 2회 |
| AC-7 | FD-03 | 단위 hold 사례 8개, 통합 `W4: changes after` |
| AC-8 | FD-01, FD-03, FD-04, FD-05 | 7절 대조, stage 문장 검색, rule pin |
| AC-9 | FD-04 | 네 형식과 설치 테스트 |
| AC-10 | FD-02, FD-06 | 소스 구조, 설치 결과 |
| AC-11 | FD-02 | 6.3과 파일의 42칸 대조 |
| AC-12 | FD-06 | 바이트 합계, `SKILL.md` diff 없음 |
| AC-13 | FD-06 | 변경 파일 목록 |
| AC-14 | FD-06 | 고정값 검사 전부 |

## 최종 검증

모든 task를 수락하고 커밋한 뒤 진행한다.

**전체 회귀:** 이 계획은 필수로 정하지 않는다. 최종 Tester를 배정하기 전에 Orchestrator가 사용자에게 실행 여부를 묻는다.

**임시 판단:** 공용 runtime과 네 플랫폼의 역할 파일이 바뀌므로 영향이 넓다. 전체 회귀를 하지 않을 때는 아래 묶음으로 대신한다. 바뀐 네 runtime 모듈, 네 형식 파일, 지침, 설치 결과를 각각 직접 읽는 테스트가 모두 들어 있다.

**최종 Tester 묶음**

| 묶음 | 내용 | 출처 |
|---|---|---|
| F1 | 빌드, FD-01과 FD-03의 단위 테스트와 실제 Git 통합 테스트 | FD-01, FD-03 |
| F2 | FD-04의 필수 검사 2~4와 6 | FD-04 |
| F3 | FD-02와 FD-05의 테스트, 지침 계약 묶음, Python 전체, `rule-pins.mjs check`, `check:role-policy`, `check:baselines`, `check:manifest` | FD-02, FD-05, FD-06 |
| F4 | FD-06의 필수 검사 4~6 | FD-06 |
| F5 | Deferred Artifacts에 적힌 설치 계열 중 F4에 없는 파일: `management-status`, `upgrade-snapshot-scope`, `legacy-parity`, `hardcoding-residual`, `install-mode*`, `runtime-core`, `mcp-env`, `mcp-lifecycle`, `mcp-management`, `mcp-server-process`, `mcp-tools`, `consumer`, `package`, `release-artifact*`, `tui-package-consumer`, `npm-publish-workflow`, `superpowers-lifecycle`, `skills-updater` | runtime과 설치 내용의 소비자 |

묶음마다 따로 배정할 수 있다. F5는 60분을 넘을 것 같으면 `install-mode*`와 나머지로 나눈다. 동시 실행은 4 이하로 한다.

**task 사이에 겹치는 파일:** `verification.mts`, `runtime-verification.test.mjs`, `runtime-cooperative.test.mjs`, `runtime-workflow.integration.test.mjs`(FD-01, FD-03), `verification-common.md`(FD-01, FD-03, FD-05), `coordination-common.md`(FD-01, FD-04, FD-05), `runtime-versions.test.mjs`와 `runtime-exports.json`(FD-01, FD-03, FD-04). F1~F3이 최종 상태에서 다시 확인한다.

**행동 확인**

| ID | 확인 | 도구와 조건 |
|---|---|---|
| B-1 | 임시 Git 저장소에서 두 task를 stage 없이 검사하고 차례로 커밋한다. 이어서 후속 수정을 검토하고 커밋한 뒤 `status`를 읽는다 | F1의 `W1:`과 `W4:` 테스트. 실제 Git과 실제 명령 함수를 쓴다. 로컬 실행, 네트워크 없음 |
| B-2 | 임시 홈에 routing 역할 파일을 설치하고 본문 줄과 marker 해시를 읽는다 | F2의 `role-routing-install.test.mjs`. 로컬 실행 |
| B-3 | 네 플랫폼의 설치 결과에 안내서 8개가 있는지 본다 | F3의 golden 검사 |

화면 변경이 없으므로 UI 확인은 없다. 실제 모델이 W2 줄을 쓰는지는 ARC를 다시 설치해야 볼 수 있다. 재설치는 범위 밖이므로 **미확인**으로 보고한다.

최종 Tester의 실패는 Implementer가 고치고 최종 Tester가 다시 확인한다.

**최종 Reviewer:** 최종 Tester 작업이 끝난 뒤 독립 Reviewer가 BASE부터의 전체 변경을 한 번 검토한다. 위의 Review Focus를 전달한다. 지적은 Implementer가 고치고 같은 Reviewer가 다시 확인한다. 이때 Tester는 다시 배정하지 않는다. 이 작업은 이전 ARC로 진행하므로 수정은 재검토 전에 stage하고, 통과한 뒤 후속 커밋 하나로 남긴다.

## 작성자 판단 목록

| ID | 판단 | 이유 |
|---|---|---|
| P-1 | task를 6개로 나눈다 | W1, W4, W2는 각각 따로 검증하고 수락할 수 있다. 지침은 설명하는 동작과 같은 커밋에 둔다 |
| P-2 | 안내서 8개를 한 task에 둔다 | 파일 수와 상호 링크를 보는 테스트가 8개가 모두 있을 때만 통과한다 |
| P-3 | 명세 11절의 4단계에서 안내서와 연결 문장을 나누고, 안내서를 먼저 B1에서 진행한다 | 안내서는 다른 task와 파일이 겹치지 않는다. 연결 문장은 W1, W4, W2와 같은 지침 파일을 고친다. 명세의 의존 순서는 그대로다 |
| P-4 | 설치 golden, 렌더링 기준, MANIFEST는 FD-06에서 한 번 만든다 | 앞 task의 필수 검사가 이 파일의 최신 상태에 의존하지 않는다 |
| P-5 | `baselineHash`, protected 해시, export 목록, rule pin은 바꾼 task에서 갱신한다 | 그 task의 필수 검사가 이 값을 직접 비교한다 |
| P-6 | Git이 무시하는 파일의 동작을 테스트로 고정한다 | 명세 3.4의 예외를 지침에만 두면 나중에 동작이 바뀌어도 알 수 없다 |
| P-7 | 후속 수락의 AC-4 사례를 `runtime-verification.test.mjs`에 둔다 | `runtime-acceptance.test.mjs`는 명세 8.1의 변경 파일이 아니다 |
| P-8 | index만 바뀐 사례는 `git update-index --chmod`로 만든다 | 작업 파일과 task 지문을 그대로 두고 final만 바꿀 수 있다 |
| P-9 | 설치 결과의 안내서는 golden의 이름과 횟수로 확인한다 | 생성물이 네 플랫폼의 설치 결과를 이미 담고 있어 새 테스트가 필요 없다 |
| P-10 | 안내서의 `Hard to test first`에 같은 문장을 넣는다 | 명세 6.1이 새 TDD 면제가 없다고 적도록 정한다 |
| P-11 | 지침을 바꾸는 task는 같은 "지침 계약 묶음"을 실행한다 | `related-tests.mjs`로 5개 지침을 읽는 테스트를 모두 찾았다. 임시 복사본에서 지침, 형식 파일, 새 폴더만 바꾸고 생성물은 그대로 둔 채 실행해, 묶음의 테스트가 모두 통과함을 확인했다. Orchestrator가 검토에서 더했다 |

## 변경 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| v1 | 2026-12-28 | 첫 초안. Orchestrator가 승인 요청 전에 관련 테스트 목록과 행 수를 바로잡음 |
| v4 | 2026-12-28 | 최종 검토 지적 F1, F2를 고치는 FD-07 추가. 사용자가 수정 방향을 승인 |
| v5 | 2026-12-28 | 재검토 지적 F3을 FD-07의 7단계로 추가. 사용자가 지침 수정을 승인 |
| v6 | 2026-12-28 | 재검토 지적 F4를 FD-07의 8단계로 추가. 사용자가 명세 수정을 승인 |
