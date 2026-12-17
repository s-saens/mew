---
title: "0170 — Select terminal backends per tab"
description: "Accepts per-tab terminal backend selection and on-demand herdr-core installation. ADR 0235 makes hc the default and limits tmux to existing sessions; ADR 0269 removes the picker."
created: "2026-11-12"
updated: "2026-12-17"
status: accepted
partiallySupersededBy:
  - 0235-herdr-core-and-command-history.md
  - 0269-terminal-tabs-open-hc-directly.md
---

- [ADR 0235](0235-herdr-core-and-command-history.md) supersedes the default backend and new tmux-tab choices.
- [ADR 0269](0269-terminal-tabs-open-hc-directly.md) replaces the per-tab picker with direct hc creation.

## Context

Regular terminal tabs required tmux even when a user only needed a shell or preferred another multiplexer. The terminal panel also created a tmux tab immediately, leaving no place to choose a backend. Existing account tabs and tmux sessions must remain usable.

## Decision

Let each terminal tab select the default shell, tmux, Zellij, GNU Screen, or herdr-core (`hc`) from a picker in the terminal panel. Detect executable availability on the server and disable unavailable choices. Allow allowlisted user-space installable backends (`hc`, licensed under Apache-2.0) to be installed on demand on the server host via their official standalone installer without bundling the binary in Mew. Store the selected runtime with the existing account tab metadata; retain the existing tmux route and session identity for older tabs.

Run the default shell in a server-owned PTY. Use the same PTY connection for Zellij, Screen, and herdr-core (`hc`), attaching to named multiplexer sessions so they can survive a server restart. Replay bounded recent output after a browser reconnect. Closing a tab terminates its session; closing a panel or disconnecting a browser leaves it running. The [terminal contract](../features/terminals-agents-automation/tmux-shell-terminals.md) owns the concrete behavior and limits.

## Alternatives and rationale

Requiring tmux for all terminals preserves one session manager but excludes users who want a direct shell or another multiplexer. Making the multiplexer a global setting prevents using different kinds in the same project. A per-tab choice supports both without migrating existing tmux sessions. A direct shell avoids a multiplexer dependency at the cost of losing that session when the server stops. Invoking the official `herdr-core` installer on demand keeps the binary out of Mew's distribution while offering one-click setup alongside host-managed multiplexers (`tmux`, `zellij`, `screen`).

## Consequences

Users can mix terminal types and recover their selections across devices. Zellij, Screen, and tmux require separate host installations; `hc` can be installed from the terminal picker on supported platforms (Linux/macOS x64/arm64 and Windows x64). Default-shell sessions cannot survive a server restart; multiplexer recovery depends on the named session still existing. Replay is bounded, and a reconnect is not a full terminal history. Command execution and permissions remain those of the server account.
