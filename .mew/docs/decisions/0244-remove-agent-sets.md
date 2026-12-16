---
title: "Replace agent sets with a per-task runtime, model, and effort choice"
description: "Removes the agent set concept; scheduled jobs, AI Commit, the assistant, and Create with AI store a runtime, model, and effort directly and unattended runs use full access. Supersedes the set parts of ADR 0095, 0119, 0185, and 0242."
status: "accepted"
created: "2026-12-12"
---

# 0244: Replace agent sets with a per-task runtime, model, and effort choice

## Context

An agent set bundled a name, runtime, model, effort, and role. Users had to create and manage a named object before they could pick which model runs a task, and the composer popup offered sets next to runtimes.

## Decision

Remove agent sets, including the composer popup entry, the editor in agent setup, and `/api/agent-sets`. Every place that used a set now stores an `AgentChoice`: runtime, model (empty means the runtime default), and effort. This covers task defaults, scheduled jobs, AI Commit, the assistant, and Create with AI. Roles are removed. Scheduled and AI Commit runs always use full access.

Existing data is migrated on read: saved task defaults read the old `agent-sets.json`, schedule snapshots keep only the combination, and existing cron lines using `--agent-set-file` keep working until the schedule is saved again.

## Alternatives and rationale

Keeping sets as an optional shortcut would keep two ways to express the same selection. Keeping the role as a separate per-task field was not requested; instructions belong in the job prompt, skills, or project guidance.

## Consequences

Role text stored in old sets is no longer sent. A task default whose set no longer exists is unassigned. `agent-sets.json` is only read for migration.
