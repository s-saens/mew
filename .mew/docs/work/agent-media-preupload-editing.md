---
title: "Pre-upload media editing"
description: "Records compressed photo and video previews, original comparison, touch alignment under workspace zoom, image drawing, and video speed controls in the shared media preparation dialog, with browser checks and device limits."
created: "2026-12-10"
updated: "2026-12-24"
---

# Pre-upload media editing

## Compressed video preview (2026-12-24)

The [media preparation dialog](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#media-preparation) now shows video at the selected compression. It previously played the source file, so quality changes were visible only after attaching. A settings change pauses playback, shows the frame under the playhead through the real encoder and decoder, and encodes the complete video in the background. Attach reuses that encode.

The frame preview encodes one preceding frame before the requested one. On a generated 720p clip at 40% quality, this took 0.3–0.6 seconds and its similarity to the source was within about 2 dB PSNR of the complete encode. Six preceding frames took 0.8–2.0 seconds without a consistent improvement. Encoding the frame alone was faster but looked better than the final file at one of two positions. The complete four-second clip took about 11 seconds in headless Chromium with software encoding.

A Chromium regression covers the pause and playhead, the held picture during a change, similarity to the final frame, original comparison, speed mapping, trimming and attaching mid-encode. The real-time fallback without WebCodecs and physical devices were not checked. No project build or deployment ran.

## Photo comparison (2026-12-21)

The [media preparation dialog](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#media-preparation) renders the compressed image inside the drawing canvas. The previous comparison overlay covered the toolbar and changed the image position. The editor now keeps selection handles above the preview and displays live edits while the next image encodes. Tool groups, a filled rotation handle and paired sliders distinguish drawing actions from compression settings.

Local Chromium checks at 390px and 1100px covered switching views and matching canvas bounds. Screenshots were inspected at both widths. Physical touch devices and deployment were outside this check.

## Touch alignment in the image preview (2026-12-18)

At 90% workspace zoom, a stroke in the mobile preview started 12 CSS pixels left and 18 pixels above the touch point. The [drawing editor](../features/terminals-agents-automation/agent-drawing-editor.md#workspace-and-grid) now accounts for workspace zoom before mapping a gesture into the drawing.

The new Chromium regression failed before the fix. At 390px wide and 90% and 125% workspace zoom, both ends of the live and completed stroke landed within one CSS pixel of the simulated touches. All 50 tests in the drawing model, tools, image editing, media preparation, and editor paint suites passed. TypeScript passed and scoped lint reported three hook dependency warnings.

A separate agent drawing test timed out at `server/agent-drawing-ui.test.ts:305` because the composer controls intercepted a click after attachment. The unchanged baseline failed at the same step. No physical phone test, build, or deployment ran.

## Video speed (2026-12-16)

The [media preparation dialog](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#media-preparation) now lets users change video speed before upload. WebCodecs samples the selected source interval at the chosen speed and resamples audio. MediaRecorder captures playback at that speed.

Local Chromium checks with a generated WebM confirmed a 2× preview and a 1.505-second attachment from a 3.008-second source. A two-second selection produced four seconds at 0.5× and one second at 2× with matching audio. The MediaRecorder fallback produced both tracks at 3×. Media unit tests, the image dialog regression and TypeScript checks passed. Lint reported existing React warnings. No project build, deployment or physical-device test ran.

## Pre-upload image editing

The first version opened the shared drawing editor as a separate window from an edit button. The requirement was drawing and typing inside the compression dialog itself, so the editor now renders embedded (`context="attachment"`) as that dialog's image preview. The [agent input contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#media-preparation) describes the behavior and limits.

The browser regression draws a stroke in the dialog and attaches immediately, checking a single dialog, preserved dimensions, the stroke in the output, and attachment order; the error-boundary, drawing-tool, image-editing, and editor-paint browser tests also passed (21 in total). Layout was inspected in desktop and narrow Chromium screenshots with the application styles. No project build or deployment was run, and physical-device touch input was not verified.
