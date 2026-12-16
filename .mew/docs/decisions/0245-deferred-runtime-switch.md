---
title: "Defer the composer runtime switch until the next message"
description: "Makes the composer runtime selector a dropdown that only records the next runtime; the tab switches when a message is sent, after the running turn and queued messages finish, and the message goes to the new session. Extends ADR 0242 and 0243."
status: "accepted"
date: "2026-12-13"
---

# 0245: Defer the composer runtime switch until the next message

## Context

[ADR 0242](0242-agent-tabs-open-default-runtime.md) and [ADR 0243](0243-continue-conversation-across-runtimes.md) switch a tab's runtime as soon as it is chosen. Because switching closes the current session, the selector was disabled while a turn was running.

## Decision

The composer runtime selector is a dropdown that records the next runtime. Model and effort candidates for it come from the existing model lookup API, without connecting. Sending a message arms the switch: the message waits in the startup queue, and once the current turn and queued messages finish, the tab switches through the ADR 0243 continuation path and the message is sent to the new session with the chosen model and effort. Closing the previous session for this switch keeps the startup queue.

## Alternatives and rationale

Stopping the running turn and switching at once would lose work in progress. Switching immediately but keeping the old session until it finishes would run two hosts for one tab.

## Consequences

The permission mode of the pending runtime is not known until it connects, so the next message uses that runtime's saved default. The pending choice lives in the open view and is lost on reload, as an unsent draft setting would be.
