---
title: "배포"
created: "2026-09-11"
updated: "2026-10-29"
description: "셀프호스트 서버 운영자를 위한 소스 설치, HTTPS, 업데이트, 백업 및 복구 안내로 연결합니다. 프로젝트 배포와 중앙 서비스 운영 절차는 별도의 유지보수 문서에서 관리합니다."
상위파일: "../README.md"
---
# 배포

개인 컴퓨터에 처음 설치할 때는 [설치 가이드](../guides/getting-started.md)를 따릅니다. 이 문서는 셀프호스트 서버 운영자를 위한 설치, HTTPS, 업데이트, 복구 안내로 연결합니다.

- [컨테이너 배포 (Docker 및 Podman)](container.md): 멀티 아키텍처 `ghcr.io/s-saens/mew` 이미지, 분리된 Postgres를 포함한 Compose, 루트리스 Podman
- [네이티브 서버 설치](native.md): 전용 OS 사용자, HTTPS, systemd, 백업
- [배포 전후 점검](../operations/deployment.md)
- [접근, 보안 및 복구](../operations/MOC.md)

<a id="project-maintenance-procedures"></a>
## 프로젝트 유지보수 절차

Mew 프로젝트 배포 담당자를 위한 [CLI 릴리스](../../../.mew/docs/operations/cli-release.md)와 중앙 서비스 운영자를 위한 Mewlink 배포(비공개 `mew-link/docs/operations/remote-central.md`) 및 이메일 로그인 배포(비공개 `mew-link/docs/operations/email-login.md`)는 프로젝트 문서에서 관리합니다. 일반 호스트 설치와 중앙 서비스는 서로 다른 배포 대상이므로 각 문서의 실제 배포, 적용, 검증 상태를 확인합니다.
