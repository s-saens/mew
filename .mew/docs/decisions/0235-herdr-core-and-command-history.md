---
title: "0235 — Use herdr-core for new terminals and CLI jobs"
description: "Makes herdr-core the default terminal backend and moves Mew-created CLI jobs to automatic exit cleanup. Defines compatibility for live tmux sessions, project command history, and update results."
created: "2026-12-10"
updated: "2026-12-10"
status: "accepted"
---

## Context

Project commands, recurring tasks, and updates could leave an interactive shell in tmux after the work finished. The shell kept its scrollback available but accumulated idle sessions. The existing project command runner already saved output and exit status for commands marked as one-shot.

## Decision

- Use herdr-core (`hc`) for new Mew-managed sessions. Keep the system shell, Zellij, and GNU Screen as terminal-tab choices. Reconnect to existing tmux and psmux sessions while their processes remain available.
- Run CLI jobs as the initial process of a detached hc terminal with `--rm`. hc removes the terminal when its process exits, independently of the browser and Mew server.
- Save each project command's exit status and output before its runner exits. Show up to ten recent results per project folder and button. Keep update status and bounded failure details. A successful agent update needs only its completion status.
- Ship a pinned, checksum-verified hc executable and upstream notices in supported packaged runtimes. Source installations can install it from the terminal picker.

This supersedes the default and new tmux-tab choices in [ADR 0170](0170-terminal-backends.md) and the post-completion terminal retention in [ADR 0022](0022-update-terminal-sessions.md). [ADR 0227](0227-agent-update-process-review.md) continues to govern agent process review.

## Alternatives and rationale

Keeping a shell after every job makes scrollback easy to reopen but ties the result to a live process. Polling tmux and scripting a separate cleanup for every job duplicates lifecycle handling. hc manages cleanup at process exit. Mew's existing result runner can publish output before exiting and give each run a stable record.

## Consequences

Commands that keep a foreground process such as a development server remain attachable until the process exits or the user stops it. Older live terminals retain their own backend for reattachment. Result retention uses Mew's data directory and the existing project and feature permission checks. The [terminal contract](../features/terminals-agents-automation/tmux-shell-terminals.md) and [command contract](../features/terminals-agents-automation/project-command-buttons.md) define the user-facing behavior.
