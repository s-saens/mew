---
title: "Dictation settings with a choice of model and device"
description: "Adds Settings > Speech recognition with the correction model, CPU or NVIDIA GPU, and download states. Records why only live recognition runs on the GPU, the replaced convolutions that make it fast, where the CUDA files come from, and how the CPU takes over."
created: "2027-01-01"
decided: "2027-01-01"
status: "accepted"
applicationStatus: "Implemented and verified locally on WSL2 with an RTX 5060 Ti; production build and server restart remain separate."
partiallySupersedes:
  - "0307-second-hearing-corrects-dictation.md"
related:
  - "0304-local-streaming-dictation.md"
  - "0305-language-settings-in-one-place.md"
---

## Context

Dictation ran on the CPU only and chose its models by itself. The user asked for GPU support and for a settings category of its own, where the model and a CPU-only mode can be chosen.

## Decision

- Add **Settings → Speech recognition** with the spoken language, the correction model, the device for live recognition, and the state of every download. The spoken language is the same browser setting as in **Settings → Language**, where it also stays.
- Keep the other choices per server in `DATA_DIR/dictation-settings.json`, because all speakers share one recognition process. Without a saved choice, everything works as before: CPU, and correction with Cohere on machines with at least 6 GB of memory. This replaces "There is no setting" in [ADR 0307](0307-second-hearing-corrects-dictation.md).
- Offer Qwen3-ASR 0.6B as the other correction model. It is less accurate for Korean but also knows Russian, Turkish, and Hindi.
- On a GPU, run live recognition with the full-precision version of the same model. Correction stays on the CPU.
- Support NVIDIA cards on Linux x64, including WSL, from compute capability 7.5 and driver 580. That is what CUDA 13 and cuDNN 9 need.
- Install the CUDA files only when the user chooses the GPU. Use the CPU until they are complete, and again when the GPU does not work.

## How the GPU is used

`sherpa-onnx-node` has a CPU-only ONNX Runtime. Its maintainer publishes the same version, 1.28.2, built for CUDA 13. Mew downloads that build and four NVIDIA libraries from PyPI, all pinned by hash, into `DATA_DIR/models/`. Only the recognition process loads them, through `LD_PRELOAD`. No package in `node_modules` changes, and no CUDA installation is needed.

The published full-precision model was unusable on the GPU. Its 24 depthwise convolutions took about 10 ms each in cuDNN, more than three quarters of the total time. After the download, `server/onnx-convolution.ts` replaces them in the model file with Gather, Mul, and ReduceSum, which compute the same sum.

## Evidence

Measured on a Ryzen 5 9600X with an RTX 5060 Ti under WSL2, with two CPU threads.

| Live model, 20 seconds of speech | Time |
| --- | --- |
| CPU, int8 (default) | 4.3 s |
| GPU, int8 | 8.6 s |
| GPU, full precision as published | 45 s |
| GPU, full precision with replaced convolutions | 1.9 s |

The published and the changed model returned the same text. Through the server, three simultaneous speakers got their last correction 0.7 to 0.8 seconds after Stop, where the CPU fell up to 6 seconds behind. The GPU held about 3.8 GB.

| Correction on the GPU | Result |
| --- | --- |
| Cohere Nano, int8 | 571 ms instead of 340 ms on the CPU for a 5-second passage |
| Cohere Nano, full precision | sherpa-onnx 2.0.4 cannot run the published file |
| Qwen3-ASR 1.7B, fp16 | 3 to 5 s for passages of 17 to 21 seconds and about 8 GB of GPU memory; error rates of 4.3%, 4.3%, and 9.2% for normal, quiet, and faint speech, no better than Cohere Nano on the CPU |

## Alternatives

- **Other CUDA options.** A different convolution search, padding direction, and memory layout brought the published model to 2.5 seconds for 3 seconds of speech at best.
- **Hosting a changed model.** Mew would have to publish and maintain a 2.6 GB file.
- **A GPU switch without a download.** The npm package cannot use a GPU, and its GPU builds are not on npm.

## Consequences

- Choosing the GPU downloads 3.8 GB. The files take about 4.4 GB on disk, and Mew does not delete them when the choice changes.
- The CPU model remains installed as the fallback.
- A new `sherpa-onnx-node` version with another ONNX Runtime needs matching GPU files.
- macOS, Windows, AMD, and Intel GPUs are not supported.
