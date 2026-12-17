---
title: "0261. Trial a Rust relay for local shared MCP commands"
description: "Records the Linux-only opt-in relay, short-lived Node configuration and failure handling, fallback before local launch, and the original startup regression. ADR 0263 changes the bundled Linux x64 default."
status: accepted
created: "2026-12-17"
updated: "2026-12-17"
related:
  - "0128-shared-mcp-readiness.md"
  - "0248-native-mcp-line-relay.md"
  - "0259-incremental-rust-backend.md"
---

[ADR 0263](0263-bundled-linux-shared-relay.md) supersedes the default for bundled Linux x64 installations.

## Context

Each active local shared MCP binding keeps a Node bridge and the configured command alive. The [phase 0 samples](../work/rust-backend-migration.md#0-establish-workload-frequency) found no live shared relays. The user requested the [phase 2 experiment](../work/rust-backend-migration.md#2-replace-a-local-shared-mcp-relay-process), so the trial uses isolated commands. Installation-wide savings depend on concurrent local bindings.

## Decision

Keep the default Node bridge. Allow a separately built Linux Rust bridge for local shared commands under [the opt-in runtime contract](../development/shared-mcp.md#local-rust-relay-trial). Keep session selection, configuration, credential expansion, [readiness](0128-shared-mcp-readiness.md), persistence and remote transports in Node. Follow the optional executable approach in [ADR 0259](0259-incremental-rust-backend.md). A versioned private pipe carries the launch settings. The Node reader must exit before the command starts. A second short-lived Node process handles upstream failures for the original definition.

## Alternatives and consequences

Direct launch has the lowest fixture cost. Passing expanded settings through ACP would expose private values and bypass Mew's failure reporting. The [built-in relay](0248-native-mcp-line-relay.md) expects one response per request. Shared servers can initiate requests and notifications while another call is pending. Keep the two relays independent.

The pilot reduces idle process-group memory but adds cold startup latency. It also introduces Linux process supervision, protocol limits and a second optional build. Keep rollback at new binding selection. Retrying a started command could duplicate a tool's side effects. Require representative measurements and the [release gates](../work/rust-backend-migration.md#release-gates) before enabling it by default.
