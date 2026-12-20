---
title: "컨테이너 배포 (Docker 및 Podman)"
created: "2026-12-02"
updated: "2026-12-02"
description: "공식 멀티 아키텍처 OCI 이미지(ghcr.io/s-saens/mew)를 Docker Compose, 단독 Docker 또는 루트리스 Podman으로 배포하는 방법을 다룹니다. 분리된 PostgreSQL, 비루트 볼륨 권한, 최초 소유자 설정, 업데이트, 원격 접속을 포함합니다."
상위파일:
  - "_deployment.md"
---

# 컨테이너 배포 (Docker 및 Podman)

Mew는 통합 `v<version>` GitHub 릴리스마다 공식 멀티 아키텍처 OCI 이미지(`linux/amd64`, `linux/arm64`)를 `ghcr.io/s-saens/mew`에 배포합니다.

이미지는 비루트 사용자(`mew`, UID/GID `1000`)로 실행되며 PID 1로 `tini`를 사용합니다. Node.js 24, `git`, `openssh-client`, 내장 `tmux`를 포함하고, 영구 상태는 컨테이너 레이어 외부의 `/data`와 `/workspace`에 저장합니다.

> **배포 안내:** 공식 이미지는 통합 `v<version>` 릴리스 태그가 생성될 때 GitHub Container Registry에 배포됩니다. 릴리스 태그가 배포되기 전에는 저장소 체크아웃의 [`Dockerfile`](../../../Dockerfile)을 사용해 동일한 이미지를 로컬에서 빌드할 수 있습니다.

<a id="1-docker-compose-recommended-for-servers"></a>
## 1. Docker Compose (서버 권장)

저장소의 [`compose.yaml`](../../../compose.yaml)은 `/db` 데이터베이스 보기를 위해 분리된 `postgres:16-alpine` 서비스와 함께 Mew를 실행하며, 두 서비스 모두 기본적으로 호스트 루프백(`127.0.0.1`)에 바인딩됩니다.

`compose.yaml`을 다운로드하거나 저장소 체크아웃에 있는 파일을 사용합니다.

```bash
curl -fsSLO https://raw.githubusercontent.com/s-saens/mew/main/compose.yaml
mkdir -p ./workspace
docker compose up -d
```

컨테이너 로그에서 최초 관리자 설정 링크를 확인합니다.

```bash
docker compose logs mew
```

새 `/data` 볼륨에서는 60분 동안 유효한 일회용 비공개 설정 링크가 출력됩니다.

```text
[mew] First-time administrator setup required.
[mew] Open this private setup link in your browser (valid for 60 minutes):
[mew]   http://127.0.0.1:5000#setup=<token>
```

브라우저에서 해당 URL을 열어 설치 소유자 계정을 생성합니다. 소유자 계정이 생성되면 설정 토큰은 봉인되며, 이후 재시작부터는 일반 로그인 화면이 열립니다.

<a id="optional-compose-environment-variables"></a>
### 선택적 Compose 환경 변수

`compose.yaml` 옆에 `.env` 파일을 만들어 기본값을 조정할 수 있습니다.

| 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `MEW_IMAGE_TAG` | `latest` | OCI 이미지 태그 (`latest`, `0.2` 또는 `0.2.0`) |
| `MEW_WORKSPACE_PATH` | `./workspace` | `/workspace`에 마운트할 호스트 디렉터리 |
| `MEW_HOST_BIND` | `127.0.0.1` | 포트를 게시할 호스트 인터페이스 |
| `MEW_PORT` | `5000` | 컨테이너 포트 `5000`에 매핑할 호스트 포트 |
| `MEW_UID` / `MEW_GID` | `1000` / `1000` | 호스트 워크스페이스 소유권과 맞출 컨테이너 프로세스 UID/GID |
| `MEW_PG_PASSWORD` | `mew_dev_password` | 공용 호스트에 배포하기 전에 변경 |
| `MEW_DB_PORT` | `55432` | Postgres용 루프백 호스트 포트 (`127.0.0.1:55432`) |
| `MEW_PUBLIC_URL` | *(비어 있음)* | 최초 소유자 설정 링크에 출력되는 기본 URL (예: `https://mew.example.com`) |
| `MEW_GIT_NAME` / `MEW_GIT_EMAIL` | `mew` / `mew@localhost` | 컨테이너 내부 기본 Git 커밋 작성자 |

<a id="2-standalone-docker-run-without-postgresql"></a>
## 2. 단독 `docker run` (PostgreSQL 제외)

PostgreSQL은 선택 사항입니다. 단독 `docker run`은 데이터베이스 컨테이너 없이 Mew를 시작합니다. 문서 편집, Git, 터미널, AI 에이전트는 정상 동작하며, `/db` 기능은 `DATABASE_URL`을 설정할 때까지 안전하게 비활성화됩니다.

```bash
docker run -d \
  --name mew \
  --restart unless-stopped \
  -p 127.0.0.1:5000:5000 \
  -v mew_data:/data \
  -v "$PWD:/workspace" \
  ghcr.io/s-saens/mew:latest
```

새 `/data` 볼륨에서 최초 소유자 설정 링크를 확인합니다.

```bash
docker logs mew
```

<a id="3-rootless-podman"></a>
## 3. 루트리스 Podman

이미지는 루트리스 Podman과 `podman compose`에서도 동작합니다. 호스트 폴더를 `/workspace`에 바인드 마운트할 때는 Mew 내부에서 생성한 파일이 호스트 사용자와 일치하도록 `--userns=keep-id`를 사용합니다.

```bash
podman run -d \
  --name mew \
  --userns=keep-id \
  -p 127.0.0.1:5000:5000 \
  -v mew_data:/data:Z \
  -v "$PWD:/workspace:Z" \
  ghcr.io/s-saens/mew:latest
```

SELinux enforcing이 활성화되지 않은 호스트에서는 `:Z` 접미사를 생략합니다.

<a id="4-storage-layout-and-permissions"></a>
## 4. 저장소 구조 및 권한

변경 가능한 모든 상태는 두 컨테이너 볼륨에 저장됩니다.

- **`/data`** (`MEW_DATA_DIR`): 소유자 계정, 로그인 세션, 게스트 경로 규칙, Mewlink 기기 등록, 컨테이너 `HOME`(`/data/home`), XDG config/state/cache, 사용자가 설치한 독립 실행형 에이전트 CLI를 저장합니다. **주요 업그레이드 전에 `/data`를 백업합니다.**
- **`/workspace`** (`MEW_WORKSPACE`): 프로젝트 디렉터리와 파일을 저장합니다. Mew와 터미널에 노출하려는 디렉터리만 마운트합니다.

이름 있는 볼륨 대신 호스트 디렉터리를 `/data`에 바인드 마운트하는 경우 컨테이너 UID(기본값 `1000:1000`)가 쓸 수 있도록 권한을 설정합니다.

```bash
mkdir -p ./data ./workspace
chown -R 1000:1000 ./data
```

또는 `--user "$(id -u):$(id -g)"`(Compose에서는 `MEW_UID` / `MEW_GID`)를 전달해 컨테이너가 호스트 UID/GID로 실행되도록 설정합니다.

<a id="5-updating-mew-in-a-container"></a>
## 5. 컨테이너에서 Mew 업데이트

컨테이너는 불변 OCI 이미지 업데이트(`MEW_INSTALL_CHANNEL=container`) 방식을 따릅니다. 앱 내부의 **메뉴 → 업데이트**에서 최신 통합 `v<version>` GitHub 릴리스를 확인하며, `!` 팝오버에 업데이트 가능 여부와 이미지 pull 안내를 표시합니다. `/data` 아래에 설치된 에이전트 CLI는 이미지 재생성 이후에도 유지되며 개별적으로 업데이트할 수 있습니다.

Docker Compose 사용 시:

```bash
docker compose pull
docker compose up -d
```

단독 Docker 사용 시:

```bash
docker pull ghcr.io/s-saens/mew:latest
docker rm -f mew
# Re-run your `docker run` command with the same `mew_data` and `/workspace` volumes
```

<a id="6-account-management-and-recovery"></a>
## 6. 계정 관리 및 복구

실행 중인 컨테이너 안에서 호스트 계정 CLI를 실행합니다.

```bash
# List the current installation owner
docker exec mew node /app/server/usersCli.js list

# Reset the owner password (prints a temporary password)
docker exec mew node /app/server/usersCli.js reset owner@example.com

# Recover a missing owner account
docker exec mew node /app/server/usersCli.js recover-owner
```

<a id="7-security-and-remote-access"></a>
## 7. 보안 및 원격 접속

- 컨테이너 내부에서는 Docker/Podman 포트 포워딩이 도달할 수 있도록 Mew가 `0.0.0.0:5000`(`MEW_BIND=0.0.0.0`)에서 수신하지만, `compose.yaml`과 `docker run` 예제는 호스트의 `127.0.0.1:5000`에만 바인딩합니다.
- 공용 인터넷 인터페이스의 `0.0.0.0`으로 포트 `5000`을 직접 게시하지 않습니다. **Mewlink**(**메뉴 → Mewlink**), **Tailscale Serve**, **Cloudflare Tunnel**, 또는 루트 경로 `/`에서 `Host`, `X-Forwarded-Proto: https`, WebSocket 업그레이드를 전달하는 HTTPS 리버스 프록시를 통해 Mew를 노출합니다.
- 리버스 프록시와 백업 요구 사항은 [보안 운영 지침](../operations/security.md)과 [배포 운영 런북](../operations/deployment.md)을 참고합니다.

<a id="8-building-the-image-locally-from-source"></a>
## 8. 소스에서 로컬 이미지 빌드

GHCR 릴리스를 기다리지 않고 로컬 저장소 체크아웃에서 직접 이미지를 빌드하려면 다음 명령을 실행합니다.

```bash
docker build -t ghcr.io/s-saens/mew:local .
MEW_IMAGE_TAG=local docker compose up -d
```
