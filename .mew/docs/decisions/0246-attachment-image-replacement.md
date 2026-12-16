---
title: "Save managed image edits in place"
description: "Defines the explicit upload replacement option, supported folders and formats, access checks, and fallback to updating an attachment reference."
status: "accepted"
created: "2026-12-15"
---

# 0246. Save managed image edits in place

## Context

The preview pencil previously exported a separate PNG and changed one link or tag. The original remained unchanged, so other references showed the old image.

## Decision

Use the [shared preparation dialog](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#media-preparation) in agent input and Hotview. Only an explicit save can supply `replaceAsset` to `/upload-into`. Bind the target to the upload session and require write access to the directory and target. Accept an existing regular PNG, JPEG or WebP file directly under `assets`, `.mew/temp/assets` or `.mew/assets` with a matching upload MIME type. Stage the upload beside the target and rename it over the original. Leave Git staging to the user.

## Alternatives and rationale

Automatic replacement on a filename collision would overwrite unrelated uploads. Always exporting WebP would break the format expected by existing PNG and JPEG paths. Encode in the original format for supported images. Keep separate uploads and update the selected reference for other formats, videos and unmanaged sources.

## Consequences

Every reference reads the changed file on reload. Text undo cannot recover previous bytes. PNG encoding is lossless, so resizing is the effective size control for an existing PNG. Ordinary uploads retain their collision handling.
