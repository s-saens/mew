---
title: "故障排查"
description: "按故障现象提供登录、服务器连接、编辑、Git、智能体与数据库问题的排查入口，并区分 Windows WSL 卡死与 WSLg 反复崩溃的诊断、规避与恢复方式。"
created: 2026-10-11
updated: "2026-10-15"
상위파일: "MOC.md"
---

请先从出现异常的功能入手排查。重启服务器前，先确认文档保存状态以及正在运行的智能体和终端任务。

| 现象 | 优先排查项 | 详细指南 |
| --- | --- | --- |
| 页面打不开或连接中断 | 宿主机是否开机、本机地址是否同样无法打开，以及服务器状态与日志 | [运行与更新](getting-started.md#running-and-updating) |
| 已登录 Mewlink 但无法访问 Mew | 区分用于设备注册的 Mewlink 账号与目标 Mew 服务器上的本地账号 | [远程访问](getting-started.md#remote-access) |
| 文件夹、按钮或文件缺失，或仅可只读 | 功能权限、文件规则以及 **设置 → Dock** 中的显示项设置 | [账户与权限](../configuration/accounts.md#my-account-and-account-management) |
| Markdown 显示异常 | 在错误提示中点击 **打开源码模式** 查看当前文本内容 | [基础编辑](editor.md#basic-editing) |
| 外部修改的文件被恢复为旧内容 | 检查是否有打开了同一文件的 Mew 编辑器保存了旧缓存，关闭该编辑器或使用 **还原文件** | [执行与验证规则](../../../.mew/docs/development/getting-started.md) |
| 提示不存在 Git 仓库 | 检查当前项目文件夹本身是否为 Git 仓库；系统不会自动改用上级或子级仓库 | [Git 面板](projects.md#git-operations-panel) |
| 智能体无法打开或认证失败 | 所选运行时的安装状态、登录状态、模型设置及面板报错信息 | [运行时设置](../configuration/agent-runtimes.md) |
| 提示未配置数据库 | 服务器的 `DATABASE_URL` 配置及 Postgres 运行状态 | [数据库配置](database.md#running-only-postgres-with-docker-compose-optional) |

<a id="when-wsl-freezes-or-disconnects"></a>

## WSL 卡死或断开连接时的排查

先区分是 Windows 本身正常而 WSL 终端也无响应，还是仅 mew 连接中断。不要仅凭故障发生在 mew 运行期间就断定是 mew 导致 WSL 宕机。如果只是 mew 断连，请查看[服务器状态与日志](getting-started.md#running-and-updating)；如果整个 WSL 都无响应，还需要同时检查 Windows 的 WSL 与虚拟机事件日志。

<a id="repeated-wslg-crashes"></a>

### WSLg 反复崩溃

WSLg 是用于在 Windows 中显示 Linux GUI 应用的 WSL 组件，与 mew 相互独立。`weston` 与 `rdp-backend.so` 的反复崩溃属于 WSLg 故障，并不代表与 mew 冲突，单凭这些日志也不能断定整个 WSL 卡死的根因。通过浏览器正常使用 mew 服务器、终端或智能体并不依赖 WSLg。

在 Ubuntu 等 WSL 终端中，分别检查近期的 GUI 崩溃记录和内存不足（OOM）终止记录：

```bash
journalctl -k -b --no-pager --grep='weston|rdp-backend'
journalctl -k -b -1 --no-pager --grep='oom-kill|Out of memory|Killed process'
tail -n 40 /mnt/wslg/stderr.log
```

如果 `weston` 在短时间内因 `signal 11` 或 `segfault` 反复退出并重启，应怀疑是 WSLg 问题；WSLg 1.0.73.2 中的类似现象见 [Microsoft WSL issue #41552](https://github.com/microsoft/WSL/issues/41552)。如果存在内存不足终止记录，请一并查看[智能体内存保护](../operations/agent-memory.md)。若系统未保留上次启动的日志，或 WSLg 已禁用，上述日志可能不存在。

<a id="workaround-when-not-using-linux-gui-apps"></a>

### 不使用 Linux GUI 应用时的规避方案

如果不需要运行 Linux GUI 应用，可以禁用 WSLg 并对比相同故障是否复现。禁用后仍可在 Windows 浏览器中照常使用 mew，但此前通过 WSLg 显示的 Linux GUI 应用将无法使用。此项配置**对所有 WSL 2 发行版生效**。

1. 在 Windows PowerShell 中运行以下命令打开用户配置文件：

   ```powershell
   notepad "$env:USERPROFILE\.wslconfig"
   ```

2. 备份原文件，并在已有的 `[wsl2]` 段落中添加 `guiApplications=false`；如果该配置项已存在，修改其值即可。请保留内存、交换分区与网络等其他设置，不要重复创建 `[wsl2]` 段落：

   ```ini
   [wsl2]
   guiApplications=false
   ```

3. 保存工作并结束正在运行的智能体、终端、Docker 等任务后，由**用户自行**在 PowerShell 中关闭 WSL。以下命令会终止所有正在运行的 WSL 发行版：

   ```powershell
   wsl --shutdown
   ```

4. 重新打开所使用的发行版（如 Ubuntu），按原有方式启动 mew。仅保存配置文件不会立即终止当前正在运行的 WSLg。

重启后在相同条件下观察故障是否复现。如果卡死依然发生，不要将原因归结为 WSLg，请按照 [Microsoft WSL 诊断流程](https://learn.microsoft.com/en-us/windows/wsl/troubleshooting-guide)收集 Windows 与虚拟机日志。

如需恢复 GUI 支持，将同一配置项改回 `guiApplications=true` 或删除刚添加的行，然后由用户重启 WSL。该配置项的含义、生效范围及重启要求见 [Microsoft WSL 配置文档](https://learn.microsoft.com/en-us/windows/wsl/wsl-config)。
