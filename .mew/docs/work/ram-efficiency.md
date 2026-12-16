---
title: "RAM efficiency pass"
description: "Work record for the December 2026 memory reduction pass across the server, agent supervisors, ACP adapters, stdio MCP relays, the history-search worker, supervisor history, and smaller server caches: results, measurements, checks run, and remaining limits and proposals."
created: "2026-12-16"
updated: "2026-12-16"
---

Purpose: reduce Mew's resident memory, which grows with every agent tab. [Process memory](../development/process-memory.md) owns the per-process contract and measurement method; the decisions below own each change.

## Starting point

Measured on the author's Linux (WSL2) installation, Node 24.16, with three agent tabs open. Mew-owned processes per tab: supervisor 120–150 MB RSS, Claude or Codex adapter 82–112 MB, built-in MCP relay 70 MB. Server: 247 MB RSS, or 173 MB anonymous plus 89 MB swapped out after memory pressure.

## Changes

| Change | Decision | Measured effect |
| --- | --- | --- |
| Built-in MCP relay in plain JavaScript, or a std-only Rust binary built when Cargo is present | [ADR 0248](../decisions/0248-native-mcp-line-relay.md) | 70 MB to 49 MB (script) or 2 MB (Rust) per relay |
| Server runs from `serve.bundle.mjs` through `server/start.mjs`; 4 MB semispace | [ADR 0249](../decisions/0249-bundled-server-and-young-generation.md) | Server modules imported: 185 MB to 137 MB, 103 MB with the flag |
| Shared MCP relay runs from a bundle | ADR 0249 | 101 MB to 75 MB per relay |
| History-search Worker stops after 60 seconds idle | [History Search](../development/agent-sessions.md#history-search) | 66 MB released when idle |
| Saved supervisor events kept in display form | [ADR 0250](../decisions/0250-display-form-supervisor-history.md) | Largest local conversation: 59.4 MB to 2.6 MB of event JSON |
| Supervisors and Node adapters start with a 4 MB semispace | [ADR 0251](../decisions/0251-adapter-young-generation.md) | Idle adapters 8 MB less; load not measured |
| Project catalog shares file nodes; app-write ledger expires | — | Not measured |
| Supervisor imports the terminal manager, not the whole terminal package | [Supervisor imports](../development/process-memory.md#supervisor-imports) | 83 MB to 68 MB per supervisor |
| Server loads `pg` only for external Postgres, and port-preview parsers on first preview | [Optional packages](../development/process-memory.md#optional-packages) | About 6 MB together, measured on top of Express |
| Hidden idle conversation tabs unmount after 30 minutes | [Hidden tabs](../development/process-memory.md#hidden-tabs) | Supervisor (about 68 MB) stops 30 minutes later; browser DOM released |
| Idle attached tabs stop adapter, CLI, and relays after 20 minutes | [ADR 0252](../decisions/0252-idle-adapter-hibernation.md) | About 280 MB per idle Claude tab (adapter + CLI as measured) |

## Checks

Local, in the `perf/ram-efficiency` worktree:

- `npm run build`: passed, with workspace packages linked to the worktree. It also built the three bundles and the Rust relay.
- Node type check (`tsc -p tsconfig.node.json`): passed.
- New or changed tests passed: `mcp-line-relay` (script and Rust), `adapter-heap`, `appWrites`, `agent-session-search-service`, and the display-form test in `agentAcp`. Related suites passed: `agentAcp`, `agentHost`, `agent-host-script`, `runtime-update-processes`, `update-policy`, `debugger-mcp`, `agent-edit-mcp`, `shared-mcp*`, `fileCatalog`, `agent-background*`, `claude-acp*`, and the CLI package tests.
- Failing before and after this work, unchanged: two `mewcat-assistant` tests, `mewcat-assistant-ws`, and one `agentWs` test.
- `npm run check:docs`: descriptions pass; 36 link errors exist on the base commit and are unrelated.

Not done: no Mew server was started or restarted, and no session ran with a real Claude or Codex account. Server numbers are import measurements, not steady state under load.

## Remaining proposals

- **Bundle installed packages into the server.** About 22 MB more at import, after checking which packages locate files beside themselves.
- **Load the collaborative editor stack on first document.** Not pursued: every opened Markdown room builds a headless editor, so happy-dom (about 50 MB) loads in nearly every session anyway; the boot warm-up only moves that cost earlier.
- **Stop the supervisor of a visible hibernated tab.** About 68 MB more per idle tab that stays on screen (hidden tabs already release theirs). Not pursued yet: when a supervisor exits, the server closes the window's socket and the window reconnects at once, which starts a new supervisor. The server would need a dormant relay that answers history and settings requests from the saved transcript and starts the supervisor on the next prompt.

## Measured and rejected

- **V8 `--lite-mode` for adapters and supervisors.** About 13 MB less per adapter and 7 MB per supervisor, but it disables WebAssembly, so `fetch` and TypeScript stripping fail ([Process memory](../development/process-memory.md#rejected-v8-flags)).
- **Lazy `yaml` in the supervisor.** Under 1 MB.
- **Lazy `jose` and `multer` in the server.** About 2 MB and 0 MB on top of Express.
- **Bun `--smol` for the Claude CLI through `BUN_OPTIONS`.** No difference to an idle CLI (about 145 MB either way); not measured under load.
- **Browser audit.** The browser receives display-form events only, closed tabs release their state, terminals and editors are disposed, and caches are capped. Hidden agent tabs keep their conversation and DOM on purpose; the PDF ink draft map keeps one small entry per annotated PDF.
