---
title: "Language settings in one place, with a fixed speech language"
description: "Moves display, response, and commit languages to Settings → Language, adds document and voice input languages there, and replaces automatic speech language detection with a setting that follows the display language."
created: "2026-12-31"
decided: "2026-12-31"
status: "accepted"
applicationStatus: "Implemented and verified locally; production build and server restart remain separate."
partiallySupersedes:
  - "0304-local-streaming-dictation.md"
related:
  - "0064-commit-message-language.md"
---

## Context

The display language was under Settings → Appearance, and the response and commit languages were in the agent instructions popup. Documents followed the response language with no setting of their own. Dictation detected the language automatically and wrote Chinese for a user speaking Korean.

## Decision

- Add **Settings → Language** as the only place to edit languages: display, voice input, responses, commit messages, and documents with instruction files. Remove the old controls instead of duplicating them.
- Keep existing storage. Display and voice input stay in the browser; agent languages stay in the account's `agent-guidance.md`, through the same API and permissions.
- Add `documentLanguage`. Its default stores nothing and follows the response language, so existing accounts behave as before.
- Name one language for every recording. The default is the display language.

## Alternatives and rationale

- **Keep automatic detection.** It needs no setting, but it misjudges some speech and cannot correct text already typed. A fixed language also lowers the model card's Korean error rate from 7.81% to 7.27% at 320 ms chunks.
- **Offer automatic detection as an option.** The user asked to leave detection for later, and the option would bring the reported failure back.
- **Store the voice language per account.** Phones and desktops of one account already have separate display languages, and the default follows them.

## Consequences

- Speech in a language other than the chosen one can produce no text. Users who switch languages must change the setting.
- Recognizing any language without a setting remains a [future direction](../features/terminals-agents-automation/voice-dictation.md#speech-language).
- A browser page loaded before this change sends no language, and the updated server rejects its recordings until it is reloaded.
