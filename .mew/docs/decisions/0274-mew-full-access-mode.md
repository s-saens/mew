---
title: "0274 — Provide full access for runtimes without their own"
description: "Adds a Mew full-access permission mode to ACP runtimes that advertise no native one, such as Antigravity, by answering adapter approval requests in Mew. Covers the default mode, checked edits, and the rejected launch-flag alternative."
created: "2026-12-18"
status: accepted
extends: "../history/decisions/0037-mew-agent-bypass-permissions-default.md"
related:
  - "0271-antigravity-edit-approval.md"
---

## Context

[ADR 0037](../history/decisions/0037-mew-agent-bypass-permissions-default.md) starts each session in the runtime's full-access mode. A probe of installed ACP runtimes found native modes in Claude (`bypassPermissions`), Codex (`agent-full-access`), Kimi Code (`yolo`), Hermes (`dont_ask`), and Prime Agent (`full-access`). Antigravity 1.5.32 advertises only `default`, `accept-edits`, `auto`, and `plan`. Its full-access equivalent is the process-wide `--dangerously-skip-permissions` launch flag. Cursor, OpenCode, and OpenClaw could not be probed because they were unauthenticated or not installed. Claude running as root also lacks `bypassPermissions`.

## Decision

When a runtime advertises none of the native full-access mode IDs, the agent session appends `mew-full-access` ("Full access") to its permission modes. Selecting it keeps the adapter in the mode it reported when the session started and answers each ACP permission request with its `allow_once` option, or `allow_always` when no single-use option exists. Requests without an allow option still reach the user. Choosing another mode, or the adapter switching itself to another mode, ends automatic approval.

The mode joins the full-access candidate order after every native mode and before Claude's denying `dontAsk`. New sessions without a saved permission therefore start in it. [Checked edits](../development/collaboration.md#checked-agent-edits) treat it, and Hermes `dont_ask`, as full access.

## Alternatives and consequences

Launching Antigravity with `--dangerously-skip-permissions` would apply to every session served by the adapter process and require a restart to leave the mode. Adding a mode only for Antigravity would leave the other runtimes without full access. Mew-side approval works per session and needs no provider flags.

The adapter still applies its own policy in its starting mode; Mew cannot approve actions that the adapter refuses without asking, and it does not disable the adapter's sandbox. Antigravity sessions without a saved permission now start in full access instead of Default.
