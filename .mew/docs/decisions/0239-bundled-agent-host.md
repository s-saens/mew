---
title: "Bundled Agent Host"
description: "Adopts a rolldown bundle of the agent host to reduce per-session memory, with automatic fallback to the TypeScript source when the bundle is missing or older than its inputs, and rejects a Rust rewrite for now. Records measurements, build behavior, and limits."
created: "2026-12-10"
updated: "2026-12-16"
status: adopted
extendedBy:
  - 0249-bundled-server-and-young-generation.md
---

## Background

Mew runs one independent supervisor process per agent tab. Each loaded `server/agentHost.ts` and its imports as separate TypeScript modules, and most of a host's resident memory came from that loading.

## Decision

`tools/bundle-agent-host.mjs` bundles the host and its dependencies into `server/agentHost.bundle.mjs` with rolldown. `npm run build` runs it after the UI build. Native addons stay external.

- Every bundled module keeps its source location in `import.meta.url` and `import.meta.dirname`. Prompt files, runner scripts, workers, and "run directly" entry checks therefore behave as in the source.
- `server/agent-host-script.ts` selects the bundle only while it is at least as new as every input recorded in `agentHost.bundle.inputs.json`, including `node_modules/.package-lock.json`. Otherwise the host runs `agentHost.ts`.
- Process discovery accepts both file names.
- The server process and other helper scripts still run TypeScript directly. Both bundle files are ignored by Git.

## Alternatives

- **Rewrite the host in Rust.** Deferred: the host's import graph was about 12,500 lines that the server also loads, so a Rust host would duplicate that code in a second language.
- **Strip types only, without bundling.** Rejected: it keeps one module record per file.
- **Bundle at server or host start.** Rejected: it adds build memory and startup time to the running server.
- **Place the bundle in `dist/`.** Rejected: modules would need rewritten relative locations, and the server serves that directory.

## Rationale and Impact

On Linux with Node 24, an idle host with a stub adapter measured about 130 MB RSS from source and 91 MB from the bundle (three runs each). Importing the server's modules showed a similar saving, but the server is not bundled.

Limits:

- A host uses the bundle only after the server has restarted with this code.
- Editing any input makes new hosts fall back to the source until the next build.
- Installations that never run `npm run build` run the source.
- No automated test builds the bundle. Run `node tools/bundle-agent-host.mjs` before the host tests to exercise it.

## Decision notes

[ADR 0249](0249-bundled-server-and-young-generation.md) renames the bundler to `tools/bundle-server.mjs`, moves the freshness rule to `server/bundle-freshness.mjs`, and applies it to the server as well.
