---
title: "0222 — Remove speech recognition"
description: "Removes editor and agent speech recognition, configuration, transcription adapters, managed faster-whisper installation, and dedicated transport exceptions. Supersedes ADR 0166."
created: "2026-11-27"
updated: "2026-11-27"
status: "accepted"
---

## Context

The user requested removal of speech recognition from chat and document editors, including its dependencies and models. The implementation under [ADR 0166](0166-external-speech-engines.md) included settings, external HTTP adapters, an optional Python runtime, and reviewed text insertion.

## Decision

Remove the recognition UI, settings, API routes, adapters, installer, shared types, and recognition-specific insertion APIs. Restore ordinary remote and native request deadlines by removing the transcription exception.

Remove this installation's dedicated speech runtime, model/cache tree, and per-account speech configuration from its resolved data directory. Other installations can remove their own dedicated speech runtime and account directories after applying the updated server code. Each tree belongs exclusively to the retired feature.

Preserve the original implementation contract and setup instructions in history. The [work record](../work/speech-input.md) records the local cleanup and verification.

## Alternatives and consequences

Hiding the buttons would leave transcription endpoints and managed installation code available. Keeping an optional recognition adapter would retain the feature's runtime and configuration requirements. Full removal satisfies the requested scope.

Chat and document editing use their normal text input. Markdown audio recording continues through its independent recording and attachment implementation. Shared host tools used by Browser and Remote Desktop retain their existing owners.
