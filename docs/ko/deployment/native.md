---
updated: "2026-12-01"
title: "네이티브 서버 배포"
description: "s-saens/mew 소스 서버 설치, 기존 클론의 원격 URL 변경, 최초 배포 전 CLI 경로, 전용 사용자·HTTPS·systemd 운영, 햄버거 메뉴를 통한 Mewlink 등록과 로컬 인증 기반 P2P 접속을 다룹니다. 유지되는 업데이트 터미널, 관리형 에이전트 업데이트 경로, 백업, node-pty 네이티브 모듈 누락 복구, 서브패스 및 앱 컨테이너 배포의 지원 제약을 설명하며, 관리형 브라우저 의존성 준비, 필수 에이전트 빌드 검증, 사용자 소유 서버 수명 주기 작업을 포함합니다."
상위파일:
  - "../../../.mew/docs/_docs.md"
  - "_deployment.md"
---
[설치 및 실행](../guides/getting-started.md)

사전 빌드 CLI 실행 경로와 최초 공개 배포는 [CLI 배포 계약](../../../.mew/docs/development/cli-distribution.md)과 [릴리스 절차](../../../.mew/docs/operations/cli-release.md)를 따릅니다. 아래 절차는 기존 클론 기반 설치와 서버 운영을 다룹니다. CLI는 앱 캐시에서 실행되므로 이 문서의 `./mew update`나 systemd 유닛을 그대로 사용하지 않습니다.

<a id="deployment-paths-and-prerequisites"></a>
## 배포 경로 및 사전 요구 사항

Mew는 **네이티브 설치**(Linux, macOS, WSL 2, Windows)와 **컨테이너 배포**(`ghcr.io/s-saens/mew` 및 [`compose.yaml`](../../../compose.yaml)을 사용하는 Docker와 Podman)를 모두 지원합니다. 컨테이너 배포는 [컨테이너 배포](container.md)를 참고합니다. 개인 컴퓨터에서는 사전 빌드 설치 스크립트(`install.sh` / `install.ps1`)나 `./mew setup`만으로 충분합니다. 네이티브 Linux 서버에서는 아래 안내대로 전용 OS 사용자, 로컬 바인딩, HTTPS 프록시(또는 터널), 프로세스 관리자를 함께 구성합니다.

| 시나리오 | 권장 경로 |
| --- | --- |
| 개인 컴퓨터에서 단독 사용 | 사전 빌드 설치 스크립트(`install.sh` / `install.ps1`) 또는 네이티브 `./mew setup` |
| 휴대폰 등 개인 기기에서 접속 | 네이티브 또는 컨테이너 설치 + Mewlink, Tailscale 또는 HTTPS 터널 |
| 신뢰할 수 있는 소규모 팀용 서버 | [컨테이너 배포](container.md) (`compose.yaml`) 또는 네이티브 `127.0.0.1` + HTTPS 리버스 프록시 + systemd |
| 불특정 다수 대상 공개 또는 멀티테넌트 서비스 | 미지원 — 권한 모델과 터미널 기능이 적합하지 않음 |

앱은 **별도 호스트명의 루트 경로**(`/`)에 배포된다고 가정합니다. 클라이언트가 `/api`와 WebSocket 경로를 절대 경로로 사용하므로 `/mew` 같은 서브패스 아래 배포는 지원하지 않습니다.

> **컨테이너 배포:** 분리된 PostgreSQL 16을 포함한 공식 멀티 아키텍처 OCI 배포(`linux/amd64`, `linux/arm64`)는 [`Dockerfile`](../../../Dockerfile)과 [`compose.yaml`](../../../compose.yaml)을 사용하는 [컨테이너 배포](container.md)에 문서화되어 있습니다. `npm run db:up`을 실행하면 네이티브 개발용으로 `compose.yaml`의 `postgres` 서비스만 계속 시작됩니다.

<a id="server-deployment-native"></a>
## 서버 배포 (네이티브)

아래 예시는 `mew`라는 비관리자 전용 계정으로 Linux 서버를 운영하는 구성입니다. 계정 이름, 경로, 도메인은 실제 환경에 맞게 조정합니다. `config.env`에는 `~`나 `$HOME` 대신 **절대 경로**를 사용합니다. 설정 파일은 셸 스크립트가 아니므로 경로를 확장하지 않습니다.

<a id="1-prepare-the-server-and-file-paths"></a>
## 1. 서버 및 파일 경로 준비

Node 24를 권장합니다(최소 Node 22.18). `node-pty`를 로컬에서 빌드하고 tmux가 터미널 기능을 제공하므로 `git`, C/C++ 빌드 도구, `python3`, `tmux`가 필요합니다.

```bash
# Debian/Ubuntu 예시 — root가 아닌 mew 사용자로 서비스를 운영한다.
sudo apt install git build-essential python3 tmux
sudo adduser --disabled-password --gecos "" mew   # 아직 없다면 한 번만

sudo -iu mew
git clone https://github.com/s-saens/mew.git ~/apps/mew
install -d -m 700 ~/workspace ~/.config/mew ~/.local/share/mew

cat > ~/.config/mew/config.env <<'EOF'
MEW_WORKSPACE=/home/mew/workspace
MEW_DATA_DIR=/home/mew/.local/share/mew
MEW_TEAM_PORT=5000
MEW_BIND=127.0.0.1
EOF
chmod 600 ~/.config/mew/config.env

cd ~/apps/mew
./mew setup
```

일반 사용을 위해 Mew를 설치하고 시작할 때는 호스트 Chrome이나 가상 디스플레이가 필요하지 않습니다. UI 테스트를 실행하는 기여자는 [Chromium을 별도로 준비](../../../.mew/docs/development/browser-dependencies.md)할 수 있습니다.

설정 파일이 이미 있으면 `setup`은 워크스페이스 폴더와 포트를 다시 묻지 않습니다. `setup`은 의존성을 설치하고 앱을 빌드한 뒤 서버를 시작합니다.

`MEW_WORKSPACE`에는 mew가 읽고 쓸 프로젝트만 둡니다. 전체 홈 디렉터리, 서버 설정, 다른 서비스의 데이터처럼 mew 사용자도 접근해서는 안 되는 경로는 포함하지 않습니다. 설정 파일과 데이터 폴더는 mew를 실행하는 OS 사용자가 소유해야 합니다.

Mewlink 원격 접속을 사용하려면 로컬 소유자가 임시 비밀번호를 변경한 뒤 **Mewlink → 원격 접속**에서 A를 한 번 등록합니다. `./mew setup`의 원격 접속 옵션이나 `./mew remote-access account`가 이 순서를 안내합니다. 중앙 서비스의 HTTPS 및 OAuth 설정은 중앙 서비스 운영 문서(비공개 `mew-link/docs/operations/remote-central.md`)를 따릅니다. A의 HTTP 포트는 루프백에 유지하고 아웃바운드 WSS로 중앙 서비스에 연결하며, 작업 데이터는 WebRTC를 통해 A와 브라우저 사이에서 직접 전송합니다. 자세한 내용은 [구현 계약](../../../.mew/docs/development/remote-access.md)을 참고합니다. 방문자는 중앙 서비스에 로그인하지 않고 기기 주소를 연 뒤 로컬 mew 이메일과 비밀번호로 로그인합니다. 중앙 계정은 등록과 관리 용도로만 사용합니다. 새 인증 흐름을 적용하려면 중앙 서비스를 재배포하고 로컬 설치를 업데이트해야 하며, 실제 외부 네트워크 검증은 별도로 수행합니다.

<a id="2-connect-an-https-proxy-or-tunnel"></a>
## 2. HTTPS 프록시 또는 터널 연결

`MEW_BIND=127.0.0.1`을 유지하고 서비스 포트를 외부에 직접 노출하지 않습니다. 앞단에 HTTPS를 종단하는 리버스 프록시나 터널을 배치합니다. 프록시 설정에는 아래 항목이 모두 필요합니다.

- 공개 도메인으로 들어오는 요청을 `http://127.0.0.1:5000`으로 전달합니다. 경로 세그먼트를 추가하거나 제거하지 않습니다.
- 원본 `Host` 헤더를 유지하고 HTTPS 요청에 `X-Forwarded-Proto: https`를 전송합니다. 로그인 쿠키에 `Secure` 속성을 부여하고 CSRF Origin 검사가 올바르게 동작하려면 이 설정이 필요합니다.
- 모든 경로에서 WebSocket 업그레이드를 통과시킵니다. 협업, 프레즌스, 터미널, 에이전트, 데이터베이스, 프로젝트 앱 미리보기 모두 WebSocket을 사용합니다.
- 프록시에서 `index.html`이나 `/api` 응답을 장기 캐시하지 않습니다. 정적 `/assets` 캐시는 앱이 직접 관리합니다.

프록시나 터널을 연결한 뒤 실제 도메인에서 다음 항목을 순서대로 확인합니다.

1. `https://<도메인>/api/auth/me`가 JSON 응답을 반환하는지 확인합니다.
2. 브라우저로 로그인했을 때 임시 비밀번호 변경 화면이 먼저 표시되는지 확인합니다.
3. 다른 브라우저 창에서 같은 문서를 열어 협업 연결과 자동 저장이 동작하는지 확인합니다.
4. 관리자 또는 소유자 계정으로 터미널을 열 수 있는지 확인합니다. 실제 셸 권한이 부여되므로 테스트 계정으로만 점검합니다.

개발 서버 `npm run dev`(4999)는 HMR과 소스 맵을 노출하므로 터널, 프록시, 방화벽을 통해 노출하지 않습니다.

<a id="3-keep-running-after-reboot-systemd"></a>
## 3. 재부팅 후 자동 실행 유지 (systemd)

`./mew start`는 별도의 OS 세션에서 서버를 실행합니다. 호출한 터미널을 닫거나 명령 버튼이 `./mew restart`를 실행한 뒤에도 서버는 계속 실행됩니다. 이 개인 구성은 재부팅 후 자동으로 시작되지 않습니다. 서버에서는 프로세스 관리자를 하나만 사용합니다. 아래와 같이 systemd를 사용한다면 `./mew start|stop|restart|update`와 혼용하지 않고 `systemctl`로만 시작, 중지, 재시작합니다.

먼저 `./mew setup`이 실행한 프로세스를 중지한 다음, 실제 사용자, 경로, Node 경로로 유닛을 작성합니다. Node의 절대 경로는 `command -v node`로 확인합니다.

```ini
# /etc/systemd/system/mew.service
[Unit]
Description=mew workspace editor
After=network.target

[Service]
Type=simple
User=mew
Group=mew
WorkingDirectory=/home/mew/apps/mew
Environment=HOME=/home/mew
Environment=PATH=/usr/local/bin:/usr/bin:/bin
UMask=0077
ExecStart=/usr/bin/node --max-semi-space-size=4 server/start.mjs
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
# As the mew user, stop the background process started by setup.
cd ~/apps/mew && ./mew stop
exit

# 관리자로 돌아와 unit 반영과 시작
sudo systemctl daemon-reload
sudo systemctl enable --now mew
sudo systemctl status mew
journalctl -u mew -f
```

Node나 에이전트 CLI를 `nvm`이나 `mise` 같은 도구로 사용자별 경로에 설치했다면 해당 절대 경로도 systemd의 `PATH`에 포함합니다. systemd는 로그인 셸 초기화 파일을 읽지 않습니다.

<br/>

<a id="4-updates-backups-and-failure-checks"></a>
## 4. 업데이트, 백업 및 장애 점검

이전 `liiiiv-life/mew` 저장소에서 설치했다면 GitHub 소유권 이전이 완료된 뒤 먼저 [원격 URL 변경](../../../.mew/docs/operations/repository-maintenance.md#transferring-github-ownership)을 적용합니다. Git 설치본은 클론에 설정된 `origin/main`을 확인합니다. 설치 스크립트로 설치한 경우의 업데이트는 [실행 및 업데이트](../guides/getting-started.md#running-and-updating)를 따릅니다.

`./mew start`로 실행하는 개인 설치본은 헤더 메뉴의 **업데이트**에서 `origin/main`의 새 커밋을 확인하고 업데이트할 수 있습니다. 새 커밋이 있으면 전용 tmux 세션에서 `./mew update`를 실행합니다. 항목의 터미널 아이콘으로 실행 출력을 열 수 있으며, pull, 의존성 설치, 빌드, 재시작이 모두 끝나면 **새로고침** 아이콘을 눌러 새 인터페이스를 불러옵니다. `git pull --ff-only`를 사용하므로 로컬 브랜치가 분기되었거나 작업 파일과 충돌하면 자동 병합 없이 실패하며 작업 트리를 보존합니다. 의존성 설치나 빌드에 실패하면 서버를 재시작하지 않고 업데이트 화면에 실패 상태와 접을 수 있는 실행 로그를 남깁니다. pull이 성공해 Git 커밋이 최신 상태가 된 경우에도 실패한 작업은 **재시도**로 전체 절차를 다시 실행할 수 있습니다. 중단된 tmux 작업은 실패로 표시되며, 시작 대기는 최대 30초의 실행 유예 시간을 허용합니다. 업데이트 도중 페이지를 다시 열어도 진행 상황을 계속 확인할 수 있습니다. tmux는 로그인 셸 초기화 없이 작업 명령을 직접 실행하고 완료 후에도 세션을 유지하므로 출력을 점검할 수 있습니다. 재시작 중 브라우저 연결이 끊기면 Mew에 다시 연결해 같은 세션을 열면 됩니다. systemd 같은 외부 슈퍼바이저로 시작한 서버는 이 버튼으로 재시작되지 않으며, 화면에 수동 업데이트가 필요하다고 표시됩니다. 자세한 세션 동작 계약은 [앱 업데이트 및 운영 진입점](../../../.mew/docs/features/appearance-accounts-operations/application-updates-and-operations.md)을 따릅니다.

배포 전에는 항상 현재 커밋과 데이터 백업 위치를 기록합니다. 아래 상태는 앱 클론을 삭제해도 남아 있으며, 이를 잃으면 계정, 세션, 게스트 규칙, UI 원장이 사라집니다.

| 대상 | 기본 위치 | 백업 이유 |
| --- | --- | --- |
| 설정 및 외부 서비스 자격 증명 | `~/.config/mew/config.env` | 워크스페이스, 포트, DB 연결 등 설정 복원 |
| mew 앱 데이터 | `~/.local/share/mew/` 또는 `MEW_DATA_DIR` | 계정, 세션, 게스트 규칙 등 서버 데이터 |
| 작업 파일 | `MEW_WORKSPACE` | mew로 편집하는 실제 파일 — Git만으로 충분한지 별도 판단 |
| `/db` 데이터 | `DATABASE_URL`이 가리키는 Postgres | 앱 데이터 폴더에 포함되지 않음 |

설정 파일과 앱 데이터에는 비밀 정보와 비밀번호 해시가 포함되어 있으므로 암호화된 백업에만 포함하고 Git이나 공유 폴더에 복사하지 않습니다. 계정, 세션, 게스트 규칙은 삭제 후 재생성할 수 있는 캐시가 아니므로 반드시 보존합니다.

systemd 운영 환경에서는 아래 순서대로 업데이트합니다. 빌드가 `dist/`를 직접 변경하므로 접속 중인 사용자가 있는 서버에서는 짧은 업데이트 시간을 사전 공지한 뒤 한 번에 완료합니다.

```bash
# mew 사용자에서 빌드한다.
sudo -iu mew
cd ~/apps/mew
git status                 # 작업 트리가 깨끗한지 먼저 확인
git pull --ff-only
npm ci --no-audit --no-fund
npm test                   # 권장: 새 버전 검증
npm run build
exit

# 관리자로 돌아와 새 빌드를 재시작한다.
sudo systemctl restart mew
sudo systemctl status mew
```

문제가 발생하면 먼저 `journalctl -u mew -n 100 --no-pager`로 서버 로그를 확인합니다. `./mew`로 실행한 개인 설치본에서는 `./mew status`와 `./mew logs`를 사용합니다. 롤백할 때는 앱 클론을 마지막 정상 커밋으로 되돌린 뒤 동일한 의존성 설치, 빌드, 재시작 절차를 따릅니다. 워크스페이스나 `MEW_DATA_DIR`를 삭제하거나 덮어쓰는 방식으로 롤백하지 않습니다.

<a id="missing-node-pty-native-module"></a>
### node-pty 네이티브 모듈 누락

서버 로그에서 `✓ built` 이후 `Failed to load native module: pty.node`가 출력되면 브라우저 빌드는 완료되었지만 서버 측 네이티브 의존성이 누락된 상태입니다. 서버를 실행하는 Node 버전과 OS 사용자로 앱 클론에서 아래 복구 및 확인 명령을 실행합니다. Linux에는 C/C++ 빌드 도구와 `python3`가 필요하며, 설치 스크립트를 건너뛰는 방식으로 의존성을 설치하지 않습니다.

```bash
npm rebuild node-pty --foreground-scripts
node -e 'require("node-pty"); console.log("node-pty loaded")'
```

이 명령은 의존성만 복구하며 `dist/`나 서버 실행 상태는 변경하지 않습니다. 모듈 로드를 확인한 뒤 개인 설치본에서는 `./mew start`를, systemd 설치본에서는 해당 서비스 시작 명령을 실행합니다. 브라우저 빌드가 이미 성공했다면 이 복구를 위해 다시 빌드할 필요는 없습니다.

<a id="app-update-api"></a>
## 앱 업데이트 API

| 경로 | 역할 | 기능 |
| --- | --- | --- |
| `GET /api/mew-update/status` | manager·owner | 실행 중인 앱의 업데이트 상태를 조회합니다. Git 설치본은 커밋 해시, ahead/behind 개수, 소스 작업 상태를 반환합니다. 버전 설치본은 설치 채널, 버전, 사용 가능한 경우 설치 스크립트 안내를 반환합니다. `?refresh=1`로 원격 메타데이터를 새로 조회합니다. |
| `POST /api/mew-actions/update/run` | manager·owner | 내장 `./mew start` 런처를 사용하는 서버에서만 유지되는 tmux 세션에서 고정된 업데이트 명령을 실행합니다. |

<a id="unified-updates-for-installed-dependencies-and-agents"></a>
### 설치된 의존성 및 에이전트 통합 업데이트

- 관리자 또는 소유자가 앱에 진입하면 설치된 항목의 현재 버전과 최신 버전을 조회합니다. 업데이트 가능한 항목이 있으면 Mewcat이 개수와 대표 항목을 알리고, **업데이트 보기**를 누르면 통합 화면이 열립니다. 통합 화면의 **다시 확인**은 원격 버전 조회를 다시 실행합니다. 같은 서버에서 동시에 요청된 조회는 하나로 합쳐집니다.
- 목록에는 설치된 Mew 커밋 또는 릴리스 버전, 설치된 독립 실행형 에이전트 CLI, Mew 관련 시스템 도구가 포함됩니다. 앱의 npm 의존성(개발, 선택, 전이 의존성 포함), 내장 ACP 어댑터, 내부 `@mew/*` 패키지, 설치되지 않은 항목은 개별 최신 버전 확인, 알림, 업데이트에서 제외됩니다.
- 최신 버전 조회 출처는 다음과 같습니다. npm 패키지는 공식 레지스트리의 `latest` 태그, Hermes는 PyPI, Cursor는 공식 설치 스크립트의 버전, Antigravity는 공식 ACP Registry, Prime은 공식 설치 스크립트가 사용하는 배포 저장소의 stable 채널, Rust는 stable 채널, uv는 공식 GitHub 릴리스를 조회합니다. Prime은 공식 업데이터와 동일하게 `PRIME_AGENT_DOWNLOAD_BASE_URL`, `PRIME_AGENT_RELEASE_CHANNEL`, `PRIME_AGENT_VERSION` 설정을 따릅니다. Node는 최신 LTS 버전을 표시합니다. apt 도구는 호스트의 현재 패키지 목록을 기준으로 설치 버전과 후보 버전을 비교하며, 패키지 목록 자체는 갱신하지 않습니다.
- 각 항목에는 현재 버전, 최신 버전, **업데이트** 버튼이 표시됩니다. `terminal` 권한이 있고 세션이 생성되어 있으면 옆의 터미널 아이콘으로 명령 버튼과 동일한 팝업에서 출력을 확인할 수 있습니다. 팝업을 닫아도 작업과 세션은 유지됩니다. 설치 방식과 자동 업데이트 명령이 확인된 항목만 실행할 수 있습니다. 외부 설치 관리자가 관리하는 Node, 관리자 권한이 필요한 apt, 비-npm Codex CLI 설치본, 버전이 고정된 Antigravity ACP처럼 자동 업데이트할 수 없는 항목은 그 사유를 표시합니다. 조회 실패나 알 수 없는 버전은 최신 상태로 취급하지 않습니다.
- 런타임 선택기도 개별 업데이트에 동일한 세션을 사용합니다. Mew가 관리하는 npm 런타임은 설치에 사용된 prefix에서 업데이트합니다. OpenClaw는 설치 prefix를 유지하면서 npm과 호환되는 Node를 선택합니다. 표준 Unix Cursor 설치본은 공개 Cursor 설치 스크립트로 업데이트하며, 기존 외부 Cursor 설치본은 CLI 업데이터를 사용합니다. Hermes는 uv가 설치된 실행 파일을 소유한 경우에만 uv를 사용합니다.
- Mew 업데이트는 해당 커밋의 `package-lock.json`에 정의된 앱 의존성 세트를 `npm ci --no-audit --no-fund`로 설치합니다. 화면과 API는 앱 의존성을 개별 또는 일괄로 최신 버전으로 업데이트하지 않으며, 이전 `npm:*` ID를 사용한 요청도 거부합니다. 독립 실행형 CLI 업데이트는 앱 매니페스트나 잠금 파일을 변경하지 않지만 Mew 연동 호환성을 보장하지는 않습니다. 앱 의존성을 업데이트하려면 개발자가 별도 워크스페이스에서 관련 패키지를 함께 변경하고 타입 검사, 테스트, 빌드로 검증한 뒤 코드와 잠금 파일을 함께 반영합니다. [실행 규칙](../../../.mew/docs/development/getting-started.md)에 따라 에이전트는 구현 변경 후 빌드를 실행해야 하며 배포 및 서버 수명 주기 작업은 금지됩니다.
- 독립 실행형 에이전트는 **개별 업데이트**만 허용합니다. 일괄 선택에서 제외되며, 에이전트가 포함된 다중 항목 요청은 API에서도 거부됩니다. 선택한 설치본을 사용 중인 프로세스가 있으면 레이블과 PID를 확인합니다. 실행을 유지하려면 취소하고, 프로세스를 중지하고 업데이트를 계속하려면 빨간색 체크 표시를 선택합니다. 새 프로세스가 나타나면 갱신된 목록을 다시 확인합니다. Mew는 실행 직전에 한 번 더 확인하지만, 확인 이후에도 외부 CLI가 시작될 수 있습니다. 자세한 내용은 [에이전트 프로세스 검토 계약](../../../.mew/docs/features/appearance-accounts-operations/application-updates-and-operations.md#agent-process-review)을 참고합니다.
- **모두 업데이트**는 실행 가능한 시스템 도구 업데이트만 단일 tmux 세션에서 순차 처리하며, 각 행을 클릭하면 동일한 세션이 열립니다. 한 항목이 실패해도 나머지 항목 처리를 계속하며, 각 항목의 대기, 실행 중, 완료, 실패 상태와 오류를 기록합니다. 창을 닫아도 작업은 계속 진행됩니다. 대기열, 항목 결과, 세션 링크는 `dependency-update-job.json`에 저장되어 별도 워커가 실행하므로 Mew 서버가 중지되거나 재시작되어도 복원됩니다. 워커가 사라진 경우 남아 있던 대기·실행 중 항목은 실패로 표시됩니다. 개별 업데이트는 항목마다 별도 세션을 사용하며, 같은 대상을 다시 실행하면 이전 완료 세션을 대체합니다.
- 일괄 선택에 Mew가 포함된 경우 모든 의존성 업데이트가 성공한 뒤 마지막에 기존 Mew 업데이트 흐름을 호출합니다. 하나라도 실패하면 Mew 재시작은 보류됩니다. Mew는 기존 main 및 프로세스 관리자 제한을 유지하며 Git 충돌을 자동으로 병합하지 않습니다. 앱 페이지 전체를 닫아도 서버의 의존성 작업은 계속되지만, 클라이언트가 예약한 후속 Mew 실행은 취소됩니다.
- API는 등록된 항목 ID로 업데이트 대상을 선택하고 설치 항목과 버전을 다시 확인합니다. 에이전트 프로세스 검토는 해당 업데이트 시점에 서버가 확인한 결과에 승인을 바인딩합니다. 같은 서버에서는 통합 업데이트 작업이 하나만 실행되며, Mew 빌드, 재시작, 업데이트 작업과 동시에 시작할 수 없습니다.

| 경로 | 역할 | 기능 |
| --- | --- | --- |
| `GET /api/updates/status` | manager·owner | 설치된 항목, 버전, 실행 가능 여부, 최근 작업 상태를 반환합니다. `?refresh=1`로 원격 출처를 다시 조회합니다. |
| `POST /api/updates/run` | manager·owner | `{ ids: string[] }`를 제출합니다. 개별 에이전트 업데이트는 실행 중인 프로세스가 있을 때 `code: "runtime_processes_running"`, 프로세스 목록, 확인 토큰과 함께 HTTP 409를 반환할 수 있습니다. 사용자가 승인하면 동일한 ID와 토큰을 `processConfirmation`에 담아 다시 전송합니다. 작업이 시작되면 해당 상태를 반환합니다. |

<a id="runtime-for-updates-launched-from-the-ui"></a>
### UI에서 시작한 업데이트의 런타임

UI에서 시작한 업데이트는 실행 중인 서버의 절대 Node 경로를 사용합니다. 작업 스크립트는 Bash로 호출되며, 의존성 설치·빌드용 `PATH`와 서버 재시작(`MEW_NODE`) 모두 같은 Node에 고정됩니다. 이를 통해 tmux 환경의 다른 Node 버전이나 `mew` 실행 비트 누락으로 인한 시작 실패를 방지합니다. 실패 사유, 단계, 재시도 상태는 업데이트 화면에 유지되며 기존 main 및 프로세스 관리자 경계도 그대로 유지됩니다.
