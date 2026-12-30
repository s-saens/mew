---
id: "mew-editor-pdf"
parent: "mew-editor"
title: "PDF Reading, Annotation, and Saving"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-30"
status_hash: "b749b40de63eb8c6d48b59612004c55dac7bc042f3883af412cbf26f08966f92"
files: ["src/components/pdf-viewer.tsx", "src/components/pdf-page.tsx", "src/utils/pdf-runtime.ts", "src/utils/pdf-render.ts", "src/utils/pdf-pinch-zoom.ts", "server/pdf.ts"]
commits: []
description: "Feature contract covering on-demand PDF loading, page navigation, zoom and mobile pinch-to-zoom, text selection, fullscreen, reading mode and a separate editing toolbar, and pen and highlighter annotations. Explains saving to the original, downloading a copy, file permissions, and annotation and physical-device limitations."
상위파일:
  - "MOC.md"
  - "_document-code-media-editing.md"
---

## Requirements

- Read PDFs, add pen and highlighter annotations, and save them.

### Scope

- Provide fullscreen, page navigation, zoom, text selection, and a toolbar that stays above the scrolling document.
- Save pen and highlighter annotations to the original PDF or download a copy.

### Boundaries and limitations

- PDF access and saving follow the target file's permissions.
- Supported annotations, rendering, and physical-device limitations follow the PDF development contract.

### Detailed contracts

- [Editing Guide](../../../../docs/guides/editor.md) · [PDF Development Contract](../../development/pdf-viewer.md)

<!-- mew:implementation:start -->
## Implementation details

- The viewer prioritizes the reading page and prepares adjacent pages. In selection mode it can reuse recently viewed pages. The [PDF development contract](../../development/pdf-viewer.md#execution-and-rendering) defines the memory limits and file revision checks.
- Zoom and pen width use custom dropdowns that retain selection and close-first behavior in PDF fullscreen and the mobile fullscreen fallback.
- On touchscreens, two-finger pinch zooms the PDF document between 25% and 400% around the gesture midpoint without zooming the workspace chrome.
- PDF controls share the editor toolbar when space permits. PDFs open in reading mode. On writable files, Edit shows a second toolbar for drawing and saving. It wraps in narrow panes. Turning Edit off preserves unsaved strokes. Fullscreen moves the controls into the viewer without reloading the document.

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Jump between distant pages and return. Check text selection, page navigation, zoom, annotation positioning, and reopening saved copies on desktop and mobile.

<!-- mew:validation:end -->
