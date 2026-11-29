# Codex 에이전트 원본 템플릿 md 전환 명세

- 버전: v2
- 날짜: 2026-11-28
- workflow: `codex-agent-md`
- 기준 브랜치: `feat/ecc-role-reinforcement`, 기준 HEAD: `cbf1f1ae`
- 경로: Architectural, 위험도 significant

## 1. 배경과 목표

다른 플랫폼(`claude/`, `gemini/`, `grok/`)의 에이전트 원본은 모두 `agents/arc-<role>.md`입니다. Codex 원본만 `codex/agents/arc-<role>.toml`입니다.

이번 작업의 목표는 다음과 같습니다.
- Codex 원본을 frontmatter와 본문으로 된 md로 바꿉니다.
- 본문에 다른 플랫폼과 같은 역할 제목을 넣습니다.
- 설치기는 패키지를 읽을 때 md를 지금과 같은 TOML 템플릿으로 변환합니다.

Codex 실행 환경은 `~/.codex/agents/*.toml`만 읽습니다. 그래서 설치 결과는 TOML로 유지합니다.

## 2. 범위

**포함**
- Codex 원본 6개를 md로 전환합니다.
- md를 TOML로 바꾸는 변환 모듈을 만듭니다.
- 패키지 읽기, fragment 검증, policy 대상 경로를 원본 md 기준으로 바꿉니다.
- MANIFEST와 설치 결과 golden을 다시 생성합니다.
- 원본 경로를 참조하는 테스트를 갱신하고, 변환 테스트를 새로 만듭니다.

**제외**
- 설치 결과의 형식, 파일 이름, 소유 판정, routing 이름 변경, bridge 인자 구성
- fragment와 언어 정책 텍스트의 TOML escape (지금 동작을 유지합니다. §13 L1)
- 다른 플랫폼의 원본
- 과거 기록인 `docs/superpowers/**`
- 다음 workflow인 지시문 리팩토링

## 3. 결정 기록

| ID | 출처 | 결정 | 근거 |
|---|---|---|---|
| U1 | 사용자 | md로 바꾸는 것은 원본뿐입니다. 설치 결과는 TOML로 유지합니다. | Codex 실행 환경 제약 |
| U2 | 사용자 | 이 작업을 별도 workflow로 먼저 하고, 지시문 리팩토링은 같은 브랜치에서 나중에 합니다. | 시작 확인 |
| U3 | 사용자 | 현재 브랜치 `feat/ecc-role-reinforcement`에서 진행합니다. 새 브랜치는 만들지 않습니다. | 시작 확인 |
| J1 | 작성자 판단, 확인됨 | frontmatter 키는 `name`(`arc_<role>`, 밑줄 형식)과 `description` 두 개뿐입니다. `model`, effort, `tools`는 없습니다. | Codex 실행 환경이 쓰는 이름을 유지합니다. 모델 필드는 설치기가 넣습니다. |
| J2′ | 사용자가 뒤집음 | 본문 첫 줄에 역할 제목 `# <Role>`과 빈 줄을 넣습니다. 위치는 다른 플랫폼과 같습니다(§4). | 시작 확인 때 "본문에 제목 추가"를 선택 |
| J3 | 작성자 판단, 확인됨 | 변환은 패키지를 읽을 때 한 번 합니다. 그 뒤 파이프라인은 TOML 템플릿을 그대로 받습니다. | 변경 범위가 가장 작고, 설치 쪽 함수를 건드리지 않습니다. |
| J4 | 작성자 판단, 확인됨 | 본문은 TOML basic multiline string 규칙으로 escape하고, 다시 parse해서 같은지 확인합니다. | 원본 내용이 TOML 의미로 바뀌는 것을 막습니다. |
| J5 | 작성자 판단, 확인됨 | frontmatter는 값 하나짜리 줄만 받는 좁은 parser로 읽습니다. 문장 중간의 작은따옴표는 허용합니다. | Implementer 설명 문구를 바꾸지 않기 위해서입니다. |
| J6′ | 사용자 결정에 따라 바뀜 | 설치되는 `~/.codex/agents/arc-*.toml`은 `cbf1f1ae`의 결과와 바이트 단위로 같아야 합니다. 예외는 `developer_instructions` 첫 부분에 들어간 제목 두 줄뿐입니다. 6개 역할, standalone과 routing 모두에 적용합니다. | 시작 확인 |
| J7 | 작성자 판단, 확인됨 | `docs/superpowers/**`는 고치지 않습니다. | 과거 기록 |
| S1 | 명세 단계 작성자 판단 | 원본 템플릿 파일 이름은 모든 플랫폼에서 `arc-<role>.md`로 고정합니다. 이 규칙은 의존성 없는 새 모듈 `lib/platforms/agent-templates.mjs`의 `agentTemplateFile(role)` 하나에만 둡니다. | 전환이 끝나면 네 플랫폼 원본이 모두 md입니다. runtime 모듈을 건드리지 않습니다(C4). |
| S2 | 명세 단계 작성자 판단 | 변환 함수는 설치기 descriptor의 선택 필드 `agentTemplates.compile`로 연결합니다. 설치 확장자(`runtime.profile.ext`)가 `md`가 아닌 플랫폼은 이 필드가 반드시 있어야 하며, 없으면 패키지 검증에서 실패합니다. | 기존 선택 필드 `agentTemplates.expectationsFrom`과 같은 자리입니다. |
| S3 | 명세 단계 작성자 판단 | 제목 형식은 변환기가 강제하지 않고 계약 테스트가 확인합니다. | 변환기를 형식 변환에만 집중시킵니다. |
| S4 | 명세 단계 작성자 판단 | 원본 md에는 CR, BOM, tab과 LF를 뺀 제어 문자를 허용하지 않습니다. 있으면 실패 처리합니다. | 지금 원본은 LF만 씁니다. escape해야 할 경우의 수가 줄어듭니다. |

새로 열린 사용자 결정은 없습니다.

## 4. 원본 md 형식

파일은 `codex/agents/arc-{scouter,architect,planner,implementer,tester,reviewer}.md` 6개입니다.

```
---
name: arc_planner
description: Draft implementation plans for Orchestrator
---

# Planner

{{ARC_OUTPUT_LANGUAGE_POLICY}}

[ARC role policy: contract begin]
...
[ARC role policy: contract end]

{{ARC_AGENT_FRAGMENT:...}}
```

**규칙**
1. 첫 줄은 `---`입니다. 이어서 `name: ` 줄, `description: ` 줄이 이 순서로 정확히 하나씩 있고, 그다음 줄이 `---`입니다.
2. 닫는 `---` 다음에는 빈 줄이 정확히 하나 있습니다. 이 빈 줄은 구분자이고 본문에 들어가지 않습니다.
3. 본문(body)은 구분자 뒤부터 파일 끝까지입니다. 비어 있으면 안 되고, `\n`으로 끝나야 합니다.
4. 본문은 지금 TOML의 `developer_instructions` 내용(여는 `"""` 뒤 첫 줄바꿈 다음부터 닫는 `"""` 앞까지)에 `# <Role>\n\n`을 앞에 붙인 것과 정확히 같아야 합니다.
5. 역할 제목은 `Scouter`, `Architect`, `Planner`, `Implementer`, `Tester`, `Reviewer`입니다. Claude·Gemini·Grok md와 같은 글자이고, 위치도 같습니다. 즉 frontmatter 뒤 빈 줄, `# <Role>`, 빈 줄, `{{ARC_OUTPUT_LANGUAGE_POLICY}}` 순서입니다.
6. 관리 블록 `[ARC role policy: contract begin/end]`과 fragment 마커는 지금 순서와 위치를 그대로 유지합니다.
7. `name`과 `description` 값은 지금 TOML 값과 같은 글자입니다.

**frontmatter 값 규칙 (J5)**
- 값은 비어 있지 않고, 앞뒤 공백이 없어야 합니다.
- 다음을 금지합니다: 제어 문자, U+2028/U+2029, `: `, ` #`.
- 첫 글자로 다음을 금지합니다: `"`, `'`, `[`, `]`, `{`, `}`, `,`, `%`, `@`, `` ` ``, `!`, `&`, `*`, `|`, `>`, `-?:` 다음에 공백이 오는 경우.
- 문장 중간의 `'`는 허용합니다.
- `name`은 `^arc_(scouter|architect|planner|implementer|tester|reviewer)$`이고, 파일 이름의 역할과 일치해야 합니다.

## 5. 변환 규칙 (`compileCodexTemplate`)

- 위치: 새 모듈 `lib/platforms/formats/codex-markdown.mjs`가 `compile(bytes, role) → Buffer`를 export합니다.
- 입력: §4 형식의 UTF-8 바이트입니다. BOM, CR, 허용하지 않는 제어 문자가 있으면 `TargetConfigurationError`로 실패합니다(S4).

출력 바이트는 정확히 다음과 같습니다.

```
name = <S(name)>\n
description = <S(description)>\n
developer_instructions = """\n
<E(body)>"""\n
```

- `S(v)`는 `JSON.stringify(v)`입니다. 지금 원본 값에는 escape할 문자가 없으므로 지금 TOML 줄과 바이트 단위로 같습니다.
- `E(body)`는 두 단계로 escape합니다.
  1. `\`를 `\\`로 바꿉니다.
  2. 연속된 `"`가 3개 이상이면, 각 묶음에서 세 번째마다 `\"`로 바꿉니다.
- 지금 본문에는 `\`와 `"""`가 없으므로 `E(body) = body`입니다(cbf1f1ae에서 Grep으로 확인).
- 사후 검증: `parseToml(output)`의 키 집합이 정확히 `{name, description, developer_instructions}`이고, 각 값이 입력과 같아야 합니다. 다르면 실패합니다(J4).

## 6. 설치 파이프라인 변경

| 위치 | 지금 | 바뀐 뒤 |
|---|---|---|
| `lib/installer/manifest.mjs:52` (`modelInputs` 구성) | `${prefix}/agents/${standaloneProfileFile}`(`.toml`)을 required에 넣고 바이트를 그대로 사용 | 원본 키는 `${prefix}/agents/${agentTemplateFile(role)}`(`.md`)입니다. 설치 확장자가 `md`가 아니면 `descriptor.agentTemplates.compile`로 변환합니다. 결과는 지금처럼 설치 파일 이름 키(`arc-<role>.toml`)로 `modelInputs[id].profiles`에 넣습니다. |
| `manifest.mjs:56-59` (`validateAgentTemplates`) | 설치 경로 키와 원본 바이트 | 설치 경로 키와 **변환된** TOML 바이트. 입력 형식은 지금과 같습니다. |
| `manifest.mjs:60-63` (policy 갱신 여부 검사) | `POLICY_TARGETS` 경로의 원본 | 같은 방식입니다. 대상 경로가 `.md`로 바뀝니다. |
| `manifest.mjs:65` (`renderProfiles` 검증) | 원본 TOML | 변환된 TOML. 함수는 바뀌지 않습니다. |
| `lib/prompts/render.mjs` `EXPECTED` | 키 `codex/agents/arc-*.toml` | 키 `codex/agents/arc-*.md`. fragment 목록은 그대로입니다. |
| `render.mjs` `templateSources` | 설치 경로를 원본 경로에 연결(`startsWith(.../arc-<role>.)`) | 같은 연결 방식을 유지합니다. 원본 경로가 `.md`가 됩니다. |
| `render.mjs` `renderAgentProfile` | `bounds(source, text)`가 **원본** 확장자로 형식을 고름. `source.startsWith('codex/')`이면 `parseToml` | `bounds`는 **인자 `path`(설치 경로)** 의 확장자로 형식을 고릅니다. 사후 `parseToml`도 `path.endsWith('.toml')` 기준입니다. 이 함수가 받는 텍스트는 언제나 설치 형식이기 때문입니다. |
| `lib/prompts/agent-fragments.json` | target 경로 `.toml` 6개 | `.md` 6개 |
| `lib/policy/render.mjs:35` `POLICY_TARGETS` | `getPlatform(platform).profile.ext` | `agentTemplateFile` 기준(`.md`)입니다. `getPlatform` import는 다른 줄에서 계속 쓰면 유지합니다. |
| `lib/platforms/codex.mjs` | `agentTemplates` 없음 | `agentTemplates: Object.freeze({compile})`를 추가합니다. |
| `lib/platforms/agent-templates.mjs` | 없음 | 새로 만듭니다. `agentTemplateFile = role => \`arc-${role.slice(4)}.md\``이고 import가 없습니다. |

`plan.mjs`(`renderModelAssets`)와 `role-routing.mjs`는 `modelInputs`의 TOML 템플릿을 그대로 받습니다. 순서(모델 필드 → fragment → 언어 정책 → 재검증)도 바뀌지 않습니다.

## 7. 설치 결과 변화와 업그레이드

### 7.1 설치 결과 차이

`cbf1f1ae`의 결과와 비교하면 각 Codex profile에서 바뀌는 것은 다음 하나뿐입니다.
- `developer_instructions = """` 줄 바로 다음에 `# <Role>` 줄과 빈 줄, 두 줄이 들어갑니다.
- 그 밖의 바이트(name, description, 모델 필드 위치와 값, 언어 정책, fragment, 관리 블록, 끝 줄바꿈)는 같습니다.
- routing 변형(`arc-routing-<role>.toml`)도 같은 두 줄만 다릅니다. name이 `arc_routing_<role>`인 것과 description에 revision 태그가 붙는 것은 지금과 같습니다.

### 7.2 소유 판정과 drift 처리 (코드로 확인함)

- **standalone 소유 판정**: `formats/toml.mjs:isOwnedStandalone`은 관리 블록 시작 마커와 `name = "arc_<role>"` 줄 하나만 봅니다. 제목 줄은 TOML 문자열 안에 있어 영향이 없습니다. 이전 버전 설치 파일은 계속 소유 파일로 판정됩니다.
- **standalone 업그레이드**: `plan.mjs:84`는 소유 파일이면 내용을 비교하지 않고 새로 렌더링한 바이트로 덮어씁니다. 내용 hash로 drift를 판정하지 않으므로 제목이 추가돼도 충돌이나 residual이 생기지 않습니다. 정상 갱신으로 처리됩니다.
- **composite routing**: `role-routing.mjs:79-80`은 기존 routing 파일을 기존 marker의 `profiles[role].hash`와 비교합니다. 이 hash는 이전 버전이 직접 쓴 바이트의 값이므로 비교는 통과합니다. 그다음 제목이 들어간 새 바이트를 게시하고 marker hash를 새로 기록합니다(218-219행). 기대한 대로 갱신되며 충돌은 없습니다. 사용자가 직접 고친 routing 파일은 지금도 실패하며, 이 동작은 바뀌지 않습니다.
- **legacy profile**(`legacy-profiles.mjs:42-43`): 원본에서 다시 만들지 않는 `arc_qa` 계열이고 소유 마커와 mode hash로 판정합니다. 영향이 없습니다.
- **upgrade-state**(`upgrade-state.mjs`): 설치 경로와 settings만 보고, stateToken은 설치 파일 metadata의 hash입니다. 원본 payload 경로를 기록하지 않습니다. 영향이 없습니다.
- **runtime hash**: runtime 모듈(`lib/runtime/**`, `shared/skill/runtime/**`)을 바꾸지 않으므로 composite marker의 `runtime.hash`는 바뀌지 않습니다(C4).
- **bridge**: `role-bridge-args.mjs`는 설치된 TOML의 `developer_instructions`를 그대로 `-c developer_instructions=...`로 넘깁니다. 그래서 bridge 프롬프트에도 제목 두 줄이 들어갑니다. 의도한 결과입니다. `bridge-args-golden.json`은 합성 값 `"I"`를 쓰므로 바뀌지 않습니다.

### 7.3 사용자에게 보이는 업그레이드 결과

기존 설치를 업그레이드하면 Codex profile 6개가 갱신 대상으로 잡힙니다. composite 설치라면 해당 routing profile도 포함됩니다. 바뀐 내용은 위의 제목 두 줄뿐입니다. 다른 설치 파일(skill, settings, `config.toml`, `AGENTS.md`)에서는 이번 변경 때문에 생기는 차이가 없습니다.

## 8. 고정값과 fixture 영향 (C1 해소)

| 대상 | 영향 | 처리 |
|---|---|---|
| `tests/node/fixtures/installed-layout-golden.json` | `codex/write/en`(497–502행)과 `codex/write/ko`(583–588행)의 `agents/arc-*.toml` hash 12개가 바뀜. omit 조합에는 profile이 없음 | `node tests/node/fixtures/installed-layout.mjs --write`로 다시 생성합니다. diff는 이 12개 값으로 한정되어야 합니다. |
| `MANIFEST.sha256` | `codex/agents/arc-*.toml` 6줄이 `.md` 6줄로 바뀌고, 고친 `lib` 파일의 hash가 바뀜 | `node scripts/update-manifest.mjs`로 다시 생성합니다. 스크립트는 바꾸지 않습니다(디렉터리 단위로 순회). |
| `tests/node/fixtures/instruction-contracts.json` `protected` | Codex 원본과 이번에 고치는 파일이 없음(174–203행 확인) | 변경 없음 |
| `tests/node/fixtures/rule-pins.json` | `agent:planner`와 `agent:architect` 고정 문구는 본문에 그대로 남음 | 데이터는 변경 없음. 해석기인 `tests/node/rule-pins.test.mjs:34-37`(Codex를 `.toml` 원본으로 해석)은 변경 |
| `tests/node/fixtures/bridge-args-golden.json` | 합성 값 사용 | 변경 없음 |
| `tests/installer-parity.json` | 원본 `*.toml`을 가리키는 식(10262, 10338, 11940–11948행)은 `legacyInventory` 안에 있고, `scripts/check-installer-parity.mjs`의 `inventorySha`로 고정된 과거 기록입니다. | 변경 없음. 대신 `entries[].destinations`가 테스트 이름을 참조하므로 Python·Node 테스트 이름을 바꾸지 않습니다. |

## 9. C2–C4 해소

- **C2**: `scripts/update-role-policy.mjs`는 `POLICY_TARGETS`와 `buildPolicyOutputs`만 씁니다. 형식을 가리지 않습니다. 변경 없음입니다. 대상 경로는 §6 변경에 따라 자동으로 `.md`가 됩니다.
- **C3**: 문서는 모두 변경 없음입니다.
  - `docs/harness-operation.md:15`는 설치 위치 `agents/arc-*.toml`을 설명하므로 여전히 맞습니다.
  - 같은 문서 322행은 `../codex/agents` 디렉터리 링크라서 여전히 유효합니다.
  - `codex/skill/references/coordination.md:26`의 "Codex profiles are TOML"은 설치된 profile을 말하므로 여전히 맞습니다.
  - `README.md`에는 해당 언급이 없습니다.
- **C4**: 원본 확장자 규칙은 runtime registry(`lib/runtime/platform-registry.mjs`)에 넣지 않습니다. 새 모듈 `lib/platforms/agent-templates.mjs`에 둡니다(S1). 이유는 두 가지입니다.
  1. `platform-registry.mjs`는 `shared/skill/runtime/`에 사본이 있는 runtime 모듈입니다. 바꾸면 runtime 자산 재생성과 composite marker의 `runtime.hash` 변경까지 번집니다.
  2. 의존성 없는 모듈로 두면 `lib/policy/render.mjs`가 설치기 registry를 import하지 않아도 되므로 순환 위험이 없습니다.

## 10. 파일·계약 변경표

| 대상 | 변경 여부 | 내용 또는 이유 |
|---|---|---|
| `codex/agents/arc-*.toml` 6개 | 변경(삭제) | md로 바뀜 |
| `codex/agents/arc-*.md` 6개 | 변경(신규) | §4 |
| `lib/platforms/agent-templates.mjs` | 변경(신규) | S1 |
| `lib/platforms/formats/codex-markdown.mjs` | 변경(신규) | §5 |
| `lib/platforms/codex.mjs` | 변경 | S2 |
| `lib/installer/manifest.mjs` | 변경 | §6 |
| `lib/prompts/render.mjs` | 변경 | §6 |
| `lib/prompts/agent-fragments.json` | 변경 | §6 |
| `lib/policy/render.mjs` | 변경 | §6 |
| `MANIFEST.sha256` | 변경(재생성) | §8 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경(재생성) | §8 |
| 테스트 파일 | 변경 | §11 |
| `lib/platforms/formats/toml.mjs` | 변경 없음 | 설치된 TOML을 다룸 |
| `lib/models/profiles.mjs` | 변경 없음 | 변환된 TOML을 받음 |
| `lib/installer/{plan,role-routing,upgrade-state,legacy-profiles,targets,install-mode,preset}.mjs` | 변경 없음 | §7.2 |
| `lib/runtime/**`, `shared/skill/runtime/**` | 변경 없음 | C4 |
| `scripts/update-role-policy.mjs`, `scripts/update-manifest.mjs`, `scripts/update-runtime-assets.mjs` | 변경 없음 | C2, §8 |
| `claude/`, `gemini/`, `grok/agents/*` | 변경 없음 | 범위 밖 |
| `instruction-contracts.json`, `rule-pins.json`(데이터), `bridge-args-golden.json`, `tests/installer-parity.json` | 변경 없음 | §8 |
| `README.md`, `docs/harness-operation.md`, `codex/skill/**` | 변경 없음 | C3 |
| `docs/superpowers/**` | 변경 없음 | J7 |
| `package.json` | 변경 없음 | 디렉터리 단위로 포함 |
| 계약: 설치 파일 이름, 형식, name, 소유 마커 | 변경 없음 | U1 |
| 계약: 설치된 `developer_instructions` 내용 | 변경 | 제목 두 줄 추가(J2′, J6′) |
| 계약: 패키지 원본 경로 | 변경 | `.toml`에서 `.md`로 |

## 11. 테스트 변경 원칙

**분류 원칙**
- **원본 경로 참조는 변경합니다.** 저장소의 `codex/agents/arc-*.toml`을 직접 읽거나 이름을 세는 테스트가 여기에 해당합니다. md를 읽고, 필요하면 변환 결과를 쓰도록 바꿉니다.
- **설치 경로 참조는 변경하지 않습니다.** `~/.codex/agents/arc-*.toml`, `target.home/agents/...`, `generated.profiles.get('arc-*.toml')` 같은 참조가 여기에 해당합니다.

**변경 대상 (확인함)**
- `tests/node/agent-fragments.test.mjs:104`
- `tests/node/instruction-language.test.mjs:40-44`
- `tests/node/manifest.test.mjs:90`
- `tests/node/management-operations.test.mjs:78`: 원본 TOML을 설치 파일로 복사하는 대신 변환 결과를 씁니다.
- `tests/node/preset.test.mjs:121`
- `tests/node/uninstall.test.mjs:4`
- `tests/node/rule-pins.test.mjs:34-37`
- `tests/node/profile-render.test.mjs`의 `profiles('codex')` helper. 원본을 읽는 경우에 해당합니다.
- `tests/test_arc_policy.py`: `tomllib`로 원본을 읽는 곳 약 20개, 그리고 674행의 MANIFEST 이름을 `.md`로 바꿉니다.
- `tests/test_codex_models.py:215, 266-277`
- `tests/test_harness_contract.py`의 참조 1곳
- 추가 확인된 원본 참조(계획 단계): `plan.test.mjs:8`의 `payload()`와 `renderingBaseline`의 codex 값, `upgrade-harness.test.mjs:33`, `management-status.test.mjs:88`, `platform-registry.test.mjs:239`, `uninstall.test.mjs:18`, `upgrade-state.test.mjs:54`, `preset.test.mjs:5`, `test_harness_contract.py:264`·`render_profile` helper·458행
- `tests/installer-parity.json`은 변경하지 않습니다(§8). 테스트 이름은 유지합니다.

**계획 단계에서 위 원칙으로 분류할 곳**: 이번에 잘린 줄입니다.
- `plan.test.mjs:88`
- `install-mode-switch.test.mjs:36`
- `transaction.test.mjs:79`
- `upgrade-state.test.mjs:30,32`
- `uninstall.test.mjs:5-10`
- `preset.test.mjs:12,62`

**helper**
- Node: `compile`을 직접 import해서 씁니다.
- Python: 테스트 전용 helper를 둡니다. md의 frontmatter와 본문을 나누고, 본문을 지금의 `developer_instructions`처럼 쓰게 합니다. 설치 코드에는 Python 의존성을 넣지 않습니다.

**새 테스트**
- 6개 원본의 형식: frontmatter 키와 순서, 구분 빈 줄, 첫 줄 `# <Role>`, 다른 플랫폼과 같은 제목 글자.
- 변환 왕복 확인: `parseToml(compile(md))`의 값이 frontmatter 값과 본문과 같습니다.
- escape: `\`, `"""`, `""""` 본문이 왕복 확인을 통과합니다. CR, BOM, 제어 문자, 잘못된 frontmatter, 역할이 다른 `name`은 실패합니다.
- descriptor: 설치 확장자가 md가 아닌데 `compile`이 없는 플랫폼은 패키지 검증에서 실패합니다(S2).

## 12. 수락 기준

- A1: `codex/agents/`에는 `arc-*.md` 6개만 있고 `.toml` 원본은 없습니다. 각 파일이 §4 형식을 지킵니다.
- A2: 6개 역할 모두 각 md의 본문에서 `# <Role>\n\n`을 뺀 내용이 `cbf1f1ae`의 `developer_instructions` 내용과 같습니다. `name`과 `description`도 같습니다.
- A3: 같은 입력(언어 en/ko, 기본 preset과 임의 모델 설정 1개 이상, standalone과 composite routing)으로 만든 설치 TOML이 `cbf1f1ae`의 결과와 비교해 §7.1의 제목 두 줄만 다릅니다. 6개 역할 모두에 적용합니다.
- A4: 업그레이드를 시뮬레이션했을 때(이전 버전 설치 위에 새 버전 적용) Codex profile이 소유 파일로 판정되고 덮어써집니다. residual, 소유 충돌, marker 불일치가 없습니다. composite에서는 marker hash가 새 바이트로 갱신됩니다.
- A5: `installed-layout-golden.json`을 다시 생성했을 때 diff가 Codex write 조합의 profile hash 12개로 한정됩니다.
- A6: `npm run update:role-policy -- --check`(또는 `node scripts/update-role-policy.mjs --check`)와 `node scripts/update-manifest.mjs --check`가 통과합니다. 패키지 검증(`verifyPayload`)도 통과합니다.
- A7: 같은 테스트 명령을 BASE worktree(`cbf1f1ae`)와 변경 작업 트리에서 실행해 비교했을 때, 변경 때문에 생긴 새 실패가 없습니다. BASE에서도 실패하는 기준선 실패와 환경 원인 실패(git 무시 파일, CLI 인증 `Incomplete` 간헐 실패)는 근거와 함께 따로 분류합니다.
- A8: `lib/runtime/**`, `shared/skill/runtime/**`, `instruction-contracts.json`의 protected 대상에 diff가 없습니다.

## 13. 검증 필요

- V1, 기준선 확보: Orchestrator가 `cbf1f1ae`에 고정된 BASE worktree를 준비합니다(`build/` 복사, `node_modules` 심볼릭 링크). Tester는 그 BASE에서 A3 조합의 Codex 설치 결과를 렌더링해 scratch에 저장하고, 이 값을 A3 비교 기준으로 씁니다. Tester는 worktree나 브랜치를 만들지 않습니다.
- V2: A3 비교를 실행합니다(diff가 제목 두 줄인지 확인).
- V3: A4 업그레이드 시뮬레이션을 실행합니다(standalone과 composite). 기존 `upgrade-harness` 테스트와 `install-mode-*` 테스트 경로를 씁니다.
- V4: A5와 A6의 재생성 및 check 명령을 실행합니다.
- V5: 작업별 Tester와, 모든 작업을 수락한 뒤 최종 전체 변경 Reviewer 1회를 둡니다. Python은 `PYTHONDONTWRITEBYTECODE=1`로 실행합니다.

## 14. 알려진 한계

- L1: fragment와 언어 정책 텍스트는 변환 뒤 TOML 문자열 안에 그대로 들어갑니다. 지금처럼 escape하지 않습니다. 이 텍스트에 `\`나 `"""`가 들어가면 설치 렌더링의 사후 `parseToml`에서 실패하거나 의미가 바뀔 수 있습니다. 지금 동작과 같으며 이번 범위 밖입니다.
- L2: Codex md는 Codex 전용 좁은 parser로 읽습니다. 다른 플랫폼 md parser와 공유하지 않습니다.
- L3: 제목이 들어가면 Codex native subagent와 bridge 프롬프트 길이가 두 줄 늘어납니다. 동작에 영향은 없을 것으로 예상하지만, live로 확인하지는 않습니다.
- L4: 사용자가 직접 고친 소유 standalone profile을 업그레이드 때 덮어쓰는 것은 지금 동작이며, 바뀌지 않습니다.

## 15. 작성자 판단 목록

| ID | 판단 | 이유 |
|---|---|---|
| J1 | frontmatter는 `name`(밑줄)과 `description` 두 키 | 확인됨 |
| J3 | 패키지를 읽을 때 변환 | 확인됨 |
| J4 | escape와 왕복 확인 | 확인됨 |
| J5 | 좁은 parser, 문장 중간 `'` 허용 | 확인됨 |
| J7 | 과거 기록은 그대로 | 확인됨 |
| S1 | 원본 이름 규칙 `arc-<role>.md`를 의존성 없는 새 모듈에 둠 | C4 |
| S2 | `agentTemplates.compile` 선택 필드, md가 아닌 설치 형식이면 필수 | 기존 descriptor 확장 방식과 같음 |
| S3 | 제목은 계약 테스트로 확인 | 책임 분리 |
| S4 | CR, BOM, 제어 문자 거부 | 지금 원본은 LF만 사용, 경우의 수 축소 |
| S5 | name과 description 인코딩은 `JSON.stringify` | `renderCodex`의 모델 값 인코딩과 같음. 지금 바이트와 같음 |
| S6 | Python 원본 읽기는 테스트 전용 helper로 | 설치 코드에 의존성이 생기지 않음 |

## 16. 문서 세트

- 명세(이 문서): `docs/superpowers/specs/2026-11-28-codex-agent-md-design.md`
- 계획(다음 단계에서 새 Planner가 작성): `docs/superpowers/plans/2026-11-28-codex-agent-md.md`
