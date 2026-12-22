---
id: "mew-settings-system-resources"
parent: "mew-settings"
title: "System resources and process view"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-22"
status_hash: "20544b07271a698d27b55dfdbbdbc97abb3472a36115cbbbcdffed7759ae2d9f"
files: ["src/App.tsx", "src/components/header-resources.tsx", "src/components/SystemStatsModal.tsx", "src/components/system-processes.tsx", "src/utils/process-groups.ts", "server/sysStats.ts", "server/mew-processes.ts", "shared/mew-process.ts", "server/gpu-stats.ts", "server/resource-sample-cache.ts", "src/components/network-usage-panel.tsx", "src/components/active-sessions-panel.tsx"]
commits: []
description: "Defines server resource snapshots, platform memory estimates, shared collection intervals, and asynchronous cached Windows-only NVIDIA discovery under WSL. Covers header gauges, the resource popup, Mew's total allocation and process groups, overload notifications, unsupported measurements, the current tab's network totals and speeds, and the embedded active session section."
상위파일:
  - "MOC.md"
  - "_appearance-accounts-operations.md"
---

## Requirements

- View the server's current resource usage and processes.
- See how much of the machine Mew uses as a whole, and how much each agent conversation, the terminals, and the server use.

### Scope

- Display CPU, memory, GPU, temperatures, processes, and recent trends while the popup is open.
- Provide CPU, memory, and aggregate GPU summaries for the header and overload notifications without collecting process details.

### Boundaries and limitations

- Leave measurements unavailable from the OS or tools blank, or display them as unsupported.
- Recent trends are not the server's long-term monitoring history.
- In WSL, CPU, memory, and processes describe the Linux server environment; aggregate GPU measurements come from the Windows host. Windows GPU process IDs cannot identify Linux processes.
- Changing collection prevents future calls through the affected WSL query path. It does not reclaim kernel memory already accumulated in the Windows driver.

### Detailed contracts

- [Commands and Scheduled Tasks](../../../../docs/guides/commands.md)
- [Mewpet header gauges and overload notifications](mewpet-mascot-notifications-and-breaks.md)
- [Safe WSL GPU monitoring decision](../../decisions/0121-safe-wsl-gpu-monitoring.md)

<!-- mew:implementation:start -->
## Implementation details

- Show one tile each for CPU, memory, and every GPU with its current usage, recent trend, and temperature when available. Usage at 90% or above uses the danger color.
- Below the tiles, show [Mew's allocation and the process groups](#mew-allocation-and-process-groups), then the [network usage](network-usage.md) table, then the [active sessions](../collaboration-comments-chat/participants-and-active-sessions.md) section for logged-in users. Display network usage even while server resources are loading or their retrieval has failed.
- When a refresh fails after data has loaded, show the error and keep the last measurements.
- Close the popup with the X button on the right side of the title row. Display it even in loading and error states, and provide a translated accessible name and a keyboard focus indicator.

### Mew allocation and process groups

The allocation card shows Mew's total CPU and memory. Each bar divides the machine's capacity into Mew, other usage, and free. Other usage is the machine total minus Mew, so it includes the kernel.

Below the card, Mew's processes form one row per group. Each row shows its CPU, memory, and share of Mew's total for the selected sort column. Expanding a row lists its processes; selecting a process opens its trend. Unrelated processes stay in one folded section. Search covers both parts and opens the matching sections. Memory is the default sort because CPU changes would reorder rows at every sample. The GPU column appears only when a process reports GPU memory.

`server/mew-processes.ts` assigns each process to the outermost Mew root above it:

| Group | Root |
| --- | --- |
| Agent conversation | A supervisor started as `agentHost --host <runtime> <tab> <folder>`, including one that outlived its server or runs from an older release folder |
| Terminals | The herdr-core holder of this installation's terminal session, its daemon on Linux, and attach clients below the server |
| Mew server | The server process and its remaining descendants |

The walk up the process tree stops at the server, so the shell that launched Mew is never counted. Another herdr-core session belongs to the user. Each process carries its group in the optional `mew` field of `GET /api/system-stats`. If a server sends no groups, the popup shows the plain process list, already open.

Limits:

- A process that detaches and is adopted by the init process leaves its group.
- Terminals in a shared tmux server cannot be told apart from the user's own and stay with the other processes.
- Windows can reuse a dead parent's PID, which can misplace a process.

Process CPU is a share of the whole machine in the popup, so rows add up to the totals. The API still reports the share of one core. On Linux, Mew's processes report proportional memory (PSS) because Node and provider CLI processes share pages: on 2026-12-22, 29 processes summed to 2,382 MB of RSS but 1,660 MB of PSS. Other processes, other platforms, and unreadable processes use resident memory, which can overstate a sum.

### Header identity

Render one resource control when system resources are permitted. Its React key must identify both the control and the account, independently of sibling controls such as layout presets. Account changes still remount the resource control to clear its previous sample and cancel polling. Repeated header updates and layout-control visibility changes must not leave duplicate resource buttons in the DOM.

The [header resource identity work record](../../work/header-resource-identity.md) records the duplicate-key repair and its verification limits.

### Collection and API

`GET /api/system-stats` includes the process list by default. `GET /api/system-stats?processes=0` retains the response shape with an empty `processes` array and skips both process enumeration and per-process GPU queries. The header and overload monitor use this summary request; the resource popup uses the full request.

Memory describes the server host, not the Mew process. On Linux, available memory uses `MemAvailable` when present. On macOS, used memory is estimated from `vm_stat` anonymous, wired, compressed, and purgeable pages; available memory is the remainder of physical memory. This accounts for reclaimable file cache, but is not a memory pressure measurement and may differ from Activity Monitor. If the platform-specific reading fails, the collector falls back to `os.freemem()`, which may overstate usage by counting cache as used. Header gauges, the popup, and overload notifications share this estimate.

Share collection work across requests and browser tabs in the server process. Concurrent requests reuse each collection already in flight, including when its ordinary cache interval has elapsed. Collection remains demand-driven; an idle server does not start resource queries on a timer.

| Measurement | Reuse interval |
| --- | --- |
| CPU and memory summary | 500ms |
| Full process list | 2 seconds |
| Successful aggregate GPU snapshot | 5 seconds |
| Failed or unavailable aggregate GPU query | 30 seconds before retry |
| Per-process GPU memory on native Linux or Windows | 5 seconds |

### GPU queries under WSL

Treat a Linux server as WSL when WSL environment variables are present or the kernel release identifies Microsoft. Resolve the Windows `nvidia-smi.exe` through PATH and mounted Windows drive roots, including paths with spaces and custom mount locations. Run the executable directly with bounded execution time. If discovery or execution fails, return an empty GPU list and retry according to the unavailable-query interval. Never fall back to Linux `nvidia-smi` under WSL.

Read executable presence and the mount table asynchronously. Windows filesystem discovery must not block authentication or asset requests on the Node event loop. Reuse a successfully discovered executable across sample refreshes; after execution fails, discard that path and rediscover at the next permitted retry. In-flight sample sharing also covers pending discovery. A working path remains selected until its execution fails.

Skip the compute-process GPU query under WSL. Windows compute PIDs belong to a different namespace from Linux `/proc`; the Linux process list retains `gpuMemMb: 0` as an unsupported measurement. Native Linux and Windows retain per-process GPU memory collection. Missing or unsupported aggregate values remain unavailable rather than becoming a claimed zero utilization.

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- The following items are user verification criteria, not a record of completed checks:
  - Verify measurements and unsupported indicators for each supported environment, and that trends reset after the popup is closed.
  - Verify that the upper-right X button is visible on desktop and mobile and can close the popup by click, touch, and keyboard.
- `server/mew-processes.test.ts` checks grouping, surviving supervisors, unrelated terminals, nested commands, and parent cycles. `src/utils/process-groups.test.ts` checks totals, order, and process names. `server/system-resources-ui.test.ts` checks the popup's totals, groups, sorting, folding, search, process detail, older servers, 320/390/1100px in both themes, and four languages.
- Regression checks must cover WSL detection, executable discovery with custom mounts and spaces, absence of synchronous executable probes, event-loop progress during held discovery, successful path reuse and rediscovery after failure, absence of Linux fallback, PID namespace separation, summary requests skipping process work, concurrent collection sharing, cache expiry, and failure retry delays.
- Header reconciliation regression checks must cover distinct sibling keys, repeated account changes, layout visibility changes, resource permission removal, and cleanup without orphan resource buttons.
- Local measurements, completed checks, and runtime application status belong to the [WSL GPU monitoring work record](../../work/wsl-gpu-monitoring.md).

<!-- mew:validation:end -->
