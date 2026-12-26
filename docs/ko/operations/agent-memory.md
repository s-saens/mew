---
title: "에이전트 메모리 보호"
created: 2026-09-21
updated: "2026-12-26"
description: "Linux systemd와 cgroup v2 환경에서 동적 가용 메모리의 90%를 에이전트 합산 상한으로 설치하는 방법, 작업 일시 중지와 재개, 문제 진단 및 복구, WSL 지원 경계를 설명합니다. 필수 에이전트 빌드 검증과 사용자 소유 서버 수명 주기 작업도 포함합니다."
상위파일: "MOC.md"
---

결정 기록: [ADR 0205](../../../.mew/docs/history/decisions/0205-mew-dynamic-agent-memory.md), [ADR 0164](../../../.mew/docs/history/decisions/0164-mew-agent-memory-protection.md). 실행 계약: [에이전트 세션](../../../.mew/docs/development/agent-sessions.md).

<a id="installing-os-limits"></a>
## OS 제한 설치

Linux cgroup v2, systemd 254 이상, 현재 사용자의 systemd 관리자가 필요합니다. root 권한은 필요하지 않습니다. mew를 실행하는 OS 사용자로 저장소 루트에서 실행합니다.

```sh
sh native/agent-memory/install.sh
```

`~/.config/systemd/user/mew-agents.slice`(`XDG_CONFIG_HOME` 준수)를 설치하고 활성화합니다. 기존 파일은 덮어쓰지 않습니다. 현재 실행 중인 mew나 에이전트를 재시작하거나 그룹 간에 이동하지 않습니다. 새 코드로 시작한 ACP 어댑터와 에이전트 패널 CLI 셸만 `systemd-run --user --scope`에 진입합니다. 모든 탭과 하위 빌드·검사가 동일한 합산 예산을 공유하며, mew 서버와 독립 슈퍼바이저는 바깥에 남습니다.

| 설정 | 기본 설치값 | 역할 |
| --- | --- | --- |
| `MemoryHigh` | infinity | 초기화까지 멈출 수 있는 별도의 스로틀링 제한을 제거 |
| `MemoryMax` | 초기에는 호스트 RAM의 90%, 이후 동적 예산의 90% | 다른 앱 부하와 WSL 전체 메모리에 따라 갱신되는 최종 OS 상한 |
| `MemorySwapMax` | 호스트 RAM의 25% | 에이전트 합산 스왑 상한 |

각 작업 scope는 선택한 작업의 자식 프로세스 중 일부만 종료되고 나머지가 남는 상황을 막기 위해 `OOMPolicy=kill`을 사용합니다. 정상 종료와 CLI 취소 시에도 해당 scope의 하위 프로세스를 함께 정리합니다. 공유 slice 전체에는 종료 시그널을 보내지 않습니다. systemd 세부 사항은 [리소스 제어](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html)와 [scope OOM 정책](https://www.freedesktop.org/software/systemd/man/latest/systemd.scope.html)을 참고합니다.

`MEW_AGENT_MEMORY_SCOPE`는 `auto`(기본값), `required`, `off`를 지원합니다. `auto`는 유한한 상한이 설정된 활성 slice가 있을 때 적용하며, 없으면 슈퍼바이저 로그에 경고를 기록하고 가용 Linux 메모리 모니터링을 계속합니다. `required`는 OS 제한을 준비할 수 없으면 실행을 거부합니다. `off`는 OS scope만 비활성화하고 가용 메모리 모니터링은 유지합니다. 설정된 scope에서 실행에 실패해도 제한 없이 재시도하지 않습니다.

슈퍼바이저는 시작 전과 기존 2초 모니터링 주기마다 `/proc/meminfo`의 `MemTotal`과 `MemAvailable`, 그리고 slice 사용량을 다시 읽습니다. 회수 불가능한 에이전트 사용량은 `max(0, memory.current - inactive_file)`이며, 동적 풀은 `min(MemTotal, MemAvailable + 에이전트 회수 불가능 사용량)`입니다. 이미 사용 중인 메모리를 더함으로써 에이전트 자체 할당량이 이중으로 차감되지 않도록 합니다. 이 풀의 90%를 `MemoryMax`로 적용합니다. 목표 상한과 실제 상한의 차이가 64 MiB 이상일 때 OS 설정을 반영하며, `MemoryHigh=infinity`도 함께 복원합니다. 여러 슈퍼바이저는 불필요한 중복 설정을 줄이기 위해 실제 cgroup 값을 읽어 확인합니다.

상한은 현재 `memory.current`보다 낮게 설정하지 않습니다. 외부 앱 부하나 전체 메모리 감소로 사용량이 예산을 초과하면 아래의 취소 및 일시 중지 경로가 먼저 사용량을 줄인 뒤 상한을 적용합니다. 그동안 기존 상한이 일시적으로 유지될 수 있습니다. 설정 실패 시에는 가용 메모리 확인 실패로 간주해 작업을 일시 중지하며, 제한 없이 실행해 한도를 우회하지 않습니다.

기존 설치 파일은 보존됩니다. 설치 스크립트를 다시 실행하면 현재 부하를 기준으로 런타임 상한을 갱신합니다. 신규 설치의 초기 90% 값도 첫 측정 시점에 동적 값으로 바뀝니다. systemd 재시작 후에는 새 슈퍼바이저의 첫 측정 시점이나 설치 스크립트 재실행을 통해 런타임 설정이 다시 적용됩니다.

<a id="pausing-and-resuming-tasks"></a>
## 작업 일시 중지 및 재개

슈퍼바이저는 2초마다, 그리고 작업을 시작하거나 대기열에서 꺼내기 직전에 메모리를 확인합니다. `MemFree`에만 의존하지 않고 Linux `MemAvailable`을 사용합니다. 공유 slice에서는 위 동적 풀에서 회수 불가능한 사용량을 빼서 여유 메모리를 계산합니다. 소프트웨어 보호는 풀 여유 메모리가 10%일 때 작동하고 OS 상한 역시 풀의 90%이므로, 예산에서 10%가 이중으로 빠지지 않습니다.

- 호스트 또는 공유 slice의 여유 메모리가 **10% 이하**(최소 여유: 512 MiB)이면 작업 시작을 거부합니다. 진행 중인 AI 턴에는 ACP 취소 요청을 보내고, CLI 작업은 기존 중단 경로를 사용합니다.
- 메모리 부족 오류가 표시되며, 날짜, 런타임, 가용 메모리, 임계값이 슈퍼바이저 로그에 기록됩니다. 오류 트랜스크립트도 즉시 저장됩니다. 대기 중인 AI 작업, CLI 작업, `/clear`의 순서는 유지되며 메모리가 회복될 때까지 다음 작업은 실행되지 않습니다.
- 회복 후 여유 메모리가 **20% 초과**(최소 여유: 1 GiB)가 되면 2초 모니터링 주기 중에 작업이 자동으로 재개됩니다. 메모리가 작은 머신에서는 필요 여유량이 전체 메모리의 40%로 제한됩니다. 취소가 아직 진행 중일 때는 재개를 거부합니다.
- 예약 메시지와 자동화 기능 작업은 일시 중지된 대기열에 추가만 되며 대기열을 재개하지 않습니다. 백그라운드 일회성 실행은 일시 중지 상태에서 오류를 반환합니다. 자동 재개는 편집 잠금이나 인증·사용량 보류를 해제하지 않습니다.
- 중단된 AI 턴의 경우 기존 모델, effort, 권한을 유지한 채 같은 세션에서 이어가기 메시지가 먼저 실행됩니다. 이 메시지는 에이전트에게 이전 대화와 현재 파일 상태를 확인하고 이미 완료한 작업을 반복하지 않도록 안내합니다. CLI 명령은 자동으로 다시 실행되지 않으며, 다음 대기 작업부터 처리를 시작합니다. 사용자가 중지 버튼을 누르면 자동 이어가기가 제거되고 대기열은 유지됩니다([ADR 0192](../../../.mew/docs/history/decisions/0192-mew-agent-memory-auto-resume.md)).
- 캐시를 강제로 비우거나 다른 프로세스를 종료하지 않습니다. OS 회수나 사용자의 메모리 정리를 통해 여유 공간이 확보될 때까지 기다립니다.

SIGSTOP은 이미 사용 중인 메모리를 해제하지 않으므로 사용하지 않습니다. ACP가 취소를 무시하거나 2초 점검 사이에 사용량이 급증하면 OS 상한이 최후의 방어선이 됩니다. OS가 어댑터까지 종료해도 슈퍼바이저는 세션과 대기열을 유지합니다. 메모리가 회복되면 새 어댑터를 시작하고 대화를 다시 불러온 뒤, 중단된 AI 턴을 위에서 설명한 방식으로 이어서 진행합니다([ADR 0297](../../../.mew/docs/decisions/0297-resume-after-memory-kill.md)). 이어서 진행한 작업이 메모리 부족으로 다시 종료되면 자동으로 재시작하지 않습니다. 종료된 어댑터의 백그라운드 작업은 복구되지 않습니다. 대화를 다시 불러올 수 없는 런타임이거나 로그인 또는 세션 불러오기 중에 종료된 경우에는 기존처럼 오류를 저장하고 세션을 닫습니다. 정상적인 보호 일시 중지 중에는 대기 작업이 있는 슈퍼바이저가 비활성 상태로 종료되지 않습니다.

<a id="checks-and-logs"></a>
## 점검 및 로그

```sh
systemctl --user show mew-agents.slice -p ControlGroup -p MemoryHigh -p MemoryMax -p MemorySwapMax
systemctl --user list-units 'mew-agent-*.scope'
journalctl --user --since '1 hour ago' --grep='mew-agent|oom|Killed'
```

`ControlGroup` 앞에 `/sys/fs/cgroup`을 붙인 경로에서 `memory.current`, `memory.max`, `memory.events`를 확인합니다. `oom_kill`은 해당 그룹에서 발생한 누적 OOM 종료 횟수입니다. mew 오류는 `<MEW_DATA_DIR>/agent/<runtime>-<hash>.log`에서 `[mew:agent-memory]`로 찾습니다. `SIGKILL`/137만으로는 메모리 부족의 결정적 증거가 아니므로 저널과 함께 판단합니다.

새 코드는 새 슈퍼바이저부터 적용됩니다. 진행 중인 작업이 끝나면 기존 에이전트 탭을 닫고 새 탭을 열어 적용합니다. mew 서버에 이미 로드된 예약 및 기능 실행 코드는 사용자가 서버를 재시작한 뒤에 반영됩니다. mew 서버만 재시작하면 기존의 독립 슈퍼바이저는 계속 실행되므로, 그것만으로는 기존 에이전트에 새 보호 기능이 적용되지 않습니다. 에이전트는 [실행 규칙](../../../.mew/docs/development/getting-started.md)에 따라 구현 변경 후 필수 빌드를 실행해야 하며, 서버를 시작·중지·재시작해서는 안 됩니다.

<a id="wsl-and-scope"></a>
## WSL 및 적용 범위

WSL VM의 `memory`·`swap` 상한과 `autoMemoryReclaim`은 Windows 사용자의 `.wslconfig`가 관리합니다. 캐시 회수는 실행 중인 프로세스에 대한 메모리 상한을 대체하지 못합니다. 설정 변경 후에는 WSL을 재시작해야 합니다([Microsoft 설정 문서](https://learn.microsoft.com/en-us/windows/wsl/wsl-config)). 이 설치 과정은 `.wslconfig`를 수정하지 않습니다.

일반 터미널, 터미널 화면의 에이전트, 별도 서버, Docker, 브라우저, Windows 프로세스는 제한 그룹 바깥에 있습니다. 사용자 systemd를 통해 다른 서비스를 직접 실행하는 작업도 그룹을 벗어날 수 있습니다. 슈퍼바이저 자체의 트랜스크립트 메모리도 scope 상한에서 제외됩니다. 따라서 이 기능은 리소스 보호 수단이지 보안 샌드박스나 모든 WSL 종료를 막는 보장이 아닙니다. Linux OOM 기록 없이 WSL 전체가 종료되었다면 Windows 이벤트와 VM 오류도 함께 확인합니다.

이러한 OS 제한과 `/proc` 모니터링은 Linux 외 환경에서는 적용되지 않습니다.

<a id="verification"></a>
## 검증

```sh
node --test --test-concurrency=2 server/agent-memory.test.ts server/agent-clear.test.ts server/agentAcp.test.ts server/agentHost.test.ts server/agent-commands.test.ts
# slice 설치 환경에서만: 메모리를 제한한 별도 scope 안에서 OOM을 발생시키는 통합 검사
MEW_TEST_MEMORY_SCOPE=1 node --test server/agent-memory.test.ts
```

실제 호스트 메모리를 고갈시키지 않습니다. 합성 메모리 값을 사용해 AI·CLI 취소, 대기열 보존, 회복 임계값, 자동 이어가기, 사용자 중단, 자동화 예약 작업 일시 중지, 어댑터 강제 종료 후 이어가기를 검증합니다. OS 검사는 scope 소속 여부, 원본 인자 보존, 64 MiB 제한 내 OOM 종료, 256 MiB 제한 내 OOM 종료 후 이어가기를 확인합니다.
