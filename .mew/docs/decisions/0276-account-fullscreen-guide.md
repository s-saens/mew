---
title: "Save fullscreen guidance dismissal by account"
description: "Replaces browser storage for signed-in fullscreen dismissal. Explains why installation guidance remains local and why shared browser choices cannot establish account preferences."
created: "2026-12-19"
status: "accepted"
partiallySupersedes: ["0064-installable-web-app.md"]
---

## Context and decision

Under [ADR 0064](0064-installable-web-app.md), switching browsers could repeat a fullscreen prompt the user had already dismissed. Store that preference in the existing [account UI state](../development/browser-storage.md#dont-show-again-for-startup-guidance). Installation support varies by browser, so its prompt keeps a separate local preference.

## Alternatives and impact

Keeping both settings local would repeat the prompt on other devices. Importing the old browser value could assign a previous user's choice to another account. Signed-in users may therefore see the prompt once more. Their next choice applies on subsequent launches across the same Mew instance.
