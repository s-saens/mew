---
title: "Pre-upload media editing"
description: "Records image drawing and video speed controls in the shared media preparation dialog, browser verification, and remaining verification limits."
created: "2026-12-10"
updated: "2026-12-16"
---

# Pre-upload media editing

## Video speed (2026-12-16)

The [media preparation dialog](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#media-preparation) now lets users change video speed before upload. WebCodecs samples the selected source interval at the chosen speed and resamples audio. MediaRecorder captures playback at that speed.

Local Chromium checks with a generated WebM confirmed a 2× preview and a 1.505-second attachment from a 3.008-second source. A two-second selection produced four seconds at 0.5× and one second at 2× with matching audio. The MediaRecorder fallback produced both tracks at 3×. Media unit tests, the image dialog regression and TypeScript checks passed. Lint reported existing React warnings. No project build, deployment or physical-device test ran.

## Pre-upload image editing

The first version opened the shared drawing editor as a separate window from an edit button. The requirement was drawing and typing inside the compression dialog itself, so the editor now renders embedded (`context="attachment"`) as that dialog's image preview. The [agent input contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#media-preparation) describes the behavior and limits.

The browser regression draws a stroke in the dialog and attaches immediately, checking a single dialog, preserved dimensions, the stroke in the output, and attachment order; the error-boundary, drawing-tool, image-editing, and editor-paint browser tests also passed (21 in total). Layout was inspected in desktop and narrow Chromium screenshots with the application styles. No project build or deployment was run, and physical-device touch input was not verified.
