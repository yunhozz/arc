# 오래된 네이티브 바이너리 배포 차단과 Windows MCP 서비스 복구 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 커밋된 prebuild가 네이티브 입력보다 오래됐으면 배포를 멈추고, Windows에서 `service.json`이 없거나 손상돼도 MCP 끄기·켜기·전체 제거가 실제 서버에 적용되게 한다.

**Architecture:**
- **배포 차단:** digest에서 `package-lock.json`은 `node-gyp` 항목만 쓴다. 읽기 전용 검사 스크립트를 배포 job 세 곳에 넣는다.
- **서비스 복구:** Job 이름을 `service.json`, 엄격히 검증한 `launcher.args` 순으로 찾는다. 확신할 수 없으면 런처 exe가 지워지는지로 실행 여부를 판단한다.
- **순서:** 소스 커밋을 CI에서 빌드하고, 그 결과 5종을 별도로 커밋한다.

**Tech Stack:** Node.js 22 이상, `node:test`, GitHub Actions, Windows Job object와 `reg.exe`

**Spec:** `docs/superpowers/specs/2026-12-24-stale-prebuild-gate-service-recovery-design.md` (SHA-256 `790e6c3574de7c13583c8f2231192bf67ab205c4ec0643d61af2a22339347710`, 사용자 승인 2026-12-24 "둘다 승인"). 아래에서 "설계"는 이 문서다.

**난이도와 위험:** Planned. A는 낮음~중간, B는 중간이다.

**기준:** 브랜치 `feat/windows-install-support`, HEAD `12804078a823ef81786d7fa3f65e1da9bc65d43b`

## Global Constraints

- `prebuilds/index.json`, `service.json`, `launcher.args`의 형식을 바꾸지 않는다. 새 공개 CLI, npm script, 실패 reason 값을 만들지 않는다.
- macOS와 Linux의 서비스 명령과 순서, `removePlatform`의 동작을 바꾸지 않는다.
- 이름으로 프로세스를 찾거나 종료하지 않는다. `launcher.args`의 경로는 실행이나 삭제에 쓰지 않는다.
- 필수 tuple: `darwin-arm64`, `darwin-x64`, `linux-arm64-gnu`, `linux-x64-gnu`, `win32-x64`
- digest의 입력 순서, 구분자, SHA-256, 기록 필드 이름을 바꾸지 않는다.
- 변경하지 않는 파일: `native/**`, `scripts/build-native.mjs`, `.github/workflows/native-prebuilds.yml`, `.github/scripts/release-plan.mjs`, `lib/release/artifact.mjs`
- **T4에서 push한 뒤에는 digest 입력 8개를 고치지 않는다:** `native/binding.c`, `native/binding_win.c`, `native/launcher_win.c`, `native/sandbox_linux.c`, `native/binding.gyp`, `scripts/build-native.mjs`, `scripts/native-input-digest.mjs`, `package-lock.json`의 `node-gyp` 항목. 고치면 T4부터 다시 한다.
- 동작 변경은 모두 실패하는 테스트를 먼저 쓴다.
- 테스트가 이 Mac의 실제 `~/.arc`나 launchd에 닿으면 안 된다. 관리자 명령도 쓰지 않는다. 이 문서의 `<env>`는 다음을 뜻한다.
  `env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u http_proxy -u https_proxy -u all_proxy ARC_MCP_SYSTEM=off`
- Git 상태는 Orchestrator만 바꾼다. 승인된 외부 작업은 이 브랜치의 push와 `native-prebuilds.yml` 실행·재실행뿐이다. merge, label, 배포는 승인되지 않았다.
- `<scratch>`는 Orchestrator가 brief에 적는 저장소 밖 임시 폴더다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | T1, T2 | none | — |
| B2 | T3 | T1, T2 | 두 task가 바꾼 파일의 해시를 한 번에 기록한다 |
| B3 | T4 | T3 | CI가 빌드할 `sourceCommit`이 T3 커밋이다 |
| B4 | T5 | T4 | T4가 받은 artifact를 커밋한다 |
| B5 | T6 | T5 | 커밋된 새 prebuild를 CI에서 확인한다 |

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `node scripts/update-manifest.mjs --check` | T3 |

- **T5:** `prebuilds/`가 바뀌므로 T5도 `MANIFEST.sha256`을 다시 만든다(in-task).
- **T3 전의 예상 실패:** `copyServer`는 패키지 파일을 MANIFEST 해시와 대조한다(`lib/management/mcp.mjs:240-243`). 그래서 저장소를 패키지로 쓰는 테스트는 `server_copy_failed`나 `Missing entry or hash mismatch`로 실패할 수 있다. 원인이 이것뿐이면 `deferred`로 보고하고 T3에서 다시 실행한다.

## Review Focus

- `package-lock.json`이 JSON이 아님: 파일 이름과 원인을 보여 주고 멈춘다(T1).
- `index.json`은 읽히지만 `artifacts`가 객체가 아니거나 기록이 `null`: 성공으로 보지 않는다(T1).
- Windows에서 MCP를 설치한 적 없이 전체 제거: `stop`이 새로 호출돼도 성공한다(T2).
- `service.json`이 손상된 채 끄기를 두 번 실행: 두 번 모두 성공한다(T2).
- `launcher.args`에 BOM, 줄바꿈, 추가 인자가 있음: 그 Job 이름을 쓰지 않는다(T2).

---

### Task 1 (T1): digest 규칙, prebuild 검사, 배포 workflow

**기준:** C1, C1a, C1b

**Files:**
- Create: `scripts/check-prebuilds.mjs`, `tests/node/check-prebuilds.test.mjs`
- Modify: `scripts/native-input-digest.mjs`, `.github/workflows/npm-publish.yml`, `package.json`(`files`에 한 줄, 설계에 없던 추가)
- Test: `tests/node/native-input-digest.test.mjs`, `tests/node/npm-publish-workflow.test.mjs`, `tests/node/package.test.mjs`

**Parallel:**
- Batch: B1
- After: none
- Paths: `scripts/native-input-digest.mjs`, `scripts/check-prebuilds.mjs`, `.github/workflows/npm-publish.yml`, `package.json`, `tests/node/native-input-digest.test.mjs`, `tests/node/check-prebuilds.test.mjs`, `tests/node/npm-publish-workflow.test.mjs`, `tests/node/package.test.mjs`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: none

**Interfaces:**
- Consumes: 없음
- Produces
  - `nativeInputDigest(root: string): string`. 서명은 그대로다. 입력을 읽지 못하면 `Cannot read <입력 이름>: <원인>` 오류를 던진다.
  - `node scripts/check-prebuilds.mjs [--root <폴더>]`. 종료 코드는 0 또는 1이다.

**`package.json`을 바꾸는 이유:**
- `package.test.mjs:24`는 실제로 pack된 `scripts/` 파일이 `rootScripts`와 정확히 같은지 비교한다. 설계대로 `rootScripts`에 새 스크립트를 넣으려면 `files`에도 있어야 한다.
- `scripts/` 파일은 MANIFEST에 기록된다. 기록된 파일이 패키지에 없으면 `verifyPayload`가 `Manifest entry is missing`으로 실패한다(`lib/installer/manifest.mjs:61`).
- 패키지에서 빼려면 설계가 다루지 않은 `SOURCE_ONLY_FILES`(`manifest.mjs:15-20`)를 바꿔야 한다. 같은 성격의 `native-input-digest.mjs`와 `build-native.mjs`는 이미 패키지에 들어 있다.

**관련 테스트와 고정값을 잡는 소비자:**

| 파일 | 이유 |
|---|---|
| `tests/node/native-input-digest.test.mjs` | digest 함수를 직접 검사한다 |
| `tests/node/check-prebuilds.test.mjs` | 새 스크립트를 검사한다 |
| `tests/node/npm-publish-workflow.test.mjs` | 단계 순서를 읽는다. `:185`가 `publish`의 뒤쪽 단계 수를 5로 고정한다 |
| `tests/node/package.test.mjs` | `:23`이 패키지에 들어갈 스크립트 목록을 고정한다 |
| `tests/node/release-plan.test.mjs` | `npm-publish.yml`을 언급한다 |
| `tests/node/release-artifact.test.mjs`, `tests/node/manifest.test.mjs` | `files`와 payload를 읽는다. T3에서 실행한다 |
| `prebuilds/index.json` | 이전 규칙의 digest를 담고 있다. T5에서 바꾼다 |

- [x] **Step 1: digest 테스트를 쓴다** (`native-input-digest.test.mjs`)

기존 테스트 3개는 단언을 바꾸지 않는다. 두 번째 테스트의 이름만 `the node-gyp version or integrity changes the native input digest`로 바꾸고 다음을 추가한다.

```js
test('other packages do not change the native input digest', t => {
  const root = fixture(t);
  const before = nativeInputDigest(root);
  editLock(root, lock => {
    lock.packages['node_modules/esbuild'].version = '999.0.0';
    lock.packages['node_modules/arc-unrelated'] = {version: '1.0.0'};
    lock.packages[''].devDependencies.esbuild = '999.0.0';
  });
  assert.equal(nativeInputDigest(root), before);
});

test('a lock without node-gyp or with broken JSON names package-lock.json', t => {
  const root = fixture(t);
  editLock(root, lock => { delete lock.packages['node_modules/node-gyp']; });
  assert.throws(() => nativeInputDigest(root), /package-lock\.json: .*node_modules\/node-gyp/);
  fs.writeFileSync(path.join(root, 'package-lock.json'), '{broken');
  assert.throws(() => nativeInputDigest(root), /Cannot read package-lock\.json: /);
});
```

- [x] **Step 2: 실패를 확인한다**
  - Run: `<env> node --test tests/node/native-input-digest.test.mjs`
  - Expected: 새 테스트 2개만 FAIL. 첫 번째는 digest가 달라지고, 두 번째는 예외가 없다(`Missing expected exception`).

- [x] **Step 3: digest 규칙을 바꾼다** (`scripts/native-input-digest.mjs`의 `content`만 교체)

```js
function content(root, name) {
  try {
    const bytes = fs.readFileSync(path.join(root, name));
    if (name !== 'package-lock.json') return bytes;
    // Only node-gyp takes part in the build, so other lock changes must not mark the committed prebuilds stale.
    const entry = JSON.parse(bytes).packages?.['node_modules/node-gyp'];
    if (!entry) throw new Error('the node_modules/node-gyp entry is missing');
    return JSON.stringify(entry);
  } catch (error) {
    throw new Error(`Cannot read ${name}: ${error.message}`, {cause: error});
  }
}
```

- [x] **Step 4: 통과를 확인한다**
  - Run: Step 2와 같다.
  - Expected: 5개 PASS

- [x] **Step 5: 검사 스크립트의 테스트를 쓴다** (`check-prebuilds.test.mjs`)

**fixture:** 임시 폴더에 digest 입력 7개를 짧은 임의 내용으로 만든다. `package-lock.json`에는 `version`, `packages['']`, `packages['node_modules/node-gyp']`, 다른 패키지 하나를 넣는다. `prebuilds/index.json`에는 필수 tuple 5개를 `{nativeInputDigest: nativeInputDigest(root)}`로 기록한다. 스크립트는 `spawnSync(process.execPath, [script, '--root', root], {encoding: 'utf8'})`로 실행한다. 정리는 `removeTree`를 쓴다.

| 테스트 이름 | 준비 | 단언 |
|---|---|---|
| `matching prebuilds pass` | 그대로 | 종료 0, stdout `Prebuilds match the native inputs (5 tuples)\n`, stderr 빈 값 |
| `an ARC version bump alone passes` | lock의 `version`과 `packages[''].version`을 변경 | 종료 0 |
| `one stale record is named` | `win32-x64`의 digest를 변경 | 종료 1, stderr에 `Stale prebuilds: win32-x64\n`, stdout 빈 값 |
| `a node-gyp change makes every tuple stale` | `node-gyp`의 `version`을 변경 | 종료 1, `Stale prebuilds: darwin-arm64, darwin-x64, linux-arm64-gnu, linux-x64-gnu, win32-x64\n` |
| `a record without a digest is stale` | `linux-x64-gnu`를 `{}`, `darwin-x64`를 `null`로 변경 | 종료 1, `Stale prebuilds: darwin-x64, linux-x64-gnu\n` |
| `an extra record is compared too` | 틀린 digest로 `freebsd-x64` 추가 | 종료 1, `Stale prebuilds: freebsd-x64\n` |
| `missing and stale records are both reported` | `darwin-arm64` 삭제, `win32-x64` 변경 | 종료 1, `Stale prebuilds: win32-x64\n`과 `Missing prebuild records: darwin-arm64\n` |
| `unreadable inputs name the file and the cause` | 각각 따로: index 없음, index가 `{broken`, `artifacts`가 `[]`, `native/binding.c` 없음, `node-gyp` 항목 없음 | 모두 종료 1. 앞의 셋은 `Cannot read prebuilds/index.json: `, 나머지는 `Cannot read native/binding.c: `와 `Cannot read package-lock.json: `을 포함 |

오래됨과 누락 사례는 stderr에 다음 안내가 한 번 있는지도 확인한다. 읽기 실패 사례에는 안내가 없어야 한다.

```text
Rebuild all 5 tuples with the "Native installer prebuilds" workflow and commit them together.
```

저장소의 실제 `prebuilds/`가 최신인지는 테스트로 고정하지 않는다. 고정하면 재빌드하려는 PR까지 막는다(D4).

- [x] **Step 6: 실패를 확인한다**
  - Run: `<env> node --test tests/node/check-prebuilds.test.mjs`
  - Expected: 모두 FAIL(스크립트가 없어 `Cannot find module`)

- [x] **Step 7: `scripts/check-prebuilds.mjs`를 구현한다**
  - Node 내장 모듈과 `nativeInputDigest`만 import하고 파일을 쓰지 않는다.
  - 인자는 `node:util`의 `parseArgs`로 `root` 문자열 하나만 받는다. 모르는 인자는 stderr에 원인을 쓰고 종료 1이다.
  - `artifacts`가 배열이 아닌 객체인지 확인한다. 아니면 `Cannot read prebuilds/index.json: artifacts is not an object`다.
  - 오래된 목록은 모든 기록 중 `record?.nativeInputDigest`가 기대값과 다른 이름을 정렬한 것이다. 누락 목록은 필수 tuple 중 키가 없는 것이다. 구분자는 `, `다.
  - 성공 문구의 숫자는 비교한 기록 수다.

- [x] **Step 8: 통과를 확인한다**
  - Run: Step 6과 같다.
  - Expected: 모두 PASS

- [x] **Step 9: workflow와 패키지 테스트를 쓴다**

`npm-publish-workflow.test.mjs`에 추가한다.

```js
test('committed prebuilds are checked before the version bump and before packing', () => {
  const gate = "if: steps.published.outputs.published == 'false'";
  for (const [name, next, condition] of [
    ['rehearse', 'Rehearse version bump', []],
    ['release', 'Bump version', []],
    ['publish', 'Pack release', [gate]],
  ]) {
    const steps = job(name).split(/^      - /m).slice(1);
    const index = steps.findIndex(step => step.startsWith('name: Check committed prebuilds\n'));
    assert.ok(index > 0, name);
    assert.deepEqual(steps[index].trim().split('\n').map(line => line.trim()),
      ['name: Check committed prebuilds', ...condition, 'run: node scripts/check-prebuilds.mjs'], name);
    assert.ok(steps[index - 1].startsWith('name: Check source manifest\n'), name);
    assert.ok(steps[index + 1].startsWith(`name: ${next}\n`), name);
  }
  assert.equal((workflow.match(/check-prebuilds\.mjs/g) ?? []).length, 3);
});
```

- `:185`의 `later.length` 기대값을 5에서 6으로 바꾼다. `published` 뒤에 단계가 하나 늘기 때문이다. 모든 뒤쪽 단계에 같은 조건이 있는지 보는 `:186`은 그대로 둔다.
- `package.test.mjs:23`의 `rootScripts`에서 `'check-installer-parity.mjs'` 뒤에 `'check-prebuilds.mjs'`를 추가한다.

- [x] **Step 10: 실패를 확인한다**
  - Run: `<env> node --test tests/node/npm-publish-workflow.test.mjs tests/node/package.test.mjs`
  - Expected: 3개 FAIL. 새 workflow 테스트, `publication skips all later steps…`(5와 6), `npm pack preserves all root scripts…`(목록 불일치)

- [x] **Step 11: workflow와 `package.json`을 고친다**

`rehearse`와 `release`의 `Check source manifest` 바로 뒤에 넣는다.

```yaml
      - name: Check committed prebuilds
        run: node scripts/check-prebuilds.mjs
```

`publish`의 `Check source manifest` 바로 뒤에 넣는다.

```yaml
      - name: Check committed prebuilds
        if: steps.published.outputs.published == 'false'
        run: node scripts/check-prebuilds.mjs
```

`package.json`의 `files`에서 `"scripts/check-installer-parity.mjs",` 뒤에 `"scripts/check-prebuilds.mjs",`를 넣는다.

- [x] **Step 12: 전체 관련 테스트와 중간 상태를 확인한다**
  - Run: `<env> node --test tests/node/native-input-digest.test.mjs tests/node/check-prebuilds.test.mjs tests/node/npm-publish-workflow.test.mjs tests/node/package.test.mjs tests/node/release-plan.test.mjs tests/node/native-loader.test.mjs`
  - Expected: PASS. `native-loader`는 기록끼리만 비교하므로 통과한다.
  - Run: `node scripts/check-prebuilds.mjs`
  - Expected: **종료 1**과 `Stale prebuilds: darwin-arm64, darwin-x64, linux-arm64-gnu, linux-x64-gnu, win32-x64`. digest 규칙이 바뀌었으므로 T5 전까지 정상이다.

- [x] **Step 13: Commit** (Orchestrator, 수락 후)
  - 메시지: `feat(release): 오래된 네이티브 바이너리가 있으면 배포를 멈추게 수정`

**완료 기준:**
- C1, C1a, C1b의 테스트가 통과한다. C1의 실제 `dry-run`은 `master`에서만 실행할 수 있어 병합 전에는 확인하지 못한다.
- digest의 입력 순서와 구분자 코드에 diff가 없다.

**수락 전 필수 검사:** 새 Tester가 Step 12의 두 명령을 실행하고, `node scripts/related-tests.mjs <변경 파일>`로 고정값 소비자를 다시 찾는다.

---

### Task 2 (T2): Windows 서비스 복구, 호출부, 기존 spec

**기준:** C2, C2a, C3, C4

**Files:**
- Modify: `lib/installer/mcp-service.mjs`, `lib/management/mcp.mjs`, `docs/superpowers/specs/2026-12-22-windows-install-support-design.md`
- Test: `tests/node/mcp-service.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`

**Parallel:**
- Batch: B1
- After: none
- Paths: `lib/installer/mcp-service.mjs`, `lib/management/mcp.mjs`, `tests/node/mcp-service.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, `docs/superpowers/specs/2026-12-22-windows-install-support-design.md`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: none

**Interfaces:**
- Consumes: 없음
- Produces: 공개 서명 변경 없음. `createServiceManager(...)`의 메서드와 반환 형식, `createMcpStep(...)`의 메서드가 그대로다.

**관련 테스트와 고정값을 잡는 소비자:**

| 파일 | 이유 | 실행 |
|---|---|---|
| `tests/node/mcp-service.test.mjs` | 서비스 관리자를 직접 검사한다. launchd와 systemd 명령도 고정한다 | T2 |
| `tests/node/mcp-lifecycle.test.mjs` | 호출 순서를 검사한다. 저장소를 패키지로 쓰는 사례는 MANIFEST가 필요하다 | 새 사례는 저장소, 전체는 복사본과 T3 |
| `tests/node/mcp-management.test.mjs` | `lib/management`를 쓰고 `:129`에서 저장소 payload를 검증한다 | 복사본과 T3 |
| `tests/node/installed-layout-golden.test.mjs`, `tests/node/plan.test.mjs` | `pinned-outputs.json`이 `lib/installer/`를 원본으로 등록했다. golden 값은 바뀌지 않아야 한다 | T3 |
| `tests/node/windows-e2e.test.mjs` | 실제 Windows에서 켜기, 끄기, 제거를 실행한다. 변경 없음 | T4, T6의 CI |

기존 spec을 읽는 테스트는 검색에서 나오지 않았다.

- [x] **Step 1: `mcp-service.test.mjs`의 도구를 준비한다**
  - `windows()`에 `opened` 배열을 추가한다. `jobOpen(name)`의 첫 줄에서 `opened.push(name)`을 실행하고 반환 객체에 넣는다.
  - `symlinkSync`가 import되어 있지 않으면 추가한다.
  - 다음 상수를 추가한다.

```js
const SERVICE_DAMAGE = [
  ['missing', w => rmSync(w.serviceFile)],
  ['corrupt', w => writeFileSync(w.serviceFile, '{broken')],
];
```

- [x] **Step 2: 기존 테스트의 기대값을 바꾼다**

| 위치 | 바꿀 내용 | 이유 |
|---|---|---|
| `:574` | 첫 `write` 뒤 `assert.equal(w.elapsed(), 0)` 추가 | 런처가 없는 첫 설치는 기다리지 않는다 |
| `:597-600` | `Local\\other`로 바꾼 뒤의 `write`에서 `serviceJson().jobName === config.jobName`을 기대 | 새 이름이 아니라 `launcher.args`의 이름을 되살린다 |
| `:603-610` | 먼저 `write`를 성공시키고 `calls`를 비운 뒤 런처를 변조한다. 기대값은 `launcher_unavailable`, 파일 내용 `tampered`, `calls` 빈 값 그대로 | 두 파일이 모두 없으면 이제 런처를 지우고 다시 복사한다. 실행 중인 런처를 덮어쓰지 않는 규칙은 유효한 `service.json`에서 확인한다 |
| 같은 테스트 | 새 `windows(t)`에서 두 파일 없이 변조된 런처만 두고 `write`하면 `{ok: true}`이고 내용이 `launcher-v1` | 위 규칙의 반대쪽 |
| `:747-761` | 표에 기대 결과를 추가한다. `3`은 `{ok: true}`, `Infinity`는 `failed(w, 'unload_timeout')`. 대기 시간과 `['query', 'delete']`는 유지 | O1, C2a. Run 값은 지우지만 성공으로 보고하지 않는다 |
| 같은 테스트, `Infinity` | `serviceFile`과 `argsFile`이 남아 있고, `w.jobs.clear()` 뒤 다시 `stop`하면 `{ok: true}` | 다시 시도할 수 있다 |

`:772-801`의 세 테스트는 단언을 바꾸지 않는다. 첫 테스트는 이제 `launcher.args`의 Job이 없는데 런처가 남은 경우(D6)를 확인한다.

- [x] **Step 3: 복구 테스트를 추가한다** (`mcp-service.test.mjs`)

```js
for (const [name, damage] of SERVICE_DAMAGE) {
  test(`windows stop ends the server named by launcher.args: service.json ${name}`, async t => {
    const w = windows(t);
    await w.manager.write(w.inputs);
    await w.manager.start();
    damage(w);
    w.events.length = w.calls.length = 0;
    assert.deepEqual(await w.manager.stop(), { ok: true });
    assert.deepEqual(w.events, ['terminate']);
    assert.equal(w.jobs.size, 0);
    assert.deepEqual(w.calls.map(call => call[1]), ['query', 'delete']);
    assert.deepEqual(readdirSync(w.serviceDir).filter(file => file.endsWith('.exe')), []);
    assert.deepEqual(await w.manager.stop(), { ok: true });
  });

  test(`windows write keeps the Job name in launcher.args: service.json ${name}`, async t => {
    const w = windows(t);
    await w.manager.write(w.inputs);
    const { jobName } = w.serviceJson();
    await w.manager.start();
    damage(w);
    assert.deepEqual(await w.manager.write(w.inputs), { ok: true });
    assert.equal(w.serviceJson().jobName, jobName);
    assert.deepEqual(await w.manager.restart(), { ok: true });
    assert.deepEqual(w.events, ['spawn', 'terminate', 'spawn']);
  });

  test(`windows write and stop rely on the launchers when both files are unusable: ${name}`, async t => {
    const w = windows(t);
    await w.manager.write(w.inputs);
    const { jobName } = w.serviceJson();
    damage(w);
    writeFileSync(w.argsFile, 'broken');
    // Stands in for the locked exe of a running launcher.
    const stuck = path.join(w.serviceDir, 'arc-launcher-000000000000.exe');
    mkdirSync(stuck);
    w.calls.length = w.opened.length = 0;
    assert.deepEqual(await w.manager.write(w.inputs), failed(w, 'command_failed'));
    assert.equal(w.elapsed(), 5000);
    assert.deepEqual(w.calls, []);
    assert.equal(existsSync(path.join(w.serviceDir, w.launcherName('launcher-v1'))), false);
    assert.equal(existsSync(w.serviceFile), name === 'corrupt');
    assert.equal(readFileSync(w.argsFile, 'utf8'), 'broken');
    assert.deepEqual(await w.manager.stop(), failed(w, 'command_failed'));
    assert.deepEqual(w.calls.map(call => call[1]), ['query', 'delete']);
    assert.deepEqual(w.opened, []);
    rmSync(stuck, { recursive: true });
    assert.deepEqual(await w.manager.stop(), { ok: true });
    assert.deepEqual(await w.manager.write(w.inputs), { ok: true });
    assert.match(w.serviceJson().jobName, /^Local\\arc-job-mcp-[0-9a-f]{16}$/);
    assert.notEqual(w.serviceJson().jobName, jobName);
  });
}

test('windows stop reports the registry failure, then unload_timeout, then a remaining launcher', async t => {
  for (const [deleteCode, reason] of [[1, 'registry_remove_failed'], [0, 'unload_timeout']]) {
    const w = windows(t, { lingering: Infinity, reg: args => args[0] === 'delete' ? deleteCode : 0 });
    await w.manager.write(w.inputs);
    await w.manager.start();
    writeFileSync(w.serviceFile, '{broken');
    mkdirSync(path.join(w.serviceDir, 'arc-launcher-000000000000.exe'));
    assert.equal((await w.manager.stop()).reason, reason);
    assert.equal(w.elapsed(), 5000, 'the launchers are not probed after an earlier failure');
    assert.equal(existsSync(path.join(w.serviceDir, w.launcherName('launcher-v1'))), true);
  }
});
```

- [x] **Step 4: `launcher.args` 검증 테스트를 추가한다**

```js
const utf16 = edit => (text, w) => Buffer.from(edit(text, w), 'utf16le');
// Lengthens nodePath until the whole text has this many UTF-16 units.
const resized = length => utf16((text, w) => text.replace(`"${w.inputs.nodePath}"`,
  () => `"${w.inputs.nodePath}${'a'.repeat(length - text.length)}"`));

for (const [name, bytes, used = false] of [
  ['unchanged', utf16(text => text), true],
  ['65,532 bytes', resized(32766), true],
  ['65,534 bytes', resized(32767)],
  ['empty', () => Buffer.alloc(0)],
  ['an odd length', text => Buffer.concat([Buffer.from(text, 'utf16le'), Buffer.alloc(1)])],
  ['UTF-8', text => Buffer.from(text)],
  ['a BOM', utf16(text => '\uFEFF' + text)],
  ['a trailing line break', utf16(text => text + '\r\n')],
  ['an extra argument', utf16(text => text + ' "x"')],
  ['no --no-window', utf16(text => text.replace(' --no-window', ''))],
  ['another Job prefix', utf16(text => text.replace('arc-job-mcp-', 'other-job-'))],
  ['an uppercase Job name', utf16(text => text.replace(/mcp-[0-9a-f]{16}/, 'mcp-' + 'A'.repeat(16)))],
  ['a relative nodePath', utf16((text, w) => text.replace(w.inputs.nodePath, 'node'))],
  ['a relative supervisor', utf16((text, w) =>
    text.replace(path.join(path.dirname(w.inputs.entry), 'supervisor.mjs'), 'supervisor.mjs'))],
  ['another service file', utf16((text, w) => text.replace(w.serviceFile, w.serviceFile + '.old'))],
]) {
  test(`windows launcher.args with ${name} is ${used ? 'used' : 'ignored'}`, async t => {
    const w = windows(t);
    await w.manager.write(w.inputs);
    const { jobName } = w.serviceJson();
    rmSync(w.serviceFile);
    writeFileSync(w.argsFile, bytes(readFileSync(w.argsFile, 'utf16le'), w));
    w.opened.length = 0;
    assert.deepEqual(await w.manager.stop(), { ok: true });
    assert.deepEqual([...new Set(w.opened)], used ? [jobName] : []);
  });
}
```

`windows launcher.args that is a link or a folder is ignored`도 추가한다. 정상 파일을 `launcher.args.real`로 옮긴 뒤 파일 symlink를 만든 경우와, `launcher.args`가 폴더인 경우에 `stop`이 `{ok: true}`이고 `opened`가 빈 값인지 확인한다.

- [x] **Step 5: 실제 Windows 테스트를 바꾼다** (`:902-920`)

`:902`의 주석부터 `:919`까지를 다음 순서로 교체하고 마지막 `remove` 단언은 유지한다. 테스트 이름 끝에 ` and recovers from damaged service files`를 붙인다.

1. `service.json`과 `launcher.args`의 원본 바이트, `running`(런처 경로), `jobName`을 저장한다.
2. `try` 안에서 두 파일을 손상시킨다(`'{broken'`, `'broken'`).
   - `stop()`과 `write({ nodePath: process.execPath })`가 모두 `{ ok: false, reason: 'command_failed', command: [], exitCode: null, path: serviceFile }`이다.
   - `running`이 남아 있고, Run 값은 없고, `service.json`은 `{broken` 그대로다.
3. `finally`에서 두 파일을 모두 원본으로 되돌린다. 단언이 실패해도 정리 단계가 서버를 끝낼 수 있어야 한다.
4. `service.json`만 손상시킨다. `write`가 성공하고 `jobName`이 같다. `restart()`가 `{ ok: true }`이고 `started(5)`가 끝난다.
5. `service.json`을 삭제한다. `stop()`이 `{ ok: true }`이고, `jobOpen(jobName)`이 `ENOENT`를 던지고, `running`과 Run 값이 없다.
6. 두 파일을 모두 손상시킨다. `stop()`과 `write`가 성공하고 새 `jobName`이 이전과 다르다.

- [x] **Step 6: 실패를 확인한다**
  - Run: `<env> node --test tests/node/mcp-service.test.mjs`
  - Expected: 다음만 FAIL이다. 실제 Windows 테스트는 macOS에서 skip된다.
    - `windows write copies the launcher…`(이름이 새로 만들어짐), `windows write refuses other bytes…`(두 파일이 없는 사례가 `launcher_unavailable`)
    - `windows stop waits for the Job name…: Infinity`(`{ok: true}`가 반환됨)
    - Step 3의 7개, Step 4의 `unchanged`와 `65,532 bytes`
  - 거부 사례는 지금도 통과한다. 현재 코드가 `launcher.args`를 읽지 않기 때문이며, 구현 뒤에 잘못 받아들이는 것을 막는 테스트다.

- [x] **Step 7: `lib/installer/mcp-service.mjs`를 구현한다**

상수 `launcherArgsLimit = 65532`를 추가하고, `createWindowsServiceManager` 안의 `readService` 뒤에 넣는다.

```js
// The Job name in launcher.args, or null unless the whole file is exactly what write() records.
function launcherArgsJobName() {
  try {
    const stat = lstatSync(argsFile);
    if (!stat.isFile() || stat.size === 0 || stat.size % 2 || stat.size > launcherArgsLimit) return null;
    const [, jobName, nodePath, supervisor, serviceFile] =
      /^--job (\S+) --no-window -- "([^"\0\r\n]+)" "([^"\0\r\n]+)" "([^"\0\r\n]+)"$/.exec(readFileSync(argsFile, 'utf16le')) ?? [];
    return jobNamePattern.test(jobName) && path.isAbsolute(nodePath) && path.isAbsolute(supervisor) &&
      serviceFile === unitPath ? jobName : null;
  } catch {
    return null;
  }
}
```

**`write`:** 폴더를 만든 뒤, 런처를 복사하기 전에 Job 이름을 정한다. `service` 객체는 이 `jobName`을 쓴다.

```js
let jobName = readService()?.jobName ?? launcherArgsJobName();
if (!jobName) {
  // Without the Job name, a launcher that cannot be deleted may be a running server that a new name would lose.
  try {
    if ((await deleteFiles(launcherFiles())).length) return failure('command_failed');
  } catch {
    return failure('command_failed');
  }
  jobName = createJobName();
}
```

**`stop`:** 레지스트리 처리 코드는 그대로 두고 앞뒤만 바꾼다.

```js
const recorded = readService()?.jobName;
const jobName = recorded ?? launcherArgsJobName();
let ended = true;
if (jobName) {
  terminate(jobName);
  // The Run value is deleted even when the Job name outlasts the time limit.
  ended = await released(jobName);
}
// (기존 registry query/delete와 두 실패 반환)
if (!ended) return failure('unload_timeout');
// Without service.json, only launchers that can be deleted show that no server is left.
if (!recorded && (await deleteFiles(launcherFiles())).length) return failure('command_failed');
return ok;
```

`start`, `restart`, `remove`, `released`, `guarded`는 바꾸지 않는다.

- [x] **Step 8: 통과를 확인한다**
  - Run: Step 6과 같다.
  - Expected: PASS, 실제 Windows 테스트는 skip

- [x] **Step 9: 호출부 테스트를 추가한다** (`mcp-lifecycle.test.mjs`)

**준비:** `windowsService`에 `events`를 추가한다. `jobTerminate`는 `'terminate'`, `spawnDetached`는 `'spawn'`을 기록한다. `jobs`와 `events`를 반환한다. 새 테스트는 `createMcpStep({...w.options, packageRoot: miniPackage(t).root})`를 쓴다. 그래야 T3 전에도 MANIFEST와 무관하게 실행된다. 이름은 모두 `windows-run recovery:`로 시작한다. 손상은 `missing`(삭제)과 `corrupt`(`{broken`)로 반복한다.

| 테스트 이름(접두어 뒤) | 준비와 동작 | 단언 | 지금 실패하는 이유 |
|---|---|---|---|
| `Off ends the server (<손상>)` | `ensure`, `service.json` 손상, `events`와 `registryCalls` 비움, `disable` | `status: 'ok'`, `events`가 `['terminate']`, `jobs.size === 0`, `registryCalls`가 `['query', 'delete']`, `config().enabled === false` | Job을 끝내지 않는다 |
| `On replaces the server once under the same Job name (<손상>)` | `ensure`, Job 이름 저장, 손상, `events` 비움, `ensure(w.context, {restart: true})` | `status: 'ok'`, `events`가 `['terminate', 'spawn']`, `[...w.jobs]`가 `[이전 이름]` | 새 이름으로 시작해 이전 Job이 남는다 |
| `On restarts exactly once` | 첫 `ensure(w.context, {restart: true})`. 이어서 `disable`, `w.jobs.add(<Job 이름>)`, `events` 비움, `enable` | 첫 설치는 `['spawn']`, 켜기는 `['terminate', 'spawn']` | 첫 설치가 두 번 시작하고, 켜기는 남은 서버를 그대로 둔다 |
| `an unknown running launcher fails Off, On and removal (<손상>)` | `ensure`, 두 파일 손상, `arc-launcher-000000000000.exe` 폴더 생성, `events` 비움. 차례로 `disable`, `enable`, `removeAll` | 셋 다 `reason: 'command_failed'`, `events` 빈 값, `enabled`는 끄기 뒤 `false`, 켜기 뒤 `true`, `f.paths.root`가 남음 | 켜기가 새 이름으로 성공한다. `missing`에서는 끄기도 성공한다 |
| 같은 테스트의 뒷부분 | 폴더 삭제, `w.jobs.clear()`(로그아웃 대신), `enable`. 두 파일을 다시 손상시키고 `w.jobs.clear()`, `removeAll` | 둘 다 `status: 'ok'`, `f.paths.root`가 없음 | — |
| `removal without an installed service succeeds` | `registry: () => 1`, 설치하지 않고 `removeAll` | `status: 'ok'`, `registryCalls`가 `['query']` | `stop`을 호출하지 않아 `registryCalls`가 비어 있다 |

기존 `windows-run launchers that cannot be deleted become warning rows`(`:1334`)는 바꾸지 않는다. `restart`를 한 번만 실행해도 경고가 한 줄로 유지되는지 확인한다.

- [x] **Step 10: 실패를 확인한다**
  - Run: `<env> node --test --test-name-pattern='windows-run recovery' tests/node/mcp-lifecycle.test.mjs`
  - Expected: FAIL. Step 7을 이미 구현했으므로 남은 실패는 `Off ends the server (missing)`, `On restarts exactly once`, `an unknown running launcher… (missing)`, `removal without…`이다. 나머지는 통과할 수 있다.

- [x] **Step 11: `lib/management/mcp.mjs`를 구현한다**

`finishProvision`(`:493-496`):

```js
const windows = layout.kind === 'windows-run';
const hasUnit = fs.existsSync(layout.unitPath);
let result = await service.write({nodePath: config.nodePath});
// On Windows a start does nothing while an earlier server runs, so On always restarts, exactly once.
if (result.ok) result = windows || hasUnit && old?.enabled !== false ? await restartService() : await service.start();
if (result.ok && restart && !windows && (!hasUnit || old?.enabled === false)) result = await restartService();
```

`decommission`(`:566-567`):

```js
const shouldStop = layout.kind === 'windows-run' ||
  fs.existsSync(layout.unitPath) && (layout.kind !== 'systemd' || config?.enabled !== false ||
    await ownServer(config.port, readToken(context.userHome)));
```

`restartService()`가 경고를 모으므로 경고 처리 코드는 바꾸지 않는다. `removePlatform`도 바꾸지 않는다.

- [x] **Step 12: 통과를 확인한다**
  - Run: Step 10과 같다. Expected: PASS
  - 저장소를 패키지로 쓰는 기존 사례는 MANIFEST를 갱신한 복사본에서 확인한다. 저장소의 `MANIFEST.sha256`은 바꾸지 않는다.

```bash
copy="$(mktemp -d "<scratch>/arc-t2.XXXXXX")"
rsync -a --exclude .git --exclude node_modules ./ "$copy/"
mkdir "$copy/.git"                       # verifyPayload가 소스 트리로 인식하는 표시
ln -s "$PWD/node_modules" "$copy/node_modules"
node "$copy/scripts/update-manifest.mjs" --root "$copy"
(cd "$copy" && <env> node --test tests/node/mcp-lifecycle.test.mjs tests/node/mcp-management.test.mjs)
```

  - Expected: PASS. launchd와 systemd 사례의 기대값에 diff가 없어야 한다(C4).
  - 복사본 자체의 문제로 실패하면 원인을 보고하고, 해당 사례는 T3에서 확인한다.

- [x] **Step 13: 기존 spec을 고친다**

문안은 설계 5절을 글자 그대로 쓴다.

| 줄 | 수정 |
|---|---|
| 9 | `상태: v20.`을 `상태: v21.`로 바꾸고 줄 끝에 추가: ` v21: Windows 서비스 복구와 배포 전 prebuild 검사 반영. \`service.json\`이 없거나 손상됐을 때의 \`jobName\`, \`write\`, \`stop\`과 호출 순서(C7, J95), \`npm-publish.yml\` 설명(사용자 승인 "둘다 승인").` |
| 395 | `jobName` 설명을 설계 5절 첫 항목으로 교체 |
| 403 | `write` 칸 맨 앞에 설계의 문장 추가. 기존 내용 유지 |
| 406 | `stop` 칸 전체 교체 |
| 409 | 첫 문장만 교체. `write`와 `remove`의 비동기 설명과 해시 파일명 설명은 유지 |
| 891 | `prebuild 단계가 없다.`를 설계 문장으로 교체 |
| 1071 | J95의 결정 칸 교체, 제외 대안 끝에 `새 Job 이름으로 바로 시작: 이전 서버를 놓침` 추가 |

별도 개정 이력 표는 없다. J30, J90, J93은 바꾸지 않는다.

- [x] **Step 14: Commit** (Orchestrator, 수락 후)
  - 메시지: `fix(mcp): Windows에서 service.json이 손상돼도 실제 서버를 끄고 켜게 수정`

**완료 기준:**
- C2, C2a, C3, C4의 macOS에서 실행할 수 있는 테스트가 통과한다. 실제 Windows 증거는 T4의 CI에서 얻는다.
- launchd와 systemd 코드, `start`, `restart`, `remove`, `removePlatform`에 diff가 없다.
- spec의 수정 문안이 설계 5절과 같다.

**수락 전 필수 검사:** 새 Tester가 `mcp-service.test.mjs` 전체, Step 10의 명령, Step 12의 복사본 검사를 실행하고 spec 문안을 대조한다. T1이 아직 수락되지 않았으면 복사본 검사는 T1 파일을 읽으므로 `deferred-overlap`으로 두었다가 T1 수락 뒤 실행한다.

---

### Task 3 (T3): MANIFEST 갱신

**Files:**
- Modify: `MANIFEST.sha256`

**Parallel:**
- Batch: B2
- After: T1, T2
- Paths: `MANIFEST.sha256`
- Shared: `MANIFEST.sha256` (in-task, 통합 task)
- Serial reason: T1과 T2가 바꾼 파일의 최종 바이트를 기록해야 한다.

**Interfaces:**
- Consumes: T1과 T2의 커밋
- Produces: CI 빌드의 `sourceCommit`이 될 커밋

**관련 테스트:** T1과 T2에서 미룬 검사, MANIFEST나 저장소 payload를 읽는 테스트

- [x] **Step 1: 현재 MANIFEST가 오래됐는지 확인한다**
  - Run: `node scripts/update-manifest.mjs --check`
  - Expected: 종료 1, `Protected payload manifest is stale`
- [x] **Step 2: 다시 만든다**
  - Run: `node scripts/build.mjs && node scripts/update-manifest.mjs && node scripts/update-manifest.mjs --check`
  - Expected: `Updated manifest (N files)`에 이어 `Protected payload manifest verified (N files)`
  - `git diff MANIFEST.sha256`에는 `lib/installer/mcp-service.mjs`, `lib/management/mcp.mjs`, `package.json`, `scripts/check-prebuilds.mjs`(추가), `scripts/native-input-digest.mjs`의 다섯 줄만 있어야 한다. 다른 줄이 있으면 멈추고 보고한다.
- [x] **Step 3: 미룬 테스트를 실행한다**
  - Run: `<env> node --test tests/node/mcp-lifecycle.test.mjs tests/node/mcp-management.test.mjs tests/node/mcp-service.test.mjs tests/node/manifest.test.mjs tests/node/release-artifact.test.mjs tests/node/release-artifact-process.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/package.test.mjs tests/node/native-loader.test.mjs`
  - Expected: PASS
  - `node scripts/check-prebuilds.mjs`는 아직 **종료 1**이고 5종을 모두 표시한다. T5에서 해결된다.
- [x] **Step 4: Commit** (Orchestrator, 수락 후)
  - 메시지: `chore(manifest): 배포 검사와 MCP 서비스 복구를 반영해 MANIFEST 갱신`

**완료 기준:** MANIFEST가 최신이고 Step 3의 테스트가 통과한다. 검사 스크립트의 실패는 위의 예상과 같다.

**수락 전 필수 검사:** 새 Tester가 `--check`, Step 3의 테스트, `check-prebuilds`의 예상 실패를 확인한다.

---

### Task 4 (T4): push와 5종 CI 빌드 (Orchestrator)

**Files:** 없음. 저장소 파일을 바꾸지 않으므로 커밋도 없다.

**Parallel:**
- Batch: B3
- After: T3
- Paths: none
- Shared: none
- Serial reason: CI가 T3 커밋을 checkout해 빌드하고, 그 SHA가 기록의 `sourceCommit`이 된다.

**Interfaces:**
- Consumes: T3 커밋 SHA(`<source-sha>`)
- Produces: `<scratch>/native-artifacts/<tuple>/`의 artifact 5개, run ID, 검사 결과

- [ ] **Step 1: push한다**
  - 확인: `git status --porcelain --untracked-files=no`가 빈 값이고 HEAD가 T3 커밋이다.
  - Run: `git push origin feat/windows-install-support`
- [ ] **Step 2: workflow 결과를 확인한다**
  - Run: `gh run list --workflow native-prebuilds.yml --commit <source-sha> --json databaseId,headSha,event,status,conclusion`
  - PR 실행이 없으면 `gh workflow run native-prebuilds.yml --ref feat/windows-install-support`로 실행한다.
  - Expected: 모든 job이 success다. Windows job에 "committed win32-x64 prebuild is older" 경고가 나오는 것은 정상이다.
  - Windows job 로그에서 `mcp-service.test.mjs`의 실제 Windows 테스트가 skip되지 않고 통과했는지 확인한다(C2, C3).
  - 실패하면 멈추고 원인을 확인한다. 실행기 문제로 취소된 job만 같은 run에서 다시 실행한다.
- [ ] **Step 3: artifact를 받는다**
  - tuple마다 새 빈 폴더에 받는다: `gh run download <run-id> -n native-<tuple> -D <scratch>/native-artifacts/<tuple>`
- [ ] **Step 4: 기록을 검사한다**

다음 파일을 artifact와 다른 폴더인 `<scratch>/tools/verify-artifacts.mjs`에 만들고 실행한다.

```js
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [root, commit, artifacts] = process.argv.slice(2);
const {nativeInputDigest} = await import(pathToFileURL(path.join(root, 'scripts/native-input-digest.mjs')));
const expected = nativeInputDigest(root);
const tuples = ['darwin-arm64', 'darwin-x64', 'linux-arm64-gnu', 'linux-x64-gnu', 'win32-x64'];
for (const tuple of tuples) {
  const base = path.join(artifacts, tuple);
  const records = JSON.parse(fs.readFileSync(path.join(base, 'index.json'), 'utf8')).artifacts;
  assert.deepEqual(Object.keys(records), [tuple]);
  const record = records[tuple];
  assert.equal(record.tuple, tuple);
  assert.equal(record.sourceCommit, commit, tuple);
  assert.equal(record.sourceDirty, false, tuple);
  assert.equal(record.nativeInputDigest, expected, tuple);
  if (tuple.startsWith('linux-')) assert.ok(record.buildImage, tuple);
  for (const {file, sha256} of [{file: 'arc_safe_fs.node', sha256: record.sha256}, ...Object.values(record.executables ?? {})]) {
    const bytes = fs.readFileSync(path.join(base, tuple, file));
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), sha256, `${tuple}/${file}`);
  }
}
console.log('5 artifacts verified');
```

  - Run: `node <scratch>/tools/verify-artifacts.mjs "$PWD" <source-sha> <scratch>/native-artifacts`
  - Expected: `5 artifacts verified`. 하나라도 다르면 T5를 보류한다.

**완료 기준:** 5개 기록이 같은 `sourceCommit`과 현재 digest를 가지고, 모든 파일의 해시가 맞고, Windows 테스트가 통과했다.

**수락 전 필수 검사:** run ID, job별 결과, 실제 Windows 테스트 로그, Step 4의 출력을 기록한다.

**실패 처리:** Windows 테스트에서 B의 결함이 나오면 T5를 보류하고 보고한다. digest 입력을 고치지 않는 수정이라도 T5의 기록은 한 번의 run에서 나온 5종만 쓴다.

---

### Task 5 (T5): 새 prebuild 5종 커밋

**기준:** C1c

**Files:**
- Modify: `prebuilds/index.json`, `prebuilds/<tuple>/`의 바이너리와 실행 파일, `MANIFEST.sha256`

**Parallel:**
- Batch: B4
- After: T4
- Paths: `prebuilds/`, `MANIFEST.sha256`
- Shared: `MANIFEST.sha256` (in-task)
- Serial reason: T4가 검사한 artifact가 입력이다.

**Interfaces:**
- Consumes: `<scratch>/native-artifacts/<tuple>/index.json`과 `<scratch>/native-artifacts/<tuple>/<tuple>/`
- Produces: `node scripts/check-prebuilds.mjs`가 통과하는 저장소

**관련 테스트와 고정값을 잡는 소비자:**
- `tests/node/native-loader.test.mjs`: 5종의 기록, 해시, 실행 비트
- `tests/node/package.test.mjs:25`: 패키지에 든 `.node`의 해시
- `tests/node/safe-fs.test.mjs`, `tests/node/native-readdir.test.mjs`: 새 darwin 바이너리의 실제 동작
- `tests/node/manifest.test.mjs`, `tests/node/runtime-core.test.mjs`: 필수 파일과 `index.json`
- `MANIFEST.sha256`: 이 task에서 갱신

- [ ] **Step 1: 바꾸기 전 실패를 확인한다**
  - Run: `node scripts/check-prebuilds.mjs`
  - Expected: 종료 1, 5종이 모두 오래됨
- [ ] **Step 2: 복사하고 기록을 합친다**
  - 각 artifact의 `<tuple>/`에서 `provenance.json`을 뺀 파일을 `prebuilds/<tuple>/`에 덮어쓴다.
  - 두 `arc-sandbox`의 mode를 `0o755`로 설정한다. 다른 파일의 mode는 지금과 같게 둔다.
  - `prebuilds/index.json`은 기존 키 순서를 유지하고 5개 기록만 교체한다. 형식은 `JSON.stringify(index, null, 2) + '\n'`이다.
- [ ] **Step 3: MANIFEST를 갱신한다**
  - Run: `node scripts/update-manifest.mjs && node scripts/update-manifest.mjs --check`
  - Expected: `Protected payload manifest verified (N files)`. diff는 `prebuilds/` 줄만 있다.
- [ ] **Step 4: 통과를 확인한다**
  - Run: `node scripts/check-prebuilds.mjs`
  - Expected: `Prebuilds match the native inputs (5 tuples)`, 종료 0
  - Run: `<env> node --test tests/node/native-loader.test.mjs tests/node/package.test.mjs tests/node/safe-fs.test.mjs tests/node/native-readdir.test.mjs tests/node/manifest.test.mjs tests/node/runtime-core.test.mjs`
  - Expected: PASS
  - `git status --porcelain`의 추적 파일 변경은 `prebuilds/`와 `MANIFEST.sha256`뿐이고, `provenance.json`이 없다.
- [ ] **Step 5: Commit** (Orchestrator, 수락 후)
  - stage한 뒤 `git ls-files -s prebuilds/linux-x64-gnu/arc-sandbox prebuilds/linux-arm64-gnu/arc-sandbox`가 `100755`인지 확인한다.
  - 메시지: `feat(native): node-gyp만 비교하는 새 기준으로 네이티브 바이너리 5종 다시 빌드`

**완료 기준:** C1c. 5개 기록의 `sourceCommit`이 `<source-sha>`이고 digest 입력 파일에 diff가 없다.

**수락 전 필수 검사:** 새 Tester가 Step 4를 실행하고 `prebuilds/`의 파일을 T4 artifact와 대조한다. Orchestrator가 mode를 확인한다.

---

### Task 6 (T6): 커밋된 prebuild를 CI에서 확인 (Orchestrator)

**Files:** 없음. 커밋도 없다.

**Parallel:**
- Batch: B5
- After: T5
- Paths: none
- Shared: none
- Serial reason: 커밋된 새 바이너리를 checkout한 CI 결과가 필요하다.

**Interfaces:**
- Consumes: T5 커밋 SHA
- Produces: PR #121의 최종 CI 증거

- [ ] **Step 1:** T5 커밋을 push하고, T4 Step 2의 명령으로 T5 SHA의 `native-prebuilds.yml` run을 찾는다. 모든 job이 success여야 한다.
- [ ] **Step 2:** Windows job 로그에서 다음을 확인한다.
  - `win32-x64 prebuild: committed files kept (native inputs unchanged)`
  - `mcp-service.test.mjs`의 실제 Windows 테스트와 `windows-e2e.test.mjs`의 MCP 사례가 skip되지 않고 통과
- [ ] **Step 3:** T5 커밋에서 `node scripts/check-prebuilds.mjs`가 종료 0인지 다시 확인한다.

**완료 기준:** 커밋된 5종으로 CI가 통과한다. PR #121 병합 전에 끝나야 한다.

**수락 전 필수 검사:** run ID, SHA, 로그 확인 결과를 기록한다. 실패하면 완료 처리하지 않고 보고한다.

---

## 최종 검증

모든 task를 수락하고 커밋한 뒤, 새 final-mode Tester 하나가 검증된 HEAD에서 실행한다.

**전체 회귀:** 이 계획은 전체 회귀를 검사나 기준으로 정하지 않는다. final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 실행 여부를 묻고 답을 기록한다.

**합친 관련 테스트:**

| 테스트(`tests/node/`) | 출처 |
|---|---|
| `native-input-digest`, `check-prebuilds`, `npm-publish-workflow`, `release-plan` | T1 |
| `package`, `native-loader` | T1, T3, T5 |
| `mcp-service`, `mcp-lifecycle`, `mcp-management` | T2, T3 |
| `release-artifact`, `release-artifact-process`, `installed-layout-golden`, `plan` | T3 |
| `manifest` | T3, T5 |
| `safe-fs`, `native-readdir`, `runtime-core` | T5 |

`tests/node/run-suites.mjs`가 순차 실행으로 지정한 파일이 있으면 별도 명령에서 `--test-concurrency=1`로 실행한다.

**계약 테스트:** 위 목록의 `package`, `npm-publish-workflow`, `native-loader`, `manifest`, `installed-layout-golden`, `plan`과 `instruction-layout`, `rule-pins`, `runtime-ts-contract`, `runtime-versions`, `bridge-args-golden`, `npm-context`, `related-tests`, `parity-check`, `role-policy`

**검사 스크립트:**
- `node scripts/check-prebuilds.mjs`
- `node scripts/update-manifest.mjs --check`
- `node scripts/update-role-policy.mjs --check`
- `node tests/node/fixtures/rendering-baseline.mjs --diff`
- `node tests/node/fixtures/installed-layout.mjs --diff`
- `node tests/node/fixtures/rule-pins.mjs check`

**task 사이에 겹치는 파일:** `MANIFEST.sha256`(T3, T5). T3에서 이 파일을 읽은 테스트는 위의 합친 목록에서 다시 실행된다.

**잠정 trigger 판정과 대체 검사:**

| Trigger | 판정 | 대체 검사와 이유 |
|---|---|---|
| (1) 공유 모듈 | 해당 | `mcp-service.mjs`는 `management/mcp.mjs`와 테스트가, `native-input-digest.mjs`는 빌드와 검사 스크립트가 쓴다. 역방향 의존성을 따라 `lib/management/mcp.mjs`를 import하는 CLI, TUI, management 테스트를 실행한다 |
| (2) 외부 변경 통합 | 해당 없음 | merge, rebase, cherry-pick 계획이 없다. 생기면 다시 판정한다 |
| (3) 의존성, 빌드 설정 | 해당 | `package.json`의 `files`와 배포 workflow가 바뀐다. 버전이 바뀌는 의존성은 없다. 테스트 폴더별 대표 테스트 하나를 실행한다 |
| (4) 공개 인터페이스 | 해당 없음 | export 서명, CLI 옵션, 설정 키, 파일 이름을 제거하거나 바꾸지 않는다 |

**최종 동작 확인:**

| ID | 기준 | 표면과 도구 | 방법과 증거 | gate |
|---|---|---|---|---|
| F1 | C1, C1c | CLI, Node | 저장소에서 검사 스크립트 실행: 종료 0. 입력과 `prebuilds/index.json`을 임시 폴더에 복사해 lock의 ARC 버전만 바꾸면 종료 0, `node-gyp` 버전을 바꾸면 종료 1과 5종 표시. 출력 로그 보관 | 로컬 허용 |
| F2 | C2, C3 | Windows 서비스, GitHub Actions 로그 | T6 run의 실제 Windows 테스트 결과. 이 Mac에서는 실행할 수 없다 | 승인된 workflow |

배포 `dry-run`은 `master`에서만 실행할 수 있어 병합 전 확인 목록에 넣지 않는다.

**최종 리뷰:** 프로세스 종료와 상태 보고가 바뀌므로, final-mode Tester가 끝난 뒤 독립 Reviewer가 전체 변경을 한 번 검토한다. 중점은 다음과 같다.
- 거짓 성공이 남아 있는지
- `launcher.args` 검증을 우회할 수 있는지
- macOS와 Linux의 동작이 그대로인지
- 세 배포 경로가 모두 push, tag, publish 전에 막히는지

지적 사항은 Implementer가 고치고 Reviewer가 다시 확인한다. digest 입력을 고쳐야 하면 T4부터 다시 한다.
