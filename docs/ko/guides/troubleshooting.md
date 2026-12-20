---
title: "문제 해결"
description: "로그인, 서버 접속, 편집, Git, 에이전트, DB 문제의 증상별 점검 지점을 안내하고, Windows WSL 멈춤과 반복적인 WSLg 충돌을 구분해 진단·우회·복구하는 방법을 설명합니다."
created: 2026-10-11
updated: "2026-10-15"
상위파일: "MOC.md"
---

증상이 나타난 기능부터 먼저 확인합니다. 서버를 재시작하기 전에 파일 저장 상태와 진행 중인 에이전트·터미널 작업을 확인하세요.

| 증상 | 먼저 확인할 사항 | 상세 가이드 |
| --- | --- | --- |
| 주소가 열리지 않거나 연결이 끊김 | 서버 컴퓨터 전원 상태, 로컬 주소도 열리지 않는지 여부, 서버 상태 및 로그 | [실행과 업데이트](getting-started.md#running-and-updating) |
| Mewlink에 로그인했는데 Mew에 접속되지 않음 | 기기 등록에 쓰는 Mewlink 계정과 접속하려는 Mew 서버의 로컬 계정을 구분해 입력했는지 확인 | [원격 접속](getting-started.md#remote-access) |
| 폴더, 버튼, 파일이 보이지 않거나 읽기 전용임 | 기능 권한, 파일 규칙, **설정 → Dock**의 표시 항목 설정 | [계정과 권한](../configuration/accounts.md#my-account-and-account-management) |
| Markdown 표시 오류 | 오류 안내에서 **소스 모드로 열기**를 눌러 현재 파일 내용 확인 | [기본 편집](editor.md#basic-editing) |
| 외부에서 수정한 파일이 이전 내용으로 되돌아감 | 같은 파일을 열어 둔 Mew 편집기가 오래된 내용을 저장했는지 확인하고, 편집기를 닫거나 **파일 되돌리기** 사용 | [실행 및 검증 규칙](../../../.mew/docs/development/getting-started.md) |
| Git 저장소가 없다고 표시됨 | 현재 프로젝트 폴더 자체가 Git 저장소인지 확인(상위 또는 하위 저장소는 자동으로 대신 열지 않음) | [Git 패널](projects.md#git-operations-panel) |
| 에이전트가 열리지 않거나 인증에 실패함 | 선택한 런타임의 설치·로그인·모델 설정과 패널 오류 메시지 확인 | [런타임 설정](../configuration/agent-runtimes.md) |
| 데이터베이스가 설정되지 않았다고 표시됨 | 서버의 `DATABASE_URL` 설정과 Postgres 실행 여부 확인 | [DB 설정](database.md#running-only-postgres-with-docker-compose-optional) |

<a id="when-wsl-freezes-or-disconnects"></a>

## WSL이 멈추거나 연결이 끊길 때

먼저 Windows 자체가 정상 동작하는지, WSL 터미널까지 응답하지 않는지, 아니면 Mew 연결만 끊긴 것인지 구분합니다. Mew를 실행하는 중에 발생했다는 이유만으로 Mew가 WSL을 종료했다고 단정하지 마세요. Mew 연결만 끊겼다면 [서버 상태와 로그](getting-started.md#running-and-updating)를 확인합니다. WSL 전체가 응답하지 않는다면 Windows WSL 및 VM 이벤트도 함께 확인해야 합니다.

<a id="repeated-wslg-crashes"></a>

### 반복적인 WSLg 충돌

WSLg는 Windows에 Linux GUI 앱을 표시하는 WSL 구성 요소로, Mew와는 별개입니다. `weston`과 `rdp-backend.so`에서 반복적으로 발생하는 충돌은 WSLg 오류이며 Mew와의 충돌을 뜻하지 않습니다. 이 로그만으로는 WSL 전체 멈춤의 원인을 단정할 수 없습니다. 브라우저로 사용하는 Mew 서버, 터미널, 에이전트의 정상 동작에는 WSLg가 필요하지 않습니다.

Ubuntu 같은 WSL 터미널에서 최근 GUI 충돌 기록과 메모리 부족(OOM) 종료 기록을 따로 확인합니다.

```bash
journalctl -k -b --no-pager --grep='weston|rdp-backend'
journalctl -k -b -1 --no-pager --grep='oom-kill|Out of memory|Killed process'
tail -n 40 /mnt/wslg/stderr.log
```

`weston`이 짧은 간격으로 `signal 11` 또는 `segfault`와 함께 반복 종료·재시작된다면 WSLg 문제를 의심할 수 있습니다. WSLg 1.0.73.2의 유사 증상은 [Microsoft WSL 이슈 #41552](https://github.com/microsoft/WSL/issues/41552)에 보고되어 있습니다. 메모리 부족 기록이 있다면 [에이전트 메모리 보호](../operations/agent-memory.md)도 함께 확인하세요. 이전 부팅의 저널이 보존되지 않거나 WSLg가 꺼져 있으면 이 로그가 없을 수 있습니다.

<a id="workaround-when-not-using-linux-gui-apps"></a>

### Linux GUI 앱을 쓰지 않을 때의 우회 설정

Linux GUI 앱이 필요 없다면 WSLg를 끄고 같은 장애가 다시 발생하는지 비교해 볼 수 있습니다. Windows 브라우저에서 Mew를 사용하는 데는 지장이 없지만, WSLg로 띄우던 Linux GUI 앱은 사용할 수 없게 됩니다. 이 설정은 **모든 WSL 2 배포판에 적용됩니다**.

1. Windows PowerShell에서 아래 명령으로 사용자 설정 파일을 엽니다.

   ```powershell
   notepad "$env:USERPROFILE\.wslconfig"
   ```

2. 기존 파일을 백업한 뒤 기존 `[wsl2]` 섹션에 `guiApplications=false`를 추가합니다. 같은 키가 이미 있다면 값만 바꿉니다. 메모리, 스왑, 네트워킹 등 다른 설정은 그대로 유지하고 `[wsl2]` 섹션을 중복 생성하지 마세요.

   ```ini
   [wsl2]
   guiApplications=false
   ```

3. 작업을 저장하고 실행 중인 에이전트, 터미널, Docker 등의 작업을 모두 정리한 뒤 **사용자가 직접** PowerShell에서 WSL을 종료합니다. 아래 명령은 실행 중인 모든 WSL 배포판을 종료합니다.

   ```powershell
   wsl --shutdown
   ```

4. Ubuntu 등 사용하던 배포판을 다시 열고 기존 방식으로 Mew를 시작합니다. 설정 파일만 저장해서는 현재 실행 중인 WSLg가 즉시 종료되지 않습니다.

재시작 뒤 같은 조건에서 장애가 재발하는지 확인합니다. 멈춤이 계속된다면 WSLg가 원인이라고 단정하지 말고, [Microsoft의 WSL 진단 절차](https://learn.microsoft.com/en-us/windows/wsl/troubleshooting-guide)에 따라 Windows 및 VM 로그를 수집하세요.

GUI 지원을 복원하려면 같은 키를 `guiApplications=true`로 바꾸거나 추가한 키를 삭제한 뒤 WSL을 다시 시작하면 됩니다. 설정의 의미, 적용 범위, 재시작 조건은 [Microsoft WSL 설정 문서](https://learn.microsoft.com/en-us/windows/wsl/wsl-config)를 따릅니다.
