---
title: "智能体内存保护"
created: 2026-09-21
updated: "2026-12-26"
description: "说明如何在 Linux systemd 与 cgroup v2 上为智能体配置动态可用内存 90% 的聚合上限、暂停与恢复任务、排查并恢复异常，以及 WSL 支持边界；同时包含智能体必选构建验证与由用户主导的服务器生命周期操作。"
상위파일: "MOC.md"
---

决策记录：[ADR 0205](../../../.mew/docs/history/decisions/0205-mew-dynamic-agent-memory.md)、[ADR 0164](../../../.mew/docs/history/decisions/0164-mew-agent-memory-protection.md)。执行契约：[智能体会话](../../../.mew/docs/development/agent-sessions.md)。

<a id="installing-os-limits"></a>

## 安装操作系统级限制

需要 Linux cgroup v2、systemd 254 及以上版本，以及当前用户的 systemd 管理器。无需 root 权限。请使用运行 Mew 的操作系统用户在仓库根目录执行：

```sh
sh native/agent-memory/install.sh
```

该脚本会安装并启用 `~/.config/systemd/user/mew-agents.slice`（遵循 `XDG_CONFIG_HOME`），不会覆盖已有文件，也不会重启当前运行中的 Mew 或智能体，或将其迁入新的控制组。只有由新代码启动的 ACP 适配器与智能体面板 CLI Shell 会进入 `systemd-run --user --scope`。所有标签页以及子级构建和检查任务共享同一聚合预算，而 Mew 服务器与独立监管进程则位于该限制组之外。

| 配置项 | 默认安装值 | 作用 |
| --- | --- | --- |
| `MemoryHigh` | infinity | 移除可能连初始化阶段都导致卡顿的独立限流阈值 |
| `MemoryMax` | 初始为宿主机内存的 90%，随后为动态预算的 90% | 随其他应用负载与 WSL 总内存动态更新的最终操作系统上限 |
| `MemorySwapMax` | 宿主机内存的 25% | 智能体聚合交换空间上限 |

每个任务 scope 均配置 `OOMPolicy=kill`，以防选中任务中仅有部分子进程被终止而其余子进程残留。正常终止与 CLI 取消操作同样会清理该 scope 下的所有后代进程，不会向整个共享 slice 发送终止信号。有关 systemd 的详细说明，请参阅[资源控制](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html)与 [scope OOM 策略](https://www.freedesktop.org/software/systemd/man/latest/systemd.scope.html)。

`MEW_AGENT_MEMORY_SCOPE` 支持 `auto`（默认）、`required` 与 `off`。`auto` 会在存在已启用且设有有限上限的 slice 时生效，否则在监管进程日志中记录警告并继续监控 Linux 可用内存；`required` 会在无法准备操作系统限制时拒绝启动任务；`off` 仅禁用操作系统 scope，同时保持可用内存监控开启。若在已配置的 scope 中执行失败，系统不会在无限制状态下重试。

在任务启动前以及既有的 2 秒监控周期内，监管进程会重新读取 `/proc/meminfo` 中的 `MemTotal`、`MemAvailable` 以及 slice 用量。智能体不可回收用量为 `max(0, memory.current - inactive_file)`，动态内存池为 `min(MemTotal, MemAvailable + 에이전트 회수 불가능 사용량)`。将已占用的内存加回计算，可避免把智能体自身的分配量重复扣除两次。动态内存池的 90% 将作为 `MemoryMax` 应用。当目标上限与实际生效上限相差至少 64 MiB 时才会写入操作系统设置，同时恢复 `MemoryHigh=infinity`。多个监管进程会读取实际 cgroup 数值，以减少不必要的重复设置。

上限不会被调低至当前 `memory.current` 以下。若外部应用负载上升或总内存减少导致用量超出预算，系统会先通过下文的取消与暂停路径降低用量，再应用新上限，原有上限可能暂时保持不变。若配置写入失败，任务会按可用内存检查失败处理并暂停，不会绕过限制以无约束方式运行。

已有安装文件会被保留。重新运行安装脚本会根据当前负载更新运行时上限；全新安装的初始 90% 值也会在首次测量时切换为动态值。systemd 重启后，运行时设置会在新监管进程首次测量时自动重新应用，也可通过重新运行安装脚本立即生效。

<a id="pausing-and-resuming-tasks"></a>

## 暂停与恢复任务

监管进程每 2 秒检查一次，并在启动任务或从队列取出任务前立即检查。检查依据 Linux `MemAvailable`，而非仅看 `MemFree`。对于共享 slice，系统通过从上述动态内存池中减去不可回收用量来计算可用余量。软件级保护在内存池可用余量降至 10% 时触发，操作系统上限同样为内存池的 90%，因此不会对预算重复扣除两次 10%。

- 当宿主机或共享 slice 的可用余量**低于或等于 10%**（最低余量：512 MiB）时，拒绝启动新任务；正在执行的 AI 轮次会收到 ACP 取消请求，CLI 任务则走既有中断路径。
- 界面会显示内存不足错误，同时在监管进程日志中记录日期、运行时、可用内存与阈值，并立即保存错误对话记录。排队中的 AI 任务、CLI 任务与 `/clear` 顺序保持不变，在内存恢复前不会执行下一个任务。
- 内存恢复后，当可用余量**高于 20%**（最低余量：1 GiB）时，任务会在 2 秒监控周期内自动恢复。在内存较小的机器上，所需余量上限为总内存的 40%。取消流程尚未完成时拒绝恢复。
- 定时消息与自动化功能任务仅追加到已暂停的队列中，不会触发恢复；后台一次性运行在暂停期间直接返回错误。自动恢复不会解除编辑锁，也不会解除认证或用量限制挂起状态。
- 对于被中断的 AI 轮次，系统会先在同一会话中以原有的模型、推理强度与权限发送续行消息，指示智能体检查先前对话与当前文件状态，避免重复已完成的工作。CLI 命令不会自动重跑，而是从队列中的下一项任务开始处理。点击用户的停止按钮会取消自动续行并保留队列（[ADR 0192](../../../.mew/docs/history/decisions/0192-mew-agent-memory-auto-resume.md)）。
- 系统不会强制清理缓存或终止其他进程，而是等待操作系统回收内存或用户主动释放内存以恢复余量。

系统不使用 `SIGSTOP`，因为暂停进程并不会释放其已占用的内存。若 ACP 忽略取消请求，或在两次 2 秒检查之间内存用量骤增，操作系统上限将作为最后一道防线。即使操作系统也终止了适配器进程，监管进程仍会保留会话及其任务队列。内存恢复后，它会启动新的适配器、重新加载对话，并按上述方式继续被中断的 AI 轮次（[ADR 0297](../../../.mew/docs/decisions/0297-resume-after-memory-kill.md)）。如果继续执行的任务再次因内存不足被终止，则不会自动重启。被终止的适配器所运行的后台任务会丢失。对于无法重新加载对话的运行时，或在登录、加载会话期间被终止的情况，系统仍会保存错误并关闭会话。正常处于保护性暂停期间，只要队列中仍有任务，监管进程就不会因空闲超时退出。

<a id="checks-and-logs"></a>

## 检查与日志

```sh
systemctl --user show mew-agents.slice -p ControlGroup -p MemoryHigh -p MemoryMax -p MemorySwapMax
systemctl --user list-units 'mew-agent-*.scope'
journalctl --user --since '1 hour ago' --grep='mew-agent|oom|Killed'
```

在 `ControlGroup` 路径前加上 `/sys/fs/cgroup`，即可查看该目录下的 `memory.current`、`memory.max` 与 `memory.events`。`oom_kill` 为该控制组内 OOM 终止的累计次数。Mew 侧错误记录在 `<MEW_DATA_DIR>/agent/<runtime>-<hash>.log` 中的 `[mew:agent-memory]` 条目下。仅凭 `SIGKILL`/137 不足以断定内存不足，请结合 systemd 日志（journal）共同判断。

新代码仅对新启动的监管进程生效。待当前任务完成后，请关闭既有智能体标签页并重新打开新标签页以应用变更。已加载进 Mew 服务器的定时任务与功能执行代码需在用户重启服务器后生效。仅重启 Mew 服务器会使既有独立监管进程继续运行，无法单独为已有智能体启用新保护机制。根据[执行规则](../../../.mew/docs/development/getting-started.md)，智能体在完成实现变更后必须执行必选构建，但不得自行启动、停止或重启服务器。

<a id="wsl-and-scope"></a>

## WSL 与作用范围

Windows 用户的 `.wslconfig` 负责管理 WSL 虚拟机的 `memory`、`swap` 上限以及 `autoMemoryReclaim`。缓存回收不能替代对运行中进程的内存上限控制。修改配置后需要重启 WSL（详见 [Microsoft 配置文档](https://learn.microsoft.com/en-us/windows/wsl/wsl-config)）。本安装脚本不会修改 `.wslconfig`。

普通终端、终端界面内运行的智能体，以及独立服务器、Docker、浏览器和 Windows 进程均不在限制组内。通过用户级 systemd 直接拉起其他服务的任务也可能脱离该控制组。监管进程自身的对话记录内存同样不计入 scope 上限。因此，该机制属于资源保护手段，而非安全沙箱，也不能保证杜绝所有 WSL 整体宕机。如果整个 WSL 在无 Linux OOM 记录的情况下意外关闭，请一并排查 Windows 事件日志与虚拟机错误。

上述操作系统级限制与 `/proc` 监控仅适用于 Linux，不适用于其他操作系统。

<a id="verification"></a>

## 验证

```sh
node --test --test-concurrency=2 server/agent-memory.test.ts server/agent-clear.test.ts server/agentAcp.test.ts server/agentHost.test.ts server/agent-commands.test.ts
# slice 설치 환경에서만: 메모리를 제한한 별도 scope 안에서 OOM을 발생시키는 통합 검사
MEW_TEST_MEMORY_SCOPE=1 node --test server/agent-memory.test.ts
```

请勿耗尽真实宿主机内存。使用模拟内存数值验证 AI 与 CLI 取消、队列保留、恢复阈值、自动续行、用户中断、自动化定时任务暂停，以及适配器被强制终止后的续行逻辑；操作系统级检查用于验证 scope 归属、原始参数保留、在 64 MiB 上限内触发 OOM 终止，以及在 256 MiB 上限内 OOM 终止后的续行。
