# 왜 Mew인가요?

[English](../why-mew.md) · **한국어** · [日本語](../ja/why-mew.md) · [简体中文](../zh-CN/why-mew.md)

지하철에서 버그를 떠올렸다고 가정해 보겠습니다. 휴대폰으로 집 컴퓨터의 Mew 워크스페이스를 열어 Markdown 체크리스트에 재현 조건을 적어 두고, 에이전트에게 실패하는 테스트를 작성해 달라고 요청합니다. 책상에 돌아왔을 때는 같은 대화를 이어서 열고 diff를 바로 검토할 수 있습니다.

이것이 바로 **My Easy Workspace**가 지향하는 방식입니다. 프로젝트는 사용자가 직접 관리하는 한 대의 기기에 두고, 연결할 수 있는 어떤 브라우저에서든 작업을 이어 갑니다.

<a id="your-notes-are-part-of-the-project"></a>

## 노트가 프로젝트의 일부가 됩니다

출시 체크리스트를 코드와 같은 Git 저장소에 둘 수 있습니다. Hotview에서는 렌더링된 Markdown을 바로 편집하고, 할 일을 체크하고, 노트 간 링크를 따라 이동하며 표를 수정할 수 있습니다. Plain으로 전환하면 원본 소스를 볼 수 있습니다. 두 보기 모두 같은 파일을 편집하므로 다른 편집기에서 열어도 그대로 작업할 수 있습니다.

손볼 단계가 있으면 그 옆에 `/ai`를 입력하고 스페이스바를 누릅니다. "이 명령을 설치 스크립트와 대조하고 예제를 수정해 줘"처럼 요청해 보세요. Mew는 현재 편집 내용을 저장한 뒤 파일 경로와 커서 위치를 에이전트에 전달합니다. Hotview에서는 주변 텍스트도 함께 넘겨줍니다. 쓰기 권한이 있으면 에이전트가 지금 열어 둔 파일을 직접 수정하며, 커밋하기 전에 diff를 검토할 수 있습니다.

[커서 위치에서 AI에게 요청하기](guides/editor.md#ask-at-the-cursor) · [Git에서 변경 사항 검토하기](guides/projects.md#git-operations-panel)

<a id="one-setup-serves-all-your-devices"></a>

## 한 번만 설정하면 모든 기기에서 씁니다

파일 트리, 편집기, 터미널, Git 도구, 에이전트 패널이 Mew에 모두 들어 있습니다. 호스트에서 에이전트 런타임을 한 번만 설정해 두면, 다른 기기에서는 브라우저로 워크스페이스만 열면 됩니다. 저장소를 다시 복제해 동기화하거나 편집기 플러그인을 새로 맞출 필요가 없습니다.

Android 휴대폰에서도 Termux를 통해 Mew를 **호스트**할 수 있습니다. 컴퓨터를 선호한다면 Linux, macOS, Windows, WSL 2를 사용할 수 있습니다. 원격으로 작업하려면 호스트가 깨어 있고 온라인 상태를 유지해야 합니다.

[Mewlink](../../README.ko.md#open-it-from-another-device)를 사용하면 도메인이나 포트 포워딩 없이 브라우저에서 호스트로 직접 연결할 수 있습니다. 호스트를 Mewlink에 등록한 뒤, 워크스페이스에는 해당 호스트의 로컬 Mew 계정으로 로그인합니다. 네트워크가 직접 연결을 차단한다면 Tailscale과 Cloudflare Tunnel을 포함한 [원격 접속 방법](guides/getting-started.md#remote-access)을 참고하세요.

<a id="closing-the-browser-leaves-the-agent-at-work"></a>

## 브라우저를 닫아도 에이전트는 계속 일합니다

에이전트 세션은 호스트에서 실행됩니다. 별도 서버에서 에이전트가 작업하는 동안 노트북을 덮어 두었다가, 나중에 휴대폰으로 진행 상황을 확인할 수 있습니다.

자리를 비운 사이 발생하는 두 가지 중단 상황도 Mew가 대응합니다.

- **사용량 한도.** 인식된 사용량 한도에 초기화 시각이 포함되어 있으면, Mew는 초기화 시각 1분 뒤에 남은 대기열보다 먼저 이어서 실행되도록 예약합니다. 초기화 시각이 없으면 대기열은 사용자의 확인을 기다립니다. [예약 규칙](../../.mew/docs/decisions/0265-scheduled-queue-slots-and-usage-limit-continuation.md)
- **메모리 부족.** 지원하는 호스트에서는 메모리 압박이 생기면 Mew가 대기열을 일시 중지합니다. 메모리가 회복되면 중단된 AI 작업을 가장 먼저 재개하며, 셸 명령은 사용자가 직접 다시 실행하도록 남겨 둡니다. [메모리 보호 및 OS 요구 사항](operations/agent-memory.md)

<a id="see-both-sides-of-a-change"></a>

## 변경의 양쪽을 한눈에 봅니다

API를 변경하면 클라이언트와 문서도 함께 수정해야 하는 경우가 많습니다. [멀티프로젝트모드](guides/projects.md#desktop-workspace-modes)에서는 세 저장소를 한 화면에 모두 띄워 둘 수 있습니다. 각 패널에 별도의 에이전트를 두거나, API diff 옆에 클라이언트 테스트와 마이그레이션 가이드를 나란히 열어 두고 작업하세요. 각 프로젝트는 고유한 작업 디렉터리와 대화를 유지합니다.

현재는 사용자가 직접 작업을 조율하며, 에이전트 간 자동 오케스트레이션은 추후 지원할 예정입니다.

<a id="how-the-editor-handles-long-documents"></a>

## 긴 문서를 편집기가 다루는 방식

Hotview는 Markdown 블록을 캐시하고 화면에 보이는 영역 주변의 상세 내용을 렌더링합니다. 덕분에 타이핑할 때마다 브라우저가 모든 문단을 처음부터 다시 그리지 않습니다.

[기록된 편집기 벤치마크](../../.mew/docs/research/hotview-pretext-performance.md)에서 5,000개 문단(1.13 MB)으로 만든 합성 Markdown 파일을 Hotview로 여는 데 약 1초가 걸렸습니다. 키 입력당 JavaScript 처리 시간은 Hotview에서 평균 38 ms, Plain에서 평균 6.2 ms였습니다. 이는 네트워크와 자동 저장을 모의 처리한 Linux Chromium 단일 실행 결과이며, 키 입력당 수치는 스크립트 실행 시간만 측정한 값입니다.

<a id="try-it-with-a-project-you-know"></a>

## 익숙한 프로젝트로 직접 써 보세요

[Mew를 설치](../../README.ko.md#get-started)하고 익숙한 저장소를 연 뒤, README의 한 문단을 실제 코드와 대조해 달라고 에이전트에게 요청해 보세요. 문서와 대화, 그 결과로 바뀐 변경 사항을 한 창에서 확인할 수 있습니다.

Mew는 [소스 공개(source-available)](../../README.ko.md#license) 소프트웨어입니다. 개인 사용과 사내 업무 사용은 허용되며, 재판매 및 유료 호스팅에는 별도의 상업용 라이선스가 필요합니다.
