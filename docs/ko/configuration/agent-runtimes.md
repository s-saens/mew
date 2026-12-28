---
title: "에이전트 런타임 설정"
description: "9종 AI 에이전트 전체의 런타임 설치, 행 경고·오류, 업데이트 전 프로세스 확인, 업데이트 터미널, 공급자 로그인, 실행 설정, 제거를 안내합니다. Mew가 삭제할 수 있는 설치 파일 범위와 보존된 실행 파일의 재연결 방법도 설명합니다."
updated: "2026-12-12"
상위파일:
  - "../../../.mew/docs/_docs.md"
  - "MOC.md"
---
[설치 및 실행](../guides/getting-started.md)

<a id="installation-login-and-subscriptions"></a>

## 설치, 로그인 및 구독

첫 번째 관리자를 생성하면 원격 접속 설정보다 먼저 **에이전트 설정** 창이 열립니다. 소유자는 언제든 **메뉴 → 에이전트 설정**으로 다시 열 수 있습니다. 이 팝업에서는 ACP 런타임 목록과 설치 상태를 확인하고, 지원하는 런타임을 설치하거나 설정을 열며, Mew 어시스턴트·AI 커밋·예약 작업·AI로 만들기에서 사용할 기본 런타임, 모델, 추론 강도를 지정할 수 있습니다. 이 기본값은 설치 전체에서 공유되며 개별 작업에서 다르게 선택할 수도 있습니다. 작업을 자동 지정하지 않으려면 수동 선택을 고릅니다. 런타임 설치와 공급자 로그인은 별도의 단계입니다.

세션을 시작하지 않고 런타임을 관리하려면 에이전트 패널 상단바 왼쪽의 런타임 아이콘을 누릅니다. 팝업에는 모든 에이전트 런타임이 잔여 한도 또는 상태, 가능한 설치·업데이트 버튼과 함께 표시됩니다. 런타임을 펼치면 조회된 전체 한도와 초기화 시각, 계정과 로그인·로그아웃, 설치된 버전, 설정 톱니바퀴를 볼 수 있고 상단바에 표시할지도 선택할 수 있습니다. 로그인을 누르면 해당 런타임의 새 세션이 열립니다.

런타임 옆의 톱니바퀴를 누르면 해당 런타임 설정이 열립니다. 모바일에서는 화면 하단에, 넓은 화면에서는 화면 중앙에 표시됩니다. 런타임 이름 아래의 상태로 설치 여부를 확인할 수 있으며, **개요** 탭에서 공급자 계정을 확인하거나 로그인합니다.

| 설정 탭 | 할 수 있는 작업 |
| --- | --- |
| **개요** | 설치 상태를 확인하고 미설치 런타임을 설치하거나 로그인합니다. 지원하는 공급자는 연결된 계정과 구독 상태도 함께 표시합니다. |
| **고급 실행 설정** | 런타임이 지원하는 실행 파일, 인자, 환경 변수를 편집합니다. **저장**을 누르면 새 세션부터 적용됩니다. |
| **관리** | 저장한 실행 설정을 초기화하거나 이 Mew 호스트의 모든 계정에서 런타임을 제거합니다. |

런타임 행에서 **설치** 또는 **업데이트**를 누릅니다. 작업이 시작되면 터미널 아이콘을 눌러 진행 상황과 결과를 확인할 수 있습니다. 팝업을 닫아도 작업은 백그라운드에서 계속 실행됩니다. 실패했을 때는 **다시 시도**를 누릅니다. 업데이트가 성공하면 행에서 터미널 아이콘이 사라지지만, 열려 있는 팝업에서 결과를 계속 읽거나 **업데이트** 화면에서 로그를 다시 열 수 있습니다. 설치가 끝나면 런타임을 선택해 대화를 시작합니다.

주황색 **!**를 누르면 경고 상세를, 빨간색 **!**를 누르면 오류 상세를 확인할 수 있습니다. 저장된 경로 또는 호스트 환경 변수가 설치 프로그램이 제공할 수 없는 존재하지 않는 실행 파일을 가리키고 있다면, 설치 전에 해당 재정의 설정을 수정하거나 지웁니다.

런타임 선택기는 업데이트 확인과 독립적으로 불러옵니다. 업데이트에는 시스템 권한이, 업데이트 터미널을 열려면 터미널 권한이 필요합니다. 선택한 CLI가 현재 사용 중이면 선택기에 프로세스 이름과 PID 목록이 표시됩니다. 해당 세션의 작업을 먼저 저장한 뒤, 나열된 프로세스를 종료하고 업데이트를 진행하려면 빨간색 체크 표시를, 작업을 계속하려면 취소를 선택합니다. Codex와 Claude는 이 동작으로 호스트 CLI를 업데이트하며, Mew에 번들된 ACP 커넥터는 Mew와 함께 업데이트됩니다. 자세한 내용은 [업데이트](../deployment/native.md#unified-updates-for-installed-dependencies-and-agents)를 참고합니다.

새 호스트에서 Mew는 Codex CLI, Kimi, OpenClaw, OpenCode를 `DATA_DIR/runtimes/npm/` 아래의 런타임별 쓰기 가능 npm 디렉터리에 설치합니다. 셸 프로필을 수정하지 않아도 Mew가 이 실행 파일을 찾을 수 있습니다. 신규 OpenCode 설치는 v2 패키지를 사용하며, 기존 v1 설치는 업데이트 시 기존 패키지를 유지합니다. Kimi는 Node.js 22.19.0 이상이 필요합니다. OpenClaw는 서버에서 사용할 수 있는 기존 설치된 [호환 Node.js](https://docs.openclaw.ai/install/node)를 선택합니다. Hermes는 `uv`를 사용해 `DATA_DIR/runtimes/hermes/` 아래 Mew 전용 도구·실행 파일 디렉터리에 설치하며, Mew가 [Astral 설치 프로그램](https://docs.astral.sh/uv/reference/installer/)으로 `uv`를 준비할 수도 있습니다. Antigravity는 Unix에서 `.tar.gz` 압축 해제에 `tar`, ZIP 파일에 `unzip`을 확인하며, Windows에서는 ZIP 파일에 PowerShell을 사용합니다.

네이티브 Windows에서 Mew는 `.exe`와 `.cmd` 파일을 찾고 Windows 프로세스 계층을 사용합니다. Cursor는 설치 디렉터리가 비어 있을 때 공식 PowerShell 설치 프로그램을 사용합니다. Prime은 x64에서 공식 PowerShell 설치 프로그램을 사용합니다. Antigravity 지원 여부는 공식 ACP Registry의 플랫폼 빌드에 따릅니다. 자세한 내용은 [네이티브 Windows 계약](../../../.mew/docs/development/windows-native.md)을 참고합니다.

- Claude는 대화를 열 때 백그라운드에서 로그인 상태를 확인합니다. 바로 메시지를 입력할 수 있으며, 세션이 준비될 때까지 대기한 뒤 전송됩니다. 로그아웃 상태라면 로그인 선택 화면이 표시됩니다.
- Codex는 **개요** 탭에서 **연결 프로그램**과 **Codex CLI**를 모두 확인합니다. 둘 다 설치되어 있어야 로그인할 수 있습니다. Codex 대화 화면에서는 **ChatGPT 기기 코드로 로그인**이 먼저 표시되며, 커넥터가 지원하는 경우 그 아래에 API 키 옵션이 표시됩니다. Claude는 호스트 CLI를 따로 지정하지 않으면 내장 CLI를 사용합니다.
- **런타임 대화에서 로그인합니다.** 로그인 방식을 선택한 뒤 Mew 화면의 안내를 따릅니다. Codex 기기 로그인을 사용하려면 ChatGPT 보안 설정에서 기기 코드 로그인을 켜거나 워크스페이스 관리자에게 활성화를 요청해야 합니다. 코드를 복사하고 **내 브라우저에서 로그인**을 선택한 뒤 공급자 페이지에 코드를 입력합니다. Kimi Code도 같은 승인 절차를 따르며 `.com`과 `.ai`를 구분해 선택합니다. Cursor는 승인 링크를 엽니다. Claude Code는 Claude 계정 또는 Anthropic Console을 선택한 뒤, 안내가 나오면 브라우저의 인증 코드를 Mew에 붙여 넣습니다. 완료가 확인되면 Mew가 에이전트를 자동으로 다시 연결합니다. 호스트 브라우저 및 터미널 인증 방식은 [런타임 표](#model-and-permission-defaults-and-runtime-selection)를 참고합니다.
- 승인을 기다리는 동안 **로그인 취소**를 누르면 로그인 선택 화면으로 돌아갑니다. 서버가 취소를 확인하지 못했다는 안내가 나오면 열어 둔 공급자 페이지를 직접 닫습니다.
- **로그인과 구독·한도는 분리됩니다**([ADR 0130](../../../.mew/docs/history/decisions/0130-mew-agent-account-entitlement.md)). Claude, Kimi, Codex, Cursor ACP 대화의 **i (세션 정보)** 팝업과 지원 런타임 **개요** 탭의 **연결 계정 · 구독**에서 서버 CLI 계정과 플랜을 조회할 수 있습니다. 구독 필요, 사용량 소진, 크레딧 부족 오류가 ACP에서 `Authentication required`로 감싸여 전달되더라도 로그인 화면으로 전환하지 않습니다. 기존 대화와 대기열 메시지는 그대로 보존하고 자동 연속 전송만 멈춥니다. 대기열 메시지 편집, 재연결, 계정 정보 새로고침으로는 메시지가 재전송되지 않으며, 사용자가 새 메시지를 보낼 때 대기열 순서대로 재개됩니다. 계정 조회는 Kimi의 임시 `web --host 127.0.0.1 --port 0 --no-open --log-level error` 프로세스의 `/api/v1/oauth/userinfo`, `usage`, `region`, Codex 호스트 CLI `app-server`의 `account/read` 및 `account/rateLimits/read`, Cursor의 `status --format json`, Claude 동일 CLI 엔진의 `auth status --json`을 사용합니다. 실행 파일과 환경 변수는 런타임 설정을 따르며 상태 명령 인자는 고정입니다. 임시 프로세스에는 20초 시간 제한, 256 KiB stdout 제한, 종료 후 강제 종료 전 대기 시간이 적용되며, Kimi 서버 연결 토큰은 해당 자식 프로세스의 시작 출력에서만 임시로 사용합니다. 공급자 인증 저장소를 직접 읽거나 모델 프롬프트를 보내지 않으며, 검증된 계정·플랜 필드만 표시합니다. 무료 플랜이라고 서비스를 쓸 수 없는 것은 아니며 `VIP10` 같은 미검증 플랜 코드를 구독 없음의 근거로 취급하지 않습니다. CLI 버전이나 네트워크 문제로 조회할 수 없거나 조회 기능이 없는 경우 `확인할 수 없음`과 재시도 수단을 제공합니다. Cursor는 플랜 없이 계정 정보만 반환할 수 있습니다. API 키 기반 Codex 연결은 ChatGPT 구독과 구분해 표시합니다. Codex, Claude, Kimi Code, Antigravity의 남은 구독 비율은 에이전트 입력창의 배터리 표시에서 확인할 수 있으며, 지원되는 경우 왼쪽 숫자에 사용된 컨텍스트 토큰과 컨텍스트 창 크기(예: `15.6K / 1M`)가 함께 표시됩니다. Codex의 `usedPercent`, `windowDurationMins`, `resetsAt`과 Kimi CLI의 정규화된 `summary`, `limits`의 `used`, `limit`, `window`, `resetAt`은 공개 `quota` 배열(`remainingPercent`, `windowMinutes`, `resetsAt` 및 선택적 `name`, `secondaryBucket`)로 매핑됩니다. 전체 한도 팝업에는 Codex의 추가 계량 버킷과 Claude의 모델별 주간 한도도 포함되며, 요약 배터리 표시를 고를 때는 `secondaryBucket`을 제외합니다. OAuth 연결에서 Claude는 동일 CLI의 stream-json SDK 제어 프로토콜로 `initialize` → `get_usage`만 요청해 `rate_limits.five_hour`와 `seven_day`에서 사용률(0–100)과 초기화 시각을 읽습니다. 모델 프롬프트, 기존 세션, 사용자 훅·MCP 실행을 피하기 위해 `--no-session-persistence`, 빈 설정 출처, 비활성화된 훅, 빈 strict MCP 설정, 빈 도구 목록을 사용합니다. 실험적 `get_usage`를 지원하지 않는 CLI나 조회 실패 시에는 남은 비율을 표시하지 않습니다. 각 임시 프로세스에도 기존 20초·256 KiB 제한이 적용되며, 계정 상태와 사용량을 순차 프로세스로 조회하므로 전체 Claude 조회에는 최대 약 40초가 걸릴 수 있습니다. 실제 API 키 연결에서는 구독을 조회하지 않습니다. 브라우저는 계정·런타임별 잔여 할당량을 메모리에서만 최대 5분 동안 유지하며 동시·반복 조회를 하나로 합칩니다. 세션 토큰과 API 환산 비용은 기존 `i` 팝업에서 확인할 수 있습니다. `구독 관리`와 `구독하기` 버튼은 같은 계정용 별도 로그인 영상 화면에서 공급자별 고정 URL을 엽니다(Kimi 리전 반영). 페이지를 닫으면 해당 창과 팝업을 정리하고 상태만 새로고침합니다. 구독 페이지의 계정이 표시된 CLI 계정과 일치하는지는 사용자가 직접 확인하며, 결제나 프롬프트 재전송은 자동으로 수행하지 않습니다. 계정 조회 결과는 메모리에서만 표시되며 대화 기록이나 `localStorage`에는 저장하지 않습니다. Antigravity 계정·플랜 조회와 터미널 본문 내용은 이 정보 카드의 범위 밖입니다. Antigravity 할당량은 배터리 표시에서 직접 켠 뒤에만 표시되며, 이때 Mew는 별도로 설치된 공식 `agy usage --json`을 실행해 해당 CLI에 로그인된 계정의 값을 보여 줍니다([ADR 0236](../../../.mew/docs/decisions/0236-antigravity-quota-through-agy-cli.md)). Antigravity 로그인과 대화는 ACP를 통해 지원됩니다.

<a id="remove-or-reinstall-an-agent-runtime"></a>

## 에이전트 런타임 제거 및 재설치

런타임 옆의 톱니바퀴를 누른 뒤 **관리 → 런타임 삭제**를 선택합니다. 확인 창에서 Mew가 호스트의 검증된 설치 파일을 삭제할지, 아니면 파일은 그대로 두고 Mew 연결만 해제할지 안내합니다. 제거는 이 Mew 호스트의 모든 계정에 적용됩니다. 파일을 삭제하기 전에 해당 설치를 사용 중인 세션을 먼저 닫습니다. 같은 설치본을 사용하는 다른 앱도 접근할 수 없게 됩니다.

| 에이전트 | Mew가 제거할 수 있는 설치 파일 |
| --- | --- |
| Antigravity | 활성 관리형 ACP 릴리스와 버전 포인터, 또는 인식된 기존 설치본. 외부 ACP 실행 파일은 호스트에 유지됩니다. |
| Claude Agent 및 Codex | 런타임 npm prefix 안의 검증된 CLI나 복구 커넥터, 또는 npm이나 표준 Unix 독립 설치 프로그램으로 설치된 인식 호스트 CLI. Mew에 번들된 커넥터는 재설치용으로 유지됩니다. |
| Kimi Code, OpenClaw, OpenCode | Mew 런타임 prefix 안의 검증된 npm 패키지, 또는 선택된 전역 npm 런처가 속한 패키지. 최신 및 기존 OpenCode 패키지를 모두 지원합니다. |
| Hermes | 검증된 `hermes-agent` uv 도구. 소스 체크아웃은 코드, 게이트웨이, 셸 연동이 그대로 남도록 연결만 해제합니다. |
| Cursor CLI | Cursor 설치 프로그램이 설치한 검증된 버전과 런처. |
| Prime Agent | 표시된 네이티브 설치본과 런처, 또는 검증된 기존 전역 `prime-agent` npm 패키지. |

Mew는 공급자 계정, 대화 기록, 실행 설정을 보존합니다. 사용자 지정 실행 파일, 연결된 개발 체크아웃, 인식되지 않은 설치본은 호스트에 그대로 남습니다. 제거 후 **개요 → 설치**를 누르면 사용 가능한 실행 파일을 다시 연결하거나 호스트 플랫폼용 공급자 설치 프로그램을 실행합니다. 누락된 Claude·Codex 커넥터는 Mew 데이터 디렉터리에서 복구할 수 있습니다. tmux, Zellij, GNU Screen, herdr-core(`hc`) 같은 터미널 백엔드는 AI 에이전트와 별도로 설정됩니다.

<a id="model-and-permission-defaults-and-runtime-selection"></a>

## 모델·권한 기본값 및 런타임 선택

- Codex와 Antigravity는 **모델**과 **추론 강도**를 따로 선택합니다. 대기열 메시지 편집과 작업 선택에도 같은 방식이 적용됩니다. Antigravity는 서버가 제공한 이름 끝의 `(Minimal)`, `(Low)`, `(Medium)`, `(High)`, `(XHigh)`만 추론 강도로 인식하며 `(preview)` 같은 모델 수식어는 유지합니다. 선택한 모델이 지원하는 추론 강도만 표시됩니다. 모델을 바꿀 때는 현재 강도 → `medium` → 서버 목록의 첫 번째 지원 항목 순으로 선택됩니다. 추론 강도 구분이 없는 모델은 별도 강도 선택을 제공하지 않습니다.
- Antigravity가 네이티브 `thought_level` 설정을 제공하면 Mew는 해당 설정을 사용합니다. 그렇지 않으면 별도 공급자 설정 요청을 보내지 않고 서버가 광고한 원본 모델 ID로 강도 변경을 전달합니다. 모델 ID 접미사를 추측하거나 새 ID를 임의로 조합하지 않습니다. 기본값과 작업 선택은 원본 ID를 그대로 유지해 실행하며, 대기열 메시지의 추론 강도도 실행 전에 해당 모델 ID로 매핑됩니다.
- 이전 Codex 저장값처럼 추론 강도 없이 모델명만 저장된 경우, 모델 선택 요청은 ACP가 광고한 같은 모델의 `모델명[추론 강도]` ID로 매핑합니다. 정확히 일치하는 ID가 최우선이며, 변환이 필요할 때는 현재 세션 추론 강도 → `medium` → 같은 모델의 첫 번째 지원 항목 순으로 선택합니다. 명시적 추론 강도와 다른 런타임의 ID는 변경하지 않습니다. 같은 모델을 사용할 수 없을 때는 다른 모델로 대체하지 않고 커넥터 오류를 표시하며, 저장된 선택값도 수정하지 않습니다.
- **이전에 저장한 런타임 기본값이 계속 적용됩니다**([ADR 0063](../../../.mew/docs/history/decisions/0063-mew-agent-runtime-saved-defaults.md)). 값은 로그인 계정의 `DATA_DIR/agent-accounts/<정규화 계정 ID SHA-256>/agent-defaults.json`에 런타임별로 저장되며, 같은 계정의 새 탭과 서버 재시작 이후의 `session/new`·`session/load`에 적용됩니다. 입력창의 저장 아이콘은 이제 [저장된 프롬프트 초안](../../../.mew/docs/features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#saved-prompt-drafts)을 관리하므로 프롬프트를 저장하거나 불러와도 런타임 기본값은 바뀌지 않습니다. 저장된 값이 없으면 **권한 모드의 기본값은 해당 런타임의 "모두 허용"**입니다([ADR 0037](../../../.mew/docs/history/decisions/0037-mew-agent-bypass-permissions-default.md)). ACP 세션은 제한 모드(claude `default`, codex `auto`)로 시작하므로 서버가 매 `session/new`와 `session/load` 이후 모드를 다시 적용합니다(`#applyDefaults`). 런타임마다 이름이 다르므로 단일 고정값 대신 후보 순서(`FULL_ACCESS_MODES`)를 사용합니다 — claude `bypassPermissions` · codex `agent-full-access` · kimi `yolo` · hermes `dont_ask` · prime `full-access`. Claude의 `dontAsk`는 사전 승인되지 않은 항목을 모두 거부하는 반대 의미이므로 가장 뒤에 둡니다. Antigravity처럼 네이티브 전체 허용 모드가 없는 런타임에는 Mew의 **전체 허용**(`mew-full-access`)이 제공되며, 어댑터는 시작 모드를 유지하고 Mew가 각 권한 요청을 대신 승인합니다([ADR 0274](../../../.mew/docs/decisions/0274-mew-full-access-mode.md)). 헤더 선택기에서 턴마다 모드를 바꿀 수 있습니다. `MEW_AGENT_MODE`에 모드 ID를 지정하면 저장된 권한보다 우선하는 운영자 강제값으로 적용됩니다. 모드 목록은 백엔드가 광고한 그대로 사용하며, root 실행 등으로 특정 모드가 광고되지 않으면 오류 없이 건너뜁니다.
- **새 탭은 런타임을 선택할 때 세션을 시작합니다**([ADR 0096](../../../.mew/docs/history/decisions/0096-mew-agent-tabs-created-after-selection.md)). 런타임을 설치하면 대화를 바로 열지 않고 선택기 목록만 새로고침합니다. 사용자가 설치된 런타임을 선택하면 연결, 대화 기록, 입력창이 나타납니다. 런타임은 탭별로 `mew:agent-tabs`에 저장되며, 이전 탭은 마지막 `mew:agent-runtime` 값으로 한 번 마이그레이션됩니다.
- **세션 창 헤더의 아이콘은 런타임 드롭다운입니다**([ADR 0074](../../../.mew/docs/history/decisions/0074-mew-agent-header-runtime-switch.md) — 0062의 탭 내 전환 금지를 해제). 클릭하면 새 탭 목록과 동일한 레지스트리(아이콘, 설치 상태, 사용/설치)가 펼쳐지며, 다른 에이전트를 선택하면 새 탭을 만들지 않고 **해당 탭의 세션을 전환**합니다. WebSocket 연결 효과가 `runtime`에 의존하므로 재연결해 새 세션을 붙이며, 이전 세션은 서버 관리 아래 유지됩니다. 드롭다운 안의 설치도 동일한 고정 명령 경로를 사용합니다.
- 실행 표면과 명령은 `server/agentRuntimes.ts`의 `RUNTIMES` 레지스트리가 결정합니다. 클라이언트는 **아이콘** 표시용으로만 이 목록을 복제하며 실제 판단은 서버가 수행합니다.

  | 런타임 | 에이전트 탭 표면/명령 | 인증 | 환경 변수 |
  | --- | --- | --- | --- |
  | `claude` | 관리형 또는 번들 `claude-agent-acp` → 공식 Claude CLI 엔진 | `claude auth login --claudeai` 또는 `--console`을 통한 사용자 브라우저 및 인증 코드 | ACP: `MEW_AGENT_CMD` · `MEW_AGENT_CLAUDE_CMD` 및 해당 `ARGS`; 엔진: `MEW_AGENT_CLAUDE_CLI_CMD` · `CLAUDE_CODE_EXECUTABLE`; 인증 환경: `MEW_AGENT_CONFIG_DIR`/`CLAUDE_CONFIG_DIR` |
  | `antigravity` | Google 공식 ACP Registry 빌드 | 공급자가 노출하는 ACP 로그인 방식, Enterprise, API 키 또는 Agent Platform | `MEW_AGENT_ANTIGRAVITY_ACP_CMD` · `MEW_AGENT_ANTIGRAVITY_ACP_ARGS` · `GEMINI_HOME` · `GEMINI_API_KEY` |
  | `codex` | 관리형 또는 번들 `codex-acp` → 컴퓨터에 설치된 `codex` 엔진, 자격 증명은 `~/.codex` | `codex login --device-auth`를 통한 사용자 브라우저 및 기기 코드 | `MEW_AGENT_CODEX_CMD` · `MEW_AGENT_CODEX_ARGS` · `MEW_AGENT_CODEX_CLI_CMD` · `CODEX_PATH` · `NO_BROWSER` (기본값 `1`) |
  | `hermes` | `hermes acp` — mew에 번들되지 않음 | `hermes acp --setup` | `MEW_AGENT_HERMES_CMD` · `MEW_AGENT_HERMES_ARGS` |
  | `kimi` | `kimi acp` | `kimi login --region mainland-cn`(.com) 또는 `kimi login --region global`(.ai)을 통한 사용자 브라우저 및 기기 승인 | `MEW_AGENT_KIMI_CMD` · `MEW_AGENT_KIMI_ARGS` |
  | `openclaw` | `openclaw acp` | `openclaw onboard --tui` | `MEW_AGENT_OPENCLAW_CMD` · `MEW_AGENT_OPENCLAW_ARGS` |
  | `opencode` | `opencode acp` | `opencode auth login` | `MEW_AGENT_OPENCODE_CMD` · `MEW_AGENT_OPENCODE_ARGS` |
  | `cursor` | `agent acp` | `agent login`(`NO_OPEN_BROWSER=1`)을 통한 사용자 브라우저 승인 링크 | `MEW_AGENT_CURSOR_CMD` · `MEW_AGENT_CURSOR_ARGS` |
  | `prime` | Mew 내장 어댑터 → 공식 `prime-agent --mode rpc` — 공식 설치 프로그램(`curl -fsSL https://app.primeintellect.ai/prime-agent/install.sh \| sh`)으로 설치 | TUI `/login` (공급자 선택) | `MEW_AGENT_PRIME_ARGS` (이전 `MEW_AGENT_PRIME_CMD`는 읽지 않음) |
  | `hc` | 기본 셸 터미널 백엔드 | 호스트 셸 환경 사용 | 표준 셸 환경 |

  공통 설정은 `MEW_AGENT_MODE`입니다(생략 시 이 문서의 전체 허용 후보 순서를 적용). 로그인 전에 진입점이 없거나 ACP로 응답하지 않으면 오류와 터미널 인증 화면을 함께 보여 주며, 런타임을 목록에서 숨기거나 탭을 닫지 않습니다. 로그인 완료 후에도 계속 실패하면 최신 시작 오류가 같은 화면에 유지됩니다. Prime Agent는 연결당 세션 하나를 사용하므로 Mew 탭 하나가 Prime 세션 하나에 대응합니다(두 번째 탭은 별도 프로세스를 시작).

| 경로 | 역할 | 기능 |
| --- | --- | --- |
| `GET /api/agent-runtimes` | `agent` 또는 `terminal` 권한 | Mew 내 런타임 사용 가능 여부, 제거 결과, 해당 시 물리 커넥터·CLI 존재 여부, 지원 작업, 최신 설치 진행 상태 |
| `GET /api/agent-runtimes/:id/models` | `agent` 권한 | 작업 선택용 ACP 모델 후보 `{models: [{modelId, name}]}`. 미지원 런타임은 400, 조회 실패는 502 반환 |
| `POST /api/agent-runtimes/:id/terminal/:tab` | manager·owner | 검증된 작업 디렉터리에서 탭의 터미널을 시작하거나 재연결. 새 관리형 세션은 `hc` 사용 |
| `DELETE /api/agent-runtimes/:id/terminal/:tab` | manager·owner | 탭이 소유한 터미널을 종료 |
| `POST /api/agent-runtimes/:id/install` | `agent` 권한 | 레지스트리의 고정 명령을 실행하고 결과 반환. `?background=1` 지정 시 명령이 시작되면 HTTP 202와 시도 ID 반환. 이미 설치되었거나 재연결에 성공하면 HTTP 200 반환 |
| `GET /api/agent-runtimes/:id/install?attempt=<id>` | `agent` 권한 | 수락된 설치 또는 제거 작업의 결과 조회. 없거나 대체된 시도 ID는 HTTP 404 반환 |
| `GET /api/agent-runtimes/:id/removal` | `agent` 권한 | 현재 제거 대상에 대한 `removesFiles`와 불투명 리비전 반환 |
| `DELETE /api/agent-runtimes/:id/install` | `agent` 권한 | 검증된 파일 삭제 또는 런타임 연결 해제. 설정 대화 상자는 미리보기 리비전과 `background=1`을 전송한 뒤 반환된 시도를 폴링. 대상이 바뀌면 다시 확인 필요 |
| `POST /api/agent-runtimes/:id/logout` | manager·owner | 레지스트리에 선언된 비대화형 CLI 로그아웃만 실행. 자격 증명 값을 읽거나 전송하지 않음 |
| `POST /api/agent-runtimes/:id/auth/:method/run` | `agent` | `{tab, cwd}`에 대해 등록되거나 ACP가 광고한 로그인 작업을 시작하거나 재사용 |
| `DELETE /api/agent-runtimes/:id/auth/:method/run` | `agent` | `{tab}`이 소유한 로그인 작업을 종료 |
| `GET /api/agent-runtimes/:id/account` | manager·owner | 공식 CLI 상태 기능을 사용해 계정 표시 이름, 플랜, 구독·한도 상태, 고정 구독 URL을 임시 반환. `Cache-Control: no-store`이며 동시 조회만 병합. 지원 런타임은 정규화된 `quota` 배열 포함 |
| `GET /api/agent-runtimes/:id/auth/:method/status?tab=<id>` | `agent` | 작업 상태, 선호 브라우저, 활성 상태의 검증된 URL 또는 기기 코드, 코드 입력 가능 여부 및 지원 시 필터링된 실패 사유 반환 |
| `POST /api/agent-runtimes/:id/auth/:method/input` | `agent` | `{tab, input}`을 등록된 CLI의 활성 인증 코드 프롬프트로 전달 |
| `GET /api/agent-defaults/:id` | manager·owner | 런타임별로 저장된 모델 및 권한 기본값 조회 |
| `PUT /api/agent-defaults/:id` | manager·owner | 현재 모델과 권한을 해당 런타임의 기본값으로 원자적으로 저장 |
| `GET /api/agent-runtimes/:id/settings` | manager·owner | 런타임 설정(실행 파일, 추가 인자, 환경 변수) 조회. **환경 변수 값은 끝 4자만 남기고 마스킹해 반환** |
| `PUT /api/agent-runtimes/:id/settings` | manager·owner | 병합 방식으로 저장 — 생략된 값은 유지되며, 빈 명령·인자를 명시하면 해당 재정의를 지우고 `removeEnv`로 다른 비밀값을 노출하지 않고 지정 변수만 삭제 |
| `DELETE /api/agent-runtimes/:id/settings` | manager·owner | 해당 런타임의 사용자 설정을 지우고 레지스트리 기본값으로 복원 |

- 설치 터미널은 표준 출력과 표준 오류를 약 1초 간격으로 표시합니다. 이전 줄을 읽으려고 위로 스크롤하기 전까지는 최신 줄을 따라갑니다. 성공하거나 실패한 뒤에도 마지막 시도 결과를 계속 확인할 수 있습니다.
- `GET /api/agent-runtimes`의 선택 필드 `installation`은 `{state: "running" | "succeeded" | "failed", output}` 형식입니다. 서버는 런타임별 최신 설치 출력의 마지막 12,000자를 메모리에 유지하며, 재시도하면 지워지고 서버를 재시작하면 사라집니다. 화면을 다시 열면 진행 중인 설치 폴링을 재개하고 완료·실패 후에는 폴링을 중지합니다. 기존 런타임 API 권한과 레지스트리의 고정 설치 명령만 사용합니다.
- 런타임 설정 대화 상자는 공용 `DialogFrame`을 사용해 `document.body`에 렌더링되므로 런타임 목록이나 패널 레이어에 가려지지 않습니다. 설정 대화 상자와 제거·로그아웃 확인 창 내부 조작으로는 뒤쪽 런타임 드롭다운이 닫히지 않습니다. `Esc`, 뒤로 가기, 포커스 가두기·복원은 공용 모달 계약을 따릅니다.
- Mew에 저장한 모델·추론·권한 기본값(`agent-defaults.json`)과 실행 파일·인자·공급자 환경 변수(`agent-settings.json`)는 로그인 계정별로 `DATA_DIR/agent-accounts/<정규화 계정 ID SHA-256>/`에 저장됩니다. 같은 계정의 모든 프로젝트에서 공통으로 사용되며 다른 계정의 저장이나 삭제에 영향을 받지 않습니다. 기존 공용 설정은 원본을 보존한 채 가장 먼저 생성된 소유자 계정에 한 번 복사되며, 다른 계정은 기본값으로 시작합니다. 공급자 CLI 로그인 파일과 설치본은 OS 사용자 범위로 유지되므로 이 구조만으로 공급자 인증이 계정별 격리되지는 않습니다. 자세한 내용은 [저장 및 실행 계약](../../../.mew/docs/development/agent-guidance.md#passing-project-context)을 따릅니다.
- 설치, 제거, 실행 설정 변경 시 열려 있는 런타임 목록이 새로고침됩니다. 누락된 사용자 지정 경로는 **고급 실행 설정**이나 호스트 환경에서 지정할 수 있습니다.
- **관리** 탭의 **실행 설정**에서 **초기화**를 누르면 현재 Mew 계정에 저장된 실행 파일, 추가 인자, 환경 변수가 지워집니다. 초기화 후에도 모델 기본값과 공급자 로그인은 유지됩니다. 설치 전체에 적용되는 작업은 [에이전트 런타임 제거 및 재설치](#remove-or-reinstall-an-agent-runtime)를 참고합니다.
- **고급 실행 설정**에서 실행 파일이나 인자를 비우면 기본값으로 복원됩니다. 환경 변수 행을 제거하고 **저장**하면 저장된 해당 변수가 삭제되며, 마스킹된 다른 값은 그대로 유지됩니다. 새로 입력하는 값은 편집 중에 가려져 표시됩니다.
- ACP 런타임은 `resolvedSpec`으로 저장된 실행 파일, 인자, 공급자 환경을 다음 탭 시작과 설치 확인에 적용합니다. 터미널 런타임은 `resolvedTerminalSpec`을 사용합니다. Claude의 실행 파일 설정은 공식 CLI 엔진 경로로 유지되며 ACP 어댑터 자체는 환경 변수로 지정합니다. 이전 TUI용 추가 인자(`extraArgs`, `MEW_AGENT_CLAUDE_CLI_ARGS`)는 보존되지만 ACP에는 전달하지 않습니다. 모델과 권한은 대화 설정에서 선택합니다. 대화, 예약 실행, 로그인, 상태 조회, 로그아웃 모두 같은 CLI 엔진과 공급자 환경을 사용합니다. 비밀값은 서버에만 남고 화면에는 `****끝4자`만 표시됩니다. 공급자별 제거와 로그아웃 명령은 레지스트리가 제공합니다.
- ACP 런타임의 모델 후보와 실행 ID는 ACP가 광고한 값을 그대로 사용합니다. Codex 패널 표시에서만 기본 모델별로 묶어 보여 주고 추론 강도는 별도 선택기로 조절합니다([표시 계약](../../../.mew/docs/features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#model-and-effort-selection)). `session/set_model`이 성공하면 광고된 복합 ID 목록으로 추론 선택과 지원 옵션을 갱신하며, `session/set_config_option` 응답과 `config_option_update.configOptions`도 모델·추론 상태에 반영됩니다. 기본값에는 실제 복합 모델 ID와 별도 추론 값이 함께 저장됩니다. 모델 후보 API는 기존의 정확한 ID를 유지합니다. Claude와 Antigravity는 공용 ACP 모델·권한·대화 기록 화면을 사용합니다. 실제 목록과 세션 복원 범위는 각 서버의 기능에 따라 달라집니다.
- 작업 모델을 고를 때 모델 후보 API는 `probeModels`의 런타임별 메모리 캐시와 동시 요청 병합을 재사용합니다. 캐시가 없으면 모델 탐색용 임시 ACP 세션을 열어 목록을 받는 즉시 종료합니다. 사용자 탭, WebSocket 연결, 프롬프트는 만들지 않습니다. 응답에는 `no-store`가 적용되며 조회는 20초 제한을 따릅니다. 설치나 로그인이 완료되지 않아 실패하면 폼에서 다시 시도하거나 모델 ID를 직접 입력할 수 있습니다. 런타임을 바꾸거나 폼을 닫은 뒤 도착한 응답은 UI에서 폐기합니다.

<a id="update-claude-and-codex-adapters"></a>

## Claude 및 Codex 어댑터 업데이트

**업데이트** 화면에서 **Claude ACP** 또는 **Codex ACP**를 CLI와 별도로 선택해 업데이트할 수 있습니다. Mew는 해당 npm 패키지를 `DATA_DIR/runtimes/npm/<id>`에 설치합니다. 새 세션은 최신 관리형 어댑터가 있으면 우선 사용하고, 관리형 실행 파일이 없을 때 번들 실행 파일로 대체합니다. 사용자가 직접 지정한 외부 명령은 그대로 유지됩니다.

<a id="antigravity-official-acp"></a>

## Antigravity 공식 ACP

**업데이트** 화면에서 **Antigravity ACP**를 선택해 관리형 설치본을 업그레이드할 수 있습니다. Mew는 [공식 ACP Registry](https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json)를 읽어 플랫폼용 빌드를 내려받고, 제공된 SHA-256 다이제스트와 실행 파일을 검증한 뒤 버전을 전환합니다. 기존 1.1.1 설치본도 업그레이드 전까지 계속 동작합니다. 자세한 내용은 [ADR 0256](../../../.mew/docs/decisions/0256-independent-acp-adapter-management.md)을 참고합니다.

- 시작 명령과 인자는 레지스트리가 제공합니다. 사용 가능한 모델과 로그인 방식은 설치된 버전과 계정에 따라 달라집니다.
- **Google 계정**: 새 탭에서 `Log in with Google` 선택 → 로그인 페이지 열기 → 독립 로그인 영상 화면에서 Google 승인 → 공식 서버의 loopback 콜백으로 인증을 완료합니다. Free, Pro, Ultra 이용 권한은 Google 계정에 따릅니다. 인증 URL은 인증 진행 중에만 메모리에 유지됩니다. 취소하거나 시간이 초과되면 ACP 프로세스의 로그인 리스너를 종료하며 재시도 시 새 연결을 사용합니다. 실패하면 인증 화면으로 돌아갑니다.
- **API 키**: 런타임 설정 환경 변수에 `GEMINI_API_KEY` 저장 → 새 탭 → `Gemini API key`를 선택합니다. 공식 1.1.1 서버는 authenticate `_meta`로 전달된 키를 무시하므로 별도 키 입력 폼은 제공하지 않습니다.
- **Enterprise / Agent Platform**: 공식 서버가 광고하는 인증 방식을 그대로 제공합니다. Enterprise 프로젝트·위치는 `<GEMINI_HOME>/antigravity-acp/settings.json`의 `gcp` 설정을 사용합니다. Agent Platform은 `GOOGLE_API_KEY` 또는 `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`과 ADC를 사용합니다. 이 구성은 실제 엔터프라이즈 계정으로 검증되지 않았습니다.
- **설정 및 이전 값**: 예전 `MEW_AGENT_ANTIGRAVITY_CMD`, `ARGS`와 저장된 `cmd`, `extraArgs`는 TUI용이므로 ACP에는 전달하지 않습니다. ACP 실행 파일과 인자는 서버의 `MEW_AGENT_ANTIGRAVITY_ACP_CMD`와 `ARGS`로 지정합니다. 저장된 공급자 환경 변수는 보존됩니다. 별도 경로가 필요하면 `GEMINI_HOME`을 설정합니다(기본값 `~/.gemini`).
- **계정 및 대화 기록**: 공식 ACP 서버는 인증과 대화를 `~/.gemini/antigravity-acp/` 아래에서 관리합니다. 일반 CLI의 `antigravity-cli/`와 분리되어 있으므로 필요하면 다시 로그인해야 합니다. 기존 CLI 대화는 ACP로 자동 이전되지 않습니다. 계정 이메일이나 잔여 구독 할당량 정보 카드는 제공되지 않으며 공식 `/logout` 같은 서버 명령은 서버가 직접 처리합니다. 로그아웃하려면 공급자의 `/logout` 명령을 사용합니다. Mew에서 런타임을 제거해도 계정과 대화 기록 디렉터리는 유지됩니다.
- **할당량 및 프롬프트 크기**: Mew의 기본 ACP 실행은 Google 내장 에이전트를 사용합니다. Mew 기본 지침을 끄면 요청마다 전달되는 텍스트가 줄어들고 연결된 답장도 짧은 발췌로 제한됩니다. Antigravity가 명시적인 할당량 소진을 보고하면 사용자가 새 메시지를 보낼 때까지 대기열 메시지를 보류합니다. 선택한 모델이 지원한다면 단순한 작업에는 낮은 추론 강도를 고르고, 관련 없는 작업은 새 대화로 시작해 모델에 전달되는 대화 기록을 줄입니다. 자세한 내용은 [Google 컨텍스트 및 토큰 가이드](https://antigravity.google/docs/learn/context-and-tokens/)를 참고합니다.
- **검증 범위**: 공식 Linux x64 배포판의 initialize 및 미인증 `session/new` 응답을 확인했습니다. 설치 성공·실패, 이전 설정, 분할된 OAuth URL 수신, 재연결, 취소, 실패 후 재시도는 격리 테스트로 검증했습니다. 실제 Google 로그인, 유료 프롬프트, Enterprise, macOS 실행은 자동 검증되지 않았습니다.

공식 참고 자료: [Google Zed 연동 및 인증](https://antigravity.google/docs/ide/extensions/zed/), [ACP Registry](https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json). 공식 바이너리는 Google 약관이 적용되며 Mew 소스 라이선스로 재라이선스되지 않습니다.

<a id="prime-installation-detection-and-updates"></a>

### Prime 설치 감지 및 업데이트

- 설치 여부는 내장 Node 어댑터가 아니라 `MEW_PRIME_AGENT_EXECUTABLE` 또는 런타임 검색 경로의 `prime-agent` 실행 파일 존재 여부로 판별합니다.
- 최신 버전 확인은 공개 npm 레지스트리나 GitHub 릴리스가 아니라 공식 설치 스크립트의 배포 저장소 채널을 사용합니다. 업데이트는 공식 CLI의 `update` 명령을 개별 실행합니다([업데이트 계약](../deployment/native.md#unified-updates-for-installed-dependencies-and-agents)).
