# Claude 모델 추가, Status 화면 잘림 해결, 결과 문구 정리 설계

상태: 사용자 승인 (2026-12-22)  
작성일: 2026-12-22  
난이도: Planned (변경 단위 여러 개, `MANIFEST.sha256` 재생성이 의존 단계)  
작업 위치: `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/tui-text-model-refresh` (기준 HEAD `83fec0deaef424b10b8a10f7cb27d2c1e3a9bdc3`)

## 1. 목표와 범위

- Claude 신모델 두 개를 정적 카탈로그에 넣는다.
- Status 화면의 글자 잘림을 없애고, 버전 옆의 긴 문구를 버전 아래에 한 줄씩 보여 준다.
- Configure, 업그레이드, 제거 성공 결과에서 `MCP: On · Claude registered · …` 줄을 없애고, 다른 길고 반복되는 문구를 줄인다.
- 실패 원인과 조치 방법은 계속 보여 준다.

하지 않는 것: 기본 모델 변경, 별칭 변경, 저장 데이터 형식 변경, UI 문구의 한국어화, 패키지 버전 변경.

## 2. 접근

문구를 만드는 곳에서 고친다. MCP 단계는 조치가 필요한 줄만 만들고, Status 화면은 짧은 라벨과 설정 행을 쓴다.

- (기각) 결과 화면에서 `MCP: On` 줄만 거르기: 업그레이드 결과는 실행 중인 이전 버전 화면이 그리므로 다음 업그레이드 때 그 줄이 한 번 더 나온다.
- (기각) Status 연결선 칸 넓히기: 80열에는 MCP 상자 옆에 남는 폭이 없다.

## 3. Claude 모델

- `claude-opus-5-6`을 `claude-opus-5-5` 바로 앞에, `claude-sonnet-5-6`을 `claude-sonnet-5-5` 바로 앞에 넣는다. effort는 각각 `low, medium, high, xhigh, max`이고 총 78쌍에서 88쌍이 된다.
- 제거할 모델은 없다. 2026-12-22 공식 model-deprecations 문서 기준으로 현재 목록의 모델은 모두 Active다.

## 4. Status 화면

80열 × 24행:

```
  ARC v0.8.6  ✓ latest
  Run mode    Supervised
  Language    Korean
  Subagents   10
  Routing     Mixed (Claude + Codex)

                                        ╭─ ARC MCP ─────────────────╮
    Claude  ● ━━━━━━━━━━━━━ 24s ago ━━━━┥  ● ON  1 ms    ········▂▁ │
    Codex   ● ┄┄┄┄┄┄┄┄ not used yet ┄┄┄┄┤  127.0.0.1:51790          │
    Gemini  ◌   auth unverified         │  up 6m · v0.8.6           │
    Grok    ◌   auth unverified         │                           │
                                        ╰───────────────────────────╯

> MCP server          ◀ On ▶
  Recent errors       none
  Apply
  Back
```

60열 × 24행에서는 세로 공간이 모자라 설정을 한 줄로 접는다. 27행 이상(Upgrade 메뉴가 있으면 28행 이상)이면 60열에서도 한 줄씩 나온다. Notes가 있으면 그만큼 행이 더 필요하다.

```
  ARC v0.8.6  ✓ latest
  Supervised · Korean · 10 subagents · Mixed
  ╭─ ARC MCP ─────────────────╮
  │  ● ON  1 ms    ········▂▁ │
  │  127.0.0.1:51790          │
  │  up 6m · v0.8.6           │
  │                           │
  ╰───┰───────────────────────╯
      ┝━━━━ ● Claude   24s ago
      ├┄┄┄┄ ● Codex    not used yet
      │     ◌ Gemini   auth unverified
      └     ◌ Grok     auth unverified
```

규칙:

- **버전 줄:** 버전과 배지만 둔다. `◌ run Configure`는 MCP 상자에 같은 안내가 있으므로 뺀다. 상자가 없는 최소 화면에서는 자리가 있을 때 버전 아래 줄에 표시한다.
- **`Routing` 줄:** Mixed이거나 확인할 수 없을 때(`unverified`)만 나온다. 접힌 줄에서는 Mixed의 플랫폼 이름을 뺀다.
- **짧은 라벨:** 연결 칸(`connection()`)에서만 `Available (auth unverified)`를 `auth unverified`로, `Unsupported version`을 `Unsupported CLI`로 표시한다. `stateLabel`, `dotRoles`, glyph 판정이 쓰는 원래 문자열은 바꾸지 않는다.
- **공간이 모자랄 때 줄이는 순서:** 메뉴 사이 빈 줄 → 버전 영역 아래 빈 줄 → 설정을 한 줄로 접기 → 60열 상자의 넷째 줄 → 지금과 같은 최소 화면. Notes가 있으면 최대 두 줄 자리를 먼저 남기고, 모자라면 설정을 접는다. 최소 화면에서도 자리가 있으면 접힌 설정 한 줄을 버전 아래에 둔다.

## 5. 문구 정리

| ID | 위치 | 현재 | 변경 |
|---|---|---|---|
| T1 | Configure·업그레이드·제거 성공 결과 | `MCP: On · …`, `MCP: Off · …` 요약 줄 | 제거 |
| T2 | MCP 등록 실패 | 모든 플랫폼을 나열한 줄 | 실패한 플랫폼만 한 줄씩: `MCP: Codex failed (verify_failed)` |
| T3 | 사용자가 만든 `arc` MCP 항목이 있어 등록하지 않음(MCP가 켜져 있을 때) | 같은 줄 안의 `user entry preserved` | `MCP: Claude not registered (user entry preserved)` |
| T4 | 다른 ARC 관리 작업 실행 중 | 상세 줄과 `Error: Another ARC management operation is running …` | `Error:` 줄 제거 (`error.code === 'ARC_MANAGEMENT_BUSY'`일 때만) |
| T5 | 업그레이드 후 재적용 실패 | `Run arc → Configure → Apply to re-apply the configuration.` | `Run arc → Configure → Apply.` |
| T6 | 일부 플랫폼만 재적용 | `Configuration was re-applied only for: Codex.`와 `Configuration was not re-applied.` | 첫 줄만 표시. 적용된 플랫폼이 없으면 둘째 줄 유지 |
| T7 | harness 업데이트 실패 | `Harness update did not complete. Run arc again and choose Configure to retry the harness update.` | `Harness update did not complete. Run arc → Configure to retry.` |
| T8 | Hosts·역할 편집 안내 | `Grok: auth unverified — ARC cannot confirm Grok CLI login.` | `Grok: auth unverified; check its CLI login.` |
| T9 | Hosts에서 바꿀 항목이 없음 | `No host can be changed now: all platforms are used by roles or unavailable.` | `No host can be changed now.` |
| T10 | 실행 중인 bridge 안내 | `* Live bridge is not force finished. Choose "Cancel live bridges and retry" to cancel it first.` | `* Live bridge: use "Cancel live bridges and retry" first.` |
| T11 | 강제 종료 안내 | `Force finish marks the native/reserved entries cancelled. Native agents in other sessions are not stopped.` | `Force finish only marks entries cancelled; native agents in other sessions keep running.` |
| T12 | MCP 끄기 확인 | `ARC workflows stop while MCP is off. Turn it on again in Status to resume.` | `ARC workflows stop while MCP is off.` |
| T13 | 설치가 없을 때 Status 메모 | `No installed ARC harness; run Configure first.` | 제거 |

그대로 두는 문구: 그 밖의 MCP 실패·건너뜀·권한 변경·남은 서버 사본, `Residual path:`, Full Auto 안내, sandbox 경고, 이력 위치, 상태 불명 안내, `Restart ARC to check.`

## 6. 파일별 변경

| 파일 | 변경 여부 |
|---|---|
| `lib/models/claude-models.json` | 변경 (3절) |
| `lib/tui/status.mjs` | 변경 (4절) |
| `lib/management/mcp.mjs` | 변경 (T1–T3) |
| `lib/tui/app.mjs` | 변경 (T4, T10, T11). `MCP: ` 필터는 실패 줄을 보여 주는 경로라 유지 |
| `lib/management/update.mjs` | 변경 (T5–T7) |
| `lib/platforms/availability.mjs` | 변경 (T8) |
| `lib/tui/setup.mjs` | 변경 (T9) |
| `lib/tui/mcp.mjs` | 변경 (T12) |
| `lib/tui/mode.mjs` | 변경 (T13) |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 (상태 표의 `Unsupported version` 행에 Status 표시 `Unsupported CLI`를 함께 적음) |
| `MANIFEST.sha256` | 변경 (재생성) |
| 테스트 `models`, `tui-status`, `tui-app`, `tui-app-pty`, `tui-mcp`, `tui-setup`, `mcp-lifecycle`, `upgrade-cli`, `upgrade-reapply`, `capability-surfaces`, `grok-platform` | 변경 (기대 문구와 새 규칙) |
| `lib/management/configure-api.mjs` | 변경 없음 (반환 필드와 형식 유지) |
| `lib/management/operations.mjs`, `lib/management/reapply.mjs` | 변경 없음 (문구를 전달하거나 원인 정보를 담음) |
| `lib/installer/plan.mjs` | 변경 없음 (`summary`는 TUI 화면에 나오지 않음) |
| `lib/tui/custom-preset.mjs`, `lib/cli/root.mjs` | 변경 없음 (정리 대상 문구 없음) |
| `README.md`, `README-ko.md` | 변경 없음 (바뀌는 문구 없음, grep 확인) |
| 모델 기본값, `package.json` | 변경 없음 (범위 밖) |

`arc_configure_apply`의 형식은 그대로다. 모두 정상이면 `mcp.rows`가 빈 배열이 되고 `messages`에서도 T1 줄이 빠진다.

## 7. 완료 기준

- **C1:** 두 신모델이 3절의 위치에 5개 effort로 있고, 총 88쌍이며 중복이 없다.
- **C2:** 80열과 60열에서 `auth unverified`와 `Unsupported CLI`가 `…` 없이 나온다. 버전 줄에는 버전과 배지만 있다. 80×24에서 Notes가 없으면 Upgrade 메뉴가 있어도 설정이 한 줄씩 나오고 메뉴가 모두 보인다. 60×24에서는 접힌 한 줄과 전체 메뉴가 보인다. 최소 화면으로 바뀌는 높이는 지금과 같다.
- **C3:** Configure, 업그레이드, 제거 성공 결과에 MCP 요약 줄이 없다. 실패, 건너뜀, 권한 변경, 남은 사본, 사용자 항목 보존 줄은 나온다.
- **C4:** T4–T13이 표대로 바뀌고, 5절의 "그대로 두는 문구"는 바뀌지 않는다.
- **C5:** 두 운영 문서가 Status에 보이는 `Unsupported CLI`를 설명한다.

## 8. 필수 검사

1. `node scripts/update-manifest.mjs` 실행 후 `npm run check:manifest`
2. 6절의 테스트 파일과 `mcp-management`, `management-lock`, `install`, `model-display-name`을 `node --test`로 실행

## 9. 작성자 판단

- J1: 신모델은 같은 계열의 맨 앞에 둔다. 현재 파일의 배열 방식이다.
- J2: 설정 라벨은 `Run mode`, `Language`, `Subagents`, `Routing`이다.
- J3: 60×24에서는 한 줄씩보다 메뉴 전체 표시를 우선한다.
- J4: `auth unverified` 앞의 `Available`은 생략하고 `◌` 기호로 구분한다.
- J5: T1은 제거(Uninstall) 결과와 MCP Off 상태에도 적용한다.
- J6: 사용자 항목 보존(T3)은 성공이어도 표시한다.
- J7: 운영 문서 두 개를 범위에 넣는다. Status 표시와 문서 용어가 어긋나지 않게 하기 위해서다.
- J8: 최소 화면에서도 자리가 있으면 접힌 설정을 보여 준다. 지금 그 화면에 보이는 정보를 잃지 않게 하기 위해서다. 계획 승인 때 함께 확인받는다.
