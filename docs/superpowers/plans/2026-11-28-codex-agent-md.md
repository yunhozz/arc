# Codex 에이전트 원본 md 전환 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Codex 에이전트 원본 6개를 frontmatter와 본문으로 된 md(`codex/agents/arc-<role>.md`)로 바꿉니다. 설치기는 패키지를 읽을 때 md를 지금과 같은 TOML 템플릿으로 변환합니다.

**Architecture:**
- 의존성 없는 원본 이름 규칙 모듈(`lib/platforms/agent-templates.mjs`)을 새로 만듭니다.
- Codex 전용 변환 모듈(`lib/platforms/formats/codex-markdown.mjs`)을 새로 만듭니다.
- `verifyPayload`가 원본 md를 읽고 descriptor의 `agentTemplates.compile`로 변환합니다. 변환 결과는 설치 파일 이름 키(`arc-<role>.toml`)로 `modelInputs`에 넣습니다.
- 그 뒤 파이프라인(`renderProfiles`, `plan.mjs`, `role-routing.mjs`)은 바뀌지 않습니다.

**Tech Stack:** Node ≥22 ESM, `node:test`, 내장 TOML parser(`lib/models/config.mjs`의 `parseToml`), Python `unittest`(테스트만)

**Spec:** `docs/superpowers/specs/2026-11-28-codex-agent-md-design.md` (v2, sha256 268ddc338b77bdf3bb5c908bc6d560ff5861141e161feb73e670bfe20fa83d82)

## Global Constraints

- 브랜치는 `feat/ecc-role-reinforcement`, 기준 HEAD는 `cbf1f1ae`입니다. 새 브랜치는 만들지 않습니다(U3).
- 설치 결과는 TOML 그대로입니다. 설치 파일 이름, 형식, `name`, 소유 마커는 바꾸지 않습니다(U1).
- 설치되는 `~/.codex/agents/arc-*.toml`과 `arc-routing-*.toml`은 `cbf1f1ae` 결과와 바이트 단위로 같아야 합니다. 예외는 `developer_instructions = """` 바로 다음에 들어가는 `# <Role>`과 빈 줄, 두 줄뿐입니다(J6′).
- frontmatter 키는 `name`(`arc_<role>`)과 `description` 두 개뿐입니다(J1).
- 역할 제목은 `Scouter`, `Architect`, `Planner`, `Implementer`, `Tester`, `Reviewer`입니다(§4 규칙 5).
- 원본 md에서 허용하지 않는 것: CR, BOM, tab과 LF를 뺀 제어 문자(S4)
- 다음 경로는 바꾸지 않습니다(C4, A8, J7, §10).
  - `lib/runtime/**`, `shared/skill/runtime/**`
  - `instruction-contracts.json`의 protected 대상
  - `docs/superpowers/**`
  - `README.md`, `docs/harness-operation.md`, `codex/skill/**`
  - `claude/`, `gemini/`, `grok/agents/*`
  - `scripts/*`, `package.json`
  - `tests/installer-parity.json` (SC1)
- Python 테스트 메서드 이름과 Node 테스트 이름은 바꾸지 않습니다. parity ledger의 `destinations`가 이 이름을 참조합니다(PJ7).
- Python은 항상 `PYTHONDONTWRITEBYTECODE=1`로 실행합니다.
- 커밋 메시지 형식은 `type(scope): 한국어 설명`입니다. 커밋은 Orchestrator가 합니다.

## Review Focus

1. **나중에 원본 본문에 `\`, `"""`, `""""`가 들어가는 경우.** 변환 결과를 다시 parse한 값이 원본과 같아야 합니다. T1 escape 테스트가 확인합니다.
2. **문장 중간에 `'`가 있는 description**(Implementer 설명 문구). 거부하지 않고 바이트 그대로 유지해야 합니다. T1 단위 테스트와 T2 실제 원본 왕복 테스트가 확인합니다.
3. **원본이 CRLF로 checkout된 경우**(예: Windows `autocrlf`). 조용히 바꾸지 않고 `ARC_TARGET_CONFIGURATION`으로 분명하게 실패해야 합니다(S4). T1 CR 거부 테스트가 확인합니다.
4. **이전 버전 설치 위에 업그레이드하는 경우.** 소유 판정이 유지되고, 덮어쓰기와 marker hash 갱신이 되어야 합니다. residual과 충돌은 없어야 합니다. T2의 V3 확인 항목입니다.
5. **설치 확장자가 md가 아닌데 `compile`이 없는 descriptor.** 패키지 검증이 실패해야 합니다(S2). T2의 `manifest.test.mjs` 새 테스트가 확인합니다.

---

## 시작 전 검증: V1 기준선 확보 (작업 아님, T1보다 먼저)

- [ ] **V1-a (Orchestrator):** `cbf1f1ae`에 고정된 BASE worktree를 준비합니다(`build/` 복사, `node_modules` 심볼릭 링크). 경로, HEAD, 상태를 Tester brief에 넣습니다.
- [ ] **V1-b (Tester, mode: task):** BASE에서 다음 check 스크립트를 실행하고 결과를 scratch에 저장합니다. 전체 테스트(`npm test`, Python 전체)는 여기서 실행하지 않습니다. 테스트 실패의 기준선 여부는 실패가 관찰될 때 BASE에서 같은 테스트를 다시 실행해 가립니다(v2 개정).
  - `npm run check:manifest`
  - `npm run check:role-policy`
  - `node scripts/update-runtime-assets.mjs --check`
  - `node tests/node/fixtures/installed-layout.mjs --diff`
  - 환경 원인 실패를 따로 표시합니다. 이 checkout에만 있는 무시 파일 `scripts/update-superpowers-local.sh`와 `codex/skill/.DS_Store`, 그리고 CLI 인증 `Incomplete` 간헐 실패가 여기에 해당합니다.
- [ ] **V1-c (Tester):** BASE의 `lib/installer` API로 A3 조합을 scratch HOME에 렌더링해 저장합니다.
  - 조합: 언어 `en`/`ko` × {기본 preset, 임의 모델 설정 1개(예: `arc_implementer` 모델을 `custom-model`로)} × {standalone, composite routing}
  - 저장 대상: `~/.codex/agents/arc-*.toml`, `arc-routing-*.toml`
  - composite는 `tests/node/fixtures/install-mode.mjs`의 `compositeContext`/`standalone`/`publish` 흐름을 참고합니다.
  - A4용 이전 버전 설치 HOME(standalone, composite)도 함께 만들어 scratch에 보관합니다.
  - Tester는 worktree나 브랜치를 만들지 않습니다.

---

### Task 1: 원본 이름 규칙과 Codex md 변환 모듈

**Files:**
- Create: `lib/platforms/agent-templates.mjs`
- Create: `lib/platforms/formats/codex-markdown.mjs`
- Create: `tests/node/codex-markdown.test.mjs`
- Modify(재생성): `MANIFEST.sha256`. 새 `lib` 파일이 목록에 없으면 `verifyPayload`가 "Missing entry or hash mismatch"로 실패합니다.

allowedPaths: `lib/platforms/agent-templates.mjs`, `lib/platforms/formats/codex-markdown.mjs`, `tests/node/codex-markdown.test.mjs`, `MANIFEST.sha256`

**Interfaces:**
- Produces:
  - `agentTemplateFile(role: string): string`
    - 위치: `lib/platforms/agent-templates.mjs`, import 없음
    - `role`은 `arc_<role>` 형식이고, 반환값은 `` `arc-${role.slice(4)}.md` ``입니다.
  - `compile(bytes: Buffer|Uint8Array, role: string): Buffer`
    - 위치: `lib/platforms/formats/codex-markdown.mjs`
    - `role`은 `arc_<role>` 형식입니다(PJ1).
    - 실패하면 `TargetConfigurationError`(`../../installer/target-errors.mjs`, code `ARC_TARGET_CONFIGURATION`)를 던집니다.
    - import는 `parseToml`(`../../models/config.mjs`)과 `TargetConfigurationError` 두 가지입니다.
- Consumes: 없음

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/node/codex-markdown.test.mjs`, 합성 입력만 씀)
  - `agentTemplateFile maps role ids to md names`
    - `agentTemplateFile('arc_planner') === 'arc-planner.md'`
    - 6개 역할 모두 확인합니다.
  - `compile emits the exact TOML template`
    - 입력: `---\nname: arc_planner\ndescription: Draft implementation plans for Orchestrator\n---\n\n# Planner\n\nbody\n`
    - 기대 출력: `name = "arc_planner"\ndescription = "Draft implementation plans for Orchestrator"\ndeveloper_instructions = """\n# Planner\n\nbody\n"""\n`
    - 위 바이트와 `assert.deepEqual`로 비교합니다.
  - `compile round-trips escaped bodies`
    - 본문 후보: `a\\b\n`, `x"""y\n`, `x""""y\n`, `""""""\n`, `tab\there\n`
    - 각각 `parseToml(compile(...).toString())`의 키 집합이 `['description','developer_instructions','name']`이고, 각 값이 입력과 같아야 합니다.
  - `compile keeps a mid-sentence apostrophe`: description `Implement Orchestrator's brief`가 그대로 왕복합니다.
  - `compile rejects invalid sources`
    - 모두 `{code:'ARC_TARGET_CONFIGURATION'}`로 실패해야 합니다.
    - 원본 인코딩·제어 문자: BOM 접두, 본문의 `\r\n`, 본문의 `\u0001`, 본문의 `\u007f`, description의 U+2028
    - frontmatter 구조: 키 순서 뒤바뀜, `model:` 추가 키, 닫는 `---` 누락, 닫는 `---` 뒤 빈 줄 없음, 빈 줄 2개
    - 본문: 비어 있음, 끝에 `\n` 없음
    - 값 형식: 빈 값, 앞뒤 공백, `: ` 포함, ` #` 포함, 첫 글자 `"`/`[`/`- `/`? `
    - 이름: `name: arc_tester`를 `compile(..., 'arc_planner')`로 변환, 그리고 `name: arc_unknown`

- [ ] **Step 2: 실행해서 실패 확인**
  - Run: `node --test tests/node/codex-markdown.test.mjs`
  - Expected: 모듈이 없어서 FAIL

- [ ] **Step 3: `agentTemplateFile` 구현.** 명세 S1 그대로 한 줄 export입니다.

- [ ] **Step 4: `compile(bytes, role)` 구현.** 명세 §4·§5 규칙을 그대로 따릅니다.
  1. UTF-8 fatal로 decode합니다.
  2. BOM(U+FEFF)과 CR을 거부합니다. U+0000–U+001F 중 `\t`·`\n`을 뺀 문자와 U+007F도 거부합니다(PJ2).
  3. 첫 4줄은 `---`, `name: <v>`, `description: <v>`, `---`이어야 합니다. 그다음 줄은 빈 줄 하나입니다.
  4. 값을 §4 J5 규칙으로 검사합니다. `name`은 `^arc_(scouter|architect|planner|implementer|tester|reviewer)$`이고 `role`과 같아야 합니다.
  5. 본문은 비어 있지 않고 `\n`으로 끝나야 합니다.
  6. 출력은 `name = ${JSON.stringify(name)}\ndescription = ${JSON.stringify(description)}\ndeveloper_instructions = """\n${E(body)}"""\n`입니다.
     - `E`의 순서: 먼저 `\`를 `\\`로 바꿉니다. 그다음 연속된 `"` 3개 이상인 묶음에서 세 번째마다 `\"`로 바꿉니다.
  7. 사후 검증: `parseToml` 결과의 키 집합과 값이 입력과 다르면 실패합니다(J4).

- [ ] **Step 5: 테스트 통과 확인**
  - Run: `node --test tests/node/codex-markdown.test.mjs`
  - Expected: PASS

- [ ] **Step 6: MANIFEST 재생성과 확인**
  - Run: `node scripts/update-manifest.mjs`, 이어서 `npm run check:manifest`
  - Expected: check 통과. `MANIFEST.sha256`의 diff는 새 `lib` 파일 2줄 추가뿐입니다.

- [ ] **Step 7: 커밋 (Orchestrator, 수락 후).** 메시지 예: `feat(installer): Codex 에이전트 md 원본 변환 모듈 추가`

**수락 기준과 필요한 검사 (fresh Tester):**
- 실행할 검사와 관련 테스트
  - `node --test tests/node/codex-markdown.test.mjs`: 새 기능
  - `node --test tests/node/manifest.test.mjs`: MANIFEST와 `verifyPayload`
  - `npm run check:manifest`
- 판정: 관련 테스트에 새 실패가 없어야 합니다. 실패가 있으면 BASE worktree에서 같은 테스트를 다시 실행해 기준선 실패인지 가립니다(A7 부분). 새 모듈이 기존 경로에 연결되지 않았다는 것은 `git diff`로 확인합니다.
- 근거: 명세 §4 J5·S4 규칙과 §5 escape·사후 검증 규칙을 모두 테스트하는지, 테스트 목록과 대조합니다.
- 보류 조건: 없음

---

### Task 2: Codex 원본 md 전환과 설치 파이프라인 연결

원본을 옮기는 순간 원본을 읽는 테스트가 모두 깨집니다. 그래서 원본, `lib`, fixture, Node·Python 테스트는 나눌 수 없는 한 작업입니다.

**Files:**
- Delete: `codex/agents/arc-{scouter,architect,planner,implementer,tester,reviewer}.toml`
- Create: `codex/agents/arc-{scouter,architect,planner,implementer,tester,reviewer}.md`
- Modify:
  - `lib/platforms/codex.mjs:7-17`
  - `lib/installer/manifest.mjs:52-65`
  - `lib/prompts/render.mjs:83-160` (EXPECTED 키), `:235-260`
  - `lib/prompts/agent-fragments.json:219,232,248,267,282,299`
  - `lib/policy/render.mjs:35`
- Create: `tests/node/fixtures/agent-source.mjs` (PJ3)
- Create: `tests/codex_agent_source.py` (Python 테스트 전용 helper, S6, PJ4)
- Modify(재생성): `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Test(Modify): 아래 "테스트 변경표"의 파일들, 그리고 `tests/node/codex-markdown.test.mjs`(원본 형식 테스트 추가)

allowedPaths: `codex/agents/`, `lib/platforms/codex.mjs`, `lib/installer/manifest.mjs`, `lib/prompts/render.mjs`, `lib/prompts/agent-fragments.json`, `lib/policy/render.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/agent-source.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/codex-markdown.test.mjs`, `tests/node/agent-fragments.test.mjs`, `tests/node/instruction-language.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/management-operations.test.mjs`, `tests/node/management-status.test.mjs`, `tests/node/platform-registry.test.mjs`, `tests/node/plan.test.mjs`, `tests/node/preset.test.mjs`, `tests/node/profile-render.test.mjs`, `tests/node/rule-pins.test.mjs`, `tests/node/uninstall.test.mjs`, `tests/node/upgrade-harness.test.mjs`, `tests/node/upgrade-state.test.mjs`, `tests/codex_agent_source.py`, `tests/test_arc_policy.py`, `tests/test_codex_models.py`, `tests/test_harness_contract.py`, `tests/qa_model_cases.py`, `tests/node/role-fixtures.mjs`, `tests/node/parity-check.test.mjs`, `tests/node/test-scope-contract.test.mjs` (v3 추가), `tests/node/role-routing-install.test.mjs`, `tests/node/install-mode.test.mjs` (v4 추가), 그리고 아래 v4 전체 실행에서 "저장소 원본을 `.toml` 이름으로 읽어서 실패"로 확인된 테스트 파일

**Interfaces:**
- Consumes: T1의 `agentTemplateFile(role)`, `compile(bytes, role)`
- Produces:
  - `CODEX_INSTALLER.agentTemplates = Object.freeze({compile})`
  - `readAgentTemplate(platform: string, installedName: string): Buffer`
    - 위치: `tests/node/fixtures/agent-source.mjs`
    - codex는 `codex/agents/<installedName에서 .toml을 .md로>`를 읽어 `compile(bytes, 'arc_' + role)`의 결과를 돌려줍니다.
    - 다른 플랫폼은 원본 바이트를 그대로 돌려줍니다.
    - 저장소 경로는 `import.meta.url` 기준으로 찾습니다.
  - Python helper `tests/codex_agent_source.py`
    - `source_path(role: str) -> Path`
    - `load_source(role: str) -> dict`
      - 반환 키는 `name`, `description`, `developer_instructions`입니다. `developer_instructions`는 제목을 포함한 본문 전체입니다.
      - 순수 Python으로 좁게 parse합니다.
    - `source_toml_bytes(role: str) -> bytes`
      - `node --input-type=module -e`로 `compile`을 호출합니다. cwd는 REPO입니다.
    - `role`은 `scouter` 형식입니다.
    - 모듈 이름이 `test_`로 시작하지 않으므로 unittest discover가 테스트로 잡지 않습니다.

- [ ] **Step 1: 원본 md 6개 만들기, TOML 6개 삭제**
  - 각 md는 다음을 이어 붙인 것입니다.
    - `---\nname: <기존 name>\ndescription: <기존 description>\n---\n\n# <Role>\n\n`
    - `cbf1f1ae` TOML의 `developer_instructions` 값(parse한 문자열, 끝 `\n` 포함)
  - 기존 본문에는 `\`와 `"""`가 없으므로(명세 §5) parse한 값이 곧 원문입니다.

- [ ] **Step 2: 원본 형식 테스트 추가** (`tests/node/codex-markdown.test.mjs`)
  - `codex sources follow the md template shape`
    - `codex/agents/`에 있는 파일이 정확히 `arc-<6 roles>.md`이고, `.toml`은 없습니다.
    - 각 파일은 frontmatter 키가 `name`, `description` 순서이고, 구분용 빈 줄이 하나 있습니다.
    - 본문은 `# <Role>\n\n{{ARC_OUTPUT_LANGUAGE_POLICY}}`로 시작합니다.
    - 제목 줄은 `claude/`, `gemini/`, `grok/agents/arc-<role>.md`에서 frontmatter 뒤 첫 `# ` 줄과 같은 글자입니다(S3).
  - `codex sources compile and round-trip`
    - 6개 모두 `parseToml(compile(md))`의 값이 frontmatter 값, 본문과 같습니다.

- [ ] **Step 3: `lib` 변경**
  - `codex.mjs`
    - `import {compile} from './formats/codex-markdown.mjs'`
    - `agentTemplates: Object.freeze({compile})`를 추가합니다.
  - `manifest.mjs:52`
    - 원본 키를 `` `${payloadPrefix}/agents/${agentTemplateFile(`arc_${role}`)}` ``로 바꿔 `required`에 넣습니다.
    - `runtime.profile.ext !== 'md'`이고 `typeof descriptor.agentTemplates?.compile !== 'function'`이면 `Error(`Agent template compiler is missing: ${runtime.id}`)`를 던집니다(S2, PJ5).
    - 변환은 `required` 존재 검사(54행) 뒤로 옮깁니다. 그래야 "Required runtime asset is missing" 오류가 먼저 나오는 순서가 유지됩니다(PJ6).
    - 결과는 설치 이름 키 `standaloneProfileFile(runtime, ...)`로 `modelInputs[id].profiles`에 넣습니다.
    - 56–65행은 그대로입니다. 이제 변환된 TOML을 받습니다.
  - `prompts/render.mjs`
    - EXPECTED의 codex 키 6개를 `.md`로 바꿉니다. fragment 목록은 그대로입니다.
    - `renderAgentProfile`에서 `bounds(source, text)`를 `bounds(path, text)`로 바꿉니다.
    - 259행 `source.startsWith('codex/')`를 `path.endsWith('.toml')`로 바꿉니다.
    - `templateSources`의 반환 순서를 지금처럼 claude → codex → gemini → grok로 유지합니다(PJ8).
      - 방법: 설치 경로에서 확장자를 뗀 값이 source에서 확장자를 뗀 값과 같은 항목(자기 플랫폼 원본)을 EXPECTED 키 순서로 정렬합니다. 나머지 항목은 지금처럼 뒤에 붙입니다.
  - `agent-fragments.json`: codex `path` 6개를 `.md`로 바꿉니다. 위치와 fragment 목록은 그대로입니다.
  - `policy/render.mjs:35`: `` `${platform}/agents/${agentTemplateFile(`arc_${audience}`)}` ``로 바꿉니다. `getPlatform` import가 다른 곳에서 쓰이지 않으면 import 줄에서만 뺍니다.

- [ ] **Step 4: S2 테스트 추가** (`tests/node/manifest.test.mjs`)
  - 테스트 이름: `payload verification requires an agent template compiler for non-md profiles`
  - 기본 installer registry를 바탕으로 codex descriptor에서만 `agentTemplates`를 뺀 registry를 만듭니다. `createInstallerRegistry({runtime, descriptors})`를 쓰고, 순서는 runtime id 순서와 같아야 합니다.
  - `verifyPayload({packageRoot: <repo>, safeFs, platforms})`가 `/Agent template compiler is missing: codex/`로 실패해야 합니다.

- [ ] **Step 5: 테스트 원본 참조 갱신.** 테스트 이름은 바꾸지 않습니다(PJ7).

  | 위치 | 처리 |
  |---|---|
  | `agent-fragments.test.mjs:104`, `instruction-language.test.mjs:40-44`, `manifest.test.mjs:90`, `rule-pins.test.mjs:34-37` | 명세 §11. 원본 경로와 개수를 `.md`로 바꾸고, 내용이 필요하면 `readAgentTemplate`를 씁니다. |
  | `management-operations.test.mjs:78` | 원본 복사 대신 `readAgentTemplate('codex', name)`을 씁니다. |
  | `profile-render.test.mjs:11`의 `profiles('codex')` | `readAgentTemplate`로 변환한 뒤 eol 치환을 적용합니다. CR은 변환 뒤에만 넣습니다. |
  | `plan.test.mjs:8`의 `payload()` | codex profiles를 `readAgentTemplate`로 채웁니다(SC2). |
  | `plan.test.mjs:226-229` `renderingBaseline` | codex 4개 값은 실제 관측 digest로 갱신합니다. claude 4개(230–233행)는 그대로여야 합니다(PJ9). |
  | `upgrade-harness.test.mjs:33` | payload의 codex profiles에 `readAgentTemplate`를 씁니다(SC2). |
  | `preset.test.mjs:5`, `:62`, `:121` | 원본 읽기와 복사를 `readAgentTemplate`로 바꿉니다. 5행은 변환된 TOML 문자열에 지금과 같은 `.replace`를 적용합니다. |
  | `uninstall.test.mjs:4`, `:18` | 원본 읽기와 복사를 `readAgentTemplate`로 바꿉니다. |
  | `upgrade-state.test.mjs:32`(orphan), `:54` | 원본 복사를 `fs.writeFileSync(dest, readAgentTemplate(platform, name))`로 바꿉니다. |
  | `management-status.test.mjs:88` | 원본 복사를 `readAgentTemplate(platform, 'arc-tester.'+ext)`로 바꿉니다. |
  | `platform-registry.test.mjs:239` | `readAgentTemplate(id, ...)`를 씁니다. |
  | `test_arc_policy.py` 88, 158, 166, 196–197, 305, 312, 437, 449, 484, 501, 509, 525–526, 532, 536, 702, 749–750행 | `tomllib.loads(원본)`을 `load_source(role)`로 바꿉니다. |
  | `test_arc_policy.py` 169, 213행 | `glob("*.toml")`을 `glob("*.md")`로 바꿉니다. |
  | `test_arc_policy.py` 674행 | MANIFEST 이름을 `codex/agents/arc-scouter.md`로 바꿉니다. 675–676행의 부정 단언은 그대로 둡니다(PJ10). |
  | `test_codex_models.py:215, 275` | `codex/agents`의 `*.md` 이름 집합이 6개 md 이름과 같고, `*.toml`은 없음을 확인합니다. `ROLE_FILES`와 `node_profile_files()` 기대값(설치 이름 `.toml`)은 그대로입니다. |
  | `test_codex_models.py:277-280` | 277행은 `load_source`를 씁니다. 279행 `render_profile`의 첫 인자는 `source_toml_bytes(role)`입니다. |
  | `test_harness_contract.py:264` | 원본 경로를 `codex/agents/arc-implementer.md`로 바꿉니다. |
  | `test_harness_contract.py:394-407` `render_profile` | path가 `codex/agents/arc-*.md`이면 Node 코드 안에서 `compile`한 뒤 `codex/agents/arc-<role>.toml` 경로로 `renderAgentProfile`을 호출합니다(SC2). |
  | `test_harness_contract.py:458` | `load_source("planner")["developer_instructions"]`를 쓰거나 md 원문 전체를 씁니다. 단언 대상 문구는 그대로 남아 있습니다. |
  | 명세 §11 "분류할 곳" 중 변경 없음 | `plan.test.mjs:88`, `install-mode-switch.test.mjs:36`, `transaction.test.mjs:79`, `upgrade-state.test.mjs:30`, `uninstall.test.mjs:5-10`, `preset.test.mjs:12`. 모두 설치 경로나 합성 값입니다. |
  | v3 추가: `qa_model_cases.py:70,81`, `role-fixtures.mjs:137-139`, `parity-check.test.mjs:49`, `test-scope-contract.test.mjs:105,330-334,367-368` | 저장소 원본을 `.toml` 이름으로 읽거나 조회합니다. 원본 경로는 `.md`로 바꾸고, TOML 내용이 필요하면 `readAgentTemplate`(Node) 또는 `source_toml_bytes`(Python)를 씁니다. 정책 출력 맵 조회는 `.md` 키를 씁니다. 테스트 이름은 바꾸지 않습니다. |
  | v4 추가: `role-routing-install.test.mjs:20-26`, `install-mode.test.mjs:23` | v3와 같은 방식으로 고칩니다. 이어서 무시 파일이 없는 깨끗한 mirror worktree에서 `npm test`와 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_*.py`를 한 번씩 실행하고, 같은 명령을 BASE에서 실행한 결과와 비교합니다. 새 실패 가운데 저장소 Codex 원본을 `.toml` 이름으로 읽어서 생긴 것만 같은 방식으로 고치고, 그 밖의 새 실패는 고치지 않고 보고합니다(Implementer 단계 탐색용 실행이며, 최종 검증의 전체 회귀를 대신하지 않습니다). |
  | 그 밖의 변경 없음 | `install-mode-publication.test.mjs:31`, `install-mode-uninstall.test.mjs:27`, `test_claude_payload.py:329`, `fixtures/install-mode.mjs:44`(모두 설치 경로). `tests/installer-parity.json`(SC1). |

- [ ] **Step 6: 생성물 재생성과 check 실행**
  - Run, 순서대로:
    1. `npm run update:role-policy`
    2. `npm run check:role-policy`
    3. `node scripts/update-runtime-assets.mjs --check`
    4. `node scripts/update-manifest.mjs`
    5. `npm run check:manifest`
    6. `node tests/node/fixtures/installed-layout.mjs --diff`
    7. `node tests/node/fixtures/installed-layout.mjs --write`
  - Expected:
    - role-policy 갱신 결과는 diff가 없습니다(관리 블록을 그대로 옮겼기 때문입니다).
    - check 명령은 모두 통과합니다.
    - MANIFEST: `.toml` 6줄이 `.md` 6줄로 바뀌고, 고친 `lib` 파일의 hash가 바뀝니다.
    - golden: `--diff`가 `codex/write/en`과 `codex/write/ko`의 `agents/arc-*.toml` hash 12개만 보여 줍니다(A5).

- [ ] **Step 7: 관련 테스트 실행**
  - Run: 아래 "관련 테스트와 이유"의 Node 테스트 파일 전부(`node --test <files>`)와 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_arc_policy.py tests/test_codex_models.py tests/test_harness_contract.py`
  - Expected: 새 실패가 없습니다. 실패가 있으면 BASE에서 같은 테스트를 다시 실행해 기준선 실패인지 가립니다.

- [ ] **Step 8: 커밋 (Orchestrator, 수락 후).** 메시지 예: `refactor(codex): 에이전트 원본을 md로 전환하고 설치 시 TOML로 변환`

**수락 기준과 필요한 검사 (fresh Tester):**
- A1: Step 2 테스트, 그리고 `codex/agents/` 목록 확인
- A2: scratch에서 BASE의 `codex/agents/arc-<role>.toml`(`cbf1f1ae`)을 parse한 값과 현재 md를 비교합니다. 본문에서 `# <Role>\n\n`을 뗀 내용, `name`, `description`이 6개 모두 같아야 합니다.
- A3 (V2): V1-c와 같은 조합을 현재 트리로 렌더링해 BASE 결과와 diff합니다.
  - 모든 파일이 `developer_instructions = """` 다음에 `# <Role>`과 빈 줄, 두 줄만 다릅니다.
  - standalone 6개, routing 6개, en/ko, preset 2종 모두에 적용됩니다.
- A4 (V3)
  - `node --test tests/node/upgrade-harness.test.mjs tests/node/install-mode-*.test.mjs`를 실행합니다.
  - scratch 업그레이드 시뮬레이션을 실행합니다. V1-c의 BASE 설치 HOME에 현재 트리의 `verifyPayload` → `collectInstalledState` → `buildUpgradePlans` → 적용을 돌립니다. `install-mode-models-upgrade.test.mjs:25` 흐름을 참고합니다.
  - 확인할 것:
    - Codex profile이 소유 파일로 판정되고 `updated`로 덮어써집니다.
    - `residualPaths`가 비어 있고, 소유 충돌이 없습니다.
    - composite marker의 `profiles[role].hash`가 새 routing 바이트의 sha256과 같습니다.
    - 결과 바이트가 현재 트리로 새로 설치한 결과와 같습니다.
- A5: golden diff가 12개 값으로 한정됩니다. read-only `git diff`로 확인합니다.
- A6: Step 6의 check 명령이 모두 통과하고, `node --test tests/node/manifest.test.mjs`(`verifyPayload`)가 통과합니다.
- A7: 관련 테스트의 실패는 BASE에서 같은 테스트를 다시 실행해 분류합니다. 기준선 실패와 환경 원인 실패는 근거와 함께 따로 분류합니다. 전체 테스트 비교는 최종 검증에서 합니다.
- A8: `git diff cbf1f1ae -- lib/runtime shared/skill/runtime`의 결과가 비어 있습니다. `instruction-contracts.json`의 protected 파일 29개에도 diff가 없습니다.
- 관련 테스트와 이유
  - `codex-markdown`: 원본 형식과 왕복
  - `manifest`: S2와 `verifyPayload`
  - `agent-fragments`, `profile-render`, `instruction-language`, `rule-pins`: fragment와 정책 대상 경로
  - `plan`: `renderingBaseline`
  - `upgrade-*`, `install-mode-*`: A4
  - `preset`, `uninstall`, `management-*`, `platform-registry`: 원본 참조 변경
  - Python 3개 파일: S6 helper
  - `parity-check`: SC1. 테스트 이름이 유지됐는지 확인합니다.
- 보류 조건: 없음(SC1·SC2는 명세 v2에 반영됨)

---

## 최종 검증 (모든 작업을 수락한 뒤)

**1. final-mode Tester (최종 HEAD 기준)**
- 계약 테스트 전체
  - `npm test`: `tests/node/*.test.mjs` 전체. `parity-check`와 `package` 포함
  - `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_*.py`
- check 스크립트
  - `npm run check:manifest`
  - `npm run check:role-policy`
  - `node scripts/update-runtime-assets.mjs --check`
  - `node tests/node/fixtures/installed-layout.mjs --diff`: 변경 없음이어야 합니다.
- 사용자가 승인한 전체 회귀(`npm test`, Python 전체)는 final-mode Tester의 후속 실행으로 한 번 돌립니다.
- 실패한 테스트는 BASE worktree(`cbf1f1ae`)에서 같은 테스트를 단독으로 다시 실행해 기준선 실패, 새 실패, 환경 원인 실패, 간헐 후보로 분류합니다.

**2. 겹치는 파일 재확인**
- `MANIFEST.sha256`(T1, T2)와 `tests/node/codex-markdown.test.mjs`(T1, T2)
- T2에서 `codex-markdown.mjs`를 고쳤다면 그 파일과 T1 테스트도 다시 봅니다.

**3. 전체 회귀 trigger 판단(잠정): 해당함**
- 이유: `verifyPayload`는 모든 install, upgrade, status, uninstall 테스트가 공유하는 경로입니다.
- 대체 검사 목록: 위 계약 테스트와 check 스크립트 전체, 그리고 A3와 A4 scratch 비교를 최종 HEAD에서 다시 실행합니다.

**4. 최종 Reviewer 1회 (전체 변경, `cbf1f1ae..HEAD`)**
- 중점
  - §5 escape와 사후 검증
  - S2 실패 경로
  - `templateSources`의 순서 유지
  - 설치 경로 참조를 잘못 바꾸지 않았는지
  - A8 범위
  - `renderingBaseline` 갱신 근거
- Reviewer finding은 Implementer → Reviewer로 처리합니다. Tester를 다시 배정하지 않습니다.

## 의존성

- V1 → T1 → T2 → final-mode Tester → 최종 Reviewer
- T1은 독립적으로 수락하고 커밋할 수 있습니다.
- T2는 T1의 `compile`과 `agentTemplateFile`을 씁니다.

## 작성자 판단 (PJ)

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | `compile`의 `role` 인자는 `arc_<role>` 형식이고, export 이름은 `compile` 하나입니다(별칭 없음). | `agentTemplateFile`, `standaloneProfileFile`과 같은 형식. 명세 §5 |
| PJ2 | S4의 제어 문자는 U+0000–U+001F 중 `\t`·`\n`을 뺀 문자와 U+007F입니다. | TOML basic string이 금지하는 범위와 같음 |
| PJ3 | Node 테스트용 공통 helper `tests/node/fixtures/agent-source.mjs`의 `readAgentTemplate`를 둡니다. | 원본 참조 약 14곳의 중복을 줄임. 명세 §11 "compile을 직접 import" 원칙 안 |
| PJ4 | Python helper는 `tests/codex_agent_source.py`입니다. TOML 바이트가 필요한 곳만 Node `compile`을 subprocess로 호출합니다. | 변환 규칙을 Python에 다시 구현하지 않음. 설치 코드에는 Python 의존성이 없음(S6) |
| PJ5 | S2 오류 문구는 `Agent template compiler is missing: <id>`입니다. `PayloadValidationError`로 감싸집니다. | 기존 오류 형식과 같음 |
| PJ6 | 변환은 `required` 존재 검사 뒤에 합니다. | 기존 오류 우선순위 유지 |
| PJ7 | 테스트 이름을 바꾸지 않습니다. | parity ledger의 `destinations` 보호 |
| PJ8 | `templateSources`의 검증 순서(claude → codex → gemini → grok)를 유지합니다. | 기존 주석 "Preserve the default template validation order and its first error"를 지킴. EXPECTED 키가 바뀌면 codex 항목이 뒤로 밀리기 때문 |
| PJ9 | `renderingBaseline`의 codex 4개 값은 관측값으로 갱신합니다. 바이트 차이가 제목 두 줄뿐이라는 근거는 A3가 맡습니다. | 출력에 제목이 들어가므로 digest가 바뀌는 것이 정상 |
| PJ10 | `test_arc_policy.py:675-676`의 `user-*.toml` 부정 단언은 그대로 둡니다. | 사용자 파일 제외를 확인하는 단언이고, 원본 경로 참조가 아님 |
| PJ11 | 새 `lib` 모듈을 `manifest.mjs`의 `required` 목록에 추가하지 않습니다. | 기존 `formats/*.mjs`도 목록에 없음. MANIFEST 전체 검사로 충분함 |
| PJ12 | 작업은 2개입니다. | T2는 원본 이동과 그것을 읽는 모든 테스트가 나눌 수 없는 묶음. T1은 단독으로 통과하는 상태를 남김 |

## 남은 결정

- 새 사용자 결정: 없음
- Orchestrator가 명세를 정정할 것: SC1, SC2
