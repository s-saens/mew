---
title: "Separate agent availability from ownership of installation files"
description: "Accepts installation-wide removal for the nine AI runtimes, ownership checks before deleting host files, and reconnection of retained executables on install."
created: "2026-11-28"
updated: "2026-11-28"
---

# Separate agent availability from ownership of installation files

Status: Accepted.

## Context

The picker used executable presence to report installation and a registered command to offer removal. A detected runtime could use an application dependency, a private installation, a global package or a user-selected executable. Removing a shared connector could break Mew. After removing one CLI, discovery could immediately select a second copy.

## Decision

Support removal for every AI runtime in the picker. Before confirmation, resolve the provider’s removal target and show whether the action deletes files on the host or disconnects the runtime. Recheck the target when the user confirms. For recognized installations, remove the verified package, launcher or version directory. Preserve bundled application dependencies and executables whose provider ownership cannot be established.

Record explicit removal for the entire Mew installation. New agent processes check this state, including processes started by schedulers and detached supervisors. Install reconnects an available executable or runs the existing installer and checks the resulting installation before clearing removal state. Per-account launch settings and provider profiles retain their separate lifetimes.

## Alternatives and rationale

Deleting every selected executable would affect shared dependencies and wrappers created by users. Merely hiding a removed agent in the picker would leave other launch paths able to use it and leave large managed installations on disk. Recording removal alongside verified cleanup covers both cases and preserves the ability to reinstall.

## Consequences

Physical connector or CLI presence and runtime availability can differ. The settings dialog exposes both. Missing entries in the state file preserve discovery for existing installations. Terminal backends retain their own lifecycle. Background removals use the same attempt ID and result endpoint as background installations, extending [ADR 0188](0188-agent-runtime-installation-attempts.md). The [runtime guide](../../../docs/configuration/agent-runtimes.md#remove-or-reinstall-an-agent-runtime) lists supported installation layouts.
