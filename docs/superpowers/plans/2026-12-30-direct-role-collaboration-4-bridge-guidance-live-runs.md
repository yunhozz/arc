# 역할 간 직접 협업 plan 4: bridge 안내 보완과 실제 실행

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** bridge 역할이 메시지의 허용값과 필수 참조를 받게 고치고, 남은 실제 실행 15회로 AC1, AC2, U11을 마무리한다.

**Architecture:** 차례 안내와 메시지 검사가 같은 허용값 목록을 쓴다. 정정 안내의 틀린 항목은 저장하지 않고, 두 번째로 전달하기 직전에 첫 결과 파일을 다시 읽어 계산한다. 필수 참조의 전달은 공용 문서의 Orchestrator 절차로만 정하고, 읽기 권한과 역할 profile은 바꾸지 않는다.

**Tech Stack:** Node.js ESM, TypeScript(`src/runtime/*.mts`), `node:test`. 새 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-29-direct-role-collaboration-design.md`
- version 13, SHA-256 `4efb8a1c79184e6bbdce771b7b29c7d4025179b900aa462367375d61a3743965`
- 승인: `user-delegated-approval-2026-12-31`(P4-T3에는 `user-delegated-approval-2026-12-31-2`로 기록). P4-T1은 version 12(`a88318163cc08d4571173e06a2d33d9abe4af4aff358f7c85967375caeb69967`, `user-delegated-approval-2026-12-30`)로 했다.

**앞선 plan:** plan 1–3(`docs/superpowers/plans/2026-12-29-direct-role-collaboration-{1,2,3}-*.md`). 내용은 commit `5b55f886ea410286efebae1b73b9e416acaadc7a`의 것이다. plan 3의 P3-T8까지 다른 컴퓨터의 workflow에서 commit됐다. 이 plan은 그 workflow의 승인이나 수락을 이어받지 않고 남은 작업만 다룬다.

**대상:** checkout `/Users/yunho/Desktop/project/arc`, branch `feat/direct-role-collaboration`(사용자가 선택). 초안 때의 HEAD는 `5b55f886ea410286efebae1b73b9e416acaadc7a`이고, 이 plan의 BASE는 그 위에 만드는 계획 문서 commit이다.

**위치 표기:** 행 번호는 `5b55f886` 기준이다. 함께 적은 함수 이름이나 문장으로 찾는다.

**수준과 위험:** Architectural, 위험 높음(역할 사이의 메시지 계약, 전달 프로그램, 사용자 설정). P4-T1에는 task Tester를 두고, 두 작업을 수락한 뒤 최종 Tester와 최종 Reviewer를 둔다.

**범위 밖:** push, PR, merge, 배포, 버전 변경, bridge의 읽기 권한 확대, 역할 profile의 변경.

## Global Constraints

- 짝 기록(`pair.json`)의 형식, `cooperative-9`, lease 형식, bridge의 권한 인자를 바꾸지 않는다.
- 다시 묻는 횟수는 한 번이다. 두 번째도 틀리면 `escalated`/`format_invalid`로 끝난다.
- 메시지를 받아들이는 조건은 바꾸지 않는다. 바뀌는 것은 안내와 `expected` 문구뿐이다.
- 역할이 쓴 값과 token은 정정 안내와 `expected`에 넣지 않는다.
- 안내의 허용값과 검사의 허용값은 같은 상수에서 나온다.
- 문서 문구는 영어로 쓴다. brief는 256 KiB까지다.
- 테스트는 임시 home만 쓴다. 실제 `~/.arc`, `~/.claude`, `~/.claude.json`, `~/.codex`를 바꾸는 작업은 P4-T2뿐이다.
- `src/runtime`은 1칸 들여쓰기를 따른다. 모든 명령은 저장소 루트에서 실행한다.

## Review Focus

자체 검토에서 찾은 위험이다. 각 테스트를 P4-T1에 넣었다.

1. **틀린 결과를 판정한 뒤 전달 프로그램이 다시 시작됨**: 정정 안내에 같은 항목이 그대로 나와야 한다. `a restarted or held correction still names the wrong field`
2. **두 번째 전달이 자리 부족으로 멈췄다가 이어짐**: 재개한 뒤에도 항목이 남아야 한다. 같은 테스트
3. **결과 파일이 없거나, 블록이 없거나, JSON이 깨짐**: 셋을 `reason` 오류와 구분해 알려야 한다. `a correction names the wrong fields and nothing that the role wrote`
4. **메시지는 맞고 UI 증거만 틀림**: 없는 메시지 오류를 지어내지 않아야 한다. `a correction for UI evidence alone lists no message problem`
5. **안내의 값과 검사의 값이 갈라짐**: 안내에 적힌 `reason`은 모두 통과해야 한다. `every reason in the guide is accepted and another one names the allowed values`

## 공통 명령

plan 3의 `공통 명령` 표에 있는 이름을 그대로 쓴다: BUILD, BUILD-CHECK, NODE-TEST, MANIFEST, MANIFEST-CHECK, POLICY-CHECK, PINS, PYTHON. serial 테스트와 `.gitignore`의 생성물에 관한 설명도 같다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | P4-T1 | none | — |
| B2 | P4-T3 | P4-T1 | P4-T2의 실행에서 찾은 결함이다. |
| B3 | P4-T2 | P4-T1, P4-T3 | 설치할 build가 P4-T3의 commit으로 정해진다. P4-T1의 build로 끝낸 실행은 그대로 쓴다. |

## Deferred Artifacts

없음. 제품을 바꾸는 두 작업은 차례로 하며, 각자 생성물을 만든다(`in-task`).

## 파일 구성

| 파일 | 책임 | 변경 |
|---|---|---|
| `src/runtime/pair-relay.mts` | 허용값 상수, 차례 안내, `expected` 문구, 블록 읽기의 이유, 정정 안내 | 있음 |
| `src/runtime/pair-service.mts` | native의 `message_invalid` | P4-T1에는 없음. `messageProblems`의 결과를 그대로 돌려준다(499-501행). P4-T3에서 입력 형식의 오류를 더한다. |
| `src/runtime/role-supervisor.mts` | 실패한 bridge의 오류 문구 | P4-T3 |
| `shared/skill/references/coordination-common.md` | 필수 참조의 전달 절차 | 있음 |
| `shared/skill/references/pair-collaboration-common.md` | bridge의 차례 안내, bridge 구성원의 brief | 있음 |
| `lib/policy/`, `lib/prompts/`, 역할 profile, `SKILL.md` | 역할 문구 | 없음. profile은 "brief-cited" 참조를 읽으라고 하고, 붙인 본문이 그 참조를 대신한다. |

---

## P4-T1: bridge 메시지 안내와 필수 참조 전달

**목표와 범위:** O27의 안내와 정정, O28의 문서 절차, 이 변경으로 바뀌는 생성물을 한 commit으로 만든다.

**Files:**
- 변경: `src/runtime/pair-relay.mts`, `shared/skill/references/coordination-common.md`, `shared/skill/references/pair-collaboration-common.md`
- 테스트: `tests/node/pair-relay.test.mjs`, `tests/node/pair-service.test.mjs`
- 생성물: `tests/node/runtime-versions.test.mjs`(`baselineHash`), `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`
- 변경 없음: `tests/node/fixtures/runtime-exports.json`(새 export 없음), `tests/node/fixtures/rule-pins.json`(바꾸는 문장이 pin에 없음), `tests/node/fixtures/rendering-baseline.json`(입력이 profile, 모델, `commit.md`, `git-query.mjs`뿐임), `tests/installer-parity.json`

**Parallel:**
- Batch: B1
- After: none
- Paths: `src/runtime/pair-relay.mts`, `shared/skill/references/coordination-common.md`, `shared/skill/references/pair-collaboration-common.md`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-service.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task)
- Serial reason: none

**Interfaces:**
- Consumes: `messageProblems`, `expectedKinds`, `parsePairBlock`, `composeTurnBrief`, `RelayPorts.readResult`, `lease.resultPath`
- Produces: `composeTurnBrief`의 `reask?:Problem[]`(지금은 `string`). `parsePairBlock`과 `messageProblems`의 signature는 그대로다. P4-T2가 설치할 build.

**Spec과 AC:** 4.4 "bridge의 메시지 블록"(O27), 4.11 "필수 참조"(O28), AC11

### 정정 항목을 다시 계산하는 근거

- `validate`는 `retries:1, segment:null`만 저장하고 `hand`로 넘어간다(1476행). 새 필드는 필요 없다.
- `hand`가 두 번째로 전달하기 전까지 lease는 첫 segment이고, `lease.resultPath`는 첫 결과 파일을 가리킨다. segment마다 결과 파일이 다르며, 새 경로는 다시 켤 때 저장된다(`src/runtime/role-bridge.mts:413-436`).
- `turn`의 `seq`, `actor`, `next`와 `rounds`, `requests`는 `validate`와 `hand` 사이에 바뀌지 않는다. 그래서 `messageProblems`가 같은 답을 낸다.
- 두 번째 전달이 확실히 거부되면 `segment:null`로 저장하고 멈춘다(1818-1826행). 재개한 뒤에도 같은 파일을 읽는다.
- 전달 여부가 불확실하면 `delivery_uncertain`이고 안내를 다시 만들지 않는다.

- [ ] **1단계: 실패하는 테스트.** `tests/node/pair-relay.test.mjs`의 `fakePorts`에서 다시 켤 때의 brief를 모은다. 기존 `briefs`의 개수는 바꾸지 않는다.

```js
// fakePorts: const calls=[],briefs=[],resumed=[],leases=...
resumeDispatch:async(id,brief)=>{const lease=leases.get(id);calls.push(['resume',id]);resumed.push(brief);lease.segment++;lease.resultPath=`${id}:${lease.segment}`;answer(id);return {decision:'allow',segment:lease.segment};},
// return {ports,calls,briefs,resumed,leases,state,texts};
```

파일 끝에 다음을 더한다.

```js
const REASONS='one of baseline_worktree, deferred_overlap, environment_blocked';
const HOLD_LINE=`- hold: reason, detail, needs. reason is ${REASONS}.`;
const ESCALATE_LINE='- escalate: reason, detail, refs. reason is one of scope_expansion, criteria_conflict, needs_change, unanswerable.';
const WORK_LINE='- work_done: summary, changedPaths, fixedFindingIds, focusedChecks[{command, exitCode}], sectionsRead, stagingRequired[{path, reason}].';
const VERDICT='- verdict: result, checks[{checkId, run, verdict, command, exitCode, evidence}], criteria[{id, verdict, evidence}], findings[{id, severity, location, summary, expected, actual}], resolvedFindingIds. result is one of pass, fail; ';
const ANSWER='- answer: answers[{questionId, class, text, refs, command, exitCode, limits}]. class is one of ';
const QUESTION='- question: to, questions[{id, text, reason, refs}]. to is one of ';
const guide=(pair,role,next)=>composeTurnBrief({pair,role,next,message:null}).split('\n').filter(line=>line.startsWith('- '));
const OWN='my own words';
const wrongHold={kind:'hold',seq:1,body:{reason:OWN,detail:'d',needs:'n'}};
const wrongReason={field:'reason',problem:'invalid_value',expected:REASONS};
const pairBlock=value=>`<!-- arc-pair-message:begin -->\n${value}\n<!-- arc-pair-message:end -->`;

test('a turn brief lists every message of the turn with its fields and allowed values',()=>{
 const cases=[
  [pairRecord(),I,'work',[WORK_LINE]],[pairRecord(),I,'fix',[WORK_LINE]],
  [pairRecord(),T,'verify',[VERDICT+'verdict is one of proven, unmet, unverified; run is one of passed, failed, not_run.']],
  [reviewFix(),R,'verify',[VERDICT+'verdict is one of proven, unmet, unverified; severity is one of critical, high, medium, low.',QUESTION+'arc_implementer.']],
  [reviewFix(),I,'answer',[ANSWER+'cited, ambiguous, needs_change, conflict, fact, observation, unanswerable.']],
  [draft(),P,'work',[QUESTION+'arc_scouter, arc_architect.','- submitted: summary.']],
  [draft(),S,'answer',[ANSWER+'fact, unanswerable.']],
  [draft(),A,'answer',[ANSWER+'cited, ambiguous, needs_change, conflict, unanswerable.']],
  [watch(),R,'work',[QUESTION+'arc_tester.','- submitted: summary.']],
  [watch(),T,'answer',[ANSWER+'observation, unanswerable.']]
 ];
 for(const [pair,role,next,expected] of cases)
  assert.deepEqual(guide(pair,role,next),[...expected,HOLD_LINE,ESCALATE_LINE],`${pair.kind} ${role} ${next}`);
});

test('every reason in the guide is accepted and another one names the allowed values',()=>{
 const pair=pairRecord(),problems=(kind,body)=>messageProblems({pair,role:I,seq:1,kind,body});
 for(const [line,kind,rest] of [[HOLD_LINE,'hold',{needs:'n'}],[ESCALATE_LINE,'escalate',{refs:[]}]])
  for(const reason of line.match(/reason is one of (.*)\.$/)[1].split(', '))
   assert.deepEqual(problems(kind,{reason,detail:'d',...rest}),[],reason);
 assert.deepEqual(problems('hold',wrongHold.body),[wrongReason]);
 const judge=pairRecord({turn:{...pair.turn,seq:2,actor:T,next:'verify'}}),check=body=>messageProblems({pair:judge,role:T,seq:2,kind:'verdict',body});
 assert.deepEqual(messageProblems({pair:judge,role:T,seq:2,kind:'work_done',body:work}),[{field:'kind',problem:'invalid_value',expected:'one of verdict, hold, escalate'}]);
 const wrongRun=verdict('fail');wrongRun.body.checks[0].run=OWN;
 const [checksProblem]=check(wrongRun.body);
 assert.equal(checksProblem.field,'checks');
 assert.match(checksProblem.expected,/checkId is one of K1, K2; run is one of passed, failed, not_run; verdict is one of proven, unmet, unverified/);
 assert.ok(!JSON.stringify(checksProblem).includes(OWN));
 assert.match(check({}).find(item=>item.field==='body').expected,/^exactly these fields: result, checks\[/);
});

test('a correction names the wrong fields and nothing that the role wrote',async t=>{
 const missing={field:'message',problem:'missing',expected:'one pair message block in the last 128 KiB of the final answer'};
 const cases=[
  [pairBlock(JSON.stringify(wrongHold)),wrongReason],[OWN,missing],[undefined,missing],
  [pairBlock('{"kind":"hold",'+OWN),{field:'message',problem:'not_json',expected:'one JSON object between the begin and end markers'}],
  [pairBlock(JSON.stringify({kind:'hold',note:OWN})),{field:'message',problem:'invalid_value',expected:'exactly the fields kind, seq and body, with kind as text, seq as a positive integer and body as an object'}]
 ];
 for(const [result,problem] of cases){
  const f=await relay(t,{replies:[{},done(1),judged(2,'pass')]});f.texts.set('impl-1:0',result);
  const pair=await f.run(1);
  assert.deepEqual([pair.state,pair.endReason,f.resumed.length],['passed','verified',1]);
  assert.ok(f.resumed[0].includes('The last answer had these problems: '+JSON.stringify([problem])),problem.problem);
  assert.ok(!f.resumed[0].includes(OWN));
 }
});

test('a restarted or held correction still names the wrong field',async t=>{
 const replies=[wrongHold,done(1),judged(2,'pass')],named=/"field":"reason","problem":"invalid_value","expected":"one of baseline_worktree/;
 const stopped=await relay(t,{replies});
 await assert.rejects(stopped.run(1,{beforeStep:async name=>{if(name==='hand')throw Error('crash');}}),/crash/);
 assert.deepEqual([stopped.resumed.length,(await readPairRecord(stopped.home,PAIR_ID)).turn.retries],[0,1]);
 assert.equal((await stopped.run(2)).state,'passed');assert.match(stopped.resumed[0],named);
 const held=await relay(t,{replies}),deliver=held.ports.resumeDispatch;let refused=false;
 held.ports.resumeDispatch=async(...args)=>{if(refused)return deliver(...args);refused=true;return {decision:'hold',reasons:[{code:'capacity_exhausted'}]};};
 assert.equal((await held.run(1)).pauseReason,'capacity_exhausted');
 await writeControl(held.home,PAIR_ID,{requestId:'r1',action:'resume'});
 assert.equal((await held.run(2)).state,'passed');assert.match(held.resumed[0],named);
});

test('a correction for UI evidence alone lists no message problem',async t=>{
 const f=await relay(t,{replies:[done(1),done(1),judged(2,'pass')]}),deliver=f.ports.resumeDispatch;
 Object.assign(f.leases.get('impl-1'),{state:'failed',reasons:[{code:'ui_evidence_required'}]});
 f.ports.resumeDispatch=async(id,brief)=>{Object.assign(f.leases.get(id),{state:'completed',reasons:[]});return deliver(id,brief);};
 assert.equal((await f.run(1)).state,'passed');
 assert.match(f.resumed[0],/Correct any required UI evidence/);assert.doesNotMatch(f.resumed[0],/The last answer had these problems/);
});
```

`tests/node/pair-service.test.mjs`의 `only the actor of the turn can send`에서 `body:{summary:'s'}` 줄 다음에 넣는다.

```js
 const held=await send(tokens.fixer,{kind:'hold',body:{reason:'my own words',detail:'d',needs:'n'}});
 assert.deepEqual([code(held),held.error.invalidFields],['message_invalid',[{field:'reason',problem:'invalid_value',expected:'one of baseline_worktree, deferred_overlap, environment_blocked'}]]);
```

- [ ] **2단계: RED 확인.** BUILD 뒤에 실행한다.

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs
```

예상: 새 테스트 다섯 개 중 앞의 네 개와 `only the actor of the turn can send`가 실패한다. 이유는 `- `로 시작하는 줄이 없음, 이전 `expected` 문구, 항목 없는 정정 문장이다. UI 증거 테스트는 지금도 통과하며, 바뀌지 않아야 할 동작을 지킨다. 다른 테스트가 실패하면 멈추고 보고한다.

- [ ] **3단계: 허용값과 필드의 정의.** `src/runtime/pair-relay.mts`의 상수 옆에 둔다. `messageProblems`의 `'pass'`/`'fail'`과 `run`의 비교도 `RESULTS`와 `CHECK_RUNS`를 쓰게 바꾼다.

```ts
const RESULTS=['pass','fail'];
const CHECK_RUNS=['passed','failed','not_run'];
/** The body fields of each message, as the turn brief and `messageProblems` name them. */
const MESSAGE_FIELDS:Record<string,string>={
 work_done:'summary, changedPaths, fixedFindingIds, focusedChecks[{command, exitCode}], sectionsRead, stagingRequired[{path, reason}]',
 verdict:'result, checks[{checkId, run, verdict, command, exitCode, evidence}], criteria[{id, verdict, evidence}], findings[{id, severity, location, summary, expected, actual}], resolvedFindingIds',
 question:'to, questions[{id, text, reason, refs}]',
 answer:'answers[{questionId, class, text, refs, command, exitCode, limits}]',
 submitted:'summary',hold:'reason, detail, needs',escalate:'reason, detail, refs'
};
const oneOf=(values:string[])=>'one of '+values.join(', ');
```

`expectedKinds`는 차례를 인자로 받는다: `expectedKinds(pair:PairRecord,turn:Pick<PairTurn,'actor'|'next'>|null=pair.turn):string[]`. 본문의 분기는 그대로다. 그 아래에 둘을 더한다.

```ts
/** The fields with fixed values. The checks in `messageProblems` use the same lists. */
function fixedValues(pair:PairRecord,role:string,kind:string):Record<string,string[]> {
 const questions=isQuestionKind(pair.kind);
 switch(kind){
  case 'hold':return {reason:HOLD_REASONS};
  case 'escalate':return {reason:ESCALATE_REASONS};
  case 'verdict':return {result:RESULTS,verdict:VERDICTS,...(isReviewer(pair,role)?{severity:SEVERITIES}:{run:CHECK_RUNS})};
  case 'question':return {to:pair.members.filter(member=>member.part===(questions?'answerer':'fixer')).map(member=>member.role)};
  case 'answer':return {class:questions?QUESTION_CLASSES[role]??[]:ANSWER_CLASSES};
  default:return {};
 }
}

/** One line for each message that the turn accepts. */
function messageGuide(pair:PairRecord,role:string,next:PairNext):string[] {
 return [...expectedKinds(pair,{actor:role,next}),'hold','escalate'].map(kind=>{
  const values=Object.entries(fixedValues(pair,role,kind)).map(([field,allowed])=>`${field} is ${oneOf(allowed)}`);
  return `- ${kind}: ${MESSAGE_FIELDS[kind]}.${values.length?' '+values.join('; ')+'.':''}`;
 });
}
```

- [ ] **4단계: 차례 안내.** `composeTurnBrief`에서 지역 변수 `schema`, `Use these body fields:` 문장, 579행의 `For hold, ...` 문장을 지우고 다음 줄로 바꾼다. `finalGuidance`, `observationGuidance`, `questionGuidance`와 마지막 블록 예시는 그대로 둔다. `pair-service.mts:453`의 첫 bridge brief도 이 함수를 쓰므로 첫 차례부터 적용된다.

```ts
 'Return one pair message block, before any required UI evidence block. Its kind is one of these, with exactly the body fields listed for it:',
 ...messageGuide(pair,role,next),
```

- [ ] **5단계: 검사의 `expected` 문구.** `messageProblems`, `reviewProblems`, `questionProblems`에서 문구만 바꾼다. 조건식과 `field`는 그대로 둔다. 표에 없는 문구는 바꾸지 않는다.

| `field` | 새 `expected` |
|---|---|
| `seq` | 차례가 있으면 `String(turn.seq)`, 없으면 지금 문구 |
| `kind` | `oneOf([...expects,'hold','escalate'])`. `expects`가 비면 `no message in this turn` |
| `body`(필드 불일치, 모든 `kind`) | `'exactly these fields: '+MESSAGE_FIELDS[kind]` |
| `reason` | `oneOf(HOLD_REASONS)` 또는 `oneOf(ESCALATE_REASONS)` |
| `to` | `oneOf(fixedValues(pair,role,'question').to)` |
| `result` | `oneOf(RESULTS)` |
| `checks`(Tester) | `unique entries with checkId, run, verdict, command, exitCode and evidence; checkId is one of <요청한 검사 ID>; run is one of …; verdict is one of …; command and evidence are text or null, exitCode is an integer or null; a pass has no failed run or unmet verdict, a fail has an unmet verdict or a finding` |
| `criteria` | `one entry with id, verdict and evidence for each of <기준 ID>; verdict is one of …; evidence is text or null; on pass every required criterion is proven` |
| `findings`(Tester) | `unique findings with nonempty text in every field, empty on pass` |
| `findings`(Reviewer) | `unique findings with nonempty text in every field and severity one of …; on pass only new medium or low ones, on fail an unresolved or a new critical or high one` |
| `answers`(최종 단계 짝) | `one complete answer for each question; class is one of …, with a file:line reference in refs when cited or ambiguous; command and limits are text or null, exitCode is an integer or null` |
| `answers`(질문 짝) | 지금 문구 끝에 `; command and limits are text or null, exitCode is an integer or null` |

`…`에는 같은 상수의 값을 `, `로 이어 넣는다. 검사 ID와 기준 ID는 승인된 짝 기록의 값이다. 질문 ID와 finding ID는 역할이 쓴 값이므로 넣지 않는다. 이 문구는 native의 `message_invalid`에도 그대로 나간다.

- [ ] **6단계: 블록을 읽지 못한 이유.** `parsePairBlock`의 본문을 export하지 않는 `readPairBlock(output:string):{block:{kind:string;seq:number;body:object}|null;problems:Problem[]}`로 옮긴다. `parsePairBlock`은 `readPairBlock(output).block`을 돌려준다. 읽는 규칙은 그대로이고, `block`이 null일 때 `problems`에 다음 하나를 넣는다. `field`는 모두 `message`다.

| 경우 | `problem` | `expected` |
|---|---|---|
| 시작이나 끝 표시가 없음 | `missing` | `one pair message block in the last 128 KiB of the final answer` |
| `JSON.parse` 실패 | `not_json` | `one JSON object between the begin and end markers` |
| JSON이지만 `{kind, seq, body}`가 아님 | `invalid_value` | `exactly the fields kind, seq and body, with kind as text, seq as a positive integer and body as an object` |

- [ ] **7단계: 정정 안내.** `runPairRelay`에서 `receive`의 결과 읽기를 `bridgeResult(lease:Dict):Promise<string|undefined>`로 꺼낸다. `resultPath`가 없거나 `ENOENT`면 `undefined`이고, 다른 오류는 지금처럼 던진다. 그 옆에 둔다.

```ts
 /** Computed again from the saved result, so a relay that restarts before the second delivery names the same fields. */
 const correction=async(selected:PairMember,lease:Dict):Promise<Problem[]>=>{
  const {block,problems}=readPairBlock(await bridgeResult(lease)??'');
  return block?messageProblems({pair,role:selected.role,...block,...await answering()}):problems;
 };
```

`hand`는 `current.retries`가 있을 때 `reask:await correction(selected,lease)`를 넘긴다. 이 위치에서 `lease`는 아직 첫 segment다. `composeTurnBrief`의 `reask`는 `Problem[]`이고, 안내는 다음과 같다.

```ts
 ...(reask?['Format correction for this same turn: return a complete, valid pair message. Correct any required UI evidence as well.',
  ...(reask.length?['The last answer had these problems: '+dataJson(reask)]:[])]:[]),
```

- [ ] **8단계: GREEN 확인.** BUILD 뒤 2단계의 명령을 다시 실행한다. 예상: `fail 0`. 기존 테스트의 기대값은 고치지 않는다. 고쳐야 통과한다면 받아들이는 조건이 바뀐 것이므로 멈춘다.

- [ ] **9단계: 문서.** 동작을 바꾸지 않는 문서이므로 실패 테스트를 먼저 쓰지 않는다. 이 plan의 승인이 그 예외의 승인이며, 10–12단계의 구조 검사로 확인한다.

`shared/skill/references/coordination-common.md:71`의 `Domain guides` 항목 바로 아래에 더한다.

```markdown
- Required references: a bridge role may be unable to read installed ARC references, and a Claude bridge gets no read access outside the worktree. Append to its brief the full text of every installed ARC reference, or cited section, that the role must read, each under its absolute source path. Include the references that this text requires for the assigned work. State in the brief that the appended text counts as reading the file, so the role does not open the path or stop because it cannot. Typical cases are `references/superpowers/test-driven-development.md` for an Implementer, and [Pair roles](pair-collaboration-common.md#pair-roles) and [Pair messages](pair-collaboration-common.md#pair-messages) for a pair member. A native role still gets the path. This widens no read access. Keep the whole brief, including the turn that a pair relay adds, within 256 KiB.
```

같은 파일 56행의 `Resolve relatives within skill directories.` 앞에 더한다.

```markdown
A bridge role gets their text in its brief, as [Required references](#coordination-context-discipline-and-handoffs) describes.
```

`shared/skill/references/pair-collaboration-common.md:483`의 두 문장을 바꾼다.

| 지금 | 바꾼 뒤 |
|---|---|
| `The relay adds the turn, the requested checks and the partner's message to its brief, and the role ends each turn with one message block in its final answer.` | `The relay adds the turn, the requested checks, the partner's message and the messages that the turn accepts, with their fields and allowed values, to its brief. The role ends each turn with one message block in its final answer.` |
| `If the block is missing or invalid, the relay asks the same role once more for a correct block; a second failure ends the pair as \`escalated\` with \`format_invalid\`.` | `If the block is missing or invalid, the relay asks the same role once more for a correct block and names each wrong field with the expected value, as \`invalidFields\` does for a native role. It repeats nothing that the role wrote. A second failure ends the pair as \`escalated\` with \`format_invalid\`.` |

같은 파일 547행의 첫 문장(`The brief of a native member cites ...`) 앞에 더한다.

```markdown
The brief of a bridge member carries the text of [Pair roles](#pair-roles) and [Pair messages](#pair-messages) instead of a link, and in a question pair also of [Question pairs](#pair-questions), under [coordination](coordination-common.md#coordination-context-discipline-and-handoffs).
```

충돌하는 문장을 검색한 결과는 다음과 같다. 위 네 곳 말고는 바꾸지 않는다.

| 위치 | 판단 |
|---|---|
| `coordination-common.md:41`, `:143`, `handoff-common.md:8` | 필수 참조가 없으면 멈춘다. 본문을 받으면 없는 것이 아니다. |
| `coordination-common.md:65` | 전체 문서를 읽히지 말라는 규칙은 spec과 plan에만 해당한다. |
| `coordination-common.md:246`, `handoff-common.md:217` | brief의 256 KiB 한도와 순서다. 새 문구가 같은 한도를 적는다. |
| `handoff-common.md:91`, `:105`, `verification-common.md:95` | TDD 참조를 읽으라는 규칙이다. 붙인 본문이 읽은 것으로 인정된다. |
| `verification-common.md:27` | ARC 참조가 아닌 skill의 규칙이다. |
| `lib/prompts/agent-fragments.json:10`, `:46` | "brief-cited" 참조를 읽는다. 문구를 바꾸면 profile 전체가 바뀐다. |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 형식 정정이나 필수 참조의 설명이 없다. |

- [ ] **10단계: 생성물.** 코드와 문서가 끝난 뒤 순서대로 실행한다. `baselineHash`는 둘째 명령의 출력으로 바꾼다. 나중에 코드를 고치면 이 단계부터 다시 한다.

```bash
node scripts/build.mjs
node --input-type=module -e "const {cooperativeVersions}=await import('./lib/runtime/bootstrap.mjs');console.log((await cooperativeVersions()).runtimeHash)"
node tests/node/fixtures/installed-layout.mjs --write
node scripts/update-manifest.mjs
```

- [ ] **11단계: 생성물의 diff 확인.** `installed-layout-golden.json`에서 바뀐 항목이 두 공용 문서와 이 runtime 변경으로 설명되는지 읽는다. `MANIFEST.sha256`은 이 작업의 파일만 바뀌어야 한다. 설명되지 않는 항목이 있으면 멈춘다.

- [ ] **12단계: 검사.** BUILD-CHECK, POLICY-CHECK, MANIFEST-CHECK, PINS, 다음 두 명령, 관련 테스트를 실행한다. 예상: 모두 종료 코드 0, `fail 0`

```bash
node tests/node/fixtures/installed-layout.mjs --diff
node tests/node/fixtures/rendering-baseline.mjs --diff
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/pair-store.test.mjs tests/node/pair-gates.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/mcp-tools.test.mjs tests/node/runtime-core.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/composite-instructions.test.mjs tests/node/grok-install.test.mjs
```

**기준**
- C1: 모든 짝의 bridge 차례 안내에 그 차례의 메시지, 필드, 허용값이 있고, `hold`와 `escalate`의 `reason`이 언제나 있다.
- C2: 정정 안내가 틀린 필드와 기대값, 또는 블록 없음과 JSON 오류를 알린다. 다시 시작하거나 재개한 뒤에도 같다.
- C3: 역할이 쓴 값과 token이 정정 안내와 `expected`에 없다. 메시지를 받아들이는 조건, 짝 기록의 형식, 다시 묻는 횟수는 그대로다.
- C4: 문서가 bridge brief에 필수 참조의 본문과 원본 경로를 붙이라고 하고, 읽기 권한은 넓히지 않는다.
- C5: 생성물과 manifest가 원본과 일치한다(AC11).

**필수 검사:** fresh task Tester(`mode: task`), 12단계의 모든 검사. Tester는 C3을 확인하려고 기존 테스트의 기대값이 바뀌지 않았는지 diff로 본다.
**관련 테스트와 이유:** `pair-*`는 바뀐 함수, `cooperative-cli-examples`는 문서의 메시지 예시, `mcp-*`는 native 응답, `runtime-*`는 build와 export, `installed-layout-golden`·`test-baselines`·`manifest`는 생성물, 나머지는 바뀐 공용 문서를 자료로 읽는다.
**고정한 테스트와 생성물:** `runtime-versions.test.mjs`의 `baselineHash`, `installed-layout-golden.json`, `MANIFEST.sha256`. 검색 결과 `rule-pins.json`에는 바꾸는 문장이 없고, 이전 `expected` 문구를 고정한 테스트도 없다.
**보류 조건:** 짝 기록에 필드가 필요함, 기존 테스트의 기대값을 바꿔야 함, PINS 실패, `rendering-baseline`의 `--diff`에 차이가 나옴, Paths 밖의 파일이 필요함
**Commit:** `fix(runtime): bridge 차례 안내와 형식 정정에 허용값 표시`

---

## P4-T3: 짝 도구의 입력 형식 안내와 실패한 bridge의 오류 문구

**목표와 범위:** O29와 O30을 구현하고 바뀌는 생성물을 한 commit으로 만든다. P4-T2의 실제 실행(R12, R11b)에서 찾았다.

**Files:**
- 변경: `src/runtime/pair-service.mts`, `src/runtime/role-supervisor.mts`, `shared/skill/references/pair-collaboration-common.md`
- 테스트: `tests/node/pair-service.test.mjs`, `tests/node/mcp-pair-server.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-fixtures.mjs`(가짜 CLI가 표준 오류를 쓰게 하는 데 필요할 때만)
- 생성물: `tests/node/runtime-versions.test.mjs`(`baselineHash`), `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`
- 변경 없음: `src/mcp/pair-server.mts`, 역할 profile, `rule-pins.json`, `rendering-baseline.json`, `runtime-exports.json`(새 export 없음)

**Parallel:**
- Batch: B2
- After: P4-T1
- Paths: `src/runtime/pair-service.mts`, `src/runtime/role-supervisor.mts`, `shared/skill/references/pair-collaboration-common.md`, `tests/node/pair-service.test.mjs`, `tests/node/mcp-pair-server.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-fixtures.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task)
- Serial reason: none

**Interfaces:**
- Consumes: `toolError`, `problem`, `allowedKeys`, `authenticateToken`, supervisor의 `stderrParts`와 `writeRecord`
- Produces: `message_invalid`의 새 경우, `record.json`의 `cliError?:string`

**Spec과 AC:** 4.7의 도구 오류(O29), 4.11 "실패한 bridge의 오류 문구"(O30), AC11

### 동작

`pair_wait`와 `pair_send`의 검사 순서는 다음과 같다.
1. `ARC_BRIDGE_CHILD`가 있으면 지금처럼 `pair_token_invalid`.
2. 형식 검사. 틀리면 token을 읽거나 확인하지 않고 `message_invalid`와 `invalidFields`를 돌려준다.
3. token 확인과 그 뒤의 검사는 그대로다.

| 도구 | 틀린 형식 | `invalidFields`의 항목 |
|---|---|---|
| `pair_wait` | 입력이 객체가 아님, `tokens`가 없음, 배열이 아님, 비었음, 10개를 넘음, 문자열이 아닌 항목 | `{field: 'tokens', problem: 'invalid_value', expected: 'array of 1 to 10 pair token strings'}` |
| `pair_wait` | `tokens`, `waitMs` 밖의 필드 | `{field: 'input', problem: 'invalid_value', expected: 'only tokens and waitMs'}` |
| `pair_send` | 입력이 객체가 아님, `token`이 없거나 문자열이 아님 | `{field: 'token', problem: 'invalid_value', expected: 'one pair token string'}` |

- 둘 다 틀리면 `pair_wait`는 두 항목을 모두 돌려준다. R12의 입력 `{pairToken, waitMs}`가 이 경우다.
- `pair_send`의 다른 필드 검사(`token, seq, kind and body`)와 그 순서는 바꾸지 않는다. `waitMs`의 값 검사도 token 확인 뒤에 그대로 둔다.
- 역할이 보낸 필드 이름과 값은 응답에 넣지 않는다.
- 참조 문서 표의 `message_invalid` 행에, `pair_wait`이면 고친 입력으로 다시 부르라는 말을 더한다(영어). `pair_token_invalid`의 처리는 그대로다.

`cliError`는 다음 규칙을 따른다.
- 남기는 때: 실행이 `failed`로 기록되고, 종료 코드가 0이 아니거나 signal로 끝났으며, 가린 뒤 남는 글이 있을 때. 성공과 취소에는 필드가 없다.
- 읽는 곳: 표준 오류의 끝 8 KiB를 따로 모은다. 분류에 쓰는 앞 64 KiB(`STDERR_LIMIT`)와 그 동작은 바꾸지 않는다. 앞이 잘렸으면 첫 줄바꿈까지 버리고, 줄바꿈이 없으면 저장하지 않는다. 잘린 비밀값의 뒷부분이 가려지지 않은 채 남는 것을 막기 위해서다.
- 가리는 것: 실행 환경에서 이름에 `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIAL`, `AUTH`가 든 변수의 값(8자 이상), 짝 token, `Bearer`와 `Basic` 뒤의 값, 그런 이름의 `이름=값`과 `이름: 값`, URL의 사용자 정보와 query, `sk-`로 시작하는 값, 32자 이상 이어진 `[A-Za-z0-9_+=-]`(UUID는 빼고). 모두 `[redacted]`로 바꾼다.
- 먼저 가리고, 줄바꿈 밖의 제어 문자와 ANSI 표시를 지우고, UTF-8 2 KiB 안에서 끝부분만 남긴다. 제어 문자를 지운 뒤에도 비밀값이 이어지지 않도록 지운 결과에 한 번 더 가리기를 적용한다.
- 저장하지 못해도 실행의 상태와 이유는 바뀌지 않는다.

- [ ] **1단계: 실패하는 테스트.** 다음을 확인하는 테스트를 쓴다. 이름과 위치는 기존 파일의 방식을 따른다.
  - `pair_wait`: 표의 틀린 형식마다 정확한 `invalidFields`. `{pairToken: <맞는 token>, waitMs: 0}`의 응답에 token과 `pairToken`이 없음. 이 호출 뒤 같은 token을 `tokens`로 보내면 `your_turn`
  - `pair_send`: `token`이 없거나 숫자면 `message_invalid`. 형식이 맞는 틀린 token은 `pair_token_invalid`
  - 형식이 맞는 틀린 token과 끝난 짝의 응답은 지금과 같음. `ARC_BRIDGE_CHILD`가 있으면 형식과 상관없이 `pair_token_invalid`
  - 실제 서버 process의 두 경우(`mcp-pair-server`). 형식이 틀린 호출의 기대값을 `message_invalid`로 바꾼다
  - 종료 코드 1과 `Failed to write last message file ... output path was replaced`를 낸 가짜 Codex의 `record.json`에 그 문구가 있음. lease, `observe`의 응답, `events.jsonl`에는 없음
  - 가리는 항목마다 원래 값이 실행 폴더, lease, 응답의 어디에도 없음. ANSI 표시로 나뉜 비밀값과 잘린 앞부분도 포함
  - 64 KiB를 넘는 표준 오류에서도 마지막 줄이 남고, 저장한 값은 2 KiB 이하
  - 성공한 실행과 취소한 실행에는 `cliError`가 없음
- [ ] **2단계: RED 확인.** BUILD 뒤 세 테스트 파일을 실행한다. 예상: 새 테스트와 기대값을 바꾼 테스트만 실패한다.
- [ ] **3단계: 구현.** 위 동작만 구현한다. 새 export를 만들지 않는다.
- [ ] **4단계: 문서.** 참조 문서의 `message_invalid` 행만 고친다.
- [ ] **5단계: 생성물.** P4-T1의 10, 11단계와 같다. 두 파일의 runtime 변경과 문서 한 곳으로 설명되지 않는 항목이 있으면 멈춘다.
- [ ] **6단계: 검사.** 아래 필수 검사를 모두 실행한다. 예상: 종료 코드 0, `fail 0`. 마지막 세 테스트 묶음은 서로 독립이므로 동시에 실행한다. 수정 전 bridge 테스트 여섯 파일의 기준은 596개 중 통과 587, 실패 0, 건너뜀 9다.

```bash
node scripts/build.mjs --check
node scripts/update-role-policy.mjs --check
node scripts/update-manifest.mjs --check
node tests/node/fixtures/rule-pins.mjs check
node tests/node/fixtures/installed-layout.mjs --diff
node tests/node/fixtures/rendering-baseline.mjs --diff
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/pair-store.test.mjs tests/node/pair-gates.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/mcp-tools.test.mjs tests/node/runtime-core.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/composite-instructions.test.mjs tests/node/grok-install.test.mjs
ARC_MCP_SYSTEM=off node --test tests/node/role-bridge-run.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=2 tests/node/role-bridge-resume.test.mjs tests/node/role-supervisor-descendants.test.mjs tests/node/role-observe.test.mjs tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs
```

**기준**
- C1: 두 도구가 형식 오류를 위 표대로 알리고, 역할이 고친 입력으로 같은 차례를 이어 갈 수 있다.
- C2: 형식이 맞는 입력의 결과는 HEAD와 같다. 틀린 token의 거부, bridge 안에서의 거부, 메시지를 받아들이는 조건이 그대로다. 응답에 token, 역할이 쓴 값, 짝의 존재 여부가 나오지 않는다.
- C3: 실패한 bridge의 `record.json`에 가린 오류 문구가 있고 다른 곳에는 없다. 실행의 상태, 이유, 분류는 HEAD와 같다.
- C4: 가리는 항목마다 원래 값이 어떤 파일이나 응답에도 남지 않는다.
- C5: 생성물과 manifest가 원본과 일치한다(AC11).

**필수 검사:** fresh task Tester(`mode: task`), 6단계의 모든 검사. Tester는 C2와 C3을 확인하려고 기존 기대값의 diff를 읽고, 형식이 맞는 입력의 결과를 HEAD와 비교한다. C4는 위 목록 밖의 형태(여러 줄, 따옴표, JSON 안의 값)도 직접 시험한다.
**관련 테스트와 이유:** `pair-*`와 `mcp-*`는 짝 도구, `role-bridge-*`·`role-supervisor-*`·`role-observe`·`gemini-bridge`·`grok-bridge`는 실행 기록과 실패 분류, 나머지는 P4-T1과 같은 이유다.
**고정한 테스트와 생성물:** `runtime-versions.test.mjs`의 `baselineHash`, `installed-layout-golden.json`, `MANIFEST.sha256`. 형식 오류를 `pair_token_invalid`로 고정한 기대값은 `pair-service.test.mjs`의 `only the actor of the turn can send`와 `mcp-pair-server.test.mjs`의 실제 process 테스트에 있고 이 작업에서 바꾼다.
**보류 조건:** 짝 기록이나 lease 형식을 바꿔야 함, 위 두 테스트 밖의 기존 기대값을 바꿔야 함, 새 export나 Paths 밖의 파일이 필요함, PINS 실패, `rendering-baseline`의 `--diff`에 차이가 나옴
**Commit:** `fix(runtime): 짝 도구의 입력 오류와 bridge 실패 원인 안내`

---

## P4-T2: 재설치 뒤의 실제 실행과 사용량 비교

**목표와 범위:** P4-T1의 build와, 결함을 고친 뒤에는 P4-T3의 build를 설치하고 남은 15회를 실행해 AC1, AC2를 판정하고 사용량을 비교한다(U11). 제품 파일은 바꾸지 않고 commit도 없다. Orchestrator가 근거를 확인해 `accepted no-change`로 수락한다.

절차는 plan 3의 `P3-T9: 실제 실행과 사용량 비교`에 있는 `실행 목록`, `실행 전 승인 (필수)`, `단계`, `실패했을 때`를 따른다. 아래에는 달라지는 것만 적는다.

**Files:**
- 저장소 밖: `/Users/yunho/arc-live/`(예제 저장소, 문장, `usage.mjs`), 인계 기록. R11b까지는 `/Users/yunho/Documents/arc-live/`에서 했다. 그 폴더에서는 새 파일이 다른 파일로 바뀌어 Codex bridge가 실패하므로 옮겼다.
- 잠시 변경: P3-T9의 `Files`에 적힌 설치와 설정
- 저장소 변경: 없음

**Parallel:**
- Batch: B3
- After: P4-T1, P4-T3
- Paths: none
- Shared: 이 컴퓨터의 ARC 설치와 설정 (in-task)
- Serial reason: 설치할 build가 P4-T3의 commit으로 정해지고, 한 컴퓨터에 활성 설정은 하나다.

**Interfaces:**
- Consumes: P4-T1의 commit, 인계 기록의 R1·M1 결과
- Produces: AC1·AC2의 판정 근거, 사용량 비교표

**Spec과 AC:** AC1, AC2, U11. O27, O28의 실제 동작

### 시작할 때의 상태

| 실행 | 상태 |
|---|---|
| R1, M1 | 이전 컴퓨터에서 끝났다. 인계 기록의 값을 쓴다. |
| R2 | 두 번 시도했고 통과하지 못했다. 첫 번째는 host를 `codex-desktop`으로 잘못 선언해 판정하지 않았다. 두 번째는 O27, O28의 결함으로 `format_invalid`가 됐다. 두 결과를 모두 남긴다. |
| R2–R14, M2, M3 | 남은 15회다. |

**R1을 다시 쓰는 판단:** R1의 짝 결과를 AC2의 근거로 계속 쓴다.
- R1은 native–native라 고친 차례 안내, 블록 읽기, 정정 안내를 지나지 않는다.
- `messageProblems`는 native도 지난다. 바뀌는 것은 거부할 때의 `expected` 문구뿐이다. 받아들이는 조건은 그대로이므로 R1에서 통과한 메시지는 새 build에서도 통과한다. 이 전제는 P4-T1의 C3이 확인한다.
- R1에서 `message_invalid`가 있었는지는 이전 컴퓨터의 기록이라 확인하지 못했다. 있었어도 네 통과 조건에는 영향이 없다.
- 한계: R1과 나머지 일곱 회는 build와 컴퓨터가 다르다. 결과 표와 최종 Reviewer brief에 적는다.
- C3이 성립하지 않으면 R1과 M1도 다시 실행해야 한다. 이때는 횟수가 늘어나므로 사용자에게 먼저 묻는다.

**P4-T3 뒤에도 앞선 실행을 쓰는 판단:** P4-T1의 build로 끝낸 R2c, R9, R10, R11c의 결과를 계속 쓴다.
- 이 실행들은 형식이 맞는 호출로 끝났다. P4-T3은 형식이 틀린 호출의 응답과 실패한 bridge의 기록만 바꾼다. 이 전제는 P4-T3의 C2, C3이 확인한다.
- 성립하지 않으면 해당 실행을 다시 해야 하므로 사용자에게 먼저 묻는다.
- R12는 새 저장소에서 다시 한다(R12b). 첫 시도의 결과는 남긴다.
- P4-T3의 build를 설치할 때도 재설치와 버전 전환을 각각 승인받는다.

### 실행 전 승인 (필수)

plan 승인은 이 승인을 대신하지 않는다. Orchestrator가 P3-T9의 여섯 항목 중 달라진 다음을 보이고 명시적 승인을 받는다.
1. **재설치:** P4-T1의 commit을 `./install.command`로 설치하고 MCP 서버를 다시 시작한다.
2. **workflow의 버전 전환:** 재설치하면 runtime이 바뀌어 이 plan의 workflow가 `cooperative.versions`로 멈춘다. `versionChange`를 보이고 승인받아 `version-transition`을 기록한다. 이 workflow에 이미 있는 commit과 문서 승인은 유지된다.
3. **설정 변경:** A, R11 전의 Scouter 변경, B, C, D, Standalone, 복원.
4. **새 session 15개와 모델 사용:** 사용자가 이미 모두 실행하기로 정했다. 이 결정을 인용한다.
5. **끝난 뒤의 상태:** 새 build를 유지하고 역할 설정은 A로 되돌린다. 이미 정한 결정을 인용한다.

### 단계

- [x] **1단계: 시작 상태.** P4-T1이 수락되고 commit됐는지, `git status --short`가 비었는지, BUILD-CHECK와 MANIFEST-CHECK가 통과하는지 본다. 끝나지 않은 lease와 열린 짝이 있으면 멈춘다. 설정 백업은 P3-T9의 1단계와 같이 새로 만들고, 처음 설치 전의 백업은 지우지 않는다.

- [x] **2단계: 재설치와 버전 전환.** P3-T9의 3단계를 따른다. 설치된 서버의 `MANIFEST.sha256`이 checkout과 같은지, `routing-status`가 두 host에서 `allow`인지 본다. 그다음 버전 전환을 기록하고 cooperative `status`가 `allow`인지 확인한다. 새 routing revision을 인계 기록에 적는다.

- [x] **3단계: 저장소와 문장.** 예제 저장소는 준비된 것을 쓴다. 새로 만들 것은 다음과 같다.
  - 새 R2: 같은 시작 commit에서 새로 복제한 저장소와 새 문장. 앞선 두 시도의 저장소는 그대로 둔다.
  - R9–R12: P3-T9의 2단계에 적힌 추가 내용과 문장.
  - R13, R14: 활성 routing이 없는 Standalone, `pair-only`용 저장소와 문장.
  - Codex host의 문장(R2, R4, R6, R8, R10, R12, R14, M3)에는 `hostPlatform` `codex`, `executionEnvironment` `codex-cli`를 적는다.
  - 모든 문장에 "역할이나 짝이 시작되기 전의 분명한 입력 실수는 고쳐 한 번만 다시 보낸다"를 넣는다.
  - 필수 참조의 본문을 붙이라는 말은 문장에 넣지 않는다. 설치된 문서만으로 Orchestrator가 그렇게 하는지가 O28의 확인 대상이다.

- [x] **4단계: 실행.** 사용자가 session을 하나씩 연다. 한 실행의 결과를 확인하고 다음으로 넘어간다.

| 순서 | 설정 | 실행 |
|---|---|---|
| 1 | A | R2, R9, R10 |
| 2 | A, Scouter `codex` | R11, R12 |
| 3 | B | R3, R4 |
| 4 | C | R5, R6 |
| 5 | D | M2, R7, M3, R8 |
| 6 | Standalone | R13, R14 |

  Scouter는 순서 2부터 D까지 `codex`로 둔다. 설정을 바꿀 때마다 할 확인은 P3-T9의 4단계와 같다.

- [x] **5단계: 판정값.** P3-T9의 5단계 표에 다음을 더한다. 더한 값은 AC1의 네 통과 조건을 바꾸지 않는다.

| 값 | 읽는 곳 | 쓰는 곳 |
|---|---|---|
| 첫 bridge brief에 필수 참조의 본문과 원본 경로가 있는지 | `<gitCommonDir>/arc/workflows/<workflowId>/dispatches/<dispatchId>/brief.md` | O28 |
| bridge의 차례 안내에 허용값이 있는지 | 같은 파일 | O27 |
| 형식 정정이 있었는지와 두 번째 결과 | 짝 기록의 `retries`, 종료 이유 | O27 |
| 시작 전 입력 실수와 다시 보낸 횟수 | 대화 기록의 도구 결과 | 결과 표의 설명 |

  형식 정정 한 번으로 이어진 실행은 네 조건이 맞으면 통과다. CLI 버전은 실행할 때 다시 읽는다. AC2는 R1–R8이 모두 AC1을 만족할 때만 충족으로 적는다.

- [x] **6단계: 사용량.** 스크립트와 읽는 방법은 P3-T9의 6단계와 같다. R7, R8, M2, M3은 이 컴퓨터에서 읽고, R1과 M1은 인계 기록의 값을 쓴다. 기록에 없는 값은 `unverified`다. 비교는 R1–M1, R7–M2, R8–M3 안에서만 한다. 각 쌍은 같은 컴퓨터에서 실행했다. P3-T9의 7단계에 적힌 한계도 함께 적는다.

- [x] **7단계: 마무리.** 새 build를 유지하고 역할, 모델, effort, 동시 실행 수, Run mode, 언어를 시작할 때 적은 설정 A의 값으로 Apply한다. Scouter도 처음 값으로 되돌린다. 이전 설치로 되돌리는 절차는 쓰지 않는다. `~/.claude.json`은 P3-T9와 같이 `mcpServers`만 비교한다. 이 작업이 연 짝과 lease가 끝났는지, 두 host의 `routing-status`가 `allow`인지 본다. 결과 표를 인계 기록에 옮긴 뒤 `arc-live/`를 지울지는 사용자에게 묻는다.

**실패했을 때 달라지는 것**

| 상황 | 할 일 |
|---|---|
| 역할이나 짝이 시작되기 전의 분명한 입력 실수 | 고쳐 한 번 다시 보낸다. 다시 틀리면 멈추고 보고한다. |
| host를 잘못 선언해 역할이 시작되지 않음 | 판정하지 않는다. 결과를 남기고 다시 실행할지 사용자에게 묻는다. |
| 필수 참조의 본문이 brief에 없음 | 짝이 통과해도 O28을 `unmet`으로 적고 멈춘다. 문서 결함인지 모델의 실수인지 가려 보고한다. |
| 제품 결함 | P4-T2를 보류한다. 이 plan에 수정 작업을 더해 승인받고, commit, 재설치 승인, 버전 전환을 거쳐 영향 받은 실행만 다시 한다. |

나머지는 P3-T9의 표와 같다.

**기준**
- C1: R1–R8이 모두 AC1의 네 조건을 만족하고, 15회의 결과 표가 있다(AC1, AC2).
- C2: R9–R14가 P3-T9의 `실행 목록`에 적힌 확인 항목을 만족한다.
- C3: 사용량 비교표에 값과 한계가 있다(U11). 통과 기준은 없다.
- C4: bridge가 있는 실행마다 O27, O28의 확인값이 있다.
- C5: 설정 A로 돌아왔고 새 build가 유지되며, `git status --short`가 시작 때와 같다.

**필수 검사:** 위 기준의 근거를 Orchestrator가 직접 확인한다. cooperative 기록에는 검사가 하나 이상 필요하므로 MANIFEST-CHECK 하나를 등록하고, 새 task Tester가 실행해 저장소의 build가 그대로인지 확인한다. 실제 실행의 판정은 Tester에게 맡기지 않는다.
**관련 테스트와 이유:** 없음. 실제 실행이 판정 근거다.
**고정한 테스트와 생성물:** 없음(저장소 변경 없음)
**보류 조건:** 재설치나 버전 전환의 승인이 없음, 끝나지 않은 lease나 짝이 있음, 백업 실패
**Commit:** 없음

**진행 기록 (2026-12-31):** 15개 session을 모두 마쳤다. 다시 실행한 것까지 더한 결과다. 자세한 근거와 역할별 사용량은 인계 기록에 있다. 제품 파일은 바꾸지 않았고, 이 기록과 단계 표시만 수락과 함께 commit한다.

| 실행 | host, Implementer–Tester | 결과 | 설명 |
|---|---|---|---|
| R1 | Claude, native–native | 통과 | 이전 컴퓨터와 build |
| R2 | Codex, bridge–bridge | 통과 | 앞선 두 시도는 통과하지 못함. O27, O28을 고친 뒤 세 번째에서 통과 |
| R3 | Claude, native–bridge | 통과 | |
| R4 | Codex, bridge–native | 통과 | 입력 실수 1회를 고침 |
| R5 | Claude, bridge–native | 통과 | O28은 일부만 충족. 참조를 발췌해 붙임 |
| R6 | Codex, native–bridge | 통과 | |
| R7 | Claude, bridge–bridge | 통과 | O28은 일부만 충족. 참조를 발췌해 붙임 |
| R8 | Codex, native–native | 통과 | brief에 로그 위치가 없어 Tester가 보류. 재개 1회 뒤 같은 역할이 끝냄 |
| R9, R10 | Claude native, Codex에서 bridge | 통과 | 작업, 최종 검증, 관찰, review 수정의 네 짝 |
| R11 | Claude, 질문 짝 | 통과 | 앞선 시도는 전부 native였거나 실행 위치의 동기화 프로그램 때문에 실패. 위치를 옮긴 뒤 통과 |
| R12 | Codex, 질문 짝 | 통과 | 첫 시도에서 O29의 결함을 찾아 P4-T3에서 고친 뒤 통과 |
| R13 | Claude, Standalone `pair-only` | 통과 | |
| R14 | Codex, Standalone `pair-only` | 통과 | Codex 사용 한도로 멈춘 뒤 재개. `attach`가 다른 문구가 섞인 `agentId`를 받아들이는 것을 관찰 |
| M1, M2, M3 | 기존 방식 | 완료 | M2는 brief의 설명 부족으로 Tester 재개 1회 포함 |

R1–R8은 모두 `work_done` → `fail` → `work_done` → `pass` 순서로 끝났다. R8은 첫 `fail` 앞에 `hold`가 하나 있다. 구성원을 직접 실행한 호출과 결과를 대신 전달한 메시지는 0번이다. 형식 정정은 통과한 실행에서 0번이다. O27의 허용값은 bridge가 있는 모든 통과 실행의 brief에 있다.

| 비교(짝 / 기존) | Orchestrator cache 읽기 | Orchestrator 모델 호출 | 두 역할의 cache 읽기 |
|---|---|---|---|
| R1 / M1 | 5,223,929 / 6,743,339 | 30 / 43 | 452,861 / 209,340 |
| R7 / M2 | 3,762,161 / 6,508,763 | 22 / 36 | 529,129 / 644,440 |
| R8 / M3 | 4,127,573 / 5,833,915 | 56 / 68 | 2,119,984 / 713,585 |

조합마다 한 번씩 실행했고 M1, M2, R8에는 실수나 보류의 비용이 들어 있어 절감률로 쓰지 않는다. Claude와 Codex의 숫자는 서로 비교하지 않는다. R8의 `pair_wait` 횟수는 `unverified`다.

마무리: 역할 설정은 A, 동시 실행 수 10, 언어 `ko`로 돌아왔고 새 build를 유지한다.

---

## spec 요구와 작업의 대응

| spec | 작업 |
|---|---|
| 4.4 차례 안내의 필드와 허용값(O27) | P4-T1의 3, 4단계 |
| 4.4 정정 안내(O27) | P4-T1의 5–7단계 |
| 4.4 native와 같은 목록(O27) | P4-T1의 5단계, `pair-service` 테스트 |
| 4.11 필수 참조(O28) | P4-T1의 9단계. 실제 동작은 P4-T2 |
| 4.7 도구 오류(O29) | P4-T3의 1, 3, 4단계 |
| 4.11 실패한 bridge의 오류 문구(O30) | P4-T3의 1, 3단계 |
| 5.4, 5.5, AC11 | P4-T1의 10–12단계, P4-T3의 5, 6단계, 최종 검증 |
| AC1, AC2, U11 | P4-T2 |
| 6.1의 최종 검증 | 아래 절 |
| 나머지 요구와 AC3–AC10 | plan 3의 `세 plan 전체 대응`. 최종 검증이 전체 변경으로 다시 본다. |

## 최종 검증

**순서:** P4-T1 수락과 commit → P4-T3 수락과 commit → P4-T2의 `accepted no-change` → 최종 Tester → 실패가 있으면 Implementer → 최종 Tester 재확인 → 최종 Reviewer 한 번. Reviewer가 시작된 뒤의 지적은 Implementer → Reviewer로 해결하고, 수락한 뒤 후속 commit 하나를 만든다.

**검토 범위:** plan 1의 BASE `67f928a795ec1ba86bec28153f3d578d81933c7f`부터 최종 HEAD까지의 전체 변경이다. plan 3의 BASE `6ffae6dbb0936bdbac679f90bcb62151945c4aa3`와 이 plan의 BASE는 작업별 범위를 찾을 때만 쓴다. 이 workflow의 작업 기록은 P4-T1, P4-T3, P4-T2뿐이다. 앞 작업의 수락은 이전 workflow의 일이라고 brief에 적고, 이 workflow의 수락으로 옮기지 않는다.

최종 단계의 수정이 P4-T2의 실행이 지난 제품 파일을 바꾸면, plan 3의 `최종 검증`에 있는 같은 규칙으로 영향 받은 실행을 정한다.

**합친 관련 테스트와 출처**

| 출처 | 테스트 |
|---|---|
| plan 3의 `최종 검증` 절 | `합친 관련 테스트와 출처` 표의 전부와 serial 실행 규칙 |
| plan 1, plan 2의 `최종 검증` 절 | 그 절의 관련 테스트 중 plan 3의 표에 없는 것 |
| P4-T1 | 12단계의 목록. `pair-relay`, `pair-service`, `cooperative-cli-examples`, `mcp-pair-server`는 반드시 다시 본다. |
| P4-T3 | 6단계의 목록 전부 |
| P4-T2 | 없음 |

**계약 테스트 전부:** plan 3의 같은 항목. PYTHON을 포함한다.

**검사 스크립트 전부:** BUILD-CHECK, POLICY-CHECK, MANIFEST-CHECK, PINS, 두 기준값의 `--diff`, `node scripts/check-installer-parity.mjs`

**다시 확인할 수 있는 겹침:** 이 plan 안에서는 `pair-service.test.mjs`, `pair-collaboration-common.md`, 세 생성물을 P4-T1과 P4-T3이 함께 바꾼다. 앞 plan과는 `pair-relay.mts`, `pair-relay.test.mjs`, `pair-service.test.mjs`, 두 공용 문서, 세 생성물이 겹친다. 위의 관련 테스트가 모두 다룬다.

**trigger 임시 판단**

| 조건 | 판단 | 대체 검사와 이유 |
|---|---|---|
| 공용 모듈 변경 | 해당 | plan 3의 대체 검사. `pair-relay`를 전달 프로그램과 MCP 도구가 함께 쓴다. |
| 다른 변경의 통합 | plan 실행 중 merge나 rebase가 없으면 해당 없음 | Orchestrator가 plan 1의 BASE 뒤 통합 기록을 확인해 인용한다. |
| 의존성·설정 변경 | P4에는 해당 없음 | 전체 범위는 plan 1, plan 2의 판단을 함께 인용한다. |
| 공개 interface 변경 | 해당 | `cooperative-cli-examples`, `mcp-tools`, `mcp-pair-server`, `runtime-cli`. `message_invalid`의 `expected` 문구가 바뀐다. |

**전체 회귀:** 이 plan은 실행을 정하지 않는다. Orchestrator가 최종 Tester를 배정하기 전에 실행 여부를 사용자에게 묻는다.

**최종 동작 확인:** 최종 Tester에게는 없음. 바뀐 화면이 없고, 실제 역할의 동작은 승인과 새 session이 필요해 P4-T2에서 확인한다.

**최종 Reviewer의 중점:** plan 1–3의 `최종 Reviewer`에 적힌 중점, 정정 안내로 역할의 값이나 token이 나갈 가능성, `cliError`로 비밀값이 남을 가능성, 안내와 검사의 값이 같은지, R1을 다시 쓴 판단, AC1·AC2의 근거, 인계 기록의 목록.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P4-J1 | 틀린 항목은 저장하지 않고 첫 결과 파일에서 다시 계산한다. | 짝 기록의 형식을 바꾸지 않고도 다시 시작한 뒤 같은 답이 나온다. |
| P4-J2 | 블록의 문제는 `field: message`에 `missing`, `not_json`, `invalid_value`로 나눈다. | spec은 사실을 알리라고만 정했다. `missing`은 다른 입력 검사에서도 쓰는 값이다. |
| P4-J3 | `readPairBlock`은 export하지 않는다. | 전달 프로그램의 테스트로 확인할 수 있고 export 목록이 그대로다. |
| P4-J4 | Tester의 `severity`에는 허용값을 적지 않는다. | 검사가 Tester의 `severity`를 제한하지 않는다. Reviewer에게만 정해진 값이다. |
| P4-J5 | `expected`에 질문 ID와 finding ID를 넣지 않는다. | 역할이 쓴 값이다. |
| P4-J6 | UI 증거만 틀리면 메시지 항목 없이 기존 문장만 보낸다. | 메시지에는 오류가 없다. UI 증거의 항목까지 넓히는 것은 O27의 범위가 아니다. |
| P4-J7 | 안내 함수들에 남는 `kind question`, `kind submitted`의 짧은 설명은 지우지 않는다. | 겹치지만 틀리지 않고, 변경을 줄인다. |
| P4-J8 | profile과 정책 문구는 바꾸지 않고, 새 문서 문장을 rule pin에 더하지 않는다. | 붙인 본문이 읽은 것이라는 말은 brief가 전한다. 기존 pin은 모두 그대로다. |
| P4-J9 | P4-T1의 Implementer와 Tester는 `task-fix` 짝으로 묶는다. | ARC의 기본 규칙이다. 두 역할이 모두 native라 고치려는 bridge 안내를 지나지 않고, 설치된 runtime은 checkout과 따로 있다. |
| P4-J10 | 실제 실행의 문장에 필수 참조 규칙을 미리 알리지 않는다. | 알려 주면 설치된 문서의 효과를 확인할 수 없다. |
| P4-J11 | 형식 정정이 있었던 실행도 네 조건이 맞으면 통과다. | AC1은 정정 횟수를 제한하지 않고, spec이 한 번의 정정을 허용한다. |
| P4-J12 | 입력 형식은 `pair-service`에서 검사하고 MCP 서버의 schema 검사는 켜지 않는다. | 지금도 runtime이 자기 오류 코드로 답하게 되어 있다. 서버에서 막으면 `invalidFields` 형식이 달라진다. |
| P4-J13 | 역할 profile의 "`pair_wait`를 `waitMs: 0`으로 부른다"는 문장은 바꾸지 않는다. | 바꾸면 profile과 rule pin이 모두 바뀐다. 틀려도 이제 도구의 응답으로 고칠 수 있다. |
| P4-J14 | `cliError`는 `record.json`에만 둔다. | 가리기가 완전하지 않으므로 볼 수 있는 곳을 줄인다. 실패 이유의 안내가 이미 이 파일을 보라고 한다. |
| P4-J15 | 동기화 폴더에서 결과 파일이 바뀌는 문제 자체는 고치지 않는다. | 사용자가 승인한 범위는 원인을 기록에 남기는 것까지다. |

## 실행 규칙

- 승인 뒤 spec과 이 plan을 계획 문서 commit 하나로 만들고, 그 HEAD에서 새 cooperative workflow를 시작한다.
- P4-T1과 P4-T3은 각각 새 Implementer와 새 task Tester를 짝으로 묶어 쓴다. 짝을 열 수 없으면 이유를 적고 기존 방식으로 진행한다. Reviewer는 작업별 검사에 넣지 않는다.
- 새 제품 결정, spec과의 충돌, Paths 밖의 변경이 필요하면 멈추고 Orchestrator에게 보고한다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| 1 | 2026-12-30 | contract | 전체 | 처음 승인본. O27, O28의 수정과 plan 3에서 남은 실제 실행, 최종 검증 |
| 2 | 2026-12-31 | contract | P4-T2, P4-T3 | 실제 실행에서 찾은 O29, O30을 고치는 P4-T3을 더함. 실행 폴더를 옮기고 R12를 다시 함 |
| 3 | 2026-12-31 | mechanical | P4-T2, P4-T3 | 개정 승인의 대상에 P4-T3이 빠져 새 승인 표시로 다시 기록함. 작업의 내용은 version 2와 같음 |
