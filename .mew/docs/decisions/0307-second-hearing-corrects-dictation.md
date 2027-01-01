---
title: "A second model corrects dictated text"
description: "Adds Cohere Transcribe 2.0 Nano as a local second pass that hears each finished passage of a dictation again and replaces the live text. Records why louder audio and other microphone settings do not help quiet speech, the measured error rates, and the limits."
created: "2027-01-01"
decided: "2027-01-01"
status: "accepted"
applicationStatus: "Implemented and verified locally; production build and server restart remain separate."
partiallySupersedes:
  - "0304-local-streaming-dictation.md"
partiallySupersededBy:
  - "0308-dictation-settings-and-gpu.md"
---

## Context

Users reported that dictation loses much of its accuracy when they speak quietly, and that it sometimes types sentences without meaning. [ADR 0304](0304-local-streaming-dictation.md) had left out a correcting second pass, because Qwen3-ASR needed over 2 GB of memory and rewriting could touch text the user had edited.

## Decision

- Keep the live model and its text. When the speaker pauses for a second, or stops, let Cohere Transcribe 2.0 Nano hear that passage again on the server, and replace the typed passage with its result.
- Replace a passage only if it still reads exactly as it was typed. Each replacement is its own undo step.
- Cut speech without a pause within 16 seconds, at the longest gap between words and there at the quietest moment. Word times alone are up to half a second late and cut into the next word.
- Add silence to every passage until it is twice as long. sherpa-onnx 2.0.4 stops this model after six tokens per second of audio, ignores the option that should change that, and so dropped the ends of sentences spoken without a break. A result that still reaches the limit is discarded.
- Download the second model (555 MB) in the background of the first recording that lacks it. Until then, and after a failed download, dictation works without correction.
- Use it only on machines with at least 6 GB of memory. There is no setting. ([ADR 0308](0308-dictation-settings-and-gpu.md) later added one.)
- Leave the microphone settings as they are.

## Evidence

Six sentences of the Korean FLEURS test set with constant room noise, played into Chrome as its microphone at three volumes. Character error rate; the sample is small, so differences of a few points mean little.

| Speech level | Live model | Qwen3-ASR 0.6B | Cohere 2.0 Nano, whole recording | Live text after correction |
| --- | --- | --- | --- | --- |
| Normal (−26 dBFS) | 7.0% | 3.8% | 2.2% | 2.2% |
| Quiet (−50 dBFS) | 13.5% | 9.2% | 3.8% | 4.3% |
| Faint (−56 dBFS) | 15.1% | 10.3% | 4.3% | 5.4% |

The last column comes from real-time recordings through the server, before silence was added. Single passages give the model less context than the whole recording.

- **Volume is not the cause.** Without noise, the live model read speech 30 dB quieter equally well, 4.6% against 4.8%. With noise, amplifying the recording by 15 to 28 dB changed nothing. What quiet speech lacks is distance from the noise.
- **Microphone settings give no clear answer.** Without Chrome's noise suppression and gain, quiet speech improved from 13.5% to 8.1%, and faint speech got worse, from 15.1% to 21.6%. After correction the difference mostly disappears.
- **Meaningless text.** For one quiet synthesized sentence the live model typed "인상문서 Hát témára nem csamat jogalom humani tara". The second model returned the sentence without an error.
- **No invented text.** Silence, noise, and key clicks gave an empty result.
- **Language.** Told Korean or English, the model still wrote German, English, Spanish, French, Japanese, Chinese, Vietnamese, and Korean recordings in their own language, with small errors at most. The preferred language is therefore always used, which also repairs Korean that the live model took for another language. Russian came out as nonsense.

## Alternatives

- **Qwen3-ASR or Whisper turbo as the second model.** Qwen3-ASR was less accurate here, about four times slower, and took 2.4 to 2.9 GB. Whisper needed 7 seconds for one sentence in ADR 0304.
- **The maintainer's export of the same model** is 1.8 GB. The chosen export is a community conversion with pinned revision and hashes. Its decoder avoids an operator that wrote garbage on arm64.
- **A language model that edits the text.** It would send the text to a provider and use the account's quota, and it can only guess what was said.
- **Only the accurate model, without live text.** Words would appear only after each pause.

## Consequences

- Text the user has read may change up to a few seconds later.
- While dictating and for five minutes after, memory use rises from about 1 GB to about 2 GB.
- After Stop, one speaker waited 0.5 to 1 second for the last words and their correction on a Ryzen 5 9600X. Three simultaneous speakers fell up to 6 seconds behind after 20 seconds of speech, with and without correction. A correction that takes more than five seconds is dropped.
- Russian, Ukrainian, Turkish, and Hindi are not corrected. Turkish spoken under automatic detection can be corrected wrongly; choosing Turkish as the speech language prevents that.
