---
title: "Pre-upload image editing"
description: "Records the drawing canvas merged into the agent media preparation dialog, browser verification, and remaining verification limits."
created: "2026-12-10"
updated: "2026-12-10"
---

# Pre-upload image editing

The first version opened the shared drawing editor as a separate window from an edit button. The requirement was drawing and typing inside the compression dialog itself, so the editor now renders embedded (`context="attachment"`) as that dialog's image preview. The [agent input contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#media-preparation) describes the behavior and limits.

The browser regression draws a stroke in the dialog and attaches immediately, checking a single dialog, preserved dimensions, the stroke in the output, and attachment order; the error-boundary, drawing-tool, image-editing, and editor-paint browser tests also passed (21 in total). Layout was inspected in desktop and narrow Chromium screenshots with the application styles. No project build or deployment was run, and physical-device touch input was not verified.
