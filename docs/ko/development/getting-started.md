---
title: "개발 환경 설정"
description: "기여자 사전 요구 사항, 관리형 브라우저 준비, 개발 명령, 검증 방법과 기여 조건 및 저장소 전용 에이전트 실행 규칙으로 연결합니다."
updated: "2026-12-08"
---

# 개발 환경 설정

[설치 가이드](../guides/getting-started.md)의 사전 요구 사항을 설치한 뒤 저장소 루트에서 아래 명령을 실행합니다.

```bash
npm ci
npm run browsers:install  # Prepare Chromium for UI tests
npm run dev     # Private development UI, port 4999
npx tsc -b      # Type checks without an application bundle
npm test        # Caps Node test concurrency at 3 (override with MEW_TEST_CONCURRENCY)
npm run lint
npm run check:docs
```

격리된 UI 테스트에는 Chromium이 필요합니다. 읽기 전용 준비 상태 확인은 `npm run browsers:check`를 사용합니다([브라우저 테스트 사전 요구 사항](../../../.mew/docs/development/browser-dependencies.md)).

서버는 `dist/`를 직접 제공합니다. 애플리케이션 빌드는 실행 중인 인스턴스가 제공하는 파일을 변경하므로 환경에 맞게 빌드와 서버 변경을 적용합니다.

변경 사항을 제출하기 전에 [기여 요구 사항](contributing.md)을 읽습니다. 구현 계약과 저장소 전용 에이전트 실행 규칙은 [프로젝트 개발 규칙](../../../.mew/docs/development/getting-started.md)에 있으며, 프로젝트 문서는 [에이전트 진입점](../../../.mew/docs/AGENT.md)에서 시작합니다.
