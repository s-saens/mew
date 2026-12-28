# Mew · My Easy Workspace

[English](README.md) · **한국어** · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

**내 컴퓨터에서 AI 에이전트를 실행하고, 어떤 브라우저에서든 작업을 이어 가세요.**

코드, Markdown, AI 에이전트를 한곳에서 다루는 셀프호스트 개발 워크스페이스입니다. 데스크톱에서 시작한 작업을 브라우저를 닫은 뒤 휴대폰에서 diff로 확인할 수 있으며, 파일·터미널·에이전트 세션은 모두 호스트에 그대로 유지됩니다.

[시작하기](#get-started) · [Why Mew?](docs/ko/why-mew.md) · [화면 둘러보기](docs/ko/guides/overview.md) · [사용자 가이드](docs/ko/guides/MOC.md) · [전체 문서](docs/ko/README.md)

<a id="get-started"></a>

## 시작하기

**Linux, macOS, Windows(WSL 2 또는 네이티브 x64), Android Termux, Docker / Podman**을 지원합니다. 사전 빌드 설치 스크립트와 컨테이너 이미지는 동일한 `v<version>` GitHub 릴리스에서 제공되므로 npm이나 Git을 먼저 설치하지 않아도 됩니다([릴리스 현황](.mew/docs/operations/cli-release.md)).

| 설치 경로 | 환경 | 명령 / 안내 |
| --- | --- | --- |
| 1. curl | Linux, macOS 또는 WSL 2 Ubuntu | 아래 `install.sh` 한 줄 명령 |
| 2. PowerShell | Windows 10 1809+ / 11 (64비트 네이티브 x64, Windows PowerShell 5.1 또는 PowerShell 7) | [PowerShell 한 줄 설치](docs/ko/guides/getting-started.md#install-with-powershell-windows-x64-preview) |
| 3. Termux | Android Termux | `curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh \| bash` |
| 4. 컨테이너 | Docker Engine, Compose 또는 루트리스 Podman (`amd64`·`arm64`) | [컨테이너 배포](docs/ko/deployment/container.md) (`ghcr.io/s-saens/mew:latest` / `compose.yaml`) |
| 5. 소스 설치 | [플랫폼 사전 요구 사항](docs/ko/guides/getting-started.md#install-from-source)을 갖춘 호스트 | 저장소 복제 후 `./mew setup` |

### 한 줄 설치 (Linux / macOS / WSL 2)

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

전용 Node 런타임과 런처를 설치하고 로컬 Postgres(POSIX/WSL)를 준비한 뒤 Mew를 백그라운드로 실행합니다. 로그인 자동 시작(systemd, launchd, WSL 작업 스케줄러 또는 네이티브 Windows 작업 스케줄러)을 등록하고 터미널에 일회성 **보안 토큰**(60분 유효)을 출력합니다. `http://localhost:5000`에 접속해 토큰을 입력한 뒤 아이디(또는 이메일)와 비밀번호로 계정을 만들거나 **Mewlink**로 바로 로그인하고, 이어서 2단계 인증을 등록하거나 건너뛸 수 있습니다([설치 세부 안내](docs/ko/guides/getting-started.md#install-with-curl-after-the-first-release)). 설정 전이라면 `mew token` 명령으로 토큰을 새로 발급할 수 있습니다. 실행 후에는 브라우저에서 **메뉴 → 업데이트 → 업데이트**로 갱신할 수 있으며 실패 시 자동 롤백됩니다.

### Docker / Podman

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
```

새 `/data` 볼륨에서는 `docker logs mew`에서 일회성 **보안 토큰**과 설정 링크를 확인하세요. 토큰이 만료되면 `docker exec mew node /app/server/usersCli.js token`으로 새로 발급할 수 있습니다. Compose + PostgreSQL 16 구성, Podman, 비루트 UID/GID 매핑, 이미지 업데이트는 [컨테이너 배포](docs/ko/deployment/container.md)를 참고하세요.

### 소스 설치

[Windows / WSL 2](docs/ko/guides/getting-started.md#windows-wsl-2), [macOS](docs/ko/guides/getting-started.md#macos), [Linux](docs/ko/guides/getting-started.md#linux) 사전 요구 사항을 설치한 뒤 아래 명령을 실행합니다.

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

의존성 설치와 설정 입력을 거쳐 Mew를 빌드·시작하고 일회성 **보안 토큰**을 출력합니다(`./mew token`으로 재발급 가능). `http://localhost:5000`에서 토큰을 입력해 관리자 계정(아이디/이메일 또는 **Mewlink**)을 만들고 필요 시 2단계 인증을 등록한 뒤 헤더의 프로젝트 선택기에서 **프로젝트 추가**를 열어 작업 폴더를 지정하세요([첫 사용 안내](docs/ko/guides/first-steps.md)).

- **Windows 네이티브(WSL 없음):** x64 PowerShell 설치 스크립트는 Node.js를 함께 설치하고 사용자 `Path`에 `mew`와 `mew-ide`를 추가합니다. 백그라운드 데몬과 로그인 자동 시작(`mew status`, `mew stop`, `mew disable-autostart`, `mew remove` 또는 `mew-ide ...`) 및 GUI 원클릭 업데이트를 지원합니다([PowerShell 설치 안내](docs/ko/guides/getting-started.md#install-with-powershell-windows-x64-preview)).
- **Windows EXE 설치 마법사(대기 중):** 단일 파일 x64 마법사는 소스에 구현되어 있으나 최초 서명 EXE 배포와 클린 Windows 검증이 남아 있습니다([릴리스 현황](.mew/docs/operations/cli-release.md#windows-installation-wizard)).

![Aurora 테마의 Mew 화면: Atlas Web 프로젝트 탐색기, 출시 계획 문서, AI 에이전트 대화](docs/assets/screenshots/desktop.png)

## 왜 Mew인가요?

- **쓰던 자리에서 바로 작업** — 노트나 소스 파일에서 `/ai` 입력 후 스페이스바를 누르면 커서 위치의 내용을 에이전트가 바로 편집합니다. 변경 사항은 Git에서 검토할 수 있습니다.
- **여러 프로젝트를 한 화면에** — API, 웹 앱, 문서를 나란히 띄워 두고 프로젝트별 파일과 에이전트 대화를 함께 관리합니다.
- **자리를 비워도 작업 지속** — 브라우저를 닫아도 호스트에서 에이전트가 계속 실행됩니다. 사용량 한도에 초기화 시각이 표시되면 Mew가 자동으로 후속 실행을 예약할 수 있습니다.
- **원하는 호스트 선택** — 집 PC, 서버, 안드로이드 폰(Termux)에서 실행하고 데스크톱 클라이언트 설치 없이 [다른 기기의 브라우저에서 접속](#open-it-from-another-device)합니다.
- **플러그인 조합 불필요** — 편집기, 터미널, Git 도구, 에이전트 패널이 기본 내장되어 있습니다. 원하는 [에이전트 런타임](docs/ko/configuration/agent-runtimes.md)만 연결하면 바로 쓸 수 있습니다.

[Mew의 차별점 자세히 보기](docs/ko/why-mew.md)

## 주요 기능

- **문서와 코드 편집** — 렌더링된 Markdown과 원본 소스를 오가며 체크리스트, 표, 링크, 문서 속성을 편집합니다. 분할 화면으로 코드와 노트를 함께 보며, 변경 내용은 로컬 파일에 자동 저장됩니다. ([문서 편집](docs/ko/guides/editor.md) · [프로젝트와 파일 검색](docs/ko/guides/projects.md))
- **터미널, 에이전트, 워밍 워크트리 슬롯** — 세션 그리드에서 프로젝트 터미널과 저장된 AI 대화를 엽니다. 파일 첨부, MCP 도구, 한국어·영어·일본어·중국어(간체) 문서 스킬과 공용 커밋 스킬(**Skills 관리 → Mew**), 그리고 선택 또는 `main` 작업 중 자동 권장되는 분리 작업(에이전트가 마치면 `main`에 자동 병합)을 지원합니다. ([터미널과 에이전트](docs/ko/guides/terminal-agents.md) · [런타임 설정](docs/ko/configuration/agent-runtimes.md) · [스킬과 MCP](docs/ko/configuration/agent-harness.md) · [워크트리 풀 벤치마크](.mew/docs/work/adaptive-warm-worktree-pool.md))
- **Git 검토** — 워크스페이스 안에서 변경 파일, diff, 커밋 이력을 확인합니다. 자동 저장과 Git 커밋이 분리되어 있어 기록할 시점을 직접 결정합니다. ([Git 워크플로](docs/ko/guides/projects.md#git-operations-panel))
- **멀티프로젝트모드** — **레이아웃 → 멀티프로젝트모드**에서 최대 8개의 독립된 프로젝트 패널(개별 파일, 도구, 작업 디렉터리, 대화)을 한 화면에 배치합니다. ([멀티프로젝트 조작](docs/ko/guides/projects.md#desktop-workspace-modes))
- **모바일 접속과 공유** — 서버당 소유자 1명 구조입니다. 로그인한 다른 기기에서 하단 독으로 작업을 이어 가고, 문서 댓글을 남기거나 읽기 전용 파일·폴더 링크를 공유할 수 있습니다. ([협업과 공유](docs/ko/guides/collaboration.md) · [모바일 조작](docs/ko/guides/editor.md#mobile-and-fullscreen))
- **기본 내장 부가 기능** — [PDF 주석](docs/ko/guides/editor.md#reading-and-annotating-pdfs), [프로젝트 앱 탭](docs/ko/guides/browser.md), [Postgres 테이블](docs/ko/guides/database.md)(사전 빌드 설치 스크립트는 로컬 Postgres를 자동 준비하며 소스 설치에서는 직접 연결 설정 가능), [명령 버튼과 예약 실행](docs/ko/guides/commands.md).

![세 프로젝트의 에이전트 세션 11개 중 Orbit API의 인덱스 마이그레이션이 승인을 기다리는 모습](docs/assets/screenshots/orchestration.png)

**멀티 에이전트 오케스트레이션** — 여러 에이전트에게 일을 나눠 맡기고, 어떤 작업에 내 확인이 필요한지 프로젝트별로 한눈에 살펴보세요.

![멀티프로젝트모드에서 4열 2행으로 배치된 8개 프로젝트와 각 프로젝트의 영어 에이전트 대화 화면](docs/assets/screenshots/multi-project.png)

*멀티프로젝트모드: Atlas Web, Orbit API, Studio UI, Beacon Docs, Pulse Analytics, Horizon Mobile, Nimbus Infra, Meadow Notes가 각자의 에이전트 대화를 표시합니다.*

<p>
  <img src="docs/assets/screenshots/mobile.png" alt="Atlas Web 출시 계획과 하단 독이 표시된 모바일 Mew 화면" width="280">
  <img src="docs/assets/screenshots/mobile-agent.png" alt="Atlas Web 출시 체크리스트를 다루는 모바일 에이전트 대화 화면" width="280">
</p>

*모바일 뷰포트 캡처: 하단 독에서 문서와 에이전트 대화를 바로 전환합니다. ([캡처 세부 정보](docs/ko/guides/overview.md#capture-details))*

<a id="open-it-from-another-device"></a>

## 다른 기기에서 열기

[Mewlink](https://link.mew.run)는 개인 도메인이나 공유기 포트 포워딩 없이 기기 등록과 연결 설정을 처리합니다. 워크스페이스 데이터는 호스트와 브라우저 사이에 직접 오갑니다.

최초 관리자 계정 생성 직후 **에이전트 설정**(**메뉴 → 에이전트 설정**)이 열리고, 이어서 원격 접속 선택 창(**Mewlink**, **Tailscale**, **Cloudflare Tunnel**, 이후 **메뉴 → Mewlink**에서 다시 열기 가능)이 표시됩니다. 로컬 설치만 사용할 때는 외부 서비스 계정이 필요하지 않습니다.

1. 호스트에서 소유자로 로그인한 뒤 **메뉴 → Mewlink → 기기 등록**을 엽니다.
2. 등록 링크로 이동해 Mewlink에 로그인하고 사용자 이름과 기기 이름을 지정합니다.
3. 다른 기기에서 표시된 기기 주소(예: `https://link.mew.run/you/laptop`)를 열고 호스트의 **로컬 mew 이메일과 비밀번호**로 로그인합니다(접속하는 기기에는 Mewlink 계정이 필요하지 않습니다).

- 등록된 기기는 `https://link.mew.run/you`에서 계정 소유자 본인만 확인할 수 있습니다.
- 조건 및 제약: 호스트가 깨어 있고 온라인 상태에서 mew를 실행 중이어야 합니다. 직접 연결을 차단하는 네트워크에서는 접속이 제한될 수 있으며, Mewlink 등록과 로컬 mew 로그인은 서로 분리되어 있습니다.

[원격 접속과 대안](docs/ko/guides/getting-started.md#remote-access)

## 문서 안내

| 주제 | 바로가기 |
| --- | --- |
| Mew만의 차별점과 활용 시나리오 | [Why Mew?](docs/ko/why-mew.md) |
| 설치와 첫 작업 시작 | [설치 안내](docs/ko/guides/getting-started.md) · [첫 사용 안내](docs/ko/guides/first-steps.md) |
| 주요 기능과 일상 조작 | [사용자 가이드](docs/ko/guides/MOC.md) |
| 계정, 화면, 검색, 에이전트, 스킬, MCP | [설정 가이드](docs/ko/configuration/MOC.md) |
| 서버 설치, HTTPS, 업데이트, 복구 | [배포](docs/ko/deployment/_deployment.md) · [운영](docs/ko/operations/MOC.md) |
| 개발 환경 구성과 기여 방법 | [개발 환경 설정](docs/ko/development/getting-started.md) · [기여 안내](docs/ko/development/contributing.md) |

## 보안

- **인증** — 솔트 해시 비밀번호 저장, 로그인 시도 횟수 제한, 비밀번호 변경 시 기존 세션 자동 무효화.
- **권한 제어** — 서버가 파일과 기능 권한을 강제하며, 권한이 바뀌면 활성 연결을 다시 검사합니다.
- **전송과 격리** — 상태 변경 요청과 WebSocket에 Origin 검사를 적용하고, 원본 파일 보기는 샌드박스 또는 분리된 Origin을 사용합니다.
- **계정 데이터 보호** — 워크스페이스 파일 API는 서버 계정 데이터 접근을 차단합니다. 저장된 GitHub 토큰은 암호화되며 계정 삭제 시 함께 제거됩니다.

터미널과 에이전트는 서버 OS 사용자의 권한으로 실행되므로 소유자 자격 증명을 안전하게 보관하세요. ([보안 가이드](docs/ko/operations/security.md) · [기존 설치 업그레이드](docs/ko/configuration/accounts.md#upgrading-an-existing-installation))

## 개발

Mew는 독자 프로젝트입니다. 코드를 수정하기 전에 [개발 환경 설정](docs/ko/development/getting-started.md)과 [기여 안내](docs/ko/development/contributing.md)를 확인하세요. 내부 구현 계약, 에이전트 지침, 의사결정 기록은 [AGENTS.md](AGENTS.md), [프로젝트 지식](.mew/docs/AGENT.md), [개발 계약](.mew/docs/development/MOC.md), [문서 작성 규칙](.mew/docs/README.md), [결정 기록](.mew/docs/decisions/_decisions.md)에 있습니다.

```bash
npm ci
npm run dev     # 개인 개발 UI, 포트 4999
npx tsc -b      # 타입 검사
npm test
npm run lint
npm run check:docs
```

서버가 `dist/`를 직접 서빙하므로 빌드하면 실행 중인 인스턴스의 UI 자산이 바로 갱신됩니다. 코딩 에이전트는 [저장소 실행 규칙](.mew/docs/development/getting-started.md#execution-and-verification)과 [메시지별 빌드·배포 규칙](docs/ko/guides/project-setup.md#build-verification)을 따르며, 서버 시작·중지·재시작과 런처 실행에는 항상 별도의 명시적 요청이 필요합니다.

<a id="license"></a>

## 라이선스

[Mew Source Available License 1.0](LICENSE) — 상업적 제한이 있는 소스 공개(Source-available) 라이선스입니다.

- **허용 범위** — 유료 업무와 비공개 수정을 포함한 개인적·사내 업무 사용을 허용합니다. 사용자가 만든 문서, 코드, 결과물의 권리는 사용자에게 귀속됩니다.
- **제한 범위** — Mew나 수정본을 판매하거나 유료 호스팅·SaaS로 제공하려면 별도의 상업용 라이선스가 필요합니다(이름 변경이나 번들링으로 제한이 해제되지 않습니다).
- **권리 귀속 및 기존 라이선스** — 프로젝트 소유자는 소유하거나 라이선스 권한을 보유한 코드의 상업적 권리를 유지합니다. 서드파티 라이선스와 이전 MIT 릴리스에서 부여된 권리는 그대로 유지됩니다.

[라이선스 결정 기록](.mew/docs/decisions/0053-source-available-license.md) · [기여 안내](docs/ko/development/contributing.md)
