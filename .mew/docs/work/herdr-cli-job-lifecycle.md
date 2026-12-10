---
title: "Herdr-core default and CLI job cleanup"
description: "Records the herdr-core default, automatic exit cleanup for Mew-managed jobs, retained command output, release integration, and local verification limits."
created: "2026-12-10"
updated: "2026-12-10"
---

The migration removes completed CLI terminals at process exit and keeps command results in Mew’s data directory. New managed terminals use hc. The existing terminal endpoints can still attach to a live tmux or psmux session. [ADR 0235](../decisions/0235-herdr-core-and-command-history.md).

- Project command buttons save output and exit status before their worker exits. The terminal popup switches from the live connection to a read-only view of recent runs. The Stop control lets the worker save partial output. [Project command contract](../features/terminals-agents-automation/project-command-buttons.md).
- Agent and tool updates save completion state and a bounded failure message. Successful agent updates disable the actions for that version. Scheduled jobs keep their existing job log and display a recent text preview after the terminal exits. [Update contract](../features/appearance-accounts-operations/application-updates-and-operations.md) · [Scheduled tasks](../features/terminals-agents-automation/recurring-scheduled-tasks.md).
- Packaged runtimes stage pinned hc and upstream notices. Source installations use the terminal picker for automatic installation on supported hosts. [Distribution contract](../development/cli-distribution.md).

Local verification covered the official Linux x64 hc 0.1.23 artifact, WebSocket attach and input, exit cleanup, isolated update and CLI workers, restoration of older command output, and the workstation and mobile browser views of terminal selection, command history, and update completion. The launcher validation accepts earlier runtime manifests and requires the hc executable when the manifest declares it. TypeScript and lint passed. The document catalog passed, and the repository link checker reported pre-existing missing paths. The schedule keyboard assertion also fails with the previous modal, and the broader agent-tab drag assertion times out in this checkout.

The running Mew instance was not reloaded. Native Windows and macOS process behavior and OS schedule registration were not exercised. No application build or deployment was run.
