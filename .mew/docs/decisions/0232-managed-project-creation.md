---
title: "0232 — Open new managed projects directly"
description: "Supersedes ADR 0118’s agent-assisted creation entry point. New managed projects open directly and use main when Git is enabled."
created: "2026-12-02"
updated: "2026-12-02"
status: "accepted"
---

## Context

[ADR 0118](0118-shared-project-registry.md) introduced a second creation action that opened an agent conversation. The user requested a single creation action, a visible shape to identify the selected Git option, and a consistent initial branch.

## Decision

**Create project** opens the new managed folder directly. The Git option starts on, with a circle around the selected icon. With Git enabled, Mew initializes the repository on `main`.

## Alternatives and consequences

Keeping the agent action in the form would retain two ways to submit the same project name. Users who need help configuring a project can open **Set up with agent** from project actions after creation. Using the host’s Git default would give identical creation requests different initial branches across machines. An explicit initial branch makes that behavior predictable. [Project creation](../features/projects-files-search/opening-projects-tabs-and-groups.md#create-or-link-a-project) defines the form and registration behavior.
