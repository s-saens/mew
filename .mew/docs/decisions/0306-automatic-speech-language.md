---
title: "Automatic speech language with a preferred-language stream"
description: "Makes automatic detection the default for dictation by running a stream fixed to the display language and a detecting stream side by side after each pause, and typing the one that understands more. Records why the model's own detection is not enough."
created: "2026-12-31"
decided: "2026-12-31"
status: "accepted"
applicationStatus: "Implemented and verified locally; production build and server restart remain separate."
partiallySupersedes:
  - "0305-language-settings-in-one-place.md"
---

## Context

[ADR 0305](0305-language-settings-in-one-place.md) named one language for every recording, because automatic detection had typed Chinese for a Korean speaker. The user then asked for dictation that follows whatever language is spoken. Text already typed cannot be taken back, so a wrong first guess is visible.

Tests with the installed model showed three limits of its own detection:

- Clear speech in Korean, English, Japanese, Chinese, and Spanish was always detected. Quiet or short Korean came out in another script in 6 of 138 clips, always at the start and with low confidence.
- A stream keeps the first language it settles on. English sentences after Korean were lost entirely, however long the pause.
- A stream opened in the middle of speech sometimes heard nothing at all: 3 of 54 clips, and none with half a second of silence in front. A stream with a fixed language could also go deaf after a pause and miss whole sentences.

## Decision

- Run a stream fixed to the preferred language, which is the display language. It types everything in that language as long as it hears it.
- At the start and after every second without words, open a second stream that detects the language, and replay the audio since the last word to it.
- Type the preferred language as soon as both streams agree on it. Otherwise collect about four confident tokens, which takes about half a second, and compare the sums of token probabilities. The preferred stream wins with at least 75% of the best sum; if it loses, the winning stream types until the next pause.
- Drop a stray foreign syllable whose average probability is below one half.
- Use the same procedure for a fixed language, with a second stream in that language, so a deaf stream is replaced there too.
- Make automatic detection the default for **Voice input** in place of "same as display". The 16 fixed languages remain for speech that is still misjudged.
- Allow three simultaneous speakers instead of four.

## Alternatives and rationale

- **The model's detection alone.** It needs only one stream, but it brings back the reported failure and cannot follow a change of language.
- **A separate language identification model.** It adds a download and still needs seconds of audio. The recognizer's own probabilities already separate the languages: in test clips the spoken language had at least 81% of the best sum and a wrong one at most 72%, with two exceptions on each side.
- **Always run both streams.** It would catch a change without a pause, at twice the computation all the time.
- **Rewrite typed text after a wrong guess.** The user may already have edited it.

## Results

Character error rate on public FLEURS recordings, six sentences per row, joined in threes with pauses of 1 to 1.5 seconds. The fixed column is the previous single stream, set to the spoken language. Samples this small show no difference of a few points, but they do show lost sentences.

| Spoken | Preferred | Fixed, one stream | Automatic |
| --- | --- | --- | --- |
| Korean | Korean | 5.8% | 5.8% |
| Korean | Japanese | not measured | 7.5% |
| English | English | 39.2% | 19.7% |
| English | Korean | 18.7% | 25.4% |
| Japanese | Korean | 22.5% | 18.5% |
| Chinese | Korean | 19.6% | 15.6% |
| Spanish | English | 10.4% | 6.6% |

On one of the English recordings, where the single fixed stream had missed a sentence, the new procedure lowered the error rate from 43.7% to 7.4% in both modes.

## Consequences

- Speech in another language appears about half a second later at the start of each utterance. The preferred language keeps its speed.
- A few foreign words without a pause around them are still transcribed by the current stream, so they can be missing or spelled in the wrong script.
- Rarely, the first words after a change of language are wrong or come out in a third language.
- Pauses cost two or three times the computation of continuous speech. With four speakers the last words came more than six seconds after Stop on a Ryzen 5 9600X, hence the lower limit.
