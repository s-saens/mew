---
title: "Isolate agent prompts by default"
description: "Reserve a worktree on first submission from the primary checkout, wait for capacity, and reuse reservations across retries. Covers explicit opt-out, automatic landing, and the separate verified landing policy."
created: "2027-01-02"
updated: "2027-01-02"
status: accepted
extendedBy:
  - 0316-worktree-upkeep-without-user-action.md
---

## Context

Two tabs can submit before either reports that it is busy. [ADR 0293](0293-adaptive-warm-worktree-pool.md) also allowed a busy checkout to accept another writer when it held local edits. New tabs could inherit that exception without an explicit choice.

## Decision

For agent conversations at a supported Git project's primary root, reserve a slot before dispatching the first prompt. This replaces the default placement rule in ADR 0293. Viewing a conversation consumes no slot. Existing work may finish before the conversation moves. The user can opt out in the composer for an ordinary tab until reload. Accounts without Git or file write access retain their existing placement.

Wait for pool discovery and retry failed reservations. Serialize allocation and reuse an active reservation for the same account and tab. Start new slots at the latest committed revision and preserve local changes in the primary checkout.

Keep [automatic landing](0296-automatic-worktree-landing.md) for ordinary sessions. [Verified landing](0303-verified-worktree-landing.md) still requires trusted installation policy and enforces isolation. No project gains permission to execute verification commands by enabling isolation.

## Alternatives and consequences

Keeping the first writer on the primary checkout would require a reliable cross-client writer lease. Checking the busy flag leaves a race. Reserving on submission uses an extra slot for a single conversation and excludes uncommitted edits from its context. Users who need those edits can turn isolation off before sending. Existing linked checkouts, terminals, team runs and scheduled jobs keep their own placement rules.

See the [session contract](../development/agent-session-grid.md#isolated-worktree-slots) and [verification record](../work/adaptive-warm-worktree-pool.md).
