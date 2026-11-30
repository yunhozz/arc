# test-suite-cleanup 구현 계획 (green-test-suites)

> 깊이: Bounded (Planned). 승인된 짧은 설계를 따른다.

**목표:** host에서 아래 명령이 모두 통과하게 한다.
- `npm test`
- `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests`
- `node scripts/check-installer-parity.mjs --complete`
- manifest, role-policy, runtime-assets의 `--check`

이를 위해 테스트를 현재 제품 동작과 문서에 맞추고, host 환경과 격리하고, 병렬 부하에 약한 파일만 직렬로 실행한다. 승인된 불필요 테스트와 도구는 삭제한다.

**승인된 설계:** test-suite-cleanup 짧은 설계 v1, SHA-256 `b3e9dca6d18332fbd1260d91c86cac326550e03d26d07093ee59b33fb02b2766` (사용자 승인 2026-11-30). 설계 전문은 canonical handoff 기록에 보존한다.

**Workspace:** `.claude/worktrees/green-test-suites` (managed worktree), branch `test/green-test-suites`, base `3aa3e518b13f5074d27e0614e59486360da7a54f` (= master). 사전 준비(`npm ci --offline`, `npm run build:native`)는 끝났다.

## 전체 제약
- 제품 동작은 바꾸지 않는다. 예외는 F1의 MANIFEST 제외(`scripts/update-manifest.mjs`) 하나다.
- 테스트 이름을 바꾸지 않는다.
  - rule-pins가 보호하는 `tests/test_harness_contract.py::PolicyContractTests::test_commit_checker_preserves_hold_and_reuse_contracts`는 이름도 바꾸지 않고 삭제하지도 않는다.
- 삭제 범위는 F7의 3개 테스트와 D1의 2개 파일뿐이다. 실패하는 단언을 이유 없이 지우지 않는다.
- 다음은 변경하지 않는다.
  - `tests/node/fixtures/rule-pins.json`
  - `tests/node/fixtures/installed-layout-golden.json`
  - `scripts/check-installer-parity.mjs`
  - runtime/role-policy 생성 자산
  - `lib/`, `shared/skill/`, 플랫폼 디렉터리
  - 문서(README, docs, `docs/superpowers`의 기록)
- 새로 쓰는 테스트 문자열이 `rule-pins.json`의 고정 문구와 같으면 안 된다.
- `package.json`은 `scripts.test`만 바꾼다. `files`는 그대로 둔다.
- `scripts/` 아래 파일이나 `package.json`을 바꾸면 `node scripts/update-manifest.mjs`로 재생성하고 `--check`로 확인한다.
- 샌드박스에서만 생기는 제약(upgrade-process EMFILE, role-bridge-run auth Incomplete)은 우회하지 않고 기록만 한다.
- 커밋 메시지는 한국어 Conventional Commits로 쓴다.
- 한 파일은 한 task만 수정한다. 기준은 아래 "파일 소유" 표다.

## 파일 소유 (task 사이 겹침 없음)
| 파일 | 변경 | 소유 task |
|---|---|---|
| `scripts/update-manifest.mjs` | 변경 | T1 |
| `MANIFEST.sha256` | 재생성 | T1 다음 T3 (순서 고정) |
| `tests/node/consumer.test.mjs` | 변경 | T2 |
| `tests/node/run-suites.mjs` | 생성 | T3 |
| `package.json` (`scripts.test`만) | 변경 | T3 |
| `tests/node/npm-upgrade-consumer.test.mjs` | 변경 | T4 |
| `tests/node/fixtures/isolated-path.mjs` | 생성 | T5 |
| `tests/node/fixtures/npm-sandbox.mjs` | 변경 | T5 |
| `tests/node/cli-pty.test.mjs` | 변경 | T5 |
| `tests/node/fixtures/temp-git-repo.mjs` | 생성 | T6 |
| `tests/node/runtime-installed-entry.test.mjs`, `tests/node/runtime-cli.test.mjs` | 변경 | T6 |
| `tests/node/transaction-readonly.test.mjs`, `tests/node/transaction.test.mjs` | 변경 (테스트 삭제, 인자 정리) | T7 |
| `tests/installer-parity.json` | 변경 | T7 |
| `tests/node/profile-render.test.mjs`, `tests/node/package-references.test.mjs` | 변경 | T8 |
| `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py` | 변경 | T9 |
| `tests/test_codex_models.py` | 변경 | T10 |
| `tests/test_token_usage.py`, `codex/tools/codex_token_usage.py` | 삭제 | T10 |

다음 파일은 변경하지 않는다. 설계의 파일 목록 밖이다(OC6, Q4, J9).
- `tests/node/tui-package-consumer.test.mjs`
- `runtime-claude`, `runtime-codex` 테스트
- `plan`, `transaction-drift`, `acquisition`, `upgrade-harness` 테스트

## 의존과 실행 순서
- T2와 T3는 T1이 수락되고 커밋된 뒤에 시작한다. 이렇게 해서 MANIFEST 쓰기가 한 줄로 이어진다.
- T4–T10은 서로 독립이다. T1–T3와도 파일이 겹치지 않는다.
- 진행 순서는 T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → T10 → TF로, 한 worktree에서 직렬로 한다(J14).
- task마다 다음 순서를 따른다: Implementer(TDD) → 새 Tester → Orchestrator 수락 → focused commit 1개.
- 모든 task가 수락되고 최종 Tester가 끝나면, 독립 Reviewer가 전체 변경을 한 번 검토한다(TF).

## 공통 실행 규칙
- **RED 근거**
  - 테스트만 고치는 항목: base에서 지금 실패하는 그 테스트가 RED다. Implementer는 수정하기 전에 대상 명령을 한 번 실행하고 실패 메시지를 기록한다.
  - F10 러너와 F5/F6 fixture: 대상 테스트의 현재 실패가 RED다.
- **실행 명령**
  - Node 파일 하나: `node --test tests/node/<file>.test.mjs`
  - Python 파일 하나: `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests -p '<file>.py' -v`
- **Tester 환경:** Tester는 bridge sandbox에서 실행할 수 있다. 환경 때문에 실패하면 증거와 함께 "환경 제약"으로 분류한다. 알려진 목록은 TF에 있다.

---

### T1: `scripts/deploy.sh`를 MANIFEST에서 제외 (F1)
- **목표:** 유지보수 전용 publish 스크립트를 보호 payload manifest에서 뺀다.
- **파일**
  - 변경 `scripts/update-manifest.mjs`
    - `mutable`(7행) 옆에 `const maintainerOnly=new Set(['scripts/deploy.sh']);`를 둔다.
    - `visit()`에서 `relative`가 이 집합에 정확히 일치하면 건너뛴다. 경로 전체로 비교하고, 파일 이름으로 비교하지 않는다(J4).
    - ENOENT/symlink 검사보다 앞에서 반환한다. 그래야 다른 동작이 바뀌지 않는다.
  - 재생성 `MANIFEST.sha256`: `node scripts/update-manifest.mjs`
- **선행:** 없음
- **수락 기준**
  - T1-C1: `node scripts/update-manifest.mjs --check`가 0으로 끝난다.
  - T1-C2: `grep -c 'scripts/deploy.sh' MANIFEST.sha256`의 결과가 0이다.
  - T1-C3: MANIFEST diff에는 deploy.sh 행 제거와 `scripts/update-manifest.mjs` 해시 변경만 있다.
  - T1-C4: consumer.test.mjs에서 "Manifest entry is missing: scripts/deploy.sh" 실패 8건이 사라진다. F2/F3 잔여 실패는 T2 몫으로 기록한다.
  - T1-C5 (OC2): 아래 고정 소비자 테스트가 통과한다. golden을 바꿔야 한다면 보류하고 근거와 함께 보고한다.
- **고정 소비자:**
  - `tests/node/manifest.test.mjs:11`
  - `tests/node/installed-layout-golden.test.mjs:52`와 `fixtures/installed-layout.mjs:37`
  - `tests/node/release-artifact.test.mjs`, `tests/node/release-artifact-process.test.mjs`
  - `tests/node/native-loader.test.mjs:63`
  - `tests/node/profile-render.test.mjs:45`
  - `fixtures/static-references.mjs:10`, `fixtures/npm-sandbox.mjs:37`
  - `tests/test_arc_policy.py:686` (`--check`)
  - `tests/node/package.test.mjs:23`
- **필수 검사**
  - `node scripts/update-manifest.mjs --check`
  - `node --test tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/release-artifact.test.mjs tests/node/release-artifact-process.test.mjs tests/node/native-loader.test.mjs tests/node/package.test.mjs`
  - `node --test tests/node/consumer.test.mjs`: deploy.sh 관련 실패가 0건이어야 한다.
- **RED:** base에서 consumer 8건이 "Manifest entry is missing: scripts/deploy.sh"로 실패한다.
- **커밋 제목:** `fix(manifest): 유지보수 전용 scripts/deploy.sh를 MANIFEST에서 제외`

### T2: consumer 테스트의 preset 잔여 인자와 버전 기대값 (F2, F3)
- **파일:** 변경 `tests/node/consumer.test.mjs`
  - F2: 13행 `manage(f,kind,{target:'all',preset,language:'en',validateOnly:true})`에서 `preset,`를 지운다. 다른 `'preset'` 문자열과 `kind:'preset'`은 그대로 둔다.
  - F3 (버전): 12행 `assert.equal(config.version,4)`와 58행 `…version,4)`의 `4`를 `MODEL_SCHEMA_VERSION`으로 바꾼다. 이 상수는 `lib/models/config.mjs:5`에서 export되며 값은 5다. import 경로는 `../../lib/models/config.mjs`다(J5).
  - F3 (`:15`, "read-only packed modes never invoke Git and package metadata stays protected"): T1 뒤에도 실패할 때만 원인을 기록하고 테스트를 고친다. 원인이 제품에 있으면 보류하고 보고한다.
- **선행:** T1
- **수락 기준**
  - T2-C1: `node --test tests/node/consumer.test.mjs`에서 fail 0
  - T2-C2: 테스트 이름이 바뀌지 않는다.
  - T2-C3: `:15`를 고쳤다면 원인과 근거를 보고한다.
- **필수 검사:** `node --test tests/node/consumer.test.mjs`
- **RED:** T1 뒤에도 남는 "preset is not defined"와 `config.version` 4≠5
- **커밋 제목:** `test(consumer): 남은 preset 인자를 지우고 모델 스키마 버전 기대값 맞추기`

### T3: 병렬·직렬 두 단계 테스트 러너 (F10)
- **파일**
  - 생성 `tests/node/run-suites.mjs` (J1, J13)
    - 루트: `fileURLToPath(new URL('../../', import.meta.url))`. 하위 프로세스의 `cwd`는 이 루트로 둔다.
    - 대상 파일: `tests/node`의 `*.test.mjs`를 이름순으로 정렬해 `tests/node/<name>`으로 넘긴다.
    - `SERIAL=['role-bridge-run.test.mjs','role-routing-dispatch.test.mjs']`
      - 이 목록의 파일이 하나라도 없으면 단계를 실행하지 않는다. stderr에 없는 이름을 쓰고 exit 1로 끝낸다.
    - `extra = process.argv.slice(2)`. 두 단계 모두 파일 목록 앞에 넣는다.
    - 1단계: `spawnSync(process.execPath,['--test',...extra,...parallelFiles],{cwd:root,stdio:'inherit'})`
    - 2단계: `spawnSync(process.execPath,['--test','--test-concurrency=1',...extra,...serialFiles],{cwd:root,stdio:'inherit'})`
    - 2단계는 1단계 결과와 상관없이 항상 실행한다.
    - 한 단계라도 `status!==0`이거나 `signal`/`error`가 있으면 `process.exitCode=1`이다.
  - 변경 `package.json` 13행: `"test": "node --test tests/node/*.test.mjs"` → `"test": "node tests/node/run-suites.mjs"`
  - 재생성 `MANIFEST.sha256`
- **선행:** T1
- **수락 기준**
  - T3-C1: `node scripts/update-manifest.mjs --check`가 통과한다.
  - T3-C2: `git diff package.json`의 변경은 `scripts.test` 한 줄뿐이다.
  - T3-C3: `npm test -- --test-name-pattern='workflow CLI emits structured input errors'`가 두 단계를 모두 실행하고 0으로 끝난다. `node --test` 요약이 두 번 나와야 한다.
  - T3-C4: `node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs`가 통과한다. 샌드박스의 auth Incomplete는 환경 제약으로 분류한다.
  - T3-C5: 실패 전파와 누락 검사를 저장소 밖 scratch에서 확인한다. 러너를 `<tmp>/tests/node/`에 복사해 두 경우를 본다.
    - (a) 1단계에 항상 실패하는 파일이 있을 때: 2단계도 실행되고 exit 1이다.
    - (b) SERIAL 파일이 하나 없을 때: 단계 실행 없이 exit 1이다.
  - T3-C6 (OC1): `scripts.test`를 단언하는 테스트가 없다. Orchestrator가 사전에 확인했고, 다시 확인한다.
  - T3-C7 (OC2): T1-C5와 같은 MANIFEST 소비자 테스트가 통과한다.
  - T3-C8 (J7): SERIAL에 파일을 추가했다면 "단독 실행은 통과, 병렬에서만 실패" 증거와 함께 보고한다. 기본은 추가하지 않는다.
- **고정 소비자:** T1-C5 목록, `tests/node/npm-publish-workflow.test.mjs`, `fixtures/npm-sandbox.mjs:34`
- **필수 검사:** T3-C1, T3-C3, T3-C4, T3-C5. 전체 통과는 TF A1에서 판정한다.
- **RED:** host base에서 전체를 병렬로 실행하면 role-bridge-run 6건, role-routing-dispatch 1건이 실패한다. 단독으로 실행하면 통과한다.
- **커밋 제목:** `test: 병렬 부하에 약한 테스트 파일을 직렬 단계로 분리하는 러너 추가`

### T4: npm-upgrade-consumer를 현재 갱신·재적용 동작에 맞춤 (F4)
- **파일:** 변경 `tests/node/npm-upgrade-consumer.test.mjs:17`
  - `assert.doesNotMatch(result.stdout,/ARC harness updated to/)`를 아래 두 단언으로 바꾼다.
    - (1) `assert.match(result.stdout,/ARC harness updated to 0\.1\.6\./)`
    - (2) `result.stderr`에 대해 재적용 실패 문구를 단언한다. 문구는 `lib/management/update.mjs`의 `upgradeAndReapply` 재적용 분기에서 실제로 관찰된 상태가 쓰는 고정 리터럴이다(J12).
  - code 1 단언과 나머지 단언은 그대로 둔다.
- **선행:** 없음
- **수락 기준**
  - T4-C1: 이 테스트 파일이 통과한다.
  - T4-C2: (2)에서 고른 문구가 `update.mjs`에 실제로 있는 리터럴이다. 파일:행을 보고한다.
- **필수 검사:** `node --test tests/node/npm-upgrade-consumer.test.mjs`
- **RED:** host에서 "generated global upgrade preserves settings, reports partial failure, …"가 실패한다.
- **커밋 제목:** `test(upgrade): 하네스 갱신 성공 뒤 재적용 실패 동작에 맞춤`

### T5: 테스트 PATH에서 host 플랫폼 CLI 제거 (F5)
- **파일**
  - 생성 `tests/node/fixtures/isolated-path.mjs`: `export function isolatedPath(bin)`
    - `bin/node` shim이 없으면 만든다. 내용은 `#!/bin/sh\nexec '<process.execPath>' "$@"\n`이고 mode는 `0o755`다.
    - `[bin,'/usr/bin','/bin','/usr/sbin','/sbin'].join(path.delimiter)`를 반환한다(J2, J8).
  - 변경 `tests/node/fixtures/npm-sandbox.mjs:28`: `PATH:bin+path.delimiter+process.env.PATH` → `PATH:isolatedPath(bin)`
  - 변경 `tests/node/cli-pty.test.mjs:9`: 위와 같이 바꾼다.
- **선행:** 없음
- **수락 기준**
  - T5-C1: `node --test tests/node/cli-pty.test.mjs tests/node/tui-package-consumer.test.mjs`가 통과한다.
  - T5-C2 (host CLI 재현):
    - scratch 디렉터리에 가짜 `claude`와 `gemini`를 만든다. 둘 다 `mkdir -p "$HOME/.claude" "$HOME/.gemini"`를 실행하고 exit 0으로 끝난다.
    - `PATH="<scratch>:$PATH"`로 T5-C1 명령을 실행하면 통과한다.
    - base에서는 같은 명령이 실패해야 한다(RED).
  - T5-C3: `createNpmSandbox`를 쓰는 테스트가 모두 통과한다: `npm-lifecycle.test.mjs`, `npm-lifecycle-pty.test.mjs`, `npm-upgrade-consumer.test.mjs`, `npm-uninstall-consumer.test.mjs`, `tui-package-consumer.test.mjs`.
  - T5-C4 (OC3): PATH 제한 때문에 막힌 도구가 있으면 보고한다.
  - T5-C5 (OC6): tui-package-consumer가 npm-sandbox 수정만으로 해결되지 않으면 보류하고 보고한다.
- **필수 검사:** T5-C1, T5-C2, T5-C3의 명령
- **RED:** host에서 "bare arc opens English TUI and restores PTY after …" 3건과 "release consumer opens TUI only on explicit launch …"가 실패한다.
- **커밋 제목:** `test(pty): 테스트 PATH에서 host 플랫폼 CLI 제거`

### T6: host `.git` 대신 임시 git repo 사용 (F6, Q4)
- **파일**
  - 생성 `tests/node/fixtures/temp-git-repo.mjs`: `export function createTempGitRepo(t,{files={}}={})` (J3, J10)
    - 동작 순서:
      1. tmp에 디렉터리를 만든다(mkdtemp).
      2. `files`의 파일을 쓴다.
      3. `git init -q`, `git add -A`, `git commit -q --allow-empty -m fixture`를 실행한다.
      4. realpath를 반환한다.
      5. `t.after`에서 디렉터리를 삭제한다.
    - git을 부를 때마다 `-c user.name=arc-test -c user.email=arc-test@example.invalid -c commit.gpgsign=false -c init.defaultBranch=main`을 붙인다.
    - 환경 변수에 `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`을 넣는다.
    - git 호출이 실패하면 throw한다.
  - 변경 `tests/node/runtime-installed-entry.test.mjs`: 9행 루프 안의 2건
    - 임시 repo는 `README.md`를 넣어 만든다.
    - 다음을 임시 repo로 바꾼다: 14행 `git`의 `cwd`, 18행 `--cwd`, 31행 `contract.document.path`.
    - `run`의 `cwd:home`과 11행 `fs.cp('shared/skill/runtime',…)`는 그대로 둔다.
  - 변경 `tests/node/runtime-cli.test.mjs`: 17, 32, 56행 테스트만 바꾼다. 각 테스트는 4행 루프에서 두 번 등록된다.
    - 17행 테스트: 19행 `git`의 `cwd`, 22행 `--cwd`, 메타데이터 비교(20행, 29행)를 임시 repo로 바꾼다.
    - 32행 테스트: 임시 repo에 placeholder `bin/arc.mjs`를 넣는다. 34행 `common`과 36행 `cwd`를 임시 repo로 바꾼다.
    - 56행 테스트: 58행 `common`과 60행 `cwd`를 임시 repo로 바꾼다.
    - 그대로 두는 부분: `run`(5행)의 프로세스 cwd는 repo 루트로 둔다. 6, 11, 66행 테스트는 바꾸지 않는다.
  - runtime-claude/codex 테스트는 바꾸지 않는다(Q4).
- **선행:** 없음
- **수락 기준**
  - T6-C1: `node --test tests/node/runtime-installed-entry.test.mjs tests/node/runtime-cli.test.mjs`가 통과한다.
  - T6-C2: 테스트 실행 전후로 `$(git rev-parse --path-format=absolute --git-common-dir)/arc/workflows` 목록이 같다. 비교는 `ls -1 | sort`를 scratch에 저장해 `diff`로 한다. 차이가 나면 접두(`installed-`, `cli-test-`, `verification-cli-`, `acceptance-cli-`)로 원인을 가린다.
  - T6-C3: 고친 테스트 안의 `git` 호출과 `--cwd` 값이 모두 임시 repo를 가리킨다. 6, 11, 66행의 `process.cwd()`는 예외다.
  - T6-C4: helper가 host git 설정을 격리한다. 위의 `-c` 인자와 환경 변수가 증거다.
- **필수 검사:** T6-C1, T6-C2의 명령. sandbox에서는 base에서 나던 runtime-cli EPERM이 사라져야 한다. 이것이 Q4의 GREEN 증거다.
- **RED:** host에서 "codex/claude installed endpoint preserves workflow guards without package dependencies"가 실패한다. sandbox에서는 runtime-cli 3건이 EPERM으로 실패한다.
- **커밋 제목:** `test(runtime): host .git 대신 임시 git repo 사용`

### T7: 제거된 acquired 경로 테스트 삭제와 parity 이름 갱신 (F7, F11)
- **파일**
  - 변경 `tests/node/transaction-readonly.test.mjs`: 8행과 9행 테스트를 삭제한다.
    - "staging populates acquired nested 0555/0500 directories before restoring metadata"
    - "failed acquired directory metadata verification retains originals before publication"
  - 변경 `tests/node/transaction.test.mjs`: 45행 테스트 "Claude allowed external skill link becomes independent and rollback restores original literal link"를 삭제한다.
  - 같은 두 파일에서 통과 중인 다른 테스트의 `acquired:` 인자를 확인한다.
    - `applyTransaction`(`lib/installer/transaction.mjs:87`)이 무시하는 인자일 때만 인자를 지운다. 테스트는 그대로 둔다.
    - 지운 위치는 파일:행으로 보고한다.
    - 다른 파일은 바꾸지 않는다(J9).
  - 삭제한 테스트만 쓰던 import나 helper가 남으면 함께 지운다.
  - 변경 `tests/installer-parity.json`
    - (a) 삭제한 3개 테스트를 가리키는 destination 객체만 지운다. 해당 항목은 25개이고, 지워도 빈 destinations 배열은 생기지 않는다(Orchestrator 확인).
    - (b) "v3 arc_qa values upgrade to v4 arc_tester"를 `tests/node/models.test.mjs:23`의 현재 이름 "v3 arc_qa values upgrade to v5 arc_tester"로 바꾼다.
    - `legacyInventory`와 `legacyHelpers[].assertions`는 그대로 둔다.
- **선행:** 없음
- **수락 기준**
  - T7-C1: `node --test tests/node/transaction-readonly.test.mjs tests/node/transaction.test.mjs`가 통과한다.
  - T7-C2: JSON이 정상적으로 파싱된다. 삭제한 3개 이름과 `to v4 arc_tester`는 `tests/`에서 0건 일치한다.
  - T7-C3 (OC5): 빈 `destinations` 배열이 0개다. 일회성 `node -e`로 센 결과를 증거로 낸다.
  - T7-C4: `node scripts/check-installer-parity.mjs`가 통과한다.
  - T7-C5: `node scripts/check-installer-parity.mjs --complete`를 실행한다.
    - 이름 오류나 map 오류는 0건이어야 한다.
    - 아직 수락되지 않은 task가 소유한 테스트가 실패하면 그 task로 기록한다.
    - 최종 판정은 TF A3에서 한다.
  - T7-C6: `scripts/check-installer-parity.mjs`의 diff가 없다.
- **고정 소비자:**
  - `scripts/check-installer-parity.mjs`
  - `tests/node/parity-check.test.mjs`, `tests/node/package.test.mjs`, `tests/node/native-loader.test.mjs`, `tests/node/rule-pins.test.mjs`, `tests/node/release-artifact.test.mjs` (모두 `installer-parity`를 참조)
- **필수 검사:** T7-C1, T7-C4, T7-C5. 그리고 `node --test tests/node/parity-check.test.mjs tests/node/package.test.mjs`
- **RED:** host에서 transaction 테스트 3건이 실패한다. `--complete`에 낡은 이름 1건이 있다.
- **커밋 제목:** `test(installer): 제거된 acquired 경로 테스트 삭제와 parity 이름 갱신`

### T8: 모델 기대값을 설정에서 읽고 sentinel 경로 반영 (F8, F9)
- **파일**
  - 변경 `tests/node/profile-render.test.mjs:33-36`
    - 하드코딩된 `gpt-6-astra`/`high`를 `codex/skill/models.toml`의 `arc_implementer` model/effort로 바꾼다.
    - 값은 이미 import된 `parseToml`로 읽는다. preset을 roles로 해석하는 함수가 export되어 있으면 그 함수를 쓴다(J6).
    - 현재 기대값은 `gpt-6.2-sol`/`medium`이다.
  - 변경 `tests/node/package-references.test.mjs:8`: sentinel 경로를 `root+'/shared/skill/references/scripts/arc-owned.js'`로 바꾼다. 근거는 `lib/installer/package-references.mjs:27`이다.
- **선행:** 없음
- **수락 기준**
  - T8-C1: 두 파일이 통과한다.
  - T8-C2: `profile-render.test.mjs`에 `gpt-6-astra` 리터럴이 없다.
  - T8-C3: 기대값이 models.toml에서 나오는 것을 코드 리뷰로 확인한다.
- **필수 검사:** `node --test tests/node/profile-render.test.mjs tests/node/package-references.test.mjs`
- **RED:** host에서 "Codex existing root field edits preserve indentation, comments and nested fields"와 "publishes both flat platforms and manifest consistently without replacing ARC-owned files"가 실패한다.
- **커밋 제목:** `test: 모델 기대값을 설정에서 읽고 옮겨진 sentinel 경로 반영`

### T9: Python 정책 문자열 테스트 36개 method를 현재 문서에 맞춤 (P1)
- **파일:** 변경 `tests/test_arc_policy.py`(13), `tests/test_claude_payload.py`(7), `tests/test_harness_contract.py`(16)
- **방법 규칙**
  1. 실패 단언마다 대상 문서의 현재 heading이나 문구를 찾아 그 문자열로 바꾼다. 문자열은 Implementer가 문서 해당 절에서 직접 가져온다.
  2. 문서에서 규칙 자체가 사라진 단언만 지운다. 지운 단언은 보고 목록 R에 적는다. 형식은 `파일:method:단언 + 문서 근거`다.
  3. OC4: 어떤 method의 단언이 모두 사라지게 되면 그 method는 고치지 않고 보류한 뒤 보고한다.
  4. 수치 상한·횟수 단언과 금지 단언(J11): 문장 수 상한, 등장 횟수, `assertNotIn`, not-match가 해당한다. 바꾸거나 지울 때는 목록 R에 따로 표시한다(이전값→새값, 문서 근거). 사용자 결정(plan 승인, 2026-11-30): 현재 문서 값에 맞춘다. 상한은 현재 값으로 올리고, 현재 정책과 모순되는 금지어는 뺀다. 모든 변경은 목록 R로 보고한다.
  5. 규칙이 공유 파일(`*-common.md`)로 옮겨졌으면 계약 경로를 그 텍스트가 실제로 있는 파일로 바꾼다. 테스트에 결합 helper(`policy_text`)가 있으면 그것을 쓴다. 플랫폼별 소유 의미는 그대로 지킨다.
  6. 새 문자열이 `rule-pins.json`의 고정 문구와 같으면 안 된다.
  7. 문서 파일은 고치지 않는다.
- **로그에서 확인한 대응**
  - test_arc_policy
    - 383행, 651행: `### complete planning-document set` → `## complete planning-document set`. 끝 표지 `### evidence refresh` → `## evidence refresh and limits`
    - 264, 270, 458, 470행: `## token discipline and handoffs` → `## context discipline and handoffs`. 끝 표지 `## models`는 실제로 바로 다음에 오는 heading으로 바꾼다.
    - 396행: `do not retroactively` → `never retroactively`
    - 742행: `full record inline` 등장 횟수
    - 730행: 문장 수 7 > 5 (규칙 4 적용)
    - 126행: subTest `handoff-worktree` 경로
    - 183행: handoff.md heading 목록
    - 522행: `all six roles` 금지 단언 (규칙 4 적용)
    - 328행: subTest `preservation rule` term
  - test_claude_payload
    - coordination heading 목록
    - needle `not a reason to poll`
    - 외부 플랫폼 계약 금지 단언 (규칙 4 적용)
    - `test_local_superpowers_contract`
    - `full record inline`
    - 문장 수 7 > 5 (규칙 4 적용)
    - `means this assessment` 0≠1
  - test_harness_contract
    - 계약 정규식 표 `COMMON_CONTRACTS`(28행)와 `POLICY_CONTRACTS`(253–300행)를 고친다. 그러면 다음 method들도 함께 해결되어야 한다: `test_common_contracts_have_platform_owners`, `test_contract_mutations_reject_removed_holds_and_role_guards`, `test_policy_contract_checker_rejects_missing_guards`.
    - 대상 계약: `AUTHORIZATION_REUSE`, `SCOPED_AUTHORIZATION`, `COMMIT_BOUNDARY`, `COMMIT_AUTHORITY`, `ROLE_LOCAL`, `NATIVE_ADAPTERS`, `PLANNER_COMPLETE_BRIEF`, `READINESS`, `HANDOFF_GATE`, `AUTHORING_EXCLUSIVITY`
    - 그 밖에 planner progress 문구, `HarnessReliabilityDeliveryTests` 2개
  - 전체 실패 method 목록과 메시지는 Tester 기준선 `python.log`에 있다. canonical handoff 기록에 경로를 남긴다.
- **선행:** 없음
- **수락 기준**
  - T9-C1: 세 파일 모두 OK다(failures 0, errors 0).
  - T9-C2: `node --test tests/node/rule-pins.test.mjs`가 통과한다.
  - T9-C3: `def test_` 줄이 바뀌지 않는다. rule-pins가 보호하는 method도 그대로 있다.
  - T9-C4: 목록 R을 문서 근거와 함께 제출한다. 삭제한 단언, 수치·금지 단언 변경, 경로 변경, OC4로 보류한 method를 모두 담는다.
  - T9-C5: diff는 세 Python 파일에만 있다.
- **고정 소비자:**
  - `tests/node/fixtures/rule-pins.json`, `tests/node/rule-pins.test.mjs:27-28,138`
  - `tests/installer-parity.json`: 이 파일들의 method 11개를 참조한다. `--complete`는 파일 전체를 실행한다.
- **필수 검사:** 세 파일 각각에 아래 명령을 실행하고, 이어서 `node --test tests/node/rule-pins.test.mjs`를 실행한다.
  - `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests -p '<file>.py' -v`
- **RED:** 해당 36개 method가 실패한다(ERROR 6, 나머지는 FAIL).
- **커밋 제목:** `test(policy): Python 정책 문자열 테스트를 현재 문서에 맞춤`

### T10: BALANCED_SETTINGS 갱신과 고아 token usage 도구 삭제 (P2, D1)
- **파일**
  - 변경 `tests/test_codex_models.py:43`: `BALANCED_SETTINGS` 상수를 현재 preset 원본 값으로 바꾼다. 원본은 같은 테스트가 읽는 models.toml의 `balanced` 변형이다. 값은 계산하지 않고 상수로 유지한다.
  - 삭제 `tests/test_token_usage.py`, `codex/tools/codex_token_usage.py`
- **선행:** 없음
- **수락 기준**
  - T10-C1: `test_codex_models.py`가 통과한다.
  - T10-C2: `rg -n "codex_token_usage|test_token_usage" --glob '!docs/superpowers/**' .`의 결과가 0건이다.
  - T10-C3: `node scripts/update-manifest.mjs --check`가 통과한다.
  - T10-C4: `codex/tools/`가 비게 되면 보고한다.
- **필수 검사:** T10-C1, T10-C2, T10-C3
- **RED:** `test_codex_models.ModelSettingsTests.test_custom_roundtrip_and_validation`가 실패한다.
- **커밋 제목:** `test(models): BALANCED_SETTINGS 갱신과 고아 token usage 도구 삭제`

---

### TF: 최종 확인
- **선행:** T1–T10이 모두 수락되고 커밋된 상태
- **순서**
  1. 최종 Tester(final mode)가 F-1~F-6을 실행한다. 새 실패가 나오면 Implementer가 고치고 Tester가 재확인한다.
  2. A1–A5는 host 실행 결과로 최종 판정한다.
  3. 독립 Reviewer가 `3aa3e518..HEAD`를 한 번 검토한다. 지적이 나오면 Implementer가 고치고 Reviewer가 다시 본다. 고친 내용은 follow-up 커밋 1개로 묶는다.
- **명령과 완료 기준**
  - F-1 (A1, A5): 테스트 전에 workflows 목록을 저장하고, `npm test`를 실행한 뒤 exit code를 확인하고, 목록을 다시 저장해 diff한다.
    - A1: exit 0이고 두 단계 모두 `fail 0`
    - A5: diff 없음
  - F-2 (A2): Python suite가 `OK`로 끝난다.
  - F-3 (A3): `node scripts/check-installer-parity.mjs --complete`가 0으로 끝난다.
  - F-4 (A4): `node scripts/update-manifest.mjs --check && node scripts/update-role-policy.mjs --check && node scripts/update-runtime-assets.mjs --check`
  - F-5 (A6–A9)
    - 삭제된 파일 목록은 정확히 두 줄이다: `tests/test_token_usage.py`, `codex/tools/codex_token_usage.py`.
    - rule-pins, golden, `check-installer-parity.mjs`에 diff가 없다.
    - `package.json`의 변경은 `scripts.test` 한 줄뿐이다.
    - MANIFEST에 deploy.sh가 0건이다.
    - 테스트 이름 변경은 없다. 바뀐 것은 삭제된 3건뿐이다.
    - T9 목록 R을 첨부한다.
  - F-6: `node --test tests/node/rule-pins.test.mjs`
- **알려진 샌드박스 전용 실패:** 환경 제약으로 보고하고 실패로 판정하지 않는다.
  - upgrade-process EMFILE
  - role-bridge-run auth Incomplete
  - runtime-claude 3건, runtime-codex 4건 (원인 미확인, Q4 범위 밖)
  - PTY 동작 차이
- **T6 뒤에도 runtime-cli의 `.git` EPERM이 남으면** 환경 제약이 아니라 실제 실패로 다룬다.
- **전체 회귀:** A1/A2가 곧 전체 회귀다. host 실행 없이는 A1–A5를 판정하지 않는다.
- **커밋:** TF 자체 커밋은 없다. Reviewer가 고칠 것을 지적했을 때만 follow-up 커밋이 생긴다.

## 작성자 판단
| ID | 판단 | 이유 |
|---|---|---|
| J8 | `isolatedPath`가 delimiter로 이은 문자열을 반환 | 두 사용처 모두 `PATH:`에 값을 넣는다 |
| J9 | `acquired:` 인자 정리는 두 transaction 파일로 한정 | 설계의 F7 파일 범위를 따른다 |
| J10 | temp repo에 `init.defaultBranch=main`과 `--allow-empty` 사용 | host 설정이나 빈 입력에 결과가 흔들리지 않게 한다 |
| J11 | P1의 수치·금지 단언 변경은 목록 R에 별도 표시 | 검사가 약해진 부분을 드러낸다 |
| J12 | F4 문구는 실제로 관찰된 상태의 리터럴 사용 | 상태별 문구가 여러 개라 실행 결과로 고정해야 한다 |
| J13 | 러너는 SERIAL 누락을 단계 실행 전에 검사 | 설계의 "없으면 실패"를 가장 단순하게 구현한다 |
| J14 | 한 worktree에서 직렬로 진행 | 커밋으로 ref가 움직이고 MANIFEST 의존 테스트가 있다 |

## 개정 이력
| 버전 | 날짜 | 내용 |
|---|---|---|
| v1 | 2026-11-30 | Planner 초안. Orchestrator 검토에서 고정 소비자 목록(createNpmSandbox, installer-parity)과 파일 소유를 확정함 |
