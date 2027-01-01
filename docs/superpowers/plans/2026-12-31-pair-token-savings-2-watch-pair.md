# 짝 협업 토큰 절약 plan 2: arc watch 짝 표시

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `arc watch`와 `arc_watch_events`가 짝의 대화와 상태를 보여 주고, `arc-pair-message` 블록과 짝 token은 어떤 출력에도 내지 않는다.

**Architecture:** 숨기기와 가리기는 모든 watch 글이 지나는 `lib/watch/policy.mjs`의 두 정리 함수에 넣는다. 짝의 내용은 역할의 대화 기록이 아니라 `~/.arc/pairs`의 `pair.json`과 메시지 파일에서 읽는다. 새 파일 `lib/watch/pair.mjs`가 읽기와 event 만들기를 맡고, `render.mjs`는 그리기만 한다.

**Tech Stack:** Node.js ESM(`lib/watch/*.mjs`, 손으로 쓰는 파일), `node:test`. 새 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-31-pair-token-savings-design.md`
- version 2, SHA-256 `c2464b327890e1053a2e24978198b51c6b312f3df9a8f1b1c064036b7f3955b7`. version 1은 2026-12-31에 사용자가 승인했고, version 2의 변경은 이 plan의 승인 때 함께 승인받는다
- P2-T5만 version 5(SHA-256 `57f01bca2c883af0f61a1ccebcc1b553e264e3185a48390b0a5fd1535868a261`)의 5.8절을 따른다. 사용자가 2026-12-31에 승인했다
- P2-T6은 version 6(SHA-256 `2c3153cfc1e9d8f61ae25b88724bb0e7d9c14aa0d3032287f05e71956662ffc4`)의 5.8절을 따른다. 사용자가 2027-01-01에 정했다
- 이 plan의 범위: 5.8절, 6.2절, S11, S12, S13. `arc_batch`의 입력 모양은 5.2절을 따른다.

**앞선 plan:** `docs/superpowers/plans/2026-12-31-pair-token-savings-1-reference-split.md`. 이 plan은 plan 1의 commit 뒤에 시작한다.

**대상:** checkout `/Users/yunho/Desktop/project/arc`, branch `feat/direct-role-collaboration`(사용자가 선택). 초안 때의 HEAD는 `aa393c0ded4dac91bd7f6a38d74e5c3a0ac4dfb7`이다. BASE는 plan 승인 뒤 만드는 계획 문서 commit이다.

**위치 표기:** 행 번호는 `aa393c0d` 기준이다. 함께 적은 함수 이름이나 문장으로 찾는다.

**수준과 위험:** Architectural, 위험 높음(비밀값 표시). 작업마다 Implementer와 Tester의 `task-fix` 짝을 쓰고, 세 plan이 모두 끝난 뒤 최종 Tester와 최종 Reviewer를 둔다.

**범위 밖:** `arc_batch` 자체와 relay가 붙이는 글(plan 3), 새 watch 옵션, 짝 저장 형식의 변경, push, PR merge, 재설치, 실제 실행.

## Global Constraints

- 종류는 `pair`이고 배경은 없다. 이름은 `AGENT`, 글자색은 `1;97`로 에이전트 메시지와 같다(P2-T6). P2-T3의 `PAIR`와 `1;38;5;223`은 P2-T6이 바꾸기 전의 값이다.
- 메시지의 첫 줄은 `<보낸 역할> ───→ <받는 역할>`만이다. 역할 이름은 `roleBadgeColors` 배경을 쓴다. 화살표는 배경이 없고 앞뒤에 공백 한 칸을 둔다.
- 메시지에는 짝 ID, 순번, Task 번호, `work done`, `fixed F1` 같은 말을 verbose에서도 보이지 않는다.
- 화면의 고정 문구와 `docs/harness-operation.md`는 영어, `docs/harness-operation-ko.md`는 한국어다.
- `pair.json`과 `messages/<seq>.json`만 읽는다. brief, 제어, relay, `seen` 파일은 열지 않는다. token hash와 `agentId`는 어디에도 넘기지 않는다.
- 파일은 `lib/runtime/host-native.mjs`의 `openNoFollow`로 연다. watch는 `management`, `installer`, `safe-fs`를 import하지 않는다.
- 짝을 읽다 난 오류는 다른 watch 출력에 영향을 주지 않는다.
- 테스트는 임시 home만 쓴다. 실제 `~/.arc`를 읽거나 바꾸지 않는다. token은 `pair-<12자리 hex>.<43자>` 형태의 가짜 값만 쓴다.
- `lib/watch`는 2칸 들여쓰기를 따른다. 모든 명령은 저장소 루트에서 실행한다.
- 구현 역할은 Git을 바꾸지 않는다. commit은 Orchestrator가 수락한 뒤 만든다.

## Review Focus

spec이 직접 적지 않은 위험이다. 각 테스트를 해당 작업에 넣었다.

1. **블록 안에 비밀값처럼 보이는 key가 있음**: 가리기가 JSON을 먼저 깨뜨려 정상 블록에 `unreadable` 문구가 남으면 안 된다. P2-T1 `S12 pair message blocks are hidden`
2. **watch를 켠 뒤 새 worktree가 범위에 들어옴**: 먼저 열린 짝도 최근 10분의 일부터 보여야 한다. P2-T4 `a pair that joins the scope later starts with its recent events`
3. **두 확인 사이에 상태가 여러 번 바뀜**: 멈췄다가 바로 끝난 짝은 `ended` 한 줄만 나오고 오류가 없어야 한다. P2-T4 `state changes are compared with the last read state`
4. **오래된 메시지를 두 번째 시도에서 읽음**: 10분보다 오래된 글이 새 일처럼 나오면 안 된다. P2-T4 `an old message read on a retry stays hidden`
5. **좁은 터미널**: 긴 본문이 접혀도 들여쓰기와 결과 색이 유지되어야 한다. P2-T3 `pair text wraps inside the body column`

## 공통 명령

| 이름 | 명령 | 통과 결과 |
|---|---|---|
| BUILD | `node scripts/build.mjs` | 종료 코드 0 |
| BUILD-CHECK | `node scripts/build.mjs --check` | 종료 코드 0 |
| NODE-TEST | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일>` | 종료 코드 0, `fail 0` |
| MANIFEST | `node scripts/update-manifest.mjs` | 종료 코드 0 |
| MANIFEST-CHECK | `node scripts/update-manifest.mjs --check` | 종료 코드 0 |

테스트가 `lib/runtime/`를 import하므로 작업을 시작할 때 BUILD를 한 번 실행한다. 이 폴더는 `.gitignore`의 생성물이라 commit에 넣지 않는다. 이 plan은 `src/`를 바꾸지 않는다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | P2-T1 | none | — |
| B2 | P2-T2 | none | `MANIFEST.sha256`을 P2-T1과 함께 `in-task`로 바꾼다. |
| B3 | P2-T3 | P2-T1, P2-T2 | T1의 정리 함수로 본문을 만들고, T2가 바꾼 `render.mjs`를 이어서 바꾼다. |
| B4 | P2-T4 | P2-T3 | T3의 event 함수를 부른다. |
| B5 | P2-T5 | P2-T4, P3-T1 | T4의 연결을 고친다. 앞 작업이 끝난 작업 폴더에서 시작한다. |
| B6 | P2-T6 | P2-T5, P3-T6 | T3의 배지를 바꾼다. 앞 작업이 끝난 작업 폴더에서 시작한다. |

## Deferred Artifacts

없음. 작업마다 `MANIFEST.sha256`을 새로 만든다(`in-task`). 미루면 이 파일만 바꾸는 통합 작업과 commit이 하나 늘고, 차례로 거치는 단계의 수는 넷으로 같다.

## 파일 구성

| 파일 | 책임 | 변경 |
|---|---|---|
| `lib/watch/policy.mjs` | 블록 숨기기, 짝 token 가리기 | P2-T1 |
| `lib/watch/watcher.mjs` | 빈 줄과 짝 도구 줄 거르기, 짝 읽기 연결 | P2-T1, P2-T4 |
| `lib/watch/normalize-claude.mjs` | `arc_batch`의 단계 이름 | P2-T2 |
| `lib/watch/render.mjs` | `arc_batch` 줄, `PAIR` 표시와 JSON 필드 | P2-T2, P2-T3 |
| `lib/watch/model.mjs` | 새 종류와 한도 | P2-T3 |
| `lib/watch/pair.mjs` | 새 파일. 본문과 event(P2-T3), 읽기(P2-T4) | P2-T3, P2-T4 |
| `tests/node/watch-pair.test.mjs` | 새 파일. 짝의 화면, JSON, 읽기 | P2-T3, P2-T4 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | event 표와 JSON 필드 | P2-T4 |
| `lib/watch/normalize-codex.mjs` | Codex의 도구 줄 | 변경 없음(`arcMcpCallText`를 함께 쓴다) |
| `lib/watch/dispatch.mjs`, `scope.mjs`, `args.mjs`, `snapshot.mjs`, `index.mjs` | dispatch 읽기, 범위, 옵션, snapshot | 변경 없음(짝은 따로 읽고, `homes.user`를 이미 넘긴다) |
| `src/runtime/pair-store.mts`, `pair-relay.mts` | 저장 형식과 안내 글 | 변경 없음(읽기만 한다) |

---

## P2-T1: 메시지 블록과 짝 token을 watch에서 숨기기

**목표와 범위:** 모든 watch 출력에서 `arc-pair-message` 블록과 차례 안내를 지우고 짝 token을 가린다. 성공한 `pair_send`와 `pair_wait` 줄은 verbose에만 남긴다. 블록 숨기기와 token 가리기는 같은 두 함수 안에서 순서가 정해져야 하고(숨기기가 먼저) S12 하나로 판정하므로 한 작업에 둔다.

**Files:**
- 변경: `lib/watch/policy.mjs`, `lib/watch/watcher.mjs`
- 테스트: `tests/node/watch-policy.test.mjs`, `tests/node/watch-watcher.test.mjs`
- 생성물: `MANIFEST.sha256`
- 변경 없음: `lib/watch/normalize-claude.mjs`, `normalize-codex.mjs`(도구 이름을 이미 그대로 넘긴다), `docs/`(P2-T4에서 함께 적는다)

**Parallel:**
- Batch: B1
- After: none
- Paths: `lib/watch/policy.mjs`, `lib/watch/watcher.mjs`, `tests/node/watch-policy.test.mjs`, `tests/node/watch-watcher.test.mjs`, `MANIFEST.sha256`
- Shared: `MANIFEST.sha256` (in-task)
- Serial reason: none

**Interfaces:**
- Consumes: 테스트에서만 `composeTurnBrief({pair,role,next,message})`, `parsePairBlock(output)`(`lib/runtime/pair-relay.mjs`)과 `pairRecord()`(`tests/node/pair-fixtures.mjs`)
- Produces: `hidePairMessages(text: string): string`. `sanitizeText(value)`와 `sanitizeMessage(value)`의 signature는 그대로다.

**Spec과 AC:** 5.8절 "블록 숨기기", "token", "도구 줄"의 첫 문장. S12

- [x] **1단계: 실패하는 정리 테스트.** `tests/node/watch-policy.test.mjs`에 더한다.

```js
import {composeTurnBrief, parsePairBlock} from '../../lib/runtime/pair-relay.mjs';
import {pairRecord} from './pair-fixtures.mjs';

const BEGIN = '<!-- arc-pair-message:begin -->', END = '<!-- arc-pair-message:end -->';
const SECRET = 'Ab3_-'.repeat(8) + 'xyz', PAIR_TOKEN = `pair-0123456789ab.${SECRET}`;
const block = body => `${BEGIN}\n${body}\n${END}`;
const MESSAGE = '{"kind":"hold","seq":1,"body":{}}';

test('S12 pair tokens are masked anywhere and a pair ID alone stays', () => {
  assert.equal(SECRET.length, 43);
  for (const text of [PAIR_TOKEN, `tokens: ["${PAIR_TOKEN}","x"]`, `\`${PAIR_TOKEN}\``, `see (${PAIR_TOKEN}).`, `a\x1b[31m${PAIR_TOKEN}`]) {
    for (const clean of [sanitizeText, sanitizeMessage]) {
      assert.ok(!clean(text).includes(SECRET), text);
      assert.ok(clean(text).includes('***'), text);
    }
  }
  assert.equal(sanitizeText(`["${PAIR_TOKEN}"]`), '["***"]');
  assert.equal(sanitizeText('pair-0123456789ab opened'), 'pair-0123456789ab opened');
});

test('S12 pair message blocks are hidden', () => {
  assert.ok(parsePairBlock(block(MESSAGE)), 'the markers match the runtime');
  for (const [input, expected] of [
    [`before\n${block(MESSAGE)}\nafter`, 'before\nafter'],
    [`before\n${block('```json\n' + MESSAGE + '\n```')}`, 'before'],
    [`${block(MESSAGE)}\nmiddle\n${block(MESSAGE)}`, 'middle'],
    [`before\r\n${BEGIN}  \r\n${MESSAGE}\r\n${END}\r\nafter`, 'before\nafter'],
    [`before\n${block('{"token":"abc"}')}`, 'before'],
    [`before\n${BEGIN}\n{"kind"`, 'before\n[pair message block incomplete, hidden]'],
    [`before\n${block('{"kind"')}\nafter`, 'before\n[pair message block unreadable, hidden]\nafter'],
    [`before\n${END}\nafter`, 'before\nafter'],
    [block(MESSAGE), ''],
    [`Use ${BEGIN} here`, `Use ${BEGIN} here`],
  ]) {
    assert.equal(sanitizeMessage(input), expected, input);
    assert.equal(sanitizeMessage(sanitizeMessage(input)), expected, input);
    assert.equal(sanitizeText(input), expected.replaceAll('\n', ' '), input);
  }
});

test('S12 relay turn instructions fold up to the last end marker', () => {
  const turn = composeTurnBrief({pair:pairRecord(), role:'arc_implementer', next:'work', message:null});
  const [first, ...rest] = turn.split('\n');
  const withExample = [first, '# /skills/arc/references/example.md', block(MESSAGE), 'More rules.', ...rest].join('\n');
  for (const text of [turn, withExample])
    assert.equal(sanitizeMessage(`Implement T1.\n${text}\nAttach UI evidence.`), 'Implement T1.\n[pair turn instructions hidden]\nAttach UI evidence.');
  const quoted = 'ARC pair turn. Follow the approved assignment.\nThis is the first line.';
  assert.equal(sanitizeMessage(quoted), quoted);
});
```

- [x] **2단계: 실패하는 watcher 테스트.** `tests/node/watch-watcher.test.mjs`에 더한다. `setup`, `cm`, `iso`, `TIME`은 파일에 이미 있다.

```js
for (const verbose of [false,true]) test(`S12 watch hides pair blocks and pair tool calls, verbose ${verbose}`, async t => {
  const s = setup(t,{verbose}), id = 'pairrole1', secret = 'Ab3_-'.repeat(8)+'xyz';
  const block = '<!-- arc-pair-message:begin -->\n{"kind":"hold","seq":1,"body":{}}\n<!-- arc-pair-message:end -->';
  const line = (type,content) => ({type,timestamp:iso(TIME),message:{content}});
  const call = (tool,name) => ({type:'tool_use',id:tool,name:`mcp__arc-pair__${name}`,input:{token:`pair-0123456789ab.${secret}`}});
  s.cl(id,[cm(id,s.cwd,`Use pair-0123456789ab.${secret}`),
    line('assistant',[{type:'thinking',thinking:`plan\n${block}`},{type:'text',text:block},{type:'text',text:`report\n${block}`}]),
    line('assistant',[call('p1','pair_send'),call('p2','pair_wait')]),
    line('user',[{type:'tool_result',tool_use_id:'p2',is_error:true,content:'x'}])]);
  s.c('codexrole',[{timestamp:iso(TIME),type:'event_msg',payload:{type:'item_completed',item:{type:'McpToolCall',server:'arc-pair',tool:'pair_send'}}}]);
  const events = await s.w.start(), tools = kind => events.filter(e=>e.kind===kind).map(e=>e.tool).sort();
  assert.deepEqual(events.filter(e=>e.kind==='agent').map(e=>e.text),['report']);
  assert.deepEqual(tools('tool'),verbose ? ['arc-pair.pair_send','mcp__arc-pair__pair_send','mcp__arc-pair__pair_wait'] : []);
  assert.deepEqual(tools('tool_failed'),['mcp__arc-pair__pair_wait']);
  for (const event of events) for (const out of [renderHuman(event,{width:400,color:false,verbose}),renderHuman(event,{width:400,color:true,verbose}),renderJson(event)])
    for (const hidden of ['arc-pair-message',secret]) assert.ok(!out.includes(hidden),out);
});
```

- [x] **3단계: 실패를 확인한다.** P2-T1-K1을 실행한다. 기대: 새 테스트 다섯 개만 실패한다.

- [x] **4단계: `lib/watch/policy.mjs`.** `maskSecrets`의 `sk-` 줄 바로 앞에 아래 한 줄을 더한다.

```js
    .replace(/pair-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}/gi, '***')
```

아래 함수를 더한다. `sanitizeText`와 `sanitizeMessage`는 제어 문자열을 지우는 처음 두 `replace`의 결과에 `hidePairMessages`를 적용하고, 나머지 순서는 그대로 둔다. 가리기보다 먼저 해야 블록 안의 JSON이 깨지지 않는다.

```js
// Copies of the relay text. watch-policy.test.mjs compares them with what the runtime writes.
const PAIR_BEGIN = '<!-- arc-pair-message:begin -->';
const PAIR_END = '<!-- arc-pair-message:end -->';
const PAIR_TURN = 'ARC pair turn. Follow the approved assignment.';

function readablePairBlock(lines) {
  const body = lines.filter(Boolean);
  if (['```json','```'].includes(body[0]) && body.at(-1) === '```') { body.shift(); body.pop(); }
  try { JSON.parse(body.join('\n')); return true; } catch { return false; }
}

export function hidePairMessages(text) {
  if (!text.includes(PAIR_BEGIN) && !text.includes(PAIR_END)) return text;
  const lines = text.split(/\r\n|\r|\n/).map(line => line.trimEnd());
  // The instructions may quote marker examples, so only the last end marker closes them.
  const turn = lines.findIndex(line => line.startsWith(PAIR_TURN)), last = lines.lastIndexOf(PAIR_END);
  if (turn >= 0 && last > turn) lines.splice(turn, last - turn + 1, '[pair turn instructions hidden]');
  const kept = [];
  for (let i=0;i<lines.length;i++) {
    if (lines[i] === PAIR_END) continue;
    if (lines[i] !== PAIR_BEGIN) { kept.push(lines[i]); continue; }
    const end = lines.indexOf(PAIR_END, i + 1);
    if (end < 0) { kept.push('[pair message block incomplete, hidden]'); break; }
    if (!readablePairBlock(lines.slice(i + 1, end))) kept.push('[pair message block unreadable, hidden]');
    i = end;
  }
  return kept.join('\n');
}
```

- [x] **5단계: `lib/watch/watcher.mjs`.** `normalize`의 `isVisible` 줄(320행) 바로 뒤에 더한다. `PAIR_TOOL`은 파일 위쪽에 둔다.

```js
const PAIR_TOOL = /^(?:mcp__arc-pair__|arc-pair\.)pair_(?:send|wait)$/;
// in normalize(), after the isVisible check:
if (!verbose && e.kind==='tool' && PAIR_TOOL.test(e.tool)) continue;
// A message that held only a pair block leaves no line.
if (MESSAGE_KINDS.includes(e.kind) && e.text?.includes('arc-pair-message') && !sanitizeMessage(e.text)) continue;
```

- [x] **6단계: 통과를 확인한다.** MANIFEST를 실행한 뒤 필수 검사를 모두 실행한다. 기대: 모두 종료 코드 0. `AC-W30 masks a 4 MiB repeated flag input within five seconds`도 통과한다.

**완료 기준**

| ID | 기준 |
|---|---|
| P2-T1-AC1 | 완전한 블록, 여러 블록, 끝 표시가 없는 블록, 읽을 수 없는 블록, 끝 표시만 있는 글이 5.8절대로 처리된다(S12) |
| P2-T1-AC2 | runtime이 만든 차례 안내가 표시의 예가 붙어 있어도 `[pair turn instructions hidden]` 한 줄로 바뀐다(S12) |
| P2-T1-AC3 | 가짜 짝 token이 배열, 백틱, 본문 어디에서도 나오지 않고, 짝 ID만 있는 글은 그대로다(S12) |
| P2-T1-AC4 | 기본, verbose, JSON 출력에 블록이 없고, 블록만 있던 AGENT 줄이 없다. 실패한 짝 도구는 기본 화면에 남는다(S12) |

**필수 검사**

| ID | 명령 |
|---|---|
| P2-T1-K1 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/watch-policy.test.mjs tests/node/watch-watcher.test.mjs` |
| P2-T1-K2 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/watch-render.test.mjs tests/node/watch-markdown.test.mjs tests/node/watch-cli.test.mjs tests/node/mcp-watch.test.mjs tests/node/watch-import-graph.test.mjs` |
| P2-T1-K3 | `node scripts/update-manifest.mjs --check` |

K2는 두 정리 함수를 거치는 다른 출력과 import 규칙을 확인한다.

**고정해 둔 것:** `MANIFEST.sha256`에 `lib/watch`의 파일별 hash가 있다(245-256행). 가리기의 기존 결과는 `watch-policy.test.mjs`가 고정하며 바꾸지 않는다. 검색한 fixture와 설치 목록에는 다른 고정값이 없었다.

**멈출 조건:** 기존 가리기 테스트의 기대값을 바꿔야 통과하는 경우, runtime이 만든 안내의 첫 줄이나 표시가 위 상수와 다른 경우

**Commit:** 수락한 뒤 Orchestrator가 `feat(watch): 짝 메시지 블록과 token을 출력에서 숨김`으로 만든다.

**실행 결과:** 2026-12-31, 짝 `pair-6a0340a2357c`이 수정 없이 첫 검증에서 통과했다. K1 254개, K2 190개 통과, K3 종료 코드 0.

---

## P2-T2: `arc_batch`의 단계 이름 표시

**목표와 범위:** spec 5.2절의 입력에서 단계 이름을 뽑아 `arc_batch record → prepare assign-agent → prepare_dispatch · T1`처럼 보여 준다. 도구 자체는 만들지 않는다.

**Files:**
- 변경: `lib/watch/normalize-claude.mjs`, `lib/watch/render.mjs`
- 테스트: `tests/node/watch-normalize-claude.test.mjs`, `tests/node/watch-normalize-codex.test.mjs`, `tests/node/watch-render.test.mjs`
- 생성물: `MANIFEST.sha256`
- 변경 없음: `lib/watch/normalize-codex.mjs`(218행이 `arcMcpCallText`를 부르고 앞의 네 글자를 뗀다)

**Parallel:**
- Batch: B2
- After: none
- Paths: `lib/watch/normalize-claude.mjs`, `lib/watch/render.mjs`, `tests/node/watch-normalize-claude.test.mjs`, `tests/node/watch-normalize-codex.test.mjs`, `tests/node/watch-render.test.mjs`, `MANIFEST.sha256`
- Shared: `MANIFEST.sha256` (in-task)
- Serial reason: P2-T1과 같은 `MANIFEST.sha256`을 `in-task`로 새로 만든다.

**Interfaces:**
- Consumes: 없음
- Produces: `arcMcpCallText('arc_batch', args): string`이 `arc_batch <단계> → <단계> · <Task>`를 돌려준다. event는 지금처럼 `{kind:'tool', tool:'arc', text:'batch ...'}`이고, 사람이 읽는 줄에서만 `arc_batch`로 잇는다.

**Spec과 AC:** 5.8절 "도구 줄"의 `arc_batch` 부분. S13

- [x] **1단계: 실패하는 테스트.** `tests/node/watch-normalize-claude.test.mjs`에 더한다. `tool`과 `claude`는 파일에 이미 있다.

```js
const batch = steps => ({platform:'claude',cwd:'/w',workflow:'example',steps});
const STEPS = [
  {tool:'arc_record',input:{requestId:'register-t1',expectedRevision:4,evidence:{note:'private'}}},
  {tool:'arc_prepare',input:{requestId:'assign-t1',operation:'assign-agent',taskId:'T1',arguments:{secret:'private'}}},
  {tool:'arc_prepare_dispatch',input:{role:'arc_implementer',taskId:'T2',brief:'private'}},
];
test('S13 arc_batch shows its step names and the first task', () => {
  const text = 'arc_batch record → prepare assign-agent → prepare_dispatch · T1';
  assert.equal(claude.arcMcpCallText('arc_batch',batch(STEPS)),text);
  assert.deepEqual(tool('mcp__arc__arc_batch',batch(STEPS)),[{kind:'tool',tool:'arc',text:text.slice('arc_'.length)}]);
  assert.equal(claude.arcMcpCallText('arc_batch',batch([{tool:'arc_observe',input:{event:'completed',dispatchId:'D1'}},
    {tool:'arc_handoff_record_write',slug:'demo',input:{content:'private'}}])),'arc_batch observe completed → handoff_record_write');
});
test('S13 arc_batch omits invalid values and keeps the 200 code point limit', () => {
  for (const steps of [undefined,'x',[null,{},{tool:7},{tool:'Bash'},{tool:'arc_bad name'}]])
    assert.equal(claude.arcMcpCallText('arc_batch',batch(steps)),'arc_batch');
  assert.equal(claude.arcMcpCallText('arc_batch',batch([{tool:'arc_prepare',input:{operation:'a b',taskId:'T 1'}}])),'arc_batch prepare');
  const long = claude.arcMcpCallText('arc_batch',batch(Array(10).fill({tool:'arc_prepare',input:{operation:'x'.repeat(64)}})));
  assert.equal([...long].length,200);
  assert.ok(long.endsWith('…'));
});
```

`tests/node/watch-normalize-codex.test.mjs`에 더한다. `item`은 파일에 이미 있다.

```js
test('S13 Codex arc_batch calls show the same step names', () => {
 const args={platform:'codex',cwd:'/w',workflow:'w',steps:[{tool:'arc_run_dispatch',input:{dispatchId:'D1'}},{tool:'arc_result',input:{taskId:'T1'}}]};
 for (const value of [args,JSON.stringify(args)])
  assert.deepEqual(item('McpToolCall',{server:'arc',tool:'arc_batch',arguments:value}),[{kind:'tool',tool:'arc',text:'batch run_dispatch → result · T1'}]);
});
```

`tests/node/watch-render.test.mjs`에 더한다.

```js
test('S13 an arc_batch line keeps the tool name in one word', () => {
  const show = text => renderHuman({...event,kind:'tool',tool:'arc',text},options).slice(16);
  assert.equal(show('batch record → prepare assign-agent · T1'),'TOOL     arc_batch record → prepare assign-agent · T1');
  assert.equal(show('batch'),'TOOL     arc_batch');
  assert.equal(show('status-batch · platform codex'),'TOOL     arc status-batch · platform codex');
});
```

- [x] **2단계: 실패를 확인한다.** P2-T2-K1을 실행한다. 기대: 이름이 `S13`으로 시작하는 새 테스트 네 개만 실패한다.

- [x] **3단계: 구현.** `normalize-claude.mjs`에 아래 함수를 더한다. `arcMcpCallText`는 `params`를 만든 바로 뒤에 `toolName === 'arc_batch'`이면 `clipCodePoints(sanitizeText(arcBatchText(params)), 200).text`를 돌려준다. 기존 식별자 검사도 `identifier`를 쓰게 바꾼다.

```js
const identifier = value => string(value) && /^[A-Za-z0-9._:-]{1,64}$/.test(value);

function arcBatchText({steps}) {
  const known = (Array.isArray(steps) ? steps : []).filter(step => object(step) && identifier(step.tool) && step.tool.startsWith('arc_'));
  const names = known.map(({tool,input}) => {
    const detail = {arc_prepare:input?.operation,arc_observe:input?.event}[tool];
    return tool.slice('arc_'.length) + (identifier(detail) ? ` ${detail}` : '');
  });
  const task = known.map(step => step.input?.taskId).find(identifier);
  return ['arc_batch',names.join(' → ')].filter(Boolean).join(' ') + (task ? ` · ${task}` : '');
}
```

`render.mjs`의 `eventText`에서 도구 줄을 만드는 마지막 `return`(64행) 앞에 더한다.

```js
    if (event.tool === 'arc' && /^batch(?: |$)/.test(event.text)) return sanitizeText(`arc_${event.text}`);
```

- [x] **4단계: 통과를 확인한다.** MANIFEST를 실행한 뒤 필수 검사를 모두 실행한다. 기대: 모두 종료 코드 0.

**완료 기준**

| ID | 기준 |
|---|---|
| P2-T2-AC1 | Claude와 Codex의 `arc_batch` 호출이 5.8절의 예와 같은 줄로 보인다(S13) |
| P2-T2-AC2 | 단계의 다른 입력은 보이지 않고, 글자 검사와 200자 제한이 그대로 적용된다(S13) |
| P2-T2-AC3 | 다른 ARC 도구의 줄과 event는 바뀌지 않는다 |

**필수 검사**

| ID | 명령 |
|---|---|
| P2-T2-K1 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/watch-normalize-claude.test.mjs tests/node/watch-normalize-codex.test.mjs tests/node/watch-render.test.mjs` |
| P2-T2-K2 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/mcp-env.test.mjs` |
| P2-T2-K3 | `node scripts/update-manifest.mjs --check` |

K2의 파일은 두 정규화 함수와 `renderJson`을 직접 import한다.

**고정해 둔 것:** 기존 ARC 도구 줄의 글은 `watch-normalize-claude.test.mjs:12-62`와 `watch-normalize-codex.test.mjs:178-188`이 고정하며 바꾸지 않는다. `MANIFEST.sha256`은 새로 만든다. 다른 고정값은 검색에서 찾지 못했다.

**멈출 조건:** `normalize-codex.mjs`를 바꿔야만 통과하는 경우

**Commit:** 수락한 뒤 Orchestrator가 `feat(watch): arc_batch의 단계 이름을 표시`로 만든다.

**실행 결과:** 2026-12-31, 짝 `pair-c26fdd88d4fa`이 수정 없이 첫 검증에서 통과했다. K1 173개, K2 13개 통과(Windows 전용 1개 건너뜀), K3 종료 코드 0.

---

## P2-T3: `PAIR` 줄의 화면, 색, JSON

**목표와 범위:** 짝 기록과 메시지 하나를 watch event로 바꾸는 함수와 그 표시를 만든다. 파일은 읽지 않으므로 이 commit만으로는 watch 화면이 달라지지 않는다.

**Files:**
- 새 파일: `lib/watch/pair.mjs`, `tests/node/watch-pair.test.mjs`
- 변경: `lib/watch/model.mjs`, `lib/watch/render.mjs`
- 테스트: `tests/node/watch-render.test.mjs`, `tests/node/watch-watcher.test.mjs`(267행의 종류 목록)
- 생성물: `MANIFEST.sha256`
- 변경 없음: `lib/watch/labels.mjs`(`roleFromName`을 그대로 쓴다), `lib/watch/text-width.mjs`(`wrapLine`을 그대로 쓴다)

**Parallel:**
- Batch: B3
- After: P2-T1, P2-T2
- Paths: `lib/watch/pair.mjs`, `lib/watch/model.mjs`, `lib/watch/render.mjs`, `tests/node/watch-pair.test.mjs`, `tests/node/watch-render.test.mjs`, `tests/node/watch-watcher.test.mjs`, `MANIFEST.sha256`
- Shared: `MANIFEST.sha256` (in-task)
- Serial reason: 본문이 P2-T1의 `sanitizeMessage`로 블록과 token을 지우고, P2-T2가 바꾼 `render.mjs`와 그 테스트를 이어서 바꾼다.

**Interfaces:**
- Consumes: `sanitizeText`, `sanitizeMessage`, `clipCodePoints`(`policy.mjs`), `roleFromName(name)`(`labels.mjs`)
- Produces(`lib/watch/pair.mjs`):
  - `pairMessageLines({kind, body}, {verbose?: boolean}): string[]`
  - `pairStateEvent(record, pairEvent: 'opened'|'paused'|'resumed'|'ended', ts: string): WatchEvent`
  - `pairMessageEvent(record, message, {verbose?: boolean}): WatchEvent`
  - `record`의 필드: `pairId`, `kind`, `state`, `pauseReason?`, `endReason?`, `workflowId?`, `taskId?`, `cwd?`, `createdAt`, `updatedAt`, `members[{role, platform}]`
  - event의 `lines: string[]`는 사람이 읽는 본문이고 JSON에는 나오지 않는다. `text`는 전체 본문이다.
- Produces(`WATCH_LIMITS`): `pairTextMax:400`, `pairFindingsMax:5`

**Spec과 AC:** 5.8절의 화면 1과 2, "표시 규칙", "JSON". S11

- [x] **1단계: 실패하는 테스트.** `tests/node/watch-pair.test.mjs`를 만든다.

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {pairMessageEvent, pairStateEvent} from '../../lib/watch/pair.mjs';
import {displayWidth, renderHuman, renderJson, tagColor} from '../../lib/watch/render.mjs';
import {WATCH_KINDS} from '../../lib/watch/model.mjs';
import {AT, PAIR_ID, SHA, member, pairRecord} from './pair-fixtures.mjs';

const I = 'arc_implementer', T = 'arc_tester', PAD = '\n' + ' '.repeat(25);
const claudePair = (over = {}) => pairRecord({members:[member(I,{platform:'claude'}),member(T,{platform:'claude'})],...over});
const message = (seq, from, kind, body, over = {}) => ({version:1,pairId:PAIR_ID,seq,from,to:from === I ? T : I,kind,body,
  bodySha256:SHA('c'),source:'pair-tool',createdAt:AT,...over});
const work = (over = {}) => ({summary:'parseList를 구현했다.',changedPaths:['src/list.mjs'],fixedFindingIds:[],
  focusedChecks:[{command:'a',exitCode:0},{command:'b',exitCode:1}],sectionsRead:[],stagingRequired:[],...over});
const FINDING = {id:'F1',severity:'high',location:'src/list.mjs:3',summary:"parseList('') returns [''] instead of an empty array",expected:'[]',actual:"['']"};
const verdict = (result, runs, verdicts, over = {}) => ({result,checks:runs.map((run,i) => ({checkId:`K${i+1}`,run,verdict:'proven',command:null,exitCode:0,evidence:null})),
  criteria:verdicts.map((value,i) => ({id:`AC${i+1}`,verdict:value,evidence:null})),findings:[],resolvedFindingIds:[],...over});
const FAIL = verdict('fail',['passed','failed'],['proven','unmet'],{findings:[FINDING]});
const show = (event, over = {}) => renderHuman(event,{width:200,color:false,verbose:false,...over}).slice(9);
const sent = (value, {record = claudePair(), ...over} = {}) => show(pairMessageEvent(record,value,over),over);

test('S11 screen 1: opened, messages and ended', () => {
  const record = claudePair();
  assert.equal(show(pairStateEvent(record,'opened',AT)),`arc    PAIR     ${PAIR_ID} opened · task-fix · IMPLEMENTER, TESTER`);
  assert.equal(sent(message(1,I,'work_done',work())),
    `CLAUDE PAIR     IMPLEMENTER ───→ TESTER${PAD}parseList를 구현했다.${PAD}files: src/list.mjs · ran 2 checks: exit 0, 1`);
  assert.equal(sent(message(2,T,'verdict',FAIL)),`CLAUDE PAIR     TESTER ───→ IMPLEMENTER${PAD}FAIL · K1 passed · K2 failed · AC1 proven · AC2 unmet`
    + `${PAD}F1 high src/list.mjs:3 parseList('') returns [''] instead of an empty array${PAD}expected [] · actual ['']`);
  assert.equal(sent(message(4,T,'verdict',verdict('pass',['passed','passed'],['proven','proven'],{resolvedFindingIds:['F1']}))),
    `CLAUDE PAIR     TESTER ───→ IMPLEMENTER${PAD}PASS · K1, K2 passed · AC1, AC2 proven · resolved F1`);
  assert.equal(show(pairStateEvent({...record,state:'passed',endReason:'verified'},'ended',AT)),`arc    PAIR     ${PAIR_ID} ended: passed (verified)`);
});

test('S11 screen 2: hold without a receiver, paused, resumed and escalated', () => {
  const record = pairRecord(), hold = {reason:'environment_blocked',detail:'실행 파일이 없다.',needs:'실행 파일 설치'};
  assert.equal(sent(message(1,I,'hold',hold,{to:null}),{record}),
    `CODEX  PAIR     IMPLEMENTER${PAD}HOLD environment_blocked${PAD}실행 파일이 없다.${PAD}needs: 실행 파일 설치`);
  assert.equal(show(pairStateEvent({...record,state:'paused',pauseReason:'environment_blocked'},'paused',AT)),`arc    PAIR     ${PAIR_ID} paused: environment_blocked`);
  assert.equal(show(pairStateEvent(record,'resumed',AT)),`arc    PAIR     ${PAIR_ID} resumed`);
  assert.equal(show(pairStateEvent({...record,state:'escalated',endReason:'execution_failed'},'ended',AT)),`arc    PAIR     ${PAIR_ID} ended: escalated (execution_failed)`);
});

test('S11 questions, answers, submissions and escalations show their text', () => {
  const body = value => sent(value).split(PAD).slice(1);
  assert.deepEqual(body(message(1,T,'question',{to:I,questions:[{id:'Q1',text:'Why?',reason:'r',refs:[]},{id:'Q2',text:'When?',reason:'r',refs:[]}]})),['Why?','When?']);
  assert.deepEqual(body(message(2,I,'answer',{answers:[{questionId:'Q1',class:'fact',text:'Because.',refs:[],command:null,exitCode:null,limits:null}]})),['Because.']);
  assert.deepEqual(body(message(3,I,'submitted',{summary:'Draft ready.'},{to:null})),['Draft ready.']);
  assert.deepEqual(body(message(4,I,'escalate',{reason:'scope_expansion',detail:'Too wide.',refs:[]})),['ESCALATE scope_expansion','Too wide.']);
});

test('S11 text limits apply by default and verbose shows everything', () => {
  const findings = Array.from({length:7},(_,i) => ({...FINDING,id:`F${i+1}`}));
  const long = message(1,I,'work_done',work({summary:'a'.repeat(500),fixedFindingIds:['F9']})), many = message(2,T,'verdict',{...FAIL,findings});
  assert.equal(sent(long).split(PAD)[1],'a'.repeat(399) + '…');
  assert.equal(sent(long,{verbose:true}).split(PAD)[1],'a'.repeat(500));
  assert.equal(sent(many).split(PAD).length,2 + 5*2 + 1);
  assert.ok(sent(many).endsWith('2 more findings'));
  assert.equal(sent(many,{verbose:true}).split(PAD).length,2 + 7*2);
  for (const verbose of [false,true]) assert.doesNotMatch(sent(long,{verbose}),/0123456789ab|#1|T1|work.done|F9/i);
});

test('S11 the PAIR color is unique and roles keep their badges', () => {
  const colored = event => renderHuman(event,{width:200,color:true,verbose:false}), out = colored(pairMessageEvent(claudePair(),message(2,T,'verdict',FAIL)));
  assert.equal(tagColor({kind:'pair'}),'1;38;5;223');
  for (const kind of WATCH_KINDS.filter(kind => kind !== 'pair')) assert.notEqual(tagColor({kind}),'1;38;5;223');
  assert.ok(out.includes('\x1b[1;38;5;223mPAIR\x1b[0m     '));
  assert.ok(out.includes('\x1b[1;38;5;16;48;5;228m TESTER \x1b[0m ───→ \x1b[1;38;5;16;48;5;214m IMPLEMENTER \x1b[0m'));
  assert.ok(out.includes('\x1b[31mFAIL\x1b[0m · K1 passed'));
  assert.equal(out.split('38;5;223').length,2,'only the PAIR tag uses the pair color');
  const rest = {detail:'d',needs:'n',refs:[]};
  for (const [kind,body,code,word] of [['verdict',verdict('pass',['passed'],['proven']),'32','PASS'],['hold',{reason:'environment_blocked',...rest},'33','HOLD'],['escalate',{reason:'needs_change',...rest},'31','ESCALATE']])
    assert.ok(colored(pairMessageEvent(claudePair(),message(1,T,kind,body))).includes(`\x1b[${code}m${word}\x1b[0m`),word);
});

test('pair text wraps inside the body column', () => {
  const event = pairMessageEvent(claudePair(),message(2,T,'verdict',{...FAIL,findings:[{...FINDING,summary:'long words '.repeat(20)}]}));
  for (const color of [false,true]) {
    const lines = renderHuman(event,{width:60,color,verbose:false,wrap:true}).replace(/\x1b\[[0-9;]*m/g,'').split('\n');
    assert.ok(lines.length > 6);
    for (const line of lines) assert.ok(displayWidth(line) <= 60,line);
    for (const line of lines.slice(1)) assert.match(line,/^ {25}\S/);
  }
});

test('S11 JSON has the pair fields and no human lines', () => {
  assert.deepEqual(JSON.parse(renderJson(pairMessageEvent(claudePair(),message(2,T,'verdict',FAIL)))),{v:1,ts:AT,platform:'claude',source:'pair',label:PAIR_ID,
    workflowId:'wf-1',kind:'pair',cwd:'/repo',pairId:PAIR_ID,pairKind:'task-fix',pairEvent:'message',seq:2,from:'tester',to:'implementer',messageKind:'verdict',result:'fail',taskId:'T1',
    text:"FAIL · K1 passed · K2 failed · AC1 proven · AC2 unmet F1 high src/list.mjs:3 parseList('') returns [''] instead of an empty array expected [] · actual ['']"});
  const ended = JSON.parse(renderJson(pairStateEvent(claudePair({state:'passed',endReason:'verified',taskId:null}),'ended',AT)));
  assert.deepEqual([ended.pairEvent,ended.state,ended.reason,'taskId' in ended,'platform' in ended],['ended','passed','verified',false,false]);
  const long = JSON.parse(renderJson(pairMessageEvent(claudePair(),message(1,I,'submitted',{summary:'b'.repeat(2000)},{to:null}))));
  assert.deepEqual([[...long.text].length,long.truncated,'to' in long],[1000,true,false]);
});

test('S12 pair text goes through the same masking', () => {
  const secret = 'Ab3_-'.repeat(8) + 'xyz', summary = `use pair-0123456789ab.${secret}\n<!-- arc-pair-message:begin -->\n{}\n<!-- arc-pair-message:end -->`;
  const event = pairMessageEvent(claudePair(),message(1,I,'work_done',work({summary})),{verbose:true});
  for (const out of [show(event,{verbose:true}),renderJson(event)]) for (const hidden of [secret,'arc-pair-message']) assert.ok(!out.includes(hidden),out);
});
```

기존 테스트도 고친다.
- `watch-render.test.mjs:66`의 표에 `['pair','PAIR']`를, 292행의 표에 `[{kind:'pair'},'1;38;5;223','PAIR']`를 더한다.
- `watch-watcher.test.mjs:267`의 목록에서 `'dispatch'` 뒤에 `'pair'`를 넣는다.

- [x] **2단계: 실패를 확인한다.** P2-T3-K1을 실행한다. 기대: `pair.mjs`를 찾지 못해 새 파일이 실패하고, 고친 기존 테스트 세 개가 실패한다.

- [x] **3단계: `lib/watch/model.mjs`.** `WATCH_KINDS`의 `'dispatch'` 뒤에 `'pair'`를 넣고 두 한도를 더한다. `WatchEvent` 주석에는 `source`의 `'pair'`, 5.8절의 새 필드 열 개, `lines`(human output only, never JSON)를 적는다.

- [x] **4단계: `lib/watch/pair.mjs`.** 본문 줄은 아래 표대로 만든다. "글"은 `sanitizeMessage`로 정리해 줄로 나누고 빈 줄을 뺀다. 나머지 줄은 `sanitizeText`로 정리한다. 글 하나와 줄 하나마다 기본에서 `pairTextMax`로 자르고 verbose에서는 자르지 않는다. 형식이 맞지 않는 값은 건너뛰고 예외를 던지지 않는다.

| kind | 줄 |
|---|---|
| `work_done` | `summary` 글. 이어서 `files: <changedPaths를 ', '로 이음>`과 `ran N checks: exit <exitCode를 ', '로 이음>`(하나면 `ran 1 check`)을 ` · `로 이은 한 줄. 없는 쪽은 빼고, 둘 다 없으면 줄이 없다 |
| `verdict` | `PASS` 또는 `FAIL`, 검사 묶음, 기준 묶음, `resolved <ID>`를 ` · `로 이은 한 줄. 이어서 지적마다 `<id> <severity> <location> <summary>`와 `expected <expected> · actual <actual>` |
| `question`, `answer` | `questions[].text`, `answers[].text`를 줄바꿈으로 이은 글 |
| `hold` | `HOLD <reason>`, `detail` 글, `needs: <needs>` |
| `escalate` | `ESCALATE <reason>`, `detail` 글 |
| `submitted` | `summary` 글 |

- 묶음은 `K1, K2 passed`처럼 쓴다. 검사는 `run`을 `passed`, `failed`, `not_run` 순서로, 기준은 `verdict`를 `proven`, `unmet`, `unverified` 순서로 묶는다.
- 기본에서 지적이 `pairFindingsMax`를 넘으면 마지막 줄에 `<남은 수> more findings`(하나면 `1 more finding`)를 둔다.

event는 아래처럼 만든다.

```js
const shortRole = name => roleFromName(name) ?? name;
const present = fields => Object.fromEntries(Object.entries(fields).filter(([,value]) => value != null));
const common = record => present({v:1,source:'pair',kind:'pair',label:record.pairId,pairId:record.pairId,pairKind:record.kind,
  workflowId:record.workflowId,taskId:record.taskId,cwd:record.cwd});

export function pairStateEvent(record, pairEvent, ts) {
  const ended = pairEvent === 'ended', reason = ended ? record.endReason : pairEvent === 'paused' ? record.pauseReason : null;
  const detail = {
    opened:`opened · ${record.kind} · ${record.members.map(({role}) => shortRole(role).toUpperCase()).join(', ')}`,
    paused:`paused: ${reason}`, resumed:'resumed', ended:`ended: ${record.state}${reason ? ` (${reason})` : ''}`,
  }[pairEvent];
  const text = `${record.pairId} ${detail}`;
  return {...common(record),ts,pairEvent,...present({state:ended ? record.state : null,reason}),text,lines:[text]};
}

export function pairMessageEvent(record, message, {verbose = false} = {}) {
  const {kind, body, seq, from, to, createdAt} = message;
  return {...common(record),ts:createdAt,pairEvent:'message',seq,from:shortRole(from),messageKind:kind,...present({
    platform:record.members.find(({role}) => role === from)?.platform, to:to && shortRole(to),
    result:kind === 'verdict' && ['pass','fail'].includes(body.result) ? body.result : null,
    reason:['hold','escalate'].includes(kind) ? body.reason : null,
  }),text:pairMessageLines(message,{verbose:true}).join('\n'),lines:pairMessageLines(message,{verbose})};
}
```

- [x] **5단계: `lib/watch/render.mjs`.** `tagColor`에 `pair:'1;38;5;223'`, `kindTag`에 `pair:'PAIR'`를 더한다. `renderJson`의 `fields`에는 `'pairId','pairKind','pairEvent','seq','from','to','messageKind','result','reason','taskId'`를 더한다. `renderHuman`에서는 `roleBadge`를 정의한 뒤(101행) 아래를 넣는다.

```js
  if (event.kind === 'pair') {
    const tint = (value, by) => color ? paint(value,by) : value;
    const badge = name => color && roleBadgeColors.has(name) ? paint(` ${roleLabels.get(name)} `,roleBadgeColors.get(name)) : roleLabels.get(name) ?? sanitizeText(name);
    const word = event.messageKind === 'verdict' ? event.result?.toUpperCase()
      : ['hold','escalate'].includes(event.messageKind) ? event.messageKind.toUpperCase() : undefined;
    const body = (event.lines ?? [event.text]).map(sanitizeMessage).filter(Boolean).flatMap(line => canWrap ? wrapLine(line,avail) : [line]);
    const rows = body.map((line,i) => !i && word && line.startsWith(word) ? tint(word,pairResultColors.get(word)) + line.slice(word.length) : line);
    if (event.pairEvent === 'message') rows.unshift([event.from,event.to].filter(Boolean).map(badge).join(' ───→ '));
    return (color ? `${paintedPrefix()}${padding} ` : prefix) + rows.join('\n' + indent);
  }
```

`pairResultColors`는 `PASS` `32`, `FAIL` `31`, `ESCALATE` `31`, `HOLD` `33`인 Map이다. 본문과 화살표에는 색을 넣지 않는다. 사용자가 색을 고를 때 본 화면이 그랬다.

- [x] **6단계: 통과를 확인한다.** MANIFEST를 실행한 뒤 필수 검사를 모두 실행한다. 기대: 모두 종료 코드 0.

**완료 기준**

| ID | 기준 |
|---|---|
| P2-T3-AC1 | 화면 1과 2의 줄, 역할 배경, 화살표, 색이 5.8절과 같다(S11) |
| P2-T3-AC2 | 메시지에 짝 ID, 순번, Task 번호, 고친 지적의 ID가 verbose에서도 없다(S11) |
| P2-T3-AC3 | 기본은 400 code point와 지적 5개로 줄이고 verbose는 전부 보여 준다(S11) |
| P2-T3-AC4 | JSON에 5.8절의 필드가 있고, 값이 없는 필드와 `lines`는 없으며, `text`는 1,000 code point에서 잘린다(S11) |
| P2-T3-AC5 | 짝의 글에서도 블록과 token이 나오지 않는다(S12) |

**필수 검사**

| ID | 명령 |
|---|---|
| P2-T3-K1 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/watch-pair.test.mjs tests/node/watch-render.test.mjs tests/node/watch-watcher.test.mjs` |
| P2-T3-K2 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/watch-policy.test.mjs tests/node/watch-cli.test.mjs tests/node/watch-viewport.test.mjs tests/node/watch-tail.test.mjs tests/node/watch-markdown.test.mjs tests/node/watch-import-graph.test.mjs` |
| P2-T3-K3 | `node scripts/update-manifest.mjs --check` |

K2의 파일은 `WATCH_KINDS`, `WATCH_LIMITS`, `renderHuman`이나 import 규칙을 쓴다.

**고정해 둔 것:** 종류의 전체 목록은 `watch-watcher.test.mjs:267`, 이름은 `watch-render.test.mjs:66`, 색은 `watch-render.test.mjs:291-306`이 고정한다. 셋 다 이 작업에서 고친다. `MANIFEST.sha256`에는 새 파일의 줄이 생긴다. 검색한 설치 목록과 fixture에는 `lib/watch`의 파일 이름이 없었다.

**멈출 조건:** 화면 1이나 2를 맞추려면 확정된 문구, 색, 화살표를 바꿔야 하는 경우

**Commit:** 수락한 뒤 Orchestrator가 `feat(watch): 짝 메시지의 PAIR 표시와 JSON 필드 추가`로 만든다.

**실행 결과:** 2026-12-31, 짝 `pair-7b74bbe68913`이 수정 없이 첫 검증에서 통과했다. K1 310개, K2 173개 통과, K3 종료 코드 0. 형식이 깨진 메시지를 확인하는 테스트 하나를 계획의 테스트에 더했다.

---

## P2-T4: 짝 기록 읽기와 watch 연결

**목표와 범위:** `~/.arc/pairs`를 읽어 P2-T3의 event를 `arc watch`와 `arc_watch_events`에 내보내고 운영 문서를 고친다.

**Files:**
- 변경: `lib/watch/pair.mjs`, `lib/watch/watcher.mjs`, `lib/watch/model.mjs`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- 테스트: `tests/node/watch-pair.test.mjs`, `tests/node/mcp-watch.test.mjs`
- 생성물: `MANIFEST.sha256`
- 변경 없음: `lib/watch/snapshot.mjs`, `lib/watch/index.mjs`(둘 다 `homes.user`를 넘기고 `renderJson`을 쓴다), `lib/watch/dispatch.mjs`(짝은 따로 읽는다)

**Parallel:**
- Batch: B4
- After: P2-T3
- Paths: `lib/watch/pair.mjs`, `lib/watch/watcher.mjs`, `lib/watch/model.mjs`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `tests/node/watch-pair.test.mjs`, `tests/node/mcp-watch.test.mjs`, `MANIFEST.sha256`
- Shared: `MANIFEST.sha256` (in-task)
- Serial reason: P2-T3의 `pairStateEvent`와 `pairMessageEvent`로 event를 만든다.

**Interfaces:**
- Consumes: `pairStateEvent(record, pairEvent, ts)`, `pairMessageEvent(record, message, {verbose})`, `openNoFollow(filename, flags)`(`lib/runtime/host-native.mjs`)
- Produces:
  - `parsePairLenient(value, pairId): {target: string|null, record: object|null}`
  - `createPairIndex({userHome}).scan({now, history, inScope, wants}): Promise<{events, notices}>`
    - `now: number`, `history: boolean`, `inScope(target): boolean`, `wants(record): boolean`
    - `events`는 `{ts, record, pairEvent}` 또는 `{ts, record, message}`, `notices`는 `{text, verboseOnly}`
  - `createWatcher`의 `dependencies.createPairIndex`(테스트용)
  - `WATCH_LIMITS`: `pairReadFailureMax:3`, `pairFileBytesMax:4194304`

**Spec과 AC:** 5.8절 "읽는 곳", "대상과 시간", "읽기 실패", 6.2절의 문서. S11, S12

- [x] **1단계: 실패하는 읽기 테스트.** `tests/node/watch-pair.test.mjs`에 더한다. 짝 자료는 runtime의 저장 함수로 임시 home에 만든다.

```js
import fs from 'node:fs/promises';
import path from 'node:path';
import {makeHomes} from './fixtures/watch/homes.mjs';
import {appendMessage, createPairRecord, pairDirectory, writePairRecord} from '../../lib/runtime/pair-store.mjs';
import {createWatcher} from '../../lib/watch/watcher.mjs';
import {createPairIndex} from '../../lib/watch/pair.mjs';

const START = Date.parse(AT), iso = ms => new Date(ms).toISOString();
async function watched(t, {dependencies, ...options} = {}) {
  const h = makeHomes(t), repo = path.join(h.root,'repo'), home = h.userHome;
  await fs.mkdir(repo);
  let clock = START + 1000;
  const w = createWatcher({options:{platforms:['codex','claude'],tail:20,...options},homes:{user:home,codex:h.codexHome,claude:h.claudeHome},
    scope:{kind:'dir',roots:[repo],excludedRoots:[],gitCommonDir:null},git:async () => null,now:() => clock,dependencies});
  t.after(() => w.close());
  const record = (over = {}) => claudePair({cwd:repo,target:{realpath:repo,gitCommonDir:path.join(repo,'.git'),head:'a'.repeat(40)},...over});
  return {home,repo,w,record,
    open:over => createPairRecord(home,record(over)),
    save:over => writePairRecord(home,record(over),{generation:0,now:clock}),
    send:(seq,from,kind,body,over) => appendMessage(home,message(seq,from,kind,body,{createdAt:iso(clock),...over})),
    next:async (ms = 2000) => { clock += ms; return w.tick(); }};
}
const pairs = events => events.filter(event => event.kind === 'pair').map(event => event.pairEvent === 'message' ? event.seq : event.pairEvent);
const warnings = events => events.filter(event => event.kind === 'notice' && /^pair /.test(event.text)).map(event => event.text);

test('S11 a live pair shows its opening, messages and state changes once', async t => {
  const s = await watched(t);
  assert.deepEqual(pairs(await s.w.start()),[]);
  await s.open();
  await s.send(1,I,'work_done',work());
  assert.deepEqual(pairs(await s.next()),['opened',1]);
  assert.deepEqual(pairs(await s.next()),[]);
  await s.save({state:'paused',pauseReason:'environment_blocked'});
  assert.deepEqual(pairs(await s.next()),['paused']);
  await s.save();
  assert.deepEqual(pairs(await s.next()),['resumed']);
  await s.send(2,T,'verdict',FAIL);
  await s.save({state:'escalated',endReason:'execution_failed'});
  const last = await s.next();
  assert.deepEqual([...pairs(last)].sort(),[2,'ended']);
  assert.ok(last.every(event => event.observedAt));
  assert.deepEqual(pairs(await s.next()),[]);
});

test('state changes are compared with the last read state', async t => {
  const s = await watched(t);
  await s.open();
  assert.deepEqual(pairs(await s.w.start()),['opened']);
  await s.save({state:'paused',pauseReason:'requested'});
  await s.save({state:'cancelled',endReason:'orchestrator'});
  assert.deepEqual(pairs(await s.next()),['ended']);
});

test('S11 startup shows the last ten minutes inside the tail', async t => {
  const old = {createdAt:iso(START - 1200000),updatedAt:iso(START - 1200000)};
  for (const [tail,expected] of [[20,[2,3]],[1,[3]],[0,[]]]) {
    const s = await watched(t,{tail});
    await s.open(old);
    await s.send(1,I,'work_done',work(),{createdAt:old.createdAt});
    await s.send(2,T,'verdict',FAIL,{createdAt:iso(START - 1000)});
    await s.send(3,I,'work_done',work(),{createdAt:iso(START)});
    assert.deepEqual(pairs(await s.w.start()),expected,String(tail));
    await s.send(4,T,'verdict',FAIL,{createdAt:iso(START + 2000)});
    assert.deepEqual(pairs(await s.next()),[4],String(tail));
  }
});

test('S11 only pairs of the scope and the chosen platforms appear', async t => {
  const outside = await watched(t), other = path.join(outside.repo,'..','other');
  await fs.mkdir(other);
  await outside.open({target:{realpath:other,gitCommonDir:path.join(other,'.git'),head:'a'.repeat(40)}});
  await fs.writeFile(path.join(pairDirectory(outside.home,PAIR_ID),'messages','1.json'),'{');
  const events = await outside.w.start();
  for (let i=0;i<4;i++) events.push(...await outside.next());
  assert.deepEqual([pairs(events),warnings(events)],[[],[]]);
  for (const [platforms,members,expected] of [[['codex'],undefined,[]],[['codex'],[member(I,{platform:'claude'}),member(T)],['opened',1]]]) {
    const s = await watched(t,{platforms});
    await s.open(members ? {members} : {});
    await s.send(1,I,'work_done',work());
    assert.deepEqual(pairs(await s.w.start()),expected);
  }
});

test('S11 read failures follow the table and leave the rest visible', async t => {
  for (const verbose of [false,true]) {
    const s = await watched(t,{verbose}), root = path.join(s.home,'.arc','pairs'), raw = async (id,text) => {
      await fs.mkdir(path.join(root,id,'messages'),{recursive:true});
      if (text !== undefined) await fs.writeFile(path.join(root,id,'pair.json'),text);
    };
    await s.open();
    await raw('pair-000000000001');
    await raw('pair-000000000002',JSON.stringify({...s.record(),pairId:'pair-000000000002',version:2}));
    await raw('pair-000000000003','{');
    await fs.writeFile(path.join(pairDirectory(s.home,PAIR_ID),'messages','1.json'),'{');
    await s.send(2,T,'verdict',FAIL);
    const events = await s.w.start();
    assert.deepEqual(pairs(events),['opened',2]);
    for (let i=0;i<4;i++) events.push(...await s.next());
    assert.deepEqual(warnings(events).sort(),[`pair message unreadable: ${PAIR_ID} message 1`,'pair record not supported: pair-000000000002',
      ...(verbose ? ['pair record unreadable: pair-000000000003'] : [])].sort());
  }
});

test('an old message read on a retry stays hidden', async t => {
  const s = await watched(t), file = seq => path.join(pairDirectory(s.home,PAIR_ID),'messages',`${seq}.json`);
  await s.open();
  for (const seq of [1,2]) await fs.writeFile(file(seq),'{');
  const events = await s.w.start();
  await fs.writeFile(file(1),JSON.stringify(message(1,I,'work_done',work(),{createdAt:iso(START - 1200000)})));
  await fs.writeFile(file(2),JSON.stringify(message(2,T,'verdict',FAIL)));
  events.push(...await s.next(),...await s.next(),...await s.next());
  assert.deepEqual([pairs(events),warnings(events)],[['opened',2],[]]);
});

test('a pair that joins the scope later starts with its recent events', async t => {
  const s = await watched(t), index = createPairIndex({userHome:s.home});
  await s.open();
  const scan = joined => index.scan({now:START + 1000,history:true,inScope:() => joined,wants:() => true});
  assert.deepEqual((await scan(false)).events,[]);
  assert.deepEqual((await scan(true)).events.map(event => event.pairEvent),['opened']);
});

test('S12 hashes, agent IDs and other pair files never reach the output', async t => {
  const s = await watched(t,{verbose:true}), dir = pairDirectory(s.home,PAIR_ID);
  await s.open({members:[member(I,{platform:'claude',tokenHash:SHA('d'),agentId:'agent-private'}),member(T,{platform:'claude'})]});
  for (const name of ['briefs/arc_implementer.md','control/c1.json','relay/heartbeat.json','seen/arc_tester.json']) await fs.writeFile(path.join(dir,name),'PRIVATE_FILE');
  await s.send(1,I,'work_done',work());
  const events = await s.w.start();
  assert.deepEqual(pairs(events),['opened',1]);
  assert.doesNotMatch(JSON.stringify(events) + events.map(renderJson).join(''),/agent-private|sha256:|PRIVATE_FILE/);
});

test('a failing pair reader leaves other watch output alone', async t => {
  const createPairIndex = () => ({scan:async () => { throw Object.assign(Error('denied'),{code:'EACCES'}); }});
  const s = await watched(t,{verbose:true,dependencies:{createPairIndex}}), events = await s.w.start();
  events.push(...await s.next());
  assert.ok(events.some(event => event.text === 'live'));
  assert.deepEqual(warnings(events),['pair records unreadable (EACCES)']);
});
```

- [x] **2단계: 실패하는 `arc_watch_events` 테스트.** `tests/node/mcp-watch.test.mjs`의 `events equal arc watch --json events for the same fixture`에서 `setup` 바로 뒤에 아래를 더한다. fixture의 구성원 platform은 `codex`다.

```js
  await createPairRecord(s.h.userHome,pairRecord({createdAt:iso(TIME),updatedAt:iso(TIME),cwd:s.cwd,
    target:{realpath:s.cwd,gitCommonDir:path.join(s.cwd,'.git'),head:'a'.repeat(40)}}));
```

같은 테스트의 끝에 `assert.deepEqual(result.events.filter(event => event.kind === 'pair').map(event => event.pairEvent),['opened']);`를 더한다. import는 `lib/runtime/pair-store.mjs`의 `createPairRecord`와 `pair-fixtures.mjs`의 `pairRecord`다.

- [x] **3단계: 실패를 확인한다.** P2-T4-K1을 실행한다. 기대: `createPairIndex`가 없어 `watch-pair.test.mjs`가 실패하고, 고친 `mcp-watch` 테스트가 `pair` event가 없어 실패한다.

- [x] **4단계: `lib/watch/pair.mjs`의 읽기.** 규칙은 아래와 같다.

| 항목 | 규칙 |
|---|---|
| 파일 읽기 | `openNoFollow(file, O_RDONLY \| O_NONBLOCK)`. 일반 파일이 아니거나 `pairFileBytesMax`보다 크면 오류. 항상 닫는다 |
| 폴더 | 이름이 `/^pair-[0-9a-f]{12}$/`인 것만. `lstat`으로 실제 폴더인지 확인한다 |
| `parsePairLenient` | `target`은 `target.realpath`가 절대 경로일 때만 값이 있다. `record`는 `version`이 1이고, `pairId`가 폴더 이름과 같고, `state`가 여섯 상태 중 하나이고, `kind`, 두 시각, `members[].role`, `members[].platform`이 있을 때만 만든다. 5.8절 "읽는 곳"의 필드만 복사하고 모르는 필드는 무시한다 |
| 메시지 | 이름이 `/^[1-9]\d*\.json$/`인 것을 번호 순서로 읽는다. `version` 1, 같은 `pairId`와 `seq`, 글인 `from`, 글이거나 `null`인 `to`, 알려진 일곱 `kind`, 객체인 `body`, 맞는 `createdAt`이 필요하다 |
| 다시 읽기 | `pair.json`과 `messages`의 `mtimeMs`, `size`, `ino`가 모두 같고 실패한 메시지가 없으면 넘어간다 |
| 지워진 파일 | `ENOENT`와 `ENOTDIR`는 알리지 않고 실패로 세지 않는다 |

한 짝을 확인하는 순서는 아래로 고정한다.

```js
// state per pair: {signature, parsed, fresh, record:null, since:undefined, done:new Set(), failures:new Map(), noticed:new Set()}
if (state.signature !== signature) {
  state.parsed = parsePairLenient(await readJson(file), id);
  state.signature = signature; state.fresh = true;
}
const {target, record} = state.parsed;
if (!target) return warn(`pair record unreadable: ${id}`, true);
if (!inScope(target)) return;
if (!record) return warn(`pair record not supported: ${id}`, false);
if (!wants(record) || (!state.fresh && !state.failures.size)) return;
// The first sight decides how far back this pair is shown.
state.since ??= history ? now - WATCH_LIMITS.historyWindowMs : now;
const add = event => { if (Date.parse(event.ts) >= state.since) events.push(event); };
if (!state.record) add({ts:record.createdAt,record,pairEvent:'opened'});
await readNewMessages(); // add({ts:message.createdAt,record,message}); the third failure of a file warns once and gives it up
const change = stateChange(state.record, record);
if (change) add({ts:record.updatedAt,record,pairEvent:change});
state.record = record; state.fresh = false;
```

- `readJson`이 `pair.json`에서 `ENOENT`, `ENOTDIR`가 아닌 오류를 내면 `!target`과 같이 다룬다.
- `warn(text, verboseOnly)`는 같은 글을 짝마다 한 번만 낸다. 메시지의 글은 `pair message unreadable: <id> message <seq>`다.
- `stateChange(previous, next)`의 값은 아래와 같다.
  - `open`: 이전이 `paused`면 `resumed`, 아니면 없음
  - `paused`: 이전이 같은 이유의 `paused`면 없음, 아니면 `paused`
  - 끝난 상태: 이전도 끝난 상태면 없음, 아니면 `ended`
- 폴더가 사라진 짝은 기억에서 지운다. `~/.arc/pairs`가 없으면 빈 결과를 돌려주고, 그 폴더의 다른 읽기 오류는 그대로 던진다.

- [x] **5단계: `lib/watch/watcher.mjs` 연결.** `start()`에서 `homes.user`가 있을 때만 index를 만든다. `discover`의 `dispatchEvents(...)` 바로 뒤에서 아래 함수를 부른다. `clean`에는 `if (e.lines) e.lines = e.lines.map(sanitizeMessage);`를 더한다.

```js
  async function pairEvents(startup, out) {
    if (!pairIndex) return;
    try {
      const {events,notices} = await pairIndex.scan({now:now(),history:!startup || tailCount > 0,inScope:target=>inScope(scope,target),
        wants:record=>record.members.some(({platform})=>platforms.includes(platform))});
      for (const {text,verboseOnly} of notices) if (verboseOnly) debug(out,text); else out.push(notice(text));
      for (const {ts,record,message,pairEvent} of events) out.push(clean({observedAt:stamp(),
        ...(message ? pairMessageEvent(record,message,{verbose}) : pairStateEvent(record,pairEvent,ts))}));
    } catch (error) {
      if (!pairsFailed) debug(out,`pair records unreadable (${error.code ?? 'error'})`);
      pairsFailed = true;
    }
  }
```

- [x] **6단계: 운영 문서.** 두 문서의 `DISPATCH` 행 아래에 행을, 그 표 바로 뒤에 문단을 더한다.

`docs/harness-operation.md`:

```text
| PAIR | Messages and state changes of a role pair |

PAIR lines come from the pair records in `~/.arc/pairs`. A message shows only its sender and receiver, followed by its content. By default watch shortens long text to 400 characters and shows five findings; verbose shows everything. Opened, paused, resumed and ended lines name the pair. At startup, watch shows the pair events of the last ten minutes within `--tail`. A pair appears when its worktree is in scope and at least one of its roles runs on a selected platform.

In `--json` and `arc_watch_events`, pair events have `kind: "pair"` and `source: "pair"`, and add `pairId`, `pairKind`, `pairEvent` (`opened`, `message`, `paused`, `resumed` or `ended`), `seq`, `from`, `to`, `messageKind`, `result`, `reason` and `taskId`. Fields without a value are left out.

Watch never shows the `arc-pair-message` block of a role or the turn instructions of the relay, and it masks pair tokens. Successful `pair_send` and `pair_wait` calls appear only in verbose output.
```

`docs/harness-operation-ko.md`:

```text
| PAIR | 역할 짝의 메시지와 상태 변화 |

PAIR 줄은 `~/.arc/pairs`의 짝 기록에서 읽습니다. 메시지에는 보낸 역할과 받는 역할, 그리고 내용만 나옵니다. 기본 화면은 긴 글을 400자로 줄이고 지적을 다섯 개까지 보여 주며, verbose는 전부 보여 줍니다. 열림, 멈춤, 재개, 끝남을 알리는 줄에는 짝 ID가 나옵니다. 시작할 때는 최근 10분의 일을 `--tail` 안에서 보여 줍니다. 짝의 worktree가 범위 안에 있고 역할 중 하나라도 선택한 플랫폼에서 실행되면 표시합니다.

`--json`과 `arc_watch_events`에서 짝 이벤트는 `kind: "pair"`, `source: "pair"`이고 `pairId`, `pairKind`, `pairEvent`(`opened`, `message`, `paused`, `resumed`, `ended`), `seq`, `from`, `to`, `messageKind`, `result`, `reason`, `taskId`가 더해집니다. 값이 없는 필드는 빠집니다.

역할이 쓴 `arc-pair-message` 블록과 relay의 차례 안내는 표시하지 않으며, 짝 token은 가립니다. 성공한 `pair_send`와 `pair_wait` 호출은 verbose에서만 보입니다.
```

- [x] **7단계: 통과를 확인한다.** MANIFEST를 실행한 뒤 필수 검사를 모두 실행한다. 기대: 모두 종료 코드 0.

**완료 기준**

| ID | 기준 |
|---|---|
| P2-T4-AC1 | runtime이 저장한 짝의 열림, 메시지, 멈춤, 재개, 끝남이 한 번씩 나온다(S11) |
| P2-T4-AC2 | 범위 밖의 짝과 고르지 않은 platform만의 짝은 나오지 않고, 시작할 때는 최근 10분과 `--tail`을 지킨다(S11) |
| P2-T4-AC3 | 읽기 실패 네 가지가 5.8절의 표대로 처리되고 다른 출력은 그대로다(S11) |
| P2-T4-AC4 | token hash, `agentId`, 다른 짝 파일의 내용이 출력에 없다(S12) |
| P2-T4-AC5 | `arc_watch_events`와 `arc watch --json`의 짝 event가 같다(S11) |
| P2-T4-AC6 | 두 운영 문서가 event 표와 JSON 필드를 같은 내용으로 설명한다(6.2절) |

**필수 검사**

| ID | 명령 |
|---|---|
| P2-T4-K1 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/watch-pair.test.mjs tests/node/mcp-watch.test.mjs tests/node/watch-watcher.test.mjs` |
| P2-T4-K2 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/watch-import-graph.test.mjs tests/node/watch-cli.test.mjs tests/node/watch-dispatch.test.mjs tests/node/watch-tail.test.mjs tests/node/mcp-management.test.mjs` |
| P2-T4-K3 | `node scripts/update-manifest.mjs --check` |
| P2-T4-K4 | `git diff --check` |

K2는 새 import, `createWatcher`를 쓰는 CLI, `watchSnapshot`을 쓰는 관리 도구를 확인한다. AC6은 Tester가 두 문서의 diff를 읽고 판정한다.

**고정해 둔 것:** 두 운영 문서를 이름으로 확인하는 테스트나 스크립트는 검색에서 찾지 못했다. import 규칙은 `watch-import-graph.test.mjs`, 문서와 코드의 hash는 `MANIFEST.sha256`이 고정한다.

**멈출 조건:** 실제 `~/.arc`를 읽어야만 재현되는 실패, `pair-store.mts`의 형식을 바꿔야 하는 경우, import 규칙 테스트를 고쳐야 하는 경우

**Commit:** 수락한 뒤 Orchestrator가 `feat(watch): 짝의 대화와 상태를 arc watch에 표시`로 만든다.

**실행 결과:** 2026-12-31, 짝 `pair-3a1db94eeb2b`이 수정 없이 첫 검증에서 통과했다. K1 265개, K2 180개 통과(Windows 전용 1개 건너뜀), K3과 K4 종료 코드 0. Orchestrator의 요청으로 `pairStateEvent`의 줄을 `sanitizeText`로 정리하고 테스트 하나를 더했다.

---

## P2-T5: 짝 메시지를 보낸 역할의 platform으로 거르기

**목표와 범위:** platform을 고른 `arc watch`가 다른 platform의 역할이 보낸 짝 메시지를 보여 주지 않는다(spec version 5의 5.8절, S11). 상태 줄, 화면 모양, JSON 필드, 읽는 파일은 바꾸지 않는다.

**Files:**
- 변경: `lib/watch/watcher.mjs`(`pairEvents`), `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- 테스트: `tests/node/watch-pair.test.mjs`
- 생성물: `MANIFEST.sha256`

**Parallel:**
- Batch: B5
- After: P2-T4, P3-T1
- Paths: 위 Files
- Shared: `MANIFEST.sha256`(in-task)
- Serial reason: 공유 생성물

- [x] **1단계: 실패하는 테스트.** 새 테스트를 더하고, 이전 규칙을 확인하던 기대값 하나를 바꾼다.

```diff
@@ -194,7 +194,7 @@ test('S11 only pairs of the scope and the chosen platforms appear', async t => {
   const events = await outside.w.start();
   for (let i=0;i<4;i++) events.push(...await outside.next());
   assert.deepEqual([pairs(events),warnings(events)],[[],[]]);
-  for (const [platforms,members,expected] of [[['codex'],undefined,[]],[['codex'],[member(I,{platform:'claude'}),member(T)],['opened',1]]]) {
+  for (const [platforms,members,expected] of [[['codex'],undefined,[]],[['codex'],[member(I,{platform:'claude'}),member(T)],['opened']]]) {
     const s = await watched(t,{platforms});
     await s.open(members ? {members} : {});
     await s.send(1,I,'work_done',work());
@@ -202,6 +202,20 @@ test('S11 only pairs of the scope and the chosen platforms appear', async t => {
   }
 });
 
+test('S11 a mixed pair shows only the messages that a chosen platform sent', async t => {
+  const members = [member(I,{platform:'codex'}),member(T,{platform:'claude'})];
+  for (const [platforms,expected] of [[['codex'],['opened',1,3]],[['claude'],['opened',2]],[['codex','claude'],['opened',1,2,3]]]) {
+    const s = await watched(t,{platforms});
+    await s.open({members});
+    await s.send(1,I,'work_done',work());
+    const events = await s.w.start();
+    await s.send(2,T,'verdict',{result:'pass',checks:[],criteria:[],findings:[],resolvedFindingIds:[]});
+    await s.send(3,I,'work_done',work());
+    events.push(...await s.next());
+    assert.deepEqual(pairs(events),expected,platforms.join());
+  }
+});
+
 test('S11 read failures follow the table and leave the rest visible', async t => {
   for (const verbose of [false,true]) {
     const s = await watched(t,{verbose}), root = path.join(s.home,'.arc','pairs'), raw = async (id,text) => {
```

- [x] **2단계: RED 확인.** `watch-pair.test.mjs`에서 바꾼 테스트와 새 테스트만 실패한다.
- [x] **3단계: 구현.**

```diff
@@ -390,8 +390,11 @@ export function createWatcher({options, homes, scope: initialScope, git, now, re
       const {events,notices} = await pairIndex.scan({now:now(),history:!startup || tailCount > 0,inScope:target=>inScope(scope,target),
         wants:record=>record.members.some(({platform})=>platforms.includes(platform))});
       for (const {text,verboseOnly} of notices) if (verboseOnly) debug(out,text); else out.push(notice(text));
-      for (const {ts,record,message,pairEvent} of events) out.push(clean({observedAt:stamp(),
-        ...(message ? pairMessageEvent(record,message,{verbose}) : pairStateEvent(record,pairEvent,ts))}));
+      for (const {ts,record,message,pairEvent} of events) {
+        const event = message ? pairMessageEvent(record,message,{verbose}) : pairStateEvent(record,pairEvent,ts);
+        // State lines belong to the whole pair. A message belongs to the platform of its sender.
+        if (!event.platform || platforms.includes(event.platform)) out.push(clean({observedAt:stamp(),...event}));
+      }
     } catch (error) {
       if (!pairsFailed) debug(out,`pair records unreadable (${error.code ?? 'error'})`);
       pairsFailed = true;
```

- [x] **4단계: 운영 문서.** `docs/harness-operation.md`의 `at least one of its roles runs on a selected platform.` 뒤에 `Its messages appear only when the platform of the sender is selected.`를, `docs/harness-operation-ko.md`의 `역할 중 하나라도 선택한 플랫폼에서 실행되면 표시합니다.` 뒤에 `메시지는 보낸 역할의 플랫폼을 선택했을 때만 나옵니다.`를 한 칸 띄고 더한다.
- [x] **5단계: MANIFEST, 통과 확인, 수락과 commit.** `fix(watch): 선택하지 않은 플랫폼의 짝 메시지 숨김`

**완료 기준**
- P2-T5-C1(S11): 메시지는 보낸 역할의 platform을 골랐을 때만 나오고, 두 platform을 고르면 모두 나온다.
- P2-T5-C2(S11): 상태 줄, 범위, 모양, JSON 필드는 이전과 같다.

**필수 검사**

| ID | 명령 |
|---|---|
| T5-K1 | NODE-TEST `tests/node/watch-pair.test.mjs tests/node/watch-watcher.test.mjs tests/node/mcp-watch.test.mjs tests/node/watch-import-graph.test.mjs` |
| T5-K2 | NODE-TEST `tests/node/instruction-language.test.mjs tests/node/manifest.test.mjs` |
| T5-K3 | MANIFEST-CHECK |

**멈출 조건:** 위 두 테스트 밖의 기존 테스트가 실패하면 기대값을 바꾸지 않고 알린다.

**실행 결과:** 2026-12-31, 짝 `pair-06dd65d4ad7d`이 수정 없이 첫 검증에서 통과했다. K1 268개, K2 163개 통과, K3 종료 코드 0.

---

## P2-T6: 짝 줄의 배지를 `AGENT`와 통일

**목표와 범위:** 짝 줄의 배지 이름과 색을 기존 `AGENT` 배지와 같게 한다(spec version 6의 5.8절, U12, S11). 역할 배경, 화살표, 본문의 색과 내용, JSON은 바꾸지 않는다.

**Files:**
- 변경: `lib/watch/render.mjs`(`tagColor`, `kindTag`), `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- 테스트: `tests/node/watch-pair.test.mjs`, `tests/node/watch-render.test.mjs`
- 생성물: `MANIFEST.sha256`

**Parallel:**
- Batch: B6
- After: P2-T5, P3-T6
- Paths: 위 Files
- Shared: `MANIFEST.sha256`(in-task)
- Serial reason: 공유 생성물

- [x] **1단계: 실패하는 테스트.**
  - `watch-pair.test.mjs`: 화면 기대값의 `PAIR     `를 `AGENT    `로 바꾼다. 색을 확인하는 테스트는 이름을 `S11 a pair line has the AGENT badge and roles keep theirs`로 바꾸고, 색에 관한 단언을 아래로 바꾼다. 역할 배경과 결과 색의 단언은 그대로 둔다.
  - `watch-render.test.mjs`: 이름 표의 `['pair','PAIR']`를 `['pair','AGENT']`로, 색 표의 `[{kind:'pair'},'1;38;5;223','PAIR']`를 `[{kind:'pair'},'1;97','AGENT']`로 바꾼다.

```js
  assert.equal(tagColor({kind:'pair'}),tagColor({kind:'agent'}));
  assert.equal(kindTag({kind:'pair'}),kindTag({kind:'agent'}));
  assert.ok(out.includes('\x1b[1;97mAGENT\x1b[0m    '));
  assert.equal(out.split('\x1b[1;97m').length,2,'only the badge uses its color');
```

- [x] **2단계: RED 확인.** 바꾼 기대값만 실패한다.
- [x] **3단계: 구현.** `render.mjs`의 `tagColor`에서 `pair:'1;97'`, `kindTag`에서 `pair:'AGENT'`로 바꾼다.
- [x] **4단계: 운영 문서.** 배지 표에서 `PAIR` 행을 지우고 `AGENT` 행에 합친다. `PAIR` 줄을 설명하는 문단은 첫 문장을 바꾸고 끝에 한 문장을 더한다.

| 파일 | `AGENT` 행의 설명 | 문단의 첫 문장 | 더할 끝 문장 |
|---|---|---|---|
| `harness-operation.md` | `Agent message (ARC role prefix when known), or a message or state change of a role pair` | `AGENT lines of a role pair come from the pair records in `~/.arc/pairs`.` | `Markdown in them is not rendered.` |
| `harness-operation-ko.md` | `에이전트 메시지(알려진 경우 ARC 역할 접두어), 또는 역할 짝의 메시지와 상태 변화` | `역할 짝의 AGENT 줄은 `~/.arc/pairs`의 짝 기록에서 읽습니다.` | `이 줄의 Markdown은 렌더링하지 않습니다.` |

- [x] **5단계: MANIFEST, 통과 확인, 수락과 commit.** `feat(watch): 짝 줄의 배지를 AGENT와 통일`

**완료 기준**
- P2-T6-C1(S11): 짝의 메시지와 상태 줄이 기존 `AGENT`와 같은 이름과 색의 배지로 나오고, `PAIR`와 살구색은 코드와 운영 문서에 남지 않는다.
- P2-T6-C2(S11): 역할 배경, 화살표, 본문, 줄 맞춤, JSON은 이전과 같다.

**필수 검사**

| ID | 명령 |
|---|---|
| T6-K1 | NODE-TEST `tests/node/watch-pair.test.mjs tests/node/watch-render.test.mjs tests/node/watch-watcher.test.mjs tests/node/mcp-watch.test.mjs` |
| T6-K2 | NODE-TEST `tests/node/instruction-language.test.mjs tests/node/manifest.test.mjs` |
| T6-K3 | MANIFEST-CHECK |

**멈출 조건:** 위 두 테스트 파일 밖의 기존 테스트가 실패하면 기대값을 바꾸지 않고 알린다.

**실행 결과:** 2027-01-01, 짝 `pair-bc99f64a88c1`이 수정 없이 첫 검증에서 통과했다. K1 329개, K2 163개 통과, K3 종료 코드 0. 이전 `render.mjs`와 264건을 비교해 배지 밖의 출력과 JSON이 같음을 확인했다.

---

## 최종 검증

세 plan이 모두 수락된 뒤 한 번 한다. 이 plan의 작업을 수락하는 조건이 아니다.

**이 plan이 더하는 관련 테스트**

| 테스트 | 출처 |
|---|---|
| `tests/node/watch-policy.test.mjs` | P2-T1, P2-T3 |
| `tests/node/watch-watcher.test.mjs` | P2-T1, P2-T3, P2-T4 |
| `tests/node/watch-normalize-claude.test.mjs`, `watch-normalize-codex.test.mjs`, `mcp-env.test.mjs` | P2-T2 |
| `tests/node/watch-render.test.mjs` | P2-T1, P2-T2, P2-T3 |
| `tests/node/watch-pair.test.mjs` | P2-T3, P2-T4 |
| `tests/node/watch-markdown.test.mjs` | P2-T1, P2-T3 |
| `tests/node/mcp-watch.test.mjs` | P2-T1, P2-T4 |
| `tests/node/watch-cli.test.mjs`, `watch-import-graph.test.mjs` | P2-T1, P2-T3, P2-T4 |
| `tests/node/watch-tail.test.mjs` | P2-T3, P2-T4 |
| `tests/node/watch-viewport.test.mjs` | P2-T3 |
| `tests/node/watch-dispatch.test.mjs`, `mcp-management.test.mjs` | P2-T4 |

**계약 테스트와 검사 스크립트**

- `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/watch-import-graph.test.mjs tests/node/manifest.test.mjs tests/node/runtime-assets.test.mjs tests/node/rule-pins.test.mjs`
- `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -v -s tests -p "test_harness_contract.py"`
- `node scripts/build.mjs --check`, `node scripts/update-manifest.mjs --check`, `node scripts/update-role-policy.mjs --check`, `node tests/node/fixtures/rule-pins.mjs check`

**여러 작업이 함께 바꾸는 파일**

| 파일 | 작업 |
|---|---|
| `lib/watch/render.mjs` | P2-T2, P2-T3, P2-T6 |
| `lib/watch/watcher.mjs` | P2-T1, P2-T4 |
| `lib/watch/pair.mjs`, `lib/watch/model.mjs` | P2-T3, P2-T4 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | P2-T4, plan 3 |
| `MANIFEST.sha256` | 세 plan의 작업 |

plan 3이 relay의 안내 글을 바꾸므로 그 뒤에 `watch-policy.test.mjs`를 다시 실행한다.

**잠정 trigger 판단:** 이 plan은 모든 watch 글이 지나는 정리 함수를 바꾸므로 영향이 여러 출력에 미친다. 대신할 검사는 위의 관련 테스트와 계약 테스트다. `lib/watch`의 정리, 정규화, 표시, 연결을 나누어 덮고, 바꾸는 파일을 import하는 테스트를 검색으로 찾아 넣었다.

**최종 화면 확인(터미널)**

| ID | 확인 | 출처 |
|---|---|---|
| P2-F1 | 임시 `HOME`에 가짜 짝을 만들고 80열과 120열의 TTY에서 `arc watch`를 켠다. 기존 메시지와 같은 `AGENT` 배지, 역할 배경, `───→`, 접힌 본문을 화면 1, 2와 견준다 | P2-T3, P2-T4, P2-T6 |
| P2-F2 | 같은 자료를 verbose, `NO_COLOR`, 파이프, `--json`으로 실행한다. 블록과 가짜 token이 없는지 검색한다 | P2-T1, P2-T4 |
| P2-F3 | `arc_batch` 호출이 든 가짜 Claude와 Codex 기록에서 단계 이름을 확인한다 | P2-T2 |

도구는 저장소의 CLI와 PTY이고, 브라우저와 UI skill은 쓰지 않는다. 세 plan의 작업이 모두 수락되고 실행 환경이 준비된 상태를 전제로 한다. 실제 `~/.arc`는 쓰지 않는다.

**전체 회귀:** 이 plan은 전체 회귀의 명령이나 기준을 정하지 않는다. 할지는 Orchestrator가 최종 Tester를 배정하기 전에 사용자에게 묻는다.

**최종 Reviewer:** 세 plan의 작업을 모두 수락하고 최종 Tester의 일이 끝난 뒤, 독립된 Reviewer 한 명이 전체 변경을 한 번 본다. 이 plan에서는 비밀값이 새는 경로, 범위 밖 짝의 노출, 읽기 실패의 격리를 중점으로 본다.

## 개정 이력

| 날짜 | 변경 | 이유 |
|---|---|---|
| 2026-12-31 | P2-T5를 더함 | Codex만 고른 `arc watch`에 Claude의 짝 메시지가 나왔다. 사용자가 같은 날 승인했다 |
| 2027-01-01 | P2-T6을 더함 | 사용자가 짝 줄의 배지를 기존 `AGENT`와 통일하도록 정했다 |
