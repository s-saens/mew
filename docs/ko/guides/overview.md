---
title: "Mew 화면 둘러보기"
description: "기본 데스크톱 워크스페이스, 개별 에이전트가 열린 8개 프로젝트 보드, 문서·코드 분할 화면, Git 검토, 모바일 문서·대화 화면까지 Mew의 인터페이스를 영어 예시 화면과 함께 소개합니다."
created: "2026-10-14"
updated: "2026-12-28"
상위파일: "MOC.md"
---

# Mew 화면 둘러보기

Mew는 파일, 문서, 코드, AI 에이전트, Git을 하나의 브라우저 워크스페이스로 모읍니다. 단일 프로젝트로 시작하거나, 데스크톱에 여러 프로젝트를 나란히 펼쳐 두고, 휴대폰에서 작업을 이어 갈 수 있습니다. 아래 화면들은 영어 예시 데이터로 구성된 가상의 프로젝트를 보여 줍니다.

[Mew 설치하기](getting-started.md) · [첫 프로젝트 열기](first-steps.md) · [사용자 가이드](MOC.md)

<a id="start-with-one-project"></a>

## 단일 프로젝트로 시작하기

![Aurora 테마의 데스크톱 워크스페이스: Atlas Web 프로젝트 파일 목록, 렌더링된 출시 계획 문서, AI 에이전트 대화](../../assets/screenshots/desktop.png)

기본 데스크톱 레이아웃은 프로젝트 탐색기, 편집기, 도구를 한눈에 닿는 자리에 배치합니다. 왼쪽에서 파일을 선택하고 가운데에서 작업하며, 독에서 에이전트나 다른 도구를 열어 씁니다. 위 화면에서는 Atlas Web의 프로젝트 노트와 에이전트 대화가 나란히 열려 있습니다.

Markdown 문서는 **Hotview**로 열리며, 제목·체크리스트·표·코드 블록을 렌더링된 상태 그대로 편집할 수 있습니다. 원본 소스를 수정하려면 **Plain**으로 전환하세요. 파일은 자동으로 저장되며, Git 커밋 기록은 별도 동작으로 분리되어 있습니다. [문서 편집](editor.md) · [프로젝트와 파일](projects.md).

<a id="follow-multiple-projects-at-once"></a>

## 여러 프로젝트를 한눈에 다루기

![멀티프로젝트모드에서 독립된 에이전트 패널을 띄운 8개 프로젝트: Atlas Web, Orbit API, Studio UI, Beacon Docs, Pulse Analytics, Horizon Mobile, Nimbus Infra, Meadow Notes](../../assets/screenshots/multi-project.png)

여러 프로젝트를 동시에 살펴야 할 때는 **레이아웃 → 멀티프로젝트모드**를 사용합니다. 위 보드에는 웹 앱, API, 디자인 시스템, 문서 사이트, 분석 서비스, 모바일 앱, 인프라, 개인 노트까지 8개 프로젝트가 각자의 에이전트 대화와 함께 표시되어 있습니다.

각 프로젝트 패널은 독립된 독과 도구를 가집니다. **프로젝트 패널 추가**로 패널을 늘리고, 점 6개 핸들을 끌어 위치를 옮기며, 경계선을 드래그해 크기를 조절할 수 있습니다. 한 가지 작업에 더 넓은 화면이 필요할 때는 단일 프로젝트 모드로 돌아가세요. [데스크톱 워크스페이스 모드](projects.md#desktop-workspace-modes) · [에이전트 대화](terminal-agents.md).

<a id="multi-agent-orchestration"></a>

## 멀티 에이전트 오케스트레이션

![세 프로젝트의 에이전트 세션 11개 중 Orbit API의 인덱스 마이그레이션이 승인을 기다리는 모습](../../assets/screenshots/orchestration.png)

**에이전트** 패널에서 프로젝트별 **+** 버튼을 눌러 작업마다 세션을 만드세요. 예시에서는 한 에이전트가 모바일 화면을 테스트하는 동안 다른 에이전트가 문서 링크를 확인합니다. **Index migration** 세션을 열면 스테이징 데이터베이스를 변경하기 전에 승인 요청을 검토할 수 있습니다.

<a id="keep-documents-beside-code"></a>

## 문서와 코드를 나란히 두고 작업하기

![파일 탐색기와 Aurora 테마가 적용된 Mew에서 Atlas Web의 프로젝트 문서와 TypeScript 소스 코드를 나란히 연 분할 화면](../../assets/screenshots/split.png)

문서 탭을 편집기 창 가장자리로 끌면 화면이 분할됩니다. 요구 사항, 체크리스트, 설명 문서를 해당 코드 바로 옆에 띄워 두고 작업에 맞게 창 너비를 조절하세요. 문서와 소스 파일은 같은 프로젝트 폴더를 공유합니다. [편집기 창, 문서 탭, 분할 보기](editor.md#editor-panes-document-tabs--split-view).

<a id="review-changes-before-committing"></a>

## 커밋 전에 변경 사항 검토하기

![Atlas Web 문서 옆에 변경된 파일 4개를 표시한 Mew의 Git 패널](../../assets/screenshots/git.png)

독에서 **Git**을 열어 변경된 파일과 커밋 이력을 확인합니다. 변경 파일을 선택해 diff를 열고, 에이전트가 수정한 내용을 점검한 뒤 커밋에 포함할 파일만 골라 선택할 수 있습니다. 이전 커밋을 살펴보려면 **커밋 이력**으로 전환하세요. [Git 검토와 선택 커밋](projects.md#git-operations-panel).

<a id="continue-from-your-phone"></a>

## 휴대폰에서 작업 이어 가기

<br/>

<img src="../../assets/screenshots/mobile.png" alt="하단 독이 표시된 Mew 모바일 레이아웃의 Atlas Web 출시 계획 문서" width="360">

<br/>

<img src="../../assets/screenshots/mobile-agent.png" alt="영어 예시 응답과 메시지 입력창이 표시된 Mew 모바일 레이아웃의 Atlas Web 에이전트 대화" width="360">

<br/>

좁은 화면에서도 같은 파일을 읽고 편집할 수 있습니다. 한 패널이 화면을 가득 채우며, 하단 독으로 편집기·파일·에이전트·기타 도구를 전환합니다.

**에이전트**로 전환하면 휴대폰에서도 대화를 확인하고 후속 지시를 보낼 수 있습니다. 다른 기기에서 호스트에 접속하려면 **메뉴 → Mewlink → 기기 등록**으로 기기를 등록한 뒤 생성된 기기 주소를 여세요. 호스트는 깨어 있고 온라인 상태에서 Mew를 실행 중이어야 합니다. [원격 접속](getting-started.md#remote-access) · [모바일 조작](editor.md#mobile-and-fullscreen).

<a id="make-the-workspace-yours"></a>

## 내 방식대로 워크스페이스 꾸미기

런타임을 설치하고 인증한 뒤 **에이전트**에서 런타임을 선택해 대화를 시작할 수 있습니다. 기본 포함된 문서 스킬과 커밋 스킬은 **Skills 관리 → Mew**에서 확인하세요. [런타임 설정](../configuration/agent-runtimes.md) · [스킬과 MCP](../configuration/agent-harness.md) · [에이전트 지침](project-setup.md).

위 화면들은 기본 테마인 **Aurora**에 **Mewpet**을 끈 상태로 촬영했습니다. 글꼴, 테마, Dock 설정을 바꾸거나 Mewpet을 켜려면 **설정**을 여세요. [화면 설정](../configuration/appearance.md) · [Mewpet](../../../.mew/docs/features/appearance-accounts-operations/mewpet-assistant-conversations-and-controls.md).

<a id="explore-other-workflows"></a>

## 다른 워크플로 살펴보기

| 작업 | 가이드 |
| --- | --- |
| 문서 공동 편집, 댓글 작성, 게스트 공유 | [협업과 공유](collaboration.md) |
| PDF 읽기 및 주석 달기 | [PDF 주석](editor.md#reading-and-annotating-pdfs) |
| 실행 중인 프로젝트를 새 탭에서 열기 | [프로젝트 앱 탭](browser.md) |
| 문서에 데이터베이스 테이블 추가하기 | [Postgres 테이블](database.md)(별도 데이터베이스 연결 필요) |
| 프로젝트 명령 실행 및 반복 작업 예약하기 | [명령어와 예약 작업](commands.md) |

<a id="get-started"></a>

## 시작하기

1. [사용 중인 운영체제에 맞게 Mew를 설치](getting-started.md)하고, 새 설치라면 관리자 계정을 생성합니다.
2. [첫 프로젝트와 문서를 엽니다](first-steps.md).
3. 일상적인 기능 조작은 [사용자 가이드](MOC.md)에서, 내부 구현 상세는 [프로젝트 지식](../../../.mew/docs/AGENT.md)에서 확인할 수 있습니다.

<a id="capture-details"></a>

## 캡처 세부 정보

**2026-12-28**에 격리된 브라우저 컨텍스트의 Playwright Chromium으로 캡처했습니다. Mew 데모는 메모리 내 예시 프로젝트, 파일, Git 이력, 에이전트 응답, 세션 데이터를 사용해 오프라인으로 실행되었습니다. 화면에 보이는 모든 예시 콘텐츠는 영어입니다. 대화 내용은 인터페이스를 설명하기 위한 예시이며, 실제 모델 요청이나 운영체제 명령은 실행되지 않았습니다. 개인 계정, 파일, 대화, 비밀 정보는 전혀 포함되어 있지 않습니다.

| 화면 | 브라우저 뷰포트 | 기기 배율(Device scale factor) |
| --- | --- | --- |
| 기본 데스크톱, 분할 편집기, Git | 1728 × 1080 | 1.5 |
| 8개 프로젝트 보드 | 2560 × 1440 | 1.5 |
| 멀티 에이전트 오케스트레이션 | 1440 × 680 | 2 |
| 모바일 문서 및 에이전트 | 430 × 932 | 2 |

모바일 캡처는 실제 휴대폰이 아닌 브라우저 에뮬레이션으로 촬영했습니다. 이 이미지들은 예시 레이아웃을 보여 주기 위한 것이며, 특정 제공자 실행, 원격 연결성, 실기기 호환성을 보장하지 않습니다. 실제 화면 배치는 화면 크기, 설정, 버전에 따라 달라질 수 있습니다.
