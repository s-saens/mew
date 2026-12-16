---
title: "Native MCP line relay"
description: "Replaces the per-session TypeScript stdio relays for Mew edit, debugger, and Mewpet MCP with one plain-JavaScript relay and an optional std-only Rust binary that `npm run build` produces when Cargo is present. Records RSS measurements, fallback rules, and limits."
created: "2026-12-16"
updated: "2026-12-16"
---

## Status

Adopted.

## Background

Every ACP session starts at least one stdio MCP relay for Mew's built-in tools (`mew-edit`; `mew-debugger` and Mewpet's `mew` when enabled). Runtimes spawn the relay themselves, so one process exists per binding and session. The relays were `server/mewcat-mcp-stdio.ts` and `server/debugger-mcp-stdio.ts`, which Node ran from TypeScript source.

On Linux with Node 24, one idle relay measured 70 MB RSS. A bare Node process measured 43 MB; TypeScript stripping and the IPC helper imports added the rest. With three agent tabs, the relays alone held about 210 MB.

## Decision

- `server/mcp-line-relay.mjs` replaces both TypeScript relays. It is plain JavaScript, imports only Node built-ins, and loads `platform/common/ipc-auth.cjs` only on Windows. Its third argument is the error label for an unreachable socket (`MEWCAT_DISCONNECTED` by default, `DEBUGGER_DISCONNECTED` for the debugger).
- `native/mcp-relay` implements the same protocol in Rust with `serde_json` as its only dependency. `tools/build-mcp-relay.mjs`, run by `npm run build`, builds it when Cargo is available and installs it atomically as `native/mcp-relay/mew-mcp-relay`. A missing Cargo or a failed build prints a notice and does not fail the app build.
- `server/mcp-line-relay-config.ts` picks the binary when it exists and is executable on a non-Windows host, and the script otherwise.
- Protocol, shared by both: one private-IPC connection per JSON-RPC request line, the first response line is copied to stdout, notifications and invalid JSON get no reply, requests run concurrently, responses are capped at 2,000,000 bytes and 65 seconds, and failures answer with JSON-RPC error `-32603` and the label.

## Alternatives

- **Keep TypeScript and bundle the relay.** Rejected: a bundle still loads the Node runtime (52 MB measured with the IPC helper imports).
- **Connect runtimes to Mew over HTTP MCP.** Rejected: the bearer token would appear in runtime command lines and configuration, while the Unix socket relies on 0600 file permissions.
- **Rust only.** Rejected: Windows named pipes need the HMAC handshake, and installations without Cargo, including release packages, must keep working.

## Rationale and Impact

Measured idle RSS on Linux, Node 24: TypeScript relay 70 MB, plain-JavaScript relay 49 MB, Rust relay 2 MB.

- Runtimes started before the change keep their old relay command until a new session starts.
- Release packages do not include the binary and use the script relay.
- `server/mcp-line-relay.test.ts` runs the same protocol test against the script and, when built, the binary. Both implementations must change together.
