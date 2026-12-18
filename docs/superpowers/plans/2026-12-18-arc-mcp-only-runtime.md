# ARC 런타임 MCP 일원화와 생성물 커밋 제거 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 실행 경로에서는 Orchestrator가 Implementer, Tester와 최종 Reviewer를 배정합니다. 이 header는 upstream 형식이라 그대로 둡니다.)

**Goal:** 생성물(`lib/runtime`, `lib/mcp`, `shared/skill/runtime`)을 Git 추적에서 빼고 빌드 흐름으로 바꿉니다. 이것이 (b)입니다. 그다음 MCP, TUI와 관리 기능이 런타임 코어 API `executeWorkflowRequest`를 직접 호출하게 하고, 에이전트 CLI는 event 없는 `observe` 대기만 받게 합니다. 이것이 (a)입니다.

**Architecture:** J6에 따라 (b)를 끝까지 검증한 뒤 (a)를 진행합니다. (a)는 다음 순서로 진행합니다. 각 태스크는 혼자 수락할 수 있습니다.
1. 코어 API를 추가합니다. argv 경로는 이 API 위의 얇은 어댑터가 되고, 모든 명령을 기존과 같게 처리합니다.
2. MCP를 API로 옮깁니다.
3. 일괄 조회 도구를 추가합니다.
4. 관리 기능과 TUI를 API로 옮깁니다.
5. argv를 `observe` 전용으로 줄이고, argv를 쓰던 테스트를 API로 옮깁니다.
6. 문서와 규칙 고정값을 바꿉니다.

O1(재현성), O12(기준 MCP 응답)와 O7(동시 조회 성능 기준선)은 기준 커밋을 대상으로 미리 실행하고 기록합니다.

**Tech Stack:** Node 22/24(CI 24), TypeScript(`tsc`, `tsconfig.mcp.json`, `tsconfig.runtime.json`), `node:test`, fastmcp(vendored), bash(`install.command`), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-18-arc-mcp-only-runtime-design.md`. 현재본 SHA-256 `9ff16cc8d020ed7a59ed0c8c83a5b89d45e8ddbd8966cefec8f11e4ea96c6e6e`이고, 승인본 `92d3fded2eb4938ad480972c17cdc7a3e0b7466068bb5183d49a116ffa4af901`과 pending spec diff 위에 있습니다. 승인 ref는 `spec-approval-2026-12-18`입니다.

**기준과 대상**
- 저장소 `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/arc-mcp-only-runtime`
- 기준 커밋 `6680a3238b8e0060b4b2b1a3487ddc0509e385cb`(v0.8.3)
- 실행 경로: Implementer(codex bridge), Tester(codex bridge), Reviewer(native). Run mode는 supervised입니다.

## Global Constraints

- `package.json`에는 `build` 스크립트와 lifecycle hook을 넣지 않습니다. `files`도 바꾸지 않습니다(`lib/release/artifact.mjs:24-26`, `lib/installer/manifest.mjs:32`).
- `runtime: "cooperative-9"`, `policy: "1"`, `policyHash`는 바꾸지 않습니다. `runtimeHash`는 (b) 끝에서 기준과 같아야 합니다. (a) 끝에서는 `COOPERATIVE_RUNTIME_MODULES` 가운데 `command.mjs`만 바이트가 다릅니다.
- `COOPERATIVE_RUNTIME_MODULES`, `RUNTIME_CORE_MODULES`(`src/mcp/tools.mts:225-234`), `lib/installer/runtime-assets.mjs`와 매니페스트 필수 목록은 바꾸지 않습니다(J18, J24). 새 런타임 모듈도 만들지 않습니다.
- MCP 응답 봉투(`exitCode`/`result`, `view` summary/full)는 바꾸지 않습니다.
- `.gitignore`에 넣을 정확한 줄: `/lib/runtime/`, `/lib/mcp/`, `/shared/skill/runtime/`
- CLI 거부 응답은 다음 JSON 한 줄과 종료 코드 2입니다.
  `{"workflowId":null,"decision":"deny","reasonCode":"cli_command_not_supported","message":"Use the ARC MCP tools on server arc."}`
- 종료 코드 규칙: allow 0, deny 2, hold 3, 예외 1
- 바꾸지 않는 것: shim 템플릿(`lib/installer/runtime-core.mjs`), 코어 `src/runtime/cli.mts`, 관리 MCP 도구 4개, `lib/installer/role-routing.mjs`, `lib/platforms/*`, 역할 프로필과 `lib/policy/role-policy.json`
- 테스트 파일을 직접 실행할 때는 `ARC_MCP_SYSTEM=off`를 설정합니다(`run-suites`가 설정하는 값과 같음). 모든 검사와 측정은 `/Users/yunho/.nvm/versions/node/v22.18.0/bin/node`로 고정합니다.
- Git 작업(`git rm --cached`, stage, commit)은 Orchestrator만 합니다. Implementer와 Tester는 Git 상태를 바꾸지 않습니다.
- 매 태스크에서 `src/`, `lib/`, `scripts/`, `install.command`, `shared/skill/`이나 플랫폼 `*/skill`을 바꾸면 그 태스크 안에서 `node scripts/build.mjs`(T1 이후)와 `node scripts/update-manifest.mjs`로 `MANIFEST.sha256`을 다시 만듭니다. 그 태스크의 Tester는 `npm run check:manifest`와 `npm run check:role-policy`를 돌립니다(AC-X2).

## Review Focus

1. **빌드가 병렬 테스트 중에 생성물을 다시 씀**: `install.command`(`cli.test.mjs`)나 `run-suites`의 빌드가, 다른 테스트가 import 중인 `lib/runtime`을 다시 쓰면 import가 간헐적으로 실패할 수 있습니다. 사람은 테스트가 안정적이기를 기대합니다. T2의 PJ6(check 먼저)와, `cli.test.mjs`를 바꾸지 않고 통과시키는 것으로 고정합니다.
2. **빌드 전 `update-manifest`**: import 오류가 아니라 "generated output missing … run scripts/build.mjs"로 실패해야 합니다. T1 `manifest.test.mjs`의 새 테스트로 고정합니다.
3. **`.gitignore`와 패키징**: 루트 `.gitignore`의 생성물 경로가 tarball에서 생성물을 빼면 안 됩니다. T1의 `package.test.mjs`(`:39`)와 T2의 AC-B4 경로 집합 비교로 확인합니다.
4. **argv를 API로 바꾸는 동안 MCP 응답이 미묘하게 달라짐**: `undefined` 키, 키 순서, 입력 없음 처리. 유효 입력은 바이트가 같아야 합니다. T2a의 O12 비교와 TV2 재비교로 확인합니다.
5. **업그레이드 창**: 같은 패키지 버전에서 재시작되지 않은 옛 MCP 서버(코어 `cli.mjs`의 argv 호출)가 새 코어를 만나면 `cli_command_not_supported`를 받습니다. 이번 작업은 버전 변경이 범위 밖이므로 코드로 막지 않습니다. 대신 TA7의 README 업그레이드 안내에 "업그레이드 뒤 MCP 서버를 재시작(`arc` → MCP 끄고 켜기)"을 포함하고, 최종 Reviewer가 확인합니다(PJ15).

---

## 파일·계약 변경 표기 (spec 6절 + O4·O5 확정)

| 대상 | 표기 | 태스크 |
|---|---|---|
| `.gitignore` | 변경 | T1 |
| `lib/runtime/**`, `lib/mcp/**`, `shared/skill/runtime/**` 커밋본 85개 | 변경(추적 해제, Orchestrator G1) | T1 |
| `scripts/build.mjs`(새 파일) | 변경 | T1 |
| `scripts/build-mcp.mjs` | 변경(B3) | T1 |
| `scripts/update-manifest.mjs` | 변경(B4) | T1 |
| `scripts/update-runtime-assets.mjs` | 변경 없음(호출만 함) | — |
| `tests/node/run-suites.mjs` | 변경(B7) | T1 |
| `MANIFEST.sha256` | 변경(태스크마다 다시 생성) | T1, T2, TA1–TA7 |
| `install.command` | 변경(B5) | T2 |
| `.github/workflows/npm-publish.yml` | 변경(B6) | T2 |
| `.github/workflows/native-prebuilds.yml` | 변경 없음(생성물과 무관) | — |
| `lib/release/artifact.mjs`, `scripts/pack-release.mjs`, `scripts/verify-release.mjs` | 변경 없음(J23) | — |
| `package.json` | 변경 없음 | — |
| `tests/harness/mcp-response-capture.mjs`(새 파일) | 변경(PJ1) | T3 |
| `tests/harness/status-batch-perf.mjs`(새 파일) | 변경(PJ1). batch 모드는 TA3 | T3, TA3 |
| `src/runtime/command.mts` | 변경 | TA1(A7), TA6(A1) |
| `src/runtime/cli.mts`, `bootstrap.mts`, 그 밖의 `src/runtime/**` | 변경 없음(spec 6) | — |
| `src/mcp/config.mts` | 변경(`runtimeCorePaths.command` 추가, `cli` 제거, PJ8) | TA2 |
| `src/mcp/tools.mts` | 변경 | TA2(A2), TA3(A3) |
| `src/mcp/server.mts` | 변경(A3 등록) | TA3 |
| `src/mcp/management.mts`, `lib/management/**`(workflow.mjs 제외) | 변경 없음 | — |
| `lib/management/workflow.mjs` | 변경(A8) | TA4 |
| `lib/tui/app.mjs` | 변경(A6) | TA5 |
| `lib/installer/**`, `lib/cli/**`, `lib/watch/**`, `bin/**`, `lib/platforms/**` | 변경 없음 | — |
| `shared/skill/references/coordination-common.md` | 변경(A4) | TA7 |
| `shared/skill/references/handoff-common.md`(62, 152, 167), `git-recovery-common.md`(15, 19), `cooperative-cli.md`(216), `planning-common.md`(283), `handoff-prep-common.md`(40, PJ11 규칙) | 변경 | TA7 |
| `verification-common.md`, `commit-common.md`, `cooperative-cli.md:211`, `planning-common.md:256/289`, `handoff-common.md:180` | 변경 없음(구성요소 이름, J21. 버전 전환 절차는 유지) | — |
| `{claude,codex,gemini,grok}/skill/references/worktree-creation.md:8` | 변경(손작성 원본 4개, O4) | TA7 |
| `grok/skill/SKILL.md:14` | 변경(4.4) | TA7 |
| `{claude,codex,gemini}/skill/SKILL.md`, `grok/AGENTS.md`, `*/agents/*`, `lib/prompts/agent-fragments.json` | 변경 없음(O4: 호출 지시 없음) | — |
| `README.md` | 변경 | T2(B8), TA7(A4 결과, 4.5 안내) |
| `README-ko.md` | 변경(한국어 대응, PJ3) | T2, TA7 |
| `docs/harness-operation.md` | 변경 | T2(:574 B8), TA7(:54, 151, 153, 551) |
| `docs/harness-operation-ko.md` | 변경(대응 줄, PJ3) | T2, TA7 |
| `docs/superpowers/specs/*` 과거 문서 | 변경 없음 | — |
| `tests/node/fixtures/rule-pins.json` | 변경 | TA7 |
| `tests/node/fixtures/runtime-exports.json` | 변경(`command.mjs` export 추가) | TA1 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경 없음(`command.mjs` 해시를 고정하지 않음. Grep 확인. PJ4) | — |
| 테스트 파일별 표기 | 아래 각 태스크의 "고정 소비자" 표 | — |

---

## 의존과 준비 요약

```
T0 (O1, Tester) ──► T1 ──► G1(Orchestrator) ──► T1 Tester ──► T2
T3 (harness, Implementer) ──► T4 (O12·O7 기준선, baseline Tester) ──► T3 Tester
{T2, T3, T4} ──► TA1 ──► TA2 ──► TA3
                     TA1 ──► TA4, TA1 ──► TA5
{TA2, TA4, TA5} ──► TA6 ;  {TA3, TA6} ──► TA7 ──► TV2 ((a) 끝 검사) ──► 최종 검증 ──► 최종 Reviewer
```

- 직렬화 이유
  - T1, T2와 TA1–TA7은 모두 `MANIFEST.sha256`을 바꿉니다. 같은 파일을 쓰는 Implementer는 동시에 돌 수 없으므로 한 번에 하나씩 진행합니다.
  - 권장 순서는 T1 → T2 → TA1 → TA2 → TA3 → TA4 → TA5 → TA6 → TA7입니다.
- 병렬 가능
  - T3은 `tests/harness/`만 씁니다. 매니페스트 루트 밖이므로 T1, T2와 병렬로 진행할 수 있습니다(allowedPaths가 겹치지 않음).
  - T4는 기준 worktree에서 돌므로 Implementer와 병렬로 진행할 수 있습니다.
- hold 전파 규칙
  - T0 실패: T1, T2와 그 뒤 (b) 전체가 hold되고 사용자 결정으로 갑니다. T3과 T4는 계속할 수 있습니다.
  - T4나 T3 실패: TA1 이후가 hold됩니다.
  - O7 실패(TV2): 최종 검증이 hold되고 사용자 결정으로 갑니다.

---

## 선행 검증

### T0: O1 빌드 재현성 확인 (B0)

- **수행**: fresh Tester. 코드 변경과 커밋은 없습니다.
- **목표**: 기준 커밋의 깨끗한 사본에서 빌드한 생성물이 커밋본과 바이트 단위로 같은지 실행으로 확인합니다. 그래서 (b)가 `runtimeHash`를 바꾸지 않음을 증명합니다.
- **선행**: plan 승인과 planning-document 커밋. Orchestrator가 임시 위치 `$T`를 지정합니다. `$T`는 모든 worktree 밖이어야 합니다.
- **명령**(`R=/Users/yunho/Desktop/project/arc`). Git은 읽기만 하고, worktree는 만들지 않습니다.
  1. `node --version`, `npm --version`을 기록합니다.
  2. `mkdir -p $T/o1/src $T/o1/ref && git -C $R archive 6680a3238b8e0060b4b2b1a3487ddc0509e385cb | tar -x -C $T/o1/src && git -C $R archive 6680a3238b8e0060b4b2b1a3487ddc0509e385cb | tar -x -C $T/o1/ref`
  3. `cd $T/o1/src && npm ci --ignore-scripts`
  4. (i) `node scripts/build-mcp.mjs && node scripts/update-runtime-assets.mjs`를 실행합니다. 그다음 세 경로 각각에 대해 `diff -r $T/o1/src/<p> $T/o1/ref/<p>`를 실행하고 출력이 없어야 합니다. `<p>`는 `lib/runtime`, `lib/mcp`, `shared/skill/runtime`입니다.
  5. (ii) `rm -rf lib/runtime lib/mcp shared/skill/runtime && node scripts/build-mcp.mjs && node scripts/update-runtime-assets.mjs`를 실행한 뒤 같은 세 `diff -r`가 출력 없어야 합니다.
  6. (iii) `$T/o1/src`와 `$T/o1/ref` 각각에서 `node -e "import('./lib/runtime/bootstrap.mjs').then(m=>m.cooperativeVersions()).then(v=>console.log(JSON.stringify(v)))"`를 실행합니다. 두 출력이 같아야 하고, 값(`runtime`, `policy`, `runtimeHash`, `policyHash`)을 기록합니다. 이 값이 AC-X1의 기준값입니다.
- **수락 기준**: (i), (ii), (iii)이 모두 같고, 실행 환경이 기록되어 있습니다.
- **hold**
  - 하나라도 다르면 (b) 전체(T1, T2)와 TA1 이후를 멈추고, Orchestrator가 사용자에게 돌아갑니다(spec 7.1).
  - `npm ci`가 네트워크나 샌드박스에 막히면 환경 차단으로 보고합니다.
- **증거**: 명령, 종료 코드, `diff` 출력(비어 있음), (iii)의 JSON, Node/npm 버전

---

## (b) 단계: 생성물 커밋 제거

### Task T1: 생성물 추적 해제와 빌드·매니페스트·테스트 실행기 (B1, B2, B3, B4, B7)

**Files:**
- Modify: `.gitignore`. 위 세 줄을 추가합니다.
- Create: `scripts/build.mjs`
- Modify: `scripts/build-mcp.mjs`. check 모드에서 출력이 없을 때의 처리와 메시지만 바꿉니다.
- Modify: `scripts/update-manifest.mjs`
- Modify: `tests/node/run-suites.mjs`
- Modify(test): `tests/node/mcp-build.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/tui-package-consumer.test.mjs`(`:65`의 매니페스트 재생성 호출에 `--prune-generated` 추가. 생성물을 일부러 지우는 검사이기 때문입니다)
- Modify: `MANIFEST.sha256`(다시 생성)
- Orchestrator Git 단계 G1(아래)

**Interfaces:**
- Produces
  - `node scripts/build.mjs [--root <dir>] [--check]`
    - `build-mcp.mjs`와 `update-runtime-assets.mjs`를 같은 `--root`와 `--check`로 차례로 실행합니다. `process.execPath`로 spawn하고 stdio는 그대로 둡니다.
    - 앞 스크립트가 실패하면 뒤 스크립트를 실행하지 않습니다. 종료 코드는 첫 실패의 코드이고, 둘 다 성공하면 0입니다.
    - T2, T3과 모든 (a) 태스크, run-suites, `install.command`, CI가 이 이름과 플래그를 씁니다.
  - `node scripts/update-manifest.mjs [--root <dir>] [--check] [--prune-generated]`
    - 생성물 접두사는 `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`입니다.
    - 기존 `MANIFEST.sha256`의 줄(`<64 hex>  <path>`) 가운데 이 접두사로 시작하는 경로의 파일이 `--root` 아래에 없고 `--prune-generated`도 없으면, stderr에 `generated output missing: <path>; run scripts/build.mjs`를 쓰고 `process.exitCode=1`로 끝납니다. 매니페스트는 쓰지 않습니다.
- **핵심 구현 제약**: `update-manifest.mjs`는 이 검사를 `lib/installer/manifest.mjs`를 import하기 전에 해야 합니다. `manifest.mjs`가 `lib/runtime`을 import하기 때문입니다(spec 3절 `manifest.mjs:4-5`).
  - top-level의 정적 `import {renderManifest,SOURCE_ONLY_FILES} …`는 검사 뒤의 `await import(...)`로 바꿉니다.
  - 기존 매니페스트는 이 스크립트 안에서 줄 단위로 직접 파싱합니다. `lib/installer/manifest.mjs`는 바꾸지 않습니다.

- [x] **Step 1: 실패하는 테스트 작성**
  - `tests/node/manifest.test.mjs`
    - `test('update-manifest fails before build with a build hint')`
      - 준비: 기존 테스트의 temp root 복사 방식을 따르되 `lib/runtime`, `lib/mcp`, `shared/skill/runtime`을 지웁니다. 기존 `MANIFEST.sha256`은 둡니다.
      - `--check`와 쓰기 모드 각각에서 `status===1`, `stderr` ~ `/generated output missing: lib\/runtime\/.+; run scripts\/build\.mjs/`를 단언합니다.
      - 쓰기 모드 뒤 `MANIFEST.sha256` 바이트가 그대로인지 단언합니다.
    - `test('update-manifest --prune-generated drops missing generated entries')`
      - 같은 준비에서 `--prune-generated`(쓰기)로 실행하면 `status===0`이고, 새 매니페스트에 `lib/runtime/` 줄이 없음을 단언합니다.
  - `tests/node/mcp-build.test.mjs`
    - `test('build-mcp --check without outputs asks to build first')`
      - temp root에서 `lib/mcp`를 지운 뒤 `status===1`, stderr ~ `/build first/`를 단언합니다. `lib/runtime`만 지운 경우도 같습니다.
    - `test('build.mjs --check passes after build and fails after a source edit')`(AC-B3)
      - temp root에서 `build.mjs --root <tmp>` 쓰기 → `--check` status 0
      - `src/runtime/scope.mts` 끝에 `// drift` 추가 → `--check` status 1
- [x] **Step 2: 실패 확인**: `node --test tests/node/manifest.test.mjs tests/node/mcp-build.test.mjs`. 위 4개 테스트가 FAIL이어야 합니다.
- [x] **Step 3: 구현**
  - `scripts/build.mjs`를 만듭니다(Interfaces).
  - `scripts/build-mcp.mjs`의 check 분기 앞에서 `lib/mcp` 또는 `lib/runtime` 디렉터리가 없으면 `throw new Error('generated outputs are missing; build first (node scripts/build.mjs)')`를 던집니다.
  - `scripts/update-manifest.mjs`를 Interfaces대로 고칩니다.
  - `.gitignore`에 세 줄을 추가합니다.
  - `tests/node/run-suites.mjs`: `SERIAL` 검사 뒤, 테스트 spawn 전에 `spawnSync(process.execPath, ['scripts/build.mjs'], {cwd: root, stdio: 'inherit'})`를 실행합니다. `status!==0 || signal || error`이면 `console.error('Build failed; tests not run')`을 쓰고 `process.exit(1)`로 끝냅니다.
- [x] **Step 4: 통과 확인**: `node scripts/build.mjs && node --test tests/node/manifest.test.mjs tests/node/mcp-build.test.mjs`. PASS여야 합니다.
- [x] **Step 5: 매니페스트 다시 생성**: `node scripts/update-manifest.mjs`(`scripts/` 변경 반영)를 실행한 뒤 `npm run check:manifest`가 PASS여야 합니다.
- [x] **Step 6 (Orchestrator G1)**: Implementer 보고 뒤, Tester 배정 전에 실행합니다.
  - `git -C <E> rm -r --cached --quiet -- lib/runtime lib/mcp shared/skill/runtime`
  - 확인
    - `git ls-files lib/runtime lib/mcp shared/skill/runtime`가 비어 있어야 합니다.
    - 세 경로의 작업 트리 파일 수가 유지되어야 합니다. `git ls-files`로 기록한 85개와 같아야 합니다.
    - `git status --porcelain --ignored -- lib/runtime`이 `!!`를 보여야 합니다.
  - 작업 트리 파일은 지우지 않습니다.
- [x] **Step 7 (Orchestrator)**: 수락 뒤 T1 한 커밋을 만듭니다. G1의 추적 해제와 T1 변경을 포함합니다.

**수락 기준**: AC-B1, AC-B2, AC-B3, AC-X2(T1 시점). 기존 생성물 전제 테스트가 빌드 뒤 그대로 통과해야 합니다.

**필수 Tester 검사**: fresh Tester, task mode. 작업 디렉터리를 `<E>`로 줄여 씁니다.
1. `git ls-files lib/runtime lib/mcp shared/skill/runtime`가 빈 출력이고, `.gitignore`에 세 줄이 있어야 합니다(AC-B1).
2. 깨끗한 사본 재현(AC-B2, B3)
   - `cd <E> && git ls-files -z --cached --others --exclude-standard | (cd <E> && xargs -0 tar -cf -) | tar -xf - -C $T/t1-clean`
   - `cd $T/t1-clean && node scripts/update-manifest.mjs --check`가 실패하고 출력에 `run scripts/build.mjs`가 있어야 합니다.
   - `npm ci --ignore-scripts && node scripts/build.mjs && node scripts/update-manifest.mjs --check`가 PASS여야 합니다.
   - `node scripts/build.mjs --check`가 PASS여야 합니다.
   - `src/runtime/scope.mts`에 `// drift`를 붙인 뒤 `node scripts/build.mjs --check`가 FAIL이어야 합니다.
3. `node --test tests/node/mcp-build.test.mjs tests/node/manifest.test.mjs`
4. 빌드 뒤 무변경 통과 확인. O5 분류 1이고, 바꾸지 않은 소비자입니다.
   `node scripts/build.mjs && node --test tests/node/package.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/runtime-core.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/mcp-lifecycle.test.mjs tests/node/mcp-server-process.test.mjs tests/node/release-artifact.test.mjs tests/node/release-artifact-process.test.mjs`
   - 파일 이름이 없으면 Tester가 이름 불일치로 보고합니다. 실패는 기준 분류 규칙을 따릅니다.
5. 깨끗한 사본에서 `src/runtime/scope.mts`에 타입 오류를 넣고 `node tests/node/run-suites.mjs`를 실행합니다. `Build failed; tests not run`과 종료 코드 1로 끝나고 테스트가 시작되지 않아야 합니다. 빌드가 테스트 spawn보다 먼저 실행되는지는 이 결과와 코드로 확인합니다.
6. `npm run check:manifest`, `npm run check:role-policy`

**hold 조건**
- 4번의 무변경 테스트가 빌드 뒤에도 실패하면 Implementer는 테스트를 고치지 않습니다. 실패를 보고하고, Orchestrator가 범위를 판단합니다. spec 6의 "변경" 표기와의 차이는 PJ4를 보십시오.
- G1 뒤 파일 수가 85와 다르면 멈춥니다.

**고정 소비자(조회 근거)**

| 소비자 | 처리 | 근거 |
|---|---|---|
| `manifest.test.mjs` | 변경(테스트 2개 추가) | O5-1 `:111, :163-166` |
| `mcp-build.test.mjs` | 변경 | spec 6 |
| `package.test.mjs` | 변경 없음 | `:39`가 tarball의 `lib/runtime/*`, `shared/skill/runtime/cli.mjs`를 요구합니다. 빌드 뒤 통과해야 하고, Review Focus 3 대상입니다 |
| `runtime-assets.test.mjs` | 변경 없음 | `:8-57`. 작업 트리 `lib/runtime` 기준이라 빌드 뒤 통과합니다 |
| `installed-layout-golden.test.mjs`와 fixture | 변경 없음 | Grep 결과 `command.mjs`/`runtimeHash`/`sha256`을 고정하지 않습니다 |
| `runtime-versions`, `runtime-ts-contract`, `runtime-core`, `runtime-installed-entry`, `tui-package-consumer`, `mcp-lifecycle`, `mcp-server-process`, `release-artifact*` | 변경 없음(빌드 선행. 단 `tui-package-consumer`는 `:65`만 변경) | O5-1, T1 1차 검증 |
| `MANIFEST.sha256` | 변경 | `scripts/`가 매니페스트 루트입니다(`update-manifest.mjs:24`) |

---

### Task T2: 체크아웃 설치·CI·유지보수 문서 ((b) 마무리: B5, B6, B8)

**Files:**
- Modify: `install.command`
- Modify: `.github/workflows/npm-publish.yml`
- Modify: `scripts/deploy.sh`. `npm version` 다음, `node scripts/update-manifest.mjs` 앞에 `node scripts/build.mjs &&`를 넣습니다(로컬 배포가 예전 생성물을 올리는 것을 막음).
- Modify(test): `tests/node/npm-publish-workflow.test.mjs`
- Modify: `README.md`, `README-ko.md`(체크아웃 설치·개발 절차. 위치는 `install.command`, `build-mcp`, `update-runtime-assets`, `npm test`로 검색해 정합니다), `docs/harness-operation.md:574`(Maintenance checks 행, O4)와 `docs/harness-operation-ko.md`의 대응 행
- Modify: `MANIFEST.sha256`(`install.command`가 매니페스트 루트)

**Interfaces:**
- Consumes: T1의 `node scripts/build.mjs [--check]`
- `install.command` 동작(PJ6)
  ```
  set -euo pipefail; SCRIPT_DIR=…; cd 없이 절대경로 사용
  [ -d "$SCRIPT_DIR/node_modules" ] || (cd "$SCRIPT_DIR" && npm ci --ignore-scripts) >&2
  if ! node "$SCRIPT_DIR/scripts/build.mjs" --check >/dev/null 2>&1; then
    log=$(node "$SCRIPT_DIR/scripts/build.mjs" 2>&1) || { status=$?; printf '%s\n' "$log" >&2; exit "$status"; }
  fi
  exec node "$SCRIPT_DIR/bin/arc.mjs" "$@"
  ```
  - 성공한 빌드는 아무것도 출력하지 않습니다. 실패하면 로그를 stderr로 보내고 그 종료 코드로 끝납니다.
  - `npm ci` 출력은 stderr로 보냅니다.
  - 이 형식은 정확한 문구가 아니라 동작 계약입니다.
- `npm-publish.yml`
  - rehearse, release, publish 세 잡에서 `actions/setup-node` 바로 뒤, 첫 `update-manifest --check` 앞에 두 단계를 넣습니다. 이름은 `Install dependencies`(`run: npm ci --ignore-scripts`)와 `Build generated outputs`(`run: node scripts/build.mjs`)입니다.
  - release 잡은 `npm version "$BUMP" …` 다음, `node scripts/update-manifest.mjs` 앞에 `node scripts/build.mjs`를 넣습니다.
  - rehearse 잡도 `if [ -n "$BUMP" ]` 블록 안의 `npm version` 다음에 `node scripts/build.mjs`를 넣습니다(PJ7).
  - publish 잡은 `npm install --global npm@11` 단계와의 순서를 바꾸지 않고, 그 뒤에 두 단계를 넣습니다.
  - release 잡의 `git status` 검사(`:111-119`)는 바꾸지 않습니다.

- [x] **Step 1: 실패하는 테스트**: `tests/node/npm-publish-workflow.test.mjs`
  - `test('each publish job installs and builds before manifest checks')`: rehearse, release, publish의 step `run` 목록에서 `npm ci --ignore-scripts`의 위치 < `node scripts/build.mjs`의 위치 < 첫 `update-manifest.mjs --check`의 위치임을 단언합니다.
  - `test('release rebuilds after the version bump')`: release에서 `npm version` < 두 번째 `node scripts/build.mjs` < `node scripts/update-manifest.mjs`(쓰기)임을 단언합니다. rehearse 블록에서도 같은 순서를 단언합니다.
  - `test('local deploy rebuilds after the version bump')`: `scripts/deploy.sh`에서 `npm version` < `node scripts/build.mjs` < `node scripts/update-manifest.mjs`임을 단언합니다.
  - 기존 `:116` 단계 순서 단언은 새 단계를 반영하도록 고칩니다.
- [x] **Step 2: 실패 확인**: `node --test tests/node/npm-publish-workflow.test.mjs`. FAIL이어야 합니다.
- [x] **Step 3: 구현**: `npm-publish.yml`, `install.command`, 문서를 고칩니다.
  - 문서에는 "체크아웃에서는 `./install.command`가 `npm ci`(없을 때)와 빌드를 실행함(네트워크 필요)"을 적습니다.
  - "개발: `node scripts/build.mjs` → `npm test`. 단일 테스트 파일을 직접 실행할 때는 먼저 `node scripts/build.mjs`"(B7 문서)를 적습니다.
  - 유지보수 명령을 `node scripts/build.mjs`, `node scripts/build.mjs --check`로 바꿉니다.
- [x] **Step 4: 통과 확인**: `node --test tests/node/npm-publish-workflow.test.mjs tests/node/cli.test.mjs`. PASS여야 합니다. `cli.test.mjs`는 바꾸지 않은 채 통과해야 합니다.
- [x] **Step 5**: `node scripts/update-manifest.mjs`를 실행한 뒤 `npm run check:manifest`가 PASS여야 합니다.
- [x] **Step 6 (Orchestrator)**: 수락 뒤 T2 커밋. 이것이 (b) 단계 끝 커밋입니다.

**수락 기준**: AC-B4, AC-B5, AC-B6, AC-X1의 (b) 끝 부분, AC-X2

**필수 Tester 검사**: fresh Tester, task mode.
1. `node --test tests/node/npm-publish-workflow.test.mjs tests/node/cli.test.mjs tests/node/global-config.test.mjs`
   - `global-config.test.mjs`는 `:87`이 `README.md`를 읽습니다.
2. AC-B5
   - T1 방식으로 `$T/t2-clean`에 깨끗한 사본을 만듭니다. `node_modules`와 생성물이 없어야 합니다.
   - `./install.command --version`의 stdout이 `package.json`의 version과 같아야 합니다.
   - 이어서 `node scripts/build.mjs --check`와 `node scripts/update-manifest.mjs --check`가 PASS여야 합니다.
   - 빌드 실패 경로: 사본에서 `src/runtime/scope.mts`에 문법 오류를 넣고 `node_modules`는 둔 채로 실행하면, `./install.command --version`이 0이 아닌 코드로 끝나고 `bin/arc.mjs`가 실행되지 않아야 합니다. version 출력이 없어야 합니다.
3. AC-B4: 로컬 pack 예행. 배포는 하지 않습니다.
   - `<E>`에서 `node scripts/build.mjs && npm run pack:release -- --out-dir $T/rel-head && node scripts/verify-release.mjs --out-dir $T/rel-head --name @yunhozz/arc --version <pkg version>`
   - 기준: T0의 `$T/o1/ref`에서 `npm ci --ignore-scripts` 뒤 `npm run pack:release -- --out-dir $T/rel-base`
   - 비교: `tar -tzf <tgz>`의 정렬된 경로 집합이 같아야 합니다(`diff`).
4. AC-X1 (b) 끝: `<E>`에서 `cooperativeVersions()`의 출력(T0 (iii) 명령)이 T0 기준값과 같아야 합니다. `diff -r <E>/lib/runtime $T/o1/ref/lib/runtime`이 출력 없어야 합니다.
5. `npm run check:manifest`, `npm run check:role-policy`

**hold**: AC-X1이나 AC-B4가 다르면 (a)를 hold하고 원인을 보고합니다.

**고정 소비자**

| 소비자 | 처리 | 근거 |
|---|---|---|
| `npm-publish-workflow.test.mjs` | 변경 | O5-1 `:116` |
| `cli.test.mjs` | 변경 없음 | `:15-21`이 stdout/stderr 동일성을 고정합니다. PJ6로 유지합니다 |
| `fixtures/installed-layout.mjs:26`, `fixtures/platforms/package-root.mjs:30` | 변경 없음 | 파일 이름만 나열합니다 |
| `global-config.test.mjs` | 변경 없음 | README를 읽는 검사입니다. 통과만 확인합니다 |
| `MANIFEST.sha256` | 변경 | `install.command`가 매니페스트 루트입니다 |

---

## (a) 준비: 기준 기록

### Task T3: O12 응답 기록·O7 측정 하네스 (cli 모드)

**Files:**
- Create: `tests/harness/mcp-response-capture.mjs`
- Create: `tests/harness/status-batch-perf.mjs`
- 이 경로는 매니페스트 루트, 패키지 `files`, `run-suites`(`tests/node/*.test.mjs`만 읽음) 밖입니다. 그래서 `MANIFEST.sha256`은 변경 없음입니다(PJ1).

**Interfaces (Produces):**
- `node tests/harness/mcp-response-capture.mjs --root <tree> --work <dir> --out <file>`
  - `<dir>`을 지우고 다시 만듭니다. 자기 자신을 자식 프로세스로 다시 실행하며, 이때 다음 환경을 씁니다.
    - `HOME=<dir>/home`, `TZ=UTC`
    - 격리 Git 환경. `tests/node/fixtures/temp-git-repo.mjs`의 `isolatedGitEnv`와 같은 성격입니다.
    - `GIT_AUTHOR_DATE=GIT_COMMITTER_DATE=2026-01-01T00:00:00Z`
  - `<root>/lib/mcp/tools.mjs`의 `createToolHandler`와 `TOOLS`를 import합니다.
    - `loadRuntime`은 `<root>/lib/runtime/command.mjs` 모듈을 돌려주는 함수입니다. 기준 handler는 그 모듈의 `runWorkflowCommand`를, 새 handler는 `executeWorkflowRequest`를 씁니다.
    - `readCore`는 `{state:'ready', manifest:{schema:1, packageVersion:<root package.json version>, runtimeHash:'harness', policyHash:'harness', files:{}}}`를 돌려주는 stub입니다.
    - `readConfig`는 `{enabled:true, homes:{claude,codex,gemini,grok → <dir>/home/.<p>}, env:{}, packageVersion}`을 돌려줍니다.
  - 고정 시나리오를 실행합니다.
    - valid: 16개 도구마다 1개 이상입니다. view가 있는 도구는 summary와 full을 모두 실행합니다. 라우팅 도구는 라우팅 미구성 상태의 결과를 기록합니다.
    - invalid: 도구마다 상대 `cwd`, 잘못된 `workflow`, 허용되지 않은 input 키, 필수 input 누락 가운데 해당하는 것을 기록합니다.
  - 출력은 `[{case, kind:'valid'|'invalid', tool, params, text, isError, meta}]` JSON입니다.
  - `text`는 정규화합니다. ISO-8601 문자열은 `<iso>`로, UUID는 처음 나온 순서대로 `<uuid#n>`으로, `<dir>` 경로는 `<work>`로 바꿉니다. 키 이름이 `/(At|Time)$/`이고 값이 1e12보다 큰 숫자이면 `<epoch>`로 바꿉니다. `runtimeHash` 키의 `sha256:` 값은 `<runtimeHash>`로 바꿉니다(PJ2).
- `node tests/harness/mcp-response-capture.mjs --compare <a> <b>`
  - 종료 코드 0이 되는 조건
    - 같은 `case` 집합
    - valid는 `text`, `isError`, `meta`가 바이트 단위로 같음
    - invalid는 결과 JSON의 `decision`, `ruleIds`, `reasonCode`, `exitCode`(meta)와 `isError`가 같음(AC-A2)
  - 차이가 있으면 종료 코드 1이고, 다른 case 목록을 출력합니다.
- `node tests/harness/status-batch-perf.mjs --root <tree> --work <dir> --mode cli --runs 3 --out <file>`
  - capture와 같은 격리 환경과 handler 방식으로, temp git 저장소에 워크플로 4개(`perf-1`…`perf-4`)를 만듭니다.
  - 상태 파일이 각각 256 KiB 이상이 될 때까지 같은 결정적 순서로 유효한 `record`를 반복합니다(PJ9).
  - 측정: `node <root>/lib/runtime/cli.mjs status --cwd <repo> --workflow perf-N` 4개를 동시에 spawn합니다. 첫 spawn부터 마지막 종료까지의 wall time과 stdout 바이트 합계를 run마다 기록합니다.
  - 출력은 `{mode, runs:[{ms, bytes}], medianMs, medianBytes, stateBytes:[…], machine:{cpuModel, cpus, totalmem, node}}`입니다.
  - 256 KiB에 도달하지 못하면 종료 코드 3으로 끝나고, 사유를 출력합니다.
- `--mode batch`와 `--compare`는 TA3에서 추가합니다(아래).

- [x] **Step 1**: 두 스크립트를 작성합니다. 위 계약을 따르고 내부 구조는 spec 13의 재량입니다.
- [x] **Step 2**: 결정성을 확인합니다. `<E>`를 대상으로 capture를 두 번 실행하고 `--compare`가 종료 코드 0이어야 합니다. 동시에 `cmp` 두 파일도 같아야 합니다.
- [x] **Step 3**: `status-batch-perf.mjs --mode cli --runs 1`을 `<E>`에서 실행하면 종료 코드 0이고, `stateBytes`가 모두 262144 이상이어야 합니다.
- [x] **Step 4 (Orchestrator)**: Implementer 보고 뒤 T4를 배정합니다. T3 Tester는 T4 결과가 나온 뒤 배정합니다.
- [x] **Step 5 (Orchestrator)**: 수락 뒤 T3 커밋

**수락 기준**
- 하네스가 결정적입니다.
- `<E>`(runtime이 기준과 같은 시점) capture와 T4의 기준 capture를 `--compare`하면 종료 코드 0이고 `cmp`도 같습니다. 이것으로 정규화가 충분함을 증명합니다.

**필수 Tester 검사**: fresh Tester, task mode.
1. `node scripts/build.mjs && node tests/harness/mcp-response-capture.mjs --root <E> --work $T/o12-head-work --out $T/o12-head.json && node tests/harness/mcp-response-capture.mjs --compare $T/o12-base.json $T/o12-head.json && cmp $T/o12-base.json $T/o12-head.json`
2. 같은 명령을 한 번 더 실행해 `$T/o12-head2.json`를 만들고 `cmp`(결정성)
3. `node tests/harness/status-batch-perf.mjs --root <E> --work $T/o7-head-work --mode cli --runs 1 --out $T/o7-head-cli.json`의 종료 코드가 0이어야 합니다.

**hold**
- 1이나 2가 다르면 TA1 이후를 hold합니다. 정규화 보강은 T3 Implementer가 다시 하고, 그러면 T4를 다시 실행합니다.
- T3 내용이 바뀌면 T4 결과는 무효입니다.

**고정 소비자**: 없음. 새 파일이고 다른 코드가 참조하지 않습니다.

### T4: O12 기준 응답과 O7 기준선 기록 (Baseline mode)

- **수행**: fresh Tester, `mode: baseline`. 코드 변경과 커밋은 없습니다.
- **Baseline mode 조건**(verification-common)
  - AC-A2(바이트 비교)와 AC-A4(O7 비교)는 변경 전 출력과의 비교를 요구합니다.
  - 기준 출력을 나중에 만들면 TA2 수락(AC-A2)과 TV2를 막게 됩니다. 그래서 "나중 생성이 태스크 수락을 막음" 조건에 해당합니다.
  - 추가로 spec BC1과 7.1이 (a) 코드 변경 전 측정을 요구합니다.
- **선행**
  - T3 Implementer 보고 완료. `<E>`에 하네스 파일이 있어야 합니다.
  - Orchestrator가 기준 worktree `B`(`<git-common-dir>/arc/base/<workflow>`, `6680a323` detached)를 준비하고, 그 안에서 `npm ci --ignore-scripts`를 실행해 둡니다. 경로와 준비 상태는 brief에 적습니다.
- **명령**(cwd `B`). 출력은 `$T`에만 씁니다. 시작과 끝에 `git status --porcelain`을 기록합니다.
  1. `node <E>/tests/harness/mcp-response-capture.mjs --root B --work $T/o12-base-work --out $T/o12-base.json`의 종료 코드가 0이어야 합니다.
  2. `node <E>/tests/harness/status-batch-perf.mjs --root B --work $T/o7-base-work --mode cli --runs 3 --out $T/o7-base.json`의 종료 코드가 0이어야 합니다. 참고값은 약 2.6초입니다.
- **증거**: 두 파일 경로, 종료 코드, `medianMs`, `medianBytes`, `machine`. 같은 머신을 확인하는 데 씁니다.
- **hold**: 환경 차단(포트, 네트워크, 샌드박스)이면 보고만 합니다. 이때 TA1 이후가 hold됩니다.

---

## (a) 단계: MCP 일원화와 CLI 의존 제거

### Task TA1: 코어 API `executeWorkflowRequest` 추가 (A7, J24–J28. argv는 모든 명령을 기존과 같게 처리)

**Files:**
- Modify: `src/runtime/command.mts`
- Create(test): `tests/node/runtime-api.test.mjs`(AC-A9, AC-A10의 API 부분)
- Create(test): `tests/node/runtime-version-transition.test.mjs`(AC-X3)
- Modify(fixture): `tests/node/fixtures/runtime-exports.json`. `command.mjs`의 export에 `executeWorkflowRequest`를 추가합니다. `cli.mjs`는 변경 없음입니다.
- Modify(test): `tests/node/runtime-cli.test.mjs`의 `generated entry export sets are unchanged`(`:111-113`)만 고칩니다. `command`는 `['executeWorkflowRequest','runWorkflowCommand']`, `cli`는 `['runWorkflowCommand']`를 기대합니다. 다른 테스트는 바꾸지 않습니다.
- Modify: `MANIFEST.sha256`(생성된 `lib/runtime/command.mjs`와 `shared/skill/runtime/command.mjs`의 해시)

**Interfaces (Produces, `src/runtime/command.mts`):**
```ts
export type WorkflowRequest={command:string;cwd:unknown;workflowId?:unknown;slug?:unknown;input?:JsonInput};
export type WorkflowResponse={exitCode:0|1|2|3;result:Dict};
export async function executeWorkflowRequest(request:WorkflowRequest,options?:{env?:NodeJS.ProcessEnv}):Promise<WorkflowResponse>;
export async function runWorkflowCommand(args:string[],io?:CommandIo):Promise<number>; // TA1: 모든 명령을 argv→request로 바꿔 위 API 호출
```
- `command` 값: `init`, `record`, `status`, `reconcile`, `prepare`, `result`, 라우팅 8개, `handoff-record write`, `handoff-record save-revision`
- 판정 순서와 결과. 현재 `command.mts:22-166`의 결과를 그대로 유지합니다.
  1. `request`가 객체가 아니거나 `command`가 목록에 없으면 hold `cooperative.error`, exitCode 1입니다. 현재의 'Expected workflow command'와 같습니다(PJ10).
  2. 라우팅 명령이고 `(options.env ?? process.env).ARC_BRIDGE_CHILD`가 truthy이면, 현재 `:102`의 거부 결과(`workflowId:null`, message 포함)와 exitCode 2를 돌려줍니다(J26).
  3. 라우팅 입력 검증
     - `cwd`: 없으면 `cwd missing`, `absolute()`가 아니면 `cwd invalid_value`입니다.
     - `workflowId`: `validateWorkflowId` 실패면 `workflow invalid_value`입니다. 없고 명령이 `routing-status`나 `cleanup-dispatches`가 아니면 `workflow missing`입니다.
     - 필드 이름(`cwd`, `workflow`, `input`)과 `expected` 문구는 현재 argv 경로와 같게 둡니다.
     - `slug`가 `undefined`가 아니면 `slug not_allowed`입니다(PJ10).
     - 문제가 있으면 `{workflowId, ...invalidRoutingRequest({}, problems)}`와 exitCode 2입니다.
     - 그다음 `:125-160`의 입력 키 검사와 dispatch를 거칩니다. `input===undefined`는 현재의 빈 stdin과 같습니다. `cleanup-dispatches`는 허용하고, 그 밖에는 `input invalid_value 'one JSON object on stdin'`입니다.
  4. cooperative
     - `validateWorkflowId(workflowId)`. 실패하면 throw합니다.
     - `cwd`가 문자열이고 절대·정규화 경로여야 합니다(`:111`).
     - `slug!==undefined`이면 throw합니다.
     - `status`인데 `input!==undefined`이면 throw하고, `status`가 아닌데 `input===undefined`이면 throw합니다.
     - 그다음 `:161`입니다.
  5. handoff
     - `absolute(cwd)`, `slug`가 문자열인지, `workflowId===undefined`인지 확인합니다.
     - 이어서 `:39-48`의 입력 검사와 실행을 합니다.
     - 실패 결과는 `:52-55`(write만 `fallback:'inline'`)와 exitCode 1입니다.
  6. 결과
     - 라우팅은 `{workflowId:routingWorkflowId, ...result}`입니다. `start-host-service`는 `shapeStartHostServiceResult`를 적용합니다.
     - exitCode는 deny 2, hold 3, 그 밖은 0입니다.
     - 예외는 `:164`의 결과와 exitCode 1입니다.
- TA1의 `runWorkflowCommand`
  - 현재 argv 해석(`routingOptions`, cooperative 옵션 루프, handoff 옵션 루프, stdin 읽기)은 어댑터에 남깁니다.
  - 해석이 성공하면 request를 만들어 `executeWorkflowRequest(request, {env: io.env})`를 호출합니다. 결과를 `JSON.stringify(result)+'\n'`으로 쓰고 exitCode를 돌려줍니다.
  - stdin은 JSON.parse 실패(SyntaxError)이면 `input=undefined`로 넘깁니다. 비라우팅이나 SyntaxError가 아닌 오류는 현재와 같은 예외 결과입니다.
  - 가드 판정은 API에만 있습니다. 어댑터는 라우팅 명령이고 `io.env`(없으면 `process.env`)에 `ARC_BRIDGE_CHILD`가 있으면 argv 해석 전에 `executeWorkflowRequest({command}, {env})`를 호출해 그 결과를 씁니다. 그래서 옵션이 빠진 `['routing-status']`도 지금처럼 가드 결과를 냅니다(`runtime-cli.test.mjs:115-121`, PJ10).

- [x] **Step 1: 특성 테스트 먼저(HEAD에서 통과)**: `tests/node/runtime-api.test.mjs`에 표 기반 케이스를 작성합니다.
  - 각 케이스를 우선 `runWorkflowCommand` argv로 실행해 `{decision, ruleIds, reasonCode, invalidFields의 field/problem 목록, exitCode}`를 기대값으로 고정합니다.
  - 케이스
    - R1 `prepare-dispatch` cwd `rel/p`
    - R2 cwd `/tmp/a/../b`
    - R3 workflow `Bad ID!`
    - R4 `observe`에서 workflow 없음
    - R5 `routing-status`에서 workflow 없음. workflow 문제가 없어야 합니다
    - R6 `cancel` input 없음 → `input invalid_value`
    - R7 `cleanup-dispatches` input 없음 → input 문제 없음
    - R8 `cancel` input `{hostPlatform, executionEnvironment, extra}` → `dispatchId missing`, `extra not_allowed`
    - C1 `status` 상대 cwd → hold `cooperative.error` 1
    - C2 `record` workflow `Bad ID!` → 1
    - C3 `record` input 없음 → 1
    - C4 `status` input `{}` → 1
    - H1 `handoff-record write` 상대 cwd → `handoff_write_failed`, `fallback:'inline'`, 1
    - H2 write slug 없음 → 같음
    - H3 `save-revision` input `{sourcePath:'x'}` → `handoff_write_failed`, `fallback` 없음, 1
    - U1 `bogus` → hold `cooperative.error` 1
  - 실행: `node --test tests/node/runtime-api.test.mjs`. HEAD에서 PASS여야 합니다.
- [x] **Step 2: API 케이스 추가(실패)**
  - 같은 표를 `executeWorkflowRequest({command, cwd, workflowId, slug, input})`로 실행했을 때 같은 기대값인지 단언합니다. argv 옵션 오류 전용 케이스(R-argv: `--bogus` 옵션)는 argv에만 둡니다.
  - `test('bridge child guard rejects routing through the API')`: `executeWorkflowRequest({command:'routing-status', cwd:<abs>}, {env:{ARC_BRIDGE_CHILD:'1'}})`의 결과가 `exitCode===2`, `decision==='deny'`, `result.workflowId===null`이어야 합니다. `status` cooperative 명령은 같은 env에서 가드 결과가 아니어야 합니다(AC-A10).
  - `test('valid commands return the same result as argv')`: temp git repo에서 `init` → `status` → `record` 각각을 argv와 API로 실행합니다. 두 번째 실행은 별도 workflow ID로 해서 결과의 `JSON.stringify` 동일성을 workflowId 치환 뒤 단언합니다.
  - `node --test tests/node/runtime-api.test.mjs`: FAIL이어야 합니다(export 없음).
- [x] **Step 3: AC-X3 테스트(실패 또는 통과 기록)**: `tests/node/runtime-version-transition.test.mjs`
  - `test('hash-only version change asks for a version transition')`
    - temp repo에서 `executeWorkflowRequest`로 plan 모드 워크플로를 만들고, 막는 항목이 없게 계획 단계를 완료합니다. 입력 형식은 `verification.mts:26-63`과 기존 cooperative 테스트 fixture를 따릅니다.
    - 저장된 state의 `versions.runtimeHash`를 `'sha256:'+'0'.repeat(64)`로 바꿉니다(스키마가 `sha256:` 접두사를 요구함). 이것이 이전 버전의 모사입니다.
    - `status` 결과가 `decision==='hold'`, `ruleIds` ⊇ `['cooperative.versions']`, `versionChange` 존재, `nextActions` deepEqual `['record-version-transition']`이고, `incompatible-version`이 없어야 합니다.
  - `test('approved version-transition record is allowed')`: 이어서 승인과 함께 `version-transition`을 기록하면 `decision==='allow'`이고 `ruleIds`에 `cooperative.version-transition`이 있어야 합니다.
  - 이 테스트는 기존 동작을 고정하므로 HEAD에서도 통과할 수 있습니다. 통과 여부를 기록합니다.
- [x] **Step 4: 구현**: Interfaces대로 `executeWorkflowRequest`를 추가하고 `runWorkflowCommand`를 어댑터로 바꿉니다. `fixtures/runtime-exports.json`의 `command.mjs` 항목에 `executeWorkflowRequest`를 추가합니다. 순서는 `runtime-cli.test.mjs:112`의 비교 방식을 따릅니다.
- [x] **Step 5: 통과 확인**: `node scripts/build.mjs && node --test tests/node/runtime-api.test.mjs tests/node/runtime-version-transition.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-ts-contract.test.mjs`. PASS여야 합니다.
- [x] **Step 6**: `node scripts/update-manifest.mjs`를 실행하고 `npm run check:manifest`가 PASS여야 합니다.
- [x] **Step 7 (Orchestrator)**: 수락 뒤 커밋

**수락 기준**: AC-A9, AC-A10(API), AC-X3. argv 경로의 모든 기존 테스트가 무변경으로 통과합니다(동작 보존). AC-X2.

**필수 Tester 검사**: fresh Tester, task mode.
1. `node scripts/build.mjs && node --test tests/node/runtime-api.test.mjs tests/node/runtime-version-transition.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/runtime-handoff-record.test.mjs tests/node/runtime-git.integration.test.mjs tests/node/mcp-tools.test.mjs tests/node/management-workflow.test.mjs`
   - argv에 기대는 테스트가 무변경으로 통과해야 합니다. O5-2.
2. `node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs`, `node --test tests/node/role-bridge-resume.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/native-host-service.test.mjs`
   - 앞의 두 파일은 run-suites의 SERIAL 대상이고, 나머지는 argv 소비자입니다.
3. `node tests/harness/mcp-response-capture.mjs --root <E> --work $T/o12-ta1-work --out $T/o12-ta1.json && node tests/harness/mcp-response-capture.mjs --compare $T/o12-base.json $T/o12-ta1.json`
   - MCP는 아직 argv 경로입니다. 어댑터가 동작을 보존하는지 확인합니다.
4. `npm run check:manifest`, `npm run check:role-policy`

**hold**: 1–3에서 기존 테스트가 실패하면 동작 보존이 깨진 것입니다. TA2 이후를 hold합니다.

**고정 소비자**

| 소비자 | 처리 | 근거 |
|---|---|---|
| `fixtures/runtime-exports.json:72-74` | 변경 | O5. `runtime-cli.test.mjs:112`가 deepEqual합니다 |
| `runtime-ts-contract.test.mjs:4` | 변경 없음 | fixture를 읽습니다. 실패하면 hold합니다 |
| `runtime-cli.test.mjs` | `:111-113` export 단언만 변경(TA6에서 추가 변경) | O5-2. export 집합을 직접 선언합니다 |
| `MANIFEST.sha256` | 변경 | 생성물 해시 |
| `runtimeHash` | 바뀜(브랜치 중간값). AC-X1은 (a) 끝에서만 비교합니다 | spec 4.5 |

---

### Task TA2: MCP 호출 경로를 코어 API로 교체 (A2, J19, J27, J30)

**Files:**
- Modify: `src/mcp/config.mts`. `runtimeCorePaths(userHome)`가 `{root, manifest, command: <root>/command.mjs}`를 돌려주고, `cli` 키를 지웁니다(PJ8).
- Modify: `src/mcp/tools.mts`
- Modify(test): `tests/node/mcp-tools.test.mjs`, `tests/node/mcp-activity.test.mjs`(`:184, 221` 스텁), `tests/node/mcp-env.test.mjs`(`:40-41` 가짜 코어)
- Modify: `MANIFEST.sha256`(`lib/mcp`)

**Interfaces:**
- Consumes: TA1의 `executeWorkflowRequest(request, {env})`, `WorkflowResponse`
- Produces(`tools.mts`)
  ```ts
  interface RuntimeModule { executeWorkflowRequest(request: {command: string; cwd: string; workflowId?: string; slug?: string; input?: unknown}, options: {env: Record<string, string>}): Promise<unknown>; }
  interface ToolDefinition { name; command: string /* 'init' | … | 'handoff-record write' */; workflow; slug; input; view; description? }
  type DenyReason = 'mcp_long_wait_unsupported';
  export function createToolHandler({readConfig, loadRuntime, readCore, userHome, onCall, observeWaitLimitMs}): (toolName, params) => Promise<ToolResponse>;
  async function runRuntime(runtime: RuntimeModule, request, env): Promise<{exitCode: number; result: Record<string, unknown>} | ToolResponse /* serverFailure */>; // TA3도 사용
  ```
- 동작
  - `createRuntimeLoader`는 `runtimeCorePaths(userHome).command`를 import하고, `executeWorkflowRequest` 함수가 있는지 확인합니다. 없으면 `TypeError('Missing executeWorkflowRequest export')`입니다.
  - 요청은 `{command: tool.command, cwd: params.cwd, workflowId: tool.workflow ? params.workflow : undefined, slug: tool.slug ? params.slug : undefined, input: tool.input ? params.input : undefined}`, env는 `{...config.env}`입니다(PJ13).
  - `runRuntime`
    - throw → `runtime_threw`
    - 응답이 객체가 아니거나, `exitCode`가 0–3 정수가 아니거나, `result`가 `isRecord`가 아니거나, `JSON.stringify`가 throw하면 → `runtime_output_invalid`
    - 그 밖에는 `JSON.parse(JSON.stringify(result))`로 정규화합니다.
  - view 처리는 기존과 같습니다.
  - 삭제 대상: `buildCommandArgs`, `RuntimeIO`, `readRuntimeResult`, `CLI_ONLY_COMMANDS`, `cliOnly`, `'mcp_cli_only_command'`
  - `VIEW_SENTENCE`와 `arc_status` 설명의 `complete CLI result`는 `complete runtime result`로 바꿉니다(`:84, :94`).
  - `mcp_long_wait_unsupported`의 문구와 `INPUT_GUIDES.arc_observe`의 "Above the platform limit use the CLI."는 유지합니다.
  - 내부 함수 이름 `cliResult`는 유지합니다(PJ14).
- [x] **Step 0: 소비자 확인**: `rg -n "runtimeCorePaths\(" src lib scripts tests`를 실행합니다. `src/mcp` 밖에서 `.cli`를 쓰는 곳이 있으면 멈추고 Orchestrator에게 보고합니다. spec은 `lib/installer`를 변경 없음으로 정했기 때문입니다.
- [x] **Step 1: 실패하는 테스트**: `tests/node/mcp-tools.test.mjs`
  - `test('runtime loader imports core command.mjs and requires executeWorkflowRequest')`: 로더 URL이 `/command.mjs`로 끝나고, export가 없으면 `runtime_unavailable`이어야 합니다. `:571`, `:589`를 바꿉니다.
  - `test('tools call executeWorkflowRequest with structured requests')`: 스텁이 받은 request를 단언합니다.
    - `arc_record` → `{command:'record', cwd, workflowId:'W', slug:undefined, input:{…}}`
    - `arc_handoff_record_write` → `{command:'handoff-record write', workflowId:undefined, slug:'s'}`
    - `arc_status` → `input:undefined`
    - env는 `config.env`의 복사본입니다.
  - `test('invalid runtime responses map to runtime_output_invalid')`: `{exitCode:4}`, `{exitCode:0, result:[]}`, `null`, 순환 객체 결과 각각에서 `serverError.code==='runtime_output_invalid'`여야 합니다.
  - `test('result is JSON-normalized before summarizing')`: 스텁이 `{decision:'allow', x:undefined, state:{…}}`를 돌려줄 때 `arc_status` summary의 `omitted`에 `x`가 없어야 합니다.
  - 기존 `:23, :91`(CLI_ONLY_COMMANDS), `:156`(buildCommandArgs), `:510-520`(cliOnly), `:1001-1002`(문구), `:391-435`(`runWorkflowCommand` 스텁)는 새 계약으로 바꿉니다.
  - `direct()`(`:54-58`)와 `:259-262, :496, :505, :1119-1217`의 argv 호출은 `executeWorkflowRequest`로 옮깁니다.
  - `mcp-activity.test.mjs`와 `mcp-env.test.mjs`의 스텁과 가짜 코어를 `command.mjs`/`executeWorkflowRequest`로 바꿉니다.
- [x] **Step 2: 실패 확인**: `node scripts/build.mjs && node --test tests/node/mcp-tools.test.mjs`. FAIL이어야 합니다.
- [x] **Step 3: 구현**: config와 tools를 Interfaces대로 바꿉니다.
- [x] **Step 4: 통과 확인**: `node scripts/build.mjs && node --test tests/node/mcp-tools.test.mjs tests/node/mcp-activity.test.mjs tests/node/mcp-env.test.mjs tests/node/mcp-lifecycle.test.mjs tests/node/mcp-server-process.test.mjs`. PASS여야 합니다.
- [x] **Step 5**: `node scripts/update-manifest.mjs`, `npm run check:manifest`
- [x] **Step 6 (Orchestrator)**: 수락 뒤 커밋

**수락 기준**: AC-A2(capture 비교), AC-A8의 `src/mcp` 부분, AC-X2

**필수 Tester 검사**: fresh Tester, task mode.
1. Step 4의 명령
2. `node tests/harness/mcp-response-capture.mjs --root <E> --work $T/o12-ta2-work --out $T/o12-ta2.json && node tests/harness/mcp-response-capture.mjs --compare $T/o12-base.json $T/o12-ta2.json`. 종료 코드 0이어야 합니다(AC-A2).
3. 검색(AC-A8 일부)
   - `rg -n "runWorkflowCommand|'--cwd'|'--input'|'--workflow'|'--slug'" src/mcp`가 결과 없어야 합니다.
   - `rg -n "cli\.mjs" src/mcp`의 결과는 `RUNTIME_CORE_MODULES`의 모듈 목록 항목(`tools.mts`) 하나뿐이어야 합니다(PJ8).
4. `npm run check:manifest`, `npm run check:role-policy`

**hold**: 2가 다르면 TA3 이후를 hold합니다.

**고정 소비자**

| 소비자 | 처리 | 근거 |
|---|---|---|
| `mcp-tools.test.mjs` | 변경 | O5-2와 O5-3 |
| `mcp-activity.test.mjs` | 변경 | O5-3 `:184, 221` |
| `mcp-env.test.mjs` | 변경 | O5-3 `:40-41` |
| `mcp-lifecycle`, `mcp-server-process` | 변경 없음 | 서버 수준 동작이 같습니다 |
| `MANIFEST.sha256` | 변경 | — |

---

### Task TA3: `arc_status_batch` 도구 (A3, J8)와 O7 batch 측정 모드

**Files:**
- Modify: `src/mcp/tools.mts`, `src/mcp/server.mts`(`:199-203` 등록)
- Modify(test): `tests/node/mcp-tools.test.mjs`
- Modify: `tests/harness/status-batch-perf.mjs`(`--mode batch`, `--compare`)
- Modify: `MANIFEST.sha256`

**Interfaces:**
- Consumes: TA2의 `runRuntime`, `createToolHandler`
- Produces
  ```ts
  export const STATUS_BATCH_TOOL: Readonly<{name: 'arc_status_batch'; description: string}>;
  export function statusBatchInputSchema(): {type:'object'; additionalProperties:false; required:['platform','cwd','items'];
    properties:{platform:{enum}; cwd:{type:'string',minLength:1}; items:{type:'array', items:{type:'object'}}; view:{enum:['summary','full']}}};
  // INPUT_GUIDES.arc_status_batch: item 안내 {workflow: string, cwd?: string}, 1–20개 (설명 문구는 재량)
  ```
  - `createToolHandler`가 돌려주는 함수는 `toolName==='arc_status_batch'`를 처리합니다.
  - 순서는 `execute`와 같은 공통 검사(disabled → platform → core state → version mismatch → loadRuntime)를 한 번만 하는 것입니다. 이 검사는 공유 함수로 뽑습니다.
  - 입력 판정은 handler가 합니다(PJ16). 위반이 있으면 `cliResult(2, {workflowId:null, decision:'deny', reasonCode:'invalid_request', message, invalidFields:[{field, problem, expected}]})`입니다.
    - `items`가 배열이 아니거나 길이가 1–20이 아님 → `items invalid_value '1-20 items'`
    - 항목이 객체가 아니거나, `workflow`가 문자열이 아니거나, `cwd`가 있는데 문자열이 아니거나, 다른 키가 있음 → `items[i]…`
    - `(workflow, cwd ?? params.cwd)` 중복 → `items[i] invalid_value 'unique workflow and cwd'`
  - 실행은 `Promise.all(items.map(...))`입니다. 각 항목의 요청은 `{command:'status', cwd: item.cwd ?? params.cwd, workflowId: item.workflow}`이고 env는 `{...config.env}`입니다. view가 `full`이 아니면 `summarizeStatus`를 적용합니다.
  - 항목은 status worker 풀에서 실행합니다(PJ19). 코어의 status는 `spawnSync` git 호출과 상태 전체 정규식 검사로 이벤트 루프를 막기 때문에, 한 스레드에서는 `Promise.all`로도 겹쳐 돌지 않습니다(O7 사전 측정: 항목당 약 62 ms, 4개 247.6 ms).
    - 풀은 `src/mcp/tools.mts` 안에 둡니다. 새 파일을 만들지 않습니다. worker는 `new Worker(<code>, {eval: true})`로 만들고, 코어 `runtimeCorePaths(userHome).command`를 동적 import해 `executeWorkflowRequest(request, {env})`를 호출한 뒤 응답을 돌려줍니다.
    - 크기는 `min(4, os.availableParallelism())`이고, 첫 batch 호출에서 만들어 서버가 살아 있는 동안 재사용합니다. worker는 `unref()`해 프로세스 종료를 막지 않습니다.
    - 풀은 만들 때 확인한 `runtimeHash`에 묶입니다. 공통 검사에서 확인한 hash가 다르면 풀을 종료하고 새로 만듭니다.
    - worker가 돌려준 응답은 메인 스레드에서 `runRuntime`과 같은 검증과 JSON 정규화를 거칩니다(같은 함수를 쓰도록 검증부를 나눔).
    - worker가 throw하거나 error·exit로 끝나면 그 항목만 `serverError.code==='runtime_threw'`입니다. 죽은 worker는 교체합니다.
    - 서버 종료(`startArcMcpServer`의 close)에서 풀을 종료합니다.
    - 테스트가 스텁 런타임을 쓸 수 있도록, 항목 실행기를 바꾸는 주입점(예: `createToolHandler`의 선택 옵션)을 둡니다. 주입이 없고 기본 로더를 쓸 때 worker 풀을 씁니다. 형태는 재량입니다.
  - 항목 결과는 `{workflow, cwd, exitCode, result}`이고, 실패 항목은 `{workflow, cwd, serverError:{code, message}}`입니다.
  - 응답은 `cliResult(0, {view: params.view ?? 'summary', items})`입니다.
  - `server.mts`는 `TOOLS` 등록 옆에 `STATUS_BATCH_TOOL`을 `statusBatchInputSchema()`와 guide로 등록합니다. 기존 `arc_status`는 바꾸지 않습니다.
- 하네스
  - `status-batch-perf.mjs --mode batch`
    - 같은 워크플로 생성기를 씁니다.
    - `<root>/lib/mcp/server.mjs`의 `startArcMcpServer`를 temp ARC home(설치된 코어 `<dir>/home/.arc/runtime`과 config·token)으로 `127.0.0.1` 임시 포트에서 띄웁니다. 코어 설치 방법은 재량이고 설치기 함수를 재사용할 수 있습니다.
    - fetch 기반 MCP Streamable HTTP 세션(`initialize` → `notifications/initialized`)을 엽니다. 그다음 `tools/call arc_status_batch`(4개 항목, summary)의 왕복 시간만 run마다 잽니다.
    - `bytes`는 도구 응답 text의 UTF-8 바이트입니다.
  - `--compare <base.json> <batch.json>`: `medianMs(batch) <= medianMs(base)`이고 `medianBytes(batch) <= medianBytes(base)`이면 종료 코드 0, 아니면 1입니다. `machine`이 다르면 종료 코드 3입니다(PJ9).

- [x] **Step 1: 실패하는 테스트**: `mcp-tools.test.mjs`
  - `test('arc_status_batch returns per-item status equal to arc_status')`: 실제 런타임(`direct` 준비)에 워크플로 2개를 만듭니다. summary와 full 각각에서 `items[i].result`가 같은 view의 `arc_status` 응답 `result`와 deepEqual이어야 합니다(AC-A3).
  - `test('arc_status_batch rejects 0, 21 and duplicate items')`: 세 경우 모두 `exitCode===2`, `result.reasonCode==='invalid_request'`, `isError===false`여야 합니다.
  - `test('one failing item does not affect others')`: 스텁이 항목 하나에서 throw하면 그 항목만 `serverError.code==='runtime_threw'`이고 다른 항목에는 `result`가 있어야 합니다.
  - `test('batch applies server checks once')`: disabled config면 `server_disabled` 한 번이고, 런타임 호출이 0회여야 합니다.
  - `test('items[].cwd overrides the top-level cwd')`
  - `test('batch runs items in status workers against the installed core')`: 설치된 코어(실제 `command.mjs`)로 기본 경로를 실행해 결과가 `arc_status`와 같고, 항목이 worker에서 실행됐음을 확인합니다(확인 방법은 재량).
  - `test('a crashed status worker fails only its item and is replaced')`
  - `test('server close terminates status workers')`
- [x] **Step 2**: FAIL을 확인합니다.
- [x] **Step 3**: 구현합니다(도구, 등록, 하네스 batch와 compare).
- [x] **Step 4**: `node scripts/build.mjs && node --test tests/node/mcp-tools.test.mjs tests/node/mcp-server-process.test.mjs`. PASS여야 합니다. `node tests/harness/status-batch-perf.mjs --root <E> --work $T/o7-ta3-work --mode batch --runs 1 --out $T/o7-ta3.json`의 종료 코드가 0이어야 합니다.
- [x] **Step 5**: `node scripts/update-manifest.mjs`, `npm run check:manifest`
- [x] **Step 6 (Orchestrator)**: 수락 뒤 커밋

**수락 기준**: AC-A3, AC-X2. AC-A4(O7)는 TV2에서 판정합니다. 측정은 (a) 끝에서 합니다.

**필수 Tester 검사**: fresh Tester, task mode.
1. Step 4의 두 명령
2. `node tests/harness/mcp-response-capture.mjs --compare $T/o12-base.json <TA3 시점 capture>`. 기존 16개 도구가 변하지 않았는지 확인합니다.
3. `npm run check:manifest`, `npm run check:role-policy`
4. 사전 측정(판정 아님): `status-batch-perf.mjs --mode batch --runs 3`과 `--compare $T/o7-base.json`의 결과를 기록합니다. AC-A4 판정은 TV2입니다.

**고정 소비자**: `mcp-tools.test.mjs`(변경), `mcp-server-process.test.mjs`(변경 없음. 등록 도구 수를 단언하면 변경하고 보고합니다. 근거는 server 등록 목록 `:199-203`), `MANIFEST.sha256`(변경)

---

### Task TA4: 관리 기능 워크플로 실행을 API로 (A8, J29)

**Files:**
- Modify: `lib/management/workflow.mjs`
  - `:6`의 import를 `{executeWorkflowRequest}`로 바꿉니다.
  - `executeWorkflow`(`:46-51`)는 `const {exitCode, result} = await executeWorkflowRequest({command: prepared.command, cwd: prepared.cwd, workflowId: prepared.workflowId, input: prepared.command === 'status' ? undefined : prepared.input}); return workflowView(result, exitCode);`입니다.
  - `prepareWorkflow`와 `workflowView`는 바꾸지 않습니다.
- Modify(test): `tests/node/management-workflow.test.mjs`
- Modify: `MANIFEST.sha256`

- [x] **Step 1: 특성 테스트(HEAD에서 통과)**: `test('executeWorkflow returns the pinned workflowView for init, status and record')`. temp repo에서 `prepareWorkflow` → `executeWorkflow`로 `init`, `status`, `record`를 실행하고 각 `workflowView` 전체를 deepEqual로 고정합니다. 고정 필드는 `code`, `decision`, `ruleIds`, `nextActions`, `tasks`, `unresolved`, `revision`이고, target은 `prepared.target`과 같아야 합니다. 거부 입력 1건(`error` 문구 고정)도 포함합니다. HEAD에서 PASS여야 합니다.
- [x] **Step 2**: `test('executeWorkflow does not use runWorkflowCommand')`: `rg`로 확인하는 정적 테스트 대신 소스 문자열 검사를 씁니다. `fs.readFileSync('lib/management/workflow.mjs')`에 `runWorkflowCommand`가 없어야 합니다. FAIL이어야 합니다.
- [x] **Step 3**: 구현합니다.
- [x] **Step 4**: `node scripts/build.mjs && node --test tests/node/management-workflow.test.mjs`. PASS여야 합니다.
- [x] **Step 5**: `node scripts/update-manifest.mjs`, `npm run check:manifest`
- [x] **Step 6 (Orchestrator)**: 수락 뒤 커밋

**수락 기준**: AC-A11, AC-A8(`workflow.mjs`), AC-X2
**필수 Tester 검사**: Step 4 명령, `npm run check:manifest`, `npm run check:role-policy`
**고정 소비자**: `management-workflow.test.mjs:4-6`(변경. O5-4), `MANIFEST.sha256`(변경). 관리 MCP 도구 테스트는 변경 없음입니다(`workflow.mjs`의 결과가 같음).

---

### Task TA5: TUI가 실행 중인 브리지를 직접 취소 (A6, U5, BC3, BC5, O9 잔여)

**Files:**
- Modify: `lib/tui/app.mjs`
- Modify(test): `tests/node/tui-app.test.mjs`
- Modify: `MANIFEST.sha256`

**Interfaces (Produces, `lib/tui/app.mjs`):**
```js
export async function cancelLiveBridges(entries, {execute = executeWorkflowRequest, readRecord = readRepositoryRecord, readLeaseRecord = readLease} = {})
  // → Promise<Array<{dispatchId, workflowId, status: 'cancelled'|'failed'|'skipped', reason?: string}>>
```
- 대상: `entry.route==='bridge' && !entry.forceFinishable`. dispatchId 기준으로 중복을 없앱니다.
- 처리 순서
  1. `record = await readRecord(entry.home, entry.dispatchId)`. 없거나 throw하면 `skipped`이고, reason은 `'No repository record. Cancel it with arc_cancel in an ARC session, then retry.'`입니다(BC3).
  2. `lease = await readLeaseRecord(entry.home, entry.dispatchId)`. throw하면 `failed`이고 reason은 오류 첫 줄입니다.
  3. `const {exitCode, result} = await execute({command:'cancel', cwd: record.repository, workflowId: entry.workflowId, input:{hostPlatform: entry.hostPlatform, executionEnvironment: lease.executionEnvironment, dispatchId: entry.dispatchId}})`
  4. `exitCode===0 && result.decision==='allow'`이면 `cancelled`입니다. 그 밖에는 `failed`이고, reason은 `result.reasonCode ?? result.ruleIds?.[0] ?? 'exit '+exitCode`입니다.
  5. throw하면 `failed`이고 reason은 첫 줄입니다.
- import: `executeWorkflowRequest`는 `'../runtime/command.mjs'`에서, `readLease`와 `readRepositoryRecord`는 `'../runtime/role-dispatch-store.mjs'`에서 가져옵니다.
- `runTui`의 `api` 기본값에 `cancelLiveBridges`를 추가합니다. 테스트는 `options.services`로 바꿔 넣습니다.
- `blockingInfo`
  - 실행 중인 브리지의 안내는 shim 명령 대신 `'* Live bridge is not force finished. Choose "Cancel live bridges and retry" to cancel it first.'` 한 줄입니다.
  - `commands` Set과 명령 줄은 지웁니다.
- `execute()`의 Active dispatches 메뉴
  - 동작 목록: `eligible`이면 `'Force finish and retry'`, 실행 중인 브리지가 있으면 `'Cancel live bridges and retry'`. 둘 다 `actionKinds:'confirm'`입니다.
  - Cancel을 선택하면 다음 순서로 진행합니다.
    1. `results = await ui.busy(() => api.cancelLiveBridges(entries))`
    2. `ui.page('Cancel live bridges', results.map(r => r.status==='cancelled' ? 'Cancelled: '+id8 : (r.status==='failed' ? 'Failed: ' : 'Skipped: ')+id8+' ('+r.reason+')'))`
    3. 하나라도 `cancelled`가 아니면 `notRetried` 줄을 추가해 같은 page에서 보여주고 `return false`입니다.
    4. 모두 취소되었으면, `request`가 없을 때는 기존 "original operation request is unavailable" 처리를 합니다. 있으면 `next = prepareOperation(request)`(실패는 기존 `:99-100`과 같음) 뒤 `return execute(next, {retried:false, request, statuses})`로 차단 목록을 다시 모아 기존 흐름을 이어 갑니다(PJ17).
  - `ARC_CANCELLED`, `ARC_TUI_EOF`, `ARC_TUI_HOME`은 기존처럼 다시 던집니다.

- [x] **Step 1: 실패하는 테스트**: `tests/node/tui-app.test.mjs`
  - 기존 `:36-37, :51, :107-111`(shim 안내 단언)과 `:137-156`(명령 중복 제거)을 새 계약으로 바꿉니다.
    - 안내 줄에 `cli.mjs`와 `--cwd`가 없어야 합니다.
    - 실행 중인 브리지가 있으면 메뉴 동작에 `'Cancel live bridges and retry'`가 있어야 합니다.
  - `test('cancel live bridges then retries the operation')`: 서비스 스텁에서 `cancelLiveBridges`가 `[{status:'cancelled'}]`를 돌려주면 page 제목이 `'Cancel live bridges'`이고 `'Cancelled: '`가 들어 있어야 합니다. 그 뒤 `prepareOperation`과 `executeOperation`이 각각 2회 호출되어야 합니다.
  - `test('cancel failure stops the flow')`: `failed`가 하나 있으면 page에 `'Failed: … (reason)'`과 `'Configure was not retried.'`가 있고, `prepareOperation` 재호출이 0회여야 합니다.
  - `test('cancelLiveBridges skips entries without a repository record')`: `readRecord`가 `null`이면 `skipped`이고, reason에 `arc_cancel`이 있으며, `execute` 호출이 0회여야 합니다.
  - `test('cancelLiveBridges sends the lease execution environment')`: 받은 request가 `{command:'cancel', cwd:'/repo', workflowId:'W', input:{hostPlatform:'codex', executionEnvironment:'codex-cli', dispatchId:'d1'}}`와 deepEqual이어야 합니다. forceFinishable 항목은 대상에서 빠져야 합니다.
  - `test('cancel of a desktop lease reports the runtime reason')`(O9): 실제 `executeWorkflowRequest`와 role 테스트 fixture의 bridge lease(`executionEnvironment:'codex-desktop'`)로 실행합니다. 결과가 `cancelled`이면 그대로, `failed`이면 `reason`이 런타임의 `reasonCode`/ruleId와 같음을 고정합니다. Implementer는 관찰한 값(예: `environment_unverified`)을 보고합니다. 코드 분기는 추가하지 않습니다.
- [x] **Step 2**: FAIL을 확인합니다.
- [x] **Step 3**: 구현합니다.
- [x] **Step 4**: `node scripts/build.mjs && node --test tests/node/tui-app.test.mjs tests/node/tui-mcp.test.mjs tests/node/tui-package-consumer.test.mjs`. PASS여야 합니다.
- [x] **Step 5**: `node scripts/update-manifest.mjs`, `npm run check:manifest`
- [x] **Step 6 (Orchestrator)**: 수락 뒤 커밋

**수락 기준**: AC-A7, AC-A5의 `lib/tui` 부분(`rg -n "cli\.mjs|--input -" lib/tui`가 결과 없음), AC-A8의 `lib/tui` 부분(`rg -n runWorkflowCommand lib/tui`가 결과 없음), AC-X2

**필수 Tester 검사**: Step 4 명령, 위 두 `rg`, `npm run check:manifest`, `npm run check:role-policy`. O9 관찰값을 보고에 넣습니다.

**hold**: O9 결과가 `failed`이면 기존 동작(사유 표시)에 해당하므로 hold하지 않습니다. 다만 Orchestrator가 최종 보고에 "Desktop 실행 브리지는 TUI 취소가 막힘"을 기록합니다.

**고정 소비자**: `tui-app.test.mjs`(변경. O5-5), `tui-mcp.test.mjs`(변경 없음. `lib/runtime` 참조 1건은 확인 필요로 실행만 함), `tui-package-consumer.test.mjs`(변경 없음. `:60`. 패키지에 `lib/runtime`이 있어야 하며 이미 그렇습니다), `MANIFEST.sha256`(변경)

---

### Task TA6: argv 어댑터를 `observe` 전용으로 축소하고 argv 의존 테스트 이전 (A1, J1, J9, J22)

**Files:**
- Modify: `src/runtime/command.mts`
  - `runHandoffRecordCommand`의 argv 부분, cooperative 옵션 루프, observe가 아닌 라우팅 argv 처리를 지웁니다.
  - `routingOptions`는 `observe` 전용으로 남깁니다.
- Modify(test)
  - `tests/node/runtime-cli.test.mjs`(`:13, :39, :116-118`)
  - `tests/node/runtime-installed-entry.test.mjs`
  - `tests/node/runtime-api.test.mjs`(argv 쪽 표를 observe와 거부로 정리)
  - `tests/node/runtime-git.integration.test.mjs`(`:98, :108, :141, :150, :207, :233`)
  - `tests/node/runtime-handoff-record.test.mjs`(`:10, :141-142, :319-320`)
  - `tests/node/role-bridge-run.test.mjs`(`:550, :565-566, :578, :607-645, :653, :667-940, :2035`)
  - `tests/node/role-routing-dispatch.test.mjs`(`:227, :749-753, :1124, :1639-1640, :1700-1830`)
  - `tests/node/role-bridge-resume.test.mjs`(`:365`)
  - `tests/node/role-dispatch-cleanup.test.mjs`(`:27, :161`)
  - `tests/node/native-host-service.test.mjs`(`:70, :472`)
  - `tests/node/composite-live.test.mjs`(`:30`. argv가 observe가 아니면 이전하고, 아니면 변경 없음으로 보고)
  - 줄 번호는 O5 기준이고 HEAD 이후 바뀌었을 수 있습니다.
- Modify: `MANIFEST.sha256`

**Interfaces:**
- `runWorkflowCommand(args, io)`
  1. `args[0]!=='observe'`이면 Global Constraints의 거부 JSON 한 줄을 쓰고 2를 돌려줍니다. `handoff-record`도 같습니다.
  2. `routingOptions('observe', rest)`에 문제가 있으면 기존 `denyRoutingInput`이고 2입니다.
  3. stdin을 읽고 JSON.parse합니다. SyntaxError면 `input=undefined`입니다. 그 밖의 읽기 오류는 기존 라우팅 예외 hold이고 1입니다.
  4. `input`이 객체이고 `Object.hasOwn(input, 'event')`이면 거부 JSON이고 2입니다.
  5. `{exitCode, result} = await executeWorkflowRequest({command:'observe', cwd, workflowId, input}, {env: io.env})`. `JSON.stringify(result)+'\n'`을 쓰고 exitCode를 돌려줍니다.
- 테스트 이전 규칙
  - 상태를 바꾸는 준비 호출과 단언 대상 호출은 모두 `executeWorkflowRequest({command, cwd, workflowId, slug, input})`로 바꿉니다.
  - 출력 문자열을 파싱하던 단언은 `result`에 대한 단언으로 바꿉니다. 단언하는 값(decision, ruleIds, 필드)은 바꾸지 않습니다.
  - shim을 spawn하는 테스트는 `observe`(event 없음)만 shim으로 남깁니다.

- [x] **Step 1: 특성 고정(HEAD에서 통과)**: `runtime-cli.test.mjs`
  - `test('argv observe without event matches the pinned result')`: 실행 중인 bridge 디스패치 fixture에 대해 argv `observe`(`waitMs:0`)의 `{decision, ruleIds, reasonCode, exitCode}`를 고정합니다. 이것이 AC-A1의 기준 동일성입니다.
  - 같은 값을 `runtime-installed-entry.test.mjs`에서 설치된 shim으로 고정합니다. HEAD에서 PASS여야 합니다.
- [x] **Step 2: 실패하는 테스트**
  - `test('argv rejects every command except observe')`: `status`, `record`, `cancel`, `run-dispatch`, `handoff-record write`, `observe`+`{event:'started',…}` 각각에 대해 stdout이 거부 JSON 한 줄과 정확히 같고 종료 코드가 2여야 합니다. 이 단언을 `runtime-cli.test.mjs`와 `runtime-installed-entry.test.mjs`(shim) 둘 다에 둡니다.
  - `test('argv observe honours the bridge child guard')`: `io.env={ARC_BRIDGE_CHILD:'1'}`이면 기존 가드 결과이고 2여야 합니다(AC-A10 argv).
  - `test('argv observe option errors keep invalid_request')`: `--bogus`이면 `invalidFields`에 `bogus not_allowed`가 있고 2여야 합니다.
  - FAIL을 확인합니다.
- [x] **Step 3: 구현**: `command.mts`를 Interfaces대로 줄입니다.
- [x] **Step 4: 테스트 이전**: 위 파일 목록을 이전 규칙대로 바꿉니다. 이어서 `rg -n "runWorkflowCommand\(" tests src lib`를 실행하고, 결과가 `observe` 호출, `command.mts` 정의, 거부 테스트뿐인지 확인합니다. `rg -n "cli\.mjs" tests/node`의 spawn 인자도 확인해 observe가 아닌 호출이 없어야 합니다. Implementer는 파일별 이전 건수를 보고합니다.
- [x] **Step 5: 통과 확인**: 아래 Tester 1, 2의 명령
- [x] **Step 6**: `node scripts/update-manifest.mjs`, `npm run check:manifest`
- [x] **Step 7 (Orchestrator)**: 수락 뒤 커밋

**수락 기준**: AC-A1, AC-A10(argv), AC-A8(전체 검색), AC-X2

**필수 Tester 검사**: fresh Tester, task mode.
1. `node scripts/build.mjs && node --test tests/node/runtime-cli.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/runtime-api.test.mjs tests/node/runtime-version-transition.test.mjs tests/node/runtime-git.integration.test.mjs tests/node/runtime-handoff-record.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/native-host-service.test.mjs tests/node/composite-live.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/management-workflow.test.mjs tests/node/mcp-tools.test.mjs tests/node/tui-app.test.mjs`
2. `node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs`
3. 검색(AC-A8)
   - `rg -n "runWorkflowCommand" src/mcp lib/management lib/tui`가 결과 없어야 합니다.
   - `rg -n "runWorkflowCommand\(" lib src --glob '!src/runtime/command.mts' --glob '!src/runtime/cli.mts' --glob '!lib/runtime/**'`의 결과는 `lib/installer/runtime-core.mjs`의 shim 템플릿뿐이어야 합니다.
4. `node tests/harness/mcp-response-capture.mjs --compare $T/o12-base.json <TA6 시점 capture>`가 종료 코드 0이어야 합니다.
5. `npm run check:manifest`, `npm run check:role-policy`

**고정 소비자**: 위 Files의 테스트(변경. O5-2), `fixtures/runtime-exports.json`(변경 없음. TA1에서 반영함), `MANIFEST.sha256`(변경), `lib/installer/runtime-core.mjs` shim(변경 없음. 코어 제한이 적용됨)

---

### Task TA7: 스킬 규칙·문서·고정값 (A4, A5, 4.4, 4.5 안내, BC6)

**Files:** 문장 위치는 O4 기준입니다.
- Modify: `shared/skill/references/coordination-common.md`
  - `:124`의 규칙 1은 spec A4-1 요지로 바꿉니다. 동시 `status` CLI 예외와 2.6/6.1초 문장은 지우고 `arc_status_batch` 문장으로 바꿉니다. `CLI_ONLY_COMMANDS`/`mcp_cli_only_command` 문장도 지우고, `cli_command_not_supported` 문장을 추가합니다.
  - `:125` 규칙 2와 `:126-128` 규칙 3은 A4-2, A4-3과 J20대로 바꿉니다.
  - `:129`는 지웁니다.
  - `:131` handoff-record의 CLI 문구를 지웁니다. inline fallback은 유지합니다.
  - `:133-152` 인자 표는 observe 행만 CLI로 남기고 나머지는 "None: MCP only"로 바꿉니다. `ARC_RUNTIME_ENTRY` 정의는 유지합니다.
  - `:158`에서 CLI 비교 문장을 지웁니다.
  - `:191`은 observe 대기로 좁힙니다.
  - `:229-230`의 Codex escalation은 CLI(observe 대기) 실행으로 한정합니다(BC6).
- Modify: `handoff-common.md`
  - `:62`의 `node <runtime>/cli.mjs handoff-record write`는 `arc_handoff_record_write`로 바꿉니다.
  - `:152`의 CLI path 지시는 MCP로 바꿉니다.
  - `:167`의 "recorded through the CLI"는 "recorded through the ARC MCP tools"로 바꿉니다.
- Modify: `git-recovery-common.md:15, 19`, `cooperative-cli.md:216`(예시), `planning-common.md:283`
- Modify: `handoff-prep-common.md:40`. PJ11 규칙을 적용하고 결과를 보고합니다.
- Modify: `{claude,codex,gemini,grok}/skill/references/worktree-creation.md:8`은 `arc_handoff_record_write`/`arc_handoff_record_save_revision`으로 바꿉니다.
- Modify: `grok/skill/SKILL.md:14`는 Runtime call gate를 "ARC runtime tools are not available on a Grok host in this release; stop and tell the user to run the workflow from a supported host."로 바꿉니다.
- Modify: `README.md:61, 63`, `README-ko.md:61, 63`(A4 결과). 여기에 4.5 업그레이드 안내 절을 추가합니다. 안내 내용은 다음과 같습니다.
  - 진행 중 워크플로는 버전 전환 승인이 필요하고, 가능하면 끝낸 뒤 올립니다.
  - 혼합 라우팅을 쓰는데 재적용이 보류되었다고 나오면 Configure를 다시 실행합니다.
  - 업그레이드 뒤 MCP 서버를 재시작합니다(PJ15).
  - MCP Off나 장애 때는 `arc` TUI에서 복구합니다(J10).
- Modify: `docs/harness-operation.md:54, 151, 153`(M), `:551`(BC6), `docs/harness-operation-ko.md`의 대응 줄. `:161, 163`은 변경 없음입니다.
- Modify(fixture): `tests/node/fixtures/rule-pins.json`
  - 대상: RP-326, 327, 328(worktree-creation), RP-329(handoff-common:62), RP-509(Codex escalation), RP-711(coordination:191), RP-1028(:122), RP-1058(:124), RP-1059(:126)
  - `rule-pins.test.mjs`가 실패를 알리는 그 밖의 RP(7309와 7392 부근 Grok/Codex 승인 문장 포함)도 대상입니다.
  - RP-1060, 1063, 1065, 1023, 1025, 1027은 유지합니다.
- Modify: `MANIFEST.sha256`(`shared/skill`, 플랫폼 `*/skill`)

- [x] **Step 1**: 문장을 바꿉니다. 최종 영문 표현은 spec 13의 재량이고, 4.3절 요지 범위 안이어야 합니다. "cooperative CLI" 같은 구성요소 이름은 유지합니다(J21).
- [x] **Step 2**: `node --test tests/node/rule-pins.test.mjs`가 실패하는 RP를 확인합니다. 바뀐 본문에 맞춰 `rule-pins.json`을 갱신하고 다시 실행해 PASS를 확인합니다.
- [x] **Step 3**: `node scripts/build.mjs && node scripts/update-manifest.mjs`, `npm run check:manifest`
- [x] **Step 4 (Orchestrator)**: 수락 뒤 커밋

**수락 기준**: AC-A5, AC-A6, AC-X4, AC-X2. 이름 고정 테스트(J21)는 무변경으로 통과합니다.

**필수 Tester 검사**: fresh Tester, task mode.
1. `node --test tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs tests/node/global-config.test.mjs`. 그리고 `rg -l "static-references" tests/node`가 찾은 테스트 파일도 실행합니다.
2. `python3 -m pytest tests/test_claude_payload.py -q`. `:397-398`이 "cooperative CLI" 이름을 고정합니다. pytest가 없으면 환경 차단으로 보고합니다.
3. AC-A5 검색
   - `rg -n "cli\.mjs|ARC_RUNTIME_ENTRY" shared/skill claude/skill codex/skill gemini/skill grok/skill`. 결과의 각 줄은 observe 대기 또는 진입점 정의여야 합니다. Tester는 줄마다 분류를 보고합니다.
   - `rg -n "cli\.mjs" lib/tui`가 결과 없어야 합니다.
4. AC-A6: `grok/skill/SKILL.md:14`가 4.4 문안과 같아야 합니다.
5. AC-X4: `README.md`에 업그레이드 안내 두 요소(버전 전환 승인, 재적용 보류 시 Configure 재실행)가 있어야 합니다.
6. `npm run check:manifest`, `npm run check:role-policy`. `policyHash`는 변경 없음이어야 합니다.

**고정 소비자**: `fixtures/rule-pins.json`(변경. O4), `test-scope-contract.test.mjs:447`, `tests/test_claude_payload.py:397-398`(변경 없음. 이름 고정), `global-config.test.mjs:87`(변경 없음), `MANIFEST.sha256`(변경)

---

### Task TA8: plan이 빠뜨린 테스트 소비자 정리 (A3, A1)

TA3와 TA6의 고정 소비자 목록에서 빠진 테스트 두 곳입니다. 제품 동작은 바꾸지 않고 테스트만 새 계약에 맞춥니다.

**Files:**
- Modify(test): `tests/node/mcp-management.test.mjs`
  - `the MCP server registers the read-only management tools`의 도구 개수 단언을 `TOOLS.length + MANAGEMENT_TOOLS.length + 1`(`arc_status_batch`)로 바꿉니다. 가능하면 `STATUS_BATCH_TOOL`을 import해 이름 포함도 단언합니다.
- Modify(test): `tests/node/tui-package-consumer.test.mjs`
  - `ARC_TEST_TUI_WORKSPACE`가 있을 때만 실행되는 `installed workflow status in Orchestrator-prepared isolated Git workspace`가 shim으로 `init`과 `status`를 호출합니다. TA6 이후 shim은 이를 거부합니다.
  - `init`과 `status`는 설치된 공유 코어(`<home>/.arc/runtime/command.mjs`)의 `executeWorkflowRequest`로 바꿉니다. 코어 변조 뒤 `status`가 `hold`(종료 코드 3)인 단언은 유지하고, 이미 import한 코어로 호출합니다.
  - shim 존재 단언은 유지합니다.

- [x] **Step 1**: 두 파일을 고칩니다.
- [x] **Step 2**: `node scripts/build.mjs && node --test tests/node/mcp-management.test.mjs tests/node/tui-package-consumer.test.mjs`. PASS여야 합니다(조건부 테스트는 skip).
- [x] **Step 3 (Orchestrator)**: 수락 뒤 커밋

**수락 기준**: AC-A3(도구 목록 소비자), AC-A1(설치 소비자 테스트가 argv 거부 명령을 쓰지 않음)
**필수 Tester 검사**: Step 2 명령. `grep -nE "\[entry,'(init|status)'|\['(init|status)'," tests/node/tui-package-consumer.test.mjs`가 결과 없어야 합니다.

---

### Task TA9: 전체 회귀에서 드러난 패키지 결함과 남은 테스트 소비자 정리 (B4, A1, A3, X1)

최종 전체 회귀(5,151건 중 실패 22건)에서 드러난 문제입니다. 제품 결함 1건을 고치고, plan이 빠뜨린 테스트 소비자를 새 계약에 맞춥니다.

**Files:**
- Modify: `lib/installer/manifest.mjs`(커밋 대상 소스 파일)
  - `SOURCE_ONLY_FILES`에 `['scripts/build.mjs','Source build script']`를 추가합니다. T1 이후 `MANIFEST.sha256`이 `scripts/build.mjs`를 담지만 npm 패키지 `files`에는 없어, 패킹된 tarball 설치가 `Payload verification failed: Manifest entry is missing: scripts/build.mjs`로 실패합니다. 패키지 경로 집합을 기준과 같게 유지(AC-B4)하려고 매니페스트에서 뺍니다. `package.json`의 `files`는 바꾸지 않습니다.
  - 이어서 `node scripts/update-manifest.mjs`로 `MANIFEST.sha256`을 다시 만듭니다.
- Modify(test): `tests/node/mcp-auth.test.mjs` — 도구 개수 단언에 `arc_status_batch`를 더합니다(+1).
- Modify(test): `tests/node/mcp-server-process.test.mjs` — `arc_status matches the CLI run through the platform entry file`은 TA6 이후 거부되는 CLI `status`와 비교합니다. 같은 저장소에서 설치 코어의 `executeWorkflowRequest`(`status`) 결과와 비교하도록 바꿉니다. MCP 쪽 단언 값은 유지합니다.
- Modify(test): `tests/node/runtime-versions.test.mjs` — 고정된 기준 `runtimeHash`(`sha256:f5915b40…`)를 현재 값(`sha256:e07bee05…`)으로 바꿉니다. TV2의 AC-X1(바뀐 생성물은 `command.mjs` 하나, `policyHash` 동일)이 근거이며, inventory 목록·순서·다른 해시는 바꾸지 않습니다.
- Modify(test fixture): `tests/node/fixtures/installed-layout-golden.json` — TA7에서 바뀐 참조 문서의 해시만 갱신합니다. 경로 집합은 바꾸지 않습니다.
- Modify: `shared/skill/references/coordination-common.md`의 Composite Platform Role Dispatch 절 — TA7 재작성에서 빠진 `planning.md#approved-cooperative-execution-path-within-the-repository` 링크를 되살립니다(문장 뜻은 TA7 규칙 유지).
- Modify(test): `tests/node/composite-instructions.test.mjs`의 `both harnesses require escalation for every runtime command as an Orchestrator obligation` — TA7 규칙(Codex 호스트의 escalation은 CLI `observe` 대기에만 필요)에 맞춰 `` `routing-status` `` 포함 단언을 `` `observe` `` 포함으로 바꿉니다. 두 하네스 문장이 같다는 단언은 유지합니다.
- 범위 밖: `native-readdir.test.mjs` 2건은 로컬 clang SDK 링크 오류(`ld: tapi error: malformed file … unknown architecture`)로 이 변경과 무관한 환경 문제입니다. 기준 커밋에서도 같은지 Tester가 확인합니다.

- [x] **Step 1**: 위 파일을 고치고 `node scripts/build.mjs && node scripts/update-manifest.mjs`를 실행합니다.
- [x] **Step 2**: `node --test tests/node/consumer.test.mjs tests/node/mcp-auth.test.mjs tests/node/mcp-server-process.test.mjs tests/node/runtime-versions.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/composite-instructions.test.mjs tests/node/manifest.test.mjs tests/node/package.test.mjs`. PASS여야 합니다.
- [x] **Step 3 (Orchestrator)**: 수락 뒤 커밋하고, final-mode Tester가 전체 회귀를 다시 실행합니다.

**수락 기준**: AC-B4(패킹 설치가 통과하고 tarball 경로 집합이 기준과 같음), AC-A1, AC-A3, AC-X1(고정값 갱신 근거가 TV2와 일치)
**필수 Tester 검사**: Step 2 명령, `npm run check:manifest`, `npm run check:role-policy`, `node scripts/build.mjs --check`. 기준 커밋 `6680a323`에서 `native-readdir.test.mjs`를 실행해 같은 환경 오류인지 확인합니다.

---

### Task TF1: 최종 리뷰 후속 수정 (finding `final-review:build-mcp-stale-outputs`, `final-review:grok-gate-pin`)

최종 Reviewer(승인)가 남긴 minor 2건을 고칩니다. 후속 태스크라 Tester 검사 대신 최종 Reviewer 재확인으로 닫습니다.

**Files:**
- Modify: `scripts/build-mcp.mjs`
  - 쓰기 모드(`--check` 없음)에서 컴파일 결과를 복사한 뒤, `lib/mcp` 아래 `.mjs` 가운데 새 빌드 결과(`moduleNames(mcpTemporary)`)에 없는 파일을 지웁니다. `lib/mcp`는 전부 생성물(TA 이후 gitignore)이라 지워도 소스가 사라지지 않습니다. `--check` 모드 동작은 바꾸지 않습니다. `lib/runtime`은 `update-runtime-assets.mjs`의 inventory 검사가 이미 잔재를 실패로 잡으므로 바꾸지 않습니다.
  - 이어서 `node scripts/update-manifest.mjs`로 `MANIFEST.sha256`을 다시 만듭니다.
- Modify(test): `tests/node/mcp-build.test.mjs` — 임시 `--root`에 `lib/mcp/stale-old.mjs`를 두고 쓰기 모드 빌드 뒤 그 파일이 없어졌고 실제 출력 파일은 남아 있음을 단언하는 테스트를 추가합니다.
- Modify(test fixture): `tests/node/fixtures/rule-pins.json` — 새 pin 하나를 추가합니다. `id`는 기존 최대 번호 다음, `category: "role-boundary"`, `doc: "core"`, `platforms: ["grok"]`, `text`는 `grok/skill/SKILL.md`의 "**Runtime call gate:** ARC runtime tools are not available on a Grok host in this release; stop and tell the user to run the workflow from a supported host." 원문, `origin`에 이 plan(TF1)을 적습니다.

- [x] **Step 1**: 위 파일을 고치고 `node scripts/build.mjs && node scripts/update-manifest.mjs`를 실행합니다.
- [x] **Step 2**: `node --test tests/node/mcp-build.test.mjs tests/node/rule-pins.test.mjs tests/node/manifest.test.mjs`, `npm run check:manifest`, `node scripts/build.mjs --check`. PASS여야 합니다.
- [x] **Step 3 (Orchestrator)**: Implementer가 finding을 해결로 기록하고, 최종 Reviewer가 재확인한 뒤 수락·커밋합니다.

**수락 기준**: 두 finding이 닫힘(최종 Reviewer 재확인), Step 2 통과.

---

### TV2: (a) 단계 끝 검사 (O7 비교, AC-X1, AC-A2 재비교)

- **수행**: fresh Tester, task mode. 코드 변경과 커밋은 없습니다.
- **선행**: TA1–TA7이 수락되고 커밋되었습니다. T4의 기준 파일이 있습니다.
- **명령**(`<E>` = (a) 끝 HEAD)
  1. AC-A4(O7)
     - `node scripts/build.mjs && node tests/harness/status-batch-perf.mjs --root <E> --work $T/o7-a-work --mode batch --runs 3 --out $T/o7-batch.json && node tests/harness/status-batch-perf.mjs --compare $T/o7-base.json $T/o7-batch.json`
     - 종료 코드 0이어야 합니다. T4와 같은 머신이어야 합니다.
  2. AC-X1
     - `<E>`에서 `cooperativeVersions()`의 `runtime`, `policy`, `policyHash`가 T0 기준과 같아야 하고, `runtimeHash`는 달라야 합니다.
     - `diff -rq <E>/lib/runtime $T/o1/ref/lib/runtime`의 결과는 `command.mjs` 한 줄뿐이어야 합니다.
  3. AC-A2: `node tests/harness/mcp-response-capture.mjs --root <E> --work $T/o12-a-work --out $T/o12-a.json && node tests/harness/mcp-response-capture.mjs --compare $T/o12-base.json $T/o12-a.json`이 종료 코드 0이어야 합니다.
- **hold**
  - 1이 실패하면(종료 코드 1) 최종 검증을 hold합니다. Orchestrator가 "동시 조회용 CLI 예외를 되살릴지" 사용자에게 묻습니다(spec 7.1).
  - 종료 코드 3(머신 불일치)이면 Orchestrator에게 측정 환경 결정을 돌려줍니다.
  - 2나 3이 실패하면 원인 태스크로 돌아가 Implementer → Tester 순서로 처리합니다. 최종 Reviewer 시작 전입니다.

---

## 최종 검증

### 관련 테스트 합본 (출처 태스크)

| 테스트 | 출처 |
|---|---|
| `mcp-build.test.mjs`, `manifest.test.mjs` | T1 |
| `package.test.mjs`, `runtime-assets`, `runtime-versions`, `runtime-ts-contract`, `installed-layout-golden`, `runtime-core`, `tui-package-consumer`, `mcp-lifecycle`, `mcp-server-process`, `release-artifact`, `release-artifact-process` `.test.mjs` | T1(빌드 뒤 무변경 통과) |
| `npm-publish-workflow.test.mjs`, `cli.test.mjs`, `global-config.test.mjs` | T2 |
| `runtime-api.test.mjs`, `runtime-version-transition.test.mjs` | TA1, TA6 |
| `runtime-cli.test.mjs`, `runtime-installed-entry.test.mjs` | TA1, TA6 |
| `mcp-tools.test.mjs`, `mcp-activity.test.mjs`, `mcp-env.test.mjs` | TA2, TA3 |
| `management-workflow.test.mjs` | TA4 |
| `tui-app.test.mjs`, `tui-mcp.test.mjs` | TA5 |
| `runtime-git.integration`, `runtime-handoff-record`, `role-bridge-run`(serial), `role-routing-dispatch`(serial), `role-bridge-resume`, `role-dispatch-cleanup`, `native-host-service`, `composite-live` `.test.mjs` | TA1(무변경 확인), TA6(이전) |
| `rule-pins.test.mjs`, `test-scope-contract.test.mjs`, static-references 소비 테스트, `tests/test_claude_payload.py` | TA7 |

### 계약 테스트와 검사 스크립트

- 계약 테스트: `runtime-api.test.mjs`(AC-A9, A10), `runtime-version-transition.test.mjs`(AC-X3), `runtime-cli.test.mjs`(exports fixture, AC-A1), `rule-pins.test.mjs`, `npm-publish-workflow.test.mjs`(AC-B6), `manifest.test.mjs`(B4), `package.test.mjs`
- 검사 스크립트: `node scripts/build.mjs --check`, `npm run check:manifest`, `npm run check:role-policy`
- 커밋된 HEAD 기준 재현: `git archive HEAD | tar -x -C $T/final-clean`
  - `update-manifest --check`가 실패하고 "run scripts/build.mjs"가 나와야 합니다.
  - `npm ci --ignore-scripts && node scripts/build.mjs && node scripts/update-manifest.mjs --check && node scripts/build.mjs --check`가 PASS여야 합니다(AC-B2, B3).
  - `./install.command --version`(AC-B5)은 `node_modules`가 없는 별도 사본에서 실행합니다.
- 로컬 `pack:release`와 `verify-release` 예행, tarball 경로 집합의 기준 비교(AC-B4)
- 검색: AC-A5, AC-A8(TA5, TA6, TA7의 `rg` 명령)
- `git ls-files lib/runtime lib/mcp shared/skill/runtime`가 빈 출력이어야 합니다(AC-B1).
- AC-X1, AC-A2, AC-A4는 TV2의 결과를 인용합니다. 최종 HEAD가 TV2 이후 바뀌었으면 TV2를 다시 실행합니다.

### 겹침 재확인 대상 (태스크 사이 같은 파일)

- `MANIFEST.sha256`: T1, T2, TA1–TA7. 최종 `check:manifest`로 확인합니다.
- `src/runtime/command.mts`: TA1, TA6
- `src/mcp/tools.mts`: TA2, TA3
- `tests/node/mcp-tools.test.mjs`: TA2, TA3
- `tests/node/runtime-api.test.mjs`, `runtime-cli.test.mjs`: TA1, TA6
- `tests/harness/status-batch-perf.mjs`: T3, TA3
- `README.md`, `README-ko.md`, `docs/harness-operation*.md`: T2, TA7

### 최종 동작 확인

1. 깨끗한 사본에서 `./install.command --version`(AC-B5): Tester shell. 가정 게이트는 네트워크 허용입니다.
2. 로컬 pack과 verify-release 예행(AC-B4): Tester shell. 배포는 하지 않습니다.
3. 하네스의 실제 HTTP MCP 서버를 통한 `arc_status_batch` 왕복(TV2)과 16개 도구 응답 비교: Tester. 가정 게이트는 로컬 포트 바인딩 허용입니다.
4. 설치된 shim 경로의 observe 허용과 그 밖 거부: `runtime-installed-entry.test.mjs`
- 실제 사용자 홈 설치와 호스트(Claude/Codex) 세션의 MCP 호출 확인은 없습니다. 사용자 환경의 설치·MCP 서비스 재시작이 필요해 이 plan의 범위 밖입니다. 원하면 Orchestrator가 사용자에게 별도로 묻습니다.

### provisional trigger judgment (전체 회귀)

- **잠정 판단: 트리거 충족.** 이유는 다음과 같습니다.
  - 모든 suite 실행 경로(`run-suites.mjs`의 빌드 선행)를 바꿉니다.
  - 테스트 약 10개 파일이 공유하는 런타임 진입 계약(`command.mts`)을 바꿉니다.
  - 생성물 추적 방식을 바꿉니다. O5 기준 111개 테스트 파일이 `lib/runtime`을 import합니다.
- **사용자가 전체 회귀를 거절할 때의 substitute-check 목록**
  - 위 관련 테스트 합본
  - 계약 테스트와 검사 스크립트
  - 커밋된 HEAD의 깨끗한 사본 재현
  - pack과 verify 예행
  - TV2의 세 비교
  - AC-A5와 AC-A8 검색
- 전체 회귀 실행 여부: final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 전체 회귀 실행 여부를 묻습니다. 이 plan은 전체 회귀 명령이나 기준을 정하지 않습니다.

### 최종 Reviewer

모든 태스크의 수락, TV2와 final-mode Tester 작업이 끝난 뒤 독립 Reviewer(native)가 전체 변경(`6680a323..HEAD`)을 한 번 검토합니다. 위험에 맞춘 중점은 다음과 같습니다.
- Review Focus 1–5
- 코어 API 판정 순서의 기존 동작 보존
- 브리지 자식 가드
- TUI 취소가 다른 저장소를 건드리지 않음(BC3)
- CI 단계 순서
- 매니페스트 누락 실패

Reviewer 지적은 Implementer → Reviewer 재확인으로 처리하고, 해소 뒤 후속 커밋 하나로 묶습니다.

---

## 작성자 판단 목록

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | O12·O7 하네스를 `tests/harness/`의 커밋 파일로 둠 | spec 7.1과 13이 측정 방식을 plan과 작업자 재량에 맡겼습니다. 이 경로는 매니페스트, 패키지와 suite 밖이라 계약을 바꾸지 않습니다. 기준과 (a) 끝을 같은 코드로 재현할 수 있습니다 |
| PJ2 | capture는 시각, UUID, 작업 경로와 `runtimeHash` 값만 정규화한 뒤 바이트 비교(`runtimeHash`는 (a)에서 바뀌는 것이 정상이고 AC-X1이 따로 검사) | 실행마다 바뀌는 값을 빼야 바이트 비교가 성립합니다. T3 수락에서 기준과 (b) 끝의 완전 일치로 정규화가 충분한지 검증합니다 |
| PJ3 | `README-ko.md`와 `docs/harness-operation-ko.md`의 대응 줄도 함께 고침 | O4가 같은 분류로 확인했습니다. 한국어 대응본이라 결과물 결정이 없습니다. spec 6 표에 R3로 반영했습니다 |
| PJ4 | `installed-layout-golden`(test와 fixture), `package.test`, `runtime-assets.test`는 변경 없음 | Grep과 O5-1 결과 빌드 선행만으로 통과합니다. spec 6 표에 R3로 반영했습니다. 실패하면 hold하고 보고합니다 |
| PJ5 | spec 6이 변경으로 적은 `runtime-installed-entry.test.mjs`는 TA6에서 바꿈 | AC-A1의 shim 고정 |
| PJ6 | `install.command`는 `build.mjs --check`가 실패할 때만 쓰기 빌드를 하고, 성공한 빌드 출력은 숨김 | `cli.test.mjs:15-21`이 stdout/stderr 동일성을 고정합니다. 병렬 테스트 중 생성물 재기록을 피합니다. 실행 뒤 생성물이 최신인 결과는 B5와 같습니다 |
| PJ7 | rehearse 잡도 버전 변경 뒤 다시 빌드 | 예행은 release와 같은 순서를 재현해야 합니다. spec B6은 release만 명시합니다 |
| PJ8 | `runtimeCorePaths`에서 `cli` 키를 지우고 `command`를 추가. AC-A8의 "cli.mjs 경로" 검색에서 `RUNTIME_CORE_MODULES` 항목은 제외 | 모듈 목록은 해시 계산용이고 J18·J24로 유지합니다. 경로 import만 없앱니다 |
| PJ9 | O7의 큰 상태 = 워크플로당 상태 파일 256 KiB 이상. MCP 측정은 하네스가 띄운 실제 HTTP 서버의 `tools/call` 왕복. 머신이 다르면 판정하지 않음(종료 코드 3) | spec이 크기와 클라이언트 방식을 plan에 맡겼습니다. 공정한 비교를 위해 기준과 같은 생성기와 같은 머신을 씁니다 |
| PJ10 | API: 객체가 아닌 request나 모르는 command는 `cooperative.error` hold 1. 라우팅에 slug가 있으면 `slug not_allowed`. cooperative·handoff의 잘못된 위치 필드는 각 실패 결과. argv 형식 오류와 브리지 자식이 겹치면 가드 결과가 먼저(현재 동작 유지. 어댑터가 해석 전에 API로 넘김) | 현재 argv의 미지 옵션 거부와 같은 성격입니다. 가드는 API 한 곳(J26). 겹치는 경우의 메시지 바이트도 현재와 같게 유지합니다 |
| PJ11 | `handoff-prep-common.md:40`의 "through the cooperative CLI": 호출 경로를 지시하는 문장(동사 + 경로)이면 MCP로 바꾸고, 구성요소 이름이면 유지. 결과는 보고 | J21 규칙을 적용합니다 |
| PJ12 | AC-A11은 기준 커밋의 실행 결과를 고정값으로 단언(특성 테스트 먼저) | argv 경로가 TA6에서 사라지므로 비교 대신 고정을 씁니다 |
| PJ13 | MCP는 도구 정의의 workflow/slug/input 허용 여부에 따라 해당 필드만 넘김 | 현재 `buildCommandArgs`와 같은 의미입니다. 스키마가 추가 키를 막으므로 spec의 호출식과 결과가 같습니다 |
| PJ14 | 내부 함수 이름 `cliResult`는 유지 | 응답 형식 이름일 뿐이고, 바꾸면 고정값만 흔들립니다(J21과 같은 이유) |
| PJ15 | README 업그레이드 안내에 "업그레이드 뒤 MCP 서버 재시작" 포함 | 같은 패키지 버전에서는 옛 서버와 새 코어 조합이 `runtime_version_mismatch` 대신 거부를 받을 수 있습니다. spec 4.5 안내 범위 안입니다 |
| PJ16 | `arc_status_batch`는 스키마를 느슨하게 두고 handler가 `invalid_request`(2)로 판정 | AC-A3이 0개, 21개, 중복에 `invalid_request`를 요구합니다. 스키마가 막으면 `isError`가 됩니다(J25와 같은 이유) |
| PJ17 | TUI 취소가 모두 성공하면 작업을 다시 준비하고 실행해 차단 목록을 다시 받음(`retried:false`) | "목록을 다시 모아 기존 흐름을 이어 감"(A6)을 기존 코드 경로로 구현합니다. 사용자 선택이 있어야 반복되므로 자동 무한 반복은 없습니다 |
| PJ19 | `arc_status_batch` 항목은 MCP 서버의 status worker 풀(최대 4)에서 실행 | 사용자 결정(2026-12-18). 코어 status가 동기 git 호출로 이벤트 루프를 막아 한 스레드 batch는 CLI 4개 병렬(188.7 ms)보다 느렸습니다(247.6 ms). 런타임 모듈은 바꾸지 않고(`command.mjs`만 다름 제약 유지) `src/mcp`에서만 병렬화합니다 |
| PJ18 | TA4는 결과를 JSON 정규화하지 않음 | `workflowView`가 필드를 골라 쓰므로 `undefined` 키의 영향이 없습니다 |

## 열린 결정

없음. 새로 생긴 질문은 모두 spec에 답이 있거나 작성자 판단입니다. spec 6 표와의 차이(PJ3, PJ4)는 Orchestrator가 R3로 spec에 반영했고, PJ5와 PJ12는 spec 범위 안의 구현 방식입니다.

## spec ↔ plan 매핑

| spec 항목 | 태스크 또는 검증 |
|---|---|
| G1, G2 | TA2, TA6, TA7 |
| G3 | TA3, TV2 |
| G4 | T1 |
| G5 | T0, T2(AC-B4, X1), TV2(X1) |
| G6 | TA1, TA2, TA4, TA5, TA6 |
| B0(O1) | T0 |
| B1 | T1(+G1) |
| B2, B3, B4, B7 | T1 |
| B5, B6, B8 | T2 |
| A7 | TA1 |
| A2 | TA2 |
| A3 | TA3 |
| A8 | TA4 |
| A6 | TA5 |
| A1 | TA6 |
| A4, A5 | TA7 |
| 4.4 | TA7 |
| 4.5 | TA1(AC-X3), TA7(README) |
| 4.5 마커 재적용(BC4) | 변경 없음(기존 동작). TA7 안내 |
| O7 | T3(cli), T4(기준선), TA3(batch), TV2(비교) |
| O12 | T3, T4, TA1/TA2/TA3/TA6 비교, TV2 |
| O9 잔여(`-desktop`) | TA5 테스트 |
| O4, O5 | 각 태스크의 Files와 고정 소비자 표 |
| AC-B1 | T1, 최종 |
| AC-B2, B3 | T1, 최종 |
| AC-B4 | T2, 최종 |
| AC-B5 | T2, 최종 |
| AC-B6 | T2 |
| AC-A1 | TA6 |
| AC-A2 | TA2, TV2 |
| AC-A3 | TA3 |
| AC-A4 | TV2 |
| AC-A5 | TA5(tui), TA7 |
| AC-A6 | TA7 |
| AC-A7 | TA5 |
| AC-A8 | TA2, TA4, TA5, TA6 |
| AC-A9 | TA1 |
| AC-A10 | TA1(API), TA6(argv) |
| AC-A11 | TA4 |
| AC-X1 | T2((b) 끝), TV2((a) 끝) |
| AC-X2 | 모든 Implementer 태스크, 최종 |
| AC-X3 | TA1 |
| AC-X4 | TA7 |
| 7.3 검증 방법 | 각 태스크의 필수 검사, 최종 검증 |

## Orchestrator 단계 요약 (Git과 조정)

1. plan 승인 뒤 planning-document 커밋을 만듭니다. spec 현재본과 이 plan이 대상입니다.
2. T0의 `$T`를 지정합니다.
3. T4용 기준 worktree를 준비합니다(`npm ci --ignore-scripts` 포함).
4. G1(`git rm -r --cached`)을 T1 Implementer 뒤, T1 Tester 전에 실행합니다.
5. 태스크마다 수락 뒤 집중 커밋을 하나씩 만듭니다(T1, T2, T3, TA1–TA7).
6. T4, TV2와 최종 검증 결과를 기록합니다.
7. O7이 실패하거나 T0가 실패하면 사용자 결정으로 돌아갑니다.
8. final-mode Tester를 배정하기 전에 전체 회귀 실행 여부를 사용자에게 묻습니다.
9. 최종 Reviewer 뒤에 수락합니다. 기준 worktree는 깨끗하면 제거합니다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-18 | 최초 승인 | 전체 | 최초 승인본 |
| v2 | 2026-12-18 | contract | T1, T2, T3 | T1에서 `tui-package-consumer` 누락 수정, T2에 `scripts/deploy.sh` 빌드 단계 추가, 검사 환경 고정과 `run-suites` 검사 방법 교체, O12 비교에서 `runtimeHash` 값 정규화 |
| v3 | 2026-12-18 | contract | TA1 | export 집합 단언 수정을 TA1 범위에 추가, 브리지 자식 가드를 argv 해석보다 먼저 적용해 현재 동작 유지, AC-X3 fixture 해시에 `sha256:` 접두사 |
| v4 | 2026-12-18 | contract | TA3 | O7 사전 측정에서 batch가 기준보다 느림(247.6 ms 대 188.7 ms). 사용자 결정으로 batch 항목을 MCP 서버 status worker 풀에서 실행(PJ19), 관련 테스트 3개와 사전 측정 검사 추가 |
| v5 | 2026-12-18 | contract | TA8 | TA3·TA6 고정 소비자 목록에서 빠진 `mcp-management.test.mjs`(도구 개수)와 `tui-package-consumer.test.mjs`(조건부 shim `init`/`status`)를 TA8로 정리 |
| v6 | 2026-12-18 | contract | TA9 | 최종 전체 회귀에서 드러난 패키지 결함(`scripts/build.mjs`가 매니페스트에만 있어 패킹 설치 실패)과 남은 테스트 소비자 6개 파일을 TA9로 정리 |
| v7 | 2026-12-18 | contract | TF1 | 최종 리뷰 minor 2건(`lib/mcp` 생성물 잔재, Grok 진입 안내 문장 pin 없음)을 후속 태스크 TF1로 수정 (사용자 요청) |
