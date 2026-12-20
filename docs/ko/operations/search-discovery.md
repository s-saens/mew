---
title: "공개 제품 소개와 워크스페이스 검색 정책"
description: "설치된 Mew 워크스페이스의 noindex 및 robots 응답과 직접 접속, 개발 환경, P2P 접속에서의 적용 범위를 설명합니다. 제품 사이트 가시성 계획과 시점별 평가는 별도 문서로 연결합니다."
created: 2026-10-23
updated: "2026-10-29"
---

# 공개 제품 소개와 워크스페이스 검색 정책

Mew 호스트는 문서, 코드, 에이전트를 위한 워크스페이스입니다. 검색 유입을 목적으로 하는 공개 제품 소개와 실제 설치된 워크스페이스를 구분합니다. 제품의 현재 공개 1차 출처는 [공식 저장소 README](https://github.com/s-saens/mew#readme)이며, Mewlink의 역할은 [프로젝트 소개](../../../README.ko.md#open-it-from-another-device)와 도메인 결정(비공개 `mew-link/docs/decisions/0005-mewlink-domain-and-private-dashboard.md`)을 따릅니다.

<a id="current-workspace-policy"></a>
## 현재 워크스페이스 정책

[색인 경계 결정](../../../.mew/docs/decisions/0057-workspace-search-indexing.md)에 따라 호스트의 직접 HTTP 응답과 Vite 개발 응답은 `X-Robots-Tag: noindex, nofollow`를 반환합니다. HTML 진입점에도 동일한 robots 메타데이터가 포함되며 제품을 설명하는 제목과 설명을 제공합니다. P2P 역시 같은 호스트 HTTP 처리를 사용하며 전달 헤더 목록에 `X-Robots-Tag`를 유지합니다. 설치된 HTML에 robots 메타데이터가 포함되려면 사용자가 새 UI를 빌드해 적용해야 합니다.

`GET /robots.txt`와 `HEAD /robots.txt`는 `text/plain`, 상태 코드 200, `Cache-Control: no-cache`로 응답하며 내용은 다음과 같습니다.

```text
User-agent: *
Allow: /
```

크롤러가 페이지의 `noindex`를 읽을 수 있도록 크롤링 요청 자체는 허용합니다. `Disallow: /`와 `noindex`를 함께 사용하면 크롤러가 `noindex`를 확인하지 못할 수 있습니다. 이는 [Google의 색인 차단 가이드](https://developers.google.com/search/docs/crawling-indexing/block-indexing)를 따른 구성입니다. robots와 noindex는 크롤러가 따르는 검색 정책이며, 실제 접근 권한은 기존 [인증 및 파일 권한](security.md)이 강제합니다.

게스트에게 허용된 문서·파일과 알 수 없는 SPA 경로도 호스트 응답 정책을 따릅니다. 라우팅 호환성을 위해 SPA의 200 폴백은 유지되며, 브라우저 데모의 기존 `noindex`도 유지됩니다. 별도 중앙 서비스의 공개 소개, 대시보드, 기기 연결 페이지와 `app.mew.run`의 응답은 이 호스트 미들웨어의 범위 밖이므로 별도로 점검해야 합니다.

제품 소개 사이트의 가시성 계획은 [비즈니스 운영 문서](../../../.mew/docs/business/search-discovery.md)에서, 당시 기준 평가는 [조사 기록](../../../.mew/docs/research/search-discovery-baseline.md)에서 관리합니다.
