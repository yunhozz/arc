# Claude bridge 실측 결과를 Access check 지침에 반영 설계

- 난이도: L4 Scoped
- 작성: Architect 초안, Orchestrator 정리
- 승인: 사용자 2026-12-15 ("승인")
- 기준 커밋: `8b64eb4a` (브랜치 `feat/mcp-bridge-tester-improvements`)
- 근거: Claude bridge 2차 측정 결과(Claude Code 2.1.347, Codex 호스트, ARC 0.8.0). 결과 파일은 `.git/arc/handoff/mcp-apply-tester-access.md`의 "Claude bridge 2차 측정 결과" 줄에 요약되어 있다.

## 1. 측정 결과와 반영 여부

| ID | 관측 | 반영 |
|---|---|---|
| R1 | 승인 거부: `<명령>; echo "exit=$?"`, `node -e "..."`, `cd <dir> && VAR="$ARC_SCRATCH_DIR/..." <명령>`. 실행됨: 단독 명령, 파이프, `printenv A; printenv B`, 인자 속 `"$ARC_SCRATCH_DIR/..."`, `cd gradle && ./gradlew ...`. Bash 도구는 실패할 때만 `Exit code N`을 보여 줬다. 1차 측정에서는 같은 git 명령이 실행되기도 하고 거부되기도 했으므로 "일관되게"라고 쓰지 않는다 | 5번 |
| R2 | 도메인을 허용해도 curl은 exit 60, pip3는 `SSLCertVerificationError`로 실패. npm, uv는 통과 | 2번 |
| R3 | 도메인을 허용한 상태에서 `CLAUDE_CODE_MESSAGING_TOKEN` 이름이 보였다. 값은 수집하지 않았고 출처는 미확인 | 2번 |
| R4 | 허용 밖 `outside.txt` 쓰기가 실행 중 막히지 않았고, 끝난 뒤 위반으로 기록되어 dispatch가 `failed`. Codex bridge(codex-cli 0.177.4)도 같다(추가 측정 dispatch `ad2642ce`). 런타임은 `/`로 끝나는 항목만 그 아래 전체를 허용한다(`lib/runtime/role-observe.mjs:590`) | 4번 |
| R5 | git이 `~/.gitconfig` 접근 거부로 실패 | 변경 없음. 2번의 `GIT_CONFIG_GLOBAL=/dev/null` 문장이 다룬다. 측정 지시문이 이를 빠뜨렸다 |
| R6 | MCP로 시작한 bridge에서 `JAVA_HOME`이 전달되고 `assemble --offline`이 통과(Codex도 통과) | 변경 없음 |

## 2. 접근

Access check 2, 4, 5번 단계 안에 적용 범위(모든 bridge, 또는 Codex가 아닌 bridge)를 밝힌 문장을 추가한다. 버전은 적지 않는다(사용자 결정). 별도 하위 절은 만들지 않는다(8단계 구조와 `composite-instructions.test.mjs:140-156`의 구조 검사를 유지).

## 3. 바꿀 문장 (`shared/skill/references/coordination-common.md`, Bridge tool access › Access check)

각 단계는 한 줄을 유지한다.

**(3-1) 2번, RP-1047 문장 바로 뒤에 추가 (R2)**

> On a bridge other than Codex, `curl` (exit 60) and `pip3` (`SSLCertVerificationError`) fail TLS certificate verification for a granted domain while `npm` and `uv` succeed, so treat a command that depends on `curl` or `pip3` as host-only on such a bridge; Node `fetch`, Go and Cargo were not measured there.

**(3-2) 2번, 비밀 환경 변수 문장 교체 (R3)**

- 현재: `A domain grant also removes secret environment variables (for example names containing `TOKEN` or `API_KEY`) and denies reads of credential files such as `~/.npmrc`, so a check that needs them is host-only.`
- 새 원문:

> A domain grant also removes secret environment variables (for example names containing `TOKEN` or `API_KEY`; a bridge other than Codex can still show a name such as `CLAUDE_CODE_MESSAGING_TOKEN` on Claude, origin unconfirmed) and denies reads of credential files such as `~/.npmrc`, so a check that needs them is host-only.

다음 문장 `It denies ~/.gitconfig too`의 `It`이 가리키는 대상을 유지하려고 괄호 안에 넣는다.

**(3-3) 4번, RP-1037 문장 바로 뒤에 추가 (R4)**

> An `allowedPaths` entry that ends with `/` covers every path under that directory and any other entry covers only that exact path, so end a directory entry with `/`. ARC checks `allowedPaths` against the Git-visible changes after the run: a bridge does not block a write to an unlisted worktree path, and the dispatch then fails with `permission_violation_observed`.

**(3-4) 5번, RP-1051 문장 바로 뒤에 추가 (R1)**

> On a bridge other than Codex, the CLI can refuse `<command>; echo "exit=$?"`, `node -e "..."` and `cd <dir> && VAR="$ARC_SCRATCH_DIR/..." <command>` while it has run single commands, pipes and `cd <dir> && <command>`, and its shell tool can show `Exit code N` only for a nonzero exit. So for such a bridge the brief lists each command on its own without an appended status `echo` or inline `node -e` code, and tells Tester to read a variable such as `ARC_SCRATCH_DIR` with `printenv` and write its literal value into an environment assignment (its approval was not measured); a refusal of the command as written is still reported, not worked around.

## 4. 판단

- brief 작성 규칙은 5번에 둔다. Orchestrator는 거부되지 않을 모양으로 명령을 쓰고, Tester는 brief가 지정한 형식(리터럴 값)을 따르며, 그래도 거부되면 RP-1051대로 보고하고 고쳐 쓰지 않는다.
- `/` 규칙은 4번에 둔다.
- RP-1047(Node 22.18 `fetch`, Maven, Gradle wrapper, 직접 TCP)은 그대로 둔다.
- 사용자 결정으로 문장에 버전을 적지 않는다. 허용 밖 쓰기(Codex, Claude 실측)는 모든 bridge에 적용하고, Claude에서만 관측한 증상은 Codex가 아닌 bridge에 적용한다(Codex는 실측 결과가 달랐다). Gemini, Grok은 측정하지 않았지만 같은 증상으로 간주한다.
- 운영 문서 `docs/harness-operation*.md`, 런타임 코드, 지난 설계 문서는 바꾸지 않는다.

## 5. 바뀌는 파일

| 파일 | 변경 |
|---|---|
| `shared/skill/references/coordination-common.md` | 3절 (3-1)~(3-4) |
| `tests/node/fixtures/rule-pins.json` | pin 6개 추가(아래). 기존 pin 유지 |
| `tests/node/fixtures/installed-layout-golden.json` | `skills/arc/references/coordination-common.md` 해시 갱신 |
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs`로 재생성(마지막) |
| 이 설계 문서 | 추가 |

추가 pin(모두 `doc: "coordination"`, `platforms: ["claude","codex","gemini","grok"]`, `origin: ["docs/superpowers/specs/2026-12-15-claude-bridge-access-check-design.md (3)"]`):

| ID | category | text |
|---|---|---|
| RP-1052 | permission | (3-1) 문장 전체 |
| RP-1053 | permission | (3-2) 새 원문 전체 |
| RP-1054 | permission | (3-3) 첫 문장 |
| RP-1055 | permission | (3-3) 둘째 문장 |
| RP-1056 | role-boundary | (3-4) 첫 문장 |
| RP-1057 | role-boundary | (3-4) 둘째 문장 |

## 6. 완료 기준과 검사

- **AC1** `coordination-common.md`의 2, 4, 5번에 3절의 새 원문이 정확히 들어가고 다른 문장은 바뀌지 않는다. 단계는 8개이고 각각 한 줄이다.
- **AC2** RP-1052~1057이 추가되고 기존 pin은 그대로이며 네 플랫폼 모두 pin 검사를 통과한다.
- **AC3** 지침 구조 검사와 영어 전용 검사를 고치지 않고 통과한다.
- **AC4** golden 해시와 `MANIFEST.sha256`이 새 내용과 맞는다.
- **AC5** 바뀐 파일이 5절 범위를 벗어나지 않는다.

검사: `node --test tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/package-references.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs`, `node scripts/update-manifest.mjs --check`, `node tests/node/fixtures/installed-layout.mjs --diff`

## 7. 측정하지 않은 항목

- Claude bridge에서 리터럴 값 환경 변수 할당(`VAR=/literal/path <명령>`)과 `GIT_CONFIG_GLOBAL=/dev/null git ...`의 승인 여부
- Claude bridge의 Node `fetch`, Go, Cargo 접속
- `CLAUDE_CODE_MESSAGING_TOKEN`의 출처
- curl과 pip3의 TLS 실패 원인

## 개정 이력

| 날짜 | 내용 | 승인 |
|---|---|---|
| 2026-12-15 | 최초 승인 | 사용자 |
| 2026-12-15 | 사용자 결정: 버전 표기 제거, 허용 밖 쓰기는 모든 bridge로, Claude에서 관측한 승인 거부·TLS 실패·토큰 노출은 Codex가 아닌 bridge(Claude, Gemini, Grok)로 일반화. Gemini, Grok은 측정하지 않았고 같은 증상으로 간주 | 사용자 |
| 2026-12-15 | Reviewer 지적 N1~N3 반영(`a variable`, 미측정 표시, `in that run`), Codex 허용 밖 쓰기 추가 측정 결과 반영 | 사용자 |
