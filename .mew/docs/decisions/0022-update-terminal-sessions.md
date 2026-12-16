---
title: "0022 — Run Updates in Preserved Terminal Sessions"
description: "Original decision to retain dedicated tmux update terminals and separate update work from browser and server lifetimes. ADR 0227 extends process review. ADR 0235 supersedes tmux and post-completion session retention."
created: 2026-10-19
updated: 2026-11-29
status: accepted
extendedBy:
  - 0227-agent-update-process-review.md
partiallySupersededBy:
  - 0235-herdr-core-and-command-history.md
---

# 0022 — Run Updates in Preserved Terminal Sessions


[ADR 0235](0235-herdr-core-and-command-history.md) supersedes the tmux backend and post-completion session retention.

## Background

Running updates from the update screen makes step-by-step output difficult to inspect, and restarting Mew disconnects the browser. Users must be able to inspect running output and results after a restart in the same session, as with project command buttons or manually opened terminals.

## Decision

1. Run Mew, standalone agent CLI, and system tool updates in dedicated tmux sessions. Provide Run and View Session actions for each item and reuse the existing terminal popup. Individual updates use per-item sessions; batch execution of system tools uses one session shared by the entire queue.
2. Continue updates even when the screen or popup is closed. Preserve sessions so output can be viewed again after success or failure.
3. Mew update jobs and terminal sessions survive Mew server restarts. Open the same session after the browser reconnects. After confirming success, the user applies the new screen in the browser with the Refresh button; do not refresh automatically.
4. Retain individual agent updates and blocking while agents are running, sequential system tool execution, running Mew after dependency tasks succeed, restarting after a successful build, and the operational boundaries of the prebuilt CLI.

## Rationale and Impact

Apply the familiar run and output inspection behavior of command buttons to updates as well. Separating browser connections from job lifetimes allows users to inspect results and failure causes even after a server restart. [App Updates and Operational Entry Points](../features/appearance-accounts-operations/application-updates-and-operations.md) owns the specific current contract for session storage, rerunning, restoration, and refreshing.

## Decision notes

[ADR 0227](0227-agent-update-process-review.md) extends the running-agent check in decision 4.
