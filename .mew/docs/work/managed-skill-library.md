---
title: "Managed skill library implementation"
description: "Records common/project skill management, unified enablement, native adapter controls, and completed local tests/build. Documents the unrelated repository link failures and remaining operational/provider verification limits."
created: "2026-11-05"
updated: "2027-01-01"
status: "completed"
---

## Purpose and result

Replace scattered native source rows with one effective skill per name, common/project scopes, visible enablement, source-preserving imports, and removable defaults. Keep MCP behavior and external native files intact. [ADR 0140](../decisions/0140-managed-skill-library.md) records the ownership change; the [current contract](../development/skill-library.md) owns behavior and APIs.

## Verification

- Library unit tests: 12 passed, covering source resolution and provenance, common/project overrides, disabled/removal persistence, explicit restoration, complete asset copies, collisions, stale revisions, unsafe links, and project isolation.
- Integration, routing, documentation, legacy source utilities, commit skills, and project context: 20 passed across `skill-library-integration`, `skill-library-routes`, `documentation-skills`, `mew-skills`, `agent-context`, `agent-harness`, and `agent-harness-routes` test files. The legacy public Skills route returns HTTP 410 and cannot bypass the library.
- Runtime policy: six focused tests passed, including fake ACP new/clear/load requests, live catalog changes, selected-hint parsing, and queue-time disablement/path replacement. The WebSocket regression also passed.
- Existing ACP, startup, and clear-session tests: 46 passed. Git AI commit, packet, and response tests: 33 passed.
- Actual React/Chromium: the new Skills test and two existing native/common MCP tests passed at desktop 1200px and mobile 390px. Screenshots were inspected; tests cover source details, scope state, defaults, imports, draft protection, failed saves, keyboard dismissal, tab switching, viewport bounds, and placeholder contrast.
- `npm run build` passed, including TypeScript checks. Vite reported its large-chunk advisory. `npm run lint` exited successfully with warnings, including effect warnings in the new manager. The Impeccable detector returned no findings for the two changed UI components.
- `npm run check:docs`: all 714 descriptions passed, but the full link check failed on 42 links in unchanged documents. Missing targets include `.mew/docs/MOC.md`, `.mew/docs/decisions/MOC.md`, and `.mew/docs/decisions/README.md`. The existing checker reported zero link errors across this task's six changed/new documents; their existing incoming heading anchors were retained.
- Installed Codex validation used an isolated temporary configuration and working directory: name-based and absolute-path skill rules with `include_instructions=false` were accepted by the read-only `features list` command. Native global settings were not changed.

## Application limits

No deployment, launcher execution, or application server start/stop/restart was performed. The build updates local frontend assets, but running server code requires the user's normal restart operation. No live provider conversation or native subagent was used to establish provider behavior; Codex configuration parsing and fake ACP requests are local evidence only. Other adapters receive the catalog as guidance without verified native suppression. Existing conversation text, old unversioned persisted selection hints, and external CLI behavior remain outside retroactive library changes.

## Composer skill search update

The `/` skill menu now matches a case-insensitive substring of the skill name; `@` mentions keep prefix matching. The desktop and mobile Chromium fixture verified five `docs` matches, selection, and the existing mention behavior. The app type check passed; targeted lint reported warnings without errors. The documentation check passed all 820 descriptions but reported 36 existing missing links. No build, deployment, or server restart was performed.

## Skill suggestion refresh update

Open sessions kept the skill list they read on mount, so a skill copied directly into `<DATA_DIR>/skills` stayed missing from `/` until a page reload. Sessions now share an in-memory list, show it at once, and reread it each time `/` opens ([current contract](../development/skill-library.md#applying-the-current-inventory)).

- Three unit tests and one Chromium test of the actual agent panel passed. The Chromium test failed against the previous panel code.
- Type checks passed. Targeted lint exited successfully with existing warnings.
- Twenty related UI test files ran against both the previous commit and this change. Twenty-one of 41 tests already failed on the previous commit. Two tests in `agent-command-ui.test.ts` failed only with the change during that loaded run, on a duplicate tab metadata request. Both passed three repeated runs on each version.
- No build, deployment, or server restart was performed.
