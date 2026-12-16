---
title: "0256: Independent management for non-CLI-integrated ACP adapters"
description: "Decouples Claude ACP, Codex ACP, and Antigravity ACP installations and updates from Mew releases, and hardens ACP parsing against upstream protocol drift."
status: accepted
created: "2026-12-16"
updated: "2026-12-16"
---

# Independent management for non-CLI-integrated ACP adapters

## Context

Mew shipped Claude and Codex adapters with the application and pinned the Antigravity server described in [ADR 0143](../history/decisions/0143-mew-antigravity-official-acp.md). This decision replaces that version policy.

- Claude and Codex ACP connectors were resolved from Mew's bundled `node_modules/.bin`, and private npm repairs pinned the bundled package version.
- Antigravity ACP was pinned to a static `1.1.1` archive URL for only three architectures, with version comparison only.
- All three adapters lacked individual update actions, forcing users to wait for a Mew release to gain upstream model catalogs, authentication fixes, or protocol improvements.

Decoupling adapters from Mew's lockfile also means users can run adapter versions newer than the ones Mew shipped with, which increases exposure to upstream payload or protocol variations.

## Decision

Manage all three non-CLI-integrated ACP adapters independently under `MEW_DATA_DIR/runtimes`, with per-adapter version checks, updates, process review, and defensive ACP handling:

1. **Antigravity ACP via the official ACP Registry**: Discover releases dynamically from the official ACP Registry manifest (`antigravity-acp/agent.json`) across supported Linux, macOS, and Windows architectures. Verify trusted HTTPS Google download hosts, optional SHA-256 digests, and archive entry safety before extracting `.tar.gz`, `.zip`, or direct binaries into versioned directories with an atomic `current-<platform>-<arch>.json` pointer. Preserve legacy `1.1.1` installations until upgraded, clean failed staging attempts without disturbing the active install, and remove recognized superseded installations after activation.
2. **Version-aware Claude and Codex ACP connectors**: Install and update `@agentclientprotocol/claude-agent-acp@latest` and `@agentclientprotocol/codex-acp@latest` into `MEW_DATA_DIR/runtimes/npm/<id>`. Prefer the managed connector over the bundled `node_modules/.bin` fallback whenever the managed version is strictly newer (or the bundled binary is absent), while keeping explicit user overrides authoritative.
3. **Independent update rows and process review**: Expose `agent:claude` (`Claude ACP`), `agent:codex` (`Codex ACP`), and `agent:antigravity` (`Antigravity ACP`) in the Updates screen and runtime picker alongside existing CLI rows (`cli:claude`, `cli:codex`). Discover active processes on both bundled and managed connector binaries before applying an update. Continue excluding app npm dependencies and legacy `npm:*` update requests.
4. **Defensive ACP protocol and payload resilience**: Guard ACP session adoption, `sessionUpdate`, `configOptions`, model/mode/thinking normalization, stderr handling, and shared display/model parsers with runtime type checks and `try/catch` isolation. Generalize `setSessionConfigOption` with automatic fallback to `unstable_setSessionModel` and `setSessionMode`, and preserve native Antigravity `thought_level` options when advertised while keeping model-variant effort synthesis as a fallback for older builds.

## Alternatives and consequences

- **Keeping adapters bundled and pinned**: Guarantees exact version alignment with Mew releases, but leaves users stuck on stale adapters whenever upstream providers add models or change CLI/ACP integrations.
- **Replacing Mew's own `node_modules` in place**: Risks corrupting packaged Mew installations and breaks read-only or container deployments where only `MEW_DATA_DIR` is writable.

Installing adapters under `MEW_DATA_DIR/runtimes` preserves bundled connectors as a safe fallback and works in source, packaged, and container deployments. Because adapters can now advance ahead of Mew, Mew skips invalid optional fields and isolates parsing errors. Incompatible required messages can still prevent session startup.
