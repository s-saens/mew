---
title: "Attachment upload progress"
description: "Records per-file upload progress, the shared PercentIndicator, large-file transfers, repeated agent attachment filenames, portable document uploads, and link updates after file moves."
created: "2026-11-10"
updated: "2026-12-02"
---

## Purpose and result

On November 10, the editor and agent input began showing how far each attachment upload had progressed, including images, video, audio, and other files. Each pending upload displayed a percentage during transfer and remained pending while the server responded. Agent attachment tags kept their circular spinner. Current behavior belongs to the [editor attachment contract](../features/document-code-media-editing/links-file-references-and-attachments.md) and [agent input contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md).

## Verification and limits

The direct and remote transfer and editor tests passed locally (19 tests). The isolated Chromium agent composer test passed (50 tests) without starting a server. `npm run build` and `npm run lint` passed; lint reported warnings. `npm run check:docs` found no errors in 780 descriptions but failed on 38 existing link errors, including missing MOC and decision README targets and an asset link in a separate task document. Real-device upload behavior remains unverified. No server lifecycle operation or deployment was performed; the build updates `dist/`, which an existing server may serve.

## PercentIndicator (2026-11-18)

The editor and agent input now share the [PercentIndicator](../development/ui-recovery-feedback.md#percent-indicator) to show upload progress in a compact ring. The ring keeps its center clear and fills clockwise with the theme accent.

The focused Chromium and upload tests passed (54 tests). The composer test checked 0%, 47%, and 100% while pending and the file icon after completion, at desktop and mobile viewport widths in both themes. `npm run build` passed, including TypeScript checks. `npm run lint` passed with warnings. Documentation checks found no description errors and reproduced the 39 existing link errors. Physical-device verification and deployment remain pending.

## Large project uploads (2026-11-30)

The previous 25 MiB limit rejected video attachments after the progress indicator could already show 100%. The workspace now checks the original selected file before starting the upload. The owner can continue with a file over 1 GB or cancel it. Direct, Mewlink, and native clients save large files through a sequence of bounded requests. [Owner upload decision](../decisions/0229-large-project-uploads.md).

An isolated workspace received a 1,000,000,001-byte file through the project upload client in 120 requests. Its SHA-256 matched the source, and the upload staging directory was empty after completion. Desktop and mobile-width Chromium tests used synthetic file sizes to verify that a 1 GB file uploads without prompting, canceling a larger file sends no bytes, and confirming proceeds. The server regressions cover byte order, duplicate final requests, destination and account checks, cancellation, and cleanup of idle parts.

The build, type checks, upload and transport tests, editor and explorer regressions, and lint passed locally. Lint reported warnings. The repository documentation check validated 807 descriptions and reported 38 link errors in other files (37 missing targets and one absolute API link). The full-size transfer used local HTTP. Physical-device and full-size Mewlink transfers remain unverified. Deployment and a running-server update remain pending.

## Repeated image filenames (2026-12-02)

The server returned HTTP 409 when the first 100 names for an attachment were occupied. It now continues numbering until it finds a free name. See the [agent attachment contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md).

An isolated upload request reproduced the failure. After the fix, the same request saved `image copy 100.png`, preserved the bytes of copy 99, and reused copy 7 when that name became free. All eight tests across the attachment, document operation, and chunked upload suites passed. The build and type checks passed. Lint passed with warnings. The documentation check reported the same 37 link errors as before the documentation edits. Applying the server change to the running instance requires a restart.

## Portable project document attachments (2026-12-02)

Documents copied to another computer could retain asset API URLs tied to the original Mew installation. New project document uploads now store the file in `assets/` and its document-relative path in Markdown. Moving a document, asset, or directory in the project updates affected Markdown. See the [storage decision](../decisions/0233-portable-document-attachments.md) and [move contract](../development/document-pages.md#change-handling).

An isolated API test uploaded and saved a PNG in a nested Documents page, renamed the image, and moved the page. The final Markdown path resolved to the original bytes. Server File Explorer tests covered an in-project rename and a cut across filesystems. Chromium verified uploads and edits typed while an asset moved. All 100 focused upload, move, parser, client, and editor tests passed, along with four demo file operation tests. The build and type checks passed locally. Lint passed with warnings. The documentation check validated 813 descriptions and reported the same 38 link errors as before the change. Two broader checks exposed existing failures in the document-title browser fixture and demo pet manifest. The running server requires a restart to load the new handlers. Existing documents keep their original links.
