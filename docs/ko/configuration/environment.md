---
title: "서버 환경 변수 및 CLI 설정"
description: "호스트 설정 파일 우선순위, 환경 변수, 선택적 워크로드 프로파일링, 검색 읽기 시험, 선택적 대화 기록 파싱 및 로컬 공통 MCP 릴레이 선택, 데이터 위치, 기본 및 기존 Mewlink 출처, OAuth, 사전 빌드 CLI 옵션을 다룹니다. 모듈 초기화 계약은 개발 문서에서 관리합니다."
updated: "2027-01-01"
상위파일: "MOC.md"
---

# 서버 환경 변수 및 CLI 설정

호스트 운영자가 설정 파일과 실행 옵션을 변경할 때 참고하는 문서입니다. [설치 및 시작](../guides/getting-started.md), [화면·알림·단축키](appearance.md), [계정 및 권한 관리](accounts.md)는 각 가이드를 참고합니다.

<a id="server-settings"></a>

## 서버 설정

서버 설정 파일은 Linux와 macOS에서는 `~/.config/mew/config.env`(`XDG_CONFIG_HOME` 반영), 네이티브 Windows에서는 `%LOCALAPPDATA%\mew\config\config.env`입니다. 소스 설치 환경에서는 이어서 저장소의 `.env`도 읽습니다. `server/config.ts`가 `process.loadEnvFile()`로 이 파일들을 불러오므로 기존 값은 **명시적 프로세스 환경 변수 → config.env → 저장소 .env** 순서로 우선 적용됩니다. `.env`는 앞에서 설정되지 않은 값만 채우며 이미 지정된 값을 덮어쓰지 않습니다.

| 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `MEW_DESKTOP_ICE_SERVERS` | 내장 STUN 서버 | 브라우저 직접 영상 연결의 주소 탐색에 사용하는 STUN JSON 배열입니다. 외부 조회를 끄려면 `[]`로 설정합니다. |
| `MEW_DESKTOP_AUTO_NAT` | `1` | 브라우저 직접 영상 연결을 위한 임시 자동 NAT 매핑을 활성화합니다. 비활성화하려면 `0`으로 설정합니다. |
| `MEW_WORKSPACE` | 앱 폴더의 상위 폴더 | 프로젝트가 들어 있는 폴더입니다. 앱 설치 경로와 별도로 지정할 수 있습니다. |
| `MEW_GITHUB_CLIENT_ID` | 내장 Mew OAuth 앱 | 자체 GitHub OAuth 앱의 Client ID로 교체할 때 사용하는 선택 설정입니다. 미설정, 빈 값 또는 공백만 있으면 기본 앱을 사용합니다. |
| `MEW_DATA_DIR` | Linux/macOS: `~/.local/share/mew`(`XDG_DATA_HOME` 반영), Windows: `%LOCALAPPDATA%\mew\data`. 기존 설치의 `<앱>/.data`가 있으면 우선 사용 | 계정, 세션, 기능·파일 권한, 아이콘 저장 경로 |
| `MEW_SEARCH_PARALLEL_READS` | 꺼짐 | 스캔으로 전환되는 스트리밍 내용 검색에서 [제한된 미리 읽기](../../../.mew/docs/features/projects-files-search/filename-content-search-and-replacement.md#bounded-read-trials)를 시험하려면 `1`로 설정합니다. 순차 읽기는 `0`으로 설정합니다. |
| `MEW_SEARCH_PARALLEL_INDEX` | 꺼짐 | 최대 4개의 검색 색인 항목을 동시에 준비하려면 `1`로 설정합니다. 순차 준비는 `0`으로 설정합니다. SQLite 쓰기는 항상 순차적으로 실행됩니다. |
| `MEW_SHARED_MCP_RUST` | 자동 | Linux x64에서 최신 브리지 번들과 호환 바이너리가 있으면 새 로컬 공통 MCP 바인딩이 [Rust 릴레이](../../../.mew/docs/development/shared-mcp.md#local-rust-relay-trial)를 우선 사용합니다. Node를 사용하려면 `0`, 다른 Linux 구성에서 Rust를 요청하려면 `1`로 설정합니다. 기존 바인딩과 원격 연결은 현재 전송 방식을 유지합니다. |
| `MEW_HISTORY_INDEX` | `node` | Linux에서 변경된 Codex·Claude 대화 기록 파일에 [선택적 JSONL 파서](../../../.mew/docs/development/agent-sessions.md#history-search)를 시험하려면 `rust`로 설정합니다. |
| `MEW_WORKLOAD_PROFILE` | 꺼짐 | 프로세스 시작 시 `1`로 설정하면 [검색](../../../.mew/docs/features/projects-files-search/filename-content-search-and-replacement.md#performance-instrumentation)과 [대화 기록](../../../.mew/docs/development/agent-sessions.md#history-search)의 횟수와 소요 시간을 집계합니다. 합계가 변했을 때 매분 및 정상 종료 시 누적 `mew.workload` JSON을 stdout에 출력합니다. 이 기록에는 경로, 계정, 검색어, 프롬프트, 파일 내용이 포함되지 않습니다. |
| `MEW_AGENT_MEMORY_SCOPE` | `auto` | 설치된 systemd slice를 통해 ACP와 CLI 작업에 메모리 제한을 적용합니다. `required`는 미설치 시 실행을 거부하며, `off`는 OS 제한만 끕니다. 자세한 내용은 [설치 및 메모리 보호](../operations/agent-memory.md)를 참고합니다. |
| `MEW_REMOTE_ORIGIN` | `https://link.mew.run` | 신규 원격 기기 등록에 사용하는 중앙 HTTPS 출처입니다. 등록 후에는 저장된 출처를 사용합니다. 기존 `mew.run`과 `mew.saens.kr` 등록은 중앙 서비스의 허용된 이전 출처 지원을 통해 유지됩니다. 임의 서비스로 전환하려면 등록을 해제한 뒤 다시 등록합니다. 자세한 내용은 중앙 서비스 운영 문서(비공개 `mew-link/docs/operations/remote-central.md`)를 참고합니다. |
| `MEW_TEAM_PORT` | 5000 | 서버 포트 |
| `MEW_PREVIEW_ORIGIN` | 미설정 | `https://p{port}.example.com` 형식의 [앱 포트별 주소](../guides/browser.md#give-each-app-its-own-address)입니다. Mew로 연결되는 와일드카드 DNS가 필요합니다. 설정하지 않으면 앱을 격리된 프레임에서 엽니다. |
| `MEW_BIND` | `127.0.0.1` | 서버 수신 주소입니다. 기본값은 loopback이며, LAN 직접 접속이 꼭 필요할 때만 외부 노출 주소를 지정합니다. 서버 배포 환경에서는 HTTPS 프록시나 터널 뒤에서 `127.0.0.1`을 유지합니다. |
| `MEW_COLLAB_RUST` | 미설정(=JS Yjs) | `1`로 설정하면 협업 룸 상태에 Rust(yrs)를 사용합니다. 먼저 `npm run build:native`를 실행해야 합니다([협업 룸](../../../.mew/docs/development/collaboration.md)). |
| `DATABASE_URL` | 미설정 | `/db`용 Postgres 연결 주소입니다. 미설정이거나 연결할 수 없으면 `/db` API만 503을 반환합니다. |

모든 항목은 선택 사항이므로 하나도 설정하지 않아도 앱이 시작됩니다. 현재 적용된 값의 출처를 확인하려면 `./mew status`를 실행합니다.

중앙 mewlink는 로컬 A와 분리된 Cloudflare Worker이며 자체 변수, 시크릿, OAuth 자격 증명을 사용합니다. 로컬의 GitHub Device Flow 설정을 공유하지 않습니다. 전체 중앙 설정은 중앙 서비스 운영 문서(비공개 `mew-link/docs/operations/remote-central.md`)를 따릅니다.

<a id="github-oauth-connection"></a>

## GitHub OAuth 연결

Mew에는 공개 Client ID가 코드에 포함되어 있으므로 기본 설치에서는 별도의 OAuth 앱을 등록하거나 환경 변수를 설정하지 않아도 됩니다. 각 사용자는 GitHub 로그인으로 본인 계정을 직접 인증합니다. 토큰은 설치 서버에 계정별로 저장되며 앱 소유자의 계정 권한을 공유하지 않습니다.

자체 앱을 사용하려면 GitHub의 **Settings → Developer settings → OAuth Apps**에서 앱을 등록하고 **Enable Device Flow**를 활성화합니다. 현재 디바이스 코드 방식에서는 콜백을 사용하지 않지만, 등록 화면의 URL 입력란에는 실제 서비스 주소를 입력합니다. 저장소 바깥의 서버 설정 파일에 `MEW_GITHUB_CLIENT_ID=발급된_ID`를 지정하면 서버 재시작 시 기본 앱이 대체됩니다. 앞뒤 공백은 제거되며 미설정, 빈 값 또는 공백만 있는 경우 내장 앱을 사용합니다. Client secret은 사용하지 않으며, 기본 구현은 `server/git-providers.ts`에서 관리합니다.

앱은 `repo read:user` 권한 범위를 요청합니다. 회사나 조직 저장소는 별도의 앱 승인과 SSO 인증이 필요할 수 있습니다. 토큰이 만료되거나 승인이 취소되면 다시 로그인해야 하며, 기존 OS 로그인으로 대체되지 않습니다. 기본 앱에도 GitHub의 앱별 인증 한도가 적용됩니다. 실제 앱 승인 여부와 Device Flow 활성화 상태는 사용자가 직접 확인해야 합니다.

사용 방법은 [GitHub 로그인](../guides/projects.md#github-login)을, 키·암호문 백업과 저장 경계는 [Git 연결 계약](../../../.mew/docs/development/git-connections.md)을 참고합니다.

<a id="prebuilt-cli-settings"></a>

## 사전 빌드 CLI 설정

[CLI 배포 계약](../../../.mew/docs/development/cli-distribution.md)은 기존 `config.env` 파일과 명시적 환경 변수의 데이터 경로를 그대로 재사용합니다. `--data-dir`, `--port` 같은 명시적 옵션이 우선 적용되며, 워크스페이스는 현재 폴더 또는 `--workspace`로 지정합니다. 기존 클론 내부의 `.data/`를 사용하려면 `--data-dir`로 지정합니다. 런처는 내부적으로 `MEW_DISTRIBUTION=release`를 설정해 소스 업데이트, 빌드, 재시작 및 번들 tmux 개별 업데이트를 차단합니다. 최초 배포 전까지 npm 명령은 공개 설치 경로가 아닙니다.
