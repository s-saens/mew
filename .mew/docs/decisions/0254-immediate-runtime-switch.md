---
title: "0254 — Switch the composer runtime immediately, waiting only for running work"
description: "Supersedes ADR 0245's send-triggered switch: choosing a runtime in the composer switches an idle tab at once; a busy tab switches after its running turn and queued messages finish, before messages sent meanwhile go to the new session."
status: accepted
created: "2026-12-16"
---

## Context

[ADR 0245](0245-deferred-runtime-switch.md) recorded the composer runtime choice and switched only when the next message was sent. An idle tab therefore kept the old runtime connected after the user picked another one, which felt unresponsive and left the tab out of step with the selector.

## Decision

Choosing a runtime arms the switch immediately. An idle tab closes its session and continues the conversation in the chosen runtime through the [ADR 0243](0243-continue-conversation-across-runtimes.md) path at once. When a turn is running or messages are queued, the tab waits for them to finish and then switches. Messages sent while waiting stay in the startup queue and go to the new session after it connects. The tab icon, runtime, model, and effort selectors show the chosen runtime from the moment it is picked, and they stay editable while the switch waits. Choosing the connected runtime again cancels a waiting switch.

## Alternatives and rationale

- Keep the send-triggered switch (ADR 0245): rejected, because an idle tab kept running the old runtime with no reason to wait.
- Stop the running turn and switch at once: rejected, because work in progress would be lost.

## Consequences

ADR 0245's trigger is superseded; its waiting rule for busy tabs and its startup-queue behavior remain. Picking a runtime by mistake on an idle tab reconnects immediately; picking the previous runtime again continues the conversation back in it.
