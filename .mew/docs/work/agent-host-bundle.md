---
title: "Agent host bundle"
description: "Work record for bundling the agent host to reduce per-session memory: result, checks run, and remaining limits."
created: "2026-12-10"
updated: "2026-12-10"
---

Purpose: reduce the memory each agent tab's supervisor uses. [ADR 0239](../decisions/0239-bundled-agent-host.md) owns the contract.

Result: `npm run build` produces `server/agentHost.bundle.mjs`; new hosts run it while it is current.

Checks (local, Linux, Node 24):

- With the bundle present, `agent-host-script`, `agentHost`, `agentHostAuth`, `runtime-update-processes`, `updates`, and `runtime-update-review` tests: 28 passed, 1 skipped.
- Idle host RSS with a stub adapter, three runs each: about 130 MB from source, 91 MB from the bundle.
- `oxlint` on the changed code: no findings.
- `tsc -b`: fails in `server/agent-background-tasks.test.ts` lines 40–41, a file this work did not change. `npm run build` stops there until it is fixed.

Not done: no server restart or deployment, and no session with a real Claude or Codex adapter on the bundle.
