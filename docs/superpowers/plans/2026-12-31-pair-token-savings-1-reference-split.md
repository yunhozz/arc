# 짝 협업 토큰 절약 plan 1: 공용 문서 나누기

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 세 공용 문서를 18개 파일로, `cooperative-cli.md`에서 plan 개정 절을 1개 파일로 나누고, 파일마다 읽는 조건을 붙인다. 규칙의 뜻은 바꾸지 않는다.

**Architecture:** 기준 commit의 줄 범위를 그대로 새 파일로 옮긴다. 더하는 글은 제목, `Read when:` 줄, 주소만 알리는 문장, 새 제목뿐이다. 파일 목록과 조건은 fixture 하나에 적고 Node와 Python 테스트가 함께 읽는다. 옮긴 글이 같은지는 저장소에 남기지 않는 스크립트로 비교한다.

**Tech Stack:** Markdown, Node.js ESM(`node:test`), Python `unittest`. 새 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-31-pair-token-savings-design.md`
- version 4, SHA-256 `b8cc36318821cebe1faf72e98910eb061e58140105498ec2a2d748a4d2ad962b`. version 1~4 모두 2026-12-31에 사용자가 승인했다. version 3과 4의 변경은 이 plan의 "개정 이력"에 있다
- 다루는 곳: 5.1절, 6.1절, S1, S2, S3

**대상:** checkout `/Users/yunho/Desktop/project/arc`, branch `feat/direct-role-collaboration`(사용자가 선택). 초안 때의 HEAD는 `aa393c0ded4dac91bd7f6a38d74e5c3a0ac4dfb7`이다. BASE는 그 위에 만드는 계획 문서 commit이다. 글 비교의 기준은 `aa393c0d`다.

**위치 표기:** 행 번호는 `aa393c0d` 기준이다.

**수준과 위험:** Architectural, 위험 높음(역할 계약을 담은 문서). 작업마다 task Tester를 두고, 세 plan을 모두 수락한 뒤 최종 Tester와 최종 Reviewer를 한 번 둔다.

**뒤에 이어지는 일(이 plan의 작업이 아님):** plan 2, 재설치, 중간 측정 I1과 I2, 확인 C-1~C-3, plan 3.

**범위 밖:** 규칙 문장의 변경(5.3절), RF-3, `lib/watch`, runtime, MCP, push, PR merge, 재설치, 실제 실행.

## Global Constraints

- 옮기는 글은 한 글자도 고치지 않는다. 예외는 link의 파일 이름뿐이다.
- 더할 수 있는 글은 "더하는 글" 표에 있는 것뿐이다.
- 기준 anchor(`<a id="...">`)는 원래 글이 있는 파일로 함께 옮기고, 공용 문서 전체에 한 번만 둔다. `instruction-and-input-provenance`만 기준 commit과 같이 `coordination-common.md`, `handoff-prep-common.md`, `planning-common.md`에 하나씩 둔다.
- 규칙 pin은 `RP-966`, `RP-975`, `RP-1109`의 주소만 바꾼다. 네 번째가 필요해지면 멈춘다.
- 조건은 `SKILL.md` 표, 파일의 첫 줄, platform 문서의 link 앞에서 같은 글이다.
- 저장소에 들어가는 문서 문구는 영어다. `claude/` 아래의 문서에는 다른 platform의 이름을 새로 넣지 않는다(`Gemini`, `Grok`은 허용된다. `tests/test_claude_payload.py:438`).
- `codex/skill/SKILL.md`는 31,216바이트, `claude/skill/SKILL.md`는 32,713바이트보다 작아야 한다(`instruction-layout.test.mjs:82`).
- Implementer는 Git을 바꾸지 않는다. commit은 수락 뒤 Orchestrator가 한다.
- 모든 명령은 저장소 루트에서 실행한다.

## Review Focus

1. **옮기면서 글이 빠지거나 두 번 들어감**: 비교 결과가 0이어야 한다. SPLIT-CHECK
2. **같은 파일 안의 link(`#...`)가 다른 파일로 간 절을 가리킴**: 네 platform에서 모두 열려야 한다. `links to split files resolve on every platform`
3. **조건 세 곳의 글이 갈라짐**: 한 곳만 고치면 실패해야 한다. `reference-parts.test.mjs`의 조건 테스트
4. **건너뛰라는 줄이 정책 블록까지 건너뛰게 함**: `handoff.md`의 정책 블록은 조건이 있는 절 밖에 있어야 한다. `policy blocks stay outside conditional sections`
5. **"above", "below"가 가리키던 글이 다른 파일로 감**: 주소를 알리는 문장이 있어야 한다. SPLIT-CHECK가 더하는 글의 누락도 알린다.

## 공통 명령

| 이름 | 명령 | 통과 결과 |
|---|---|---|
| BUILD | `node scripts/build.mjs` | 종료 코드 0 |
| NODE-TEST | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일>` | 종료 코드 0, `fail 0` |
| MANIFEST | `node scripts/update-manifest.mjs` | 종료 코드 0 |
| MANIFEST-CHECK | `node scripts/update-manifest.mjs --check` | 종료 코드 0 |
| POLICY-CHECK | `node scripts/update-role-policy.mjs --check` | 종료 코드 0 |
| PINS | `node tests/node/fixtures/rule-pins.mjs check` | 종료 코드 0, 출력 없음 |
| GOLDEN | `node tests/node/fixtures/installed-layout.mjs --write` | 종료 코드 0 |
| GOLDEN-CHECK | `node tests/node/fixtures/installed-layout.mjs --diff` | 종료 코드 0, 출력 없음 |
| PYTHON-DOCS | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v tests.test_harness_contract tests.test_arc_policy tests.test_claude_payload` | 종료 코드 0, `OK` |
| SPLIT-CHECK | `node /Users/yunho/Desktop/project/arc/.git/arc/handoff/pair-token-savings/split-check.mjs /Users/yunho/Desktop/project/arc <묶음...>` | 종료 코드 0. 묶음마다 `missing 0, duplicate 0, not allowed 0, other 0` |

`lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`는 `.gitignore`의 생성물이라 commit에 넣지 않는다. 테스트가 이를 읽으므로 작업을 시작할 때 BUILD를 한 번 실행한다.

### SPLIT-CHECK 스크립트

P1-T1을 배정하기 전에 Orchestrator가 아래 코드를 위 경로에 그대로 저장한다. 저장소에는 넣지 않는다.

```js
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'aa393c0ded4dac91bd7f6a38d74e5c3a0ac4dfb7';
const REFS = 'shared/skill/references/';
const PAIR = 'pair-collaboration-common.md', COORD = 'coordination-common.md', HAND = 'handoff-common.md', CLI = 'cooperative-cli.md';
const [root, ...selected] = process.argv.slice(2);

const part = (source, lines, title, readWhen, added = []) => ({source, lines,
  added: [...(title ? [`# ${title}`] : []), ...(readWhen ? [`Read when: ${readWhen}.`] : []), ...added]});
const OTHER = 'For Gemini and Grok, see [other platforms](coordination-other-platforms-common.md).';
const REVISION = 'an approved plan is revised, an assignment is ended or discarded, or a version transition is needed';

const GROUPS = {
  pair: {
    same: ['verification-common.md', 'planning-common.md'],
    files: {
      [PAIR]: part(PAIR, [[1, 26], [409, 490], [632, 649]], null, 'any pair is used'),
      'pair-procedure-common.md': part(PAIR, [[492, 562], [607, 630]], 'Pair procedure', 'Orchestrator is about to open a pair',
        ['When a pair pauses, raises an `attention` or must be cancelled, see [pair trouble](pair-trouble-common.md#pair-trouble).']),
      'pair-trouble-common.md': part(PAIR, [[564, 605]], 'Pair trouble',
        'a pair pauses, raises an `attention` or must be cancelled, its relay stops, a call returns `relay_busy`, or a native role ends without a message'),
      'pair-final-stage-common.md': part(PAIR, [[28, 122]], 'Final-stage pair reference', 'the pair is `final-test-fix` or `review-fix`'),
      'pair-without-plan-common.md': part(PAIR, [[124, 140]], 'Reference for pairs without a plan', 'the pair is for work without a plan'),
      'pair-questions-common.md': part(PAIR, [[142, 261]], 'Question pair reference', 'the pair is `draft-questions` or `review-observation`'),
      'pair-observation-common.md': part(PAIR, [[263, 337]], 'Observation pair reference', 'the pair is `review-observation`'),
      'pair-standalone-common.md': part(PAIR, [[339, 407]], 'Standalone pair reference', 'the pair runs in standalone mode'),
    },
  },
  coordination: {
    same: ['commit-common.md', 'verification-common.md'],
    files: {
      [COORD]: part(COORD, [[1, 201]], null, 'the first role assignment is next', ['## Composite Platform Role Dispatch',
        'With `Mixed routing`, see [Composite Platform Role Dispatch](coordination-dispatch-common.md#coordination-composite-platform-role-dispatch).']),
      'coordination-management-common.md': part(COORD, [[203, 229]], 'Management tools', 'a management or observation tool is about to be used'),
      'coordination-dispatch-common.md': part(COORD, [[231, 277], [293, 297], [376, 389]], 'Mixed routing dispatch', '`Mixed routing` is active', [OTHER]),
      'coordination-bridge-common.md': part(COORD, [[299, 318], [336, 352]], 'Bridge roles', 'any role runs as a bridge', [OTHER]),
      'coordination-bridge-access-common.md': part(COORD, [[354, 374]], 'Bridge access', 'a bridge Implementer or Tester is about to be prepared'),
      'coordination-other-platforms-common.md': part(COORD, [[279, 291], [320, 334]], 'Other platforms', 'the host or a role uses Gemini or Grok', [
        '### Host rules for Gemini and Grok',
        'For the shared probe rule, see [Shared host rules](coordination-dispatch-common.md#coordination-shared-host-rules).',
        '### Bridge target rules for Gemini and Grok']),
    },
  },
  handoff: {
    same: [],
    files: {
      [HAND]: part(HAND, [[1, 93], [125, 150], [159, 162], [214, 217]], null, 'an Implementer start or restart, or the first direct edit, is next'),
      'handoff-direct-common.md': part(HAND, [[95, 123], [152, 157]], 'Direct path reference', 'a direct edit, the Small level or a plan omission is being judged'),
      'handoff-records-common.md': part(HAND, [[164, 195], [212, 212]], 'Cooperative record handoff', 'plan work uses cooperative records',
        ['For a plan revision, the end or discard of an assignment, or a version transition, see [plan revisions](handoff-revision-common.md#plan-revisions-and-version-transitions).']),
      'handoff-revision-common.md': part(HAND, [[197, 210]], 'Plan revisions and version transitions', REVISION,
        ['For the request inputs, see [Revise an approved plan](cooperative-cli-revision.md#revise-an-approved-plan).']),
      [CLI]: part(CLI, [[1, 270], [440, 483]], null, null,
        ['For a plan revision, see [Revise an approved plan](cooperative-cli-revision.md#revise-an-approved-plan).']),
      'cooperative-cli-revision.md': part(CLI, [[272, 438]], 'Cooperative CLI revision examples', REVISION,
        ['For the task registration shape, see [Register the task](cooperative-cli.md#register-the-task).']),
    },
  },
};

const splitFiles = Object.values(GROUPS).flatMap(group => Object.keys(group.files)).filter(name => name !== CLI);
// 나눈 파일을 가리키는 link만 파일 이름을 지우고 비교한다. 주소가 맞는지는 link 테스트가 본다.
const address = new RegExp(`\\]\\((?:${splitFiles.map(name => name.replaceAll('.', '\\.')).join('|')})?#`, 'g');
const normalize = text => text.replaceAll('\r\n', '\n').replace(address, '](#');
const blocks = text => normalize(text).split(/\n[ \t]*\n/).map(block => block.replace(/^\n+|\s+$/g, '')).filter(Boolean);
const baseText = name => execFileSync('git', ['-C', root, 'show', `${BASE}:${REFS}${name}`], {encoding: 'utf8', maxBuffer: 1 << 24});
const currentText = name => {
  const target = path.join(root, REFS, name);
  return fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
};
const add = (map, block) => map.set(block, (map.get(block) ?? 0) + 1);
const head = block => JSON.stringify((block ?? '(none)').slice(0, 100));

if (!root || !selected.length || selected.some(name => !GROUPS[name])) throw new Error('Usage: split-check.mjs <root> <pair|coordination|handoff>...');
for (const name of selected) {
  const {files, same} = GROUPS[name];
  const base = new Map(), now = new Map(), allowed = new Map(), problems = {missing: [], duplicate: [], 'not allowed': [], other: []};
  const sources = Object.fromEntries([...new Set(Object.values(files).map(entry => entry.source))].map(source => [source, baseText(source).split('\n')]));
  for (const [source, lines] of Object.entries(sources)) {
    const uses = lines.map(() => 0);
    for (const entry of Object.values(files).filter(entry => entry.source === source))
      for (const [first, last] of entry.lines) for (let line = first; line <= last; line++) uses[line - 1]++;
    lines.forEach((line, index) => { if (line.trim() && uses[index] !== 1) problems.other.push(`line map ${source}:${index + 1} used ${uses[index]} times`); });
    for (const block of blocks(lines.join('\n'))) add(base, block);
  }
  for (const [file, entry] of Object.entries(files)) {
    const rest = blocks(currentText(file));
    for (const block of rest) add(now, block);
    for (const text of entry.added.map(normalize)) {
      add(allowed, text);
      const index = rest.indexOf(text);
      if (index === -1) problems.other.push(`${file}: expected addition is absent: ${head(text)}`);
      else rest.splice(index, 1);
    }
    const moved = entry.lines.flatMap(([first, last]) => blocks(sources[entry.source].slice(first - 1, last).join('\n')));
    const wrong = [...Array(Math.max(rest.length, moved.length)).keys()].find(index => rest[index] !== moved[index]);
    if (wrong !== undefined) problems.other.push(`${file}: block ${wrong + 1} expected ${head(moved[wrong])}, found ${head(rest[wrong])}`);
  }
  for (const block of new Set([...base.keys(), ...now.keys(), ...allowed.keys()])) {
    const difference = (now.get(block) ?? 0) - (allowed.get(block) ?? 0) - (base.get(block) ?? 0);
    if (difference < 0) problems.missing.push(head(block));
    if (difference > 0) problems[base.has(block) || allowed.has(block) ? 'duplicate' : 'not allowed'].push(head(block));
  }
  for (const file of same) if (normalize(baseText(file)) !== normalize(currentText(file))) problems.other.push(`${file}: more than a link address changed`);
  console.log(`${name}: ${Object.entries(problems).map(([kind, list]) => `${kind} ${list.length}`).join(', ')}`);
  for (const [kind, list] of Object.entries(problems)) for (const line of list) { console.log(`  ${kind}: ${line}`); process.exitCode = 1; }
}
```

## 줄 범위 대응표

빈 줄은 범위에서 뺐다. 범위의 첫 줄에 있는 anchor는 그 범위와 함께 간다. 네 원본의 비어 있지 않은 줄은 모두 한 번씩만 배정된다. 스크립트도 이를 확인한다(`line map`).

| 원본 | 줄 | 새 파일 | 함께 가는 anchor |
|---|---|---|---|
| `pair-collaboration-common.md` | 1-26, 409-490, 632-649 | 그대로 | `pair-collaboration`, `pair-roles`, `pair-messages`, `pair-support` |
| | 28-122 | `pair-final-stage-common.md` | `pair-final-stage` |
| | 124-140 | `pair-without-plan-common.md` | `pair-without-plan` |
| | 142-261 | `pair-questions-common.md` | `pair-questions`, `following-question-pair` |
| | 263-337 | `pair-observation-common.md` | `pair-observation` |
| | 339-407 | `pair-standalone-common.md` | `pair-standalone` |
| | 492-562, 607-630 | `pair-procedure-common.md` | `pair-orchestrator` |
| | 564-605 | `pair-trouble-common.md` | 없음(제목의 `#pair-trouble`을 쓴다) |
| `coordination-common.md` | 1-201 | 그대로 | `role-assignment-and-coordination`부터 `coordination-runtime-invocation-path`까지 |
| | 203-229 | `coordination-management-common.md` | `coordination-management-and-observation-tools` |
| | 231-277, 293-297, 376-389 | `coordination-dispatch-common.md` | `coordination-composite-platform-role-dispatch`, `coordination-host-rules`, `coordination-shared-host-rules`, `coordination-shared-dispatch-rules` |
| | 299-318, 336-352 | `coordination-bridge-common.md` | `coordination-bridge-target-rules`, `bridge-commit-window` |
| | 354-374 | `coordination-bridge-access-common.md` | `coordination-bridge-tool-access` |
| | 279-291, 320-334 | `coordination-other-platforms-common.md` | 없음(제목의 `#other-platforms`를 쓴다) |
| `handoff-common.md` | 1-93, 125-150, 159-162, 214-217 | 그대로 | 나머지 anchor, `handoff-instruction-fingerprint`, `handoff-evidence-refresh`, `composite-bridge-results-and-briefs` |
| | 95-123, 152-157 | `handoff-direct-common.md` | `orchestrator-direct-path-for-small-tasks`, `handoff-fast-gate`, `handoff-task-envelope` |
| | 164-195, 212 | `handoff-records-common.md` | `cooperative-cli-verification-handoff`, `initial-implementer-assignment-through-the-cooperative-cli` |
| | 197-210 | `handoff-revision-common.md` | 없음(제목의 anchor를 쓴다) |
| `cooperative-cli.md` | 1-270, 440-483 | 그대로 | 없음 |
| | 272-438 | `cooperative-cli-revision.md` | 없음 |

## 조건과 제목

파일의 제목과 조건은 스크립트의 `part(...)`에 적힌 글 그대로다. 새 파일은 `# <제목>`, 빈 줄, `Read when: <조건>.`, 빈 줄, 옮긴 글의 순서다. 기존 세 파일은 지금 제목 바로 뒤에 빈 줄과 `Read when:` 줄을 넣는다.

## 더하는 글

| 파일 | 자리 | 글 |
|---|---|---|
| `pair-procedure-common.md` | 562행과 607행 사이 | 스크립트의 pair trouble 문장 |
| `coordination-common.md` | 파일 끝(201행 뒤) | `## Composite Platform Role Dispatch`와 dispatch 파일의 주소 문장 |
| `coordination-dispatch-common.md` | 277행과 293행 사이 | `OTHER` 문장 |
| `coordination-bridge-common.md` | 318행과 336행 사이 | `OTHER` 문장 |
| `coordination-other-platforms-common.md` | 279행 앞, 320행 앞 | 새 제목 두 개. 첫 제목 뒤에 shared probe rule의 주소 문장 |
| `handoff-records-common.md` | 195행과 212행 사이 | plan revisions의 주소 문장 |
| `handoff-revision-common.md` | `Read when:` 줄 뒤 | 요청 입력의 주소 문장 |
| `cooperative-cli.md` | 270행과 440행 사이 | plan 개정의 주소 문장 |
| `cooperative-cli-revision.md` | `Read when:` 줄 뒤 | 등록 입력의 주소 문장 |

`coordination-common.md`에 제목을 남기는 이유는 28행의 `](#composite-platform-role-dispatch)`가 규칙 pin `RP-074`와 `composite-instructions.test.mjs:17,71`에 고정돼 있기 때문이다. 제목이 있으면 28행과 `docs/harness-operation.md:206`, `docs/harness-operation-ko.md:206`의 link가 그대로 열린다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | P1-T1 | none | — |
| B2 | P1-T2 | P1-T1 | T1이 만드는 `reference-parts.json`과 문서 읽기 함수를 쓴다. `coordination-common.md`, `SKILL.md`, golden도 함께 바꾼다. |
| B3 | P1-T3 | P1-T2 | 같은 목록과 `SKILL.md`, golden, `instruction-language.test.mjs`를 T2의 결과 위에서 바꾼다. |
| B4 | P1-T4 | P1-T3 | T1~T3이 넣은 조건 줄과 테스트를 바꾼다. plan 2까지 끝난 뒤 재설치 전에 한다. |

## Deferred Artifacts

없음. 작업마다 `MANIFEST.sha256`과 `installed-layout-golden.json`을 직접 만든다(`in-task`).

## 파일 구성

| 파일 | 책임 | 변경 |
|---|---|---|
| `shared/skill/references/`의 새 파일 16개 | 옮긴 글 | 새 파일(T1 7개, T2 5개, T3 4개) |
| `pair-collaboration-common.md`, `coordination-common.md`, `handoff-common.md`, `cooperative-cli.md` | 남은 글 | 변경 |
| `commit-common.md`, `verification-common.md`, `planning-common.md` | link 주소 | 변경 |
| `claude`와 `codex`의 `skill/references/{coordination,handoff,pair-collaboration}.md` | 주소, 조건, 새 절 | 변경 |
| `gemini`와 `grok`의 `skill/references/{coordination,handoff}.md` | 위와 같음 | 변경. 그대로 두면 link가 끊긴다(spec 6.1절) |
| `claude/skill/SKILL.md`, `codex/skill/SKILL.md` | 조건표 | 변경 |
| `tests/node/fixtures/reference-parts.json` | 파일 목록, 순서, 조건 | 새 파일 |
| `tests/node/reference-parts.test.mjs` | 조건, anchor, link 확인 | 새 파일 |
| `tests/reference_parts.py` | Python 테스트의 문서 읽기 | 새 파일 |
| `tests/node/fixtures/effective-doc.mjs` | 나눈 문서 합쳐 읽기 | 변경 |
| `tests/test_harness_contract.py`, `tests/test_arc_policy.py`, `tests/test_claude_payload.py` | 합쳐 읽기, 고정된 표와 제목 목록 | 변경 |
| `cooperative-cli-examples`, `instruction-language`, `parallel-plan-contract`, `grok-install`, `rule-pins` 테스트 | 파일 이름 | 변경 |
| `tests/node/fixtures/rule-pins.json` | 주소 3개 | 변경(T2) |
| `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` | 생성물 | 변경(작업마다) |
| `gemini/skill/SKILL.md`, `grok/skill/SKILL.md`, 두 platform의 `pair-collaboration.md` | | 변경 없음. 조건은 link 앞에 있고, 이 platform에서는 짝을 열지 않는다 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `git-recovery-common.md` | | 변경 없음. 가리키는 곳이 그대로 있다 |
| `lib/prompts/`, `lib/policy/`, 역할 profile, `src/` | | 변경 없음. profile은 이름이 남는 `pair-collaboration-common.md`만 가리킨다 |
| `rendering-baseline.json`, `runtime-exports.json`, `runtime-versions.test.mjs`, `tests/installer-parity.json`, `composite-instructions.test.mjs` | | 변경 없음. 입력이나 검사하는 글이 바뀌지 않는다 |

---

## P1-T1: 짝 문서 나누기

**목표와 범위:** 짝 문서를 8개 파일로 나누고, 뒤 작업도 쓸 목록 fixture, 문서 읽기 함수, 조건 테스트를 만든다.

**Files:**
- 새 파일: `pair-procedure-common.md`, `pair-trouble-common.md`, `pair-final-stage-common.md`, `pair-without-plan-common.md`, `pair-questions-common.md`, `pair-observation-common.md`, `pair-standalone-common.md`(모두 `shared/skill/references/`), `tests/node/fixtures/reference-parts.json`, `tests/node/reference-parts.test.mjs`, `tests/reference_parts.py`
- 변경: `shared/skill/references/{pair-collaboration,coordination,verification,planning}-common.md`, `{claude,codex}/skill/references/pair-collaboration.md`, `{claude,codex}/skill/SKILL.md`
- 테스트: `tests/node/fixtures/effective-doc.mjs`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/instruction-language.test.mjs`, `tests/test_harness_contract.py`, `tests/test_arc_policy.py`, `tests/test_claude_payload.py`
- 생성물: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B1
- After: none
- Paths: 위 Files의 모든 경로
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task)
- Serial reason: none

**Interfaces:**
- Consumes: 없음
- Produces:
  - `reference-parts.json`: `{"<주제>": [{"file": string, "readWhen": string}]}`. 첫 항목은 원래 파일이고, 순서대로 합친다.
  - `effective-doc.mjs`의 `sharedText(name: string, root?: string): string | null`
  - `tests/reference_parts.py`의 `shared_text(name: str) -> str | None`
  - 두 함수는 목록에 없는 주제면 지금처럼 `<name>-common.md` 하나를 읽고, 파일이 없으면 `null`/`None`을 돌려준다. 목록에 있는데 파일이 없으면 오류다.

**Spec과 완료 기준:** S1, S2, S3의 짝 부분

- [x] **1단계: 준비.** BUILD를 실행한다. 기대: 종료 코드 0.

- [x] **2단계: 목록과 실패하는 테스트.** `reference-parts.json`에 `pair-collaboration`을 적는다. 순서는 `pair-collaboration`, `pair-procedure`, `pair-trouble`, `pair-final-stage`, `pair-without-plan`, `pair-questions`, `pair-observation`, `pair-standalone`(모두 `-common.md`)이고, `readWhen`은 스크립트의 조건이다(마침표 없이). `reference-parts.test.mjs`는 아래와 같다.

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import referenceParts from './fixtures/reference-parts.json' with {type: 'json'};

const root = new URL('../../', import.meta.url), shared = 'shared/skill/references/';
const read = name => fs.readFileSync(new URL(name, root), 'utf8');
const list = directory => fs.readdirSync(new URL(directory, root)).filter(name => name.endsWith('.md'));
const parts = Object.entries(referenceParts).flatMap(([topic, files]) => files.map((part, index) => ({
  ...part, topic, owner: topic === 'cooperative-cli' ? 'handoff' : topic, base: index === 0 && topic !== 'cooperative-cli',
})));
const splitFiles = new Set(parts.map(part => part.file));
const anchorsOf = text => [...text.matchAll(/<a\s+id="([^"]+)"\s*>/g)].map(([, id]) => id);
const slugsOf = text => [...text.matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => heading.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-'));

test('each split file states its condition right after its title', () => {
  for (const {file, readWhen} of parts) {
    const lines = read(shared + file).split('\n').filter(line => line.trim() && !line.startsWith('<a id='));
    assert.match(lines[0], /^# /, file);
    assert.equal(lines[1], `Read when: ${readWhen}.`, file);
  }
});

test('the skill table states the same conditions', () => {
  for (const platform of ['claude', 'codex']) {
    const rows = read(`${platform}/skill/SKILL.md`).split('\n').filter(line => line.startsWith('|'));
    for (const {file, owner, readWhen} of parts) {
      const row = rows.find(line => line.includes(`(references/${owner}.md)`));
      assert.ok(row?.includes(`\`${file}\`: ${readWhen}`), `${platform}/${file}`);
    }
  }
});

test('platform links state the same conditions', () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) for (const {file, owner, base, readWhen} of parts) {
    // Gemini and Grok open no pair, so their pair reference keeps its single link.
    if (owner === 'pair-collaboration' && ['gemini', 'grok'].includes(platform)) continue;
    const lines = read(`${platform}/skill/references/${owner}.md`).split('\n');
    const links = lines.flatMap((line, index) => line.startsWith(`Shared text for this section: [${file}#`) ? [index] : []);
    assert.ok(links.length, `${platform}/${file}`);
    for (const link of base ? links.slice(0, 1) : links) {
      let above = link - 1;
      while (lines[above] === '' || lines[above].startsWith('Shared text for this section: ')) above--;
      assert.equal(lines[above], `Read when: ${readWhen}.${base ? '' : ' Otherwise skip this section.'}`, `${platform}/${file}`);
    }
  }
});

test('each anchor of a split file exists once in the shared references', () => {
  const all = list(shared).flatMap(name => anchorsOf(read(shared + name)));
  for (const file of splitFiles) for (const id of anchorsOf(read(shared + file))) {
    assert.equal(all.filter(other => other === id).length, 1, `${file}#${id}`);
  }
});

test('links to split files resolve on every platform', () => {
  const targets = new Map([...splitFiles].map(file => [file, new Set([...anchorsOf(read(shared + file)), ...slugsOf(read(shared + file))])]));
  const sources = [shared, ...['claude', 'codex', 'gemini', 'grok'].map(name => `${name}/skill/references/`)]
    .flatMap(directory => list(directory).map(name => [directory + name, name]));
  for (const [source, name] of sources) for (const [, file, id] of read(source).matchAll(/\]\(([a-z-]+\.md)?#([^)]+)\)/g)) {
    const anchors = targets.get(file ?? (source.startsWith(shared) ? name : ''));
    if (anchors) assert.ok(anchors.has(id), `${source} -> ${file ?? ''}#${id}`);
  }
});
```

- [x] **3단계: RED 확인.** NODE-TEST `tests/node/reference-parts.test.mjs`. 기대: `pair-procedure-common.md`의 `ENOENT`와 `Read when:` 불일치로 실패. SPLIT-CHECK `pair`도 `missing`이 0보다 크다.

- [x] **4단계: 글 옮기기.** `git show aa393c0ded4dac91bd7f6a38d74e5c3a0ac4dfb7:shared/skill/references/pair-collaboration-common.md`의 줄을 대응표대로 잘라 붙인다. 손으로 다시 쓰지 않는다. 범위 사이에는 빈 줄 하나를 두고, "더하는 글"을 넣는다.

- [x] **5단계: 옮긴 글 안의 주소.** 가리키는 절이 다른 파일에 있으면 `#` 앞에 파일 이름을 붙인다. 같은 파일이면 그대로 둔다.

| 가리키는 anchor | 파일 이름 | 고칠 원본 행 |
|---|---|---|
| `#pair-questions`, `#following-question-pair`, `#question-messages`, `#when-a-question-pair-stops` | `pair-questions-common.md` | 4, 26, 266, 424, 499, 548, 577, 616 |
| `#pair-observation`, `#observation-messages`, `#after-an-observation-pair`, `#when-a-file-changes-during-an-observation` | `pair-observation-common.md` | 4, 25, 424, 577, 583, 624 |
| `#pair-final-stage`, `#after-the-last-pass`, `#opening-a-final-stage-pair` | `pair-final-stage-common.md` | 17, 134, 167, 337, 427, 466, 499, 573, 577, 626 |
| `#pair-without-plan` | `pair-without-plan-common.md` | 360, 499, 626 |
| `#pair-standalone` | `pair-standalone-common.md` | 8, 499, 564, 574, 639 |
| `#opening-a-pair`, `#ending-and-acceptance` | `pair-procedure-common.md` | 47, 105, 140, 161, 167, 566, 576 |
| `#pair-roles`, `#pair-messages`, `#pair-support` | `pair-collaboration-common.md` | 38, 134, 211, 503, 548 |

  다른 공용 문서: `coordination-common.md:30` → `pair-standalone-common.md`, `verification-common.md:17` → `pair-final-stage-common.md`, `:72` → `pair-observation-common.md`, `:140` → `pair-without-plan-common.md`, `planning-common.md:46` → `pair-questions-common.md`.

- [x] **6단계: platform 문서.** `claude`와 `codex`의 `pair-collaboration.md`를 고친다.
  - 4행의 첫 link 앞에 `Read when: any pair is used.`와 빈 줄을 넣는다.
  - 14, 19, 24, 29, 39행의 link를 옮겨 간 파일로 바꾼다(글자와 주소 둘 다). 각 link 앞에 `Read when: <조건>. Otherwise skip this section.`과 빈 줄을 넣는다.
  - Question pairs 절 뒤에 `<a id="pair-observation"></a>`, `### Observation pairs`와 `pair-observation-common.md#pair-observation` link를, Orchestrator procedure 절 뒤에 `### Pair trouble`과 `pair-trouble-common.md#pair-trouble` link를 같은 모양으로 더한다. link 줄은 기존 문장 `Shared text for this section: [...](...). It applies here exactly as if written in place.`을 쓴다.

- [x] **7단계: `SKILL.md`.** `claude`와 `codex`의 60행 끝 `ending a pair |`를 `ending a pair. Shared files: ... |`로 바꾼다. `...`는 목록 순서대로 `` `<file>`: <조건> ``을 `; `로 이은 글이다. 표 바로 뒤에 아래 문단을 더한다.

```text
**Shared files:** When a row lists shared files, also read, in one response, each one in `references/` whose condition holds. If it is unclear whether a condition holds, read that file.
```

- [x] **8단계: 테스트 도구.**
  - `effective-doc.mjs`: `sharedText`를 만들고 `documentParts`가 쓴다. 첫 파일은 그대로, 나머지는 `/^# [^\r\n]+\r?\n\r?\nRead when: [^\r\n]+\r?\n\r?\n/`을 지운 뒤 `\n`으로 잇는다. 나눈 파일의 제목이 `## ...` 절을 끊지 않게 하기 위해서다.
  - `tests/reference_parts.py`: 같은 규칙. 세 Python 테스트의 문서 읽기 함수(`test_harness_contract.py:424-432`, `test_arc_policy.py:18-26`, `test_claude_payload.py:37-45`)가 `from tests.reference_parts import shared_text`로 쓴다.
  - `cooperative-cli-examples.test.mjs:49,63,88,107,117`: 짝 문서를 `sharedText('pair-collaboration')`으로 읽는다. 111행은 `/pair-observation-common\.md#pair-observation/`으로 바꾼다.
  - `test_arc_policy.py:119-126`: 끝의 ` |`를 뺀 글로 시작하는 줄이 네 platform 모두 정확히 하나인지 확인한다.
  - `instruction-language.test.mjs`: 새 짝 문서 7개를 목록에 더한다.

- [x] **9단계: 생성물.** MANIFEST, GOLDEN을 차례로 실행한다. GOLDEN 뒤 `git diff --stat`에서 golden의 변경이 새 파일 7개와 이 작업이 바꾼 문서뿐인지 본다.

- [x] **10단계: GREEN 확인.** 아래 필수 검사를 모두 실행한다.

**완료 기준**

| ID | 기준 | spec |
|---|---|---|
| T1-C1 | `pair` 비교에서 빠짐, 중복, 허용 밖 추가, 그 밖의 문제가 0 | S1 |
| T1-C2 | 짝 anchor가 공용 문서에 하나씩 있고 link가 모두 열린다. `rule-pins.json`은 바뀌지 않는다 | S2 |
| T1-C3 | 8개 파일의 조건이 세 곳에서 같다 | S3 |
| T1-C4 | `coordination-common.md`는 30행의 주소만 바뀐다(`git diff`로 확인) | S1 |

**필수 검사**

| ID | 명령 |
|---|---|
| T1-K1 | SPLIT-CHECK `pair` |
| T1-K2 | NODE-TEST `tests/node/reference-parts.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/rule-pins.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/test-scope-contract.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs` |
| T1-K3 | PYTHON-DOCS |
| T1-K4 | MANIFEST-CHECK |
| T1-K5 | PINS |
| T1-K6 | GOLDEN-CHECK |

**고정해 둔 곳(찾은 근거):** `cooperative-cli-examples.test.mjs:49-117`(파일 이름, 예시), `test_arc_policy.py:121`(표의 행 전체), `test_claude_payload.py:462-467`(Support 표), `:423-424`(`SKILL.md`의 link 집합. 새 이름은 link가 아니라 백틱으로 적으므로 그대로), `instruction-language.test.mjs:18`, `installed-layout-golden.json`(16개 조합), `MANIFEST.sha256:319`. 규칙 pin은 짝 문서를 확인하지 않는다.

**멈출 조건:** 옮긴 글을 고쳐야 검사가 통과함, `rule-pins.json`의 변경이 필요함, `SKILL.md`가 크기 한도를 넘음, 스크립트의 줄 범위와 원본이 맞지 않음.

**실행 결과:** 2026-12-31, 짝 `pair-4e81ace18e31`이 수정 없이 첫 검증에서 통과했다. K1의 네 집계 0, K2 332개, K3 197개 통과, K4~K6 종료 코드 0.

---

## P1-T2: 역할 배정 문서 나누기

**목표와 범위:** `coordination-common.md`를 6개 파일로 나누고 네 platform의 link와 규칙 pin 3개의 주소를 맞춘다.

**Files:**
- 새 파일: `shared/skill/references/`의 `coordination-management-common.md`, `coordination-dispatch-common.md`, `coordination-bridge-common.md`, `coordination-bridge-access-common.md`, `coordination-other-platforms-common.md`
- 변경: `shared/skill/references/{coordination,commit,verification}-common.md`, `{claude,codex,gemini,grok}/skill/references/coordination.md`, `{claude,codex}/skill/SKILL.md`
- 테스트: `tests/node/reference-parts.test.mjs`, `tests/node/fixtures/reference-parts.json`, `tests/node/fixtures/rule-pins.json`, `tests/node/parallel-plan-contract.test.mjs`, `tests/node/grok-install.test.mjs`, `tests/node/instruction-language.test.mjs`
- 생성물: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B2
- After: P1-T1
- Paths: 위 Files의 모든 경로
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task), `tests/node/fixtures/rule-pins.json` (in-task)
- Serial reason: T1의 `reference-parts.json`과 `sharedText`를 쓰고, T1이 바꾼 `coordination-common.md`와 `SKILL.md`를 다시 바꾼다.

**Interfaces:**
- Consumes: T1의 `reference-parts.json` 형식, `sharedText`, `shared_text`
- Produces: anchor `coordination-bridge-common.md#bridge-commit-window`, `coordination-bridge-access-common.md#coordination-bridge-tool-access`. plan 3이 이 파일들의 문장을 고친다.

**Spec과 완료 기준:** S1, S2, S3의 배정 부분

- [x] **1단계: 실패하는 테스트.**
  - `reference-parts.json`에 `coordination`을 더한다. 순서는 `coordination`, `coordination-management`, `coordination-dispatch`, `coordination-bridge`, `coordination-bridge-access`, `coordination-other-platforms`이다. 이 순서면 뒤 네 파일의 `###` 절이 `## Composite Platform Role Dispatch` 안에 이어져 `composite-instructions.test.mjs`가 그대로 통과한다.
  - `parallel-plan-contract.test.mjs`: 26, 100, 110행의 파일을 `coordination-bridge-common.md`로 바꾼다. 46행 테스트는 두 부정·긍정 검사(50-51행)를 `coordination-dispatch-common.md`에서, 52-54행을 `coordination-bridge-common.md`에서 읽는다.
  - `grok-install.test.mjs:256`: `coordination-dispatch-common.md`를 읽는다(`run Configure again`은 389행의 글이다).
  - `instruction-language.test.mjs`: 새 파일 5개를 더한다.
  - `reference-parts.test.mjs`의 anchor 테스트에 예외 하나만 넣는다. 다른 anchor가 겹치면 지금처럼 실패해야 한다.

```js
test('each anchor of a split file exists once in the shared references', () => {
  // Three shared references each name their own section this way.
  const sections = {'instruction-and-input-provenance': ['coordination-common.md', 'handoff-prep-common.md', 'planning-common.md']};
  const holders = id => list(shared).flatMap(name => anchorsOf(read(shared + name)).filter(other => other === id).map(() => name)).sort();
  for (const file of splitFiles) for (const id of anchorsOf(read(shared + file))) {
    assert.deepEqual(holders(id), sections[id] ?? [file], `${file}#${id}`);
  }
});
```

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/reference-parts.test.mjs tests/node/parallel-plan-contract.test.mjs`. 기대: 새 파일의 `ENOENT`로 실패.

- [x] **3단계: 글 옮기기.** T1의 4단계와 같은 방법으로 대응표를 따른다. 30행은 T1이 바꾼 주소를 유지한다. 옮긴 글 안의 `#bridge-commit-window`(338행)는 같은 파일이라 그대로 둔다. 다른 옮긴 link는 이미 파일 이름이 있다. 28행은 바꾸지 않는다.

- [x] **4단계: 다른 문서의 주소.** `commit-common.md:45,51` → `coordination-bridge-common.md`, `verification-common.md:27,125` → `coordination-bridge-access-common.md`.

- [x] **5단계: platform 문서 네 개.** 행은 `claude`, `gemini`, `grok` / `codex` 순서다.

| 절 | 행 | 새 파일 |
|---|---|---|
| Composite Platform Role Dispatch | 82 / 83 | `coordination-dispatch-common.md` |
| Host rules | 86 / 87 | `coordination-dispatch-common.md` |
| Shared host rules | 90 / 91 | `coordination-dispatch-common.md` |
| Bridge target rules | 94 / 95 | `coordination-bridge-common.md` |
| Bridge tool access | 98 / 99 | `coordination-bridge-access-common.md` |
| Shared dispatch rules | 103 / 104 | `coordination-dispatch-common.md` |

  - 각 link 앞에 조건 줄을 넣는다. 4행의 첫 link 앞에는 `Read when: the first role assignment is next.`를 넣는다.
  - 정책 블록의 끝 표시와 `## Composite Platform Role Dispatch` 사이에 `### Management and observation tools`와 `coordination-management-common.md#coordination-management-and-observation-tools` link를 더한다.
  - 파일 끝에 `### Other platforms`와 `coordination-other-platforms-common.md#other-platforms` link를 더한다.

- [x] **6단계: `SKILL.md`.** `claude`와 `codex`의 52행 끝에 T1과 같은 모양으로 `. Shared files: ...`를 더한다.

- [x] **7단계: 규칙 pin.** `rule-pins.json`의 `text`에서 파일 이름만 바꾼다. `RP-966`, `RP-975`(14094, 14231행) → `coordination-bridge-access-common.md`, `RP-1109`(16188행) → `coordination-bridge-common.md`. `git diff --numstat tests/node/fixtures/rule-pins.json`은 `3	3`이어야 한다.

- [x] **8단계: 생성물.** MANIFEST, GOLDEN.

- [x] **9단계: GREEN 확인.** 아래 필수 검사를 모두 실행한다.

**완료 기준**

| ID | 기준 | spec |
|---|---|---|
| T2-C1 | `pair`와 `coordination` 비교의 모든 수가 0 | S1 |
| T2-C2 | anchor가 하나씩 있고(`instruction-and-input-provenance`만 세 문서에 하나씩), 규칙 pin은 위 3개의 주소만 바뀐다 | S2 |
| T2-C3 | 6개 파일의 조건이 세 곳에서 같다. `gemini`와 `grok`은 첫 줄과 link 앞에서 같다 | S3 |

**필수 검사**

| ID | 명령 |
|---|---|
| T2-K1 | SPLIT-CHECK `pair coordination` |
| T2-K2 | NODE-TEST `tests/node/reference-parts.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/composite-instructions.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs tests/node/grok-install.test.mjs tests/node/gemini-install.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs` |
| T2-K3 | PYTHON-DOCS |
| T2-K4 | MANIFEST-CHECK |
| T2-K5 | PINS |
| T2-K6 | GOLDEN-CHECK |
| T2-K7 | POLICY-CHECK |

**고정해 둔 곳(찾은 근거):** `parallel-plan-contract.test.mjs:26-27,49-54,100,110`, `grok-install.test.mjs:255-257`, `composite-instructions.test.mjs:17,71,107-160,193-208`(합친 글과 `#composite-platform-role-dispatch`), `rule-pins.json`(`RP-074`, `RP-966`, `RP-975`, `RP-1109`), `test_claude_payload.py:387-392`(`##` 제목 목록. 더하는 제목은 `###`라 그대로), `:444-457`(다른 platform의 이름), golden, `MANIFEST.sha256:304`.

**멈출 조건:** 규칙 pin 3개 밖의 변경이 필요함, `composite-instructions.test.mjs`를 고쳐야 통과함, 그리고 T1의 멈출 조건.

**실행 결과:** 2026-12-31, 첫 짝 `pair-343cc61333b1`은 anchor 기준의 충돌로 멈췄고, 기준을 개정한 뒤 짝 `pair-2a93b2b71be3`이 첫 검증에서 통과했다. K1의 모든 집계 0, K2 391개, K3 197개 통과, K4~K7 종료 코드 0.

---

## P1-T3: 인계 문서와 개정 예시 나누기

**목표와 범위:** `handoff-common.md`를 4개 파일로 나누고, `cooperative-cli.md`의 개정 절을 새 파일로 옮긴다.

**Files:**
- 새 파일: `shared/skill/references/`의 `handoff-direct-common.md`, `handoff-records-common.md`, `handoff-revision-common.md`, `cooperative-cli-revision.md`
- 변경: `shared/skill/references/handoff-common.md`, `shared/skill/references/cooperative-cli.md`, `{claude,codex,gemini,grok}/skill/references/handoff.md`, `{claude,codex}/skill/SKILL.md`
- 테스트: `tests/node/fixtures/reference-parts.json`, `tests/node/reference-parts.test.mjs`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/rule-pins.test.mjs`, `tests/node/instruction-language.test.mjs`, `tests/test_arc_policy.py`
- 생성물: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B3
- After: P1-T2
- Paths: 위 Files의 모든 경로
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task)
- Serial reason: T2가 바꾼 `reference-parts.json`, `SKILL.md`, golden을 다시 바꾼다.

**Interfaces:**
- Consumes: T1의 `sharedText`, `shared_text`, 목록 형식
- Produces: 나누기가 끝난 문서. plan 2의 시작 조건이고 중간 측정의 대상이다.

**Spec과 완료 기준:** S1, S2, S3의 인계 부분과 세 작업의 합

- [x] **1단계: 실패하는 테스트.**
  - `reference-parts.json`에 `handoff`(순서: `handoff`, `handoff-direct`, `handoff-records`, `handoff-revision`)와 `cooperative-cli`(`cooperative-cli-revision.md` 하나)를 더한다. 두 개정 파일의 조건은 같은 글이다.
  - `reference-parts.test.mjs`에 아래를 더한다.

```js
test('policy blocks stay outside conditional sections', () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) for (const name of ['coordination', 'handoff']) {
    const lines = read(`${platform}/skill/references/${name}.md`).split('\n');
    const block = lines.indexOf('[ARC role policy: contract begin]');
    assert.ok(block > 0, `${platform}/${name}`);
    const heading = lines.slice(0, block).findLastIndex(line => /^#{1,6} /.test(line));
    assert.ok(!lines.slice(heading, block).some(line => line.endsWith('Otherwise skip this section.')), `${platform}/${name}`);
  }
});
```

  - `cooperative-cli-examples.test.mjs:7-9`: 두 파일이 모두 있는지 확인하고 글을 `\n`으로 이어 예시를 찾는다. 39행의 예시 목록은 그대로다.
  - `rule-pins.test.mjs:184,190-193`: 임시 폴더 테스트의 문서를 `handoff`에서 나누지 않은 `planning`으로 바꾼다(`planning.md`, `planning-common.md`). 기대하는 글은 그대로다.
  - `test_arc_policy.py:194-195`: `###` 제목 목록의 끝에 `"plan revisions and version transitions"`를 더한다.
  - `instruction-language.test.mjs`: 새 파일 4개를 더한다.

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/reference-parts.test.mjs tests/node/cooperative-cli-examples.test.mjs`. 기대: 새 파일이 없어 실패.

- [x] **3단계: 글 옮기기.** T1의 4단계와 같은 방법으로 대응표를 따른다. 옮기는 글에는 같은 파일을 가리키는 `#...` link가 없다. `cooperative-cli.md:3`과 `handoff-common.md:176`의 문장은 그대로 두고, 더하는 주소 문장이 새 파일을 알려 준다.

- [x] **4단계: platform 문서 네 개의 `handoff.md`.**
  - 9행의 첫 link 앞에 `Read when: an Implementer start or restart, or the first direct edit, is next.`를 넣는다.
  - 61, 66, 74행(direct path, Fast gate, Task envelope) → `handoff-direct-common.md`. 83, 99행(verification handoff, Initial Implementer assignment) → `handoff-records-common.md`. 각각 앞에 조건 줄을 넣는다.
  - `<a id="cooperative-cli-verification-handoff"></a>`, 제목, 조건 줄, link를 정책 블록의 끝 표시 바로 뒤로 옮긴다. 정책 블록은 글과 자리를 바꾸지 않는다. `##` 제목의 순서는 그대로다.
  - Initial Implementer assignment 절 뒤에 `### Plan revisions and version transitions`를 더한다. 조건 줄 하나 아래에 `handoff-revision-common.md#plan-revisions-and-version-transitions`와 `cooperative-cli-revision.md#revise-an-approved-plan`의 link 줄을 차례로 둔다.

- [x] **5단계: `SKILL.md`.** `claude`와 `codex`의 55행 끝에 `handoff` 파일 4개와 `cooperative-cli-revision.md`의 조건을 더한다.

- [x] **6단계: 생성물.** MANIFEST, GOLDEN.

- [x] **7단계: GREEN 확인.** 아래 필수 검사를 모두 실행한다.

**완료 기준**

| ID | 기준 | spec |
|---|---|---|
| T3-C1 | 세 묶음 모두 비교의 모든 수가 0 | S1 |
| T3-C2 | anchor가 하나씩 있고(`instruction-and-input-provenance`만 세 문서에 하나씩), T3에서 `rule-pins.json`은 바뀌지 않는다. 세 작업을 합쳐 pin의 변경은 3개다 | S2 |
| T3-C3 | 19개 파일의 조건이 세 곳에서 같다 | S3 |
| T3-C4 | 네 platform의 정책 블록이 조건이 있는 절 밖에 있고 글이 그대로다 | S1, S3 |

**필수 검사**

| ID | 명령 |
|---|---|
| T3-K1 | SPLIT-CHECK `pair coordination handoff` |
| T3-K2 | NODE-TEST `tests/node/reference-parts.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs tests/node/test-scope-contract.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs` |
| T3-K3 | PYTHON-DOCS |
| T3-K4 | MANIFEST-CHECK |
| T3-K5 | PINS |
| T3-K6 | GOLDEN-CHECK |
| T3-K7 | POLICY-CHECK |

**고정해 둔 곳(찾은 근거):** `instruction-layout.test.mjs:17-34`(F1~F8, fingerprint, envelope), `cooperative-cli-examples.test.mjs:7-42`, `rule-pins.test.mjs:178-194`, `test_arc_policy.py:189-206`(`###` 제목 목록), `test_claude_payload.py:393-399`(`##` 제목 순서), `:586-591`, `test_harness_contract.py:808-842`, `rule-pins.json`(`handoff`의 글. 주소 변경 없음), golden, `MANIFEST.sha256:303,315`.

**멈출 조건:** 정책 블록의 글이 바뀜, 규칙 pin의 변경이 필요함, 그리고 T1의 멈출 조건.

**실행 결과:** 2026-12-31, 짝 `pair-e47a0746653b`이 수정 없이 첫 검증에서 통과했다. K1의 세 묶음 모두 0, K2 364개, K3 197개 통과, K4~K7 종료 코드 0.

---

## P1-T4: 건너뛰는 범위를 다음 제목까지로 정하기

**목표와 범위:** platform 문서의 조건 줄 끝 문장 `Otherwise skip this section.`을 `Otherwise skip to the next heading.`으로 바꾼다. 다른 글, 조건, 제목, link, 순서는 바꾸지 않는다. T1~T3에 적힌 이전 문장은 그때의 기록이고 이 작업이 대신한다.

**Files:**
- 변경: `{claude,codex}/skill/references/`의 `coordination.md`, `handoff.md`, `pair-collaboration.md`, `{gemini,grok}/skill/references/`의 `coordination.md`, `handoff.md`(10개 파일의 70줄)
- 테스트: `tests/node/reference-parts.test.mjs`
- 생성물: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B4
- After: P1-T3
- Paths: 위 Files의 모든 경로
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task)
- Serial reason: T1~T3이 넣은 줄과 테스트를 바꾼다. plan 2까지 끝난 뒤에 한다.

**Interfaces:**
- Consumes: T1~T3의 조건 줄
- Produces: 중간 측정과 plan 3이 쓰는 문서

**Spec과 완료 기준:** 5.1절의 3번(version 4), S3

- [x] **1단계: 실패하는 테스트.** `reference-parts.test.mjs`에서 이전 문장이 있는 두 곳(`platform links state the same conditions`, `policy blocks stay outside conditional sections`)을 새 문장으로 바꾸고 아래 테스트를 더한다.

```js
test('a condition never skips past the next heading', () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) for (const name of list(`${platform}/skill/references/`)) {
    assert.doesNotMatch(read(`${platform}/skill/references/${name}`), /skip this section/i, `${platform}/${name}`);
  }
});
```

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/reference-parts.test.mjs`. 기대: `platform links state the same conditions`와 새 테스트만 실패한다. 정책 블록 테스트는 새 문장이 아직 없어 통과한다.

- [x] **3단계: 문장 바꾸기.** 10개 파일의 70줄에서 끝 문장만 바꾼다.

- [x] **4단계: 생성물과 GREEN.** MANIFEST와 GOLDEN을 실행한 뒤 필수 검사를 모두 실행한다.

**완료 기준**

| ID | 기준 | spec |
|---|---|---|
| T4-C1 | 10개 파일의 70줄이 새 문장으로 끝나고 이전 문장은 platform 문서에 없다 | 5.1, S3 |
| T4-C2 | 두 문장의 차이를 빼면 10개 파일이 이 작업 전과 같다. 정책 블록도 그대로다 | S1 |

**필수 검사**

| ID | 명령 |
|---|---|
| T4-K1 | NODE-TEST `tests/node/reference-parts.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs tests/node/test-scope-contract.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs` |
| T4-K2 | PYTHON-DOCS |
| T4-K3 | MANIFEST-CHECK |
| T4-K4 | PINS |
| T4-K5 | GOLDEN-CHECK |
| T4-K6 | POLICY-CHECK |

**고정해 둔 곳(찾은 근거):** `git grep`에서 이전 문장은 위 10개 파일과 `reference-parts.test.mjs`에만 있다. golden은 설치되는 문서의 해시를 담으므로 새로 만든다. 바뀌는 해시는 이 10개 문서의 것뿐이어야 한다. `rule-pins.json`에는 조건 줄이 없다.

**멈출 조건:** 규칙 pin의 변경이 필요함, golden에서 10개 문서가 아닌 해시가 바뀜, 정책 블록의 글이 바뀜.

**Commit:** 수락한 뒤 Orchestrator가 `docs(arc): 조건 줄이 건너뛰는 범위를 다음 제목까지로 한정`으로 만든다. 개정한 spec과 이 plan을 함께 넣는다.

**실행 결과:** 2026-12-31, 짝 `pair-7c9a52f76719`이 수정 없이 첫 검증에서 통과했다. K1 354개, K2 197개 통과, K3~K6 종료 코드 0. golden에서 바뀐 해시는 이 10개 문서의 것 40개뿐이다.

---

## 최종 검증

세 plan의 모든 작업을 수락한 뒤 한 번 한다. 이 plan만으로는 하지 않는다.

- **순서:** `mode: final`의 새 Tester → 새 실패의 수정과 재확인 → 최종 Reviewer 한 번. Reviewer의 지적은 Implementer → Reviewer로 고친다.
- **이 plan에서 합칠 관련 테스트**

| 테스트 | 출처 |
|---|---|
| `reference-parts`, `instruction-language`, `instruction-layout`, `rule-pins`, `test-scope-contract`, `installed-layout-golden`, `test-baselines`, `manifest` | T1, T2, T3 |
| `cooperative-cli-examples` | T1, T3 |
| `parallel-plan-contract` | T1, T2 |
| `composite-instructions` | T2, T3 |
| `grok-install`, `gemini-install` | T2 |
| `tests.test_harness_contract`, `tests.test_arc_policy`, `tests.test_claude_payload` | T1, T2, T3 |

- **계약 테스트와 검사 스크립트:** `parallel-plan-contract`, `test-scope-contract`, `plan-level-records-contract`, `run-mode-contract`, 위 Python 테스트 세 개, BUILD 확인(`node scripts/build.mjs --check`), MANIFEST-CHECK, POLICY-CHECK, PINS, GOLDEN-CHECK. SPLIT-CHECK는 plan 3이 문장을 바꾸므로 최종 검증에서 실행하지 않는다. T3의 commit에서 얻은 결과가 S1의 증거다.
- **겹치는 파일:** `SKILL.md` 두 개, `reference-parts.json`, golden, `MANIFEST.sha256`은 세 작업이 모두 바꾼다. plan 2와 plan 3도 `MANIFEST.sha256`을 바꾸고, plan 3은 나눈 문서를 바꾼다. 최종 Tester는 마지막 상태에서 위 테스트를 다시 확인한다.
- **trigger의 임시 판단:** 여러 테스트가 함께 쓰는 fixture 도구(`effective-doc.mjs`)와 생성물이 바뀌므로 해당한다고 본다. 대신할 검사는 이 도구를 쓰는 테스트 전부(위 목록과 두 계약 테스트), GOLDEN-CHECK, MANIFEST-CHECK다. 도구의 출력은 문서 테스트만 쓰기 때문이다.
- **최종 행동 확인:** 이 plan에는 없다. 문서만 바뀌고 실행되는 동작이 없다. 읽은 글자의 감소는 중간 측정 I1과 I2가, 실제 흐름은 spec 9절의 측정이 확인한다.
- **전체 회귀:** 최종 Tester를 배정하기 전에 Orchestrator가 사용자에게 할지 묻는다. 이 plan은 명령이나 기준을 정하지 않는다.

## 개정 이력

| 날짜 | 바뀐 곳 | 이유 | 승인 |
|---|---|---|---|
| 2026-12-31 | Global Constraints, P1-T2의 파일과 1단계, T2-C2, T3-C2, spec version | `instruction-and-input-provenance`가 기준 commit에 이미 세 번 있어 "한 번만"이라는 기준을 지킬 수 없었다. 이 anchor만 원래대로 두고 테스트에 예외 하나를 넣는다 | 사용자, 2026-12-31 |
| 2026-12-31 | P1-T4 추가, spec version | 조건 줄의 "section"이 하위 제목까지로 읽혀 필수 규칙을 건너뛸 수 있다. 다음 제목까지로 한정한다 | 사용자, 2026-12-31 |
