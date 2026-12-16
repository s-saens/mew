---
title: "Bundled server and smaller young generation"
description: "Runs the source-installed production server from a rolldown bundle of Mew's own modules through the plain-JavaScript entry `server/start.mjs`, with fallback to `serve.ts`, and caps the server's V8 semispace at 4 MB. Extends ADR 0239's bundler and freshness rule; records measurements, alternatives, and limits."
created: "2026-12-16"
updated: "2026-12-16"
status: adopted
extends:
  - 0239-bundled-agent-host.md
---

## Background

Source installations start the server with `node server/serve.ts`. Node strips types from each of about 380 Mew modules, keeping its WebAssembly stripper resident. On Linux with Node 24, importing the server's modules without listening measured 184–185 MB RSS, of which only about 40 MB was live JavaScript heap. A running server of the author's installation held 173 MB anonymous memory plus 89 MB swapped out.

## Decision

- `tools/bundle-server.mjs` replaces `tools/bundle-agent-host.mjs`. `npm run build` runs it and it writes two bundles with the same module-location rewrite: `server/agentHost.bundle.mjs` (unchanged contract) and `server/serve.bundle.mjs`.
- The server bundle contains Mew's own server, shared, and workspace-package (`@mew/*`) modules. Installed packages and native addons stay external: they are already JavaScript, and several locate binaries or data files next to themselves.
- `server/start.mjs` is the production entry. It runs the server bundle while it is at least as new as every input listed in `serve.bundle.inputs.json`, and `serve.ts` otherwise. `server/bundle-freshness.mjs` holds that rule for both bundles in plain JavaScript, so the entry chooses before any TypeScript loads.
- The same build writes `server/shared-mcp-stdio.bundle.mjs`, dependencies included, for the relay each runtime starts per shared MCP definition and session. `shared-mcp.ts` points bindings at it with the same freshness rule, and the relay accepts either file as its entry.
- `npm run serve` and the systemd example start `node --max-semi-space-size=4 server/start.mjs`; the `mew` launcher starts the same command in its own OS session through `tools/detached-server.mjs`. The prebuilt CLI forks its host with the same V8 flag.

## Alternatives

- **Bundle installed packages too.** Rejected for now: 22 MB less at import, but packages such as embedded Postgres and Playwright resolve files relative to their own location.
- **Precompile each module to JavaScript beside the source.** Rejected: it keeps one module record per file and doubles the files a source checkout must keep in step.
- **Set the semispace with `v8.setFlagsFromString` from `start.mjs`.** Rejected: measured no effect once the heap exists.
- **Pass the flag through `NODE_OPTIONS`.** Rejected: agent runtimes, terminals, and user builds inherit the server environment.
- **Apply the flag to agent supervisors.** Deferred: an import-only supervisor showed no difference, and supervisor process discovery reads the script from the first argument.

## Rationale and Impact

Measured on Linux (WSL2), Node 24.16, importing the server's modules without listening, two runs each:

| Variant | RSS |
| --- | --- |
| TypeScript source | 184–185 MB |
| Server bundle | 136–137 MB |
| Server bundle, `--max-semi-space-size=4` | 103 MB |
| Shared MCP relay, TypeScript source / bundle | 101 MB / 75 MB |

Limits:

- These are import measurements. No server was started for this change, so steady-state savings under load are unmeasured.
- An edited input makes the next start run the source until `npm run build` runs again, as with the agent host bundle.
- A smaller young generation runs scavenges more often; heavy allocation bursts cost slightly more CPU.
- The Docker image still runs the release-compiled `serve.js` without the flag.

## Decision notes

Extends [ADR 0239](0239-bundled-agent-host.md).
