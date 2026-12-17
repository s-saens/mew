---
title: "Remove the external DAP debugger"
description: "Removes the built-in external DAP debugger panel, settings section, editor breakpoint gutter hooks, HTTP/live/MCP endpoints, and demo mock state while ignoring retired layout entries."
created: "2026-12-17"
updated: "2026-12-17"
status: accepted
---

## Context and decision

Mew's external DAP debugger added a large maintenance surface across the server, client UI, code editor gutter polling, Dock, Settings, live WebSocket resources, and agent MCP wiring while seeing little practical use in an agent-driven workflow where debugging is handled via agents, tests, logs, CLI debuggers, or external IDEs.

Remove the external DAP debugger completely:
- Server HTTP routes (`/api/debugger`), DAP client/adapter installer/profiles/browser bridge, live subscription kinds (`debugger`, `debugger-browser`), and `mew-debugger` MCP server wiring.
- Client Dock entry, Debugger panel, Settings → Debugger section, CodePane breakpoint gutter extension, client API methods, demo mock handler, and dedicated debugger tests.
- Retired `'debugger'` entries in saved dock layouts, mobile dock orders, and layout presets are dropped cleanly on normalization without disturbing neighboring panels or existing account data files on disk.

The separate agent prompt guidance toggle (`agent-guidance` debugger instruction) remains unaffected because it governs general agent behavior with any available external/CLI debugger.

## Alternatives and consequences

Keeping the debugger behind a hidden setting would still carry its server routes, adapter lifecycle management, editor gutter hooks, and test maintenance cost. Removing it simplifies the workspace UI, eliminates code-editor debugger polling, and trims ~3,000 lines of unused subsystem code. Interactive breakpoint debugging is no longer built into Mew; users can run CLI debuggers in the terminal or open external IDEs when needed. Any previously saved debugger settings files in the Mew data directory remain untouched on disk and are ignored.
