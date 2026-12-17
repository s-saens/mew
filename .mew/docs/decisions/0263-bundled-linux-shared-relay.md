---
title: "0263. Prefer Rust for bundled local shared MCP on Linux x64"
description: "Changes local shared MCP selection on Linux x64 after measuring lazy Node bootstrap with single and concurrent commands. Preserves explicit rollback, remote transports and pre-launch fallback."
status: accepted
created: "2026-12-17"
updated: "2026-12-17"
---

## Context

[ADR 0261](0261-local-shared-mcp-relay.md) kept Rust opt-in because cold initialization regressed. The Node launch reader loaded the MCP SDK and remote OAuth implementation for every local command. Deferring those modules until failure reporting or full Node relay startup reduced the cost. The [repeated measurements](../work/rust-backend-migration.md#bundled-linux-rollout) cleared the latency and memory gates for lightweight and SDK commands at one and three concurrent bindings.

## Decision

Supersede the default selection in ADR 0261 for new local bindings on Linux x64 with a current bridge bundle and a compatible Rust binary. Keep the [selection and rollback rules](../development/shared-mcp.md#local-rust-relay-trial) and the original private launch protocol. Node retains registry validation, credential expansion and failure persistence.

## Alternatives and consequences

Keeping every platform opt-in leaves measured savings unused. Enabling all Linux architectures and source-mode execution would extend the result beyond tested configurations. Direct command launch would bypass private configuration and readiness reporting.

The native relay imposes its documented message and concurrency limits. Operators can select Node for incompatible tools. Existing bindings drain normally. Never retry a command after launch. Installation-wide savings depend on actual local binding counts.
