---
title: "새 탭에서 프로젝트 앱 열기"
description: "직접 접속, 단일 포트 터널, Mewlink 환경에서 명령이 출력한 앱과 빌드 결과를 새 탭으로 여는 방법과 localhost OAuth 콜백 동작을 안내합니다."
created: "2026-09-04"
updated: "2026-12-01"
---

<a id="open-host-localhost-apps"></a>
<a id="find-running-localhost-apps"></a>
<a id="browse-with-host-chrome"></a>
<a id="open-a-running-project"></a>

## 실행 중인 프로젝트 열기

프로젝트의 **▶ 명령어 버튼**을 엽니다. **찾은 서버**에서 실행 중인 명령이 출력한 주소를 선택합니다. 예를 들어 명령이 `http://localhost:5173`을 출력하면 앱이 현재 기기의 새 브라우저 탭에서 열립니다. **빌드**, **배포**, **결과·출시**에 설정된 결과를 열거나 터미널에 표시된 로컬 앱 링크를 클릭해도 됩니다. [명령어 버튼과 결과](commands.md).

직접 접속했든, Mew 포트로 연결된 터널을 쓰든, Mewlink로 접속했든 여는 방법은 같습니다. Mew가 호스트에서 실행 중인 앱으로 요청을 전달합니다. 탭을 사용하는 동안에는 개발 서버를 계속 실행해 두어야 합니다. 미리보기가 만료되면 워크스페이스에서 다시 여세요. 외부 결과 링크는 해당 웹사이트에서 바로 열립니다.

<a id="login-screen"></a>

## 로그인 화면

에이전트, GitHub, MCP 로그인은 브라우저에서 각 제공자의 승인 페이지를 사용합니다. Mew에 안내되는 절차를 따르세요. 일부 제공자는 기기 코드 입력, 인증 코드 반환, 또는 콜백 주소 붙여넣기를 요구합니다. 자체 OAuth 콜백을 `localhost`로 보내는 프로젝트라면 화면을 보고 있는 브라우저가 도달할 수 있는 콜백 주소가 필요합니다. 프로젝트 미리보기를 연다고 해서 현재 기기의 `localhost`가 Mew 호스트로 옮겨지지는 않습니다. [에이전트 로그인 방식](../configuration/agent-runtimes.md#model-and-permission-defaults-and-runtime-selection).
