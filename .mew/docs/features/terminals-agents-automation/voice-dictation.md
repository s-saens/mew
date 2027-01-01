---
id: "mew-agents-voice-dictation"
parent: "mew-agents"
title: "Voice Dictation"
status: "implemented"
created: "2026-12-31"
updated: "2027-01-01"
files: ["shared/dictation.ts", "server/dictation.ts", "server/dictation-setup.ts", "server/dictation-model.ts", "server/onnx-convolution.ts", "server/zip-files.ts", "server/dictation-worker.ts", "server/dictation-transcriber.ts", "server/dictation-corrector.ts", "server/korean-numbers.ts", "src/utils/dictation.ts", "src/utils/dictation-capture.js", "src/hooks/use-dictation.ts", "src/utils/dictation-language.ts", "src/components/language-settings.tsx", "src/components/dictation-settings.tsx", "src/components/agent-dictation-button.tsx", "src/components/AgentPanel.tsx"]
commits: []
description: "Microphone button in the agent composer that streams speech to a local model on the Mew server and types recognized text at the caret. Covers the level-driven icon, Send as Stop, first-use model download, automatic language detection and the speech language setting, correction of finished passages by a second model, the speech recognition settings with model choice and NVIDIA GPU support, keyboard dismissal on phones, the dictation WebSocket protocol, the recognition process lifetime, text tidying, limits, and measured accuracy and speed."
상위파일:
  - "MOC.md"
  - "_terminals-agents-automation.md"
---

## Requirements

- Dictate into the agent composer without sending audio to an outside service.
- Show recognized text in the composer while the user is still speaking.
- Correct what was misheard, above all quiet speech, without touching text the user has edited.

### Boundaries and limitations

- The agent composer and its queue editor have the microphone. The editor's `/voice` block is a separate feature that saves an [audio file](../document-code-media-editing/links-file-references-and-attachments.md).
- The browser needs HTTPS or localhost to open a microphone. The demo hides the button because it has no server.
- The device running Mew needs a prebuilt runtime: Linux, macOS, or Windows on x64 or arm64. Termux has none, so the button reports that recognition is unsupported and downloads nothing.
- The live text spells out Korean numbers and often mishears English technical terms inside Korean sentences. Correction fixes most numbers and many terms. Single small numbers such as "세 개" and "백 명", and numbers without a unit, stay words.
- Machines with less than 6 GB of memory do not correct unless the user chooses a model. Ukrainian is never corrected, and Russian, Turkish, and Hindi only by Qwen3-ASR.
- A GPU is used only on Linux x64, including WSL, with an NVIDIA card, and only for live recognition.
- To change languages while recording, the speaker needs to pause for about a second. A few foreign words inside a sentence can be missing or spelled in the wrong script.

### Related documents

- [ADR 0304: local streaming dictation](../../decisions/0304-local-streaming-dictation.md) owns the model choice and comparison.
- [ADR 0306: automatic speech language](../../decisions/0306-automatic-speech-language.md) owns the detection method and its measurements.
- [ADR 0307: a second model corrects dictated text](../../decisions/0307-second-hearing-corrects-dictation.md) owns the correction model and its measurements.
- [ADR 0308: dictation settings and GPU](../../decisions/0308-dictation-settings-and-gpu.md) owns the GPU files, their measurements, and why correction stays on the CPU.
- [Terminal and agent usage](../../../../docs/guides/terminal-agents.md#dictate-a-message)

## Detailed behavior

### Composer controls

The microphone sits between the clock and Send. Click it to record immediately. While recording:

- The microphone becomes five small bars. Their height and a slight horizontal shake follow the input level; silence keeps them still. Reduced motion removes the shake and keeps the bars.
- Send becomes Stop, and `Ctrl+Enter` stops too, so a half-finished sentence is never sent. Clicking the bars also stops.
- Recognized text is typed at the caret. The user can move the caret or edit during dictation. A space separates the first words from existing text.

On touch devices, starting to record removes focus from the current input so the on-screen keyboard closes. The caret position stays, recognized text still lands there, and neither the text nor Stop brings the keyboard back. Desktop focus is unchanged.

Stop closes the microphone at once, waits for the last words and their correction, then restores Send. Dictation never sends the message.

One microphone is active per window: starting in another composer stops the first. Hiding the panel stops recording. Switching between the draft and a queued message, or closing the tab, discards words that have not arrived.

### First use

The first click on a server without the model starts a 683 MB download and turns the microphone off. The button shows the percentage. The user clicks again when it returns to a microphone. The download continues if the browser closes, and simultaneous users share it. Files land in `DATA_DIR/models/`; the folder gets its final name only after every file matches its pinned SHA-256. An interrupted download starts over.

The correction model (555 MB by default) follows in the background of the next recording and blocks nothing. The settings show its progress. A failed download is logged on the server and tried again with a later recording or from the settings.

### Settings

**Settings → Speech recognition** is shown with agent access and hidden in the demo.

| Setting | Choices | Scope |
| --- | --- | --- |
| Spoken language | The same value as **Settings → Language → Voice input** | Browser |
| Correction model | Cohere Nano (recommended), Qwen3-ASR, or no correction | Server |
| Live recognition runs on | CPU only, or GPU | Server |

- `GET` and `PUT /api/dictation/settings` read and save the server choices in `DATA_DIR/dictation-settings.json`. Saving starts the missing downloads at once, and saving the same values again retries what failed.
- The list below shows every file set the choices need with its size, progress, or failure. Files of earlier choices stay on disk.
- A change applies to the next recording that starts while nobody else is recording. Until all files of a choice have arrived, the CPU is used, or the text stays uncorrected.
- GPU is disabled with a reason when `nvidia-smi` reports no card, or one older than the GTX 16 series, or a driver below 580.
- If the GPU cannot be loaded, or the process dies while using it, the next recording uses the CPU and the settings say so. Saving or a server restart tries the GPU again.

`server/dictation-setup.ts` owns the choices, the downloads, and how the recognition process is started.

### Speech language

**Settings → Language → Voice input** detects the language by default and offers 16 fixed languages that the model transcribes without fine-tuning. The browser stores the choice in `mew:dictation-language` and sends it with each recording, so a change applies from the next one. Any other stored value, including the former "same as display", means detection.

With detection, the display language is the preferred one:

- Speech in the preferred language is typed as fast as with a fixed setting. Foreign terms inside such a sentence stay in its transcription.
- Speech in another language appears about half a second later at the start of each utterance, once the evidence is clear. It continues without delay until a pause.
- After a second without recognized words, the next words may be in any language. Audio since the last word is replayed, so nothing said meanwhile is lost.
- Faint speech goes to the preferred language unless another one is clearly understood better. A stray sound that the model itself doubts types nothing.

`Transcriber` in `server/dictation-transcriber.ts` compares up to three streams of the one loaded model: one fixed to the preferred language, one new after each pause, and the one that took over before. A fixed language uses the same comparison with only that language, because a single stream can miss whole sentences after a pause.

### Correction

When the speaker pauses for a second, or stops, a second model hears that passage again and its result replaces the typed text. Passages of an uninterrupted speaker end within 16 seconds, at the longest gap between words.

- The replacement happens only if the passage still reads exactly as typed. It keeps the caret, the focus, and the on-screen keyboard as they are, and undo brings the live text back.
- Text dictated after the user moves the caret above the first dictated word stays uncorrected.
- The audio of a passage reaches back to the previous one, up to six seconds before its first typed word. Faint words that the live model missed there can appear.
- A result that reaches the model's output limit is discarded, because its end is missing. Added silence keeps normal speech away from the limit.
- After Stop, a correction that takes longer than five seconds is dropped and the live text stays.
- Qwen3-ASR takes some single short words, such as "네", for Chinese. Chinese or Japanese characters never replace text without any.
- `writeKoreanNumbers` turns Korean numbers into digits in the text of either model: dates, times, decimals, versions, and amounts with a known unit. Qwen3-ASR spells almost all of them out, Cohere some. Amounts of 10,000 or more keep 만, 억, and 조, as in "3만 5000원". Words that only look like a number stay, because a unit or a neighboring date or time has to settle the meaning.

`Transcriber` decides where passages end, `server/dictation-corrector.ts` decides what may be replaced, and the recognition process runs the passages of all speakers one after another beside live recognition.

### Recognition

The browser sends 50 ms frames of mono 16-bit PCM over `/api/dictation/ws`, at 16 kHz or at the device rate where the browser cannot resample. Access requires the `agent` permission. The server passes audio to one child process that holds both models, so decoding never blocks the server. Audio is not stored.

| Client | Server |
| --- | --- |
| `start` with `sampleRate`, `language`, and optional `detect`, binary PCM, `stop` | `text` with only the added characters, `revise` with a typed passage as `before` and its correction as `after`, `done`, `download` with `percent`, `installed`, `error` with `unsupported`, `download`, `busy`, or `failed` |

- The process starts with the first dictation and exits after five idle minutes, which frees about 2 GB with Cohere, 3 GB or more with Qwen3-ASR, or 1 GB without correction. On a GPU, live recognition holds about 3.8 GB of its memory.
- Three people can dictate at once. A client that sends nothing for 30 seconds is disconnected.
- If the process dies, active dictations report a failure and the next one starts a new process.

The model adds punctuation, spacing, and capitalization. `tidyTranscript` then removes standalone hesitation sounds such as "음", "어", and "um", and repeated spaces. It keeps ambiguous words such as "그". Spaces between Chinese characters are removed too. The live transcript only grows; only a correction changes text already typed. Corrected text is tidied the same way.

## Verification

Checked locally on 2026-12-31 and, for correction, on 2027-01-01 with a Ryzen 5 9600X, on the CPU unless noted. The production build, a server restart, physical phones, macOS, Windows, and the iOS app remain unchecked.

- `server/dictation-transcriber.test.ts`: when words are typed or held back, language changes, wrong guesses, stray sounds, deaf streams, Stop, and where passages end, with scripted streams.
- `server/dictation-corrector.test.ts`: which corrections are used.
- `server/korean-numbers.test.ts`: numbers that become digits and ordinary words that stay. A run over 2.7 million characters of Korean text in this repository changed nothing but that test.
- `server/dictation.test.ts`: tidying, download verification, the background download of the correction model, changed settings, the CPU taking over from a GPU, stream separation, process replacement, limits, authorization.
- `server/dictation-ui.test.ts`: button order, level, caret insertion, corrections that replace typed passages and spare edited ones, Stop shortcut, keyboard dismissal, speech language, download state, and permission failure at 1100 px and 390 px.
- `server/dictation-gpu-files.test.ts`: unpacking the GPU libraries and replacing the convolutions.
- `server/dictation-settings-ui.test.ts`: choices, download progress, failure and retry, and an unusable GPU at 1100 px and 390 px.
- `server/language-settings-ui.test.ts`: the language choices and their storage.
- Real models through the server on an RTX 5060 Ti under WSL2: one and three speakers on the GPU, Qwen3-ASR as the correction model, and the CPU taking over when the CUDA files could not be loaded. The installer ran on the real files, served from a local copy. Other cards and native Linux remain unchecked.
- Real model with detection and Korean preferred: 43 faint Korean clips of 1.5 to 2.5 seconds returned no other script, eight Korean sentences with English developer terms came out as with fixed Korean except for one word, and three recordings that change between five languages kept every sentence. One of the three also got a run of Thai letters at a change. [ADR 0306](../../decisions/0306-automatic-speech-language.md#results) has the error rates.
- Both real models through the server in real time: corrections lowered the error rate from 7.0% to 2.2% for normal and from 15.1% to 5.4% for faint speech. [ADR 0307](../../decisions/0307-second-hearing-corrects-dictation.md#evidence) has the method and limits. The last correction arrived 0.5 to 1 second after Stop.
- Headless Chromium with a recorded sentence as its microphone, the production security headers, and the real model: text appeared while speaking and the last words arrived 0.3 seconds after Stop.
- Before correction was added, three simultaneous real-time speakers got their last words 0.7 to 2.5 seconds after Stop while other work ran, and a single one after 0.5 seconds. Slower CPUs were not tested.
- Before detection was added, a four-minute continuous stream ran at 0.21 times real time on two threads and never rewrote earlier text.
