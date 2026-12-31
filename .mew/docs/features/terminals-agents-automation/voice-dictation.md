---
id: "mew-agents-voice-dictation"
parent: "mew-agents"
title: "Voice Dictation"
status: "implemented"
created: "2026-12-31"
updated: "2026-12-31"
files: ["shared/dictation.ts", "server/dictation.ts", "server/dictation-model.ts", "server/dictation-worker.ts", "src/utils/dictation.ts", "src/utils/dictation-capture.js", "src/hooks/use-dictation.ts", "src/utils/dictation-language.ts", "src/components/language-settings.tsx", "src/components/agent-dictation-button.tsx", "src/components/AgentPanel.tsx"]
commits: []
description: "Microphone button in the agent composer that streams speech to a local model on the Mew server and types recognized text at the caret. Covers the level-driven icon, Send as Stop, first-use model download, the speech language setting, keyboard dismissal on phones, the dictation WebSocket protocol, the recognition process lifetime, text tidying, limits, and measured accuracy and speed."
상위파일:
  - "MOC.md"
  - "_terminals-agents-automation.md"
---

## Requirements

- Dictate into the agent composer without sending audio to an outside service.
- Show recognized text in the composer while the user is still speaking.

### Boundaries and limitations

- The agent composer and its queue editor have the microphone. The editor's `/voice` block is a separate feature that saves an [audio file](../document-code-media-editing/links-file-references-and-attachments.md).
- The browser needs HTTPS or localhost to open a microphone. The demo hides the button because it has no server.
- The device running Mew needs a prebuilt runtime: Linux, macOS, or Windows on x64 or arm64. Termux has none, so the button reports that recognition is unsupported and downloads nothing.
- The model spells out Korean numbers and often mishears English technical terms inside Korean sentences.
- One recording recognizes one language. Speech in another language can produce no text.

### Related documents

- [ADR 0304: local streaming dictation](../../decisions/0304-local-streaming-dictation.md) owns the model choice and comparison.
- [Terminal and agent usage](../../../../docs/guides/terminal-agents.md#dictate-a-message)

## Detailed behavior

### Composer controls

The microphone sits between the clock and Send. Click it to record immediately. While recording:

- The microphone becomes five small bars. Their height and a slight horizontal shake follow the input level; silence keeps them still. Reduced motion removes the shake and keeps the bars.
- Send becomes Stop, and `Ctrl+Enter` stops too, so a half-finished sentence is never sent. Clicking the bars also stops.
- Recognized text is typed at the caret. The user can move the caret or edit during dictation. A space separates the first words from existing text.

On touch devices, starting to record removes focus from the current input so the on-screen keyboard closes. The caret position stays, recognized text still lands there, and neither the text nor Stop brings the keyboard back. Desktop focus is unchanged.

Stop closes the microphone at once, waits for the last words, then restores Send. Dictation never sends the message.

One microphone is active per window: starting in another composer stops the first. Hiding the panel stops recording. Switching between the draft and a queued message, or closing the tab, discards words that have not arrived.

### First use

The first click on a server without the model starts a 683 MB download and turns the microphone off. The button shows the percentage. The user clicks again when it returns to a microphone. The download continues if the browser closes, and simultaneous users share it. Files land in `DATA_DIR/models/`; the folder gets its final name only after every file matches its pinned SHA-256. An interrupted download starts over.

### Speech language

**Settings → Language → Voice input** follows the display language by default and offers 16 languages that the model transcribes without fine-tuning. The browser stores the choice in `mew:dictation-language` and sends it with each recording, so a change applies from the next one.

The model can detect the language itself, but it misjudges some speech: quiet, short Korean came out in another script in testing, and a user got Chinese. Mew therefore always names the language ([ADR 0305](../../decisions/0305-language-settings-in-one-place.md)).

**Future direction:** recognize any spoken language without a setting. It needs a detector that is reliable on the first second of speech, or a second stream that takes over when the chosen language yields nothing. It is not implemented.

### Recognition

The browser sends 50 ms frames of mono 16-bit PCM over `/api/dictation/ws`, at 16 kHz or at the device rate where the browser cannot resample. Access requires the `agent` permission. The server passes audio to one child process that holds the model, so decoding never blocks the server. Audio is not stored.

| Client | Server |
| --- | --- |
| `start` with `sampleRate` and `language`, binary PCM, `stop` | `text` with only the added characters, `done`, `download` with `percent`, `installed`, `error` with `unsupported`, `download`, `busy`, or `failed` |

- The process starts with the first dictation and exits after five idle minutes, which frees about 1 GB.
- Four people can dictate at once. A client that sends nothing for 30 seconds is disconnected.
- If the process dies, active dictations report a failure and the next one starts a new process.

The model adds punctuation, spacing, and capitalization. `tidyTranscript` then removes standalone hesitation sounds such as "음", "어", and "um", and repeated spaces. It keeps ambiguous words such as "그". The transcript only grows, so text already typed never changes.

## Verification

Checked locally on 2026-12-31 with a Ryzen 5 9600X, CPU only. The production build, a server restart, physical phones, macOS, Windows, and the iOS app remain unchecked.

- `server/dictation.test.ts`: tidying, download verification, stream separation, process replacement, limits, authorization.
- `server/dictation-ui.test.ts`: button order, level, caret insertion, Stop shortcut, keyboard dismissal, speech language, download state, and permission failure at 1100 px and 390 px.
- `server/language-settings-ui.test.ts`: the language choices and their storage.
- Real model, 40 Korean clips of 2.5 seconds with lowered volume and added noise: automatic detection returned one in Cyrillic; fixed Korean returned none in another script. Two English sentences under fixed Korean, and two Korean sentences under fixed English, returned no text.
- Headless Chromium with a recorded sentence as its microphone, the production security headers, and the real model: text appeared while speaking and the last words arrived 0.3 seconds after Stop.
- Four simultaneous real-time streams each finished within 0.5 seconds of Stop. Slower CPUs were not tested.
- A four-minute continuous stream ran at 0.21 times real time on two threads and never rewrote earlier text.
