---
title: "운영 및 복구"
created: "2026-09-11"
updated: "2026-10-29"
description: "공유 전 보안 요구 사항, 서버 배포 점검, 설치 위치와 접근 경계, 에이전트 메모리 복구 문서로 연결합니다. 대체된 DOM 브라우저 실험은 과거 검증 기록으로 구분합니다."
상위파일: "../README.md"
---
# 운영 및 복구

실제 운영에서 반복적으로 사용하는 체크리스트와 복구 안내입니다.

| 필요한 작업 | 문서 |
| --- | --- |
| 공개 배포, 업데이트, 적용 전후 점검 | [배포 운영 런북](deployment.md) |
| 계정 공유, 역할, 게스트, 기기 권한 해제, 데이터 보관 확인 | [보안 운영 지침](security.md) |
| 설치 위치, 포트, OS 실행 경계 확인 | [접근 모델](access-model.md) |
| 에이전트 메모리 제한 설정, 문제 진단 및 작업 재개 | [메모리 보호 및 복구](agent-memory.md) |
| Windows 연결 문제 및 WSLg 충돌 진단 | [사용자 문제 해결](../guides/troubleshooting.md) |

제품의 역할과 권한 기준은 [보안](security.md), 설정값은 [환경 설정](../configuration/environment.md), 설치 절차는 [배포](../deployment/_deployment.md)가 담당합니다.

<a id="historical-verification-evidence"></a>
## 과거 검증 기록

[DOM 브라우저 Google OAuth 실험](../../../.mew/docs/history/browser-dom-oauth.md)은 2026-09-11 기준의 실행 방법과 검증 조건을 기록합니다. 현재 로그인은 [로그인 가상 데스크톱](../../../.mew/docs/development/login-desktop.md)을 따릅니다.
