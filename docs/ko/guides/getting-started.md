---
title: "Mew 시작하기"
updated: "2026-12-01"
description: "WSL/Linux/macOS curl 설치, 네이티브 Windows PowerShell 설치, Termux 설치, 소스 설치, GUI 자체 업데이트를 안내합니다. 플랫폼 사전 요구 사항, 데이터 보존, 초기 설정, 원격 접속, Mewlink 2단계 인증도 다룹니다."
---

# Mew 시작하기

[English](../../guides/getting-started-en.md) · **한국어** · [日本語](../../ja/guides/getting-started.md) · [简体中文](../../zh-CN/guides/getting-started.md)

mew는 컴퓨터나 서버에 있는 폴더를 브라우저에서 여는 워크스페이스입니다. Markdown과 코드를 편집하고, 터미널과 AI 에이전트를 실행하고, Git 변경 사항을 검토하며, 문서를 함께 작업할 수 있습니다. 휴대폰에서도 사용할 수 있습니다.

[첫 사용 안내](#first-steps) · [원격 접속](#remote-access) · [실행과 업데이트](#running-and-updating) · [문서 안내](#documentation)

<a id="run-with-one-command-after-the-first-release"></a>
<a id="quick-start"></a>

## 빠른 시작

환경에 맞는 경로 하나를 선택합니다.

| 설치 경로 | 사전 요구 사항 | 다음 단계 |
| --- | --- | --- |
| 1. curl (Linux / macOS / WSL 2) | Bash, curl, 기존 Linux·macOS 또는 WSL 2 Ubuntu 터미널 | [셸 설치 스크립트 실행](#install-with-curl-after-the-first-release) |
| 2. PowerShell (Windows 네이티브 x64) | Windows 10 1809+ 또는 Windows 11의 64비트 PowerShell | [PowerShell 설치 스크립트 실행](#install-with-powershell-windows-x64-preview) |
| 3. Termux (Android) | curl이 설치된 Termux | [Termux 설치 스크립트 실행](#termux-on-android) |
| 4. Docker / Podman (Linux amd64·arm64) | Docker Engine, Docker Compose 또는 루트리스 Podman | [컨테이너로 실행](#run-with-docker-or-podman) |
| 5. 소스 설치 | Git 및 플랫폼별 빌드 사전 요구 사항 | [저장소 복제 및 설정 실행](#install-from-source) |

**사전 빌드 설치 스크립트와 컨테이너 이미지는 동일한 통합 `v<version>` GitHub 릴리스에서 배포되므로 npm이나 Git을 먼저 설치할 필요가 없습니다.** [릴리스 현황](../../../.mew/docs/operations/cli-release.md).

<a id="run-with-docker-or-podman"></a>

### Docker 또는 Podman으로 실행하기

[`compose.yaml`](../../../compose.yaml)을 사용해 별도 PostgreSQL 16과 함께 Mew를 실행합니다.

```bash
curl -fsSLO https://raw.githubusercontent.com/s-saens/mew/main/compose.yaml
mkdir -p ./workspace
docker compose up -d
docker compose logs mew
```

PostgreSQL 없이 단독으로 실행할 수도 있습니다.

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
docker logs mew
```

새 `/data` 볼륨에서는 로그에 출력된 `#setup=` 링크를 열어 관리자 계정을 생성합니다. 컨테이너 업데이트는 `docker compose pull && docker compose up -d`로 진행합니다. Docker·Podman 설정, 볼륨 권한, 보안 안내는 [컨테이너 배포](../deployment/container.md)를 참고하세요.

<a id="install-with-powershell-windows-x64-preview"></a>

### PowerShell로 설치하기 (Windows x64 프리뷰)

Windows 10 버전 1809 이상 또는 Windows 11의 프로젝트 폴더에서 64비트 PowerShell을 엽니다. 설치 스크립트가 전용 Node.js와 독립 실행형 CLI 런처를 함께 준비합니다. 아래 명령을 실행하세요.

```powershell
& ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing 'https://github.com/s-saens/mew/releases/latest/download/install.ps1')))
```

설치 스크립트는 Windows 기본 PowerShell 5.1과 PowerShell 7에서 모두 동작합니다. v0.1.13 이하 설치 스크립트는 Windows PowerShell 5.1에서 설치 후 `Split-Path` `AmbiguousParameterSet` 오류로 멈췄습니다. 위 명령을 다시 실행하면 설정이 마무리됩니다.

스크립트는 필요한 Windows 에셋이 포함된 최신 안정 `v<version>` 릴리스를 선택해 `%LOCALAPPDATA%\mew-bootstrap`에 설치합니다. 이어서 `mew.cmd`와 `mew-ide.cmd`를 생성하고(기존에 무관한 `mew.cmd`가 있으면 보존), `%LOCALAPPDATA%\mew-bootstrap`을 Windows 사용자 `Path`와 현재 PowerShell 세션에 추가한 뒤(`-NoModifyPath` 또는 `MEW_NO_MODIFY_PATH=1`로 생략 가능), Mew를 백그라운드로 시작하고 사용자별 Windows 로그인 작업을 등록한 다음 브라우저에서 Mew를 엽니다. 계정과 대화 데이터는 기본적으로 `%LOCALAPPDATA%\mew\data`에 저장됩니다.

백그라운드 인스턴스는 PowerShell 또는 명령 프롬프트에서 `mew`(또는 `mew-ide`)로 관리합니다.

```powershell
mew                    # List available commands (also: mew-ide)
mew start              # Reopen or start Mew
mew status             # Check status and URL
mew stop               # Stop Mew while preserving data
mew disable-autostart  # Remove the Windows login task
mew remove             # Completely remove Mew (use --keep-data to keep accounts/config; alias: mew uninstall)
```

`Path` 등록을 생략했다면 `& "$env:LOCALAPPDATA\mew-bootstrap\mew.cmd"`(또는 `mew-ide.cmd`)를 직접 호출합니다. 터미널에서 포그라운드로 실행하려면 `--foreground`, 로그인 자동 시작 등록을 건너뛰려면 `--no-autostart`를 사용합니다. 처음 실행할 때 `-InstallOnly`를 붙이면 Mew를 시작하지 않고 런처와 전용 Node.js만 설치하며, `-Version <version>`을 지정하면 특정 공개 릴리스 버전을 고정할 수 있습니다. 네이티브 Windows는 WSL 없이 직접 실행됩니다. 브라우저 데스크톱 스트리밍은 Linux/WSL 전용 기능으로 남아 있으며, 문서 데이터베이스를 사용하려면 `DATABASE_URL`로 기존 PostgreSQL 연결을 지정해야 합니다. [프리뷰 범위 및 릴리스 현황](../../../.mew/docs/development/windows-native.md#execution-updates-and-scheduling).

<a id="install-with-curl-after-the-first-release"></a>

### curl로 설치하기 (첫 릴리스 이후)

기존 **WSL 2 Ubuntu 터미널**, Linux 터미널 또는 macOS 터미널을 열고 아래 명령을 실행합니다.

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

스크립트는 최신 공개 GitHub 릴리스(`v<version>`, 이전 `mew-cli-v<version>` 호환 대체 포함)를 자동으로 찾아 체크섬이 검증된 전용 Node 런타임과 일치하는 독립 실행형 Mew 런처를 사용자 디렉터리에 내려받고 실행합니다. 특정 버전을 고정하려면 `MEW_INSTALL_VERSION=<version>`을 설정하세요. npm을 미리 설치하거나 저장소를 복제·컴파일할 필요가 없습니다. 실행 후 기본 설정 적용, 관리형 Postgres 준비, 백그라운드 실행, 브라우저 관리자 계정 생성, 원격 접속 안내 팝업까지 자동으로 진행됩니다. 브라우저 준비 과정에서 sudo 또는 OS 권한 승인이 필요할 수 있습니다.

WSL에서는 사용자가 열어 둔 배포판과 Linux 사용자를 그대로 사용합니다. Mew가 Windows 브라우저를 열고 사용자별 Windows 로그인 작업을 등록할 수 있도록 Windows 상호 운용성(interoperability)이 켜져 있어야 합니다. 이 로그인 작업은 Windows 로그인 후 같은 배포판을 시작하며, 사용자 systemd는 필요하지 않습니다. 스크립트는 별도의 WSL 배포판을 새로 만들지 않습니다. 프로젝트는 `~/mew-workspace`처럼 Linux 파일 시스템 안에 두세요.

네이티브 Linux는 로그인 자동 시작에 사용자 systemd를, macOS는 사용자 LaunchAgent를 사용합니다. 위와 동일한 Linux/macOS 버전 및 CPU 아키텍처 기준이 적용됩니다.

편의 명령은 `~/.local/bin/mew`와 `~/.local/bin/mew-ide`에 설치됩니다(기존에 무관한 `mew` 명령이 있다면 경고를 표시하고 보존합니다). `~/.local/bin`이 아직 `PATH`에 없다면 `MEW_NO_MODIFY_PATH=1`이 설정되지 않은 한 셸 프로필(`~/.zshrc`, `~/.bashrc`, `~/.profile` 또는 fish `conf.d/mew.fish`)에 자동으로 추가됩니다. 새 터미널을 열거나 설치 스크립트가 안내한 프로필 파일을 다시 불러온 뒤 아래 명령을 실행하세요.

```bash
mew                    # List available commands (also: mew-ide)
mew start              # Reopen or start Mew
mew status             # Check status and URL
mew stop               # Stop Mew while preserving data
mew disable-autostart  # Remove Mew's login registration
mew remove             # Completely remove Mew (use --keep-data to keep accounts/config/DB; alias: mew uninstall)
```

`stop`은 계정과 데이터베이스 데이터를 보존합니다. `disable-autostart`는 Mew의 로그인 자동 시작 등록을 제거합니다. `remove`(또는 `uninstall`)는 확인을 거친 뒤 Mew를 중지하고 로그인 자동 시작 등록을 해제하며, Mew 런처, PATH 항목, 전용 Node, 런타임, Mew 데이터를 제거합니다(`--keep-data`는 계정·대화·설정·로컬 Postgres를 보존, `--dry-run`은 미리보기, `-y`/`--yes`는 확인 생략, 워크스페이스 폴더는 절대 삭제하지 않음). 업데이트 방법은 [실행과 업데이트](#running-and-updating)를 참고하세요.

<a id="install-from-source"></a>

### 소스에서 설치하기

[Windows / WSL 2](#windows-wsl-2), [macOS](#macos), [Linux](#linux)의 사전 요구 사항을 먼저 설치한 뒤 저장소를 복제하고 Mew를 빌드합니다.

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

이 경로는 앱을 로컬에서 직접 빌드하며 소스 설치 설정을 입력받습니다. 아래 플랫폼별 절차와 [설치 마무리](#finish-setup)가 이 경로에 적용됩니다.

<a id="windows-wsl-2"></a>

### Windows (WSL 2)

단일 파일 Windows x64 설치 마법사는 소스에 구현되어 있습니다. 최초 서명 EXE, 런타임 배포, 클린 Windows 검증이 아직 남아 있어 공식 설치 프로그램 다운로드는 제공되지 않습니다. 출시되면 자체적으로 환경을 준비하고, 필요한 Windows 재시작 이후에도 이어서 진행하며, 브라우저에서 관리자 계정 생성 화면을 열어 줍니다. 기존 WSL 환경을 보존하며 Windows에 Rust나 컴파일러 도구를 설치하지 않습니다([설치 마법사 릴리스 현황](../../../.mew/docs/operations/cli-release.md#windows-installation-wizard)). 현재는 아래 수동 절차를 사용하세요.

WSL 2의 Ubuntu 안에서 mew를 실행한 뒤 Windows 브라우저에서 접속합니다.

**1. WSL과 Ubuntu를 설치합니다.** 관리자 권한으로 PowerShell을 열고 아래 명령을 실행합니다.

```powershell
wsl --install -d Ubuntu
```

Windows를 재시작한 뒤 시작 메뉴에서 **Ubuntu**를 열고 Linux 사용자 이름과 비밀번호를 생성합니다. 이 계정은 Windows 로그인 계정과는 별개입니다. 이 명령은 Windows 11 또는 Windows 10 버전 2004(빌드 19041) 이상에서 동작합니다. 설치에 실패하면 [Microsoft WSL 설치 가이드](https://learn.microsoft.com/en-us/windows/wsl/install)를 참고하세요.

이미 Ubuntu가 설치되어 있다면 PowerShell에서 `wsl -l -v`로 버전을 확인합니다. 버전이 `1`이라면 목록에 표시된 배포판 이름으로 `wsl --set-version Ubuntu 2`를 실행합니다.

**2. mew를 설치합니다.** **Ubuntu**에서 아래 명령을 실행합니다.

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential python3
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

nvm으로 Node를 설치할지 물으면 설치를 선택합니다. Linux 도구의 성능을 유지하려면 저장소와 프로젝트를 `~/apps`, `~/mew-workspace` 같은 Linux 파일 시스템 안에 두세요. 현재 폴더를 Windows 탐색기에서 열려면 `explorer.exe .`를 실행합니다. 자세한 내용은 [Microsoft WSL 파일 저장 안내](https://learn.microsoft.com/en-us/windows/wsl/setup/environment#file-storage)를 참고하세요.

**3. 로그인합니다.** 아래의 [설치 마무리](#finish-setup) 안내를 따른 뒤 출력된 URL을 Edge, Chrome 등 Windows 브라우저에서 엽니다. 주소는 보통 `http://localhost:5000`입니다. [WSL은 Windows에서의 localhost 접속을 전달합니다](https://learn.microsoft.com/en-us/windows/wsl/networking#accessing-linux-networking-apps-from-windows-localhost).

<a id="macos"></a>

### macOS

**1. Apple 명령어 라인 도구를 설치합니다.** 터미널을 열고 아래 명령을 실행합니다.

```bash
xcode-select --install
```

설치 창이 완료될 때까지 기다립니다. 이미 설치되어 있다면 다음 단계로 넘어가세요.

**2. Homebrew와 필수 도구를 설치합니다.** `brew`가 없다면 [Homebrew](https://brew.sh/)의 설치 명령을 실행합니다.

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

설치 스크립트가 출력하는 **Next steps** 안내에 따라 Homebrew를 셸에 추가한 뒤 아래 명령을 실행합니다.

```bash
brew install python
```

**3. mew를 설치합니다.** 같은 터미널 창에서 아래 명령을 실행합니다.

```bash
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

nvm으로 Node를 설치할지 물으면 설치를 선택합니다. 아래의 [설치 마무리](#finish-setup) 안내를 마친 뒤 출력된 URL을 브라우저에서 엽니다.

<a id="linux"></a>

### Linux

Debian 또는 Ubuntu에서는 아래 명령을 실행합니다.

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential python3
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

다른 배포판에서는 이에 해당하는 패키지를 먼저 설치한 뒤 [설치 마무리](#finish-setup)를 따르세요. 부팅 시 자동 시작하거나 원격 접속을 받는 서버로 운영하려면 [배포 가이드](../deployment/native.md)를 사용합니다.

<a id="termux-on-android"></a>

#### Android Termux

네이티브 Termux 터미널에서 최신 통합 Mew 릴리스를 내려받고 한 줄 명령으로 설치를 실행합니다.

```bash
pkg install -y curl && curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh | bash
```

설치 스크립트는 최신 공개 `v<version>` 릴리스(또는 이전 `mew-termux-v*` 릴리스로 대체)를 찾아 `mew-source.tar.gz`를 `SHA256SUMS`와 대조 검증한 뒤 `~/.local/opt/mew-termux-<version>`에 설치하고 기존 설정과 데이터를 재사용합니다. 설치 후에는 Mew 안의 **메뉴 → 업데이트 → 업데이트**에서도 바로 갱신할 수 있습니다. 새로 설치할 때는 `~/mew-workspace`를 사용하고 5000번부터 사용 가능한 포트를 선택합니다. 외부 `DATABASE_URL`이 설정되어 있지 않으면 로컬 PostgreSQL 데이터베이스를 준비합니다. 로컬 인증 엔드포인트가 응답하면 최초 소유자 설정 링크를 출력하고, `termux-open-url`을 사용할 수 있으면 휴대폰 브라우저에서 링크를 엽니다. 이 링크는 외부에 노출되지 않도록 보관하세요.

Termux 지원은 실험적이며 전체 설치 과정은 아직 완전히 검증되지 않았습니다. Termux에서 소스 설치를 직접 실행할 때는 Node LTS와 npm, 컴파일러, make, Python이 없으면 sudo 없이 `pkg`로 설치할지 묻습니다. 공식 hc 빌드는 Android를 대상으로 하지 않으므로, Mew가 관리하는 CLI 작업을 쓰려면 호환되는 hc 설치가 필요합니다. Termux 라이브러리 불일치로 Node가 시작되지 않으면 `pkg update`와 `pkg upgrade`로 Termux 패키지를 업데이트한 뒤 `node --version`이 정상 동작하는지 확인하고 다시 시도하세요.

설치가 끝나면 어느 폴더에서든 `mew`(또는 `mew-ide`)를 실행해 명령 목록을 볼 수 있습니다. 서버를 시작하려면 `mew start`를 실행하세요. 설치 스크립트가 두 명령을 Termux의 `$PREFIX/bin`(이미 `PATH`에 포함됨)에 배치합니다. 실행 중인 인스턴스에서 만료되었거나 노출된 설정 링크를 교체하려면 `mew setup-link`를 실행합니다.

설치 중 서버 프로세스가 종료되었다고 보고되면(이전 설치 스크립트에서는 `kill ESRCH`로 표시), 서버 로그에서 마지막 시작 오류를 확인합니다. 기본 경로에서는 아래 명령을 실행합니다.

```bash
tail -n 60 "$HOME/.local/state/mew/mew.log"
```

설치 과정에 다른 로그 경로가 출력되었다면 그 경로를 사용하세요. HTTP 준비 대기 시간 초과는 마지막 확인 시점에 프로세스는 아직 실행 중이었지만 인증 엔드포인트가 예상 응답을 반환하지 않았다는 뜻입니다. 이 확인이 통과해야 비공개 설정 링크가 출력됩니다.

가장 최근 오류가 `Failed to load native module: pty.node`라면 해당 오류 경로에서 `/node_modules/node-pty/` 바로 앞의 설치 디렉터리로 이동합니다(로그에는 여러 설치의 기록이 남아 있을 수 있습니다). npm 12를 사용 중이라면 해당 디렉터리에서 설치된 버전의 빌드 스크립트를 승인합니다.

```bash
npm approve-scripts node-pty
```

그다음 터미널 모듈을 다시 빌드하고 Node가 정상적으로 불러오는지 확인합니다.

```bash
npm rebuild node-pty --foreground-scripts &&
  node -e "require('node-pty'); console.log('node-pty OK')"
```

다시 빌드에 실패하면 출력의 첫 번째 컴파일러 또는 `gyp` 오류를 확인합니다. `node-pty OK`가 출력되면 빌드가 완료된 앱을 같은 디렉터리에서 `bash ./mew start`로 시작할 수 있습니다. `setup-link`를 지원하는 버전에서는 `bash ./mew setup-link`로 관리자 설정 화면을 다시 열 수 있습니다.

새 버전으로 업데이트하려면 [실행과 업데이트](#running-and-updating)를 따르세요. 네이티브 Termux에서는 서버 측 Chrome과 Playwright 기능을 사용할 수 없습니다.

<a id="finish-setup"></a>
<a id="finish-installation"></a>

### 설치 마무리

`./mew setup`으로 소스 설치를 진행할 때는 다음 항목을 입력합니다.

- **워크스페이스 폴더:** 프로젝트를 모아 둘 상위 폴더입니다. 기본값은 `~/mew-workspace`이며, 그 안의 각 폴더가 프로젝트가 됩니다.
- **포트:** 기본값은 `5000`입니다. 이미 사용 중이면 가까운 빈 포트를 자동으로 선택합니다.
- **Postgres 연결:** 데이터베이스 테이블을 쓰기 위한 선택 항목입니다. 건너뛰었다가 나중에 추가할 수 있습니다.

최초 관리자 계정은 터미널의 이메일 입력 프롬프트가 아니라 설치 후 브라우저에서 생성합니다.

설치 스크립트는 npm 의존성을 설치하고 앱을 빌드한 뒤 서버를 시작합니다. 네트워크에 연결된 대화형 터미널에서 실행하세요.

소스 설치는 선택한 Node 실행 파일 경로를 `~/.config/mew/config.env`의 `MEW_NODE`에 저장합니다. 실행 시 설정된 Node를 우선 사용하고, 없으면 활성 nvm 환경의 호환 Node, 그다음으로 `PATH`의 호환 Node를 찾습니다. 소스 런처는 npm 명령을 실행할 때 해당 실행 파일의 디렉터리를 `PATH` 맨 앞에 두고, 서버 실행에도 저장된 실행 파일을 사용합니다. 사용 중인 Node 버전을 삭제하기 전에 `MEW_NODE`를 먼저 갱신하세요. 기존 소스 설치에서도 같은 파일에 Node 절대 경로를 직접 지정할 수 있습니다.

새 설치에서는 설치 완료 시 터미널에 일회성 **보안 토큰**(60분 유효)이 표시됩니다. 브라우저에서 `http://localhost:5000`을 열어 보안 토큰을 입력한 뒤 아이디(또는 이메일)와 비밀번호로 관리자 계정을 만들거나 **Mewlink로 로그인**을 선택하세요. 다음 화면에서 2단계 인증(인증 앱)을 등록하거나 건너뛰고 나중에 **내 계정**에서 등록할 수 있습니다. 토큰이 없거나 만료되면 `mew token`(소스 설치는 `./mew token`)으로 새로 발급하세요. 기존 설치에서는 기존 로컬 소유자 계정을 사용합니다. 헤더의 **+** 버튼으로 프로젝트 폴더를 연 뒤 파일 탐색기에서 파일을 선택하세요. [계정 설정 및 복구](../configuration/accounts.md#first-administrator).

이 소스 설치 방식을 사용했다면 재부팅 후 Ubuntu 또는 터미널을 열고 설치 폴더에서 Mew를 시작합니다.

```bash
cd ~/apps/mew
./mew start
```

<a id="remote-access"></a>
<a id="connect-remotely"></a>

### 원격 접속

다른 기기의 브라우저에서 접속하려면 Mewlink를 사용하거나 아래의 Tailscale 또는 Cloudflare Tunnel을 선택합니다. 호스트는 깨어 있고 온라인 상태에서 mew를 실행 중이어야 합니다. 프록시 방식(Tailscale, Cloudflare Tunnel)을 쓸 때는 `MEW_BIND=127.0.0.1`을 그대로 두고 `5000`을 실제 설치 포트로 바꾸세요.

<a id="1-mewlink"></a>

#### 1. Mewlink

1. 로컬 mew에 소유자 계정으로 로그인합니다. 임시 복구 비밀번호가 설정되어 있다면 먼저 변경합니다.
2. **메뉴 → Mewlink → 기기 등록**을 엽니다. 표시된 일회성 URL로 이동해 Mewlink에 로그인하고 사용자 이름과 기기 이름을 정합니다.
3. 상태가 **Online**이 될 때까지 기다린 뒤 고정 주소 `https://link.mew.run/<username>/<device-name>`을 복사합니다.
4. 다른 PC나 휴대폰에서 해당 URL을 엽니다. Mewlink 로그인 없이 연결되며 호스트의 mew 로그인 화면이 나타납니다. **그 컴퓨터의 로컬 mew 이메일과 비밀번호**로 로그인하세요. 접속하는 브라우저는 별도로 등록할 필요가 없으며, 유효한 로컬 로그인 세션이 저장되어 있다면 다음 방문 시 그대로 이어서 사용할 수 있습니다.

기기 주소에는 로컬 소유자 계정으로 로그인합니다. 다른 사람에게 파일을 공유하려면 [공개 열람 링크](collaboration.md#public-file-and-folder-links)를 전달하세요.

Mewlink 계정을 안전하게 보호하려면 Mewlink 대시보드의 프로필에서 **2단계 인증**을 엽니다. 지원하는 브라우저에서 패스키를 등록하거나, 인증 앱으로 QR 코드를 스캔해 6자리 코드를 입력합니다. 두 가지 방식을 모두 등록해 로그인 시 편한 쪽을 선택할 수도 있습니다. 인증 기기를 분실했을 때 로그인할 수단이 필요하다면 일회용 복구 코드를 생성해 보관해 두세요. 다음 로그인부터는 평소 이메일 또는 외부 제공자 로그인 뒤에 2단계 인증을 완료하게 됩니다. 이 설정을 변경하려면 최근 로그인 상태여야 합니다.

호스트가 계속 실행 중이고 온라인 상태여야 접속할 수 있으며, 직접 연결을 차단하는 네트워크에서는 오류가 표시됩니다. 등록 안내를 다시 보려면 `./mew remote-access account`를 실행하세요. 중앙 서비스를 직접 운영하려면 Central service setup(비공개 `mew-link/docs/operations/remote-central.md`)을 따르세요. 이 인증 변경을 적용하려면 로컬 mew 업데이트와 Mewlink 재배포가 필요하며, 실제 외부 네트워크 검증은 별도입니다.

비밀번호 없이 접속하려면 같은 연결에서 소유자 비밀번호로 로그인한 뒤 **내 계정**에서 인증된 Mewlink 신원을 연결합니다. [소유자 신원 연결](../configuration/accounts.md#linking-mewlink-to-an-existing-email-account).

<a id="2-tailscale"></a>

#### 2. Tailscale

본인 소유의 기기끼리 연결할 때 적합합니다. 도메인을 구매할 필요가 없으며, 개인 Tailscale 네트워크(tailnet) 안에서만 접근할 수 있습니다.

1. mew 호스트와 접속할 모든 기기에 [Tailscale을 설치](https://tailscale.com/download)하고 모두 같은 tailnet에 로그인합니다.

2. mew 호스트에서 아래 명령을 실행합니다.

   ```bash
   tailscale serve --bg http://127.0.0.1:5000
   ```

   안내가 나오면 출력된 링크를 따라 HTTPS를 활성화합니다. Linux에서 권한 오류가 발생하면 `sudo`를 붙여 실행합니다. WSL 2에서는 **Windows**에 Tailscale을 설치하고, Windows 브라우저에서 `http://localhost:5000`이 열리는지 확인한 뒤 **PowerShell**에서 이 명령을 실행하세요.

3. 휴대폰이나 다른 컴퓨터에서 Tailscale에 연결한 상태로 출력된 `https://<machine>.<tailnet>.ts.net` 주소를 열고 mew에 로그인합니다.

자세한 내용은 공식 [Tailscale Serve 가이드](https://tailscale.com/docs/features/tailscale-serve)와 [명령어 레퍼런스](https://tailscale.com/docs/reference/tailscale-cli/serve)를 참고하세요.

<a id="3-cloudflare-tunnel"></a>

#### 3. Cloudflare Tunnel

접속하는 기기에 Tailscale을 설치하지 않고도 브라우저에서 열 수 있는 고정 HTTPS 주소가 필요할 때 사용합니다. **이 구성을 사용하려면 Cloudflare DNS로 관리되는 도메인이 필요합니다.**

1. 공식 [Cloudflare 도메인 등록 가이드](https://developers.cloudflare.com/registrar/get-started/register-domain/)에 따라 도메인을 구매하거나, [기존 도메인을 Cloudflare에 추가](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/)하고 네임서버 안내를 따릅니다.
2. 공식 [Cloudflare Tunnel 설정 가이드](https://developers.cloudflare.com/tunnel/get-started/)에 따라 터널을 생성하고 mew 호스트에 `cloudflared`를 설치·실행합니다. WSL 2에서는 mew와 같은 Ubuntu 환경 안에서 `cloudflared`를 실행하세요.
3. `mew.example.com` 같은 호스트 이름과 서비스 URL `http://127.0.0.1:5000`으로 **Published application** 경로를 추가합니다. mew가 `/`에서 제공되도록 path 항목은 비워 둡니다.
4. `cloudflared`를 실행한 상태로 두고 다른 기기에서 `https://mew.example.com`을 열어 mew에 로그인합니다.

이 설정은 공개 HTTPS 진입점을 만들지만 mew의 계정 권한은 그대로 적용됩니다. 프록시 요구 사항과 연결 점검은 [보안](../operations/security.md)과 [배포 가이드](../deployment/native.md#2-connect-an-https-proxy-or-tunnel)를 참고하세요.

<a id="requirements-and-permissions"></a>

## 요구 사항과 권한

서버는 Linux 또는 macOS에서 실행되며, Windows에서는 WSL 2를 사용합니다. Node 22.18+ 또는 24+가 필요하며 Node 24를 권장합니다. 소스 설치에서는 `node-pty`를 컴파일하기 위해 Python과 C/C++ 툴체인이 필요합니다. 지원하는 소스 설치에서 관리형 터미널과 CLI 작업을 사용하려면 herdr-core 옆의 **터미널 → + → 설치**를 선택하세요. Docker는 Postgres 용도로 선택 사용할 수 있으며, mew 앱 자체를 컨테이너에서 실행하는 구성은 현재 지원되지 않습니다.

소유자 로그인 정보는 비공개로 관리하세요. 터미널과 에이전트는 호스트 OS 사용자의 권한으로 실행됩니다. 방문자에게는 읽기 전용 파일 또는 폴더 링크를 제공하세요. [보안](../operations/security.md).

<a id="first-steps"></a>
<a id="using-mew"></a>

## mew 사용하기

설치 터미널의 보안 토큰을 입력해 최초 관리자 계정을 생성하거나(재발급: `mew token`) 기존 계정으로 로그인합니다. 임시 복구 비밀번호가 있다면 변경합니다.

1. 헤더의 **+** 버튼으로 작업 폴더를 엽니다.
2. 파일 목록에서 Markdown이나 코드 파일을 선택합니다.
3. 필요할 때 독에서 터미널, 에이전트, Git을 엽니다.

[화면 둘러보기](overview.md) · [첫 사용 안내](first-steps.md) · [사용자 가이드](MOC.md).

<a id="projects-files-and-search"></a>

### 프로젝트, 파일, 검색

헤더의 **+** 버튼으로 폴더를 열고 왼쪽 목록에서 파일을 선택합니다. `Ctrl+P`로 파일 이름을 찾고 `Ctrl+Shift+F`로 파일 내용을 검색할 수 있습니다.

[프로젝트, 파일, 작업](projects.md) · [검색과 바꾸기](../configuration/search.md) · [프로젝트 지침](project-setup.md).

<a id="writing-code-and-media"></a>

### 글쓰기, 코드, 미디어

**Hotview**에서 렌더링된 Markdown을 편집하고 **Plain**에서 원본 소스를 확인합니다. 파일 내용은 자동으로 저장됩니다. 파일 목록에서 코드, 표, 첨부 파일, PDF, 미디어 파일도 열 수 있습니다.

[편집, 저장, 파일 이력](editor.md).

<a id="git"></a>

### Git

독에서 **Git**을 열어 변경된 파일과 커밋 이력을 확인합니다. 파일을 열어 diff를 검토하고 커밋에 포함할 파일을 선택할 수 있습니다.

[Git 패널](projects.md#git-operations-panel).

<a id="collaboration-and-sharing"></a>

### 협업과 공유

로그인한 여러 기기에서 함께 편집하고, 문서 댓글을 남기며, 공개 열람 또는 편집용으로 파일과 폴더를 게시할 수 있습니다.

[협업과 공유](collaboration.md) · [보안](../operations/security.md).

<a id="terminals-agents-and-automation"></a>

### 터미널, 에이전트, 자동화

독에서 터미널이나 에이전트를 엽니다. AI 에이전트를 쓰려면 먼저 런타임을 설치하고 인증해야 합니다. 대화 관리, 명령어 버튼, 예약 작업은 아래 가이드를 참고하세요.

[터미널과 에이전트](terminal-agents.md) · [런타임 설정](../configuration/agent-runtimes.md) · [명령어와 예약 작업](commands.md).

<a id="browser-android-and-remote-desktop"></a>
<a id="browser"></a>

### 브라우저

명령어 메뉴의 **찾은 서버**에서 실행 중인 프로젝트를 엽니다. 프로젝트 앱이 현재 기기의 새 탭에서 열립니다.

[프로젝트 앱 탭과 로그인](browser.md).

<a id="databases"></a>

### 데이터베이스

Postgres를 설정한 뒤 문서에서 `/db`를 입력해 데이터베이스 테이블을 삽입할 수 있습니다. 일반 Markdown 표와는 별개이며, 문서와 코드 편집에는 DB가 필요하지 않습니다.

[데이터베이스 테이블](database.md).

<a id="layout-settings-and-accounts"></a>

### 레이아웃, 설정, 계정

독에서 패널을 열고 탭을 끌어 화면을 배치합니다. 휴대폰에서는 하단 독으로 패널을 전환합니다. **설정**에서 테마, 언어, 글꼴, 단축키, Mewpet, 계정을 관리할 수 있습니다.

[분할 보기와 모바일](editor.md) · [환경 설정과 계정](../configuration/MOC.md).

<a id="running-and-updating"></a>

## 실행과 업데이트

**메뉴 → 업데이트 → 다시 확인**을 열면 현재 실행 중인 버전을 해당 설치 방식에서 사용 가능한 최신 릴리스와 비교할 수 있습니다. 새 버전이 있으면 **업데이트** 대화 상자에서 **업데이트**를 바로 클릭합니다(curl, PowerShell, Termux 및 내장 소스 설치 지원). Mew는 전환 전에 새 릴리스를 검증하며, 새 런타임 시작에 실패하면 자동으로 롤백합니다.

| Mew 설치 방식 | 업데이트 방법 |
| --- | --- |
| Git 저장소를 복제하고 `./mew setup` 실행 | 내장 런처로 실행 중이라면 Mew 안에서 **업데이트**를 클릭하거나, 저장소 폴더에서 `./mew update`를 실행합니다. systemd 등 별도 슈퍼바이저를 쓴다면 [배포 절차](../deployment/native.md#4-updates-backups-and-failure-checks)를 따르세요. |
| curl 설치 스크립트(`install.sh`) 실행 | **메뉴 → 업데이트**에서 **업데이트**를 클릭합니다(자동 롤백이 포함된 런타임 핫 스왑). CLI에서 수동으로 업데이트하려면 `mew stop`(또는 `mew-ide stop`)을 실행한 뒤 `install.sh` 명령을 다시 실행합니다. |
| PowerShell 설치 스크립트(`install.ps1`) 실행 | **메뉴 → 업데이트**에서 **업데이트**를 클릭합니다(자동 롤백이 포함된 런타임 핫 스왑). CLI에서 수동으로 업데이트하려면 `mew stop`(또는 `mew-ide stop`)을 실행한 뒤 [PowerShell 설치 명령](#install-with-powershell-windows-x64-preview)을 다시 실행합니다. |
| Windows 설치 마법사 실행 | 관리되는 WSL 인스턴스 안의 **메뉴 → 업데이트**에서 **업데이트**를 클릭하거나, **업데이트** 창에 표시된 릴리스에서 새 설치 EXE를 내려받아 실행합니다. |
| Termux 설치 스크립트(`install-termux.sh`) 실행 | **메뉴 → 업데이트**에서 **업데이트**를 클릭하거나(검증된 소스 아카이브를 인접 디렉터리에서 빌드하고 롤백과 함께 원자적으로 교체), `mew stop` 후 `install-termux.sh`를 다시 실행합니다. |

업데이트 확인을 사용할 수 없다면 처음에 사용한 것과 같은 설치 방식으로 다시 설치하세요. 설치 프로그램이 기존 파일을 찾을 수 있도록 사용자 지정 데이터 경로나 워크스페이스 설정을 그대로 재사용합니다.

<a id="source-launcher-commands"></a>

### 소스 런처 명령

Mew 저장소 폴더에서 아래 명령을 실행합니다. Windows에서는 Ubuntu 터미널을 사용하세요. 기여자는 [격리된 UI 테스트용 Chromium을 준비](../../../.mew/docs/development/browser-dependencies.md)할 수 있습니다.

```bash
./mew start                    # Start the server
./mew stop                     # Stop it
./mew restart                  # Restart it
./mew                          # List available commands
./mew status                   # Show status and paths
./mew logs                     # Follow the server log
./mew update                   # Pull origin/main, install, build, and restart
./mew desktop-setup            # Prepare the desktop helper without restarting mew
./mew users list               # Show the owner or recovery candidates
```

`./mew update`는 fast-forward pull을 사용합니다.

설정과 런타임 데이터는 기본적으로 복제된 저장소 폴더 밖에 저장됩니다.

| 항목 | 위치 |
| --- | --- |
| 설정 | `~/.config/mew/config.env` |
| 계정, 세션, 완료된 에이전트 대화 기록 | `~/.local/share/mew/` |
| 로그 | `~/.local/state/mew/` |

저장소 폴더를 삭제해도 이 파일들은 그대로 남습니다. 워크스페이스와 Postgres 데이터와 함께 이 경로도 백업해 두세요. 경로 변경 방법은 [서버 설정](../configuration/environment.md#server-settings)을 참고하세요.

휴대폰이나 다른 컴퓨터에서 접속하려면 [원격 접속](#remote-access)을 따르세요. 기본 서버 바인딩은 호스트 로컬 전용입니다. 개인 `./mew start` 설치는 자동 시작 서비스를 등록하지 않습니다.

macOS에서는 터미널을 열기 전에 `node-pty` 1.1.0의 `spawn-helper`에 빠진 실행 권한을 mew가 자동으로 복구합니다. 터미널 화면이 계속 비어 있다면 서버 로그에서 `[mew:terminal]` 오류를 확인하세요.

<a id="documentation"></a>

## 문서 안내

전체 구조는 [문서 지도](../../../.mew/docs/_docs.md)에서 시작합니다. 상세 제품 명세, 사용법, 운영 절차, 작업 기록은 `docs/`에 정리되어 있으며, 이 문서는 설치와 일상 사용을 다룹니다. 코드를 변경할 때는 관련 문서도 함께 갱신하세요.

| 주제 | 시작 문서 |
| --- | --- |
| 프로젝트, 편집, 터미널, 브라우저, 명령어, 데이터베이스 | [사용자 가이드](MOC.md) |
| 환경 변수, 계정, 검색, 에이전트 런타임 | [설정 가이드](../configuration/MOC.md) |
| HTTPS, systemd, 업데이트, 백업 | [배포 가이드](../deployment/native.md) |
| 코드 구조, 패키지, UI, 협업, 에이전트 프로토콜 | [개발 문서](../../../.mew/docs/development/MOC.md) |
| 제품 명세, 운영, 진행 작업, 이력 | [문서 지도](../../../.mew/docs/_docs.md) |
| 계정별 기능·파일 권한 | [계정 설정](../configuration/accounts.md#my-account-and-account-management) · [접근 제어](../../../.mew/docs/development/access-control.md) |
| 역할, 인증, 게스트 접근 | [보안](../operations/security.md) |

Linux에서는 `sh native/agent-memory/install.sh`로 에이전트 작업에 메모리 제한을 설치할 수 있습니다. 활성화, 확인, 저메모리 작업 일시 중지, 대기열 보류, 오류 보고는 [에이전트 메모리 보호](../operations/agent-memory.md)를 참고하세요.
