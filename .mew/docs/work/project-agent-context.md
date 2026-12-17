---
title: "Project agent context implementation plan"
created: 2026-09-16
updated: 2026-12-18
description: "Records Documents linking, nondestructive setup, Antigravity opt-out and agent guidance verification for sessions, queues and schedules. Compares token counts for the inline prompt, required reading and the full temporary file."
상위파일: "_work.md"
---

Decision: [ADR 0155](../history/decisions/0155-mew-project-agent-context.md).

## Compact guidance

### Shorter rules and skill entries — 2026-12-18

[Scoped defaults](../development/agent-guidance.md#context-delivery-and-session-pinning) reduce both direct input and file reads. The comparison used this repository's paths, unchanged project instructions, the former account template, Korean responses, automatic commits and seven bundled skills. Counts use `o200k_base` and the median of 100 random file names per version.

| Input | Before | After |
| --- | ---: | ---: |
| Inline guidance | 277 | 220 |
| Initial range | 783 | 353 |
| Inline plus initial range | 1,060 | 573 |
| Entire temporary file, including initial range | 2,444 | 1,208 |
| Inline plus entire file | 2,721 | 1,428 |

Local verification passed 167 Node tests, the Node TypeScript check, scoped Oxlint and documentation checks. Coverage includes managed skill overrides, custom wording, project-only choices, missing entrypoints, range boundaries and write failure. Counts exclude tool overhead, selected skill wrappers, other files and provider formatting. No live provider, billing, build, deployment or server lifecycle checks.

### Per-turn files — 2026-12-17

On 2026-12-17, [compact delivery](../development/agent-guidance.md#context-delivery-and-session-pinning) reduced repeated ACP guidance while retaining access to current rules. A create-project preview now skips skill lookup until its working directory exists.

Using this repository's paths and project instructions, the bundled account template, Korean replies, automatic commits and seven enabled skills, the previous three context blocks used 2,952 tokens with `o200k_base`. Across 100 generated file names, the single block used 276–281 tokens (over 90% less). The first required range added 760 tokens when read. These counts exclude provider formatting, tool overhead, user text, other sections and project documents. They measure local payloads, not billing.

The targeted Node suite passed 152 tests, including ACP fixtures for queueing, resume, opt-out and live skill changes. The Node TypeScript check and scoped Oxlint passed. No live provider, build, deployment or server lifecycle operation was involved.

## Plan

1. Create a shared module for project settings and safe document initialization. Verify preservation of existing files, path boundaries, and idempotency.
2. Pass automatic guidance at ACP execution points. Verify saving and restoring session links, new conversations, queues, and scheduled execution.
3. Add linking, initialization, and previews to the Documents settings dialog, and provide a CLI that calls the same module.
4. Run behavioral tests, type checks, lint, and documentation checks, and update usage instructions. The user performs builds, deployments, and server restarts.

## UI direction

Keep the colors and controls of the existing Documents settings dialog. The sequence is linked path → automatic guidance and additional instructions → optional initialization → change preview → apply. Use internal scrolling on small screens, and clearly identify errors and files to be created or preserved.

## Completed scope

- Implemented saving and restoring per-session Documents links and passing shared guidance with every ACP request. New conversations apply the changed path, and queues and scheduled execution use the same path.
- Added a shared module for project settings and nondestructive initialization, a CLI that defaults to read-only previews, and a Documents settings GUI.
- The GUI uses tokens and DialogFrame from the existing settings dialog. Verified preview invalidation after input changes, applying changes, Esc, and screen overflow on desktop and 390px mobile screens.
- Updated [usage and supported scope](../../../docs/guides/project-setup.md) and the [development contract](../development/agent-sessions.md).

## Verification

Passed 64 relevant tests (56 for agents, queues, sessions, workspaces, and scheduling; 8 new tests for settings, context, API, and browser), `npx tsc -b`, `npm run lint`, and central documentation allowlist and link checks. Existing lint warnings remain. The full `npm test` still has failures in DB permission integration tests and existing sidebar tooltip tests, which also reproduce in separate reruns. This work did not change those features.

No build, deployment, or server restart was performed. For updating an older standalone supervisor, follow the update section in the usage instructions.

## Antigravity conversation prompt — 2026-11-29

Added a choice in empty Antigravity conversations to reduce the common instructions sent with each turn. Users can apply their answer once per conversation or remember it for future conversations. See the [guidance delivery contract](../development/agent-guidance.md#context-delivery-and-session-pinning).

Local verification passed 49 guidance, scheduling, session, and preference tests, including inspection of the text delivered to an Antigravity test provider. A Chromium test passed all four combinations of choice and persistence at desktop and mobile widths. The build, TypeScript checks, and lint completed. Live quota consumption was not measured. No deployment or server restart was performed.

All four edited documents passed local link checks. Repository-wide checks reported 38 broken links outside those documents and untranslated strings outside the new UI. A separate Codex tab-switching assertion also failed on the original revision.
