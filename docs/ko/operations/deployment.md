---
title: "mew 배포 운영 런북"
created: 2026-09-04
updated: 2026-10-30
description: "Mew 운영자가 변경 적용 전후에 확인해야 할 네이티브 설치, OS 사용자, Mewlink/HTTPS 진입점, 백업, 권한, 워크스페이스 검색 제외 점검 항목과 Tailscale 프록시 대상 진단, macOS 장애 진단, 재시도 제한을 정의합니다."
---

[ADR 0111](../../../.mew/docs/history/decisions/0111-mew-native-deployment-and-supervisor.md)과 [ADR 0231](../../../.mew/docs/decisions/0231-unified-release-and-self-update-architecture.md)이 지원하는 네이티브 및 컨테이너 배포 경계를 정의합니다. 실제 설치, systemd, Compose 명령의 기준 문서는 코드와 같은 커밋에서 갱신되는 [네이티브 서버 배포](../deployment/native.md)와 [컨테이너 배포](../deployment/container.md)입니다. 이 문서는 Mew 운영자가 반복적으로 점검해야 하는 항목만 유지합니다. 소스 폴더를 옮길 때는 [저장소 위치 변경](project-location.md)을 따릅니다.

<a id="before-public-exposure"></a>
## 공개 노출 전 점검

- 지원하는 [네이티브](../deployment/native.md) 또는 [컨테이너](../deployment/container.md) 배포(`ghcr.io/s-saens/mew`와 분리된 Postgres를 사용하는 `compose.yaml`)인지 확인합니다. 네이티브 개발에서는 `npm run db:up`이 `compose.yaml`의 `postgres` 서비스만 시작합니다.
- mew는 비관리자 전용 OS 사용자(또는 컨테이너의 비루트 `mew` 사용자 / 명시적 호스트 UID:GID)로 실행합니다. `MEW_WORKSPACE`에는 해당 사용자가 접근해도 되는 프로젝트만 두고, 전체 홈 디렉터리나 운영 비밀 정보, 다른 서비스의 데이터는 포함하지 않습니다.
- 호스트 바인딩이 루프백인지 확인하고(네이티브는 `MEW_BIND=127.0.0.1`, 컨테이너는 `127.0.0.1:5000:5000` 호스트 포트 매핑), 외부 방화벽에서 mew 포트를 열지 않습니다. 공개 진입점으로는 Mewlink나 HTTPS 프록시·터널을 사용합니다. Mewlink는 [기기 등록 및 직접 연결](../../../.mew/docs/development/remote-access.md)의 검증 및 적용 범위를 따릅니다.
- 프록시가 원본 Host와 `X-Forwarded-Proto: https`를 전달하고 모든 WebSocket 업그레이드를 중계하는지 확인합니다. mew는 전용 호스트명의 `/` 경로에서만 제공합니다.
- 최초 소유자 계정의 임시 비밀번호는 안전한 채널로 전달하고, 첫 로그인 시 변경되었는지 확인합니다. 관리자 및 소유자 계정은 최소화하고, 단순 읽기 전용 공유에는 멤버 계정 대신 게스트 경로 규칙을 사용합니다.
- `config.env`, `MEW_DATA_DIR`, 워크스페이스, 그리고 `/db`를 사용하는 경우 Postgres까지 복구 가능한 백업이 준비되었는지 확인합니다.

<a id="before-and-after-applying-changes"></a>
## 변경 적용 전후 점검

- 현재 커밋, 상태, 백업 완료 시각을 기록하고 작업 트리가 깨끗한 상태에서만 fast-forward 업데이트를 진행합니다.
- 개인 `./mew start` 설치본에서는 헤더의 **Mew 업데이트**가 `origin/main` 대비 ahead/behind 상태를 확인하고 숨겨진 tmux 세션에서 동일한 CLI 업데이트를 실행합니다. 성공하면 새 서버가 응답한 뒤 페이지가 자동으로 새로고침됩니다. 브랜치 분기와 작업 트리 충돌은 `--ff-only` 실패로 남으며 자동 병합, stash, reset은 수행하지 않습니다.
- 새 의존성을 설치한 뒤 테스트와 빌드를 완료하고 슈퍼바이저를 한 번 재시작합니다. 프로세스 관리자는 하나만 사용합니다. systemd로 전환하기 전에 개인 `./mew` 백그라운드 프로세스를 먼저 중지합니다.
- 공개 도메인에서 로그인, 비밀번호 변경, 자동 저장, 협업 WebSocket을 확인합니다. 관리자/소유자 터미널 테스트는 제한된 테스트 계정으로만 진행합니다.
- [검색 정책](search-discovery.md)에 따라 호스트 HTML과 파일의 `noindex`, 그리고 텍스트 robots 응답을 확인합니다. 공개 제품 소개의 색인 여부는 해당 사이트에서 별도로 확인합니다.
- 장애가 발생하면 먼저 슈퍼바이저 로그를 확인합니다. 앱 클론을 정상 동작이 확인된 커밋으로 되돌리고 다시 빌드·재시작할 수 있지만, 워크스페이스나 `MEW_DATA_DIR`를 삭제하거나 초기화하는 방식으로 롤백하지 않습니다.

<a id="diagnosing-tailscale-access-failures"></a>
## Tailscale 접속 장애 진단

`tailscale serve status` 결과를 실제 Mew 리스너(Linux에서는 `ss -ltnp`) 및 [서버 설정](../configuration/environment.md)의 포트와 비교합니다. 루프백 서버가 정상 동작 중이더라도 Serve가 이전 포트로 전달하고 있으면 Tailscale을 통해 접속할 수 없습니다.

1. `http://127.0.0.1:5000/api/auth/me`에 요청합니다(`5000`은 실제 Mew 포트로 대체). 로그인 전에도 JSON이 반환되어야 합니다.
2. 로컬 응답은 정상이지만 HTTPS 프록시 대상이 잘못되어 있다면 `tailscale serve --bg --https=443 http://127.0.0.1:5000`으로 해당 리스너만 갱신합니다. 관련 없는 Serve 리스너는 유지하며 `tailscale serve reset`은 사용하지 않습니다.
3. 출력된 HTTPS 주소로 `/`와 `/api/auth/me`에 요청합니다. 이어서 다른 테일넷 기기에서 브라우저 로그인과 WebSocket을 확인합니다. 호스트 자체에서의 요청만으로는 다른 기기의 Tailscale 연결이나 접근 정책을 검증할 수 없습니다.

Mew는 루프백에 유지합니다. 비공개 `http://<tailscale-ip>:5000` 엔드포인트가 명시적으로 필요한 경우 `tailscale serve --bg --tcp=5000 tcp://127.0.0.1:5000`으로 테일넷 내부 TCP 포워딩을 추가할 수 있습니다. 보안 컨텍스트가 필요한 브라우저 기능을 위해서는 HTTPS 주소를 권장합니다. 프록시 수정은 Mew 재시작이 필요하지 않습니다. 설치 및 HTTPS 사전 요구 사항은 [Tailscale 설정 가이드](../guides/getting-started.md#2-tailscale)를 따릅니다.

<a id="diagnosing-macos-agent-and-terminal-failures"></a>
## macOS 에이전트 및 터미널 장애 진단

- 먼저 일반 터미널에서 동일한 CLI와 tmux가 실행되는지 비교합니다. 웹 터미널만 비어 있다면 서버 로그에서 `[mew:tmux]`와 `posix_spawnp failed`를 확인합니다. PTY 헬퍼 파일 권한 수정 및 확인 방법은 [실행 및 업데이트](../guides/getting-started.md#running-and-updating)를 따릅니다.
- ACP의 `Falling back from WebSockets to HTTPS`와 `Connection refused`를 조사할 때는 제공자 연결과 브라우저→mew 연결을 구분합니다. mew는 ACP 어댑터와 stdio로 통신하므로 이 메시지만으로 공개 프록시의 WebSocket 업그레이드 문제라고 단정하지 않습니다.
- mew를 시작한 환경과 CLI 설정 파일에 남아 있는 HTTP(S)/ALL_PROXY 설정을 로컬에서 확인합니다. Codex의 경우 `CODEX_HOME`(기본값: `~/.codex`) 아래 `.env`도 함께 확인합니다. 프록시 주소나 자격 증명은 문서나 공유 로그에 복사하지 않습니다. 필요한 프록시까지 무차별적으로 삭제하지 말고 실제 리스너와 설정을 대조해 확인합니다.

<a id="container-boundaries"></a>
## 컨테이너 경계

컨테이너 기반 앱 배포는 [ADR 0231](../../../.mew/docs/decisions/0231-unified-release-and-self-update-architecture.md)과 [컨테이너 배포](../deployment/container.md)를 따릅니다. `compose.yaml`에서 PostgreSQL을 분리 유지하고, Mew를 비루트 사용자로 실행하며, `/data`와 `/workspace`를 명시적으로 영속화하고, 호스트 포트는 Mewlink, Tailscale 또는 TLS 리버스 프록시 뒤의 `127.0.0.1`에 바인딩합니다. Mew 컨테이너 이미지 안에 PostgreSQL을 내장하거나 `/` 또는 관련 없는 호스트 비밀 정보를 `/workspace`에 마운트하지 않습니다.
