---
title: "Local streaming dictation with Nemotron 3.5 ASR"
description: "Chooses NVIDIA Nemotron 3.5 ASR Streaming 0.6B through sherpa-onnx for composer dictation, run on the Mew server. Compares accuracy, speed, memory, and licenses with Whisper, Qwen3-ASR, SenseVoice, and Korean-only models, and records the accuracy trade-off."
created: "2026-12-31"
decided: "2026-12-31"
status: "accepted"
applicationStatus: "Implemented and verified locally; production build and server restart remain separate."
partiallySupersededBy:
  - "0305-language-settings-in-one-place.md"
  - "0307-second-hearing-corrects-dictation.md"
---

## Context

The agent composer needs voice input that appears while the user speaks, runs locally, stays light, produces readable text, and carries no license risk. Mew runs on machines without a GPU, and its interface covers Korean, English, Chinese, and Japanese.

## Decision

- Use one model: [Nemotron 3.5 ASR Streaming 0.6B](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b), int8 ONNX, 320 ms chunks. [ADR 0305](0305-language-settings-in-one-place.md) later replaced the model's automatic language detection with a language setting, and [ADR 0306](0306-automatic-speech-language.md) added a more reliable detection.
- Run it on the server CPU with two threads through `sherpa-onnx-node` 2.0.4 in a separate process. Phones then need no model and no computing power.
- Download the model on first use from a pinned revision with pinned SHA-256 hashes. The hashes match the files in the official sherpa-onnx release archive. The repository and release archives contain only the runtime, about 36 MB per platform.

The [feature document](../features/terminals-agents-automation/voice-dictation.md) owns current behavior.

## Comparison

Character error rate on the same first 30 sentences of the Korean FLEURS test set, int8, CPU, Ryzen 5 9600X. "Words only" keeps the 20 sentences without digits or Latin letters, because models that spell out numbers lose points on the rest. Speed was measured while other work ran, so treat it as approximate. Longest wait is the longest single decoding step.

| Model | All | Words only | Live text | Compute / audio time | Longest wait | Memory | License |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Nemotron 3.5 Streaming, 320 ms | 9.2% | 5.5% | Yes | 0.11–0.27 (2 threads) | about 0.1 s | 1.0 GB | OpenMDW-1.1 |
| Whisper large-v3 turbo | 4.0% | 2.3% | No | 0.36 (4 threads) | 7.1 s | 2.2 GB | MIT |
| Qwen3-ASR 0.6B | 5.5% | 3.8% | No | 0.19 (4 threads) | 3.9 s | 2.7 GB | Apache-2.0 |
| SenseVoice Small (2024-07-17) | 7.5% | 4.1% | No | 0.02 (2 threads) | 0.4 s | 0.5 GB | FunASR 1.1 |

Over 100 sentences Nemotron scored 8.1%. These runs fixed the language to Korean; on the 560 ms variant, automatic detection raised the rate from 8.5% to 8.7%. In eight synthesized Korean sentences with English developer terms, Whisper and Qwen3-ASR kept most terms, while Nemotron garbled many of them.

## Rationale

- **Live text decides it.** Nemotron carries its state between chunks and never revises earlier output. The others transcribe finished recordings, so live text would mean decoding the same audio repeatedly.
- **It is not more accurate than Whisper.** Whisper leads on clean read speech. A [third-party comparison](https://huggingface.co/TARARARAK/korean-noisy-streaming-asr-0.6b) also puts streaming Whisper large-v3 ahead on Korean conversation, 15.2% to 19.1% for Nemotron at 80 ms chunks.
- **License.** OpenMDW-1.1 allows use, modification, and redistribution, including commercially, if the license and notices accompany copies. Mew does not redistribute the weights. sherpa-onnx is Apache-2.0.

## Alternatives

- **SenseVoice** is the lightest, but its license limits the model to "reference and learning purposes", can change automatically, and ends if a user disparages the model.
- **Korean-only fine-tunes** of Nemotron are more accurate in Korean but drop the other languages, and their AI Hub training data adds terms to review. TinyASR is GPL-3.0.
- **Browser speech recognition** sends audio to the browser vendor in Chrome and is missing in Firefox.
- **Running the model in the browser** would download 683 MB to every device.

## Consequences

- Dictation costs 683 MB of disk and about 1 GB of memory while in use and for five minutes after.
- A second pass with Qwen3-ASR after Stop could correct technical terms and numbers. It would add about 1 GB of disk and over 2 GB of memory, and would rewrite text the user may already have edited, so it is not included. [ADR 0307](0307-second-hearing-corrects-dictation.md) later added a second pass with a smaller model that leaves edited text alone.
- `sherpa-onnx-node` is an optional dependency. Platforms without a prebuilt package install Mew normally and lack dictation.
